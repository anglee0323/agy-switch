import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AutoSwitchSettings } from '../components/autoSwitch/AutoSwitch';
import AdvancedSettings from '../components/settings/AdvancedSettings';
import GeneralSettings from '../components/settings/GeneralSettings';
import MenuBarSettings from '../components/settings/MenuBarSettings';
import QuotaSettings from '../components/settings/QuotaSettings';
import { SEGMENT_TRACK, segmentClass } from '../components/ui/Segmented';
import { useDesktopPreferences } from '../hooks/useDesktopPreferences';
import { useConfigStore } from '../stores/useConfigStore';

const SECTIONS = [
    ['general', 'settings_sections.general'],
    ['quota', 'settings_sections.quota'],
    ['autoSwitch', 'settings_sections.auto_switch'],
    ['menuBar', 'settings_sections.menu_bar'],
    ['advanced', 'settings_sections.advanced'],
] as const;
type Section = typeof SECTIONS[number][0];

function Settings() {
    const { t } = useTranslation();
    const { loading, error, loadConfig } = useConfigStore();
    const desktop = useDesktopPreferences();
    const [section, setSection] = useState<Section>('general');
    const scroller = useRef<HTMLDivElement>(null);
    const tabs = useRef<HTMLDivElement>(null);

    useEffect(() => { void loadConfig(); }, [loadConfig]);
    useEffect(() => { scroller.current?.scrollTo(0, 0); }, [section]);

    const onKeyDown = (event: KeyboardEvent) => {
        const index = SECTIONS.findIndex(([id]) => id === section);
        const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: SECTIONS.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const target = (next + SECTIONS.length) % SECTIONS.length;
        setSection(SECTIONS[target][0]);
        (tabs.current?.children[target] as HTMLElement).focus();
    };

    const content: Record<Section, ReactNode> = {
        general: <GeneralSettings desktop={desktop} />,
        quota: <QuotaSettings />,
        autoSwitch: <AutoSwitchSettings />,
        menuBar: <MenuBarSettings desktop={desktop} />,
        advanced: <AdvancedSettings />,
    };

    return (
        <div ref={scroller} className="h-full overflow-y-auto">
            <div className="mx-auto w-full max-w-[720px] px-5 pb-8 pt-4">
                <h1 className="mb-3">{t('nav.settings')}</h1>
                <div ref={tabs} role="tablist" aria-label={t('settings_sections.navigation')} className={SEGMENT_TRACK} onKeyDown={onKeyDown}>
                    {SECTIONS.map(([id, title]) => (
                        <button
                            key={id}
                            type="button"
                            role="tab"
                            id={`settings-tab-${id}`}
                            aria-controls={`settings-panel-${id}`}
                            aria-selected={section === id}
                            tabIndex={section === id ? 0 : -1}
                            className={segmentClass(section === id)}
                            onClick={() => setSection(id)}
                        >
                            {t(title)}
                        </button>
                    ))}
                </div>
                {error && (
                    <div role="alert" className="mt-4 flex items-center gap-3 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad-text">
                        <p className="min-w-0 flex-1 break-words">{t('settings_sections.config_failed', { error })}</p>
                        <button type="button" className="btn" disabled={loading} onClick={() => void loadConfig()}>{t(loading ? 'common.loading' : 'common.retry')}</button>
                    </div>
                )}
                {/* Hidden panels stay mounted, so an unfinished entry survives a change of tab. */}
                {SECTIONS.map(([id]) => (
                    <div key={id} id={`settings-panel-${id}`} role="tabpanel" aria-labelledby={`settings-tab-${id}`} tabIndex={0} hidden={section !== id} className="mt-4 rounded-xl">
                        {content[id]}
                    </div>
                ))}
            </div>
        </div>
    );
}

export default Settings;
