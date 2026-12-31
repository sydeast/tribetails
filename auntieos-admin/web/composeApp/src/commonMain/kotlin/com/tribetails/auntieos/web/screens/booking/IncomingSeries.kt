package com.tribetails.auntieos.web.screens.booking

import com.tribetails.auntieos.web.ui.AdminTime
import com.tribetails.auntieos.web.data.KinCareVisit
import com.tribetails.auntieos.web.data.ScheduleOverride
import com.tribetails.auntieos.web.data.overridableScheduleRefusal
import com.tribetails.auntieos.web.data.StaffMember
import kotlin.time.ExperimentalTime
import kotlin.time.Instant
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime

/**
 * Stage 3 / 16.5 (web): a group of incoming (requested) kinCares belonging to ONE
 * booking envelope (batchId). The admin approves/cancels the whole envelope via
 * manageBookingSeries (which flips every child + creates the linked sessions
 * server-side). A single-visit request is a series of one - the same path handles
 * N>=1. Mirrors the AuntieOS android IncomingSeries.
 */
data class BookingSeries(
    val batchId: String,
    val kinfolkId: String,
    val kinfolkName: String,
    val serviceType: String,
    val visits: List<KinCareVisit>,
) {
    val visitCount: Int get() = visits.size
    val isSeries: Boolean get() = visits.size > 1
    /** #2422: the Kin the request covers, from the first visit that names or counts them. */
    val kinNames: List<String> get() = visits.firstOrNull { k -> k.kinNames.any { it.isNotBlank() } }?.kinNames.orEmpty()
    val kinIds: List<String> get() = visits.firstOrNull { it.kinIds.isNotEmpty() }?.kinIds.orEmpty()
    /** #2946: the Overnights in the request that still need a start time. */
    val pendingNights: List<KinCareVisit> get() = visits.filter { it.startTimePending }
}
/** #2422: the request detail's "Kin" fact, counting a Kin with no name on file. */
fun BookingSeries.kinFact(): String = com.tribetails.auntieos.web.data.requestKinLine(kinIds, kinNames)

/** What a request card says when the household record did not read. */
const val HOUSEHOLD_NOT_ON_FILE: String = "Household name not on file"

private fun householdSuffix(name: String, preposition: String): String =
    name.trim().takeIf { it.isNotEmpty() }?.let { " $preposition $it" }.orEmpty()

/** #1577: WHO is asking, the card's title. Matches the web and Android queues. */
fun BookingSeries.householdLabel(): String = kinfolkName.trim().ifEmpty { HOUSEHOLD_NOT_ON_FILE }

/**
 * #1744: the request's service as the operator's KinCare name, never a stored
 * key. Blank stays blank, so each caller keeps its own stand-in.
 */
fun BookingSeries.serviceName(catalog: com.tribetails.auntieos.web.screens.ServiceCatalog): String =
    if (serviceType.isBlank()) "" else catalog.nameOf(serviceType)

/** What the request covers: its visit count and service. */
fun BookingSeries.subject(catalog: com.tribetails.auntieos.web.screens.ServiceCatalog = com.tribetails.auntieos.web.screens.ServiceCatalog()): String = buildString {
    append(if (visitCount == 1) "1 visit" else "$visitCount visits")
    if (isSeries) append(" · recurring series")
    if (serviceType.isNotBlank()) append(" · ${serviceName(catalog)}")
}

/** #1577: the confirm step for Approve, titled with the household. */
fun BookingSeries.approveConfirmTitle(): String = "Book this request${householdSuffix(kinfolkName, "for")}"

/** #1577: the confirm step for Cancel (turning the request down), titled with the household. */
fun BookingSeries.declineConfirmTitle(): String = "Turn down this request${householdSuffix(kinfolkName, "from")}"

/** #1577: the detail sheet's title. */
fun BookingSeries.detailTitle(): String = "New request${householdSuffix(kinfolkName, "from")}"

