package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.data.admin.NotificationDetail
import com.tribetails.auntieos.data.admin.NotificationEntry
import com.tribetails.auntieos.data.model.KinCareSession
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * #2245: an older "Kinfolk requested a KinCare visit" row read "Fri, Aug 21 ·
 * 6:00 PM" while the visit its Open landed on read 5:00 PM.
 *
 * The row prints the date and time the server stored on the notice
 * (`buildNotificationDetail`, business clock since #2780). The KinCare detail
 * ([shortIso]) and the focused-booking card ([focusedVisitWhen]) format the
 * visit's start instant on the same clock (#2795). The server half of this
 * fixture is `mytribe/functions/test/buildNotificationDetail.test.ts`: it
 * stores "Aug 21, 2026" / "17:00" for 22:00Z and "Jan 16, 2026" / "17:00" for
 * 23:00Z, with the business in Chicago.
 */
class RequestNoticeVisitTimeTest {

    private val zone = ZoneId.of("America/Chicago")

    private fun rowWhen(bookingDate: String, bookingTime: String): String {
        val entry = NotificationEntry(
            id = "n1",
            key = "kincare.requested",
            detail = NotificationDetail(bookingDate = bookingDate, bookingTime = bookingTime),
        )
        return notificationDetailSummary(entry).replace(" · ", " ")
    }

    @Test
    fun summerRowAndVisitReadTheSameTime() {
        val row = rowWhen("Aug 21, 2026", "17:00")
        assertEquals("Aug 21, 2026 17:00", row)
        assertEquals(row, shortIso("2026-08-21T22:00:00Z", zone = zone))
        assertEquals(row, focusedVisitWhen(KinCareSession(startTime = "2026-08-21T22:00:00Z"), zone))
    }

    @Test
    fun winterRowAndVisitReadTheSameTime() {
        val row = rowWhen("Jan 16, 2026", "17:00")
        assertEquals(row, shortIso("2026-01-16T23:00:00Z", zone = zone))
        assertEquals(row, focusedVisitWhen(KinCareSession(startTime = "2026-01-16T23:00:00Z"), zone))
    }

    @Test
    fun theVisitReadsTheBusinessClockNotTheDeviceClock() {
        // The same instant in another zone is another hour, so the equality
        // above is the business zone's doing, not a coincidence.
        assertEquals("Aug 21, 2026 18:00", shortIso("2026-08-21T22:00:00Z", zone = ZoneId.of("America/New_York")))
    }
}
