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

  /** How long a server page may take to draw something before the opening screen gets out of its way. */
  const val LIMIT_MS = 15000L

  /** The longest the opening screen stays up in one go, whoever keeps it there (src/opening.rs). */
  const val LONGEST_MS = 45000L

  /**
   * Asked of the server's page while the opening screen is up: has it drawn anything yet? The
   * page is only read; it is given nothing to call. The same text as DRAWN in src/opening.rs.
   */
  const val DRAWN = "(function(){try{return 'PerformancePaintTiming' in window?performance.getEntriesByName('first-contentful-paint').length>0:document.readyState==='complete'}catch(e){return document.readyState==='complete'}})()"

  /** The web view's answer to DRAWN, as it hands it over. Only a plain yes counts. */
  fun drawn(answer: String?): Boolean = answer?.trim() == "true"

  /** Whose page the web view is on. */
  enum class Page { CONNECT, SERVER, OTHER }

  /** The page shipped in the app, as the web view names it (src/navigation.rs). */
  private const val CONNECT_PAGE = "https://tauri.localhost/"

  /** The one line src/store.rs keeps in server.txt: scheme, host and port. Null for none. */
  fun saved(text: String?): String? = text?.trim()?.ifEmpty { null }

  /** Is the frame that asks for something (its origin, as the web view gives it) the saved server? */
  fun isServer(origin: String?, saved: String?): Boolean = saved != null && origin?.trimEnd('/') == saved

  fun isConnectPage(address: String?): Boolean = address != null && address.startsWith(CONNECT_PAGE)

  /** Scheme, host and port of an address, written the way server.txt has them. Null if it has none. */
  fun origin(address: String?): String? = try {
    val parsed = java.net.URI(address ?: "")
    val (scheme, host) = parsed.scheme to parsed.host
    if (scheme == null || host == null) null else scheme + "://" + host + (if (parsed.port >= 0) ":" + parsed.port else "")
  } catch (e: Exception) {
    null
  }

  fun page(address: String?, saved: String?): Page = when {
    isConnectPage(address) -> Page.CONNECT
    isServer(origin(address), saved) -> Page.SERVER
    else -> Page.OTHER
  }

  /**
   * Is the opening screen up after a page set its title? The Connect page decides while it is
   * the page: up while it waits, down for its form and its errors. A server page's title
   * changes nothing, and a page that is neither gets no screen over it. (`covered` in
   * src/opening.rs is the same rule.)
   */
  fun coveredAfterTitle(now: Boolean, page: Page, title: String?): Boolean = when (page) {
    Page.CONNECT -> title == OPENING
    Page.SERVER -> now
    Page.OTHER -> false
  }

  /**
   * And while a page loads or once it has: nothing changes for the server's page, which may
   * have "finished loading" long before it has drawn anything. Only its yes to DRAWN, or a
   * time limit, takes the screen down (OpeningCover.kt).
   */
  fun coveredAfterLoad(now: Boolean, page: Page): Boolean = page != Page.OTHER && now
}
