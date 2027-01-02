import { useEffect } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { useConfigStore } from '../../stores/useConfigStore';
import { isLinux, isTauri } from '../../utils/env';

/** Matches --bg in App.css; the native window paints it before the page does. */
const WINDOW_BACKGROUND = { light: '#f4f4f6', dark: '#1f2024' };

function applyTheme(theme: 'light' | 'dark') {
    const root = document.documentElement;
    const isPanel = window.location.href.includes('menubar') || (isTauri() && getCurrentWindow().label === 'menubar');
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('panel-window', isPanel);
    document.body.classList.toggle('panel-window', isPanel);
    // The boot script paints an inline colour; the stylesheet owns it from here.
    if (!isPanel) root.style.removeProperty('background-color');

    // Linux: transparent windows with softbuffer crash on a background change.
    if (!isTauri() || isLinux()) return;
    if (!isPanel) getCurrentWindow().setBackgroundColor(WINDOW_BACKGROUND[theme]).catch(error => console.error('Failed to set window background color:', error));
    invoke('set_window_theme', { theme }).catch(() => { /* only Windows colours its title bar */ });
}

export default function ThemeManager() {
    const theme = useConfigStore(state => state.config?.theme);
    const loaded = useConfigStore(state => Boolean(state.config));

    useEffect(() => {
        if (!loaded) return;
        const preference = theme || 'system';
        // Read by boot-theme.js before the configuration is available.
        localStorage.setItem('app-theme-preference', preference);
        if (preference !== 'system') {
            applyTheme(preference === 'dark' ? 'dark' : 'light');
            return;
        }
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const follow = () => applyTheme(media.matches ? 'dark' : 'light');
        follow();
        media.addEventListener('change', follow);
        return () => media.removeEventListener('change', follow);
    }, [loaded, theme]);

    return null;
}
