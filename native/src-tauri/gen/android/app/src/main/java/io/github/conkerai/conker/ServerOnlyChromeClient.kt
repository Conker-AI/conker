package io.github.conkerai.conker

import android.graphics.Bitmap
import android.net.Uri
import android.os.Message
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import java.io.File

/**
 * Stands in front of wry's chrome client for the things wry does not settle.
 *
 * The microphone. wry answers a request by its kind alone, so once Android has given the app
 * the microphone, any page in the web view would get it. Here a request goes on to wry only
 * when the frame that asks is the saved server itself. A page from anywhere else, framed or
 * not, is refused before Android is asked anything.
 *
 * The saved server is the one line the app keeps: src/store.rs writes it to server.txt in the
 * app's data folder, already reduced to scheme, host and port. No file, no microphone.
 *
 * New windows. There are none (see onCreateWindow).
 *
 * The "Opening Conker…" screen is told what the web view is doing (OpeningCover.kt).
 *
 * Every other call is handed to wry's client unchanged. The list below is every method wry's
 * client overrides (wry 0.58); a wry update that adds one needs it added here too.
 */
class ServerOnlyChromeClient(
  private val webView: RustWebView,
  private val wry: WebChromeClient,
  private val cover: OpeningCover,
) : WebChromeClient() {
  private fun savedServer(): String? = try {
    ServerRules.saved(File(webView.context.dataDir, "server.txt").readText())
  } catch (e: Exception) {
    null
  }

  override fun onPermissionRequest(request: PermissionRequest) {
    if (ServerRules.isServer(request.origin?.toString(), savedServer())) {
      wry.onPermissionRequest(request)
    } else {
      request.deny()
    }
  }

  /**
   * A second window or web view is never made. The web view is left as wry sets it up, without
   * support for several windows, and then Android sends a link or script that asks for a new
   * window (`target="_blank"`, `window.open`) to this one window as an ordinary navigation.
   * That puts it in front of the guard in src/lib.rs like any other link: the server's own
   * pages load here, other sites go to the browser, the rest is dropped. Should that setting
   * ever be switched on, the answer here is still no.
   */
  override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean {
    return false
  }

  // The app has no use for location and does not ask Android for it.
  override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) =
    callback.invoke(origin, false, false)

  override fun onShowCustomView(view: View, callback: CustomViewCallback) = wry.onShowCustomView(view, callback)

  override fun onHideCustomView() = wry.onHideCustomView()

  override fun getDefaultVideoPoster(): Bitmap? = wry.defaultVideoPoster

  override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult): Boolean =
    wry.onJsAlert(view, url, message, result)

  override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult): Boolean =
    wry.onJsConfirm(view, url, message, result)

  override fun onJsPrompt(
    view: WebView,
    url: String,
    message: String,
    defaultValue: String,
    result: JsPromptResult,
  ): Boolean = wry.onJsPrompt(view, url, message, defaultValue, result)

  override fun onShowFileChooser(
    webView: WebView,
    filePathCallback: ValueCallback<Array<Uri>>,
    fileChooserParams: FileChooserParams,
  ): Boolean = wry.onShowFileChooser(webView, filePathCallback, fileChooserParams)

  override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean = wry.onConsoleMessage(consoleMessage)

  private fun page(): ServerRules.Page = ServerRules.page(webView.url, savedServer())

  init {
    // The opening screen's question to the server's page. The page is read, never told: the
    // answer comes back as text and only "true" counts, and only while the web view is still
    // on the server. Then the web view is asked to say when that state is on the screen.
    cover.ask = { drawn ->
      if (page() == ServerRules.Page.SERVER) {
        webView.evaluateJavascript(ServerRules.DRAWN) { answer ->
          if (ServerRules.drawn(answer) && page() == ServerRules.Page.SERVER) {
            webView.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
              override fun onComplete(requestId: Long) = drawn()
            })
          }
        }
      }
    }
  }

  override fun onReceivedTitle(view: WebView, title: String) {
    cover.titled(page(), title)
    wry.onReceivedTitle(view, title)
  }

  // Not one of wry's: only the opening screen wants to know.
  override fun onProgressChanged(view: WebView, progress: Int) = cover.loading(page())
}
