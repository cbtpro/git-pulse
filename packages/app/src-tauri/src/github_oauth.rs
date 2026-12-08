use std::{collections::HashMap, time::Duration};
use tauri_plugin_opener::OpenerExt;

fn oauth_url(endpoint: &str) -> Result<&'static str, String> {
    match endpoint {
        "device/code" => Ok("https://github.com/login/device/code"),
        "oauth/access_token" => Ok("https://github.com/login/oauth/access_token"),
        _ => Err("不支持的 GitHub 授权请求".into()),
    }
}

#[tauri::command]
pub async fn github_oauth_request(
    endpoint: String,
    params: HashMap<String, String>,
) -> Result<serde_json::Value, String> {
    let url = oauth_url(&endpoint)?;
    #[cfg(target_os = "android")]
    crate::android_tls::initialize()?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法初始化 GitHub 授权连接".to_string())?;
    let response = client
        .post(url)
        .header("Accept", "application/json")
        .header("User-Agent", "GitPulse")
        .form(&params)
        .send()
        .await
        .map_err(|_| "无法连接 GitHub，请检查网络后重试".to_string())?;
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|_| "GitHub 授权服务返回了无效响应".to_string())?;
    // Keep only the last request's non-sensitive protocol metadata for device diagnostics.
    // Never persist credentials, request parameters, response bodies or arbitrary error text.
    let parsed: Option<serde_json::Value> = serde_json::from_str(&body).ok();
    let code = parsed
        .as_ref()
        .and_then(|v| v.get("error"))
        .and_then(|v| v.as_str());
    let category = match code {
        Some("bad_refresh_token") => "bad_refresh_token",
        Some("incorrect_client_credentials") => "incorrect_client_credentials",
        Some("unsupported_grant_type") => "unsupported_grant_type",
        Some("authorization_pending") => "authorization_pending",
        Some("slow_down") => "slow_down",
        Some("expired_token") => "expired_token",
        Some(_) => "other_error",
        None => "none",
    };
    let data = parsed.as_ref();
    let metadata = format!(
        "status={} error={} access_present={} refresh_present={} expiry_numeric={}",
        status.as_u16(),
        category,
        data.and_then(|v| v.get("access_token"))
            .is_some_and(|v| v.is_string()),
        data.and_then(|v| v.get("refresh_token"))
            .is_some_and(|v| v.is_string()),
        data.and_then(|v| v.get("expires_in"))
            .is_some_and(|v| v.is_u64())
    );
    let _ = std::fs::write(std::env::temp_dir().join("mahe-oauth-status.log"), metadata);
    let data = decode_oauth_response(status, &body)?;
    Ok(data)
}

fn decode_oauth_response(
    status: reqwest::StatusCode,
    body: &str,
) -> Result<serde_json::Value, String> {
    if status.is_server_error() || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("GitHub 授权服务暂时不可用，请稍后重试".into());
    }
    let data: serde_json::Value = serde_json::from_str(body).map_err(|_| {
        if status.is_success() {
            "GitHub 授权服务返回了无效响应"
        } else {
            "GitHub 授权服务暂时不可用，请稍后重试"
        }
        .to_string()
    })?;
    if status.is_success()
        || (status.is_client_error() && data.get("error").is_some_and(|error| error.is_string()))
    {
        Ok(data)
    } else {
        Err("GitHub 授权服务暂时不可用，请稍后重试".into())
    }
}

#[tauri::command]
pub async fn open_github_authorization(app: tauri::AppHandle) -> Result<(), String> {
    // Mobile opener waits for an Android/iOS main-thread callback. A synchronous
    // IPC command can block that same thread, preventing the browser from opening.
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url("https://github.com/login/device", None::<&str>)
            .map_err(|_| "无法打开浏览器，请手动访问 https://github.com/login/device".to_string())
    })
    .await
    .map_err(|_| "无法打开浏览器，请手动访问 https://github.com/login/device".to_string())?
}

#[cfg(test)]
mod tests {
    use super::{decode_oauth_response, oauth_url};

    #[test]
    fn preserves_client_oauth_errors_but_never_treats_server_or_proxy_failures_as_revocation() {
        let error =
            r#"{"error":"bad_refresh_token","error_description":"Invalid refresh credential"}"#;
        let data = decode_oauth_response(reqwest::StatusCode::BAD_REQUEST, error).unwrap();
        assert_eq!(data["error"], "bad_refresh_token");
        assert!(decode_oauth_response(reqwest::StatusCode::SERVICE_UNAVAILABLE, error).is_err());
        assert!(decode_oauth_response(reqwest::StatusCode::TOO_MANY_REQUESTS, error).is_err());
        assert!(decode_oauth_response(
            reqwest::StatusCode::UNAUTHORIZED,
            "<html>proxy error</html>"
        )
        .is_err());
    }

    #[test]
    fn only_known_github_oauth_endpoints_are_allowed() {
        assert_eq!(
            oauth_url("device/code").unwrap(),
            "https://github.com/login/device/code"
        );
        assert_eq!(
            oauth_url("oauth/access_token").unwrap(),
            "https://github.com/login/oauth/access_token"
        );
        assert!(oauth_url("https://example.com").is_err());
        assert!(oauth_url("../user").is_err());
    }
}
