package com.tribetails.auntieos.ui.admin.scheduling

import com.tribetails.auntieos.data.contracts.CancelRequestDto
import com.tribetails.auntieos.data.contracts.RescheduleRequestDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/**
 * #438 (+ #399 item 2): the two asks a household can leave on a visit, merged
 * into one queue. Pure; the screen and the view model are shells around this.
 */
class VisitRequestQueueTest {

    private fun cancel(
        visitId: String = "v1",
        kinfolkId: String = "fam-1",
        requestedAtMs: Long? = 100L,
        title: String? = "Evening sit",
        kinfolkName: String? = "The Devlins",
    ) = CancelRequestDto(
        kinfolkId = kinfolkId,
        batchId = "b1",
        visitId = visitId,
        kinfolkName = kinfolkName,
        title = title,
        serviceType = "Pet Sitting",
        kinNames = listOf("Nutmeg"), kinIds = emptyList(),
        status = "confirmed",
        startTimeMs = 1_700_000_000_000L,
        endTimeMs = null,
        reason = "We are taking her with us",
        requestedAtMs = requestedAtMs,
    )

    private fun reschedule(
        visitId: String = "v2",
        kinfolkId: String = "fam-2",
        requestedAtMs: Long? = 200L,
        title: String? = "Morning drop-in",
        kinfolkName: String? = "The Wrens",
    ) = RescheduleRequestDto(
        kinfolkId = kinfolkId,
        batchId = "b2",
        visitId = visitId,
        kinfolkName = kinfolkName,
        title = title,
        serviceType = "Drop-in Visit",
        kinNames = listOf("Biscuit"), kinIds = emptyList(),
        status = "confirmed",
        currentStartTimeMs = 1_700_000_000_000L,
        currentEndTimeMs = null,
        proposedStartTimeMs = 1_700_100_000_000L,
        proposedEndTimeMs = null, currentWindow = null, proposedWindow = null,
        reason = "Flight moved",
        requestedAtMs = requestedAtMs,
    )

    @Test
    fun mergesBothQueuesOldestFirst() {
        val rows = mergeVisitRequests(
            listOf(reschedule(requestedAtMs = 300L)),
            listOf(cancel(requestedAtMs = 100L), cancel(visitId = "v9", requestedAtMs = 200L)),
        )
        assertEquals(listOf(100L, 200L, 300L), rows.map { it.requestedAtMs })
    }

    @Test
    fun aRowWithNoTimestampSortsLastRatherThanPretendingItWaitedSince1970() {
        val rows = mergeVisitRequests(
            listOf(reschedule(requestedAtMs = null)),
            listOf(cancel(requestedAtMs = 100L)),
        )
        assertEquals(listOf("Cancel", "Reschedule"), rows.map { it.kindLabel() })
    }

    @Test
    fun keySeparatesTheTwoAsksOneVisitCanCarryAtOnce() {
        // A household that proposed a new time and then decided to cancel
        // outright has both rows on the same visit path. Keying on the path
        // alone would collapse them and resolve the wrong one.
        val sameVisit = mergeVisitRequests(
            listOf(reschedule(visitId = "v1", kinfolkId = "fam-1")),
            listOf(cancel(visitId = "v1", kinfolkId = "fam-1")),
        )
        assertEquals(2, sameVisit.size)
        assertNotEquals(sameVisit[0].key, sameVisit[1].key)
    }

    @Test
    fun keyIsUniqueAcrossHouseholds() {
        // A visit id is only unique inside its household.
        val a = VisitRequestRow.Cancel(cancel(kinfolkId = "fam-1")).key
        val b = VisitRequestRow.Cancel(cancel(kinfolkId = "fam-2")).key
        assertNotEquals(a, b)
    }

    @Test
    fun `#1744 a request with no title names the KinCare, never the stored key`() {
        val catalog = com.tribetails.auntieos.ui.admin.ServiceCatalog(mapOf("Long walk" to "45"), mapOf("Long walk" to "45"))
        val row = VisitRequestRow.Cancel(cancel(title = null).copy(serviceType = "visit_45"))
        assertEquals("Long walk", row.titleIn(catalog))
        assertEquals("Long walk · Nutmeg", row.subject(catalog))
        assertEquals("Evening sit", VisitRequestRow.Cancel(cancel()).titleIn(catalog))
        assertEquals("Visit", VisitRequestRow.Cancel(cancel(title = null).copy(serviceType = null)).titleIn(catalog))
    }
    @Test
    fun titleFallsBackToServiceThenToAPlainWord() {
        assertEquals("Evening sit", VisitRequestRow.Cancel(cancel()).title)
        assertEquals("Pet Sitting", VisitRequestRow.Cancel(cancel(title = null)).title)
        assertEquals(
            "Visit",
            VisitRequestRow.Cancel(cancel(title = null).copy(serviceType = null)).title,
        )
    }

