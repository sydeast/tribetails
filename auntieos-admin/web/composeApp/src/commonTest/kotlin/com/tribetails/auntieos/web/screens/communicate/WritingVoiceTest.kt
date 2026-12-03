package com.tribetails.auntieos.web.screens.communicate

import com.tribetails.auntieos.web.data.CommunicationType
import com.tribetails.auntieos.web.data.GenerateRequest
import com.tribetails.auntieos.web.data.GenerateResponse
import com.tribetails.auntieos.web.screens.kintales.AskAuntieCopy
import com.tribetails.auntieos.web.screens.kintales.AskAuntieState
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * #2725 ruling, 2026-12-01: a second writing voice, LAINA. Each owner send
 * chooses which voice it teaches (Auntie, LAINA or both, Auntie by default),
 * and the owner can ask LAINA for a draft wherever she can ask Auntie.
 */
class WritingVoiceTest {

    @Test
    fun eachChoiceSendsTheServersVoiceNamesAndBothSendsTheTwo() {
        assertEquals(listOf("auntie"), TrainsChoice.AUNTIE.voices)
        assertEquals(listOf("laina"), TrainsChoice.LAINA.voices)
        assertEquals(listOf("auntie", "laina"), TrainsChoice.BOTH.voices)
        assertEquals(TrainsChoice.AUNTIE, DEFAULT_TRAINS_CHOICE)
        assertEquals(listOf("Auntie", "LAINA", "Both"), trainsChoices(withNone = false).map { it.label })
    }

    // Ruling 2026-12-03: a send outside the tribe can teach no voice, and starts there.
    @Test
    fun noneIsAnEmptyListOfferedFirstAndOnlyOutsideTheTribeWhereItIsTheStart() {
        assertEquals(emptyList(), TrainsChoice.NONE.voices)
        assertEquals(TrainsChoice.NONE, OUTSIDE_TRAINS_CHOICE)
        assertEquals(listOf("None", "Auntie", "LAINA", "Both"), trainsChoices(withNone = true).map { it.label })
        assertFalse(trainsChoices(withNone = false).contains(TrainsChoice.NONE))
    }

    // The server refuses a blank or unknown voice, so Auntie's request leaves the key out.
    // Ruling 2026-12-03: a text thread that names no household is outside the tribe.
    @Test
    fun anInboxReplyStartsOnAuntieWithAHouseholdAndOnNoneWithoutOne() {
        assertEquals(TrainsChoice.AUNTIE, replyTrainsChoice("kf1"))
        assertEquals(TrainsChoice.NONE, replyTrainsChoice(""))
        assertEquals(TrainsChoice.NONE, replyTrainsChoice("  "))
        assertEquals(TrainsChoice.NONE, replyTrainsChoice(null))
        assertFalse(isOutsideThread("kf1"))
        assertTrue(isOutsideThread(null))
    }

    @Test
    fun anAuntieRequestCarriesNoVoiceKeyAndALainaRequestCarriesExactlyLaina() {
        val base = GenerateRequest(communication_type = CommunicationType.VISIT_REPORT, recipient = "Dana", raw_notes = "fed the cats")
        val auntie = Json.encodeToString(base.copy(voice = WritingVoice.AUNTIE.requestValue))
        val laina = Json.encodeToString(base.copy(voice = WritingVoice.LAINA.requestValue))
        assertFalse(auntie.contains("voice"), auntie)
        assertTrue(laina.contains("\"voice\":\"laina\""), laina)
    }

    @Test
    fun theGeneratorsVoiceIsRead() {
        val codec = Json { ignoreUnknownKeys = true }
        val laina = codec.decodeFromString<GenerateResponse>("""{"generated_copy":"x","communication_type":"email","voice":"laina"}""")
        val older = codec.decodeFromString<GenerateResponse>("""{"generated_copy":"x","communication_type":"email"}""")
        assertEquals("laina", laina.voice)
        assertNull(older.voice)
    }

