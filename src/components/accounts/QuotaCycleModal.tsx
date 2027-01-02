import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    Activity,
    AlertCircle,
    BarChart3,
    Calendar,
    ChevronDown,
    ChevronRight,
    Clock,
    DollarSign,
    Filter,
    Layers,
    RefreshCw,
    TrendingDown,
    TrendingUp,
    X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { request } from '../../utils/request';
import { cn } from '../../utils/cn';
import { formatCurrencyCompact } from '../../utils/currency';
import { useConfigStore } from '../../stores/useConfigStore';

export interface RawCycleCheckpoint {
    ts?: number;
    timestamp?: number;
    remaining_fraction: number;
    delta_fraction?: number;
}

export interface CycleCheckpoint {
    timestamp: number;
    remaining_fraction: number;
    delta_fraction: number;
}

export interface RawQuotaCycleRecord {
    cycle_id: string;
    account_id: string;
    pool: string;
    window: string;
    cycle_start_ts?: number;
    start_time?: string;
    reset_ts?: number;
    reset_time: string;
    first_observed_remaining: number;
    latest_remaining: number;
    min_remaining: number;
    consumed_fraction: number;
    last_delta_fraction: number;
    sample_count: number;
    status: string;
    provenance?: string;
    used_usd?: number;
    estimated_total_usd?: number | null;
    prev_cycle_total_usd?: number | null;
    delta_total_usd?: number | null;
    delta_total_pct?: number | null;
    checkpoints?: RawCycleCheckpoint[];
    email?: string;
    subscription_tier?: string;
}

export interface QuotaCycleRecord {
    row_key: string;
    cycle_id: string;
    account_id: string;
    pool: 'gemini' | 'third_party' | 'argon' | 'carbon' | 'unknown';
    window: string;
    start_time: string;
    reset_time: string;
    reset_ts: number;
    first_observed_remaining: number;
    latest_remaining: number;
    min_remaining: number;
    consumed_fraction: number;
    last_delta_fraction: number;
    sample_count: number;
    status: 'active' | 'completed';
    provenance?: string;
    used_usd?: number;
    estimated_total_usd?: number;
    prev_cycle_total_usd?: number;
    delta_total_usd?: number;
    delta_total_pct?: number;
    checkpoints: CycleCheckpoint[];
    email?: string;
    subscription_tier?: string;
}

export interface RawQuotaCycleAccountGroup {
    account_id: string;
    email: string;
    subscription_tier?: string | null;
    records: RawQuotaCycleRecord[];
}

export interface QuotaCycleAccountSummary {
    account_id: string;
    email: string;
    total_cycles: number;
    active_cycles: number;
    total_consumed_usd: number;
    latest_reset_time?: string;
}

export interface QuotaCycleHistoryResponse {
    accounts?: RawQuotaCycleAccountGroup[];
    cycles?: RawQuotaCycleRecord[];
    accounts_summary?: QuotaCycleAccountSummary[];
    currency: 'usd' | 'cny' | 'both' | string;
    usd_to_cny_rate: number;
    fetched_at?: number;
    queried_at?: number;
}

function normalizePool(pool: string): 'gemini' | 'third_party' | 'argon' | 'carbon' | 'unknown' {
    const lower = (pool || '').toLowerCase();
    if (lower === 'gemini') return 'gemini';
    if (lower === 'third_party' || lower === '3p') return 'third_party';
    if (lower === 'argon') return 'argon';
    if (lower === 'carbon') return 'carbon';
    return 'unknown';
}

function formatPoolLabel(pool: QuotaCycleRecord['pool']): string {
    switch (pool) {
        case 'gemini':
            return 'Gemini';
        case 'third_party':
            return 'Claude / GPT';
        case 'argon':
            return 'Gemini 4 Argon';
        case 'carbon':
            return 'Gemini 4 Carbon';
        default:
            return pool;
    }
}

function formatPoolShort(pool: QuotaCycleRecord['pool']): string {
    switch (pool) {
        case 'gemini':
            return 'Gem';
        case 'third_party':
            return '3P';
        case 'argon':
            return 'Arg';
        case 'carbon':
            return 'Cbn';
        default:
            return pool.slice(0, 3);
    }
}

