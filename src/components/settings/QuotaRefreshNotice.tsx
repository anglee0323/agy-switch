import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import ModalDialog from '../common/ModalDialog';
import { useConfigStore } from '../../stores/useConfigStore';
import { resolveQuotaRefreshNotice } from '../../services/configService';
import { showToast } from '../common/ToastContainer';

/** One-time explanation of why automatic quota queries were turned off. */
export default function QuotaRefreshNotice() {
    const { t } = useTranslation();
    const notice = useConfigStore(state => state.config?.quota_refresh_notice);
    const [saving, setSaving] = useState(false);
    if (!notice?.pending) return null;

    const previouslyEnabled = notice.previously_enabled;
    const resolve = async (enableAutoRefresh: boolean) => {
        if (saving) return;
        setSaving(true);
        try {
            const config = await resolveQuotaRefreshNotice(enableAutoRefresh);
            useConfigStore.setState({ config });
        } catch {
            showToast(t('quota_refresh_notice.save_failed'), 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <ModalDialog
            isOpen
            type={previouslyEnabled ? 'confirm' : 'info'}
            title={t(previouslyEnabled ? 'quota_refresh_notice.title_disabled' : 'quota_refresh_notice.title_info')}
            confirmText={t(previouslyEnabled ? 'quota_refresh_notice.keep_off' : 'quota_refresh_notice.acknowledge')}
            cancelText={t('quota_refresh_notice.restore')}
            onConfirm={() => void resolve(false)}
            onCancel={previouslyEnabled ? () => void resolve(true) : undefined}
            dismissOnBackdrop={false}
        >
            <div className="space-y-2 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
                <p>{t('quota_refresh_notice.risk')}</p>
                <p>{t('quota_refresh_notice.manual')}</p>
                {previouslyEnabled && <p>{t('quota_refresh_notice.restore_hint')}</p>}
            </div>
        </ModalDialog>
    );
}
