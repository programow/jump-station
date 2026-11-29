// Carbon permits two apps to register the same nonexclusive hotkey. Probe with
// kEventHotKeyExclusive before handing the binding to the global shortcut plugin.
use std::ffi::c_void;
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};

#[repr(C)]
struct HotKeyId {
    signature: u32,
    id: u32,
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn GetApplicationEventTarget() -> *mut c_void;
    fn RegisterEventHotKey(
        key: u32,
        modifiers: u32,
        id: HotKeyId,
        target: *mut c_void,
        options: u32,
        handle: *mut *mut c_void,
    ) -> i32;
    fn UnregisterEventHotKey(handle: *mut c_void) -> i32;
}

// Physical key locations from the macOS Events.h virtual key table. The DOM
// recorder supplies physical codes so this also works with non-US key layouts.
fn virtual_key(code: Code) -> Option<u32> {
    const ROWS: [&str; 8] = [
        "KeyA KeyS KeyD KeyF KeyH KeyG KeyZ KeyX KeyC KeyV IntlBackslash KeyB KeyQ KeyW KeyE KeyR",
        "KeyY KeyT Digit1 Digit2 Digit3 Digit4 Digit6 Digit5 Equal Digit9 Digit7 Minus Digit8 Digit0 BracketRight KeyO",
        "KeyU BracketLeft KeyI KeyP Enter KeyL KeyJ Quote KeyK Semicolon Backslash Comma Slash KeyN KeyM Period",
        "Tab Space Backquote Backspace - Escape - - - CapsLock - - - - - -",
        "F17 NumpadDecimal - NumpadMultiply - NumpadAdd - NumLock - - - NumpadDivide NumpadEnter - NumpadSubtract F18",
        "F19 NumpadEqual Numpad0 Numpad1 Numpad2 Numpad3 Numpad4 Numpad5 Numpad6 Numpad7 F20 Numpad8 Numpad9 IntlYen IntlRo NumpadComma",
        "F5 F6 F7 F3 F8 F9 Lang2 F11 Lang1 F13 F16 F14 - F10 - F12",
        "- F15 Insert Home PageUp Delete F4 End F2 PageDown F1 ArrowLeft ArrowRight ArrowDown ArrowUp -",
    ];
    let name = code.to_string();
    ROWS.iter()
        .flat_map(|row| row.split_whitespace())
        .position(|key| key == name)
        .map(|key| key as u32)
}

pub fn check(shortcut: Shortcut) -> Result<(), String> {
    let Some(key) = virtual_key(shortcut.key) else {
        return Ok(());
    };
    let mut modifiers = 0;
    for (flags, mask) in [
        (Modifiers::META | Modifiers::SUPER, 1 << 8),
        (Modifiers::SHIFT, 1 << 9),
        (Modifiers::ALT, 1 << 11),
        (Modifiers::CONTROL, 1 << 12),
    ] {
        if shortcut.mods.intersects(flags) {
            modifiers |= mask;
        }
    }
    let mut handle = std::ptr::null_mut();
    // The probe has no event handler and is released before the real registration.
    let status = unsafe {
        RegisterEventHotKey(
            key,
            modifiers,
            HotKeyId {
                signature: u32::from_be_bytes(*b"JmSt"),
                id: 0,
            },
            GetApplicationEventTarget(),
            1,
            &mut handle,
        )
    };
    if status != 0 {
        return Err("This shortcut is already in use. Record another combination or free it in the app using it and retry.".into());
    }
    unsafe {
        UnregisterEventHotKey(handle);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn maps_physical_shortcuts_on_mac_keyboards() {
        for (code, key) in [
            (Code::KeyX, 7),
            (Code::KeyJ, 38),
            (Code::Space, 49),
            (Code::F1, 122),
            (Code::ArrowRight, 124),
        ] {
            assert_eq!(virtual_key(code), Some(key));
        }
        assert_eq!(virtual_key(Code::MediaPlayPause), None);
    }
}
