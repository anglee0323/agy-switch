import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useConfigPatch } from '../../hooks/useConfigPatch';
import { useConfigStore } from '../../stores/useConfigStore';
import { DEFAULT_QUOTA_VALUATION_CONFIG, type QuotaValuationConfig } from '../../types/config';
import { request } from '../../utils/request';
import { showToast } from '../common/ToastContainer';
import Segmented from '../ui/Segmented';
import { SettingPanel, SettingRow } from '../ui/SettingRow';
import Switch from '../ui/Switch';

const RATE_RANGE = { min: 3, max: 20 };
const REFERENCE_CAPS = [
    ['gemini:5h', 'Gemini', '5h'], ['gemini:weekly', 'Gemini', 'weekly'],
    ['3p:5h', 'Claude / GPT', '5h'], ['3p:weekly', 'Claude / GPT', 'weekly'],
    ['argon:weekly', 'Argon', 'weekly'],
    ['carbon:5h', 'Carbon', '5h'], ['carbon:weekly', 'Carbon', 'weekly'],
] as const;

export default function ValuationSettings() {
    const { t } = useTranslation();
    const config = useConfigStore(state => state.config);
    const save = useConfigPatch();
    const [rate, setRate] = useState<number | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const valuation = { ...DEFAULT_QUOTA_VALUATION_CONFIG, ...config?.quota_valuation };
    const update = (patch: Partial<QuotaValuationConfig>) =>
        save(({ quota_valuation }) => ({ quota_valuation: { ...DEFAULT_QUOTA_VALUATION_CONFIG, ...quota_valuation, ...patch } }));

    const fetchRate = () => request<{ rate: number }>('get_exchange_rate').then(snapshot => snapshot?.rate || null);
    useEffect(() => {
        let mounted = true;
        fetchRate().then(value => { if (mounted) setRate(value); }).catch(() => {});
        return () => { mounted = false; };
    }, []);

    const refreshRate = async () => {
        setRefreshing(true);
        try {
            const value = await fetchRate();
            if (!value) return;
            setRate(value);
            await update({ usd_to_cny_rate: value });
        } catch (error) {
            showToast(String(error), 'error');
        } finally {
            setRefreshing(false);
        }
    };

    const saveCap = (key: string, raw: string) => {
        const caps = { ...valuation.reference_caps_usd };
        const value = parseFloat(raw);
        if (value > 0) caps[key] = value; else delete caps[key];
        if (caps[key] !== valuation.reference_caps_usd[key]) void update({ reference_caps_usd: caps });
    };

    const shownRate = (valuation.auto_exchange_rate ? rate : null) ?? valuation.usd_to_cny_rate;
    return (
        <SettingPanel title={t('quota_valuation.section_title')}>
            <SettingRow title={t('quota_valuation.currency_label')}>
                <Segmented
                    label={t('quota_valuation.currency_label')}
                    options={[{ value: 'usd', label: '$ USD' }, { value: 'cny', label: '¥ CNY' }, { value: 'both', label: t('quota_valuation.both') }]}
                    value={valuation.currency}
                    disabled={!config}
                    onChange={currency => void update({ currency })}
                />
            </SettingRow>
            <SettingRow
                title={t('quota_valuation.auto_rate')}
                description={t('quota_valuation.rate', { rate: shownRate.toFixed(4) })}
            >
                {valuation.auto_exchange_rate
                    ? <button type="button" className="btn btn-icon" disabled={refreshing || !config} aria-label={t('quota_valuation.refresh_rate')} title={t('quota_valuation.refresh_rate')} onClick={() => void refreshRate()}>
                        <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />
                    </button>
                    : <input
                        key={valuation.usd_to_cny_rate}
                        type="number"
                        step="0.01"
                        {...RATE_RANGE}
                        aria-label={t('quota_valuation.rate_title')}
                        defaultValue={valuation.usd_to_cny_rate}
                        className="field w-20 text-right"
                        onBlur={event => {
                            const value = parseFloat(event.target.value);
                            if (value >= RATE_RANGE.min && value <= RATE_RANGE.max && value !== valuation.usd_to_cny_rate) void update({ usd_to_cny_rate: value });
                            else event.target.value = String(valuation.usd_to_cny_rate);
                        }}
                    />}
                <Switch label={t('quota_valuation.auto_rate')} checked={valuation.auto_exchange_rate} disabled={!config} onChange={value => void update({ auto_exchange_rate: value })} />
            </SettingRow>
            <SettingRow title={t('quota_valuation.enabled')} description={t('quota_valuation.enabled_desc')}>
                <Switch label={t('quota_valuation.enabled')} checked={valuation.enabled} disabled={!config} onChange={enabled => void update({ enabled })} />
            </SettingRow>
            {valuation.enabled && <>
                <SettingRow title={t('quota_valuation.mode_label')}>
                    <Segmented
                        label={t('quota_valuation.mode_label')}
                        options={[{ value: 'remaining', label: t('quota_valuation.mode_remaining') }, { value: 'used_and_total', label: t('quota_valuation.mode_used_and_total') }]}
                        value={valuation.display_mode}
                        disabled={!config}
                        onChange={display_mode => void update({ display_mode })}
                    />
                </SettingRow>
                <SettingRow
                    title={t('quota_valuation.reference_title')}
                    description={t('quota_valuation.reference_desc')}
                    below={valuation.use_reference_cap && (
                        <div className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2">
                            {REFERENCE_CAPS.map(([key, name, window]) => (
                                <label key={key} className="flex items-center justify-between gap-3 text-xs text-muted">
                                    {name} {t(window === '5h' ? 'accounts.window_5h' : 'accounts.window_weekly')}
                                    <span className="flex items-center gap-1.5">$
                                        <input
                                            type="number"
                                            step="0.5"
                                            min="0"
                                            placeholder={t('quota_valuation.auto_calc')}
                                            defaultValue={valuation.reference_caps_usd[key] ?? ''}
                                            className="field w-20 text-right"
                                            onBlur={event => saveCap(key, event.target.value.trim())}
                                        />
                                    </span>
                                </label>
                            ))}
                        </div>
                    )}
                >
                    <Switch label={t('quota_valuation.reference_title')} checked={valuation.use_reference_cap} disabled={!config} onChange={value => void update({ use_reference_cap: value })} />
                </SettingRow>
            </>}
        </SettingPanel>
    );
}
