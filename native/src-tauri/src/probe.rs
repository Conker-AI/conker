//! Ask an address whether it is a Conker server, before the window is pointed at it.
//!
//! Two public files, no cookies, no sign-in: `/health` must answer 200 and
//! `/manifest.webmanifest` must name the app "Conker". Certificates are checked as usual; there
//! is no way to skip that.

use std::{sync::Arc, time::Duration};

use url::Url;

const TIMEOUT: Duration = Duration::from_secs(8);
/// The manifest is about 1 kB; anything much larger is not it.
const MANIFEST_LIMIT: u64 = 64 * 1024;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum ProbeError {
    /// No answer: wrong name, no network, Tailscale off, or a certificate that does not check out.
    Unreachable,
    /// Something answered, but not a Conker server.
    NotConker,
}

impl ProbeError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Unreachable => "unreachable",
            Self::NotConker => "not_conker",
        }
    }
}

/// True when the text is a web app manifest whose name is exactly "Conker".
pub fn is_conker_manifest(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|manifest| manifest.get("name")?.as_str().map(|name| name == "Conker"))
        .unwrap_or(false)
}

/// The client that asks. One place, so the tests ask exactly as the app does; the only knob is
/// whether plain http is allowed at all, which outside the test double it never is.
fn agent(https_only: bool) -> ureq::Agent {
    // rustls marks ring as deprecated because it has no post-quantum key exchange. It stays for
    // now: it builds for Android with only the NDK, and this request carries nothing private.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let tls = ureq::tls::TlsConfig::builder()
        .unversioned_rustls_crypto_provider(Arc::new(provider))
        .build();
    ureq::Agent::config_builder()
        .tls_config(tls)
        .timeout_global(Some(TIMEOUT))
        .https_only(https_only)
        // A redirect is an answer, just not the one a Conker server gives.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .user_agent("Conker-Shell")
        .build()
        .into()
}

/// Check the server at this origin. Blocks for up to a few seconds; call it off the main thread.
pub fn check(server: &Url) -> Result<(), ProbeError> {
    ask(&agent(!cfg!(feature = "test-double")), server)
}

fn ask(agent: &ureq::Agent, server: &Url) -> Result<(), ProbeError> {
    let get = |path: &str| {
        let target = server.join(path).map_err(|_| ProbeError::Unreachable)?;
        let response = agent.get(target.as_str()).call().map_err(|_| ProbeError::Unreachable)?;
        if response.status().as_u16() == 200 {
            Ok(response)
        } else {
            Err(ProbeError::NotConker)
        }
    };
    get("/health")?;
    let manifest = get("/manifest.webmanifest")?
        .body_mut()
        .with_config()
        .limit(MANIFEST_LIMIT)
        .read_to_string()
        .map_err(|_| ProbeError::NotConker)?;
    if is_conker_manifest(&manifest) {
        Ok(())
    } else {
        Err(ProbeError::NotConker)
    }
}

