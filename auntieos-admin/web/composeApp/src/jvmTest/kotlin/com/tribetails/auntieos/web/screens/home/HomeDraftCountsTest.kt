package com.tribetails.auntieos.web.screens.home

import com.tribetails.auntieos.web.data.GeneratedDraft
import com.tribetails.auntieos.web.data.KinCareReport
import com.tribetails.auntieos.web.data.draftsAwaitingReview
import com.tribetails.auntieos.web.data.kinTaleDraftReportCount
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * #1850: the "KinTales to review" card's line under its number must not be a
 * second, different count ("4 recent drafts" under 12 on the web, "N total
 * drafts" here, which counted sent drafts too).
 */
class HomeDraftCountsTest {
    @Test
    fun theTrendSaysWhatTheNumberCounts() {
        assertEquals("drafts waiting to send", kinTalesReviewTrend(12))
        assertEquals("all caught up", kinTalesReviewTrend(0))
    }

    @Test
    fun theListSaysWhenItShowsFewerThanAreWaiting() {
        assertEquals("Newest 4 of 12 drafts.", pendingShownLine(shown = 4, total = 12))
        assertNull(pendingShownLine(shown = 4, total = 4))
        assertNull(pendingShownLine(shown = 0, total = 0))
    }

    @Test
    fun aDraftWithNoCopyIsNotCounted() {
        val drafts = listOf(
            GeneratedDraft(_id = "real", status = "pending", generatedCopy = "A tale."),
            GeneratedDraft(_id = "snake", status = "generated", generated_copy = "Another."),
            GeneratedDraft(_id = "shell", status = "pending"),
        )
        assertEquals(setOf("real", "snake"), draftsAwaitingReview(drafts).map { it._id }.toSet())
    }
    // #2915: Home's number is the KinTales Drafts bucket's number: generated drafts and visit KinTales in draft.
    @Test
    fun aVisitKinTaleStillInDraftCountsWhateverItsDate() {
        val reports = listOf(
            KinCareReport(_id = "old", status = "DRAFT", createdAt = "2025-03-01T10:00:00.000Z"),
            KinCareReport(_id = "lower", status = "draft"),
            KinCareReport(_id = "sent", status = "SENT"),
        )
        assertEquals(2, kinTaleDraftReportCount(reports))
    }
}
