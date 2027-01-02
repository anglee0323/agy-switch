import { create } from 'zustand';
import { AppConfig } from '../types/config';
import * as configService from '../services/configService';

interface ConfigState {
    config: AppConfig | null;
    loading: boolean;
    /** Why the settings could not be read. Whoever saves reports a failed save. */
    error: string | null;

    loadConfig: () => Promise<void>;
    /** Applies a change to the newest settings, after any change already being saved. Null saves nothing. */
    patchConfig: (change: (config: AppConfig) => Partial<AppConfig> | null) => Promise<void>;
}

let lastSave: Promise<void> = Promise.resolve();

export const useConfigStore = create<ConfigState>((set, get) => ({
    config: null,
    loading: false,
    error: null,

    loadConfig: async () => {
        set({ loading: true, error: null });
        try {
            const config = await configService.loadConfig();
            set({ config, loading: false });
        } catch (error) {
            set({ error: String(error), loading: false });
        }
    },

    patchConfig: (change) => {
        const save = lastSave.then(async () => {
            const { config } = get();
            const patch = config && change(config);
            if (!patch) return;
            const next = { ...config, ...patch };
            await configService.saveConfig(next);
            // Dedicated writers may finish while this save is pending.
            // Keep their latest values in the UI, as the backend does on disk.
            set(state => ({ config: {
                ...next,
                desktop: state.config?.desktop ?? next.desktop,
                menu_bar: state.config?.menu_bar ?? next.menu_bar,
                quota_refresh_notice: state.config?.quota_refresh_notice ?? next.quota_refresh_notice,
            } }));
        });
        lastSave = save.catch(() => {});
        return save;
    },
}));
