package com.tribetails.auntieos.ui.admin.scheduling

import com.tribetails.auntieos.data.contracts.ListDeclinedBookingRequestsResultVisit
import com.tribetails.auntieos.data.contracts.decodeListDeclinedBookingRequestsResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId

/** #2031: the Declined requests rows under History. */
class DeclinedRequestsTest {
    private val chicago = ZoneId.of("America/Chicago")
    // Nov 19, 2026 09:00 in Chicago (15:00 UTC); Nov 10, 2026 12:00 in Chicago.
    private val nov19 = 1_795_100_400_000L
    private val nov10 = 1_794_333_600_000L

    private fun visit(
        startTimeMs: Long? = nov19,
        requestedDate: String? = null,
        timeBlockLabel: String? = null,
        declinedAtMs: Long? = nov10,
        declineNote: String? = "We are full that day.",
    ) = ListDeclinedBookingRequestsResultVisit(
        kinfolkId = "fam1", batchId = "req_1", visitId = "v1", kinfolkName = "The Rivera Home",
        serviceType = "60 Minute", startTimeMs = startTimeMs, requestedDate = requestedDate,
        timeBlockLabel = timeBlockLabel, declinedAtMs = declinedAtMs, declineNote = declineNote,
    )

    @Test fun `a clock-time ask reads on the business clock`() {
        assertEquals("Nov 19, 2026 09:00", declinedAskedLabel(visit(), chicago))
    }

    @Test fun `a Time Block ask reads as its window, never a clock time`() {
        assertEquals(
            "Nov 26, 2026, Midday (11 AM to 3 PM)",
            declinedAskedLabel(visit(startTimeMs = null, requestedDate = "2026-11-26", timeBlockLabel = "Midday (11 AM to 3 PM)"), chicago),
        )
    }

    @Test fun `a day-only ask reads as its day, and a request with no date says so`() {
        assertEquals("Nov 26, 2026", declinedAskedLabel(visit(startTimeMs = null, requestedDate = "2026-11-26"), chicago))
        assertEquals("No date on the request", declinedAskedLabel(visit(startTimeMs = null), chicago))
    }

    @Test fun `the decline time and the note sent, or that none was`() {
        assertEquals("Declined Nov 10, 2026 12:00", declinedAtLabel(visit(), chicago))
        assertNull(declinedAtLabel(visit(declinedAtMs = null), chicago))
        assertEquals("Note sent: We are full that day.", declinedNoteLine(visit()))
        assertEquals("No note was sent.", declinedNoteLine(visit(declineNote = "  ")))
        assertEquals("No note was sent.", declinedNoteLine(visit(declineNote = null)))
    }

    @Test fun `the callable answer decodes into rows`() {
        val out = decodeListDeclinedBookingRequestsResult(
            mapOf(
                "visits" to listOf(
                    mapOf(
                        "kinfolkId" to "fam1", "batchId" to "req_1", "visitId" to "v1", "kinfolkName" to null,
                        "serviceType" to "60 Minute", "startTimeMs" to nov19, "requestedDate" to null,
                        "timeBlockLabel" to null, "declinedAtMs" to nov10, "declineNote" to null,
                    ),
                ),
            ),
        )
        assertEquals(1, out.visits.size)
        assertEquals(nov19, out.visits[0].startTimeMs)
        assertNull(out.visits[0].kinfolkName)
    }
}
