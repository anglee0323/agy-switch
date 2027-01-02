import { useTranslation } from 'react-i18next';
import { showToast } from '../components/common/ToastContainer';
import { useConfigStore } from '../stores/useConfigStore';
import type { AppConfig } from '../types/config';

/** Saves part of the settings and reports the result, in the language just chosen. */
export function useConfigPatch() {
    const { t } = useTranslation();
    const patchConfig = useConfigStore(state => state.patchConfig);
    return async (patch: Partial<AppConfig>) => {
        try {
            await patchConfig(() => patch);
            showToast(t('local_settings.saved', { lng: patch.language }), 'success');
        } catch (error) {
            showToast(t('local_settings.save_failed', { error: String(error) }), 'error');
        }
    };
}
