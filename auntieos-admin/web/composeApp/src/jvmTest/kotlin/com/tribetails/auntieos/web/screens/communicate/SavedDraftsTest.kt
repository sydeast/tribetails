package com.tribetails.auntieos.web.screens.communicate

import com.tribetails.auntieos.web.data.GeneratedDraft
import com.tribetails.auntieos.web.data.draftsAwaitingReview
import com.tribetails.auntieos.web.data.kinTaleDraftsInBucket
import com.tribetails.auntieos.web.data.kinTaleGoneDrafts
import com.tribetails.auntieos.web.data.kinTaleListDrafts
import com.tribetails.auntieos.web.data.savedCommunicateDrafts
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.time.Instant

/**
 * #1999 (ruling 2026-12-01, option a): KinTales > Drafts and Home's "KinTales
 * pending" list KinTale drafts only, and the count follows. Email, Text, Push
 * (and Social, Blog, General) drafts not sent yet are Communicate > Saved drafts.
 */
@OptIn(kotlin.time.ExperimentalTime::class)
class SavedDraftsTest {
    private val now = Instant.parse("2026-12-01T12:00:00Z").toEpochMilliseconds()

    private fun draft(id: String, type: String, status: String = "pending", copy: String = "Copy for $id") =
        GeneratedDraft(
            _id = id,
            status = status,
            communication_type = type,
            kinfolk_name = "Dana Halbrook",
            generated_copy = copy,
            createdOn = "2026-11-30T00:00:00Z",
        )

    @Test
    fun aDraftIsAKinTaleTheWayItOpens() {
        assertTrue(draft("a", "visit_report").isKinTaleDraft)
        assertTrue(draft("b", "").isKinTaleDraft)
        assertTrue(draft("c", "something_new").isKinTaleDraft)
        for (t in listOf("email", "sms", "push", "social_post", "blog_post", "general", "Email")) {
            assertFalse(draft("x", t).isKinTaleDraft, t)
        }
    }

    @Test
    fun homeAndKinTalesListKinTaleDraftsOnly() {
        val sending = draft("sending", "sms", status = "approved")
            .copy(sendClaimedAt = Instant.fromEpochMilliseconds(now - 2_000).toString())
        val all = listOf(
            draft("tale", "visit_report"),
            draft("email", "email"),
            draft("held", "push", status = "approved").copy(pushOutcome = "held"),
            sending,
        )
        assertEquals(listOf("tale"), draftsAwaitingReview(all).map { it._id })
        val unsent = kinTaleListDrafts(all)
        assertEquals(listOf("tale"), unsent.map { it._id })
        assertEquals(listOf("tale"), kinTaleDraftsInBucket("Drafts", unsent, kinTaleGoneDrafts(all, now), now).map { it._id })
    }

    @Test
    fun savedDraftsHoldsWhatIsWaitingToBeSentAndNothingSent() {
        val all = listOf(
            draft("tale", "visit_report"),
            draft("email", "email"),
            draft("social", "social_post"),
            draft("held", "push", status = "approved").copy(pushOutcome = "held"),
            draft("unanswered", "push", status = "approved"),
            draft("sending", "sms", status = "approved")
                .copy(sendClaimedAt = Instant.fromEpochMilliseconds(now - 2_000).toString()),
            draft("sentEmail", "email", status = "approved").copy(sentAt = "2026-12-01T11:00:00Z"),
            draft("sentPush", "push", status = "approved").copy(pushOutcome = "sent"),
            draft("pub", "email").copy(publishedReportId = "r1"),
        )
        assertEquals(
            setOf("email", "social", "held", "unanswered", "sending"),
            savedCommunicateDrafts(all, now).map { it._id }.toSet(),
        )
    }

    @Test
    fun aRowSaysWhatItIsWhereItStandsAndForWhom() {
        assertEquals("Email", savedDraftTypeLabel("email"))
        assertEquals("Text", savedDraftTypeLabel("SMS"))
        assertEquals("Social", savedDraftTypeLabel("social_post"))
        val d = draft("e", "email", copy = "\n  Nova had a good walk.\nMore")
        assertEquals("Draft · Dana Halbrook · Nova had a good walk.", savedDraftRowLine(d, now))
        val held = draft("h", "push", status = "approved", copy = "").copy(pushOutcome = "held", kinfolk_name = "")
        assertEquals("Held · No copy yet", savedDraftRowLine(held, now))
    }
}
