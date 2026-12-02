package com.tribetails.auntieos.ui.home

import com.tribetails.auntieos.data.model.Expense
import com.tribetails.auntieos.data.model.ExpirationItem
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.model.Supply
import com.tribetails.auntieos.ui.inbox.ConversationSummary
import java.time.LocalDate

/**
 * AO-24: android parity for the A8 dashboard insight widgets (Weekly capacity,
 * Overdue visits, Pets by type, Frequent flyers, Holiday runway). Ported from
 * web/.../screens/home/DashboardInsights.kt — same rules, translated from
 * kotlinx.datetime to java.time (android has no kotlinx.datetime). Compose-free
 * so every rule stays unit-testable; the composables live in HomeInsightWidgets.kt.
 */

private fun parseDay(s: String): LocalDate? =
    runCatching { LocalDate.parse(s.take(10)) }.getOrNull()

/**
 * #2095: the business day a stored visit time falls on. [parseDay] read the
 * first ten characters, which for a UTC instant is the UTC day, so a visit
 * after about 6 PM Chicago was counted on the next day.
 */
private fun sessionDay(raw: String?, zone: java.time.ZoneId): LocalDate? =
    parseDay(com.tribetails.auntieos.domain.storedBusinessDay(raw, zone))

private val DEFAULT_ZONE: java.time.ZoneId get() = com.tribetails.auntieos.data.model.businessZone(null)

private fun LocalDate.mondayOfWeek(): LocalDate = minusDays((dayOfWeek.value - 1).toLong())

private val CANCELLED_STATUSES = setOf("CANCELLED", "CANCELED")

private fun KinCareSession.isCancelled(): Boolean = status.uppercase() in CANCELLED_STATUSES

// ── Weekly capacity ─────────────────────────────────────────────────────────

data class WeeklyCapacity(val booked: Int, val record: Int, val capacity: Int) {
    val fraction: Float get() = if (capacity <= 0) 0f else (booked.toFloat() / capacity).coerceIn(0f, 1f)
    val beatingRecord: Boolean get() = record in 1 until booked || (record == 0 && booked > 0)
}

fun weeklyCapacity(sessions: List<KinCareSession>, todayIso: String, zone: java.time.ZoneId = DEFAULT_ZONE): WeeklyCapacity? {
    val today = parseDay(todayIso) ?: return null
    val monday = today.mondayOfWeek()
    fun weekCount(weekStart: LocalDate): Int {
        val weekEnd = weekStart.plusDays(7)
        return sessions.count { s ->
            if (s.isCancelled()) return@count false
            val d = sessionDay(s.startTime, zone) ?: return@count false
            d >= weekStart && d < weekEnd
        }
    }
    val booked = weekCount(monday)
    val record = (1..4).maxOf { weekCount(monday.minusDays((7 * it).toLong())) }
    return WeeklyCapacity(booked = booked, record = record, capacity = maxOf(record, booked, 1))
}

// ── Overdue visits ──────────────────────────────────────────────────────────

data class OverdueVisit(
    val sessionId: String,
    val kinfolkName: String,
    val serviceType: String,
    val endedAt: String,
)

/**
 * #2003: the visits Auntie Time files under OVERDUE, newest miss first. The
 * Home card used to read "ended before now and not completed" with a 30-day
 * cap, so it counted an ARRIVED or DEPARTED visit still under way and missed
 * the older ones the board lists, and Home showed 3 beside the banner's 16.
 * It now reads the board's own rule (`isVisibleOnAuntieTime` and
 * `isOverdueScheduled`, as `overdueOnAuntieTime` does for the banner) on the
 * business day of [nowIso], over the same session list.
 */
fun overdueVisits(
    sessions: List<KinCareSession>,
    nowIso: String,
    zone: java.time.ZoneId = DEFAULT_ZONE,
): List<OverdueVisit> {
    val now = com.tribetails.auntieos.domain.storedBusinessInstant(nowIso, zone) ?: return emptyList()
    val today = now.atZone(zone).toLocalDate().toString()
    return sessions
        .filter {
            com.tribetails.auntieos.ui.admin.isVisibleOnAuntieTime(it, today, zone) &&
                com.tribetails.auntieos.ui.admin.isOverdueScheduled(it, today, zone)
        }
        .map { s ->
            val end = s.endTime.ifBlank { s.startTime }
            OverdueVisit(
                sessionId = s.id,
                kinfolkName = s.kinfolkName.ifBlank { "Kinfolk" },
                serviceType = s.serviceType,
                endedAt = end,
            ) to (com.tribetails.auntieos.domain.storedBusinessInstant(end, zone) ?: java.time.Instant.MIN)
        }
        .sortedByDescending { it.second }
        .map { it.first }
}
// ── Pets by type ────────────────────────────────────────────────────────────

