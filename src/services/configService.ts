import { request as invoke } from '../utils/request';
import { AppConfig } from '../types/config';

export async function loadConfig(): Promise<AppConfig> {
    return await invoke('load_config');
}

export async function resolveQuotaRefreshNotice(enableAutoRefresh: boolean): Promise<AppConfig> {
    return await invoke('resolve_quota_refresh_notice', { enableAutoRefresh });
}

export async function saveConfig(config: AppConfig): Promise<void> {
    return await invoke('save_config', { config });
}
