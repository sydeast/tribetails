package com.tribetails.auntieos.domain

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * #1574: whether a visit's window is ahead, over, or under way, judged on the
 * business clock before anything is sent. The server's
 * `mytribe/functions/src/lib/pastVisit.ts` is the enforcement; this is the same
 * split, so the form says which case it is instead of the operator finding out
 * from a refusal. `PastVisitTest` reads the server file to keep the sentences
 * identical to the ones it sends.
 *
 * Operator ruling, 2026-11-05 docket: a visit created with a past date is
 * allowed only as already Completed, never Scheduled. Moving an existing visit
 * into the past stays blocked.
 *
 * Wall clocks throughout, because that is what this app's Schedule types and
 * sends (`buildRescheduleTimes` emits a zone-less `yyyy-MM-dd'T'HH:mm:ss`), and
 * the server reads a zone-less time on the same business clock.
 */
enum class VisitWindowTiming { AHEAD, ENDED, UNDERWAY }

const val VISIT_UNDERWAY_MESSAGE =
    "That visit would already be under way. Pick a start still ahead to schedule it, or record it as completed once it has ended."
const val RESCHEDULE_IN_PAST_MESSAGE =
    "That time has already passed. A visit can only be moved to a time still ahead."
/** #1702: approving puts the visit on the calendar SCHEDULED, so a start gone by is refused. */
const val APPROVE_IN_PAST_MESSAGE =
    "The time this request asked for has already passed, so it cannot go on the calendar. Decline it, or move the visit to a time still ahead, then approve it."
const val RECORD_COMPLETED_HINT =
    "This time has already passed, so the visit is recorded as completed. The household is not notified."

/**
 * Same rule as the server's `classifyVisitWindow`: a start exactly at now is
 * ahead, an end exactly at now has ended, and an end not after the start reads
 * as the start, so a zero-length window is never under way.
 */
fun classifyVisitWindow(start: LocalDateTime, end: LocalDateTime?, now: LocalDateTime): VisitWindowTiming {
    if (!start.isBefore(now)) return VisitWindowTiming.AHEAD
    val effectiveEnd = end?.takeIf { it.isAfter(start) } ?: start
    return if (!effectiveEnd.isAfter(now)) VisitWindowTiming.ENDED else VisitWindowTiming.UNDERWAY
}

/** New visit: a date and two clock times typed on the business clock. */
fun newVisitTiming(date: LocalDate, start: LocalTime, end: LocalTime, now: LocalDateTime): VisitWindowTiming =
    classifyVisitWindow(LocalDateTime.of(date, start), LocalDateTime.of(date, end), now)

/**
 * The reschedule pre-check for a zone-less wall-clock start. Returns the
 * sentence to show, or null when the move may be sent; an unreadable start is
 * left to the caller's own validation.
 */
fun rescheduleIntoPastRefusal(startWallClock: String, now: LocalDateTime): String? {
    val start = runCatching { LocalDateTime.parse(startWallClock, DateTimeFormatter.ISO_LOCAL_DATE_TIME) }.getOrNull()
        ?: return null
    return if (start.isBefore(now)) RESCHEDULE_IN_PAST_MESSAGE else null
}

/**
 * #1702: the approval pre-check, the server's `assertApprovalStartAhead`. A
 * native booking's approval writes `enhanced_bookings` before the server is
 * asked for the session, so a start already gone by is refused here first:
 * otherwise the booking flipped to approved and only its session was refused.
 * An unreadable start is left to the caller.
 */
fun approveIntoPastRefusal(startWallClock: String, now: LocalDateTime): String? {
    val start = runCatching { LocalDateTime.parse(startWallClock, DateTimeFormatter.ISO_LOCAL_DATE_TIME) }.getOrNull()
        ?: return null
    return if (start.isBefore(now)) APPROVE_IN_PAST_MESSAGE else null
}
/** A wall clock on [zone] as the UTC-suffixed ISO the web's New visit sends, so a recorded visit sorts like every other row. */
fun wallClockToUtcIso(date: LocalDate, time: LocalTime, zone: ZoneId): String =
    LocalDateTime.of(date, time).atZone(zone).toInstant().toString()

/** `details.code` of the server's refusal to book a request whose time has gone by (#1702). */
const val APPROVE_IN_PAST_CODE = "approve_in_past"

/** `details.code` of its refusal to accept a new time that has gone by (#1574). */
const val RESCHEDULE_IN_PAST_CODE = "reschedule_in_past"

/** Heading over why a request can no longer be accepted, and the mark on a lone visit's row. */
const val CANNOT_ACCEPT_TITLE = "This can no longer be accepted"
const val TIME_PASSED_MARK = "Time passed"

/** Said when the start time picked for a night has itself gone by. */
const val PICKED_START_PASSED = "That start time has already passed. Pick a time still ahead."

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
 * visit holds up the rest. The web's sentences, naming this app's own buttons
 * on Schedule: the + that records a visit, and New request.
 */
fun passedRequestAdvice(count: PassedCount): String? = when {
    count.passed == 0 -> null
    count.total == 1 ->
        "The time this request asked for has passed, so it cannot be booked. Decline it. If the visit happened, record it with the + button on Schedule."
    count.passed == count.total ->
        "Every visit in this request has passed, so it cannot be booked. Decline it. If any of them happened, record those with the + button on Schedule."
    else ->
        "${count.passed} of the ${count.total} visits in this request ${if (count.passed == 1) "has" else "have"} passed, so it cannot be booked. Decline it, then use New request for the dates still ahead."
}

/** The server refused as past while this phone had the time ahead: it knows which visit, this screen does not. */
fun refusedPastAdvice(visitCount: Int): String =
    if (visitCount == 1) passedRequestAdvice(PassedCount(1, 1)).orEmpty()
    else "A visit in this request has passed, so it cannot be booked. Decline it, then use New request for any dates still ahead."

/** The same for a request to move a visit. [onSchedule]: the visit is booked, so it can be moved from its booking. */
fun passedMoveAdvice(onSchedule: Boolean): String {
    val stays = "The new time this household asked for has passed, so the visit cannot move to it. Decline it and the visit keeps its current time."
    return if (onSchedule) "$stays You can move it to another time from the booking." else stays
}
