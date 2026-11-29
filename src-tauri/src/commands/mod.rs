use crate::models::{Account, AppConfig, QuotaData};
use crate::modules;
use tauri::Emitter;

/// WebView projection. Credentials and device identifiers stay in Rust.
#[derive(serde::Serialize)]
pub struct AccountView {
    id: String,
    email: String,
    name: Option<String>,
    quota: Option<QuotaData>,
    disabled: bool,
    disabled_reason: Option<String>,
    disabled_at: Option<i64>,
    protected_models: std::collections::HashSet<String>,
    custom_label: Option<String>,
    validation_blocked: bool,
    validation_blocked_until: Option<i64>,
    validation_blocked_reason: Option<String>,
    validation_url: Option<String>,
    created_at: i64,
    last_used: i64,
}

impl From<Account> for AccountView {
    fn from(account: Account) -> Self {
        Self {
            id: account.id,
            email: account.email,
            name: account.name,
            quota: account.quota,
            disabled: account.disabled,
            disabled_reason: account.disabled_reason,
            disabled_at: account.disabled_at,
            protected_models: account.protected_models,
            custom_label: account.custom_label,
            validation_blocked: account.validation_blocked,
            validation_blocked_until: account.validation_blocked_until,
            validation_blocked_reason: account.validation_blocked_reason,
            validation_url: account.validation_url,
            created_at: account.created_at,
            last_used: account.last_used,
        }
    }
}

/// 列出所有账号
#[tauri::command]
pub async fn list_accounts() -> Result<Vec<AccountView>, String> {
    tokio::task::spawn_blocking(|| modules::list_accounts().map(|accounts| accounts.into_iter().map(AccountView::from).collect()))
        .await
        .unwrap_or_else(|_| Err("Task panicked".to_string()))
}

/// Read-only, credential-free account dashboard with explicit index/read counts.
#[tauri::command]
pub async fn get_account_dashboard_snapshot(
) -> Result<modules::account_dashboard::DashboardSnapshot, String> {
    tokio::task::spawn_blocking(modules::account_dashboard::snapshot)
        .await
        .map_err(|_| "dashboard_task_failed".to_string())?
}

/// Resolve the running App identity without exposing credentials or selecting
/// the first saved account when identity discovery fails.
#[tauri::command]
pub async fn get_menu_bar_snapshot(
) -> Result<modules::account_dashboard::DashboardSnapshot, String> {
    tokio::task::spawn_blocking(|| {
        #[allow(unused_mut)]
        let mut snapshot = modules::account_dashboard::snapshot()?;
        #[cfg(target_os = "macos")]
        {
            let config = modules::load_app_config()?;
            modules::account_dashboard::apply_running_identity(&mut snapshot,
                modules::app_identity::running_email(config.antigravity_executable.as_deref()));
        }
        Ok(snapshot)
    }).await.map_err(|_| "dashboard_task_failed".to_string())?
}

#[tauri::command]
pub async fn set_menu_bar_preferences(
    app: tauri::AppHandle,
    quota_scope: Option<crate::models::config::MenuBarQuotaScope>,
    patch: Option<crate::models::config::MenuBarPreferencesPatch>,
) -> Result<crate::models::config::MenuBarPreferences, String> {
    let mut patch = patch.unwrap_or_default();
    if let Some(scope) = quota_scope { patch.quota_scope = Some(scope); }
    let preferences = tokio::task::spawn_blocking(move || modules::config::set_menu_bar_preferences(patch))
        .await.map_err(|_| "settings_task_failed".to_string())??;
    app.emit("menubar://preferences-updated", &preferences).map_err(|e| e.to_string())?;
    app.emit("config://updated", ()).map_err(|e| e.to_string())?;
    Ok(preferences)
}

/// Save dashboard card selection and order without overwriting other settings.
#[tauri::command]
pub async fn set_dashboard_cards(cards: Vec<String>, order: Option<Vec<String>>) -> Result<crate::models::config::DashboardPreferences, String> {
    tokio::task::spawn_blocking(move || modules::config::set_dashboard_cards(cards, order))
        .await.map_err(|error| error.to_string())?
}

