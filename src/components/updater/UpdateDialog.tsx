import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadAndInstallUpdate, type UpdateProgress } from '../../services/updaterService';
import { useUpdateStore } from '../../stores/useUpdateStore';
import Dialog from '../ui/Dialog';

const FAILURES = [
    ['update_open_failed', 'updater.open_failed'],
    ['update_mac_manual_required', 'updater.mac_manual_required'],
    ['update_mac_trust_required', 'updater.mac_trust_required'],
    ['update_restore_failed', 'updater.restore_failed'],
];

export default function UpdateDialog() {
    const { t } = useTranslation();
    const { updateInfo, isDialogOpen, setDialogOpen } = useUpdateStore();
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState<UpdateProgress | null>(null);
    const installing = useRef(false);
    useEffect(() => { if (isDialogOpen) setError(null); }, [isDialogOpen]);
    if (!isDialogOpen || !updateInfo) return null;

    const install = async () => {
        if (installing.current) return;
        installing.current = true;
        setBusy(true);
        setError(null);
        setProgress(null);
        try {
            await downloadAndInstallUpdate(updateInfo.latest_version, setProgress);
        } catch (failure) {
            setProgress(null);
            setError(FAILURES.find(([code]) => String(failure).includes(code))?.[1] ?? 'updater.install_failed');
        } finally {
            installing.current = false;
            setBusy(false);
        }
    };
    const percent = progress?.stage === 'downloading' && progress.total ? ` ${Math.min(100, Math.round(progress.downloaded / progress.total * 100))}%` : '';

    return (
        <Dialog
            title={t('updater.dialog_title')}
            titleId="update-dialog-title"
            onClose={busy ? undefined : () => setDialogOpen(false)}
            footer={<>
                <button type="button" className="btn" data-autofocus disabled={busy} onClick={() => setDialogOpen(false)}>{t('updater.dismiss')}</button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void install()}>{t(busy ? 'updater.updating' : 'updater.install_now')}</button>
            </>}
        >
            <p className="text-sm text-muted">{t('updater.dialog_desc', { version: updateInfo.latest_version })}</p>
            {error && <p role="alert" className="mt-3 text-sm text-bad-text">{t(error)}</p>}
            {progress && <p role="status" className="mt-3 text-sm">{t(progress.stage === 'installing' ? 'updater.installing' : 'updater.downloading')}{percent}</p>}
        </Dialog>
    );
}
