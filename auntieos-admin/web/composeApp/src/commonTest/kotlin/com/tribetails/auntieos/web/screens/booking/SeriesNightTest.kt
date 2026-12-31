package com.tribetails.auntieos.web.screens.booking

import com.tribetails.auntieos.web.FakeAuntieDataSource
import com.tribetails.auntieos.web.data.KinCareVisit
import com.tribetails.auntieos.web.data.ManageSeriesResult
import com.tribetails.auntieos.web.data.ScheduleOverride
import com.tribetails.auntieos.web.data.SeriesApproval
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.data.manageBookingSeriesPayload
import com.tribetails.auntieos.web.screens.ServiceCatalog
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.time.ExperimentalTime
import kotlin.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.TimeZone
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** #2946: an Overnight is asked for as a night, and the office sets its start time when it books the request. */
@OptIn(ExperimentalTime::class)
class SeriesNightTest {

    private val chicago = TimeZone.of("America/Chicago")

    private fun night(id: String, date: String?) = KinCareVisit(
        _id = id,
        path = "families/kf1/bookings/b1/kinCares/$id",
        kinfolkName = "The Wrens",
        serviceType = "Overnight",
        status = "requested",
        requestedDate = date,
        startTimePending = true,
    )

    private fun timed(id: String, start: String) =
        night(id, null).copy(startTime = start, startTimePending = false, serviceType = "Walk")

    private fun series(vararg visits: KinCareVisit) = groupIncomingBySeries(visits.toList()).single()

    @Test
    fun aNightIsNamedByItsDate() {
        val one = series(night("v1", "2026-10-09"))
        assertEquals(listOf("Night of Oct 9, 2026, start time not set"), one.visitLines(chicago))
        assertEquals("Night of Oct 9, 2026, start time not set", one.whenLine(chicago))
        assertEquals(
            "The night of Oct 9, 2026 will go on the schedule and on the household's portal.",
            one.decisionLine(decline = false, zone = chicago),
        )
        assertEquals("Overnight on Oct 9, 2026", one.nightName(one.visits.single(), ServiceCatalog()))
    }

    @Test
    fun aVisitWithNeitherATimeNorANightStillSaysSo() {
        val one = series(night("v1", null))
        assertEquals(listOf("Time not on file"), one.visitLines(chicago))
        assertEquals("Overnight", one.nightName(one.visits.single(), ServiceCatalog()))
    }

    @Test
    fun nightsAndTimedVisitsSortTogetherAndReadAsARange() {
        val both = series(night("n1", "2026-10-09"), timed("t1", "2026-10-07T14:00:00Z"))
        assertEquals(listOf("t1", "n1"), both.visits.map { it._id })
        assertEquals(listOf("n1"), both.pendingNights.map { it._id })
        assertEquals("Oct 7, 2026 09:00 to Oct 9, 2026", both.whenLine(chicago))
        assertEquals(
            "The 2 visits from Oct 7, 2026 09:00 to Oct 9, 2026 will not be booked.",
            both.decisionLine(decline = true, zone = chicago),
        )
    }

    @Test
    fun aTypedTimeIsReadOnItsNightOnTheBusinessClock() {
        val two = series(night("n1", "2026-10-09"), night("n2", "2026-12-09"))
        assertEquals(
            mapOf(
                "n1" to Instant.parse("2026-10-10T02:00:00Z").toEpochMilliseconds(),
                "n2" to Instant.parse("2026-12-09T15:05:00Z").toEpochMilliseconds(),
            ),
            two.startTimesMs(mapOf("n1" to " 21:00 ", "n2" to "9:05"), chicago),
        )
    }

    @Test
    fun aTimeOrNightThatCannotBeReadSendsNothing() {
        val one = series(night("n1", "2026-10-09"))
        for (typed in listOf("", "9", "24:00", "21:60", "9 pm", "21:0")) {
            assertNull(one.startTimesMs(mapOf("n1" to typed), chicago), typed)
        }
        assertNull(one.startTimesMs(emptyMap(), chicago))
        assertNull(series(night("n1", null)).startTimesMs(mapOf("n1" to "21:00"), chicago))
    }

    @Test
    fun onlyAClashNotYetApprovedOverIsOfferedAgain() {
        val busy = SeriesRefusal("Busy.", "booking_busy_conflict")
        assertEquals(ScheduleOverride.BUSY, busy.retry(emptySet()))
        assertNull(busy.retry(setOf(ScheduleOverride.BUSY)))
        assertEquals(ScheduleOverride.VISIT, SeriesRefusal("Clash.", "visit_overlap_conflict").retry(setOf(ScheduleOverride.BUSY)))
        assertNull(SeriesRefusal("Closed that day.", "company_holiday_conflict").retry(emptySet()))
        assertNull(SeriesRefusal("No.").retry(emptySet()))
    }

    @Test
    fun thePayloadCarriesTheStartTimesAndOnlyTheOverridesChosen() {
        val plain = manageBookingSeriesPayload("APPROVE", "kf1", "b1", null)
        assertEquals(setOf("action", "kinfolkId", "batchId"), plain.keys)
        val night = manageBookingSeriesPayload("APPROVE", "kf1", "b1", null, SeriesApproval(mapOf("n1" to 5L)))
        assertEquals("5", night["startTimes"]!!.jsonObject["n1"]!!.jsonPrimitive.content)
        assertNull(night["overrideBusyConflict"])
        assertNull(night["overrideVisitConflict"])
        val over = manageBookingSeriesPayload(
            "APPROVE", "kf1", "b1", null,
            SeriesApproval(mapOf("n1" to 5L), setOf(ScheduleOverride.BUSY, ScheduleOverride.VISIT)),
        )
        assertEquals("true", over["overrideBusyConflict"]!!.jsonPrimitive.content)
        assertEquals("true", over["overrideVisitConflict"]!!.jsonPrimitive.content)
    }

    @Test
    fun aRefusedNightComesBackToTheStepInsteadOfThePageBanner() = runTest {
        val ds = FakeAuntieDataSource()
        val vm = BookingViewModel(ds)
        val approval = SeriesApproval(mapOf("n1" to 5L))
        ds.manageBookingSeriesResult = WriteResult.Err("Auntie is busy then.", "booking_busy_conflict")
        assertEquals(
            SeriesRefusal("Auntie is busy then.", "booking_busy_conflict"),
            vm.approveSeries("kf1", "b1", "The Wrens", approval = approval),
        )
        assertNull(vm.errorMessage)
        assertNull(vm.seriesActionBatchId, "the request is unlocked so it can be sent again")

        ds.manageBookingSeriesResult = WriteResult.Ok(ManageSeriesResult(affectedVisits = 1))
        assertNull(vm.approveSeries("kf1", "b1", "The Wrens", approval = approval))
        assertEquals("The Wrens's request is now Scheduled.", vm.seriesActionMessage)
        assertEquals(listOf<SeriesApproval?>(approval, approval), ds.seriesApprovals)
    }
}
