package com.tribetails.auntieos.web.screens.inbox

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.SmsMessage
import com.tribetails.auntieos.web.screens.communicate.LocalIsAuntie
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
 * Ruling 2026-12-03: an Inbox text reply on a thread that names no household
 * is a send to someone outside the tribe. It starts on None, offers None, and
 * goes back to None after it is sent. A household's thread starts on Auntie
 * and offers no None.
 */
@OptIn(ExperimentalTestApi::class)
class InboxReplyVoiceRenderTest {

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private fun ComposeUiTest.shown(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.inboxWith(text: SmsMessage) {
        JvmFirestoreFixtures.sms = listOf(text)
        JvmFirestoreFixtures.voicemails = emptyList()
        JvmFirestoreFixtures.calls = emptyList()
        JvmFirestoreFixtures.emails = emptyList()
        JvmFirestoreFixtures.notifications = emptyList()
        JvmFirestoreFixtures.callableResponses = mapOf(
            "listConversations" to """{"conversations":[]}""",
            "sendExternalMessage" to """{"ok":true,"channel":"sms","providerMessageId":"SM1","recipientRedacted":"+1******0100"}""",
        )
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                CompositionLocalProvider(LocalIsAuntie provides false) {
                    InboxScreen()
                }
            }
        }
        waitUntil(timeoutMillis = 10_000) { shown(text.body) }
        onAllNodesWithText(text.body, useUnmergedTree = true)[0].performClick()
        waitUntil(timeoutMillis = 10_000) { shown("WHICH VOICE LEARNS FROM THIS MESSAGE") }
    }

    private fun ComposeUiTest.reply(body: String) {
        val before = sends()
        // The reply field is the second text field: the channel search is the first.
        onAllNodes(hasSetTextAction(), useUnmergedTree = true)[1].performTextInput(body)
        waitForIdle()
        // The card can sit below the test window, so the button's own click action
        // is run rather than a pointer tap at its centre.
        onNode(hasText("Send reply") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        waitUntil(timeoutMillis = 10_000) { sends() > before }
        waitForIdle()
    }
    private fun ComposeUiTest.tick(label: String) {
        onNode(hasText(label) and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        waitForIdle()
    }
    private fun sends() = JvmFirestoreFixtures.callablePayloads.count { it.first == "sendExternalMessage" }

    private fun sentVoices(): List<List<String>> =
        JvmFirestoreFixtures.callablePayloads.filter { it.first == "sendExternalMessage" }.map { (_, json) ->
            Json.parseToJsonElement(json).jsonObject["trainsVoices"]!!.jsonArray.map { it.jsonPrimitive.content }
        }

    private val outside = SmsMessage(
        _id = "sms-out",
        kinfolkId = null,
        counterpartNumber = "+14155550100",
        direction = "inbound",
        body = "Hi, do you have room for a new dog in January?",
        timestamp = "2026-12-01T10:00:00Z",
    )

    @Test
    fun aThreadWithNoHouseholdStartsOnNoneAndGoesBackThereAfterASend() = runDesktopComposeUiTest {
        inboxWith(outside)
        assertTrue(shown("None"), "None was not offered on a thread with no household")
        reply("Yes, we do. When would you like to meet?")
        tick("Auntie")
        reply("Thursday at ten works for us.")
        reply("See you then.")
        assertEquals(listOf(emptyList(), listOf("auntie"), emptyList()), sentVoices())
    }

    @Test
    fun aHouseholdThreadStartsOnAuntieAndOffersNoNone() = runDesktopComposeUiTest {
        inboxWith(outside.copy(_id = "sms-kf", kinfolkId = "kf1", kinfolkName = "The Alvarez Household"))
        assertFalse(shown("None"), "None was offered on a household's thread")
        reply("Thursday works!")
        assertEquals(listOf(listOf("auntie")), sentVoices())
    }
}
