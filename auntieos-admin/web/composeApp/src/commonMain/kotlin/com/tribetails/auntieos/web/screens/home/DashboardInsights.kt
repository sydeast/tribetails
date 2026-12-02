package com.tribetails.auntieos.web.screens.home

import com.tribetails.auntieos.web.data.ExpenseItem
import com.tribetails.auntieos.web.data.ExpirationItem
import com.tribetails.auntieos.web.data.Kin
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.SupplyItem
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import com.tribetails.auntieos.web.screens.inbox.ConversationSummary
import com.tribetails.auntieos.web.screens.sessions.businessDayOf
import com.tribetails.auntieos.web.screens.sessions.businessInstantOf
import com.tribetails.auntieos.web.util.businessTimeZone
import kotlin.time.ExperimentalTime
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.TimeZone
import kotlinx.datetime.LocalDate
import kotlinx.datetime.isoDayNumber
import kotlinx.datetime.plus

/**
 * A8 dashboard insight widgets: the pure logic behind Weekly capacity (W8),
 * Overdue visits (W9), Pets by type (W10), Frequent flyers (W11) and Holiday
 * runway (W13). Compose-free so every rule is unit-testable on the JVM; see
 * [DashboardInsightsTest]. The composables live in HomeInsightWidgets.kt.
 */

private fun parseDay(s: String): LocalDate? =
    runCatchingCancellable { LocalDate.parse(s.take(10)) }.getOrNull()

/**
 * #2095: the BUSINESS day a stored visit time falls on. An instant (`...Z`) is
 * read in [zone]; its first ten characters are its UTC date, which after about
 * 6 PM in Chicago is already tomorrow. A zone-less value keeps its own date.
 */
private fun visitDay(stored: String, zone: TimeZone): LocalDate? = parseDay(businessDayOf(stored, zone))

/** A stored visit time as epoch ms on the business's clock, for ordering and "now" comparisons. */
@OptIn(ExperimentalTime::class)
private fun visitMs(stored: String, zone: TimeZone): Long? = businessInstantOf(stored, zone)?.toEpochMilliseconds()

private fun LocalDate.mondayOfWeek(): LocalDate =
    plus(-(dayOfWeek.isoDayNumber - 1), DateTimeUnit.DAY)

private val CANCELLED_STATUSES = setOf("CANCELLED", "CANCELED")

private fun KinCareSession.isCancelled(): Boolean = status.uppercase() in CANCELLED_STATUSES

// ── W8 weekly capacity ────────────────────────────────────────────────────────

/**
 * This week's booked visits vs a derived capacity. BusinessSettings carries no
 * capacity target, so the denominator is the busiest single week in the trailing
 * 4 full weeks ([record]), floored at [booked] (a record-beating week reads as a
 * full bar, never an overflow) and at 1. Labelled honestly in the widget as
 * "vs your busiest recent week".
 */
data class WeeklyCapacity(val booked: Int, val record: Int, val capacity: Int) {
    val fraction: Float get() = if (capacity <= 0) 0f else (booked.toFloat() / capacity).coerceIn(0f, 1f)
    val beatingRecord: Boolean get() = record in 1 until booked || (record == 0 && booked > 0)
}

fun weeklyCapacity(sessions: List<KinCareSession>, todayIso: String, zone: TimeZone = businessTimeZone()): WeeklyCapacity? {
    val today = parseDay(todayIso) ?: return null
    val monday = today.mondayOfWeek()
    fun weekCount(weekStart: LocalDate): Int {
        val weekEnd = weekStart.plus(7, DateTimeUnit.DAY)
        return sessions.count { s ->
            if (s.isCancelled()) return@count false
            val d = visitDay(s.startTime, zone) ?: return@count false
            d >= weekStart && d < weekEnd
        }
    }
    val booked = weekCount(monday)
    val record = (1..4).maxOf { weekCount(monday.plus(-7 * it, DateTimeUnit.DAY)) }
    return WeeklyCapacity(booked = booked, record = record, capacity = maxOf(record, booked, 1))
}

// ── W9 overdue visits ─────────────────────────────────────────────────────────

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
 * business day of [nowIso], over the same session stream.
 */
