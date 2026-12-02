package com.kinfolk.portal.screens.schedule

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** #2129: the booking wizard's step row says "Kin", as the web portal does, never "Pets" or "Client". */
class BookingWizardStepLabelsTest {
    @Test
    fun stepOneIsKin() {
        assertEquals("Kin", BOOKING_WIZARD_STEP_LABELS.first())
        assertEquals(listOf("Kin", "KinCare Duration", "Dates", "Extra Love", "Review"), BOOKING_WIZARD_STEP_LABELS)
    }

    @Test
    fun noStepSaysPetOrClient() {
        BOOKING_WIZARD_STEP_LABELS.forEach {
            assertFalse(it.contains("pet", ignoreCase = true), it)
            assertFalse(it.contains("client", ignoreCase = true), it)
        }
    }
}
