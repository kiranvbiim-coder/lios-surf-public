//! Notices of the computer (F06). What is said and when is the window's (src/notices.ts); here they are only handed to the system.
//! macOS: the system's notification centre, which asks the person itself the first time and can take a notice back. Elsewhere, and wherever it
//! cannot be used, the answer says so and the sign on the icon stays the only one. Nothing here may end the program.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum NoticeState {
    Ok,
    Unasked,
    Refused,
    /// The system will not take notices from this copy of the program at all (how it is signed), whatever the person says.
    Cannot,
    /// This system, or a program that is not inside an app bundle: there are none.
    None,
}

#[tauri::command]
pub async fn notice_show(key: String, text: String) -> NoticeState {
    system::show(key, text).await
}

#[tauri::command]
pub async fn notice_state() -> NoticeState {
    system::state().await
}

#[tauri::command]
pub fn notice_clear(keys: Vec<String>) {
    system::clear(&keys);
}

/// Hears a click on a notice. Once, at the start.
pub fn listen(app: &tauri::AppHandle) {
    system::listen(app);
}

#[cfg(not(target_os = "macos"))]
mod system {
    use super::NoticeState;

    pub async fn show(_key: String, _text: String) -> NoticeState {
        NoticeState::None
    }
    pub async fn state() -> NoticeState {
        NoticeState::None
    }
    pub fn clear(_keys: &[String]) {}
    pub fn listen(_app: &tauri::AppHandle) {}
}

#[cfg(target_os = "macos")]
mod system {
    use super::NoticeState;
    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, ProtocolObject};
    use objc2::{DefinedClass, MainThreadOnly, define_class, msg_send};
    use objc2_foundation::{MainThreadMarker, NSArray, NSBundle, NSError, NSObject, NSObjectProtocol, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotificationRequest, UNNotificationResponse,
        UNNotificationSettings, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::Emitter;

    /// The system answered with an error, which is not the person saying no: said as "cannot" until a notice goes through.
    static FAILED: AtomicBool = AtomicBool::new(false);

    /// The centre throws, and the program ends, when the program is not an app bundle (a development build, a test).
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        let bundle = NSBundle::mainBundle();
        let app = bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app");
        app.then(UNUserNotificationCenter::currentNotificationCenter)
    }

    fn settings(center: &UNUserNotificationCenter) -> NoticeState {
        let (tell, heard) = mpsc::channel();
        let done = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: the system hands over a live settings object for the length of this call.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let _ = tell.send(status); // ignored: nobody waits any more
        });
        center.getNotificationSettingsWithCompletionHandler(&done);
        match heard.recv_timeout(Duration::from_secs(5)) {
            Ok(UNAuthorizationStatus::Denied) => NoticeState::Refused,
            Ok(_) if FAILED.load(Ordering::Relaxed) => NoticeState::Cannot,
            Ok(UNAuthorizationStatus::NotDetermined) => NoticeState::Unasked,
            Err(_) => NoticeState::Cannot,
            Ok(_) => NoticeState::Ok,
        }
    }

    /// The same key again takes the older notice's place.
    fn add(center: &UNUserNotificationCenter, key: &str, text: &str) {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str("LiOS"));
        content.setBody(&NSString::from_str(text));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(key), &content, None);
        let done = RcBlock::new(|error: *mut NSError| FAILED.store(!error.is_null(), Ordering::Relaxed));
        center.addNotificationRequest_withCompletionHandler(&request, Some(&done));
    }

    pub async fn show(key: String, text: String) -> NoticeState {
        tauri::async_runtime::spawn_blocking(move || {
            let Some(center) = center() else { return NoticeState::None };
            let state = settings(&center);
            match state {
                NoticeState::Ok => add(&center, &key, &text),
                NoticeState::Unasked => {
                    // Asked the first time there is something to say; a yes shows it at once.
                    let done = RcBlock::new(move |granted: Bool, error: *mut NSError| {
                        FAILED.store(!error.is_null(), Ordering::Relaxed);
                        if granted.as_bool() && error.is_null() && let Some(center) = self::center() {
                            add(&center, &key, &text);
                        }
                    });
                    center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &done);
                }
                _ => {}
            }
            state
        })
        .await
        .unwrap_or(NoticeState::Cannot)
    }

    pub async fn state() -> NoticeState {
        tauri::async_runtime::spawn_blocking(|| center().map_or(NoticeState::None, |center| settings(&center))).await.unwrap_or(NoticeState::Cannot)
    }

    pub fn clear(keys: &[String]) {
        let Some(center) = center() else { return };
        let keys: Vec<Retained<NSString>> = keys.iter().map(|k| NSString::from_str(k)).collect();
        let keys = NSArray::from_retained_slice(&keys);
        center.removePendingNotificationRequestsWithIdentifiers(&keys);
        center.removeDeliveredNotificationsWithIdentifiers(&keys);
    }

    struct Ivars {
        app: tauri::AppHandle,
    }

    define_class!(
        // SAFETY: NSObject asks nothing of a subclass, and this one has no Drop.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Ivars]
        struct Clicks;

        // SAFETY: NSObjectProtocol has no rules of its own.
        unsafe impl NSObjectProtocol for Clicks {}

        // SAFETY: the method has the protocol's signature, and the completion handler is always called.
        unsafe impl UNUserNotificationCenterDelegate for Clicks {
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn clicked(&self, _center: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
                let key = response.notification().request().identifier().to_string();
                let app = self.ivars().app.clone();
                let on_main = app.clone();
                // The centre may call from a thread of its own; the window is opened on the main one.
                let _ = app.run_on_main_thread(move || { // ignored: an app that is closing has no window to open
                    crate::background::open(&on_main);
                    let _ = on_main.emit_to("main", "lios-notice", key); // ignored: without a window there is nothing to show
                });
                done.call(());
            }
        }
    );

    pub fn listen(app: &tauri::AppHandle) {
        let (Some(center), Some(main)) = (center(), MainThreadMarker::new()) else { return };
        let clicks = Clicks::alloc(main).set_ivars(Ivars { app: app.clone() });
        // SAFETY: init of NSObject on a freshly allocated object with its ivars set.
        let clicks: Retained<Clicks> = unsafe { msg_send![super(clicks), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*clicks)));
        // The centre keeps no hold of its delegate; it lives as long as the program.
        std::mem::forget(clicks);
    }
}
