package com.tribetails.auntieos.ui.invoices

import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Test

/** #1968: a visit on an invoice carries the business day of its start, everywhere. */
class LinkedVisitDayTest {
    private val chicago = ZoneId.of("America/Chicago")

    @Test
    fun anEveningVisitIsDatedByItsBusinessDayNotTheUtcDay() {
        // 7:30 PM on Nov 11 in Chicago is stored as Nov 12 in UTC.
        assertEquals("2026-11-11", linkedVisitDay("2026-11-12T01:30:00Z", null, chicago))
    }

    @Test
    fun theStartWinsOverACompletionAfterMidnight() {
        // Started 9 PM Jul 10, finished 12:30 AM Jul 11: one visit, Jul 10, the day its line names.
        assertEquals("2026-07-10", linkedVisitDay("2026-07-11T02:00:00Z", "2026-07-11T05:30:00Z", chicago))
    }

    @Test
    fun theCompletionIsTheFallbackWhenThereIsNoStart() {
        assertEquals("2026-07-10", linkedVisitDay("", "2026-07-11T02:00:00Z", chicago))
        assertEquals("", linkedVisitDay(null, null, chicago))
    }

    /** #1828: the day as the invoice screens print it, "Nov 11, 2026", never the stored key. */
    @Test
    fun theVisitDayReadsAsTheAdminDate() {
        assertEquals(
            "Nov 11, 2026",
            com.tribetails.auntieos.domain.AdminTime.dayKeyLabel(linkedVisitDay("2026-11-12T01:30:00Z", null, chicago)),
        )
    }
}
