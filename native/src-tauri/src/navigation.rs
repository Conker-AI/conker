//! Where the window may go: the Connect page and the saved server, nothing else.

use url::Url;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Verdict {
    /// Load it in the app window.
    Stay,
    /// Not ours: hand it to the system browser (or mail, or the dialler).
    Outside,
    /// Neither: drop it.
    Refuse,
}

/// The page shipped inside the app. Tauri serves it as `tauri://localhost`, or as
/// `https://tauri.localhost` on Windows and Android (lib.rs asks for the https form). The plain
/// http form is not ours: with the https form in use it would be a real request to this machine.
/// Neither form has a port.
pub fn is_connect_page(url: &Url) -> bool {
    let host = match url.scheme() {
        "tauri" => "localhost",
        "https" => "tauri.localhost",
        _ => return false,
    };
    url.host_str() == Some(host) && url.port().is_none() && url.username().is_empty() && url.password().is_none()
}

/// Where the window is sent when it has to leave a page: the Connect page, told not to go
/// straight back to the server (ui/connect.js shows a button instead, so this cannot loop).
pub fn connect_page_stopped() -> Url {
    let page = if cfg!(any(windows, target_os = "android")) {
        "https://tauri.localhost/index.html#stopped"
    } else {
        "tauri://localhost/index.html#stopped"
    };
    Url::parse(page).expect("a fixed address")
}

/// True when both are web addresses with the same scheme, host and port.
pub fn same_origin(a: &Url, b: &Url) -> bool {
    a.origin().is_tuple() && a.origin() == b.origin()
}

/// Decide one navigation. `server` is the saved server's origin, if there is one.
pub fn judge(target: &Url, server: Option<&Url>) -> Verdict {
    if is_connect_page(target) {
        return Verdict::Stay;
    }
    match target.scheme() {
        "http" | "https" => {
            if server.is_some_and(|server| same_origin(target, server)) {
                Verdict::Stay
            } else {
                Verdict::Outside
            }
        }
        // A blob: URL is the address of the page that made it, with an id after it. Only the
        // plain form a browser hands out counts: no user name in front of the host.
        "blob" => match (Url::parse(target.path()), server) {
            (Ok(maker), Some(server)) if same_origin(&maker, server) && maker.username().is_empty() && maker.password().is_none() => {
                Verdict::Stay
            }
            _ => Verdict::Refuse,
        },
        // Empty frames a page makes for itself; they inherit that page's origin.
        "about" if matches!(target.path(), "blank" | "srcdoc") => Verdict::Stay,
        "mailto" | "tel" => Verdict::Outside,
        _ => Verdict::Refuse,
    }
}

