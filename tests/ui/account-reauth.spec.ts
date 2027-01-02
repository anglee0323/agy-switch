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
    zh: { badge: '需重新授权', tooltip: '该令牌缺少 aicode 权限，切换后 Antigravity 会立即登出该账号。请通过 Google 授权重新添加此账号。在此之前自动切换会跳过它。' },
    en: { badge: 'Sign in again', tooltip: 'This token lacks the aicode permission, so Antigravity signs the account out right after a switch. Add the account again with Google authorization to fix it. Auto-switch skips it until then.' },
} as const;

for (const language of ['zh', 'en'] as const) for (const theme of ['light', 'dark']) {
    test(`accounts without aicode are marked and can be filtered (${language}, ${theme})`, async ({ page }, info) => {
        const labels = text[language];
        await page.addInitScript(setupSettingsFixture, { language, theme, grantedScopes });
        await page.goto('/accounts');
        const mark = (email: string) => page.getByRole('row').filter({ hasText: email }).getByTitle(labels.tooltip, { exact: true });

        // Only the two accounts whose recorded scopes lack aicode are marked;
        // an unchecked account (no granted_scope) is not.
        for (const email of ['backup@example.invalid', 'studio@example.invalid']) await expect(mark(email)).toHaveText(labels.badge);
        for (const email of ['primary@example.invalid', 'personal@example.invalid']) await expect(mark(email)).toHaveCount(0);

        await page.getByRole('button', { name: `${labels.badge} 2`, exact: true }).click();
        await expect(page.locator('tbody tr')).toHaveCount(2);
        await expect(page.getByText('primary@example.invalid')).toHaveCount(0);
        await page.screenshot({ path: info.outputPath(`reauth-${language}-${theme}.png`) });
    });
}

test('the re-auth filter stays hidden while no recorded scope lacks aicode', async ({ page }) => {
    // Unknown scopes and Unified Google Session tokens never count as missing aicode.
    await page.addInitScript(setupSettingsFixture, { language: 'en', grantedScopes: [AICODE, null, UNIFIED, null] });
    await page.goto('/accounts');
    await expect(page.getByText('backup@example.invalid')).toBeVisible();
    await expect(page.getByTitle(text.en.tooltip, { exact: true })).toHaveCount(0);
});