function normalizeRecord(
    rec: RawQuotaCycleRecord,
    accountId: string,
    email?: string,
    subscriptionTier?: string | null
): QuotaCycleRecord {
    const pool = normalizePool(rec.pool);
    const windowNorm = (rec.window || '').toLowerCase().includes('week') ? 'weekly' : '5h';
    const startTime =
        rec.start_time ||
        (rec.cycle_start_ts && rec.cycle_start_ts > 0
            ? new Date(rec.cycle_start_ts * 1000).toISOString()
            : '');
    const resetTs =
        rec.reset_ts ??
        (rec.reset_time ? Math.floor(new Date(rec.reset_time).getTime() / 1000) || 0 : 0);

    const rawCheckpoints = Array.isArray(rec.checkpoints) ? rec.checkpoints : [];
    const checkpoints: CycleCheckpoint[] = rawCheckpoints
        .map((cp, idx) => {
            const prev =
                idx > 0 ? rawCheckpoints[idx - 1].remaining_fraction : rec.first_observed_remaining;
            const delta =
                cp.delta_fraction ?? (idx === 0 ? 0 : cp.remaining_fraction - prev);
            return {
                timestamp: cp.timestamp ?? cp.ts ?? 0,
                remaining_fraction: cp.remaining_fraction,
                delta_fraction: delta,
            };
        })
        .reverse();

    const trustworthyDeltaPct =
        (rec.provenance === 'observed' || rec.provenance === 'exhausted') &&
        rec.delta_total_pct != null &&
        Math.abs(rec.delta_total_pct) <= 100
            ? rec.delta_total_pct
            : undefined;

    return {
        row_key: `${accountId}:${pool}:${rec.cycle_id}`,
        cycle_id: rec.cycle_id,
        account_id: accountId,
        pool,
        window: windowNorm,
        start_time: startTime,
        reset_time: rec.reset_time,
        reset_ts: resetTs,
        first_observed_remaining: rec.first_observed_remaining,
        latest_remaining: rec.latest_remaining,
        min_remaining: rec.min_remaining,
        consumed_fraction: rec.consumed_fraction,
        last_delta_fraction: rec.last_delta_fraction,
        sample_count: rec.sample_count,
        status: rec.status === 'completed' ? 'completed' : 'active',
        provenance: rec.provenance,
        used_usd: rec.used_usd ?? 0,
        estimated_total_usd: rec.estimated_total_usd ?? undefined,
        prev_cycle_total_usd: rec.prev_cycle_total_usd ?? undefined,
        delta_total_usd:
            trustworthyDeltaPct != null ? (rec.delta_total_usd ?? undefined) : undefined,
        delta_total_pct: trustworthyDeltaPct,
        checkpoints,
        email: email || rec.email,
        subscription_tier: (subscriptionTier ?? rec.subscription_tier) || undefined,
    };
}

interface QuotaCycleModalProps {
    isOpen: boolean;
    onClose: () => void;
    initialAccountId?: string;
}

