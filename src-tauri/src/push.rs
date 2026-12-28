//! Notifications on an iPhone or iPad: the system's permission, the push token of this copy of
//! the app, and which notification was tapped. What the admin is told about is chosen in the
//! panel and kept by the server (docs/ADMIN-API.md, "Notifications"); the page behind a tap is
//! opened by the web UI, once the key is unlocked.
//!
//! The window library declares the application's delegate itself and knows nothing of pushes, so
//! the methods UIKit calls with a token are added to that class before the application starts
//! ([`prepare`]).
//!
//! Elsewhere (computers, Android) nothing here is available: `supported` is false.

use serde::Serialize;

/// What a notification can be about, as the server names it ("event" in the push).
const EVENTS: [&str; 5] = ["report", "signup", "abuse", "admin_login", "health"];

#[derive(Serialize)]
pub struct PushStatus {
    supported: bool,
    /// "granted", "denied" or "unknown" (never asked).
    permission: &'static str,
}

/// This copy of the app, as the server needs it to send to it.
#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
pub struct PushToken {
    token: String,
    token_sha256: String,
    platform: &'static str,
    /// "production", or "sandbox" for a development build.
    environment: &'static str,
}

/// A notification names one of the events the app knows; anything else opens nothing.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn known_event(name: &str) -> Option<&'static str> {
    EVENTS.into_iter().find(|e| *e == name)
}

/// The push environment a provisioning profile grants. The profile is a signed envelope around a
/// property list; the list is in it as plain text.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn profile_environment(profile: &[u8]) -> &'static str {
    let text = String::from_utf8_lossy(profile);
    let value = text
        .split_once("<key>aps-environment</key>")
        .and_then(|(_, rest)| rest.split_once("<string>"))
        .and_then(|(between, rest)| between.trim().is_empty().then_some(rest))
        .and_then(|rest| rest.split_once("</string>"))
        .map(|(v, _)| v.trim());
    if value == Some("development") {
        "sandbox"
    } else {
        "production"
    }
}

#[cfg(target_os = "ios")]
mod imp {
    use super::{PushStatus, PushToken};
    use std::ffi::CStr;
    use std::sync::{mpsc, Condvar, Mutex, OnceLock};
    use std::time::Duration;

    use block2::{Block, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Imp, Sel};
    use objc2::{class, ffi, msg_send, sel};
    use objc2_foundation::NSString;
    use sha2::{Digest, Sha256};
    use tauri::{AppHandle, Emitter};

    #[link(name = "UserNotifications", kind = "framework")]
    extern "C" {}
    #[link(name = "UIKit", kind = "framework")]
    extern "C" {}

    // UNAuthorizationOptions: sound and alert.
    const ASK_FOR: usize = (1 << 1) | (1 << 2);
    // UNNotificationPresentationOptions: sound, notification list, banner.
    const SHOW_AS: usize = (1 << 1) | (1 << 3) | (1 << 4);
    // UNAuthorizationStatus.
    const NOT_DETERMINED: isize = 0;
    const DENIED: isize = 1;
    /// How long Apple's answer to the registration is waited for.
    const TOKEN_WAIT: Duration = Duration::from_secs(20);

    static APP: OnceLock<AppHandle> = OnceLock::new();
    /// The answer to the last registration.
    static TOKEN: Mutex<Option<Result<String, String>>> = Mutex::new(None);
    static ANSWERED: Condvar = Condvar::new();
    /// The event of the notification that was tapped, until the panel takes it.
    static OPENED: Mutex<Option<&'static str>> = Mutex::new(None);

    fn answered(result: Result<String, String>) {
        if let Ok(mut t) = TOKEN.lock() {
            *t = Some(result);
        }
        ANSWERED.notify_all();
    }

    extern "C-unwind" fn did_register(_: *mut AnyObject, _: Sel, _app: *mut AnyObject, data: *mut AnyObject) {
        if data.is_null() {
            return;
        }
        let bytes = unsafe {
            let len: usize = msg_send![data, length];
            let ptr: *const u8 = msg_send![data, bytes];
            if ptr.is_null() || len == 0 {
                return;
            }
            std::slice::from_raw_parts(ptr, len)
        };
        answered(Ok(hex::encode(bytes)));
    }

    extern "C-unwind" fn did_fail(_: *mut AnyObject, _: Sel, _app: *mut AnyObject, error: *mut AnyObject) {
        let code: isize = if error.is_null() { 0 } else { unsafe { msg_send![error, code] } };
        log::warn!("push registration failed: {code}");
        answered(Err("push_failed".into()));
    }

    /// With the app open, a notification is shown like any other.
    extern "C-unwind" fn will_present(_: *mut AnyObject, _: Sel, _center: *mut AnyObject, _notification: *mut AnyObject, done: *mut Block<dyn Fn(usize)>) {
        if let Some(done) = unsafe { done.as_ref() } {
            done.call((SHOW_AS,));
        }
    }

