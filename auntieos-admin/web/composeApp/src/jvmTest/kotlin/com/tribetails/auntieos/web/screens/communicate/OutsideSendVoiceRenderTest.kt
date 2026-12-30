package com.tribetails.auntieos.web.screens.communicate

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Ruling 2026-12-03: an email or text the owner sends to someone outside the
 * tribe teaches no voice unless she ticks Auntie or LAINA. Send outside the
 * tribe starts on None and sends an empty voice list; ticking Auntie sends
 * Auntie. An Auntie never sees the choice.
 */
@OptIn(ExperimentalTestApi::class)
class OutsideSendVoiceRenderTest {

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private fun ComposeUiTest.shown(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.panelAs(auntie: Boolean) = setContent {
        AuntieAppTheme(themeMode = ThemeMode.DARK) {
            CompositionLocalProvider(LocalIsAuntie provides auntie) {
                ExternalSendPanel(firestore = FirestoreClient(), onToast = { _, _ -> })
            }
        }
    }

    private fun ComposeUiTest.fillAndSend() {
        // Email address, subject and message, in the order the panel draws them.
        val fields = onAllNodes(hasSetTextAction())
        fields[0].performTextInput("pawsome@hanasamku.com")
        fields[1].performTextInput("Your towel")
        fields[2].performTextInput("You left a towel at the den.")
        onNode(hasText("Send") and hasClickAction()).performClick()
        waitUntil(timeoutMillis = 10_000) { JvmFirestoreFixtures.lastCallableName == "sendExternalMessage" }
    }

    private fun sentVoices(): List<String> =
        Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson!!).jsonObject["trainsVoices"]!!
            .jsonArray.map { it.jsonPrimitive.content }

    private val sentOk = mapOf(
        "sendExternalMessage" to """{"ok":true,"channel":"email","providerMessageId":"p1","recipientRedacted":"p***@hanasamku.com"}""",
    )

    @Test
    fun theOwnerIsOfferedNoneAndLeftAtNoneTheSendTeachesNoVoice() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.callableResponses = sentOk
        panelAs(auntie = false)
        waitUntil(timeoutMillis = 10_000) { shown("WHICH VOICE LEARNS FROM THIS MESSAGE") }
        for (label in listOf("None", "Auntie", "LAINA", "Both")) assertTrue(shown(label), "$label was not offered")
        fillAndSend()
        assertEquals(emptyList(), sentVoices())
    }

    @Test
    fun tickingAuntieOnAnOutsideSendTeachesAuntie() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.callableResponses = sentOk
        panelAs(auntie = false)
        waitUntil(timeoutMillis = 10_000) { shown("WHICH VOICE LEARNS FROM THIS MESSAGE") }
        onNode(hasText("Auntie") and hasClickAction()).performClick()
        waitForIdle()
        fillAndSend()
        assertEquals(listOf("auntie"), sentVoices())
    }

    @Test
    fun afterASendGoesOutTheChoiceIsBackOnNoneSoTheNextTeachesNothing() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.callableResponses = sentOk
        panelAs(auntie = false)
        waitUntil(timeoutMillis = 10_000) { shown("WHICH VOICE LEARNS FROM THIS MESSAGE") }
        onNode(hasText("Both") and hasClickAction()).performClick()
        waitForIdle()
        fillAndSend()
        waitForIdle()
        val sends = { JvmFirestoreFixtures.callablePayloads.count { it.first == "sendExternalMessage" } }
        assertEquals(1, sends())
        // The fields keep their words; Send again with nothing ticked.
        onNode(hasText("Send") and hasClickAction()).performClick()
        waitUntil(timeoutMillis = 10_000) { sends() == 2 }
        val voices = JvmFirestoreFixtures.callablePayloads.filter { it.first == "sendExternalMessage" }.map { (_, json) ->
            Json.parseToJsonElement(json).jsonObject["trainsVoices"]!!.jsonArray.map { it.jsonPrimitive.content }
        }
        assertEquals(listOf(listOf("auntie", "laina"), emptyList()), voices)
    }

    @Test
    fun anAuntieIsNeverOfferedTheChoiceOnAnOutsideSend() = runDesktopComposeUiTest {
        panelAs(auntie = true)
        waitUntil(timeoutMillis = 10_000) { shown("Send outside the tribe") }
        assertFalse(shown("WHICH VOICE LEARNS FROM THIS MESSAGE"), "an Auntie was offered the voice choice")
        assertFalse(shown("None"), "an Auntie was offered None")
    }
}
