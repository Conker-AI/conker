//! Conker's native shell: one window that shows the owner's own Conker server.
//!
//! The app ships a single local page (Connect). Once an address has passed the check the window
//! loads that server and stays inside its origin; every other link goes to the system browser.
//! Pages from the server get no commands: see build.rs and capabilities/connect.json.

mod address;
mod navigation;
mod probe;
mod store;
#[cfg(windows)]
mod windows_certificates;

use std::{
    io,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use tauri::{
    webview::{PageLoadEvent, PermissionKind, PermissionResponse},
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use navigation::Verdict;

#[cfg(all(feature = "test-double", not(debug_assertions)))]
compile_error!("the test-double feature accepts plain http and must never be part of a release build");

/// What the shell knows: where its one file lives, which server the window may show, and the
/// page the window last started to load.
struct Shell {
    dir: PathBuf,
    server: Mutex<Option<Url>>,
    page: Mutex<Option<Url>>,
}

impl Shell {
    fn open(dir: PathBuf) -> Self {
        Self {
            server: Mutex::new(store::read(&dir)),
            page: Mutex::new(None),
            dir,
        }
    }

    /// The saved server. A poisoned lock reads as "none", which keeps the window on the Connect page.
    fn server(&self) -> Option<Url> {
        self.server.lock().ok()?.clone()
    }

    fn set(&self, server: Option<Url>) {
        if let Ok(mut slot) = self.server.lock() {
            *slot = server;
        }
    }

    /// Save a server that has passed the check; from now on the window may show it.
    fn remember(&self, server: Url) -> io::Result<()> {
        store::write(&self.dir, &server)?;
        self.set(Some(server));
        Ok(())
    }

    /// "Change server": from this moment the old server is one more outside site.
    fn forget(&self) -> io::Result<()> {
        self.set(None);
        store::clear(&self.dir)
    }

    fn verdict(&self, target: &Url) -> Verdict {
        navigation::judge(target, self.server().as_ref())
    }

    fn keeps(&self, shown: Option<&Url>) -> bool {
        navigation::keeps(shown, self.server().as_ref())
    }

    fn loading(&self, page: &Url) {
        if let Ok(mut slot) = self.page.lock() {
            *slot = Some(page.clone());
        }
    }

    /// May the page in the window ask for this (microphone, camera and the like)? Only a page of
    /// the saved server may ask at all. The phone build is for voice: it declares the microphone
    /// and nothing else, and there MainActivity.kt also checks the frame that asks.
    fn may_ask(&self, kind: PermissionKind) -> bool {
        let page = self.page.lock().ok().and_then(|slot| slot.clone());
        let on_server = matches!((page, self.server()), (Some(page), Some(server)) if navigation::same_origin(&page, &server));
        on_server && (cfg!(not(target_os = "android")) || kind == PermissionKind::Microphone)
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
    let origin = address::origin_text(&server);
    shell.remember(server).map_err(|_| "not_saved")?;
    Ok(origin)
}

/// Forget the saved address ("Change server"). The window can then only show the Connect page.
#[tauri::command]
fn forget_server(shell: State<'_, Arc<Shell>>) -> Result<(), &'static str> {
    shell.forget().map_err(|_| "not_saved")
}

/// The navigation guard: true lets the window load the address. The runtime calls it only for
/// addresses it could read; the copy in native/vendor refuses the rest instead of loading them.
fn guard(app: &AppHandle, shell: &Shell, target: &Url) -> bool {
    match shell.verdict(target) {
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

/// The second check, which does not rely on the guard having been asked: look at where the
/// window is now, and if that is neither the saved server nor the Connect page, take it to the
/// Connect page. `reported` is the address a page-load event named, when there was one.
fn recheck(window: &WebviewWindow, shell: &Arc<Shell>, reported: Option<Url>) {
    let (window, shell) = (window.clone(), shell.clone());
    // Off this thread, as in `guard`: asking the web view where it is waits for the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let reported_ok = reported.is_none_or(|page| shell.keeps(Some(&page)));
        if !reported_ok || !shell.keeps(window.url().ok().as_ref()) {
            let _ = window.navigate(navigation::connect_page_stopped());
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![saved_server, connect, forget_server])
        .setup(|app| {
            let shell = Arc::new(Shell::open(app.path().app_config_dir()?));
            app.manage(shell.clone());

            let handle = app.handle().clone();
            let (guarding, loading, titled, asking) = (shell.clone(), shell.clone(), shell.clone(), shell.clone());
            // The window is made here, not in tauri.conf.json, so the guard is in place before
            // the first page loads. It always starts on the Connect page, which asks to connect.
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .use_https_scheme(true)
                .on_navigation(move |target| guard(&handle, &guarding, target))
                .on_page_load(move |window, payload| {
                    if payload.event() == PageLoadEvent::Started {
                        loading.loading(payload.url());
                    }
                    recheck(&window, &loading, Some(payload.url().clone()));
                })
                // A page whose address the runtime cannot read raises no page-load event, but
                // its title still arrives here.
                .on_document_title_changed(move |window, _| recheck(&window, &titled, None))
                .on_permission_request(move |_, kind| {
                    if asking.may_ask(kind) {
                        PermissionResponse::Default
                    } else {
                        PermissionResponse::Deny
                    }
                });
            #[cfg(desktop)]
            let window = {
                let handle = app.handle().clone();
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
            let window = window.build()?;
            #[cfg(windows)]
            windows_certificates::refuse(&window);
            #[cfg(not(windows))]
            let _ = window;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the Conker shell");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("conker-shell-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn change_server_revokes_the_old_origin() {
        let shell = Shell::open(scratch("revoke"));
        let page = url("https://example.test/chat");
        assert_eq!(shell.verdict(&page), Verdict::Outside);

        shell.remember(url("https://example.test")).unwrap();
        shell.loading(&page);
        assert_eq!(shell.verdict(&page), Verdict::Stay);
        assert!(shell.keeps(Some(&page)));
        assert!(shell.may_ask(PermissionKind::Microphone));

        shell.forget().unwrap();
        assert_eq!(shell.verdict(&page), Verdict::Outside);
        assert_eq!(shell.verdict(&url("blob:https://example.test/1")), Verdict::Refuse);
        assert!(!shell.keeps(Some(&page)));
        assert!(!shell.may_ask(PermissionKind::Microphone));
        assert_eq!(store::read(&shell.dir), None);

        // A new server does not bring the old one back.
        shell.remember(url("https://other.example.test")).unwrap();
        assert_eq!(shell.verdict(&page), Verdict::Outside);
        assert!(!shell.may_ask(PermissionKind::Microphone));
        let _ = std::fs::remove_dir_all(&shell.dir);
    }

    #[test]
    fn a_restart_knows_the_saved_server_and_forgetting_lasts() {
        let dir = scratch("restart");
        let page = url("https://example.test/");
        Shell::open(dir.clone()).remember(url("https://example.test")).unwrap();
        assert_eq!(Shell::open(dir.clone()).verdict(&page), Verdict::Stay);
        Shell::open(dir.clone()).forget().unwrap();
        assert_eq!(Shell::open(dir.clone()).verdict(&page), Verdict::Outside);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_a_page_of_the_saved_server_may_ask_for_the_microphone() {
        let shell = Shell::open(scratch("ask"));
        assert!(!shell.may_ask(PermissionKind::Microphone));
        shell.remember(url("https://example.test")).unwrap();
        // Nothing loaded yet, then the Connect page, then other sites.
        assert!(!shell.may_ask(PermissionKind::Microphone));
        for page in [
            "https://tauri.localhost/index.html",
            "https://evil.test/",
            "https://example.test.evil.test/",
            "https://example.test:8443/",
            "http://example.test/",
            "about:blank",
        ] {
            shell.loading(&url(page));
            assert!(!shell.may_ask(PermissionKind::Microphone), "{page}");
        }
        shell.loading(&url("https://example.test/voice"));
        assert!(shell.may_ask(PermissionKind::Microphone));
        // The phone build is for voice only; a desktop web view asks the owner about the rest.
        assert_eq!(shell.may_ask(PermissionKind::Camera), cfg!(not(target_os = "android")));
        let _ = std::fs::remove_dir_all(&shell.dir);
    }

    /// The guard is only as good as the runtime that calls it. Upstream loads an address it
    /// cannot read without asking; the copy in native/vendor refuses it. If a dependency update
    /// ever put the registry's runtime back, Cargo.lock would name a source for it.
    #[test]
    fn the_patched_runtime_is_the_one_in_use() {
        let lock = include_str!("../Cargo.lock").replace("\r\n", "\n");
        let entry = lock
            .split("\n\n")
            .find(|entry| entry.contains("name = \"tauri-runtime-wry\""))
            .expect("tauri-runtime-wry is in Cargo.lock");
        assert!(
            !entry.contains("source ="),
            "tauri-runtime-wry comes from the registry again:\n{entry}"
        );
        let patched = include_str!("../../vendor/tauri-runtime-wry/src/lib.rs");
        let handler = patched.split("with_navigation_handler").nth(1).expect("the navigation handler");
        let handler = &handler[..handler.find("});").expect("the end of the handler")];
        assert!(
            handler.contains(".unwrap_or(false)") && !handler.contains(".unwrap_or(true)"),
            "{handler}"
        );
    }
}
