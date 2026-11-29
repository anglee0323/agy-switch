//! Credential-free native menu projection. Percentages are relative headroom,
//! never token capacity; keep independent families/windows and fail closed.
use super::account_dashboard::{DashboardEntry, DashboardSnapshot};
use crate::models::config::MenuBarQuotaScope;
use std::collections::HashMap;
use crate::models::quota::{quota_pool, QuotaPool};
use crate::models::config::{MenuBarPreferences, MenuBarLabelStyle};

#[derive(Debug, PartialEq, Eq)]
pub enum QuotaTone { Healthy, Warning, Critical, Unknown }
pub fn quota_tone(value: Option<f64>, preferences: &MenuBarPreferences) -> QuotaTone {
    match value { Some(value) if value.is_finite() && (0.0..=100.0).contains(&value) => {
        if value > f64::from(preferences.green_above) { QuotaTone::Healthy }
        else if value < f64::from(preferences.red_below) { QuotaTone::Critical } else { QuotaTone::Warning }
    }, _ => QuotaTone::Unknown }
}
pub fn visible_account(account: &DashboardEntry, preferences: &MenuBarPreferences, now: i64) -> bool {
    !preferences.hide_unavailable || switchable_account(account, now)
}
pub fn switchable_account(account: &DashboardEntry, now: i64) -> bool {
    account.read_status == "loaded" && !account.disabled
        && !account.quota.as_ref().is_some_and(|quota| quota.is_forbidden)
        && !(account.validation_blocked && account.validation_blocked_until.is_none_or(|until| until > now))
}
pub fn verified_current(id: &str, current: Option<&str>, source: &str) -> bool {
    source == "running_app" && current == Some(id)
}

/// The fallback tray reads the saved selection, never live credentials. Keep its
/// next action and cached quota consistent with the quick dashboard's guards.
pub fn next_switchable_account(snapshot: &DashboardSnapshot, now: i64) -> Option<&DashboardEntry> {
    let accounts: Vec<_> = snapshot.accounts.iter().filter(|account| switchable_account(account, now)).collect();
    let current = snapshot.current_account_id.as_deref();
    let next = accounts.iter().position(|account| Some(account.id.as_str()) == current)
        .map(|index| (index + 1) % accounts.len()).unwrap_or(0);
    accounts.get(next).copied().filter(|account| Some(account.id.as_str()) != current)
}

pub fn saved_quota_lines(account: Option<&DashboardEntry>, now: i64, freshness_minutes: i32, language: &str) -> Vec<String> {
    let texts = super::i18n::get_tray_texts(language);
    if let Some(account) = account {
        if account.disabled { return vec![texts.disabled]; }
        if account.validation_blocked && account.validation_blocked_until.is_none_or(|until| until > now) { return vec![texts.blocked]; }
        if account.quota.as_ref().is_some_and(|quota| quota.is_forbidden) { return vec![texts.forbidden]; }
        let windows = account_windows(account, now, freshness_minutes);
        let periods = if language.starts_with("zh") { ["5 小时", "每周"] } else { ["5 hours", "Weekly"] };
        let mut lines: Vec<_> = windows.iter().enumerate().flat_map(|(period, values)| values.iter().enumerate().map(move |(family, value)| {
            format!("{}  {}: {}", if family == 0 { "Gemini" } else { "Claude / GPT" }, periods[period], percent(*value))
        })).collect();
        if argon_reported(account) { lines.push(format!("Gemini 4 Argon  {}: {}", periods[1], percent(argon_weekly(account, now, freshness_minutes)))); }
        if carbon_reported(account) { lines.push(format!("Gemini 4 Carbon  {}: {}", periods[1], percent(carbon_weekly(account, now, freshness_minutes)))); }
        return lines;
    }
    vec![format!("{}: {}", texts.quota, texts.unknown_quota)]
}
pub fn identity_parts(account: &DashboardEntry, preferences: &MenuBarPreferences) -> (String, String) {
    let note = account.custom_label.as_deref().unwrap_or("").trim();
    match preferences.label_style {
        MenuBarLabelStyle::LabelThenEmail if !note.is_empty() => (note.into(), account.email.clone()),
        MenuBarLabelStyle::EmailThenLabel if !note.is_empty() && note != account.email => (account.email.clone(), note.into()),
        MenuBarLabelStyle::LabelOnly if !note.is_empty() => (note.into(), String::new()),
        _ => (account.email.clone(), String::new()),
    }
}

