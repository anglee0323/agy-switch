//! Antigravity 2.40+ "Unified Google Session" credentials.
//!
//! Antigravity 2.40+ signs in through a separate OAuth client whose tokens are
//! stored in the `gemini:antigravity-unified` credential slot. The marker file
//! `~/.gemini/antigravity-unified-session` tells Antigravity and `agy` to read
//! that slot instead of the legacy `gemini:antigravity` slot. Accounts logged in
//! through the `antigravity_unified` OAuth client keep tokens that this slot can
//! refresh, and switching writes the native unified payload while preserving the
//! client-owned `auth_method` and `writer_id` fields.
use crate::models::TokenData;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use std::fs::OpenOptions;
use std::path::{Path, PathBuf};

/// Account name inside the `gemini` service of each platform credential store.
pub(crate) const ACCOUNT: &str = "antigravity-unified";
const AUTH_METHOD_FALLBACK: &str = "consumer";
/// Whether this OAuth client key belongs to Antigravity 2.40+ Unified login.
pub(crate) fn is_unified_client_key(key: Option<&str>) -> bool {
    key.is_some_and(|key| key.eq_ignore_ascii_case(crate::modules::oauth::UNIFIED_CLIENT_KEY))
}

pub(crate) fn is_unified_token(token: &TokenData) -> bool {
    is_unified_client_key(token.oauth_client_key.as_deref())
}

pub(crate) fn session_marker(home: &Path) -> PathBuf {
    home.join(".gemini").join("antigravity-unified-session")
}

/// The marker file selects the Unified credential slot for new App/CLI runs.
pub(crate) fn session_active(home: &Path) -> bool {
    session_marker(home).is_file()
}

/// Create the marker file when switching to a Unified account.
pub(crate) fn ensure_session(home: &Path) -> Result<(), String> {
    let marker = session_marker(home);
    if marker.is_file() {
        return Ok(());
    }
    if marker.exists() {
        return Err("Antigravity Unified session marker path is not a regular file.".into());
    }
    if let Some(parent) = marker.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("Cannot create Antigravity Unified session directory: {error}"))?;
    }
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(&marker)
        .map(|_| ())
        .map_err(|error| format!("Cannot create Antigravity Unified session marker: {error}"))
}

/// Remove the marker file. Returns whether it existed.
pub(crate) fn clear_session(home: &Path) -> Result<bool, String> {
    match std::fs::remove_file(session_marker(home)) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!(
            "Cannot clear Antigravity Unified session marker: {error}"
        )),
    }
}

fn valid_auth_method(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

fn valid_writer_id(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn generate_writer_id() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

fn existing_field<'a>(existing: Option<&'a serde_json::Value>, key: &str) -> Option<&'a str> {
    existing?.get(key)?.as_str()
}

