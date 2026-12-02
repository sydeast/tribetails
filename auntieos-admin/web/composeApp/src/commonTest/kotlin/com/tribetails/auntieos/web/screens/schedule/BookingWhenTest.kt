package com.tribetails.auntieos.web.screens.schedule

import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2777, #1828 ruling 2026-11-12: Booking detail's When reads like "Nov 10,
 * 2026 22:32" on the business clock, month as a word, 24-hour, no weekday.
 */
class BookingWhenTest {
    private val chicago = TimeZone.of("America/Chicago")

    @Test fun anInstantReadsOnTheBusinessClockWithNoWeekday() {
        assertEquals("Jul 16, 2026 20:00", displayDateTime("2026-07-17T01:00:00Z", chicago))
    }

    @Test fun aZonelessStampIsAlreadyTheBusinessClock() {
        assertEquals("Nov 10, 2026 22:32", displayDateTime("2026-11-10T22:32:00", chicago))
    }

    @Test fun aBlankTimeSaysNotSetAndAnUnreadableOneIsShownAsItCame() {
        assertEquals("Not set", displayDateTime("", chicago))
        assertEquals("sometime", displayDateTime("sometime", chicago))
    }
}
