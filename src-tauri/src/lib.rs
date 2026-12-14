//! QuickDrop desktop shell. The UI is the shared React app; this crate only exposes the
//! native capabilities the web layer needs (notifications, clipboard, dialogs, file saving,
//! opening WhatsApp Web/Desktop and basic device information).

use serde::Serialize;
use tauri::Manager;

#[derive(Serialize)]
struct DeviceInfo {
    hostname: String,
    os: &'static str,
    app_version: String,
}

/// Name and OS of this computer, used to label the device in "Connected devices".
#[tauri::command]
fn device_info(app: tauri::AppHandle) -> DeviceInfo {
    let hostname = hostname::get()
        .ok()
        .and_then(|h| h.into_string().ok())
        .unwrap_or_else(|| "Desktop".into());
    DeviceInfo {
        hostname,
        os: std::env::consts::OS,
        app_version: app.package_info().version.to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // A second launch focuses the existing window instead of opening another instance.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![device_info])
        .run(tauri::generate_context!())
        .expect("error while running QuickDrop");
}