fun overdueVisits(
    sessions: List<KinCareSession>,
    nowIso: String,
    zone: TimeZone = businessTimeZone(),
): List<OverdueVisit> {
    val today = visitDay(nowIso, zone)?.toString() ?: return emptyList()
    return sessions
        .filter {
            com.tribetails.auntieos.web.screens.sessions.isVisibleOnAuntieTime(it, today, zone) &&
                com.tribetails.auntieos.web.screens.sessions.isOverdueScheduled(it, today, zone)
        }
        .map { s ->
            OverdueVisit(
                sessionId = s._id,
                kinfolkName = s.kinfolkName.ifBlank { "Kinfolk" },
                serviceType = s.serviceType,
                endedAt = s.endTime.ifBlank { s.startTime },
            )
        }
        .sortedByDescending { visitMs(it.endedAt, zone) ?: Long.MIN_VALUE }
}
// ── W10 pets by type ──────────────────────────────────────────────────────────

data class SpeciesSlice(val species: String, val count: Int)

/**
 * Active kin grouped by species (trimmed + title-cased so "dog"/"Dog"/"DOG"
 * land in one slice; blank reads as "Unknown"), biggest slice first with a
 * stable name tiebreak.
 */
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

// ── W11 frequent flyers ───────────────────────────────────────────────────────

data class FrequentFlyer(val household: String, val visits: Int)

/**
 * Top households by COMPLETED visits over the trailing [days] (default 90),
 * grouped by kinfolkId (name fallback) like householdVisitGaps. Most visits
 * first; households with no name are dropped.
 */
