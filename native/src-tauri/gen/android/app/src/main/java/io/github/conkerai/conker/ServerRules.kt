package io.github.conkerai.conker

/**
 * The decisions the Android side makes by itself. No Android classes in here, so the tests in
 * app/src/test (ServerRulesTest.kt) run on any machine with `gradlew testUniversalDebugUnitTest`.
 *
 * Whether a link may load is not decided here: that is the guard in src/lib.rs, the same one
 * for every platform.
 */
object ServerRules {
  /** The Connect page's title while it waits for the server (src/opening.rs has the same). */
  const val OPENING = "Opening Conker…"

  /** How long a server page may take to finish before the opening screen gets out of its way. */
  const val LIMIT_MS = 15000L

  /** The page shipped in the app, as the web view names it (src/navigation.rs). */
  private const val CONNECT_PAGE = "https://tauri.localhost/"

  /** The one line src/store.rs keeps in server.txt: scheme, host and port. Null for none. */
  fun saved(text: String?): String? = text?.trim()?.ifEmpty { null }

  /** Is the frame that asks for something (its origin, as the web view gives it) the saved server? */
  fun isServer(origin: String?, saved: String?): Boolean = saved != null && origin?.trimEnd('/') == saved

  fun isConnectPage(address: String?): Boolean = address != null && address.startsWith(CONNECT_PAGE)

  /**
   * Is the opening screen up after a page set its title? The Connect page decides while it is
   * the page: up while it waits, down for its form and its errors. A server page's title
   * changes nothing. (`covered` in src/opening.rs is the same rule.)
   */
  fun coveredAfterTitle(now: Boolean, ours: Boolean, title: String?): Boolean = if (ours) title == OPENING else now

  /** And after a page finished loading: a server page that has loaded takes the screen down. */
  fun coveredAfterLoad(now: Boolean, ours: Boolean): Boolean = ours && now
}
