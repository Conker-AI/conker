//! Conker's native shell: one window that shows the owner's own Conker server.
//!
//! The app ships a single local page (Connect). Once an address has passed the check the window
//! loads that server and stays inside its origin; every other link goes to the system browser.
//! Pages from the server get no commands: see build.rs and capabilities/connect.json.

mod address;
mod navigation;
mod opening;
mod probe;
mod store;
#[cfg(windows)]
mod windows_certificates;
#[cfg(windows)]
mod windows_cover;

use std::{
    io,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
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

/// What the shell knows: where its one file lives, which server the window may show, the page
/// the window last started to load, and whether this web view refuses a certificate that fails.
struct Shell {
    dir: PathBuf,
    server: Mutex<Option<Url>>,
    page: Mutex<Option<Url>>,
    certificates: AtomicBool,
}

impl Shell {
    /// `refuses_bad_certificates` is what is known at the start: true where the web view does
    /// that by itself, false on Windows until windows_certificates.rs reports its handler is in.
    fn open(dir: PathBuf, refuses_bad_certificates: bool) -> Self {
        Self {
            server: Mutex::new(store::read(&dir)),
            page: Mutex::new(None),
            certificates: AtomicBool::new(refuses_bad_certificates),
            dir,
        }
    }

    // Only Windows has to find this out after the start.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn certificates(&self, refused: bool) {
        self.certificates.store(refused, Ordering::SeqCst);
    }

    /// Err when this web view must not be shown a server at all: a certificate that fails would
    /// get the browser's warning page, with its link that loads the site anyway. The Connect
    /// page turns the code into words (ui/connect.js).
    fn usable(&self) -> Result<(), &'static str> {
        if self.certificates.load(Ordering::SeqCst) {
            Ok(())
        } else {
            Err("outdated")
        }
    }

    /// The saved server, or none when there is none this web view may show. A poisoned lock
    /// also reads as "none". None keeps the window on the Connect page.
    fn server(&self) -> Option<Url> {
        self.usable().ok()?;
        self.server.lock().ok()?.clone()
    }

    /// What the Connect page is told at its start: the saved address, to show and retry.
    fn saved(&self) -> Result<Option<String>, &'static str> {
        self.usable()?;
        Ok(self.server().as_ref().map(address::origin_text))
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

    /// Whose page is this address, for the opening screen?
    fn page(&self, shown: &Url) -> opening::Page {
        if navigation::is_connect_page(shown) {
            opening::Page::Connect
        } else if self.server().is_some_and(|server| navigation::same_origin(shown, &server)) {
            opening::Page::Server
        } else {
            opening::Page::Other
        }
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

/// The saved address, for the Connect page to show and retry, or the code for why this app
/// cannot show a server here.
#[tauri::command]
fn saved_server(shell: State<'_, Arc<Shell>>) -> Result<Option<String>, &'static str> {
    shell.saved()
}

/// Check an address and, only if a Conker server answers there, save it and let the window go
/// to it. Returns the origin to load, or a short code the Connect page turns into words.
#[tauri::command]
async fn connect(shell: State<'_, Arc<Shell>>, address: String) -> Result<String, &'static str> {
    shell.usable()?;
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

/// The navigation guard: true lets the window load the address, and an address that belongs
/// outside is handed to `open_outside` on the way to a no. The runtime calls the guard only for
/// addresses it could read; the copy in native/vendor refuses the rest instead of loading them.
/// On Android a link that asks for a new window comes through here as well
/// (ServerOnlyChromeClient.kt).
fn guard(shell: &Shell, target: &Url, open_outside: impl FnOnce(String)) -> bool {
    match shell.verdict(target) {
        Verdict::Stay => true,
        Verdict::Outside => {
            open_outside(target.to_string());
            false
        }
        Verdict::Refuse => false,
    }
}

/// Hands a link to the system browser (or mail, or the dialler).
fn outside(app: &AppHandle) -> impl FnOnce(String) {
    let app = app.clone();
    // Off this thread: on Android the guard runs on the UI thread, and opening a link there
    // waits for an answer that only the UI thread can give.
    move |link| {
        drop(tauri::async_runtime::spawn_blocking(move || {
            app.opener().open_url(link, None::<&str>)
        }))
    }
}

/// The second check's decision: must the window leave what it shows? `reported` is the address
/// a page-load event named, when there was one; `shown` is where the web view says it is, or
/// None when that is missing or cannot be read. Either one off the server is enough.
fn must_leave(shell: &Shell, reported: Option<&Url>, shown: Option<&Url>) -> bool {
    reported.is_some_and(|page| !shell.keeps(Some(page))) || !shell.keeps(shown)
}

/// The second check, which does not rely on the guard having been asked: look at where the
/// window is now, and if that is neither the saved server nor the Connect page, take it to the
/// Connect page.
fn recheck(window: &WebviewWindow, shell: &Arc<Shell>, reported: Option<Url>) {
    let (window, shell) = (window.clone(), shell.clone());
    // Off this thread, as in `outside`: asking the web view where it is waits for the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        if must_leave(&shell, reported.as_ref(), window.url().ok().as_ref()) {
            let _ = window.navigate(navigation::connect_page_stopped());
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // The plugin is only the way out to the system browser. Its own click script is left
        // out: it catches every link that asks for a new window and passes it to a command,
        // and a server page has no commands, so those links did nothing at all. Without it they
        // are ordinary navigations and reach `guard` like any other.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .invoke_handler(tauri::generate_handler![saved_server, connect, forget_server])
        .setup(|app| {
            let shell = Arc::new(Shell::open(app.path().app_config_dir()?, cfg!(not(windows))));
            app.manage(shell.clone());
            let screen = Arc::<opening::Screen>::default();

            let handle = app.handle().clone();
            let (guarding, loading, titled, asking) = (shell.clone(), shell.clone(), shell.clone(), shell.clone());
            let (paging, titling) = (screen.clone(), screen.clone());
            // The window is made here, not in tauri.conf.json, so the guard is in place before
            // the first page loads. It always starts on the Connect page, which asks to connect.
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .use_https_scheme(true)
                .on_navigation(move |target| guard(&guarding, target, outside(&handle)))
                .on_page_load(move |window, payload| {
                    if payload.event() == PageLoadEvent::Started {
                        loading.loading(payload.url());
                    }
                    paging.page(loading.page(payload.url()));
                    recheck(&window, &loading, Some(payload.url().clone()));
                })
                // A page whose address the runtime cannot read raises no page-load event, but
                // its title still arrives here.
                .on_document_title_changed(move |window, title| {
                    titling.titled(|| window.url().map_or(opening::Page::Other, |page| titled.page(&page)), &title);
                    recheck(&window, &titled, None);
                })
                .on_permission_request(move |_, kind| {
                    if asking.may_ask(kind) {
                        PermissionResponse::Default
                    } else {
                        PermissionResponse::Deny
                    }
                });
            #[cfg(desktop)]
            let window = {
                let (handle, opening) = (app.handle().clone(), shell.clone());
                window
                    .title("Conker")
                    .inner_size(1100.0, 760.0)
                    .min_inner_size(320.0, 480.0)
                    // On Windows the window appears once `screen` is over it (below).
                    .visible(cfg!(not(windows)))
                    // window.open and target=_blank: never a second app window. The server's own
                    // pages open in this one, where the owner is signed in.
                    .on_new_window(move |target, _| {
                        if guard(&opening, &target, outside(&handle)) {
                            if let Some(main) = handle.get_webview_window("main") {
                                let _ = main.navigate(target);
                            }
                        }
                        tauri::webview::NewWindowResponse::Deny
                    })
            };
            let window = window.build()?;
            #[cfg(windows)]
            {
                // On the main thread this has answered before the next line runs. Until it says
                // yes the shell shows no server (`Shell::usable`).
                let (certain, watched) = (shell.clone(), window.clone());
                windows_certificates::refuse(&window, move |refused| certain.certificates(refused));
                screen.over(&window, move || {
                    watched.url().is_ok_and(|page| shell.page(&page) == opening::Page::Server)
                });
                let (covered, shown) = (screen.clone(), window.clone());
                window.on_window_event(move |event| match event {
                    tauri::WindowEvent::Resized(size) => covered.fit(size.width, size.height),
                    tauri::WindowEvent::ThemeChanged(theme) => covered.theme(&shown, *theme),
                    _ => {}
                });
                window.show()?;
            }
            #[cfg(not(windows))]
            let _ = (window, shell, screen);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the Conker shell");
}

#[cfg(test)]
mod tests;
