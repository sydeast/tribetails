package com.kinfolk.portal.screens.schedule

import com.kinfolk.portal.portal.BookingMode
import com.kinfolk.portal.portal.BookingPolicy
import com.kinfolk.portal.portal.BookingVisit
import com.kinfolk.portal.portal.Service
import com.kinfolk.portal.portal.TimeBlock
import com.kinfolk.portal.util.formatUsd
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.LocalTime
import kotlinx.datetime.TimeZone
import kotlinx.datetime.plus
import kotlinx.datetime.toInstant
import kotlinx.datetime.toLocalDateTime
import kotlin.time.Instant

// ─────────────────────────────────────────────────────────────────────────────
// Recurring (weekly) visit expansion (16.3). PURE + unit-tested: expands a weekly
// rule (which weekdays, for N weeks, at a time) into the explicit BookingVisit[]
// that requestBooking expects (the callable stores pattern/weeklyDays but does NOT
// expand dates server-side, so the client owns expansion - and doing it client-side
// keeps the kinfolk's local timezone correct). No new callable: this feeds the
// existing requestBookingMultiVisit(pattern=Weekly, weeklyDays, visits).
// ─────────────────────────────────────────────────────────────────────────────

/** Hard cap so a runaway rule can never create a huge batch. */
const val MAX_RECURRING_VISITS = 26

/** Day index 0=Sun..6=Sat (matches the server's weeklyDays 0-6). Pure. */
internal fun weekdayIndex(d: LocalDate): Int = (d.dayOfWeek.ordinal + 1) % 7

/** Parses "HH:MM" to a LocalTime, or null. Pure. */
fun parseHourMinuteOrNull(s: String): LocalTime? = try {
    val p = s.split(":")
    if (p.size != 2) null else LocalTime(p[0].trim().toInt(), p[1].trim().toInt())
} catch (_: Throwable) {
    null
}

/**
 * #541 + #543: ONE KinCare inside a booking day.
 *
 * The wizard used to carry one `selectedServiceId` and one `visitTime`, which
 * is exactly two things it could not express: two DIFFERENT durations in a day
 * (#541) and two KinCares of the SAME duration in a day (#543, the midday and
 * the evening walk). Both are one shape: a booking day is a LIST of KinCares,
 * and what separates two entries of the same duration is the time of day. So a
 * slot carries its own time, and the plan is `dates x slots`.
 *
 * [slotId] is local to the screen (Compose `key`, and telling two identical
 * rows apart while one is edited). It is never sent.
 *
 * The web mirror is `KinCareSlot` in mytribe/web/src/lib/bookingWizardLogic.ts.
 */
data class KinCareSlot(
    val slotId: String,
    val serviceId: String,
    /** "HH:MM", local to the household. Read when the slot books by clock (see [slotMode]). */
    val time: String,
    /**
     * Time-block booking: the named window this KinCare was asked for. Read
     * when the slot books in a window; null there means the household has not
     * chosen one yet.
     *
     * BOTH fields live on the slot at once, deliberately: switching the plan's
     * mode must not discard what was already typed on the other control. What
     * is SENT is decided by [slotMode], never by which field happens to be
     * set. That mode is the plan's, EXCEPT for a night-only KinCare (#1098):
     * the household asks for the night and the operator sets its start time,
     * so neither field is read or sent for it.
     */
    val timeBlockId: String? = null,
)

/**
 * Time-block booking, client half. Operator requirement 2026-08-24: "kinfolk
 * book within time blocks, not at a specific set time."
 *
 * The MODE is booking-level and the WINDOW is per-KinCare, which is the shape
 * the requirement actually has: a day may hold several KinCares (#541/#543), so
 * a household may want the 30-minute one in Midday and the 60-minute one in
 * Evening, or two different KinCares in the same window.
 *
 * The one mixture is #1098's: a KinCare in [startTimeServiceIds] is asked for
 * by night only, in either mode. The operator sets its start time when she
 * approves it, because she may have evening visits to finish first.
 * [slotMode] is where that is decided.
 *
 * The web mirror is `BookingTiming` in mytribe/web/src/lib/bookingWizardLogic.ts.
 */
