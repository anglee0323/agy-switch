import { expect, test } from '@playwright/test';
import { setupSettingsFixture } from './settings-fixture';

const callback = 'http://localhost:12345/oauth-callback?state=fixture&code=synthetic';

test.beforeEach(async ({ page }) => {
    await page.addInitScript(setupSettingsFixture, { language: 'en' });
    await page.addInitScript(expectedCallback => {
        const w = window as any;
        const original = w.__TAURI_INTERNALS__.invoke;
        const calls: string[] = w.oauthCalls = [];
        let release: (() => void) | undefined;
        let generation = 0;
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any) => {
            if (command.includes('oauth')) calls.push(command);
            if (command === 'prepare_oauth_url') return 'https://example.invalid/login/' + ++generation;
            if (command === 'cancel_oauth_login') return;
            if (command === 'submit_oauth_code') {
                if (args.callbackUrl === 'expired') throw 'No active OAuth flow found';
                if (args.callbackUrl !== expectedCallback) throw 'oauth_invalid_callback';
                release?.();
                return;
            }
            if (command === 'start_oauth_login' || command === 'complete_oauth_login') {
                if (w.rejectExchange) throw 'Synthetic exchange failure';
                if (!calls.includes('submit_oauth_code')) await new Promise<void>(resolve => { release = resolve; });
                return;
            }
            return original(command, args);
        };
    }, callback);
    await page.goto('/accounts');
    await page.getByRole('button', { name: 'Add account', exact: true }).click();
    await expect(page.getByText('https://example.invalid/login/1')).toBeVisible();
});

for (const start of ['', 'Start OAuth', 'I already authorized']) {
    test('manual callback completes once after ' + (start || 'copying the URL'), async ({ page }) => {
        if (start) await page.getByRole('button', { name: start, exact: true }).click();
        const field = page.getByPlaceholder('Paste the authorization code or callback URL');
        await field.fill(callback);
        await page.getByRole('button', { name: 'Submit', exact: true }).click();
        await expect(field).toBeHidden();
        const login = start === 'Start OAuth' ? 'start_oauth_login' : 'complete_oauth_login';
        const expected = start ? [login, 'submit_oauth_code'] : ['submit_oauth_code', login];
        expect(await page.evaluate(() => (window as any).oauthCalls)).toEqual(['prepare_oauth_url', ...expected]);
    });
}

test('expired manual session can be renewed without launching the browser', async ({ page }) => {
    const field = page.getByPlaceholder('Paste the authorization code or callback URL');
    await field.fill('expired');
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByText(/This session expired or closed/)).toBeVisible();
    await expect(page.getByText('https://example.invalid/login/1').locator('..')).toBeDisabled();
    await page.getByRole('button', { name: 'New URL' }).click();
    await expect(page.getByText('https://example.invalid/login/2')).toBeVisible();
    await expect(field).toHaveValue('');
    expect(await page.evaluate(() => (window as any).oauthCalls)).toEqual([
        'prepare_oauth_url', 'submit_oauth_code', 'cancel_oauth_login', 'prepare_oauth_url',
    ]);
});

test('a queued callback does not hide a token exchange failure', async ({ page }) => {
    await page.evaluate(() => { (window as any).rejectExchange = true; });
    const field = page.getByPlaceholder('Paste the authorization code or callback URL');
    await field.fill(callback);
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page.getByText(/Synthetic exchange failure/).first()).toBeVisible();
    await expect(field).toBeVisible();
});
