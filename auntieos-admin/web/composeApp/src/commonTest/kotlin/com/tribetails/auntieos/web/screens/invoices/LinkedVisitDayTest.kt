package com.tribetails.auntieos.web.screens.invoices

import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals

/** #1968: a visit on an invoice carries the business day of its start, everywhere. */
class LinkedVisitDayTest {
    private val chicago = TimeZone.of("America/Chicago")

    @Test
    fun anEveningVisitIsDatedByItsBusinessDayNotTheUtcDay() {
        // 7:30 PM on Nov 11 in Chicago is stored as Nov 12 in UTC.
        assertEquals("2026-11-11", linkedVisitDay("2026-11-12T01:30:00Z", "", chicago))
    }

    @Test
    fun theStartWinsOverACompletionAfterMidnight() {
        // Started 9 PM Jul 10, finished 12:30 AM Jul 11: one visit, Jul 10, the day its line names.
        assertEquals("2026-07-10", linkedVisitDay("2026-07-11T02:00:00Z", "2026-07-11T05:30:00Z", chicago))
    }

    @Test
    fun theCompletionIsTheFallbackWhenThereIsNoStart() {
        assertEquals("2026-07-10", linkedVisitDay("", "2026-07-11T02:00:00Z", chicago))
        assertEquals("", linkedVisitDay("", "", chicago))
    }
}
