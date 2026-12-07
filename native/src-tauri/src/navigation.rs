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
pub fn is_connect_page(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "https" => url.host_str() == Some("tauri.localhost") && url.port().is_none(),
        _ => false,
    }
}

/// Decide one navigation. `server` is the saved server's origin, if there is one.
pub fn judge(target: &Url, server: Option<&Url>) -> Verdict {
    if is_connect_page(target) {
        return Verdict::Stay;
    }
    match target.scheme() {
        "http" | "https" | "blob" => {
            // A blob: URL carries the origin of the page that made it.
            let same_origin = server.is_some_and(|server| target.origin().is_tuple() && target.origin() == server.origin());
            if same_origin {
                Verdict::Stay
            } else if target.scheme() == "blob" {
                Verdict::Refuse
            } else {
                Verdict::Outside
            }
        }
        // Empty frames a page makes for itself; they inherit that page's origin.
        "about" if matches!(target.path(), "blank" | "srcdoc") => Verdict::Stay,
        "mailto" | "tel" => Verdict::Outside,
        _ => Verdict::Refuse,
    }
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
}
