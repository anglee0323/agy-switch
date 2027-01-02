import { expect, test, type Page } from '@playwright/test';
import { setupSettingsFixture } from './settings-fixture';

interface Bucket { id: string; window?: '5h' | 'weekly'; left: number | null; hours?: number; group?: string }
interface Fixture { id: string; buckets: Bucket[]; models?: Record<string, unknown>[]; lastUsed?: number }

/** Accounts with only the given quota buckets; `hours` is the time until the reset. */
async function open(page: Page, { language = 'en', pinned = [], accounts }: { language?: string; pinned?: string[]; accounts: Fixture[] }) {
    await page.addInitScript(setupSettingsFixture, { language });
    await page.addInitScript(({ pinned, accounts }) => {
        const w = window as any, original = w.__TAURI_INTERNALS__.invoke;
        const reset = (hours = 24) => new Date(Date.now() + hours * 3600000 + 30000).toISOString();
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any = {}) => {
            if (command === 'load_config') return { ...await original(command, args), pinned_quota_models: { models: pinned } };
            if (command === 'list_accounts') return accounts.map(account => ({
                id: account.id, email: `${account.id}@example.invalid`, protected_models: [], created_at: 1, last_used: account.lastUsed ?? 1,
                quota: { last_updated: Date.now() / 1000, models: account.models ?? [], quota_groups: account.buckets.map(bucket => ({
                    display_name: bucket.group ?? (bucket.id.startsWith('3p') ? 'Claude / GPT' : 'Gemini Models'),
                    buckets: [{ bucket_id: bucket.id, window: bucket.window ?? 'weekly', remaining_fraction: bucket.left ?? 0, remaining_fraction_known: bucket.left !== null, reset_time: reset(bucket.hours) }],
                })) },
            }));
            return original(command, args);
        };
    }, { pinned, accounts });
    await page.goto('/accounts');
}
const line = (page: Page, key: string) => page.locator(`[data-quota-line="${key}"]`);

for (const language of ['zh', 'en']) test(`both windows keep their own value and reset time (${language})`, async ({ page }, info) => {
    await open(page, { language, pinned: ['gemini-3.8-flash'], accounts: [{ id: 'fixture',
        // The model reports the weekly bucket, which must not replace the 5-hour value.
        models: [{ name: 'gemini-3.8-flash', percentage: 25, percentage_known: true, observed_remaining_fraction: .25, quota_bucket_id: 'gemini-weekly', reset_time: '' }],
        buckets: [{ id: 'gemini-weekly', left: .25, hours: 96 }, { id: 'gemini-5h', window: '5h', left: .8, hours: 2 }] }] });
    await expect(line(page, 'gemini-5h')).toContainText(language === 'zh' ? '5 小时' : '5 hours');
    await expect(line(page, 'gemini-5h')).toContainText('80%');
    await expect(line(page, 'gemini-5h')).toContainText('2h 0m');
    await expect(line(page, 'gemini-weekly')).toContainText('25%');
    await expect(line(page, 'gemini-weekly')).toContainText('4d 0h');
    await expect(line(page, 'gemini-weekly').getByRole('meter')).toHaveAttribute('aria-valuenow', '25');
    // Only the families of the chosen models get a column.
    await expect(page.locator('[data-quota-line^="other"]')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`account-quota-${language}.png`) });
});

test('an exhausted weekly quota stays visible next to a full 5-hour quota', async ({ page }) => {
    await open(page, { pinned: ['claude-sonnet-4-6'], accounts: [{ id: 'fixture',
        models: [{ name: 'claude-sonnet-4-6', percentage: 100, percentage_known: true, reset_time: '' }],
        buckets: [{ id: '3p-5h', window: '5h', left: 1 }, { id: '3p-weekly', left: 0 }] }] });
    await expect(line(page, 'other-5h')).toContainText('100%');
    await expect(line(page, 'other-weekly')).toContainText('0%');
});

for (const language of ['zh', 'en']) test(`Argon has its own weekly line and never changes the shared one (${language})`, async ({ page }, info) => {
    await open(page, { language, accounts: [{ id: 'fixture', buckets: [{ id: 'gemini-weekly', left: .9 }, { id: 'gemini-argon-wtu-weekly', left: .1, group: 'Gemini 4 Argon' }] }] });
    await expect(line(page, 'argon-weekly')).toContainText('Argon');
    await expect(line(page, 'argon-weekly')).toContainText('10%');
    await expect(line(page, 'gemini-weekly')).toContainText('90%');
    await page.screenshot({ path: info.outputPath(`account-argon-${language}.png`) });
});

test('an Argon model without a reported value shows no old percentage', async ({ page }) => {
    await open(page, { pinned: ['gemini-4-argon-high'], accounts: [{ id: 'fixture', buckets: [], models: [{ name: 'gemini-4-argon-high', percentage: 100, percentage_known: false, reset_time: '' }] }] });
    await expect(line(page, 'argon-weekly')).toContainText('—');
    await expect(page.getByText('100%', { exact: true })).toHaveCount(0);
});

test('sorting uses the soonest reset still ahead, or the last use, and pauses dragging', async ({ page }) => {
    await open(page, { accounts: [
        { id: 'late', lastUsed: 30, buckets: [{ id: 'gemini-5h', window: '5h', left: .5, hours: 4 }, { id: 'gemini-weekly', left: .5, hours: 90 }] },
        { id: 'soon', lastUsed: 10, buckets: [{ id: 'gemini-5h', window: '5h', left: .5, hours: 1 }, { id: 'gemini-weekly', left: .5, hours: 90 }] },
        { id: 'past', lastUsed: 20, buckets: [{ id: 'gemini-5h', window: '5h', left: .5, hours: -3 }] },
    ] });
    const order = () => page.locator('tbody tr').evaluateAll(rows => rows.map(row => /(late|soon|past)@/.exec(row.textContent || '')?.[1]));
    await expect.poll(order).toEqual(['late', 'soon', 'past']);
    const sort = page.getByLabel('Sort order');
    await sort.selectOption('reset');
    await expect.poll(order).toEqual(['soon', 'late', 'past']);
    await expect(page.getByRole('button', { name: 'Drag to reorder' }).first()).toBeDisabled();
    await sort.selectOption('last_used');
    await expect.poll(order).toEqual(['late', 'past', 'soon']);
    await sort.selectOption('manual');
    await expect.poll(order).toEqual(['late', 'soon', 'past']);
    await expect(page.getByRole('button', { name: 'Drag to reorder' }).first()).toBeEnabled();
});
