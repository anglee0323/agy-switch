import { expect, test, type Page } from '@playwright/test';
import { settleKeyboardDrag, setupSettingsFixture } from './settings-fixture';
test.beforeEach(async ({ page }, info) => {
  const failure = info.annotations.find(a => a.type === 'fixture-failure')?.description;
  await page.addInitScript(setupSettingsFixture, { failLoad: failure === 'general', failLowQuotaLoad: failure === 'low-quota' });
  await page.goto('/settings'); await expect(page.getByRole('tab', { name: '通用', exact: true })).toHaveAttribute('aria-selected', 'true');
});
const tab = (page: Page, id: string) => page.locator(`#settings-tab-${id}`);
const menuBarPatch = (page: Page) => page.evaluate(() => (window as any).__settingsFixture.calls.filter((call: any) => call.command === 'set_menu_bar_preferences').at(-1)?.args?.patch);

test('five tabs each show one named panel', async ({ page }) => {
  const names = ['通用', '账号与额度', '智能切换', '菜单栏', '高级'];
  expect(await page.getByRole('tab').allTextContents()).toEqual(names);
  for (const name of [...names.slice(1), names[0]]) {
    await page.getByRole('tab', { name, exact: true }).click(); await expect(page.getByRole('tabpanel')).toHaveCount(1); await expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible();
  }
  await tab(page, 'advanced').click();
  await expect(page.getByText('/synthetic/antigravity-tools', { exact: true })).toBeVisible();
});
test('menu display preferences save partial patches and retain one quota window', async ({ page }) => {
  await tab(page, 'menuBar').click();
  const session = page.getByRole('switch', { name: '显示 5 小时额度' }), weekly = page.getByRole('switch', { name: '显示每周额度' });
  await expect(page.getByLabel('账号名称')).toHaveValue('email_then_label');
  await expect(page.getByRole('switch', { name: '隐藏失效和禁用的账号' })).toHaveAttribute('aria-checked', 'true');
  const reset = page.getByLabel('重置时间', { exact: true });
  await expect(reset).toHaveValue('hover');
  for (const value of ['hidden', 'always']) {
    await reset.selectOption(value);
    await expect.poll(() => menuBarPatch(page)).toEqual({ reset_time_display: value });
  }
  await page.locator('#menu-bar-display').selectOption('other');
  await expect(page.locator('#menu-bar-display')).toHaveValue('other');
  await expect(reset).toHaveValue('always');
  await session.click();
  await expect(session).toHaveAttribute('aria-checked', 'false');
  await expect(session).toBeEnabled();
  await expect(weekly).toBeDisabled();
  await session.click();
  await expect(weekly).toBeEnabled();
  await page.getByLabel('绿色额度阈值').fill('75'); await page.getByLabel('绿色额度阈值').blur();
  await expect.poll(() => menuBarPatch(page)).toEqual({ green_above: 75 });
  await expect(page.locator('#menu-bar-display')).toHaveValue('other');
  await page.getByLabel('红色额度阈值').fill('90'); await page.getByLabel('红色额度阈值').blur(); await expect(page.getByLabel('红色额度阈值')).toHaveValue('20');
});
test('model selection follows the UI language for actions and shared-pool descriptions', async ({ page }) => {
  for (const [language, choose, all, pool, done] of [['English', 'Choose…', 'Select all', 'Shared quota pool: High / Medium / Low', 'Done'], ['简体中文', '选择…', '全选', '共享额度池：High / Medium / Low', '完成']]) {
    await tab(page, 'general').click();
    await page.getByRole('button', { name: language, exact: true }).click();
    await tab(page, 'quota').click();
    await page.getByRole('button', { name: choose, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: all, exact: true })).toBeVisible();
    await expect(dialog.getByText(pool, { exact: true }).first()).toBeVisible();
    if (language === 'English') expect(await dialog.innerText()).not.toMatch(/[\u3400-\u9fff]/);
    await dialog.getByRole('button', { name: done, exact: true }).click();
  }
});
test('number edits and account choices auto-save and survive navigation', async ({ page }) => {
  await page.locator('#settings-tab-autoSwitch').click(); const reserve = page.locator('#auto-switch-reserve');
  await reserve.fill('13'); await page.locator('#auto-switch-model').selectOption('gemini'); await page.getByLabel('backup@example.invalid', { exact: true }).check();
  await page.locator('#settings-tab-general').click(); await page.locator('#settings-tab-autoSwitch').click();
  await expect(reserve).toHaveValue('13'); await expect(page.getByLabel('backup@example.invalid', { exact: true })).toBeChecked();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.lowQuota())).toMatchObject({ reserve_percentage: 13, monitored_model: 'gemini', candidate_account_ids: ['fixture-1'], enabled: false });
  await expect(page.getByRole('button', { name: '保存设置', exact: true })).toHaveCount(0);
});
test('in-flight auto-saves are ordered and old responses cannot erase a newer draft', async ({ page }) => {
  await page.locator('#settings-tab-autoSwitch').click(); await page.evaluate(() => { (window as any).__settingsFixture.holdAutoSave = true; });
  await page.locator('#auto-switch-reserve').fill('14'); await page.locator('#auto-switch-reserve').blur();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.calls.filter((c: any) => c.command === 'set_auto_switch_config').length)).toBe(1);
  await page.locator('#auto-switch-model').selectOption('claude');
  await page.locator('#settings-tab-general').click(); await page.evaluate(() => (window as any).__settingsFixture.resolveAutoSave());
  await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.calls.filter((c: any) => c.command === 'set_auto_switch_config').length)).toBe(2);
  await page.locator('#settings-tab-autoSwitch').click(); await expect(page.locator('#auto-switch-model')).toHaveValue('claude'); await expect(page.locator('#auto-switch-reserve')).toHaveValue('14');
  await page.evaluate(() => (window as any).__settingsFixture.resolveAutoSave()); await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.lowQuota())).toMatchObject({ reserve_percentage: 14, monitored_model: 'claude' });
});
test('failed automatic save retains edits and later changes recover', async ({ page }) => {
  await page.locator('#settings-tab-autoSwitch').click(); await page.evaluate(() => { (window as any).__settingsFixture.holdAutoSave = true; });
  await page.locator('#auto-switch-model').selectOption('gemini'); await page.locator('#settings-tab-general').click();
  await page.evaluate(() => (window as any).__settingsFixture.rejectAutoSave()); await page.locator('#settings-tab-autoSwitch').click();
  await expect(page.getByRole('alert').filter({ hasText: 'synthetic save rejection' })).toBeVisible(); await expect(page.locator('#auto-switch-model')).toHaveValue('gemini');
  await page.evaluate(() => { (window as any).__settingsFixture.holdAutoSave = false; }); await page.locator('#auto-switch-model').selectOption('claude'); await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.lowQuota().monitored_model)).toBe('claude');
});
for (const failure of ['general', 'low-quota']) test(failure + ' load failure is scoped and retry recovers', { annotation: { type: 'fixture-failure', description: failure } }, async ({ page }) => {
  if (failure === 'general') {
    const alert = page.getByRole('alert').filter({ hasText: 'synthetic load rejection' }); await expect(alert).toBeVisible();
    await page.locator('#settings-tab-autoSwitch').click(); await expect(page.locator('#auto-switch-model')).toBeEnabled();
    await page.evaluate(() => { (window as any).__settingsFixture.failLoad = false; }); await alert.getByRole('button', { name: '重试' }).click(); await expect(alert).toHaveCount(0);
  } else {
    await page.locator('#settings-tab-autoSwitch').click(); const alert = page.getByRole('alert').filter({ hasText: '无法读取设置或账号' }); await expect(alert).toBeVisible();
    await page.evaluate(() => { (window as any).__settingsFixture.failLowQuotaLoad = false; }); await page.getByRole('tabpanel').getByRole('button', { name: '重试' }).click(); await expect(alert).toHaveCount(0); await expect(page.locator('#auto-switch-model')).toBeEnabled();
  }
});
test('keyboard navigation wraps and mounted hidden panels stay outside the tab order', async ({ page }) => {
  await page.getByRole('tab').first().focus(); await page.keyboard.press('ArrowRight'); await expect(tab(page, 'quota')).toBeFocused();
  await page.keyboard.press('End'); await expect(tab(page, 'advanced')).toBeFocused();
  await page.keyboard.press('ArrowRight'); await expect(tab(page, 'general')).toBeFocused();
  await page.keyboard.press('ArrowLeft'); await expect(tab(page, 'advanced')).toBeFocused(); await page.keyboard.press('Home'); await expect(tab(page, 'general')).toBeFocused();
  await page.keyboard.press('Tab'); await expect(page.getByRole('tabpanel')).toBeFocused();
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => document.activeElement?.closest('[role="tabpanel"][hidden]') === null)).toBe(true); }
  await expect(page.locator('[role="tabpanel"][hidden]')).toHaveCount(4);
});
test('desktop preferences survive navigation and ordinary appearance saves', async ({ page }) => {
  const login = page.getByRole('switch', { name: '开机自启动' }), dock = page.getByRole('switch', { name: '仅在菜单栏显示' });
  await login.click(); await expect(login).toHaveAttribute('aria-checked', 'true');
  await tab(page, 'menuBar').click(); await dock.click(); await expect(dock).toHaveAttribute('aria-checked', 'true');
  await tab(page, 'general').click(); await expect(login).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: '深色', exact: true }).click(); await expect(page.locator('html')).toHaveClass(/dark/);
  await tab(page, 'menuBar').click(); await expect(dock).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('load_config'))).toMatchObject({ desktop: { launch_at_login: true, hide_dock_icon: true, start_minimized: true } });
});
test('a delayed appearance save retains newer menu preferences in the visible editor', async ({ page }) => {
  await page.evaluate(() => { (window as any).__settingsFixture.holdGeneralSave = true; });
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.calls.filter((call: any) => call.command === 'save_config').length)).toBe(1);
  await tab(page, 'menuBar').click();
  const scope = page.locator('#menu-bar-scope');
  await scope.selectOption('gemini');
  await expect(scope).toHaveValue('gemini');
  await page.evaluate(() => { (window as any).__settingsFixture.resolveGeneralSave(); });
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect(await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('load_config'))).toMatchObject({ menu_bar: { quota_scope: 'gemini' } });
  await expect(scope).toHaveValue('gemini');
});
test('all categories and controls fit short bilingual windows; scrollers reset on navigation', async ({ page }, info) => {
  for (const language of ['zh', 'en']) {
    await page.locator('#settings-tab-general').click(); await page.getByRole('button', { name: language === 'en' ? 'English' : '简体中文', exact: true }).click();
    for (const width of [760, 420]) {
      await page.setViewportSize({ width, height: 520 });
      for (const id of ['general', 'quota', 'autoSwitch', 'menuBar', 'advanced']) {
        await page.locator('#settings-tab-' + id).click(); const panel = page.locator('#settings-panel-' + id); await expect(panel).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await panel.locator('input,select,button').evaluateAll(fields => fields.filter(f => (f as HTMLElement).offsetWidth > 2).every(f => { const r=f.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth+1; }))).toBe(true);
        await panel.locator('button,select').last().scrollIntoViewIfNeeded(); await page.screenshot({ path: info.outputPath('settings-' + language + '-' + width + '-' + id + '.png') });
        await tab(page, 'general').click();
        expect(await page.locator('#settings-panel-general').evaluate(el => el.closest('.overflow-y-auto')!.scrollTop)).toBe(0);
      }
    }
  }
});

