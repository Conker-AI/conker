//! The one thing the shell keeps: the server address, as a line of text in the app's own folder.
//! No passwords, tokens or cookies are written here; signing in stays between the web view and
//! the server.

use std::{fs, io, path::Path};

use url::Url;

use crate::address;

const FILE: &str = "server.txt";

/// The saved server, or None when there is none or the file no longer passes the address check.
pub fn read(dir: &Path) -> Option<Url> {
    let text = fs::read_to_string(dir.join(FILE)).ok()?;
    address::normalise(&text).ok()
}

pub fn write(dir: &Path, server: &Url) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    fs::write(dir.join(FILE), address::origin_text(server))
}

pub fn clear(dir: &Path) -> io::Result<()> {
    match fs::remove_file(dir.join(FILE)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("conker-shell-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn saves_reads_and_forgets_the_address() {
        let dir = scratch("roundtrip");
        assert_eq!(read(&dir), None);
        let server = address::normalise("https://example.test:8443/chat").unwrap();
        write(&dir, &server).unwrap();
        assert_eq!(fs::read_to_string(dir.join(FILE)).unwrap(), "https://example.test:8443");
        assert_eq!(read(&dir), Some(server));
        clear(&dir).unwrap();
        assert_eq!(read(&dir), None);
        clear(&dir).unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_tampered_file_is_not_trusted() {
        let dir = scratch("tampered");
        fs::create_dir_all(&dir).unwrap();
        for text in [
            "http://example.test",
            "https://user:pass@example.test",
            "javascript:alert(1)",
            "\u{0}\u{1}",
            "",
        ] {
            fs::write(dir.join(FILE), text).unwrap();
            assert_eq!(read(&dir), None, "{text:?}");
        }
        fs::remove_dir_all(&dir).unwrap();
    }
}