/**
 * One line per visit in the request, on the business clock, the auntieOS way
 * (ruling 2026-11-12): "Jun 3, 2026 09:00", month as a word, 24-hour clock.
 * #2545: no weekday in front, so a new request reads the same as the move and
 * cancellation cards beside it (`askTimeLabel`) and as admin web's rows. A
 * start that is not an instant is shown as it came, and a blank one says so
 * rather than inventing a time. A night waiting for its start time is named by
 * its date (#2946). With [nowMs], a visit that can no longer be booked says so
 * (#2907).
 */
fun BookingSeries.visitLines(zone: TimeZone, nowMs: Long? = null): List<String> = visits.map { v ->
    val line = visitLine(v, zone)
    val gone = nowMs != null && copy(visits = listOf(v)).passedCount(nowMs, zone).passed > 0
    if (gone) "$line \u00b7 Passed" else line
}

@OptIn(ExperimentalTime::class)
private fun visitLine(v: KinCareVisit, zone: TimeZone): String {
    val raw = v.startTime.trim()
    if (raw.isEmpty()) {
        val night = nightOf(v) ?: return "Time not on file"
        return "Night of $night, start time not set"
    }
    val instant = runCatching { Instant.parse(raw) }.getOrNull() ?: return raw
    return AdminTime.dateTime(instant.toLocalDateTime(zone))
}

/** The date of a night with no start time, "Oct 9, 2026", or null when the visit names none. */
private fun nightOf(v: KinCareVisit): String? =
    v.requestedDate?.trim()?.takeIf { it.isNotEmpty() && v.startTime.isBlank() }?.let { AdminTime.dayKeyLabel(it) }

/**
 * When the request is for, in one line: its visit, or its first and last. A
 * night at either end is its date alone, so the line reads as a range.
 */
fun BookingSeries.whenLine(zone: TimeZone): String? = when (visits.size) {
    0 -> null
    1 -> visitLine(visits.first(), zone)
    else -> listOf(visits.first(), visits.last()).joinToString(" to ") { nightOf(it) ?: visitLine(it, zone) }
}

/** What a night's start time field is for, "Overnight on Oct 9, 2026". Admin web's `nightFieldName`. */
fun BookingSeries.nightName(
    night: KinCareVisit,
    catalog: com.tribetails.auntieos.web.screens.ServiceCatalog,
): String {
    val kinCare = night.serviceType.ifBlank { serviceType }.let { if (it.isBlank()) "KinCare" else catalog.nameOf(it) }
    return nightOf(night)?.let { "$kinCare on $it" } ?: kinCare
}

private val CLOCK_24H = Regex("""^([01]?\d|2[0-3]):([0-5]\d)$""")

/**
 * The start times to send: each pending night's [typed] clock on its own date,
 * on the business's clock in [zone], as epoch ms by visit id. Null when one
 * cannot be read.
 */
fun BookingSeries.startTimesMs(typed: Map<String, String>, zone: TimeZone): Map<String, Long>? {
    val out = LinkedHashMap<String, Long>()
    for (night in pendingNights) {
        val clock = CLOCK_24H.matchEntire(typed[night._id].orEmpty().trim()) ?: return null
        val date = runCatching { LocalDate.parse(night.requestedDate.orEmpty().trim()) }.getOrNull() ?: return null
        val (hour, minute) = clock.destructured
        out[night._id] = NewBookingMath.localMs(date, hour.toInt(), minute.toInt(), zone)
    }
    return out
}

/** Admin web's two sentences for a start time that cannot be sent. */
const val START_TIME_UNREADABLE = "One of those start times could not be read. Set it again."
const val START_TIME_PASSED = "That start time has already passed. Pick a time still ahead."

/** The server's refusal of an approval with nights in it, shown in the step so the times can be changed. */
data class SeriesRefusal(val message: String, val code: String? = null) {
    /** The clash the operator may approve over, or null. Never one already [granted]. */
    fun retry(granted: Set<ScheduleOverride>): ScheduleOverride? =
        overridableScheduleRefusal(code)?.takeIf { it !in granted }
}

