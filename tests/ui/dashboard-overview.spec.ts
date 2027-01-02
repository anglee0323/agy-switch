import { expect, test, type Page } from '@playwright/test';
import { setupSettingsFixture } from './settings-fixture';
import { makeDashboardSnapshot } from './dashboard-overview-fixture';

interface Options { language?: string; quotaScope?: string; argon?: boolean; autoRefresh?: boolean }

async function setup(page: Page, { language = 'zh', quotaScope = 'all', argon = false, autoRefresh = true }: Options = {}) {
    const install = (snapshot: ReturnType<typeof makeDashboardSnapshot>, argon: boolean) => {
        if (argon) snapshot.accounts[0].quota.groups.push({ display_name: 'Gemini 4 Argon', buckets: [{ bucket_id: 'gemini-argon-wtu-weekly', window: 'weekly', remaining_fraction: .1, reset_time: new Date(Date.now() + 86400000).toISOString() }] });
        const w = window as any, original = w.__TAURI_INTERNALS__.invoke;
        const zero = { input_tokens: 0, output_tokens: 0, cached_tokens: 0, total_tokens: 0, request_count: 0 };
        const now = new Date(), pad = (value: number) => String(value).padStart(2, '0');
        const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        const today = { input_tokens: 100_000, cached_tokens: 200_000, output_tokens: 1_500, total_tokens: 301_500, request_count: 4 };
        const month = { input_tokens: 600_000, cached_tokens: 400_000, output_tokens: 100_000, total_tokens: 1_100_000, request_count: 5 };
        const model = (totals: typeof zero) => [{ ...totals, model: 'gemini-dashboard-test' }];
        w.__overviewFixture = { snapshot, fail: false, hold: false, resolve: null, failUsage: false, usage: {
            today, yesterday: zero, last_3_days: today, last_7_days: today, last_30_days: month,
            by_model_today: model(today), by_model_yesterday: [], by_model_3_days: model(today), by_model_7_days: model(today), by_model: model(month),
            daily: [{ date, ...today }], hourly: [{ hour: `${date} 03:00`, ...today }], unreadable_databases: 0, recent_performance: null,
        } };
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any = {}) => {
            const fixture = w.__overviewFixture;
            if (command === 'get_local_token_usage') {
                if (fixture.failUsage) throw 'synthetic scan failure';
                return structuredClone(fixture.usage);
            }
            if (command === 'get_api_pricing') return { prices: [], stale: false };
            if (command === 'get_account_dashboard_snapshot') {
                w.__settingsFixture.calls.push({ command, args });
                if (fixture.fail) throw 'synthetic snapshot failure';
                if (fixture.hold) return new Promise(resolve => { fixture.resolve = () => resolve(fixture.snapshot); });
                return structuredClone(fixture.snapshot);
            }
            return original(command, args);
        };
    };
    await page.addInitScript({ content: `(${setupSettingsFixture.toString()})(${JSON.stringify({ language, quotaScope, autoRefresh })});(${install.toString()})((${makeDashboardSnapshot.toString()})(Date.now()),${argon});` });
    await page.goto('/');
}

const quotaWindow = (page: Page, key: string) => page.locator(`[data-quota-window="${key}"]`);
const fact = (page: Page, key: string) => page.locator(`[data-fact="${key}"] dd`).first();
const refresh = async (page: Page) => {
    const button = page.getByRole('button', { name: '刷新', exact: true });
    await button.click();
    await expect(button).toBeEnabled();
};
/** Expected counts in the order total, available, low, unavailable, unknown. */
async function expectAccounts(page: Page, [total, ...counts]: number[]) {
    const strip = page.locator('[data-account-status]');
    for (const [index, key] of ['available', 'lowQuota', 'unavailable', 'unknown'].entries())
        await expect(strip.locator(`[data-status="${key}"] b`)).toHaveText(String(counts[index]));
    await expect(strip.getByText(/^(账号|Accounts) \d+$/)).toHaveText(new RegExp(` ${total}$`));
}