/// Build the native Unified slot payload for `email`'s token. Valid existing
/// `auth_method` and `writer_id` values are retained so switching accounts does
/// not replace client-owned metadata; stale token and account fields are not
/// carried over.
pub(crate) fn payload(
    email: &str,
    token: &TokenData,
    existing_payload: Option<&str>,
) -> Result<String, String> {
    let existing: Option<serde_json::Value> =
        existing_payload.and_then(|text| serde_json::from_str(text).ok());
    let auth_method = existing_field(existing.as_ref(), "auth_method")
        .map(str::trim)
        .filter(|value| valid_auth_method(value))
        .unwrap_or(AUTH_METHOD_FALLBACK);
    let writer_id = existing_field(existing.as_ref(), "writer_id")
        .filter(|value| valid_writer_id(value))
        .map(str::to_owned)
        .unwrap_or_else(generate_writer_id);
    let expiry = chrono::DateTime::from_timestamp(token.expiry_timestamp, 0)
        .unwrap_or_else(chrono::Utc::now)
        .with_timezone(&chrono::Local)
        .to_rfc3339_opts(chrono::SecondsFormat::Nanos, false);
    let payload = serde_json::json!({
        "token": {
            "access_token": token.access_token,
            "token_type": "Bearer",
            "refresh_token": token.refresh_token,
            "expiry": expiry,
        },
        "auth_method": auth_method,
        "unified": true,
        "id_token_email": email,
        "writer_id": writer_id,
    });
    serde_json::to_string(&payload)
        .map_err(|error| format!("Failed to serialize unified Antigravity credential: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_token() -> TokenData {
        let mut token = TokenData::new(
            "fixture-access".into(),
            "fixture-refresh".into(),
            3600,
            Some("fixture@example.test".into()),
            None,
            None,
            false,
            None,
        );
        token.expiry_timestamp = 1_700_000_000;
        token
    }

    fn assert_valid_writer_id(value: &str) {
        assert_eq!(value.len(), 43);
        assert!(valid_writer_id(value));
        assert_eq!(URL_SAFE_NO_PAD.decode(value).unwrap().len(), 32);
    }

    #[test]
    fn only_the_unified_oauth_client_is_unified() {
        let mut token = fixture_token();
        assert!(!is_unified_token(&token));
        token.oauth_client_key = Some("antigravity_enterprise".into());
        assert!(!is_unified_token(&token));
        token.oauth_client_key = Some("Antigravity_Unified".into());
        assert!(is_unified_token(&token));
    }

    #[test]
    fn fresh_payload_uses_the_native_unified_shape() {
        let json: serde_json::Value =
            serde_json::from_str(&payload("fixture@example.test", &fixture_token(), None).unwrap())
                .unwrap();
        assert_eq!(json["unified"], true);
        assert_eq!(json["auth_method"], "consumer");
        assert_eq!(json["id_token_email"], "fixture@example.test");
        assert_eq!(json["token"]["access_token"], "fixture-access");
        assert_eq!(json["token"]["token_type"], "Bearer");
        assert_eq!(json["token"]["refresh_token"], "fixture-refresh");
        assert_eq!(
            chrono::DateTime::parse_from_rfc3339(json["token"]["expiry"].as_str().unwrap())
                .unwrap()
                .timestamp(),
            1_700_000_000
        );
        assert_valid_writer_id(json["writer_id"].as_str().unwrap());
        assert!(json.get("id_token").is_none());
    }

    #[test]
    fn existing_client_metadata_is_preserved_and_stale_fields_are_dropped() {
        let existing = serde_json::json!({
            "token": {"refresh_token": "old-refresh"},
            "auth_method": "oauth",
            "unified": true,
            "id_token_email": "old@example.test",
            "id_token": "old-id-token",
            "writer_id": "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2H1g0F-_",
            "user_tier": "pro",
        });
        let json: serde_json::Value = serde_json::from_str(
            &payload("new@example.test", &fixture_token(), Some(&existing.to_string())).unwrap(),
        )
        .unwrap();
        assert_eq!(json["auth_method"], "oauth");
        assert_eq!(json["writer_id"], "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2H1g0F-_");
        assert_eq!(json["id_token_email"], "new@example.test");
        assert_eq!(json["token"]["access_token"], "fixture-access");
        assert_eq!(json["token"]["refresh_token"], "fixture-refresh");
        assert!(json.get("id_token").is_none());
        assert!(json.get("user_tier").is_none());
    }

    #[test]
    fn invalid_metadata_is_replaced_with_native_defaults() {
        for existing in [None, Some("not-json"), Some(r#"{"auth_method":"","writer_id":"short"}"#)] {
            let json: serde_json::Value = serde_json::from_str(
                &payload("fixture@example.test", &fixture_token(), existing).unwrap(),
            )
            .unwrap();
            assert_eq!(json["auth_method"], "consumer");
            assert_eq!(json["unified"], true);
            assert_valid_writer_id(json["writer_id"].as_str().unwrap());
        }
    }

    #[test]
    fn session_marker_roundtrip() {
        let home = tempfile::tempdir().unwrap();
        assert!(!session_active(home.path()));
        ensure_session(home.path()).unwrap();
        assert!(session_active(home.path()));
        assert_eq!(clear_session(home.path()), Ok(true));
        assert!(!session_active(home.path()));
        assert_eq!(clear_session(home.path()), Ok(false));
    }

    #[test]
    fn unexpected_marker_directory_is_not_removed() {
        let home = tempfile::tempdir().unwrap();
        let marker = session_marker(home.path());
        std::fs::create_dir_all(&marker).unwrap();
        assert!(clear_session(home.path()).is_err());
        assert!(ensure_session(home.path()).is_err());
        assert!(marker.is_dir());
    }
}