/// Keep the account count visible while explaining a pending or failed identity
/// observation. Unknown and ambiguous live emails must not look like success.
pub fn account_heading_summary(count: usize, current: Option<&str>, source: &str, zh: bool) -> String {
    let count = if zh { format!("{count} 个账号") } else { format!("{count} accounts") };
    let texts = super::i18n::get_tray_texts(if zh { "zh" } else { "en" });
    let status = if source == "checking" { texts.identity_checking }
        else if source == "unavailable" || (source == "running_app" && current.is_none()) { texts.identity_unavailable }
        else { return count; };
    format!("{count}  {status}")
}

pub fn carbon_reported(account: &DashboardEntry) -> bool {
    account.quota.iter().flat_map(|q| q.groups.iter().flatten()).any(|g|
        g.buckets.iter().any(|b| quota_pool(&b.bucket_id, &g.display_name) == Some(QuotaPool::Carbon)))
}
pub fn carbon_weekly(account: &DashboardEntry, now: i64, freshness_minutes: i32) -> Option<f64> {
    pool_windows(account, now, freshness_minutes, QuotaPool::Carbon)[1]
}
pub fn argon_reported(account: &DashboardEntry) -> bool {
    account.quota.iter().flat_map(|q| q.groups.iter().flatten()).any(|g|
        g.buckets.iter().any(|b| quota_pool(&b.bucket_id, &g.display_name) == Some(QuotaPool::Argon)))
}
pub fn argon_weekly(account: &DashboardEntry, now: i64, freshness_minutes: i32) -> Option<f64> {
    pool_windows(account, now, freshness_minutes, QuotaPool::Argon)[1]
}
pub fn argon_reset_label(account: &DashboardEntry, now: i64, zh: bool) -> String {
    if account.disabled { return if zh { "禁用" } else { "Disabled" }.into(); }
    let resets: std::collections::BTreeSet<_> = account.quota.iter().flat_map(|q| q.groups.iter().flatten())
        .flat_map(|g| g.buckets.iter().filter(move |b| quota_pool(&b.bucket_id, &g.display_name) == Some(QuotaPool::Argon)))
        .filter(|b| b.window.eq_ignore_ascii_case("weekly")).map(|b| b.reset_time.as_str()).collect();
    if resets.len() > 1 { return if zh { "多组" } else { "Multiple" }.into(); }
    reset_summary(resets.first().copied().unwrap_or(""), now, zh)
}
pub fn account_windows(account: &DashboardEntry, now: i64, freshness_minutes: i32) -> [[Option<f64>; 2]; 2] {
    let gemini = pool_windows(account, now, freshness_minutes, QuotaPool::Gemini);
    let other = pool_windows(account, now, freshness_minutes, QuotaPool::ThirdParty);
    [[gemini[0], other[0]], [gemini[1], other[1]]]
}
fn pool_windows(account: &DashboardEntry, now: i64, freshness_minutes: i32, family: QuotaPool) -> [Option<f64>; 2] {
    let unavailable = account.read_status != "loaded" || account.disabled
        || (account.validation_blocked && account.validation_blocked_until.is_none_or(|until| until > now))
        || !account.protected_models.is_empty();
    let Some(quota) = &account.quota else { return [None; 2]; };
    let freshness = i64::from(freshness_minutes.max(1)) * 60;
    if unavailable || quota.is_forbidden || quota.last_updated <= 0
        || quota.last_updated > now + 300 || now - quota.last_updated > freshness {
        return [None; 2];
    }
    let mut result = [None; 2];
    for (period, window) in ["5h", "weekly"].iter().enumerate() {
        {
            let mut rows: HashMap<&str, (f64, &str)> = HashMap::new();
            let mut owners: HashMap<&str, QuotaPool> = HashMap::new();
            let mut invalid = false;
            // Even an unclassified group can repeat a known bucket with conflicting data.
            let mut observations = HashMap::new();
            let mut conflicts = std::collections::HashSet::new();
            for bucket in quota.groups.iter().flatten().flat_map(|g| &g.buckets) {
                if bucket.window.trim().to_lowercase() != *window || bucket.bucket_id.is_empty() { continue; }
                let observation = (bucket.remaining_fraction, bucket.reset_time.as_str());
                if observations.insert(bucket.bucket_id.as_str(), observation).is_some_and(|old| old != observation) {
                    conflicts.insert(bucket.bucket_id.as_str());
                }
            }
            for group in quota.groups.iter().flatten() {
                for bucket in &group.buckets {
                    let Some(owner) = quota_pool(&bucket.bucket_id, &group.display_name) else { continue; };
                    if bucket.window.trim().to_lowercase() != *window { continue; }
                    if bucket.bucket_id.is_empty() { if owner == family { invalid = true; } continue; }
                    if let Some(previous) = owners.insert(&bucket.bucket_id, owner) {
                        if previous != owner { invalid = true; }
                    }
                    if owner != family { continue; }
                    if conflicts.contains(bucket.bucket_id.as_str()) { invalid = true; }
                    let valid_reset = chrono::DateTime::parse_from_rfc3339(&bucket.reset_time)
                        .is_ok_and(|time| time.timestamp() > now);
                    let Some(value) = bucket.remaining_fraction.filter(|value| value.is_finite() && (0.0..=1.0).contains(value)) else {
                        invalid = true; continue;
                    };
                    if !valid_reset { invalid = true; continue; }
                    if let Some((previous, reset)) = rows.insert(&bucket.bucket_id, (value, &bucket.reset_time)) {
                        if previous != value || reset != bucket.reset_time { invalid = true; }
                    }
                }
            }
            if !invalid && !rows.is_empty() {
                result[period] = Some(rows.values().map(|(value, _)| value * 100.0).sum::<f64>() / rows.len() as f64);
            }
        }
    }
    result
}

