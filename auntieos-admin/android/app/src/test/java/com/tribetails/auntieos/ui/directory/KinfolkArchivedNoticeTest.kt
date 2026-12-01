package com.tribetails.auntieos.ui.directory

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId

/** #1957: an archived household's profile says when it was archived and why. */
class KinfolkArchivedNoticeTest {

    private val chicago = ZoneId.of("America/Chicago")

    @Test
    fun theTitleCarriesTheDayInTheOperatorsZone() {
        assertEquals("Archived Nov 10, 2026", kinfolkArchivedTitle("2026-11-10T18:30:00.000Z", chicago))
        // Late evening in Chicago is the next day in UTC; the operator's day wins.
        assertEquals("Archived Nov 10, 2026", kinfolkArchivedTitle("2026-11-11T03:30:00Z", chicago))
    }

    @Test
    fun anUnreadableOrMissingDayLeavesJustArchived() {
        assertEquals("Archived", kinfolkArchivedTitle("", chicago))
        assertEquals("Archived", kinfolkArchivedTitle("last week", chicago))
    }

    @Test
    fun theReasonLine() {
        assertEquals("Reason: Moved away", kinfolkArchivedReasonLine(" Moved away "))
        assertEquals("No reason was given.", kinfolkArchivedReasonLine("  "))
    }
}
