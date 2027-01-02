import type { Account, ModelQuota } from '../types/account';
import { quotaPoolKind, type QuotaPoolKind } from './accountDashboard';
import { modelQuotaForWindow, modelQuotaPoolKind, weeklyQuotaItems, observedPercentage } from './menuBarQuota';
import { findBucketFor5h, findBucketForWeekly, type BucketValuation } from './quotaValuation';

export type QuotaColumn = 'gemini' | 'other';
export type QuotaWindow = '5h' | 'weekly';

export interface QuotaLine {
    key: string;
    /** Name of a pool metered apart from its column, such as Gemini 4 Argon. */
    pool?: string;
    window: QuotaWindow;
    percentage: number | null;
    resetTime?: string;
    valuation?: BucketValuation;
}

interface ShownModel { data?: ModelQuota }

const DEDICATED = { argon: 'Argon', carbon: 'Carbon' } as const;
const columnOf = (kind: QuotaPoolKind | null, name = ''): QuotaColumn =>
    kind === 'other' || (kind === null && !/gemini/i.test(name)) ? 'other' : 'gemini';

function shownKinds(models: ShownModel[]): Set<QuotaPoolKind> {
    return new Set(models.flatMap(({ data }) => {
        const kind = data && modelQuotaPoolKind(data.name, data.display_name);
        return kind ? [kind] : [];
    }));
}

/** Columns follow the models the user chose to show; choosing none of a family hides its column. */
export function quotaColumns(models: ShownModel[]): QuotaColumn[] {
    const columns = new Set([...shownKinds(models)].map(kind => columnOf(kind)));
    return columns.size ? (['gemini', 'other'] as const).filter(column => columns.has(column)) : ['gemini', 'other'];
}

/**
 * Both windows of every pool in a column. The 5h value is the tightest of the
 * shown models, then the pool's own bucket. Nothing reported stays unknown.
 */
export function accountQuotaLines(account: Account, models: ShownModel[], valuations?: BucketValuation[]): Record<QuotaColumn, QuotaLine[]> {
    const quota = account.quota;
    const kinds = shownKinds(models);
    const weekly = weeklyQuotaItems(quota);
    const lines: Record<QuotaColumn, QuotaLine[]> = { gemini: [], other: [] };

    const modelValue = (kind: QuotaPoolKind, window: QuotaWindow) => models
        .flatMap(({ data }) => data && modelQuotaPoolKind(data.name, data.display_name) === kind ? [modelQuotaForWindow(data, quota, window)] : [])
        .filter(value => value.percentage !== null && value.window === window)
        .sort((a, b) => a.percentage! - b.percentage!)[0];
    // Two different readings of one pool cannot both be right; neither is shown.
    const agreed = <T extends { percentage: number | null; resetTime: string }>(rows: T[]) => {
        const first = rows[0];
        if (!first) return undefined;
        return rows.every(row => row.percentage === first.percentage && row.resetTime === first.resetTime)
            ? first : { ...first, percentage: null, resetTime: '' };
    };
    const shortBucket = (kind: QuotaPoolKind) => agreed((quota?.quota_groups || []).flatMap(group => group.buckets
        .filter(bucket => bucket.window.trim().toLowerCase() === '5h' && quotaPoolKind(bucket.bucket_id, group.display_name) === kind)
        .map(bucket => ({ percentage: observedPercentage(bucket.remaining_fraction, bucket.remaining_fraction_known, true), resetTime: bucket.reset_time }))));

    const short = (kind: QuotaPoolKind, pool?: string): QuotaLine => {
        const value = modelValue(kind, '5h') ?? shortBucket(kind);
        return {
            key: `${kind}-5h`, pool, window: '5h', percentage: value?.percentage ?? null, resetTime: value?.resetTime,
            valuation: findBucketFor5h(valuations, kind === 'other' ? 'third_party' : kind),
        };
    };
    const week = (kind: QuotaPoolKind, pool?: string): QuotaLine => {
        const item = agreed(weekly.filter(candidate => candidate.kind === kind));
        const value = item ?? modelValue(kind, 'weekly');
        return {
            key: `${kind}-weekly`, pool, window: 'weekly', percentage: value?.percentage ?? null, resetTime: value?.resetTime,
            valuation: item && findBucketForWeekly(valuations, item.bucketId),
        };
    };

    for (const kind of ['gemini', 'other'] as const) {
        if (kinds.has(kind)) lines[kind].push(short(kind), week(kind));
    }
    for (const kind of ['argon', 'carbon'] as const) {
        const hasShort = kind === 'carbon' && Boolean(shortBucket(kind));
        if (!kinds.has(kind) && !hasShort && !weekly.some(item => item.kind === kind)) continue;
        if (hasShort) lines.gemini.push(short(kind, DEDICATED[kind]));
        lines.gemini.push(week(kind, DEDICATED[kind]));
    }
    // Pools this version does not know keep their own name.
    for (const item of weekly.filter(candidate => candidate.kind === null)) {
        lines[columnOf(null, `${item.id} ${item.title}`)].push({
            key: item.id, pool: item.title, window: 'weekly', percentage: item.percentage, resetTime: item.resetTime,
            valuation: findBucketForWeekly(valuations, item.bucketId),
        });
    }
    return lines;
}

/** The soonest reset still ahead among the values shown in the row. */
export function nextReset(lines: Record<QuotaColumn, QuotaLine[]>, now = Date.now()): number | null {
    const times = [...lines.gemini, ...lines.other]
        .map(line => Date.parse(line.resetTime || ''))
        .filter(time => Number.isFinite(time) && time > now);
    return times.length ? Math.min(...times) : null;
}
