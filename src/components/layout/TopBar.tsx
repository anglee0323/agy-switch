import type { MouseEvent } from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isMac, isTauri } from '../../utils/env';
import { cn } from '../../utils/cn';
import { SEGMENT_TRACK, segmentClass } from '../ui/Segmented';

const PAGES = [['/', 'nav.dashboard'], ['/accounts', 'nav.accounts'], ['/settings', 'nav.settings']] as const;

export default function TopBar() {
    const { t } = useTranslation();
    const overlay = isTauri() && isMac();
    // The bar is the macOS title bar. Only its empty area drags the window; links keep their clicks.
    const drag = (event: MouseEvent<HTMLElement>) => {
        if (overlay && event.button === 0 && event.target === event.currentTarget) void getCurrentWindow().startDragging();
    };

    return (
        <header
            data-tauri-drag-region={overlay || undefined}
            onMouseDown={drag}
            className={cn('relative z-10 flex h-[52px] shrink-0 cursor-default select-none items-center justify-between gap-3 border-b border-line pr-5', overlay ? 'pl-[88px]' : 'pl-5')}
        >
            <span className="pointer-events-none truncate font-semibold max-[520px]:hidden">{t('common.app_name')}</span>
            <nav aria-label={t('nav.label')} className={cn(SEGMENT_TRACK, 'ml-auto')}>
                {PAGES.map(([path, label]) => (
                    <NavLink key={path} to={path} end={path === '/'} draggable={false} className={({ isActive }) => cn(segmentClass(isActive), 'px-4')}>
                        {t(label)}
                    </NavLink>
                ))}
            </nav>
        </header>
    );
}
