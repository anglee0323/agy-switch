import { expect, test, type Page } from '@playwright/test';
import { accountAction, setupSettingsFixture } from './settings-fixture';

const fixtureAccount = {
    id: 'fixture-valuation-account',
    email: 'valuation@example.invalid',
    protected_models: [],
    created_at: 1,
    last_used: 1,
    quota: {
        last_updated: Date.now() / 1000,
        subscription_tier: 'pro',
        models: [
            { name: 'gemini-2.5-pro', percentage: 75, percentage_known: true, reset_time: '2026-11-07T12:00:00Z' },
            { name: 'claude-sonnet-4-6', percentage: 100, percentage_known: true, reset_time: '2026-11-07T12:00:00Z' },
        ],
        quota_groups: [
            {
                display_name: 'Gemini',
                buckets: [
                    { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.75, remaining_fraction_known: true, reset_time: '2026-11-07T12:00:00Z' },
                    { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.8, remaining_fraction_known: true, reset_time: '2026-11-14T00:00:00Z' },
                ],
            },
            {
                display_name: 'Claude / GPT',
                buckets: [
                    { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, remaining_fraction_known: true, reset_time: '2026-11-07T12:00:00Z' },
                    { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 1.0, remaining_fraction_known: true, reset_time: '2026-11-14T00:00:00Z' },
                ],
            },
        ],
    },
};

const fixtureValuations = {
    accounts: [
        {
            account_id: 'fixture-valuation-account',
            email: 'valuation@example.invalid',
            subscription_tier: 'pro',
            is_active: true,
            unpriced_events_count: 0,
            buckets: [
                {
                    bucket_id: 'gemini-5h',
                    window: '5h',
                    pool: 'gemini',
                    remaining_fraction: 0.75,
                    reset_time: '2026-11-07T12:00:00Z',
                    provenance: 'observed',
                    used_usd: 1.25,
                    used_cny: 9.0625,
                    used_tokens: 250_000,
                    estimated_total_usd: 5.0,
                    estimated_total_cny: 36.25,
                    estimated_total_tokens: 1_000_000,
                    estimated_remaining_usd: 3.75,
                    estimated_remaining_cny: 27.1875,
                    estimated_remaining_tokens: 750_000,
                },
                {
                    bucket_id: '3p-5h',
                    window: '5h',
                    pool: 'third_party',
                    remaining_fraction: 1.0,
                    reset_time: '2026-11-07T12:00:00Z',
                    provenance: 'calibrated',
                    used_usd: 0,
                    used_cny: 0,
                    used_tokens: 0,
                    estimated_total_usd: 20.0,
                    estimated_total_cny: 145.0,
                    estimated_total_tokens: 1_500_000,
                    estimated_remaining_usd: 20.0,
                    estimated_remaining_cny: 145.0,
                    estimated_remaining_tokens: 1_500_000,
                },
            ],
        },
    ],
    currency: 'usd',
    display_mode: 'remaining',
    usd_to_cny_rate: 7.25,
    rate_stale: false,
    calculated_at: Date.now(),
};

function setupValuationFixture({ account, valuations, configOverride = {} }: any) {
    const w = window as any;
    const original = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (command: string, args: any = {}) => {
        if (command === 'load_config') {
            const base = await original(command, args);
            return {
                ...base,
                pinned_quota_models: { models: ['gemini-2.5-pro', 'claude-sonnet-4-6'] },
                quota_valuation: {
                    enabled: true,
                    currency: 'usd',
                    display_mode: 'remaining',
                    auto_exchange_rate: true,
                    usd_to_cny_rate: 7.25,
                    use_reference_cap: true,
                    reference_caps_usd: {},
                    ...configOverride,
                },
            };
        }
        if (command === 'list_accounts') {
            return [account];
        }
        if (command === 'get_account_quota_valuations') {
            const currency = configOverride.currency ?? 'usd';
            const display_mode = configOverride.display_mode ?? 'remaining';
            return {
                ...valuations,
                currency,
                display_mode,
            };
        }
        if (command === 'get_quota_cycle_history') {
            const now = Math.floor(Date.now() / 1000);
            const record = { cycle_id: 'c1', pool: 'gemini', window: '5h', cycle_start_ts: now - 7200, reset_ts: now + 10800, status: 'active', provenance: 'observed',
                first_observed_remaining: 1, latest_remaining: 0.75, consumed_fraction: 0.25, used_usd: 1.25, delta_total_pct: 10, checkpoints: [{ ts: now - 7200, remaining_fraction: 1 }, { ts: now - 60, remaining_fraction: 0.75 }] };
            return { usd_to_cny_rate: 7.25, accounts: [
                { account_id: account.id, email: account.email, subscription_tier: 'pro', records: [record,
                    { ...record, cycle_id: 'c0', pool: 'third_party', window: 'weekly', status: 'completed', reset_ts: now - 3600, provenance: 'calibrated', used_usd: 2, checkpoints: [] }] },
                // A free account has no 5-hour quota, so only its weekly cycle is real.
                { account_id: 'free', email: 'free@example.invalid', subscription_tier: 'free', records: [record, { ...record, cycle_id: 'w1', window: 'weekly', used_usd: 0 }] },
            ] };
        }
        return original(command, args);
    };
}

