import { useTranslation } from 'react-i18next';
import { useConfigPatch } from '../../hooks/useConfigPatch';
import type { DesktopPreferencesState } from '../../hooks/useDesktopPreferences';
import { useConfigStore } from '../../stores/useConfigStore';
import Segmented from '../ui/Segmented';
import { SettingPanel, SettingRow } from '../ui/SettingRow';
import DesktopPreferenceRow from './DesktopPreferenceRow';
import UpdateSettings from './UpdateSettings';

const LANGUAGES = [{ value: 'zh', label: '简体中文' }, { value: 'en', label: 'English' }];

export default function GeneralSettings({ desktop }: { desktop: DesktopPreferencesState }) {
    const { t } = useTranslation();
    const config = useConfigStore(state => state.config);
    const save = useConfigPatch();
    const themes = ['system', 'light', 'dark'].map(value => ({ value, label: t(`local_settings.${value}`) }));
    const language = config?.language?.toLowerCase().startsWith('en') ? 'en' : 'zh';

    return (
        <SettingPanel>
            <SettingRow title={t('local_settings.theme')}>
                <Segmented label={t('local_settings.theme')} options={themes} value={config?.theme || 'system'} disabled={!config} onChange={theme => void save({ theme })} />
            </SettingRow>
            <SettingRow title={t('local_settings.language')}>
                <Segmented label={t('local_settings.language')} options={LANGUAGES} value={language} disabled={!config} onChange={next => void save({ language: next })} />
            </SettingRow>
            <DesktopPreferenceRow preference="launch_at_login" desktop={desktop} />
            <UpdateSettings />
        </SettingPanel>
    );
}