data class BookingTiming(
    val mode: BookingMode,
    /** Empty in SpecificTime mode, and never empty in TimeBlock mode. */
    val blocks: List<TimeBlock> = emptyList(),
    /** #1098: catalog ids of KinCares the household asks for by night only, whatever [mode] says. */
    val startTimeServiceIds: Set<String> = emptySet(),
) {
    companion object {
        /** The pre-time-block world: clock times, no windows. The default every existing caller gets. */
        val SpecificTimeOnly = BookingTiming(BookingMode.SpecificTime, emptyList())
    }
}

/**
 * Which mode the wizard opens on, and which the household may switch to.
 *
 * Reads the SERVER-NORMALIZED policy and nothing else: `getBookingPolicy`
 * already resolved "block booking on but no usable window" down to block
 * booking off, and "neither mode allowed" down to specific time, so there is no
 * combination left here that renders an empty screen.
 */
fun initialBookingMode(policy: BookingPolicy): BookingMode = when {
    !policy.allowTimeBlockBooking -> BookingMode.SpecificTime
    !policy.allowSpecificTimeBooking -> BookingMode.TimeBlock
    else -> policy.defaultBookingMode
}

/** #1098: whether [serviceId] is a KinCare the household asks for by night only, whatever the plan's mode. */
fun serviceIsNightOnly(serviceId: String, timing: BookingTiming): Boolean =
    serviceId in timing.startTimeServiceIds

/**
 * How ONE KinCare books: by window, by clock, or (#1098) by night only, where
 * the operator sets the start time on approval. The web mirror is `SlotMode`.
 */
enum class SlotMode { SpecificTime, TimeBlock, NightOnly }

/**
 * The single decision point for a KinCare: [SlotMode.NightOnly] for a flagged
 * one, the plan's mode for every other. Every function below that asks
 * "window, clock or night" asks this, so the visit sent, the blocker and the
 * control drawn agree.
 */
fun slotMode(serviceId: String, timing: BookingTiming): SlotMode = when {
    serviceIsNightOnly(serviceId, timing) -> SlotMode.NightOnly
    timing.mode == BookingMode.TimeBlock -> SlotMode.TimeBlock
    else -> SlotMode.SpecificTime
}
/** [slotMode] for a slot. */
fun slotMode(slot: KinCareSlot, timing: BookingTiming): SlotMode = slotMode(slot.serviceId, timing)
/** The window with this id, or null. */
fun findTimeBlock(blocks: List<TimeBlock>, id: String?): TimeBlock? =
    if (id == null) null else blocks.firstOrNull { it.id == id }

/**
 * "11:00" -> "11 AM", "15:30" -> "3:30 PM", "00:00" and "24:00" -> "12 AM". The
 * wire carries 24-hour `HH:MM`; a household reads a 12-hour clock (#1301).
 * Mirrors `formatClock12` in mytribe/web/src/lib/bookingWizardLogic.ts and
 * hands back what it cannot read rather than a wrong time.
 */
fun formatClock12(hhmm: String): String {
    val parts = hhmm.trim().split(":")
    if (parts.size != 2) return hhmm
    val hour = parts[0].toIntOrNull() ?: return hhmm
    val minute = parts[1].toIntOrNull() ?: return hhmm
    if (parts[1].length != 2 || hour !in 0..24 || minute !in 0..59 || (hour == 24 && minute != 0)) return hhmm
    val h12 = if (hour % 12 == 0) 12 else hour % 12
    val ampm = if (hour % 24 >= 12) "PM" else "AM"
    return if (minute == 0) "$h12 $ampm" else "$h12:${minute.toString().padStart(2, '0')} $ampm"
}
/** "11 AM to 3 PM". */
fun formatClockRange12(startHHmm: String, endHHmm: String): String =
    "${formatClock12(startHHmm)} to ${formatClock12(endHHmm)}"
