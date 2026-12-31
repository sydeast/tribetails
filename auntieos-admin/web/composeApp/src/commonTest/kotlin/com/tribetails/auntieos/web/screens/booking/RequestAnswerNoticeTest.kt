package com.tribetails.auntieos.web.screens.booking

import com.tribetails.auntieos.web.data.AskDecision
import com.tribetails.auntieos.web.data.CallableWarmer
import com.tribetails.auntieos.web.data.CancelAsk
import com.tribetails.auntieos.web.data.KinCareVisit
import com.tribetails.auntieos.web.data.RescheduleAsk
import com.tribetails.auntieos.web.data.WARM_PAYLOAD
import com.tribetails.auntieos.web.data.WarmableCallable
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.screens.HouseholdNotice
import com.tribetails.auntieos.web.screens.schedule.PassedCount
import com.tribetails.auntieos.web.screens.schedule.passedMoveAdvice
import com.tribetails.auntieos.web.screens.schedule.passedRequestAdvice
import com.tribetails.auntieos.web.screens.schedule.passedRequestMark
import com.tribetails.auntieos.web.screens.schedule.refusedPastAdvice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.ExperimentalTime
import kotlin.time.Instant
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.TimeZone

/** #2919 and #2907: the pure half of what an answer tells the household and whether it can be given. */
@OptIn(ExperimentalTime::class)
class RequestAnswerNoticeTest {

    private val chicago = TimeZone.of("America/Chicago")
    private fun ms(iso: String) = Instant.parse(iso).toEpochMilliseconds()
    private fun series(vararg visits: KinCareVisit) = BookingSeries("b1", "kf1", "The Wrens", "Walk", visits.toList())
    private fun move(status: String?, proposed: Long? = 100L) =
        VisitAsk.Reschedule(RescheduleAsk("kf1", "b1", "v1", proposedStartTimeMs = proposed, status = status))
    private val cancel = VisitAsk.Cancel(CancelAsk("kf1", "b1", "v1", startTimeMs = 1L))

    @Test
    fun aStartExactlyNowIsAheadAndAMomentLaterItHasPassed() {
        val s = series(KinCareVisit(startTime = "2026-12-03T15:00:00Z"))
        assertEquals(PassedCount(0, 1), s.passedCount(ms("2026-12-03T15:00:00Z"), chicago))
        assertEquals(PassedCount(1, 1), s.passedCount(ms("2026-12-03T15:00:00Z") + 1, chicago))
        assertEquals(listOf("Dec 3, 2026 09:00 \u00b7 Passed"), s.visitLines(chicago, ms("2026-12-04T00:00:00Z")))
        assertEquals(listOf("Dec 3, 2026 09:00"), s.visitLines(chicago))
    }

    @Test
    fun aNightHasPassedOnlyOnceItsDateIsOverOnTheBusinessClock() {
        val s = series(KinCareVisit(requestedDate = "2026-12-03"))
        // 23:30 on Dec 3 in Chicago is already Dec 4 in UTC.
        assertEquals(0, s.passedCount(ms("2026-12-04T05:30:00Z"), chicago).passed)
        assertEquals(1, s.passedCount(ms("2026-12-04T06:00:00Z"), chicago).passed)
        assertEquals(0, series(KinCareVisit()).passedCount(ms("2030-01-01T00:00:00Z"), chicago).passed)
    }

    @Test
    fun theMarkAndTheAdviceFollowHowManyHavePassed() {
        assertNull(passedRequestMark(PassedCount(0, 3)))
        assertNull(passedRequestAdvice(PassedCount(0, 3)))
        assertEquals("Time passed", passedRequestMark(PassedCount(3, 3)))
        assertEquals("2 of 3 visits passed", passedRequestMark(PassedCount(2, 3)))
        assertTrue(passedRequestAdvice(PassedCount(2, 3))!!.startsWith("2 of the 3 visits in this request have passed"))
        assertTrue(passedRequestAdvice(PassedCount(1, 3))!!.startsWith("1 of the 3 visits in this request has passed"))
        assertEquals(passedRequestAdvice(PassedCount(1, 1)), refusedPastAdvice(1))
        assertTrue(refusedPastAdvice(0).startsWith("A visit in this request has passed"))
    }

    @Test
    fun onlyAMoveRunsOutOfTime() {
        assertNull(cancel.passedAdvice(Long.MAX_VALUE))
        assertNull(move("confirmed").passedAdvice(100L))
        assertNull(move("confirmed", proposed = null).passedAdvice(Long.MAX_VALUE))
        assertEquals(passedMoveAdvice(true), move("confirmed").passedAdvice(101L))
        assertEquals(passedMoveAdvice(false), move("requested").passedAdvice(101L))
    }

    @Test
    fun eachAnswerAsksAboutTheNoticeTheServerSendsForIt() {
        assertEquals("kincare.booking.confirm", seriesNoticeKey(decline = false))
        assertEquals("kincare.request.declined", seriesNoticeKey(decline = true))
        assertEquals("kincare.booking.cancel", cancel.answerNoticeKey(AskDecision.ACCEPT))
        assertEquals("kincare.cancel.declined", cancel.answerNoticeKey(AskDecision.DECLINE))
        assertEquals("kincare.changed", move("confirmed").answerNoticeKey(AskDecision.ACCEPT))
        assertNull(move("requested").answerNoticeKey(AskDecision.ACCEPT))
        assertNull(move("confirmed").answerNoticeKey(AskDecision.DECLINE))
    }

    @Test
    fun anAnswerWithNoNoticeClaimsNothingExceptAFailedSend() {
        assertNull(answerNotice(null, householdNotified = true))
        assertNull(answerNotice(null, householdNotified = null))
        assertEquals("dispatch_failed", answerNotice(null, householdNotified = false)?.reason)
        val held = HouseholdNotice(told = false, reason = "household_notices_off", name = null, channels = emptyList())
        assertEquals(held, answerNotice(held, householdNotified = true))
    }

    @Test
    fun oneWarmCallPerCallableUntilItHasGoneIdleAndAFailedOneMayBeTriedAgain() = runTest {
        var now = 0L
        val sent = mutableListOf<Pair<String, String>>()
        val warmer = CallableWarmer({ now }) { name, payload -> sent += name to payload; WriteResult.Ok("{}") }
        warmer.warm(WarmableCallable.ManageBookingSeries)
        warmer.warm(WarmableCallable.ManageBookingSeries)
        warmer.warm(WarmableCallable.ResolveCancellation)
        now = CallableWarmer.WARM_AGAIN_AFTER_MS
        warmer.warm(WarmableCallable.ManageBookingSeries)
        assertEquals(listOf("manageBookingSeries", "resolveBookingCancellationRequest", "manageBookingSeries"), sent.map { it.first })
        assertTrue(sent.all { it.second == WARM_PAYLOAD })
        var calls = 0
        val failing = CallableWarmer({ 0L }) { _, _ -> calls++; WriteResult.Err("cold") }
        failing.warm(WarmableCallable.ResolveReschedule)
        failing.warm(WarmableCallable.ResolveReschedule)
        assertEquals(2, calls)
    }
}
