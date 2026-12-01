package com.tribetails.auntieos.web.screens.schedule

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * #2023, the console half: the New visit form takes 1 to 1440 minutes, the
 * range `createKinCareSession` takes, and a dim Schedule visit names what is
 * missing. The same cases as the web's `NewVisitDialog.test.tsx`.
 */
class NewVisitMinutesTest {

    @Test
    fun refusesMinutesTheServerWouldRefuse() {
        for (typed in listOf("-5", "0", "99999", "1441", "2.5", "", "abc")) {
            assertFalse(newVisitMinutesOk(typed), typed)
        }
    }

    @Test
    fun takesOneToTheLongestVisit() {
        assertTrue(newVisitMinutesOk("1"))
        assertTrue(newVisitMinutesOk(" 30 "))
        assertTrue(newVisitMinutesOk("1440"))
        assertEquals("Enter a whole number of minutes from 1 to 1440.", NEW_VISIT_MINUTES_MESSAGE)
    }

    @Test
    fun namesWhatTheDimButtonIsWaitingFor() {
        assertEquals(
            "Pick a household and a service to schedule.",
            newVisitMissingLine(householdPicked = false, servicePicked = false, datePicked = true, timePicked = true),
        )
        assertEquals(
            "Pick a service, a date and a start time to schedule.",
            newVisitMissingLine(householdPicked = true, servicePicked = false, datePicked = false, timePicked = false),
        )
        assertNull(newVisitMissingLine(householdPicked = true, servicePicked = true, datePicked = true, timePicked = true))
    }
}