/** "Midday (11 AM to 3 PM)": how a window is named wherever one is chosen or confirmed. */
fun timeBlockLabel(block: TimeBlock): String = "${block.label} (${formatClockRange12(block.startTime, block.endTime)})"

/**
 * The "HH:MM" a slot actually starts at under [timing], or null when it has
 * nothing usable yet.
 *
 * In TimeBlock mode a visit starts at its window's FIRST MINUTE. That is not a
 * pretence that the Auntie arrives at 11:00 sharp — it is the only instant the
 * whole window is derivable from, it is what AuntieOS's own containment
 * resolver labels back as "Midday block", and the block id travels beside it so
 * the office reads the household's answer rather than inferring it.
 */
private fun slotStartHHmm(slot: KinCareSlot, timing: BookingTiming): String? = when (slotMode(slot, timing)) {
    SlotMode.NightOnly -> null
    SlotMode.TimeBlock -> findTimeBlock(timing.blocks, slot.timeBlockId)?.startTime
    SlotMode.SpecificTime -> if (parseHourMinuteOrNull(slot.time) == null) null else slot.time
}

/**
 * Chronological, so the plan a household reads runs down the day, with a night
 * (#1098) after every timed visit since it has no start yet. Ties broken by
 * service for determinism.
 */
private fun slotOrder(slots: List<KinCareSlot>, timing: BookingTiming): List<KinCareSlot> =
    slots.sortedWith(
        compareBy(
            { slotMode(it, timing) == SlotMode.NightOnly },
            { slotStartHHmm(it, timing) ?: "" },
            { it.serviceId },
        ),
    )

/**
 * First blocking reason for the KinCare list, or null when it is sendable. Pure.
 *
 * The duplicate rule is the one worth reading twice: two slots with the same
 * duration AND the same time are not "two KinCares in a day", they are one
 * KinCare asked for twice, and `requestBooking` refuses them. Saying so here
 * means a household finds out while they can still fix it.
 */
fun slotsBlocker(
    slots: List<KinCareSlot>,
    timing: BookingTiming = BookingTiming.SpecificTimeOnly,
): String? {
    if (slots.isEmpty()) return "Add at least one KinCare Duration."
    // #1098: a night-only KinCare needs nothing chosen, only no twin. Every
    // date in the plan gets every slot, so two of one night-only KinCare are the
    // same KinCare on the same night, which `requestBooking` refuses too.
    val seenNights = HashSet<String>()
    for (s in slots) {
        if (slotMode(s, timing) != SlotMode.NightOnly) continue
        if (!seenNights.add("${s.serviceId}@night")) {
            return "That KinCare is on the plan twice for the same night. Remove one."
        }
    }
    val blockSlots = slots.filter { slotMode(it, timing) == SlotMode.TimeBlock }
    val clockSlots = slots.filter { slotMode(it, timing) == SlotMode.SpecificTime }
    if (blockSlots.isNotEmpty()) {
        if (blockSlots.any { findTimeBlock(timing.blocks, it.timeBlockId) == null }) {
            return "Choose a time block for every KinCare."
        }
        val seenBlocks = HashSet<String>()
        for (s in blockSlots) {
            // The duplicate rule, in block words. In block mode every KinCare
            // in a window starts at the same instant, so "same duration at the
            // same time" would refuse the perfectly good "a 30 minute AND a 60
            // minute, both in Midday" — and would say so next to a picker that
            // has no times in it. What is actually one KinCare asked for twice
            // is the same duration in the same window, and that is what both
            // this and `requestBooking`'s server-side guard refuse.
            if (!seenBlocks.add("${s.serviceId}@block:${s.timeBlockId}")) {
                return "Two KinCares are the same duration in the same time block. Remove one, or move it to another block."
            }
        }
    }
    if (clockSlots.any { parseHourMinuteOrNull(it.time) == null }) return "Enter every KinCare time as HH:MM."
    val seen = HashSet<String>()
    for (s in clockSlots) {
        if (!seen.add("${s.serviceId}@${s.time}")) {
            return "Two KinCares have the same duration at the same time. Change one of the times."
        }
    }
    return null
}

