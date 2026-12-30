package com.tribetails.auntieos.web.screens.schedule

import com.tribetails.auntieos.web.observability.runCatchingCancellable
import kotlin.time.ExperimentalTime
import kotlin.time.Instant
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toInstant

/**
 * #1574: whether a visit's window is ahead, over, or under way, judged before
 * anything is sent. The server's `mytribe/functions/src/lib/pastVisit.ts` is the
 * enforcement; this is the same split, so the form says which case it is
 * instead of the operator finding out from a refusal. `PastVisitTest` reads the
 * server file to keep the sentences identical to the ones it sends.
 *
 * Operator ruling, 2026-11-05 docket: a visit created with a past date is
 * allowed only as already Completed, never Scheduled. Moving an existing visit
 * into the past stays blocked.
 *
 * This console types and sends zone-less wall clocks on the business clock
 * (`buildRescheduleTimes`), and the server reads a zone-less time on that same
 * clock, so [zone] here is the Schedule's business zone.
 */
enum class VisitWindowTiming { AHEAD, ENDED, UNDERWAY }

const val VISIT_UNDERWAY_MESSAGE =
    "That visit would already be under way. Pick a start still ahead to schedule it, or record it as completed once it has ended."
const val RESCHEDULE_IN_PAST_MESSAGE =
    "That time has already passed. A visit can only be moved to a time still ahead."
const val RECORD_COMPLETED_HINT =
    "This time has already passed, so the visit is recorded as completed. The household is not notified."

/** An instant, or a zone-less wall clock read on [zone]. Null when it is neither. */
@OptIn(ExperimentalTime::class)
internal fun visitTimeMs(iso: String, zone: TimeZone): Long? {
    if (iso.isBlank()) return null
    runCatchingCancellable { return Instant.parse(iso).toEpochMilliseconds() }
    return runCatchingCancellable { LocalDateTime.parse(iso).toInstant(zone).toEpochMilliseconds() }.getOrNull()
}

/**
 * Same rule as the server's `classifyVisitWindow`: a start exactly at now is
 * ahead, an end exactly at now has ended, and an end not after the start reads
 * as the start, so a zero-length window is never under way.
 */
fun classifyVisitWindow(startMs: Long, endMs: Long?, nowMs: Long): VisitWindowTiming {
    if (startMs >= nowMs) return VisitWindowTiming.AHEAD
    val end = endMs?.takeIf { it > startMs } ?: startMs
    return if (end <= nowMs) VisitWindowTiming.ENDED else VisitWindowTiming.UNDERWAY
}

/** The `(start, end)` pair a create sends, classified. Null when the start cannot be read. */
fun timingOf(times: Pair<String, String>, zone: TimeZone, nowMs: Long): VisitWindowTiming? {
    val start = visitTimeMs(times.first, zone) ?: return null
    return classifyVisitWindow(start, visitTimeMs(times.second, zone), nowMs)
}

/**
 * The reschedule pre-check. Returns the sentence to show, or null when the move
 * may be sent; an unreadable start is left to the caller's own validation.
 */
fun rescheduleIntoPastRefusal(startIso: String, zone: TimeZone, nowMs: Long): String? {
    val start = visitTimeMs(startIso, zone) ?: return null
    return if (start < nowMs) RESCHEDULE_IN_PAST_MESSAGE else null
}

/** `details.code` of the server's refusal to book a request whose time has gone by (#1702). */
const val APPROVE_IN_PAST_CODE = "approve_in_past"

/** `details.code` of its refusal to accept a new time that has gone by (#1574). */
const val RESCHEDULE_IN_PAST_CODE = "reschedule_in_past"

/** Heading over why a request can no longer be accepted, and the mark on a lone visit's row. */
const val CANNOT_ACCEPT_TITLE = "This can no longer be accepted"
const val TIME_PASSED_MARK = "Time passed"

/** One visit a request asks for: a start time, or a night still waiting for one. */
data class RequestedVisitTime(val startTimeMs: Long?, val requestedDate: String = "")

/**
 * #2907: whether a visit a household asked for can no longer go on the
 * calendar. Same edge as the server: a start exactly at now is still ahead. A
 * night waiting for its start time has no instant, so it has passed once its
 * date is before today ([todayIso]) on the business clock. A visit with neither
 * is left to the server.
 */
fun requestedVisitPassed(visit: RequestedVisitTime, nowMs: Long, todayIso: String): Boolean {
    if (visit.startTimeMs != null) return visit.startTimeMs < nowMs
    val night = visit.requestedDate.trim()
    return night.isNotEmpty() && night < todayIso
}

/** How many of a request's visits have passed, out of how many it asks for. */
data class PassedCount(val passed: Int, val total: Int)

fun countPassed(visits: List<RequestedVisitTime>, nowMs: Long, todayIso: String): PassedCount =
    PassedCount(visits.count { requestedVisitPassed(it, nowMs, todayIso) }, visits.size)

/** The mark on a request's row, or null when every visit is still ahead. */
fun passedRequestMark(count: PassedCount): String? = when {
    count.passed == 0 -> null
    count.passed == count.total -> TIME_PASSED_MARK
    else -> "${count.passed} of ${count.total} visits passed"
}

/**
 * #2907: why this request cannot be booked and what to do instead, or null
 * when it can. The server books a request whole or not at all, so one passed
 * visit holds up the rest. Admin web's sentences (`lib/pastVisit.ts`).
 */
fun passedRequestAdvice(count: PassedCount): String? = when {
    count.passed == 0 -> null
    count.total == 1 ->
        "The time this request asked for has passed, so it cannot be booked. Decline it. If the visit happened, record it with New visit on Schedule."
    count.passed == count.total ->
        "Every visit in this request has passed, so it cannot be booked. Decline it. If any of them happened, record those with New visit on Schedule."
    else ->
        "${count.passed} of the ${count.total} visits in this request ${if (count.passed == 1) "has" else "have"} passed, so it cannot be booked. Decline it, then use New booking for the dates still ahead."
}

/** The server refused as past while this machine had the time ahead: it knows which visit, this screen does not. */
fun refusedPastAdvice(visitCount: Int): String =
    if (visitCount == 1) passedRequestAdvice(PassedCount(1, 1)).orEmpty()
    else "A visit in this request has passed, so it cannot be booked. Decline it, then use New booking for any dates still ahead."

/** The same for a request to move a visit. [onSchedule]: the visit is booked, so it can be moved from its booking. */
fun passedMoveAdvice(onSchedule: Boolean): String {
    val stays = "The new time this household asked for has passed, so the visit cannot move to it. Decline it and the visit keeps its current time."
    return if (onSchedule) "$stays You can move it to another time from the booking." else stays
}