/// Keep the tracked menu's row order fixed while applying newer local observations.
/// A failed read, removed row or newly hidden account must not retain usable quota.
pub fn open_menu_windows(snapshot: Option<&DashboardSnapshot>, ids: &[&str], preferences: &MenuBarPreferences, now: i64, freshness_minutes: i32) -> Vec<[[Option<f64>; 2]; 2]> {
    ids.iter().map(|id| snapshot.and_then(|snapshot| snapshot.accounts.iter().find(|account| account.id == *id))
        .filter(|account| visible_account(account, preferences, now))
        .map(|account| account_windows(account, now, freshness_minutes)).unwrap_or([[None; 2]; 2])).collect()
}

pub fn aggregate(windows: &[[[Option<f64>; 2]; 2]], scope: MenuBarQuotaScope, period: usize, reserve: u8) -> (Option<f64>, usize, usize) {
    let families: &[usize] = match scope { MenuBarQuotaScope::All => &[0, 1], MenuBarQuotaScope::Gemini => &[0], MenuBarQuotaScope::Other => &[1] };
    let mut usable = 0;
    let mut covered = 0;
    let mut values = Vec::new();
    for row in windows {
        let period_vals: Vec<f64> = families.iter().filter_map(|&family| row[period][family]).collect();
        if period_vals.is_empty() { continue; }
        covered += 1;
        values.extend_from_slice(&period_vals);
        let all_vals: Vec<f64> = (0..2).flat_map(|p| families.iter().filter_map(move |&family| row[p][family])).collect();
        if all_vals.iter().all(|&value| value > f64::from(reserve)) {
            usable += 1;
        }
    }
    ((!values.is_empty()).then(|| values.iter().sum::<f64>() / values.len() as f64), usable, covered)
}

