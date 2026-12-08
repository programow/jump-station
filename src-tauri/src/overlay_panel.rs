//! Floating macOS panels that join the current Space and take keyboard focus when summoned.

#![cfg(target_os = "macos")]

use std::ptr::NonNull;

use block2::RcBlock;
use objc2::msg_send;
use objc2::runtime::AnyObject;
use objc2::{define_class, ClassType};
use objc2_app_kit::{NSPanel, NSWindowCollectionBehavior, NSWindowLevel, NSWindowStyleMask};
use objc2_app_kit::{
    NSRunningApplication, NSWorkspace, NSWorkspaceApplicationKey,
    NSWorkspaceDidActivateApplicationNotification,
};
use objc2_foundation::{NSNotification, NSOperationQueue};
use tauri::{Runtime, WebviewWindow};

const NS_FLOATING_WINDOW_LEVEL: NSWindowLevel = 3;

// A plain borderless NSPanel refuses keyboard focus even when WebKit has
// already focused an HTML input. The replacement class adds no instance data.
define_class!(
    #[unsafe(super(NSPanel))]
    #[name = "JumpStationOverlayPanel"]
    struct OverlayPanel;

    impl OverlayPanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key_window(&self) -> bool { true }
    }
);

/// Nonactivating panels can take keyboard input while a different app owns the
/// menu bar. Watch workspace activation so a switch between two external apps
/// is detected even when Jump Station itself never deactivates.
pub fn dismiss_dashboard_on_app_switch<R: Runtime>(dashboard: WebviewWindow<R>) {
    let block = RcBlock::new(move |note: NonNull<NSNotification>| {
        // The notification center supplies a live notification for the duration of the block.
        let Some(info) = (unsafe { note.as_ref() }).userInfo() else {
            return;
        };
        let Some(value) = info.objectForKey(unsafe { NSWorkspaceApplicationKey }) else {
            return;
        };
        let Some(app) = value.downcast_ref::<NSRunningApplication>() else {
            return;
        };
        if app.processIdentifier() != std::process::id() as i32
            && dashboard.is_visible().unwrap_or(false)
        {
            // macOS activates its permission UI like an external application.
            let main = objc2::MainThreadMarker::new().expect("observer runs on the main queue");
            if !crate::authenticator::scanner::permission_pending(main) {
                super::hide_overlay(&dashboard);
            }
        }
    });
    // The workspace center retains this block observer until process exit, matching
    // the lifetime of the dashboard (closing its window only hides it).
    unsafe {
        NSWorkspace::sharedWorkspace()
            .notificationCenter()
            .addObserverForName_object_queue_usingBlock(
                Some(NSWorkspaceDidActivateApplicationNotification),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &block,
            );
    }
}

pub fn show_focused<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    window.with_webview(|webview| unsafe {
        let panel: *mut NSPanel = webview.ns_window().cast();
        if let Some(panel) = panel.as_ref() {
            panel.orderFrontRegardless();
            panel.makeKeyAndOrderFront(None);
            let _: bool = msg_send![panel, makeFirstResponder: webview.inner().cast::<AnyObject>()];
        }
    })
}

pub fn make_overlay_nonactivating<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    let raw_ns_window = window.ns_window()?;
    if raw_ns_window.is_null() {
        return Ok(());
    }
    let any_obj: *mut AnyObject = raw_ns_window.cast();
    unsafe {
        let obj_ref: &AnyObject = &*any_obj;
        let _ = AnyObject::set_class(obj_ref, OverlayPanel::class());

        let current_mask: NSWindowStyleMask = msg_send![any_obj, styleMask];
        let new_mask = current_mask | NSWindowStyleMask::NonactivatingPanel;
        let _: () = msg_send![any_obj, setStyleMask: new_mask];

        let _: () = msg_send![any_obj, setLevel: NS_FLOATING_WINDOW_LEVEL];
        let _: () = msg_send![any_obj, setHidesOnDeactivate: false];

        let behavior = NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::FullScreenAuxiliary;
        let _: () = msg_send![any_obj, setCollectionBehavior: behavior];

        let _: () = msg_send![any_obj, setBecomesKeyOnlyIfNeeded: false];

        // Pin the panel to a clear background — after the class swap AppKit's
        // panel defaults can otherwise paint a dark rounded chrome.
        let _: () = msg_send![any_obj, setOpaque: false];
        let color_class = objc2::class!(NSColor);
        let clear_color: *mut AnyObject = msg_send![color_class, clearColor];
        let _: () = msg_send![any_obj, setBackgroundColor: clear_color];

        // Round the native window's backing layer to match the .overlay-app CSS
        // corner radius (12px). Otherwise the square window frame shows as a
        // hard-cornered outline/shadow around the rounded panel.
        let content_view: *mut AnyObject = msg_send![any_obj, contentView];
        if !content_view.is_null() {
            let _: () = msg_send![content_view, setWantsLayer: true];
            let layer: *mut AnyObject = msg_send![content_view, layer];
            if !layer.is_null() {
                let radius: f64 = 12.0;
                let _: () = msg_send![layer, setCornerRadius: radius];
                let _: () = msg_send![layer, setMasksToBounds: true];
            }
        }
    }
    Ok(())
}
