use serde::Serialize;

#[derive(Serialize)]
pub struct BluetoothDevice {
    address: String,
    name: String,
    connected: bool,
    kind: &'static str,
}

#[derive(Serialize)]
pub struct BluetoothSnapshot {
    powered: bool,
    devices: Vec<BluetoothDevice>,
}

#[cfg(any(target_os = "macos", test))]
fn change_connection(
    connected: bool,
    is_connected: impl Fn() -> bool,
    request: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if is_connected() == connected {
        return Ok(());
    }
    let result = request();
    if is_connected() == connected {
        return Ok(());
    }
    result?;
    Err("macOS could not confirm the device’s new connection state.".into())
}

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2_core_bluetooth::{CBCentralManager, CBManager, CBManagerAuthorization};
    use objc2_foundation::{NSDate, NSRunLoop};
    use objc2_io_bluetooth::{
        kBluetoothDeviceClassMajorAudio as AUDIO, kBluetoothDeviceClassMajorComputer as COMPUTER,
        kBluetoothDeviceClassMajorPeripheral as PERIPHERAL,
        kBluetoothDeviceClassMajorPhone as PHONE, BluetoothHCIPowerState, IOBluetoothDevice,
        IOBluetoothHostController,
    };
    use std::{
        sync::Mutex,
        thread,
        time::{Duration, Instant},
    };

    fn authorization() -> CBManagerAuthorization {
        if objc2::available!(macos = 10.15) {
            unsafe { CBManager::authorization_class() }
        } else {
            CBManagerAuthorization::AllowedAlways
        }
    }

    fn check_access() -> Result<(), String> {
        let mut permission = authorization();
        if permission == CBManagerAuthorization::NotDetermined {
            // Initializing CoreBluetooth on first use shows the system permission prompt.
            // The UI thread remains available for the prompt and its response.
            let _manager = unsafe { CBCentralManager::new() };
            let deadline = Instant::now() + Duration::from_secs(45);
            while permission == CBManagerAuthorization::NotDetermined && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(200));
                permission = authorization();
            }
        }
        match permission {
            CBManagerAuthorization::AllowedAlways => Ok(()),
            CBManagerAuthorization::Denied => Err("Allow Jump Station to use Bluetooth in System Settings → Privacy & Security → Bluetooth.".into()),
            CBManagerAuthorization::Restricted => Err("Bluetooth access for Jump Station is restricted by this Mac’s privacy settings.".into()),
            _ => Err("Approve the macOS Bluetooth permission prompt, then refresh.".into()),
        }
    }

    fn powered() -> Result<bool, String> {
        check_access()?;
        let state =
            unsafe { IOBluetoothHostController::defaultController().map(|host| host.powerState()) };
        match state {
            Some(BluetoothHCIPowerState::ON) => Ok(true),
            Some(BluetoothHCIPowerState::OFF) => Ok(false),
            _ => Err("This Mac’s Bluetooth controller is unavailable. Check Bluetooth in System Settings.".into()),
        }
    }

    fn paired_devices() -> Vec<Retained<IOBluetoothDevice>> {
        let Some(devices) = (unsafe { IOBluetoothDevice::pairedDevices() }) else {
            return Vec::new();
        };
        (0..devices.count())
            .filter_map(|i| devices.objectAtIndex(i).downcast().ok())
            .collect()
    }

    pub fn snapshot() -> Result<BluetoothSnapshot, String> {
        autoreleasepool(|_| {
            let powered = powered()?;
            let devices = if powered {
                paired_devices()
                    .into_iter()
                    .filter_map(|device| unsafe {
                        let address = device.addressString()?.to_string();
                        let name = device
                            .nameOrAddress()
                            .map(|name| name.to_string())
                            .unwrap_or_else(|| address.clone());
                        let kind = match device.deviceClassMajor() {
                            AUDIO => "audio",
                            COMPUTER => "computer",
                            PERIPHERAL => "peripheral",
                            PHONE => "phone",
                            _ => "other",
                        };
                        Some(BluetoothDevice {
                            address,
                            name,
                            connected: device.isConnected(),
                            kind,
                        })
                    })
                    .collect()
            } else {
                Vec::new()
            };
            Ok(BluetoothSnapshot { powered, devices })
        })
    }

    pub fn set_connected(address: &str, connected: bool) -> Result<(), String> {
        // Serialize connection changes, including the state checks.
        static CHANGE: Mutex<()> = Mutex::new(());
        let _guard = CHANGE
            .lock()
            .map_err(|_| "Bluetooth controls are unavailable.")?;
        autoreleasepool(|_| {
            if !powered()? {
                return Err("Turn on Bluetooth in System Settings, then try again.".into());
            }
            let device = paired_devices()
                .into_iter()
                .find(|device| unsafe {
                    device
                        .addressString()
                        .is_some_and(|id| id.to_string().eq_ignore_ascii_case(address))
                })
                .ok_or("This device is no longer paired with this Mac.")?;
            // Apple's synchronous methods wait for the baseband request. A disconnect
            // notification can arrive just after closeConnection returns.
            change_connection(
                connected,
                || unsafe { device.isConnected() },
                || unsafe {
                    let status = if connected {
                        device.openConnection()
                    } else {
                        device.closeConnection()
                    };
                    if status != 0 {
                        let action = if connected { "connect" } else { "disconnect" };
                        return Err(format!("Could not {action} the device (macOS error {status:#x}). Check the device in Bluetooth Settings."));
                    }
                    let deadline = Instant::now() + Duration::from_secs(3);
                    while device.isConnected() != connected && Instant::now() < deadline {
                        NSRunLoop::currentRunLoop()
                            .runUntilDate(&NSDate::dateWithTimeIntervalSinceNow(0.05));
                        thread::sleep(Duration::from_millis(50));
                    }
                    Ok(())
                },
            )
        })
    }

    pub fn open_settings() -> Result<(), String> {
        let url = match authorization() {
            CBManagerAuthorization::Denied | CBManagerAuthorization::Restricted => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth"
            }
            _ if objc2::available!(macos = 13.0) => {
                "x-apple.systempreferences:com.apple.BluetoothSettings"
            }
            _ => "x-apple.systempreferences:com.apple.preference.bluetooth",
        };
        crate::opener::open_external(url)
    }
}

