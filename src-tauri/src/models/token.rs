use serde::{Deserialize, Serialize};

fn default_is_gcp_tos() -> bool {
    false
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenData {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_in: i64,
    pub expiry_timestamp: i64,
    pub token_type: String,
    pub email: Option<String>,
    /// Google Cloud 项目ID，用于 API 请求标识
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// OAuth client key used to obtain/refresh this token
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth_client_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>, // 新增：Antigravity sessionId
    #[serde(default = "default_is_gcp_tos")]
    pub is_gcp_tos: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id_token: Option<String>,
    /// Space-separated scopes Google reported for this token (token or tokeninfo
    /// response). `None` means not checked yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub granted_scope: Option<String>,
}

/// Antigravity 2.39+ signs out consumer accounts whose token lacks this scope,
/// and a refresh token cannot gain it later: the account must be re-authorized.
pub const AICODE_SCOPE: &str = "https://www.googleapis.com/auth/aicode";

/// Scope of the Antigravity 2.40+ Unified Google Session client. Those sessions are
/// not subject to the aicode sign-out, so they are never flagged.
pub const UNIFIED_SESSION_SCOPE: &str = "https://www.googleapis.com/auth/flexible-api";

/// Shared rule for the desktop list, CLI and smart switching: a personal token whose
/// recorded scopes lack aicode. Unknown scopes, GCP ToS tokens and Unified Google
/// Session tokens are never flagged.
pub fn needs_aicode_reauth(granted_scope: Option<&str>, is_gcp_tos: bool) -> bool {
    let Some(scope) = granted_scope.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };
    let has = |wanted: &str| scope.split_whitespace().any(|s| s == wanted);
    !is_gcp_tos && !has(AICODE_SCOPE) && !has(UNIFIED_SESSION_SCOPE)
}

impl TokenData {
    pub fn new(
        access_token: String,
        refresh_token: String,
        expires_in: i64,
        email: Option<String>,
        project_id: Option<String>,
        session_id: Option<String>,
        is_gcp_tos: bool,
        id_token: Option<String>,
    ) -> Self {
        let expiry_timestamp = chrono::Utc::now().timestamp() + expires_in;
        Self {
            access_token,
            refresh_token,
            expires_in,
            expiry_timestamp,
            token_type: "Bearer".to_string(),
            email,
            project_id,
            oauth_client_key: None,
            session_id,
            is_gcp_tos,
            id_token,
            granted_scope: None,
        }
    }

    pub fn with_oauth_client_key(mut self, oauth_client_key: Option<String>) -> Self {
        self.oauth_client_key = oauth_client_key;
        self
    }

    pub fn with_granted_scope(mut self, granted_scope: Option<String>) -> Self {
        self.granted_scope = granted_scope.filter(|s| !s.trim().is_empty());
        self
    }

    /// See [`needs_aicode_reauth`].
    pub fn needs_aicode_reauth(&self) -> bool {
        needs_aicode_reauth(self.granted_scope.as_deref(), self.is_gcp_tos)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(scope: Option<&str>) -> TokenData {
        TokenData::new("a".into(), "r".into(), 3600, None, None, None, false, None)
            .with_granted_scope(scope.map(str::to_string))
    }

    #[test]
    fn aicode_scope_detection() {
        assert_eq!(token(Some("  ")).granted_scope, None);
        assert!(!token(Some("  ")).needs_aicode_reauth());
        assert!(token(Some("openid https://www.googleapis.com/auth/cloud-platform")).needs_aicode_reauth());
        assert!(!token(Some("https://www.googleapis.com/auth/aicode openid")).needs_aicode_reauth());
        // Only the exact scope counts.
        assert!(token(Some("https://www.googleapis.com/auth/aicode.readonly")).needs_aicode_reauth());
    }

    #[test]
    fn reauth_only_for_known_missing_scope_on_personal_tokens() {
        let missing = Some("openid https://www.googleapis.com/auth/cloud-platform");
        assert!(token(missing).needs_aicode_reauth());
        assert!(!token(None).needs_aicode_reauth());
        assert!(!token(Some(AICODE_SCOPE)).needs_aicode_reauth());
        let mut gcp = token(missing);
        gcp.is_gcp_tos = true;
        assert!(!gcp.needs_aicode_reauth());
        let unified = token(Some("openid https://www.googleapis.com/auth/flexible-api"));
        assert!(!unified.needs_aicode_reauth());
    }

    #[test]
    fn granted_scope_is_optional_in_saved_json() {
        let json = r#"{"access_token":"a","refresh_token":"r","expires_in":1,
            "expiry_timestamp":1,"token_type":"Bearer","email":null}"#;
        let t: TokenData = serde_json::from_str(json).unwrap();
        assert_eq!(t.granted_scope, None);
        assert!(!serde_json::to_string(&t).unwrap().contains("granted_scope"));
    }
}
