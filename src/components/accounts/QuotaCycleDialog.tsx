import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useConfigStore } from '../../stores/useConfigStore';
import { formatUsdWithRate } from '../../utils/currency';
import { request } from '../../utils/request';
import Dialog from '../ui/Dialog';
import Segmented from '../ui/Segmented';

/** The fields of a stored cycle that this view uses. */
interface CycleRecord {
    cycle_id: string;
    pool: string;
    window: string;
    cycle_start_ts: number;
    reset_ts: number;
    status: string;
    first_observed_remaining: number;
    latest_remaining: number;
    consumed_fraction: number;
    used_usd: number;
    provenance: string;
    delta_total_pct: number | null;
    checkpoints: { ts: number; remaining_fraction: number }[];
}

interface CycleHistory {
    accounts: { account_id: string; email: string; subscription_tier: string | null; records: CycleRecord[] }[];
    usd_to_cny_rate: number;
}

const POOLS: Record<string, string> = { gemini: 'Gemini', third_party: 'Claude / GPT', argon: 'Argon', carbon: 'Carbon' };
const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;
const isWeekly = (record: CycleRecord) => record.window.toLowerCase().includes('week');

/** A change against the last cycle is only shown when both totals were measured and plausible. */
function change(record: CycleRecord): string {
    const value = record.delta_total_pct;
    if (value === null || Math.abs(value) > 100 || !['observed', 'exhausted'].includes(record.provenance)) return '—';
    return `${value > 0 ? '+' : ''}${Math.round(value)}%`;
}

