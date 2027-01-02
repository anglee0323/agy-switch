import { create } from 'zustand';
import { AppConfig } from '../types/config';
import * as configService from '../services/configService';

interface ConfigState {
    config: AppConfig | null;
    loading: boolean;
    error: string | null;

    // Actions
    loadConfig: () => Promise<void>;
    saveConfig: (config: AppConfig, silent?: boolean) => Promise<void>;
}

export const useConfigStore = create<ConfigState>((set) => ({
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

    saveConfig: async (config: AppConfig, silent: boolean = false) => {
        if (!silent) set({ loading: true, error: null });
        try {
            await configService.saveConfig(config);
            // Dedicated writers may finish while an ordinary save is pending.
            // Keep their latest values in the UI, as the backend does on disk.
            set(state => ({ config: {
                ...config,
                desktop: state.config?.desktop ?? config.desktop,
                menu_bar: state.config?.menu_bar ?? config.menu_bar,
                dashboard: state.config?.dashboard ?? config.dashboard,
                quota_refresh_notice: state.config?.quota_refresh_notice ?? config.quota_refresh_notice,
            }, loading: false }));
        } catch (error) {
            set({ error: String(error), loading: false });
            throw error;
        }
    },
}));