test('candidate order supports keyboard dragging and survives saved navigation', async ({ page }) => {
  await page.locator('#settings-tab-autoSwitch').click();
  await expect(page.getByRole('radio', { name: /优先顺序/ })).toBeChecked();
  await page.getByRole('radio', { name: /循环轮换/ }).check();
  await page.getByLabel('primary@example.invalid', { exact: true }).check();
  await page.getByLabel('backup@example.invalid', { exact: true }).check();
  await page.getByLabel('studio@example.invalid', { exact: true }).check();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.lowQuota().candidate_account_ids)).toEqual(['fixture-0', 'fixture-1', 'fixture-2']);
  const handle = page.getByRole('button', { name: '调整 primary@example.invalid 的顺序', exact: true });
  await handle.focus(); await page.keyboard.press('Space'); await expect(handle).toHaveAttribute('aria-pressed', 'true');
  // The initial collision announcement confirms measured rows and an active sensor.
  await expect(page.locator('[role="status"]').filter({ hasText: '目标位置：primary@example.invalid' })).toBeVisible();
  await settleKeyboardDrag(page);
  await page.keyboard.press('ArrowDown'); await expect(page.locator('[role="status"]').filter({ hasText: '目标位置：backup@example.invalid' })).toBeVisible(); await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => (window as any).__settingsFixture.lowQuota())).toMatchObject({ strategy: 'round_robin', candidate_account_ids: ['fixture-1', 'fixture-0', 'fixture-2'] });
  await page.locator('#settings-tab-general').click(); await page.locator('#settings-tab-autoSwitch').click();
  await expect(page.locator('[data-candidate-id]').first()).toHaveAttribute('data-candidate-id', 'fixture-1');
});

test('language-change confirmation uses the selected language', async ({ page }) => {
    await page.addInitScript({ content: `(${setupSettingsFixture.toString()})(${JSON.stringify({ language: 'zh' })});` });
    await page.goto('/settings');
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.getByText('Settings saved', { exact: true })).toBeVisible();
    await expect(page.getByText('设置已保存', { exact: true })).toHaveCount(0);
});
