import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Gauge, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export const SETTINGS_SECTIONS = [
    { id: 'general', title: 'settings_sections.general', description: 'settings_sections.general_description', icon: Settings },
    { id: 'quota', title: 'settings_sections.quota', description: 'settings_sections.quota_description', icon: Gauge },
    { id: 'autoSwitch', title: 'settings_sections.auto_switch', description: 'settings_sections.auto_switch_description', icon: ArrowLeftRight },
] as const;
export type SettingsSection = typeof SETTINGS_SECTIONS[number]['id'];

export default function SettingsNavigation({ selected, onSelect }: { selected: SettingsSection; onSelect: (section: SettingsSection) => void }) {
    const { t } = useTranslation();
    const buttons = useRef<(HTMLButtonElement | null)[]>([]);
    const [narrow, setNarrow] = useState(false);
    useEffect(() => {
        const query = window.matchMedia('(max-width: 639px)');
        const update = () => setNarrow(query.matches);
        update(); query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);
    return <div role="tablist" aria-label={t('settings_sections.navigation')} aria-orientation={narrow ? 'horizontal' : 'vertical'} className="settings-tabs">
        {SETTINGS_SECTIONS.map(({ id, title, icon: Icon }, index) => (
            <button key={id} ref={node => { buttons.current[index] = node; }} type="button" role="tab" id={`settings-tab-${id}`} aria-controls={`settings-panel-${id}`} aria-selected={selected === id} tabIndex={selected === id ? 0 : -1}
                onClick={() => onSelect(id)} onKeyDown={event => {
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? SETTINGS_SECTIONS.length - 1
                        : (narrow ? event.key === 'ArrowRight' : event.key === 'ArrowDown') ? (index + 1) % SETTINGS_SECTIONS.length
                        : (narrow ? event.key === 'ArrowLeft' : event.key === 'ArrowUp') ? (index + SETTINGS_SECTIONS.length - 1) % SETTINGS_SECTIONS.length : null;
                    if (next === null) return;
                    event.preventDefault(); onSelect(SETTINGS_SECTIONS[next].id); buttons.current[next]?.focus();
                }}
                className={`settings-tab focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected === id ? 'bg-accent-soft text-accent font-semibold shadow-sm' : 'text-muted hover:bg-track hover:text-fg'}`}>
                <Icon className={`h-4 w-4 shrink-0 ${selected === id ? 'text-accent' : 'text-muted'}`} aria-hidden="true" /><span>{t(title)}</span>
            </button>
        ))}
    </div>;
}
