//! Windows only: no way past a certificate error.
//!
//! Left alone, WebView2 shows the browser's warning page for a certificate it does not trust,
//! with an "Advanced" button and a link that loads the site anyway. This shell wraps a signed-in
//! app, so that link must not exist: the page load is cancelled instead. (On Android the web
//! view cancels such a load by itself; nothing there offers to continue.)

use tauri::WebviewWindow;
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{ICoreWebView2_14, COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL},
    ServerCertificateErrorDetectedEventHandler,
};
use windows_core::Interface;

/// Cancel every page load whose certificate fails, and tell `done` whether that is now in
/// place. It is not when the WebView2 on this machine is too old to report such errors (before
/// 2022) or will not take the handler; then the warning page with its way through would stay,
/// so the caller must not show a server at all (`Shell::certificates` in lib.rs).
///
/// `done` runs before this returns when called on the main thread, as lib.rs does. If it never
/// runs, the caller's answer stays what it started as, which is "not in place".
pub fn refuse(window: &WebviewWindow, done: impl FnOnce(bool) + Send + 'static) {
    let _ = window.with_webview(move |webview| {
        // SAFETY: plain COM calls on the web view's own thread, with a handler that outlives them.
        let registered = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_14>())
                .and_then(|core| {
                    let handler = ServerCertificateErrorDetectedEventHandler::create(Box::new(|_, args| {
                        if let Some(args) = args {
                            args.SetAction(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL)?;
                        }
                        Ok(())
                    }));
                    let mut token = 0i64;
                    core.add_ServerCertificateErrorDetected(&handler, &mut token)
                })
        };
        done(registered.is_ok());
    });
}
