//! Conker's native shell: one window that shows the owner's own Conker server.
//!
//! The app ships a single local page (Connect). Once an address has passed the check the window
//! loads that server and stays inside its origin; every other link goes to the system browser.
//! Pages from the server get no commands: see build.rs and capabilities/connect.json.

mod address;
mod navigation;
mod probe;
mod store;

use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};

use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use navigation::Verdict;

#[cfg(all(feature = "test-double", not(debug_assertions)))]
compile_error!("the test-double feature accepts plain http and must never be part of a release build");

/// What the shell knows: where its one file lives and which server the window may show.
struct Shell {
    dir: PathBuf,
    server: Mutex<Option<Url>>,
}

impl Shell {
    /// The saved server. A poisoned lock reads as "none", which keeps the window on the Connect page.
    fn server(&self) -> Option<Url> {
        self.server.lock().ok()?.clone()
    }

    fn set(&self, server: Option<Url>) {
        if let Ok(mut slot) = self.server.lock() {
            *slot = server;
        }
    }
}

/// The saved address, for the Connect page to show and retry.
#[tauri::command]
fn saved_server(shell: State<'_, Arc<Shell>>) -> Option<String> {
    shell.server().as_ref().map(address::origin_text)
}

/// Check an address and, only if a Conker server answers there, save it and let the window go
/// to it. Returns the origin to load, or a short code the Connect page turns into words.
#[tauri::command]
async fn connect(shell: State<'_, Arc<Shell>>, address: String) -> Result<String, &'static str> {
    let server = address::normalise(&address).map_err(address::AddressError::code)?;
    let probed = server.clone();
    tauri::async_runtime::spawn_blocking(move || probe::check(&probed))
        .await
        .map_err(|_| probe::ProbeError::Unreachable.code())?
        .map_err(probe::ProbeError::code)?;
    store::write(&shell.dir, &server).map_err(|_| "not_saved")?;
    shell.set(Some(server.clone()));
    Ok(address::origin_text(&server))
}

/// Forget the saved address ("Change server"). The window can then only show the Connect page.
#[tauri::command]
fn forget_server(shell: State<'_, Arc<Shell>>) -> Result<(), &'static str> {
    shell.set(None);
    store::clear(&shell.dir).map_err(|_| "not_saved")
}

/// The navigation guard: true lets the window load the address.
fn guard(app: &AppHandle, shell: &Shell, target: &Url) -> bool {
    match navigation::judge(target, shell.server().as_ref()) {
        Verdict::Stay => true,
        Verdict::Outside => {
            // Off this thread: on Android the guard runs on the UI thread, and opening a link
            // there waits for an answer that only the UI thread can give.
            let (app, link) = (app.clone(), target.to_string());
            tauri::async_runtime::spawn_blocking(move || app.opener().open_url(link, None::<&str>));
            false
        }
        Verdict::Refuse => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![saved_server, connect, forget_server])
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            let shell = Arc::new(Shell {
                server: Mutex::new(store::read(&dir)),
                dir,
            });
            app.manage(shell.clone());

            let handle = app.handle().clone();
            // The window is made here, not in tauri.conf.json, so the guard is in place before
            // the first page loads. It always starts on the Connect page, which asks to connect.
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .use_https_scheme(true)
                .on_navigation(move |target| guard(&handle, &shell, target));
            #[cfg(desktop)]
            let window = {
                let (handle, shell) = (app.handle().clone(), app.state::<Arc<Shell>>().inner().clone());
                window
                    .title("Conker")
                    .inner_size(1100.0, 760.0)
                    .min_inner_size(320.0, 480.0)
                    // window.open and target=_blank: never a second app window. The server's own
                    // pages open in this one, where the owner is signed in.
                    .on_new_window(move |target, _| {
                        if guard(&handle, &shell, &target) {
                            if let Some(main) = handle.get_webview_window("main") {
                                let _ = main.navigate(target);
                            }
                        }
                        tauri::webview::NewWindowResponse::Deny
                    })
            };
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the Conker shell");
}
