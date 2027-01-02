import { expect, test } from '@playwright/test';
import { accountAction, setupSettingsFixture } from './settings-fixture';

async function installFixture(page: import('@playwright/test').Page, language = 'zh') {
    await page.addInitScript(setupSettingsFixture, { language });
    await page.addInitScript(() => {
        const w = window as any;
        const original = w.__TAURI_INTERNALS__.invoke;
        w.__importRegressionCalls = [];
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any = {}) => {
            w.__importRegressionCalls.push({ command, args });
            const accounts = (await original('list_accounts')).map((account: any, index: number) => ({
                ...account, quota: { ...account.quota, subscription_tier: ['PRO', 'ULTRA-PRO', 'FREE', null][index] },
            }));
            accounts.push({ ...accounts[3], id: 'empty-tier', email: 'empty@example.invalid', quota: { ...accounts[3].quota, subscription_tier: '' } });
            accounts.push({ ...accounts[3], id: 'blank-tier', email: 'blank@example.invalid', quota: { ...accounts[3].quota, subscription_tier: '  ' } });
            const imported = JSON.parse(sessionStorage.getItem('synthetic-oauth-account') || 'null');
            if (imported) accounts.push(imported);
            if (command === 'list_accounts') return accounts;
            if (command === 'prepare_oauth_url') return 'https://example.invalid/oauth';
            if (command === 'cancel_oauth_login') return;
            if (command === 'start_oauth_login') {
                const account = { ...accounts[0], id: 'oauth-fixture', email: 'oauth@example.invalid', quota: undefined };
                sessionStorage.setItem('synthetic-oauth-account', JSON.stringify(account));
                return account;
            }
            if (command === 'fetch_account_quota') {
                imported.quota = { ...accounts[0].quota, subscription_tier: 'PRO' };
                sessionStorage.setItem('synthetic-oauth-account', JSON.stringify(imported));
                return imported.quota;
            }
            if (command === 'import_account_transfer') {
                if (args.item.email === 'failed@example.invalid') throw 'Synthetic import rejected';
                return accounts[0];
            }
            return original(command, args);
        };
    });
    await page.goto('/accounts');
}

for (const button of ['取消', '确认添加']) {
    test(`partial token import can close with ${button} without reimporting`, async ({ page }) => {
        await installFixture(page);
        await page.getByRole('button', { name: '添加账号', exact: true }).click();
        await page.getByText('Refresh Token', { exact: true }).first().click();
        await page.getByLabel('选择账号导出文件').setInputFiles({
            name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ accounts: [
                { email: 'success@example.invalid', refresh_token: '1//synthetic-success' },
                { email: 'failed@example.invalid', refresh_token: '1//synthetic-failure' },
            ] })),
        });
        await page.getByRole('button', { name: '确认添加', exact: true }).click();
        await expect(page.getByText('导入完成: 1 个成功, 1 个失败', { exact: true })).toBeVisible();
        const close = page.getByRole('button', { name: button, exact: true });
        await expect(close).toBeEnabled();
        await close.click();
        await expect(page.getByRole('heading', { name: '添加新账号' })).toHaveCount(0);
        expect(await page.evaluate(() => (window as any).__importRegressionCalls.filter((call: any) => call.command === 'import_account_transfer').length)).toBe(2);
        await page.getByRole('button', { name: '添加账号', exact: true }).click();
        await expect(page.getByText('导入完成: 1 个成功, 1 个失败', { exact: true })).toHaveCount(0);
    });

    test(`successful import can close with ${button} and reopen without a stale close timer`, async ({ page }) => {
        await installFixture(page);
        await page.getByRole('button', { name: '添加账号', exact: true }).click();
        await page.getByText('Refresh Token', { exact: true }).first().click();
        await page.getByLabel('选择账号导出文件').setInputFiles({
            name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ accounts: [
                { email: 'success@example.invalid', refresh_token: '1//synthetic-success' },
            ] })),
        });
        await page.getByRole('button', { name: '确认添加', exact: true }).click();
        await expect(page.getByText('成功导入 1 个账户', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: button, exact: true }).click();
        await page.getByRole('button', { name: '添加账号', exact: true }).click();
        await page.waitForTimeout(1700);
        await expect(page.getByRole('heading', { name: '添加新账号' })).toBeVisible();
        expect(await page.evaluate(() => (window as any).__importRegressionCalls.filter((call: any) => call.command === 'import_account_transfer').length)).toBe(1);
    });
}

for (const language of ['zh', 'en']) {
    test(`OAuth accounts with missing tiers remain findable after reload and quota refresh (${language})`, async ({ page }, info) => {
        await installFixture(page, language);
        const labels = language === 'zh'
            ? { add: '添加账号', start: '开始 OAuth 授权', all: '全部', unknown: '套餐未知', refresh: '刷新额度' }
            : { add: 'Add account', start: 'Start OAuth', all: 'All', unknown: 'Unknown plan', refresh: 'Refresh quota' };
        const filter = (name: string, count: number) => page.getByRole('button', { name: `${name} ${count}`, exact: true });
        await page.getByRole('button', { name: labels.add, exact: true }).click();
        await page.getByRole('button', { name: labels.start, exact: true }).click();
        await expect(page.getByText('oauth@example.invalid', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: labels.start, exact: true })).toHaveCount(0);
        await page.reload();
        await expect(filter(labels.all, 7)).toBeVisible();
        for (const tier of ['Pro', 'Ultra', 'Free']) await expect(filter(tier, 1)).toBeVisible();
        await filter(labels.unknown, 4).click();
        await expect(page.getByRole('checkbox', { name: /^(Select account |选择账号 )/ })).toHaveCount(4);
        const account = page.getByRole('row').filter({ hasText: 'oauth@example.invalid' });
        await expect(account.getByText(labels.unknown, { exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath(`unknown-tier-${language}.png`) });
        await accountAction(page, 'oauth@example.invalid', labels.refresh);
        await expect(account).toHaveCount(0);
        await expect(filter(labels.unknown, 3)).toBeVisible();
        await filter('Pro', 2).click();
        await expect(account).toBeVisible();
    });
}
