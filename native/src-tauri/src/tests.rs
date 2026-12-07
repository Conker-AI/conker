//! Tests for lib.rs: the shell's own decisions, and tripwires on how they are wired up.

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
    let shell = Shell::open(scratch("revoke"), true);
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
    Shell::open(dir.clone(), true).remember(url("https://example.test")).unwrap();
    assert_eq!(Shell::open(dir.clone(), true).verdict(&page), Verdict::Stay);
    Shell::open(dir.clone(), true).forget().unwrap();
    assert_eq!(Shell::open(dir.clone(), true).verdict(&page), Verdict::Outside);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn only_a_page_of_the_saved_server_may_ask_for_the_microphone() {
    let shell = Shell::open(scratch("ask"), true);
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

/// What the guard does with a link, and what it hands to the browser.
fn guarded(shell: &Shell, target: &str) -> (bool, Option<String>) {
    let mut opened = None;
    let stays = guard(shell, &url(target), |link| opened = Some(link));
    (stays, opened)
}

#[test]
fn the_guard_loads_the_server_hands_other_sites_out_and_drops_the_rest() {
    let shell = Shell::open(scratch("guard"), true);
    shell.remember(url("https://example.test")).unwrap();
    assert_eq!(guarded(&shell, "https://example.test/chat"), (true, None));
    assert_eq!(guarded(&shell, "https://tauri.localhost/index.html"), (true, None));
    let other = "https://other.example.test/page?x=1";
    assert_eq!(guarded(&shell, other), (false, Some(other.to_string())));
    assert_eq!(
        guarded(&shell, "mailto:someone@example.test").1.as_deref(),
        Some("mailto:someone@example.test")
    );
    for dropped in [
        "javascript:alert(1)",
        "file:///etc/hosts",
        "intent://example.test/#Intent;end",
        "blob:https://other.example.test/1",
    ] {
        assert_eq!(guarded(&shell, dropped), (false, None), "{dropped}");
    }
    // With no saved server its pages are one more outside site.
    shell.forget().unwrap();
    assert!(!guarded(&shell, "https://example.test/chat").0);
    let _ = std::fs::remove_dir_all(&shell.dir);
}

#[test]
fn the_second_check_sends_the_window_back_from_anything_but_the_server() {
    let shell = Shell::open(scratch("leave"), true);
    shell.remember(url("https://example.test")).unwrap();
    let (server, connect, other) = (
        url("https://example.test/chat"),
        url("https://tauri.localhost/index.html"),
        url("https://other.example.test/"),
    );
    // Stays: the server or the Connect page, reported and shown, or shown with no report.
    assert!(!must_leave(&shell, Some(&server), Some(&server)));
    assert!(!must_leave(&shell, Some(&connect), Some(&connect)));
    assert!(!must_leave(&shell, None, Some(&server)));
    // Leaves: either address off the server, or no readable address for the window at all.
    assert!(must_leave(&shell, Some(&other), Some(&server)));
    assert!(must_leave(&shell, Some(&server), Some(&other)));
    assert!(must_leave(&shell, None, Some(&other)));
    assert!(must_leave(&shell, Some(&server), None));
    assert!(must_leave(&shell, None, None));
    // After "Change server" the old server is such a page too.
    shell.forget().unwrap();
    assert!(must_leave(&shell, Some(&server), Some(&server)));
    assert!(!must_leave(&shell, None, Some(&connect)));
    let _ = std::fs::remove_dir_all(&shell.dir);
}

/// The opening screen waits for the saved server's page to draw and for no other page.
#[test]
fn only_the_saved_servers_pages_count_as_the_server_for_the_opening_screen() {
    use opening::Page::{Connect, Other, Server};
    let shell = Shell::open(scratch("whose"), true);
    assert_eq!(shell.page(&url("https://tauri.localhost/index.html#stopped")), Connect);
    // Nothing saved yet: no page is the server.
    assert_eq!(shell.page(&url("https://example.test/")), Other);
    shell.remember(url("https://example.test")).unwrap();
    assert_eq!(shell.page(&url("https://example.test/chat?x=1")), Server);
    for other in [
        "https://example.test:8443/",
        "http://example.test/",
        "https://example.test.other.example/",
        "https://sub.example.test/",
        "https://example.test@other.example/",
        "about:blank",
    ] {
        assert_eq!(shell.page(&url(other)), Other, "{other}");
    }
    shell.forget().unwrap();
    assert_eq!(shell.page(&url("https://example.test/chat")), Other);
    let _ = std::fs::remove_dir_all(&shell.dir);
}

/// Windows with a web component that cannot be made to refuse a bad certificate: the saved
/// server is still on disk, and nothing in the shell will show it or let a page ask for it.
#[test]
fn a_web_view_that_cannot_refuse_a_bad_certificate_is_shown_no_server() {
    let dir = scratch("outdated");
    Shell::open(dir.clone(), true).remember(url("https://example.test")).unwrap();
    let page = url("https://example.test/chat");

    // How Windows starts, before the handler has reported.
    let shell = Shell::open(dir.clone(), false);
    assert_eq!(shell.usable(), Err("outdated"));
    assert_eq!(shell.saved(), Err("outdated"));
    assert_eq!(shell.server(), None);
    assert!(!guarded(&shell, page.as_str()).0);
    assert!(must_leave(&shell, Some(&page), Some(&page)));
    shell.loading(&page);
    assert!(!shell.may_ask(PermissionKind::Microphone));
    // The Connect page itself still loads, to say so.
    assert_eq!(guarded(&shell, "https://tauri.localhost/index.html"), (true, None));

    // The handler went in: everything is as usual.
    shell.certificates(true);
    assert_eq!(shell.saved(), Ok(Some("https://example.test".to_string())));
    assert_eq!(guarded(&shell, page.as_str()), (true, None));
    // It was refused: back to nothing, whatever was true before.
    shell.certificates(false);
    assert_eq!(shell.saved(), Err("outdated"));
    assert_eq!(store::read(&dir), Some(url("https://example.test")));
    let _ = std::fs::remove_dir_all(&dir);
}

/// The code of this file without its tests and without spaces or line breaks.
fn squeezed(source: &str) -> String {
    let code = source.split("#[cfg(test)]").next().unwrap_or_default();
    code.split_whitespace().collect()
}

/// A tripwire on the source, not a run: the window is built once, and each check above is
/// the one handed to it. That the runtime then calls them is only seen on a device
/// (native/README.md, "Test double").
#[test]
fn the_window_is_built_with_every_check() {
    let code = squeezed(include_str!("lib.rs"));
    assert_eq!(code.matches("WebviewWindowBuilder::new(").count(), 1);
    for wired in [
        // Without the plugin's click script, which swallows links that ask for a new window.
        ".plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())",
        ".use_https_scheme(true)",
        ".on_navigation(move |target| guard(&guarding, target, outside(&handle)))",
        "recheck(&window, &loading, Some(payload.url().clone()));",
        "recheck(&window, &titled, None);",
        ".on_permission_request(move |_, kind| { if asking.may_ask(kind) { PermissionResponse::Default } else { PermissionResponse::Deny } })",
        "if guard(&opening, &target, outside(&handle)) {",
        "tauri::webview::NewWindowResponse::Deny",
        "windows_certificates::refuse(&window, move |refused| certain.certificates(refused));",
        // The opening screen learns whose page it is over from the shell, not from the page.
        "paging.page(loading.page(payload.url()));",
        "titling.titled(|| window.url().map_or(opening::Page::Other, |page| titled.page(&page)), &title);",
        "screen.over(&window, move || { watched.url().is_ok_and(|page| shell.page(&page) == opening::Page::Server) });",
        "Shell::open(app.path().app_config_dir()?, cfg!(not(windows)))",
    ] {
        let wired: String = wired.split_whitespace().collect();
        assert_eq!(code.matches(&wired).count(), 1, "{wired}");
    }
    // No server page gets a command: the list of commands is closed and has no remote entry.
    let capability = include_str!("../capabilities/connect.json");
    assert!(!capability.contains("\"remote\""), "{capability}");
}

/// The same for the Android side: the web view gets this app's client in front of wry's,
/// and that client passes on every call wry's own client answers.
#[test]
fn the_android_web_view_gets_the_server_only_client() {
    let activity = squeezed(include_str!(
        "../gen/android/app/src/main/java/io/github/conkerai/conker/MainActivity.kt"
    ));
    assert_eq!(activity.matches("webView.webChromeClient=ServerOnlyChromeClient(").count(), 1);
    let client = include_str!("../gen/android/app/src/main/java/io/github/conkerai/conker/ServerOnlyChromeClient.kt");
    for answered in [
        "onPermissionRequest",
        "onGeolocationPermissionsShowPrompt",
        "onCreateWindow",
        "onShowCustomView",
        "onHideCustomView",
        "getDefaultVideoPoster",
        "onJsAlert",
        "onJsConfirm",
        "onJsPrompt",
        "onShowFileChooser",
        "onConsoleMessage",
        "onReceivedTitle",
    ] {
        assert!(client.contains(&format!("override fun {answered}(")), "{answered}");
    }
    let squeezed_client = squeezed(client);
    assert!(squeezed_client.contains(
        "if(ServerRules.isServer(request.origin?.toString(),savedServer())){wry.onPermissionRequest(request)}else{request.deny()}"
    ));
    // A new window is never made: the only answer is no.
    let window = client.split("override fun onCreateWindow(").nth(1).expect("onCreateWindow");
    let window = &window[..window.find("\n  }").expect("the end of onCreateWindow")];
    assert!(window.contains("return false") && !window.contains("return true"), "{window}");
    assert!(
        !client.contains("WebViewTransport") && !client.contains("WebView("),
        "no second web view"
    );
    // And the web view is never told it may have several windows: left alone, Android sends a
    // link that asks for a new one to the same window, where the guard sees it.
    let cover = include_str!("../gen/android/app/src/main/java/io/github/conkerai/conker/OpeningCover.kt");
    for kotlin in [activity.as_str(), client, cover] {
        assert!(!kotlin.contains("setSupportMultipleWindows"));
    }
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
