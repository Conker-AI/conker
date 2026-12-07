package io.github.conkerai.conker

import android.content.res.Configuration
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private val cover by lazy { OpeningCover(this) }
  private var webView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Before there is a web view at all: the first frame is already "Opening Conker…".
    cover.onTop()
  }

  // wry gives the web view its own chrome client right after this call, and makes the web view
  // the window's whole content, in the same turn of the main thread. Ours goes in front of
  // wry's on the next turn, before any page has loaded, and the opening screen back on top.
  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    // What an empty web view shows, and a page that has not drawn yet: the page's own
    // background, light or dark, instead of white.
    webView.setBackgroundColor(getColor(R.color.conker_background))
    Handler(Looper.getMainLooper()).post {
      val wry = RustWebChromeClient(this, (webView as RustWebView).id)
      webView.webChromeClient = ServerOnlyChromeClient(webView, wry, cover)
      cover.onTop()
    }
  }

  // The phone switched between light and dark while the app was open.
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    webView?.setBackgroundColor(getColor(R.color.conker_background))
  }
}