    extern "C-unwind" fn did_open(_: *mut AnyObject, _: Sel, _center: *mut AnyObject, response: *mut AnyObject, done: *mut Block<dyn Fn()>) {
        if let Some(event) = unsafe { event_of(response) } {
            if let Ok(mut opened) = OPENED.lock() {
                *opened = Some(event);
            }
            if let Some(app) = APP.get() {
                let _ = app.emit("push_opened", ());
            }
        }
        if let Some(done) = unsafe { done.as_ref() } {
            done.call(());
        }
    }

    /// `response.notification.request.content.userInfo["event"]`, when it is a known one.
    unsafe fn event_of(response: *mut AnyObject) -> Option<&'static str> {
        // A message to nil answers nil, but msg_send! checks for it in debug builds.
        if response.is_null() {
            return None;
        }
        let notification: Option<Retained<AnyObject>> = msg_send![response, notification];
        let request: Option<Retained<AnyObject>> = msg_send![&*notification?, request];
        let content: Option<Retained<AnyObject>> = msg_send![&*request?, content];
        let info: Option<Retained<AnyObject>> = msg_send![&*content?, userInfo];
        let value: Option<Retained<AnyObject>> = msg_send![&*info?, objectForKey: &*NSString::from_str("event")];
        let value = value?;
        let is_text: bool = msg_send![&*value, isKindOfClass: class!(NSString)];
        if !is_text {
            return None;
        }
        let text: Retained<NSString> = Retained::cast_unchecked(value);
        super::known_event(&text.to_string())
    }

    /// Adds the two methods UIKit answers a registration with to the application's delegate.
    /// Before the application starts: UIKit looks once at what its delegate can do.
    pub fn prepare() {
        let Some(delegate) = AnyClass::get(c"AppDelegate") else {
            log::error!("push: the application has no delegate class");
            return;
        };
        type Method = extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject);
        // Returns nothing; self, the selector and two objects.
        const TYPES: &CStr = c"v@:@@";
        for (name, method) in [
            (sel!(application:didRegisterForRemoteNotificationsWithDeviceToken:), did_register as Method),
            (sel!(application:didFailToRegisterForRemoteNotificationsWithError:), did_fail as Method),
        ] {
            // SAFETY: the function has the signature that TYPES describes, and the class lives
            // as long as the program.
            let added = unsafe {
                let imp: Imp = std::mem::transmute::<Method, Imp>(method);
                ffi::class_addMethod(delegate as *const AnyClass as *mut AnyClass, name, imp, TYPES.as_ptr())
            };
            if !added.as_bool() {
                log::error!("push: the delegate already has {name:?}");
            }
        }
    }

    fn center() -> Retained<AnyObject> {
        unsafe { msg_send![class!(UNUserNotificationCenter), currentNotificationCenter] }
    }

    /// Receives the taps. While the application finishes launching: a tap that started it is told
    /// right after.
    pub fn start(app: AppHandle) {
        if APP.set(app).is_err() {
            return;
        }
        let Some(mut class) = ClassBuilder::new(c"DialogAdminNotifications", class!(NSObject)) else { return };
        // SAFETY: the signatures are those of UNUserNotificationCenterDelegate.
        unsafe {
            class.add_method(
                sel!(userNotificationCenter:willPresentNotification:withCompletionHandler:),
                will_present as extern "C-unwind" fn(_, _, _, _, _),
            );
            class.add_method(
                sel!(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:),
                did_open as extern "C-unwind" fn(_, _, _, _, _),
            );
            let delegate: Retained<AnyObject> = msg_send![class.register(), new];
            // The center keeps no reference of its own; this one lives as long as the program.
            let _: () = msg_send![&*center(), setDelegate: Retained::into_raw(delegate)];
        }
    }

    /// Blocking: not on the main thread.
    fn permission() -> &'static str {
        let (tx, rx) = mpsc::channel::<isize>();
        let reply = RcBlock::new(move |settings: *mut AnyObject| {
            let status: isize = if settings.is_null() { NOT_DETERMINED } else { unsafe { msg_send![settings, authorizationStatus] } };
            let _ = tx.send(status);
        });
        unsafe {
            let _: () = msg_send![&*center(), getNotificationSettingsWithCompletionHandler: &*reply];
        }
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(NOT_DETERMINED) | Err(_) => "unknown",
            Ok(DENIED) => "denied",
            Ok(_) => "granted",
        }
    }

    /// Shows the system's question, the first time; later it answers by itself. Blocking.
    fn ask() -> bool {
        let (tx, rx) = mpsc::channel::<bool>();
        let reply = RcBlock::new(move |granted: Bool, _error: *mut AnyObject| {
            let _ = tx.send(granted.as_bool());
        });
        unsafe {
            let _: () = msg_send![&*center(), requestAuthorizationWithOptions: ASK_FOR, completionHandler: &*reply];
        }
        rx.recv().unwrap_or(false)
    }

    fn environment() -> &'static str {
        if cfg!(target_abi = "sim") {
            return "sandbox";
        }
        // Next to the program in every build but those of the store, which are production.
        let profile = std::env::current_exe().ok().and_then(|exe| std::fs::read(exe.with_file_name("embedded.mobileprovision")).ok());
        profile.map_or("production", |p| super::profile_environment(&p))
    }

    pub fn status() -> PushStatus {
        PushStatus { supported: true, permission: permission() }
    }

    pub fn token(app: &AppHandle, may_ask: bool) -> Result<PushToken, String> {
        let granted = if may_ask { ask() } else { permission() == "granted" };
        if !granted {
            return Err("push_denied".into());
        }
        *TOKEN.lock().map_err(|_| "poisoned")? = None;
        app.run_on_main_thread(|| unsafe {
            let app: Retained<AnyObject> = msg_send![class!(UIApplication), sharedApplication];
            let _: () = msg_send![&*app, registerForRemoteNotifications];
        })
        .map_err(|e| e.to_string())?;
        let waiting = TOKEN.lock().map_err(|_| "poisoned")?;
        let (answer, _) = ANSWERED.wait_timeout_while(waiting, TOKEN_WAIT, |t| t.is_none()).map_err(|_| "poisoned")?;
        let token = answer.clone().unwrap_or_else(|| Err("push_failed".into()))?;
        Ok(PushToken { token_sha256: hex::encode(Sha256::digest(token.as_bytes())), token, platform: "ios", environment: environment() })
    }

    pub fn stop(app: &AppHandle) {
        let _ = app.run_on_main_thread(|| unsafe {
            let app: Retained<AnyObject> = msg_send![class!(UIApplication), sharedApplication];
            let _: () = msg_send![&*app, unregisterForRemoteNotifications];
            let _: () = msg_send![&*center(), removeAllDeliveredNotifications];
        });
    }

    pub fn take_opened() -> Option<&'static str> {
        OPENED.lock().ok()?.take()
    }
}

