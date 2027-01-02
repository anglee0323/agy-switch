//! Platform credential-store access for Antigravity's shared App/CLI slots.
//!
//! Antigravity names its legacy slot `gemini:antigravity` and its Unified slot
//! `gemini:antigravity-unified`. The credential payload is UTF-8 JSON on every
//! platform; macOS wraps it in go-keyring's base64 envelope.
use crate::modules::unified_credentials;

pub(crate) const LEGACY_ACCOUNT: &str = "antigravity";

#[cfg(target_os = "windows")]
mod platform {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[repr(C)]
    struct FILETIME {
        dw_low_date_time: u32,
        dw_high_date_time: u32,
    }

    #[repr(C)]
    struct CREDENTIALW {
        flags: u32,
        cred_type: u32,
        target_name: *const u16,
        comment: *const u16,
        last_written: FILETIME,
        credential_blob_size: u32,
        credential_blob: *const u8,
        persist: u32,
        attribute_count: u32,
        attributes: *const std::ffi::c_void,
        target_alias: *const u16,
        user_name: *const u16,
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn CredReadW(
            target_name: *const u16,
            type_: u32,
            flags: u32,
            credential: *mut *mut CREDENTIALW,
        ) -> i32;
        fn CredWriteW(credential: *const CREDENTIALW, flags: u32) -> i32;
        fn CredDeleteW(target_name: *const u16, type_: u32, flags: u32) -> i32;
        fn CredFree(buffer: *mut std::ffi::c_void);
    }

    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const ERROR_NOT_FOUND: i32 = 1168;

