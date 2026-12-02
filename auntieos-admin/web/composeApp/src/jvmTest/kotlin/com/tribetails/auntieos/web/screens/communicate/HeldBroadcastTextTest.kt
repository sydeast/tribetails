package com.tribetails.auntieos.web.screens.communicate

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * #1834 (operator ruling, 2026-11-20): a broadcast sent while notices to
 * households are switched off is held, and the owner reads why in plain words.
 * Same sentences as the web and Android.
 */
class HeldBroadcastTextTest {

    @Test
    fun `switched off, the sentence says it was not sent, will not go later, and how to send it`() {
        val text = broadcastErrorText("held_household_notices_off")
        assertEquals(
            "Held. Notices to households are switched off. This broadcast was not sent and will not go out later. " +
                "To send it, switch on \"Send notices to households\" in Settings, under Notifications, then send it again.",
            text,
        )
        assertTrue(text.startsWith(HELD_SEND_PREFIX))
    }

    @Test
    fun `turned off and unreadable each have their own sentence`() {
        assertEquals(
            "Held. Broadcasts are turned off in Settings, under Notifications. This broadcast was not sent and will not go out later.",
            broadcastErrorText("held_notice_turned_off"),
        )
        assertEquals(
            "Held. The setting for notices to households could not be read. This broadcast was not sent. Try again in a minute.",
            broadcastErrorText("held_household_notices_unreadable"),
        )
    }

    @Test
    fun `NEGATIVE - other errors keep their own words and are not drawn as a hold`() {
        assertNull(heldBroadcastText("no_recipients"))
        assertEquals("That audience has no kinfolk right now. Nothing was sent.", broadcastErrorText("no_recipients"))
        assertFalse(broadcastErrorText("broadcast_all_failed").startsWith(HELD_SEND_PREFIX))
    }

    @Test
    fun `no sentence carries a token or an em dash`() {
        for (token in listOf("held_household_notices_off", "held_notice_turned_off", "held_household_notices_unreadable")) {
            val s = heldBroadcastText(token)!!
            assertFalse(s.contains("_"), s)
            assertFalse(s.contains("—"), s)
        }
    }

    @Test
    fun `#2594 a broadcast that would be held says so before Send, and Send stays off`() {
        assertTrue(broadcastConfirmNote(12, "off").startsWith("Held. Notices to households are switched off, so this broadcast would not go out."))
        assertTrue(broadcastConfirmNote(12, "turnedOff").startsWith("Held. Broadcasts are turned off in Settings"))
        assertTrue(broadcastConfirmNote(12, "unreadable").contains("could not be read"))
        assertTrue(broadcastSendBlocked(12, countFailed = false, held = "off"))
        assertTrue(broadcastSendBlocked(12, countFailed = false, held = "unreadable"))
        assertFalse(broadcastSendBlocked(12, countFailed = false, held = null))
        assertTrue(broadcastConfirmNote(12, null).startsWith("This goes out right now."))
        // Nobody still wins over a hold: there is nothing to hold.
        assertTrue(broadcastConfirmNote(0, "off").startsWith("Nobody matches this audience"))
    }

    @Test
    fun `#2594 the hold is decoded from the count, and an older reply reads as no hold`() {
        val base = """"targeted":3,"withEmail":3,"withPhone":3,"withApp":1,"withoutFirstName":0"""
        assertEquals("off", decodeBroadcastAudiencePreview("{$base,\"held\":\"off\"}").held)
        assertNull(decodeBroadcastAudiencePreview("{$base,\"held\":null}").held)
        assertNull(decodeBroadcastAudiencePreview("{$base}").held)
    }

    @Test
    fun `#2063 the confirm fills merge fields the way the Live preview does`() {
        assertEquals("Hello Sandy, from Tribe Tails", fillBroadcastSample("Hello {{firstName}}, from {{ business }}"))
        assertEquals("Keep {{unknown}}", fillBroadcastSample("Keep {{unknown}}"))
        assertTrue(hasMergeField("Hi {{firstName}}"))
        assertFalse(hasMergeField("Hi there"))
    }
}