/** A visit's place in time: its start, or its night while it waits for one. */
private val KinCareVisit.sortKey: String get() = startTime.ifBlank { requestedDate.orEmpty() }

/**
 * Groups incoming KinCareVisits into per-envelope series, earliest-visit first.
 * Pure; unit-tested. batchId/kinfolkId come from KinCareVisit.pathParts
 * (families/{kinfolkId}/bookings/{batchId}/...). The child docs carry no
 * kinfolkName, so [resolveName] fills it from the directory (by kinfolkId); falls
 * back to the raw name then blank.
 */
fun groupIncomingBySeries(
    incoming: List<KinCareVisit>,
    resolveName: (kinfolkId: String) -> String? = { null },
): List<BookingSeries> =
    incoming
        .mapNotNull { v ->
            val (fid, batchId, _) = v.pathParts
            if (fid.isBlank() || batchId.isBlank()) null else Triple(fid, batchId, v)
        }
        // Composite (kinfolkId, batchId) key: a batchId is only unique WITHIN a
        // kinfolk, so grouping by batchId alone could merge two kinfolk's visits
        // into one series and approve them under a single kinfolkId. Never that.
        .groupBy { it.first to it.second }
        .map { (key, rows) ->
            val (kinfolkId, batchId) = key
            val sorted = rows.map { it.third }.sortedBy { it.sortKey }
            val head = sorted.first()
            BookingSeries(
                batchId = batchId,
                kinfolkId = kinfolkId,
                kinfolkName = head.kinfolkName.ifBlank { resolveName(kinfolkId).orEmpty() },
                serviceType = head.serviceType,
                visits = sorted,
            )
        }
        .sortedBy { it.visits.firstOrNull()?.sortKey ?: "" }

/** #1870: who the request's visits are assigned to, from the first visit that carries one. Blank when nobody. */
val BookingSeries.assignedAuntieUid: String
    get() = visits.firstOrNull { !it.assignedAuntieUid.isNullOrBlank() }?.assignedAuntieUid.orEmpty()
/**
 * #1870: the Book it confirm says who the visits go to. A request is assigned
 * when the household makes it, so booking it confirms that assignment. The
 * name stored with it, else the roster's word for that person; null while a
 * nameless assignee waits on the roster. Never a sign-in email. The web twin
 * is `acceptAssigneeLine` in VisitRequestsSection.tsx.
 */
fun BookingSeries.acceptAssigneeLine(roster: List<StaffMember>?): String? {
    val uid = assignedAuntieUid
    if (uid.isBlank()) return "No Auntie is assigned yet. Choose one on the visit once it is booked."
    val stored = visits.firstOrNull { it.assignedAuntieUid == uid }?.auntieDisplayName?.trim().orEmpty()
    if (stored.isNotEmpty() && '@' !in stored) return "Assigned to $stored."
    if (roster == null) return null
    val member = roster.firstOrNull { it.uid == uid }
    member?.name?.let { return "Assigned to $it." }
    return when (member?.role) {
        "owner" -> "Assigned to the Office."
        "auntie" -> "Assigned to an Auntie."
        else -> "Assigned to a staff member."
    }
}

/**
 * #1875: what answering the request will do, said with its day and time, so the
 * confirm step names the household (its title) and the date before anything is
 * sent. Who will be told is the line under it ([WhoWillBeTold], #2919). Same
 * sentences as the web's request dialog.
 */
fun BookingSeries.decisionLine(decline: Boolean, zone: TimeZone): String {
    val line = whenLine(zone)
    val whenText = when {
        line == null -> "This request"
        // The step is where the night's time is set, so it is named bare.
        visitCount == 1 -> nightOf(visits.first())?.let { "The night of $it" } ?: line
        else -> "The $visitCount visits from $line"
    }
    return if (decline) "$whenText will not be booked."
    else "$whenText will go on the schedule and on the household's portal."
}
