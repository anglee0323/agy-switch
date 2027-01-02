import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { showToast } from '../components/common/ToastContainer';
import QuotaOverview from '../components/dashboard/QuotaOverview';
import UsageOverview from '../components/dashboard/UsageOverview';
import { useDashboardOverview } from '../hooks/useDashboardOverview';
import { useLocalUsage } from '../hooks/useLocalUsage';
import { useConfigStore } from '../stores/useConfigStore';

function Dashboard() {
    const { t, i18n } = useTranslation();
    const quota = useDashboardOverview(useConfigStore(state => Boolean(state.config)));
    const usage = useLocalUsage();
    const time = (timestamp: number) => new Date(timestamp).toLocaleTimeString(i18n.resolvedLanguage === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    // Scan time and the newest record are separate facts: a fresh scan can find old usage.
    const freshness = usage.loading ? t('local_dashboard.scanning')
        : !usage.scannedAt ? t('local_dashboard.waiting_scan')
            : t('local_dashboard.scanned_at', { time: time(usage.scannedAt) })
                + (usage.usage?.last_activity ? t('local_dashboard.data_through', { time: time(usage.usage.last_activity * 1000) }) : '');

    const refresh = async () => {
        void quota.refresh();
        const result = await usage.refresh();
        if (!result) return;
        const dataTime = result.last_activity ? t('local_dashboard.toast_data_time', { time: time(result.last_activity * 1000) }) : '';
        showToast(t('local_dashboard.toast_updated', { dataTime }), 'success');
    };

    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto w-full max-w-[1200px] px-5 pb-6 pt-4">
                <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h1>{t('nav.dashboard')}</h1>
                    <span data-usage-freshness className="ml-auto text-xs text-muted" title={t('local_dashboard.scan_hint')}>{freshness}</span>
                    <button type="button" className="btn" disabled={usage.loading} onClick={() => void refresh()}>
                        <RefreshCw className={`h-4 w-4 ${usage.loading ? 'animate-spin' : ''}`} aria-hidden />
                        {t(usage.loading ? 'common.refreshing' : 'common.refresh')}
                    </button>
                </div>
                <QuotaOverview data={quota} />
                <UsageOverview data={usage} />
            </div>
        </div>
    );
}

export default Dashboard;
