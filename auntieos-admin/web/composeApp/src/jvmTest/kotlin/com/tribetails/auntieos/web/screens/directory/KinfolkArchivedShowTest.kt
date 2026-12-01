package com.tribetails.auntieos.web.screens.directory

import com.tribetails.auntieos.web.data.KINFOLK_NEVER_WRITTEN_KEYS
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.kinfolkChanges
import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #1957 on the console: an archived household leaves the default Kinfolk list and
 * count, "Archived" under Show brings it back, and its profile says when and why.
 */
class KinfolkArchivedShowTest {

    private val chicago = TimeZone.of("America/Chicago")

    @Test
    fun theShowPickerSplitsArchivedFromTheRest() {
        assertTrue(kinfolkMatchesShow("active", KinfolkShow.All))
        assertTrue(kinfolkMatchesShow("prospect", KinfolkShow.All))
        assertTrue(!kinfolkMatchesShow("archived", KinfolkShow.All))
        assertTrue(kinfolkMatchesShow(" Archived ", KinfolkShow.Archived))
        assertTrue(!kinfolkMatchesShow("inactive", KinfolkShow.Archived))
        assertEquals(listOf("All kinfolk", "Archived"), KinfolkShow.entries.map { it.label })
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
    fun theEmptyStateNamesTheShowChoice() {
        assertEquals("No archived Kinfolk", kinfolkShowEmptyText(KinfolkShow.Archived).first)
        assertEquals("Every household on file is archived", kinfolkShowEmptyText(KinfolkShow.All).first)
    }

    @Test
    fun theProfileNoticeCarriesTheDayAndTheReason() {
        assertEquals("Archived Nov 10, 2026", kinfolkArchivedTitle("2026-11-10T18:30:00.000Z", chicago))
        assertEquals("Archived Nov 10, 2026", kinfolkArchivedTitle("2026-11-11T03:30:00Z", chicago))
        assertEquals("Archived", kinfolkArchivedTitle("", chicago))
        assertEquals("Reason: Moved away", kinfolkArchivedReasonLine(" Moved away "))
        assertEquals("No reason was given.", kinfolkArchivedReasonLine(""))
    }

    @Test
    fun theArchiveFieldsAreNeverWrittenByTheConsole() {
        assertTrue(KINFOLK_NEVER_WRITTEN_KEYS.containsAll(setOf("archivedAt", "archivedReason", "archivedBy")))
        val loaded = Kinfolk(_id = "kf1", firstName = "Dana", status = "archived", archivedAt = "2026-11-10T18:30:00Z", archivedReason = "Moved")
        val edited = loaded.copy(firstName = "Dane", archivedReason = "")
        assertEquals(listOf("firstName"), kinfolkChanges(loaded, edited).map { it.path.first() })
    }
}
