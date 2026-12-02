package com.tribetails.auntieos.web.screens.booking

import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** #2031: the Declined requests rows under Bookings > History. */
class DeclinedRequestsTest {
    private val chicago = TimeZone.of("America/Chicago")
    // Nov 19, 2026 09:00 in Chicago (15:00 UTC); Nov 10, 2026 12:00 in Chicago.
    private val nov19 = 1_795_100_400_000L
    private val nov10 = 1_794_333_600_000L

    private fun row(
        startTimeMs: Long? = nov19,
        requestedDate: String? = null,
        timeBlockLabel: String? = null,
        declinedAtMs: Long? = nov10,
        declineNote: String? = "We are full that day.",
    ) = DeclinedRequestRow("fam1", "req_1", "v1", "The Rivera Home", "60 Minute", startTimeMs, requestedDate, timeBlockLabel, declinedAtMs, declineNote)

    @Test
    fun aClockTimeAskReadsOnTheBusinessClock() {
        assertEquals("Nov 19, 2026 09:00", declinedAskedLabel(row(), chicago))
    }

    @Test
    fun aTimeBlockAskReadsAsItsWindowNeverAClockTime() {
        assertEquals(
            "Nov 26, 2026, Midday (11 AM to 3 PM)",
            declinedAskedLabel(row(startTimeMs = null, requestedDate = "2026-11-26", timeBlockLabel = "Midday (11 AM to 3 PM)"), chicago),
        )
    }

    @Test
    fun aDayOnlyAskReadsAsItsDayAndNoDateSaysSo() {
        assertEquals("Nov 26, 2026", declinedAskedLabel(row(startTimeMs = null, requestedDate = "2026-11-26"), chicago))
        assertEquals("No date on the request", declinedAskedLabel(row(startTimeMs = null), chicago))
    }

    @Test
    fun theDeclineTimeAndTheNoteSentOrThatNoneWas() {
        assertEquals("Declined Nov 10, 2026 12:00", declinedAtLabel(row(), chicago))
        assertNull(declinedAtLabel(row(declinedAtMs = null), chicago))
        assertEquals("Note sent: We are full that day.", declinedNoteLine(row()))
        assertEquals("No note was sent.", declinedNoteLine(row(declineNote = null)))
    }

    @Test
    fun theCallableAnswerParsesAndARowWithoutIdsIsDropped() {
        val rows = parseDeclinedRequests(
            """{"visits":[
              {"kinfolkId":"fam1","batchId":"req_1","visitId":"v1","kinfolkName":null,"serviceType":"60 Minute",
               "startTimeMs":$nov19,"requestedDate":null,"timeBlockLabel":null,"declinedAtMs":$nov10,"declineNote":"  "},
              {"kinfolkId":"","batchId":"req_2","visitId":"v2"}
            ]}""",
        )
        assertEquals(1, rows.size)
        assertEquals(nov19, rows[0].startTimeMs)
        assertNull(rows[0].kinfolkName)
        assertNull(rows[0].declineNote)
    }
}