for (const language of ['zh', 'en']) test(`quota averages, account counts and usage share one readable page (${language})`, async ({ page }, info) => {
    await setup(page, { language, argon: true });
    await expectAccounts(page, [5, 2, 1, 1, 1]);
    await expect(page.locator('[data-account-status]')).toContainText('normal@example.invalid');
    // Argon has its own weekly limit, so it never changes the shared averages.
    for (const [key, value] of [['5h', '47'], ['weekly', '33'], ['argon', '10']]) {
        await expect(quotaWindow(page, key)).toContainText(`${value}%`);
        const meter = quotaWindow(page, key).getByRole('meter');
        await expect(meter).toHaveAttribute('aria-valuenow', value);
        expect(await meter.evaluate(el => Math.round(el.firstElementChild!.getBoundingClientRect().width / el.getBoundingClientRect().width * 100))).toBeCloseTo(Number(value), -0.5);
    }
    await expect(page.locator('[data-quota-overview] > div').first()).toHaveAttribute('title', /3\/4/);

    const cell = page.getByRole('cell', { name: 'gemini-dashboard-test', exact: true });
    for (const width of [1440, 1046, 760, 420]) {
        await page.setViewportSize({ width, height: 520 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await page.locator('[data-fact]').evaluateAll(facts => facts.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
        await cell.scrollIntoViewIfNeeded();
        await expect(cell).toBeInViewport();
        await page.screenshot({ path: info.outputPath(`dashboard-${language}-${width}.png`) });
    }
    if (language === 'en') expect(await page.locator('main').innerText()).not.toMatch(/[\u3400-\u9fff]/);
    expect(await page.evaluate(() => (window as any).__settingsFixture.calls.map((call: any) => call.command))).not.toContain('refresh_all_quotas');
});

test('usage follows the date range and keeps quota unchanged', async ({ page }) => {
    await setup(page, { quotaScope: 'gemini' });
    await expect(page.locator('[data-quota-overview] > div').first()).toHaveAttribute('title', /Gemini/);
    await expect(quotaWindow(page, '5h')).toContainText('60%');
    await expect(fact(page, 'average_input')).toHaveText('75K');
    await expect(fact(page, 'request_count')).toHaveText('4');
    await page.getByRole('button', { name: '近 30 天', exact: true }).click();
    await expect(fact(page, 'average_input')).toHaveText('200K');
    await expect(fact(page, 'total_tokens')).toHaveText('1.1M');
    await expect(page.locator('[data-chart-point]')).toHaveCount(30);
    await page.getByRole('button', { name: '昨天', exact: true }).click();
    await expect(fact(page, 'average_input')).toHaveText('—');
    await expect(fact(page, 'total_tokens')).toHaveText('0');
    await expect(page.getByText('当前统计范围内暂无本地生成记录。')).toBeVisible();
    await expect(quotaWindow(page, '5h')).toContainText('60%');
});

test('chart bars are readable by mouse and keyboard', async ({ page }) => {
    await setup(page);
    const detail = page.locator('[data-chart-detail]');
    await expect(page.locator('[data-chart-point]')).toHaveCount(24);
    await page.locator('[data-chart-point$=" 03:00"]').hover();
    await expect(detail).toContainText('03:00 · 301,500 Token');
    await expect(detail).toContainText('4 次请求');
    await page.getByRole('heading', { name: '总览' }).hover();
    await expect(detail).toHaveText('移到柱子上查看明细');
    await page.getByRole('group', { name: /左右方向键/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(detail).toContainText('00:00 · 0 Token');
    await page.keyboard.press('ArrowLeft');
    await expect(detail).toContainText('00:00');
});

test('a failed scan keeps the last usage and says so; gaps in the records are listed', async ({ page }) => {
    await setup(page);
    await expect(fact(page, 'request_count')).toHaveText('4');
    await page.evaluate(() => { (window as any).__overviewFixture.failUsage = true; });
    await refresh(page);
    await expect(page.getByRole('alert')).toContainText('synthetic scan failure');
    await expect(fact(page, 'request_count')).toHaveText('4');
    await page.evaluate(() => {
        const fixture = (window as any).__overviewFixture;
        fixture.failUsage = false;
        Object.assign(fixture.usage, { unreadable_databases: 2, skipped_large_records: 1, skipped_undated_records: 2 });
    });
    await refresh(page);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('[data-usage-gaps] p')).toHaveText([/^2 个/, /^3 条/]);
});

test('quota meters distinguish unused, exhausted and unknown observations', async ({ page }) => {
    await setup(page);
    const quota = page.locator('[data-quota-overview]');
    await expect(quota.getByRole('meter')).toHaveCount(2);
    for (const [remaining, expected] of [[1, '100'], [0, '0']] as const) {
        await page.evaluate(value => {
            (window as any).__overviewFixture.snapshot.accounts.forEach((account: any) =>
                account.quota.groups.forEach((group: any) => group.buckets.forEach((bucket: any) => { bucket.remaining_fraction = value; })));
        }, remaining);
        await refresh(page);
        for (const meter of await quota.getByRole('meter').all()) await expect(meter).toHaveAttribute('aria-valuenow', expected);
    }
    await page.evaluate(() => { (window as any).__overviewFixture.snapshot.accounts.forEach((account: any) => { account.quota.groups = []; }); });
    await refresh(page);
    await expect(quota.getByRole('meter')).toHaveCount(0);
    await expect(quota.getByRole('img')).toHaveCount(2);
    await expect(quotaWindow(page, '5h')).toContainText('—');
    await expect(quotaWindow(page, '5h')).not.toContainText('0%');
});

test('read failure clears cached values, recovery reads locally, and no data is not zero quota', async ({ page }) => {
    await setup(page);
    await expectAccounts(page, [5, 2, 1, 1, 1]);
    const initialCalls = await page.evaluate(() => (window as any).__settingsFixture.calls.length);
    await page.evaluate(() => { (window as any).__overviewFixture.fail = true; });
    await refresh(page);
    await expect(page.locator('[data-account-status]')).toContainText('本机保存的额度读取失败');
    await expect(quotaWindow(page, '5h')).toContainText('—');
    await page.evaluate(() => {
        const f = (window as any).__overviewFixture; f.fail = false;
        f.snapshot.accounts.forEach((account: any) => { account.quota.last_updated -= 3600; account.disabled = false; });
    });
    await refresh(page);
    await expectAccounts(page, [5, 0, 0, 0, 5]);
    await expect(quotaWindow(page, '5h')).toContainText('—');
    const calls = await page.evaluate(() => (window as any).__settingsFixture.calls.map((c: any) => c.command));
    expect(calls.filter((c: string) => c === 'get_account_dashboard_snapshot')).toHaveLength(3);
    expect(calls.slice(initialCalls)).not.toContain('list_accounts'); expect(calls).not.toContain('refresh_all_quotas');
});

test('elapsed freshness expires displayed quota instead of retaining old values', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-06T00:00:00Z') });
    await setup(page);
    await expectAccounts(page, [5, 2, 1, 1, 1]);
    await page.clock.fastForward(16 * 60_000);
    await expectAccounts(page, [5, 0, 0, 1, 4]);
    await expect(quotaWindow(page, '5h')).toContainText('—');
});

test('manual quota observations stay visible after refresh interval when auto_refresh is off', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-06T00:00:00Z') });
    await setup(page, { autoRefresh: false });
    await expectAccounts(page, [5, 3, 1, 1, 0]);
    await page.clock.fastForward(60 * 60_000);
    await expectAccounts(page, [5, 3, 1, 1, 0]);
    await expect(quotaWindow(page, '5h')).toContainText('50%');
});

test('leaving dashboard ignores an old read; returning uses new observations', async ({ page }) => {
    await setup(page);
    await expectAccounts(page, [5, 2, 1, 1, 1]);
    await page.evaluate(() => { (window as any).__overviewFixture.hold = true; });
    await page.getByRole('button', { name: '刷新', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean((window as any).__overviewFixture.resolve))).toBe(true);
    await page.locator('a[href="/settings"]').first().click();
    await page.evaluate(() => {
        const f = (window as any).__overviewFixture; f.hold = false;
        f.snapshot = { ...f.snapshot, indexed_total: 0, loaded_count: 0, accounts: [] }; f.resolve();
    });
    await page.locator('a[href="/"]').first().click();
    await expectAccounts(page, [0, 0, 0, 0, 0]);
    await expect(quotaWindow(page, '5h')).toContainText('—');
});