/**
 * The number of visits a weekly rule INTENDS to create (days x weeks x
 * KinCares), ignoring the future-only filter + the cap. Used to detect +
 * surface cap truncation so it is never silent. Pure.
 */
fun weeklyPotentialCount(weeklyDays: Set<Int>, weeks: Int, slotCount: Int): Int =
    if (weeks < 1) 0 else weeklyDays.size * weeks * slotCount

/** First blocking reason for a weekly rule, or null when it is sendable. Pure. */
fun weeklyVisitsBlocker(
    weeklyDays: Set<Int>,
    weeks: Int,
    slots: List<KinCareSlot>,
    timing: BookingTiming = BookingTiming.SpecificTimeOnly,
): String? {
    if (weeklyDays.isEmpty()) return "Pick at least one day of the week."
    if (weeks < 1) return "Choose how many weeks."
    return slotsBlocker(slots, timing)
}

/**
 * One visit for [slot] on calendar day [d], or null when the slot's service
 * left the catalog or it has no usable start yet.
 *
 * `priceCents` still comes from the SERVICE, in both modes. A block says WHEN a
 * visit happens; the KinCare says how long it runs and what it costs, and the
 * server re-resolves the price from the same catalog either way. Nothing about
 * time-block booking touches the money.
 */
private fun slotVisitOn(
    d: LocalDate,
    slot: KinCareSlot,
    services: List<Service>,
    tz: TimeZone,
    timing: BookingTiming,
): BookingVisit? {
    val service = services.firstOrNull { it.id == slot.serviceId } ?: return null
    val kind = slotMode(slot, timing)
    if (kind == SlotMode.NightOnly) {
        // #1098: the night as the household tapped it on their own calendar. No
        // start time and no window: the operator sets the start on approval,
        // and the server computes the end from it.
        return BookingVisit(
            startTimeMs = null,
            endTimeMs = null,
            serviceId = service.id,
            serviceName = service.name,
            priceCents = service.priceCents ?: service.priceMinCents,
            timeBlockId = null,
            date = d.toString(),
        )
    }
    val t = parseHourMinuteOrNull(slotStartHHmm(slot, timing) ?: return null) ?: return null
    val dt = LocalDateTime(d.year, d.month, d.dayOfMonth, t.hour, t.minute)
    return BookingVisit(
        startTimeMs = dt.toInstant(tz).toEpochMilliseconds(),
        endTimeMs = null,
        serviceId = service.id,
        serviceName = service.name,
        priceCents = service.priceCents ?: service.priceMinCents,
        timeBlockId = if (kind == SlotMode.TimeBlock) slot.timeBlockId else null,
    )
}

/** A night's `YYYY-MM-DD` as a [LocalDate], or null when it is not one. */
private fun nightOf(v: BookingVisit): LocalDate? =
    v.date?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

/**
 * #1098: the "YYYY-MM-DD" a planned visit falls on, in [tz]: its night for a
 * night-only visit, its start's calendar day for the rest. The web mirror is
 * `plannedVisitDayKey`.
 */
fun plannedVisitDayKey(v: BookingVisit, tz: TimeZone = TimeZone.currentSystemDefault()): String {
    val start = v.startTimeMs ?: return v.date.orEmpty()
    return Instant.fromEpochMilliseconds(start).toLocalDateTime(tz).date.toString()
}

/**
 * The instant a planned visit sorts at: its start, or for a night (#1098) the
 * last millisecond of that day, so it follows every timed visit on its own day
 * and precedes the next day's.
 */
private fun plannedVisitSortMs(v: BookingVisit, tz: TimeZone): Long {
    v.startTimeMs?.let { return it }
    val night = nightOf(v) ?: return Long.MAX_VALUE
    return LocalDateTime(night.plus(1, DateTimeUnit.DAY), LocalTime(0, 0)).toInstant(tz).toEpochMilliseconds() - 1
}

