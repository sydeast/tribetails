package com.tribetails.auntieos.web.screens.sessions

import com.tribetails.auntieos.web.data.KinCareReport
import kotlin.test.Test
import kotlin.test.assertEquals

/** #2257, the console half: a card says when its visit has a saved KinTale draft. */
class KinTaleDraftMarkTest {
    @Test
    fun aVisitWithAnUnsentDraftIsMarkedAndOnlyThatVisit() {
        val reports = listOf(
            KinCareReport(_id = "d1", sessionId = "s1", status = "DRAFT"),
            KinCareReport(_id = "r2", sessionId = "s2", status = "SENT", sentAt = "2026-07-16T16:00:00Z"),
            KinCareReport(_id = "d3", sessionId = "s3", status = "DRAFT", sentAt = "2026-07-16T16:00:00Z"),
            KinCareReport(_id = "d4", sessionId = " ", status = "DRAFT"),
        )
        assertEquals(setOf("s1"), visitsWithSavedDraft(reports))
        assertEquals(emptySet(), visitsWithSavedDraft(emptyList()))
    }

    @Test
    fun theButtonReadsFinishWhenADraftIsSaved() {
        assertEquals("Finish the KinTale", sendTheKinTaleLabel(hasDraft = true))
        assertEquals("Send the KinTale", sendTheKinTaleLabel(hasDraft = false))
    }
}
