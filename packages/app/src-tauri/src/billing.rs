#[cfg(not(target_os = "ios"))]
use serde::Serialize;

#[cfg(not(target_os = "ios"))]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingStatus {
    supported: bool,
    entitled: bool,
    available: bool,
    outcome: &'static str,
}

#[cfg(target_os = "ios")]
pub fn ios_unlocked() -> bool {
    objc2::runtime::AnyClass::get(c"GitPulseBillingBridge").is_some_and(|class| {
        let unlocked: i32 = unsafe { objc2::msg_send![class, isUnlocked] };
        unlocked == 1
    })
}

#[tauri::command]
pub async fn lifetime_purchase(action: String) -> Result<serde_json::Value, String> {
    if !["status", "catalog", "purchase", "restore"].contains(&action.as_str()) {
        return Err("Invalid purchase action".into());
    }
    #[cfg(target_os = "ios")]
    {
        use objc2::rc::Retained;
        use objc2_foundation::NSString;
        let class = objc2::runtime::AnyClass::get(c"GitPulseBillingBridge")
            .ok_or("StoreKit bridge is unavailable")?;
        // No Objective-C objects live across an await point.
        let request_id = objc2::rc::autoreleasepool(|_| {
            let input = NSString::from_str(&action);
            let result: Retained<NSString> = unsafe { objc2::msg_send![class, begin: &*input] };
            result.to_string()
        });
        for _ in 0..1800 {
            let response = objc2::rc::autoreleasepool(|_| {
                let id = NSString::from_str(&request_id);
                let result: Option<Retained<NSString>> = unsafe { objc2::msg_send![class, takeResult: &*id] };
                result.map(|value| value.to_string())
            });
            if let Some(json) = response {
                return serde_json::from_str(&json).map_err(|_| "Invalid StoreKit response".into());
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        Err("StoreKit request timed out; check purchase status before trying again".into())
    }
    #[cfg(not(target_os = "ios"))]
    serde_json::to_value(BillingStatus { supported: false, entitled: false, available: false, outcome: "none" })
        .map_err(|error| error.to_string())
}
