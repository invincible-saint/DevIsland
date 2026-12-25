#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod services;
mod win32;

use serde::Deserialize;
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    Emitter, Listener, Manager,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Deserialize)]
struct PillBoundsPayload {
    width: u32,
    height: u32,
}

fn setup_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let toggle_item = MenuItem::with_id(app, "toggle", "Toggle Island (Alt+Space)", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;

    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart_item = CheckMenuItem::with_id(
        app,
        "autostart",
        "Launch at Startup",
        true,
        autostart_enabled,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit DevIsland", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_item,
            &settings_item,
            &autostart_item,
            &separator,
            &quit_item,
        ],
    )?;

    let autostart_handle = autostart_item.clone();
    let tray_icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

    TrayIconBuilder::with_id("devisland-tray")
        .icon(tray_icon)
        .tooltip("DevIsland")
        .menu(&menu)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "toggle" => {
                win32::window::capture_previous_foreground();
                let _ = app.emit("island://toggle-hotkey", ());
            }
            "settings" => {
                win32::window::capture_previous_foreground();
                let _ = app.emit("island://open-settings", ());
            }
            "autostart" => {
                let manager = app.autolaunch();
                let currently_enabled = manager.is_enabled().unwrap_or(false);
                let result = if currently_enabled {
                    manager.disable()
                } else {
                    manager.enable()
                };
                if result.is_ok() {
                    let _ = autostart_handle.set_checked(!currently_enabled);
                }
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}

fn main() {
    let toggle_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &toggle_shortcut && event.state() == ShortcutState::Pressed {
                        win32::window::capture_previous_foreground();
                        let _ = app.emit("island://toggle-hotkey", ());
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let main_window = app
                .get_webview_window("main")
                .ok_or("Main window not found")?;

            let raw_hwnd = main_window.hwnd()?.0 as isize;
            win32::window::apply_island_window_styles(raw_hwnd)?;
            win32::window::position_and_resize_island(raw_hwnd, 540.0, 370.0)?;

            app.global_shortcut().register(toggle_shortcut)?;
            setup_tray(app)?;

            app.listen("island://pill-bounds", |event| {
                if let Ok(bounds) = serde_json::from_str::<PillBoundsPayload>(event.payload()) {
                    win32::window::update_pill_bounds(bounds.width, bounds.height);
                }
            });

            win32::window::spawn_cursor_hit_tester(app.handle().clone());
            win32::fullscreen::spawn_fullscreen_watcher(app.handle().clone());
            services::clipboard::spawn_clipboard_watcher(app.handle().clone());
            services::telemetry::spawn_telemetry_watcher(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_click_through,
            commands::resize_island,
            commands::focus_island,
            commands::hide_island,
            commands::get_active_ports,
            commands::kill_process,
            commands::open_localhost_url,
            commands::get_clipboard_text,
            commands::set_clipboard_text,
            commands::pick_screen_color,
            commands::pick_color_on_click,
            commands::convert_image,
            commands::read_dropped_text_file,
            commands::set_keep_awake,
            commands::get_hosts_entries,
            commands::save_hosts_entries,
        ])
        .build(tauri::generate_context!())
        .expect("error while building DevIsland")
        .run(|_app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                win32::power::reset_keep_awake();
            }
        });
}
