import { expect, test } from '@playwright/test';
import { accountAction, setupSettingsFixture } from './settings-fixture';

test.use({ timezoneId: 'Asia/Shanghai' });

test.beforeEach(async ({ page }) => {
    await page.addInitScript(setupSettingsFixture);
    await page.goto('/accounts');
    await page.evaluate(() => {
        const w = window as any;
        const original = w.__TAURI_INTERNALS__.invoke;
        w.__transferCalls = [];
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any = {}) => {
            w.__transferCalls.push({ command, args });
            if (command === 'plugin:dialog|save') return '/synthetic/export.json';
            if (command === 'save_account_export') return args.accountIds.length;
            if (command === 'switch_account') { if (args.targetIde === 'ide') w.__ideId = args.accountId; return; }
            if (command === 'get_current_account' && args.targetIde === 'ide') return (await original('list_accounts')).find((account: any) => account.id === w.__ideId) || null;
            if (command === 'import_local_accounts_report') return { accounts: [{ id: 'fixture-1' }], sources: [{ source: 'App', status: 'imported' }, { source: 'IDE', status: 'validation_failed' }] };
            if (command === 'import_account_transfer') return { id: 'fixture-1' };
            return original(command, args);
        };
    });
});

test('account page switches App/CLI directly without a client selector', async ({ page }) => {
    await page.getByTitle('切换到此账号', { exact: true }).first().click();
    await expect.poll(() => page.evaluate(() => (window as any).__transferCalls.filter((call: any) => call.command === 'switch_account').map((call: any) => call.args.targetIde))).toEqual(['app']);
    await expect(page.getByText(/Unimplemented synthetic command/)).toHaveCount(0);
    await expect(page.getByRole('row').filter({ hasText: 'primary@example.invalid' }).getByText('当前', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__transferCalls.some((call: any) => call.command === 'get_current_account' && call.args.targetIde === 'ide'))).toBe(false);
});

test('single and selected account exports warn first and use the local time at each save', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-10-11T19:05:00Z'));
    const calls = (command: string) => page.evaluate(name => (window as any).__transferCalls.filter((call: any) => call.command === name).length, command);
    const dialog = page.getByRole('dialog', { name: '导出账号' });
    await accountAction(page, 'primary@example.invalid', '导出账号');
    await expect(dialog.getByText(/以明文保存登录凭据/)).toBeVisible();
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await calls('plugin:dialog|save')).toBe(0);
    await accountAction(page, 'primary@example.invalid', '导出账号');
    await dialog.getByRole('button', { name: '选择保存位置', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__transferCalls.filter((call: any) => call.command === 'save_account_export').map((call: any) => call.args.accountIds.length))).toEqual([1]);
    expect(await page.evaluate(() => (window as any).__transferCalls.find((call: any) => call.command === 'plugin:dialog|save')?.args.options.defaultPath)).toBe('antigravity-accounts-2026-10-12_03-05-00.json');
    await expect(page.getByText(/已导出 1 个账号/)).toHaveCount(0);
    await page.locator('tbody input[type="checkbox"]').nth(0).check();
    await page.locator('tbody input[type="checkbox"]').nth(1).check();
    await page.clock.setFixedTime(new Date('2026-10-12T16:00:01Z'));
    await page.getByRole('button', { name: '导出', exact: true }).click();
    await dialog.getByRole('button', { name: '选择保存位置', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__transferCalls.filter((call: any) => call.command === 'save_account_export').map((call: any) => call.args.accountIds.length))).toEqual([1, 2]);
    expect(await page.evaluate(() => (window as any).__transferCalls.filter((call: any) => call.command === 'plugin:dialog|save').at(-1)?.args.options.defaultPath)).toBe('antigravity-accounts-2026-10-13_00-00-01.json');
});

test('local import displays partial failures without closing the results', async ({ page }, info) => {
    await page.getByRole('button', { name: '添加账号', exact: true }).click();
    await page.getByText('从本机导入', { exact: true }).click();
    await page.getByRole('button', { name: '扫描并导入本机账号', exact: true }).click();
    await expect(page.getByText('已导入 1 个账号，1 个来源需要检查', { exact: true })).toBeVisible();
    await expect(page.getByText('IDE: 凭据验证失败（网络或登录已失效）', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '取消', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: '扫描并导入本机账号', exact: true })).toBeEnabled();
    await page.screenshot({ path: info.outputPath('local-import-report.png') });
});

test('JSON file import preserves OAuth and remark metadata', async ({ page }) => {
    await page.getByRole('button', { name: '添加账号', exact: true }).click();
    await page.getByText('Refresh Token', { exact: true }).first().click();
    await page.getByLabel('选择账号导出文件').setInputFiles({ name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schema_version: 2, accounts: [{ email: 'fixture@example.test', refresh_token: '1//fixture', oauth_client_key: 'fixture-client', custom_label: 'fixture remark' }] })) });
    await page.getByRole('button', { name: '确认添加', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__transferCalls.find((call: any) => call.command === 'import_account_transfer')?.args.item)).toEqual({ email: 'fixture@example.test', refresh_token: '1//fixture', oauth_client_key: 'fixture-client', custom_label: 'fixture remark' });
});

test('network defaults to system and automatically applies a manual fallback', async ({ page }, info) => {
    await page.goto('/settings');
    await page.locator('#settings-tab-advanced').click();
    await expect(page.getByLabel('代理方式')).toHaveValue('system');
    await page.getByLabel('代理方式').selectOption('manual');
    await page.getByLabel('代理地址').fill('socks5h://127.0.0.1:7891');
    await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.calls.filter((call: any) => call.command === 'save_config').at(-1)?.args.config.network)).toEqual({ proxy_mode: 'manual', proxy_url: 'socks5h://127.0.0.1:7891' });
    await page.screenshot({ path: info.outputPath('network-settings.png') });
});

for (const imported of [0, 1]) test(`native file picker reports JSON import failures (${imported} imported)`, async ({ page }) => {
    await page.evaluate(imported => {
        const w = window as any, original = w.__TAURI_INTERNALS__.invoke;
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any = {}) => {
            if (command === 'plugin:dialog|open') {
                w.__fileFilters = args.options.filters;
                return '/synthetic/antigravity-accounts.json';
            }
            if (command === 'import_custom_db') return { imported, failed: 1 };
            return original(command, args);
        };
    }, imported);
    await page.getByRole('button', { name: '添加账号', exact: true }).click();
    await page.getByText('从本机导入', { exact: true }).click();
    await page.getByRole('button', { name: '选择文件…', exact: true }).click();
    await expect(page.getByText(imported ? '导入完成: 1 个成功, 1 个失败' : '导入失败', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__fileFilters.some((filter: any) => filter.extensions.includes('json')))).toBe(true);
    await page.waitForTimeout(1600);
    await expect(page.getByRole('heading', { name: '添加新账号', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '取消', exact: true })).toBeEnabled();
});
