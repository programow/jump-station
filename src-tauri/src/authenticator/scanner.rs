// macOS owns the permission prompt, preview and capture session. Only decoded
// QR payloads cross this boundary; frames never enter the webview or filesystem.
use std::ffi::{c_char, c_void, CStr};
use tokio::sync::oneshot;

type Scan = Result<Option<Vec<String>>, String>;
type Callback = extern "C" fn(*mut c_void, *const c_char, *const c_char);

extern "C" {
    fn js_scan_camera(parent: *mut c_void, callback: Callback, context: *mut c_void);
    fn js_cancel_camera();
    fn js_camera_permission_pending() -> bool;
    fn js_read_qr_image(bytes: *const u8, len: usize, callback: Callback, context: *mut c_void);
}

fn result(json: *const c_char, error: *const c_char) -> Scan {
    // Native strings are NUL-terminated and borrowed for this callback only.
    if !error.is_null() {
        return Err(unsafe { CStr::from_ptr(error) }
            .to_string_lossy()
            .into_owned());
    }
    if json.is_null() {
        return Ok(None);
    }
    serde_json::from_slice(unsafe { CStr::from_ptr(json) }.to_bytes())
        .map(Some)
        .map_err(|_| "Could not read the QR code.".into())
}

pub fn image_codes(bytes: &[u8]) -> Option<Vec<Vec<u8>>> {
    extern "C" fn decoded(context: *mut c_void, json: *const c_char, error: *const c_char) {
        // js_read_qr_image calls back synchronously while the slot is live.
        unsafe { *context.cast::<Scan>() = result(json, error) };
    }
    let mut scan: Scan = Ok(None);
    unsafe {
        js_read_qr_image(
            bytes.as_ptr(),
            bytes.len(),
            decoded,
            (&mut scan as *mut Scan).cast(),
        )
    };
    Some(scan.ok()??.into_iter().map(String::into_bytes).collect())
}

pub fn permission_pending(_main: objc2::MainThreadMarker) -> bool {
    unsafe { js_camera_permission_pending() }
}

pub fn cancel() {
    unsafe { js_cancel_camera() }
}

pub async fn capture(window: &tauri::WebviewWindow) -> Scan {
    extern "C" fn finished(context: *mut c_void, json: *const c_char, error: *const c_char) {
        // Each native scan completes exactly once, including cancellation and denial.
        let sender = unsafe { Box::from_raw(context.cast::<oneshot::Sender<Scan>>()) };
        let _ = sender.send(result(json, error));
    }
    let (sender, receiver) = oneshot::channel();
    window
        .with_webview(move |view| unsafe {
            js_scan_camera(
                view.ns_window().cast(),
                finished,
                Box::into_raw(Box::new(sender)).cast(),
            );
        })
        .map_err(|_| "Could not open the camera scanner.".to_string())?;
    receiver
        .await
        .map_err(|_| "Camera scan interrupted.".to_string())?
}
