//! Native cross-platform 7-day Gemini quota warmup with real-time Tauri events.
//! Switches only the shared App+agy credential store (`shared_credentials`) so
//! running clients are never closed or restarted, then sends a minimal prompt
//! through the installed `agy` CLI and refreshes each account's quota inline.

use crate::models::{quota::QuotaBucket, Account};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const FIXED_WARMUP_MODEL: &str = "gemini-helium-low";
pub const FIXED_WARMUP_MODEL_LABEL: &str = "Gemini Helium (Low)";

const CONFIG_FILE: &str = "warmup_config.json";
const EMPTY_CWD_DIR: &str = "warmup_empty_cwd";
const AUTO_COOLDOWN_MS: i64 = 12 * 3600 * 1000;
const AUTO_TICK_SECS: u64 = 60;
const MAX_LOGS: usize = 200;
const PROMPT_TIMEOUT_SECS: u64 = 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmupConfig {
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub auto_enabled: bool,
    #[serde(default = "default_interval_minutes")]
    pub interval_minutes: u64,
    #[serde(default = "default_model")]
    pub model: String,
    #[serde(default)]
    pub auto_emails: Vec<String>,
    #[serde(default)]
    pub last_activated_at: BTreeMap<String, i64>,
}

fn default_interval_minutes() -> u64 {
    30
}

fn default_model() -> String {
    FIXED_WARMUP_MODEL.to_string()
}

impl Default for WarmupConfig {
    fn default() -> Self {
        Self {
            disabled: false,
            auto_enabled: false,
            interval_minutes: default_interval_minutes(),
            model: default_model(),
            auto_emails: Vec::new(),
            last_activated_at: BTreeMap::new(),
        }
    }
}

