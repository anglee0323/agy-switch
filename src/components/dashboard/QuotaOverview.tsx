import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useDashboardOverview } from '../../hooks/useDashboardOverview';
import { useConfigStore } from '../../stores/useConfigStore';
import { DEFAULT_MENU_BAR_PREFERENCES } from '../../types/config';
import { cn } from '../../utils/cn';
import { dashboardOverview } from '../../utils/dashboardOverview';
import { formatTimeRemaining } from '../../utils/format';
import { quotaDisplay } from '../../utils/menuBarOverview';
import { Meter } from '../ui/Meter';

const STATUS_TONE = { available: '', lowQuota: 'text-warn-text', unavailable: 'text-bad-text', unknown: '' } as const;

/** Average remaining quota and account counts, from the same saved observations as the menu bar. */
export default function QuotaOverview({ data }: { data: ReturnType<typeof useDashboardOverview> }) {
    const { t } = useTranslation();
    const config = useConfigStore(state => state.config);
    const preferences = useMemo(() => ({ ...DEFAULT_MENU_BAR_PREFERENCES, ...config?.menu_bar }), [config?.menu_bar]);
    // With automatic refresh off, a manual observation stays valid until its window resets.
    const staleMinutes = config?.auto_refresh === false ? null : config?.refresh_interval;
    const overview = useMemo(() => data.snapshot && dashboardOverview(data.snapshot, preferences, data.now, staleMinutes,
        data.reserve ?? config?.quota_protection.threshold_percentage ?? 10),
    [data.snapshot, data.now, data.reserve, preferences, staleMinutes, config?.quota_protection.threshold_percentage]);

    const scope = t(`local_dashboard.quota_scope_${preferences.quota_scope}`);
    const current = data.snapshot?.accounts.find(account => account.id === data.snapshot?.current_account_id);
    const quotaHint = [
        t('local_dashboard.quota_scope_hint', { scope }),
        t('local_dashboard.quota_left_hint'),
        overview && t('local_dashboard.quota_coverage', { session: overview.windows['5h'].covered, weekly: overview.windows.weekly.covered, total: overview.windows['5h'].total }),
    ].filter(Boolean).join('\n');
    const rows = [
        { key: '5h', remaining: overview?.windows['5h'].remaining ?? null, nextReset: overview?.windows['5h'].nextReset },
        { key: 'weekly', remaining: overview?.windows.weekly.remaining ?? null, nextReset: overview?.windows.weekly.nextReset },
        ...(overview?.argonWeekly.total ? [{ key: 'argon', remaining: overview.argonWeekly.remaining, nextReset: null }] : []),
        ...(overview?.carbonWeekly.total ? [{ key: 'carbon', remaining: overview.carbonWeekly.remaining, nextReset: null }] : []),
    ];

    return (
        <section aria-label={t('local_dashboard.quota')} className="panel" data-quota-overview>
            <div className="grid gap-x-8 gap-y-4 px-5 py-4 sm:grid-cols-2" title={quotaHint}>
                {rows.map(({ key, remaining, nextReset }) => {
                    const label = t(`local_dashboard.quota_left_${key}`);
                    return (
                        <div key={key} data-quota-window={key}>
                            <div className="mb-1.5 flex items-baseline gap-2">
                                <span>{label}</span>
                                {nextReset && nextReset > data.now && <span className="text-xs text-muted">{t('local_dashboard.first_reset', { time: formatTimeRemaining(new Date(nextReset).toISOString()) })}</span>}
                                <span className="ml-auto text-xl font-semibold tracking-tight">{quotaDisplay(remaining)}</span>
                            </div>
                            <Meter value={remaining} label={label} className="h-[7px]" />
                        </div>
                    );
                })}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-line px-5 py-2.5" data-account-status title={overview ? t('local_dashboard.account_status_hint', { scope, threshold: overview.threshold }) : undefined}>
                {overview ? <>
                    {current && <span className="min-w-0 truncate">{t('local_dashboard.current_account')} <b className="font-semibold">{current.custom_label || current.email}</b></span>}
                    <span>{t('local_dashboard.accounts_total')} <b className="font-semibold">{overview.accounts.total}</b></span>
                    {(['available', 'lowQuota', 'unavailable', 'unknown'] as const).map(key => (
                        <span key={key} data-status={key}>{t(`local_dashboard.status_${key}`)} <b className={cn('font-semibold', overview.accounts[key] > 0 && STATUS_TONE[key])}>{overview.accounts[key]}</b></span>
                    ))}
                </> : <span role="status" className={data.failed ? 'text-bad-text' : 'text-muted'}>{t(data.failed ? 'local_dashboard.overview_failed' : 'local_dashboard.overview_loading')}</span>}
            </div>
        </section>
    );
}
