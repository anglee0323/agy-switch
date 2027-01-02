use crate::modules::{cli_credentials, credential_store, db, device, process, unified_credentials};
use std::fs;

pub trait SystemIntegration: Send + Sync {
    /// 当切换账号时执行的系统层操作（如杀进程、写入文件、注入数据库）
    async fn on_account_switch(
        &self,
        account: &crate::models::Account,
        target_ide: Option<&str>,
    ) -> Result<(), String>;

    /// The CLI overrides only launch I/O; GUI launch behavior stays unchanged.
    fn start_application(&self, target_ide: Option<&str>) -> Result<(), String> {
        process::start_antigravity(target_ide)
    }

    /// 更新系统托盘（如果适用）
    fn update_tray(&self);
}

/// 桌面版实现：包含完整的进程控制 and UI 同步
pub struct DesktopIntegration {
    pub app_handle: tauri::AppHandle,
}

impl SystemIntegration for DesktopIntegration {
    async fn on_account_switch(
        &self,
        account: &crate::models::Account,
        target_ide: Option<&str>,
    ) -> Result<(), String> {
        let integration = DesktopIntegration {
            app_handle: self.app_handle.clone(),
        };
        let account = account.clone();
        let target = target_ide.map(str::to_owned);
        tokio::task::spawn_blocking(move || {
            DesktopIntegration::switch_sync(&integration, &account, target.as_deref())
        })
        .await
        .map_err(|_| "Account switch worker failed.".to_string())?
    }

    fn update_tray(&self) {
        let _ = crate::modules::tray::update_tray_menus(&self.app_handle);
    }
}

impl DesktopIntegration {
    /// Shared credential/process operations; callbacks may be headless (CLI).
    pub(crate) fn switch_sync(
        integration: &impl SystemIntegration,
        account: &crate::models::Account,
        target_ide: Option<&str>,
    ) -> Result<(), String> {
        crate::modules::logger::log_info(&format!(
            "[Desktop] Executing system switch for: {} (target_ide: {:?})",
            account.email, target_ide
        ));

        // The shared App+agy credentials only: no client, Hub or other process is closed or
        // started. A running App keeps the session it already loaded until it restarts.
        if target_ide == Some("shared_credentials") {
            return write_to_system_keyring(account, false);
        }

        // Antigravity IDE 2.6+ signs in with the shared App/agy credential, so App/CLI and
        // IDE switching are one operation. A running IDE is closed and reopened with the App.
        let shared_ide = shared_ide_scope(target_ide);
        let target_ide = if shared_ide { Some("app") } else { target_ide };

        #[cfg(target_os = "linux")]
        if !shared_ide && process::get_antigravity_executable_path(target_ide).is_none()
            && !(matches!(target_ide, Some("app" | "agy")) && cli_session_path()?.is_some()) {
            return Err("Cannot find Antigravity. Set its executable path in Settings, or install and initialize agy before switching accounts.".into());
        }

        // 1. 智能检测运行中的进程，并安全关闭对应客户端
        let is_ide_mode = target_ide == Some("ide");
        let is_app_cli_mode = target_ide == Some("app");
        let is_vscode_mode = target_ide == Some("vscode");
        let candidate_dbs = client_databases(target_ide, shared_ide)?;
        if (is_ide_mode || is_vscode_mode) && candidate_dbs.is_empty() {
            return Err("No initialized database found for the selected client. Open and sign in to it first, or configure its executable path in Settings.".into());
        }
        // A standalone agy Hub can outlive the App and retain its old session.
        // Observe it before closing anything; unknown ownership must block writes.
        let hubs = if is_ide_mode || is_vscode_mode { vec![] } else {
            crate::modules::app_hub::snapshot().map_err(|_| "Cannot verify the Antigravity App Hub. Finish running agy commands before retrying.")?
        };
        let app_running = if is_ide_mode || is_vscode_mode { false } else { process::is_antigravity_running(None) };
        let ide_running = if (is_app_cli_mode && !shared_ide) || is_vscode_mode { false } else { process::is_antigravity_running(Some("ide")) };

        // VS Code keeps running: both flags are false and its credentials are replaced in place.
        let (mut reopen_app, mut reopen_ide) = (false, false);
        let switched = (|| {
            if app_running {
                reopen_app = true;
                process::close_antigravity(20, None)?;
            }
            if ide_running {
                reopen_ide = true;
                process::close_antigravity(20, Some("ide"))?;
            }
            update_client_credentials(
                || crate::modules::app_hub::close(&hubs, false).map_err(|_| "Cannot stop the Antigravity App Hub; credentials were not changed.".into()),
                || write_client_credentials(account, target_ide, &candidate_dbs),
                || crate::modules::app_hub::restart(&hubs),
            )
        })();

        // 3. 刚才开着哪个就重新打开哪个；切换失败时也要打开，不能把用户的客户端留在关闭状态
        reopen_clients(switched, reopen_app, reopen_ide, |target| integration.start_application(target))?;

        // 4. 更新托盘
        integration.update_tray();

        Ok(())
    }
}

