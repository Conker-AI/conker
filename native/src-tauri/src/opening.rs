//! "Opening Conker…": what the window shows from its first frame until the server's page is there.
//!
//! One web view cannot show the Connect page and load the server at the same time: between the
//! moment the server's page takes over and the moment it has drawn itself the web view is empty,
//! and on a slow phone that lasts seconds. So a plain native screen with the logo and the same
//! words lies over the web view for as long as that takes. This file is the rule for when; the
//! screen itself is windows_cover.rs here and OpeningCover.kt on Android, whose copy of this
//! rule is ServerRules.kt.
//!
//! The Connect page says through its title whether it is waiting (ui/connect.js sets it).

// Only Windows has its screen in this crate, so elsewhere the rule is used by the tests alone.
#![cfg_attr(not(windows), allow(dead_code))]

use std::time::Duration;

/// The Connect page's title while it waits for the server, and the words on the screen.
pub const TITLE: &str = "Opening Conker…";

/// How long a server page may take to finish before the screen gets out of its way. The same
/// number as LOAD_TIMEOUT in ui/connect.js, which covers the time before the server answers.
pub const LIMIT: Duration = Duration::from_secs(15);

/// One thing the web view reported. `ours` is true when it is about the Connect page.
#[derive(Debug, Clone, Copy)]
pub enum Seen<'a> {
    /// A page has this title now.
    Title { ours: bool, title: &'a str },
    /// A page finished loading.
    Finished { ours: bool },
    /// A server page has been loading for `LIMIT`.
    TimeUp,
}

/// Is the screen up after this? `now` is whether it was up before.
pub fn covered(now: bool, seen: Seen) -> bool {
    match seen {
        // The Connect page decides while it is the page: up while it waits, down for its form
        // and for "Can't reach your server".
        Seen::Title { ours: true, title } => title == TITLE,
        // The server's page has taken over but has not drawn yet; so has the Connect page
        // when it merely finished loading. Neither changes anything.
        Seen::Title { ours: false, .. } | Seen::Finished { ours: true } => now,
        Seen::Finished { ours: false } | Seen::TimeUp => false,
    }
}

/// The native screen, where this crate has one. Elsewhere these do nothing: on Android the
/// Kotlin side has its own, and the other desktops, which nobody ships, go without.
#[cfg(windows)]
pub use crate::windows_cover::Cover as Screen;

#[cfg(not(windows))]
#[derive(Default)]
pub struct Screen;

#[cfg(not(windows))]
impl Screen {
    pub fn page(&self, _finished: bool, _ours: bool) {}

    /// `ours` is asked only where there is a screen: on Android, asking the web view where it
    /// is from this thread would wait for ever.
    pub fn titled(&self, _ours: impl FnOnce() -> bool, _title: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cold_start_stays_covered_until_the_server_page_has_loaded() {
        let mut up = true;
        for seen in [
            Seen::Title { ours: true, title: TITLE },
            Seen::Finished { ours: true },
            Seen::Title {
                ours: false,
                title: "Conker · Your companion",
            },
        ] {
            up = covered(up, seen);
            assert!(up, "{seen:?}");
        }
        assert!(!covered(up, Seen::Finished { ours: false }));
    }

    #[test]
    fn the_connect_page_takes_the_screen_down_for_its_form_and_its_errors() {
        assert!(!covered(
            true,
            Seen::Title {
                ours: true,
                title: "Conker"
            }
        ));
        // Retry: the page waits again.
        assert!(covered(false, Seen::Title { ours: true, title: TITLE }));
    }

    #[test]
    fn a_server_page_cannot_put_the_screen_up_or_keep_it_up_forever() {
        assert!(!covered(false, Seen::Title { ours: false, title: TITLE }));
        assert!(!covered(false, Seen::Finished { ours: true }));
        assert!(!covered(true, Seen::TimeUp));
    }

    /// On Windows the screen is a window beside the web view's. It hides nothing unless it is
    /// the top one and the web view leaves room for it. Both were once missing and no picture
    /// showed it, because the Connect page underneath looks the same.
    #[test]
    fn the_windows_screen_goes_above_the_web_view() {
        let cover = include_str!("windows_cover.rs");
        let made = cover.split("if let Ok(cover) = made {").nth(1).expect("where the screen is made");
        assert!(made.contains("SetWindowPos(cover, Some(HWND_TOP)"));
        assert!(made.contains("| WS_CLIPSIBLINGS.0 as isize"));
    }

    /// The same words in every place that shows or compares them.
    #[test]
    fn every_copy_of_the_words_is_the_same() {
        let page = include_str!("../../ui/index.html");
        assert!(page.contains(&format!("<title>{TITLE}</title>")));
        assert!(page.contains(&format!("<h1>{TITLE}</h1>")));
        let script = include_str!("../../ui/connect.js");
        assert!(script.contains(&format!("const OPENING = '{TITLE}'")));
        assert!(script.contains("const LOAD_TIMEOUT = 15000") && LIMIT.as_millis() == 15000);
        let rules = include_str!("../gen/android/app/src/main/java/io/github/conkerai/conker/ServerRules.kt");
        assert!(rules.contains(&format!("const val OPENING = \"{TITLE}\"")));
        assert!(rules.contains("const val LIMIT_MS = 15000L"));
    }
}