    @Test
    fun acceptLabelSaysWhatTheDecisionActuallyDoes() {
        // Never a bare "Accept": accepting a cancellation and accepting a
        // reschedule do opposite things to the schedule.
        assertEquals("Cancel the visit", VisitRequestRow.Cancel(cancel()).acceptLabel())
        assertEquals("Move the visit", VisitRequestRow.Reschedule(reschedule()).acceptLabel())
    }

    @Test
    fun declineNoteLabelIsTheSameOptionalPromptForEveryKind() {
        // #700: the office does not owe the household a reason, so the field is
        // one shared "optional extra" prompt rather than a per-kind question.
        assertEquals(
            "Anything to add for the household (optional)",
            VisitRequestRow.Cancel(cancel()).declineNoteLabel(),
        )
        assertEquals(
            "Anything to add for the household (optional)",
            VisitRequestRow.Reschedule(reschedule()).declineNoteLabel(),
        )
    }

    @Test
    fun bothQueuesEmptyIsAnEmptyList() {
        assertEquals(emptyList<VisitRequestRow>(), mergeVisitRequests(emptyList(), emptyList()))
    }

    // ── #1577: whose request it is ──────────────────────────────────────────
    @Test
    fun theCardIsTitledWithTheHouseholdNotTheService() {
        val rows = mergeVisitRequests(listOf(reschedule()), listOf(cancel()))
        assertEquals(listOf("The Devlins", "The Wrens"), rows.map { it.householdLabel() })
        assertEquals(listOf("Evening sit · Nutmeg", "Morning drop-in · Biscuit"), rows.map { it.subject() })
    }
    @Test
    fun aHouseholdThatDidNotReadSaysSoRatherThanBorrowingTheServiceName() {
        val row = mergeVisitRequests(emptyList(), listOf(cancel(kinfolkName = null))).single()
        assertEquals(HOUSEHOLD_NOT_ON_FILE, row.householdLabel())
        assertEquals("Cancel this visit", row.acceptConfirmTitle())
        val blank = mergeVisitRequests(emptyList(), listOf(cancel(kinfolkName = "  "))).single()
        assertEquals(HOUSEHOLD_NOT_ON_FILE, blank.householdLabel())
    }
    @Test
    fun acceptAndDeclineStepsNameTheHousehold() {
        val (c, r) = mergeVisitRequests(listOf(reschedule()), listOf(cancel()))
        assertEquals("Cancel this visit for The Devlins", c.acceptConfirmTitle())
        assertEquals("Keep this visit for The Devlins", c.declineConfirmTitle())
        assertEquals("Move this visit for The Wrens", r.acceptConfirmTitle())
        assertEquals("Decline this new time from The Wrens", r.declineConfirmTitle())
    }

    /** #2422: the detail's "Kin" fact counts a Kin with no name on file. */
    @Test
    fun kinFactCountsNamelessKin() {
        val nameless = mergeVisitRequests(emptyList(), listOf(cancel().copy(kinNames = emptyList(), kinIds = listOf("k1", "k2")))).single()
        assertEquals("2 (names not on file)", com.tribetails.auntieos.domain.requestKinLine(nameless.kinIds, nameless.kinNameList, "Not on the visit"))
        val mixed = mergeVisitRequests(listOf(reschedule().copy(kinIds = listOf("k1", "k2"))), emptyList()).single()
        assertEquals("Biscuit · 1 without a name on file", com.tribetails.auntieos.domain.requestKinLine(mixed.kinIds, mixed.kinNameList, "Not on the visit"))
        val none = mergeVisitRequests(emptyList(), listOf(cancel().copy(kinNames = emptyList()))).single()
        assertEquals("Not on the visit", com.tribetails.auntieos.domain.requestKinLine(none.kinIds, none.kinNameList, "Not on the visit"))
    }
}
