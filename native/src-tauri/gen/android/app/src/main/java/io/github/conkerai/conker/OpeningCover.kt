package io.github.conkerai.conker

import android.app.Activity
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * "Opening Conker…": the logo and those words over the whole window, from the app's first
 * frame until the server's page has drawn something.
 *
 * The Connect page shows the same thing, but a web view has nothing to show before it has
 * started, and nothing again between the moment the server's page takes over and the moment it
 * has drawn itself. Conker's dashboard arrives as an empty page that a script fills in a second
 * or two later, so that is seconds of blank screen, white at first. This plain view lies over
 * the web view for that time. When it is up is ServerRules' decision; it starts up.
 *
 * While it is up over a page of the server, that page is asked ten times a second whether it
 * has drawn (`ask`, set by ServerOnlyChromeClient); the first yes takes the view away. Two time
 * limits make sure it never stays for good.
 *
 * It is laid out like ui/connect.css (top padding max(1.5rem, 10vh), a 4rem logo, a 1.5rem bold
 * heading 1rem below), so taking it away from over the waiting Connect page changes nothing.
 */
class OpeningCover(private val activity: Activity) {
  private val main = Handler(Looper.getMainLooper())
  private var view: View? = null
  private var covered = true
  private var asking = false
  private val timeUp = Runnable { set(false) }
  private val longest = Runnable { set(false) }
  private val askAgain = Runnable { keepAsking() }

  /**
   * Asks the server's page whether it has drawn anything and calls back if it has, and the
   * web view has put that on the screen. Does nothing while the page is not the server's.
   */
  var ask: ((drawn: () -> Unit) -> Unit)? = null

  init {
    main.postDelayed(longest, ServerRules.LONGEST_MS)
  }

  /** Put the view (back) on top if the screen is up. wry replaces the window's content once. */
  fun onTop() {
    if (!covered) return
    val shown = view ?: build().also { view = it }
    if (shown.parent == null) activity.addContentView(shown, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    shown.bringToFront()
  }

  fun titled(page: ServerRules.Page, title: String?) {
    set(ServerRules.coveredAfterTitle(covered, page, title))
    if (page == ServerRules.Page.SERVER) server()
  }

  /** A page is loading or has loaded. */
  fun loading(page: ServerRules.Page) {
    set(ServerRules.coveredAfterLoad(covered, page))
    if (page == ServerRules.Page.SERVER) server()
  }

  /** The web view is on a page of the server: start its time limit and ask whether it has drawn. */
  private fun server() {
    if (!covered || asking) return
    asking = true
    // A server page that never draws is at least visible after a while.
    main.postDelayed(timeUp, ServerRules.LIMIT_MS)
    keepAsking()
  }

  private fun keepAsking() {
    if (!covered || !asking) return
    ask?.invoke { set(false) }
    main.postDelayed(askAgain, ASK_EVERY_MS)
  }

  private fun set(next: Boolean) {
    if (next == covered) return
    covered = next
    asking = false
    for (pending in listOf(timeUp, longest, askAgain)) main.removeCallbacks(pending)
    if (next) {
      main.postDelayed(longest, ServerRules.LONGEST_MS)
      onTop()
    } else {
      // Built again next time, with the colours of whatever theme the phone is in by then.
      view?.let { (it.parent as? ViewGroup)?.removeView(it) }
      view = null
    }
  }

  private fun build(): View {
    val metrics = activity.resources.displayMetrics
    fun dp(value: Int) = (value * metrics.density).toInt()
    val logo = ImageView(activity).apply {
      setImageResource(R.drawable.conker)
      layoutParams = LinearLayout.LayoutParams(dp(64), dp(64))
    }
    val words = TextView(activity).apply {
      text = ServerRules.OPENING
      setTextColor(activity.getColor(R.color.conker_text))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      layoutParams = LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(16) }
    }
    return LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setBackgroundColor(activity.getColor(R.color.conker_background))
      setPadding(dp(24), maxOf(dp(24), metrics.heightPixels / 10), dp(24), dp(24))
      // Touches stop here: what is underneath cannot be pressed while it cannot be seen.
      isClickable = true
      addView(logo)
      addView(words)
    }
  }

  private companion object {
    const val ASK_EVERY_MS = 100L
  }
}
