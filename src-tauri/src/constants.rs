use std::sync::LazyLock;

/// Client version reported to Google. It is above every published Antigravity
/// release, so the minimum-version check never rejects a model request.
const CLIENT_VERSION: &str = "4.3.0";
const CLIENT_ELECTRON: &str = "39.2.3";
const CLIENT_CHROME: &str = "132.0.6834.160";

/// Format the Antigravity Hub User-Agent string (`antigravity/hub/<version> (os_type=<os>; arch=<arch>)`)
pub fn format_hub_user_agent(version: &str) -> String {
    let os_type = match std::env::consts::OS {
        "macos" => "macos",
        "windows" => "windows",
        "linux" => "linux",
        _ => "linux",
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "amd64",
        other => other,
    };
    format!(
        "antigravity/hub/{} (os_type={}; arch={})",
        version, os_type, arch
    )
}

/// Native OAuth Authorization User-Agent
pub static NATIVE_OAUTH_USER_AGENT: LazyLock<String> =
    LazyLock::new(|| format_hub_user_agent(CLIENT_VERSION));

/// Browser-style User-Agent used by project discovery.
pub static USER_AGENT: LazyLock<String> = LazyLock::new(|| {
    let platform_info = match std::env::consts::OS {
        "macos" => "Macintosh; Intel Mac OS X 10_15_7",
        "windows" => "Windows NT 10.0; Win64; x64",
        "linux" => "X11; Linux x86_64",
        _ => "X11; Linux x86_64",
    };

    format!(
        "Antigravity/{CLIENT_VERSION} ({platform_info}) Chrome/{CLIENT_CHROME} Electron/{CLIENT_ELECTRON}"
    )
});

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_hub_user_agent_format() {
        let ua = format_hub_user_agent("4.3.0");
        assert!(ua.starts_with("antigravity/hub/4.3.0 (os_type="), "unexpected UA: {ua}");
        assert!(ua.contains("; arch="), "unexpected UA: {ua}");
        assert!(ua.ends_with(')'), "unexpected UA: {ua}");
    }
}