#[cfg(not(target_os = "macos"))]
const UNSUPPORTED: &str = "Jump Station’s Bluetooth controls are available on macOS.";

#[tauri::command]
pub async fn list_bluetooth_devices() -> Result<BluetoothSnapshot, String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(macos::snapshot)
        .await
        .map_err(|err| err.to_string())?;
    #[cfg(not(target_os = "macos"))]
    Err(UNSUPPORTED.into())
}

#[tauri::command]
pub async fn set_bluetooth_device_connected(
    address: String,
    connected: bool,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || macos::set_connected(&address, connected))
        .await
        .map_err(|err| err.to_string())?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (address, connected);
        Err(UNSUPPORTED.into())
    }
}

#[tauri::command]
pub fn open_bluetooth_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return macos::open_settings();
    #[cfg(not(target_os = "macos"))]
    Err(UNSUPPORTED.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn repeated_requests_do_not_toggle_a_device() {
        for connected in [true, false] {
            assert!(change_connection(
                connected,
                || connected,
                || panic!("already in the requested state")
            )
            .is_ok());
        }
    }

    #[test]
    fn verifies_the_final_state_even_when_another_app_completed_the_request() {
        let state = Cell::new(false);
        assert!(change_connection(
            true,
            || state.get(),
            || {
                state.set(true);
                Err("connection already exists".into())
            }
        )
        .is_ok());
        assert!(change_connection(
            false,
            || state.get(),
            || {
                state.set(false);
                Ok(())
            }
        )
        .is_ok());
    }

    #[test]
    fn reports_failed_or_unconfirmed_changes() {
        assert_eq!(
            change_connection(true, || false, || Err("device unavailable".into())).unwrap_err(),
            "device unavailable"
        );
        assert!(change_connection(false, || true, || Ok(())).is_err());
    }
}
