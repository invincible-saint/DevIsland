use tauri::WebviewWindow;

use crate::services::{clipboard, ports};
use crate::win32::{color_picker, window as win32_window};

fn main_hwnd(window: &WebviewWindow) -> Result<isize, String> {
    window
        .hwnd()
        .map(|h| h.0 as isize)
        .map_err(|e| format!("Failed to get window handle: {e}"))
}

#[tauri::command]
pub fn set_click_through(window: WebviewWindow, ignore: bool) -> Result<(), String> {
    let hwnd = main_hwnd(&window)?;
    win32_window::set_click_through(hwnd, ignore)
}

#[tauri::command]
pub fn resize_island(window: WebviewWindow, width: f64, height: f64) -> Result<(), String> {
    let hwnd = main_hwnd(&window)?;
    win32_window::position_and_resize_island(hwnd, width, height)
}

#[tauri::command]
pub fn hide_island(window: WebviewWindow) -> Result<(), String> {
    let hwnd = main_hwnd(&window)?;
    win32_window::hide_island(hwnd)
}

#[tauri::command]
pub async fn get_active_ports() -> Result<Vec<ports::PortInfo>, String> {
    tokio::task::spawn_blocking(ports::get_active_ports)
        .await
        .map_err(|e| format!("Port scan task failed: {e}"))?
}

#[tauri::command]
pub async fn kill_process(pid: u32) -> Result<(), String> {
    tokio::task::spawn_blocking(move || ports::kill_process(pid))
        .await
        .map_err(|e| format!("Kill process task failed: {e}"))?
}

#[tauri::command]
pub async fn get_clipboard_text() -> Result<String, String> {
    tokio::task::spawn_blocking(clipboard::get_clipboard_text)
        .await
        .map_err(|e| format!("Clipboard read task failed: {e}"))?
}

#[tauri::command]
pub async fn set_clipboard_text(text: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || clipboard::set_clipboard_text(&text))
        .await
        .map_err(|e| format!("Clipboard write task failed: {e}"))?
}

#[tauri::command]
pub async fn pick_screen_color() -> Result<color_picker::ColorResult, String> {
    tokio::task::spawn_blocking(color_picker::pick_screen_color)
        .await
        .map_err(|e| format!("Color picker task failed: {e}"))?
}
