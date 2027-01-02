use crate::error::AppError;
use crate::models::QuotaData;
use crate::modules::unified_credentials;
use rquest;
use serde::{Deserialize, Serialize};
use serde_json::json;

// Query the live daily endpoint used by Antigravity first, then fall back to sandbox/prod.
const QUOTA_API_ENDPOINTS: [&str; 3] = [
    "https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels",
    "https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:fetchAvailableModels",
    "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels",
];

// Query daily first so shared Gemini quotas stay aligned with the Antigravity client;
// if an endpoint returns an incomplete 3p-only summary, fall back without merging.
const QUOTA_SUMMARY_ENDPOINTS: [&str; 3] = [
    "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
    "https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary",
    "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
];

// Antigravity 2.40+ Unified accounts use the AICode backend for quota and plan data.
const AICODE_QUOTA_SUMMARY_URL: &str = "https://aicode.googleapis.com/v1alpha/remote:getUserQuotaSummary";
const AICODE_LICENSES_URL: &str = "https://aicode.googleapis.com/v1alpha:fetchLicenses";

/// Critical retry threshold: considered near recovery when quota reaches 95%

#[derive(Debug, Serialize, Deserialize)]
struct QuotaResponse {
    models: std::collections::HashMap<String, ModelInfo>,
    #[serde(rename = "deprecatedModelIds")]
    deprecated_model_ids: Option<std::collections::HashMap<String, DeprecatedModelInfo>>,
}

