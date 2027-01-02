import { useTranslation } from 'react-i18next';
import type { DesktopPreference, DesktopPreferencesState } from '../../hooks/useDesktopPreferences';
import { isTauri } from '../../utils/env';
import { SettingRow } from '../ui/SettingRow';
import Switch from '../ui/Switch';

const TEXT: Record<DesktopPreference, string> = { launch_at_login: 'login', hide_dock_icon: 'dock', start_minimized: 'background' };

export default function DesktopPreferenceRow({ preference, desktop }: { preference: DesktopPreference; desktop: DesktopPreferencesState }) {
    const { t } = useTranslation();
    const { status, busy, error, load, update } = desktop;
    const login = preference === 'launch_at_login';
    const supported = login ? Boolean(status?.autostart_supported) && status?.launch_at_login !== null : Boolean(status?.tray_available);
    const title = t(`desktop.${TEXT[preference]}`);
    const description = !isTauri() ? t('desktop.native_only')
        : login && status && !status.autostart_supported ? t('desktop.release_only')
            : !login && status && !status.tray_available ? t('desktop.no_tray')
                : t(`desktop.${TEXT[preference]}_hint`);
    const systemError = login
        ? status?.autostart_error && `${t('desktop.login_unknown')}: ${status.autostart_error}`
        : status?.dock_error && `${t('desktop.dock_unknown')}: ${status.dock_error}`;

    return (
        <SettingRow
            title={title}
            description={description}
            descriptionId={`desktop-${preference}-hint`}
            below={(error || systemError) && (
                <div role="alert" className="mt-2 flex items-start gap-3 text-xs text-bad-text">
                    <div className="min-w-0 flex-1 break-words">{error && <p>{error}</p>}{systemError && <p>{systemError}</p>}</div>
                    <button type="button" className="btn" onClick={() => void load()}>{t('common.retry')}</button>
                </div>
            )}
        >
            <Switch
                id={`desktop-${preference}`}
                label={title}
                describedBy={`desktop-${preference}-hint`}
                checked={Boolean(status?.[preference])}
                disabled={!supported || Boolean(busy)}
                onChange={value => void update(preference, value)}
            />
        </SettingRow>
    );
}