/// 添加账号
#[tauri::command]
pub async fn add_account(
    app: tauri::AppHandle,
    _email: String,
    refresh_token: String,
) -> Result<AccountView, String> {
    let service = modules::account_service::AccountService::new(
        crate::modules::integration::SystemManager::new(app.clone()),
    );

    let account = service.add_account(&refresh_token).await?;
    crate::modules::tray::update_tray_menus(&app);

    Ok(account.into())
}

/// 删除账号
/// 删除账号
#[tauri::command]
pub async fn delete_account(app: tauri::AppHandle, account_id: String) -> Result<(), String> {
    let service = modules::account_service::AccountService::new(
        crate::modules::integration::SystemManager::new(app.clone()),
    );
    service.delete_account(&account_id)?;

    Ok(())
}

/// 批量删除账号
#[tauri::command]
pub async fn delete_accounts(
    app: tauri::AppHandle,
    account_ids: Vec<String>,
) -> Result<(), String> {
    modules::logger::log_info(&format!(
        "收到批量删除请求，共 {} 个账号",
        account_ids.len()
    ));
    modules::account::delete_accounts(&account_ids).map_err(|e| {
        modules::logger::log_error(&format!("批量删除失败: {}", e));
        e
    })?;

    // 强制同步托盘
    crate::modules::tray::update_tray_menus(&app);

    Ok(())
}

/// 重新排序账号列表
/// 根据传入的账号ID数组顺序更新账号排列
#[tauri::command]
pub async fn reorder_accounts(account_ids: Vec<String>) -> Result<(), String> {
    modules::logger::log_info(&format!(
        "收到账号重排序请求，共 {} 个账号",
        account_ids.len()
    ));
    modules::account::reorder_accounts(&account_ids).map_err(|e| {
        modules::logger::log_error(&format!("账号重排序失败: {}", e));
        e
    })?;

    Ok(())
}

/// 切换账号
#[tauri::command]
pub async fn switch_account(
    app: tauri::AppHandle,
    account_id: String,
    target_ide: Option<String>,
) -> Result<(), String> {
    let service = modules::account_service::AccountService::new(
        crate::modules::integration::SystemManager::new(app.clone()),
    );

    service
        .switch_account(&account_id, target_ide.as_deref())
        .await?;

    // 同步托盘
    crate::modules::tray::update_tray_menus(&app);

    Ok(())
}

/// 获取当前账号
#[tauri::command]
pub async fn get_current_account(target_ide: Option<String>) -> Result<Option<AccountView>, String> {
    // println!("🚀 Backend Command: get_current_account called"); // Commented out to reduce noise for frequent calls, relies on frontend log for frequency
    // Actually user WANTS to see it.
    modules::logger::log_info("Backend Command: get_current_account called");

    let account_id = modules::account::get_current_account_id_for_target(target_ide.as_deref())?;

    if let Some(id) = account_id {
        // modules::logger::log_info(&format!("   Found current account ID: {}", id));
        modules::load_account(&id).map(|account| Some(account.into()))
    } else {
        modules::logger::log_info("   No current account set");
        Ok(None)
    }
}

/// Credentials are written only to a destination chosen in the native save dialog.
#[tauri::command]
pub async fn save_account_export(
    window: tauri::WebviewWindow,
    account_ids: Vec<String>,
) -> Result<Option<usize>, String> {
    use tauri_plugin_dialog::DialogExt;
    tokio::task::spawn_blocking(move || {
        let filename = account_export_filename(chrono::Local::now().naive_local());
        let language = modules::load_app_config().map(|config| config.language).unwrap_or_else(|_| modules::i18n::default_language());
        let title = modules::i18n::account_export_dialog_title(&language);
        let selected = window.dialog().file()
            .set_parent(&window)
            .set_title(title)
            .set_file_name(filename)
            .add_filter("JSON", &["json"])
            .blocking_save_file();
        let Some(selected) = selected else { return Ok(None); };
        let path = selected.into_path().map_err(|_| "Choose a local file for the account export.")?;
        modules::account::save_account_export(&account_ids, &path).map(Some)
    }).await.map_err(|_| "Account export worker failed.".to_string())?
}

