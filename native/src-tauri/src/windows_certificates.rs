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

/// Cancel every page load whose certificate fails. If the WebView2 on this machine is too old
/// to report such errors (before 2022) the browser's own warning page stays.
pub fn refuse(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| {
        // SAFETY: plain COM calls on the web view's own thread, with a handler that outlives them.
        unsafe {
            let Ok(core) = webview.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_14>()) else {
                return;
            };
            let handler = ServerCertificateErrorDetectedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetAction(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL)?;
                }
                Ok(())
            }));
            let mut token = 0i64;
            let _ = core.add_ServerCertificateErrorDetected(&handler, &mut token);
        }
    });
}
