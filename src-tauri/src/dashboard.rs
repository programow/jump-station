use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, WebviewWindow};

// Windows and Linux dashboards are ordinary activating windows. When they
// lose focus, check the native application owning focus (including dialogs).
#[cfg(windows)]
pub fn on_focus_lost<R: Runtime>(window: &WebviewWindow<R>) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId,
    };
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut pid) };
    if pid != 0 && pid != std::process::id() && window.is_visible().unwrap_or(false) {
        super::hide_overlay(window);
    }
}

#[cfg(target_os = "linux")]
pub fn on_focus_lost<R: Runtime>(window: &WebviewWindow<R>) {
    use gtk::prelude::*;
    let window = window.clone();
    // Wait for GTK to finish transferring focus to a potential sibling or dialog.
    gtk::glib::idle_add_once(move || {
        let own_window_active = gtk::Window::list_toplevels().iter().any(|widget| {
            widget
                .downcast_ref::<gtk::Window>()
                .is_some_and(|w| w.is_active())
        });
        if !own_window_active && window.is_visible().unwrap_or(false) {
            super::hide_overlay(&window);
        }
    });
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
struct Saved {
    monitor: Option<String>,
    origin: [i32; 2],
    // Logical pixels from the work area's top left also survive a DPI change.
    offset: [f64; 2],
}

pub struct Placement {
    path: PathBuf,
    saved: Mutex<Option<Saved>>,
    drag_position: Mutex<Option<PhysicalPosition<i32>>>,
}

impl Placement {
    pub fn load(dir: PathBuf) -> Self {
        let path = dir.join("dashboard-position.json");
        Self {
            saved: Mutex::new(read(&path)),
            path,
            drag_position: Mutex::default(),
        }
    }
}

fn read(path: &Path) -> Option<Saved> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn save(path: &Path, value: &Saved) -> io::Result<()> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(dir)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut temp, value)?;
    temp.flush()?;
    temp.persist(path)?;
    Ok(())
}

#[tauri::command]
pub fn start_dashboard_drag<R: Runtime>(window: WebviewWindow<R>) -> Result<(), String> {
    if window.label() != "dashboard" {
        return Err("Only the dashboard supports dragging from this header.".into());
    }
    let placement = window.state::<Placement>();
    let start = window.outer_position().map_err(|e| e.to_string())?;
    *placement.drag_position.lock().unwrap() = Some(start);
    window.start_dragging().map_err(|e| {
        *placement.drag_position.lock().unwrap() = None;
        e.to_string()
    })
}

pub fn moved<R: Runtime>(window: &WebviewWindow<R>, point: PhysicalPosition<i32>) {
    let placement = window.state::<Placement>();
    {
        let mut drag = placement.drag_position.lock().unwrap();
        if drag.is_none() || *drag == Some(point) {
            return;
        }
        *drag = Some(point);
    }
    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let origin = monitor.work_area().position;
    let scale = monitor.scale_factor();
    let saved = Saved {
        monitor: monitor.name().cloned(),
        origin: (*monitor.position()).into(),
        offset: [
            (f64::from(point.x) - f64::from(origin.x)) / scale,
            (f64::from(point.y) - f64::from(origin.y)) / scale,
        ],
    };
    *placement.saved.lock().unwrap() = Some(saved.clone());
    if let Err(e) = save(&placement.path, &saved) {
        eprintln!("Could not save the dashboard position: {e}");
    }
}

fn axis(origin: i32, extent: u32, size: u32, scale: f64, offset: Option<f64>) -> i32 {
    let available = extent.saturating_sub(size);
    let relative = offset.map_or(available / 2, |v| {
        (v * scale).round().clamp(0., f64::from(available)) as u32
    });
    (i64::from(origin) + i64::from(relative)).clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
}

fn saved_monitor<'a>(monitors: &'a [Monitor], saved: &Saved) -> Option<&'a Monitor> {
    let mut candidates = monitors
        .iter()
        .filter(|m| m.name() == saved.monitor.as_ref());
    candidates
        .clone()
        .find(|m| [m.position().x, m.position().y] == saved.origin)
        .or_else(|| saved.monitor.as_ref().and_then(|_| candidates.next()))
}

fn fitted_size(area: PhysicalSize<u32>, scale: f64) -> PhysicalSize<u32> {
    let margin = super::logical_to_physical(32, scale);
    let fit = |logical, available: u32| {
        super::logical_to_physical(logical, scale).min(available.saturating_sub(margin).max(1))
    };
    PhysicalSize::new(fit(1280, area.width), fit(840, area.height))
}

pub fn position<R: Runtime>(window: &WebviewWindow<R>) {
    let placement = window.state::<Placement>();
    // Geometry applied by Jump Station must never become the user's preference.
    *placement.drag_position.lock().unwrap() = None;
    let saved = placement.saved.lock().unwrap().clone();
    let monitors = window.available_monitors().unwrap_or_default();
    let previous = saved.as_ref().and_then(|s| saved_monitor(&monitors, s));
    let offset = previous.and(saved.as_ref()).map(|s| s.offset);
    let monitor = previous
        .cloned()
        .or_else(|| {
            window
                .cursor_position()
                .ok()
                .and_then(|p| window.monitor_from_point(p.x, p.y).ok().flatten())
        })
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let size = fitted_size(area.size, scale);
    let point = PhysicalPosition::new(
        axis(
            area.position.x,
            area.size.width,
            size.width,
            scale,
            offset.map(|o| o[0]),
        ),
        axis(
            area.position.y,
            area.size.height,
            size.height,
            scale,
            offset.map(|o| o[1]),
        ),
    );
    // AppKit interprets global geometry in points using the window's current display scale.
    #[cfg(target_os = "macos")]
    let (point, size) = (
        point.to_logical::<f64>(scale),
        size.to_logical::<f64>(scale),
    );
    let _ = window.set_size(size);
    let _ = window.set_position(point);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fits_the_larger_dashboard_to_desktop_and_laptop_work_areas() {
        assert_eq!(
            fitted_size(PhysicalSize::new(1920, 1080), 1.),
            PhysicalSize::new(1280, 840)
        );
        assert_eq!(
            fitted_size(PhysicalSize::new(2560, 1440), 2.),
            PhysicalSize::new(2496, 1376)
        );
    }

    #[test]
    fn centers_initially_and_restores_logical_offsets_inside_work_area() {
        let saved = Saved {
            monitor: Some("External".into()),
            origin: [0, 0],
            offset: [150.0, 310.0],
        };
        assert_eq!(axis(-1920, 1920, 1024, 1., None), -1472);
        assert_eq!(axis(-1920, 1920, 1024, 1., Some(saved.offset[0])), -1770);
        assert_eq!(axis(46, 1400, 1200, 2., Some(saved.offset[1])), 246);
        assert_eq!(axis(-1920, 1900, 1024, 1., Some(-300.)), -1920);
    }

    #[test]
    fn moved_position_survives_relaunch_and_bad_settings_fall_back() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("position.json");
        assert!(read(&file).is_none());
        let saved = Saved {
            monitor: Some("External".into()),
            origin: [-1920, 0],
            offset: [310.5, 20.5],
        };
        save(&file, &saved).unwrap();
        assert_eq!(read(&file), Some(saved));
        std::fs::write(&file, b"{").unwrap();
        assert!(read(&file).is_none());
    }
}