fn account_export_filename(now: chrono::NaiveDateTime) -> String {
    now.format("antigravity-accounts-%Y-%m-%d_%H-%M-%S.json").to_string()
}

async fn import_account_transfer_item(
    app: &tauri::AppHandle,
    item: crate::models::AccountExportItem,
) -> Result<Account, String> {
    let response = modules::oauth::refresh_access_token_with_client(
        &item.refresh_token,
        None,
        item.oauth_client_key.as_deref(),
    )
    .await?;
    let user = modules::oauth::get_user_info(&response.access_token).await?;
    if user.email.trim().is_empty()
        || (!item.email.is_empty() && !item.email.eq_ignore_ascii_case(&user.email))
    {
        return Err("The imported credentials do not match the exported account identity.".into());
    }
    let token = crate::models::TokenData::new(
        response.access_token,
        item.refresh_token,
        response.expires_in,
        Some(user.email.clone()),
        item.project_id,
        None,
        item.is_gcp_tos,
        response.id_token,
    )
    .with_oauth_client_key(response.oauth_client_key);
    let mut account = modules::account::upsert_account(user.email, item.name.or(user.name), token)?;
    if let Some(label) = item.custom_label {
        let _write = modules::account::lock_account_file_updates()?;
        account = modules::account::load_account(&account.id)?;
        account.custom_label = Some(label);
        modules::account::save_account(&account)?;
    }
    let _ = internal_refresh_account_quota(app, &mut account).await;
    Ok(account)
}

fn parse_export_items_from_json(
    text: &str,
) -> Result<Vec<crate::models::AccountExportItem>, String> {
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    let value: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|_| "Invalid account export file format.".to_string())?;
    let items = if value.get("accounts").is_some() {
        let resp: crate::models::AccountExportResponse = serde_json::from_value(value)
            .map_err(|_| "Invalid account export file format.".to_string())?;
        if resp.schema_version != 0 && !matches!(resp.schema_version, 1 | 2) {
            return Err("Unsupported account export schema version.".into());
        }
        resp.accounts
    } else if value.is_array() {
        serde_json::from_value(value).map_err(|_| "Invalid account export file format.".to_string())?
    } else {
        vec![serde_json::from_value(value).map_err(|_| "Invalid account export file format.".to_string())?]
    };
    if items.is_empty() || items.iter().any(|item| {
        !item.refresh_token.starts_with("1//") || item.refresh_token.len() <= 3 ||
        !item.refresh_token[3..].bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    }) {
        return Err("Invalid account export file format.".into());
    }
    let mut seen = std::collections::HashSet::new();
    Ok(items.into_iter().filter(|item| seen.insert(item.refresh_token.clone())).collect())
}

#[tauri::command]
pub async fn import_account_transfer(
    app: tauri::AppHandle,
    item: crate::models::AccountExportItem,
) -> Result<AccountView, String> {
    import_account_transfer_item(&app, item).await.map(AccountView::from)
}

/// 内部辅助功能：在添加或导入账号后自动刷新一次额度
/// Skipped while automatic quota queries are off; the user refreshes manually.
async fn internal_refresh_account_quota(
    app: &tauri::AppHandle,
    account: &mut Account,
) -> Result<QuotaData, String> {
    if !modules::automatic_quota_refresh_enabled() {
        return Err("automatic_quota_refresh_disabled".into());
    }
    modules::logger::log_info(&format!("自动触发刷新配额: {}", account.email));

    // 使用带重试的查询 (Shared logic)
    match modules::account::fetch_quota_with_retry(account).await {
        Ok(quota) => {
            // 更新账号配额
            let _ = modules::update_account_quota(&account.id, quota.clone());
            account.update_quota(quota.clone());
            // 更新托盘菜单
            crate::modules::tray::update_tray_menus(app);
            let _ = app.emit("accounts://refreshed", ());
            Ok(quota)
        }
        Err(e) => {
            modules::logger::log_warn(&format!("自动刷新配额失败 ({}): {}", account.email, e));
            Err(e.to_string())
        }
    }
}