/// App/CLI and IDE targets share one sign-in when the installed IDE is 2.6 or later.
pub(crate) fn shared_ide_scope(target_ide: Option<&str>) -> bool {
    matches!(target_ide, Some("app" | "ide")) && crate::modules::version::ide_shares_app_sign_in()
}

/// Restart the observed Hub even after a failed write. Start it before the App
/// can reconnect, so its cached credentials cannot win a race with the switch.
fn update_client_credentials(
    stop: impl FnOnce() -> Result<(), String>,
    write: impl FnOnce() -> Result<(), String>,
    restart: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    stop()?;
    let written = write();
    let restarted = restart();
    written.and(restarted)
}

/// Reopen what this switch closed, also after a failure, and report the first error.
fn reopen_clients(
    switched: Result<(), String>,
    app: bool,
    ide: bool,
    start: impl Fn(Option<&str>) -> Result<(), String>,
) -> Result<(), String> {
    let app = if app { start(None) } else { Ok(()) };
    let ide = if ide { start(Some("ide")) } else { Ok(()) };
    switched.and(app).and(ide)
}

/// Initialized databases of the selected client, including a custom
/// `--user-data-dir`. App and IDE must not share one unless they share a sign-in.
pub(crate) fn client_databases(target: Option<&str>, shared_ide: bool) -> Result<Vec<std::path::PathBuf>, String> {
    let databases: Vec<_> = db::get_all_candidate_db_paths(target).into_iter().filter(|path| path.is_file()).collect();
    if !shared_ide && matches!(target, Some("app" | "ide")) {
        let other = db::get_all_candidate_db_paths(Some(if target == Some("ide") { "app" } else { "ide" }));
        reject_shared_databases(&databases, &other)?;
    }
    Ok(databases)
}

/// The one credential write shared by manual and automatic switches.
pub(crate) fn write_client_credentials(
    account: &crate::models::Account,
    target: Option<&str>,
    databases: &[std::path::PathBuf],
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    if !matches!(target, Some("ide" | "vscode")) {
        crate::modules::app_state_recovery::recover_default()?;
    }
    write_client_storage(account, target, databases, dirs::home_dir().as_deref(), || write_to_system_keyring(account, false))
}

/// Credential writes are scoped separately from process control for isolated verification.
fn write_client_storage(
    account: &crate::models::Account,
    target: Option<&str>,
    databases: &[std::path::PathBuf],
    home: Option<&std::path::Path>,
    write_app_and_cli: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if matches!(target, None | Some("app" | "all")) { write_app_and_cli()?; }
    if matches!(target, None | Some("vscode" | "all")) {
        if let Some(home) = home {
            let gemini = home.join(".gemini");
            if gemini.is_dir() {
                cli_credentials::write_session(&gemini.join("jetski-standalone-oauth-token"), &cli_credentials::payload(&account.token)?)?;
            }
        }
    }
    for path in databases {
        let storage = path.with_file_name("storage.json");
        if storage.is_file() {
            if let Some(profile) = &account.device_profile { device::write_profile(&storage, profile)?; }
        }
        inject_client_database(account, path)?;
    }
    Ok(())
}