data class SpeciesSlice(val species: String, val count: Int)

fun speciesBreakdown(kin: List<Kin>): List<SpeciesSlice> =
    kin.asSequence()
        .filter { it.status.lowercase() != "archived" }
        .map { k ->
            k.species.trim()
                .lowercase()
                .replaceFirstChar { it.uppercase() }
                .ifBlank { "Unknown" }
        }
        .groupingBy { it }
        .eachCount()
        .map { (species, count) -> SpeciesSlice(species, count) }
        .sortedWith(compareByDescending<SpeciesSlice> { it.count }.thenBy { it.species })

// ── Frequent flyers ─────────────────────────────────────────────────────────

data class FrequentFlyer(val household: String, val visits: Int)

fun frequentFlyers(
    sessions: List<KinCareSession>,
    todayIso: String,
    days: Int = 90,
    limit: Int = 5,
    zone: java.time.ZoneId = DEFAULT_ZONE,
): List<FrequentFlyer> {
    val today = parseDay(todayIso) ?: return emptyList()
    val since = today.minusDays(days.toLong())
    return sessions
        .filter { s ->
            s.status.uppercase() == "COMPLETED" &&
                sessionDay(s.completedAt.orEmpty().ifBlank { s.startTime }, zone)?.let { it in since..today } == true
        }
        .groupBy { it.kinfolkId.ifBlank { it.kinfolkName } }
        .mapNotNull { (_, group) ->
            val name = group.firstOrNull { it.kinfolkName.isNotBlank() }?.kinfolkName ?: return@mapNotNull null
            FrequentFlyer(name, group.size)
        }
        .sortedByDescending { it.visits }
        .take(limit)
}

// ── Holiday runway ──────────────────────────────────────────────────────────

data class PetCareHoliday(val name: String, val date: LocalDate)

private fun nthWeekday(year: Int, month: Int, isoWeekday: Int, n: Int): LocalDate {
    val first = LocalDate.of(year, month, 1)
    val offset = (isoWeekday - first.dayOfWeek.value + 7) % 7
    return first.plusDays((offset + 7 * (n - 1)).toLong())
}

private fun lastWeekday(year: Int, month: Int, lastDay: Int, isoWeekday: Int): LocalDate {
    val last = LocalDate.of(year, month, lastDay)
    return last.minusDays(((last.dayOfWeek.value - isoWeekday + 7) % 7).toLong())
}

fun usPetCareHolidays(year: Int): List<PetCareHoliday> = listOf(
    PetCareHoliday("New Year's Day", LocalDate.of(year, 1, 1)),
    PetCareHoliday("Memorial Day", lastWeekday(year, 5, 31, isoWeekday = 1)),
    PetCareHoliday("July 4th", LocalDate.of(year, 7, 4)),
    PetCareHoliday("Labor Day", nthWeekday(year, 9, isoWeekday = 1, n = 1)),
    PetCareHoliday("Thanksgiving", nthWeekday(year, 11, isoWeekday = 4, n = 4)),
    PetCareHoliday("Christmas", LocalDate.of(year, 12, 25)),
)

data class HolidayRunway(
    val name: String,
    val dateIso: String,
    val daysUntil: Int,
    val bookedVisits: Int,
)