pub fn percent(value: Option<f64>) -> String {
    match value { None => "—".into(), Some(value) => format!("{value:.0}%") }
}
pub fn reset_summary(value: &str, now: i64, zh: bool) -> String {
    let Ok(time) = chrono::DateTime::parse_from_rfc3339(value) else { return if zh { "重置时间未报告" } else { "Reset not reported" }.into(); };
    let seconds = time.timestamp() - now;
    if seconds <= 0 { return if zh { "已到重置时间，请刷新" } else { "Reset due; refresh" }.into(); }
    let minutes = (seconds + 59) / 60;
    let remaining = if minutes >= 1440 { format!("{}d {}h", minutes / 1440, minutes % 1440 / 60) }
        else if minutes >= 60 { format!("{}h {}m", minutes / 60, minutes % 60) }
        else { format!("{minutes}m") };
    if zh { format!("{remaining} 后重置") } else { format!("Resets in {remaining}") }
}
/// Compact inline reset labels retain the row geometry during hover.
pub fn account_reset_labels(account: &DashboardEntry, now: i64, zh: bool) -> [[String; 2]; 2] {
    std::array::from_fn(|period| std::array::from_fn(|family| {
        if account.disabled { return if zh { "禁用" } else { "Disabled" }.into(); }
        let window = if period == 0 { "5h" } else { "weekly" };
        let resets: std::collections::BTreeSet<_> = account.quota.iter().flat_map(|quota| quota.groups.iter().flatten())
            .flat_map(|group| group.buckets.iter().filter(move |bucket| quota_pool(&bucket.bucket_id, &group.display_name) == Some(if family == 0 { QuotaPool::Gemini } else { QuotaPool::ThirdParty })))
            .filter(|bucket| bucket.window.trim().eq_ignore_ascii_case(window)).map(|bucket| bucket.reset_time.as_str()).collect();
        if resets.len() > 1 { return if zh { "多组" } else { "Multiple" }.into(); }
        let summary = reset_summary(resets.first().copied().unwrap_or(""), now, false);
        if let Some(countdown) = summary.strip_prefix("Resets in ") { countdown.into() }
        else if summary.starts_with("Reset due") { if zh { "请刷新" } else { "Refresh" }.into() }
        else { if zh { "未报告" } else { "Unknown" }.into() }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::account_dashboard::{ReadOnlyQuota, ReadOnlyGroup, ReadOnlyBucket};
    #[test]
    fn argon_is_a_separate_weekly_observation_with_the_same_freshness_guards() {
        let mut a = account();
        let now = a.quota.as_ref().unwrap().last_updated;
        let original = account_windows(&a, now, 15);
        a.quota.as_mut().unwrap().groups.as_mut().unwrap().push(ReadOnlyGroup {
            display_name: "Gemini 4 Argon".into(), buckets: vec![ReadOnlyBucket {
                bucket_id: "gemini-argon-wtu-weekly".into(), window: "weekly".into(), remaining_fraction: Some(0.1), reset_time: "2030-01-01T00:00:00Z".into(),
            }],
        });
        assert_eq!(account_windows(&a, now, 15), original);
        assert_eq!(argon_weekly(&a, now, 15), Some(10.0));
        assert!(argon_reported(&a));
        assert_eq!(argon_weekly(&a, now + 301, 5), None);
        a.disabled = true;
        assert_eq!(argon_weekly(&a, now, 15), None);
    }
    #[test]
    fn carbon_is_a_separate_weekly_observation_with_the_same_freshness_guards() {
        let mut a = account();
        let now = a.quota.as_ref().unwrap().last_updated;
        let original = account_windows(&a, now, 15);
        a.quota.as_mut().unwrap().groups.as_mut().unwrap().push(ReadOnlyGroup {
            display_name: "Gemini 4 Carbon".into(), buckets: vec![
                ReadOnlyBucket {
                    bucket_id: "gemini-carbon-wtu-weekly".into(), window: "weekly".into(), remaining_fraction: Some(0.4), reset_time: "2030-01-01T00:00:00Z".into(),
                },
                ReadOnlyBucket {
                    bucket_id: "gemini-carbon-5h".into(), window: "5h".into(), remaining_fraction: Some(0.6), reset_time: "2030-01-01T00:00:00Z".into(),
                },
            ],
        });
        assert_eq!(account_windows(&a, now, 15), original);
        assert_eq!(carbon_weekly(&a, now, 15), Some(40.0));
        assert!(carbon_reported(&a));
        assert_eq!(carbon_weekly(&a, now + 301, 5), None);
        a.disabled = true;
        assert_eq!(carbon_weekly(&a, now, 15), None);
    }
    #[test] fn identity_heading_explains_failures_and_recovers_without_claiming_a_current_account() {
        assert_eq!(account_heading_summary(5, None, "checking", true), "5 个账号  识别中");
        assert_eq!(account_heading_summary(5, None, "unavailable", true), "5 个账号  当前未识别");
        assert_eq!(account_heading_summary(5, None, "running_app", false), "5 accounts  Current unknown");
        assert_eq!(account_heading_summary(5, Some("verified"), "running_app", false), "5 accounts");
        assert_eq!(account_heading_summary(5, Some("saved"), "tools_record", true), "5 个账号");
        assert_eq!(account_heading_summary(0, None, "tools_record", false), "0 accounts");
    }
    fn account() -> DashboardEntry {
        let groups = ["Gemini", "Claude / GPT"].into_iter().enumerate().map(|(family, name)| ReadOnlyGroup {
            display_name: name.into(), buckets: ["5h", "weekly"].into_iter().map(|window| ReadOnlyBucket {
                bucket_id: format!("pool-{family}"), window: window.into(), remaining_fraction: Some(0.5), reset_time: "2030-01-01T00:00:00Z".into(),
            }).collect(),
        }).collect();
        DashboardEntry { id: "synthetic".into(), email: "test@example.invalid".into(), name: None, custom_label: None,
            read_status: "loaded", read_error: None, disabled: false, validation_blocked: false, validation_blocked_until: None, protected_models: vec![],
            quota: Some(ReadOnlyQuota { last_updated: 1_790_000_000, is_forbidden: false, subscription_tier: None, provenance: "observed", models: vec![], groups: Some(groups) }) }
    }
    #[test] fn saved_selection_never_claims_live_identity() {
        for source in ["tools_record", "unavailable", "checking"] {
            assert!(!verified_current("a", Some("a"), source));
        }
        assert!(verified_current("a", Some("a"), "running_app"));
        assert!(!verified_current("b", Some("a"), "running_app"));
        assert!(!verified_current("a", None, "running_app"));
    }
    #[test] fn fallback_quota_does_not_reuse_stale_or_unavailable_percentages() {
        let now = 1_790_000_000;
        let mut row = account();
        assert_eq!(saved_quota_lines(Some(&row), now, 5, "en")[0], "Gemini  5 hours: 50%");
        assert_eq!(saved_quota_lines(Some(&row), now, 5, "zh")[0], "Gemini  5 小时: 50%");
        row.quota.as_mut().unwrap().last_updated = now - 301;
        assert!(saved_quota_lines(Some(&row), now, 5, "en").iter().all(|line| line.ends_with('—')));
        row.quota.as_mut().unwrap().last_updated = now;
        row.protected_models.push("Gemini".into());
        assert!(saved_quota_lines(Some(&row), now, 5, "zh").iter().all(|line| line.ends_with('—')));
        row.disabled = true;
        assert_eq!(saved_quota_lines(Some(&row), now, 5, "en"), ["Account disabled"]);
        row.disabled = false; row.validation_blocked = true;
        assert_eq!(saved_quota_lines(Some(&row), now, 5, "zh"), ["账号需要验证"]);
        row.validation_blocked_until = Some(now);
        row.quota.as_mut().unwrap().is_forbidden = true;
        assert_eq!(saved_quota_lines(Some(&row), now, 5, "en"), ["Account rejected (403)"]);
        assert_eq!(saved_quota_lines(None, now, 5, "en"), ["Quota: Unknown (Refresh needed)"]);
    }
    #[test] fn fallback_next_account_keeps_order_and_recovers_from_an_ineligible_selection() {
        let now = 1_790_000_000;
        let mut selected = account(); selected.id = "selected".into();
        let mut expired = account(); expired.id = "expired".into(); expired.validation_blocked = true; expired.validation_blocked_until = Some(now);
        let mut denied = account(); denied.id = "denied".into(); denied.quota.as_mut().unwrap().is_forbidden = true;
        let mut view = DashboardSnapshot { indexed_total: 3, loaded_count: 3, failed_count: 0, current_account_id: Some(selected.id.clone()),
            current_identity_source: "tools_record", accounts: vec![selected, denied, expired] };
        assert_eq!(next_switchable_account(&view, now).unwrap().id, "expired");
        view.accounts[0].disabled = true;
        // One eligible backup is sufficient when the selected account is disabled.
        assert_eq!(next_switchable_account(&view, now).unwrap().id, "expired");
        view.current_account_id = Some("expired".into());
        assert!(next_switchable_account(&view, now).is_none());
        view.accounts.clear(); assert!(next_switchable_account(&view, now).is_none());
    }
    #[test] fn quota_colors_include_both_boundaries_in_yellow() {
        let preferences = MenuBarPreferences::default();
        for (value, tone) in [(0.0, QuotaTone::Critical), (19.9, QuotaTone::Critical), (20.0, QuotaTone::Warning), (60.0, QuotaTone::Warning), (60.1, QuotaTone::Healthy), (100.0, QuotaTone::Healthy)] {
            assert_eq!(quota_tone(Some(value), &preferences), tone);
        }
        for value in [None, Some(f64::NAN), Some(-1.0), Some(101.0)] { assert_eq!(quota_tone(value, &preferences), QuotaTone::Unknown); }
        let custom = MenuBarPreferences { green_above: 80, red_below: 30, ..preferences };
        assert_eq!(quota_tone(Some(70.0), &custom), QuotaTone::Warning);
    }
    #[test] fn reset_labels_are_short_and_never_expose_raw_timestamps() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-10-05T00:00:00Z").unwrap().timestamp();
        assert_eq!(reset_summary("2026-10-07T03:00:00Z", now, true), "2d 3h 后重置");
        assert_eq!(reset_summary("2026-10-05T00:00:01Z", now, false), "Resets in 1m");
        assert_eq!(reset_summary("bad", now, true), "重置时间未报告");
        assert_eq!(reset_summary("2026-10-05T00:00:00Z", now, true), "已到重置时间，请刷新");
    }
    #[test] fn hover_resets_keep_independent_windows_and_disabled_state() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-10-05T00:00:00Z").unwrap().timestamp();
        let mut account = account();
        let groups = account.quota.as_mut().unwrap().groups.as_mut().unwrap();
        groups[0].buckets[0].reset_time = "2026-10-05T04:00:00Z".into();
        groups[0].buckets[1].reset_time = "2026-10-07T03:00:00Z".into();
        assert_eq!(account_reset_labels(&account, now, false)[0][0], "4h 0m");
        assert_eq!(account_reset_labels(&account, now, true)[1][0], "2d 3h");
        account.disabled = true;
        assert!(account_reset_labels(&account, now, true).iter().flatten().all(|label| label == "禁用"));
        account.disabled = false; account.quota = None;
        assert!(account_reset_labels(&account, now, false).iter().flatten().all(|label| label == "Unknown"));
    }
    #[test] fn visibility_hides_invalid_accounts_without_hiding_missing_quota() {
        let preferences = MenuBarPreferences::default(); let mut account = account();
        account.quota = None;
        assert!(visible_account(&account, &preferences, 100));
        account.disabled = true; assert!(!visible_account(&account, &preferences, 100));
        assert!(visible_account(&account, &MenuBarPreferences { hide_unavailable: false, ..preferences.clone() }, 100));
        account.disabled = false; account.validation_blocked = true;
        account.validation_blocked_until = Some(101); assert!(!visible_account(&account, &preferences, 100));
        account.validation_blocked_until = Some(100); assert!(visible_account(&account, &preferences, 100));
        account.read_status = "failed"; assert!(!visible_account(&account, &preferences, 100));
        account = self::account(); account.quota.as_mut().unwrap().is_forbidden = true;
        assert!(!visible_account(&account, &preferences, 100));
    }
    #[test] fn email_precedes_note_by_default_and_formats_are_selectable() {
        let mut account = account(); account.custom_label = Some("  Account one  ".into());
        let mut preferences = MenuBarPreferences::default();
        assert_eq!(identity_parts(&account, &preferences), (account.email.clone(), "Account one".into()));
        preferences.label_style = MenuBarLabelStyle::LabelThenEmail;
        assert_eq!(identity_parts(&account, &preferences), ("Account one".into(), account.email.clone()));
        preferences.label_style = MenuBarLabelStyle::EmailOnly;
        assert_eq!(identity_parts(&account, &preferences), (account.email.clone(), String::new()));
        preferences.label_style = MenuBarLabelStyle::LabelOnly;
        assert_eq!(identity_parts(&account, &preferences), ("Account one".into(), String::new()));
        account.custom_label = Some("   ".into());
        assert_eq!(identity_parts(&account, &preferences), (account.email.clone(), String::new()));
        account.custom_label = None;
        assert_eq!(identity_parts(&account, &preferences), (account.email.clone(), String::new()));
    }
    #[test] fn families_and_windows_never_borrow_missing_data() {
        let mut account = account();
        account.quota.as_mut().unwrap().groups.as_mut().unwrap()[0].buckets.remove(0);
        assert_eq!(account_windows(&account, 1_790_000_000, 15), [[None, Some(50.0)], [Some(50.0), Some(50.0)]]);
    }
    #[test] fn duplicate_pools_do_not_multiply_weight_and_conflicts_fail_closed() {
        let mut account = account();
        let groups = account.quota.as_mut().unwrap().groups.as_mut().unwrap();
        let duplicate = ReadOnlyGroup { display_name: "Gemini duplicate".into(), buckets: vec![ReadOnlyBucket {
            bucket_id: "pool-0".into(), window: "5h".into(), remaining_fraction: Some(0.5), reset_time: "2030-01-01T00:00:00Z".into(),
        }] };
        groups.push(duplicate);
        assert_eq!(account_windows(&account, 1_790_000_000, 15)[0][0], Some(50.0));
        account.quota.as_mut().unwrap().groups.as_mut().unwrap()[2].buckets[0].remaining_fraction = Some(0.2);
        assert_eq!(account_windows(&account, 1_790_000_000, 15)[0][0], None);
    }
    #[test] fn ambiguous_ownership_unknown_and_expired_observations_are_unavailable() {
        let mut account = account();
        account.quota.as_mut().unwrap().groups.as_mut().unwrap()[1].buckets[0].bucket_id = "pool-0".into();
        assert_eq!(account_windows(&account, 1_790_000_000, 15)[0], [None, None]);
        let mut account = self::account();
        account.quota.as_mut().unwrap().groups.as_mut().unwrap()[0].buckets[0].remaining_fraction = None;
        account.quota.as_mut().unwrap().groups.as_mut().unwrap()[1].buckets[1].reset_time = "2020-01-01T00:00:00Z".into();
        let result = account_windows(&account, 1_790_000_000, 15);
        assert_eq!(result[0][0], None); assert_eq!(result[1][1], None);
    }
    #[test] fn unavailable_accounts_and_stale_caches_are_excluded() {
        let mut account = account(); account.disabled = true;
        assert_eq!(account_windows(&account, 1_790_000_000, 15), [[None; 2]; 2]); account.disabled = false;
        assert_eq!(account_windows(&account, 1_790_001_000, 15), [[None; 2]; 2]);
        account.quota.as_mut().unwrap().last_updated += 301;
        assert_eq!(account_windows(&account, 1_790_000_000, 15), [[None; 2]; 2]);
    }
    #[test] fn aggregation_keeps_known_zero_and_counts_availability_separately() {
        let windows = [[[Some(100.0), Some(50.0)], [Some(0.0), Some(50.0)]], [[None, Some(50.0)], [Some(100.0), Some(100.0)]]];
        let (all_remaining, all_usable, all_covered) = aggregate(&windows, MenuBarQuotaScope::All, 0, 10);
        assert!((all_remaining.unwrap() - (200.0 / 3.0)).abs() < 1e-9);
        assert_eq!((all_usable, all_covered), (1, 2));
        assert_eq!(aggregate(&windows, MenuBarQuotaScope::Gemini, 1, 10), (Some(50.0), 1, 2));
        assert_eq!(aggregate(&windows, MenuBarQuotaScope::Other, 0, 10), (Some(50.0), 2, 2));
        let cross_exhausted = [[[Some(0.0), None], [Some(52.0), None]], [[Some(86.0), None], [Some(1.0), None]]];
        assert_eq!(aggregate(&cross_exhausted, MenuBarQuotaScope::Gemini, 0, 10), (Some(43.0), 0, 2));
        assert_eq!(aggregate(&cross_exhausted, MenuBarQuotaScope::Gemini, 1, 10), (Some(26.5), 0, 2));
        let gemini_only = [[[Some(31.0), None], [Some(60.0), None]]];
        assert_eq!(aggregate(&gemini_only, MenuBarQuotaScope::All, 0, 10), (Some(31.0), 1, 1));
        assert_eq!(aggregate(&gemini_only, MenuBarQuotaScope::All, 1, 10), (Some(60.0), 1, 1));
        assert_eq!(percent(Some(0.02)), "0%"); assert_eq!(percent(Some(99.6)), "100%"); assert_eq!(percent(None), "—");
    }
    #[test] fn open_menu_recovers_from_stale_cache_without_reopening_or_reordering() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("accounts")).unwrap();
        let now = 1_790_000_000;
        let preferences = MenuBarPreferences::default();
        let ids = ["current", "backup"];
        // Disk order differs from the open menu; credentials are not needed by this reader.
        std::fs::write(dir.path().join("accounts.json"), serde_json::json!({
            "version":"2.0", "current_account_id":"current", "accounts": ids.iter().rev().map(|id|
                serde_json::json!({"id":id,"email":format!("{id}@example.invalid"),"created_at":1,"last_used":1})).collect::<Vec<_>>()
        }).to_string()).unwrap();
        let save = |id: &str, updated: i64, fraction: f64| {
            std::fs::write(dir.path().join(format!("accounts/{id}.json")), serde_json::json!({
                "id":id,"email":format!("{id}@example.invalid"),"quota":{"models":[],"last_updated":updated,
                    "quota_groups":(["Gemini","Claude / GPT"].iter().enumerate().map(|(family, name)| serde_json::json!({
                        "display_name":name,"buckets":(["5h","weekly"].iter().map(|window| serde_json::json!({
                            "bucket_id":format!("pool-{family}"),"window":window,"remaining_fraction":fraction,
                            "remaining_fraction_known":true,"reset_time":"2030-01-01T00:00:00Z"
                        })).collect::<Vec<_>>())
                    })).collect::<Vec<_>>())}
            }).to_string()).unwrap();
        };
        save("current", now, 0.8); save("backup", now - 1800, 0.4);
        let snapshot = super::super::account_dashboard::snapshot_in_dir(dir.path()).unwrap();
        let before = open_menu_windows(Some(&snapshot), &ids, &preferences, now, 5);
        assert_eq!(before, vec![[[Some(80.0); 2]; 2], [[None; 2]; 2]]);
        assert_eq!(aggregate(&before, MenuBarQuotaScope::All, 0, 10), (Some(80.0), 1, 1));
        save("backup", now, 0.4);
        let snapshot = super::super::account_dashboard::snapshot_in_dir(dir.path()).unwrap();
        let after = open_menu_windows(Some(&snapshot), &ids, &preferences, now, 5);
        assert_eq!(after, vec![[[Some(80.0); 2]; 2], [[Some(40.0); 2]; 2]]);
        for period in 0..2 { assert_eq!(aggregate(&after, MenuBarQuotaScope::All, period, 10), (Some(60.0), 2, 2)); }
        assert_eq!(open_menu_windows(Some(&snapshot), &ids, &preferences, now + 301, 5), vec![[[None; 2]; 2]; 2]);
    }
    #[test] fn open_menu_clears_failed_removed_and_newly_unavailable_observations() {
        let mut snapshot = DashboardSnapshot { indexed_total: 1, loaded_count: 1, failed_count: 0,
            current_account_id: None, current_identity_source: "tools_record", accounts: vec![account()] };
        let ids = ["synthetic", "removed"];
        let preferences = MenuBarPreferences::default();
        assert_eq!(open_menu_windows(None, &ids, &preferences, 1_790_000_000, 15), vec![[[None; 2]; 2]; 2]);
        snapshot.accounts[0].disabled = true;
        let windows = open_menu_windows(Some(&snapshot), &ids, &preferences, 1_790_000_000, 15);
        assert_eq!(windows, vec![[[None; 2]; 2]; 2]);
        assert_eq!(aggregate(&windows, MenuBarQuotaScope::All, 0, 10), (None, 0, 0));
    }
}
