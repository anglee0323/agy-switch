export interface DesktopPreferences {
    launch_at_login: boolean;
    hide_dock_icon: boolean;
    start_minimized: boolean;
}

export type MenuBarQuotaScope = 'all' | 'gemini' | 'other';
export type MenuBarResetTimeDisplay = 'hidden' | 'hover' | 'always';
export interface MenuBarPreferences {
    quota_scope: MenuBarQuotaScope;
    display_scope?: MenuBarQuotaScope;
    hide_unavailable?: boolean;
    label_style?: 'email_then_label' | 'label_then_email' | 'email_only' | 'label_only';
    show_aggregate?: boolean;
    show_session?: boolean;
    show_weekly?: boolean;
    show_icons?: boolean;
    show_reset_on_hover?: boolean;
    reset_time_display?: MenuBarResetTimeDisplay | null;
    green_above?: number;
    red_below?: number;
}
export const DEFAULT_MENU_BAR_PREFERENCES = { quota_scope: 'all', display_scope: 'all', hide_unavailable: true,
    label_style: 'email_then_label', show_aggregate: true, show_session: true, show_weekly: true,
    show_icons: true, show_reset_on_hover: true, green_above: 60, red_below: 20 } as const satisfies MenuBarPreferences;
export const menuBarResetTimeDisplay = (preferences: MenuBarPreferences): MenuBarResetTimeDisplay =>
    preferences.reset_time_display ?? (preferences.show_reset_on_hover === false ? 'hidden' : 'hover');

export interface QuotaProtectionConfig {
    enabled: boolean;
    threshold_percentage: number;
    monitored_models: string[];
}

export interface PinnedQuotaModelsConfig {
    models: string[];
}

export interface QuotaValuationConfig {
    enabled: boolean;
    currency: 'usd' | 'cny' | 'both';
    display_mode: 'remaining' | 'used_and_total';
    auto_exchange_rate: boolean;
    usd_to_cny_rate: number;
    use_reference_cap: boolean;
    reference_caps_usd: Record<string, number>;
}

export const DEFAULT_QUOTA_VALUATION_CONFIG: QuotaValuationConfig = {
    enabled: true,
    currency: 'usd',
    display_mode: 'remaining',
    auto_exchange_rate: true,
    usd_to_cny_rate: 7.25,
    use_reference_cap: true,
    reference_caps_usd: {},
};

export interface AppConfig {
    network?: { proxy_mode: 'system' | 'direct' | 'manual'; proxy_url: string };
    desktop?: DesktopPreferences;
    menu_bar?: MenuBarPreferences;
    language: string;
    theme: string;
    check_updates_on_startup?: boolean;
    auto_refresh: boolean;
    refresh_interval: number;
    auto_sync: boolean;
    sync_interval: number;
    antigravity_executable?: string;
    antigravity_ide_executable?: string;
    antigravity_args?: string[];
    antigravity_ide_args?: string[];
    quota_protection: QuotaProtectionConfig;
    pinned_quota_models: PinnedQuotaModelsConfig;
    quota_valuation?: QuotaValuationConfig;
    /** Managed by resolve_quota_refresh_notice; ordinary saves keep the disk value. */
    quota_refresh_notice?: { migrated: boolean; pending: boolean; previously_enabled: boolean };
}
