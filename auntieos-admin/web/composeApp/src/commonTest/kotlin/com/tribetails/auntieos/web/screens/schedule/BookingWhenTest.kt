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

    /**
     * #2245: the visit a "Kinfolk requested a KinCare visit" notice opens reads
     * the same date and time the server stores on that notice for the office
     * (`mytribe/functions/test/buildNotificationDetail.test.ts`: "Aug 21, 2026"
     * / "17:00" for 22:00Z, "Jan 16, 2026" / "17:00" for 23:00Z), on both sides
     * of daylight saving time. This console's notice rows carry no time.
     */
    @Test fun aRequestedVisitReadsWhatItsNoticeSaysInSummerAndWinter() {
        assertEquals("Aug 21, 2026 17:00", displayDateTime("2026-08-21T22:00:00Z", chicago))
        assertEquals("Jan 16, 2026 17:00", displayDateTime("2026-01-16T23:00:00Z", chicago))
        // Another zone reads another hour, so the match above is the business
        // zone's doing, not this machine's clock.
        assertEquals("Aug 21, 2026 18:00", displayDateTime("2026-08-21T22:00:00Z", TimeZone.of("America/New_York")))
    }
}
