//! Microphone access. The engine records through the computer's microphone, and macOS only lets the app (and what it starts)
//! listen after the person has said yes, so the app asks first and reports the answer.

use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    /// Allowed (or this system has no per-app microphone permission).
    Granted,
    /// The person said no, or it is blocked by a restriction: it can only be changed in System Settings.
    Denied,
}

#[cfg(target_os = "macos")]
mod mac {
    use super::Access;
    use block2::RcBlock;
    use objc2::{
        class, msg_send,
        runtime::{AnyObject, Bool},
    };
    use objc2_foundation::NSString;
    use std::sync::mpsc;
    use std::time::Duration;

    #[link(name = "AVFoundation", kind = "framework")]
    unsafe extern "C" {}

    pub fn request() -> Access {
        // AVMediaTypeAudio is the string "soun". Status: 0 not asked yet, 1 restricted, 2 denied, 3 allowed.
        let media = NSString::from_str("soun");
        let status: isize =
            unsafe { msg_send![class!(AVCaptureDevice), authorizationStatusForMediaType: &*media] };
        match status {
            3 => return Access::Granted,
            1 | 2 => return Access::Denied,
            _ => {}
        }
        let (tx, rx) = mpsc::channel();
        let handler = RcBlock::new(move |granted: Bool| {
            let _ = tx.send(granted.as_bool()); // ignored: nobody waits for the answer any more
        });
        let _: () = unsafe {
            msg_send![class!(AVCaptureDevice), requestAccessForMediaType: &*media, completionHandler: &*handler]
        };
        match rx.recv_timeout(Duration::from_secs(180)) {
            Ok(true) => Access::Granted,
            _ => Access::Denied,
        }
    }

    #[allow(dead_code)]
    fn _unused(_: *mut AnyObject) {}
}

/// Asks for microphone access (showing the system's question the first time) and says what the answer is.
pub fn request() -> Access {
    #[cfg(target_os = "macos")]
    {
        mac::request()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Access::Granted
    }
}
