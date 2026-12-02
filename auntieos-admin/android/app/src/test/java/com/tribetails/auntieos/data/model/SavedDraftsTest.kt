package com.tribetails.auntieos.data.model

import com.tribetails.auntieos.ui.admin.draftsInBucket
import com.tribetails.auntieos.ui.admin.unsentGeneratedDrafts
import com.tribetails.auntieos.ui.communicate.savedDraftRowLine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #1999 (ruling 2026-12-01, option a): KinTales > Drafts and Home's "KinTales
 * pending" list KinTale drafts only, and the count follows. Email, Text, Push
 * (and Social, Blog, General) drafts not sent yet are Communicate > Saved drafts.
 */
class SavedDraftsTest {
    private val now = java.time.Instant.parse("2026-12-01T12:00:00Z").toEpochMilli()

    private fun draft(id: String, type: String, status: String = "pending", copy: String = "Copy for $id") =
        Draft(id = id, status = status, communicationType = type, generatedCopy = copy, createdOn = "2026-11-30T00:00:00Z")

    @Test
    fun `a draft is a KinTale the way the composer opens it`() {
        assertTrue(draft("a", "visit_report").isKinTaleDraft)
        assertTrue(draft("b", "").isKinTaleDraft)
        assertTrue(draft("c", "something_new").isKinTaleDraft)
        for (t in listOf("email", "sms", "push", "social_post", "blog_post", "general", "Email")) {
            assertFalse(t, draft("x", t).isKinTaleDraft)
        }
    }

    @Test
    fun `Home counts KinTale drafts only`() {
        val drafts = listOf(draft("tale", "visit_report"), draft("blank", ""), draft("email", "email"), draft("push", "push"))
        assertEquals(2, pendingDraftCountOf(drafts))
    }

    @Test
    fun `KinTales Drafts lists KinTale drafts only, nothing still being sent from Communicate`() {
        val sending = draft("sending", "sms", status = "approved").copy(sendClaimedAt = "2026-12-01T11:59:30Z")
        val all = listOf(
            draft("tale", "visit_report"),
            draft("email", "email"),
            draft("held", "push", status = "approved").copy(pushOutcome = "held"),
            sending,
        )
        val unsent = unsentGeneratedDrafts(all)
        assertEquals(listOf("tale"), unsent.map { it.id })
        val gone = goneGeneratedDrafts(all, now)
        assertEquals(listOf("tale"), draftsInBucket("Drafts", unsent, gone, now).map { it.id })
    }

    @Test
    fun `Saved drafts holds unsent, held, unanswered and sending Communicate drafts, nothing sent`() {
        val drafts = listOf(
            draft("tale", "visit_report"),
            draft("email", "email"),
            draft("social", "social_post"),
            draft("held", "push", status = "approved").copy(pushOutcome = "held"),
            draft("unanswered", "push", status = "approved"),
            draft("sending", "sms", status = "approved").copy(sendClaimedAt = "2026-12-01T11:59:30Z"),
            draft("sentEmail", "email", status = "approved").copy(sentAt = "2026-12-01T11:00:00Z"),
            draft("sentPush", "push", status = "approved").copy(pushOutcome = "sent"),
            draft("pub", "email").copy(publishedReportId = "r1"),
        )
        assertEquals(
            setOf("email", "social", "held", "unanswered", "sending"),
            savedCommunicateDrafts(drafts, now).map { it.id }.toSet(),
        )
    }

    @Test
    fun `a Saved drafts row says where it stands, for whom, and its first line`() {
        val d = draft("e", "email", copy = "\n  Mabel had a good walk.\nMore").copy(kinfolkName = "Dre East")
        assertEquals("Draft · Dre East · Mabel had a good walk.", savedDraftRowLine(d, now))
        val held = draft("h", "push", status = "approved", copy = "").copy(pushOutcome = "held", kinfolkName = "")
        assertEquals("Held · No copy yet", savedDraftRowLine(held, now))
    }

    @Test
    fun `#2457 an approved Social, Blog or General draft is listed under Approved, never Sent or lost`() {
        val social = draft("s", "social_post", status = "approved")
        val blog = draft("b", "blog_post", status = "approved")
        val general = draft("g", "general", status = "approved")
        listOf(social, blog, general).forEach { assertEquals(DraftListPlace.Approved, it.listPlace(now)) }
        val gone = goneGeneratedDrafts(listOf(social, blog, general), now)
        assertEquals(setOf("s", "b", "g"), draftsInBucket("Approved", emptyList(), gone, now).map { it.id }.toSet())
        assertTrue(draftsInBucket("Sent", emptyList(), gone, now).isEmpty())
        assertFalse(social.isSavedCommunicateDraft(now))
        // Not approved yet: a saved draft in Communicate, as before.
        assertEquals(null, draft("p", "social_post").listPlace(now))
        // A KinTale draft approved is not Approved.
        assertEquals(null, draft("v", "visit_report", status = "approved").listPlace(now))
    }
}