fun holidayRunway(
    sessions: List<KinCareSession>,
    todayIso: String,
    count: Int = 3,
    zone: java.time.ZoneId = DEFAULT_ZONE,
): List<HolidayRunway> {
    val today = parseDay(todayIso) ?: return emptyList()
    return (usPetCareHolidays(today.year) + usPetCareHolidays(today.year + 1))
        .filter { it.date >= today }
        .sortedBy { it.date }
        .take(count)
        .map { h ->
            val windowStart = h.date.minusDays(2)
            val windowEnd = h.date.plusDays(2)
            val booked = sessions.count { s ->
                if (s.isCancelled()) return@count false
                val d = sessionDay(s.startTime, zone) ?: return@count false
                d in windowStart..windowEnd
            }
            HolidayRunway(
                name = h.name,
                dateIso = h.date.toString(),
                daysUntil = (h.date.toEpochDay() - today.toEpochDay()).toInt(),
                bookedVisits = booked,
            )
        }
}
// ── AO-38 / W6 unread client messages ─────────────────────────────────────────
data class UnreadMessageRow(
    val kinfolkId: String,
    val household: String,
    val preview: String,
    val atMs: Long,
)
/**
 * The most recent unread client threads for the "Unread Client Messages" widget
 * (AO-38 / W6). Keeps only rows the admin has not read ([ConversationSummary.
 * unreadForAdmin], the positive signal, never a negation), most recent first,
 * capped at [limit]. Blank name falls back to the id and blank preview trims to
 * "". Mirrors the web DashboardInsights.unreadClientMessages exactly.
 */
fun unreadClientMessages(rows: List<ConversationSummary>, limit: Int = 5): List<UnreadMessageRow> =
    rows.asSequence()
        .filter { it.unreadForAdmin }
        .sortedByDescending { it.lastMessageAtMs }
        .take(limit.coerceAtLeast(0))
        .map { r ->
            UnreadMessageRow(
                kinfolkId = r.kinfolkId,
                household = r.kinfolkName.trim().ifBlank { "A household" },
                preview = r.lastMessagePreview.trim(),
                atMs = r.lastMessageAtMs,
            )
        }
        .toList()
/** Total unread threads (the widget headline), independent of the display cap. */
fun unreadClientMessageCount(rows: List<ConversationSummary>): Int = rows.count { it.unreadForAdmin }
// ── AO-36 / W3 key & code safebox ──────────────────────────────────────────────
/**
 * The single NEXT upcoming visit for the Key & Code Safebox widget (AO-36 / W3).
 * Earliest visit whose start is now or later ([nowIso] a full ISO instant, string
 * compare) and whose state is neither cancelled nor completed. Mirrors web + React.
 */
fun nextUpcomingSession(
    sessions: List<KinCareSession>,
    nowIso: String,
    zone: java.time.ZoneId = com.tribetails.auntieos.data.model.businessZone(null),
): KinCareSession? {
    // #2095: compared as instants, a zone-less start read on the business clock.
    // A string compare put a wall-clock `2026-11-11T23:30:00` before a UTC
    // `2026-11-12T03:00:00Z` that is hours earlier.
    val now = com.tribetails.auntieos.domain.storedBusinessInstant(nowIso, zone)
    return sessions.asSequence()
        .filter { !it.isCancelled() && it.status.uppercase() != "COMPLETED" }
        .mapNotNull { s -> com.tribetails.auntieos.domain.storedBusinessInstant(s.startTime, zone)?.let { s to it } }
        .filter { (_, at) -> now == null || !at.isBefore(now) }
        .minByOrNull { (_, at) -> at }
        ?.first
}
data class AccessLine(val label: String, val value: String, val mono: Boolean = false)
/**
 * A household's access notes as display lines, blank fields dropped. Codes/
 * passwords flagged [mono]. Arrival order. Mirrors web + React safeboxAccessLines.
 */
fun safeboxAccessLines(k: Kinfolk): List<AccessLine> {
    val lines = mutableListOf<AccessLine>()
    fun add(label: String, value: String, mono: Boolean = false) {
        if (value.isNotBlank()) lines.add(AccessLine(label, value, mono))
    }
    add("Address", k.serviceAddress)
    add("Gate / door code", k.gateCode, mono = true)
    add("Entry notes", k.entryNotes)
    add("Parking", k.parkingInstructions)
    add("WiFi network", k.wifiName)
    add("WiFi password", k.wifiPassword, mono = true)
    return lines
}
// ── AO-37 / W? care flags ───────────────────────────────────────────────────
/**
 * One handling flag for a kin on TODAY's schedule (AO-37). [kind] is one of
 * "reactive" | "medication" | "feeding"; [text] is the reactive banner copy or
 * the raw note/brand value. Mirrors web + React careFlags.
 */
