package com.tribetails.auntieos.web.screens.communicate

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * #2725: on Communicate the owner sees Ask LAINA and the voice choice; an
 * Auntie sees neither. A broadcast carries the voices the owner picked.
 * (Field labels draw upper case, so the choice's label does too.)
 */
@OptIn(ExperimentalTestApi::class)
class LainaRenderTest {

    @BeforeTest
    fun setUp() = BroadcastDraftSession.clear()

    @AfterTest
    fun tearDown() {
        JvmFirestoreFixtures.clear()
        BroadcastDraftSession.clear()
    }

    private fun ComposeUiTest.shown(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.communicateAs(auntie: Boolean) = setContent {
        AuntieAppTheme(themeMode = ThemeMode.DARK) {
            CompositionLocalProvider(LocalIsAuntie provides auntie) { CommunicateScreen() }
        }
    }

    @Test
    fun theOwnerIsOfferedAskLaina() = runDesktopComposeUiTest {
        communicateAs(auntie = false)
        waitUntil(timeoutMillis = 10_000) { shown("Generate draft") }
        assertTrue(shown("Ask LAINA"), "the owner was not offered Ask LAINA")
    }

    @Test
    fun anAuntieIsNeverOfferedLainaNorTheTeachesChoice() = runDesktopComposeUiTest {
        communicateAs(auntie = true)
        waitUntil(timeoutMillis = 10_000) { shown("Generate draft") }
        assertFalse(shown("Ask LAINA"), "an Auntie was offered Ask LAINA")
        onNode(hasText("Broadcast") and hasClickAction()).performClick()
        waitUntil(timeoutMillis = 10_000) { shown("Review broadcast") }
        assertFalse(shown("WHICH VOICE LEARNS FROM THIS MESSAGE"), "an Auntie was offered the voice choice")
    }

    @Test
    fun aBroadcastCarriesTheVoicesTheOwnerPicked() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.callableResponses = mapOf(
            "broadcastMessage" to """{"ok":true,"broadcastId":"b1","recipientCount":2,"perChannel":{"sms":{"sent":2,"skipped":0,"failed":0}}}""",
        )
        communicateAs(auntie = false)
        onNode(hasText("Broadcast") and hasClickAction()).performClick()
        waitUntil(timeoutMillis = 10_000) { shown("Review broadcast") }
        assertTrue(shown("WHICH VOICE LEARNS FROM THIS MESSAGE"), "the owner was not offered the voice choice")
        onNode(hasText("In-app") and hasClickAction()).performScrollTo().performClick()
        onNode(hasText("Text") and hasClickAction()).performScrollTo().performClick()
        onNode(hasSetTextAction() and hasContentDescription("Message")).performScrollTo()
            .performTextReplacement("Walks are back on Monday.")
        onNode(hasText("Both") and hasClickAction()).performScrollTo().performClick()
        waitForIdle()
        onNode(hasText("Review broadcast") and hasClickAction()).performScrollTo().performClick()
        waitUntil(timeoutMillis = 10_000) { shown("Send now") }
        onNode(hasText("Send now") and hasClickAction()).performClick()
        waitUntil(timeoutMillis = 10_000) { JvmFirestoreFixtures.lastCallableName == "broadcastMessage" }
        val payload = Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson!!).jsonObject
        assertEquals(listOf("auntie", "laina"), payload["trainsVoices"]!!.jsonArray.map { it.jsonPrimitive.content })
    }
}
