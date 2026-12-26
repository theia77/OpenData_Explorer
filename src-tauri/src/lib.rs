//! OpenData Explorer for Windows and Android: the web app (dist/) in the system's web view, plus the few things a web
//! view can't do itself. What the page may ask for is listed in capabilities/default.json.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // First, as its documentation asks. The browser returns from sign-in by starting the program again with a link:
    // the window already open gets the link (the plugin's deep-link feature) and comes to the front.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    // Installs a newer version when the person asks for it. Android has its own way (android/MainActivity.kt).
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("OpenData Explorer could not start");
}
