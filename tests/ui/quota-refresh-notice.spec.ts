import { expect, test } from '@playwright/test';
import { setupSettingsFixture } from './settings-fixture';

const resolutions = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as any).__settingsFixture.calls.filter((call: any) => call.command === 'resolve_quota_refresh_notice').map((call: any) => call.args.enableAutoRefresh));

test('the update notice can restore automatic quota refresh and never closes by accident', async ({ page }) => {
  await page.addInitScript(setupSettingsFixture, { quotaNotice: { previously_enabled: true } });
  await page.goto('/settings');
  const dialog = page.locator('[data-dialog]');
  await expect(dialog.getByRole('heading', { name: '已关闭自动刷新额度' })).toBeVisible();
  await expect(dialog).toContainText('可能导致账号被停用');
  await page.locator('[data-dialog-backdrop]').click({ position: { x: 5, y: 5 }, force: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '恢复自动刷新' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => resolutions(page)).toEqual([true]);
  await page.getByRole('tab', { name: '账号与额度', exact: true }).click();
  await expect(page.getByRole('switch', { name: '自动刷新额度', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('有封号风险，默认关闭。')).toBeVisible();
});

test('keeping automatic refresh off closes the notice and leaves the setting off', async ({ page }) => {
  await page.addInitScript(setupSettingsFixture, { quotaNotice: { previously_enabled: true } });
  await page.goto('/settings');
  await page.locator('[data-dialog]').getByRole('button', { name: '保持关闭' }).click();
  await expect(page.locator('[data-dialog]')).toBeHidden();
  await expect.poll(() => resolutions(page)).toEqual([false]);
  await page.getByRole('tab', { name: '账号与额度', exact: true }).click();
  await expect(page.getByRole('switch', { name: '自动刷新额度', exact: true })).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => (window as any).__settingsFixture.general().quota_refresh_notice.pending)).toBe(false);
});

test('users who already had automatic refresh off only acknowledge the notice', async ({ page }) => {
  await page.addInitScript(setupSettingsFixture, { language: 'en', quotaNotice: { previously_enabled: false } });
  await page.goto('/settings');
  const dialog = page.locator('[data-dialog]');
  await expect(dialog.getByRole('heading', { name: 'About quota queries' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Restore automatic refresh' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => resolutions(page)).toEqual([false]);
});
