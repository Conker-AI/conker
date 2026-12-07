//! The server address the owner types: checked and reduced to an origin (`https://host[:port]`).
//!
//! Everything the shell later trusts (the saved file, the navigation guard, the server check)
//! goes through [`normalise`], so a hostile or sloppy address is refused in one place.

use url::{Host, Url};

/// Longest address worth looking at; a DNS name is at most 253 characters.
const MAX_INPUT: usize = 300;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum AddressError {
    /// Nothing was typed.
    Empty,
    /// Not an address at all, or one with parts the shell refuses (spaces, `\`, `%`, port 0).
    Invalid,
    /// A scheme other than https.
    NotHttps,
    /// `user:password@host`. The shell never stores or sends credentials.
    Credentials,
}

impl AddressError {
    /// The code the Connect page turns into words.
    pub fn code(self) -> &'static str {
        match self {
            Self::Empty => "empty",
            Self::Invalid => "invalid",
            Self::NotHttps => "not_https",
            Self::Credentials => "credentials",
        }
    }
}

/// Turn what was typed into the server's origin. A bare host gets `https://`; path, query and
/// fragment are dropped; anything that is not a plain https origin is refused.
pub fn normalise(input: &str) -> Result<Url, AddressError> {
    let text = input.trim();
    if text.is_empty() {
        return Err(AddressError::Empty);
    }
    // The URL parser forgives these (it strips tabs and newlines and reads `\` as `/`), which is
    // how `https://good.test\@bad.test` ends up somewhere the owner did not type.
    if text.len() > MAX_INPUT || text.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\') {
        return Err(AddressError::Invalid);
    }
    // "host", "host:port" and "host/path" get https; only a real "scheme://" prefix counts as one.
    let typed_scheme = text
        .split_once("://")
        .map(|(scheme, _)| scheme)
        .filter(|scheme| scheme.chars().all(scheme_char));
    let with_scheme = if typed_scheme.is_some() {
        text.to_owned()
    } else {
        format!("https://{text}")
    };
    let (scheme, rest) = with_scheme.split_once("://").ok_or(AddressError::Invalid)?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    if authority.contains('@') {
        return Err(AddressError::Credentials);
    }
    if !scheme.eq_ignore_ascii_case("https") && !(cfg!(feature = "test-double") && scheme.eq_ignore_ascii_case("http")) {
        return Err(AddressError::NotHttps);
    }
    // Checked on the text, because the parser would skip the extra slash in `https:///host`.
    if authority.is_empty() || authority.contains('%') {
        return Err(AddressError::Invalid);
    }
    let parsed = Url::parse(&with_scheme).map_err(|_| AddressError::Invalid)?;
    if !scheme_allowed(&parsed) {
        return Err(AddressError::NotHttps);
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AddressError::Credentials);
    }
    let host = match parsed.host() {
        Some(Host::Domain(name)) if !name.is_empty() => name.to_owned(),
        Some(Host::Ipv4(ip)) => ip.to_string(),
        Some(Host::Ipv6(ip)) => format!("[{ip}]"),
        _ => return Err(AddressError::Invalid),
    };
    let port = match parsed.port() {
        Some(0) => return Err(AddressError::Invalid),
        Some(port) => format!(":{port}"),
        None => String::new(),
    };
    // Rebuilt from the parsed parts, so nothing else from the input survives.
    Url::parse(&format!("{}://{host}{port}", parsed.scheme())).map_err(|_| AddressError::Invalid)
}

/// The origin as saved and shown: `https://host[:port]`, no trailing slash.
pub fn origin_text(server: &Url) -> String {
    server.as_str().trim_end_matches('/').to_owned()
}

fn scheme_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')
}

#[cfg(not(feature = "test-double"))]
fn scheme_allowed(url: &Url) -> bool {
    url.scheme() == "https"
}

