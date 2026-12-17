//! Antigravity 2.40+ "Unified Google Session" compatibility.
//!
//! Antigravity creates `~/.gemini/antigravity-unified-session` after signing in
//! through the new Unified Google flow. While that marker exists, the App reads
//! `gemini:antigravity-unified` and ignores the legacy `gemini:antigravity` slot
//! that agy-switch writes. Those tokens also belong to a different OAuth client,
//! so copying them into the Unified slot cannot survive a token refresh.
//!
//! Clearing the marker returns Antigravity 2.41+ to the legacy slot that
//! agy-switch manages; the stale Unified credential is removed alongside it.
use std::path::{Path, PathBuf};

/// Account name inside the `gemini` service of each platform credential store.
pub(crate) const UNIFIED_ACCOUNT: &str = "antigravity-unified";

pub(crate) fn session_marker(home: &Path) -> PathBuf {
    home.join(".gemini").join("antigravity-unified-session")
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_marker_is_already_clear() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(clear_session(home.path()), Ok(false));
    }

    #[test]
    fn marker_is_removed_once() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join(".gemini")).unwrap();
        std::fs::write(session_marker(home.path()), b"").unwrap();
        assert_eq!(clear_session(home.path()), Ok(true));
        assert!(!session_marker(home.path()).exists());
        assert_eq!(clear_session(home.path()), Ok(false));
    }

    #[test]
    fn unexpected_marker_directory_is_not_removed() {
        let home = tempfile::tempdir().unwrap();
        let marker = session_marker(home.path());
        std::fs::create_dir_all(&marker).unwrap();
        assert!(clear_session(home.path()).is_err());
        assert!(marker.is_dir());
    }
}