/// 查询账号配额
#[tauri::command]
pub async fn fetch_account_quota(
    app: tauri::AppHandle,
    account_id: String,
) -> crate::error::AppResult<QuotaData> {
    modules::logger::log_info(&format!("手动刷新配额请求: {}", account_id));
    let mut account =
        modules::load_account(&account_id).map_err(crate::error::AppError::Account)?;

    // 使用带重试的查询 (Shared logic)
    let quota = modules::account::fetch_quota_with_retry(&mut account).await?;

    // 4. 更新账号配额
    modules::update_account_quota(&account_id, quota.clone())
        .map_err(crate::error::AppError::Account)?;

    crate::modules::tray::update_tray_menus(&app);

    Ok(quota)
}

pub use modules::account::RefreshStats;

/// 刷新所有账号配额 (内部实现)
pub async fn refresh_all_quotas_internal(
    app_handle: Option<tauri::AppHandle>,
) -> Result<RefreshStats, String> {
    let stats = modules::account::refresh_all_quotas_logic().await?;

    // 发送全局刷新事件给 UI (如果需要)
    if let Some(handle) = app_handle {
        use tauri::Emitter;
        let _ = handle.emit("accounts://refreshed", ());
    }

    Ok(stats)
}

/// 刷新所有账号配额 (Tauri Command)
#[tauri::command]
pub async fn refresh_all_quotas(app_handle: tauri::AppHandle) -> Result<RefreshStats, String> {
    refresh_all_quotas_internal(Some(app_handle)).await
}
/// 加载配置
#[tauri::command]
pub async fn resolve_quota_refresh_notice(enable_auto_refresh: bool) -> Result<AppConfig, String> {
    modules::resolve_quota_refresh_notice(enable_auto_refresh)
}

#[tauri::command]
pub async fn load_config() -> Result<AppConfig, String> {
    let mut config = modules::load_app_config()?;
    config.antigravity_args = None;
    config.antigravity_ide_args = None;
    Ok(config)
}

/// 保存配置
#[tauri::command]
pub async fn save_config(app: tauri::AppHandle, config: AppConfig) -> Result<(), String> {
    // Ordinary saves preserve dedicated desktop preferences under
    // the same configuration lock, including stale snapshots from other windows.
    modules::save_app_config(&config)?;
    crate::utils::http::invalidate_clients();
    let _ = app.emit("config://updated", ());
    Ok(())
}

#[tauri::command]
pub async fn set_client_executable(
    window: tauri::WebviewWindow,
    ide: bool,
    reset: bool,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    tokio::task::spawn_blocking(move || {
        let executable = if reset {
            None
        } else {
            let language = modules::load_app_config()?.language;
            let title = modules::i18n::client_executable_dialog_title(&language);
            let selected = window.dialog().file().set_parent(&window).set_title(title).blocking_pick_file();
            let Some(selected) = selected else { return Ok(false); };
            let path = selected.into_path().map_err(|_| "Choose a local client executable.")?;
            let path = path.to_str().ok_or("The client path cannot be represented in the configuration.")?;
            Some(path.to_owned())
        };
        modules::config::set_client_executable(ide, executable)?;
        let _ = window.emit("config://updated", ());
        Ok(true)
    }).await.map_err(|_| "Client executable selection failed.")?
}

// --- OAuth 命令 ---

#[tauri::command]
pub async fn start_oauth_login(
    app_handle: tauri::AppHandle,
    oauth_client_key: Option<String>,
) -> Result<AccountView, String> {
    modules::logger::log_info("开始 OAuth 授权流程...");
    let service = modules::account_service::AccountService::new(
        crate::modules::integration::SystemManager::new(app_handle.clone()),
    );

    let mut account = service.start_oauth_login(oauth_client_key).await?;
    let _ = internal_refresh_account_quota(&app_handle, &mut account).await;
    Ok(account.into())
}

