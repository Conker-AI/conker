package io.github.conkerai.conker

import android.graphics.Bitmap
import android.net.Uri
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
 * Stands in front of wry's chrome client to settle one thing it does not look at: which page is
 * asking for the microphone. wry answers a request by its kind alone, so once Android has
 * given the app the microphone, any page in the web view would get it. Here a request goes on
 * to wry only when the frame that asks is the saved server itself. A page from anywhere else,
 * framed or not, is refused before Android is asked anything.
 *
 * The saved server is the one line the app keeps: src/store.rs writes it to server.txt in the
 * app's data folder, already reduced to scheme, host and port. No file, no microphone.
 *
 * Every other call is handed to wry's client unchanged. The list below is every method wry's
 * client overrides (wry 0.58); a wry update that adds one needs it added here too.
 */
class ServerOnlyChromeClient(
  private val webView: WebView,
  private val wry: WebChromeClient,
) : WebChromeClient() {
  private fun savedServer(): String? = try {
    File(webView.context.dataDir, "server.txt").readText().trim().ifEmpty { null }
  } catch (e: Exception) {
    null
  }

  override fun onPermissionRequest(request: PermissionRequest) {
    val asking = request.origin?.toString()?.trimEnd('/')
    if (asking != null && asking == savedServer()) {
      wry.onPermissionRequest(request)
    } else {
      request.deny()
    }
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

  override fun onReceivedTitle(view: WebView, title: String) = wry.onReceivedTitle(view, title)
}