/** Chronological, nights last within their day, ties broken by service. */
private fun plannedVisitOrder(tz: TimeZone): Comparator<BookingVisit> =
    compareBy({ plannedVisitSortMs(it, tz) }, { it.serviceId })

/**
 * Whether a planned visit is already in the past: a timed one once its start
 * has passed, a night (#1098) only once its date is before today in [tz].
 * Tonight is still bookable; the server agrees.
 */
private fun isPastPlannedVisit(v: BookingVisit, nowMs: Long, tz: TimeZone): Boolean {
    val start = v.startTimeMs
        ?: return v.date.orEmpty() < Instant.fromEpochMilliseconds(nowMs).toLocalDateTime(tz).date.toString()
    return start <= nowMs
}

/**
 * Expands a weekly rule into concrete future BookingVisits. Walks each calendar
 * day from "now" for [weeks] weeks, emitting ONE VISIT PER KinCare SLOT for
 * every day whose weekday is in [weeklyDays] and whose datetime is strictly in
 * the future (so the server's past-start rejection never trips). Capped at
 * [MAX_RECURRING_VISITS]. Pure (now is injected as [nowMs]) so it is
 * deterministic + unit-testable.
 *
 * The cap counts VISITS, not days: three KinCares a day for four weeks of
 * Mondays is 12 visits. Slots are walked in time order inside each day so the
 * run that survives the cap is the chronologically earliest one, never an
 * arbitrary slice of the middle.
 */
fun buildWeeklyVisits(
    nowMs: Long,
    weeklyDays: Set<Int>,
    weeks: Int,
    slots: List<KinCareSlot>,
    services: List<Service>,
    tz: TimeZone = TimeZone.currentSystemDefault(),
    timing: BookingTiming = BookingTiming.SpecificTimeOnly,
): List<BookingVisit> {
    if (weeklyDays.isEmpty() || weeks < 1 || slots.isEmpty()) return emptyList()
    val ordered = slotOrder(slots, timing)
    val today = Instant.fromEpochMilliseconds(nowMs).toLocalDateTime(tz).date
    val out = ArrayList<BookingVisit>()
    val totalDays = weeks * 7
    var offset = 0
    while (offset < totalDays && out.size < MAX_RECURRING_VISITS) {
        val d = today.plus(offset, DateTimeUnit.DAY)
        if (weekdayIndex(d) in weeklyDays) {
            for (slot in ordered) {
                if (out.size >= MAX_RECURRING_VISITS) break
                val visit = slotVisitOn(d, slot, services, tz, timing)
                    ?.let { anchorOpenBlockVisit(it, timing.blocks, nowMs, tz) }
                if (visit != null && !isPastPlannedVisit(visit, nowMs, tz)) out.add(visit)
            }
        }
        offset++
    }
    return out
}

/**
 * Expands the Individual-pattern tapped dates into visits: one per date PER
 * KinCare SLOT, each at its own slot time. Sorted by start time, which is both
 * what a household reads on Review and the order the envelope's
 * firstStartTime / lastStartTime rollup wants. Pure.
 */
fun buildVisits(
    dates: List<LocalDate>,
    slots: List<KinCareSlot>,
    services: List<Service>,
    tz: TimeZone = TimeZone.currentSystemDefault(),
    timing: BookingTiming = BookingTiming.SpecificTimeOnly,
): List<BookingVisit> {
    val out = ArrayList<BookingVisit>()
    for (d in dates) {
        for (slot in slots) {
            slotVisitOn(d, slot, services, tz, timing)?.let { out.add(it) }
        }
    }
    return out.sortedWith(plannedVisitOrder(tz))
}

/**
 * How far ahead of "now" a visit joining an already-open block is placed, so
 * the office has some notice and the request still reads as future when it
 * reaches `requestBooking` a little later.
 */