export default function QuotaCycleDialog({ accountId, onClose }: { accountId?: string; onClose: () => void }) {
    const { t, i18n } = useTranslation();
    const currency = useConfigStore(state => state.config?.quota_valuation?.currency) ?? 'usd';
    const [history, setHistory] = useState<CycleHistory | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [account, setAccount] = useState(accountId ?? 'all');
    const [pool, setPool] = useState('all');
    const [window, setWindow] = useState('all');
    const [expanded, setExpanded] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            setHistory(await request<CycleHistory>('get_quota_cycle_history'));
        } catch (failure) {
            setError(String(failure));
        } finally {
            setLoading(false);
        }
    }, []);
    useEffect(() => { void load(); }, [load]);

    const cycles = useMemo(() => (history?.accounts ?? []).flatMap(group => {
        // Free accounts have no 5-hour quota of their own.
        const free = /^free$|starter/i.test(group.subscription_tier ?? '');
        return group.records
            .filter(record => !(free && !isWeekly(record)))
            .map(record => ({ ...record, email: group.email, accountId: group.account_id, key: `${group.account_id}:${record.pool}:${record.cycle_id}` }));
    }).sort((a, b) => b.reset_ts - a.reset_ts), [history]);
    const shown = cycles.filter(cycle => (account === 'all' || cycle.accountId === account)
        && (pool === 'all' || cycle.pool === pool)
        && (window === 'all' || isWeekly(cycle) === (window === 'weekly')));
    const poolsPresent = [...new Set(cycles.map(cycle => cycle.pool))];

    const time = (seconds: number, options: Intl.DateTimeFormatOptions = { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) =>
        seconds > 0 ? new Date(seconds * 1000).toLocaleString(i18n.language.startsWith('zh') ? 'zh-CN' : 'en-US', options) : '—';
    const cost = (usd: number) => usd > 0 ? formatUsdWithRate(usd, currency, history?.usd_to_cny_rate, true) : '—';
    const columns = ['pool', 'period', 'remaining', 'used', 'cost', 'change', 'status'];

    return (
        <Dialog
            title={t('cycle_history.title')}
            titleId="cycle-history-title"
            className="h-[640px] max-w-4xl"
            onClose={onClose}
            showClose
            headerExtra={
                <button type="button" className="btn btn-ghost btn-icon" disabled={loading} aria-label={t('common.refresh')} title={t('common.refresh')} onClick={() => void load()}>
                    <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden />
                </button>
            }
        >
            <div className="flex flex-wrap items-center gap-2 pb-3">
                <select className="field max-w-[260px]" aria-label={t('cycle_history.account')} value={account} onChange={event => setAccount(event.target.value)}>
                    <option value="all">{t('cycle_history.all_accounts')}</option>
                    {(history?.accounts ?? []).map(group => <option key={group.account_id} value={group.account_id}>{group.email}</option>)}
                </select>
                <select className="field" aria-label={t('cycle_history.pool')} value={pool} onChange={event => setPool(event.target.value)}>
                    <option value="all">{t('cycle_history.all_pools')}</option>
                    {poolsPresent.map(id => <option key={id} value={id}>{POOLS[id] ?? id}</option>)}
                </select>
                <Segmented
                    label={t('cycle_history.window')}
                    options={[{ value: 'all', label: t('cycle_history.all_windows') }, { value: '5h', label: t('accounts.window_5h') }, { value: 'weekly', label: t('accounts.window_weekly') }]}
                    value={window}
                    onChange={setWindow}
                />
                {shown.length > 0 && (
                    <span className="ml-auto text-xs text-muted">
                        {t('cycle_history.summary', { count: shown.length, active: shown.filter(cycle => cycle.status === 'active').length, cost: cost(shown.reduce((sum, cycle) => sum + cycle.used_usd, 0)) })}
                    </span>
                )}
            </div>
            {error ? (
                <div role="alert" className="flex items-center gap-3 rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad-text">
                    <p className="min-w-0 flex-1 break-words">{error}</p>
                    <button type="button" className="btn" onClick={() => void load()}>{t('common.retry')}</button>
                </div>
            ) : shown.length === 0 ? (
                <p className="px-4 py-16 text-center text-sm text-muted">{t(loading ? 'common.loading' : 'cycle_history.empty')}</p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] text-left text-sm">
                        <thead className="text-xs text-muted">
                            <tr className="[&>th]:h-8 [&>th]:border-b [&>th]:border-line [&>th]:whitespace-nowrap [&>th]:pr-4 [&>th]:font-normal">
                                <th className="w-8"><span className="sr-only">{t('cycle_history.details')}</span></th>
                                {account === 'all' && <th>{t('accounts.table.account')}</th>}
                                {columns.map(column => <th key={column}>{t(`cycle_history.${column}`)}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map(cycle => {
                                const open = expanded === cycle.key;
                                const Chevron = open ? ChevronDown : ChevronRight;
                                return (
                                    <Fragment key={cycle.key}>
                                        <tr data-cycle={cycle.key} className="[&>td]:h-9 [&>td]:whitespace-nowrap [&>td]:border-b [&>td]:border-line [&>td]:pr-4">
                                            <td>
                                                {cycle.checkpoints.length > 0 && (
                                                    <button type="button" className="btn btn-ghost btn-icon" aria-expanded={open} aria-label={t('cycle_history.details')} title={t('cycle_history.details')} onClick={() => setExpanded(open ? null : cycle.key)}>
                                                        <Chevron className="h-4 w-4" aria-hidden />
                                                    </button>
                                                )}
                                            </td>
                                            {account === 'all' && <td className="max-w-[180px] truncate" title={cycle.email}>{cycle.email}</td>}
                                            <td>{POOLS[cycle.pool] ?? cycle.pool} <span className="text-muted">{t(isWeekly(cycle) ? 'accounts.window_weekly' : 'accounts.window_5h')}</span></td>
                                            <td className="text-muted">{time(cycle.cycle_start_ts)} → {time(cycle.reset_ts)}</td>
                                            <td>{percent(cycle.first_observed_remaining)} → {percent(cycle.latest_remaining)}</td>
                                            <td className="font-semibold">{percent(cycle.consumed_fraction)}</td>
                                            <td>{cost(cycle.used_usd)}</td>
                                            <td>{change(cycle)}</td>
                                            <td className={cycle.status === 'active' ? 'text-accent' : 'text-muted'}>{t(cycle.status === 'active' ? 'cycle_history.active' : 'cycle_history.completed')}</td>
                                        </tr>
                                        {open && (
                                            <tr>
                                                <td />
                                                <td colSpan={8} className="border-b border-line py-2">
                                                    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
                                                        {[...cycle.checkpoints].reverse().map((checkpoint, index) => (
                                                            <li key={index}><span className="text-muted">{time(checkpoint.ts)}</span> {percent(checkpoint.remaining_fraction)}</li>
                                                        ))}
                                                    </ul>
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </Dialog>
    );
}
