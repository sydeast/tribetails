package com.tribetails.auntieos.ui.admin.scheduling

import com.tribetails.auntieos.data.contracts.CancelRequestDto
import com.tribetails.auntieos.data.contracts.HouseholdNoticeDto
import com.tribetails.auntieos.data.contracts.RescheduleRequestDto
import com.tribetails.auntieos.data.repository.CallableWarmer
import com.tribetails.auntieos.data.repository.IncomingKinCare
import com.tribetails.auntieos.data.repository.WarmableCallable
import com.tribetails.auntieos.domain.PassedCount
import com.tribetails.auntieos.domain.passedMoveAdvice
import com.tribetails.auntieos.domain.passedRequestAdvice
import com.tribetails.auntieos.domain.passedRequestMark
import com.tribetails.auntieos.domain.refusedPastAdvice
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** #2919 and #2907: the pure half of what an answer tells the household and whether it can be given. */
class RequestAnswerNoticeTest {
    private val chicago = ZoneId.of("America/Chicago")

    private fun series(vararg visits: IncomingKinCare) = groupIncomingBySeries(
        visits.mapIndexed { i, v -> v.copy(familyId = "kf1", batchId = "b1", visitId = "v$i", kinfolkId = "kf1") },
    ).single()
    private fun ms(iso: String) = Instant.parse(iso).toEpochMilli()
    private fun move(status: String?, proposed: Long? = 100L) = VisitRequestRow.Reschedule(
        RescheduleRequestDto(
            kinfolkId = "f", batchId = "b", visitId = "v", kinfolkName = null, title = null, serviceType = null,
            kinNames = emptyList(), kinIds = emptyList(), status = status,
            currentStartTimeMs = null, currentEndTimeMs = null, proposedStartTimeMs = proposed, proposedEndTimeMs = null,
            currentWindow = null, proposedWindow = null, reason = null, requestedAtMs = null,
        ),
    )
    private val cancel = VisitRequestRow.Cancel(
        CancelRequestDto(
            kinfolkId = "f", batchId = "b", visitId = "v", kinfolkName = null, title = null, serviceType = null,
            kinNames = emptyList(), kinIds = emptyList(), status = "confirmed",
            startTimeMs = 1L, endTimeMs = null, reason = null, requestedAtMs = null,
        ),
    )

    @Test
    fun `a start exactly now is ahead and a moment later it has passed`() {
        val s = series(IncomingKinCare(startTime = "2026-12-03T15:00:00Z"))
        assertEquals(PassedCount(0, 1), s.passedCount(ms("2026-12-03T15:00:00Z"), chicago))
        assertEquals(PassedCount(1, 1), s.passedCount(ms("2026-12-03T15:00:00Z") + 1, chicago))
    }

    @Test
    fun `a night waiting for its start has passed only once its date is over on the business clock`() {
        val s = series(IncomingKinCare(startTimePending = true, requestedDate = "2026-12-03"))
        // 23:30 on Dec 3 in Chicago is already Dec 4 in UTC.
        assertEquals(0, s.passedCount(ms("2026-12-04T05:30:00Z"), chicago).passed)
        assertEquals(1, s.passedCount(ms("2026-12-04T06:00:00Z"), chicago).passed)
    }

    @Test
    fun `a visit with neither a start nor a night is left to the server`() {
        assertEquals(0, series(IncomingKinCare()).passedCount(ms("2030-01-01T00:00:00Z"), chicago).passed)
    }

    @Test
    fun `the mark and the advice follow how many have passed`() {
        assertNull(passedRequestMark(PassedCount(0, 3)))
        assertNull(passedRequestAdvice(PassedCount(0, 3)))
        assertEquals("Time passed", passedRequestMark(PassedCount(3, 3)))
        assertEquals("2 of 3 visits passed", passedRequestMark(PassedCount(2, 3)))
        assertTrue(passedRequestAdvice(PassedCount(2, 3))!!.startsWith("2 of the 3 visits in this request have passed"))
        assertTrue(passedRequestAdvice(PassedCount(3, 3))!!.startsWith("Every visit in this request has passed"))
        assertEquals(passedRequestAdvice(PassedCount(1, 1)), refusedPastAdvice(1))
        assertTrue(refusedPastAdvice(4).startsWith("A visit in this request has passed"))
    }

    @Test
    fun `only a move runs out of time, and only a booked visit can be moved from its booking`() {
        assertNull(cancel.passedAdvice(Long.MAX_VALUE))
        assertNull(move("confirmed").passedAdvice(100L))
        assertNull(move("confirmed", proposed = null).passedAdvice(Long.MAX_VALUE))
        assertEquals(passedMoveAdvice(true), move("confirmed").passedAdvice(101L))
        assertEquals(passedMoveAdvice(false), move("requested").passedAdvice(101L))
    }

    @Test
    fun `each answer asks about the notice the server sends for it`() {
        assertEquals("kincare.booking.confirm", seriesNoticeKey(decline = false))
        assertEquals("kincare.request.declined", seriesNoticeKey(decline = true))
        assertEquals("kincare.booking.cancel", cancel.answerNoticeKey("accept"))
        assertEquals("kincare.cancel.declined", cancel.answerNoticeKey("decline"))
        assertEquals("kincare.changed", move("confirmed").answerNoticeKey("accept"))
        assertNull(move("requested").answerNoticeKey("accept"))
        assertNull(move("confirmed").answerNoticeKey("decline"))
    }

    @Test
    fun `an answer from a server with no notice claims nothing, except a failed send`() {
        assertNull(answerNotice(null, householdNotified = true))
        assertEquals("dispatch_failed", answerNotice(null, householdNotified = false)?.reason)
        val held = HouseholdNoticeDto(told = false, reason = "household_notices_off", name = null, channels = emptyList())
        assertEquals(held, answerNotice(held, householdNotified = true))
    }

    @Test
    fun `one warm call per callable until it has gone idle again`() = runTest {
        var now = 0L
        val sent = mutableListOf<Pair<String, Map<String, Any>>>()
        val warmer = CallableWarmer(nowMs = { now }) { name, payload -> sent += name to payload }
        warmer.warm(WarmableCallable.ManageBookingSeries)
        warmer.warm(WarmableCallable.ManageBookingSeries)
        warmer.warm(WarmableCallable.ResolveReschedule)
        now = CallableWarmer.WARM_AGAIN_AFTER_MS
        warmer.warm(WarmableCallable.ManageBookingSeries)
        assertEquals(listOf("manageBookingSeries", "resolveBookingRescheduleRequest", "manageBookingSeries"), sent.map { it.first })
        // The exact payload `wrapCallable` answers before the handler runs.
        assertTrue(sent.all { it.second == mapOf<String, Any>("__warm" to true) })
    }

    @Test
    fun `a failed warm call is silent and may be tried again, and a cancelled one is not swallowed`() = runTest {
        var calls = 0
        val failing = CallableWarmer(nowMs = { 0L }) { _, _ -> calls += 1; error("cold") }
        failing.warm(WarmableCallable.ResolveCancellation)
        failing.warm(WarmableCallable.ResolveCancellation)
        assertEquals(2, calls)
        val cancelled = CallableWarmer(nowMs = { 0L }) { _, _ -> throw CancellationException("gone") }
        val outcome = runCatching { cancelled.warm(WarmableCallable.ResolveCancellation) }
        assertTrue(outcome.exceptionOrNull() is CancellationException)
    }
}
