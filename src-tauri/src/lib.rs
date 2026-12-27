//! OpenData Explorer for Windows, Android, Mac and iPhone: the web app (dist/) in the system's web view, plus the few things a web
//! view can't do itself. What the page may ask for is listed in capabilities/default.json.

#[cfg(feature = "check")]
mod check;

/// The usual menu of a Mac app, but Quit closes the window: the ready-made one ends the program at once, without the
/// page's question about unsaved work.
#[cfg(target_os = "macos")]
fn mac_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem};
    let menu = Menu::default(app)?;
    let items = menu.items()?;
    if let Some(own) = items.first().and_then(|item| item.as_submenu()) {
        own.remove_at(own.items()?.len() - 1)?;
        own.append(&MenuItem::with_id(app, "quit", "Quit OpenData Explorer", true, Some("Cmd+Q"))?)?;
    }
    Ok(menu)
}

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

    #[cfg(target_os = "macos")]
    let builder = builder.menu(mac_menu).on_menu_event(|app, event| {
        use tauri::Manager;
        if event.id() == "quit" {
            match app.get_webview_window("main") {
                Some(window) => drop(window.close()),
                None => app.exit(0),
            }
        }
    });

    #[cfg(feature = "check")]
    let builder = builder.setup(|app| {
        check::start(app.handle().clone());
        Ok(())
    });

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("OpenData Explorer could not start");
}
