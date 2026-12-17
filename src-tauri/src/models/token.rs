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

    /// `Some(false)` when Google reported the token's scopes and aicode is not
    /// among them; `None` when the scopes are not known yet.
    pub fn has_aicode_scope(&self) -> Option<bool> {
        self.granted_scope
            .as_deref()
            .map(|scope| scope.split_whitespace().any(|s| s == AICODE_SCOPE))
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
        assert_eq!(token(None).has_aicode_scope(), None);
        assert_eq!(token(Some("  ")).has_aicode_scope(), None);
        assert_eq!(
            token(Some("openid https://www.googleapis.com/auth/cloud-platform")).has_aicode_scope(),
            Some(false)
        );
        assert_eq!(
            token(Some("https://www.googleapis.com/auth/aicode openid")).has_aicode_scope(),
            Some(true)
        );
        assert_eq!(
            token(Some("https://www.googleapis.com/auth/aicode.readonly")).has_aicode_scope(),
            Some(false)
        );
    }
}
