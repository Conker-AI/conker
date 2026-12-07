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
  fun aColdStartStaysCoveredUntilTheServerPageHasLoaded() {
    var up = true
    up = ServerRules.coveredAfterTitle(up, ours = true, title = ServerRules.OPENING)
    up = ServerRules.coveredAfterLoad(up, ours = true)
    up = ServerRules.coveredAfterTitle(up, ours = false, title = "Conker · Your companion")
    assertTrue(up)
    assertFalse(ServerRules.coveredAfterLoad(up, ours = false))
  }

  @Test
  fun theConnectPageTakesTheScreenDownForItsFormAndItsErrors() {
    assertFalse(ServerRules.coveredAfterTitle(true, ours = true, title = "Conker"))
    assertFalse(ServerRules.coveredAfterTitle(true, ours = true, title = null))
    // Retry: the page waits again.
    assertTrue(ServerRules.coveredAfterTitle(false, ours = true, title = ServerRules.OPENING))
  }

  @Test
  fun aServerPageCannotPutTheScreenUp() {
    assertFalse(ServerRules.coveredAfterTitle(false, ours = false, title = ServerRules.OPENING))
    assertFalse(ServerRules.coveredAfterLoad(false, ours = true))
    assertFalse(ServerRules.coveredAfterLoad(false, ours = false))
  }
}
