package com.tribetails.auntieos.data.model

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * #1629: Home's "KinTales to review" counted `status == "pending"` server-side,
 * so a draft generate.js wrote (`generated`, snake_case copy) was never
 * counted, while the rows beside it read both spellings. The count now uses the
 * rows' rule.
 */
class PendingDraftCountTest {

    @Test
    fun `a generate js draft counts, read from its own spellings`() {
        val generated = draftFromFields(
            "g1",
            mapOf(
                "status" to "generated",
                "generated_copy" to "QA- test note",
                "kinfolk_id" to "k2",
                "generated_at" to "2026-11-05T18:30:00.000Z",
            ),
        )
        assertEquals(1, pendingDraftCountOf(listOf(generated)))
    }

    @Test
    fun `sent, approved and content-less drafts do not count`() {
        val drafts = listOf(
            Draft(id = "p", status = "pending", generatedCopy = "Biscuit ran"),
            Draft(id = "blank", status = "", generatedCopy = "Mochi napped"),
            Draft(id = "sent", status = "published", generatedCopy = "x", publishedReportId = "r1"),
            Draft(id = "approved", status = "approved", generatedCopy = "x"),
            Draft(id = "shell", status = "pending", generatedCopy = "   "),
        )
        assertEquals(2, pendingDraftCountOf(drafts))
    }
    // #2915: the waiting read asks Firestore for these statuses; they must be exactly the
    // ones the unsent rule accepts, or a draft is counted by one and missed by the other.
    @Test
    fun `the statuses the waiting read asks for are exactly the ones isUnsent accepts`() {
        for (status in com.tribetails.auntieos.data.repository.WAITING_DRAFT_STATUSES) {
            assertEquals("status '$status'", true, draftFromFields("d", mapOf("status" to status)).copy(status = status).isUnsent)
        }
        for (status in listOf("approved", "published", "sent", "failed")) {
            assertEquals("status '$status'", false, draftFromFields("d", mapOf("status" to status)).isUnsent)
        }
    }
    // #2915: a draft the newest-50 read would have missed is counted by the waiting read.
    @Test
    fun `sixty waiting KinTale drafts count as sixty`() {
        val many = (1..60).map { i ->
            draftFromFields("w$i", mapOf("status" to "generated", "generated_copy" to "Copy $i"))
        }
        assertEquals(60, pendingDraftCountOf(many))
    }
}
