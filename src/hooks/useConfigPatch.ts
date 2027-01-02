import { useTranslation } from 'react-i18next';
import { showToast } from '../components/common/ToastContainer';
import { useConfigStore } from '../stores/useConfigStore';
import type { AppConfig } from '../types/config';

/**
 * Saves part of the settings and reports the result, in the language just chosen.
 * Pass a function when the new value builds on the old one, so quick changes add up.
 */
export function useConfigPatch() {
    const { t } = useTranslation();
    const patchConfig = useConfigStore(state => state.patchConfig);
    return async (change: Partial<AppConfig> | ((config: AppConfig) => Partial<AppConfig>)) => {
        try {
            await patchConfig(typeof change === 'function' ? change : () => change);
            showToast(t('local_settings.saved', { lng: typeof change === 'function' ? undefined : change.language }), 'success');
        } catch (error) {
            showToast(t('local_settings.save_failed', { error: String(error) }), 'error');
        }
    };
}