data class CareFlag(val kinName: String, val household: String, val kind: String, val text: String)
private val CARE_FLAG_ORDER = mapOf("reactive" to 0, "medication" to 1, "feeding" to 2)
/**
 * Handling flags for every kin on TODAY's non-cancelled sessions (AO-37). For each
 * kin on the session (session [KinCareSession.kinIds], falling back to the legacy
 * single [KinCareSession.kinId]) that resolves in [kinById], emits a flag when the
 * kin is reactive, carries medication/health notes, or has a feeding brand on file.
 * Deduped by (kinId, kind); sorted reactive, then medication, then feeding. Needs no
 * callable, this is a pure join over the already-loaded kin + sessions. Mirrors web.
 */
fun careFlags(
    sessions: List<KinCareSession>,
    kinById: Map<String, Kin>,
    todayIso: String,
): List<CareFlag> {
    val today = parseDay(todayIso) ?: return emptyList()
    val seen = mutableSetOf<Pair<String, String>>()
    val out = mutableListOf<CareFlag>()
    sessions.asSequence()
        .filter { !it.isCancelled() }
        .filter { parseDay(it.startTime) == today }
        .forEach { s ->
            val kinIds = (if (s.kinIds.isNotEmpty()) s.kinIds else listOf(s.kinId)).filter { it.isNotBlank() }
            kinIds.forEach { kid ->
                val kin = kinById[kid] ?: return@forEach
                // #2538: [kinById] is keyed by card ids too; dedupe by the record.
                val recordId = kin.id.ifBlank { kid }
                fun emit(kind: String, text: String) {
                    if (seen.add(recordId to kind)) {
                        out.add(CareFlag(kin.name.ifBlank { "Kin" }, s.kinfolkName, kind, text))
                    }
                }
                if (kin.reactive) emit("reactive", "Reactive, handle with care")
                if (!kin.medicationHealthNotes.isNullOrBlank()) emit("medication", kin.medicationHealthNotes.orEmpty().trim())
                if (!kin.feedingBrand.isNullOrBlank()) emit("feeding", kin.feedingBrand.orEmpty().trim())
            }
        }
    return out.sortedBy { CARE_FLAG_ORDER[it.kind] ?: Int.MAX_VALUE }
}
// ── AO-39 expiration countdown ──────────────────────────────────────────────
/** One upcoming expiration row for the countdown widget (AO-39). Mirrors web. */
data class ExpRow(val label: String, val dateIso: String, val daysUntil: Int, val kind: String, val id: String = "")
/**
 * Expirations that are today or later AND within [withinDays] (default 60), sorted
 * by [ExpirationItem.dateIso] ascending. [daysUntil] is whole days from [todayIso]
 * to the row's date. Mirrors web + React upcomingExpirations.
 */
fun upcomingExpirations(
    expirations: List<ExpirationItem>,
    todayIso: String,
    withinDays: Int = 60,
): List<ExpRow> {
    val today = parseDay(todayIso) ?: return emptyList()
    val horizon = today.plusDays(withinDays.toLong())
    return expirations.asSequence()
        .mapNotNull { e ->
            val d = parseDay(e.dateIso) ?: return@mapNotNull null
            if (d < today || d > horizon) return@mapNotNull null
            ExpRow(e.label, e.dateIso, (d.toEpochDay() - today.toEpochDay()).toInt(), e.kind, e.id)
        }
        .sortedBy { it.dateIso }
        .toList()
}
// ── AO-40 expense quick-log ─────────────────────────────────────────────────
/** The most recent [limit] (default 5) expenses, newest-first by occurredAt. Mirrors web. */
fun recentExpenses(list: List<Expense>, limit: Int = 5): List<Expense> =
    list.sortedByDescending { it.occurredAt }.take(limit.coerceAtLeast(0))
/** Cents to a "$12.34" / "$1,234.50" USD label (negatives keep a leading minus). Mirrors web formatCents. */
fun formatCents(cents: Int): String = com.tribetails.auntieos.domain.formatUsdCents(cents.toLong())
// ── AO-41 supplies tracker ──────────────────────────────────────────────────
/**
 * Supplies at or below their reorder par (onHand <= par), most-depleted first
 * (by onHand - par ascending, so the deepest hole is first). Mirrors web lowSupplies.
 */
