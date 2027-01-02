import { useCallback, useEffect, useRef, useState } from 'react';
import { useConfigStore } from '../stores/useConfigStore';
import { isTauri } from '../utils/env';
import { request } from '../utils/request';

export interface DesktopStatus {
    platform: string;
    tray_available: boolean;
    autostart_supported: boolean;
    launch_at_login: boolean | null;
    autostart_error?: string;
    dock_error?: string;
    hide_dock_icon: boolean;
    start_minimized: boolean;
}
export type DesktopPreference = 'launch_at_login' | 'hide_dock_icon' | 'start_minimized';

/** Login item and Dock state. The operating system owns both, so they are read back after every change. */
export function useDesktopPreferences() {
    const loadConfig = useConfigStore(state => state.loadConfig);
    const [status, setStatus] = useState<DesktopStatus | null>(null);
    const [busy, setBusy] = useState<DesktopPreference | null>(null);
    const [error, setError] = useState('');
    const lock = useRef(false);
    const generation = useRef(0);
    const live = useRef(true);

    const load = useCallback(async () => {
        if (!isTauri() || lock.current || !live.current) return;
        const requestId = ++generation.current;
        try {
            const next = await request<DesktopStatus>('get_desktop_settings');
            if (live.current && generation.current === requestId) {
                setStatus(next);
                setError('');
            }
        } catch (failure) {
            if (live.current && generation.current === requestId) setError(String(failure));
        }
    }, []);

    useEffect(() => {
        live.current = true;
        void load();
        return () => { live.current = false; generation.current++; };
    }, [load]);

    useEffect(() => {
        // System Settings may have changed the login item while this app was inactive.
        const focus = () => { void load(); };
        window.addEventListener('focus', focus);
        return () => window.removeEventListener('focus', focus);
    }, [load]);

    const update = async (key: DesktopPreference, value: boolean) => {
        if (lock.current || !live.current) return;
        lock.current = true;
        const requestId = ++generation.current;
        setBusy(key);
        setError('');
        try {
            const patch = key === 'hide_dock_icon' ? { hide_dock_icon: value, start_minimized: value } : { [key]: value };
            const next = await request<DesktopStatus>('set_desktop_preferences', { patch });
            if (live.current && generation.current === requestId) {
                setStatus(next);
                await loadConfig();
            }
        } catch (failure) {
            if (!live.current || generation.current !== requestId) return;
            setError(String(failure));
            // Read the real state back. A Dock failure stays in dock_error; the saved file is not proof.
            try {
                const next = await request<DesktopStatus>('get_desktop_settings');
                if (live.current && generation.current === requestId) setStatus(next);
            } catch {
                // Keep the last known state.
            }
        } finally {
            lock.current = false;
            if (live.current && generation.current === requestId) setBusy(null);
        }
    };

    return { status, busy, error, load, update };
}

export type DesktopPreferencesState = ReturnType<typeof useDesktopPreferences>;
