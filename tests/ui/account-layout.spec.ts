import { expect, test } from '@playwright/test';
import { accountAction, setupSettingsFixture } from './settings-fixture';

for (const language of ['zh', 'en']) for (const theme of ['light', 'dark']) {
    test(`selection replaces the toolbar and every row action stays reachable (${language}, ${theme})`, async ({ page }, info) => {
        const labels = language === 'zh'
            ? { select: '选择账号 primary@example.invalid', selectPage: '选择本页账号', one: '已选 1 个账号', all: '已选 4 个账号', clear: '取消选择', search: '搜索邮箱或备注', more: 'backup@example.invalid 的更多操作', items: ['刷新额度', '编辑备注', '周期变化', '导出账号', '删除账号'], switch: '切换到此账号', current: '当前' }
            : { select: 'Select account primary@example.invalid', selectPage: 'Select accounts on this page', one: '1 selected', all: '4 selected', clear: 'Clear selection', search: 'Search accounts', more: 'More actions for backup@example.invalid', items: ['Refresh quota', 'Edit note', 'Cycle history', 'Export account', 'Delete account'], switch: 'Switch to this account', current: 'Current' };
        await page.addInitScript(setupSettingsFixture, { language, theme });
        await page.goto('/accounts');
        const selection = page.getByRole('checkbox', { name: labels.select, exact: true });
        const selectPage = page.getByRole('checkbox', { name: labels.selectPage, exact: true });
        await selection.focus();
        await page.keyboard.press('Space');
        await expect(selection).toBeChecked();
        await expect(selection).toBeFocused();
        await expect(page.getByText(labels.one, { exact: true })).toBeVisible();
        await expect(page.getByLabel(labels.search)).toHaveCount(0);
        await expect(selectPage).toHaveJSProperty('indeterminate', true);
        await selectPage.check();
        await expect(page.getByText(labels.all, { exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath(`accounts-selected-${language}-${theme}.png`) });
        await page.getByRole('button', { name: labels.clear, exact: true }).click();
        await expect(page.getByLabel(labels.search)).toBeVisible();
        await expect(page.locator('tbody').getByRole('checkbox', { checked: true })).toHaveCount(0);

        const more = page.getByRole('button', { name: labels.more, exact: true });
        await more.click();
        await expect(page.getByRole('menuitem')).toHaveText(labels.items);
        await expect(page.getByRole('menuitem').first()).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(page.getByRole('menuitem').last()).toBeFocused();
        await page.screenshot({ path: info.outputPath(`accounts-menu-${language}-${theme}.png`) });
        await page.keyboard.press('Escape');
        await expect(page.getByRole('menu')).toHaveCount(0);
        await expect(more).toBeFocused();

        for (const width of [1024, 760]) {
            await page.setViewportSize({ width, height: 700 });
            await expect(selection).toBeVisible();
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await page.screenshot({ path: info.outputPath(`accounts-${language}-${theme}-${width}.png`) });
        }
        // The current account shows its state; the others offer one plain button.
        await expect(page.getByRole('row').filter({ hasText: 'primary@example.invalid' }).getByText(labels.current, { exact: true })).toBeVisible();
        await expect(page.getByTitle(labels.switch, { exact: true })).toHaveCount(3);
        await page.getByTitle(labels.switch, { exact: true }).first().click();
        await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.calls.filter((call: any) => call.command === 'switch_account').map((call: any) => [call.args.accountId, call.args.targetIde]))).toEqual([['fixture-1', 'app']]);
    });
}

test('editing a note and deleting an account start from the row menu and ask first', async ({ page }) => {
    await page.addInitScript(setupSettingsFixture, { language: 'zh' });
    await page.goto('/accounts');
    await accountAction(page, 'backup@example.invalid', '编辑备注');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('备注', { exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await accountAction(page, 'backup@example.invalid', '删除账号');
    await expect(page.locator('[data-dialog]')).toContainText('backup@example.invalid');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    expect(await page.evaluate(() => (window as any).__settingsFixture.calls.some((call: any) => call.command.startsWith('delete_account')))).toBe(false);
});