const val OPEN_BLOCK_LEAD_MINUTES = 15

/** Anchored starts land on a 5-minute boundary, so the plan does not shift on every recompute. */
private const val OPEN_BLOCK_STEP_MS = 5 * 60_000L

/** The instant [block] closes on calendar day [d], or null when its end is unreadable. "24:00" is next midnight. */
private fun blockEndMs(d: LocalDate, block: TimeBlock, tz: TimeZone): Long? {
    if (block.endTime.trim() == "24:00") {
        return LocalDateTime(d.plus(1, DateTimeUnit.DAY), LocalTime(0, 0)).toInstant(tz).toEpochMilliseconds()
    }
    val end = parseHourMinuteOrNull(block.endTime) ?: return null
    return LocalDateTime(d, end).toInstant(tz).toEpochMilliseconds()
}

/**
 * A block-mode visit whose window has ALREADY OPENED but not yet closed starts
 * a little after [nowMs] instead of at the window's first minute.
 *
 * A window offers no clock, so its visit is sent at the block's first minute
 * ([slotStartHHmm]). On today's date that minute is in the past from the moment
 * the window opens, and `requestBooking` refuses a past start — which used to
 * leave a household unable to book Midday at 12:30 even though the Auntie
 * still has hours of Midday left. The window is what the household chose; the
 * start is only the instant it is carried on, and `requestBooking` accepts any
 * start inside the window (`visitMatchesBlock`), so moving it later inside the
 * same window changes nothing the office reads.
 *
 * Touches only visits that have already started, so a plan whose anchored
 * start is still ahead stays byte-identical when this runs again at submit
 * (the #644 idempotency key is keyed on the payload). A window too close to
 * closing to fit [OPEN_BLOCK_LEAD_MINUTES] is left alone, and
 * [pastPlannedVisits] still flags it. Pure ([nowMs] injected).
 */
fun anchorOpenBlockVisit(visit: BookingVisit, blocks: List<TimeBlock>, nowMs: Long, tz: TimeZone): BookingVisit {
    // A night (#1098) has no start to move.
    val start = visit.startTimeMs ?: return visit
    if (start > nowMs) return visit
    // A clock visit carries no window, so its start is what the household typed: never moved.
    val block = findTimeBlock(blocks, visit.timeBlockId) ?: return visit
    val day = Instant.fromEpochMilliseconds(start).toLocalDateTime(tz).date
    val endMs = blockEndMs(day, block, tz) ?: return visit
    val earliest = nowMs + OPEN_BLOCK_LEAD_MINUTES * 60_000L
    val anchored = ((earliest + OPEN_BLOCK_STEP_MS - 1) / OPEN_BLOCK_STEP_MS) * OPEN_BLOCK_STEP_MS
    return if (anchored < endMs) visit.copy(startTimeMs = anchored) else visit
}

/** [anchorOpenBlockVisit] over a whole plan, re-sorted by start. */
fun anchorOpenBlockVisits(
    visits: List<BookingVisit>,
    blocks: List<TimeBlock>,
    nowMs: Long,
    tz: TimeZone = TimeZone.currentSystemDefault(),
): List<BookingVisit> =
    visits.map { anchorOpenBlockVisit(it, blocks, nowMs, tz) }
        .sortedWith(plannedVisitOrder(tz))

/**
 * Visits in the plan whose start has ALREADY PASSED.
 *
 * `requestBooking` refuses any visit starting more than a minute ago, and the
 * Individual pattern has never filtered for it (only the weekly expansion
 * does) — so a household that taps today and leaves the time at 09:00 in the
 * afternoon gets the whole request refused at Create Booking with no earlier
 * warning. Time blocks make that a certainty rather than a mistake: a window
 * offers ONE start time, so once today's Midday window has opened, every
 * Midday visit placed on today is in the past by construction and the
 * household has no control to nudge. So the plan says so while it can still be
 * fixed, in both modes. Pure ([nowMs] injected).
 */
