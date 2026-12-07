mod authenticator;
mod bluetooth;
mod calendar;
mod dashboard;
mod github;
mod music;
mod opener;
#[cfg(target_os = "macos")]
mod overlay_panel;
#[cfg(target_os = "macos")]
mod shortcut_conflict;

use std::{str::FromStr, sync::Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

fn logical_to_physical(logical: u32, scale: f64) -> u32 {
    (f64::from(logical) * scale).round() as u32
}
fn hide_overlay<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    authenticator::scanner::cancel();
    if window.hide().is_ok() {
        #[cfg(target_os = "macos")]
        if let Err(error) = window
            .app_handle()
            .set_activation_policy(tauri::ActivationPolicy::Accessory)
        {
            eprintln!("Could not hide Jump Station from the Dock: {error}");
        }
        let _ = window.emit_to("dashboard", "jump-station:visible", false);
    }
}
fn show<R: Runtime>(window: &WebviewWindow<R>) {
    dashboard::position(window);
    #[cfg(target_os = "macos")]
    {
        if let Err(error) = window
            .app_handle()
            .set_activation_policy(tauri::ActivationPolicy::Regular)
        {
            eprintln!("Could not show Jump Station in the Dock: {error}");
        }
        let _ = overlay_panel::show_focused(window);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = window.emit_to("dashboard", "jump-station:visible", true);
}

#[derive(Default)]
struct Binding(Mutex<Option<Shortcut>>);
#[tauri::command]
fn set_shortcut(
    app: AppHandle,
    combo: String,
    binding: tauri::State<Binding>,
) -> Result<(), String> {
    let next = Shortcut::from_str(&combo).map_err(|err| err.to_string())?;
    let mut current = binding.0.lock().map_err(|_| "Shortcut unavailable")?;
    if current.as_ref() == Some(&next) {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    shortcut_conflict::check(next)?;
    app.global_shortcut().register(next).map_err(|_| {
        "This shortcut is unavailable. Record another combination or free it in the app using it and retry.".to_owned()
    })?;
    if let Some(old) = current.replace(next) {
        let _ = app.global_shortcut().unregister(old);
    }
    Ok(())
}

#[tauri::command]
fn restart_app(app: AppHandle) {
    app.restart();
}

pub fn run() {
    let app = tauri::Builder::default()
        .manage(Binding::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    if let Some(window) = app.get_webview_window("dashboard") {
                        if window.is_visible().unwrap_or(false) {
                            hide_overlay(&window);
                        } else {
                            show(&window);
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            dashboard::start_dashboard_drag,
            set_shortcut,
            restart_app,
            opener::open_url,
            calendar::list_calendar_accounts,
            calendar::connect_calendar_account,
            calendar::disconnect_calendar_account,
            calendar::agenda::list_calendar_agenda,
            calendar::open_calendar_url,
            authenticator::authenticator_codes,
            authenticator::authenticator_import,
            authenticator::authenticator_scan_camera,
            authenticator::authenticator_rename,
            authenticator::authenticator_remove,
            authenticator::authenticator_move,
            authenticator::authenticator_advance,
            music::list_music_files,
            bluetooth::list_bluetooth_devices,
            bluetooth::set_bluetooth_device_connected,
            bluetooth::open_bluetooth_settings,
            github::github_status,
            github::install_github_cli,
            github::login_github,
            github::github_organizations,
            github::github_repositories,
            github::github_pull_requests,
            github::approve_github_pr,
        ])
        .setup(|app| {
            app.manage(dashboard::Placement::load(app.path().app_config_dir()?));
            let window = app
                .get_webview_window("dashboard")
                .ok_or("Overlay unavailable")?;
            #[cfg(target_os = "macos")]
            {
                overlay_panel::make_overlay_nonactivating(&window)?;
                overlay_panel::dismiss_dashboard_on_app_switch(window.clone());
                unsafe extern "C" {
                    fn jump_station_register_login_item();
                }
                // Called on the main thread after the app bundle has been initialized.
                unsafe { jump_station_register_login_item() };
            }
            let panel = window.clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::Moved(point) => dashboard::moved(&panel, *point),
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    hide_overlay(&panel);
                }
                #[cfg(any(target_os = "linux", windows))]
                tauri::WindowEvent::Focused(false) => dashboard::on_focus_lost(&panel),
                _ => {}
            });
            let open = MenuItem::with_id(app, "show", "Open Jump Station", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Jump Station", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let tray = TrayIconBuilder::with_id("jump-station")
                .tooltip("Jump Station")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("dashboard") {
                            show(&w);
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });
            #[cfg(target_os = "macos")]
            tray.icon(tauri::include_image!("./icons/tray.png"))
                .icon_as_template(true)
                .build(app)?;
            #[cfg(not(target_os = "macos"))]
            if let Some(icon) = app.default_window_icon() {
                tray.icon(icon.clone()).build(app)?;
            } else {
                tray.title("Jump Station").build(app)?;
            }
            show(&window);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Could not start Jump Station");
    app.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            if let Some(window) = _app.get_webview_window("dashboard") {
                show(&window);
            }
        }
    });
}
