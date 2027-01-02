import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DesktopPreferencesState } from '../../hooks/useDesktopPreferences';
import { useConfigStore } from '../../stores/useConfigStore';
import { DEFAULT_MENU_BAR_PREFERENCES, menuBarResetTimeDisplay, type MenuBarPreferences } from '../../types/config';
import { isTauri } from '../../utils/env';
import { request } from '../../utils/request';
import { SettingPanel, SettingRow } from '../ui/SettingRow';
import Switch from '../ui/Switch';
import DesktopPreferenceRow from './DesktopPreferenceRow';

const SCOPES = ['all', 'gemini', 'other'] as const;
const LABEL_STYLES = ['email_then_label', 'label_then_email', 'email_only', 'label_only'] as const;
const RESET_TIMES = ['hover', 'always', 'hidden'] as const;
type Toggle = 'show_aggregate' | 'hide_unavailable' | 'show_session' | 'show_weekly' | 'show_icons';

export default function MenuBarSettings({ desktop }: { desktop: DesktopPreferencesState }) {
    const { t } = useTranslation();
    const { config, loadConfig } = useConfigStore();
    const [pending, setPending] = useState<Partial<MenuBarPreferences> | null>(null);
    const [error, setError] = useState('');
    const lock = useRef(false);
    const preferences = { ...DEFAULT_MENU_BAR_PREFERENCES, ...config?.menu_bar, ...pending };
    const disabled = Boolean(pending) || !config || !isTauri();

    const update = async (patch: Partial<MenuBarPreferences>) => {
        if (lock.current) return;
        lock.current = true;
        setPending(patch);
        setError('');
        try {
            const next = await request<MenuBarPreferences>('set_menu_bar_preferences', { patch });
            useConfigStore.setState(state => ({ config: state.config ? { ...state.config, menu_bar: next } : null }));
            await loadConfig();
        } catch {
            setError(t('menu_bar.save_failed'));
        } finally {
            lock.current = false;
            setPending(null);
        }
    };

    const choice = <T extends string>(id: string, title: string, options: readonly T[], value: T, onChange: (value: T) => void, label: (option: T) => string, description?: string) => (
        <SettingRow title={title} description={description}>
            <select id={id} aria-label={title} className="field" value={value} disabled={disabled} onChange={event => onChange(event.target.value as T)}>
                {options.map(option => <option key={option} value={option}>{label(option)}</option>)}
            </select>
        </SettingRow>
    );
    // At least one quota window has to stay visible.
    const toggle = (key: Toggle, description?: string, locked = false) => (
        <SettingRow title={t(`menu_bar.${key}`)} description={description}>
            <Switch label={t(`menu_bar.${key}`)} checked={preferences[key]} disabled={disabled || locked} onChange={value => void update({ [key]: value })} />
        </SettingRow>
    );
    const threshold = (key: 'green_above' | 'red_below', min: number, max: number) => (
        <label className="flex items-center gap-1.5 text-xs text-muted">
            {t(`menu_bar.${key}`)}
            <input
                key={preferences[key]}
                type="number"
                aria-label={t(`menu_bar.${key}_label`)}
                min={min}
                max={max}
                defaultValue={preferences[key]}
                disabled={disabled}
                className="field w-16 text-right"
                onBlur={event => {
                    const value = Number(event.target.value);
                    if (value !== preferences[key] && Number.isInteger(value) && value >= min && value <= max) void update({ [key]: value });
                    else event.target.value = String(preferences[key]);
                }}
            />%
        </label>
    );
    const scope = (option: typeof SCOPES[number]) => t(`menu_bar.scope_${option}`);

    return (
        <>
            <SettingPanel>
                <DesktopPreferenceRow preference={!desktop.status || desktop.status.platform === 'macos' ? 'hide_dock_icon' : 'start_minimized'} desktop={desktop} />
                <SettingRow title={t('menu_bar.colors')} description={t('menu_bar.colors_desc')}>
                    {threshold('green_above', preferences.red_below + 1, 100)}
                    {threshold('red_below', 0, preferences.green_above - 1)}
                </SettingRow>
            </SettingPanel>
            <SettingPanel title={t('menu_bar.panel_title')}>
                {toggle('show_aggregate', t('menu_bar.show_aggregate_desc'))}
                {choice('menu-bar-scope', t('menu_bar.quota_scope'), SCOPES, preferences.quota_scope, quota_scope => void update({ quota_scope }), scope)}
                {choice('menu-bar-display', t('menu_bar.display_scope'), SCOPES, preferences.display_scope, display_scope => void update({ display_scope }), scope)}
                {toggle('show_session', undefined, !preferences.show_weekly)}
                {toggle('show_weekly', undefined, !preferences.show_session)}
                {choice('menu-bar-reset-time', t('menu_bar.reset_time'), RESET_TIMES, menuBarResetTimeDisplay(preferences), reset_time_display => void update({ reset_time_display }), option => t(`menu_bar.reset_${option}`))}
                {choice('menu-bar-label', t('menu_bar.label_style'), LABEL_STYLES, preferences.label_style, label_style => void update({ label_style }), option => t(`menu_bar.${option}`))}
                {toggle('hide_unavailable')}
                {toggle('show_icons')}
            </SettingPanel>
            {error && <p role="alert" className="mt-3 text-sm text-bad-text">{error}</p>}
            <p className="mt-3 text-xs text-muted">{t('menu_bar.hint')}</p>
        </>
    );
}
