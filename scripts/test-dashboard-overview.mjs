import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const config = url(compile('../src/types/config.ts'));
const account = url(compile('../src/utils/accountDashboard.ts'));
const menu = url(compile('../src/utils/menuBarOverview.ts').replaceAll("'./accountDashboard'", JSON.stringify(account)).replaceAll("'../types/config'", JSON.stringify(config)));
const { dashboardOverview } = await import(url(compile('../src/utils/dashboardOverview.ts')
    .replaceAll("'./menuBarOverview'", JSON.stringify(menu)).replaceAll("'../types/config'", JSON.stringify(config))));
const { makeDashboardSnapshot } = await import(url(compile('../tests/ui/dashboard-overview-fixture.ts')));
const pricing = url(compile('../src/utils/modelPricing.ts'));
const { averageRequestInput, chartPoints, modelCosts, pointCost } = await import(url(compile('../src/utils/dashboardUsage.ts')
    .replaceAll("'./modelPricing'", JSON.stringify(pricing))));
const now = Date.parse('2026-10-06T00:00:00Z');
const project = (snapshot, patch = {}, time = now, reserve = 10) => dashboardOverview(snapshot, { quota_scope: 'all', ...patch }, time, 15, reserve);
let passed = 0;
const test = (name, fn) => { fn(); console.log(`PASS ${name}`); passed++; };
test('account status separates low quota from disabled or restricted accounts', () => {
    const result = project(makeDashboardSnapshot(now));
    assert.deepEqual(result.accounts, { total: 5, available: 2, lowQuota: 1, unavailable: 1, unknown: 1 });
});
test('remaining percentages are the same mean the menu shows, including observed zero', () => {
    const result = project(makeDashboardSnapshot(now));
    assert.ok(Math.abs(result.windows['5h'].remaining - 100 * 7 / 15) < 1e-10);
    assert.ok(Math.abs(result.windows.weekly.remaining - 100 / 3) < 1e-10);
    assert.equal(result.windows['5h'].covered, 3); assert.equal(result.windows['5h'].total, 4);
    assert.equal(project(makeDashboardSnapshot(now), { hide_unavailable: false }).windows['5h'].total, 5);
    assert.equal(result.windows['5h'].nextReset, now + 3 * 3600000); assert.equal(result.windows.weekly.nextReset, now + 2 * 86400000);
});
test('scope and reserve affect readiness without changing the quota mean', () => {
    const snapshot = makeDashboardSnapshot(now);
    assert.equal(project(snapshot, { quota_scope: 'gemini' }).windows['5h'].remaining, 60);
    assert.deepEqual(project(snapshot, {}, now, 30).accounts, { total: 5, available: 1, lowQuota: 2, unavailable: 1, unknown: 1 });
    assert.equal(project(snapshot, { quota_scope: 'gemini' }, now, 30).accounts.available, 2);
    assert.deepEqual(project(snapshot, {}, now, NaN).accounts, project(snapshot).accounts);
});
test('missing windows and unreadable/protected accounts stay unknown; known low counts as low', () => {
    const snapshot = makeDashboardSnapshot(now);
    snapshot.accounts[0].quota.groups.forEach(group => group.buckets = group.buckets.filter(bucket => bucket.window === 'weekly'));
    snapshot.accounts[1].protected_models = ['gemini']; snapshot.accounts[2].read_status = 'failed';
    assert.deepEqual(project(snapshot).accounts, { total: 5, available: 0, lowQuota: 1, unavailable: 0, unknown: 4 });
    snapshot.accounts[0].quota.groups[0].buckets[0].remaining_fraction = 0;
    assert.equal(project(snapshot).accounts.lowQuota, 2);
    assert.equal(project(snapshot).accounts.unavailable, 0);
});
test('a partial summary that omits a selected family stays unknown, not available', () => {
    const snapshot = makeDashboardSnapshot(now); snapshot.accounts = [snapshot.accounts[0]]; snapshot.indexed_total = 1;
    const healthy = project(snapshot).accounts;
    assert.equal(healthy.available + healthy.lowQuota, 1);
    // Keep only the Gemini group, as a Gemini-only HTTP 200 summary would.
    snapshot.accounts[0].quota.groups = snapshot.accounts[0].quota.groups.filter(group => !/claude|gpt|3p/i.test(group.display_name + group.buckets.map(bucket => bucket.bucket_id).join(' ')));
    assert.deepEqual(project(snapshot).accounts, { total: 1, available: 0, lowQuota: 0, unavailable: 0, unknown: 1 });
    assert.equal(project(snapshot, { quota_scope: 'gemini' }).accounts.unknown, 0);
});
test('missing all data is unknown, while an empty snapshot reports an accurate zero count', () => {
    const snapshot = makeDashboardSnapshot(now); snapshot.accounts.forEach(account => { account.quota.last_updated -= 3600; account.disabled = false; });
    const result = project(snapshot);
    assert.equal(result.accounts.unknown, 5); assert.equal(result.windows['5h'].remaining, null);
    snapshot.accounts = []; snapshot.indexed_total = 0;
    assert.deepEqual(project(snapshot).accounts, { total: 0, available: 0, lowQuota: 0, unavailable: 0, unknown: 0 });
});
test('ambiguous buckets and invalid future observations cannot report usable quota', () => {
    const snapshot = makeDashboardSnapshot(now); snapshot.accounts = [snapshot.accounts[0]]; snapshot.indexed_total = 1;
    snapshot.accounts[0].quota.groups[1].buckets[0].bucket_id = snapshot.accounts[0].quota.groups[0].buckets[0].bucket_id;
    assert.equal(project(snapshot).windows['5h'].remaining, null); assert.equal(project(snapshot).accounts.unknown, 1);
    snapshot.accounts[0].quota.last_updated = now / 1000 + 301;
    assert.equal(project(snapshot).windows['5h'].remaining, null);
});
test('mean request input includes system/input/cache tokens and pools request counts', () => {
    assert.equal(averageRequestInput({ input_tokens: 100_000, cached_tokens: 200_000, request_count: 4 }), 75_000);
    assert.equal(averageRequestInput({ input_tokens: 7, cached_tokens: 0, request_count: 2 }), 4);
    assert.equal(averageRequestInput({ input_tokens: 0, cached_tokens: 0, request_count: 1 }), 0);
});
test('no request count or invalid input is unknown rather than a zero-sized request', () => {
    for (const totals of [
        { input_tokens: 0, cached_tokens: 0, request_count: 0 },
        { input_tokens: 100, cached_tokens: 0, request_count: 0 },
        { input_tokens: 100, cached_tokens: NaN, request_count: 2 },
        { input_tokens: -1, cached_tokens: 100, request_count: 2 },
    ]) assert.equal(averageRequestInput(totals), null);
});
const tokens = (input_tokens, output_tokens = 0, cached_tokens = 0) => ({ input_tokens, output_tokens, cached_tokens, total_tokens: input_tokens + output_tokens + cached_tokens, request_count: 1 });
test('chart keeps empty hours and days in place, across a month boundary', () => {
    const today = new Date(2026, 9, 1, 15);
    const usage = { hourly: [{ hour: '2026-10-01 03:00', ...tokens(5) }, { hour: '2026-09-30 04:00', ...tokens(7) }], daily: [{ date: '2026-09-30', ...tokens(9) }] };
    const hours = chartPoints(usage, 'today', 'en-US', today);
    assert.equal(hours.length, 24); assert.equal(hours[3].total_tokens, 5); assert.equal(hours[4].total_tokens, 0);
    assert.equal(chartPoints(usage, 'yesterday', 'en-US', today)[4].total_tokens, 7);
    const days = chartPoints(usage, '3d', 'en-US', today);
    assert.deepEqual(days.map(point => [point.key, point.label, point.total_tokens]), [['2026-09-29', '9/29', 0], ['2026-09-30', '9/30', 9], ['2026-10-01', '10/1', 0]]);
    assert.equal(chartPoints(null, '30d', 'en-US', today).length, 30);
});
test('model costs sort by cost, leave unknown models unpriced and add up with the bars', () => {
    const prices = { stale: false, prices: [{ model: 'gemini-2.5-flash', input: 1, output: 2, cached: .5 }, { model: 'gemini-2.5-pro', input: 9, output: 9, cached: 9 }] };
    const models = [{ model: 'mystery', ...tokens(9e6) }, { model: 'gemini-2.5-flash', ...tokens(1e6, 1e6, 2e6) }, { model: 'gemini-2.5-pro', ...tokens(1e6) }];
    const rows = modelCosts(models, prices);
    assert.deepEqual(rows.map(row => [row.model, row.priced, row.costUsd]), [['gemini-2.5-pro', true, 9], ['gemini-2.5-flash', true, 4], ['mystery', false, 0]]);
    assert.ok(Math.abs(rows[0].costShare - 900 / 13) < 1e-10);
    const totals = tokens(11e6, 1e6, 2e6), half = tokens(5.5e6, .5e6, 1e6);
    assert.ok(Math.abs(pointCost(half, totals, models, prices) * 2 - 13) < 1e-10);
    assert.equal(pointCost(tokens(0), tokens(0), [], prices), 0);
});
test('projection does not mutate saved observations or return identifiers and credentials', () => {
    const snapshot = makeDashboardSnapshot(now); const before = JSON.stringify(snapshot);
    const output = JSON.stringify(project(snapshot)); assert.equal(JSON.stringify(snapshot), before);
    assert.doesNotMatch(output, /email|example\.invalid|access_token|refresh_token|pool-|secondary|normal/);
});
console.log(`Dashboard overview: ${passed} passed`);