impl WarmupConfig {
    pub fn normalize(mut self) -> Self {
        self.interval_minutes = self.interval_minutes.max(10);
        self.model = FIXED_WARMUP_MODEL.to_string();
        let mut seen = HashSet::new();
        self.auto_emails = self
            .auto_emails
            .into_iter()
            .map(|e| e.trim().to_string())
            .filter(|e| !e.is_empty() && seen.insert(e.clone()))
            .collect();
        self
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WarmupConfigPatch {
    pub auto_enabled: Option<bool>,
    pub interval_minutes: Option<u64>,
    pub auto_emails: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmupItemProgress {
    pub status: String,
    pub step_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_preview: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_reset_time: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmupProgress {
    pub active: bool,
    pub job_id: Option<String>,
    pub trigger_source: Option<String>,
    pub model: String,
    pub model_label: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub total: usize,
    pub completed: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub current_index: usize,
    pub current_email: Option<String>,
    pub stage: String,
    pub stage_label: String,
    pub original_email: Option<String>,
    pub items: BTreeMap<String, WarmupItemProgress>,
    pub summary: Option<String>,
}

impl Default for WarmupProgress {
    fn default() -> Self {
        Self {
            active: false,
            job_id: None,
            trigger_source: None,
            model: FIXED_WARMUP_MODEL.to_string(),
            model_label: FIXED_WARMUP_MODEL_LABEL.to_string(),
            started_at: None,
            finished_at: None,
            total: 0,
            completed: 0,
            succeeded: 0,
            failed: 0,
            current_index: 0,
            current_email: None,
            stage: "idle".to_string(),
            stage_label: String::new(),
            original_email: None,
            items: BTreeMap::new(),
            summary: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmupLogEntry {
    pub id: u64,
    pub timestamp: String,
    pub level: String,
    pub trigger_source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after_reset_time: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmupStateSnapshot {
    pub config: WarmupConfig,
    pub progress: WarmupProgress,
    pub logs: Vec<WarmupLogEntry>,
    pub agy_available: bool,
    pub agy_path: Option<String>,
    pub model: String,
    pub model_label: String,
}

#[derive(Default)]
struct WarmupInner {
    activating: bool,
    next_log_id: u64,
    progress: WarmupProgress,
    logs: Vec<WarmupLogEntry>,
    last_auto_tick_ms: Option<i64>,
}

impl WarmupInner {
    fn push_log(
        &mut self,
        level: &str,
        trigger_source: &str,
        email: Option<String>,
        model: Option<String>,
        message: String,
        after_reset_time: Option<String>,
    ) -> WarmupLogEntry {
        self.next_log_id += 1;
        let entry = WarmupLogEntry {
            id: self.next_log_id,
            timestamp: Utc::now().to_rfc3339(),
            level: level.to_string(),
            trigger_source: trigger_source.to_string(),
            email,
            model,
            message,
            after_reset_time,
        };
        self.logs.insert(0, entry.clone());
        if self.logs.len() > MAX_LOGS {
            self.logs.truncate(MAX_LOGS);
        }
        entry
    }
}

#[derive(Default)]
pub struct WarmupRuntime {
    inner: Mutex<WarmupInner>,
}

fn config_path() -> Result<PathBuf, String> {
    Ok(super::account::get_data_dir()?.join(CONFIG_FILE))
}

pub(crate) fn load_config_at(path: &Path) -> WarmupConfig {
    let Ok(bytes) = fs::read(path) else {
        return WarmupConfig::default();
    };
    let Ok(raw) = serde_json::from_slice::<WarmupConfig>(&bytes) else {
        return WarmupConfig::default();
    };
    let needs_migrate = raw.model != FIXED_WARMUP_MODEL || raw.interval_minutes < 10;
    let normalized = raw.normalize();
    if needs_migrate {
        let _ = save_config_at(path, &normalized);
    }
    normalized
}

pub(crate) fn save_config_at(path: &Path, cfg: &WarmupConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create warmup config dir: {e}"))?;
    }
    let normalized = cfg.clone().normalize();
    let bytes = serde_json::to_vec_pretty(&normalized)
        .map_err(|e| format!("Failed to serialize warmup config: {e}"))?;
    fs::write(path, bytes).map_err(|e| format!("Failed to write warmup config: {e}"))
}

fn load_config() -> WarmupConfig {
    config_path()
        .map(|p| load_config_at(&p))
        .unwrap_or_default()
}

fn save_config(cfg: &WarmupConfig) -> Result<(), String> {
    let path = config_path()?;
    save_config_at(&path, cfg)
}

fn gemini_weekly_bucket(account: &Account) -> Option<&QuotaBucket> {
    let groups = account.quota.as_ref()?.quota_groups.as_ref()?;
    groups
        .iter()
        .find(|g| g.display_name == "Gemini Models")
        .and_then(|g| g.buckets.iter().find(|b| b.bucket_id == "gemini-weekly"))
        .or_else(|| {
            groups
                .iter()
                .flat_map(|g| g.buckets.iter())
                .find(|b| b.bucket_id == "gemini-weekly")
        })
}

pub(crate) fn needs_gemini_weekly_activation(account: &Account) -> bool {
    if account.disabled {
        return false;
    }
    let Some(bucket) = gemini_weekly_bucket(account) else {
        return false;
    };
    let known = bucket.remaining_fraction_known.unwrap_or(true);
    known && bucket.remaining_fraction.is_finite() && bucket.remaining_fraction >= 0.9999
}

pub(crate) fn select_due_account_ids(
    accounts: &[Account],
    config: &WarmupConfig,
    now_ms: i64,
) -> Vec<String> {
    if config.disabled || !config.auto_enabled {
        return Vec::new();
    }
    let monitor: Option<HashSet<&str>> = (!config.auto_emails.is_empty())
        .then(|| config.auto_emails.iter().map(String::as_str).collect());
    accounts
        .iter()
        .filter(|acc| {
            if !needs_gemini_weekly_activation(acc) {
                return false;
            }
            if let Some(set) = &monitor {
                if !set.contains(acc.email.as_str()) {
                    return false;
                }
            }
            let last = config.last_activated_at.get(&acc.email).copied().unwrap_or(0);
            now_ms.saturating_sub(last) > AUTO_COOLDOWN_MS
        })
        .map(|acc| acc.id.clone())
        .collect()
}

/// Locate the installed `agy` CLI across Windows, macOS and Linux.
/// `AGY_EXECUTABLE` overrides discovery when explicitly set.
pub fn find_agy_executable() -> Option<PathBuf> {
    if let Some(override_path) = std::env::var_os("AGY_EXECUTABLE") {
        let candidate = PathBuf::from(override_path);
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    let mut candidates = Vec::new();
    let home = dirs::home_dir();

    if cfg!(target_os = "windows") {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local_app_data).join("agy").join("bin").join("agy.exe"));
        }
        if let Some(ref home) = home {
            candidates.push(home.join("AppData").join("Local").join("agy").join("bin").join("agy.exe"));
            candidates.push(home.join(".local").join("bin").join("agy.exe"));
        }
    } else if cfg!(target_os = "macos") {
        candidates.push(PathBuf::from("/opt/homebrew/bin/agy"));
        candidates.push(PathBuf::from("/usr/local/bin/agy"));
        if let Some(ref home) = home {
            candidates.push(home.join(".local/bin/agy"));
            candidates.push(home.join("Library/Application Support/agy/bin/agy"));
        }
        candidates.push(PathBuf::from("/Applications/Antigravity.app/Contents/Resources/app/bin/agy"));
    } else {
        if let Some(ref home) = home {
            candidates.push(home.join(".local/bin/agy"));
        }
        candidates.push(PathBuf::from("/usr/local/bin/agy"));
        candidates.push(PathBuf::from("/usr/bin/agy"));
    }

    for candidate in candidates {
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    let bin_name = if cfg!(target_os = "windows") { "agy.exe" } else { "agy" };
    if let Some(path_env) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

fn emit_log(
    app: &AppHandle,
    level: &str,
    trigger_source: &str,
    email: Option<String>,
    model: Option<String>,
    message: String,
    after_reset_time: Option<String>,
) {
    let entry = {
        let runtime = app.state::<WarmupRuntime>();
        let Ok(mut inner) = runtime.inner.lock() else {
            return;
        };
        inner.push_log(level, trigger_source, email, model, message, after_reset_time)
    };
    let _ = app.emit("warmup://log", &entry);
}

fn update_progress(app: &AppHandle, f: impl FnOnce(&mut WarmupProgress)) {
    let snapshot = {
        let runtime = app.state::<WarmupRuntime>();
        let Ok(mut inner) = runtime.inner.lock() else {
            return;
        };
        f(&mut inner.progress);
        inner.progress.clone()
    };
    let _ = app.emit("warmup://progress", &snapshot);
}

fn set_item_progress(app: &AppHandle, email: &str, status: &str, step_text: &str, error: Option<String>, reply_preview: Option<String>, after_reset_time: Option<String>) {
    update_progress(app, |progress| {
        progress.items.insert(
            email.to_string(),
            WarmupItemProgress {
                status: status.to_string(),
                step_text: step_text.to_string(),
                reply_preview,
                error,
                after_reset_time,
                updated_at: Utc::now().to_rfc3339(),
            },
        );
    });
}

async fn run_agy_prompt(agy_exe: &Path, empty_cwd: &Path) -> Result<String, String> {
    let mut cmd = tokio::process::Command::new(agy_exe);
    cmd.args([
        "--model",
        FIXED_WARMUP_MODEL,
        "--effort",
        "low",
        "--disable-slash-commands",
        "--print-timeout",
        "45s",
        "--print=Reply 1",
    ])
    .current_dir(empty_cwd)
    .stdin(std::process::Stdio::null())
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::piped())
    .kill_on_drop(true);

    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }

    let output = tokio::time::timeout(Duration::from_secs(PROMPT_TIMEOUT_SECS), cmd.output())
        .await
        .map_err(|_| format!("agy CLI timed out after {PROMPT_TIMEOUT_SECS}s"))?
        .map_err(|e| format!("Failed to invoke agy CLI: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if detail.is_empty() {
            format!("agy CLI exited with status {}", output.status)
        } else {
            detail
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn begin_job(app: &AppHandle, account_ids: &[String], trigger_source: &str) -> Result<(WarmupProgress, Vec<(String, String)>), String> {
    let mut seen = HashSet::new();
    let mut targets = Vec::new();
    for id in account_ids {
        let trimmed = id.trim();
        if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
            continue;
        }
        let account = super::account::load_account(trimmed)?;
        if account.disabled {
            continue;
        }
        targets.push((account.id, account.email));
    }
    if targets.is_empty() {
        return Err("No enabled accounts selected for warmup.".to_string());
    }

    let now_iso = Utc::now().to_rfc3339();
    let mut items = BTreeMap::new();
    for (_, email) in &targets {
        items.insert(
            email.clone(),
            WarmupItemProgress {
                status: "queued".to_string(),
                step_text: "Queued".to_string(),
                reply_preview: None,
                error: None,
                after_reset_time: None,
                updated_at: now_iso.clone(),
            },
        );
    }

    let progress = WarmupProgress {
        active: true,
        job_id: Some(Utc::now().timestamp_millis().to_string()),
        trigger_source: Some(trigger_source.to_string()),
        model: FIXED_WARMUP_MODEL.to_string(),
        model_label: FIXED_WARMUP_MODEL_LABEL.to_string(),
        started_at: Some(now_iso),
        finished_at: None,
        total: targets.len(),
        completed: 0,
        succeeded: 0,
        failed: 0,
        current_index: 0,
        current_email: None,
        stage: "preparing".to_string(),
        stage_label: format!("Preparing warmup for {} account(s)...", targets.len()),
        original_email: None,
        items,
        summary: None,
    };

    {
        let runtime = app.state::<WarmupRuntime>();
        let mut inner = runtime.inner.lock().map_err(|e| e.to_string())?;
        if inner.activating {
            return Err("A warmup job is already running.".to_string());
        }
        inner.activating = true;
        inner.progress = progress.clone();
    }

    let _ = app.emit("warmup://progress", &progress);
    emit_log(
        app,
        "info",
        trigger_source,
        None,
        Some(FIXED_WARMUP_MODEL.to_string()),
        format!("Started warmup for {} account(s) using {FIXED_WARMUP_MODEL_LABEL}", targets.len()),
        None,
    );

    Ok((progress, targets))
}

async fn run_warmup_job(app: AppHandle, targets: Vec<(String, String)>, trigger_source: String, agy_exe: PathBuf) {
    let empty_cwd = match super::account::get_data_dir() {
        Ok(dir) => {
            let cwd = dir.join(EMPTY_CWD_DIR);
            let _ = fs::create_dir_all(&cwd);
            cwd
        }
        Err(_) => std::env::temp_dir(),
    };

    let original_account = super::account::get_current_account_id_for_target(Some("app"))
        .ok()
        .flatten()
        .and_then(|id| super::account::load_account(&id).ok())
        .map(|acc| (acc.id, acc.email));

    if let Some((_, ref orig_email)) = original_account {
        update_progress(&app, |p| {
            p.original_email = Some(orig_email.clone());
        });
    } else {
        emit_log(
            &app,
            "warn",
            &trigger_source,
            None,
            None,
            "Could not read current account before warmup; automatic restore will be skipped.".to_string(),
            None,
        );
    }

    let integration = super::integration::SystemManager::new(app.clone());
    let total = targets.len();
    let mut cfg = load_config();
    let mut succeeded = 0usize;
    let mut failed = 0usize;

    for (idx, (account_id, email)) in targets.iter().enumerate() {
        let step_tag = format!("[{}/{}]", idx + 1, total);

        update_progress(&app, |p| {
            p.current_index = idx + 1;
            p.current_email = Some(email.clone());
            p.stage = "switching".to_string();
            p.stage_label = format!("{step_tag} {email}: switching shared credentials...");
        });
        set_item_progress(&app, email, "switching", "Switching credentials...", None, None, None);
        emit_log(
            &app,
            "info",
            &trigger_source,
            Some(email.clone()),
            Some(FIXED_WARMUP_MODEL.to_string()),
            format!("{step_tag} Starting warmup, switching credentials..."),
            None,
        );

        let result: Result<(String, Option<String>), String> = async {
            super::account::switch_account(account_id, Some("shared_credentials"), &integration).await?;

            update_progress(&app, |p| {
                p.stage = "prompting".to_string();
                p.stage_label = format!("{step_tag} {email}: sending prompt ({FIXED_WARMUP_MODEL_LABEL})...");
            });
            set_item_progress(&app, email, "prompting", "Sending minimal prompt...", None, None, None);
            emit_log(
                &app,
                "info",
                &trigger_source,
                Some(email.clone()),
                Some(FIXED_WARMUP_MODEL.to_string()),
                format!("{step_tag} Credentials switched, invoking {FIXED_WARMUP_MODEL}..."),
                None,
            );

            let reply = run_agy_prompt(&agy_exe, &empty_cwd).await?;
            let preview: String = reply.chars().take(120).collect();

            update_progress(&app, |p| {
                p.stage = "refreshing".to_string();
                p.stage_label = format!("{step_tag} {email}: reply received, refreshing quota...");
            });
            set_item_progress(&app, email, "refreshing", "Refreshing quota...", None, Some(preview.clone()), None);
            emit_log(
                &app,
                "info",
                &trigger_source,
                Some(email.clone()),
                Some(FIXED_WARMUP_MODEL.to_string()),
                format!("{step_tag} Model replied, refreshing quota..."),
                None,
            );

            let mut after_reset_time = None;
            if let Ok(mut account) = super::account::load_account(account_id) {
                match super::account::fetch_quota_with_retry(&mut account).await {
                    Ok(quota) => {
                        let _ = super::account::update_account_quota(&account.id, quota.clone());
                        account.update_quota(quota);
                        after_reset_time = gemini_weekly_bucket(&account)
                            .map(|b| b.reset_time.clone())
                            .filter(|s| !s.is_empty());
                        super::tray::update_tray_menus(&app);
                        let _ = app.emit("accounts://refreshed", ());
                    }
                    Err(refresh_err) => {
                        emit_log(
                            &app,
                            "warn",
                            &trigger_source,
                            Some(email.clone()),
                            Some(FIXED_WARMUP_MODEL.to_string()),
                            format!("{step_tag} Prompt sent, but quota refresh failed: {refresh_err}"),
                            None,
                        );
                    }
                }
            }

            Ok((preview, after_reset_time))
        }
        .await;

        match result {
            Ok((preview, after_reset_time)) => {
                succeeded += 1;
                cfg.last_activated_at.insert(email.clone(), Utc::now().timestamp_millis());
                let _ = save_config(&cfg);
                update_progress(&app, |p| {
                    p.completed += 1;
                    p.succeeded += 1;
                });
                set_item_progress(
                    &app,
                    email,
                    "success",
                    "Warmup succeeded",
                    None,
                    Some(preview),
                    after_reset_time.clone(),
                );
                emit_log(
                    &app,
                    "success",
                    &trigger_source,
                    Some(email.clone()),
                    Some(FIXED_WARMUP_MODEL.to_string()),
                    format!("{step_tag} Warmup succeeded ({FIXED_WARMUP_MODEL})"),
                    after_reset_time,
                );
            }
            Err(err) => {
                failed += 1;
                update_progress(&app, |p| {
                    p.completed += 1;
                    p.failed += 1;
                });
                set_item_progress(&app, email, "error", &format!("Failed: {err}"), Some(err.clone()), None, None);
                emit_log(
                    &app,
                    "error",
                    &trigger_source,
                    Some(email.clone()),
                    Some(FIXED_WARMUP_MODEL.to_string()),
                    format!("{step_tag} Warmup failed: {err}"),
                    None,
                );
            }
        }
    }

    if let Some((orig_id, orig_email)) = original_account {
        update_progress(&app, |p| {
            p.stage = "restoring".to_string();
            p.current_email = Some(orig_email.clone());
            p.stage_label = format!("Restoring original account: {orig_email}...");
        });
        emit_log(
            &app,
            "info",
            &trigger_source,
            Some(orig_email.clone()),
            None,
            format!("Restoring original account: {orig_email}..."),
            None,
        );
        match super::account::switch_account(&orig_id, Some("shared_credentials"), &integration).await {
            Ok(()) => emit_log(
                &app,
                "info",
                &trigger_source,
                Some(orig_email.clone()),
                None,
                format!("Restored original account: {orig_email}"),
                None,
            ),
            Err(err) => emit_log(
                &app,
                "error",
                &trigger_source,
                Some(orig_email),
                None,
                format!("Failed to restore original account: {err}"),
                None,
            ),
        }
    }

    let summary = if failed == 0 {
        format!("Warmup completed: {succeeded}/{total} account(s) succeeded")
    } else {
        format!("Warmup finished: {succeeded} succeeded, {failed} failed ({total} total)")
    };

    let final_progress = {
        let runtime = app.state::<WarmupRuntime>();
        let Ok(mut inner) = runtime.inner.lock() else {
            return;
        };
        inner.activating = false;
        inner.progress.active = false;
        inner.progress.stage = "done".to_string();
        inner.progress.finished_at = Some(Utc::now().to_rfc3339());
        inner.progress.current_email = None;
        inner.progress.summary = Some(summary.clone());
        inner.progress.stage_label = summary.clone();
        inner.progress.clone()
    };

    emit_log(
        &app,
        if failed == 0 { "success" } else { "warn" },
        &trigger_source,
        None,
        Some(FIXED_WARMUP_MODEL.to_string()),
        summary,
        None,
    );
    let _ = app.emit("warmup://progress", &final_progress);
    let _ = app.emit("warmup://done", &final_progress);
    let _ = app.emit("accounts://refreshed", ());
}

#[tauri::command]
pub async fn get_warmup_state(app: AppHandle) -> Result<WarmupStateSnapshot, String> {
    let config = tokio::task::spawn_blocking(load_config)
        .await
        .map_err(|_| "Failed to read warmup config".to_string())?;
    let agy_path = find_agy_executable();
    let (progress, logs) = {
        let runtime = app.state::<WarmupRuntime>();
        let inner = runtime.inner.lock().map_err(|e| e.to_string())?;
        (inner.progress.clone(), inner.logs.clone())
    };
    Ok(WarmupStateSnapshot {
        config,
        progress,
        logs,
        agy_available: agy_path.is_some(),
        agy_path: agy_path.map(|p| p.display().to_string()),
        model: FIXED_WARMUP_MODEL.to_string(),
        model_label: FIXED_WARMUP_MODEL_LABEL.to_string(),
    })
}

#[tauri::command]
pub async fn save_warmup_config(
    _app: AppHandle,
    patch: WarmupConfigPatch,
) -> Result<WarmupConfig, String> {
    tokio::task::spawn_blocking(move || {
        let mut cfg = load_config();
        if let Some(auto_enabled) = patch.auto_enabled {
            cfg.auto_enabled = auto_enabled;
        }
        if let Some(interval_minutes) = patch.interval_minutes {
            cfg.interval_minutes = interval_minutes.max(10);
        }
        if let Some(auto_emails) = patch.auto_emails {
            cfg.auto_emails = auto_emails;
        }
        cfg = cfg.normalize();
        save_config(&cfg)?;
        Ok(cfg)
    })
    .await
    .map_err(|_| "Failed to save warmup config".to_string())?
}

#[tauri::command]
pub async fn start_quota_warmup(
    app: AppHandle,
    account_ids: Vec<String>,
) -> Result<WarmupProgress, String> {
    let cfg = load_config();
    if cfg.disabled {
        return Err("Quota warmup is disabled in warmup_config.json.".to_string());
    }
    let agy_exe = find_agy_executable().ok_or_else(|| {
        "agy CLI was not found. Install Antigravity CLI or set AGY_EXECUTABLE.".to_string()
    })?;
    let (progress, targets) = begin_job(&app, &account_ids, "manual")?;
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        run_warmup_job(handle, targets, "manual".to_string(), agy_exe).await;
    });
    Ok(progress)
}

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(AUTO_TICK_SECS));
        loop {
            ticker.tick().await;
            let cfg = load_config();
            if cfg.disabled || !cfg.auto_enabled {
                continue;
            }
            let now_ms = Utc::now().timestamp_millis();
            let interval_ms = (cfg.interval_minutes.max(10) as i64) * 60_000;
            let should_run = {
                let runtime = app.state::<WarmupRuntime>();
                let Ok(mut inner) = runtime.inner.lock() else {
                    continue;
                };
                if inner.activating {
                    false
                } else if inner
                    .last_auto_tick_ms
                    .is_some_and(|last| now_ms.saturating_sub(last) < interval_ms)
                {
                    false
                } else {
                    inner.last_auto_tick_ms = Some(now_ms);
                    true
                }
            };
            if !should_run {
                continue;
            }
            let Some(agy_exe) = find_agy_executable() else {
                continue;
            };
            let accounts = tokio::task::spawn_blocking(super::account::list_accounts)
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
            let due_ids = select_due_account_ids(&accounts, &cfg, now_ms);
            if due_ids.is_empty() {
                continue;
            }
            if let Ok((_progress, targets)) = begin_job(&app, &due_ids, "auto") {
                run_warmup_job(app.clone(), targets, "auto".to_string(), agy_exe).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{quota::QuotaGroup, QuotaData, TokenData};

    fn make_account(id: &str, email: &str, disabled: bool, weekly_fraction: f64, known: bool) -> Account {
        let mut account = Account::new(
            id.to_string(),
            email.to_string(),
            TokenData::new("a".into(), "r".into(), 3600, Some(email.into()), None, None, false, None),
        );
        account.disabled = disabled;
        let mut quota = QuotaData::new();
        quota.quota_groups = Some(vec![QuotaGroup {
            display_name: "Gemini Models".to_string(),
            description: None,
            buckets: vec![QuotaBucket {
                bucket_id: "gemini-weekly".to_string(),
                window: "weekly".to_string(),
                remaining_fraction: weekly_fraction,
                remaining_fraction_known: Some(known),
                reset_time: "2027-01-01T00:00:00Z".to_string(),
                display_name: None,
                description: None,
            }],
        }]);
        account.quota = Some(quota);
        account
    }

    #[test]
    fn normalizes_legacy_model_and_clamps_interval_while_preserving_history() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE);
        fs::write(
            &path,
            r#"{
              "disabled": false,
              "autoEnabled": true,
              "intervalMinutes": 3,
              "model": "gemini-3.8-flash-low",
              "autoEmails": ["a@example.com", " a@example.com ", ""],
              "lastActivatedAt": { "a@example.com": 12345 }
            }"#,
        )
        .unwrap();

        let loaded = load_config_at(&path);
        assert_eq!(loaded.model, FIXED_WARMUP_MODEL);
        assert_eq!(loaded.interval_minutes, 10);
        assert_eq!(loaded.auto_emails, vec!["a@example.com"]);
        assert_eq!(loaded.last_activated_at.get("a@example.com"), Some(&12345));

        let persisted: WarmupConfig =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(persisted.model, FIXED_WARMUP_MODEL);
        assert_eq!(persisted.interval_minutes, 10);
    }

    #[test]
    fn detects_full_weekly_gemini_quota_only_for_enabled_accounts() {
        let full = make_account("1", "full@example.com", false, 1.0, true);
        let partial = make_account("2", "partial@example.com", false, 0.8, true);
        let unknown = make_account("3", "unknown@example.com", false, 1.0, false);
        let disabled = make_account("4", "disabled@example.com", true, 1.0, true);
        assert!(needs_gemini_weekly_activation(&full));
        assert!(!needs_gemini_weekly_activation(&partial));
        assert!(!needs_gemini_weekly_activation(&unknown));
        assert!(!needs_gemini_weekly_activation(&disabled));
    }

    #[test]
    fn find_agy_executable_respects_env_override() {
        let dir = tempfile::tempdir().unwrap();
        let fake_agy = dir.path().join("agy-fake");
        fs::write(&fake_agy, "stub").unwrap();
        let prev = std::env::var_os("AGY_EXECUTABLE");
        std::env::set_var("AGY_EXECUTABLE", &fake_agy);
        let found = find_agy_executable();
        match prev {
            Some(v) => std::env::set_var("AGY_EXECUTABLE", v),
            None => std::env::remove_var("AGY_EXECUTABLE"),
        }
        assert_eq!(found, Some(fake_agy));
    }

    #[test]
    fn log_buffer_caps_at_max_logs_and_assigns_monotonic_ids() {
        let mut inner = WarmupInner::default();
        for i in 0..(MAX_LOGS + 25) {
            inner.push_log("info", "manual", None, None, format!("msg-{i}"), None);
        }
        assert_eq!(inner.logs.len(), MAX_LOGS);
        assert_eq!(inner.logs[0].id, (MAX_LOGS + 25) as u64);
        assert_eq!(inner.logs[0].message, format!("msg-{}", MAX_LOGS + 24));
    }

    #[test]
    fn auto_due_accounts_respect_cooldown_and_monitor_filter() {
        let now = 2_000_000_000_000_i64;
        let a = make_account("1", "a@example.com", false, 1.0, true);
        let b = make_account("2", "b@example.com", false, 1.0, true);
        let c = make_account("3", "c@example.com", false, 1.0, true);
        let mut cfg = WarmupConfig {
            auto_enabled: true,
            auto_emails: vec!["a@example.com".into(), "b@example.com".into()],
            ..WarmupConfig::default()
        };
        cfg.last_activated_at.insert("a@example.com".into(), now - 60_000);
        cfg.last_activated_at
            .insert("b@example.com".into(), now - AUTO_COOLDOWN_MS - 1_000);
        let due = select_due_account_ids(&[a, b, c], &cfg, now);
        assert_eq!(due, vec!["2"]);
    }
}
