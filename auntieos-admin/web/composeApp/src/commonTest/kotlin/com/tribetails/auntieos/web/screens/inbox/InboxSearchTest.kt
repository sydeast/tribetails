package com.tribetails.auntieos.web.screens.inbox

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** #2008: the Inbox search over Messages threads and Channels rows, as pure functions. */
class InboxSearchTest {

    private fun thread(name: String = "The Alvarez Household", preview: String = "Thanks for the update!") =
        ConversationSummary(
            kinfolkId = "k1",
            kinfolkName = name,
            lastMessagePreview = preview,
            lastMessageAtMs = 0L,
            lastSenderRole = "kinfolk",
            unreadForAdmin = false,
            messageCount = 1,
        )

    private fun entry(
        name: String = "",
        counterpart: String = "+15125550148",
        preview: String = "Running ten minutes late",
    ) = InboxEntry(
        id = "e1",
        channel = Channel.Sms,
        timestamp = "2026-07-20T10:00:00.000Z",
        kinfolkId = null,
        kinfolkName = name,
        counterpart = counterpart,
        preview = preview,
        replyTargetPhone = counterpart,
        replyTargetEmail = "",
        voicemailAudioUrl = "",
        canReply = true,
        direction = "inbound",
        statusHint = "",
        mediaCount = 0,
    )

    @Test
    fun aBlankQueryLetsEverythingThrough() {
        assertTrue(inboxSearchMatches("", listOf("x")))
        assertTrue(inboxSearchMatches("   ", listOf("x")))
    }

    @Test
    fun textMatchesIgnoreCase() {
        assertTrue(inboxSearchMatches("ALVAREZ", listOf("The Alvarez Household")))
        assertFalse(inboxSearchMatches("zzzz", listOf("The Alvarez Household", "hello")))
    }

    @Test
    fun aPhoneNumberMatchesTheWayTheRowPrintsIt() {
        assertTrue(inboxSearchMatches("(512) 555-0148", listOf("+15125550148")))
        assertTrue(inboxSearchMatches("555 0148", listOf("+15125550148")))
    }

    @Test
    fun digitsDoNotMatchWhenTheQueryHasLettersOrIsTooShort() {
        assertFalse(inboxSearchMatches("a5550148", listOf("+15125550148")))
        assertFalse(inboxSearchMatches("4-8", listOf("+15125550148")))
    }

    @Test
    fun aThreadIsFoundByHouseholdOrLastMessage() {
        assertTrue(thread().matchesInboxSearch("alvarez"))
        assertTrue(thread().matchesInboxSearch("update"))
        assertFalse(thread().matchesInboxSearch("okafor"))
    }

    @Test
    fun aChannelRowIsFoundByHouseholdNumberEmailOrMessage() {
        assertTrue(entry(name = "Bell Household").matchesInboxSearch("bell"))
        assertTrue(entry().matchesInboxSearch("512-555-0148"))
        assertTrue(entry(counterpart = "catch@hanasamku.com").matchesInboxSearch("CATCH@"))
        assertTrue(entry().matchesInboxSearch("late"))
        assertFalse(entry().matchesInboxSearch("early"))
    }

    @Test
    fun theNoMatchSentenceUsesTheDirectoryFormAndNamesANarrowingChip() {
        assertEquals("No matches for \"zzzz\".", inboxNoMatchSentence("  zzzz ", null))
        assertEquals("No matches for \"zzzz\" in Voicemails.", inboxNoMatchSentence("zzzz", "Voicemails"))
    }
}