#[cfg(test)]
mod tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::Mutex,
        thread,
    };

    use super::*;

    const MANIFEST: &str = r#"{"name": "Conker", "start_url": "/"}"#;

    fn reply(status: &str, headers: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}",
            body.len()
        )
    }

    /// A stand-in server on this machine, plain http. `answer` gets the path and returns the
    /// whole reply. Returns its address and the list of paths it was asked for.
    fn stand_in(answer: impl Fn(&str) -> String + Send + 'static) -> (Url, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = Url::parse(&format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port())).unwrap();
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = asked.clone();
        thread::spawn(move || {
            for mut socket in listener.incoming().flatten() {
                let mut request = Vec::new();
                let mut byte = [0u8; 1];
                while !request.ends_with(b"\r\n\r\n") && socket.read(&mut byte).is_ok_and(|read| read == 1) {
                    request.push(byte[0]);
                }
                let request = String::from_utf8_lossy(&request).into_owned();
                let path = request.split(' ').nth(1).unwrap_or("").to_string();
                // Noted before the reply goes out, so the list is complete once the asker has it.
                log.lock().unwrap().push(path.clone());
                let _ = socket.write_all(answer(&path).as_bytes());
            }
        });
        (address, asked)
    }

    /// Ask the stand-in the way the app asks, except that plain http is let through.
    fn asked_over_http(answer: impl Fn(&str) -> String + Send + 'static) -> (Result<(), ProbeError>, Vec<String>) {
        let (address, asked) = stand_in(answer);
        let result = ask(&agent(false), &address);
        let asked = asked.lock().unwrap().clone();
        (result, asked)
    }

    #[test]
    fn a_conker_server_passes() {
        let (result, asked) = asked_over_http(|path| match path {
            "/health" => reply("200 OK", "", r#"{"status": "ok"}"#),
            "/manifest.webmanifest" => reply("200 OK", "", MANIFEST),
            _ => reply("404 Not Found", "", ""),
        });
        assert_eq!(result, Ok(()));
        assert_eq!(asked, ["/health", "/manifest.webmanifest"]);
    }

    #[test]
    fn a_redirect_is_not_followed() {
        // Everything behind the redirect would pass. It must never be asked.
        for status in [
            "301 Moved Permanently",
            "302 Found",
            "307 Temporary Redirect",
            "308 Permanent Redirect",
        ] {
            let (result, asked) = asked_over_http(move |path| match path {
                "/health" => reply(status, "Location: /real-health\r\n", ""),
                "/real-health" => reply("200 OK", "", "{}"),
                "/manifest.webmanifest" => reply("200 OK", "", MANIFEST),
                _ => reply("404 Not Found", "", ""),
            });
            assert_eq!(result, Err(ProbeError::NotConker), "{status}");
            assert_eq!(asked, ["/health"], "{status}");

            let (result, asked) = asked_over_http(move |path| match path {
                "/health" => reply("200 OK", "", "{}"),
                "/manifest.webmanifest" => reply(status, "Location: /real-manifest\r\n", ""),
                "/real-manifest" => reply("200 OK", "", MANIFEST),
                _ => reply("404 Not Found", "", ""),
            });
            assert_eq!(result, Err(ProbeError::NotConker), "{status}");
            assert_eq!(asked, ["/health", "/manifest.webmanifest"], "{status}");
        }
    }

    #[test]
    fn any_answer_but_200_is_not_conker() {
        for status in [
            "204 No Content",
            "206 Partial Content",
            "401 Unauthorized",
            "404 Not Found",
            "500 Internal Server Error",
        ] {
            let (result, asked) = asked_over_http(move |_| reply(status, "", MANIFEST));
            assert_eq!(result, Err(ProbeError::NotConker), "{status}");
            assert_eq!(asked, ["/health"], "{status}");

            let (result, _) = asked_over_http(move |path| match path {
                "/health" => reply("200 OK", "", "{}"),
                _ => reply(status, "", MANIFEST),
            });
            assert_eq!(result, Err(ProbeError::NotConker), "{status}");
        }
    }

    #[test]
    fn a_manifest_far_too_large_is_not_read() {
        // Valid JSON with the right name, so only its size can be what fails it.
        let padded = |pad: usize| format!(r#"{{"name": "Conker", "pad": "{}"}}"#, "x".repeat(pad));
        let (small, large) = (padded(1024), padded(MANIFEST_LIMIT as usize));
        assert!(is_conker_manifest(&large));
        for (manifest, expected) in [(small, Ok(())), (large, Err(ProbeError::NotConker))] {
            let (result, _) = asked_over_http(move |path| match path {
                "/health" => reply("200 OK", "", "{}"),
                _ => reply("200 OK", "", &manifest),
            });
            assert_eq!(result, expected);
        }
    }

    #[test]
    fn plain_http_is_refused_before_anything_is_sent() {
        let (address, asked) = stand_in(|_| reply("200 OK", "", MANIFEST));
        assert_eq!(ask(&agent(true), &address), Err(ProbeError::Unreachable));
        assert!(asked.lock().unwrap().is_empty());
    }

    #[test]
    fn a_certificate_nobody_vouches_for_is_unreachable() {
        // A real TLS server on this machine with a certificate made here a moment ago: right
        // name, valid dates, signed by nobody the app trusts.
        let made = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_string()]).unwrap();
        let key = rustls::pki_types::PrivatePkcs8KeyDer::from(made.signing_key.serialize_der());
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![made.cert.der().clone()], key.into())
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = Url::parse(&format!("https://127.0.0.1:{}", listener.local_addr().unwrap().port())).unwrap();
        let config = Arc::new(config);
        let server = thread::spawn(move || {
            // Two callers: the check, then the same client asked directly for its reason.
            let mut arrived = Vec::new();
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().unwrap();
                let mut tls = rustls::ServerConnection::new(config.clone()).unwrap();
                let mut request = [0u8; 512];
                // Had the app accepted the certificate, its request would arrive here.
                if let Ok(read) = rustls::Stream::new(&mut tls, &mut socket).read(&mut request) {
                    arrived.push(String::from_utf8_lossy(&request[..read]).into_owned());
                }
            }
            arrived
        });
        assert_eq!(check(&address), Err(ProbeError::Unreachable));
        let reason = agent(true)
            .get(address.join("/health").unwrap().as_str())
            .call()
            .unwrap_err()
            .to_string();
        assert!(reason.contains("UnknownIssuer"), "refused, but not for the certificate: {reason}");
        assert_eq!(
            server.join().unwrap(),
            Vec::<String>::new(),
            "a request went out over a connection the app must not trust"
        );
    }

    #[test]
    fn the_real_manifest_shape_passes() {
        assert!(is_conker_manifest(
            r#"{"id": "/", "name": "Conker", "short_name": "Conker", "icons": []}"#
        ));
    }

    #[test]
    fn anything_else_fails() {
        for body in [
            "",
            "<!doctype html><title>Conker</title>",
            "\"Conker\"",
            "[]",
            "{}",
            r#"{"name": "conker"}"#,
            r#"{"name": "Conker "}"#,
            r#"{"name": ["Conker"]}"#,
            r#"{"short_name": "Conker"}"#,
            r#"{"name": "Router login"}"#,
        ] {
            assert!(!is_conker_manifest(body), "{body}");
        }
    }

    #[test]
    fn a_closed_port_is_unreachable() {
        // Port 9 on this machine: nothing listens there, so the connection is refused at once.
        let nowhere = Url::parse(if cfg!(feature = "test-double") {
            "http://127.0.0.1:9"
        } else {
            "https://127.0.0.1:9"
        })
        .unwrap();
        assert_eq!(check(&nowhere), Err(ProbeError::Unreachable));
    }
}