    fn wide(value: &str) -> Vec<u16> {
        std::ffi::OsStr::new(value)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn target(account: &str) -> String {
        format!("gemini:{account}")
    }

    pub(super) fn read(account: &str) -> Result<String, String> {
        let target = target(account);
        let wide_target = wide(&target);
        let mut credential: *mut CREDENTIALW = ptr::null_mut();
        unsafe {
            if CredReadW(wide_target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) == 0
                || credential.is_null()
            {
                return Err(format!(
                    "No credential found in Windows Credential Manager: {target}"
                ));
            }
            let blob = std::slice::from_raw_parts(
                (*credential).credential_blob,
                (*credential).credential_blob_size as usize,
            );
            let payload = String::from_utf8_lossy(blob).into_owned();
            CredFree(credential.cast());
            Ok(payload)
        }
    }

    pub(super) fn write(account: &str, payload: &str) -> Result<(), String> {
        let target = target(account);
        let wide_target = wide(&target);
        let wide_user = wide(account);
        let secret = payload.as_bytes();
        let credential = CREDENTIALW {
            flags: 0,
            cred_type: CRED_TYPE_GENERIC,
            target_name: wide_target.as_ptr(),
            comment: ptr::null(),
            last_written: FILETIME {
                dw_low_date_time: 0,
                dw_high_date_time: 0,
            },
            credential_blob_size: secret.len() as u32,
            credential_blob: secret.as_ptr(),
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: ptr::null(),
            target_alias: ptr::null(),
            user_name: wide_user.as_ptr(),
        };
        unsafe {
            // Replaces an existing credential; the old one survives a failed write.
            if CredWriteW(&credential, 0) == 0 {
                return Err(format!(
                    "Windows CredWriteW failed: {}",
                    std::io::Error::last_os_error()
                ));
            }
        }
        Ok(())
    }

    pub(super) fn delete(account: &str) -> Result<(), String> {
        let target = target(account);
        let wide_target = wide(&target);
        unsafe {
            if CredDeleteW(wide_target.as_ptr(), CRED_TYPE_GENERIC, 0) == 0 {
                let error = std::io::Error::last_os_error();
                if error.raw_os_error() != Some(ERROR_NOT_FOUND) {
                    return Err(format!("Windows CredDeleteW failed for {target}: {error}"));
                }
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use std::io::Write;
    use std::path::Path;
    use std::process::{Command, Output, Stdio};

    const SERVICE: &str = "gemini";
    const NOT_FOUND: i32 = 44;
    /// `security -i` splits longer input lines into separate commands.
    const MAX_COMMAND: usize = 4096;

    /// Run one `security` subcommand on an item; `None` uses the default keychain.
    fn item(command: &str, account: &str, extra: &[&str], keychain: Option<&Path>) -> Result<Output, String> {
        Command::new("security")
            .args([command, "-s", SERVICE, "-a", account])
            .args(extra)
            .args(keychain)
            .output()
            .map_err(|error| format!("Failed to execute security command: {error}"))
    }

    fn succeeded(output: &Output) -> Result<(), String> {
        if output.status.success() {
            return Ok(());
        }
        let message = String::from_utf8_lossy(&output.stderr);
        Err(format!("macOS security command failed: {}", message.trim()))
    }

    fn read_in(account: &str, keychain: Option<&Path>) -> Result<String, String> {
        let output = item("find-generic-password", account, &["-w"], keychain)?;
        if !output.status.success() {
            return Err(format!(
                "No credential found in macOS Keychain: {SERVICE}:{account}"
            ));
        }

        let secret = String::from_utf8_lossy(&output.stdout).trim().to_string();
        match secret.strip_prefix("go-keyring-base64:") {
            Some(encoded) => STANDARD
                .decode(encoded)
                .map_err(|error| format!("Base64 decode failed: {error}"))
                .and_then(|bytes| {
                    String::from_utf8(bytes).map_err(|error| format!("UTF-8 decode failed: {error}"))
                }),
            None => Ok(secret),
        }
    }

    /// Update the item in place, so a failed write keeps the previous sign-in.
    fn write_in(account: &str, payload: &str, keychain: Option<&Path>) -> Result<(), String> {
        let value = format!("go-keyring-base64:{}", STANDARD.encode(payload));
        // A new item gets `-A` so local applications read it without a prompt.
        // An existing one keeps its access list; changing that would prompt.
        let exists = item("find-generic-password", account, &[], keychain)?.status.success();
        let access: &[&str] = if exists { &["-U"] } else { &["-U", "-A"] };

        // Arguments are visible to other processes, so pass the token on stdin.
        let keychain_argument = keychain.map(|path| format!(" \"{}\"", path.display())).unwrap_or_default();
        let command = format!(
            "add-generic-password {} -s {SERVICE} -a {account} -w \"{value}\"{keychain_argument}\n",
            access.join(" ")
        );
        if command.len() >= MAX_COMMAND {
            return succeeded(&item("add-generic-password", account, &[access, &["-w", &value]].concat(), keychain)?);
        }
        let mut child = Command::new("security")
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("Failed to execute security command: {error}"))?;
        let sent = child.stdin.take().ok_or("security stdin unavailable")?.write_all(command.as_bytes());
        let output = child
            .wait_with_output()
            .map_err(|error| format!("Failed to execute security command: {error}"))?;
        sent.map_err(|error| format!("Failed to send the credential to security: {error}"))?;
        succeeded(&output).map_err(|error| error.replace(&value, "[credential]"))
    }

    fn delete_in(account: &str, keychain: Option<&Path>) -> Result<(), String> {
        let output = item("delete-generic-password", account, &[], keychain)?;
        // A missing item is already the desired end state.
        if output.status.code() == Some(NOT_FOUND) {
            return Ok(());
        }
        succeeded(&output)
    }

    pub(super) fn read(account: &str) -> Result<String, String> {
        read_in(account, None)
    }

    pub(super) fn write(account: &str, payload: &str) -> Result<(), String> {
        write_in(account, payload, None)
    }

    pub(super) fn delete(account: &str) -> Result<(), String> {
        delete_in(account, None)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// Uses its own keychain file, which never joins the user's search list.
        #[test]
        fn items_are_added_updated_and_removed_in_place() {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("fixture.keychain-db");
            let security = |args: &[&str]| {
                assert!(Command::new("security").args(args).arg(&path).status().unwrap().success());
            };
            security(&["create-keychain", "-p", "fixture"]);
            security(&["unlock-keychain", "-p", "fixture"]);
            let keychain = Some(path.as_path());

            assert!(read_in("fixture", keychain).is_err());
            delete_in("fixture", keychain).unwrap();
            // Short values travel on stdin, oversized ones as an argument.
            for payload in ["{\"token\":\"first\"}".to_string(), "second".into(), "x".repeat(6000), "last".into()] {
                write_in("fixture", &payload, keychain).unwrap();
                assert_eq!(read_in("fixture", keychain).unwrap(), payload);
            }
            delete_in("fixture", keychain).unwrap();
            assert!(read_in("fixture", keychain).is_err());

            security(&["delete-keychain"]);
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    pub(super) fn read(account: &str) -> Result<String, String> {
        crate::modules::linux_credentials::read(account)
    }

    pub(super) fn write(account: &str, payload: &str) -> Result<(), String> {
        crate::modules::linux_credentials::write(account, payload)
    }

    pub(super) fn delete(account: &str) -> Result<(), String> {
        crate::modules::linux_credentials::delete(account)
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
mod platform {
    const UNSUPPORTED: &str = "Keyring is not supported on this operating system";

    pub(super) fn read(_account: &str) -> Result<String, String> {
        Err(UNSUPPORTED.to_string())
    }

    pub(super) fn write(_account: &str, _payload: &str) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }

    pub(super) fn delete(_account: &str) -> Result<(), String> {
        Err(UNSUPPORTED.to_string())
    }
}

/// Read the active shared App/CLI credential. A Unified session marker or a
/// live Unified credential selects `gemini:antigravity-unified`.
pub(crate) fn read_active() -> Result<String, String> {
    let unified = platform::read(unified_credentials::ACCOUNT);
    let marker = dirs::home_dir().is_some_and(|home| unified_credentials::session_active(&home));
    if unified.is_ok() || marker {
        unified
    } else {
        platform::read(LEGACY_ACCOUNT)
    }
}

pub(crate) fn read(account: &str) -> Result<String, String> {
    platform::read(account)
}

pub(crate) fn delete(account: &str) -> Result<(), String> {
    platform::delete(account)
}

/// Write one credential slot and then run `commit`. On Linux, `commit` runs
/// inside the keyring rollback transaction; other platforms commit after the
/// write succeeds.
pub(crate) fn write_with_commit(
    account: &str,
    payload: &str,
    commit: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        crate::modules::linux_credentials::write_with_commit(account, payload, commit)
    }

    #[cfg(not(target_os = "linux"))]
    {
        platform::write(account, payload)?;
        commit()
    }
}
