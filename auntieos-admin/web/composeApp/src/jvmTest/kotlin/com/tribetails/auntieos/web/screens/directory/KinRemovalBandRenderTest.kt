package com.tribetails.auntieos.web.screens.directory

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.Kin
import com.tribetails.auntieos.web.data.TestMode
import com.tribetails.auntieos.web.data.listKinRemovalPayload
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #2542: a Kin whose household asked to remove it shows a "Removal requested"
 * band on its own page, with who asked and when, the reason, and Archive and
 * Decline, as on admin web. Before, the desktop Kin page said nothing and the
 * owner had to go to Bookings to answer.
 */
@OptIn(ExperimentalTestApi::class)
class KinRemovalBandRenderTest {

    @AfterTest
    fun tearDown() {
        JvmFirestoreFixtures.clear()
        FirestoreClient.setSessionTestMode(TestMode.OFF)
    }

    private val biscuit = """{"id":"kf1_k1","kinfolkId":"kf1","kinId":"k1","flatKinId":"flat1","kinName":"Biscuit",
        "reason":"Rehomed with family","status":"pending","requestedAtMs":1793642400000,"resolvedAtMs":null,"resolutionNote":null}"""

    private fun seed(list: String) {
        JvmFirestoreFixtures.businessSettings = BusinessSettings(timeZone = "America/Chicago")
        JvmFirestoreFixtures.kinByKinfolk = mapOf("kf1" to listOf(Kin(_id = "flat1", kinfolkId = "kf1", name = "Biscuit")))
        JvmFirestoreFixtures.callableResponses = mapOf(
            "listKinRemovalRequests" to list,
            "resolveKinRemovalRequest" to """{"ok":true,"decision":"archive","request":${biscuit.replace("\"pending\"", "\"archived\"")},
                "flatArchived":true,"familyArchived":true,"householdNotified":false,"notice":{"told":false,"reason":"household_notices_off","name":null,"channels":[]}}""",
        )
    }

    private fun ComposeUiTest.showKin() {
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                KinViewScreen(kinfolkId = "kf1", kinId = "flat1", onBack = {}, onEdit = {})
            }
        }
    }

    private fun ComposeUiTest.shows(text: String, substring: Boolean = false) =
        onAllNodesWithText(text, substring = substring, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun sent(name: String) = JvmFirestoreFixtures.callablePayloads.filter { it.first == name }

    @Test
    fun theListAsksForThisKinOnlyAndTheWholeQueueAsksForAll() {
        assertEquals("{}", listKinRemovalPayload(null))
        assertEquals("{}", listKinRemovalPayload("  "))
        assertEquals("flat1", Json.parseToJsonElement(listKinRemovalPayload(" flat1 ")).jsonObject["flatKinId"]!!.jsonPrimitive.content)
    }

    @Test
    fun aWaitingRequestShowsTheBandAndArchiveAnswersItAfterTheConfirm() = runDesktopComposeUiTest {
        seed("""{"requests":[$biscuit]}""")
        showKin()
        waitUntil(timeoutMillis = 10_000) { shows("Removal requested") }

        assertEquals("flat1", Json.parseToJsonElement(sent("listKinRemovalRequests").first().second).jsonObject["flatKinId"]!!.jsonPrimitive.content)
        assertTrue(shows("The household asked on", substring = true))
        assertTrue(shows("Reason: Rehomed with family", substring = true))

        onNodeWithText("Archive", useUnmergedTree = true).performClick()
        waitForIdle()
        assertTrue(shows("Archive Biscuit"))
        assertTrue(sent("resolveKinRemovalRequest").isEmpty(), "nothing is sent until the confirm")
        onNodeWithText("Archive it", useUnmergedTree = true).performClick()

        waitUntil(timeoutMillis = 10_000) { shows("Biscuit is archived. Nobody was told: notices to households are off in Settings.") }
        assertTrue(!shows("Removal requested"), "the answered request leaves the band")
        val body = Json.parseToJsonElement(sent("resolveKinRemovalRequest").single().second).jsonObject
        assertEquals("kf1_k1", body["requestId"]!!.jsonPrimitive.content)
        assertEquals("archive", body["decision"]!!.jsonPrimitive.content)
    }

    @Test
    fun nothingWaitingDrawsNoBand() = runDesktopComposeUiTest {
        seed("""{"requests":[]}""")
        showKin()
        waitUntil(timeoutMillis = 10_000) { sent("listKinRemovalRequests").isNotEmpty() && !shows("Checking for a removal request…") }
        assertTrue(!shows("Removal requested"))
    }

    @Test
    fun aFailedCheckSaysSoWithRetry() = runDesktopComposeUiTest {
        seed("""{"requests":[]}""")
        JvmFirestoreFixtures.callableErrors = mapOf("listKinRemovalRequests" to "The server could not be reached. Try again in a moment.")
        showKin()
        waitUntil(timeoutMillis = 10_000) { shows("Couldn't check for a removal request") }
        assertTrue(shows("Retry"))
    }

    @Test
    fun aSandboxSessionReadsNothing() = runDesktopComposeUiTest {
        FirestoreClient.setSessionTestMode(TestMode(active = true, testTribeId = "kf1"))
        seed("""{"requests":[$biscuit]}""")
        showKin()
        waitUntil(timeoutMillis = 10_000) { shows("Biscuit") }
        waitForIdle()
        assertTrue(sent("listKinRemovalRequests").isEmpty())
        assertTrue(!shows("Removal requested"))
    }
}
