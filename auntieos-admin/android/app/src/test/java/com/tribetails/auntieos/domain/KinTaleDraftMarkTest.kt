package com.tribetails.auntieos.domain

import com.tribetails.auntieos.data.model.KinCareReport
import org.junit.Assert.assertEquals
import org.junit.Test

/** #2257: the Auntie Time card says when a visit has a saved KinTale draft. */
class KinTaleDraftMarkTest {
    @Test
    fun `a visit with an unsent draft is marked, and only that visit`() {
        val reports = listOf(
            KinCareReport(id = "d1", sessionId = "s1", status = "DRAFT", sentAt = ""),
            KinCareReport(id = "r2", sessionId = "s2", status = "SENT", sentAt = "2026-07-16T16:00:00Z"),
            KinCareReport(id = "d3", sessionId = "s3", status = "DRAFT", sentAt = "2026-07-16T16:00:00Z"),
            KinCareReport(id = "d4", sessionId = " ", status = "DRAFT"),
        )
        assertEquals(setOf("s1"), visitsWithSavedDraft(reports))
        assertEquals(emptySet<String>(), visitsWithSavedDraft(emptyList()))
    }

    @Test
    fun `the button reads Finish the KinTale when a draft is saved`() {
        assertEquals("Finish the KinTale", sendTheKinTaleLabel(hasDraft = true))
        assertEquals("Send the KinTale", sendTheKinTaleLabel(hasDraft = false))
    }
}
