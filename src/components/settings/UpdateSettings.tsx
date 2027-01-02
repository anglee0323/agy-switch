import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { version } from '../../../package.json';
import { useConfigPatch } from '../../hooks/useConfigPatch';
import { getRunningVersion } from '../../services/updaterService';
import { useConfigStore } from '../../stores/useConfigStore';
import { useUpdateStore } from '../../stores/useUpdateStore';
import { isTauri } from '../../utils/env';
import { SettingRow } from '../ui/SettingRow';
import Switch from '../ui/Switch';

export default function UpdateSettings() {
    const { t } = useTranslation();
    const [runningVersion, setRunningVersion] = useState(version);
    useEffect(() => { if (isTauri()) void getRunningVersion().then(setRunningVersion).catch(() => {}); }, []);
    const config = useConfigStore(state => state.config);
    const save = useConfigPatch();
    const { isChecking, updateInfo, error, checkForUpdates, setDialogOpen } = useUpdateStore();

    return (
        <>
            <SettingRow title={t('updater.startup')}>
                <Switch label={t('updater.startup')} checked={config?.check_updates_on_startup !== false} disabled={!config} onChange={value => void save({ check_updates_on_startup: value })} />
            </SettingRow>
            <SettingRow
                title={t('updater.title')}
                description={`${t('updater.current_version')} ${updateInfo?.current_version || runningVersion}`}
                below={error
                    ? <p role="alert" className="mt-1 text-xs text-bad-text">{t('updater.failed')}</p>
                    : updateInfo && (
                        <p role="status" className="mt-1 text-xs text-muted">
                            {updateInfo.has_update
                                ? <button type="button" className="font-semibold text-accent hover:underline" onClick={() => setDialogOpen(true)}>{t('updater.available', { version: updateInfo.latest_version })}</button>
                                : t('updater.latest')}
                        </p>
                    )}
            >
                <button type="button" className="btn" disabled={isChecking || !isTauri()} onClick={() => void checkForUpdates()}>
                    <RefreshCw className={`h-4 w-4 ${isChecking ? 'animate-spin' : ''}`} aria-hidden />
                    {t(isChecking ? 'updater.checking' : 'updater.check_now')}
                </button>
            </SettingRow>
        </>
    );
}
