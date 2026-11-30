import type { DashboardSnapshot } from './accountDashboard';
import { aggregateArgon, aggregateCarbon, aggregateMenuBar, menuBarAccount, type QuotaFamily, type QuotaWindow } from './menuBarOverview';
import { DEFAULT_MENU_BAR_PREFERENCES, type MenuBarPreferences } from '../types/config';

/** Read-only projection of the same cached quota observations used by the menu.
 * Unknown observations are never counted as zero or as a failed login. */
export function dashboardOverview(snapshot: DashboardSnapshot, preferences: MenuBarPreferences, now: number, staleMinutes = 15, reserve = 10) {
    const families: QuotaFamily[] = preferences.quota_scope === 'all' ? ['gemini', 'other'] : [preferences.quota_scope];
    const threshold = Number.isFinite(reserve) && reserve >= 1 && reserve <= 99 ? reserve : 10;
    const views = snapshot.accounts.map(account => menuBarAccount(account, now, staleMinutes));
    let available = 0, lowQuota = 0, unavailable = 0;
    for (const view of views) {
        if (view.account.read_status !== 'loaded') continue;
        if (!view.switchable) { unavailable++; continue; }
        const valuesByWindow = (['5h', 'weekly'] as const).map(window =>
            families.map(family => view.windows[window][family].remaining).filter((value): value is number => value !== null));
        const known = valuesByWindow.flat();
        if (known.some(value => value <= threshold)) lowQuota++;
        else if (valuesByWindow.every(windowValues => windowValues.length > 0)) available++;
    }
    const total = snapshot.indexed_total;
    const accounts = { total, available, lowQuota, unavailable, unknown: Math.max(0, total - available - lowQuota - unavailable) };
    const visible = views.filter(view => !(preferences.hide_unavailable ?? DEFAULT_MENU_BAR_PREFERENCES.hide_unavailable) || view.switchable);
    const windows = Object.fromEntries((['5h', 'weekly'] as const).map(window => {
        const summary = aggregateMenuBar(visible, preferences.quota_scope, window, threshold);
        return [window, { ...summary, used: summary.remaining === null ? null : 100 - summary.remaining }];
    })) as Record<QuotaWindow, ReturnType<typeof aggregateMenuBar> & { used: number | null }>;
    return { accounts, windows, threshold, argonWeekly: aggregateArgon(preferences.quota_scope === 'other' ? [] : visible), carbonWeekly: aggregateCarbon(preferences.quota_scope === 'other' ? [] : visible) };
}
