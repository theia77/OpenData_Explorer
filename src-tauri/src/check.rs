//! Only in the builds that scripts/safari/check.mjs tries (cargo feature "check"), never in one that is handed out:
//! runs in the page what the script on this computer sends, and sends back what the page answers.
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
};
use tauri::{Listener, Manager};

pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let listener = TcpListener::bind(("127.0.0.1", 9444)).expect("port 9444 is in use");
        for stream in listener.incoming().flatten() {
            let Ok(answers) = stream.try_clone() else { continue };
            let heard = app.listen_any("odx-check", move |event| {
                let _ = (&answers).write_all(format!("{}\n", event.payload()).as_bytes());
            });
            for line in BufReader::new(stream).lines().map_while(Result::ok) {
                if let (Ok(js), Some(window)) = (serde_json::from_str::<String>(&line), app.get_webview_window("main")) {
                    let _ = window.eval(js);
                }
            }
            app.unlisten(heard);
        }
    });
}
