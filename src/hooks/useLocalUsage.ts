import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '../utils/request';
import type { ModelPricing } from '../utils/modelPricing';

export interface TokenTotals {
    input_tokens: number;
    output_tokens: number;
    cached_tokens: number;
    total_tokens: number;
    request_count: number;
}

export type ModelUsage = TokenTotals & { model: string };

export interface LocalUsage {
    recent_performance?: {
        model_count: number;
        source_count: number;
        sample_count: number;
        first_text_seconds: number;
        body_tokens_per_second: number;
        last_activity: number;
    } | null;
    today: TokenTotals;
    yesterday: TokenTotals;
    last_3_days: TokenTotals;
    last_7_days: TokenTotals;
    last_30_days: TokenTotals;
    daily: (TokenTotals & { date: string })[];
    hourly: (TokenTotals & { hour: string })[];
    by_model_today: ModelUsage[];
    by_model_yesterday: ModelUsage[];
    by_model_3_days: ModelUsage[];
    by_model_7_days: ModelUsage[];
    by_model: ModelUsage[];
    skipped_large_records: number;
    skipped_undated_records: number;
    unreadable_databases: number;
    unsupported_conversations: number;
    last_activity?: number;
}

export interface PricingSnapshot {
    prices: ModelPricing[];
    stale: boolean;
}

/** Scans local usage every minute and on return to the window; prices refresh daily. */
export function useLocalUsage() {
    const [usage, setUsage] = useState<LocalUsage | null>(null);
    const [pricing, setPricing] = useState<PricingSnapshot | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [scannedAt, setScannedAt] = useState<number | null>(null);
    const busy = useRef(false);

    const refresh = useCallback(async () => {
        if (busy.current) return;
        busy.current = true;
        setLoading(true);
        setError(null);
        try {
            const result = await request<LocalUsage>('get_local_token_usage');
            setUsage(result);
            setScannedAt(Date.now());
            return result;
        } catch (failure) {
            setError(String(failure));
        } finally {
            busy.current = false;
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        const loadPricing = () => request<PricingSnapshot>('get_api_pricing').then(setPricing, failure => {
            console.warn('API pricing unavailable:', failure);
            setPricing(null);
        });
        const refreshVisible = () => { if (document.visibilityState !== 'hidden') void refresh(); };
        void refresh();
        void loadPricing();
        const usageTimer = window.setInterval(refreshVisible, 60_000);
        const pricingTimer = window.setInterval(loadPricing, 24 * 60 * 60 * 1000);
        window.addEventListener('focus', refreshVisible);
        document.addEventListener('visibilitychange', refreshVisible);
        return () => {
            window.clearInterval(usageTimer);
            window.clearInterval(pricingTimer);
            window.removeEventListener('focus', refreshVisible);
            document.removeEventListener('visibilitychange', refreshVisible);
        };
    }, [refresh]);

    return { usage, pricing, loading, error, scannedAt, refresh };
}
