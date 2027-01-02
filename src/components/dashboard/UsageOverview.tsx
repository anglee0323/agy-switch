import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { useLocalUsage } from '../../hooks/useLocalUsage';
import { useConfigStore } from '../../stores/useConfigStore';
import { formatUsdWithRate } from '../../utils/currency';
import { averageRequestInput, chartPoints, modelCosts, pointCost, USAGE_RANGES, usageForRange, type UsageRange } from '../../utils/dashboardUsage';
import { estimateApiCost } from '../../utils/modelPricing';
import Segmented from '../ui/Segmented';
import UsageChart from './UsageChart';

const RANGE_LABEL: Record<UsageRange, string> = { today: 'today', yesterday: 'yesterday', '3d': 'last_3_days', '7d': 'last_7_days', '30d': 'last_30_days' };

export default function UsageOverview({ data }: { data: ReturnType<typeof useLocalUsage> }) {
    const { t, i18n } = useTranslation();
    const { usage, pricing, loading, error } = data;
    const [range, setRange] = useState<UsageRange>('today');
    const valuation = useConfigStore(state => state.config?.quota_valuation);
    const locale = i18n.resolvedLanguage === 'zh' ? 'zh-CN' : 'en-US';

    const { totals, models } = useMemo(() => usage ? usageForRange(usage, range) : { totals: null, models: [] }, [usage, range]);
    const points = useMemo(() => chartPoints(usage, range, locale), [usage, range, locale]);
    const rows = useMemo(() => modelCosts(models, pricing), [models, pricing]);
    const cost = useMemo(() => estimateApiCost(models, pricing), [models, pricing]);
    const performance = usage?.recent_performance;

    const exact = (value: number) => value.toLocaleString(locale);
    const compact = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toLocaleString(locale, { maximumFractionDigits: 1 })}M`
        : value >= 1_000 ? `${(value / 1_000).toLocaleString(locale, { maximumFractionDigits: 1 })}K` : exact(value);
    const money = (usd: number) => {
        const currency = valuation?.currency ?? 'usd';
        if (currency === 'usd') return usd > 0 && usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
        return formatUsdWithRate(usd, currency, valuation?.usd_to_cny_rate ?? 7.25, true);
    };
    const nothingPriced = cost.unpricedModels > 0 && cost.pricedModels === 0;
    const costText = nothingPriced ? t('local_dashboard.unpriced') : money(cost.usd);

    const inputTotal = totals ? totals.input_tokens + totals.cached_tokens : 0;
    const averageInput = totals && averageRequestInput(totals);
    const sample = performance
        ? `${t('local_dashboard.recent_performance', { count: performance.sample_count })}\n${t('local_dashboard.performance_scope', { models: performance.model_count, sources: performance.source_count })}`
        : t('local_dashboard.performance_empty');
    const pricingSource = t(pricing ? (pricing.stale ? 'local_dashboard.pricing_local_cache' : 'local_dashboard.pricing_google') : 'local_dashboard.pricing_fallback');
    const tokens = (value?: number) => value === undefined ? '—' : compact(value);
    const facts: { key: string; value: string; hint: string; note?: string }[] = [
        { key: 'total_tokens', value: tokens(totals?.total_tokens), hint: `${totals ? `${exact(totals.total_tokens)} Token\n` : ''}${t('local_dashboard.total_tokens_hint')}` },
        { key: 'input_tokens', value: tokens(totals?.input_tokens), hint: t('local_dashboard.input_tokens_hint') },
        { key: 'output_tokens', value: tokens(totals?.output_tokens), hint: t('local_dashboard.output_tokens_hint') },
        { key: 'cache_hit_rate', value: inputTotal > 0 ? `${(totals!.cached_tokens / inputTotal * 100).toFixed(1)}%` : '—', hint: t('local_dashboard.cache_hit_rate_hint') },
        { key: 'average_input', value: averageInput == null ? '—' : compact(averageInput), hint: t('local_dashboard.average_input_hint') },
        { key: 'api_cost', value: totals ? costText : '—', hint: `${pricingSource}\n${t('local_dashboard.api_cost_hint')}`,
            note: cost.unpricedModels > 0 && !nothingPriced ? t('local_dashboard.unpriced_count', { count: cost.unpricedModels }) : undefined },
        { key: 'request_count', value: totals ? exact(totals.request_count) : '—', hint: t('local_dashboard.request_count_hint') },
        { key: 'first_text_latency', value: performance ? t('local_dashboard.seconds_value', { value: performance.first_text_seconds.toLocaleString(locale, { maximumFractionDigits: 2 }) }) : '—', hint: `${sample}\n${t('local_dashboard.first_text_hint')}` },
        { key: 'body_speed', value: performance ? `${performance.body_tokens_per_second.toLocaleString(locale, { maximumFractionDigits: 1 })} token/s` : '—', hint: `${sample}\n${t('local_dashboard.body_speed_hint')}` },
    ];

    const uncounted = (usage?.skipped_large_records ?? 0) + (usage?.skipped_undated_records ?? 0);
    const gaps = [
        usage?.unreadable_databases && t('local_dashboard.unreadable_databases', { count: usage.unreadable_databases }),
        usage?.unsupported_conversations && t('local_dashboard.unsupported_conversations', { count: usage.unsupported_conversations }),
        uncounted && t('local_dashboard.uncounted_records', { count: uncounted }),
    ].filter((gap): gap is string => Boolean(gap));

    const number = 'px-3 py-2 text-right';
    return (
        <section aria-labelledby="usage-title">
            <div className="mb-2.5 mt-6 flex flex-wrap items-center justify-between gap-2">
                <h2 id="usage-title">{t('local_dashboard.usage')}</h2>
                <Segmented label={t('local_dashboard.range_label')} value={range} onChange={setRange}
                    options={USAGE_RANGES.map(value => ({ value, label: t(`local_dashboard.${RANGE_LABEL[value]}`) }))} />
            </div>
            {error && <p role="alert" className="mb-2.5 rounded-lg bg-bad-soft px-4 py-2.5 text-bad-text">{t('local_dashboard.toast_scan_failed', { message: error })}</p>}
            {gaps.length > 0 && <div data-usage-gaps className="mb-2.5 rounded-lg bg-warn-soft px-4 py-2.5 text-xs text-warn-text">{gaps.map(gap => <p key={gap}>{gap}</p>)}</div>}

            <div className="panel">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3.5 px-5 py-4 sm:grid-cols-3 md:grid-cols-5" data-usage-facts>
                    {facts.map(({ key, value, hint, note }) => (
                        <div key={key} data-fact={key} title={hint} className="min-w-0">
                            <dt className="text-xs text-muted">{t(`local_dashboard.${key}`)}</dt>
                            <dd className="break-words text-base font-semibold">{value}</dd>
                            {note && <dd className="text-xs text-warn-text">{note}</dd>}
                        </div>
                    ))}
                </dl>
                <UsageChart
                    key={range}
                    points={points}
                    label={t('local_dashboard.chart_label', { range: t(`local_dashboard.${RANGE_LABEL[range]}`) })}
                    describe={point => [
                        point.label,
                        `${exact(point.total_tokens)} Token`,
                        `${t('local_dashboard.input_short')} ${compact(point.input_tokens)}`,
                        `${t('local_dashboard.output_short')} ${compact(point.output_tokens)}`,
                        `${t('local_dashboard.cached_tokens')} ${compact(point.cached_tokens)}`,
                        t('local_dashboard.api_requests', { requestCount: exact(point.request_count) }),
                        nothingPriced || !totals ? t('local_dashboard.unpriced') : `≈${money(pointCost(point, totals, models, pricing))}`,
                    ].join(' · ')}
                />
                <div className="overflow-x-auto border-t border-line">
                    {rows.length > 0 ? (
                        <table className="w-full min-w-[620px]">
                            <thead className="text-xs text-muted">
                                <tr className="[&>th]:font-normal">
                                    <th className="py-2 pl-5 pr-3 text-left">{t('local_dashboard.model')}</th>
                                    <th className={number}>{t('local_dashboard.total_tokens')}</th>
                                    <th className={number}>{t('local_dashboard.input_short')}</th>
                                    <th className={number}>{t('local_dashboard.output_short')}</th>
                                    <th className={number}>{t('local_dashboard.requests_column')}</th>
                                    <th className={number}>{t('local_dashboard.estimated_cost')}</th>
                                    <th className="w-[150px] py-2 pl-3 pr-5 text-left">{t('local_dashboard.cost_share')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map(row => (
                                    <tr key={row.model} className="border-t border-line">
                                        <td className="max-w-[280px] truncate py-2 pl-5 pr-3" title={row.model}>{row.model}</td>
                                        <td className={number} title={exact(row.total_tokens)}>{compact(row.total_tokens)}</td>
                                        <td className={number} title={exact(row.input_tokens)}>{compact(row.input_tokens)}</td>
                                        <td className={number} title={exact(row.output_tokens)}>{compact(row.output_tokens)}</td>
                                        <td className={number}>{exact(row.request_count)}</td>
                                        <td className={number}>{row.priced ? money(row.costUsd) : <span className="text-muted" title={t('local_dashboard.pricing_unavailable')}>{t('local_dashboard.unpriced')}</span>}</td>
                                        <td className="py-2 pl-3 pr-5">
                                            {row.priced && cost.usd > 0 && (
                                                <div className="flex items-center gap-2">
                                                    <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-track"><div className="h-full rounded-full bg-accent" style={{ width: `${row.costShare}%` }} /></div>
                                                    <span className="w-11 text-right">{row.costShare.toFixed(1)}%</span>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : <p className="px-5 py-8 text-center text-muted">{t(loading && !usage ? 'local_dashboard.scanning' : 'local_dashboard.no_token_records')}</p>}
                </div>
            </div>
        </section>
    );
}