/// The second check, after the fact: may the window keep showing what it shows now? `shown` is
/// None when the web view's address is missing or cannot be read as a URL, and that is a no.
pub fn keeps(shown: Option<&Url>, server: Option<&Url>) -> bool {
    shown.is_some_and(|shown| judge(shown, server) == Verdict::Stay)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    fn judged(target: &str) -> Verdict {
        judge(&url(target), Some(&url("https://example.test")))
    }

    #[test]
    fn the_saved_server_stays_in_the_window() {
        assert_eq!(judged("https://example.test/"), Verdict::Stay);
        assert_eq!(judged("https://example.test/chat/1?x=2#y"), Verdict::Stay);
        assert_eq!(judged("https://example.test:443/"), Verdict::Stay);
        assert_eq!(judged("blob:https://example.test/0b8c7d9e"), Verdict::Stay);
        assert_eq!(judged("about:blank"), Verdict::Stay);
        assert_eq!(judged("about:srcdoc"), Verdict::Stay);
    }

    #[test]
    fn the_connect_page_stays_in_the_window() {
        for page in [
            "tauri://localhost/index.html",
            "https://tauri.localhost/",
            "https://tauri.localhost/index.html",
        ] {
            assert_eq!(judge(&url(page), None), Verdict::Stay, "{page}");
            assert_eq!(judged(page), Verdict::Stay, "{page}");
        }
    }

    #[test]
    fn other_sites_open_outside() {
        for target in [
            "https://evil.test/",
            "https://example.test.evil.test/",
            "https://sub.example.test/",
            "https://example.test:8443/",
            "http://example.test/",
            "https://example.test@evil.test/",
            "https://tauri.localhost.evil.test/",
            "https://tauri.localhost:8443/",
            "http://tauri.localhost/index.html",
            "mailto:owner@example.test",
            "tel:+15550100",
        ] {
            assert_eq!(judged(target), Verdict::Outside, "{target}");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        for target in [
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "file:///etc/passwd",
            "content://media/external/file/1",
            "intent://example.test#Intent;scheme=https;end",
            "blob:https://evil.test/0b8c7d9e",
            "blob:null/0b8c7d9e",
            "about:config",
            "tauri://evil.test/",
            "ipc://localhost/saved_server",
            "ftp://example.test/",
        ] {
            assert_eq!(judged(target), Verdict::Refuse, "{target}");
        }
    }

    #[test]
    fn with_no_saved_server_only_the_connect_page_stays() {
        assert_eq!(judge(&url("https://example.test/"), None), Verdict::Outside);
        assert_eq!(judge(&url("blob:https://example.test/1"), None), Verdict::Refuse);
    }

    #[test]
    fn schemes_that_wrap_another_address_are_refused() {
        for target in [
            "view-source:https://example.test/",
            "filesystem:https://example.test/temporary/x",
            "blob:https://example.test@evil.test/0b8c7d9e",
            "blob:https://owner@example.test/0b8c7d9e",
            "blob:https://owner:secret@example.test/0b8c7d9e",
            "blob:example.test",
            "blob:",
        ] {
            assert_eq!(judged(target), Verdict::Refuse, "{target}");
        }
    }

    #[test]
    fn the_connect_page_has_no_port_and_no_user() {
        for target in [
            "tauri://localhost:1/index.html",
            "tauri://localhost:443/",
            "tauri://owner@localhost/",
        ] {
            assert_eq!(judged(target), Verdict::Refuse, "{target}");
            assert!(!keeps(Some(&url(target)), None), "{target}");
        }
        assert_eq!(judged("https://owner@tauri.localhost/"), Verdict::Outside);
        assert!(is_connect_page(&connect_page_stopped()));
    }

    #[test]
    fn a_trailing_dot_is_another_host() {
        assert_eq!(judged("https://example.test./"), Verdict::Outside);
        assert_eq!(
            judge(&url("https://example.test/"), Some(&url("https://example.test."))),
            Verdict::Outside
        );
        assert_eq!(judged("https://tauri.localhost./"), Verdict::Outside);
    }

    #[test]
    fn a_server_with_a_port_is_only_that_port() {
        let server = url("https://example.test:8443");
        assert_eq!(judge(&url("https://example.test:8443/chat"), Some(&server)), Verdict::Stay);
        assert_eq!(judge(&url("blob:https://example.test:8443/1"), Some(&server)), Verdict::Stay);
        for target in [
            "https://example.test/",
            "https://example.test:443/",
            "https://example.test:8444/",
            "http://example.test:8443/",
        ] {
            assert_eq!(judge(&url(target), Some(&server)), Verdict::Outside, "{target}");
        }
        assert_eq!(judge(&url("blob:https://example.test/1"), Some(&server)), Verdict::Refuse);
    }

    #[test]
    fn a_server_with_a_name_outside_ascii_matches_only_itself() {
        // What the address check saves for "bücher.example.test".
        let server = url("https://xn--bcher-kva.example.test");
        assert_eq!(judge(&url("https://bücher.example.test/"), Some(&server)), Verdict::Stay);
        assert_eq!(judge(&url("https://B\u{dc}CHER.example.test/"), Some(&server)), Verdict::Stay);
        assert_eq!(judge(&url("https://xn--bcher-kva.example.test/"), Some(&server)), Verdict::Stay);
        // Look-alikes: a plain "u", and a Cyrillic letter in place of the Latin one.
        assert_eq!(judge(&url("https://bucher.example.test/"), Some(&server)), Verdict::Outside);
        assert_eq!(
            judge(&url("https://b\u{fc}ch\u{435}r.example.test/"), Some(&server)),
            Verdict::Outside
        );
    }

    #[test]
    fn a_server_at_a_number_matches_every_spelling_of_that_number_and_no_other() {
        let server = url("https://192.0.2.7");
        // A web view reads these as the same four numbers, and so does the check.
        for target in [
            "https://192.0.2.7/",
            "https://0xc0.0.2.7/",
            "https://3221225991/",
            "https://192.0.2.007/",
        ] {
            assert_eq!(judge(&url(target), Some(&server)), Verdict::Stay, "{target}");
        }
        for target in [
            "https://192.0.2.8/",
            "https://[::ffff:192.0.2.7]/",
            "https://[::ffff:c000:207]/",
            "https://192.0.2.7.example.test/",
        ] {
            assert_eq!(judge(&url(target), Some(&server)), Verdict::Outside, "{target}");
        }
        let six = url("https://[2001:db8::7]");
        assert_eq!(judge(&url("https://[2001:0db8:0:0:0:0:0:7]/"), Some(&six)), Verdict::Stay);
        assert_eq!(judge(&url("https://[2001:db8::8]/"), Some(&six)), Verdict::Outside);
    }

    #[test]
    fn an_address_that_cannot_be_read_is_never_kept() {
        let server = url("https://example.test");
        // A web view accepts these two; the parser here does not. The navigation handler in
        // the patched runtime (native/vendor) turns that into a refusal, and `keeps` does too.
        for target in ["https://xn--a.attacker.example/", "https://a%20b.host/", "", "   ", "https://"] {
            let shown = Url::parse(target).ok();
            assert!(shown.is_none(), "{target} parsed");
            assert!(!keeps(shown.as_ref(), Some(&server)), "{target}");
        }
        assert!(!keeps(None, None));
    }

    #[test]
    fn only_the_server_and_the_connect_page_are_kept() {
        let server = url("https://example.test");
        for shown in ["https://example.test/chat", "https://tauri.localhost/index.html", "about:blank"] {
            assert!(keeps(Some(&url(shown)), Some(&server)), "{shown}");
        }
        for shown in [
            "https://evil.test/",
            "chrome-error://chromewebdata/",
            "data:text/html,x",
            "http://example.test/",
        ] {
            assert!(!keeps(Some(&url(shown)), Some(&server)), "{shown}");
        }
        assert!(!keeps(Some(&url("https://example.test/")), None));
    }
}
