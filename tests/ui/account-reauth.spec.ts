import { expect, test } from '@playwright/test';
import { setupSettingsFixture } from './settings-fixture';

// Synthetic IPC only. Scopes are fixture strings; no Google request, keyring or
// real account is involved. The Rust suite covers how granted_scope is recorded.
const AICODE = 'openid https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/aicode';
const NO_AICODE = 'openid https://www.googleapis.com/auth/cloud-platform';
// Antigravity 2.40+ Unified Google Session tokens carry flexible-api instead and are not signed out.
const UNIFIED = 'openid https://www.googleapis.com/auth/flexible-api';
// primary: has aicode, backup + studio: lack it, personal: not checked yet.
const grantedScopes = [AICODE, NO_AICODE, NO_AICODE, null];

const text = {
    zh: { badge: '需重新授权', tooltip: '该令牌缺少 aicode 权限，切换后 Antigravity 会立即登出该账号。请通过 Google 授权重新添加此账号。在此之前自动切换会跳过它。', dark: '切换到深色模式' },
    en: { badge: 'Re-auth', tooltip: 'This token lacks the aicode permission, so Antigravity signs the account out right after a switch. Add the account again with Google authorization to fix it. Auto-switch skips it until then.', dark: 'Switch to Dark Mode' },
} as const;

for (const language of ['zh', 'en'] as const) for (const view of ['list', 'grid'] as const) {
    test(`accounts without aicode get a re-auth badge and filter in ${view} (${language})`, async ({ page }, info) => {
        const labels = text[language];
        await page.addInitScript(setupSettingsFixture, { language, grantedScopes });
        await page.addInitScript(mode => localStorage.setItem('accounts_view_mode', mode), view);
        await page.goto('/accounts');

        const row = (email: string) => page.getByRole('row').filter({ hasText: email });
        // The filter button carries the same tooltip; badges are the spans.
        const badge = page.locator('span[title]').filter({ hasText: new RegExp(labels.badge, 'i') }).and(page.getByTitle(labels.tooltip, { exact: true }));

        // Only the two accounts whose recorded scopes lack aicode are flagged;
        // an unchecked account (no granted_scope) is not.
        await expect(page.getByText('backup@example.invalid')).toBeVisible();
        const filter = page.getByRole('button').filter({ hasText: new RegExp(`${labels.badge}\\s*2`, 'i') });
        await expect(filter).toBeVisible();
        if (view === 'list') {
            for (const email of ['backup@example.invalid', 'studio@example.invalid']) {
                await expect(row(email).getByTitle(labels.tooltip, { exact: true })).toBeVisible();
            }
            for (const email of ['primary@example.invalid', 'personal@example.invalid']) {
                await expect(row(email).getByTitle(labels.tooltip, { exact: true })).toHaveCount(0);
            }
        }
        await expect(badge).toHaveCount(2);
        await page.screenshot({ path: info.outputPath(`reauth-${view}-${language}-all.png`) });

        await filter.click();
        await expect(page.getByText('backup@example.invalid')).toBeVisible();
        await expect(page.getByText('studio@example.invalid')).toBeVisible();
        await expect(page.getByText('primary@example.invalid')).toHaveCount(0);
        await expect(page.getByText('personal@example.invalid')).toHaveCount(0);
        await page.screenshot({ path: info.outputPath(`reauth-${view}-${language}-filtered.png`) });

        await page.getByTitle(labels.dark, { exact: true }).click();
        await expect(page.locator('html')).toHaveClass(/dark/);
        await page.evaluate(async () => {
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})));
        });
        await page.screenshot({ path: info.outputPath(`reauth-${view}-${language}-filtered-dark.png`) });
    });
}

test('the re-auth filter stays hidden while no recorded scope lacks aicode', async ({ page }) => {
    // Unknown scopes and Unified Google Session tokens never count as missing aicode.
    await page.addInitScript(setupSettingsFixture, { language: 'en', grantedScopes: [AICODE, null, UNIFIED, null] });
    await page.goto('/accounts');
    await expect(page.getByText('backup@example.invalid')).toBeVisible();
    await expect(page.getByTitle(text.en.tooltip, { exact: true })).toHaveCount(0);
});
