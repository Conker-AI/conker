//! "Opening Conker…": what the window shows from its first frame until the server's page is there.
//!
//! One web view cannot show the Connect page and load the server at the same time: between the
//! moment the server's page takes over and the moment it has drawn something the web view is
//! empty. Conker's dashboard is a page whose HTML arrives empty and finishes at once, and a
//! script draws it a second or two later, so "the page has loaded" comes long before there is
//! anything to see. So a plain native screen with the logo and the same words lies over the web
//! view until the page says it has drawn. This file is the rule for when; the screen itself is
//! windows_cover.rs here and OpeningCover.kt on Android, whose copy of this rule is
//! ServerRules.kt.
//!
//! The Connect page says through its title whether it is waiting (ui/connect.js sets it). The
//! server's page is asked, never told: the app reads one value from it (`DRAWN`) and gives it
//! nothing it could call.

// Only Windows has its screen in this crate, so elsewhere the rule is used by the tests alone.
#![cfg_attr(not(windows), allow(dead_code))]

use std::time::Duration;

/// The Connect page's title while it waits for the server, and the words on the screen.
pub const TITLE: &str = "Opening Conker…";

/// How long a server page may take to draw something before the screen gets out of its way.
/// The same number as LOAD_TIMEOUT in ui/connect.js, which covers the time before that page
/// takes over.
pub const LIMIT: Duration = Duration::from_secs(15);

/// The longest the screen stays up in one go, whoever keeps it there. The Connect page gives
/// up by itself well before this (its check takes 16 seconds at most, then LOAD_TIMEOUT); this
/// is for a Connect page whose script never ran. ui/connect.css shows "Try again" by then.
pub const LONGEST: Duration = Duration::from_secs(45);

/// Asked of the server's page while the screen is up: has it drawn anything yet? The browser
/// records the first time a page puts text or a picture on the screen; a background alone does
/// not count. A web view too old to record it is taken at its word once the page has loaded.
/// The answer is only ever compared with "true" (`drawn`).
pub const DRAWN: &str = "(function(){try{return 'PerformancePaintTiming' in window?performance.getEntriesByName('first-contentful-paint').length>0:document.readyState==='complete'}catch(e){return document.readyState==='complete'}})()";

/// The web view's answer to `DRAWN`, as it hands it over.
pub fn drawn(answer: &str) -> bool {
    answer.trim() == "true"
}

/// Whose page the web view is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    /// The page shipped in the app.
    Connect,
    /// A page of the saved server.
    Server,
    /// Anything else. The second check (`recheck` in lib.rs) is taking the window back.
    Other,
}

/// One thing the web view reported.
#[derive(Debug, Clone, Copy)]
pub enum Seen<'a> {
    /// The page has this title now.
    Title { page: Page, title: &'a str },
    /// A page started or finished loading.
    Loading(Page),
    /// The server's page answered `DRAWN` with yes.
    Drawn,
    /// A limit ran out: `LIMIT` for a server page, `LONGEST` for the screen as a whole.
    TimeUp,
}

/// Is the screen up after this? `now` is whether it was up before.
pub fn covered(now: bool, seen: Seen) -> bool {
    use Page::{Connect, Other, Server};
    match seen {
        // The Connect page decides while it is the page: up while it waits, down for its form
        // and for "Can't reach your server".
        Seen::Title { page: Connect, title } => title == TITLE,
        // The server's page has taken over, and may have finished loading, but that says
        // nothing about what there is to see. Only `Drawn` or a limit takes the screen down.
        Seen::Title { page: Server, .. } | Seen::Loading(Connect | Server) => now,
        // A page that is not the server gets no screen over it, whatever it reports.
        Seen::Title { page: Other, .. } | Seen::Loading(Other) => false,
        Seen::Drawn | Seen::TimeUp => false,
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
    pub fn page(&self, _page: Page) {}

    /// `page` is asked only where there is a screen: on Android, asking the web view where it
    /// is from this thread would wait for ever.
    pub fn titled(&self, _page: impl FnOnce() -> Page, _title: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    use Page::{Connect, Other, Server};

    /// The dashboard's own order of events: the HTML finishes at once, the title is there, and
    /// only later is anything drawn.
    #[test]
    fn a_cold_start_stays_covered_until_the_server_page_has_drawn() {
        let mut up = true;
        for seen in [
            Seen::Title {
                page: Connect,
                title: TITLE,
            },
            Seen::Loading(Connect),
            Seen::Loading(Server),
            Seen::Title {
                page: Server,
                title: "Conker · Your companion",
            },
            Seen::Loading(Server),
        ] {
            up = covered(up, seen);
            assert!(up, "{seen:?}");
        }
        assert!(!covered(up, Seen::Drawn));
    }

    #[test]
    fn the_connect_page_takes_the_screen_down_for_its_form_and_its_errors() {
        assert!(!covered(
            true,
            Seen::Title {
                page: Connect,
                title: "Conker"
            }
        ));
        // Retry: the page waits again.
        assert!(covered(
            false,
            Seen::Title {
                page: Connect,
                title: TITLE
            }
        ));
    }

    #[test]
    fn no_page_but_the_connect_page_can_put_the_screen_up_and_none_can_keep_it_for_ever() {
        for page in [Server, Other] {
            assert!(!covered(false, Seen::Title { page, title: TITLE }), "{page:?}");
            assert!(!covered(false, Seen::Loading(page)), "{page:?}");
        }
        assert!(!covered(false, Seen::Loading(Connect)));
        assert!(!covered(true, Seen::TimeUp));
    }

    /// Neither over itself nor over "That page isn't your server", which is the Connect page
    /// with the title "Conker".
    #[test]
    fn a_page_that_is_not_the_server_gets_no_screen_over_it() {
        assert!(!covered(true, Seen::Loading(Other)));
        assert!(!covered(true, Seen::Title { page: Other, title: TITLE }));
        assert!(!covered(
            true,
            Seen::Title {
                page: Connect,
                title: "Conker"
            }
        ));
    }

    #[test]
    fn only_a_plain_yes_counts_as_drawn() {
        assert!(drawn("true") && drawn(" true\n"));
        for answer in ["false", "null", "", "\"true\"", "1", "truthy"] {
            assert!(!drawn(answer), "{answer}");
        }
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
        // The question to the server's page is the same text on both sides.
        assert!(rules.contains(&format!("const val DRAWN = \"{DRAWN}\"")));
    }

    /// A Connect page whose script never ran: the screen comes down by itself, and by then
    /// the page shows "Try again", a plain link that needs no script.
    #[test]
    fn a_connect_page_that_never_starts_is_not_left_covered() {
        assert!(!covered(true, Seen::TimeUp));
        let rules = include_str!("../gen/android/app/src/main/java/io/github/conkerai/conker/ServerRules.kt");
        assert!(rules.contains("const val LONGEST_MS = 45000L") && LONGEST.as_millis() == 45000);
        let page = include_str!("../../ui/index.html");
        assert!(page.contains("<p id=\"stuck\">This is taking too long. <a href=\"index.html\">Try again</a></p>"));
        let styles = include_str!("../../ui/connect.css");
        // Shown after the script would have given up (16 s of checking, then LOAD_TIMEOUT)
        // and before the screen comes down.
        assert!(styles.contains("#stuck { visibility: hidden; animation: stuck 0s linear 40s forwards; }"));
        assert!(Duration::from_secs(16) + LIMIT < Duration::from_secs(40) && Duration::from_secs(40) < LONGEST);
    }
}
