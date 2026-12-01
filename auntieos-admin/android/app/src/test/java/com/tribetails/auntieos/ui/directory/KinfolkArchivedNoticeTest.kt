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

    @Test
    fun anArchivedHouseholdsActionsAreOffWithTheReason() {
        // #1957 (ruling 2026-12-01): Call, Text, Invite to portal and Give credit
        // read this one reason on an archived household, and nothing otherwise.
        assertEquals("Household archived.", archivedActionReason("archived"))
        assertEquals("Household archived.", archivedActionReason(" Archived "))
        assertEquals(null, archivedActionReason("active"))
        assertEquals(null, archivedActionReason(""))
    }

    @Test
    fun theInviteIsOffOnAnArchivedHouseholdBeforeAnyOtherReason() {
        assertEquals("Household archived.", portalInviteBlocker("catch@hanasamku.com", null, archived = true))
        assertEquals("Household archived.", portalInviteBlocker("", true, archived = true))
        assertEquals(null, portalInviteBlocker("catch@hanasamku.com", false, archived = false))
        assertEquals("Already on the portal.", portalInviteBlocker("catch@hanasamku.com", true))
    }
}
