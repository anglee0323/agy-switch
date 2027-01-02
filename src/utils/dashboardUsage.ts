import type { LocalUsage, ModelUsage, PricingSnapshot, TokenTotals } from '../hooks/useLocalUsage';
import { findModelPricing } from './modelPricing';

export const USAGE_RANGES = ['today', 'yesterday', '3d', '7d', '30d'] as const;
export type UsageRange = typeof USAGE_RANGES[number];

export type ChartPoint = TokenTotals & { key: string; label: string };
export type ModelCost = ModelUsage & { priced: boolean; costUsd: number; costShare: number };

const EMPTY: TokenTotals = { input_tokens: 0, output_tokens: 0, cached_tokens: 0, total_tokens: 0, request_count: 0 };

/** Request input includes system prompts and the separately reported cache input.
 * Use pooled totals so each request has equal weight across models. */
export function averageRequestInput(totals: { input_tokens: number; cached_tokens: number; request_count: number }): number | null {
    const { input_tokens, cached_tokens, request_count } = totals;
    if (request_count <= 0 || ![input_tokens, cached_tokens, request_count].every(value => Number.isFinite(value) && value >= 0)) return null;
    return Math.round((input_tokens + cached_tokens) / request_count);
}

export function usageForRange(usage: LocalUsage, range: UsageRange): { totals: TokenTotals; models: ModelUsage[] } {
    switch (range) {
        case 'today': return { totals: usage.today, models: usage.by_model_today };
        case 'yesterday': return { totals: usage.yesterday, models: usage.by_model_yesterday };
        case '3d': return { totals: usage.last_3_days, models: usage.by_model_3_days };
        case '7d': return { totals: usage.last_7_days, models: usage.by_model_7_days };
        case '30d': return { totals: usage.last_30_days, models: usage.by_model };
    }
}

const dateKey = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');

/** Hours for a single day, otherwise one point per day. Empty periods stay in place. */
export function chartPoints(usage: LocalUsage | null, range: UsageRange, locale: string, now = new Date()): ChartPoint[] {
    const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    if (range === 'today' || range === 'yesterday') {
        const date = dateKey(day(range === 'today' ? 0 : 1));
        const hours = new Map(usage?.hourly.map(item => [item.hour, item]));
        return Array.from({ length: 24 }, (_, hour) => {
            const label = `${String(hour).padStart(2, '0')}:00`, key = `${date} ${label}`;
            return { ...EMPTY, ...hours.get(key), key, label };
        });
    }
    const days = new Map(usage?.daily.map(item => [item.date, item]));
    const count = { '3d': 3, '7d': 7, '30d': 30 }[range];
    return Array.from({ length: count }, (_, index) => {
        const date = day(count - 1 - index), key = dateKey(date);
        return { ...EMPTY, ...days.get(key), key, label: date.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' }) };
    });
}

/** Most expensive first. An unpriced model keeps its tokens and never shows a made-up cost. */
export function modelCosts(models: ModelUsage[], pricing: PricingSnapshot | null): ModelCost[] {
    const rows = models.map(model => {
        const price = findModelPricing(model.model, pricing);
        return { ...model, priced: Boolean(price), costShare: 0, costUsd: price
            ? (model.input_tokens * price.input + model.output_tokens * price.output + model.cached_tokens * price.cached) / 1_000_000 : 0 };
    }).sort((a, b) => b.costUsd - a.costUsd || b.total_tokens - a.total_tokens);
    const total = rows.reduce((sum, row) => sum + row.costUsd, 0);
    return total > 0 ? rows.map(row => ({ ...row, costShare: row.costUsd / total * 100 })) : rows;
}

/** Prices one bar with the range's blended rate, because the scan has no per-hour model split. */
export function pointCost(point: TokenTotals, totals: TokenTotals, models: ModelUsage[], pricing: PricingSnapshot | null): number {
    let input = 0, output = 0, cached = 0;
    for (const model of models) {
        const price = findModelPricing(model.model, pricing);
        if (!price) continue;
        input += model.input_tokens * price.input;
        output += model.output_tokens * price.output;
        cached += model.cached_tokens * price.cached;
    }
    const part = (tokens: number, cost: number, total: number) => total ? tokens * cost / total / 1_000_000 : 0;
    return part(point.input_tokens, input, totals.input_tokens) + part(point.output_tokens, output, totals.output_tokens) + part(point.cached_tokens, cached, totals.cached_tokens);
}
