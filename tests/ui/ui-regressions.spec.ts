import { expect, test } from '@playwright/test';
import { setupSettingsFixture } from './settings-fixture';

test('refreshing everything says so, and the dialog covers the navigation', async ({ page }) => {
    await page.addInitScript(setupSettingsFixture, { language: 'zh' });
    await page.goto('/accounts');
    await page.getByTitle('刷新所有', { exact: true }).click();
    await expect(page.getByText('确定要刷新所有账号的配额吗？', { exact: false })).toBeVisible();
    const nav = (await page.getByRole('navigation').first().boundingBox())!;
    const covered = await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.modal')), [nav.x + nav.width / 2, nav.y + nav.height - 4]);
    expect(covered).toBe(true);
});

test('the page-size menu shows the automatic size in use', async ({ page }) => {
    await page.addInitScript(setupSettingsFixture, { language: 'zh' });
    await page.addInitScript(() => localStorage.setItem('accounts_view_mode', 'grid'));
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto('/accounts');
    const cards = page.getByRole('checkbox', { name: /^选择账号/ });
    await expect(cards.first()).toBeVisible();
    const size = page.getByRole('combobox').last();
    await expect.poll(async () => Number(await size.inputValue())).toBeLessThan(10);
    await expect(cards).toHaveCount(Math.min(4, Number(await size.inputValue())));
});

test('the first theme click changes the colour shown while following the system', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.addInitScript({ content: `(${setupSettingsFixture.toString()})({ language: 'zh' });(${(() => {
        const w = window as any, original = w.__TAURI_INTERNALS__.invoke;
        let theme = 'system';
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any) => {
            if (command === 'save_config') theme = args.config.theme;
            const result = await original(command, args);
            return command === 'load_config' ? { ...result, theme } : result;
        };
    }).toString()})();` });
    await page.goto('/accounts');
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.getByTitle('切换到深色模式', { exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
});

test('every cost on the dashboard follows the chosen currency', async ({ page }) => {
    await page.addInitScript({ content: `(${setupSettingsFixture.toString()})({ language: 'zh' });(${(() => {
        const w = window as any, original = w.__TAURI_INTERNALS__.invoke;
        const usage = { input_tokens: 1000000, output_tokens: 0, cached_tokens: 0, total_tokens: 1000000, request_count: 1 };
        const models = [{ ...usage, model: 'gemini-2.5-flash' }];
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any) => {
            if (command === 'get_api_pricing') return { prices: [{ model: 'gemini-2.5-flash', input: 1, output: 1, cached: 1 }], fetched_at: 1, stale: false, source: 'fixture' };
            if (command === 'get_local_token_usage') return { today: usage, yesterday: usage, last_3_days: usage, last_7_days: usage, last_30_days: usage,
                by_model_today: models, by_model_yesterday: models, by_model_3_days: models, by_model_7_days: models, by_model: models,
                daily: [], hourly: [], unreadable_databases: 0, generated_at: 1 };
            const result = await original(command, args);
            return command === 'load_config' ? { ...result, quota_valuation: { enabled: true, currency: 'cny', display_mode: 'remaining', usd_to_cny_rate: 7, auto_exchange_rate: false } } : result;
        };
    }).toString()})();` });
    await page.goto('/');
    await expect(page.getByRole('table').getByRole('row').filter({ hasText: 'gemini-2.5-flash' })).toContainText('¥');
    await page.getByRole('button', { name: '预估费用' }).click();
    await expect(page.locator('main')).toContainText('¥');
    expect(await page.locator('main').innerText()).not.toMatch(/\$\d/);
});

test('the dashboard lists every model and says what it could not count', async ({ page }) => {
    await page.addInitScript({ content: `(${setupSettingsFixture.toString()})({ language: 'zh' });(${(() => {
        const w = window as any, original = w.__TAURI_INTERNALS__.invoke;
        const usage = { input_tokens: 10, output_tokens: 0, cached_tokens: 0, total_tokens: 10, request_count: 1 };
        const models = Array.from({ length: 10 }, (_, index) => ({ ...usage, model: `model-${index + 1}` }));
        w.__TAURI_INTERNALS__.invoke = async (command: string, args: any) => command === 'get_local_token_usage'
            ? { today: usage, yesterday: usage, last_3_days: usage, last_7_days: usage, last_30_days: usage,
                by_model_today: models, by_model_yesterday: models, by_model_3_days: models, by_model_7_days: models, by_model: models,
                daily: [], hourly: [], skipped_large_records: 1, skipped_undated_records: 2, unreadable_databases: 0, unsupported_conversations: 4, generated_at: 1 }
            : original(command, args);
    }).toString()})();` });
    await page.goto('/');
    await expect(page.getByTitle('model-10', { exact: true }).first()).toBeAttached();
    const gaps = page.locator('[data-usage-gaps]');
    await expect(gaps).toContainText('4 个对话');
    await expect(gaps).toContainText('3 条生成记录');
    await expect(gaps).not.toContainText('读取失败');
});