fn inject_client_database(account: &crate::models::Account, path: &std::path::PathBuf) -> Result<(), String> {
    fs::copy(path, path.with_extension("vscdb.backup"))
        .map_err(|e| format!("Cannot back up client database: {e}"))?;
    db::inject_token(path, &account.token.access_token, &account.token.refresh_token, account.token.expiry_timestamp,
        &account.email, account.token.is_gcp_tos, account.token.project_id.as_deref(), account.token.id_token.as_deref(), account.token.oauth_client_key.as_deref())?;
    Ok(())
}

fn reject_shared_databases(selected: &[std::path::PathBuf], other: &[std::path::PathBuf]) -> Result<(), String> {
    if selected.iter().any(|path| other.contains(path)) {
        return Err("App and IDE share a user-data directory. Configure separate client data directories before switching independently.".into());
    }
    Ok(())
}

fn cli_session_path() -> Result<Option<std::path::PathBuf>, String> {
    let home = dirs::home_dir().ok_or("Failed to resolve user home directory")?;
    cli_credentials::session_path(&home)
}

pub fn read_cli_credentials() -> Result<crate::modules::migration::ImportedOAuthState, String> {
    let path = cli_session_path()?.ok_or("No initialized agy CLI session found.")?;
    let payload = std::fs::read_to_string(path)
        .map_err(|error| format!("Cannot read agy session: {error}"))?;
    parse_keyring_payload(&payload)
}

/// Sync the APP's platform credential store and an existing native agy session.
pub(crate) fn write_to_system_keyring(
    account: &crate::models::Account,
    cli_only: bool,
) -> Result<(), String> {
    let payload_json = cli_credentials::payload(&account.token)?;
    let cli_path = cli_session_path()?;

    // Explicit CLI switches do not need or modify the APP credential store.
    // Require initialization so a missing session cannot be reported as success.
    if cli_only {
        return cli_credentials::sync_session(cli_path.as_deref(), &payload_json, true);
    }

    crate::modules::logger::log_info(&format!(
        "[Desktop] Writing token to system credential store for: {}",
        account.email
    ));

    let home = dirs::home_dir().ok_or("Failed to resolve user home directory")?;
    if unified_credentials::is_unified_token(&account.token) {
        write_unified_credentials(account, &payload_json, cli_path.as_deref(), &home)?;
    } else {
        write_legacy_credentials(&payload_json, cli_path.as_deref(), &home)?;
    }

    crate::modules::logger::log_info(
        "[Desktop] Successfully wrote token to system credential store.",
    );
    Ok(())
}

/// Antigravity 2.40+ reads `gemini:antigravity-unified` while the marker file
/// exists. Unified accounts carry tokens from that OAuth client, so write the
/// native Unified payload and keep the marker in place.
fn write_unified_credentials(
    account: &crate::models::Account,
    cli_payload: &str,
    cli_path: Option<&std::path::Path>,
    home: &std::path::Path,
) -> Result<(), String> {
    let existing = credential_store::read(unified_credentials::ACCOUNT).ok();
    let payload =
        unified_credentials::payload(&account.email, &account.token, existing.as_deref())?;
    let cli_path = cli_path.map(std::path::Path::to_path_buf);
    let cli_payload = cli_payload.to_owned();
    let home = home.to_path_buf();
    credential_store::write_with_commit(unified_credentials::ACCOUNT, &payload, move || {
        sync_cli_session(
            cli_path.as_deref(),
            &cli_payload,
            "Unified credential was updated",
        )?;
        unified_credentials::ensure_session(&home)
    })?;
    crate::modules::logger::log_info(
        "[Desktop] Wrote token to the Antigravity Unified credential slot.",
    );
    Ok(())
}

/// Classic accounts keep using `gemini:antigravity`. Clear any Unified session
/// marker so Antigravity 2.40+ does not ignore the credential just written.
fn write_legacy_credentials(
    payload: &str,
    cli_path: Option<&std::path::Path>,
    home: &std::path::Path,
) -> Result<(), String> {
    let cli_path = cli_path.map(std::path::Path::to_path_buf);
    let cli_payload = payload.to_owned();
    credential_store::write_with_commit(credential_store::LEGACY_ACCOUNT, payload, move || {
        sync_cli_session(
            cli_path.as_deref(),
            &cli_payload,
            "System credential store was updated",
        )
    })?;
    clear_unified_session(home)
}