async function open(page: Page, path: string, configOverride: Record<string, unknown> = {}, language = 'zh') {
    await page.addInitScript(setupSettingsFixture, { language });
    await page.addInitScript(setupValuationFixture, { account: fixtureAccount, valuations: fixtureValuations, configOverride });
    await page.goto(path);
}

for (const language of ['zh', 'en']) test(`each quota column says what the remaining quota is worth (${language})`, async ({ page }) => {
    await open(page, '/accounts', {}, language);
    const worth = page.locator('[data-quota-value]');
    await expect(worth).toHaveText(language === 'zh' ? ['折算 5 小时 ≈$3.75', '折算 5 小时 ≈$20.00'] : ['Worth 5 hours ≈$3.75', 'Worth 5 hours ≈$20.00']);
    // Where the estimate comes from stays one hover away.
    await expect(worth.first()).toHaveAttribute('title', /\$1\.25.*250K/);
    await expect(worth.last()).toHaveAttribute('title', language === 'zh' ? /同档位历史样本校准/ : /Calibrated Benchmark/);
});

test('currency and estimate mode follow the settings, and the line can be hidden', async ({ page }) => {
    await open(page, '/accounts', { currency: 'cny', display_mode: 'used_and_total' });
    await expect(page.locator('[data-quota-value]').first()).toHaveText('折算 5 小时 ¥9.06 / ¥36.25');
    await page.addInitScript(setupValuationFixture, { account: fixtureAccount, valuations: fixtureValuations, configOverride: { enabled: false } });
    await page.reload();
    await expect(page.locator('[data-quota-line]').first()).toBeVisible();
    await expect(page.locator('[data-quota-value]')).toHaveCount(0);
});

test('two quick changes are both saved', async ({ page }) => {
    await page.addInitScript(setupSettingsFixture, { language: 'zh' });
    await page.goto('/settings');
    await page.locator('#settings-tab-quota').click();
    const panel = page.locator('#settings-panel-quota');
    await page.evaluate(() => { (window as any).__settingsFixture.holdGeneralSave = true; });
    await panel.getByRole('button', { name: '¥ CNY', exact: true }).click();
    await panel.getByRole('button', { name: '已用和总额', exact: true }).click();
    await page.evaluate(() => { const f = (window as any).__settingsFixture; f.holdGeneralSave = false; f.resolveGeneralSave(); });
    await expect(panel.getByRole('button', { name: '已用和总额', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByRole('button', { name: '¥ CNY', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => (window as any).__settingsFixture.general().quota_valuation)).toMatchObject({ currency: 'cny', display_mode: 'used_and_total' });
});

test('model picker offers Argon before it is reported, keeps one model and saves each choice', async ({ page }) => {
    await page.addInitScript(setupSettingsFixture, { language: 'zh' });
    await page.goto('/settings');
    await page.locator('#settings-tab-quota').click();
    await page.getByRole('button', { name: '选择…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '显示的模型' });
    const argon = dialog.getByRole('checkbox', { name: /^Gemini 4 Argon/ });
    await expect(argon).not.toBeChecked();
    await argon.click();
    await expect(argon).toBeChecked();
    const saved = () => page.evaluate(() => (window as any).__settingsFixture.general().pinned_quota_models.models);
    expect(await saved()).toContain('gemini-4-argon');
    await dialog.getByRole('button', { name: '全选', exact: true }).click();
    await dialog.getByRole('button', { name: '取消全选', exact: true }).click();
    await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1);
    await dialog.getByRole('checkbox', { checked: true }).click();
    await expect(page.getByText('请至少保留一个模型')).toBeVisible();
    expect(await saved()).toHaveLength(1);
    await dialog.getByRole('button', { name: '完成', exact: true }).click();
    await expect(dialog).toHaveCount(0);
});

test('cycle history filters by account, quota and window, and lists its readings', async ({ page }) => {
    await open(page, '/accounts');
    await page.getByRole('button', { name: '额度周期记录', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '额度周期记录' });
    const rows = dialog.locator('[data-cycle]');
    await expect(rows).toHaveCount(3);
    await expect(dialog).toContainText('3 个周期，进行中 2 个，用量折算 $3.25');
    const active = dialog.locator('[data-cycle="fixture-valuation-account:gemini:c1"]');
    await expect(active).toContainText('100% → 75%');
    await expect(active).toContainText('+10%');
    // An estimated total is not a measurement, so it is not compared.
    await expect(dialog.locator('[data-cycle$=":c0"]')).toContainText('—');
    await active.getByRole('button', { name: '采样明细' }).click();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await dialog.getByLabel('账号', { exact: true }).selectOption({ label: 'free@example.invalid' });
    await expect(rows).toHaveCount(1);
    await dialog.getByLabel('账号', { exact: true }).selectOption({ label: '全部账号' });
    await dialog.getByRole('button', { name: '5 小时', exact: true }).click();
    await expect(rows).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // From one account the list starts filtered to it.
    await accountAction(page, 'valuation@example.invalid', '周期变化');
    await expect(rows).toHaveCount(2);
});
