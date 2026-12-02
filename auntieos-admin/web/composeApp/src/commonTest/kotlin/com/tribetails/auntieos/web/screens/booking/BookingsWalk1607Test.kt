package com.tribetails.auntieos.web.screens.booking

import com.tribetails.auntieos.web.data.BookingNote
import com.tribetails.auntieos.web.data.StaffMember
import com.tribetails.auntieos.web.screens.schedule.bookingNoteAuthorLabel
import com.tribetails.auntieos.web.screens.schedule.bookingNoteByline
import kotlin.test.Test
import kotlin.test.assertEquals

/** #1607: the bulk bar fits the selection, and a staff note names its writer. */
class BookingsWalk1607Test {
    @Test
    fun scheduledVisitsAreOfferedCancelOnly() {
        assertEquals(listOf("CANCEL"), bulkActionsForStatuses(listOf("SCHEDULED", "scheduled")))
        assertEquals(listOf("CANCEL"), bulkActionsForStatuses(listOf("DEPARTED")))
    }

    @Test
    fun requestsAreOfferedApproveAndReject() {
        assertEquals(listOf("APPROVE", "REJECT"), bulkActionsForStatuses(listOf("PENDING")))
        assertEquals(listOf("APPROVE", "REJECT", "CANCEL"), bulkActionsForStatuses(listOf("DRAFT", "SCHEDULED")))
    }

    @Test
    fun finishedVisitsAreOfferedNothing() {
        assertEquals(emptyList(), bulkActionsForStatuses(listOf("COMPLETED", "CANCELLED")))
    }

    @Test
    fun aStaffNoteIsNamedByItsWriterNotCalledAuntie() {
        val roster = listOf(StaffMember(uid = "u-owner", displayName = "The office"))
        assertEquals("The office", bookingNoteAuthorLabel(BookingNote(authorUid = "u-owner", authorRole = "admin"), roster))
        assertEquals("Staff", bookingNoteAuthorLabel(BookingNote(authorUid = "u-gone", authorRole = "admin"), roster))
        assertEquals("Staff", bookingNoteAuthorLabel(BookingNote(authorUid = "u-owner", authorRole = "admin"), null))
        assertEquals("Kinfolk", bookingNoteAuthorLabel(BookingNote(authorRole = "kinfolk"), roster))
        // #1882: a staff member with only an email on file is signed by role, never the address.
        val noName = listOf(StaffMember(uid = "u-mail", displayName = null, email = "e2e-admin@tribetails.com", role = "owner"))
        assertEquals("Office", bookingNoteAuthorLabel(BookingNote(authorUid = "u-mail", authorRole = "admin"), noName))
    }

    /** #2024: a Kinfolk-facing note is signed like an internal note, the writer and the business-clock time. */
    @Test
    @OptIn(kotlin.time.ExperimentalTime::class)
    fun aKinfolkFacingNoteIsSignedWithItsWriterAndTime() {
        val chicago = kotlinx.datetime.TimeZone.of("America/Chicago")
        val roster = listOf(StaffMember(uid = "u-owner", displayName = null, role = "owner"))
        val at = kotlin.time.Instant.parse("2026-11-12T03:10:00Z").toEpochMilliseconds()
        assertEquals(
            "Office · Nov 11, 2026 21:10",
            bookingNoteByline(BookingNote(authorUid = "u-owner", authorRole = "admin", createdAtMs = at), roster, chicago),
        )
        assertEquals("Staff", bookingNoteByline(BookingNote(authorUid = "u-gone", authorRole = "admin"), roster, chicago))
    }
}
