package com.tribetails.auntieos.web.data

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * #2067: Ask Auntie in the KinTale composer sends `keep_in_drafts: false`, so
 * the server writes no `generated_drafts` row (the tale is its own draft).
 * Communicate leaves the field out, and the server keeps its row.
 */
class GenerateRequestKeepInDraftsTest {

    @Test
    fun theComposersRequestCarriesKeepInDraftsFalse() {
        val json = Json.encodeToString(
            GenerateRequest(
                communication_type = CommunicationType.VISIT_REPORT,
                recipient = "Dana",
                raw_notes = "fed the cats",
                keep_in_drafts = false,
            ),
        )
        assertTrue(json.contains("\"keep_in_drafts\":false"), json)
    }

    @Test
    fun aRequestThatDoesNotSayLeavesTheFieldOut() {
        val json = Json.encodeToString(
            GenerateRequest(
                communication_type = CommunicationType.VISIT_REPORT,
                recipient = "Dana",
                raw_notes = "fed the cats",
            ),
        )
        assertFalse(json.contains("keep_in_drafts"), json)
    }
}
