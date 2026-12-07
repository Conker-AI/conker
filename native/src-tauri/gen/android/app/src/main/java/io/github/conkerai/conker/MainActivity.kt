package io.github.conkerai.conker

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  // wry gives the web view its own chrome client right after this call, in the same turn of
  // the main thread. Ours goes in front of it on the next turn, before any page has loaded.
  override fun onWebViewCreate(webView: WebView) {
    Handler(Looper.getMainLooper()).post {
      val wry = RustWebChromeClient(this, (webView as RustWebView).id)
      webView.webChromeClient = ServerOnlyChromeClient(webView, wry)
    }
  }
}