#[cfg(not(target_os = "ios"))]
mod imp {
    use super::{PushStatus, PushToken};
    use tauri::AppHandle;

    pub fn prepare() {}
    pub fn start(_app: AppHandle) {}
    pub fn status() -> PushStatus {
        PushStatus { supported: false, permission: "unknown" }
    }
    pub fn token(_app: &AppHandle, _may_ask: bool) -> Result<PushToken, String> {
        Err("push_unsupported".into())
    }
    pub fn stop(_app: &AppHandle) {}
    pub fn take_opened() -> Option<&'static str> {
        None
    }
}

pub use imp::{prepare, start, stop};

#[tauri::command]
pub async fn push_status() -> Result<PushStatus, String> {
    tauri::async_runtime::spawn_blocking(imp::status).await.map_err(|e| e.to_string())
}

/// The push token of this copy of the app. `ask`: shows the system's question when it was not
/// answered yet; without it, only an app that already has the permission gets a token.
#[tauri::command]
pub async fn push_token(app: tauri::AppHandle, ask: bool) -> Result<PushToken, String> {
    tauri::async_runtime::spawn_blocking(move || imp::token(&app, ask)).await.map_err(|e| e.to_string())?
}

/// No more notifications on this device, whatever the server still has: Apple then refuses the
/// token, and the server removes it.
#[tauri::command]
pub fn push_stop(app: tauri::AppHandle) {
    imp::stop(&app);
}

/// The event of the notification that was tapped, once.
#[tauri::command]
pub fn push_opened() -> Option<&'static str> {
    imp::take_opened()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_events_open_a_page() {
        assert_eq!(known_event("report"), Some("report"));
        assert_eq!(known_event("admin_login"), Some("admin_login"));
        for other in ["", "Report", "report ", "/v1/admin/x"] {
            assert_eq!(known_event(other), None, "{other}");
        }
    }

    #[test]
    fn the_environment_comes_from_the_profile() {
        let profile = |value: &str| {
            let mut p = b"0\x82\x01\xff\x00".to_vec();
            p.extend(format!("<plist><dict>\n<key>aps-environment</key>\n\t<string>{value}</string>\n<key>x</key><string>development</string></dict></plist>").bytes());
            p.extend([0xff, 0xfe, 0x00]);
            p
        };
        assert_eq!(profile_environment(&profile("development")), "sandbox");
        assert_eq!(profile_environment(&profile("production")), "production");
        assert_eq!(profile_environment(b"<key>other</key><string>development</string>"), "production");
        assert_eq!(profile_environment(b""), "production");
    }
}