/// Emulator smoke tests only (never a release build, see lib.rs): plain http to this machine.
#[cfg(feature = "test-double")]
fn scheme_allowed(url: &Url) -> bool {
    const LOOPBACK: [&str; 3] = ["127.0.0.1", "10.0.2.2", "localhost"];
    url.scheme() == "https" || (url.scheme() == "http" && url.host_str().is_some_and(|host| LOOPBACK.contains(&host)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(input: &str) -> String {
        origin_text(&normalise(input).unwrap_or_else(|error| panic!("{input:?} refused: {error:?}")))
    }

    #[test]
    fn plain_addresses_become_an_https_origin() {
        assert_eq!(ok("example.test"), "https://example.test");
        assert_eq!(ok("  https://example.test/  "), "https://example.test");
        assert_eq!(ok("HTTPS://Example.TEST"), "https://example.test");
        assert_eq!(ok("example.test:8443"), "https://example.test:8443");
        assert_eq!(ok("https://example.test:443"), "https://example.test");
        assert_eq!(ok("https://conker.example.test"), "https://conker.example.test");
        assert_eq!(ok("https://[2001:db8::1]:8443"), "https://[2001:db8::1]:8443");
        assert_eq!(ok("https://192.0.2.7"), "https://192.0.2.7");
    }

    #[test]
    fn path_query_and_fragment_are_dropped() {
        assert_eq!(ok("https://example.test/chat/1?tab=2#top"), "https://example.test");
        assert_eq!(ok("example.test:8443/a/b?c=d#e"), "https://example.test:8443");
        assert_eq!(ok("https://example.test?next=https://evil.test"), "https://example.test");
        assert_eq!(ok("https://example.test#@evil.test"), "https://example.test");
        assert_eq!(ok("https://example.test/@evil.test"), "https://example.test");
    }

    #[test]
    fn international_names_are_saved_in_ascii() {
        assert_eq!(ok("https://exämple.test"), "https://xn--exmple-cua.test");
    }

    #[test]
    fn nothing_typed_is_its_own_error() {
        assert_eq!(normalise(""), Err(AddressError::Empty));
        assert_eq!(normalise("   \t "), Err(AddressError::Empty));
    }

    #[test]
    fn only_https_is_accepted() {
        for input in [
            "http://example.test",
            "ftp://example.test",
            "ws://example.test",
            "file:///etc/passwd",
            "tauri://localhost",
            "intent://example.test",
            "content://example.test",
        ] {
            assert_eq!(normalise(input), Err(AddressError::NotHttps), "{input}");
        }
    }

    #[test]
    fn scheme_tricks_without_slashes_are_refused() {
        for input in [
            "javascript:alert(1)",
            "data:text/html,<p>x</p>",
            "http:example.test",
            "https:example.test",
            "about:blank",
            "://example.test",
            "example.test://evil.test",
        ] {
            assert!(normalise(input).is_err(), "{input}");
        }
        // A "://" later in the text is part of the query, not a scheme.
        assert_eq!(ok("example.test?next=https://evil.test"), "https://example.test");
    }

    #[test]
    fn credentials_are_refused() {
        for input in [
            "https://user:pass@example.test",
            "https://user@example.test",
            "https://@example.test",
            "https://:@example.test",
            "https://example.test@evil.test",
            "https://example.test:443@evil.test",
            "user:pass@example.test",
            "mailto:owner@example.test",
        ] {
            assert_eq!(normalise(input), Err(AddressError::Credentials), "{input}");
        }
    }

    #[test]
    fn parser_confusion_is_refused() {
        for input in [
            "https://example.test\\@evil.test",
            "https://example.test\\.evil.test",
            "https://exa\tmple.test",
            "https://example.test\n.evil.test",
            "https://example .test",
            "https://example.test\u{0}",
            "https://example.test%2f@evil.test",
            "https://exa%6dple.test",
            "https://example.test%00.evil.test",
        ] {
            assert!(normalise(input).is_err(), "{input:?}");
        }
    }

    #[test]
    fn broken_hosts_and_ports_are_refused() {
        for input in [
            "https://",
            "https:///chat",
            "https://?x=1",
            "https://example.test:0",
            "https://example.test:99999",
            "https://example.test:port",
            "https://exa<mple.test",
            "https://[::1",
        ] {
            assert_eq!(normalise(input), Err(AddressError::Invalid), "{input}");
        }
        assert_eq!(normalise(&format!("https://{}.test", "a".repeat(400))), Err(AddressError::Invalid));
    }

    #[test]
    fn the_result_is_only_an_origin() {
        let server = normalise("https://example.test:8443/a?b#c").unwrap();
        assert_eq!((server.path(), server.query(), server.fragment()), ("/", None, None));
        assert_eq!((server.username(), server.password()), ("", None));
    }

    #[cfg(feature = "test-double")]
    #[test]
    fn the_test_double_feature_only_adds_this_machine() {
        assert_eq!(ok("http://10.0.2.2:8765"), "http://10.0.2.2:8765");
        assert_eq!(ok("http://127.0.0.1:8765/x"), "http://127.0.0.1:8765");
        assert_eq!(normalise("http://example.test"), Err(AddressError::NotHttps));
        assert_eq!(normalise("http://192.0.2.7"), Err(AddressError::NotHttps));
    }
}