fn sync_cli_session(
    cli_path: Option<&std::path::Path>,
    payload: &str,
    context: &str,
) -> Result<(), String> {
    cli_credentials::sync_session(cli_path, payload, false)
        .map_err(|error| format!("{context}, but agy session sync failed: {error}"))
}

fn clear_unified_session(home: &std::path::Path) -> Result<(), String> {
    if unified_credentials::clear_session(home)? {
        crate::modules::logger::log_info(
            "[Desktop] Cleared Antigravity Unified session marker to use the legacy credential slot.",
        );
    }
    // `read_active` also selects a Unified credential that outlived its marker,
    // so remove it even when the marker is already gone.
    credential_store::delete(unified_credentials::ACCOUNT)
        .map_err(|error| format!("Unified credential removal failed: {error}"))
}

/// Read the active shared App / CLI credential.
pub fn read_from_system_keyring() -> Result<crate::modules::migration::ImportedOAuthState, String> {
    parse_keyring_payload(&credential_store::read_active()?)
}

pub(crate) fn parse_keyring_payload(
    payload_str: &str,
) -> Result<crate::modules::migration::ImportedOAuthState, String> {
    let json: serde_json::Value = serde_json::from_str(payload_str)
        .map_err(|e| format!("Failed to parse keyring payload JSON: {}", e))?;

    let refresh_token = json
        .get("token")
        .and_then(|t| t.get("refresh_token"))
        .and_then(|v| v.as_str())
        .or_else(|| json.get("refresh_token").and_then(|v| v.as_str()))
        .ok_or_else(|| "Refresh Token not found in keyring payload".to_string())?
        .to_string();

    Ok(crate::modules::migration::ImportedOAuthState {
        refresh_token,
        is_gcp_tos: true,
        project_id: None,
    })
}

/// Desktop integration manager used by account and OAuth services.
#[derive(Clone)]
pub struct SystemManager {
    pub app_handle: tauri::AppHandle,
}

impl SystemManager {
    pub fn new(app_handle: tauri::AppHandle) -> Self {
        Self { app_handle }
    }

    pub fn update_tray(&self) {
        DesktopIntegration {
            app_handle: self.app_handle.clone(),
        }
        .update_tray();
    }
}

impl SystemIntegration for SystemManager {
    async fn on_account_switch(
        &self,
        account: &crate::models::Account,
        target_ide: Option<&str>,
    ) -> Result<(), String> {
        DesktopIntegration {
            app_handle: self.app_handle.clone(),
        }
        .on_account_switch(account, target_ide)
        .await
    }

    fn update_tray(&self) {
        SystemManager::update_tray(self);
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    #[ignore = "requires a disposable D-Bus/keyring session"]
    fn isolated_linux_app_and_cli_sync() {
        assert_eq!(
            std::env::var("ANTIGRAVITY_TEST_SECRET_SERVICE").as_deref(),
            Ok("isolated")
        );
        let home = dirs::home_dir().unwrap();
        std::fs::create_dir_all(home.join(".gemini/antigravity-cli")).unwrap();
        let path = cli_session_path().unwrap().unwrap();
        let mut account = crate::models::Account::new(
            "fixture".into(),
            "fixture@example.invalid".into(),
            crate::models::TokenData::new(
                "fixture-access".into(),
                "fixture-app".into(),
                3600,
                None,
                None,
                None,
                true,
                Some("fixture-id".into()),
            ),
        );
        write_to_system_keyring(&account, false).unwrap();
        let app_payload = crate::modules::linux_credentials::read("antigravity").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), app_payload);

        // An explicit CLI switch must leave the APP's active credential alone.
        account.token.refresh_token = "fixture-cli-only".into();
        write_to_system_keyring(&account, true).unwrap();
        assert_eq!(
            read_cli_credentials().unwrap().refresh_token,
            "fixture-cli-only"
        );
        assert_eq!(
            crate::modules::linux_credentials::read("antigravity").unwrap(),
            app_payload
        );