/// 完成 OAuth 授权（不自动打开浏览器）
#[tauri::command]
pub async fn complete_oauth_login(app_handle: tauri::AppHandle) -> Result<AccountView, String> {
    modules::logger::log_info("完成 OAuth 授权流程 (manual)...");
    let service = modules::account_service::AccountService::new(
        crate::modules::integration::SystemManager::new(app_handle.clone()),
    );

    let mut account = service.complete_oauth_login().await?;
    let _ = internal_refresh_account_quota(&app_handle, &mut account).await;
    Ok(account.into())
}

/// 预生成 OAuth 授权链接 (不打开浏览器)
#[tauri::command]
pub async fn prepare_oauth_url(
    app_handle: tauri::AppHandle,
    oauth_client_key: Option<String>,
) -> Result<String, String> {
    let service = modules::account_service::AccountService::new(
        crate::modules::integration::SystemManager::new(app_handle.clone()),
    );
    service.prepare_oauth_url(oauth_client_key).await
}

#[tauri::command]
pub async fn cancel_oauth_login() -> Result<(), String> {
    modules::oauth_server::cancel_oauth_flow();
    Ok(())
}

/// 手动提交 OAuth Code (用于远程环境无法自动回调时)
#[tauri::command]
pub fn submit_oauth_code(callback_url: String) -> Result<(), String> {
    modules::oauth_server::submit_oauth_callback(&callback_url)
}

#[tauri::command]
pub async fn list_oauth_clients(
) -> Result<Vec<crate::modules::oauth::OAuthClientDescriptor>, String> {
    crate::modules::oauth::list_oauth_clients()
}

#[tauri::command]
pub async fn get_active_oauth_client() -> Result<String, String> {
    crate::modules::oauth::get_active_oauth_client_key()
}

#[tauri::command]
pub async fn set_active_oauth_client(client_key: String) -> Result<(), String> {
    crate::modules::oauth::set_active_oauth_client_key(&client_key)
}

// --- 导入命令 ---

#[derive(serde::Serialize)]
pub struct LocalImportView {
    accounts: Vec<AccountView>,
    sources: Vec<modules::migration::LocalImportSource>,
}

#[tauri::command]
pub async fn import_local_accounts_report(app: tauri::AppHandle) -> Result<LocalImportView, String> {
    let _guard = crate::cli::SwitchLock::acquire(&modules::account::get_data_dir()?)?;
    let identities = tokio::task::spawn_blocking(|| ["app", "ide"].map(|target| (target, modules::migration::get_current_identity(Some(target)))))
        .await.map_err(|_| "Local identity discovery failed.".to_string())?;
    let report = modules::migration::import_local_accounts_report(None).await?;
    for (target, identity) in identities {
        if let Ok(identity) = identity {
            if let Some(account) = report.accounts.iter().find(|account| identity.matches(account)) {
                modules::account::set_current_account_id_with_target(&account.id, Some(target))?;
            }
        }
    }
    for mut account in report.accounts.clone() { let _ = internal_refresh_account_quota(&app, &mut account).await; }
    crate::modules::tray::update_tray_menus(&app);
    Ok(LocalImportView { accounts: report.accounts.into_iter().map(AccountView::from).collect(), sources: report.sources })
}

