package com.tribetails.auntieos.ui.admin.scheduling

import com.tribetails.auntieos.data.contracts.CancelRequestDto
import com.tribetails.auntieos.data.contracts.RescheduleRequestDto
import com.tribetails.auntieos.ui.admin.ServiceCatalog

/**
 * The two asks a household can have waiting on a visit, in ONE queue: a
 * proposed new time (#399 item 2) and a cancellation (#438).
 *
 * One queue rather than two panels because it is one job for an operator --
 * somebody asked for something and is waiting on an answer -- and because the
 * React admin renders exactly this merged list above its Bookings table. Two
 * competing panels on the schedule screen would make the older, worse gap (the
 * cancellation ask, unread since 2026-07-02) look like a second-class feature
 * bolted on beside the newer one.
 *
 * Pure and unit-tested; the screen and the view model are shells around it.
 */
sealed interface VisitRequestRow {
    val kinfolkId: String
    val batchId: String
    val visitId: String

    /** What the row is about, for the title line. */
    val title: String

    /** #1744: the visit's own title and stored service, for [titleIn]. */
    val storedTitle: String?
    val storedServiceType: String?
    /**
     * #1577: the household asking, from `families/{kinfolkId}.displayName`.
     * Null when the server could not read the household record.
     */
    val householdName: String?

    /** The kin this visit is for, already joined for display. Blank when unknown. */
    val kinNames: String
    /** #2422: the visit's Kin names and ids as stored, for the detail's counted "Kin" fact. */
    val kinNameList: List<String>
    val kinIds: List<String>

    /** Why the household asked, or null when they gave no reason. */
    val reason: String?

    /** When they asked, epoch millis, or null when the record carries no stamp. */
    val requestedAtMs: Long?

    data class Reschedule(val dto: RescheduleRequestDto) : VisitRequestRow {
        override val kinfolkId: String get() = dto.kinfolkId
        override val batchId: String get() = dto.batchId
        override val visitId: String get() = dto.visitId
        override val title: String get() = dto.title ?: dto.serviceType ?: "Visit"
        override val storedTitle: String? get() = dto.title
        override val storedServiceType: String? get() = dto.serviceType
        override val householdName: String? get() = dto.kinfolkName
        override val kinNames: String get() = dto.kinNames.joinToString(", ")
        override val kinNameList: List<String> get() = dto.kinNames
        override val kinIds: List<String> get() = dto.kinIds
        override val reason: String? get() = dto.reason
        override val requestedAtMs: Long? get() = dto.requestedAtMs
    }

    data class Cancel(val dto: CancelRequestDto) : VisitRequestRow {
        override val kinfolkId: String get() = dto.kinfolkId
        override val batchId: String get() = dto.batchId
        override val visitId: String get() = dto.visitId
        override val title: String get() = dto.title ?: dto.serviceType ?: "Visit"
        override val storedTitle: String? get() = dto.title
        override val storedServiceType: String? get() = dto.serviceType
        override val householdName: String? get() = dto.kinfolkName
        override val kinNames: String get() = dto.kinNames.joinToString(", ")
        override val kinNameList: List<String> get() = dto.kinNames
        override val kinIds: List<String> get() = dto.kinIds
        override val reason: String? get() = dto.reason
        override val requestedAtMs: Long? get() = dto.requestedAtMs
    }
}

/**
 * #1744: the row's title with its service named off the catalog. The visit's
 * own title wins; with none, the stored service reads as the KinCare's name,
 * never a key like `visit_60`.
 */
fun VisitRequestRow.titleIn(catalog: ServiceCatalog): String =
    storedTitle ?: storedServiceType?.takeIf { it.isNotBlank() }?.let { catalog.nameOf(it) } ?: "Visit"

/**
 * The row's stable identity.
 *
 * Keyed on the KIND as well as the path, because a visit id is only unique
 * inside its household AND one visit can carry both asks at once: a household
 * that proposed a new time and then decided to cancel outright. Keying on the
 * path alone would collapse those two into one row and resolve the wrong one.
 */
val VisitRequestRow.key: String
    get() {
        val kind = if (this is VisitRequestRow.Cancel) "cancel" else "reschedule"
        return "$kind/$kinfolkId/$batchId/$visitId"
    }

/**
 * Merges the two queues, oldest first: the household that has been waiting
 * longest is the one to answer.
 *
 * A row with no `requestedAtMs` sorts LAST rather than to 1970. An unknown wait
 * is not a long one, and floating it to the top would push down a household
 * that really has been waiting since July.
 */
fun mergeVisitRequests(
    reschedule: List<RescheduleRequestDto>,
    cancel: List<CancelRequestDto>,
): List<VisitRequestRow> =
    (reschedule.map { VisitRequestRow.Reschedule(it) } + cancel.map { VisitRequestRow.Cancel(it) })
        .sortedBy { it.requestedAtMs ?: Long.MAX_VALUE }

/** The chip on the row: which ask this is, read before anything else on it. */
fun VisitRequestRow.kindLabel(): String = when (this) {
    is VisitRequestRow.Cancel -> "Cancel"
    is VisitRequestRow.Reschedule -> "Reschedule"
}

/** What the operator is about to do, in the future tense, before they do it. */
fun VisitRequestRow.acceptLabel(): String = when (this) {
    is VisitRequestRow.Cancel -> "Cancel the visit"
    is VisitRequestRow.Reschedule -> "Move the visit"
}

/**
 * The label on the note field for a decline.
 *
 * #700: optional on every kind. The office does not owe the household a
 * reason; this is only the extra, custom text an operator can choose to add
 * on top of the decline the household already sees.
 */
fun VisitRequestRow.declineNoteLabel(): String = "Anything to add for the household (optional)"

/** What a request card says when the household record did not read. */
const val HOUSEHOLD_NOT_ON_FILE = "Household name not on file"
/** " for The Wrens" / " from The Wrens", or nothing when the name did not read. */
internal fun householdSuffix(name: String?, preposition: String): String =
    name?.trim()?.takeIf { it.isNotEmpty() }?.let { " $preposition $it" }.orEmpty()
/**
 * #1577: WHO is asking, the card's title. The web queue
 * (`VisitRequestsSection.tsx`) names its rows the same way.
 */
fun VisitRequestRow.householdLabel(): String =
    householdName?.trim()?.takeIf { it.isNotEmpty() } ?: HOUSEHOLD_NOT_ON_FILE
/** What the request is about: the visit's title, then the Kin it covers. */
fun VisitRequestRow.subject(catalog: ServiceCatalog = ServiceCatalog()): String =
    if (kinNames.isBlank()) titleIn(catalog) else "${titleIn(catalog)} · $kinNames"
/** #1577: the confirm step for Accept, titled with the household. */
fun VisitRequestRow.acceptConfirmTitle(): String = when (this) {
    is VisitRequestRow.Cancel -> "Cancel this visit${householdSuffix(householdName, "for")}"
    is VisitRequestRow.Reschedule -> "Move this visit${householdSuffix(householdName, "for")}"
}
/** #1577: the decline step, titled with the household. */
fun VisitRequestRow.declineConfirmTitle(): String = when (this) {
    is VisitRequestRow.Cancel -> "Keep this visit${householdSuffix(householdName, "for")}"
    is VisitRequestRow.Reschedule -> "Decline this new time${householdSuffix(householdName, "from")}"
}