        // Force the real APP+CLI commit callback to fail and verify rollback.
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        let failure = write_to_system_keyring(&account, false).unwrap_err();
        assert!(failure.contains("Previous credentials were restored"));
        assert_eq!(
            crate::modules::linux_credentials::read("antigravity").unwrap(),
            app_payload
        );
        assert!(path.is_dir());
        std::fs::remove_dir(&path).unwrap();
    }

    #[test]
    #[ignore = "requires a disposable HOME; run with --test-threads=1"]
    fn isolated_linux_cli_switch() {
        assert_eq!(
            std::env::var("ANTIGRAVITY_TEST_SECRET_SERVICE").as_deref(),
            Ok("isolated")
        );
        let home = dirs::home_dir().unwrap();
        let bin = home.join(".local/bin");
        let session = home.join(".gemini/antigravity-cli");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&session).unwrap();
        let executable = bin.join("agy");
        std::fs::write(&executable, b"#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700)).unwrap();
        let unrelated = home.join(".gemini/oauth_creds.json");
        let unrelated_accounts = home.join(".gemini/google_accounts.json");
        std::fs::write(&unrelated, b"unrelated-gemini-fixture").unwrap();
        std::fs::write(&unrelated_accounts, b"unrelated-accounts-fixture").unwrap();
        let mut account = crate::models::Account::new(
            "fixture".into(),
            "fixture@example.invalid".into(),
            crate::models::TokenData::new(
                "fixture-access".into(),
                "fixture-old".into(),
                3600,
                None,
                None,
                None,
                true,
                None,
            ),
        );
        write_to_system_keyring(&account, true).unwrap();
        assert_eq!(read_cli_credentials().unwrap().refresh_token, "fixture-old");
        account.token.refresh_token = "fixture-new".into();
        write_to_system_keyring(&account, true).unwrap();
        assert_eq!(read_cli_credentials().unwrap().refresh_token, "fixture-new");
        let metadata = std::fs::metadata(session.join("antigravity-oauth-token")).unwrap();
        assert_eq!(metadata.permissions().mode() & 0o777, 0o600);
        assert_eq!(
            std::fs::read(unrelated).unwrap(),
            b"unrelated-gemini-fixture"
        );
        assert_eq!(
            std::fs::read(unrelated_accounts).unwrap(),
            b"unrelated-accounts-fixture"
        );
    }
}

#[cfg(test)]
mod scope_tests {
    use super::*;
    use crate::models::{Account, TokenData};

    #[test]
    fn manual_switch_stops_old_hub_before_writing_and_recovers_on_failure() {
        use std::cell::RefCell;
        for fail in ["", "stop", "write", "restart"] {
            let calls = RefCell::new(Vec::new());
            let operation = |name| {
                calls.borrow_mut().push(name);
                if fail == name { Err(format!("fixture-{name}")) } else { Ok(()) }
            };
            let result = update_client_credentials(|| operation("stop"), || operation("write"), || operation("restart"));
            assert_eq!(result.is_ok(), fail.is_empty());
            assert_eq!(*calls.borrow(), if fail == "stop" { vec!["stop"] } else { vec!["stop", "write", "restart"] });
            if !fail.is_empty() { assert_eq!(result.unwrap_err(), format!("fixture-{fail}")); }
        }
    }

    #[test]
    fn closed_clients_reopen_even_when_the_switch_failed() {
        for (switched, fail) in [(Ok(()), ""), (Err("write".to_string()), ""), (Ok(()), "app"), (Err("write".to_string()), "app")] {
            let started = std::cell::RefCell::new(vec![]);
            let result = reopen_clients(switched.clone(), true, true, |target| {
                started.borrow_mut().push(target.map(str::to_owned));
                if fail == "app" && target.is_none() { Err("app".into()) } else { Ok(()) }
            });
            assert_eq!(*started.borrow(), vec![None, Some("ide".to_string())]);
            let expected = switched.and(if fail == "app" { Err("app".to_string()) } else { Ok(()) });
            assert_eq!(result, expected);
        }
        reopen_clients(Ok(()), false, false, |_| panic!("nothing was closed")).unwrap();
    }