#[tauri::command]
pub async fn import_from_db(
    app: tauri::AppHandle,
    target_ide: Option<String>,
) -> Result<Vec<AccountView>, String> {
    let _switch_guard = crate::cli::SwitchLock::acquire(&modules::account::get_data_dir()?)?;
    let target = target_ide.clone();
    let identity = tokio::task::spawn_blocking(move || {
        modules::migration::get_current_identity(target.as_deref())
    })
    .await
    .map_err(|_| "current_identity_task_failed".to_string())?;
    let imported_accounts =
        modules::migration::import_all_local_accounts(target_ide.as_deref()).await?;

    if let Ok(identity) = identity {
        if let Some(active) = imported_accounts.iter().find(|account| identity.matches(account)) {
            modules::account::set_current_account_id_with_target(
                &active.id,
                target_ide.as_deref(),
            )?;
        }
    }

    for mut account in imported_accounts.clone() {
        let _ = internal_refresh_account_quota(&app, &mut account).await;
    }

    crate::modules::tray::update_tray_menus(&app);

    Ok(imported_accounts.into_iter().map(AccountView::from).collect())
}

#[tauri::command]
pub async fn import_custom_db(app: tauri::AppHandle, path: String) -> Result<AccountFileImportReport, String> {
    let path_ref = std::path::Path::new(&path);
    let is_json_ext = path_ref
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"));
    let json_text = std::fs::read_to_string(path_ref).ok().filter(|text| {
        let trimmed = text.trim_start_matches('\u{feff}').trim_start();
        is_json_ext || trimmed.starts_with('{') || trimmed.starts_with('[')
    });

    if let Some(text) = json_text {
        let items = parse_export_items_from_json(&text)?;
        let mut report = AccountFileImportReport { imported: 0, failed: 0 };
        for item in items {
            match import_account_transfer_item(&app, item).await {
                Ok(_) => report.imported += 1,
                Err(_) => report.failed += 1,
            }
        }
        crate::modules::tray::update_tray_menus(&app);
        let _ = app.emit("accounts://refreshed", ());
        return Ok(report);
    }
    if is_json_ext { return Err("Cannot read account export file.".into()); }

    // 调用重构后的自定义导入函数
    let mut account = modules::migration::import_from_custom_db_path(path).await?;

    // 自动触发刷新额度
    let _ = internal_refresh_account_quota(&app, &mut account).await;

    // 刷新托盘图标展示
    crate::modules::tray::update_tray_menus(&app);

    Ok(AccountFileImportReport { imported: 1, failed: 0 })
}

#[derive(serde::Serialize)]
pub struct AccountFileImportReport {
    imported: usize,
    failed: usize,
}

#[tauri::command]
pub async fn sync_account_from_db(app: tauri::AppHandle) -> Result<Option<AccountView>, String> {
    modules::account_sync::synchronize(app).await.map(|account| account.map(AccountView::from))
}

pub(crate) async fn sync_account_from_db_internal(app: tauri::AppHandle) -> Result<Option<Account>, String> {
    // Serialize the observation and index update with real credential switches.
    let _switch_guard = crate::cli::SwitchLock::acquire(&modules::account::get_data_dir()?)?;
    // Check if the current target is one we should not sync (like agy CLI)
    let index = modules::account::load_account_index()?;
    let current_target = index.current_target_ide.as_deref();
    if current_target == Some("agy") {
        modules::logger::log_info("Auto-sync skipped: current target is agy CLI");
        return Ok(None);
    }

    let target = Some("app".to_string());
    let identity = tokio::task::spawn_blocking(move || {
        modules::migration::get_current_identity(target.as_deref())
    })
    .await
    .map_err(|_| "current_identity_task_failed".to_string())??;
    let current = modules::account::get_current_account()?;
    if current.as_ref().is_some_and(|account| identity.matches(account)) {
        return Ok(None);
    }
    let from_live_app = matches!(&identity, modules::migration::CurrentIdentity::AppEmail(_));
    let mut account = match identity {
        modules::migration::CurrentIdentity::AppEmail(email) => {
            let mut matches = index
                .accounts
                .iter()
                .filter(|account| account.email.eq_ignore_ascii_case(&email));
            let active = matches.next().ok_or("running_app_account_not_imported")?;
            if matches.next().is_some() {
                return Err("running_app_account_ambiguous".into());
            }
            modules::account::load_account(&active.id)?
        }
        modules::migration::CurrentIdentity::Credentials(state) => {
            modules::migration::import_observed_oauth_state(state).await?
        }
    };

    // 既然是从数据库导入，自动将其设为 Manager 的当前账号并保留当前 target
    let account_id = account.id.clone();
    modules::account::set_current_account_id_with_target(&account_id, Some("app"))?;
    modules::account_usage::record_active_account(&account_id, chrono::Utc::now().timestamp());
    tracing::info!(
        previous_account_id = current.as_ref().map(|account| account.id.as_str()).unwrap_or("none"),
        current_account_id = account_id.as_str(),
        observation = if from_live_app { "running_app" } else { "observed_credential" },
        "Current account record synchronized; client credentials unchanged"
    );

    // 自动触发刷新额度
    let _ = internal_refresh_account_quota(&app, &mut account).await;

    // 刷新托盘图标展示
    crate::modules::tray::update_tray_menus(&app);
    let _ = app.emit("accounts://refreshed", ());

    Ok(Some(account))
}