fun frequentFlyers(
    sessions: List<KinCareSession>,
    todayIso: String,
    days: Int = 90,
    limit: Int = 5,
    zone: TimeZone = businessTimeZone(),
): List<FrequentFlyer> {
    val today = parseDay(todayIso) ?: return emptyList()
    val since = today.plus(-days, DateTimeUnit.DAY)
    return sessions
        .filter { s ->
            s.status.uppercase() == "COMPLETED" &&
                visitDay(s.completedAt.ifBlank { s.startTime }, zone)?.let { it in since..today } == true
        }
        .groupBy { it.kinfolkId.ifBlank { it.kinfolkName } }
        .mapNotNull { (_, group) ->
            val name = group.firstOrNull { it.kinfolkName.isNotBlank() }?.kinfolkName ?: return@mapNotNull null
            FrequentFlyer(name, group.size)
        }
        .sortedByDescending { it.visits }
        .take(limit)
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
 * "". Mirrors the React `unreadClientMessages` (lib/dashboardInsights.ts).
 */
fun unreadClientMessages(rows: List<ConversationSummary>, limit: Int = 5): List<UnreadMessageRow> =
    rows.asSequence()
        .filter { it.unreadForAdmin }
        .sortedByDescending { it.lastMessageAtMs }
        .take(limit.coerceAtLeast(0))
        .map { r ->
            UnreadMessageRow(
                kinfolkId = r.kinfolkId,
                household = r.kinfolkName.trim().ifBlank { r.kinfolkId },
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
 * compare) and whose state is neither cancelled nor completed. Mirrors the React
 * nextUpcomingSession. `null` when nothing is coming up.
 */
fun nextUpcomingSession(
    sessions: List<KinCareSession>,
    nowIso: String,
    zone: TimeZone = businessTimeZone(),
): KinCareSession? {
    // #2095: instants on the business's clock, never a string compare across shapes.
    val nowMs = visitMs(nowIso, zone) ?: return null
    return sessions.asSequence()
        .filter { !it.isCancelled() && it.status.uppercase() != "COMPLETED" }
        .mapNotNull { s -> visitMs(s.startTime, zone)?.let { ms -> s to ms } }
        .filter { (_, ms) -> ms >= nowMs }
        .minByOrNull { (_, ms) -> ms }
        ?.first
}

data class AccessLine(val label: String, val value: String, val mono: Boolean = false)

/**
 * A household's access notes as display lines, blank fields dropped so a partial
 * household never renders an empty row. Codes/passwords flagged [mono]. Arrival
 * order: where you're going, how you get in, then the wifi once inside. Mirrors
 * the React safeboxAccessLines.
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

// ── AO-37 care flags ──────────────────────────────────────────────────────────

/**
 * A single care alert for today's visits (AO-37). [kind] is "reactive" |
 * "medication" | "feeding"; [text] is the operator-facing detail.
 */
data class CareFlag(
    val kinName: String,
    val household: String,
    val kind: String,
    val text: String,
)

private val CARE_FLAG_RANK = mapOf("reactive" to 0, "medication" to 1, "feeding" to 2)

/**
 * Care flags for TODAY's visits (AO-37 / Care Flags widget). For each of today's
 * non-cancelled sessions, join the session's kin ([KinCareSession.kinIds], falling
 * back to the single [KinCareSession.kinId]) to [kinById] and emit a flag when the
 * kin is reactive ("Reactive, handle with care"), carries non-blank
 * medicationHealthNotes (kind medication), or a non-blank feedingBrand (kind
 * feeding). Deduped by (kinId, kind) so a kin on two visits flags once per kind,
 * and ordered reactive first, then medication, then feeding (stable within a kind).
 * Needs NO callable: reads the existing kin + kin_care_sessions streams. Mirrors
 * the React careFlags (lib/dashboardInsights.ts).
 */
fun careFlags(
    todaySessions: List<KinCareSession>,
    kinById: Map<String, Kin>,
    todayIso: String,
    zone: TimeZone = businessTimeZone(),
): List<CareFlag> {
    val today = todayIso.take(10)
    val seen = mutableSetOf<Pair<String, String>>()
    val out = mutableListOf<CareFlag>()
    todaySessions.asSequence()
        .filter { !it.isCancelled() }
        .filter { businessDayOf(it.startTime, zone) == today }
        .forEach { s ->
            val kinIds = s.kinIds.ifEmpty { listOfNotNull(s.kinId.takeIf { id -> id.isNotBlank() }) }
            val household = s.kinfolkName.ifBlank { "Kinfolk" }
            kinIds.forEach { kinId ->
                val kin = kinById[kinId] ?: return@forEach
                val kinName = kin.name.ifBlank { "This Kin" }
                // #2538: [kinById] is keyed by card ids too; dedupe by the record.
                val recordId = kin._id.ifBlank { kinId }
                fun emit(kind: String, text: String) {
                    if (text.isNotBlank() && seen.add(recordId to kind)) {
                        out.add(CareFlag(kinName = kinName, household = household, kind = kind, text = text))
                    }
                }
                if (kin.reactive) emit("reactive", "Reactive, handle with care")
                emit("medication", kin.medicationHealthNotes.trim())
                emit("feeding", kin.feedingBrand.trim())
            }
        }
    return out.sortedBy { CARE_FLAG_RANK[it.kind] ?: Int.MAX_VALUE }
}

// ── AO-39 expiration countdown ────────────────────────────────────────────────

/** One row in the Expiration Countdown widget (AO-39). */
data class ExpRow(
    val label: String,
    val dateIso: String,
    val daysUntil: Int,
    val kind: String,
    // #2285: the stored row's id, so the card's Edit can open it.
    val id: String = "",
)

/**
 * Upcoming expirations within [withinDays] (AO-39). Keeps entries whose date is
 * today or later AND no more than [withinDays] out, sorted by date ascending, with
 * a days-until countdown. Undated / unparseable rows are dropped (never faked to
 * "0 days"). Mirrors the React upcomingExpirations (lib/dashboardInsights.ts).
 */
fun upcomingExpirations(
    items: List<ExpirationItem>,
    todayIso: String,
    withinDays: Int = 60,
): List<ExpRow> {
    val today = parseDay(todayIso) ?: return emptyList()
    val limit = today.plus(withinDays, DateTimeUnit.DAY)
    return items
        .mapNotNull { item ->
            val d = parseDay(item.dateIso) ?: return@mapNotNull null
            if (d < today || d > limit) return@mapNotNull null
            ExpRow(
                label = item.label,
                dateIso = item.dateIso.take(10),
                daysUntil = (d.toEpochDays() - today.toEpochDays()).toInt(),
                kind = item.kind,
                id = item._id,
            )
        }
        .sortedBy { it.dateIso }
}

/**
 * #2285: every stored expiration for the card's "Show all" list, lapsed and
 * far-off ones included; [ExpRow.daysUntil] is negative once lapsed. Rows whose
 * date does not parse come last with daysUntil Int.MIN_VALUE. Mirrors web allExpirations.
 */
fun allExpirations(items: List<ExpirationItem>, todayIso: String): List<ExpRow> {
    val today = parseDay(todayIso)
    val rows = items.map { item ->
        val d = parseDay(item.dateIso)
        val days = if (d == null || today == null) Int.MIN_VALUE else (d.toEpochDays() - today.toEpochDays()).toInt()
        ExpRow(item.label, if (d == null) item.dateIso else item.dateIso.take(10), days, item.kind, item._id)
    }
    return rows.filter { it.daysUntil != Int.MIN_VALUE }.sortedBy { it.dateIso } +
        rows.filter { it.daysUntil == Int.MIN_VALUE }
}

/** #2285: the stored expiration kinds, in the order the form offers them. Mirrors web EXPIRATION_KINDS. */
val EXPIRATION_KINDS: List<String> = listOf("gateCode", "vetRecord", "card", "license", "other")

/** #2288 / #2285: the words a stored kind reads as, never the stored key. Mirrors web expirationKindLabel. */
fun expirationKindLabel(kind: String): String = when (kind) {
    "gateCode" -> "Gate code"
    "vetRecord" -> "Vet record"
    "card" -> "Card"
    "license" -> "License"
    else -> "Other"
}

/** #2285: a whole count the server accepts (0 to 1,000,000, digits only), or null. Mirrors web. */
fun supplyCountOrNull(raw: String): Int? {
    val t = raw.trim()
    if (!Regex("^\\d{1,7}$").matches(t)) return null
    return t.toInt().takeIf { it <= 1_000_000 }
}

/** One choice in the expiration form's household picker; id "" is "No household". */
data class HouseholdChoice(val id: String, val label: String)

/**
 * #2285: the households the expiration form offers. Archived households are not
 * offered, but the one the row already belongs to always stays, named when the
 * list has it, so an edit never drops it silently. Sorted by surname. Mirrors web
 * ExpirationDialog and Android householdChoices.
 */
fun householdChoices(households: List<Kinfolk>?, loadFailed: Boolean, storedId: String): List<HouseholdChoice> {
    val none = HouseholdChoice("", "No household")
    if (households == null) {
        return if (storedId.isBlank()) listOf(none)
        else listOf(none, HouseholdChoice(storedId, if (loadFailed) "Current household" else "Loading households…"))
    }
    val shown = households.filter { it.status != "archived" || it._id == storedId }
        .sortedWith(compareBy({ it.lastName.lowercase() }, { it.firstName.lowercase() }, { it._id }))
        .map { HouseholdChoice(it._id, "${it.firstName} ${it.lastName}".trim().ifBlank { "Unnamed Kinfolk" }) }
    val missing = storedId.isNotBlank() && shown.none { it.id == storedId }
    return listOf(none) + (if (missing) listOf(HouseholdChoice(storedId, "A household no longer listed")) else emptyList()) + shown
}

// ── AO-40 expense quick-log ───────────────────────────────────────────────────

/**
 * The most recent expenses for the AO-40 widget, newest first by occurredAt (ISO
 * string compare), capped at [limit]. The week/month totals are server-provided.
 * Mirrors the React recentExpenses.
 */
fun recentExpenses(list: List<ExpenseItem>, limit: Int = 5): List<ExpenseItem> =
    list.sortedByDescending { it.occurredAt }.take(limit.coerceAtLeast(0))

/**
 * Whole-cents money as "$12.34" (AO-40). Negative amounts keep the sign in front
 * of the dollar sign ("-$1.50"). Mirrors the React formatCents.
 */
fun formatCents(cents: Int): String = com.tribetails.auntieos.web.util.formatUsdCents(cents.toLong())

// ── AO-41 supplies tracker ────────────────────────────────────────────────────

/**
 * Supplies at or below their reorder threshold (onHand <= par), most depleted
 * first (by onHand - par ascending, so the deepest shortfall tops the list).
 * Mirrors the React lowSupplies.
 */
fun lowSupplies(list: List<SupplyItem>): List<SupplyItem> =
    list.filter { it.onHand <= it.par }.sortedBy { it.onHand - it.par }

// ── AO-35 route optimizer (formatting helpers; server does the optimize) ───────

/** Trip distance as "12.3 mi" (AO-35). Mirrors the React formatMiles. */
fun formatMiles(miles: Double): String {
    val rounded = kotlin.math.round(miles * 10) / 10
    return "$rounded mi"
}

/** Trip duration as "1h 05m" (or "45m" under an hour) (AO-35). Mirrors formatDuration. */
fun formatDuration(minutes: Int): String {
    val safe = minutes.coerceAtLeast(0)
    val h = safe / 60
    val m = safe % 60
    return if (h > 0) "${h}h ${m.toString().padStart(2, '0')}m" else "${m}m"
}

// ── W13 holiday runway ────────────────────────────────────────────────────────

data class PetCareHoliday(val name: String, val date: LocalDate)

private fun nthWeekday(year: Int, month: Int, isoWeekday: Int, n: Int): LocalDate {
    val first = LocalDate(year, month, 1)
    val offset = (isoWeekday - first.dayOfWeek.isoDayNumber + 7) % 7
    return first.plus(offset + 7 * (n - 1), DateTimeUnit.DAY)
}

private fun lastWeekday(year: Int, month: Int, lastDay: Int, isoWeekday: Int): LocalDate {
    val last = LocalDate(year, month, lastDay)
    return last.plus(-((last.dayOfWeek.isoDayNumber - isoWeekday + 7) % 7), DateTimeUnit.DAY)
}

/**
 * The standard US high-demand pet-care holidays for [year], dates computed
 * (not looked up): Memorial Day (last Monday of May), July 4th, Labor Day
 * (first Monday of September), Thanksgiving (fourth Thursday of November),
 * Christmas, New Year's Day. Sorted by date within the year.
 */
fun usPetCareHolidays(year: Int): List<PetCareHoliday> = listOf(
    PetCareHoliday("New Year's Day", LocalDate(year, 1, 1)),
    PetCareHoliday("Memorial Day", lastWeekday(year, 5, 31, isoWeekday = 1)),
    PetCareHoliday("July 4th", LocalDate(year, 7, 4)),
    PetCareHoliday("Labor Day", nthWeekday(year, 9, isoWeekday = 1, n = 1)),
    PetCareHoliday("Thanksgiving", nthWeekday(year, 11, isoWeekday = 4, n = 4)),
    PetCareHoliday("Christmas", LocalDate(year, 12, 25)),
)

data class HolidayRunway(
    val name: String,
    val dateIso: String,
    val daysUntil: Int,
    val bookedVisits: Int,
)

/**
 * The next [count] upcoming pet-care holidays (today counts as upcoming, and
 * the list rolls into next year), each with a days-until countdown and the
 * non-cancelled visits already booked inside the holiday window (+-2 days).
 */
fun holidayRunway(
    sessions: List<KinCareSession>,
    todayIso: String,
    count: Int = 3,
    zone: TimeZone = businessTimeZone(),
): List<HolidayRunway> {
    val today = parseDay(todayIso) ?: return emptyList()
    return (usPetCareHolidays(today.year) + usPetCareHolidays(today.year + 1))
        .filter { it.date >= today }
        .sortedBy { it.date }
        .take(count)
        .map { h ->
            val windowStart = h.date.plus(-2, DateTimeUnit.DAY)
            val windowEnd = h.date.plus(2, DateTimeUnit.DAY)
            val booked = sessions.count { s ->
                if (s.isCancelled()) return@count false
                val d = visitDay(s.startTime, zone) ?: return@count false
                d in windowStart..windowEnd
            }
            HolidayRunway(
                name = h.name,
                dateIso = h.date.toString(),
                daysUntil = (h.date.toEpochDays() - today.toEpochDays()).toInt(),
                bookedVisits = booked,
            )
        }
}

/**
 * Whether a `generated_drafts` doc is waiting on a decision: generated, pending
 * or blank. The same three statuses the KinTales list files as DRAFT on the
 * web admin (`draftStatusAsKinTaleStatus`), so Home's "KinTales to review"
 * count and the list it summarises agree (#1601). Approved, and anything
 * unrecognised, are not waiting.
 */
fun isDraftAwaitingReview(status: String): Boolean =
    when (status.trim().lowercase()) {
        "generated", "pending", "" -> true
        else -> false
    }
/**
 * The Today's Pack overdue line (#1590): "6 overdue visits to close out in
 * Auntie Time". Null when nothing is overdue, so the card says nothing rather
 * than "0 overdue". Same words as the web admin and the phone.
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