fun pastPlannedVisits(
    visits: List<BookingVisit>,
    nowMs: Long,
    tz: TimeZone = TimeZone.currentSystemDefault(),
): List<BookingVisit> = visits.filter { isPastPlannedVisit(it, nowMs, tz) }

/**
 * #546 / #547: what a booking is estimated to cost, computed from the ACTUAL
 * visit list.
 *
 * The old estimate was `priceLabel(selectedService)` — the catalog's per-visit
 * sticker price, printed unchanged next to a plan of three visits. It could not
 * go wrong, because it never read the plan: it said $25.00 whether the
 * household had picked no dates, one date, or three. That is #546, and #547's
 * "price still didn't update" is the same string on Review.
 *
 * A price that cannot be known is counted, never guessed: [floorVisits] are
 * priced from a range minimum (their real price can only be higher) and
 * [unpricedVisits] carry no catalog price at all and add nothing.
 */
data class BookingEstimate(
    /** Sum of every KNOWN per-visit price, in cents. */
    val totalCents: Long,
    /** Visits whose service has a fixed price: the total is exact for these. */
    val exactVisits: Int,
    /** Visits priced from a range minimum. */
    val floorVisits: Int,
    /** Visits whose service carries no price at all. */
    val unpricedVisits: Int,
)

fun estimateBookingTotal(visits: List<BookingVisit>, services: List<Service>): BookingEstimate {
    var totalCents = 0L
    var exact = 0
    var floor = 0
    var unpriced = 0
    for (v in visits) {
        val service = services.firstOrNull { it.id == v.serviceId }
        val fixed = service?.priceCents
        val min = service?.priceMinCents
        when {
            fixed != null -> { totalCents += fixed; exact++ }
            min != null -> { totalCents += min; floor++ }
            else -> unpriced++
        }
    }
    return BookingEstimate(totalCents, exact, floor, unpriced)
}

/**
 * The estimate as a household reads it: "$75.00", "from $75.00" when part of
 * the plan can only be bounded below, "Pending" when nothing in it is priced,
 * and "Not set" for an empty plan. Never invents a number.
 */
fun formatEstimate(e: BookingEstimate): String {
    val total = e.exactVisits + e.floorVisits + e.unpricedVisits
    if (total == 0) return "Not set"
    if (e.exactVisits == 0 && e.floorVisits == 0) return "Pending"
    val money = formatUsd(e.totalCents / 100.0)
    return if (e.floorVisits > 0 || e.unpricedVisits > 0) "from $money" else money
}

/** "Thu" / "Sep 4" / "9:00 AM" — the spec's own spellings, see [renderPlannedVisits]. */
private val WEEKDAY_ABBR = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
private val MONTH_ABBR = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/** One planned visit, formatted for a kinfolk-facing list. */
data class RenderedPlannedVisit(
    val weekday: String,
    val date: String,
    val time: String,
    val serviceName: String,
    val key: String,
    /**
     * "Midday (11:00-15:00)" when the visit was booked into a named window,
     * null when it was booked on the clock. When set it REPLACES the time in
     * [plannedVisitLine]: the household chose a window, and printing
     * "11:00 AM" back at them would be reporting a precision they never gave.
     */
    val timeBlockLabel: String? = null,
    /**
     * #1098: true for a night-only visit. Its [time] is empty and
     * [plannedVisitLine] says the Auntie sets the start instead.
     */
    val startTimeSetByAuntie: Boolean = false,
)

/**
 * #547: the chosen dates, ENUMERATED.
 *
 * Review used to print "3 visits" and stop, which is precisely the summarising
 * `docs/superpowers/specs/2026-08-23-visit-date-rendering-design.md` rules out:
 * a count says nothing about WHICH days, and four Thursdays across a month read
 * as a four-day block. The spelling below is the spec's own — "Thu", "Sep 4",
 * "9:00 AM" — so the wizard and the messages a household later receives name
 * the same day the same way.
 *
 * ONE DELIBERATE DIFFERENCE the spec does not cover: it formats server-side in
 * `business_settings.timeZone`, because a message is composed for a recipient
 * who is not there. This list is rendered in the DEVICE's zone, from dates the
 * household just tapped on their own calendar — formatting those in the
 * business's zone could show them a day they did not pick. The spec governs
 * messages; this is the wizard.
 */
