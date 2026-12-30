package com.tribetails.auntieos.web.screens.inbox

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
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

/** #2932: a reply in a household's message thread offers the writing voice, to the owner only. */
@OptIn(ExperimentalTestApi::class)
class ThreadReplyVoiceRenderTest {

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private fun ComposeUiTest.shown(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.press(label: String) {
        onAllNodes(hasText(label) and hasClickAction()).onFirst().performSemanticsAction(SemanticsActions.OnClick)
        waitForIdle()
    }

    private fun ComposeUiTest.openThread(isAuntie: Boolean) {
        JvmFirestoreFixtures.sms = emptyList()
        JvmFirestoreFixtures.voicemails = emptyList()
        JvmFirestoreFixtures.calls = emptyList()
        JvmFirestoreFixtures.emails = emptyList()
        JvmFirestoreFixtures.notifications = emptyList()
        JvmFirestoreFixtures.callableResponses = mapOf(
            "listConversations" to """{"conversations":[{"kinfolkId":"k1","kinfolkName":"Ottoline Vashti","lastMessagePreview":"Is Friday open?","lastMessageAtMs":1,"lastSenderRole":"kinfolk","messageCount":1,"unreadForAuntie":true}]}""",
            "getConversationThread" to """{"ok":true,"kinfolkId":"k1","messages":[{"id":"m1","senderRole":"kinfolk","senderUid":"u1","body":"Is Friday still open for a walk?","createdAtMs":1}]}""",
            "replyToConversation" to """{"ok":true,"kinfolkId":"k1","messageId":"m2"}""",
        )
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                CompositionLocalProvider(LocalIsAuntie provides isAuntie) { InboxScreen() }
            }
        }
        waitUntil(timeoutMillis = 10_000) { shown("Ottoline Vashti") }
        press("Ottoline Vashti")
        waitUntil(timeoutMillis = 10_000) { shown("Is Friday still open for a walk?") }
    }

    private fun sent() = JvmFirestoreFixtures.callablePayloads.filter { it.first == "replyToConversation" }.map { (_, json) ->
        Json.parseToJsonElement(json).jsonObject["trainsVoices"]!!.jsonArray.map { it.jsonPrimitive.content }
    }

    private fun ComposeUiTest.reply(body: String) {
        val before = sent().size
        // Three text fields: the thread search, this reply, then the channel search.
        onAllNodes(hasSetTextAction(), useUnmergedTree = true)[1].performTextInput(body)
        waitForIdle()
        press("Send reply")
        waitUntil(timeoutMillis = 10_000) { sent().size > before }
        waitForIdle()
    }

    @Test
    fun theOwnerPicksAVoiceAndTheNextReplyStartsOnAuntie() = runDesktopComposeUiTest {
        openThread(isAuntie = false)
        assertFalse(shown("None"), "None is for a send outside the tribe")
        press("LAINA")
        reply("Friday works.")
        reply("See you then.")
        assertEquals(listOf(listOf("laina"), listOf("auntie")), sent())
    }

    @Test
    fun anAuntieIsNotOfferedTheChoice() = runDesktopComposeUiTest {
        openThread(isAuntie = true)
        assertFalse(shown("LAINA"), "An Auntie was offered LAINA")
    }
}
