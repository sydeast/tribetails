package com.tribetails.auntieos.web.screens.sessions

import com.tribetails.auntieos.web.data.KinCareSession
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.datetime.TimeZone

/**
 * #2043, the console half: the Auntie Time card shows the arrival and
 * departure the clock stamped, on the business clock.
 */
class AuntieTimeClockStampsTest {
    private val chicago = TimeZone.of("America/Chicago")

    @Test
    fun aDepartedVisitReadsItsArrivalAndDepartureOnTheBusinessClock() {
        val s = KinCareSession(_id = "s", status = "DEPARTED", arrivedAt = "2026-11-11T03:54:00Z", departedAt = "2026-11-11T03:56:00Z")
        assertEquals("Arrived 21:54 · Departed 21:56", clockStampsLine(s, chicago))
    }

    @Test
    fun anArrivedVisitShowsTheArrivalAlone() {
        val s = KinCareSession(_id = "s", status = "ARRIVED", arrivedAt = "2026-11-11T03:54:00Z")
        assertEquals("Arrived 21:54", clockStampsLine(s, chicago))
    }

    @Test
    fun noStampAnUnreadableStampOrAVisitNotClockedInShowsNothing() {
        assertEquals("", clockStampsLine(KinCareSession(_id = "s", status = "COMPLETED"), chicago))
        assertEquals("", clockStampsLine(KinCareSession(_id = "s", status = "ARRIVED", arrivedAt = "soon"), chicago))
        assertEquals("", clockStampsLine(KinCareSession(_id = "s", status = "SCHEDULED", arrivedAt = "2026-11-11T03:54:00Z"), chicago))
    }
}
