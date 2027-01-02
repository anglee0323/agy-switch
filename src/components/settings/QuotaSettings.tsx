import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_PINNED_MODELS } from '../../config/modelConfig';
import { useConfigPatch } from '../../hooks/useConfigPatch';
import { useConfigStore } from '../../stores/useConfigStore';
import type { AppConfig } from '../../types/config';
import { getCanonicalModelKey } from '../../utils/modelCategory';
import { SettingPanel, SettingRow } from '../ui/SettingRow';
import Switch from '../ui/Switch';
import ModelPicker from './ModelPicker';
import ValuationSettings from './ValuationSettings';

const pinnedModels = (config: AppConfig | null) => {
    const models = config?.pinned_quota_models?.models;
    return [...new Set((models?.length ? models : DEFAULT_PINNED_MODELS).map(getCanonicalModelKey))];
};
const INTERVALS = { refresh: [5, 15, 30, 60], sync: [1, 5, 15, 30] };

export default function QuotaSettings() {
    const { t } = useTranslation();
    const config = useConfigStore(state => state.config);
    const save = useConfigPatch();
    const [picking, setPicking] = useState(false);
    const pinned = pinnedModels(config);

    const job = (kind: 'refresh' | 'sync', minutes: number) => {
        const enabled = Boolean(config?.[`auto_${kind}`]);
        const title = t(`local_settings.auto_${kind}`);
        return (
            <SettingRow
                title={title}
                descriptionId={`auto-${kind}-hint`}
                description={<>
                    {kind === 'refresh' && <strong className="font-semibold text-warn-text">{t('local_settings.auto_refresh_risk')} </strong>}
                    {t(`local_settings.auto_${kind}_desc`)}
                </>}
            >
                <select
                    id={`${kind}-interval`}
                    aria-label={t(`local_settings.${kind}_interval`)}
                    className="field"
                    value={minutes}
                    disabled={!enabled}
                    onChange={event => void save({ [`${kind}_interval`]: Number(event.target.value) })}
                >
                    {[...new Set([...INTERVALS[kind], minutes])].sort((a, b) => a - b)
                        .map(value => <option key={value} value={value}>{t('local_settings.minutes', { count: value })}</option>)}
                </select>
                <Switch label={title} describedBy={`auto-${kind}-hint`} checked={enabled} disabled={!config} onChange={value => void save({ [`auto_${kind}`]: value })} />
            </SettingRow>
        );
    };

    return (
        <>
            <SettingPanel>
                {job('refresh', config?.refresh_interval ?? 15)}
                {job('sync', config?.sync_interval ?? 5)}
                <SettingRow title={t('model_display.title')} description={t('model_display.description')}>
                    <span className="text-xs text-muted">{t('model_display.selected_count', { count: pinned.length })}</span>
                    <button type="button" className="btn" disabled={!config} onClick={() => setPicking(true)}>{t('model_display.choose')}</button>
                </SettingRow>
            </SettingPanel>
            <ValuationSettings />
            {picking && <ModelPicker selected={pinned} onChange={change => void save(current => ({ pinned_quota_models: { models: change(pinnedModels(current)) } }))} onClose={() => setPicking(false)} />}
        </>
    );
}