/// 打开数据目录
#[tauri::command]
pub async fn open_data_folder() -> Result<(), String> {
    let path = modules::account::get_data_dir()?;

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开文件夹失败: {}", e))?;
    }

    #[cfg(target_os = "windows")]
    {
        use crate::utils::command::CommandExtWrapper;
        std::process::Command::new("explorer")
            .creation_flags_windows()
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开文件夹失败: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开文件夹失败: {}", e))?;
    }

    Ok(())
}

/// 获取数据目录绝对路径
#[tauri::command]
pub async fn get_data_dir_path() -> Result<String, String> {
    let path = modules::account::get_data_dir()?;
    Ok(path.to_string_lossy().to_string())
}

/// 显示主窗口
#[tauri::command]
pub async fn show_main_window(app: tauri::AppHandle) -> Result<(), String> {
    modules::desktop::show_main(&app)
}

/// 设置窗口主题（用于同步 Windows 标题栏按钮颜色）
#[tauri::command]
pub async fn set_window_theme(window: tauri::Window, theme: String) -> Result<(), String> {
    use tauri::Theme;

    let tauri_theme = match theme.as_str() {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None, // system default
    };

    window.set_theme(tauri_theme).map_err(|e| e.to_string())
}

/// 更新账号自定义标签
#[tauri::command]
pub async fn update_account_label(account_id: String, label: String) -> Result<(), String> {
    // 验证标签长度（按字符数计算，支持中文）
    if label.chars().count() > 15 {
        return Err("Label must be 15 characters or fewer.".into());
    }

    modules::logger::log_info(&format!(
        "更新账号标签: {} -> {:?}",
        account_id,
        if label.is_empty() { "无" } else { &label }
    ));

    // 与配额刷新、切换、导入等写入方共用同一把账号文件锁：
    // 读取-修改-保存必须在一个临界区内完成，避免并发写入互相覆盖；
    // 保存走 save_account 的原子写，避免崩溃时损坏账号文件。
    let _write = modules::account::lock_account_file_updates()?;
    let mut account = modules::account::load_account(&account_id)?;
    account.custom_label = if label.is_empty() { None } else { Some(label.clone()) };
    modules::account::save_account(&account)?;

    Ok(())
}

/// 读取 Antigravity 原生对话数据库中的本地 Token 用量
#[tauri::command]
pub async fn get_local_token_usage(
) -> Result<crate::modules::native_token_stats::LocalTokenUsageSummary, String> {
    let summary = tokio::task::spawn_blocking(crate::modules::native_token_stats::get_local_token_usage)
        .await
        .map_err(|error| format!("读取本地 Token 统计任务失败: {}", error))??;
    crate::modules::menu_bar_usage::remember(&summary);
    Ok(summary)
}

/// Compact local daily usage for the tray, without a network pricing request.
#[tauri::command]
pub async fn get_menu_bar_usage() -> Result<crate::modules::menu_bar_usage::MenuBarUsage, String> {
    crate::modules::menu_bar_usage::load().await
}

