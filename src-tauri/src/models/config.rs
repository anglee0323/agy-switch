use serde::{Deserialize, Serialize};

/// Application configuration for the account and quota dashboard.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub dashboard: DashboardPreferences,
    pub desktop: DesktopPreferences,
    pub menu_bar: MenuBarPreferences,
    pub language: String,
    pub theme: String,
    pub check_updates_on_startup: bool,
    pub auto_refresh: bool,
    pub refresh_interval: i32,
    pub auto_sync: bool,
    pub sync_interval: i32,
    pub antigravity_executable: Option<String>,
    pub antigravity_ide_executable: Option<String>,
    pub antigravity_args: Option<Vec<String>>,
    pub antigravity_ide_args: Option<Vec<String>>,
    pub quota_protection: QuotaProtectionConfig,
    pub pinned_quota_models: PinnedQuotaModelsConfig,
    pub network: NetworkPreferences,
    #[serde(default)]
    pub quota_valuation: QuotaValuationConfig,
    /// Managed only by `resolve_quota_refresh_notice`; ordinary settings saves keep the disk value.
    /// A configuration written before this field existed has not been migrated yet.
    #[serde(default = "QuotaRefreshNotice::legacy")]
    pub quota_refresh_notice: QuotaRefreshNotice,
}

/// One-time change of automatic quota queries to opt-in. Google has said that
/// third-party software calling Antigravity's internal quota APIs with a user's
/// credentials can get the account suspended, so background queries are off by
/// default and existing users are told once why their setting changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct QuotaRefreshNotice {
    /// The configuration has been through the opt-in change.
    pub migrated: bool,
    /// The desktop app still has to explain the change.
    pub pending: bool,
    /// Automatic refresh was on before the change, so the notice offers to restore it.
    pub previously_enabled: bool,
}
impl Default for QuotaRefreshNotice {
    fn default() -> Self { Self { migrated: true, pending: false, previously_enabled: false } }
}
impl QuotaRefreshNotice {
    fn legacy() -> Self { Self { migrated: false, pending: false, previously_enabled: false } }
}

