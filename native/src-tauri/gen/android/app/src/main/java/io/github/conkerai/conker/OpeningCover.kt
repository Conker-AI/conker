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
 * frame until the server's page has loaded.
 *
 * The Connect page shows the same thing, but a web view has nothing to show before it has
 * started, and nothing again between the moment the server's page takes over and the moment it
 * has drawn itself. On a slow phone that is seconds of blank screen. This plain view lies over
 * the web view for that time. When it is up is ServerRules' decision; it starts up.
 *
 * It is laid out like ui/connect.css (top padding max(1.5rem, 10vh), a 4rem logo, a 1.5rem bold
 * heading 1rem below), so taking it away from over the waiting Connect page changes nothing.
 */
class OpeningCover(private val activity: Activity) {
  private val main = Handler(Looper.getMainLooper())
  private var view: View? = null
  private var covered = true
  private var limited = false
  private val timeUp = Runnable { set(false) }

  /** Put the view (back) on top if the screen is up. wry replaces the window's content once. */
  fun onTop() {
    if (!covered) return
    val shown = view ?: build().also { view = it }
    if (shown.parent == null) activity.addContentView(shown, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    shown.bringToFront()
  }

  fun titled(ours: Boolean, title: String?) = set(ServerRules.coveredAfterTitle(covered, ours, title))

  fun loading(ours: Boolean, progress: Int) {
    if (progress >= 100) {
      set(ServerRules.coveredAfterLoad(covered, ours))
    } else if (!ours && covered && !limited) {
      // A server page that never finishes is at least visible after a while.
      limited = true
      main.postDelayed(timeUp, ServerRules.LIMIT_MS)
    }
  }

  private fun set(next: Boolean) {
    if (next == covered) return
    covered = next
    limited = false
    main.removeCallbacks(timeUp)
    if (next) {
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
}