/// 同步 Google 官方 API 价格，用于本地费用等价估算
#[tauri::command]
pub async fn get_api_pricing() -> Result<crate::modules::api_pricing::ApiPricingSnapshot, String> {
    crate::modules::api_pricing::get_api_pricing().await
}

/// 检查 GitHub Releases 获取最新版本信息
#[tauri::command]
pub async fn check_for_updates() -> Result<crate::modules::updater::UpdateInfo, String> {
    crate::modules::updater::check_for_updates().await
}

#[tauri::command]
pub fn get_running_version() -> String { env!("CARGO_PKG_VERSION").into() }

#[tauri::command]
pub async fn download_and_install_update(app: tauri::AppHandle, expected_version: String, progress: tauri::ipc::Channel<crate::modules::updater::UpdateProgress>) -> Result<(), String> {
    crate::modules::updater::download_and_install(app, expected_version, progress).await
}

/// 获取实时/缓存汇率
#[tauri::command]
pub async fn get_exchange_rate(config_rate: Option<f64>, auto_fetch: Option<bool>) -> Result<modules::api_pricing::ExchangeRateSnapshot, String> {
    let auto = auto_fetch.unwrap_or(true);
    Ok(modules::api_pricing::get_exchange_rate(config_rate, auto).await)
}

/// 获取所有账号配额价值与等效 Token 折算总览
#[tauri::command]
pub async fn get_account_quota_valuations() -> Result<modules::account_usage::QuotaValuationResponse, String> {
    modules::account_usage::calculate_all_account_valuations().await
}

/// 获取周期配额变化历史流水与汇总统计
#[tauri::command]
pub async fn get_quota_cycle_history(account_id: Option<String>) -> Result<modules::account_usage::QuotaCycleHistoryResponse, String> {
    modules::account_usage::get_quota_cycle_history(account_id).await
}

#[cfg(test)]
mod transfer_tests {
    use super::*;
    #[test]
    fn export_file_parser_preserves_metadata_and_rejects_invalid_batches() {
        let item = serde_json::json!({"email":"fixture@example.invalid","refresh_token":"1//fixture","oauth_client_key":"fixture-client","custom_label":"Fixture","is_gcp_tos":true});
        for text in [format!("\u{feff}{}", serde_json::json!({"schema_version":2,"accounts":[item.clone()]})),
            serde_json::json!([item.clone(), item.clone()]).to_string(), item.to_string()] {
            let items = parse_export_items_from_json(&text).unwrap();
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].oauth_client_key.as_deref(), Some("fixture-client"));
            assert_eq!(items[0].custom_label.as_deref(), Some("Fixture"));
            assert!(items[0].is_gcp_tos);
        }
        for text in ["{}", "[]", r#"{"accounts":[]}"#, r#"{"schema_version":99,"accounts":[]}"#,
            r#"[{"refresh_token":"1//fixture"},{"refresh_token":""}]"#, r#"{"refresh_token":"invalid"}"#, "not-json"] {
            assert!(parse_export_items_from_json(text).is_err(), "{text}");
        }
    }
}


#[cfg(test)]
mod security_tests {
    use super::*;

    #[test]
    fn ordinary_account_response_contains_no_credentials() {
        let account = Account::new(
            "fixture-id".into(), "fixture@example.test".into(),
            crate::models::TokenData::new(
                "fixture-access".into(), "fixture-refresh".into(), 3600, None, None, None, false, None,
            ),
        );
        let json = serde_json::to_value(AccountView::from(account)).unwrap();
        assert_eq!(json["id"], "fixture-id");
        assert!(json.get("token").is_none());
        assert!(json.get("device_profile").is_none());
        assert!(!json.to_string().contains("fixture-refresh"));
    }

    #[test]
    fn native_export_filename_uses_local_calendar_time() {
        let date = chrono::NaiveDate::from_ymd_opt(2026, 10, 12).unwrap();
        let time = date.and_hms_opt(3, 5, 0).unwrap();
        assert_eq!(account_export_filename(time), "antigravity-accounts-2026-10-12_03-05-00.json");
    }
}
