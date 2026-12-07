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

/// Check the server at this origin. Blocks for up to a few seconds; call it off the main thread.
pub fn check(server: &Url) -> Result<(), ProbeError> {
    // rustls marks ring as deprecated because it has no post-quantum key exchange. It stays for
    // now: it builds for Android with only the NDK, and this request carries nothing private.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let tls = ureq::tls::TlsConfig::builder()
        .unversioned_rustls_crypto_provider(Arc::new(provider))
        .build();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .tls_config(tls)
        .timeout_global(Some(TIMEOUT))
        .https_only(!cfg!(feature = "test-double"))
        // A redirect is an answer, just not the one a Conker server gives.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .user_agent("Conker-Shell")
        .build()
        .into();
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
    use super::*;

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