export default function QuotaCycleModal({
    isOpen,
    onClose,
    initialAccountId,
}: QuotaCycleModalProps) {
    const { i18n } = useTranslation();
    const isZh = i18n.language.startsWith('zh');
    const { config } = useConfigStore();
    const currencyMode = (config?.quota_valuation?.currency ?? 'usd') as 'usd' | 'cny' | 'both';

    const [loading, setLoading] = useState(false);
    const [data, setData] = useState<QuotaCycleHistoryResponse | null>(null);
    const [error, setError] = useState<string | null>(null);

    // 过滤条件
    const [selectedAccount, setSelectedAccount] = useState<string>(initialAccountId || 'all');
    const [selectedPool, setSelectedPool] = useState<string>('all');
    const [selectedWindow, setSelectedWindow] = useState<string>('all');
    const [selectedStatus, setSelectedStatus] = useState<string>('all');

    // 展开检查点详情的行 (使用跨账号唯一 row_key)
    const [expandedCycleKey, setExpandedCycleKey] = useState<string | null>(null);

    const loadData = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const resp = await request<QuotaCycleHistoryResponse>('get_quota_cycle_history', {});
            setData(resp);
        } catch (err: any) {
            setError(err?.toString() || 'Failed to fetch cycle history');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (isOpen) {
            setSelectedAccount(initialAccountId || 'all');
            setExpandedCycleKey(null);
            loadData();
        }
    }, [isOpen, initialAccountId, loadData]);

    // 将后端按账号分组的 records 或兼容 cycles 扁平化
    const { allCycles, accountsSummary } = useMemo(() => {
        if (!data) {
            return { allCycles: [] as QuotaCycleRecord[], accountsSummary: [] as QuotaCycleAccountSummary[] };
        }

        const cycles: QuotaCycleRecord[] = [];
        const summaries: QuotaCycleAccountSummary[] = [];

        if (Array.isArray(data.accounts)) {
            for (const acc of data.accounts) {
                const tierLower = (acc.subscription_tier || '').toLowerCase();
                const isFreeTier = tierLower === 'free' || tierLower.includes('starter');
                const accCycles: QuotaCycleRecord[] = [];

                for (const rec of acc.records || []) {
                    const norm = normalizeRecord(rec, acc.account_id, acc.email, acc.subscription_tier);
                    if (isFreeTier && norm.window === '5h') {
                        continue;
                    }
                    accCycles.push(norm);
                    cycles.push(norm);
                }

                if (accCycles.length > 0) {
                    summaries.push({
                        account_id: acc.account_id,
                        email: acc.email,
                        total_cycles: accCycles.length,
                        active_cycles: accCycles.filter(c => c.status === 'active').length,
                        total_consumed_usd: accCycles.reduce((s, c) => s + (c.used_usd ?? 0), 0),
                        latest_reset_time: accCycles[0]?.reset_time,
                    });
                }
            }
        } else if (Array.isArray(data.cycles)) {
            const accMap = new Map<string, QuotaCycleAccountSummary>();
            for (const rec of data.cycles) {
                const norm = normalizeRecord(rec, rec.account_id, rec.email, rec.subscription_tier);
                cycles.push(norm);
                const existing = accMap.get(norm.account_id) || {
                    account_id: norm.account_id,
                    email: norm.email || norm.account_id.slice(0, 8),
                    total_cycles: 0,
                    active_cycles: 0,
                    total_consumed_usd: 0,
                };
                existing.total_cycles += 1;
                if (norm.status === 'active') existing.active_cycles += 1;
                existing.total_consumed_usd += norm.used_usd ?? 0;
                accMap.set(norm.account_id, existing);
            }
            summaries.push(...(data.accounts_summary || Array.from(accMap.values())));
        }

        cycles.sort((a, b) => b.reset_ts - a.reset_ts);
        return { allCycles: cycles, accountsSummary: summaries };
    }, [data]);

    // 过滤后的周期列表
    const filteredCycles = useMemo(() => {
        return allCycles.filter(c => {
            if (selectedAccount !== 'all' && c.account_id !== selectedAccount) return false;
            if (selectedPool !== 'all' && c.pool !== selectedPool) return false;
            if (selectedWindow !== 'all') {
                const isWeekly = c.window.toLowerCase().includes('week');
                if (selectedWindow === 'weekly' && !isWeekly) return false;
                if (selectedWindow === '5h' && isWeekly) return false;
            }
            if (selectedStatus !== 'all' && c.status !== selectedStatus) return false;
            return true;
        });
    }, [allCycles, selectedAccount, selectedPool, selectedWindow, selectedStatus]);

    // 汇总指标计算
    const metrics = useMemo(() => {
        if (allCycles.length === 0) {
            return {
                totalCycles: 0,
                activeCycles: 0,
                totalConsumedUsd: 0,
                totalConsumedCny: 0,
                totalCheckpoints: 0,
                avgDeltaPct: 0,
            };
        }
        const active = filteredCycles.filter(c => c.status === 'active').length;
        const totalUsedUsd = filteredCycles.reduce((sum, c) => sum + (c.used_usd ?? 0), 0);
        const rate = data?.usd_to_cny_rate || 7.2;
        const totalCheckpoints = filteredCycles.reduce((sum, c) => sum + (c.checkpoints?.length || 0), 0);

        const cyclesWithDelta = filteredCycles.filter(c => c.delta_total_pct != null);
        const avgDelta = cyclesWithDelta.length > 0
            ? cyclesWithDelta.reduce((sum, c) => sum + (c.delta_total_pct ?? 0), 0) / cyclesWithDelta.length
            : 0;

        return {
            totalCycles: filteredCycles.length,
            activeCycles: active,
            totalConsumedUsd: totalUsedUsd,
            totalConsumedCny: totalUsedUsd * rate,
            totalCheckpoints,
            avgDeltaPct: avgDelta,
        };
    }, [allCycles.length, filteredCycles, data?.usd_to_cny_rate]);

    // 趋势图展示的最近 10 个周期
    const chartCycles = useMemo(() => {
        return [...filteredCycles].slice(0, 10).reverse();
    }, [filteredCycles]);

    // 格式化时间辅助函数
    const formatTime = (isoString?: string) => {
        if (!isoString) return '—';
        try {
            const d = new Date(isoString);
            return d.toLocaleString(isZh ? 'zh-CN' : 'en-US', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            });
        } catch {
            return isoString;
        }
    };

    if (!isOpen) return null;

    return createPortal(
        <div
            className="modal modal-open z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm"
            style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 }}
        >
            {/* Draggable Top Region */}
            <div data-tauri-drag-region className="fixed top-0 left-0 right-0 h-8 z-[1]" />

            {/* Click outside to close */}
            <div className="absolute inset-0 z-[0]" onClick={onClose} />

            <div className="bg-surface text-fg rounded-2xl shadow-2xl w-full max-w-5xl p-6 relative z-[10] m-4 max-h-[94vh] flex flex-col border border-line">
                {/* 1. Header */}
                <div className="flex items-center justify-between pb-3.5 border-b border-line shrink-0">
                    <div>
                        <div className="flex items-center gap-2">
                            <h3 className="font-bold text-lg text-fg flex items-center gap-2">
                                <Activity className="w-5 h-5 text-accent" />
                                {isZh ? '周期额度变化与消耗统计' : 'Quota Cycle History & Analytics'}
                            </h3>
                            <span className="text-xs px-2 py-0.5 rounded-full bg-accent-soft text-accent font-mono font-medium border border-accent">
                                5h / Weekly
                            </span>
                        </div>
                        <p className="text-xs text-muted mt-1">
                            {isZh
                                ? '自动记录账号在各重置周期内的起始余量、实际消耗幅度、检查点采样与环比变化'
                                : 'Tracks initial quota, real usage deltas, checkpoints, and cycle-over-cycle changes'}
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={loadData}
                            disabled={loading}
                            className="p-2 rounded-xl text-muted hover:text-fg hover:bg-sunk transition-colors"
                            title={isZh ? '刷新历史数据' : 'Refresh'}
                        >
                            <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
                        </button>
                        <button
                            onClick={onClose}
                            className="p-2 rounded-xl text-muted hover:text-fg hover:bg-sunk transition-colors"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                {/* 2. 4 张统计汇总卡 */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 my-3.5 shrink-0">
                    {/* 卡 1：监控周期数 */}
                    <div className="p-3 rounded-xl bg-sunk border border-line">
                        <div className="flex items-center justify-between text-xs text-muted">
                            <span>{isZh ? '监控周期数' : 'Monitored Cycles'}</span>
                            <Calendar className="w-4 h-4 text-accent" />
                        </div>
                        <div className="mt-1.5 flex items-baseline gap-1.5">
                            <span className="text-xl font-bold font-mono text-fg">
                                {metrics.totalCycles}
                            </span>
                            <span className="text-xs text-muted">
                                ({isZh ? `活跃 ${metrics.activeCycles}` : `Active ${metrics.activeCycles}`})
                            </span>
                        </div>
                    </div>

                    {/* 卡 2：累计消耗费用 */}
                    <div className="p-3 rounded-xl bg-sunk border border-line">
                        <div className="flex items-center justify-between text-xs text-muted">
                            <span>{isZh ? '累计周期消耗' : 'Total Consumed'}</span>
                            <DollarSign className="w-4 h-4 text-ok-text" />
                        </div>
                        <div className="mt-1.5 flex items-baseline gap-1.5">
                            <span className="text-xl font-bold font-mono text-fg">
                                {formatCurrencyCompact(metrics.totalConsumedUsd, metrics.totalConsumedCny, currencyMode)}
                            </span>
                        </div>
                    </div>

                    {/* 卡 3：平均环比变化 */}
                    <div className="p-3 rounded-xl bg-sunk border border-line">
                        <div className="flex items-center justify-between text-xs text-muted">
                            <span>{isZh ? '平均环比变动' : 'Avg. CoC Delta'}</span>
                            {metrics.avgDeltaPct >= 0 ? (
                                <TrendingUp className="w-4 h-4 text-warn-text" />
                            ) : (
                                <TrendingDown className="w-4 h-4 text-ok-text" />
                            )}
                        </div>
                        <div className="mt-1.5 flex items-baseline gap-1.5">
                            <span
                                className={cn(
                                    'text-xl font-bold font-mono',
                                    metrics.avgDeltaPct > 0
                                        ? 'text-bad-text'
                                        : metrics.avgDeltaPct < 0
                                        ? 'text-ok-text'
                                        : 'text-muted'
                                )}
                            >
                                {metrics.avgDeltaPct > 0 ? `+${metrics.avgDeltaPct.toFixed(1)}%` : `${metrics.avgDeltaPct.toFixed(1)}%`}
                            </span>
                            <span className="text-xs text-muted">
                                {isZh ? '跨周期基准' : 'vs prev'}
                            </span>
                        </div>
                    </div>

                    {/* 卡 4：采样检查点 */}
                    <div className="p-3 rounded-xl bg-sunk border border-line">
                        <div className="flex items-center justify-between text-xs text-muted">
                            <span>{isZh ? '有效检查点' : 'Checkpoints'}</span>
                            <Layers className="w-4 h-4 text-accent" />
                        </div>
                        <div className="mt-1.5 flex items-baseline gap-1.5">
                            <span className="text-xl font-bold font-mono text-fg">
                                {metrics.totalCheckpoints}
                            </span>
                            <span className="text-xs text-muted">
                                {isZh ? '防刷屏去重' : 'Filtered'}
                            </span>
                        </div>
                    </div>
                </div>

                {/* 3. 周期额度变化与消耗趋势可视化柱状图（纯 Tailwind 样式） */}
                {chartCycles.length > 0 && (
                    <div className="p-3 mb-3 rounded-xl bg-sunk border border-line shrink-0">
                        <div className="flex items-center justify-between text-xs font-semibold text-fg mb-2">
                            <span className="flex items-center gap-1.5">
                                <BarChart3 className="w-3.5 h-3.5 text-accent" />
                                {isZh ? '近期周期消耗深度对比图' : 'Recent Cycle Consumption Trend'}
                            </span>
                            <span className="text-xs text-muted font-normal">
                                {isZh ? '柱高代表周期内已消耗额度占比 (%)' : 'Bar height shows consumed fraction (%)'}
                            </span>
                        </div>
                        <div className="h-20 flex items-end gap-2 pt-2 px-1">
                            {chartCycles.map((cycle) => {
                                const consumedPct = Math.round(cycle.consumed_fraction * 100);
                                const barHeight = Math.max(8, Math.min(100, consumedPct));
                                const rate = data?.usd_to_cny_rate || 7.2;
                                const costStr = cycle.used_usd != null && cycle.used_usd > 0
                                    ? formatCurrencyCompact(cycle.used_usd, cycle.used_usd * rate, currencyMode)
                                    : '0';

                                return (
                                    <div
                                        key={cycle.row_key}
                                        className="flex-1 flex flex-col items-center gap-1 group relative h-full justify-end"
                                        title={`${cycle.email ? `${cycle.email}\n` : ''}${formatPoolLabel(cycle.pool)} (${cycle.window === 'weekly' ? (isZh ? '周配额' : 'Weekly') : '5H'})\n${isZh ? '已消耗' : 'Consumed'}: ${consumedPct}% (${costStr})\n${formatTime(cycle.reset_time)}`}
                                    >
                                        <div className="text-xs font-mono text-muted opacity-80 group-hover:opacity-100 font-semibold">
                                            {consumedPct}%
                                        </div>
                                        <div className="w-full bg-track rounded-t-md overflow-hidden flex flex-col justify-end" style={{ height: '52px' }}>
                                            <div
                                                className={cn(
                                                    'w-full rounded-t-md transition-all duration-300',
                                                    consumedPct > 60
                                                        ? 'bg-bad'
                                                        : consumedPct > 20
                                                        ? 'bg-warn'
                                                        : 'bg-ok'
                                                )}
                                                style={{ height: `${barHeight}%` }}
                                            />
                                        </div>
                                        <div className="text-[8px] font-mono text-muted truncate w-full text-center">
                                            {formatPoolShort(cycle.pool)}·{cycle.window === 'weekly' ? (isZh ? '周' : 'W') : '5H'}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* 4. 过滤器工具栏（包含窗口过滤：全部 / 5H / 周配额） */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                        {/* 账号下拉 */}
                        <div className="flex items-center gap-1.5 text-xs text-muted">
                            <Filter className="w-3.5 h-3.5" />
                            <select
                                value={selectedAccount}
                                onChange={e => setSelectedAccount(e.target.value)}
                                className="px-2.5 py-1 rounded-lg text-xs bg-sunk border-none font-medium text-fg focus:ring-1 focus:ring-accent"
                            >
                                <option value="all">{isZh ? '全部账号' : 'All Accounts'}</option>
                                {accountsSummary.map(a => (
                                    <option key={a.account_id} value={a.account_id}>
                                        {a.email} ({a.total_cycles})
                                    </option>
                                ))}
                            </select>
                        </div>

                        {/* 窗口类型过滤（5H / 周配额） */}
                        <div className="flex items-center gap-1 bg-sunk p-0.5 rounded-lg text-xs">
                            {[
                                { id: 'all', label: isZh ? '全部窗口' : 'All Windows' },
                                { id: '5h', label: '5H' },
                                { id: 'weekly', label: isZh ? '周配额' : 'Weekly' },
                            ].map(item => (
                                <button
                                    key={item.id}
                                    onClick={() => setSelectedWindow(item.id)}
                                    className={cn(
                                        'px-2 py-1 rounded-md transition-colors font-medium',
                                        selectedWindow === item.id
                                            ? 'bg-surface text-accent shadow-sm'
                                            : 'text-muted hover:text-fg'
                                    )}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>

                        {/* 配额池类型过滤 */}
                        <div className="flex items-center gap-1 bg-sunk p-0.5 rounded-lg text-xs">
                            {[
                                { id: 'all', label: isZh ? '全部池' : 'All Pools' },
                                { id: 'gemini', label: 'Gemini' },
                                { id: 'third_party', label: isZh ? '第三方' : '3rd Party' },
                                { id: 'argon', label: 'Argon' },
                                { id: 'carbon', label: 'Carbon' },
                            ].map(item => (
                                <button
                                    key={item.id}
                                    onClick={() => setSelectedPool(item.id)}
                                    className={cn(
                                        'px-2 py-1 rounded-md transition-colors font-medium',
                                        selectedPool === item.id
                                            ? 'bg-surface text-accent shadow-sm'
                                            : 'text-muted hover:text-fg'
                                    )}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>

                        {/* 状态过滤 */}
                        <div className="flex items-center gap-1 bg-sunk p-0.5 rounded-lg text-xs">
                            {[
                                { id: 'all', label: isZh ? '全部状态' : 'All' },
                                { id: 'active', label: isZh ? '进行中' : 'Active' },
                                { id: 'completed', label: isZh ? '已归档' : 'Archived' },
                            ].map(item => (
                                <button
                                    key={item.id}
                                    onClick={() => setSelectedStatus(item.id)}
                                    className={cn(
                                        'px-2 py-1 rounded-md transition-colors font-medium',
                                        selectedStatus === item.id
                                            ? 'bg-surface text-accent shadow-sm'
                                            : 'text-muted hover:text-fg'
                                    )}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {/* 5. 周期流水表格 */}
                <div className="flex-1 overflow-y-auto min-h-0 border border-line rounded-xl">
                    {loading && filteredCycles.length === 0 ? (
                        <div className="flex items-center justify-center p-10 text-sm text-muted">
                            <RefreshCw className="w-5 h-5 animate-spin mr-2 text-accent" />
                            {isZh ? '正在载入周期流水…' : 'Loading cycle ledger…'}
                        </div>
                    ) : error ? (
                        <div className="flex items-center justify-center p-10 text-sm text-bad-text gap-2">
                            <AlertCircle className="w-5 h-5" />
                            <span>{error}</span>
                        </div>
                    ) : filteredCycles.length === 0 ? (
                        <div className="flex flex-col items-center justify-center p-10 text-center text-muted">
                            <Activity className="w-10 h-10 stroke-1 mb-2 opacity-50" />
                            <p className="text-sm font-medium text-muted">
                                {isZh ? '暂无周期历史记录' : 'No cycle history yet'}
                            </p>
                            <p className="text-xs text-muted mt-1 max-w-sm">
                                {isZh
                                    ? '系统已自动建立周期账本，刷新配额或产生模型调用后即可看到完整变动。'
                                    : 'The ledger will automatically capture quota changes after refreshing or consuming quota.'}
                            </p>
                        </div>
                    ) : (
                        <table className="w-full text-left text-xs border-collapse">
                            <thead className="bg-sunk text-muted sticky top-0 backdrop-blur-sm z-10 border-b border-line font-semibold">
                                <tr>
                                    <th className="py-2.5 px-3 w-8"></th>
                                    <th className="py-2.5 px-3">{isZh ? '账号' : 'Account'}</th>
                                    <th className="py-2.5 px-3">{isZh ? '配额池 / 窗口' : 'Pool / Window'}</th>
                                    <th className="py-2.5 px-3">{isZh ? '周期时段' : 'Cycle Time'}</th>
                                    <th className="py-2.5 px-3">{isZh ? '余量起始 → 最新' : 'Quota Range'}</th>
                                    <th className="py-2.5 px-3">{isZh ? '累计消耗' : 'Consumed'}</th>
                                    <th className="py-2.5 px-3">{isZh ? '估值费用' : 'Valuation'}</th>
                                    <th className="py-2.5 px-3">{isZh ? '环比上期' : 'vs Previous'}</th>
                                    <th className="py-2.5 px-3">{isZh ? '状态' : 'Status'}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line font-mono text-xs">
                                {filteredCycles.map(cycle => {
                                    const isExpanded = expandedCycleKey === cycle.row_key;
                                    const startPct = Math.round(cycle.first_observed_remaining * 100);
                                    const latestPct = Math.round(cycle.latest_remaining * 100);
                                    const consumedPct = Math.round(cycle.consumed_fraction * 100);
                                    const deltaPct = cycle.delta_total_pct != null ? Math.round(cycle.delta_total_pct) : null;
                                    const rate = data?.usd_to_cny_rate || 7.2;
                                    const usedCny = (cycle.used_usd ?? 0) * rate;
                                    const isWeekly = cycle.window === 'weekly';

                                    return (
                                        <React.Fragment key={cycle.row_key}>
                                            <tr
                                                onClick={() => setExpandedCycleKey(isExpanded ? null : cycle.row_key)}
                                                className="hover:bg-sunk cursor-pointer transition-colors"
                                            >
                                                <td className="py-2 px-3 text-muted">
                                                    {cycle.checkpoints?.length > 0 ? (
                                                        isExpanded ? (
                                                            <ChevronDown className="w-3.5 h-3.5" />
                                                        ) : (
                                                            <ChevronRight className="w-3.5 h-3.5" />
                                                        )
                                                    ) : null}
                                                </td>
                                                <td className="py-2 px-3 truncate max-w-[140px] font-sans font-medium text-fg">
                                                    <span title={cycle.email || cycle.account_id}>
                                                        {cycle.email || cycle.account_id.slice(0, 8)}
                                                    </span>
                                                    {cycle.subscription_tier && (
                                                        <span className="ml-1 text-xs px-1 py-0.2 rounded bg-track text-muted uppercase">
                                                            {cycle.subscription_tier}
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="py-2 px-3">
                                                    <span className="font-semibold text-fg">
                                                        {formatPoolLabel(cycle.pool)}
                                                    </span>
                                                    <span
                                                        className={cn(
                                                            'ml-1.5 text-xs px-1 py-0.2 rounded font-medium border',
                                                            isWeekly
                                                                ? 'bg-accent text-accent border-accent'
                                                                : 'bg-accent text-accent border-accent'
                                                        )}
                                                    >
                                                        {isWeekly ? (isZh ? '周配额' : 'Weekly') : '5H'}
                                                    </span>
                                                </td>
                                                <td className="py-2 px-3 text-muted">
                                                    <span>{formatTime(cycle.start_time)}</span>
                                                    <span className="mx-1 text-muted">→</span>
                                                    <span>{formatTime(cycle.reset_time)}</span>
                                                </td>
                                                <td className="py-2 px-3">
                                                    <span className="text-muted">{startPct}%</span>
                                                    <span className="mx-1 text-muted">→</span>
                                                    <span className="font-bold text-fg">
                                                        {latestPct}%
                                                    </span>
                                                </td>
                                                <td className="py-2 px-3 font-semibold text-bad-text">
                                                    {consumedPct > 0 ? `-${consumedPct}%` : '0%'}
                                                    {cycle.last_delta_fraction !== 0 && (
                                                        <span className="text-xs font-normal opacity-75 ml-1">
                                                            ({cycle.last_delta_fraction < 0 ? `↓${Math.round(Math.abs(cycle.last_delta_fraction) * 100)}%` : `↑${Math.round(cycle.last_delta_fraction * 100)}%`})
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="py-2 px-3 text-fg">
                                                    {cycle.used_usd != null && cycle.used_usd > 0
                                                        ? formatCurrencyCompact(cycle.used_usd, usedCny, currencyMode)
                                                        : '—'}
                                                </td>
                                                <td className="py-2 px-3">
                                                    {deltaPct != null ? (
                                                        <span
                                                            className={cn(
                                                                'px-1.5 py-0.5 rounded text-xs font-semibold border',
                                                                deltaPct > 0
                                                                    ? 'text-bad-text bg-bad border-bad'
                                                                    : deltaPct < 0
                                                                    ? 'text-ok-text bg-ok border-ok'
                                                                    : 'text-muted bg-fg border-line'
                                                            )}
                                                        >
                                                            {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
                                                        </span>
                                                    ) : (
                                                        <span className="text-muted">—</span>
                                                    )}
                                                </td>
                                                <td className="py-2 px-3">
                                                    {cycle.status === 'active' ? (
                                                        <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-ok-soft text-ok-text border border-ok">
                                                            {isZh ? '进行中' : 'Active'}
                                                        </span>
                                                    ) : (
                                                        <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-sunk text-muted">
                                                            {isZh ? '已归档' : 'Archived'}
                                                        </span>
                                                    )}
                                                </td>
                                            </tr>

                                            {/* 展开的检查点详细轨迹 */}
                                            {isExpanded && cycle.checkpoints?.length > 0 && (
                                                <tr className="bg-sunk">
                                                    <td colSpan={9} className="p-3 pl-8">
                                                        <div className="text-xs font-sans font-medium text-muted mb-1.5 flex items-center gap-1.5">
                                                            <Clock className="w-3.5 h-3.5 text-accent" />
                                                            <span>{isZh ? '本周期采样检查点轨迹 (最新在前)' : 'Cycle Checkpoint Timeline'}</span>
                                                        </div>
                                                        <div className="flex flex-wrap gap-2">
                                                            {cycle.checkpoints.map((cp, idx) => {
                                                                const timeStr = new Date(cp.timestamp * 1000).toLocaleTimeString([], {
                                                                    hour: '2-digit',
                                                                    minute: '2-digit',
                                                                    second: '2-digit',
                                                                });
                                                                const remPct = Math.round(cp.remaining_fraction * 100);
                                                                const deltaStr = cp.delta_fraction < 0
                                                                    ? `↓${Math.round(Math.abs(cp.delta_fraction) * 100)}%`
                                                                    : `↑${Math.round(cp.delta_fraction * 100)}%`;
                                                                return (
                                                                    <div
                                                                        key={idx}
                                                                        className="px-2 py-1 rounded bg-surface border border-line text-xs font-mono flex items-center gap-1.5"
                                                                    >
                                                                        <span className="text-muted">{timeStr}</span>
                                                                        <span className="font-bold text-fg">{remPct}%</span>
                                                                        {cp.delta_fraction !== 0 && (
                                                                            <span
                                                                                className={cn(
                                                                                    'font-semibold',
                                                                                    cp.delta_fraction < 0
                                                                                        ? 'text-bad-text'
                                                                                        : 'text-ok-text'
                                                                                )}
                                                                            >
                                                                                {deltaStr}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>

                {/* 6. Footer */}
                <div className="flex items-center justify-between pt-3 mt-2 border-t border-line shrink-0 text-xs text-muted">
                    <div>
                        {isZh
                            ? `共计 ${filteredCycles.length} 条周期记录 · 纯本地私密存储`
                            : `${filteredCycles.length} records · Private local storage`}
                    </div>
                    <button
                        onClick={onClose}
                        className="px-4 py-2 bg-sunk text-fg font-medium rounded-xl hover:bg-track transition-colors"
                    >
                        {isZh ? '关闭' : 'Close'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
