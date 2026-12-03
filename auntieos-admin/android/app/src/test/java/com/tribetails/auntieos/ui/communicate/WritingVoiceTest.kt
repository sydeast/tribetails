package com.tribetails.auntieos.ui.communicate

import com.google.gson.Gson
import com.tribetails.auntieos.data.model.GenerateRequest
import com.tribetails.auntieos.data.repository.broadcastPayload
import com.tribetails.auntieos.data.repository.externalSendPayload
import com.tribetails.auntieos.ui.kintales.AskAuntieCopy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #2725 ruling, 2026-12-01: a second writing voice, LAINA. Each owner send
 * chooses which voice it teaches (Auntie, LAINA or both, Auntie by default),
 * and the owner can ask LAINA for a draft wherever she can ask Auntie.
 */
class WritingVoiceTest {

    @Test
    fun `each choice sends the server's own voice names, and Both sends the two`() {
        assertEquals(listOf("auntie"), TrainsChoice.AUNTIE.voices)
        assertEquals(listOf("laina"), TrainsChoice.LAINA.voices)
        assertEquals(listOf("auntie", "laina"), TrainsChoice.BOTH.voices)
        assertEquals(TrainsChoice.AUNTIE, DEFAULT_TRAINS_CHOICE)
        assertEquals(listOf("Auntie", "LAINA", "Both"), trainsChoices(withNone = false).map { it.label })
    }

    // Ruling 2026-12-03: a send outside the tribe can teach no voice, and starts there.
    @Test
    fun `None is an empty list, offered first and only outside the tribe, where it is the start`() {
        assertEquals(emptyList<String>(), TrainsChoice.NONE.voices)
        assertEquals(TrainsChoice.NONE, OUTSIDE_TRAINS_CHOICE)
        assertEquals(listOf("None", "Auntie", "LAINA", "Both"), trainsChoices(withNone = true).map { it.label })
        assertFalse(trainsChoices(withNone = false).contains(TrainsChoice.NONE))
    }

    @Test
    fun `an Inbox or Messaging reply starts on Auntie with a household and on None without one`() {
        assertEquals(TrainsChoice.AUNTIE, replyTrainsChoice("kf1"))
        assertEquals(TrainsChoice.NONE, replyTrainsChoice(""))
        assertEquals(TrainsChoice.NONE, replyTrainsChoice("  "))
        assertEquals(TrainsChoice.NONE, replyTrainsChoice(null))
        assertFalse(isOutsideThread("kf1"))
        assertTrue(isOutsideThread(null))
    }

    @Test
    fun `Ask Auntie sends no voice at all, and Ask LAINA sends laina`() {
        assertNull(WritingVoice.AUNTIE.requestValue)
        assertEquals("laina", WritingVoice.LAINA.requestValue)
    }

    // The server refuses a blank or unknown voice, so Auntie's request must leave the key out.
    @Test
    fun `an Auntie request carries no voice key, and a LAINA request carries exactly laina`() {
        val base = GenerateRequest(communication_type = "email", recipient = "Dana", raw_notes = "x", tone_hint = "", max_length = "")
        val auntie = Gson().toJson(base.copy(voice = WritingVoice.AUNTIE.requestValue))
        val laina = Gson().toJson(base.copy(voice = WritingVoice.LAINA.requestValue))
        assertFalse(auntie, auntie.contains("voice"))
        assertTrue(laina, laina.contains("\"voice\":\"laina\""))
    }

    @Test
    fun `a LAINA ask answered by a generator that names no voice is refused in plain words`() {
        assertEquals(LAINA_NOT_READY_COPY, voiceMismatch(WritingVoice.LAINA, null))
        assertEquals(LAINA_NOT_READY_COPY, voiceMismatch(WritingVoice.LAINA, "auntie"))
        assertNull(voiceMismatch(WritingVoice.LAINA, "laina"))
        // An Auntie ask is never refused for the voice, whatever the reply names.
        assertNull(voiceMismatch(WritingVoice.AUNTIE, null))
        assertNull(voiceMismatch(WritingVoice.AUNTIE, "auntie"))
        assertEquals("LAINA cannot write drafts yet. Ask Auntie for now.", LAINA_NOT_READY_COPY)
    }

