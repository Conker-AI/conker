package io.github.conkerai.conker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Runs without a device: `gradlew testUniversalDebugUnitTest` (native/README.md, "Tests"). */
class ServerRulesTest {
  private val saved = "https://example.test"

  @Test
  fun theSavedLineIsReadWithoutItsLineBreak() {
    assertEquals(saved, ServerRules.saved("https://example.test\n"))
    assertNull(ServerRules.saved(""))
    assertNull(ServerRules.saved("  \n"))
    assertNull(ServerRules.saved(null))
  }

  @Test
  fun onlyTheSavedServerMayAskForTheMicrophone() {
    assertTrue(ServerRules.isServer("https://example.test/", saved))
    assertTrue(ServerRules.isServer("https://example.test", saved))
    for (other in listOf(
      "https://example.test:8443/",
      "http://example.test/",
      "https://example.test.evil.test/",
      "https://evil.test/",
      "https://tauri.localhost/",
      "null",
      "",
      null,
    )) {
      assertFalse(other, ServerRules.isServer(other, saved))
    }
    // No saved server, nobody may ask: not even a page that names none either.
    assertFalse(ServerRules.isServer("https://example.test/", null))
    assertFalse(ServerRules.isServer(null, null))
  }

  @Test
  fun theConnectPageIsOnlyThePageShippedInTheApp() {
    assertTrue(ServerRules.isConnectPage("https://tauri.localhost/index.html"))
    assertTrue(ServerRules.isConnectPage("https://tauri.localhost/index.html#stopped"))
    assertFalse(ServerRules.isConnectPage("http://tauri.localhost/index.html"))
    assertFalse(ServerRules.isConnectPage("https://tauri.localhost.evil.test/"))
    assertFalse(ServerRules.isConnectPage("https://tauri.localhost:1/"))
    assertFalse(ServerRules.isConnectPage("https://example.test/"))
    assertFalse(ServerRules.isConnectPage(null))
  }

  @Test
  fun aPageIsTheServersOnlyByItsSchemeHostAndPort() {
    assertEquals(ServerRules.Page.CONNECT, ServerRules.page("https://tauri.localhost/index.html#stopped", saved))
    assertEquals(ServerRules.Page.SERVER, ServerRules.page("https://example.test/chat?x=1#top", saved))
    assertEquals(ServerRules.Page.SERVER, ServerRules.page("http://localhost:8791/", "http://localhost:8791"))
    for (other in listOf(
      "https://example.test:8443/",
      "http://example.test/",
      "https://example.test.evil.test/",
      "https://sub.example.test/",
      "https://example.test@evil.test/",
      "https://evil.test/https://example.test",
      "about:blank",
      "data:text/html,hello",
      "not an address",
      "",
      null,
    )) {
      assertEquals(other, ServerRules.Page.OTHER, ServerRules.page(other, saved))
    }
    // Nothing saved: no page is the server's.
    assertEquals(ServerRules.Page.OTHER, ServerRules.page("https://example.test/", null))
  }

  /** The dashboard's order of events: loaded at once, titled, and only later anything drawn. */
  @Test
  fun aColdStartStaysCoveredUntilTheServerPageHasDrawn() {
    var up = true
    up = ServerRules.coveredAfterTitle(up, ServerRules.Page.CONNECT, ServerRules.OPENING)
    up = ServerRules.coveredAfterLoad(up, ServerRules.Page.CONNECT)
    up = ServerRules.coveredAfterLoad(up, ServerRules.Page.SERVER)
    up = ServerRules.coveredAfterTitle(up, ServerRules.Page.SERVER, "Conker · Your companion")
    up = ServerRules.coveredAfterLoad(up, ServerRules.Page.SERVER)
    assertTrue(up)
    // What takes it down is the page's own yes, and nothing that merely looks like one.
    assertTrue(ServerRules.drawn("true"))
    for (answer in listOf("false", "null", "", "\"true\"", "1", null)) assertFalse(answer, ServerRules.drawn(answer))
  }

  @Test
  fun theConnectPageTakesTheScreenDownForItsFormAndItsErrors() {
    assertFalse(ServerRules.coveredAfterTitle(true, ServerRules.Page.CONNECT, "Conker"))
    assertFalse(ServerRules.coveredAfterTitle(true, ServerRules.Page.CONNECT, null))
    // Retry: the page waits again.
    assertTrue(ServerRules.coveredAfterTitle(false, ServerRules.Page.CONNECT, ServerRules.OPENING))
  }

  @Test
  fun noPageButTheConnectPageCanPutTheScreenUp() {
    for (page in listOf(ServerRules.Page.SERVER, ServerRules.Page.OTHER)) {
      assertFalse(ServerRules.coveredAfterTitle(false, page, ServerRules.OPENING))
      assertFalse(ServerRules.coveredAfterLoad(false, page))
    }
    assertFalse(ServerRules.coveredAfterLoad(false, ServerRules.Page.CONNECT))
  }

  @Test
  fun aPageThatIsNotTheServerGetsNoScreenOverIt() {
    assertFalse(ServerRules.coveredAfterLoad(true, ServerRules.Page.OTHER))
    assertFalse(ServerRules.coveredAfterTitle(true, ServerRules.Page.OTHER, ServerRules.OPENING))
  }
}
