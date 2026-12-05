#[tauri::command]
pub async fn apple_sign_in(action: String) -> Result<serde_json::Value, String> {
    if !["status", "login", "cancel", "logout", "delete"].contains(&action.as_str()) {
        return Err("Invalid Apple sign-in action".into());
    }
    #[cfg(target_os = "ios")]
    {
        use objc2::rc::Retained;
        use objc2_foundation::NSString;
        let class = objc2::runtime::AnyClass::get(c"MaheAppleSignInBridge")
            .ok_or("Apple sign-in bridge is unavailable")?;
        // No Objective-C objects live across an await point.
        let request_id = objc2::rc::autoreleasepool(|_| {
            let input = NSString::from_str(&action);
            let result: Retained<NSString> = unsafe { objc2::msg_send![class, begin: &*input] };
            result.to_string()
        });
        for _ in 0..900 {
            let response = objc2::rc::autoreleasepool(|_| {
                let id = NSString::from_str(&request_id);
                let result: Option<Retained<NSString>> = unsafe { objc2::msg_send![class, takeResult: &*id] };
                result.map(|value| value.to_string())
            });
            if let Some(json) = response {
                return serde_json::from_str(&json).map_err(|_| "Invalid Apple sign-in response".into());
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        Err("Apple sign-in request timed out; check account status before trying again".into())
    }
    #[cfg(not(target_os = "ios"))]
    serde_json::to_value(serde_json::json!({"supported": false, "profile": null, "outcome": "none"}))
        .map_err(|error| error.to_string())
}
