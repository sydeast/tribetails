package com.tribetails.auntieos.web.screens.schedule

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * #1941: the visit sheet's Actions and Reschedule were read-only on a
 * cancelled visit while Staffing still offered "Choose an Auntie".
 */
class CancelledVisitStaffingTest {
    @Test
    fun aCancelledVisitInAnySpellingIsReadOnly() {
        for (status in listOf("CANCELLED", "cancelled", "CANCELED", " Canceled ")) {
            assertTrue(isCancelledVisitStatus(status), status)
        }
    }

    @Test
    fun aLiveOrFinishedVisitKeepsItsStaffingControls() {
        for (status in listOf("SCHEDULED", "ON_MY_WAY", "ARRIVED", "DEPARTED", "COMPLETED", "")) {
            assertFalse(isCancelledVisitStatus(status), status)
        }
    }

    @Test
    fun theReadOnlyLineIsTheOwnersWords() {
        assertTrue("cancelled" in CANCELLED_VISIT_ASSIGN_LINE)
        assertFalse("—" in CANCELLED_VISIT_ASSIGN_LINE)
    }
}