#[derive(Debug, Serialize, Deserialize)]
struct DeprecatedModelInfo {
    #[serde(rename = "newModelId")]
    new_model_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct ModelInfo {
    #[serde(rename = "quotaInfo")]
    quota_info: Option<QuotaInfo>,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    #[serde(rename = "supportsImages")]
    supports_images: Option<bool>,
    #[serde(rename = "supportsThinking")]
    supports_thinking: Option<bool>,
    #[serde(rename = "thinkingBudget")]
    thinking_budget: Option<i32>,
    recommended: Option<bool>,
    #[serde(rename = "maxTokens")]
    max_tokens: Option<i32>,
    #[serde(rename = "maxOutputTokens")]
    max_output_tokens: Option<i32>,
    #[serde(rename = "supportedMimeTypes")]
    supported_mime_types: Option<std::collections::HashMap<String, bool>>,
}

#[derive(Debug, Serialize, Deserialize)]
struct QuotaInfo {
    #[serde(rename = "remainingFraction")]
    remaining_fraction: Option<f64>,
    #[serde(rename = "resetTime")]
    reset_time: Option<String>,
}

// ---- retrieveUserQuotaSummary 响应反序列化结构 ----

#[derive(Debug, Deserialize)]
struct QuotaSummaryResponse {
    groups: Vec<QuotaSummaryGroup>,
}

#[derive(Debug, Deserialize)]
struct AiCodeQuotaSummaryResponse {
    summary: Option<AiCodeQuotaSummary>,
}

#[derive(Debug, Deserialize)]
struct AiCodeQuotaSummary {
    response: Option<QuotaSummaryResponse>,
}

#[derive(Debug, Deserialize)]
struct AiCodeLicensesResponse {
    licenses: Vec<AiCodeLicense>,
}

#[derive(Debug, Deserialize)]
struct AiCodeLicense {
    #[serde(rename = "userTier")]
    user_tier: Option<String>,
    #[serde(rename = "tierDisplayName")]
    tier_display_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct QuotaSummaryGroup {
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    description: Option<String>,
    buckets: Vec<QuotaSummaryBucket>,
}

#[derive(Debug, Deserialize)]
struct QuotaSummaryBucket {
    #[serde(rename = "bucketId")]
    bucket_id: Option<String>,
    #[serde(rename = "refreshWindowLabel", alias = "window")]
    window: Option<String>,
    #[serde(rename = "remainingFraction")]
    remaining_fraction: Option<f64>,
    #[serde(rename = "resetTime")]
    reset_time: Option<String>,
    #[serde(rename = "displayName")]
    display_name: Option<String>,
    description: Option<String>,
}

fn into_quota_groups(groups: Vec<QuotaSummaryGroup>) -> Vec<crate::models::quota::QuotaGroup> {
    groups
        .into_iter()
        .map(|group| crate::models::quota::QuotaGroup {
            display_name: group.display_name.unwrap_or_default(),
            description: group.description,
            buckets: group
                .buckets
                .into_iter()
                .map(|bucket| crate::models::quota::QuotaBucket {
                    bucket_id: bucket.bucket_id.unwrap_or_default(),
                    window: bucket.window.unwrap_or_default(),
                    remaining_fraction: bucket.remaining_fraction.unwrap_or(0.0),
                    remaining_fraction_known: Some(
                        crate::models::quota::fraction_is_known(bucket.remaining_fraction),
                    ),
                    reset_time: bucket.reset_time.unwrap_or_default(),
                    display_name: bucket.display_name,
                    description: bucket.description,
                })
                .collect(),
        })
        .collect()
}

fn license_tier(response: AiCodeLicensesResponse) -> Option<String> {
    response.licenses.into_iter().find_map(|license| {
        license
            .tier_display_name
            .or(license.user_tier)
            .map(|tier| tier.trim().to_string())
            .filter(|tier| !tier.is_empty())
    })
}

#[derive(Debug, Deserialize)]
struct LoadProjectResponse {
    #[serde(rename = "cloudaicompanionProject")]
    project_id: Option<String>,
    #[serde(rename = "currentTier")]
    current_tier: Option<Tier>,
    #[serde(rename = "paidTier")]
    paid_tier: Option<Tier>,
    #[serde(rename = "allowedTiers")]
    allowed_tiers: Option<Vec<Tier>>,
    #[serde(rename = "ineligibleTiers")]
    ineligible_tiers: Option<Vec<serde_json::Value>>,
}

#[derive(Debug, Deserialize)]
struct Tier {
    #[serde(rename = "isDefault")]
    is_default: Option<bool>,
    id: Option<String>,
    name: Option<String>,
}

fn tier_label(tier: &Tier) -> Option<String> {
    tier.name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| tier.id.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .map(str::to_string)
}

fn extract_subscription_tier(data: &LoadProjectResponse) -> Option<String> {
    // 1. Paid Tier (Google AI Pro / Google AI Ultra) always takes precedence
    if let Some(paid) = data.paid_tier.as_ref().and_then(tier_label) {
        return Some(paid);
    }

    let is_ineligible = data
        .ineligible_tiers
        .as_ref()
        .is_some_and(|tiers| !tiers.is_empty());

    let default_allowed = data.allowed_tiers.as_ref().and_then(|allowed| {
        allowed
            .iter()
            .find(|t| t.is_default == Some(true))
            .and_then(tier_label)
    });

    if !is_ineligible {
        // 2. Current Tier or default Allowed Tier
        data.current_tier
            .as_ref()
            .and_then(tier_label)
            .or(default_allowed)
    } else {
        // Restrictions do not establish entitlement to an offered paid tier.
        default_allowed
            .or_else(|| data.current_tier.as_ref().and_then(tier_label))
            .map(|label| format!("{} (Restricted)", label))
    }
}

/// Get shared HTTP Client (15s timeout) for quota and project requests.
async fn create_standard_client() -> Result<rquest::Client, String> {
    crate::utils::http::get_standard_client()
}

const CLOUD_CODE_LOAD_PROJECT_ENDPOINTS: [&str; 3] = [
    "https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:loadCodeAssist",
    "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist",
    "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist",
];

/// Fetch project ID and subscription tier
async fn fetch_project_id(access_token: &str, email: &str) -> (Option<String>, Option<String>) {
    let Ok(client) = create_standard_client().await else { return (None, None); };
    let meta = json!({"metadata": {"ideType": "ANTIGRAVITY"}});

    for (ep_idx, ep_url) in CLOUD_CODE_LOAD_PROJECT_ENDPOINTS.iter().enumerate() {
        let res = client
            .post(*ep_url)
            .header(
                rquest::header::AUTHORIZATION,
                format!("Bearer {}", access_token),
            )
            .header(rquest::header::CONTENT_TYPE, "application/json")
            .header(
                rquest::header::USER_AGENT,
                crate::constants::NATIVE_OAUTH_USER_AGENT.as_str(),
            )
            .json(&meta)
            .send()
            .await;

        match res {
            Ok(res) => {
                if res.status().is_success() {
                    if let Ok(data) = res.json::<LoadProjectResponse>().await {
                        let project_id = data.project_id.clone();
                        let subscription_tier = extract_subscription_tier(&data);

                        if let Some(ref tier) = subscription_tier {
                            crate::modules::logger::log_info(&format!(
                                "📊 [{}] Subscription identified successfully: {}",
                                email, tier
                            ));
                        }

                        if ep_idx > 0 {
                            crate::modules::logger::log_info(&format!(
                                "loadCodeAssist fallback succeeded at endpoint #{}",
                                ep_idx + 1
                            ));
                        }

                        return (project_id, subscription_tier);
                    }
                } else {
                    crate::modules::logger::log_warn(&format!(
                        "⚠️  [{}] loadCodeAssist failed at {}: Status: {}",
                        email,
                        ep_url,
                        res.status()
                    ));
                    continue;
                }
            }
            Err(e) => {
                crate::modules::logger::log_error(&format!(
                    "❌ [{}] loadCodeAssist network error at {}: {}",
                    email, ep_url, e
                ));
                continue;
            }
        }
    }

    (None, None)
}

/// Unified entry point for fetching account quota
pub async fn fetch_quota(
    access_token: &str,
    email: &str,
    oauth_client_key: Option<&str>,
) -> crate::error::AppResult<(QuotaData, Option<String>)> {
    fetch_quota_with_cache(access_token, email, None, oauth_client_key).await
}

/// Keep the HTTP status: the caller renews the token on 401 and falls back to
/// cached quota on 429.
fn api_error(status: rquest::StatusCode, body: &str) -> AppError {
    AppError::Network(format!("API Error: {status} - {body}"), Some(status.as_u16()))
}

/// Fetch quota with cache support
pub async fn fetch_quota_with_cache(
    access_token: &str,
    email: &str,
    cached_project_id: Option<&str>,
    oauth_client_key: Option<&str>,
) -> crate::error::AppResult<(QuotaData, Option<String>)> {

    let unified = unified_credentials::is_unified_client_key(oauth_client_key);
    let client = create_standard_client().await.map_err(crate::error::AppError::Config)?;

    // Classic accounts query loadCodeAssist for subscription tier and project id,
    // falling back to cached_project_id if it does not return a project. Unified
    // accounts read their plan from the AICode licenses endpoint instead.
    let (project_id, subscription_tier) = if unified {
        (None, fetch_aicode_tier(&client, access_token, email).await)
    } else {
        let (fetched_project_id, subscription_tier) = fetch_project_id(access_token, email).await;
        (
            fetched_project_id.or_else(|| cached_project_id.map(str::to_string)),
            subscription_tier,
        )
    };

    // We keep project_id to store in the DB, but we NO LONGER force inject it into payload if it's absent
    let payload = if let Some(ref pid) = project_id {
        json!({ "project": pid })
    } else {
        json!({}) // Empty payload fallback
    };

    let mut last_error: Option<AppError> = None;

    for (ep_idx, ep_url) in QUOTA_API_ENDPOINTS.iter().enumerate() {
        let has_next = ep_idx + 1 < QUOTA_API_ENDPOINTS.len();

        let mut current_payload = payload.clone();
        let mut retry_without_project = false;

        loop {
            match client
                .post(*ep_url)
                .bearer_auth(access_token)
                .header(
                    rquest::header::USER_AGENT,
                    crate::constants::NATIVE_OAUTH_USER_AGENT.as_str(),
                )
                .json(&current_payload)
                .send()
                .await
            {
                Ok(response) => {
                    // Convert HTTP error status to AppError
                    if let Err(_) = response.error_for_status_ref() {
                        let status = response.status();

                        // [FIX] 403 Forbidden 处理：如果是带有 project_id 的请求，尝试剥离后重试
                        if status == rquest::StatusCode::FORBIDDEN {
                            if current_payload.get("project").is_some() && !retry_without_project {
                                crate::modules::logger::log_warn(&format!(
                                    "Quota fetch got 403 with project ID, retrying without project ID..."
                                ));
                                current_payload = json!({});
                                retry_without_project = true;
                                continue;
                            }

                            if has_next {
                                break;
                            }
                            crate::modules::logger::log_warn(&format!(
                                "Account unauthorized (403 Forbidden), marking as forbidden"
                            ));
                            let mut q = QuotaData::new();
                            q.is_forbidden = true;
                            q.subscription_tier = subscription_tier.clone();
                            return Ok((q, project_id.clone()));
                        }

                        let text = response.text().await.unwrap_or_default();

                        // 429/5xx: fallback to next endpoint
                        if has_next
                            && (status == rquest::StatusCode::TOO_MANY_REQUESTS
                                || status.is_server_error())
                        {
                            crate::modules::logger::log_warn(&format!(
                                "Quota API {} returned {}, falling back to next endpoint",
                                ep_url, status
                            ));
                            last_error =
                                Some(api_error(status, &text));
                            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                            break; // Break the inner retry loop, continue to next endpoint
                        }

                        return Err(api_error(status, &text));
                    }

                    if ep_idx > 0 {
                        crate::modules::logger::log_info(&format!(
                            "Quota API fallback succeeded at endpoint #{}",
                            ep_idx + 1
                        ));
                    }

                    let quota_response: QuotaResponse =
                        response.json().await.map_err(AppError::from)?;

                    let mut quota_data = QuotaData::new();

                    // Use debug level for detailed info to avoid console noise
                    tracing::debug!("Quota API returned {} models", quota_response.models.len());

                    for (name, info) in quota_response.models {
                        if let Some(model) = model_from_info(name, info) {
                            quota_data.add_model(model);
                        }
                    }

                    // Parse deprecated model routing rules
                    if let Some(deprecated) = quota_response.deprecated_model_ids {
                        for (old_id, info) in deprecated {
                            // Register forwarding rules (including those mapping to gemini-pro-agent)
                            quota_data
                                .model_forwarding_rules
                                .insert(old_id, info.new_model_id);
                        }
                    }

                    // Set subscription tier
                    quota_data.subscription_tier = subscription_tier.clone();

                    // Best-effort: fetch grouped quota summary (weekly + 5h windows).
                    // Failure here must not block the primary quota result.
                    let quota_groups = if unified {
                        fetch_aicode_quota_summary(&client, access_token, email).await
                    } else {
                        fetch_quota_summary(access_token, email, project_id.as_deref()).await
                    };

                    if let Some(ref groups) = quota_groups {
                        fuse_model_quotas(&mut quota_data.models, groups);
                    }

                    quota_data.quota_groups = quota_groups;

                    return Ok((quota_data, project_id.clone()));
                }
                Err(e) => {
                    crate::modules::logger::log_warn(&format!(
                        "Quota API request failed at {}: {}",
                        ep_url, e
                    ));
                    last_error = Some(AppError::from(e));
                    if has_next {
                        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    }
                    break; // Break the inner retry loop on network error, continue to next endpoint
                }
            }
        } // End of inner loop
    }

    Err(last_error.unwrap_or_else(|| {
        AppError::Unknown("Quota fetch failed: all endpoints exhausted".to_string())
    }))
}

fn model_from_info(name: String, info: ModelInfo) -> Option<crate::models::quota::ModelQuota> {
    if !["gemini", "claude", "gpt", "image", "imagen"].iter().any(|prefix| name.starts_with(prefix)) {
        return None;
    }
    let observation = info.quota_info;
    let fraction = observation.as_ref().and_then(|q| q.remaining_fraction)
        .filter(|f| crate::models::quota::fraction_is_known(Some(*f)));
    let primary_quota = Some(crate::models::quota::PrimaryModelQuota {
        remaining_fraction: fraction,
        reset_time: observation.as_ref().and_then(|q| q.reset_time.clone()).unwrap_or_default(),
    });
    Some(crate::models::quota::ModelQuota {
        name, percentage: fraction.map(|f| (f * 100.0).round() as i32).unwrap_or(0),
        percentage_known: Some(fraction.is_some()), observed_remaining_fraction: fraction,
        primary_quota,
        quota_bucket_id: None,
        reset_time: observation.and_then(|q| q.reset_time).unwrap_or_default(),
        display_name: info.display_name, supports_images: info.supports_images,
        supports_thinking: info.supports_thinking, thinking_budget: info.thinking_budget,
        recommended: info.recommended, max_tokens: info.max_tokens,
        max_output_tokens: info.max_output_tokens, supported_mime_types: info.supported_mime_types,
    })
}

async fn fetch_aicode_json<T: serde::de::DeserializeOwned>(
    client: &rquest::Client,
    access_token: &str,
    url: &str,
    email: &str,
    resource: &str,
) -> Option<T> {
    let response = match client
        .get(url)
        .bearer_auth(access_token)
        .header(rquest::header::USER_AGENT, "antigravity")
        .send()
        .await
    {
        Ok(response) if response.status().is_success() => response,
        Ok(response) => {
            crate::modules::logger::log_warn(&format!(
                "AICode {} API returned {} for {}",
                resource,
                response.status(),
                email
            ));
            return None;
        }
        Err(error) => {
            crate::modules::logger::log_warn(&format!(
                "AICode {} API request failed for {}: {}",
                resource, email, error
            ));
            return None;
        }
    };
    match response.json::<T>().await {
        Ok(value) => Some(value),
        Err(error) => {
            crate::modules::logger::log_warn(&format!(
                "AICode {} response parse failed for {}: {}",
                resource, email, error
            ));
            None
        }
    }
}

async fn fetch_aicode_tier(
    client: &rquest::Client,
    access_token: &str,
    email: &str,
) -> Option<String> {
    fetch_aicode_json::<AiCodeLicensesResponse>(
        client,
        access_token,
        AICODE_LICENSES_URL,
        email,
        "licenses",
    )
    .await
    .and_then(license_tier)
}

async fn fetch_aicode_quota_summary(
    client: &rquest::Client,
    access_token: &str,
    email: &str,
) -> Option<Vec<crate::models::quota::QuotaGroup>> {
    let response = fetch_aicode_json::<AiCodeQuotaSummaryResponse>(
        client,
        access_token,
        AICODE_QUOTA_SUMMARY_URL,
        email,
        "quota summary",
    )
    .await?;
    let groups = into_quota_groups(response.summary?.response?.groups);
    if groups.iter().all(|group| group.buckets.is_empty()) {
        return None;
    }
    Some(groups)
}

/// Fetch grouped quota summary (weekly + 5h windows) via retrieveUserQuotaSummary.
///
/// Best-effort: returns `None` on any failure so that the primary 5h quota fetch
/// (fetchAvailableModels) is never blocked by this auxiliary endpoint.
async fn fetch_quota_summary(
    access_token: &str,
    email: &str,
    project_id: Option<&str>,
) -> Option<Vec<crate::models::quota::QuotaGroup>> {
    let client = create_standard_client().await.ok()?;
    fetch_quota_summary_from_endpoints(&client, access_token, email, project_id, &QUOTA_SUMMARY_ENDPOINTS,
        crate::constants::NATIVE_OAUTH_USER_AGENT.as_str()).await
}

fn summary_has_gemini_group(groups: &[crate::models::quota::QuotaGroup]) -> bool {
    groups.iter().any(|group| {
        group.buckets.iter().any(|bucket| {
            crate::models::quota::quota_pool(&bucket.bucket_id, &group.display_name)
                == Some(crate::models::quota::QuotaPool::Gemini)
        })
    })
}

async fn fetch_quota_summary_from_endpoints(
    client: &rquest::Client, access_token: &str, email: &str, project_id: Option<&str>, endpoints: &[&str], user_agent: &str,
) -> Option<Vec<crate::models::quota::QuotaGroup>> {
    let default_project = project_id
        .map(str::trim)
        .filter(|pid| !pid.is_empty())
        .unwrap_or("aicode-consumers");
    let primary_payload = json!({ "project": default_project });
    let mut partial_fallback: Option<Vec<crate::models::quota::QuotaGroup>> = None;

    for ep_url in endpoints {
        let attempts = [
            (
                user_agent,
                primary_payload.clone(),
            ),
            ("antigravity", primary_payload.clone()),
            (
                user_agent,
                json!({}),
            ),
        ];

        for (attempt_idx, (attempt_ua, current_payload)) in attempts.iter().enumerate() {
            let res = client
                .post(*ep_url)
                .bearer_auth(access_token)
                .header(rquest::header::USER_AGENT, *attempt_ua)
                .json(current_payload)
                .send()
                .await;

            match res {
                Ok(response) => {
                    let status = response.status();
                    if status == rquest::StatusCode::FORBIDDEN && attempt_idx + 1 < attempts.len() {
                        continue;
                    }
                    if !status.is_success() {
                        crate::modules::logger::log_warn(&format!(
                            "QuotaSummary API {} returned {}, trying next endpoint",
                            ep_url, status
                        ));
                        break;
                    }

                    let summary: QuotaSummaryResponse = match response.json().await {
                        Ok(s) => s,
                        Err(e) => {
                            crate::modules::logger::log_warn(&format!(
                                "QuotaSummary JSON parse failed for {}: {}",
                                email, e
                            ));
                            break;
                        }
                    };

                    let groups = into_quota_groups(summary.groups);

                    if groups.iter().all(|g| g.buckets.is_empty()) { break; }
                    if summary_has_gemini_group(&groups) {
                        tracing::debug!("[{}] QuotaSummary fetched {} groups", email, groups.len());
                        return Some(groups);
                    }
                    crate::modules::logger::log_warn(&format!(
                        "QuotaSummary API {} returned no Gemini pool, checking fallback",
                        ep_url
                    ));
                    if partial_fallback.is_none() {
                        partial_fallback = Some(groups);
                    }
                    // Bare "antigravity" UA can drop Gemini on daily; retry remaining attempts if any.
                    if *attempt_ua == "antigravity" && attempt_idx + 1 < attempts.len() {
                        continue;
                    }
                    break;
                }
                Err(e) => {
                    crate::modules::logger::log_warn(&format!(
                        "QuotaSummary API request failed at {}: {}",
                        ep_url, e
                    ));
                    break;
                }
            }
        }
    }

    partial_fallback
}

/// Retain the primary model observation when no matching pool was reported.
/// Never borrow a shared pool for Argon, or a model pool for shared Gemini.
fn fuse_model_quotas(models: &mut [crate::models::quota::ModelQuota], groups: &[crate::models::quota::QuotaGroup]) {
    use crate::models::quota::{model_quota_pool, quota_pool};
    for model in models {
        if model.name.to_ascii_lowercase().ends_with("-disabled") {
            continue;
        }
        let Some(pool) = model_quota_pool(&model.name, model.display_name.as_deref()) else { continue; };
        let buckets: Vec<_> = groups.iter().flat_map(|group| group.buckets.iter()
            .filter(move |bucket| quota_pool(&bucket.bucket_id, &group.display_name) == Some(pool))).collect();
        let resolve_window = |window: &str| {
            let matching: Vec<_> = buckets.iter().copied().filter(|b| b.window.eq_ignore_ascii_case(window)).collect();
            let first = *matching.first()?;
            let conflict = matching.iter().any(|b|
                b.bucket_id != first.bucket_id
                || b.remaining_fraction != first.remaining_fraction
                || b.remaining_fraction_known != first.remaining_fraction_known
                || b.reset_time != first.reset_time
            );
            let known = !conflict
                && first.remaining_fraction_known != Some(false)
                && crate::models::quota::fraction_is_known(Some(first.remaining_fraction));
            Some((first, conflict, known))
        };
        let selected = match (resolve_window("5h"), resolve_window("weekly")) {
            (Some(s), Some(w)) => {
                if !s.2 {
                    Some(s)
                } else if !w.2 {
                    Some(w)
                } else if w.0.remaining_fraction < s.0.remaining_fraction {
                    Some(w)
                } else {
                    Some(s)
                }
            }
            (Some(s), None) => Some(s),
            (None, Some(w)) => Some(w),
            (None, None) => None,
        };
        let Some((bucket, conflict, known)) = selected else { continue; };
        // The model response can carry an additional, tighter constraint. A
        // shared summary must never increase that observed allowance.
        if known && model.percentage_known != Some(false)
            && model.observed_remaining_fraction.is_some_and(|fraction|
                crate::models::quota::fraction_is_known(Some(fraction)) && fraction < bucket.remaining_fraction)
        {
            model.quota_bucket_id = None;
            continue;
        }
        model.percentage_known = Some(known);
        model.observed_remaining_fraction = known.then_some(bucket.remaining_fraction);
        model.quota_bucket_id = (!conflict && !bucket.bucket_id.is_empty()).then(|| bucket.bucket_id.clone());
        if known { model.percentage = (bucket.remaining_fraction * 100.0).round() as i32; }
        if !bucket.reset_time.is_empty() { model.reset_time = bucket.reset_time.clone(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn api_errors_keep_the_status_for_token_renewal() {
        assert!(matches!(api_error(rquest::StatusCode::UNAUTHORIZED, "expired"), AppError::Network(text, Some(401)) if text.contains("expired")));
    }
    #[test]
    fn effective_weekly_fusion_preserves_primary_model_observation_for_window_display() {
        let mut model = model_from_info("gemini-test".into(), serde_json::from_value(json!({
            "quotaInfo":{"remainingFraction":0.12,"resetTime":"2030-01-01T02:00:00Z"}
        })).unwrap()).unwrap();
        let groups = serde_json::from_value::<Vec<crate::models::quota::QuotaGroup>>(json!([
            {"display_name":"Gemini Models","buckets":[
                {"bucket_id":"gemini-5h","window":"5h","remaining_fraction":0.8,"remaining_fraction_known":true,"reset_time":"2030-01-01T04:00:00Z"},
                {"bucket_id":"gemini-weekly","window":"weekly","remaining_fraction":0.1,"remaining_fraction_known":true,"reset_time":"2030-01-07T00:00:00Z"}
            ]}
        ])).unwrap();
        fuse_model_quotas(std::slice::from_mut(&mut model), &groups);
        let saved = serde_json::to_value(&model).unwrap();
        let restored: crate::models::quota::ModelQuota = serde_json::from_value(saved).unwrap();
        assert_eq!(restored.percentage, 10);
        assert_eq!(restored.quota_bucket_id.as_deref(), Some("gemini-weekly"));
        assert_eq!(restored.reset_time, "2030-01-07T00:00:00Z");
        let primary = restored.primary_quota.unwrap();
        assert_eq!(primary.remaining_fraction, Some(0.12));
        assert_eq!(primary.reset_time, "2030-01-01T02:00:00Z");
    }
    #[test]
    fn argon_quota_fusion_is_independent_of_group_order_and_shared_pool() {
        let fixture = |id: &str, fraction: f64| serde_json::json!({
            "bucket_id":id,"window":if id.ends_with("5h") {"5h"} else {"weekly"},
            "remaining_fraction":fraction,"remaining_fraction_known":true,"reset_time":"2030-01-01T00:00:00Z"
        });
        let groups: Vec<crate::models::quota::QuotaGroup> = serde_json::from_value(json!([
            {"display_name":"Gemini 4 Argon","buckets":[fixture("gemini-argon-wtu-weekly",0.1)]},
            {"display_name":"Gemini Models","buckets":[fixture("gemini-weekly",0.9),fixture("gemini-5h",0.8)]}
        ])).unwrap();
        for mut groups in [groups.clone(), groups.into_iter().rev().collect()] {
            let mut models = serde_json::from_value::<Vec<crate::models::quota::ModelQuota>>(json!([
                {"name":"gemini-4-argon-high","percentage":100,"reset_time":""},
                {"name":"gemini-3.8-flash","percentage":100,"reset_time":""}
            ])).unwrap();
            fuse_model_quotas(&mut models, &groups);
            assert_eq!(models[0].percentage, 10);
            assert_eq!(models[0].quota_bucket_id.as_deref(), Some("gemini-argon-wtu-weekly"));
            assert_eq!(models[1].percentage, 80);
            groups.retain(|g| g.display_name != "Gemini 4 Argon");
            models[0].quota_bucket_id = None;
            fuse_model_quotas(&mut models, &groups);
            assert!(models[0].quota_bucket_id.is_none());
            assert_eq!(models[0].percentage, 10);
        }
    }
    #[test]
    fn carbon_quota_fusion_is_independent_of_group_order_and_shared_pool() {
        let fixture = |id: &str, fraction: f64| serde_json::json!({
            "bucket_id":id,"window":if id.ends_with("5h") {"5h"} else {"weekly"},
            "remaining_fraction":fraction,"remaining_fraction_known":true,"reset_time":"2030-01-01T00:00:00Z"
        });
        let groups: Vec<crate::models::quota::QuotaGroup> = serde_json::from_value(json!([
            {"display_name":"Gemini 4 Carbon","buckets":[fixture("gemini-carbon-wtu-weekly",0.4),fixture("gemini-carbon-5h",0.6)]},
            {"display_name":"Gemini Models","buckets":[fixture("gemini-weekly",0.9),fixture("gemini-5h",0.8)]}
        ])).unwrap();
        for mut groups in [groups.clone(), groups.into_iter().rev().collect()] {
            let mut models = serde_json::from_value::<Vec<crate::models::quota::ModelQuota>>(json!([
                {"name":"gemini-4-carbon-high","percentage":100,"reset_time":""},
                {"name":"gemini-3.8-flash","percentage":100,"reset_time":""}
            ])).unwrap();
            fuse_model_quotas(&mut models, &groups);
            assert_eq!(models[0].percentage, 40);
            assert_eq!(models[0].quota_bucket_id.as_deref(), Some("gemini-carbon-wtu-weekly"));
            assert_eq!(models[1].percentage, 80);
            groups.retain(|g| g.display_name != "Gemini 4 Carbon");
            models[0].quota_bucket_id = None;
            fuse_model_quotas(&mut models, &groups);
            assert!(models[0].quota_bucket_id.is_none());
            assert_eq!(models[0].percentage, 40);
        }
    }
    #[test]
    fn quota_fusion_caps_by_weekly_when_weekly_is_more_restrictive_than_5h() {
        let groups: Vec<crate::models::quota::QuotaGroup> = serde_json::from_value(json!([
            {"display_name":"Gemini Models","buckets":[
                {"bucket_id":"gemini-weekly","window":"weekly","remaining_fraction":0.4569,"remaining_fraction_known":true,"reset_time":"2030-01-05T00:00:00Z"},
                {"bucket_id":"gemini-5h","window":"5h","remaining_fraction":1.0,"remaining_fraction_known":true,"reset_time":"2030-01-01T05:00:00Z"}
            ]},
            {"display_name":"Claude and GPT models","buckets":[
                {"bucket_id":"3p-weekly","window":"weekly","remaining_fraction":0.0061,"remaining_fraction_known":true,"reset_time":"2030-01-05T12:00:00Z"},
                {"bucket_id":"3p-5h","window":"5h","remaining_fraction":1.0,"remaining_fraction_known":true,"reset_time":"2030-01-01T05:00:00Z"}
            ]}
        ])).unwrap();
        let mut models = serde_json::from_value::<Vec<crate::models::quota::ModelQuota>>(json!([
            {"name":"gemini-3.8-flash","percentage":100,"reset_time":""},
            {"name":"claude-sonnet-4-6","percentage":100,"reset_time":""}
        ])).unwrap();
        fuse_model_quotas(&mut models, &groups);
        assert_eq!(models[0].percentage, 46);
        assert_eq!(models[0].quota_bucket_id.as_deref(), Some("gemini-weekly"));
        assert_eq!(models[0].reset_time, "2030-01-05T00:00:00Z");
        assert_eq!(models[1].percentage, 1);
        assert_eq!(models[1].quota_bucket_id.as_deref(), Some("3p-weekly"));
        assert_eq!(models[1].reset_time, "2030-01-05T12:00:00Z");
    }
    #[test]
    fn extract_subscription_tier_handles_camel_case_is_default_and_paid_tier() {
        let restricted: LoadProjectResponse = serde_json::from_value(json!({
            "allowedTiers": [
                {
                    "id": "standard-tier",
                    "name": "Antigravity",
                    "isDefault": true
                }
            ],
            "ineligibleTiers": [
                {
                    "reasonCode": "VALIDATION_REQUIRED",
                    "tierId": "free-tier",
                    "tierName": "Antigravity"
                }
            ]
        }))
        .unwrap();
        assert_eq!(
            extract_subscription_tier(&restricted).as_deref(),
            Some("Antigravity (Restricted)")
        );

        let ultra: LoadProjectResponse = serde_json::from_value(json!({
            "cloudaicompanionProject": "aicode-consumers",
            "currentTier": { "id": "free-tier", "name": "Antigravity" },
            "paidTier": { "id": "g1-ultra-tier", "name": "Google AI Ultra" }
        }))
        .unwrap();
        assert_eq!(
            extract_subscription_tier(&ultra).as_deref(),
            Some("Google AI Ultra")
        );
    }
    #[test]
    fn catalog_models_without_quota_info_remain_selectable_but_unknown() {
        let info: ModelInfo = serde_json::from_value(json!({"displayName":"Gemini 4 Argon"})).unwrap();
        let model = model_from_info("gemini-4-argon".into(), info).unwrap();
        assert_eq!(model.percentage_known, Some(false));
        assert_eq!(model.observed_remaining_fraction, None);
        assert_eq!(model.display_name.as_deref(), Some("Gemini 4 Argon"));

        let disabled_info: ModelInfo = serde_json::from_value(json!({"displayName":"Gemini 4 Hydrogen"})).unwrap();
        let mut disabled_model = model_from_info("gemini-4-hydrogen-disabled".into(), disabled_info).unwrap();
        let groups: Vec<crate::models::quota::QuotaGroup> = serde_json::from_value(json!([
            {"display_name":"Gemini Models","buckets":[
                {"bucket_id":"gemini-5h","window":"5h","remaining_fraction":1.0,"remaining_fraction_known":true,"reset_time":"2030-01-01T02:00:00Z"},
                {"bucket_id":"gemini-weekly","window":"weekly","remaining_fraction":1.0,"remaining_fraction_known":true,"reset_time":"2030-01-07T00:00:00Z"}
            ]}
        ])).unwrap();
        fuse_model_quotas(std::slice::from_mut(&mut disabled_model), &groups);
        assert_eq!(disabled_model.percentage_known, Some(false));
        assert_eq!(disabled_model.observed_remaining_fraction, None);
    }
    #[test]
    fn offered_tiers_are_not_proof_of_a_subscription() {
        let offered: LoadProjectResponse = serde_json::from_value(json!({
            "allowedTiers":[{"id":"g1-ultra-tier","name":"Google AI Ultra"}]
        })).unwrap();
        assert_eq!(extract_subscription_tier(&offered), None);
        let blank: LoadProjectResponse = serde_json::from_value(json!({
            "paidTier":{"id":"g1-pro-tier","name":"  "}
        })).unwrap();
        assert_eq!(extract_subscription_tier(&blank).as_deref(), Some("g1-pro-tier"));
    }
    #[test]
    fn exhausted_weekly_and_conflicting_windows_never_appear_full() {
        let mut groups: Vec<crate::models::quota::QuotaGroup> = serde_json::from_value(json!([
            {"display_name":"Gemini","buckets":[
                {"bucket_id":"gemini-5h","window":"5h","remaining_fraction":1.0,"remaining_fraction_known":true,"reset_time":"2030-01-01T00:00:00Z"},
                {"bucket_id":"gemini-weekly","window":"weekly","remaining_fraction":0.0,"remaining_fraction_known":true,"reset_time":"2030-01-07T00:00:00Z"}
            ]}
        ])).unwrap();
        let mut models: Vec<crate::models::quota::ModelQuota> = serde_json::from_value(json!([
            {"name":"gemini-test","percentage":100,"reset_time":""}
        ])).unwrap();
        fuse_model_quotas(&mut models, &groups);
        assert_eq!(models[0].percentage, 0);
        assert_eq!(models[0].percentage_known, Some(true));
        assert_eq!(models[0].reset_time, "2030-01-07T00:00:00Z");
        let mut conflict = groups[0].buckets[1].clone();
        conflict.remaining_fraction = 0.5;
        groups[0].buckets.push(conflict);
        fuse_model_quotas(&mut models, &groups);
        assert_eq!(models[0].percentage_known, Some(false));
        assert_eq!(models[0].observed_remaining_fraction, None);
        assert_eq!(models[0].quota_bucket_id, None);
    }
    #[test]
    fn shared_summary_cannot_increase_a_lower_model_observation() {
        let mut model = model_from_info("gemini-test".into(), serde_json::from_value(json!({
            "quotaInfo":{"remainingFraction":0.12,"resetTime":"2030-01-01T00:00:00Z"}
        })).unwrap()).unwrap();
        let groups = serde_json::from_value::<Vec<crate::models::quota::QuotaGroup>>(json!([
            {"display_name":"Gemini","buckets":[{"bucket_id":"gemini-5h","window":"5h","remaining_fraction":1.0,"remaining_fraction_known":true,"reset_time":"2030-01-07T00:00:00Z"}]}
        ])).unwrap();
        fuse_model_quotas(std::slice::from_mut(&mut model), &groups);
        assert_eq!(model.percentage, 12);
        assert_eq!(model.reset_time, "2030-01-01T00:00:00Z");
        assert_eq!(model.quota_bucket_id, None);
    }

    fn summary_server(responses: Vec<(u16, &'static str)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        use std::io::{BufRead, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let thread = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for (status, body) in responses {
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
                let mut socket = loop {
                    if let Ok((socket, _)) = listener.accept() { break socket; }
                    assert!(std::time::Instant::now() < deadline, "fixture request timed out");
                    std::thread::sleep(std::time::Duration::from_millis(10));
                };
                // Accepted sockets can inherit the listener's nonblocking mode on Windows.
                socket.set_nonblocking(false).unwrap();
                socket.set_read_timeout(Some(std::time::Duration::from_secs(3))).unwrap();
                let mut reader = std::io::BufReader::new(&mut socket);
                let mut request = String::new();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line.to_ascii_lowercase().starts_with("content-length:") {
                        length = line.split_once(':').unwrap().1.trim().parse::<usize>().unwrap();
                    }
                    request.push_str(&line);
                    if line == "\r\n" { break; }
                }
                let mut payload = vec![0; length];
                reader.read_exact(&mut payload).unwrap();
                request.push_str(std::str::from_utf8(&payload).unwrap());
                requests.push(request);
                write!(socket, "HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            requests
        });
        (url, thread)
    }
    const SUMMARY: &str = r#"{"groups":[{"displayName":"Gemini","buckets":[{"bucketId":"gemini-weekly","window":"weekly","remainingFraction":0,"resetTime":"2030-01-07T00:00:00Z"}]}]}"#;

    #[tokio::test]
    async fn summary_permission_retry_preserves_project_and_known_zero() {
        let (url, server) = summary_server(vec![(403,"{}"), (200,SUMMARY)]);
        let client = rquest::Client::builder().no_proxy().build().unwrap();
        let result = fetch_quota_summary_from_endpoints(&client, "fixture", "fixture@example.invalid", None, &[&url], "fixture-agent").await.unwrap();
        assert_eq!(result[0].buckets[0].remaining_fraction_known, Some(true));
        assert_eq!(result[0].buckets[0].remaining_fraction, 0.0);
        let requests = server.join().unwrap();
        assert!(requests[1].to_ascii_lowercase().contains("user-agent: antigravity\r\n"));
        assert!(requests.iter().all(|r| r.contains(r#""project":"aicode-consumers""#)));
    }
    #[tokio::test]
    async fn invalid_and_empty_summaries_fall_back_without_merging_environments() {
        let (url, server) = summary_server(vec![(200,"bad-json"), (200,r#"{"groups":[]}"#), (200,SUMMARY)]);
        let endpoints = [format!("{url}/0"),format!("{url}/1"),format!("{url}/2")];
        let client = rquest::Client::builder().no_proxy().build().unwrap();
        let result = fetch_quota_summary_from_endpoints(&client, "fixture", "fixture@example.invalid", Some("fixture-project"), &endpoints.iter().map(String::as_str).collect::<Vec<_>>(), "fixture-agent").await.unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(server.join().unwrap().len(), 3);
    }
    const PARTIAL_3P_SUMMARY: &str = r#"{"groups":[{"displayName":"Claude and GPT models","buckets":[{"bucketId":"3p-weekly","window":"weekly","remainingFraction":1,"resetTime":"2030-01-07T00:00:00Z"}]}]}"#;

    #[tokio::test]
    async fn incomplete_3p_only_summary_falls_back_without_merging_environments() {
        let (url, server) = summary_server(vec![(200, PARTIAL_3P_SUMMARY), (200, SUMMARY)]);
        let endpoints = [format!("{url}/0"), format!("{url}/1")];
        let client = rquest::Client::builder().no_proxy().build().unwrap();
        let result = fetch_quota_summary_from_endpoints(
            &client,
            "fixture",
            "fixture@example.invalid",
            Some("fixture-project"),
            &endpoints.iter().map(String::as_str).collect::<Vec<_>>(),
            "fixture-agent",
        )
        .await
        .unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].display_name, "Gemini");
        assert_eq!(server.join().unwrap().len(), 2);

        let (url_only_partial, server_partial) = summary_server(vec![(200, PARTIAL_3P_SUMMARY), (500, "{}")]);
        let endpoints_partial = [format!("{url_only_partial}/0"), format!("{url_only_partial}/1")];
        let partial = fetch_quota_summary_from_endpoints(
            &client,
            "fixture",
            "fixture@example.invalid",
            Some("fixture-project"),
            &endpoints_partial.iter().map(String::as_str).collect::<Vec<_>>(),
            "fixture-agent",
        )
        .await
        .unwrap();
        assert_eq!(partial.len(), 1);
        assert_eq!(partial[0].buckets[0].bucket_id, "3p-weekly");
        assert_eq!(server_partial.join().unwrap().len(), 2);
    }

    #[test]
    fn aicode_quota_summary_and_license_tier_parse() {
        let summary: AiCodeQuotaSummaryResponse = serde_json::from_value(json!({
            "summary": {
                "response": {
                    "groups": [
                        {
                            "displayName": "Gemini Models",
                            "description": "Models within this group: Gemini Flash, Gemini Pro",
                            "buckets": [
                                {
                                    "bucketId": "gemini-weekly",
                                    "displayName": "Weekly Limit Remaining",
                                    "refreshWindowLabel": "weekly",
                                    "remainingFraction": 0.75,
                                    "resetTime": "2026-12-24T07:23:06Z"
                                },
                                {
                                    "bucketId": "gemini-5h",
                                    "displayName": "Five Hour Limit Remaining",
                                    "refreshWindowLabel": "5h",
                                    "remainingFraction": 1
                                }
                            ]
                        }
                    ]
                }
            }
        }))
        .unwrap();
        let groups = into_quota_groups(summary.summary.unwrap().response.unwrap().groups);
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].display_name, "Gemini Models");
        assert_eq!(groups[0].buckets[0].window, "weekly");
        assert_eq!(groups[0].buckets[0].remaining_fraction, 0.75);
        assert_eq!(groups[0].buckets[0].reset_time, "2026-12-24T07:23:06Z");
        assert_eq!(groups[0].buckets[1].window, "5h");
        assert_eq!(groups[0].buckets[1].remaining_fraction_known, Some(true));

        let licenses: AiCodeLicensesResponse = serde_json::from_value(json!({
            "licenses": [{ "userTier": "g1-pro-tier", "tierDisplayName": "Google AI Pro" }]
        }))
        .unwrap();
        assert_eq!(license_tier(licenses).as_deref(), Some("Google AI Pro"));
    }

    #[test]
    fn daily_endpoints_precede_cloudcode_production_endpoints() {
        assert_eq!(QUOTA_API_ENDPOINTS[0], "https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels");
        assert_eq!(QUOTA_SUMMARY_ENDPOINTS[0], "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary");
    }

    #[test]
    fn classic_summary_window_field_is_still_accepted() {
        let summary: QuotaSummaryResponse = serde_json::from_value(json!({
            "groups": [{"displayName": "Gemini", "buckets": [
                {"bucketId": "gemini-weekly", "window": "weekly", "remainingFraction": 0.5}
            ]}]
        }))
        .unwrap();
        let groups = into_quota_groups(summary.groups);
        assert_eq!(groups[0].buckets[0].window, "weekly");
        assert_eq!(groups[0].buckets[0].remaining_fraction, 0.5);
    }
}