    @Test
    fun `fromWire reads only laina as LAINA`() {
        assertEquals(WritingVoice.LAINA, WritingVoice.fromWire("laina"))
        assertEquals(WritingVoice.AUNTIE, WritingVoice.fromWire("LAINA"))
        assertEquals(WritingVoice.AUNTIE, WritingVoice.fromWire(""))
        assertEquals(WritingVoice.AUNTIE, WritingVoice.fromWire(null))
    }

    @Test
    fun `each Ask button says only its own voice is writing`() {
        assertEquals("Ask LAINA", askVoiceLabel(WritingVoice.LAINA, null, hasAskedBefore = false))
        assertEquals("Ask LAINA again", askVoiceLabel(WritingVoice.LAINA, null, hasAskedBefore = true))
        assertEquals("LAINA is writing…", askVoiceLabel(WritingVoice.LAINA, WritingVoice.LAINA, hasAskedBefore = true))
        // While LAINA writes, Auntie's button keeps its own words (it is disabled, not relabelled).
        assertEquals("Ask Auntie", askVoiceLabel(WritingVoice.AUNTIE, WritingVoice.LAINA, hasAskedBefore = false))
        assertEquals("Auntie is writing…", askVoiceLabel(WritingVoice.AUNTIE, WritingVoice.AUNTIE, hasAskedBefore = false))
    }

    @Test
    fun `the offered draft's card names who wrote it`() {
        assertEquals("LAINA's draft", voiceDraftLabel(WritingVoice.LAINA))
        assertEquals("Auntie's draft", voiceDraftLabel(WritingVoice.AUNTIE))
    }

    @Test
    fun `the needs-notes line names the voice that was asked`() {
        assertEquals("Jot a few notes first so LAINA has something to work with.", AskAuntieCopy.needsNotes(WritingVoice.LAINA))
        assertEquals(AskAuntieCopy.NEEDS_NOTES, AskAuntieCopy.needsNotes(WritingVoice.AUNTIE))
    }

    // ── payloads ────────────────────────────────────────────────────────────

    @Test
    fun `a send that names its voices carries them, None goes as an empty list, and no choice leaves the key out`() {
        val both = externalSendPayload("email", "a@b.c", "Hi", "Body", true, false, TrainsChoice.BOTH.voices)
        assertEquals(listOf("auntie", "laina"), both["trainsVoices"])
        val none = externalSendPayload("email", "a@b.c", "Hi", "Body", true, false, null)
        assertFalse(none.containsKey("trainsVoices"))
        // Ruling 2026-12-03: None is sent as an empty list, never left out and
        // never a blank string, so the server keeps it as "not learned from".
        val empty = externalSendPayload("sms", "+14155552671", null, "Body", true, true, TrainsChoice.NONE.voices)
        assertEquals(emptyList<String>(), empty["trainsVoices"])
        assertEquals(true, empty["mirrorToChannel"])
        assertEquals("{\"trainsVoices\":[]}", Gson().toJson(mapOf("trainsVoices" to empty["trainsVoices"])))
    }

    @Test
    fun `the send payload keeps its other rules`() {
        val email = externalSendPayload("email", "a@b.c", "Hi", "Body", false, true, listOf("laina"))
        assertEquals("Hi", email["subject"])
        // mirrorToChannel is refused on email, so it never goes there.
        assertFalse(email.containsKey("mirrorToChannel"))
        assertEquals(listOf("laina"), email["trainsVoices"])
    }

    @Test
    fun `a broadcast carries the voices it teaches`() {
        val payload = broadcastPayload(null, null, listOf(BroadcastChannel.InApp), null, "Hello", "key-1", listOf("laina"))
        assertEquals(listOf("laina"), payload["trainsVoices"])
        assertEquals("key-1", payload["idempotencyKey"])
        val none = broadcastPayload("seg", null, listOf(BroadcastChannel.InApp), null, "Hello", null, null)
        assertFalse(none.containsKey("trainsVoices"))
        // A broadcast goes to households, and the server refuses an empty list there.
        val empty = broadcastPayload("seg", null, listOf(BroadcastChannel.InApp), null, "Hello", null, emptyList())
        assertFalse(empty.containsKey("trainsVoices"))
    }
}