fun lowSupplies(list: List<Supply>): List<Supply> =
    list.filter { it.onHand <= it.par }.sortedBy { it.onHand - it.par }

/**
 * #2285: a whole count the server accepts (0 to 1,000,000, digits only), or null.
 * Mirrors web SupplyDialog countOrNull.
 */
fun supplyCountOrNull(raw: String): Int? {
    val t = raw.trim()
    if (!Regex("^\\d{1,7}$").matches(t)) return null
    return t.toInt().takeIf { it <= 1_000_000 }
}

/** #2285: the stored expiration kinds, in the order the form offers them. Mirrors web EXPIRATION_KINDS. */
val EXPIRATION_KINDS: List<String> = listOf("gateCode", "vetRecord", "card", "license", "other")

/**
 * #2285: every stored expiration for the card's "Show all" list, lapsed and
 * far-off ones included; [ExpRow.daysUntil] is negative once lapsed. Rows whose
 * date does not parse come last with daysUntil Int.MIN_VALUE. Mirrors web allExpirations.
 */
fun allExpirations(expirations: List<ExpirationItem>, todayIso: String): List<ExpRow> {
    val today = parseDay(todayIso)
    val parsed = expirations.map { e ->
        val d = parseDay(e.dateIso)
        val days = if (d == null || today == null) Int.MIN_VALUE else (d.toEpochDay() - today.toEpochDay()).toInt()
        ExpRow(e.label, e.dateIso, days, e.kind, e.id)
    }
    return parsed.filter { it.daysUntil != Int.MIN_VALUE }.sortedBy { it.dateIso } +
        parsed.filter { it.daysUntil == Int.MIN_VALUE }
}
// ── AO-35 route optimizer ───────────────────────────────────────────────────
/** Miles to a one-decimal "12.3 mi" label. Pure, locale-free. Mirrors web formatMiles. */
fun formatMiles(miles: Double): String {
    val tenths = kotlin.math.round(miles * 10.0).toLong()
    return "${tenths / 10}.${kotlin.math.abs(tenths % 10)} mi"
}
/** Minutes to a "45m" / "1h 05m" duration label. Mirrors web formatDuration. */
fun formatDuration(minutes: Int): String {
    if (minutes < 60) return "${minutes}m"
    val h = minutes / 60
    val m = minutes % 60
    return "${h}h ${m.toString().padStart(2, '0')}m"
}

/**
 * The Today's Pack overdue line (#1590): "6 overdue visits to close out in
 * Auntie Time". Null when nothing is overdue, so the card says nothing rather
 * than "0 overdue".
 */
fun todaysPackOverdueLabel(count: Int): String? = when {
    count <= 0 -> null
    count == 1 -> "1 overdue visit to close out in Auntie Time"
    else -> "$count overdue visits to close out in Auntie Time"
}

/**
 * #2001: Today's pack in numbers. [visits] leaves cancelled visits out, since
 * they are not going to happen; [cancelled] counts them apart. [underWay] is a
 * visit the Auntie has started and not closed out: on the way, arrived or
 * departed. A departed visit used to sit in neither count.
 */
internal data class TodayPackCounts(val visits: Int, val done: Int, val underWay: Int, val cancelled: Int)

internal fun todayPackCounts(statuses: List<String>): TodayPackCounts {
    var visits = 0
    var done = 0
    var underWay = 0
    var cancelled = 0
    for (raw in statuses) {
        when (raw.trim().uppercase()) {
            "CANCELLED", "CANCELED" -> cancelled += 1
            "COMPLETED" -> { visits += 1; done += 1 }
            "ON_MY_WAY", "ARRIVED", "DEPARTED" -> { visits += 1; underWay += 1 }
            else -> visits += 1
        }
    }
    return TodayPackCounts(visits, done, underWay, cancelled)
}

/** #2001: "1 done, 1 under way", then ", 2 cancelled" when any were. Same words as the web. */
internal fun todayPackTrend(c: TodayPackCounts): String =
    "${c.done} done, ${c.underWay} under way" + if (c.cancelled > 0) ", ${c.cancelled} cancelled" else ""