    @Test
    fun aLainaAskAnsweredByAGeneratorThatNamesNoVoiceIsRefusedInPlainWords() {
        assertEquals(LAINA_NOT_READY_COPY, voiceMismatch(WritingVoice.LAINA, null))
        assertEquals(LAINA_NOT_READY_COPY, voiceMismatch(WritingVoice.LAINA, "auntie"))
        assertNull(voiceMismatch(WritingVoice.LAINA, "laina"))
        assertNull(voiceMismatch(WritingVoice.AUNTIE, null))
        assertEquals("LAINA cannot write drafts yet. Ask Auntie for now.", LAINA_NOT_READY_COPY)
        // A thrown failure carrying it is shown as written, not as the generic line.
        assertEquals(LAINA_NOT_READY_COPY, AskAuntieCopy.forFailure(IllegalStateException(LAINA_NOT_READY_COPY)))
    }

    @Test
    fun eachAskButtonSaysOnlyItsOwnVoiceIsWriting() {
        assertEquals("Ask LAINA", askVoiceLabel(WritingVoice.LAINA, null, hasAskedBefore = false))
        assertEquals("Ask LAINA again", askVoiceLabel(WritingVoice.LAINA, null, hasAskedBefore = true))
        assertEquals("LAINA is writing…", askVoiceLabel(WritingVoice.LAINA, WritingVoice.LAINA, hasAskedBefore = false))
        assertEquals("Ask Auntie", askVoiceLabel(WritingVoice.AUNTIE, WritingVoice.LAINA, hasAskedBefore = false))
        assertEquals("Auntie is writing…", askVoiceLabel(WritingVoice.AUNTIE, WritingVoice.AUNTIE, hasAskedBefore = true))
    }

    @Test
    fun theOfferedDraftKeepsWhoWroteItUntilItIsTakenOrSetAside() {
        val offered = AskAuntieState().offer("Mia and Milo were wonderful company.", WritingVoice.LAINA)
        assertEquals(WritingVoice.LAINA, offered.offeredVoice)
        assertEquals("LAINA's draft", voiceDraftLabel(offered.offeredVoice))
        assertEquals(WritingVoice.AUNTIE, AskAuntieState().offer("Everyone ate.").offeredVoice)
        assertEquals("Auntie's draft", voiceDraftLabel(WritingVoice.AUNTIE))
    }

    @Test
    fun theNeedsNotesLineNamesTheVoiceThatWasAsked() {
        assertEquals("Jot a few notes first so LAINA has something to work with.", AskAuntieCopy.needsNotes(WritingVoice.LAINA))
        assertEquals(AskAuntieCopy.NEEDS_NOTES, AskAuntieCopy.needsNotes(WritingVoice.AUNTIE))
    }

    @Test
    fun aSendThatNamesItsVoicesCarriesThemNoneGoesAsAnEmptyListAndNoChoiceLeavesTheKeyOut() {
        val both = Json.parseToJsonElement(
            externalSendPayloadJson("email", "a@b.c", "Hi", "Body", true, TrainsChoice.BOTH.voices),
        ).jsonObject
        assertEquals(listOf("auntie", "laina"), both["trainsVoices"]!!.jsonArray.map { it.jsonPrimitive.content })
        val none = Json.parseToJsonElement(externalSendPayloadJson("email", "a@b.c", "Hi", "Body", true)).jsonObject
        assertFalse(none.containsKey("trainsVoices"))
        // Ruling 2026-12-03: None is sent as an empty list, never left out and
        // never a blank string, so the server keeps it as "not learned from".
        val empty = Json.parseToJsonElement(
            externalSendPayloadJson("sms", "+14155552671", null, "Body", true, TrainsChoice.NONE.voices),
        ).jsonObject
        assertEquals(emptyList(), empty["trainsVoices"]!!.jsonArray.toList())
    }
}