impl AppConfig {
    /// Turn automatic quota queries off once for a configuration saved by an
    /// earlier version. Returns whether the configuration changed.
    pub fn migrate_quota_refresh_opt_in(&mut self) -> bool {
        if self.quota_refresh_notice.migrated { return false; }
        self.quota_refresh_notice = QuotaRefreshNotice {
            migrated: true,
            pending: true,
            previously_enabled: self.auto_refresh,
        };
        self.auto_refresh = false;
        true
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProxyMode { #[default] System, Direct, Manual }

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct NetworkPreferences { pub proxy_mode: ProxyMode, pub proxy_url: String }
impl NetworkPreferences {
    pub fn validate(&self) -> Result<(), String> {
        if self.proxy_mode == ProxyMode::Manual {
            let url = url::Url::parse(&self.proxy_url).map_err(|_| "Enter a valid HTTP or SOCKS proxy URL.")?;
            if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h") || url.host_str().is_none()
                || !url.username().is_empty() || url.password().is_some() {
                return Err("Use an HTTP or SOCKS proxy URL without embedded credentials.".into());
            }
        }
        Ok(())
    }
}

/// Stable card identifiers used by the homepage and settings editor.
const DEFAULT_DASHBOARD_CARDS: [&str; 10] = [
    "total_tokens", "input_tokens", "output_tokens", "cache_hit_rate", "api_cost",
    "first_text_latency", "body_speed", "account_status", "aggregate_quota", "average_input",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct DashboardPreferences {
    /// Selected cards in display order. An explicit empty list hides all cards.
    pub cards: Vec<String>,
    /// Full option order, including hidden cards. Missing legacy order uses cards.
    #[serde(default)]
    pub order: Vec<String>,
}
impl Default for DashboardPreferences {
    fn default() -> Self {
        let cards: Vec<String> = DEFAULT_DASHBOARD_CARDS.iter().map(|id| (*id).to_string()).collect();
        Self { order: cards.clone(), cards }
    }
}
impl DashboardPreferences {
    pub fn normalize(&mut self) {
        for ids in [&mut self.cards, &mut self.order] {
            for id in ids.iter_mut() {
                if id == "quota_reset" { *id = "average_input".to_string(); }
            }
            let mut seen = std::collections::HashSet::new();
            ids.retain(|id| DEFAULT_DASHBOARD_CARDS.contains(&id.as_str()) && seen.insert(id.clone()));
        }
        if self.order.is_empty() { self.order = self.cards.clone(); }
        for id in DEFAULT_DASHBOARD_CARDS {
            if !self.order.iter().any(|saved| saved == id) { self.order.push(id.to_string()); }
        }
        self.cards = self.order.iter().filter(|id| self.cards.contains(id)).cloned().collect();
    }
}

/// Preferences are opt-in and migrate safely from older config files.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct DesktopPreferences {
    pub launch_at_login: bool,
    pub hide_dock_icon: bool,
    pub start_minimized: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MenuBarQuotaScope {
    #[default]
    All,
    Gemini,
    Other,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MenuBarLabelStyle { #[default] EmailThenLabel, LabelThenEmail, EmailOnly, LabelOnly }

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MenuBarResetTimeDisplay { Hidden, #[default] Hover, Always }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MenuBarPreferences {
    pub quota_scope: MenuBarQuotaScope,
    pub display_scope: MenuBarQuotaScope,
    pub hide_unavailable: bool,
    pub label_style: MenuBarLabelStyle,
    pub show_aggregate: bool,
    pub show_session: bool,
    pub show_weekly: bool,
    pub show_icons: bool,
    pub show_reset_on_hover: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reset_time_display: Option<MenuBarResetTimeDisplay>,
    pub green_above: u8,
    pub red_below: u8,
}
impl Default for MenuBarPreferences {
    fn default() -> Self { Self { quota_scope: MenuBarQuotaScope::All, display_scope: MenuBarQuotaScope::All,
        hide_unavailable: true, label_style: MenuBarLabelStyle::EmailThenLabel,
        show_aggregate: true, show_session: true, show_weekly: true, show_icons: true, show_reset_on_hover: true, reset_time_display: None, green_above: 60, red_below: 20 } }
}
impl MenuBarPreferences {
    pub fn reset_time_mode(&self) -> MenuBarResetTimeDisplay {
        self.reset_time_display.unwrap_or(if self.show_reset_on_hover { MenuBarResetTimeDisplay::Hover } else { MenuBarResetTimeDisplay::Hidden })
    }
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct MenuBarPreferencesPatch {
    pub quota_scope: Option<MenuBarQuotaScope>, pub display_scope: Option<MenuBarQuotaScope>,
    pub hide_unavailable: Option<bool>, pub label_style: Option<MenuBarLabelStyle>,
    pub show_aggregate: Option<bool>, pub show_session: Option<bool>, pub show_weekly: Option<bool>, pub show_icons: Option<bool>,
    pub show_reset_on_hover: Option<bool>,
    pub reset_time_display: Option<MenuBarResetTimeDisplay>,
    pub green_above: Option<u8>, pub red_below: Option<u8>,
}
impl MenuBarPreferencesPatch {
    pub fn apply(self, preferences: &mut MenuBarPreferences) -> Result<(), String> {
        macro_rules! apply { ($($field:ident),*) => { $(if let Some(value) = self.$field { preferences.$field = value; })* }; }
        apply!(quota_scope, display_scope, hide_unavailable, label_style, show_aggregate, show_session, show_weekly, show_icons, show_reset_on_hover, green_above, red_below);
        if let Some(mode) = self.reset_time_display { preferences.reset_time_display = Some(mode); }
        if preferences.red_below >= preferences.green_above || preferences.green_above > 100 {
            return Err("Choose color thresholds with 0 ≤ red < green ≤ 100.".into());
        }
        if !preferences.show_session && !preferences.show_weekly { return Err("Show at least one quota window.".into()); }
        Ok(())
    }
}

/// Quota protection configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuotaProtectionConfig {
    /// Whether quota protection is enabled
    pub enabled: bool,

    /// Reserved quota percentage (1-99)
    pub threshold_percentage: u32,

    /// List of monitored models (e.g. gemini-3-flash, gemini-3-pro-high, gemini-3.1-pro-high, claude-sonnet-4-6)
    #[serde(default = "default_monitored_models")]
    pub monitored_models: Vec<String>,
}

fn default_monitored_models() -> Vec<String> {
    vec![
        "claude".to_string(),
        "gemini-3-pro-high".to_string(),
        "gemini-3-flash".to_string(),
        "gemini-3.1-flash-image".to_string(),
    ]
}

impl QuotaProtectionConfig {
    pub fn new() -> Self {
        Self {
            enabled: false,
            threshold_percentage: 10, // Default 10% reserve
            monitored_models: default_monitored_models(),
        }
    }
}

impl Default for QuotaProtectionConfig {
    fn default() -> Self {
        Self::new()
    }
}

/// Pinned quota models configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinnedQuotaModelsConfig {
    /// List of pinned models (displayed outside the account list)
    #[serde(default = "default_pinned_models")]
    pub models: Vec<String>,
}

fn default_pinned_models() -> Vec<String> {
    vec![
        "gemini-3.1-pro".to_string(),
        "gemini-3.8-flash".to_string(),
        "gemini-3.1-flash-image".to_string(),
        "claude-sonnet-5-5".to_string(),
    ]
}

impl PinnedQuotaModelsConfig {
    pub fn new() -> Self {
        Self {
            models: default_pinned_models(),
        }
    }
}

impl Default for PinnedQuotaModelsConfig {
    fn default() -> Self {
        Self::new()
    }
}

/// Quota currency and token valuation configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct QuotaValuationConfig {
    pub enabled: bool,
    pub currency: String,
    pub display_mode: String,
    pub auto_exchange_rate: bool,
    pub usd_to_cny_rate: f64,
    pub use_reference_cap: bool,
    pub reference_caps_usd: std::collections::BTreeMap<String, f64>,
}

impl Default for QuotaValuationConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            currency: "usd".to_string(),
            display_mode: "remaining".to_string(),
            auto_exchange_rate: true,
            usd_to_cny_rate: 7.25,
            use_reference_cap: true,
            reference_caps_usd: std::collections::BTreeMap::new(),
        }
    }
}

impl AppConfig {
    pub fn new() -> Self {
        Self {
            dashboard: DashboardPreferences::default(),
            desktop: DesktopPreferences::default(),
            menu_bar: MenuBarPreferences::default(),
            language: crate::modules::i18n::default_language(),
            theme: "system".to_string(),
            check_updates_on_startup: true,
            auto_refresh: false,
            refresh_interval: 15,
            auto_sync: false,
            sync_interval: 5,
            antigravity_executable: None,
            antigravity_ide_executable: None,
            antigravity_args: None,
            antigravity_ide_args: None,
            quota_protection: QuotaProtectionConfig::default(),
            pinned_quota_models: PinnedQuotaModelsConfig::default(),
            network: NetworkPreferences::default(),
            quota_valuation: QuotaValuationConfig::default(),
            quota_refresh_notice: QuotaRefreshNotice::default(),
        }
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::AppConfig;

    #[test]
    fn legacy_dashboard_defaults_to_all_cards_without_overriding_empty_selection() {
        let old: AppConfig = serde_json::from_str(r#"{"language":"zh"}"#).unwrap();
        assert_eq!(old.dashboard.cards.len(), 10);
        let empty: AppConfig = serde_json::from_str(r#"{"dashboard":{"cards":[]}}"#).unwrap();
        assert!(empty.dashboard.cards.is_empty());
        let restored: AppConfig = serde_json::from_str(&serde_json::to_string(&empty).unwrap()).unwrap();
        assert!(restored.dashboard.cards.is_empty());
    }

    #[test]
    fn dashboard_expansion_preserves_explicit_selection_and_new_card_order() {
        let mut config: AppConfig = serde_json::from_str(r#"{"dashboard":{"cards":["total_tokens","cache_hit_rate","first_text_latency","body_speed","api_cost"]}}"#).unwrap();
        config.dashboard.normalize();
        assert_eq!(config.dashboard.cards, ["total_tokens", "cache_hit_rate", "first_text_latency", "body_speed", "api_cost"]);
        config.dashboard.cards = ["quota_reset", "account_status", "aggregate_quota", "average_input", "unknown"].map(String::from).to_vec();
        config.dashboard.order.clear();
        config.dashboard.normalize();
        assert_eq!(config.dashboard.cards, ["average_input", "account_status", "aggregate_quota"]);
        assert_eq!(config.dashboard.order.len(), 10);
    }

    #[test]
    fn desktop_preferences_are_opt_in_for_new_and_legacy_configs() {
        for config in [
            AppConfig::new(),
            serde_json::from_str::<AppConfig>(r#"{"language":"zh"}"#).unwrap(),
        ] {
            assert!(!config.desktop.launch_at_login);
            assert!(!config.desktop.hide_dock_icon);
            assert!(!config.desktop.start_minimized);
        }
    }

    #[test]
    fn partial_desktop_config_keeps_new_fields_disabled() {
        let config: AppConfig =
            serde_json::from_str(r#"{"desktop":{"hide_dock_icon":true}}"#).unwrap();
        assert!(config.desktop.hide_dock_icon);
        assert!(!config.desktop.launch_at_login);
        assert!(!config.desktop.start_minimized);
    }

    #[test]
    fn removed_localization_preference_is_ignored_in_legacy_config() {
        let saved: AppConfig =
            serde_json::from_str(r#"{"language":"en","app_localization":{"enabled":true},"desktop":{"launch_at_login":true}}"#)
                .unwrap();
        assert_eq!(saved.language, "en");
        assert!(saved.desktop.launch_at_login);
        assert!(serde_json::to_value(saved).unwrap().get("app_localization").is_none());
    }

    #[test]
    fn saved_language_is_preserved_when_loading_config() {
        let mut config = AppConfig::new();
        for language in ["en", "zh"] {
            config.language = language.to_string();
            let saved = serde_json::to_string(&config).unwrap();
            let restored: AppConfig = serde_json::from_str(&saved).unwrap();
            assert_eq!(restored.language, language);
        }
    }

    #[test]
    fn legacy_config_deserializes_with_default_quota_valuation() {
        let legacy: AppConfig = serde_json::from_str(r#"{"language":"zh"}"#).unwrap();
        assert!(legacy.quota_valuation.enabled);
        assert_eq!(legacy.quota_valuation.currency, "usd");
        assert_eq!(legacy.quota_valuation.display_mode, "remaining");
        assert!(legacy.quota_valuation.auto_exchange_rate);
        assert_eq!(legacy.quota_valuation.usd_to_cny_rate, 7.25);
        assert!(legacy.quota_valuation.use_reference_cap);
        assert!(legacy.quota_valuation.reference_caps_usd.is_empty());
    }
}