    #[test]
    fn shared_data_directories_are_rejected_before_switching() {
        let app = std::path::PathBuf::from("/synthetic/app/state.vscdb");
        let ide = std::path::PathBuf::from("/synthetic/ide/state.vscdb");
        assert!(reject_shared_databases(&[app.clone()], &[app.clone()]).is_err());
        assert!(reject_shared_databases(&[app], &[ide]).is_ok());
        let app_folders = db::data_folder_names(Some("app"));
        let ide_folders = db::data_folder_names(Some("ide"));
        assert!(app_folders.iter().all(|folder| !ide_folders.contains(folder)));
        assert!(ide_folders.contains(&"Antigravity_IDE"));
        assert!(ide_folders.contains(&"antigravity-ide"));
    }

    fn database(root: &std::path::Path, name: &str) -> std::path::PathBuf {
        let dir = root.join(name);
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("storage.json"), b"{}").unwrap();
        let path = dir.join("state.vscdb");
        rusqlite::Connection::open(&path).unwrap().execute("CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)", []).unwrap();
        path
    }

    #[test]
    fn credential_database_failures_propagate_without_touching_real_stores() {
        let temp = tempfile::tempdir().unwrap();
        let account = Account::new("fixture".into(), "fixture@example.invalid".into(),
            TokenData::new("fixture-access".into(), "fixture-refresh".into(), 3600, None, None, None, false, None));
        let path = database(temp.path(), "client");
        let original = fs::read(&path).unwrap();
        fs::create_dir(path.with_extension("vscdb.backup")).unwrap();
        assert!(inject_client_database(&account, &path).unwrap_err().starts_with("Cannot back up"));
        assert_eq!(fs::read(&path).unwrap(), original);
        fs::remove_dir(path.with_extension("vscdb.backup")).unwrap();
        // A successful backup must not hide an injection failure on a corrupt DB.
        fs::write(&path, b"not a SQLite database").unwrap();
        assert!(inject_client_database(&account, &path).is_err());
        assert_eq!(fs::read(path.with_extension("vscdb.backup")).unwrap(), b"not a SQLite database");
    }

    #[test]
    fn production_storage_writes_keep_app_cli_and_ide_independent() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        fs::create_dir(home.join(".gemini")).unwrap();
        let plugin = home.join(".gemini/jetski-standalone-oauth-token");
        fs::write(&plugin, "fixture-plugin-original").unwrap();
        let app = database(home, "App");
        let ide = database(home, "IDE");
        let original_app = fs::read(&app).unwrap();
        let mut account = Account::new("B".into(), "b@example.test".into(), TokenData::new("fixture-access-B".into(), "fixture-refresh-B".into(), 3600, None, None, None, false, None));
        account.device_profile = Some(device::generate_profile());
        write_client_storage(&account, Some("ide"), &[ide.clone()], Some(home), || panic!("IDE must never write App / CLI credentials")).unwrap();
        assert_eq!(fs::read(&app).unwrap(), original_app);
        assert_eq!(fs::read_to_string(&plugin).unwrap(), "fixture-plugin-original");
        assert!(crate::modules::migration::extract_oauth_state_from_file(&ide).unwrap().refresh_token == account.token.refresh_token);
        let original_ide = fs::read(&ide).unwrap();
        account.token.refresh_token = "fixture-refresh-A".into();
        let mock_keyring = home.join("mock-keyring");
        let cli = home.join("mock-cli");
        write_client_storage(&account, Some("app"), &[app.clone()], Some(home), || {
            let payload = cli_credentials::payload(&account.token)?;
            cli_credentials::write_session(&mock_keyring, &payload)?;
            cli_credentials::write_session(&cli, &payload)
        }).unwrap();
        assert_eq!(fs::read(&ide).unwrap(), original_ide);
        assert_eq!(fs::read(&mock_keyring).unwrap(), fs::read(&cli).unwrap());
        assert_eq!(fs::read_to_string(&plugin).unwrap(), "fixture-plugin-original");
        assert!(crate::modules::migration::extract_oauth_state_from_file(&app).unwrap().refresh_token == account.token.refresh_token);
        let conn = rusqlite::Connection::open(&app).unwrap();
        let machine_id: String = conn.query_row("SELECT value FROM ItemTable WHERE key = 'storage.serviceMachineId'", [], |row| row.get(0)).unwrap();
        assert_eq!(machine_id, account.device_profile.unwrap().dev_device_id);
    }
}
