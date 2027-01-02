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
            let _ = CredDeleteW(wide_target.as_ptr(), CRED_TYPE_GENERIC, 0);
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
    use std::process::Command;

    pub(super) fn read(account: &str) -> Result<String, String> {
        let output = Command::new("security")
            .args(["find-generic-password", "-s", "gemini", "-a", account, "-w"])
            .output()
            .map_err(|error| format!("Failed to execute security command: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "No credential found in macOS Keychain: gemini:{account}"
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

    pub(super) fn write(account: &str, payload: &str) -> Result<(), String> {
        let value = format!("go-keyring-base64:{}", STANDARD.encode(payload));
        // `-A` lets local applications read the item without a prompt.
        let _ = Command::new("security")
            .args(["delete-generic-password", "-s", "gemini", "-a", account])
            .output();

        let output = Command::new("security")
            .args([
                "add-generic-password",
                "-s",
                "gemini",
                "-a",
                account,
                "-w",
                &value,
                "-A",
            ])
            .output()
            .map_err(|error| format!("Failed to execute security command: {error}"))?;
        if !output.status.success() {
            let message = String::from_utf8_lossy(&output.stderr);
            return Err(format!("macOS security command failed: {}", message.trim()));
        }
        Ok(())
    }

    pub(super) fn delete(account: &str) -> Result<(), String> {
        // A missing item is already the desired end state.
        let _ = Command::new("security")
            .args(["delete-generic-password", "-s", "gemini", "-a", account])
            .output();
        Ok(())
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
