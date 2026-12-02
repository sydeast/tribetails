package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.domain.AdminTime
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.businessZone
import com.tribetails.auntieos.data.model.visitStatusCode
import com.tribetails.auntieos.data.repository.parseVisitInstant
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * Auntie Time's window, order, date labels and identity line: the pure half of
 * [KinCareSessionsScreen], and the Kotlin twin of the web admin's
 * `src/lib/sessionFormat.ts`. Extracted so the rules that decide what an
 * operator sees are unit-tested rather than buried in a Composable.
 *
 * The three window rules, all matching web:
 *
 *  RECENT IS TODAY OR YESTERDAY, which is what the
 *  `auntieos-auntie-time-2026-05-27` mock labels its Recent group. Issue #17
 *  had widened it to a week, on the reading that "recent" meant however long
 *  "did that one get wrapped?" stays a live question; #703 is the operator
 *  ruling that the mock is the spec, and the mock is narrower. Measured on the
 *  WRAP day, which is completedAt when there is one and startTime otherwise,
 *  because a CANCELLED visit never gets a completedAt and dropping it would
 *  quietly empty the cancelled half of Recent.
 *
 *  UPCOMING keeps the fourteen-day horizon and the one-day look-back it always
 *  had: "yesterday" still reads as today's run sheet, not yet a problem case.
 *
 *  ACTIVE has no date bound at all. In flight is in flight whatever the
 *  startTime says, so a clock-in nobody closed can never fall out of the list.
 *
 * ISSUE #702 added a fourth case: a visit still sitting at SCHEDULED more than
 * a day after its slot used to fall out of [isVisibleOnAuntieTime] entirely
 * (the one-day look-back above was its only allowance), so the exact row an
 * operator most needs to see disappeared outright. It now stays visible,
 * OVERDUE, back through [OVERDUE_WINDOW_DAYS]. That cap exists only on
 * Android: unlike the web admin's `sessionsWindowPageQuery`, this screen's
 * `getKinCareSessions()` fetches the whole collection with no date bound and
 * there is no Archive here to hand older rows to, so somewhere has to stop an
 * ancient dangling SCHEDULED row from resurfacing forever. Thirty days matches
 * the web fetch's own backstop (`FETCH_DAYS_BACK` in `sessionFormat.ts`).
 *
 * ISSUE #1704 (after #1607's "one definition of overdue"): web's Auntie Time
 * now also reads every SCHEDULED visit older than that window
 * (`overdueBeforeWindowQuery`), so a July visit nobody closed out is Overdue
 * on web and was missing here and from Home's Today's Pack count. A SCHEDULED
 * visit therefore has no lower bound: once its slot has passed it stays
 * Overdue until someone closes it out. The thirty-day reach now applies only
 * to a status code no writer produces, which web also reads only inside its
 * window.
 *
 * ISSUE #2036: every day on this screen is a BUSINESS day. A stored time is an
 * instant (`...Z`) or a zone-less business wall clock, and the rules used to
 * take the first ten characters of either, which for an instant is the UTC
 * day: a 23:30 visit in America/Chicago was filed under tomorrow. Days and
 * clock labels now go through [businessDayOf] and [businessLocalOf], in the
 * zone `business_settings.timeZone` names ([businessZone]).
 *
 * DRAFT / PENDING / REJECTED stay hidden and are matched POSITIVELY by name
 * (the archive's AO-60: the Bookings screen owns that queue). A status code no
 * writer produces today is therefore not swept in with them; it lands in
 * Upcoming or Overdue by its date, carrying its own honest status pill.
 */

const val RECENT_WINDOW_DAYS = 1
const val UPCOMING_WINDOW_DAYS = 14

/** How far back an unrecognized-status visit stays visible once its slot has
 * passed. A SCHEDULED one has no such cap since #1704; see the note above. */
const val OVERDUE_WINDOW_DAYS = 30

/** The booking-queue states the Bookings screen owns; never shown on Auntie Time. */
private val BOOKING_QUEUE_STATUSES = setOf("DRAFT", "PENDING", "REJECTED")

internal fun isBookingQueueStatus(status: String): Boolean =
    status.trim().uppercase() in BOOKING_QUEUE_STATUSES

private val ACTIVE_STATUSES = setOf("ON_MY_WAY", "ARRIVED", "DEPARTED")

private val WRAPPED_STATUSES = setOf("COMPLETED", "CANCELLED")

/**
 * The day a wrapped visit is dated by: completedAt when present, else the start
 * it was scheduled for. Returns "" when neither parses to a date.
 */
internal fun wrapDayOf(session: KinCareSession, zone: ZoneId = businessZone(null)): String {
    val completed = businessDayOf(session.completedAt, zone)
    if (completed.isNotEmpty()) return completed
    return businessDayOf(session.startTime, zone)
}

/**
 * A stored time on the business's clock (#2036): an instant is converted into
 * [zone], a zone-less value is already that wall clock. Null when neither reads.
 */
internal fun businessLocalOf(raw: String?, zone: ZoneId): LocalDateTime? {
    val text = raw?.trim().orEmpty()
    if (text.isEmpty()) return null
    return parseVisitInstant(text, zone)?.atZone(zone)?.toLocalDateTime()
}

private val LEADING_DAY = Regex("""^\d{4}-\d{2}-\d{2}""")

/**
 * The business day ("YYYY-MM-DD") a stored time falls on, or "" when it has
 * none. A value that is only a date, or whose clock does not parse, keeps its
 * own leading day rather than being dropped.
 */
internal fun businessDayOf(raw: String?, zone: ZoneId): String {
    businessLocalOf(raw, zone)?.let { return it.toLocalDate().toString() }
    return LEADING_DAY.find(raw?.trim().orEmpty())?.value.orEmpty()
}

/**
 * Whether [session] belongs in the day-of list at all, given [today] as
 * "YYYY-MM-DD" (a LOCAL date; see the AO-18 note in [KinCareSessionsScreen]).
 * Everything else is older history and belongs behind an archive view.
 */
internal fun isVisibleOnAuntieTime(
    session: KinCareSession,
    today: String,
    zone: ZoneId = businessZone(null),
): Boolean {
    val status = visitStatusCode(session.status)
    if (isBookingQueueStatus(status)) return false
    if (status in ACTIVE_STATUSES) return true

    if (status in WRAPPED_STATUSES) {
        val wrapDay = wrapDayOf(session, zone)
        if (wrapDay.isEmpty()) return false
        return wrapDay in dateAddDays(today, -RECENT_WINDOW_DAYS)..today
    }

    // SCHEDULED, plus any code no writer produces today: placed by its date,
    // which we do know, rather than dropped over a word we do not. Issue #702:
    // the lower bound used to be `today - 1`, so anything older simply
    // vanished; it now reaches back to OVERDUE_WINDOW_DAYS instead of
    // dropping the row outright.
    val date = businessDayOf(session.startTime, zone)
    if (date.length < 10) return false
    val horizon = dateAddDays(today, UPCOMING_WINDOW_DAYS)
    // #1704: a SCHEDULED visit is Overdue at any age, as on web.
    if (status == "SCHEDULED") return date <= horizon
    return date in dateAddDays(today, -OVERDUE_WINDOW_DAYS)..horizon
}

/**
 * Whether [session] is a SCHEDULED (or unrecognized-status) visit whose slot
 * passed more than a day ago, issue #702's OVERDUE phase. Active and wrapped
 * statuses are never overdue by this definition, they have their own phases.
 */
internal fun isOverdueScheduled(
    session: KinCareSession,
    today: String,
    zone: ZoneId = businessZone(null),
): Boolean {
    val status = visitStatusCode(session.status)
    if (isBookingQueueStatus(status) || status in ACTIVE_STATUSES || status in WRAPPED_STATUSES) {
        return false
    }
    val date = businessDayOf(session.startTime, zone)
    if (date.length < 10) return false
    return date < dateAddDays(today, -1)
}

/**
 * How many sessions Auntie Time files under its Overdue heading: visible on
 * the board AND [isOverdueScheduled]. Home's Today's Pack reads this, so the
 * count on Home is the count on the board by construction (#1590).
 */
internal fun overdueOnAuntieTime(
    sessions: List<KinCareSession>,
    today: String,
    zone: ZoneId = businessZone(null),
): Int = sessions.count { isVisibleOnAuntieTime(it, today, zone) && isOverdueScheduled(it, today, zone) }
/**
 * One phase's sessions in reading order: ascending by startTime, since a run
 * sheet reads forwards. The soonest/latest switch #17 added was removed in
 * #755 with the chip row that drove it (the mock has no sort control).
 */
internal fun sortSessions(sessions: List<KinCareSession>): List<KinCareSession> =
    sessions.sortedBy { it.startTime }

/**
 * The card's identity line, the mock's `.svc`: "service · kin · when", one
 * dim sentence under the household name ("30 min · Biscuit & Gravy · 9:00 to
 * 9:30a"), with the Business-Settings time block as a last part when the
 * visit falls in one ("· Evening block"). Blank parts drop out rather than
 * leaving a stranded separator, and two kin are joined with an ampersand the
 * way the mock writes them. The web board builds the same line in
 * `Sessions.tsx` (`metaLine`).
 */
/**
 * #1744: a visit's service as the Auntie Time card and visit detail name it:
 * the KinCare's name off the catalog, never the stored `visit_60`. Blank stays
 * blank, so the line drops it rather than saying "Visit".
 */
internal fun auntieTimeServiceName(serviceType: String, catalog: ServiceCatalog): String =
    if (serviceType.isBlank()) "" else catalog.nameOf(serviceType)

internal fun auntieTimeIdentityLine(
    service: String,
    kinNames: List<String>,
    window: String,
    timeBlockLabel: String?,
): String {
    val kin = kinNames.map { it.trim() }.filter { it.isNotBlank() }.joinToString(" & ")
    val block = timeBlockLabel?.trim().orEmpty().let { if (it.isBlank()) "" else "$it block" }
    return listOf(service.trim(), kin, window.trim(), block)
        .filter { it.isNotBlank() }
        .joinToString(" · ")
}

/**
 * "Jul 16, 2026 14:00" (#1828: the admin day and 24-hour clock, always with the
 * year; [todayIso] no longer changes it).
 */
@Suppress("UNUSED_PARAMETER")
internal fun auntieTimeDate(iso: String, todayIso: String, zone: ZoneId = businessZone(null)): String {
    // #2036: the day and the clock are the business's. An instant used to be
    // printed as its own characters, which is the UTC day and hour.
    val at = businessLocalOf(iso, zone) ?: return iso
    return AdminTime.DATE_TIME.format(at)
}

internal fun auntieTimeClock(iso: String, zone: ZoneId = businessZone(null)): String =
    businessLocalOf(iso, zone)?.let(::clockOf) ?: iso

private fun clockOf(at: LocalDateTime): String =
    "${at.hour.toString().padStart(2, '0')}:${at.minute.toString().padStart(2, '0')}"

/**
 * #2043: "Arrived 21:54 · Departed 21:56", the times the clock taps stamped, on
 * the business clock. A blank or unreadable stamp drops out; "" with neither.
 * Only a visit that has been clocked in (Arrived, Departed, Completed) has any.
 */
internal fun clockStampsLine(session: KinCareSession, zone: ZoneId = businessZone(null)): String {
    if (visitStatusCode(session.status) !in setOf("ARRIVED", "DEPARTED", "COMPLETED")) return ""
    return listOfNotNull(
        businessLocalOf(session.arrivedAt, zone)?.let { "Arrived ${clockOf(it)}" },
        businessLocalOf(session.departedAt, zone)?.let { "Departed ${clockOf(it)}" },
    ).joinToString(" · ")
}
/** "09:00 to 17:00", with the start's date (and year, when it needs one). */
internal fun sessionWindow(
    session: KinCareSession,
    todayIso: String,
    zone: ZoneId = businessZone(null),
): String {
    val start = auntieTimeDate(session.startTime, todayIso, zone)
    val end = auntieTimeClock(session.endTime, zone)
    return when {
        start.isBlank() && end.isBlank() -> "Time TBD"
        end.isBlank() -> start
        else -> "$start to $end"
    }
}
/** Add [days] days to an ISO date string "YYYY-MM-DD". Handles month/year rollover. */
internal fun dateAddDays(iso: String, days: Int): String = runCatching {
    if (iso.length < 10) return@runCatching iso
    var y = iso.substring(0, 4).toInt()
    var m = iso.substring(5, 7).toInt()
    var d = iso.substring(8, 10).toInt() + days
    while (d < 1) { m--; if (m < 1) { m = 12; y-- }; d += daysInMonth(y, m) }
    while (d > daysInMonth(y, m)) { d -= daysInMonth(y, m); m++; if (m > 12) { m = 1; y++ } }
    val ys = y.toString().padStart(4, '0')
    val ms = m.toString().padStart(2, '0')
    val ds = d.toString().padStart(2, '0')
    "$ys-$ms-$ds"
}.getOrDefault(iso)

private fun daysInMonth(y: Int, m: Int) = when (m) {
    1, 3, 5, 7, 8, 10, 12 -> 31
    4, 6, 9, 11 -> 30
    2 -> if (y % 400 == 0 || (y % 4 == 0 && y % 100 != 0)) 29 else 28
    else -> 30
}