fun renderPlannedVisits(
    visits: List<BookingVisit>,
    tz: TimeZone = TimeZone.currentSystemDefault(),
    blocks: List<TimeBlock> = emptyList(),
): List<RenderedPlannedVisit> = visits.sortedWith(plannedVisitOrder(tz)).map { v ->
    val start = v.startTimeMs
    val block = findTimeBlock(blocks, v.timeBlockId)
    if (start == null) {
        // #1098: a night is drawn from the calendar day it was tapped on, never from an instant.
        val night = nightOf(v)
        return@map RenderedPlannedVisit(
            weekday = night?.let { WEEKDAY_ABBR[it.dayOfWeek.ordinal] }.orEmpty(),
            date = night?.let { "${MONTH_ABBR[it.month.ordinal]} ${it.day}" } ?: v.date.orEmpty(),
            time = "",
            serviceName = v.serviceName,
            key = "night:${v.date}-${v.serviceId}-${v.timeBlockId ?: ""}",
            timeBlockLabel = block?.let { timeBlockLabel(it) },
            startTimeSetByAuntie = true,
        )
    }
    val dt = Instant.fromEpochMilliseconds(start).toLocalDateTime(tz)
    val hour12 = when (val h = dt.hour % 12) {
        0 -> 12
        else -> h
    }
    val minute = if (dt.minute < 10) "0${dt.minute}" else dt.minute.toString()
    RenderedPlannedVisit(
        weekday = WEEKDAY_ABBR[dt.date.dayOfWeek.ordinal],
        date = "${MONTH_ABBR[dt.date.month.ordinal]} ${dt.date.day}",
        time = "$hour12:$minute ${if (dt.hour < 12) "AM" else "PM"}",
        serviceName = v.serviceName,
        // Two KinCares of one duration in one day are told apart by the time in
        // clock mode and by the window in block mode, where every start is equal.
        key = "$start-${v.serviceId}-${v.timeBlockId ?: ""}",
        timeBlockLabel = block?.let { timeBlockLabel(it) },
    )
}

/**
 * "Thu, Sep 4 at 9:00 AM" — the spec's own one-line spelling of a visit — or
 * "Thu, Sep 4, Midday (11:00-15:00)" when the household picked a window
 * instead of a clock. The date half is unchanged in both: the enumeration rule
 * is about WHICH DAYS, and a block does not make a day any less specific.
 */
fun plannedVisitLine(v: RenderedPlannedVisit): String =
    if (v.startTimeSetByAuntie) {
        // #1098: the night is what the household chose; the start is the Auntie's.
        "${v.weekday}, ${v.date}, start time set by your Auntie"
    } else if (v.timeBlockLabel != null) {
        "${v.weekday}, ${v.date}, ${v.timeBlockLabel}"
    } else {
        "${v.weekday}, ${v.date} at ${v.time}"
    }

/**
 * The KinCare list as the summary says it: "2 × 30 Minute, 1 × 60 Minute",
 * counted rather than repeated, in the order the durations were first added.
 */
fun summariseSlots(slots: List<KinCareSlot>, services: List<Service>): String {
    val order = ArrayList<String>()
    val counts = LinkedHashMap<String, Int>()
    for (s in slots) {
        if (!counts.containsKey(s.serviceId)) order.add(s.serviceId)
        counts[s.serviceId] = (counts[s.serviceId] ?: 0) + 1
    }
    return order.joinToString(", ") { id ->
        val name = services.firstOrNull { it.id == id }?.name ?: id
        val n = counts[id] ?: 0
        if (n > 1) "$n × $name" else name
    }
}
