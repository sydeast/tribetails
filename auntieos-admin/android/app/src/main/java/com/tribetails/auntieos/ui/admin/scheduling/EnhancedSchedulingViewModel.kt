package com.tribetails.auntieos.ui.admin.scheduling

import com.tribetails.auntieos.ui.admin.auditHousehold
import com.tribetails.auntieos.ui.admin.householdPossessive
import com.tribetails.auntieos.domain.HouseholdNoticeKeys
import com.tribetails.auntieos.domain.HouseholdNoticePreview
import com.tribetails.auntieos.domain.householdNoticeResultLine
import com.tribetails.auntieos.domain.bulkNoticeConfirmLines
import com.tribetails.auntieos.domain.bulkNoticeResultLines
import com.tribetails.auntieos.domain.withHouseholdLine
import com.tribetails.auntieos.domain.APPROVE_IN_PAST_CODE
import com.tribetails.auntieos.domain.PICKED_START_PASSED
import com.tribetails.auntieos.domain.RESCHEDULE_IN_PAST_CODE
import com.tribetails.auntieos.domain.refusedPastAdvice
import com.tribetails.auntieos.data.contracts.HouseholdNoticeDto
import com.tribetails.auntieos.ui.admin.settingsSaveFailureText
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.data.admin.Event
import com.tribetails.auntieos.data.admin.EventType
import com.tribetails.auntieos.data.model.*
import com.tribetails.auntieos.data.contracts.CreateMultiDateBookingRequestArgsBilling
import com.tribetails.auntieos.data.contracts.CreateMultiDateBookingRequestArgsCommunication
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.BOOKING_BUSY_CONFLICT_CODE
import com.tribetails.auntieos.data.repository.BookingRequestRefusedException
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.ManageSeriesResult
import com.tribetails.auntieos.data.repository.mintBookingIdempotencyKey
import com.tribetails.auntieos.data.repository.BookingRepository
import com.tribetails.auntieos.data.repository.GoogleCalendarPushSkip
import com.tribetails.auntieos.data.repository.GoogleCalendarSummary
import com.tribetails.auntieos.data.repository.ScheduleOverrideKind
import com.tribetails.auntieos.data.repository.ServiceRepository
import com.tribetails.auntieos.data.repository.VISIT_OVERLAP_CONFLICT_CODE
import com.tribetails.auntieos.data.repository.overridableScheduleRefusal
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import com.tribetails.auntieos.util.runCatchingCancellable
import com.tribetails.auntieos.util.rethrowIfCancellation

/** #2027: a drag waiting on "Move visit" or "Keep it where it was". */
data class PendingMove(val booking: EnhancedBooking, val startIso: String, val endIso: String)

data class SchedulingState(
    val bookings: List<EnhancedBooking> = emptyList(),
    val timeSlots: List<BookingTimeSlot> = emptyList(),
    // Live booking_time_slots stream error (Google-busy import + any block window).
    // Surfaced as a fail-loud banner; the grid never silently shows an empty day
    // when the stream is actually erroring. Mirrors web's "Couldn't load busy blocks".
    val busyError: String? = null,
    val baseServices: List<BaseService> = emptyList(),
    val supplementalServices: List<SupplementalService> = emptyList(),
    val allKinfolk: List<Kinfolk> = emptyList(),
    val businessHours: List<BusinessHours> = emptyList(),
    // #1158: the business's today (America/Chicago until settings load), never the phone's.
    val selectedDate: LocalDate = businessToday(businessZone(null)),
    val viewMode: CalendarViewMode = CalendarViewMode.WEEK,
    val bookingMode: BookingMode = BookingMode.SPECIFIC_TIME,
    val conflictingBookings: List<EnhancedBooking> = emptyList(),
    val isLoading: Boolean = false,
    val errorMessage: String? = null,
    val selectedBooking: EnhancedBooking? = null,
    val showAddBookingDialog: Boolean = false,
    // AO-25: admin multi-date / recurring booking REQUEST (envelope model). Distinct
    // from showAddBookingDialog (the direct enhanced_bookings form): a request enters
    // the Incoming-requests queue for approval. Success reuses [seriesActionMessage].
    val showNewRequestDialog: Boolean = false,
    val newRequestInFlight: Boolean = false,
    val newRequestError: String? = null,
    // D1: true only when [newRequestError] came back as a GOOGLE_BUSY_IMPORT
    // clash, the ONE refusal `overrideBusyConflict` lets an operator knowingly
    // go past. The wizard turns this into a "Create anyway" retry. A company
    // holiday sets newRequestError but never this: `guardCompanyHolidayConflict`
    // has no override parameter, so offering a retry would be offering a button
    // that cannot work.
    val newRequestBusyOverridable: Boolean = false,
    // D1: kin on the household picked at wizard step 1, for the kinIds chips.
    // Loaded on demand rather than in init{}, so opening the Schedule screen does
    // not read a kin roster for a wizard nobody opened.
    val newRequestKin: List<com.tribetails.auntieos.domain.RosterKin> = emptyList(),
    // #1822: the "Visits: choose Kin" flag, as the server answered it with the roster. Off by default.
    val newRequestChooseKin: Boolean = false,
    val newRequestKinLoading: Boolean = false,
    // Fail-loud, never silent: an unreadable roster says so, because "this
    // household has no kin" and "the kin could not be read" must not look the
    // same to the operator.
    val newRequestKinError: String? = null,
    val showConflictDialog: Boolean = false,
    val dragState: DragState? = null,
    // #1838: Cancel on a scheduled visit asks first, with the server's line
    // about who the household notice reaches.
    val pendingCancel: EnhancedBooking? = null,
    val cancelPreview: HouseholdNoticePreview = HouseholdNoticePreview.Checking,
    // #2027: a drag asks first ("Move this visit?") with who will be told, and
    // the Reschedule form carries the same line for the visit it would move.
    val pendingMove: PendingMove? = null,
    val movePreview: HouseholdNoticePreview = HouseholdNoticePreview.Checking,
    val selectedMovePreview: HouseholdNoticePreview = HouseholdNoticePreview.Checking,
    // #1841: New Booking with "Confirm immediately" asks the server what the
    // household's confirmation would reach, for the household picked.
    val newVisitPreview: HouseholdNoticePreview = HouseholdNoticePreview.Checking,
    // #1816/#2185: an Auntie's lines never send her to Settings.
    val auntieSignedIn: Boolean = false,
    val availabilityResult: BookingAvailabilityResult? = null,
    // Phase 14: admin-authored BOOKING form_schemas (appliesTo == BOOKING), rendered
    // in the new-booking dialog; answers persist into EnhancedBooking.formValues.
    val bookingFormSchemas: List<FormSchema> = emptyList(),
    val bookingSchemaError: String? = null,
    // Slice 8: result of the last server-side Google Calendar busy import. On
    // success [calendarSyncMessage] reads "Imported N busy blocks"; on failure
    // [errorMessage] carries the raw server message (which names the sync SA).
    val calendarSyncMessage: String? = null,
    // The last-run receipt the callable stamps on business_settings, re-read
    // after every sync attempt and on load. Server-written, so this survives the
    // screen: without it a sync that failed yesterday and one that never ran
    // look identical, and the operator finds out by pressing the button again.
    val calendarSyncRun: CalendarSyncRun? = null,
    // Front-facing Google Calendar id setup. Round-trips to business_settings via
    // AuntieRepository. [businessSettings] is the persisted source of truth;
    // [calendarSyncIdSaved] is a transient confirmation after a successful save.
    val businessSettings: BusinessSettings = BusinessSettings(),
    val calendarSyncIdSaved: Boolean = false,
    // Stage 2 tail: bulk booking-transition result message (e.g. "Approved 3, 1 failed").
    // Surfaced as a fail-loud banner/toast; null when no batch has run.
    val bulkBookingMessage: String? = null,
    val bulkBookingInFlight: Boolean = false,
    // #2283: a bulk Cancel asks first, naming who each household will be told
    // by. Empty when no bulk Cancel is waiting on a yes.
    val pendingBulkCancelIds: List<String> = emptyList(),
    val bulkCancelNoticeLines: List<String> = emptyList(),
    // #2283: the bulk Reschedule sheet's line about who each household will be told by.
    val bulkRescheduleNoticeLines: List<String> = emptyList(),
    // #397 M16: the bulk RESCHEDULE sheet. Its own state rather than a fourth
    // arm of the batch above, because it is not a transition and not one press:
    // it is a review sheet with a field per visit, and it reports per visit.
    val bulkRescheduleOpen: Boolean = false,
    // One row per selected visit that can be moved, prefilled with the window it
    // holds now.
    val bulkRescheduleTargets: List<BulkRescheduleTarget> = emptyList(),
    // Selected rows the sheet does NOT offer a field, each with the reason. Shown
    // in the sheet before anything is written, so a selected booking is never
    // simply missing from it.
    val bulkRescheduleSkipped: List<BulkRescheduleRow> = emptyList(),
    val bulkRescheduleInFlight: Boolean = false,
    // Empty while the sheet is still a review; one row per selected visit once
    // it has run. Never a single count: a partial run has to name which
    // households did not move.
    val bulkRescheduleResults: List<BulkRescheduleRow> = emptyList(),
    // Stage 3 / 16.5: incoming MyTribe booking requests grouped into envelopes
    // (one row per batchId). Approve/cancel the whole series via manageBookingSeries.
    val incomingSeries: List<IncomingSeries> = emptyList(),
    val incomingError: String? = null,
    /**
     * #2069: true while [incomingSeries] is the live stream's latest good read,
     * false before its first answer and after it fails. [incomingError] cannot
     * say this: a refused approval writes it too. The Notifications screen
     * offers Approve / Deny on a request only while this is true and the
     * request is in [incomingSeries].
     */
    val incomingLive: Boolean = false,
    /**
     * #2028: the request a notification's Open asked this screen to show, as
     * [incomingRequestKey]. Its card opens its detail sheet on arrival and then
     * clears this.
     */
    val focusedRequestKey: String? = null,
    /**
     * #2367: the household and booking behind [focusedRequestKey], held apart
     * so neither is ever read back out of the joined key. Both shape-checked.
     */
    val focusedKinfolkId: String? = null,
    val focusedBatchId: String? = null,
    /** #2367: the focused household's visits, read once the queue has loaded without the request. */
    val focusedBookingLookup: FocusedBookingLookup? = null,
    val seriesActionBatchId: String? = null, // batchId currently being approved/cancelled
    val seriesActionMessage: String? = null,
    /**
     * #1098: the start time the operator has picked for each night awaiting
     * one, keyed by [seriesNightKey]. Approve stays off until every night in a
     * series has one ([seriesReadyToApprove]).
     */
    val seriesStartTimes: Map<String, LocalTime> = emptyMap(),
    /**
     * #1098: the override the last approval refusal offers ("Approve anyway"),
     * or null. Its own slot, not [scheduleWriteOverride], which belongs to
     * block and move writes.
     */
    val incomingOverride: ScheduleOverrideKind? = null,
    /**
     * #1100: the override the last refused ACCEPT of a reschedule ask offers
     * ("Accept anyway"), or null. Its own slot, so it cannot be mistaken for the
     * incoming-series approval's.
     */
    val visitRequestOverride: ScheduleOverrideKind? = null,
    // 1025: [approveBooking]/[cancelBooking] below (the single native
    // enhanced_bookings row, not a whole incoming series) used to report
    // nothing on success -- the row just moved sections on the next load,
    // same gap admin web's #1013/#1024 closed for kin/kinfolk. Same
    // banner-and-clear shape as [seriesActionMessage], since this screen
    // never navigates away either.
    val bookingActionMessage: String? = null,
    // #438 (+ #399 item 2): the household's OWN asks on visits that already
    // exist -- move this one, cancel that one -- merged into one queue and
    // ordered oldest first. Distinct from [incomingSeries] above, which is a
    // brand-new booking waiting on approval; these are changes to a booking the
    // office already agreed to.
    val visitRequests: List<VisitRequestRow> = emptyList(),
    // #698: true from init until `loadVisitRequests` settles, its own flag
    // rather than reusing [isLoading]. That flag only covers `loadInitialData`,
    // and `loadVisitRequests` runs as a separate fire-and-forget call in the
    // same `init`, so the panel used to pop in seconds after the rest of the
    // screen had already finished loading and shoved everything below it down.
    val visitRequestsLoading: Boolean = true,
    val visitRequestsError: String? = null,
    val visitRequestKey: String? = null, // row currently being accepted/declined
    val visitRequestMessage: String? = null,
    // Task 7.2: Google Calendar over OAuth, the editable half. A different
    // feature from calendarSyncRun above (that one is 7.1's free/busy read);
    // this one writes visits onto a calendar the operator connects to.
    val googleCalendar: GoogleCalendarUiState = GoogleCalendarUiState(),
    // #574/#575: the last SCHEDULE WRITE refusal -- block a window, unblock one,
    // move a visit -- carrying the server's own sentence, never a summary of it.
    // Its own field rather than [errorMessage] because these three are the only
    // errors on this screen an operator can act on, and the banner that shows
    // them is the one that may carry a retry button.
    val scheduleWriteError: String? = null,
    // Non-null ONLY when the refusal above is one the operator may knowingly go
    // past, and has not already tried to. A company closure and a Google
    // Calendar mirror both set [scheduleWriteError] and leave this null: their
    // guards have no override parameter at all, so a retry button would re-send
    // the identical request and fail identically. See `overridableScheduleRefusal`.
    val scheduleWriteOverride: ScheduleOverrideKind? = null,
    // The write currently in flight, so the same block/move cannot be fired twice.
    val scheduleWriteInFlight: Boolean = false,
) {
    /**
     * #2028 / #2367: what Bookings shows for the booking a notification's Open
     * named. A request the live queue still holds opens its card; one it does
     * not is looked up among the household's visits, which are highlighted, or
     * Bookings says the booking is no longer available. Waiting while the queue
     * is not live. See [focusedBookingStage].
     */
    val focusedBookingStage: FocusedBookingStage
        get() = focusedBookingStage(
            kinfolkId = focusedKinfolkId,
            batchId = focusedBatchId,
            incomingLive = incomingLive,
            queueKeys = incomingSeries.mapTo(HashSet()) { it.requestKey },
            lookup = focusedBookingLookup,
        )
}

/**
 * UI state for the Google Calendar OAuth connect/push card (Task 7.2). Kept as
 * its own nested state, not flattened onto [SchedulingState], because it is a
 * small state machine of its own (idle, connecting, polling, connected,
 * pushing, disconnecting) and flattening it would scatter that machine across
 * a dozen unrelated top-level fields.
 */
data class GoogleCalendarUiState(
    // Server-read projection, never carrying a refresh token; see
    // GoogleCalendarConnection in GoogleCalendarTargets.kt.
    val connection: GoogleCalendarConnection? = null,
    // Task 7.1's saved free/busy target, echoed by the server so the picker can
    // apply writeCalendarProblem locally without a second read.
    val freeBusyCalendarId: String = "",
    // The redirect URI the operator must register on the OAuth client. Seeded
    // with the known-deployed constant and overwritten with whatever the
    // server itself echoes, which is the value that actually governs.
    val redirectUri: String = GOOGLE_OAUTH_REDIRECT_URI,
    val calendars: List<GoogleCalendarSummary> = emptyList(),
    val loadingConnection: Boolean = false,
    val connecting: Boolean = false,
    // True while polling getGoogleCalendarConnection after the consent window
    // opened. The UI must render a distinct waiting state here, never claim
    // "connected" until a poll has actually observed it.
    val polling: Boolean = false,
    // The poll window ended with nothing connected. Distinct from a plain
    // error: this is what the card shows when Google never called back at all,
    // as opposed to calling back with a failure.
    val pollTimedOut: Boolean = false,
    // One-shot signal for the screen to open a browser tab. The ViewModel sets
    // it once per successful startGoogleCalendarConnect and the screen clears
    // it via consumeGoogleCalendarAuthUrl right after launching the Intent, so
    // a recomposition (rotation, a later state update) can never re-open the
    // same consent URL a second time.
    val pendingAuthUrl: String? = null,
    // True while listGoogleCalendars is in flight (issue #1661). Drives the
    // "Loading calendars…" label and disables Load calendars so a second tap
    // cannot start a second request.
    val loadingCalendars: Boolean = false,
    val savingTargets: Boolean = false,
    val pushing: Boolean = false,
    // Sessions the last push could not push, and why (no end time, etc).
    val pushSkipped: List<GoogleCalendarPushSkip> = emptyList(),
    // Issue #397, retrying ONE visit the automatic lifecycle sync could not
    // write. Separate from `pushing` so a retry cannot disable the bulk Push
    // button or vice versa: they are different recoveries for different
    // problems, and an operator may reasonably reach for either.
    val retryingVisitSync: Boolean = false,
    // The outcome of the last retry, in the server's words. Cleared when a new
    // retry starts, so a stale success cannot sit above a fresh failure.
    val visitSyncNote: String? = null,
    val disconnecting: Boolean = false,
    // Routed straight from the server's own message wherever one exists (a
    // thrown HttpsError's .message, or a stamped connectLastError/revokeError).
    // Never replaced with a friendly summary: on the not-configured path this
    // IS the setup instruction, naming the missing secret and the exact
    // firebase functions:secrets:set command.
    val error: String? = null,
)

/** Poll cadence for the Google Calendar OAuth connect flow: 3s x 40 = ~2 minutes. */
private const val GOOGLE_CALENDAR_POLL_INTERVAL_MS = 3_000L
private const val GOOGLE_CALENDAR_POLL_MAX_ATTEMPTS = 40

enum class CalendarViewMode(val displayName: String) {
    DAY("Day"),
    WEEK("Week"),
    MONTH("Month"),
    AGENDA("Agenda");
    companion object {
        /**
         * ISSUE #519: the typed view of `business_settings.defaultCalendarView`,
         * which had no editor and no consumer on any surface until this change.
         * Unknown or legacy strings fall back to MONTH, the same shipped default
         * every model states, rather than throwing on a hand-edited document.
         *
         * Lives here rather than as an accessor on `BusinessSettings` because
         * this enum is a UI concept: the data model must not import from `ui/`.
         */
        fun fromWire(wire: String): CalendarViewMode =
            entries.firstOrNull { it.name == wire.trim().uppercase() } ?: MONTH
    }
}

data class DragState(
    val draggedBooking: EnhancedBooking,
    val newStartTime: LocalDateTime,
    val newEndTime: LocalDateTime
)

/**
 * Build the (startIso, endIso) reschedule pair from a local date+time, preserving the
 * original visit duration (fallback 30m). Returns null on malformed input. Pure; tested.
 * Mirrors the web `buildRescheduleTimes`.
 */
internal fun buildRescheduleTimes(date: String, time: String, originalStart: String, originalEnd: String): Pair<String, String>? {
    if (date.length != 10 || time.length != 5) return null
    val fmt = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")
    val start = runCatching { LocalDateTime.parse("${date}T${time}:00") }.getOrNull() ?: return null
    // #2095: the length between the two stored moments, in either stored shape.
    // An instant used to fail the zone-less parse here and the visit was moved
    // as a 30-minute one.
    val zone = businessZone(null)
    val durMin = runCatching {
        val s = com.tribetails.auntieos.domain.storedBusinessInstant(originalStart, zone)!!
        val e = com.tribetails.auntieos.domain.storedBusinessInstant(originalEnd, zone)!!
        java.time.Duration.between(s, e).toMinutes().toInt()
    }.getOrNull()?.takeIf { it > 0 } ?: 30
    val end = start.plusMinutes(durMin.toLong())
    return start.format(fmt) to end.format(fmt)
}

// ── #397 M16: bulk reschedule, as a per-visit review sheet ───────────────────
//
// ONE NEW TIME PER VISIT, WHICH IS THE ENTIRE DESIGN. The bulk bar's other three
// buttons are one-press transitions and `batchUpdateBookings` applies them to a
// list of ids. A reschedule cannot work that way: five selected visits do not
// share a new window, and one delta across all of them would move a Tuesday
// morning and a Friday evening by the same two hours. So the press opens a sheet
// that lists every selected visit with its OWN date and time, prefilled with the
// window it holds now, and the confirm fires `rescheduleBooking` once per visit
// with that visit's own window. Same callable, same guards, same overrides as
// the single move next to it, because it IS the single move, run per row.

/** One selected booking as the sheet offers it: prefilled, and adjustable on its own. */
data class BulkRescheduleTarget(
    /** The `enhanced_bookings` id, which is what this screen selects by. */
    val bookingId: String,
    /** Household name for the sheet and the result. Never an id. */
    val name: String,
    /** `yyyy-MM-dd` prefill, blank when the stored start does not parse. */
    val date: String,
    /** `HH:mm` prefill, blank when the stored start does not parse. */
    val time: String,
    /** The window it holds now, so the row can say what is being moved. */
    val currentStart: String,
)

/** What the operator left in one row of the sheet. */
data class BulkRescheduleEntry(
    val bookingId: String,
    val date: String,
    val time: String,
)

/**
 * What became of one selected visit.
 *
 * SKIPPED AND REFUSED ARE DIFFERENT FACTS and are never folded together: a skip
 * was never attempted (wrong status, unchanged time, unreadable input), a
 * refusal was attempted and the server said no. Collapsing them would tell an
 * operator that a visit "failed" when nothing was ever sent for it.
 */
enum class BulkRescheduleStatus { MOVED, REFUSED, SKIPPED }

data class BulkRescheduleRow(
    val bookingId: String,
    val name: String,
    val status: BulkRescheduleStatus,
    val message: String,
    /**
     * Non-null ONLY when this refusal is one the operator may knowingly go past
     * and has not already tried to. A company closure never sets it: its guard
     * has no override parameter on the server, so the offer would be a button
     * that cannot work.
     */
    val override: ScheduleOverrideKind? = null,
)

/**
 * Whether a booking in this state has a visit on the books to move.
 *
 * ACCEPTED ONLY, and that matters here more than it does for the bar's other
 * three buttons: this screen's `selectableIds` deliberately includes DRAFT
 * bookings so they can be approved in bulk, and a DRAFT has no
 * `kin_care_sessions` row at all (approval is what creates one). Offering it a
 * date field would be offering a move with nothing to move. Pure; unit-tested.
 */
internal fun bulkRescheduleApplies(status: BookingStatus): Boolean = status == BookingStatus.ACCEPTED

/** Why a selected booking is not offered a new time, in the operator's words. */
internal fun bulkRescheduleSkipReason(status: BookingStatus): String = when (status) {
    BookingStatus.DRAFT ->
        "It is not approved yet, so it has no visit on the books to move. Confirm it first."
    BookingStatus.COMPLETED -> "It has already been completed."
    BookingStatus.REJECTED -> "It has already been cancelled."
    // Exhaustive over the enum, never an `else`: a status added to
    // BookingStatus must come back here and be given its own sentence rather
    // than inheriting a vague one.
    BookingStatus.ACCEPTED -> ""
}

/**
 * `yyyy-MM-dd` of a stored start on the business clock, or blank when it does
 * not parse. Pure. #2095: a start stored as a UTC instant used to prefill its
 * UTC day, and saving the form unchanged moved the visit; it is read in [zone].
 * A zone-less start is already business time and is kept.
 */
internal fun rescheduleDatePrefill(startDateTime: String, zone: java.time.ZoneId = businessZone(null)): String {
    com.tribetails.auntieos.domain.storedBusinessLocal(startDateTime, zone)?.let { return it.toLocalDate().toString() }
    return if (startDateTime.length >= 10 && runCatching { LocalDate.parse(startDateTime.take(10)) }.isSuccess) {
        startDateTime.take(10)
    } else {
        ""
    }
}

/** `HH:mm` of a stored start on the business clock, or blank when it does not parse. Pure. See [rescheduleDatePrefill]. */
internal fun rescheduleTimePrefill(startDateTime: String, zone: java.time.ZoneId = businessZone(null)): String {
    com.tribetails.auntieos.domain.storedBusinessClock(startDateTime, zone).let { if (it.isNotEmpty()) return it }
    return if (startDateTime.length >= 16 && startDateTime[10] == 'T' &&
        runCatching { LocalTime.parse(startDateTime.substring(11, 16)) }.isSuccess
    ) {
        startDateTime.substring(11, 16)
    } else {
        ""
    }
}

/**
 * The headline over the per-visit result list. Always names both numbers,
 * because "Moved 4 visits" beside a selection of six is the sentence an operator
 * reads as done. Pure; unit-tested.
 */
internal fun bulkRescheduleSummary(rows: List<BulkRescheduleRow>): String {
    val moved = rows.count { it.status == BulkRescheduleStatus.MOVED }
    val noun = if (rows.size == 1) "visit" else "visits"
    return "Moved $moved of ${rows.size} selected $noun."
}

/**
 * Human, fail-loud summary of a batch booking transition. Always names how many
 * succeeded AND how many failed, so a partial result is never read as a clean
 * success. Maps the SCREAMING action onto a past-tense verb. Pure; unit-tested.
 *
 * #1099: an approval now books the visit for real (session, busy and closed-day
 * checks), so a refusal has a reason the operator has to read, such as a busy
 * Google Calendar block. Each distinct reason follows the counts, in the
 * server's own words; the two raw codes the callable still sends are put into
 * plain words here.
 */
internal fun batchBookingSummary(result: com.tribetails.auntieos.data.repository.BatchBookingResult): String {
    val verb = when (result.action.uppercase()) {
        "APPROVE" -> "Approved"
        "REJECT" -> "Rejected"
        "CANCEL" -> "Cancelled"
        else -> result.action
    }
    val failed = result.failedCount
    if (failed == 0) return "$verb ${result.updated}."
    val reasons = result.failed.map { batchFailureReason(it.error) }.distinct()
    return "$verb ${result.updated}, $failed failed. ${reasons.joinToString(" ")}"
}
/** One refusal, as a sentence: the server's own words when it sent words, plain text for its two raw codes. */
internal fun batchFailureReason(error: String): String = when (error.trim()) {
    "", "write-failed" -> "The change could not be saved."
    "not-found" -> "That booking was not found."
    else -> error.trim().let { if (it.last() in ".!?") it else "$it." }
}

class EnhancedSchedulingViewModel(
    private val bookingRepository: BookingRepository,
    private val serviceRepository: ServiceRepository,
    private val auntieRepository: AuntieRepository = com.tribetails.auntieos.AuntieOSApp.instance.repository,
    // W4-3: creating a visit, rescheduling it, patching its status and writing
    // back onto the MyTribe booking envelope are all KinCare domain.
    private val kinCareRepository: KinCareRepository = com.tribetails.auntieos.AuntieOSApp.instance.kinCareRepository,
    private val visitRequestRepository: com.tribetails.auntieos.data.repository.VisitRequestRepository =
        com.tribetails.auntieos.data.repository.VisitRequestRepository(),
    /** #1574: the clock "already passed" is judged on. A parameter so a test can stand at a known instant. */
    private val clock: java.time.Clock = java.time.Clock.systemUTC(),
    /**
     * #1838/#2027/#1841: who a household notice would reach, from the server
     * (`previewVisitNotification` with a key). Resolved only when a confirm
     * asks, so a test that never opens one needs no app instance.
     */
    private val householdPreviewer: suspend (familyId: String, key: String, sessionId: String?) -> Result<HouseholdNoticePreview.Ready> =
        { familyId, key, sessionId ->
            com.tribetails.auntieos.AuntieOSApp.instance.visitNotifier.previewHousehold(familyId, key, sessionId)
        },
) : ViewModel() {

    private val _state = MutableStateFlow(SchedulingState())
    val state: StateFlow<SchedulingState> = _state.asStateFlow()

    /**
     * The settings document as Firestore handed it over, and the only thing the
     * three settings writes on this screen may diff against.
     *
     * NULL UNTIL A LOAD SUCCEEDS, and that is the sharper half here:
     * [loadInitialData] falls back to `BusinessSettings()` when the read fails so
     * the grid still renders, and the old whole-model save then wrote that
     * near-DEFAULT document over the real one - business name, payment handles
     * and calendar id blanked in a single `set()`. [saveSettingsDiff] refuses
     * instead. Advances only after a write the server accepted.
     */
    private var settingsBaseline: BusinessSettings? = null

    init {
        loadInitialData()
        observeBusyTimeSlots()
        observeIncomingSeries()
        loadVisitRequests()
        observeVisitAskChanges()
        loadGoogleCalendarState()
    }

    /**
     * #1864: the move and cancel asks are read once through callables, so a new
     * ask filed while this screen stayed open never reached it. A live change
     * signal ([BookingRepository.visitAskChangesStream]) now reads them again,
     * quietly: the rows already shown stay put while the read is out.
     *
     * Not for a test admin, whose cross-tenant read would be refused. A signal
     * that cannot start or fails is logged and never shown: the callables
     * report their own failures, and without the signal the queue is what it
     * was before, read on open.
     */
    private fun observeVisitAskChanges() {
        viewModelScope.launch {
            if (auntieRepository.isTestAdminActive()) return@launch
            flow { emitAll(bookingRepository.visitAskChangesStream()) }
                .catch { com.tribetails.auntieos.util.AuntieLog.e("visit ask change signal unavailable", it) }
                .collect { loadVisitRequests(quiet = true) }
        }
    }

    /**
     * #2028: a notification's Open names the request to show; its card opens it.
     * #2367: the same for a whole booking the queue no longer holds, whose
     * visits are then looked up. An id not shaped like an id (a slash, a space,
     * "..") focuses nothing, so it never reaches the joined key.
     */
    fun focusIncomingRequest(kinfolkId: String, batchId: String) {
        val kin = com.tribetails.auntieos.ui.pushId(kinfolkId)
        val batch = com.tribetails.auntieos.ui.pushId(batchId)
        focusedLookupJob?.cancel()
        focusedLookupJob = null
        if (kin.isEmpty() || batch.isEmpty()) {
            clearFocusedRequest()
            return
        }
        _state.value = _state.value.copy(
            focusedRequestKey = incomingRequestKey(kin, batch),
            focusedKinfolkId = kin,
            focusedBatchId = batch,
            focusedBookingLookup = null,
        )
        lookUpFocusedBookingIfNeeded()
    }

    /**
     * #2028: the focused request's sheet is open, so arriving again does not
     * reopen it. #2367: also Dismiss on the booking banner, and leaving
     * Bookings, so nothing about it is shown twice.
     */
    fun clearFocusedRequest() {
        focusedLookupJob?.cancel()
        focusedLookupJob = null
        _state.value = _state.value.copy(
            focusedRequestKey = null,
            focusedKinfolkId = null,
            focusedBatchId = null,
            focusedBookingLookup = null,
        )
    }

    /** #2367: Retry on "Couldn't look this booking up". */
    fun retryFocusedBookingLookup() {
        if (_state.value.focusedBookingLookup !is FocusedBookingLookup.Failed) return
        _state.value = _state.value.copy(focusedBookingLookup = null)
        lookUpFocusedBookingIfNeeded()
    }

    private var focusedLookupJob: kotlinx.coroutines.Job? = null

    /**
     * #2367: stage 3. Once the queue has loaded without the focused request,
     * read that household's visits (one household's whole `kin_care_sessions`,
     * not a capped page of every visit) and keep the ones of this booking. Runs
     * from both sides: a focus set while the queue is live, and the queue going
     * live after the focus was set. A result for a focus that has since changed
     * or been cleared is dropped.
     */
    private fun lookUpFocusedBookingIfNeeded() {
        val s = _state.value
        if (!focusedBookingNeedsLookup(s.focusedBookingStage, s.focusedBookingLookup)) return
        val kin = s.focusedKinfolkId ?: return
        val batch = s.focusedBatchId ?: return
        _state.value = s.copy(focusedBookingLookup = FocusedBookingLookup.Loading)
        focusedLookupJob = viewModelScope.launch {
            val read = runCatchingCancellable { kinCareRepository.getKinCareSessionsForKinfolk(kin).getOrThrow() }
            val now = _state.value
            if (now.focusedKinfolkId != kin || now.focusedBatchId != batch) return@launch
            _state.value = now.copy(
                focusedBookingLookup = read.fold(
                    onSuccess = { FocusedBookingLookup.Found(sessionsOfBooking(it, kin, batch)) },
                    onFailure = { FocusedBookingLookup.Failed(it.message?.trim().orEmpty()) },
                ),
            )
        }
    }

    /**
     * Persist ONLY the settings fields [updated] changes, and report the outcome.
     *
     * The three writes on this screen (the booking-mode default, the Google
     * Calendar id, and the in-place settings updater) each edit ONE field of a
     * ~46-field union that the Settings screen, Service Management and the React
     * admin all also write. `SetOptions.merge()` guards fields outside the
     * written map and does nothing about stale ones inside it, so a whole-model
     * save from here reverted every one of those editors. The React side patches
     * per section for exactly this reason
     * (`auntieos-admin/src/api/settingsWrite.ts`); `BusinessSettingsDiff.kt`
     * carries the android half of the argument.
     *
     * An empty diff succeeds without writing: moving `updatedAt` for a save that
     * changed nothing makes the stamp lie.
     *
     * RETURNS WHETHER A WRITE ACTUALLY HAPPENED, and that Boolean is load-bearing
     * for [saveCalendarSyncId]. Success and "there was nothing to send" are the
     * same outcome to the operator but not to the audit log: an entry reading
     * "Set Google Calendar sync id" against a save that sent no bytes is the same
     * lie as a moved `updatedAt`, one collection over.
     */
    private suspend fun saveSettingsDiff(updated: BusinessSettings): Result<Boolean> {
        val baseline = settingsBaseline
            ?: return Result.failure(
                IllegalStateException("Reopen Scheduling before saving: its settings were never loaded.")
            )
        val changes = businessSettingsFieldChanges(baseline, updated)
        if (changes.isEmpty()) return Result.success(false)
        return auntieRepository.updateBusinessSettingsFields(changes).map {
            // The baseline moves to what the server now holds; without it a
            // second save re-sends the first save's fields.
            settingsBaseline = updated
            true
        }
    }

    /**
     * [shown] with the fields [attempted] changed against [settingsBaseline] put
     * back to the baseline. The baseline only moves on a landed write, so after a
     * failure it is still what the server holds.
     */
    private fun revertUnsavedSettings(shown: BusinessSettings, attempted: BusinessSettings): BusinessSettings {
        val baseline = settingsBaseline ?: return shown
        return revertBusinessSettingsFields(shown, baseline, businessSettingsFieldChanges(baseline, attempted).keys)
    }
    /**
     * Stage 3 / 16.5: live incoming MyTribe booking requests, grouped into
     * per-envelope series (one row per batchId). Fail-loud: a stream error sets
     * [SchedulingState.incomingError]. No-op until kinfolk requests exist.
     */
    private fun observeIncomingSeries() {
        viewModelScope.launch {
            // Stage-0I sandbox: collectionGroup('kinCares') is cross-tenant and a test
            // admin cannot read it, so its permission-denied must NOT paint a banner.
            // Resolve once before collecting (race-free vs the stream's first emission).
            val sandbox = auntieRepository.isTestAdminActive()
            bookingRepository.incomingKinCareRequestsStream().collect { result ->
                result
                    .onSuccess { incoming ->
                        val byId = _state.value.allKinfolk.associateBy { it.id }
                        _state.value = _state.value.copy(
                            incomingSeries = groupIncomingBySeries(incoming) { kid -> byId[kid]?.displayName },
                            incomingError = null,
                            incomingLive = true,
                        )
                        // #2367: a focused booking the queue does not hold is looked up now.
                        lookUpFocusedBookingIfNeeded()
                    }
                    .onFailure { e ->
                        // #2069: whatever the banner says, the list is no longer
                        // known to be current, so nothing may be answered off it.
                        _state.value = _state.value.copy(incomingLive = false)
                        // Fail-loud: keep any existing list, surface the error — but not in
                        // the sandbox, where the denial is expected (no cross-tenant data).
                        if (!sandbox) _state.value = _state.value.copy(
                            incomingError = e.message ?: "Couldn't load visit requests",
                        )
                    }
            }
        }
    }

    /** #1577: the household's notes on [series], read when its detail sheet opens. */
    suspend fun loadRequestNotes(series: IncomingSeries): Result<String> =
        bookingRepository.bookingRequestNotes(series.familyId, series.batchId)
    /** Approve a whole incoming series: flips every visit confirmed + creates the
     *  linked sessions server-side (manageBookingSeries). The stream then drops the
     *  series (no longer 'requested'). */
    fun approveSeries(series: IncomingSeries, note: String = "") {
        if (series.pendingNights.isEmpty()) {
            runSeriesAction(series, "APPROVE", note = note)
            return
        }
        // #1098: an Overnight asked for as a night is approved by setting its
        // start time, read in the business zone the server checks it in.
        val zone = businessZoneOf(_state.value.businessSettings.timeZone)
        val startTimes = seriesStartTimesMs(series, _state.value.seriesStartTimes, zone)
        if (startTimes == null) {
            _state.value = _state.value.copy(
                incomingError = "Set the start time for each night before approving.",
                incomingOverride = null,
            )
            return
        }
        // #2907: a picked start already gone by is refused here, not after the round trip.
        if (series.pickedNightPassed(_state.value.seriesStartTimes, clock.millis(), zone)) {
            _state.value = _state.value.copy(incomingError = PICKED_START_PASSED, incomingOverride = null)
            return
        }
        runSeriesAction(series, "APPROVE", startTimes, SeriesOverrides(), note)
    }

    /**
     * #1098: the operator's start time for one night of [series]. A new time is
     * a new question for the server, so an "Approve anyway" offered for the old
     * one is withdrawn with it.
     */
    fun setSeriesStartTime(series: IncomingSeries, visitId: String, time: LocalTime) {
        pendingIncomingRetry = null
        _state.value = _state.value.copy(
            seriesStartTimes = _state.value.seriesStartTimes + (seriesNightKey(series, visitId) to time),
            incomingOverride = null,
        )
    }

    /** The overrides already granted for one approval, carried into every retry of it. */
    private data class SeriesOverrides(val busy: Boolean = false, val visit: Boolean = false)

    /** The approval an "Approve anyway" press re-sends. */
    private data class PendingIncomingRetry(
        val series: IncomingSeries,
        val startTimes: Map<String, Long>,
        val granted: SeriesOverrides,
        /** #2030: the operator's note, re-sent with the override so it is not lost. */
        val note: String = "",
    )

    private var pendingIncomingRetry: PendingIncomingRetry? = null

    /**
     * Re-send the last refused approval with the override it offered, keeping
     * any override already granted, so a busy override is not lost when the
     * retry meets a visit clash. A no-op when nothing is offered.
     */
    fun retryIncomingWithOverride() {
        val kind = _state.value.incomingOverride ?: return
        val pending = pendingIncomingRetry ?: return
        val granted = when (kind) {
            ScheduleOverrideKind.BUSY -> pending.granted.copy(busy = true)
            ScheduleOverrideKind.VISIT -> pending.granted.copy(visit = true)
        }
        runSeriesAction(pending.series, "APPROVE", pending.startTimes, granted, pending.note)
    }

    /** Which override this refusal offers, never one already granted. Null for every other refusal. */
    private fun approveOverrideFor(e: Throwable, granted: SeriesOverrides): ScheduleOverrideKind? =
        when ((e as? BookingRequestRefusedException)?.code) {
            BOOKING_BUSY_CONFLICT_CODE -> ScheduleOverrideKind.BUSY.takeIf { !granted.busy }
            VISIT_OVERLAP_CONFLICT_CODE -> ScheduleOverrideKind.VISIT.takeIf { !granted.visit }
            else -> null
        }

    /** Cancel a whole incoming series. */
    fun cancelSeries(series: IncomingSeries, note: String = "") = runSeriesAction(series, "CANCEL", note = note)

    /**
     * What the household actually heard about this decision (#536, #2919), for
     * the SUCCESS message only. The partial-failure branch says its own thing.
     *
     * From the server's `notice`: sent and how, held because notices to
     * households are off, turned off by the household, or failed. It used to be
     * `householdNotified` alone, which was true for a notice the dispatcher had
     * held, so this screen said the household was told when nothing went out.
     *
     * Internal so the wording is unit-testable without standing up a ViewModel.
     */
    internal fun householdLine(action: String, res: ManageSeriesResult, household: String = ""): String = when {
        action == "APPROVE" && res.newlyConfirmed == 0 ->
            "It was already booked, so nothing new was sent."
        else -> householdNoticeResultLine(res.answerNotice(), household)
    }
    private fun runSeriesAction(
        series: IncomingSeries,
        action: String,
        startTimes: Map<String, Long>? = null,
        granted: SeriesOverrides = SeriesOverrides(),
        /** #2030: the operator's note for the household; blank sends none. */
        note: String = "",
    ) {
        if (_state.value.seriesActionBatchId != null) return
        val householdNote = note.trim().takeIf { it.isNotEmpty() }
        pendingIncomingRetry = null
        _state.value = _state.value.copy(
            seriesActionBatchId = series.batchId,
            seriesActionMessage = null,
            incomingError = null,
            incomingOverride = null,
        )
        viewModelScope.launch {
            val result = if (startTimes == null) {
                auntieRepository.manageBookingSeries(action, series.kinfolkId, series.batchId, note = householdNote)
            } else {
                auntieRepository.manageBookingSeries(
                    action, series.kinfolkId, series.batchId,
                    startTimes = startTimes,
                    overrideBusyConflict = granted.busy,
                    overrideVisitConflict = granted.visit,
                    note = householdNote,
                )
            }
            result
                .onSuccess { res ->
                    val verb = if (action == "APPROVE") "Approved" else "Cancelled"
                    val who = series.kinfolkName.ifBlank { "request" }
                    if (res.failedVisits > 0) {
                        // FAIL LOUD on a partial failure: the backend leaves the
                        // envelope 'requested' for the failed visits. Surface it as
                        // an error, not a clean success message.
                        //
                        // #536: it dispatches NOTHING in this case either, so the
                        // household is still waiting. Say so. An operator who
                        // reads a partial failure as "they were told about the
                        // ones that worked" stops chasing it.
                        _state.value = _state.value.copy(
                            seriesActionBatchId = null,
                            seriesActionMessage = null,
                            incomingError = "$verb $who: ${res.affectedVisits} succeeded, ${res.failedVisits} failed and stay pending. The household has not been told. Retry after resolving.",
                        )
                    } else {
                        _state.value = _state.value.copy(
                            seriesActionBatchId = null,
                            seriesActionMessage = withHouseholdLine(
                                "$verb $who: ${res.affectedVisits} ${if (res.affectedVisits == 1) "visit" else "visits"}.",
                                householdLine(action, res, series.kinfolkName),
                            ),
                        )
                    }
                }
                .onFailure { e ->
                    // #1098: a busy or visit clash on a night's chosen time can
                    // be knowingly overridden; a closed day, a missing time or a
                    // time off the night cannot, and offers nothing.
                    val offer = if (startTimes != null) approveOverrideFor(e, granted) else null
                    pendingIncomingRetry = if (offer != null && startTimes != null) {
                        PendingIncomingRetry(series, startTimes, granted, note)
                    } else {
                        null
                    }
                    _state.value = _state.value.copy(
                        seriesActionBatchId = null,
                        // #2907: refused as past while this phone still had it ahead.
                        incomingError = if ((e as? BookingRequestRefusedException)?.code == APPROVE_IN_PAST_CODE) {
                            refusedPastAdvice(series.visitCount)
                        } else {
                            "Couldn't ${if (action == "APPROVE") "approve" else "turn down"} this request: ${e.message}"
                        },
                        incomingOverride = offer,
                    )
                }
        }
    }

    fun clearSeriesActionMessage() { _state.value = _state.value.copy(seriesActionMessage = null) }
    fun clearIncomingError() {
        pendingIncomingRetry = null
        _state.value = _state.value.copy(incomingError = null, incomingOverride = null)
    }

    /**
     * The household's change requests on existing visits (#399 item 2, #438).
     *
     * A one-shot callable read rather than a stream, because both queues are
     * collection-group reads the server owns; this client is not allowed to run
     * them itself. The two are read INDEPENDENTLY and reported independently,
     * so a broken reschedule read cannot hide a cancellation that has been
     * waiting since July, which is the exact failure this feature exists to end.
     */
    fun loadVisitRequests(quiet: Boolean = false) {
        // #1864: a re-read on the live signal keeps the rows on screen while it
        // is out, rather than swapping the panel for its loading bar.
        if (!quiet) _state.value = _state.value.copy(visitRequestsLoading = true)
        viewModelScope.launch {
            // Stage-0I sandbox: the underlying reads are cross-tenant and a test
            // admin cannot make them, so their permission-denied must not paint
            // a banner. Same rule as observeIncomingSeries.
            val sandbox = auntieRepository.isTestAdminActive()
            val reschedule = visitRequestRepository.listRescheduleRequests()
            val cancel = visitRequestRepository.listCancelRequests()
            val failures = buildList {
                reschedule.exceptionOrNull()?.let { add("Reschedule requests: ${it.message ?: "the read did not land"}") }
                cancel.exceptionOrNull()?.let { add("Cancellation requests: ${it.message ?: "the read did not land"}") }
            }
            // #1864: on a quiet re-read, a queue whose read failed keeps the
            // rows it already showed; the banner below still says it failed.
            val shown = _state.value.visitRequests
            val shownReschedule = if (quiet) shown.filterIsInstance<VisitRequestRow.Reschedule>().map { it.dto } else emptyList()
            val shownCancel = if (quiet) shown.filterIsInstance<VisitRequestRow.Cancel>().map { it.dto } else emptyList()
            _state.value = _state.value.copy(
                visitRequests = mergeVisitRequests(
                    reschedule.getOrDefault(shownReschedule),
                    cancel.getOrDefault(shownCancel),
                ),
                visitRequestsLoading = false,
                visitRequestsError = if (failures.isEmpty() || sandbox) {
                    null
                } else {
                    failures.joinToString(" ") + " Anything waiting there is not on this list."
                },
            )
        }
    }

    /**
     * Accepts or declines ONE request.
     *
     * Accepting is what changes the visit, and the server writes both the
     * household's kinCares doc and the flat `kin_care_sessions` row so this
     * screen and the portal cannot end up disagreeing. Declining changes
     * nothing about the visit and records the operator's note, when they left
     * one; #700 made the note optional on every decision, including a
     * decline, since the office does not owe the household a reason.
     *
     * The resolved row is dropped locally the moment the server confirms,
     * never re-fetched and never assumed.
     */
    fun resolveVisitRequest(row: VisitRequestRow, decision: String, note: String? = null) =
        runVisitRequest(row, decision, note?.trim()?.takeIf { it.isNotEmpty() }, SeriesOverrides())
    /** The refused reschedule accept an "Accept anyway" press re-sends. */
    private data class PendingVisitRequestRetry(
        val row: VisitRequestRow,
        val note: String?,
        val granted: SeriesOverrides,
    )
    private var pendingVisitRequestRetry: PendingVisitRequestRetry? = null
    /**
     * #1100: re-send the last refused reschedule accept with the override it
     * offered, keeping any override already granted so a busy override is not
     * lost when the retry meets a visit clash. A no-op when nothing is offered.
     */
    fun retryVisitRequestWithOverride() {
        val kind = _state.value.visitRequestOverride ?: return
        val pending = pendingVisitRequestRetry ?: return
        val granted = when (kind) {
            ScheduleOverrideKind.BUSY -> pending.granted.copy(busy = true)
            ScheduleOverrideKind.VISIT -> pending.granted.copy(visit = true)
        }
        runVisitRequest(pending.row, "accept", pending.note, granted)
    }
    private fun runVisitRequest(
        row: VisitRequestRow,
        decision: String,
        trimmed: String?,
        granted: SeriesOverrides,
    ) {
        if (_state.value.visitRequestKey != null) return
        pendingVisitRequestRetry = null
        _state.value = _state.value.copy(
            visitRequestKey = row.key,
            visitRequestMessage = null,
            visitRequestsError = null,
            visitRequestOverride = null,
        )
        viewModelScope.launch {
            val outcome = when (row) {
                is VisitRequestRow.Cancel -> visitRequestRepository.resolveCancellationRequest(
                    kinfolkId = row.kinfolkId,
                    batchId = row.batchId,
                    visitId = row.visitId,
                    decision = decision,
                    note = trimmed,
                ).map { res -> withHouseholdLine(cancelOutcomeMessage(decision, res.sessionUpdated), toldLine(res.notice, row)) }
                is VisitRequestRow.Reschedule -> visitRequestRepository.resolveRescheduleRequest(
                    kinfolkId = row.kinfolkId,
                    batchId = row.batchId,
                    visitId = row.visitId,
                    decision = decision,
                    note = trimmed,
                    overrideBusyConflict = granted.busy,
                    overrideVisitConflict = granted.visit,
                ).map { res -> withHouseholdLine(rescheduleOutcomeMessage(decision, res.sessionUpdated), toldLine(res.notice, row)) }
            }
            outcome
                .onSuccess { message ->
                    _state.value = _state.value.copy(
                        visitRequestKey = null,
                        visitRequests = _state.value.visitRequests.filterNot { it.key == row.key },
                        visitRequestMessage = message,
                    )
                }
                .onFailure { e ->
                    // The row STAYS. A refused decision leaves the household
                    // still waiting, and dropping the row would hide that.
                    //
                    // #1100: a busy or visit clash on accepting a new time can be
                    // knowingly overridden; a closure cannot, and a decline moves
                    // nothing, so neither offers anything.
                    val offer = if (row is VisitRequestRow.Reschedule && decision == "accept") {
                        approveOverrideFor(e, granted)
                    } else {
                        null
                    }
                    pendingVisitRequestRetry =
                        if (offer != null) PendingVisitRequestRetry(row, trimmed, granted) else null
                    _state.value = _state.value.copy(
                        visitRequestKey = null,
                        // #2907: refused as past while this phone still had it ahead.
                        visitRequestsError = row.takeIf {
                            decision == "accept" && (e as? BookingRequestRefusedException)?.code == RESCHEDULE_IN_PAST_CODE
                        }?.passedAdvice(Long.MAX_VALUE) ?: e.message ?: "That did not go through. Try again.",
                        visitRequestOverride = offer,
                    )
                }
        }
    }

    /** #2919: what became of the household's copy, from the server's own answer. */
    private fun toldLine(notice: com.tribetails.auntieos.data.contracts.HouseholdNoticeDto?, row: VisitRequestRow): String =
        householdNoticeResultLine(notice, row.householdName.orEmpty())
    private fun cancelOutcomeMessage(decision: String, sessionUpdated: Boolean): String = when {
        decision == "decline" -> "Declined. The visit stays on the schedule."
        sessionUpdated -> "Cancelled. It is off the schedule and off the household's portal."
        else -> "Cancelled. This visit was still a request, so it had no schedule row to take off."
    }

    private fun rescheduleOutcomeMessage(decision: String, sessionUpdated: Boolean): String = when {
        decision == "decline" -> "Declined. The household will see your answer on their booking."
        sessionUpdated -> "Moved. The schedule and the household's portal now show the new time."
        else -> "Moved. This visit is still a request, so it has no schedule row to move yet."
    }

    fun clearVisitRequestMessage() { _state.value = _state.value.copy(visitRequestMessage = null) }
    fun clearVisitRequestsError() {
        pendingVisitRequestRetry = null
        _state.value = _state.value.copy(visitRequestsError = null, visitRequestOverride = null)
    }

    /**
     * Live booking_time_slots subscription (replaces the one-shot getTimeSlots .get()).
     * Busy blocks (Google Calendar imports + manual blocks) now update on the schedule
     * as they change. Fail-loud: a stream error sets [SchedulingState.busyError] for a
     * banner rather than silently clearing the grid. Mirrors web bookingTimeSlotsStream.
     */
    private fun observeBusyTimeSlots() {
        viewModelScope.launch {
            // Stage-0I sandbox: booking_time_slots is a global collection a test admin
            // cannot read; suppress the false banner (nothing to load in the sandbox).
            val sandbox = auntieRepository.isTestAdminActive()
            bookingRepository.bookingTimeSlotsStream().collect { result ->
                result
                    .onSuccess { slots ->
                        _state.value = _state.value.copy(timeSlots = slots, busyError = null)
                    }
                    .onFailure { e ->
                        if (!sandbox) _state.value = _state.value.copy(
                            busyError = e.message ?: "Couldn't load busy blocks"
                        )
                    }
            }
        }
    }

    private fun loadInitialData() {
        viewModelScope.launch {
            _state.value = _state.value.copy(isLoading = true)

            try {
                // Load services, settings, and kinfolk
                val servicesResult = serviceRepository.getBaseServices()
                val supplementalResult = serviceRepository.getSupplementalServices()
                val kinfolkResult = auntieRepository.getKinfolk()
                // Unified settings (2026-06-05): booking config + timeBlocks now
                // live on business_settings, read via AuntieRepository.
                val businessSettingsResult = auntieRepository.getBusinessSettings()
                businessSettingsResult.onSuccess { settingsBaseline = it }
                val businessSettings = businessSettingsResult.getOrNull() ?: BusinessSettings()
                // Server-written calendar-sync receipt, read separately from the
                // settings model so a settings save can never write a stale one
                // back (see AuntieRepository.getCalendarSyncRun).
                val calendarSyncRun = auntieRepository.getCalendarSyncRun().getOrNull()

                _state.value = _state.value.copy(
                    baseServices = servicesResult.getOrNull() ?: emptyList(),
                    supplementalServices = supplementalResult.getOrNull() ?: emptyList(),
                    allKinfolk = kinfolkResult.getOrDefault(emptyList()),
                    // #1764: the days business_settings.businessHours says open or
                    // closed, the map the server's booking checks read. A day that
                    // is not set, or cannot be read, has no row and earns no warning.
                    businessHours = com.tribetails.auntieos.ui.admin.businessHoursOf(businessSettings.businessHours),
                    businessSettings = businessSettings,
                    calendarSyncRun = calendarSyncRun,
                    bookingMode = businessSettings.defaultBookingModeEnum,
                    // ISSUE #519: the calendar opens on the view the operator
                    // chose. `defaultCalendarView` had been decoded and defaulted
                    // by three clients and read by none of them.
                    viewMode = CalendarViewMode.fromWire(businessSettings.defaultCalendarView),
                    // #1158: a calendar still on the default zone's today moves to the
                    // business's today once its zone is known; a day the operator picked stays.
                    selectedDate = _state.value.selectedDate.let { current ->
                        if (current == businessToday(businessZone(null))) businessToday(businessZone(businessSettings.timeZone)) else current
                    },
                )

                // Phase 14: load BOOKING-placed form_schemas for the new-booking dialog.
                // Fail-loud via bookingSchemaError; never a silent-empty panel.
                val schemas = runCatchingCancellable {
                    val summaries = auntieRepository.listFormSchemas().getOrThrow()
                    appliesToSchemaIds(summaries, "BOOKING").mapNotNull { auntieRepository.getFormSchema(it).getOrThrow() }
                }
                _state.value = _state.value.copy(
                    bookingFormSchemas = schemas.getOrDefault(emptyList()),
                    bookingSchemaError = schemas.exceptionOrNull()?.let { it.message ?: "Couldn't load custom fields" },
                )

                // Load bookings for current date range
                loadBookingsForDateRange()

            } catch (e: Exception) {
                e.rethrowIfCancellation()
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to load data: ${e.message}"
                )
            }
        }
    }

    private fun loadBookingsForDateRange() {
        viewModelScope.launch {
            try {
                val startDate = _state.value.selectedDate.minusDays(7)
                    .format(DateTimeFormatter.ISO_LOCAL_DATE)
                val endDate = _state.value.selectedDate.plusDays(7)
                    .format(DateTimeFormatter.ISO_LOCAL_DATE)

                val bookingsResult = bookingRepository.getBookings(
                    startDate = startDate,
                    endDate = endDate
                )

                // timeSlots are no longer fetched one-shot here: observeBusyTimeSlots()
                // keeps state.timeSlots live (and fail-loud) for the whole VM lifetime.
                _state.value = _state.value.copy(
                    bookings = bookingsResult.getOrNull() ?: emptyList(),
                    isLoading = false
                )

            } catch (e: Exception) {
                e.rethrowIfCancellation()
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to load bookings: ${e.message}"
                )
            }
        }
    }

    fun selectDate(date: LocalDate) {
        _state.value = _state.value.copy(selectedDate = date)
        loadBookingsForDateRange()
    }

    fun changeViewMode(mode: CalendarViewMode) {
        _state.value = _state.value.copy(viewMode = mode)
    }

    fun changeBookingMode(mode: BookingMode) {
        _state.value = _state.value.copy(bookingMode = mode)

        // Persist the default booking mode onto the unified settings doc. ONE
        // field goes out, so switching the calendar's mode can no longer rewrite
        // the calendar-sync id, the payment handles or the tag vocabularies that
        // share this document.
        viewModelScope.launch {
            val updatedSettings = _state.value.businessSettings.withBookingMode(mode)
            saveSettingsDiff(updatedSettings)
                .onSuccess { _state.value = _state.value.copy(businessSettings = updatedSettings) }
                .onFailure { e ->
                    // The write failed, so the screen goes back to the mode the
                    // server still holds instead of showing the pick as saved.
                    val reverted = revertUnsavedSettings(_state.value.businessSettings, updatedSettings)
                    _state.value = _state.value.copy(
                        businessSettings = reverted,
                        bookingMode = reverted.defaultBookingModeEnum,
                        errorMessage = "Failed to save the booking mode: ${e.message}"
                    )
                }
        }
    }

    /** #1574: now, on the business clock, as the wall clock this screen types and sends. */
    internal fun businessNow(): java.time.LocalDateTime =
        java.time.LocalDateTime.now(clock.withZone(businessZoneOf(_state.value.businessSettings.timeZone)))

    /**
     * #1574, operator ruling 2026-11-05: a visit created with a past date is
     * allowed only as already Completed, never Scheduled. New Booking turns into
     * "Record completed visit" for a window that has ended, and this writes it
     * through `createKinCareSession` with `recordAsCompleted`, the same call the
     * web's New visit makes. The server writes the visit Completed, starts no
     * live visit and sends the household nothing. Times go as UTC instants
     * converted on the business clock, exactly as the web sends them.
     */
    fun recordCompletedVisit(
        kinfolkId: String,
        kinfolkName: String,
        serviceType: String,
        startUtcIso: String,
        endUtcIso: String,
        durationMinutes: Int,
        notes: String,
        /** #1822: the Kin chosen on the form. Empty is every Kin, which is all the server stores unless choosing is on. */
        kinIds: List<String> = emptyList(),
    ) {
        if (_state.value.isLoading) return
        if (kinfolkId.isBlank() || serviceType.isBlank()) {
            _state.value = _state.value.copy(errorMessage = "Pick a household and a service before recording the visit.")
            return
        }
        _state.value = _state.value.copy(isLoading = true)
        viewModelScope.launch {
            kinCareRepository.createKinCareSession(
                kinfolkId = kinfolkId,
                kinIds = kinIds,
                serviceType = serviceType,
                startTime = startUtcIso,
                endTime = endUtcIso,
                serviceDurationMinutes = durationMinutes,
                notes = notes,
                recordAsCompleted = true,
            ).fold(
                onSuccess = {
                    _state.value = _state.value.copy(
                        isLoading = false,
                        bookingActionMessage = "${householdPossessive(kinfolkName)} visit is recorded as completed.",
                    )
                    loadBookingsForDateRange()
                },
                onFailure = { e ->
                    _state.value = _state.value.copy(
                        isLoading = false,
                        errorMessage = e.message ?: "Could not record that visit.",
                    )
                },
            )
        }
    }

    /**
     * @param notifyHousehold #1841: only for a booking saved with "Confirm
     *   immediately". That save is the office putting a confirmed visit on the
     *   calendar, so it now books the visit the way Approve does (its booking
     *   record and session, through `createKinCareSession`), sending the
     *   household "KinCare booking confirmed" when the control is on. A draft
     *   sends nothing and books nothing, as before.
     */
    /** #1841: the New Booking confirmation choice, held while a conflict question is open. */
    private var pendingNotifyHousehold: Boolean = false

    fun createBooking(booking: EnhancedBooking, internalNote: String = "", notifyHousehold: Boolean = false) {
        pendingNotifyHousehold = notifyHousehold
        if (_state.value.isLoading) return
        _state.value = _state.value.copy(isLoading = true)
        viewModelScope.launch {

            if (_state.value.businessSettings.enableConflictDetection) {
                val availabilityResult = bookingRepository.evaluateAvailability(
                    BookingAvailabilityRequest(
                        startDateTime = booking.startDateTime,
                        endDateTime = booking.endDateTime,
                        travelBufferMinutes = _state.value.businessSettings.travelBufferMinutes,
                        timeBlocks = _state.value.businessSettings.timeBlocks
                    )
                )

                val availability = availabilityResult.getOrNull()

                if (availability != null && !availability.isAvailable) {
                    _state.value = _state.value.copy(
                        conflictingBookings = availability.conflictingBookings,
                        availabilityResult = availability,
                        selectedBooking = booking,
                        showConflictDialog = true,
                        isLoading = false
                    )
                    return@launch
                }
            }

            // No conflicts, create the booking
            // #1630: the dialog's internal note rides on the booking itself until
            // it is approved. It used to go to `addInternalBookingNote` against
            // the `enhanced_bookings` id, which names no booking record, so the
            // note had nowhere to land. Approval now adds it to the visit's
            // internal notes ([approveBooking]).
            val result = bookingRepository.createBooking(
                if (internalNote.isNotBlank()) booking.copy(internalNotes = internalNote.trim()) else booking,
            )

            if (result.isSuccess) {
                val newBookingId = result.getOrNull().orEmpty()
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = auntieRepository,
                    actionType       = "CREATE_BOOKING",
                    description      = "Created booking for ${auditHousehold(booking.kinfolkName)} on ${booking.startDateTime}",
                    targetId         = newBookingId,
                    targetCollection = "enhanced_bookings",
                )
                if (booking.status == BookingStatus.ACCEPTED && newBookingId.isNotBlank()) {
                    approveBooking(booking.copy(id = newBookingId), notifyHousehold = notifyHousehold)
                } else {
                    loadBookingsForDateRange()
                }
            } else {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to create booking: ${result.exceptionOrNull()?.message}"
                )
            }
        }
    }

    fun updateBooking(booking: EnhancedBooking) {
        viewModelScope.launch {
            _state.value = _state.value.copy(isLoading = true)

            if (_state.value.businessSettings.enableConflictDetection) {
                val availabilityResult = bookingRepository.evaluateAvailability(
                    BookingAvailabilityRequest(
                        startDateTime = booking.startDateTime,
                        endDateTime = booking.endDateTime,
                        excludeBookingId = booking.id,
                        travelBufferMinutes = _state.value.businessSettings.travelBufferMinutes,
                        timeBlocks = _state.value.businessSettings.timeBlocks
                    )
                )

                val availability = availabilityResult.getOrNull()

                if (availability != null && !availability.isAvailable) {
                    _state.value = _state.value.copy(
                        conflictingBookings = availability.conflictingBookings,
                        availabilityResult = availability,
                        selectedBooking = booking,
                        showConflictDialog = true,
                        isLoading = false
                    )
                    return@launch
                }
            }

            // No conflicts, update the booking
            val result = bookingRepository.updateBooking(booking)

            if (result.isSuccess) {
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = auntieRepository,
                    actionType       = "UPDATE_BOOKING",
                    description      = "Updated booking for ${auditHousehold(booking.kinfolkName)}",
                    targetId         = booking.id,
                    targetCollection = "enhanced_bookings",
                )
                loadBookingsForDateRange()
            } else {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to update booking: ${result.exceptionOrNull()?.message}"
                )
            }
        }
    }

    fun deleteBooking(bookingId: String) {
        // Legacy hard-delete entry point. Preferred path: archiveBooking (reversible).
        // Kept temporarily for any call sites that haven't migrated.
        viewModelScope.launch {
            _state.value = _state.value.copy(isLoading = true)

            val result = bookingRepository.deleteBooking(bookingId)

            if (result.isSuccess) {
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = auntieRepository,
                    actionType       = "DELETE_BOOKING",
                    description      = "Hard-deleted booking",
                    targetId         = bookingId,
                    targetCollection = "enhanced_bookings",
                )
                loadBookingsForDateRange()
            } else {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to delete booking: ${result.exceptionOrNull()?.message}"
                )
            }
        }
    }

    fun archiveBooking(bookingId: String, reason: String) {
        viewModelScope.launch {
            _state.value = _state.value.copy(isLoading = true)
            val result = bookingRepository.archiveBooking(bookingId, reason.trim())
            if (result.isSuccess) {
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = auntieRepository,
                    actionType       = "ARCHIVE_BOOKING",
                    description      = if (reason.isBlank()) "Archived booking" else "Archived booking (reason: ${reason.trim()})",
                    targetId         = bookingId,
                    targetCollection = "enhanced_bookings",
                )
                loadBookingsForDateRange()
            } else {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to archive booking: ${result.exceptionOrNull()?.message}"
                )
            }
        }
    }

    fun unarchiveBooking(bookingId: String) {
        viewModelScope.launch {
            val result = bookingRepository.unarchiveBooking(bookingId)
            if (result.isSuccess) {
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = auntieRepository,
                    actionType       = "UNARCHIVE_BOOKING",
                    description      = "Unarchived booking",
                    targetId         = bookingId,
                    targetCollection = "enhanced_bookings",
                )
                loadBookingsForDateRange()
            } else {
                _state.value = _state.value.copy(
                    errorMessage = "Failed to unarchive booking: ${result.exceptionOrNull()?.message}"
                )
            }
        }
    }

    // `incoming` is the originating MyTribe kinCare request when this approval came
    // from the booking-envelope queue (BookingRepository.incomingKinCareRequestsStream).
    // It carries familyId/batchId/visitId so we can write status back onto the
    // kinCare doc. Null for AuntieOS-native enhanced_bookings approvals (existing
    // call sites), in which case the write-back is skipped.
    fun approveBooking(
        booking: EnhancedBooking,
        incoming: com.tribetails.auntieos.data.repository.IncomingKinCare? = null,
        /**
         * #1841: set only by a New Booking saved with "Confirm immediately":
         * the household's confirmation, on or off. Null (every Approve) sends
         * what approval always sent.
         */
        notifyHousehold: Boolean? = null,
    ) {
        // #1702: a booking whose start has gone by would go on the calendar
        // SCHEDULED in the past (operator ruling for #1574: a past visit only
        // as already Completed). Refused before the booking is written, since
        // the server refuses its session only after that write has landed.
        // An already approved booking puts nothing new on the calendar here.
        if (booking.status != BookingStatus.ACCEPTED) {
            com.tribetails.auntieos.domain.approveIntoPastRefusal(booking.startDateTime, businessNow())?.let {
                _state.value = _state.value.copy(errorMessage = it)
                return
            }
        }
        viewModelScope.launch {
            val approved = booking.copy(
                status = BookingStatus.ACCEPTED,
                approvedAt = java.time.Instant.now().toString()
            )

            _state.value = _state.value.copy(isLoading = true)
            val updateResult = bookingRepository.updateBooking(approved)
            if (updateResult.isFailure) {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to approve booking: ${updateResult.exceptionOrNull()?.message}"
                )
                return@launch
            }
            com.tribetails.auntieos.data.admin.AuditLog.fire(
                scope            = viewModelScope,
                repository       = auntieRepository,
                actionType       = "APPROVE_BOOKING",
                description      = "Approved booking for ${auditHousehold(booking.kinfolkName)}",
                targetId         = booking.id,
                targetCollection = "enhanced_bookings",
            )
            // 1025/1030: the approval itself has landed at this point (the write
            // above did not fail). A session-creation problem below gets its
            // own distinct "Booking approved, but..." error; this confirms the
            // approval whether or not that secondary bridge succeeds. Wording
            // matches admin web's BookingActions.tsx ActionDef.confirmedToast
            // exactly (#1030): this used to say "Approved {name}.", drifted
            // from web's own sentence, the same fix #1009 made for kinfolk
            // saves.
            _state.value = _state.value.copy(
                bookingActionMessage = "${householdPossessive(booking.kinfolkName)} request is now Scheduled.",
            )

            // Bridge: create a KinCareSession so the visit appears on the Home screen,
            // but keep this idempotent by using explicit booking linkage.
            val existingSessionIds = findLinkedSessionIds(booking.id).getOrElse { lookupError ->
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Booking approved, but linked session lookup failed: ${lookupError.message}"
                )
                return@launch
            }
            if (existingSessionIds.isEmpty()) {
                val durationMinutes = try {
                    val start = LocalDateTime.parse(booking.startDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
                    val end = LocalDateTime.parse(booking.endDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
                    java.time.Duration.between(start, end).toMinutes().toInt()
                } catch (e: Exception) { 0 }

                val session = KinCareSession(
                    kinfolkId = booking.kinfolkId,
                    kinfolkName = booking.kinfolkName,
                    sourceBookingId = booking.id,
                    // MyTribe booking-envelope FK (additive; null for native approvals)
                    kinCareBatchId = incoming?.batchId,
                    kinCareVisitId = incoming?.visitId,
                    kinIds = booking.kinIds,
                    startTime = booking.startDateTime,
                    endTime = booking.endDateTime,
                    serviceType = booking.baseServiceTitle.ifBlank { booking.title },
                    serviceDurationMinutes = durationMinutes,
                    notes = booking.notes
                )
                // #1630: a native booking (no MyTribe request behind it) is
                // approved through the `createKinCareSession` callable, which
                // writes the booking record with the visit, so it can be given
                // an Auntie and notes like any other. The direct write it used
                // made a session with no record ("This visit is not part of a
                // booking request"). A MyTribe request's approval keeps its own
                // path: its record already exists and the session links to it.
                val created = if (incoming == null) {
                    kinCareRepository.createKinCareSession(
                        kinfolkId = booking.kinfolkId,
                        kinIds = booking.kinIds,
                        serviceType = session.serviceType,
                        startTime = booking.startDateTime,
                        endTime = booking.endDateTime,
                        serviceDurationMinutes = durationMinutes,
                        notes = booking.notes,
                        enhancedBookingId = booking.id,
                        notifyHousehold = notifyHousehold == true,
                    ).onSuccess { sessionId ->
                        // #1841: a New Booking confirmed at once says it is
                        // scheduled and who the server told.
                        if (notifyHousehold != null) {
                            val auntie = readAuntieSignedIn()
                            val notice = kinCareRepository.lastCreatedVisitNotice
                            _state.value = _state.value.copy(
                                bookingActionMessage = withHouseholdLine(
                                    "${householdPossessive(booking.kinfolkName)} visit is scheduled.",
                                    householdNoticeResultLine(notice, booking.kinfolkName, auntie),
                                ),
                            )
                        }
                        if (booking.internalNotes.isNotBlank()) {
                            com.tribetails.auntieos.data.repository.BookingNotesRepository()
                                .addVisitInternalNote(sessionId, booking.internalNotes)
                                .onFailure { t ->
                                    _state.value = _state.value.copy(
                                        errorMessage = "Visit booked, but its internal note did not save: ${t.message}",
                                    )
                                }
                        }
                    }
                } else {
                    kinCareRepository.createKinCareSession(session)
                }
                created
                    .onSuccess { kinCareSessionId ->
                        // Booking-envelope write-back: stamp the originating MyTribe
                        // kinCare doc so the kinfolk's live state resolves to confirmed
                        // with the assigned Auntie. Skipped when this approval did not
                        // originate from a MyTribe kinCare request.
                        writeBackKinCareApproval(
                            incoming = incoming,
                            enhancedBookingId = booking.id,
                            kinCareSessionId = kinCareSessionId,
                        )
                    }
                    .onFailure { e ->
                        Log.e("EnhancedSchedulingVM", "Failed to create KinCareSession from booking ${booking.id}", e)
                        _state.value = _state.value.copy(
                            errorMessage = "Booking approved but visit session failed to create: ${e.message}"
                        )
                    }
            }

            loadBookingsForDateRange()
        }
    }

    /**
     * Patches the originating MyTribe kinCare doc after an approval so the kinfolk
     * sees the confirmed visit with the assigned Auntie. No-op when [incoming] is
     * null (native enhanced_bookings approval with no kinCare envelope).
     */
    private suspend fun writeBackKinCareApproval(
        incoming: com.tribetails.auntieos.data.repository.IncomingKinCare?,
        enhancedBookingId: String,
        kinCareSessionId: String,
    ) {
        if (incoming == null) return
        val auntie = auntieRepository.getCurrentUserProfile().getOrNull()
        val patch = mapOf(
            "status" to "confirmed",
            "auntieDisplayName" to (auntie?.displayLabel ?: ""),
            "auntieAvatarUrl" to (auntie?.photoUrl ?: ""),
            "sourceBookingId" to enhancedBookingId,
            "sessionId" to kinCareSessionId,
            "updatedAt" to java.time.Instant.now().toString(),
        )
        kinCareRepository.patchKinCareDoc(
            familyId = incoming.kinfolkId.ifBlank { incoming.familyId },
            batchId = incoming.batchId,
            visitId = incoming.visitId,
            patch = patch,
        ).onFailure { e ->
            Log.e("EnhancedSchedulingVM", "Failed to write back kinCare approval for visit ${incoming.visitId}", e)
            _state.value = _state.value.copy(
                errorMessage = "Booking approved but kinCare write-back failed: ${e.message}"
            )
        }
    }

    /** An Auntie is signed in. False until read, and on any failure: the owner's words are the default. */
    private suspend fun readAuntieSignedIn(): Boolean {
        val auntie = runCatching { auntieRepository.isCurrentUserOwner().getOrThrow() }.map { !it }.getOrDefault(false)
        if (auntie != _state.value.auntieSignedIn) _state.value = _state.value.copy(auntieSignedIn = auntie)
        return auntie
    }

    /** #1838/#2027: the server's answer for [booking]'s household and [key], for this visit when one is linked. */
    private suspend fun householdPreviewFor(booking: EnhancedBooking, key: String): HouseholdNoticePreview {
        readAuntieSignedIn()
        val familyId = booking.kinfolkId.trim()
        if (familyId.isEmpty()) return HouseholdNoticePreview.Unknown
        val linked = findLinkedSessionIds(booking.id).getOrElse { return HouseholdNoticePreview.Unknown }
        // No linked visit: the cancel or move addresses no booking record, so
        // nobody is told, and the confirm says so rather than answering for
        // the household alone (the bridge sends nothing then).
        if (linked.isEmpty()) return HouseholdNoticePreview.Ready(false, "session_has_no_routing_ids", null, emptyList())
        // More than one: each is cancelled and each may tell the household, so
        // the confirm says nothing rather than "nobody".
        val sessionId = linked.singleOrNull() ?: return HouseholdNoticePreview.Unknown
        return runCatching { householdPreviewer(familyId, key, sessionId).getOrThrow() }
            .getOrElse { HouseholdNoticePreview.Unknown }
    }

    /**
     * #1838: Cancel on a scheduled visit asks first. A request still in DRAFT
     * (the "Reject" button) is not a visit anyone was told about and goes
     * straight through, as before.
     */
    fun requestCancel(booking: EnhancedBooking) {
        if (booking.status == BookingStatus.DRAFT) {
            cancelBooking(booking)
            return
        }
        _state.value = _state.value.copy(pendingCancel = booking, cancelPreview = HouseholdNoticePreview.Checking)
        viewModelScope.launch {
            val preview = householdPreviewFor(booking, HouseholdNoticeKeys.CANCEL)
            if (_state.value.pendingCancel?.id == booking.id) _state.value = _state.value.copy(cancelPreview = preview)
        }
    }

    fun dismissCancel() {
        _state.value = _state.value.copy(pendingCancel = null)
    }

    fun confirmCancel() {
        val booking = _state.value.pendingCancel ?: return
        _state.value = _state.value.copy(pendingCancel = null)
        cancelBooking(booking)
    }

    fun cancelBooking(booking: EnhancedBooking, reason: String = "Cancelled by admin") {
        viewModelScope.launch {
            val cancelled = booking.copy(
                status = BookingStatus.REJECTED,
                cancellationReason = reason,
                cancellationDate = java.time.Instant.now().toString()
            )

            _state.value = _state.value.copy(isLoading = true)
            val updateResult = bookingRepository.updateBooking(cancelled)
            if (updateResult.isFailure) {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to cancel booking: ${updateResult.exceptionOrNull()?.message}"
                )
                return@launch
            }
            com.tribetails.auntieos.data.admin.AuditLog.fire(
                scope            = viewModelScope,
                repository       = auntieRepository,
                actionType       = "REJECT_BOOKING",
                description      = "Cancelled booking for ${auditHousehold(booking.kinfolkName)} (reason: $reason)",
                targetId         = booking.id,
                targetCollection = "enhanced_bookings",
            )
            // 1025/1030: same reasoning as approveBooking above -- the
            // cancellation itself has landed here, whatever the secondary
            // session bridge below does. `cancelBooking` backs BOTH the
            // Pending row's "Reject" button (booking.status == DRAFT, a
            // request never scheduled) and the Scheduled row's "Cancel"
            // button (booking.status == ACCEPTED, a real visit taken off the
            // calendar); `booking` here is still the PRE-transition value, so
            // its status tells us which one this was. Wording matches admin
            // web's BookingActions.tsx ActionDef.confirmedToast exactly
            // (#1030): this used to say "Cancelled {name}." for both cases,
            // drifted from web's own two distinct sentences (REJECT vs
            // CANCEL), the same fix #1009 made for kinfolk saves.
            val who = householdPossessive(booking.kinfolkName)
            val done = if (booking.status == BookingStatus.DRAFT) "$who request is cancelled." else "$who visit is cancelled."
            _state.value = _state.value.copy(bookingActionMessage = done)

            // #1838: the household half of the message is the cancel's own
            // answer, read from the session bridge that made it.
            bridgeCancellationToSession(booking, reason)
                .onSuccess { notice ->
                    // A request turned down (DRAFT) was never a visit anyone was told about.
                    if (booking.status != BookingStatus.DRAFT) {
                        val auntie = readAuntieSignedIn()
                        _state.value = _state.value.copy(
                            bookingActionMessage = withHouseholdLine(done, householdNoticeResultLine(notice, booking.kinfolkName, auntie)),
                        )
                    }
                }
                .onFailure { e ->
                    _state.value = _state.value.copy(
                        errorMessage = "Booking cancelled, but linked session lookup/update failed: ${e.message}"
                    )
                }
            loadBookingsForDateRange()
        }
    }

    fun clearBookingActionMessage() { _state.value = _state.value.copy(bookingActionMessage = null) }

    /**
     * #1576: Mark Completed from the Schedule's visit sheet, the action web
     * Bookings offers beside Cancel. The visit is the linked `kin_care_sessions`
     * row, completed through `transitionBookingStatus` (the only writer the
     * rules allow for a terminal status); the envelope this screen draws then
     * follows with a status-only update. Exactly one linked visit, or it says
     * why not, the same rule a move follows. The server's refusal (the
     * arrival-and-departure rule, an illegal transition) is shown as sent.
     */
    fun markBookingCompleted(booking: EnhancedBooking) {
        if (_state.value.isLoading) return
        _state.value = _state.value.copy(isLoading = true)
        viewModelScope.launch {
            val who = auditHousehold(booking.kinfolkName)
            val sessionIds = findLinkedSessionIds(booking.id).getOrElse { e ->
                _state.value = _state.value.copy(isLoading = false, errorMessage = "Could not look up the visit behind this booking: ${e.message}")
                return@launch
            }
            if (sessionIds.size != 1) {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = if (sessionIds.isEmpty())
                        "No scheduled visit is linked to this booking, so there is nothing to complete."
                    else
                        "This booking has ${sessionIds.size} visits linked to it. Complete each visit from Auntie Time.",
                )
                return@launch
            }
            kinCareRepository.markSessionComplete(sessionIds.first()).fold(
                onSuccess = {
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = auntieRepository,
                        actionType       = "VISIT_COMPLETED",
                        description      = "Completed visit for $who from the Schedule",
                        targetId         = sessionIds.first(),
                        targetCollection = "kin_care_sessions",
                    )
                    val patched = bookingRepository.updateBookingStatus(booking.id, BookingStatus.COMPLETED)
                    _state.value = _state.value.copy(
                        isLoading = false,
                        selectedBooking = null,
                        // Same sentence as web's BookingActions COMPLETE.confirmedToast.
                        bookingActionMessage = "${householdPossessive(booking.kinfolkName)} visit is marked Completed.",
                        errorMessage = patched.exceptionOrNull()?.let {
                            "The visit is completed, but this calendar could not be updated to match: ${it.message}. Refresh to see it."
                        },
                    )
                    loadBookingsForDateRange()
                },
                onFailure = { e ->
                    _state.value = _state.value.copy(isLoading = false, errorMessage = e.message ?: "Could not complete that visit.")
                },
            )
        }
    }

    /**
     * Stage 2 tail: apply ONE transition (APPROVE/REJECT/CANCEL) to many bookings at
     * once via the batchUpdateBookings callable. Fail-loud: the server-reported
     * updated/failed counts are surfaced in [SchedulingState.bulkBookingMessage]; the
     * range refreshes afterward so the sections reflect any applied transitions.
     */
    fun batchUpdateBookings(ids: List<String>, action: String) {
        if (ids.isEmpty() || _state.value.bulkBookingInFlight) return
        _state.value = _state.value.copy(bulkBookingInFlight = true, bulkBookingMessage = null)
        val names = _state.value.bookings.associate { it.id to it.kinfolkName }
        viewModelScope.launch {
            auntieRepository.batchUpdateBookings(ids, action)
                .onSuccess { result ->
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = auntieRepository,
                        actionType       = "BATCH_UPDATE_BOOKINGS",
                        description      = "Batch $action on ${ids.size} booking(s): ${result.updated} updated, ${result.failedCount} failed",
                        targetId         = ids.firstOrNull() ?: "",
                        targetCollection = "kinCares",
                    )
                    // #2283: what each household was told, from the notices the server returned.
                    val auntie = readAuntieSignedIn()
                    val told = bulkNoticeResultLines(result.notices.map { (id, n) -> names[id].orEmpty() to n }, auntie)
                    _state.value = _state.value.copy(
                        bulkBookingInFlight = false,
                        bulkBookingMessage = withHouseholdLine(batchBookingSummary(result), told.joinToString(" ")),
                    )
                    loadBookingsForDateRange()
                }
                .onFailure { e ->
                    _state.value = _state.value.copy(
                        bulkBookingInFlight = false,
                        bulkBookingMessage = "Bulk $action failed: ${e.message}",
                    )
                }
        }
    }

    /**
     * #2283: one answer per household the [bookings] belong to, the confirm lines
     * a single cancel or move would say for each. Asked fresh each time.
     */
    private suspend fun bulkNoticeLinesFor(bookings: List<EnhancedBooking>, key: String): List<String> {
        val auntie = readAuntieSignedIn()
        val households = bookings.distinctBy { it.kinfolkId.trim().ifEmpty { "visit:" + it.id } }
        return bulkNoticeConfirmLines(households.map { it.kinfolkName to householdPreviewFor(it, key) }, auntie)
    }

    /** #2283: a bulk Cancel asks first, and says who each household will be told by. */
    fun askBulkCancel(ids: List<String>) {
        if (ids.isEmpty() || _state.value.bulkBookingInFlight) return
        val byId = _state.value.bookings.associateBy { it.id }
        _state.value = _state.value.copy(pendingBulkCancelIds = ids, bulkCancelNoticeLines = listOf("Checking who will be told."))
        viewModelScope.launch {
            val lines = bulkNoticeLinesFor(ids.mapNotNull { byId[it] }, HouseholdNoticeKeys.CANCEL)
            if (_state.value.pendingBulkCancelIds == ids) _state.value = _state.value.copy(bulkCancelNoticeLines = lines)
        }
    }

    /** #2283: the operator said yes to the bulk Cancel. */
    fun confirmBulkCancel() {
        val ids = _state.value.pendingBulkCancelIds
        _state.value = _state.value.copy(pendingBulkCancelIds = emptyList(), bulkCancelNoticeLines = emptyList())
        batchUpdateBookings(ids, "CANCEL")
    }

    /** #2283: the operator backed out of the bulk Cancel; nothing was written. */
    fun dismissBulkCancel() {
        _state.value = _state.value.copy(pendingBulkCancelIds = emptyList(), bulkCancelNoticeLines = emptyList())
    }
    /** #2031: the declined requests History lists under its own heading. */
    suspend fun listDeclinedRequests() = bookingRepository.listDeclinedBookingRequests()
    fun clearBulkBookingMessage() {
        _state.value = _state.value.copy(bulkBookingMessage = null)
    }

    // ── #397 M16: bulk reschedule ────────────────────────────────────────────

    /**
     * The window each row of the open sheet resolved to, kept so an override
     * retry re-sends the SAME window rather than recomputing it from fields the
     * operator may have since edited.
     *
     * Held here rather than in [SchedulingState] for the same reason
     * [pendingScheduleRetry] is: the screen never renders it. What the screen
     * renders is [BulkRescheduleRow.override], which is what decides whether an
     * offer is drawn at all.
     */
    private val pendingBulkMoves = mutableMapOf<String, Pair<String, String>>()

    /**
     * Open the per-visit review sheet on the current selection.
     *
     * The split into "offered a field" and "not offered one, and here is why"
     * happens HERE, before the sheet draws: a booking the operator ticked must
     * never be silently absent from the sheet. `selectableIds` on this screen
     * deliberately includes DRAFT bookings, and a DRAFT has no visit to move, so
     * this is a normal case rather than an edge one.
     */
    fun openBulkReschedule(bookingIds: Set<String>) {
        val byId = _state.value.bookings.associateBy { it.id }
        val targets = mutableListOf<BulkRescheduleTarget>()
        val skipped = mutableListOf<BulkRescheduleRow>()

        for (id in bookingIds) {
            val booking = byId[id]
            if (booking == null) {
                skipped += BulkRescheduleRow(
                    bookingId = id,
                    name = id,
                    status = BulkRescheduleStatus.SKIPPED,
                    message = "It is no longer on this calendar, so nothing was written.",
                )
                continue
            }
            val name = auditHousehold(booking.kinfolkName)
            if (!bulkRescheduleApplies(booking.status)) {
                skipped += BulkRescheduleRow(
                    bookingId = id,
                    name = name,
                    status = BulkRescheduleStatus.SKIPPED,
                    message = bulkRescheduleSkipReason(booking.status),
                )
                continue
            }
            targets += BulkRescheduleTarget(
                bookingId = id,
                name = name,
                date = rescheduleDatePrefill(booking.startDateTime, businessZoneOf(_state.value.businessSettings.timeZone)),
                time = rescheduleTimePrefill(booking.startDateTime, businessZoneOf(_state.value.businessSettings.timeZone)),
                currentStart = booking.startDateTime,
            )
        }

        pendingBulkMoves.clear()
        _state.value = _state.value.copy(
            bulkRescheduleOpen = true,
            bulkRescheduleTargets = targets,
            bulkRescheduleSkipped = skipped,
            bulkRescheduleResults = emptyList(),
            bulkRescheduleInFlight = false,
            bulkRescheduleNoticeLines = if (targets.isEmpty()) emptyList() else listOf("Checking who will be told."),
        )
        // #2283: who each household will be told by, before anything moves.
        if (targets.isNotEmpty()) {
            val moving = targets.mapNotNull { t -> byId[t.bookingId] }
            viewModelScope.launch {
                val lines = bulkNoticeLinesFor(moving, HouseholdNoticeKeys.CHANGED)
                if (_state.value.bulkRescheduleOpen) _state.value = _state.value.copy(bulkRescheduleNoticeLines = lines)
            }
        }
    }

    /** Close the sheet and forget it. Nothing already written is undone by this. */
    fun closeBulkReschedule() {
        pendingBulkMoves.clear()
        _state.value = _state.value.copy(
            bulkRescheduleOpen = false,
            bulkRescheduleTargets = emptyList(),
            bulkRescheduleSkipped = emptyList(),
            bulkRescheduleResults = emptyList(),
            bulkRescheduleInFlight = false,
            bulkRescheduleNoticeLines = emptyList(),
        )
    }

    /**
     * Move every visit whose row the operator actually changed, one at a time,
     * each to ITS OWN window.
     *
     * SEQUENTIAL, not parallel: each row is a callable write plus a household
     * notification, and firing forty at once on one press is how a bulk surface
     * turns into a load test. A refusal in the middle stops nothing after it,
     * which is the whole reason the result is a list rather than a verdict.
     *
     * THREE KINDS OF ROW NEVER REACH THE SERVER, and each is reported by name:
     * one left blank, one left at exactly the time it already had (a write for a
     * move nobody made would still fire an audit entry and a notification), and
     * one whose date and time cannot be turned into a real instant.
     */
    fun bulkRescheduleVisits(entries: List<BulkRescheduleEntry>) {
        if (_state.value.bulkRescheduleInFlight) return
        val targets = _state.value.bulkRescheduleTargets.associateBy { it.bookingId }
        val bookings = _state.value.bookings.associateBy { it.id }
        _state.value = _state.value.copy(bulkRescheduleInFlight = true)

        viewModelScope.launch {
            val rows = mutableListOf<BulkRescheduleRow>()
            pendingBulkMoves.clear()

            for (entry in entries) {
                val target = targets[entry.bookingId] ?: continue
                val booking = bookings[entry.bookingId]
                if (booking == null) {
                    rows += BulkRescheduleRow(
                        bookingId = entry.bookingId,
                        name = target.name,
                        status = BulkRescheduleStatus.SKIPPED,
                        message = "It is no longer on this calendar, so nothing was written.",
                    )
                    continue
                }
                val date = entry.date.trim()
                val time = entry.time.trim()
                if (date.isBlank() || time.isBlank()) {
                    rows += BulkRescheduleRow(
                        bookingId = entry.bookingId,
                        name = target.name,
                        status = BulkRescheduleStatus.SKIPPED,
                        message = "No new date and time were entered, so this visit was left where it is.",
                    )
                    continue
                }
                if (date == target.date && time == target.time) {
                    rows += BulkRescheduleRow(
                        bookingId = entry.bookingId,
                        name = target.name,
                        status = BulkRescheduleStatus.SKIPPED,
                        message = "Its time is unchanged, so nothing was written.",
                    )
                    continue
                }
                val times = buildRescheduleTimes(date, time, booking.startDateTime, booking.endDateTime)
                if (times == null) {
                    rows += BulkRescheduleRow(
                        bookingId = entry.bookingId,
                        name = target.name,
                        status = BulkRescheduleStatus.SKIPPED,
                        message = "$date $time is not a real date and time, so this visit was left where it is.",
                    )
                    continue
                }
                pendingBulkMoves[entry.bookingId] = times
                rows += rowFor(target, applyVisitMove(booking, times.first, times.second, override = null))
            }

            _state.value = _state.value.copy(
                bulkRescheduleInFlight = false,
                bulkRescheduleResults = rows + _state.value.bulkRescheduleSkipped,
            )
            loadBookingsForDateRange()
        }
    }

    /**
     * Re-send ONE refused visit with the override that refusal offered.
     *
     * OFFERED ONCE. The retry passes `alreadyOverridden = true` through
     * [applyVisitMove], so `overridableScheduleRefusal` returns null on a second
     * refusal and the row loses its button. That is the same rule
     * [retryScheduleWriteWithOverride] follows for the single move, and it is
     * why a company closure (which has no override at all) can never grow one
     * here.
     */
    fun retryBulkRescheduleWithOverride(bookingId: String) {
        if (_state.value.bulkRescheduleInFlight) return
        val row = _state.value.bulkRescheduleResults.firstOrNull { it.bookingId == bookingId } ?: return
        val kind = row.override ?: return
        val times = pendingBulkMoves[bookingId] ?: return
        val booking = _state.value.bookings.firstOrNull { it.id == bookingId } ?: return
        val target = _state.value.bulkRescheduleTargets.firstOrNull { it.bookingId == bookingId } ?: return

        _state.value = _state.value.copy(bulkRescheduleInFlight = true)
        viewModelScope.launch {
            val moved = rowFor(target, applyVisitMove(booking, times.first, times.second, override = kind))
            _state.value = _state.value.copy(
                bulkRescheduleInFlight = false,
                bulkRescheduleResults = _state.value.bulkRescheduleResults.map {
                    if (it.bookingId == bookingId) moved else it
                },
            )
            loadBookingsForDateRange()
        }
    }

    /** One attempted move, as the sheet reports it. */
    private fun rowFor(target: BulkRescheduleTarget, outcome: VisitMoveOutcome): BulkRescheduleRow = when (outcome) {
        is VisitMoveOutcome.Moved -> BulkRescheduleRow(
            bookingId = target.bookingId,
            name = target.name,
            status = BulkRescheduleStatus.MOVED,
            // A move whose envelope patch failed is still a move, and the
            // sentence saying this calendar is stale rides along with it rather
            // than being dropped for being inconvenient.
            // #2283: and what the household was told, from the move's own answer.
            message = withHouseholdLine(
                outcome.staleWarning ?: "Moved.",
                householdNoticeResultLine(outcome.notice, target.name, _state.value.auntieSignedIn),
            ),
        )
        is VisitMoveOutcome.Refused -> BulkRescheduleRow(
            bookingId = target.bookingId,
            name = target.name,
            status = BulkRescheduleStatus.REFUSED,
            message = outcome.message,
            override = outcome.override,
        )
        // Nothing linked, or two things linked. Never sent, so never a refusal.
        is VisitMoveOutcome.NotAttempted -> BulkRescheduleRow(
            bookingId = target.bookingId,
            name = target.name,
            status = BulkRescheduleStatus.SKIPPED,
            message = outcome.message,
        )
    }

    /**
     * Reschedule the selected booking via the Stage-1 rescheduleBooking callable (§A.9).
     * End is preserved from the original visit duration (fallback 30m). Fail-loud on a
     * malformed date/time or a failed write; refreshes the range on success.
     */
    fun rescheduleSelectedBooking(date: String, time: String) {
        val booking = _state.value.selectedBooking ?: return
        val times = buildRescheduleTimes(date, time, booking.startDateTime, booking.endDateTime)
        if (times == null) {
            _state.value = _state.value.copy(
                scheduleWriteError = "Enter a valid date (YYYY-MM-DD) and time (HH:MM).",
                scheduleWriteOverride = null,
            )
            return
        }
        moveVisit(booking, times.first, times.second, override = null, closeDetail = true)
    }

    /**
     * #575: move ONE booking's visit, through the callable, with the overrides
     * the operator is allowed to take.
     *
     * THREE THINGS WERE WRONG HERE AND THEY ARE ONE PROBLEM: this screen renders
     * `enhanced_bookings`, and `rescheduleBooking` writes `kin_care_sessions`.
     *
     *  1. It sent `booking.id` — an `enhanced_bookings` document id — as
     *     `sessionId`, so the callable answered `not-found` and no reschedule
     *     from this phone had ever landed. The link between the two collections
     *     already existed and was already used by the cancellation bridge:
     *     `kin_care_sessions.sourceBookingId`. [findLinkedSessionIds] is that
     *     lookup, reused rather than reinvented.
     *  2. Nothing patched the ENVELOPE afterwards, so even a successful move
     *     would have left this screen drawing the old slot. The server cannot do
     *     it: the envelope stores zoneless local wall clock, the session stores
     *     instants, and turning one into the other needs the operator's zone.
     *     [BookingRepository.updateBookingTimes] writes the two fields that
     *     moved and nothing else — never [BookingRepository.updateBooking],
     *     which rebuilds the whole document from the model.
     *  3. There was no way past a refusal. PR #571 gave the callable a
     *     visit-overlap guard, so a move onto an occupied slot is correctly
     *     refused — and this phone had no "Move anyway", so an android operator
     *     hit a wall where a web operator got a choice. That is what [override]
     *     is, and [ScheduleOverrideKind] decides which flag it becomes.
     *
     * ZERO AND MANY ARE BOTH REFUSED BY NAME. An ACCEPTED booking whose session
     * was never created (approval predating the bridge, or a create that failed)
     * has nothing to move, and saying "no linked visit" is the only honest
     * answer. More than one linked session is a state this screen cannot resolve
     * on the operator's behalf: fanning the same window onto every one of them
     * would stack visits, so it names the count and stops.
     */
    private fun moveVisit(
        booking: EnhancedBooking,
        startIso: String,
        endIso: String,
        override: ScheduleOverrideKind?,
        closeDetail: Boolean,
    ) {
        if (_state.value.scheduleWriteInFlight) return
        _state.value = _state.value.copy(
            scheduleWriteInFlight = true,
            scheduleWriteError = null,
            scheduleWriteOverride = null,
        )
        viewModelScope.launch {
            when (val outcome = applyVisitMove(booking, startIso, endIso, override)) {
                is VisitMoveOutcome.NotAttempted -> failScheduleWrite(outcome.message)
                is VisitMoveOutcome.Moved -> {
                    // #2027: say the move landed, and who it told, from the move's answer.
                    val auntie = readAuntieSignedIn()
                    _state.value = _state.value.copy(
                        scheduleWriteInFlight = false,
                        scheduleWriteError = outcome.staleWarning,
                        scheduleWriteOverride = null,
                        dragState = null,
                        selectedBooking = if (closeDetail) null else _state.value.selectedBooking,
                        bookingActionMessage = withHouseholdLine(
                            "${householdPossessive(booking.kinfolkName)} visit is rescheduled.",
                            householdNoticeResultLine(outcome.notice, booking.kinfolkName, auntie),
                        ),
                    )
                    loadBookingsForDateRange()
                }
                is VisitMoveOutcome.Refused -> {
                    _state.value = _state.value.copy(
                        scheduleWriteInFlight = false,
                        scheduleWriteError = outcome.message,
                        scheduleWriteOverride = outcome.override,
                        dragState = null,
                    )
                    pendingScheduleRetry = PendingScheduleWrite.Move(booking, startIso, endIso, closeDetail)
                }
            }
        }
    }

    /**
     * What became of one attempted move. Three outcomes, never two: a move that
     * was never sent (nothing linked, or two things linked) is not a refusal,
     * and a refusal is not a failure of this app.
     */
    private sealed interface VisitMoveOutcome {
        /**
         * The callable wrote the new window. [staleWarning] is non-null when the
         * envelope patch that follows it did NOT land, which is a fail-loud
         * sentence rather than a silent success: the visit really moved and this
         * calendar is now drawing the old slot.
         */
        data class Moved(val staleWarning: String?, val notice: HouseholdNoticeDto? = null) : VisitMoveOutcome
        /** The server said no, with its own sentence and the override it offers (or none). */
        data class Refused(val message: String, val override: ScheduleOverrideKind?) : VisitMoveOutcome
        /** Nothing reached the server, and the reason is not the server's to give. */
        data class NotAttempted(val message: String) : VisitMoveOutcome
    }

    /**
     * Move ONE booking's visit. The whole write, with no screen state in it:
     * the linked-session lookup, the callable, the envelope patch, and the audit
     * entry.
     *
     * SHARED BY THE SINGLE MOVE AND THE BULK SHEET ON PURPOSE (#397 M16). The
     * detail sheet's Reschedule, the agenda's drag and one row of the bulk sheet
     * are the same write, and the three reasons [moveVisit] documents (the wrong
     * collection's id, the envelope never following, no way past a refusal) are
     * all fixed exactly once here. A bulk loop with its own copy of this
     * sequence would be a fourth place for them to come back.
     *
     * THE ENVELOPE PATCH IS A DIFF, NOT A REBUILD, and must stay one.
     * [BookingRepository.updateBookingTimes] writes the two fields that moved;
     * [BookingRepository.updateBooking] rebuilds the whole document from an
     * in-memory model and would wipe every field this screen never loaded. It is
     * also still needed after PR #650: that change made `rescheduleBooking` move
     * the `kin_care_sessions` row AND the household's `kinCares` envelope copy,
     * and `enhanced_bookings` is a third document the server does not touch.
     */
    private suspend fun applyVisitMove(
        booking: EnhancedBooking,
        startIso: String,
        endIso: String,
        override: ScheduleOverrideKind?,
    ): VisitMoveOutcome {
        // #1574: a visit is never moved into the past. Said here, before the
        // lookup or the callable, for the detail sheet, the drag and every bulk
        // row alike; the server refuses the same move with the same sentence.
        com.tribetails.auntieos.domain.rescheduleIntoPastRefusal(startIso, businessNow())?.let {
            return VisitMoveOutcome.NotAttempted(it)
        }
        val sessionIds = findLinkedSessionIds(booking.id).getOrElse { e ->
            return VisitMoveOutcome.NotAttempted("Could not look up the visit behind this booking: ${e.message}")
        }
        if (sessionIds.isEmpty()) {
            return VisitMoveOutcome.NotAttempted(
                "No scheduled visit is linked to this booking, so there is nothing to move. " +
                    "Confirm the booking first: approving it is what creates the visit.",
            )
        }
        if (sessionIds.size > 1) {
            return VisitMoveOutcome.NotAttempted(
                "This booking has ${sessionIds.size} visits linked to it, and moving them all to " +
                    "the same window would stack them. Move each visit from its own record.",
            )
        }
        val sessionId = sessionIds.first()

        return kinCareRepository.rescheduleBooking(
            sessionId = sessionId,
            startTime = startIso,
            endTime = endIso,
            overrideBusyConflict = override == ScheduleOverrideKind.BUSY,
            overrideVisitConflict = override == ScheduleOverrideKind.VISIT,
        ).fold(
            onSuccess = { notice ->
                // The visit moved; the envelope this screen draws has to follow,
                // or the calendar keeps showing the old slot.
                val patched = bookingRepository.updateBookingTimes(booking.id, startIso, endIso)
                // No line from here (#2162): `rescheduleBooking` writes the
                // RESCHEDULE_BOOKING line itself (and the override line when one
                // was used), and the server refuses a client copy of that kind.
                VisitMoveOutcome.Moved(
                    notice = notice,
                    staleWarning = patched.exceptionOrNull()?.let {
                        // Fail loud rather than quietly: the visit really did
                        // move, and this screen is now showing a stale window.
                        "The visit moved, but this calendar could not be updated to match: ${it.message}. Refresh to see the new time."
                    },
                )
            },
            onFailure = { e ->
                val code = (e as? BookingRequestRefusedException)?.code
                VisitMoveOutcome.Refused(
                    message = e.message ?: "That visit could not be moved.",
                    override = overridableScheduleRefusal(code, alreadyOverridden = override != null),
                )
            },
        )
    }

    /** One refusal that never reached the server: same banner, never a retry button. */
    private fun failScheduleWrite(message: String) {
        pendingScheduleRetry = null
        _state.value = _state.value.copy(
            scheduleWriteInFlight = false,
            scheduleWriteError = message,
            scheduleWriteOverride = null,
            dragState = null,
        )
    }

    /**
     * The write a "Block anyway" / "Move anyway" press re-sends.
     *
     * Held here rather than in [SchedulingState] because it is not something the
     * screen renders: the screen renders [SchedulingState.scheduleWriteOverride],
     * which is what decides whether the button is drawn at all.
     */
    private sealed interface PendingScheduleWrite {
        data class Block(val window: BlockWindow, val editingSlotId: String? = null) : PendingScheduleWrite
        data class Move(
            val booking: EnhancedBooking,
            val startIso: String,
            val endIso: String,
            val closeDetail: Boolean,
        ) : PendingScheduleWrite
    }

    private var pendingScheduleRetry: PendingScheduleWrite? = null

    /**
     * Take the override the last refusal offered, and only that one.
     *
     * A no-op when [SchedulingState.scheduleWriteOverride] is null, which is the
     * whole point: a company closure and a Google Calendar mirror leave it null,
     * so there is nothing here for a stray press to send. The retry is offered
     * once — the refusal that comes back from it carries
     * `alreadyOverridden = true` into `overridableScheduleRefusal`, which
     * returns null, so the same losing move is never offered twice.
     */
    fun retryScheduleWriteWithOverride() {
        val kind = _state.value.scheduleWriteOverride ?: return
        when (val pending = pendingScheduleRetry) {
            is PendingScheduleWrite.Block ->
                submitBlock(pending.window, overrideVisitConflict = true, editingSlotId = pending.editingSlotId)
            is PendingScheduleWrite.Move ->
                moveVisit(pending.booking, pending.startIso, pending.endIso, override = kind, closeDetail = pending.closeDetail)
            null -> Unit
        }
    }

    /** Dismiss the schedule-write banner. Clears the retry with it: the offer goes when the sentence does. */
    fun clearScheduleWriteFeedback() {
        pendingScheduleRetry = null
        _state.value = _state.value.copy(scheduleWriteError = null, scheduleWriteOverride = null)
    }

    // === Drag & Drop Functions ===

    fun startDragBooking(booking: EnhancedBooking, newStartTime: LocalDateTime) {
        val duration = try {
            val start = LocalDateTime.parse(booking.startDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
            val end = LocalDateTime.parse(booking.endDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
            java.time.Duration.between(start, end)
        } catch (e: Exception) {
            java.time.Duration.ofHours(1) // Default duration
        }

        val newEndTime = newStartTime.plus(duration)

        _state.value = _state.value.copy(
            dragState = DragState(
                draggedBooking = booking,
                newStartTime = newStartTime,
                newEndTime = newEndTime
            )
        )
    }

    fun updateDragPosition(newStartTime: LocalDateTime) {
        val currentDragState = _state.value.dragState ?: return

        val duration = try {
            java.time.Duration.between(
                LocalDateTime.parse(currentDragState.draggedBooking.startDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME),
                LocalDateTime.parse(currentDragState.draggedBooking.endDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
            )
        } catch (e: Exception) {
            java.time.Duration.ofHours(1)
        }

        val newEndTime = newStartTime.plus(duration)

        _state.value = _state.value.copy(
            dragState = currentDragState.copy(
                newStartTime = newStartTime,
                newEndTime = newEndTime
            )
        )
    }

    /**
     * #575: a dropped drag is a reschedule, and goes down the SAME path the
     * detail sheet's Reschedule form does.
     *
     * WHAT IT USED TO DO: build a whole [EnhancedBooking] with new times and
     * hand it to [updateBooking], which bare-`set()`s the envelope document
     * straight from the client. That wrote no session at all, so the visit
     * itself never moved; it ran none of the server's guards (a closed day, a
     * Google busy import, a visit already in the slot); and it was a
     * whole-document replace built from screen state, which is the rebuild-write
     * this repo has been bitten by before.
     *
     * A DROP BACK WHERE THE VISIT ALREADY WAS WRITES NOTHING — no callable, no
     * audit entry, no "rescheduled" event for a move nobody made. Web's
     * `isNoOpDrop` makes the same call for the same reason.
     */
    fun completeDrag() {
        val dragState = _state.value.dragState ?: return
        val startIso = dragState.newStartTime.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME)
        val endIso = dragState.newEndTime.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME)
        val booking = dragState.draggedBooking
        if (startIso == booking.startDateTime) {
            _state.value = _state.value.copy(dragState = null)
            return
        }
        // #1574: a drop onto an hour that has passed is refused at once, not asked about.
        com.tribetails.auntieos.domain.rescheduleIntoPastRefusal(startIso, businessNow())?.let {
            _state.value = _state.value.copy(dragState = null)
            failScheduleWrite(it)
            return
        }
        // #2027: a drag is easy to make by accident and tells the household, so
        // it asks first, with who will be told.
        _state.value = _state.value.copy(
            pendingMove = PendingMove(booking, startIso, endIso),
            movePreview = HouseholdNoticePreview.Checking,
        )
        viewModelScope.launch {
            val preview = householdPreviewFor(booking, HouseholdNoticeKeys.CHANGED)
            if (_state.value.pendingMove?.booking?.id == booking.id) _state.value = _state.value.copy(movePreview = preview)
        }
    }

    /** #2027: "Move visit" on the drag's question. */
    fun confirmMove() {
        val move = _state.value.pendingMove ?: return
        _state.value = _state.value.copy(pendingMove = null)
        moveVisit(move.booking, move.startIso, move.endIso, override = null, closeDetail = false)
    }

    /** #2027: "Keep it where it was": nothing is written, and the block snaps back. */
    fun dismissMove() {
        _state.value = _state.value.copy(pendingMove = null, dragState = null)
    }

    fun cancelDrag() {
        _state.value = _state.value.copy(dragState = null)
    }

    // === Time Slot Management ===

    /**
     * #574: block a window, validating what the operator typed BEFORE anything
     * goes out, then writing through `createBlockedTimeSlot`.
     *
     * The old path took a already-parsed `LocalDate` and two unchecked strings,
     * and the screen that fed it fell back to `LocalDate.now()` whenever the
     * date would not parse — so a typo blocked out TODAY, silently, on a day the
     * operator may well be working. Every refusal [resolveBlockWindow] can
     * return is a defect that shipped; the parse now lives in one place both
     * block-time surfaces call.
     */
    fun blockTimeSlot(
        dateText: String,
        startTime: String,
        endTime: String,
        reason: String,
        mode: BlockMode = BlockMode.TIME_BLOCK,
        /** #2025: set to change this existing block instead of making a new one. */
        editingSlotId: String? = null,
    ) {
        // #1155: the window is read on the business clock, not the phone's.
        val zone = businessZoneOf(_state.value.businessSettings.timeZone)
        when (val resolved = resolveBlockWindow(dateText, startTime, endTime, reason, mode, zone)) {
            is BlockWindowResult.Problem -> failScheduleWrite(resolved.message)
            is BlockWindowResult.Ok ->
                submitBlock(resolved.window, overrideVisitConflict = false, editingSlotId = editingSlotId)
        }
    }

    private fun submitBlock(window: BlockWindow, overrideVisitConflict: Boolean, editingSlotId: String? = null) {
        if (editingSlotId != null) {
            submitBlockEdit(editingSlotId, window, overrideVisitConflict)
            return
        }
        if (_state.value.scheduleWriteInFlight) return
        _state.value = _state.value.copy(
            scheduleWriteInFlight = true,
            scheduleWriteError = null,
            scheduleWriteOverride = null,
        )
        viewModelScope.launch {
            bookingRepository.createBlockedTimeSlot(
                date = window.date,
                startTime = window.startTime,
                endTime = window.endTime,
                notes = window.notes.ifBlank { "Blocked" },
                startTimeMs = window.startTimeMs,
                endTimeMs = window.endTimeMs,
                overrideVisitConflict = overrideVisitConflict,
            ).onSuccess { docId ->
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = auntieRepository,
                    actionType       = "BLOCK_TIME_SLOT",
                    description      = "Blocked ${window.date} ${window.startTime}-${window.endTime}" +
                        (if (window.notes.isNotBlank()) " (${window.notes})" else "") +
                        (if (overrideVisitConflict) " (override: visit conflict)" else ""),
                    targetId         = docId,
                    targetCollection = "booking_time_slots",
                )
                pendingScheduleRetry = null
                _state.value = _state.value.copy(
                    scheduleWriteInFlight = false,
                    scheduleWriteError = null,
                    scheduleWriteOverride = null,
                )
                loadBookingsForDateRange()
            }.onFailure { e ->
                val code = (e as? BookingRequestRefusedException)?.code
                _state.value = _state.value.copy(
                    scheduleWriteInFlight = false,
                    scheduleWriteError = e.message ?: "That time could not be blocked.",
                    // Narrowed to the VISIT clash on purpose: `createBlockedTimeSlot`
                    // has no busy-import guard and therefore no `overrideBusyConflict`
                    // argument, so a "Block anyway" for that code would re-send the
                    // identical request. Same narrowing the web dialog makes.
                    scheduleWriteOverride = overridableScheduleRefusal(code, alreadyOverridden = overrideVisitConflict)
                        ?.takeIf { it == ScheduleOverrideKind.VISIT },
                )
                pendingScheduleRetry = PendingScheduleWrite.Block(window)
            }
        }
    }

    /** #2025: the edit half of [submitBlock], through `updateBlockedTimeSlot`. */
    private fun submitBlockEdit(slotId: String, window: BlockWindow, overrideVisitConflict: Boolean) {
        if (_state.value.scheduleWriteInFlight) return
        _state.value = _state.value.copy(
            scheduleWriteInFlight = true,
            scheduleWriteError = null,
            scheduleWriteOverride = null,
        )
        viewModelScope.launch {
            bookingRepository.updateBlockedTimeSlot(
                slotId = slotId,
                date = window.date,
                startTime = window.startTime,
                endTime = window.endTime,
                notes = window.notes,
                startTimeMs = window.startTimeMs,
                endTimeMs = window.endTimeMs,
                overrideVisitConflict = overrideVisitConflict,
            ).onSuccess {
                pendingScheduleRetry = null
                _state.value = _state.value.copy(
                    scheduleWriteInFlight = false,
                    scheduleWriteError = null,
                    scheduleWriteOverride = null,
                )
                loadBookingsForDateRange()
            }.onFailure { e ->
                val code = (e as? BookingRequestRefusedException)?.code
                _state.value = _state.value.copy(
                    scheduleWriteInFlight = false,
                    scheduleWriteError = e.message ?: "That change could not be saved.",
                    scheduleWriteOverride = overridableScheduleRefusal(code, alreadyOverridden = overrideVisitConflict)
                        ?.takeIf { it == ScheduleOverrideKind.VISIT },
                )
                pendingScheduleRetry = PendingScheduleWrite.Block(window, editingSlotId = slotId)
            }
        }
    }

    /**
     * #574: unblock a window, THROUGH the callable.
     *
     * This used to be a client `booking_time_slots/{id}.delete()`, denied by
     * `firestore.rules` on every tap it ever took. A Google Calendar mirror is
     * refused by the server (the next sync writes it straight back) and the two
     * lists that draw Unblock no longer offer it on those rows at all, so the
     * refusal is a backstop rather than the operator's first news of it.
     */
    fun unblockTimeSlot(timeSlotId: String) {
        if (_state.value.scheduleWriteInFlight) return
        _state.value = _state.value.copy(
            scheduleWriteInFlight = true,
            scheduleWriteError = null,
            scheduleWriteOverride = null,
        )
        viewModelScope.launch {
            bookingRepository.deleteBlockedTimeSlot(timeSlotId)
                .onSuccess {
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = auntieRepository,
                        actionType       = "UNBLOCK_TIME_SLOT",
                        description      = "Unblocked time slot",
                        targetId         = timeSlotId,
                        targetCollection = "booking_time_slots",
                    )
                    pendingScheduleRetry = null
                    _state.value = _state.value.copy(scheduleWriteInFlight = false)
                    loadBookingsForDateRange()
                }
                .onFailure { e ->
                    // No override exists for either refusal this can return
                    // (a Google mirror, a missing document), so no retry is offered.
                    pendingScheduleRetry = null
                    _state.value = _state.value.copy(
                        scheduleWriteInFlight = false,
                        scheduleWriteError = e.message ?: "That block could not be removed.",
                        scheduleWriteOverride = null,
                    )
                }
        }
    }

    /**
     * Slice 8: trigger the server-side Google Calendar busy import. The Cloud
     * Function reads the shared calendar via ADC and writes the BLOCKED slots, so
     * the client only invokes the callable and surfaces the outcome. The server's
     * fail-loud message (which NAMES the sync service account when the calendar is
     * not shared) is routed verbatim into [SchedulingState.errorMessage].
     */
    fun importGoogleBusyEvents(lookAheadDays: Int = 30) {
        viewModelScope.launch {
            // The callable resolves the calendar id server-side from the SAVED
            // business_settings value, so this checks the saved one, not a draft
            // still in the field. Refusing here means a typo can never come back
            // as "Imported 0 busy blocks", which reads as an empty calendar.
            // The callable enforces the same rule; this only saves a round trip.
            val problem = calendarIdProblem(_state.value.businessSettings.calendarSyncId)
            if (problem != null) {
                _state.value = _state.value.copy(
                    isLoading = false,
                    calendarSyncMessage = null,
                    errorMessage = problem
                )
                return@launch
            }
            _state.value = _state.value.copy(isLoading = true, errorMessage = null, calendarSyncMessage = null)
            val result = bookingRepository.syncGoogleBusyEventsViaServer(lookAheadDays)
            // Re-read the receipt either way: the server stamps a FAILED run too,
            // and that stamp is what the card shows after the transient banner is
            // dismissed or the screen is left and reopened.
            val run = auntieRepository.getCalendarSyncRun().getOrNull()
            if (result.isSuccess) {
                val importedCount = result.getOrNull() ?: 0
                loadBookingsForDateRange()
                _state.value = _state.value.copy(
                    isLoading = false,
                    calendarSyncRun = run,
                    calendarSyncMessage = "Imported $importedCount busy blocks."
                )
                Log.d("EnhancedSchedulingViewModel", "Server imported $importedCount busy events")
            } else {
                _state.value = _state.value.copy(
                    isLoading = false,
                    calendarSyncRun = run,
                    errorMessage = result.exceptionOrNull()?.message
                        ?: "Failed to import Google busy events."
                )
            }
        }
    }

    /** Clears the transient calendar-sync feedback (success + error). */
    fun clearCalendarSyncFeedback() {
        _state.value = _state.value.copy(calendarSyncMessage = null, errorMessage = null, calendarSyncIdSaved = false)
    }

    /**
     * Front-facing Google Calendar id setup. Persists [calendarSyncId] onto the
     * business_settings doc via AuntieRepository so the server-side sync resolves
     * the admin-entered id (no operator secret needed). Trims input; fail-loud on
     * a failed write. Auth model is unchanged: the admin still shares the calendar
     * with the pinned sync service account.
     */
    fun saveCalendarSyncId(calendarSyncId: String) {
        viewModelScope.launch {
            // Refuse a shape that cannot work before it reaches the doc. Saving
            // it would leave the sync pointed at nothing and reporting success
            // with zero imports, which is indistinguishable from a clear
            // calendar. Mirrors the callable's own rule (CalendarSyncId.kt).
            val problem = calendarIdProblem(calendarSyncId)
            if (problem != null) {
                _state.value = _state.value.copy(
                    isLoading = false,
                    calendarSyncIdSaved = false,
                    errorMessage = problem
                )
                return@launch
            }
            _state.value = _state.value.copy(isLoading = true, errorMessage = null, calendarSyncIdSaved = false)
            val updated = _state.value.businessSettings.copy(calendarSyncId = calendarSyncId.trim())
            val result = saveSettingsDiff(updated)
            if (result.isSuccess) {
                // ONLY when a write actually went out. Re-saving the id the doc
                // already holds diffs to nothing and sends nothing, and an audit
                // entry for it would claim a change that never happened - the
                // same lie a moved `updatedAt` tells, one collection over.
                if (result.getOrDefault(false)) {
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = auntieRepository,
                        actionType       = "UPDATE_BUSINESS_SETTINGS",
                        description      = "Set Google Calendar sync id",
                        targetId         = "business_settings",
                        targetCollection = "business_settings",
                    )
                }
                _state.value = _state.value.copy(
                    isLoading = false,
                    businessSettings = updated,
                    calendarSyncIdSaved = true
                )
            } else {
                _state.value = _state.value.copy(
                    isLoading = false,
                    errorMessage = "Failed to save calendar id: ${result.exceptionOrNull()?.message}"
                )
            }
        }
    }

    // === Google Calendar over OAuth (Task 7.2) ===
    //
    // A DIFFERENT FEATURE from the free/busy sync above (saveCalendarSyncId /
    // importGoogleBusyEvents), sharing nothing but the word calendar. See
    // GoogleCalendarTargets.kt and CALLABLE_CONTRACT.md.

    private fun gcalUpdate(update: (GoogleCalendarUiState) -> GoogleCalendarUiState) {
        _state.value = _state.value.copy(googleCalendar = update(_state.value.googleCalendar))
    }

    /** Loads the current connection + free/busy target. Safe to call repeatedly (screen open, resume). */
    fun loadGoogleCalendarState() {
        gcalUpdate { it.copy(loadingConnection = true, error = null) }
        viewModelScope.launch {
            bookingRepository.getGoogleCalendarConnection()
                .onSuccess { result ->
                    gcalUpdate {
                        it.copy(
                            loadingConnection = false,
                            connection = result.connection,
                            freeBusyCalendarId = result.freeBusyCalendarId,
                            redirectUri = result.redirectUri.ifBlank { it.redirectUri },
                        )
                    }
                    if (result.connection.connected) refreshGoogleCalendars()
                }
                .onFailure { e ->
                    gcalUpdate {
                        it.copy(
                            loadingConnection = false,
                            error = e.message ?: "Couldn't load the Google Calendar connection.",
                        )
                    }
                }
        }
    }

    /** Re-reads only the connection doc (receipt fields, disconnect/error state), no calendar list refresh. */
    private fun refreshGoogleCalendarConnectionOnly() {
        viewModelScope.launch {
            bookingRepository.getGoogleCalendarConnection().onSuccess { result ->
                gcalUpdate {
                    it.copy(connection = result.connection, freeBusyCalendarId = result.freeBusyCalendarId)
                }
            }
        }
    }

    /**
     * Starts the OAuth flow: mints the consent URL and sets [GoogleCalendarUiState.pendingAuthUrl]
     * for the screen to open in a browser, then begins polling for the outcome.
     * On failure (most commonly `google_oauth_not_configured`) the server's
     * message is routed verbatim: it names the missing secret and the exact
     * `firebase functions:secrets:set` command, which is the whole point of
     * that message and must not be replaced with a summary.
     */
    fun connectGoogleCalendar() {
        if (_state.value.googleCalendar.connecting || _state.value.googleCalendar.polling) return
        gcalUpdate { it.copy(connecting = true, error = null, pollTimedOut = false) }
        viewModelScope.launch {
            bookingRepository.startGoogleCalendarConnect()
                .onSuccess { start ->
                    gcalUpdate {
                        it.copy(
                            connecting = false,
                            pendingAuthUrl = start.authUrl,
                            redirectUri = start.redirectUri.ifBlank { it.redirectUri },
                        )
                    }
                    pollForGoogleCalendarConnection()
                }
                .onFailure { e ->
                    gcalUpdate {
                        it.copy(
                            connecting = false,
                            error = e.message ?: "Couldn't start the Google Calendar connection.",
                        )
                    }
                }
        }
    }

    /**
     * Consumed by the screen the instant it has launched the browser for
     * [GoogleCalendarUiState.pendingAuthUrl], so a later recomposition (a
     * rotation, another state update while the tab is open) can never
     * re-launch the same one-time consent URL a second time.
     */
    fun consumeGoogleCalendarAuthUrl() {
        gcalUpdate { it.copy(pendingAuthUrl = null) }
    }

    /**
     * Polls [BookingRepository.getGoogleCalendarConnection] every
     * [GOOGLE_CALENDAR_POLL_INTERVAL_MS] for up to [GOOGLE_CALENDAR_POLL_MAX_ATTEMPTS]
     * attempts (~2 minutes), because the consent screen runs in a window this
     * app cannot read the result of directly.
     *
     * NEVER CLAIMS SUCCESS IT HAS NOT OBSERVED: the loop only reports connected
     * on a poll response whose `connection.connected` is actually true. If the
     * window ends first, [GoogleCalendarUiState.pollTimedOut] is set and
     * whatever `connectLastError` the callback itself stamped (a declined
     * consent, an exchange failure) is surfaced, because the server records
     * that receipt precisely for this moment: the window that started the flow
     * cannot read the callback's own outcome any other way.
     */
    private fun pollForGoogleCalendarConnection() {
        viewModelScope.launch {
            gcalUpdate { it.copy(polling = true, pollTimedOut = false) }
            repeat(GOOGLE_CALENDAR_POLL_MAX_ATTEMPTS) { _ ->
                delay(GOOGLE_CALENDAR_POLL_INTERVAL_MS)
                val result = bookingRepository.getGoogleCalendarConnection().getOrNull()
                if (result != null) {
                    gcalUpdate {
                        it.copy(connection = result.connection, freeBusyCalendarId = result.freeBusyCalendarId)
                    }
                    if (result.connection.connected) {
                        gcalUpdate { it.copy(polling = false) }
                        refreshGoogleCalendars()
                        return@launch
                    }
                }
            }
            val lastError = _state.value.googleCalendar.connection?.connectLastError?.takeIf { it.isNotBlank() }
            gcalUpdate { it.copy(polling = false, pollTimedOut = true, error = lastError) }
        }
    }

    /** Calendars on the connected account, for the picker. */
    fun refreshGoogleCalendars() {
        if (_state.value.googleCalendar.loadingCalendars) return
        gcalUpdate { it.copy(loadingCalendars = true, error = null) }
        viewModelScope.launch {
            bookingRepository.listGoogleCalendars()
                .onSuccess { result ->
                    gcalUpdate {
                        it.copy(
                            loadingCalendars = false,
                            calendars = result.calendars,
                            connection = result.connection,
                            freeBusyCalendarId = result.freeBusyCalendarId,
                            error = null,
                        )
                    }
                }
                .onFailure { e ->
                    gcalUpdate {
                        it.copy(
                            loadingCalendars = false,
                            error = e.message ?: "Couldn't list the calendars on this account.",
                        )
                    }
                }
        }
    }
    /**
     * Saves the write target. [writeCalendarProblem] (GoogleCalendarTargets.kt)
     * is checked here first so an echo-loop pick is refused before the round
     * trip; the callable enforces the same rule and its message is what
     * surfaces if this mirror ever disagrees with it.
     */
    fun saveGoogleCalendarTargets(writeCalendarId: String, enabledCalendarIds: List<String>) {
        val gcal = _state.value.googleCalendar
        if (gcal.savingTargets) return
        val problem = writeCalendarProblem(writeCalendarId, gcal.freeBusyCalendarId, gcal.connection?.googleAccountEmail ?: "")
        if (problem != null) {
            gcalUpdate { it.copy(error = problem) }
            return
        }
        gcalUpdate { it.copy(savingTargets = true, error = null) }
        viewModelScope.launch {
            bookingRepository.setGoogleCalendarTargets(writeCalendarId, enabledCalendarIds)
                .onSuccess { connection ->
                    gcalUpdate { it.copy(savingTargets = false, connection = connection) }
                }
                .onFailure { e ->
                    gcalUpdate {
                        it.copy(savingTargets = false, error = e.message ?: "Couldn't save the calendar target.")
                    }
                }
        }
    }

    /**
     * Pushes upcoming visits to the connected calendar. The connection's
     * receipt fields are re-read afterward EITHER WAY: a failed push is
     * stamped server-side too, and that stamp is what the card shows after the
     * transient error banner is dismissed or the screen is reopened, same
     * reasoning as 7.1's importGoogleBusyEvents.
     */
    fun pushGoogleCalendarVisits(lookAheadDays: Int = 30) {
        val gcal = _state.value.googleCalendar
        if (gcal.pushing) return
        gcalUpdate { it.copy(pushing = true, error = null) }
        viewModelScope.launch {
            bookingRepository.pushVisitsToGoogleCalendar(lookAheadDays)
                .onSuccess { result ->
                    gcalUpdate { it.copy(pushing = false, pushSkipped = result.skipped) }
                    refreshGoogleCalendarConnectionOnly()
                }
                .onFailure { e ->
                    gcalUpdate {
                        it.copy(pushing = false, error = e.message ?: "Couldn't push visits to Google Calendar.")
                    }
                    refreshGoogleCalendarConnectionOnly()
                }
        }
    }

    /**
     * Retries ONE visit the automatic lifecycle sync could not write (issue
     * #397).
     *
     * WHY THIS EXISTS AT ALL. `onKinCareSessionCalendarSync` deliberately does
     * not rethrow, because Firestore would retry it and retrying a calendar
     * write whose first attempt may already have created an event is how one
     * visit becomes four. Recovery is therefore a human act, and this is it.
     * Without it the only way to retry would be to edit the booking into
     * re-triggering itself, which is asking an operator to fake a change to a
     * real visit to work around our plumbing.
     *
     * The connection is re-read either way, exactly as the bulk push does: the
     * server stamps the outcome, and that stamp is what the card shows after a
     * transient banner is gone or the screen is reopened.
     */
    fun retryGoogleCalendarVisitSync(sessionId: String) {
        val gcal = _state.value.googleCalendar
        if (gcal.retryingVisitSync || sessionId.isBlank()) return
        gcalUpdate { it.copy(retryingVisitSync = true, visitSyncNote = null, error = null) }
        viewModelScope.launch {
            bookingRepository.syncVisitToGoogleCalendar(sessionId)
                .onSuccess { result ->
                    gcalUpdate {
                        it.copy(
                            retryingVisitSync = false,
                            // A SKIP is reported as a skip, never as a success.
                            // "Nothing was written" and "it is on the calendar"
                            // are different facts, and the reason names what
                            // the operator has to fix.
                            visitSyncNote = if (result.action == "skipped") {
                                "Nothing was written for that visit. ${result.reason}"
                            } else {
                                "That visit is on the calendar now (${result.action})."
                            },
                        )
                    }
                    refreshGoogleCalendarConnectionOnly()
                }
                .onFailure { e ->
                    // FAIL LOUD with the SERVER's message: it names the actual
                    // remedy (reconnect, pick another calendar, add an end
                    // time), and a friendly "Couldn't sync" would delete the
                    // only text that says what to do next.
                    gcalUpdate {
                        it.copy(
                            retryingVisitSync = false,
                            error = e.message ?: "Couldn't sync that visit to Google Calendar.",
                        )
                    }
                    refreshGoogleCalendarConnectionOnly()
                }
        }
    }

    fun clearGoogleCalendarVisitSyncNote() {
        gcalUpdate { it.copy(visitSyncNote = null) }
    }

    /**
     * Revokes at Google, then clears our copy. Does NOT remove any event
     * already written to Google; the server holds no delete-on-disconnect step
     * and the UI copy says so plainly. If Google did not confirm the revoke,
     * [GoogleCalendarDisconnectResult.revokeError] is surfaced rather than a
     * clean "disconnected" message, because AuntieOS may still be listed as
     * having access on the operator's Google account.
     */
    fun disconnectGoogleCalendar() {
        val gcal = _state.value.googleCalendar
        if (gcal.disconnecting) return
        gcalUpdate { it.copy(disconnecting = true, error = null) }
        viewModelScope.launch {
            bookingRepository.disconnectGoogleCalendar()
                .onSuccess { result ->
                    gcalUpdate {
                        it.copy(
                            disconnecting = false,
                            connection = result.connection,
                            calendars = emptyList(),
                            error = if (result.revoked) null else result.revokeError,
                        )
                    }
                }
                .onFailure { e ->
                    gcalUpdate {
                        it.copy(disconnecting = false, error = e.message ?: "Couldn't disconnect Google Calendar.")
                    }
                }
        }
    }

    fun clearGoogleCalendarError() {
        gcalUpdate { it.copy(error = null) }
    }

    // === Dialog Management ===

    fun showAddBookingDialog() {
        _state.value = _state.value.copy(showAddBookingDialog = true)
    }

    fun hideAddBookingDialog() {
        // #2403: this form draws the same Kin list as New booking, so closing it
        // drops the list and any answer still on the way.
        kinRosterAsk++
        _state.value = _state.value.copy(
            showAddBookingDialog = false,
            newRequestKin = emptyList(),
            newRequestChooseKin = false,
            newRequestKinError = null,
            newRequestKinLoading = false,
        )
    }

    fun showNewRequestDialog() {
        _state.value = _state.value.copy(
            showNewRequestDialog = true,
            newRequestError = null,
            newRequestBusyOverridable = false,
        )
    }

    fun hideNewRequestDialog() {
        if (_state.value.newRequestInFlight) return
        kinRosterAsk++
        _state.value = _state.value.copy(
            showNewRequestDialog = false,
            newRequestError = null,
            newRequestBusyOverridable = false,
            newRequestKin = emptyList(),
            newRequestChooseKin = false,
            newRequestKinError = null,
            newRequestKinLoading = false,
        )
    }

    /**
     * The Kin a visit for [kinfolkId] covers, for New booking's step 1 and the
     * Schedule's New Booking form (#1822, #1862).
     *
     * The server's roster (`getHouseholdKinRoster`), never this app's own read
     * of the admin Kin records: the server stores that roster on the visit, so
     * the form names the Kin the visit will carry. It also says whether Kin
     * can be chosen at all; by default every visit covers every Kin.
     *
     * A blank id (the operator cleared the household) empties the list rather
     * than asking about nobody.
     *
     * #2403: only the latest ask may write. Picking a second household before
     * the first answer is back used to apply both in arrival order, so the form
     * could list one household's Kin under another. Each ask takes a number,
     * and an answer whose number is no longer current is dropped whole: the
     * newer ask owns the list, the error and the loading cue. A number rather
     * than the household id, so picking the first household again cannot let
     * its earlier answer in, and rather than cancelling alone, because a call
     * already on the wire can still come back.
     */
    fun loadKinForNewRequest(kinfolkId: String) {
        val ask = ++kinRosterAsk
        kinRosterJob?.cancel()
        if (kinfolkId.isBlank()) {
            _state.value = _state.value.copy(
                newRequestKin = emptyList(),
                newRequestChooseKin = false,
                newRequestKinLoading = false,
                newRequestKinError = null,
            )
            return
        }
        _state.value = _state.value.copy(
            newRequestKin = emptyList(),
            newRequestChooseKin = false,
            newRequestKinLoading = true,
            newRequestKinError = null,
        )
        kinRosterJob = viewModelScope.launch {
            val answer = kinCareRepository.getHouseholdKinRoster(kinfolkId)
            if (ask != kinRosterAsk) return@launch
            answer
                .onSuccess { roster ->
                    _state.value = _state.value.copy(
                        newRequestKin = roster.kin,
                        newRequestChooseKin = roster.chooseKin,
                        newRequestKinLoading = false,
                        newRequestKinError = null,
                    )
                }
                .onFailure {
                    // Plain words, never the server's reason: the office can do
                    // nothing with it, and the visit is booked all the same.
                    _state.value = _state.value.copy(
                        newRequestKin = emptyList(),
                        newRequestChooseKin = false,
                        newRequestKinLoading = false,
                        newRequestKinError =
                            "The Kin of this household could not be loaded. The visit still covers every Kin in the home.",
                    )
                }
        }
    }

    /** #2403: the number of the latest Kin ask, or of the close that ended it. */
    private var kinRosterAsk = 0
    private var kinRosterJob: kotlinx.coroutines.Job? = null

    /**
     * AO-25: create a multi-date / recurring booking REQUEST via
     * [BookingRepository.createMultiDateBookingRequest]. On success the request
     * enters the Incoming-requests queue ([incomingKinCareRequestsStream], a live
     * listener, so the new envelope appears without a manual refresh); the dialog
     * closes and [seriesActionMessage] reports the count. Fail-loud on rejection.
     */
    fun createBookingRequest(
        kinfolkId: String,
        visits: List<com.tribetails.auntieos.data.repository.NewBookingVisit>,
        /** #1626: the wizard's private note, staff-only (see [BookingWizardSubmission.staffNotes]). */
        staffNotes: String?,
        pattern: String,
        weeklyDays: List<Int>?,
        overrideBusyConflict: Boolean = false,
        // D1: the three fields the five-step wizard added. Defaulted to null so
        // the AO-25 call shape stays valid and the callable keeps receiving the
        // same payload it always did from any caller that has no wizard.
        kinIds: List<String>? = null,
        billing: CreateMultiDateBookingRequestArgsBilling? = null,
        communication: CreateMultiDateBookingRequestArgsCommunication? = null,
    ) {
        if (_state.value.newRequestInFlight) return
        _state.value = _state.value.copy(
            newRequestInFlight = true,
            newRequestError = null,
            newRequestBusyOverridable = false,
        )
        // #644: one key per submission, not per press. Held while the booking
        // being submitted is unchanged, so the automatic retry inside the
        // repository AND an operator pressing Create again both name the booking
        // the first attempt may already have made. Re-minted the moment the
        // booking itself changes, because a held key would otherwise replay the
        // OLD booking and report it as the new one.
        //
        // `overrideBusyConflict` is deliberately NOT part of the signature: a
        // refusal wrote nothing, so "Create anyway" is the same submission, and
        // if that refusal had in fact been a lost reply the shared key is what
        // stops the override booking it twice.
        val idempotencyKey = requestKeyFor(
            listOf(kinfolkId, visits, staffNotes, pattern, weeklyDays, kinIds, billing, communication).toString(),
        )
        viewModelScope.launch {
            bookingRepository.createMultiDateBookingRequest(
                kinfolkId = kinfolkId,
                visits = visits,
                staffNotes = staffNotes,
                pattern = pattern,
                weeklyDays = weeklyDays,
                kinIds = kinIds?.takeIf { it.isNotEmpty() },
                billing = billing,
                communication = communication,
                overrideBusyConflict = overrideBusyConflict,
                idempotencyKey = idempotencyKey,
            ).onSuccess { result ->
                pendingRequestKey = null
                kinRosterAsk++
                _state.value = _state.value.copy(
                    newRequestInFlight = false,
                    showNewRequestDialog = false,
                    newRequestBusyOverridable = false,
                    newRequestKin = emptyList(),
                    newRequestChooseKin = false,
                    newRequestKinError = null,
                    newRequestKinLoading = false,
                    seriesActionMessage = "Booking request created: ${result.visitCount} visit(s) submitted for approval. " +
                        "It enters Visit requests and appears above once approved.",
                )
            }.onFailure { t ->
                // A busy clash is the only refusal the operator can knowingly
                // override, and only when they have not already overridden it:
                // re-offering "Create anyway" after an override already failed
                // would be offering the same losing move twice.
                val busy = !overrideBusyConflict &&
                    (t as? BookingRequestRefusedException)?.code == BOOKING_BUSY_CONFLICT_CODE
                _state.value = _state.value.copy(
                    newRequestInFlight = false,
                    newRequestError = t.message ?: "Failed to create the booking request.",
                    newRequestBusyOverridable = busy,
                )
            }
        }
    }

    /** #644: the submission signature this key was minted for, and the key. */
    private var pendingRequestKey: Pair<String, String>? = null

    private fun requestKeyFor(signature: String): String {
        pendingRequestKey?.let { (held, key) -> if (held == signature) return key }
        val minted = mintBookingIdempotencyKey()
        pendingRequestKey = signature to minted
        return minted
    }

    fun selectBooking(booking: EnhancedBooking?) {
        _state.value = _state.value.copy(selectedBooking = booking, selectedMovePreview = HouseholdNoticePreview.Checking)
        // #2027: the Reschedule form says who a move would tell, for a visit on the books.
        if (booking != null && booking.status == BookingStatus.ACCEPTED) {
            viewModelScope.launch {
                val preview = householdPreviewFor(booking, HouseholdNoticeKeys.CHANGED)
                if (_state.value.selectedBooking?.id == booking.id) _state.value = _state.value.copy(selectedMovePreview = preview)
            }
        }
    }

    /**
     * #1841: what the New visit confirmation would reach for [kinfolkId], from the server.
     *
     * #2421: only the latest ask may write, as the Kin list on the same form
     * (#2403). Picking a second household before the first answer was back
     * applied both in arrival order, so the line could describe the first
     * household under the second. Each ask takes a number and an answer whose
     * number is no longer current is dropped.
     */
    fun loadNewVisitPreview(kinfolkId: String?) {
        val ask = ++newVisitPreviewAsk
        newVisitPreviewJob?.cancel()
        _state.value = _state.value.copy(newVisitPreview = HouseholdNoticePreview.Checking)
        if (kinfolkId.isNullOrBlank()) return
        newVisitPreviewJob = viewModelScope.launch {
            readAuntieSignedIn()
            val preview = runCatchingCancellable { householdPreviewer(kinfolkId, HouseholdNoticeKeys.CONFIRM, null).getOrThrow() }
                .getOrElse { HouseholdNoticePreview.Unknown }
            if (ask != newVisitPreviewAsk) return@launch
            _state.value = _state.value.copy(newVisitPreview = preview)
        }
    }

    /** #2421: the number of the latest confirmation-line ask. */
    private var newVisitPreviewAsk = 0
    private var newVisitPreviewJob: kotlinx.coroutines.Job? = null

    fun resolveConflict(forceCreate: Boolean = false) {
        if (forceCreate) {
            // Force despite conflicts. If the selectedBooking already has an id,
            // the conflict came from updateBooking (e.g. drag-drop edit) - UPDATE
            // not CREATE, otherwise we'd duplicate the doc.
            val booking = _state.value.selectedBooking ?: return
            val isUpdate = booking.id.isNotBlank()

            viewModelScope.launch {
                val result = if (isUpdate) {
                    bookingRepository.updateBooking(booking)
                        .map { booking.id }
                } else {
                    // The operator already chose "Force Create" past a shown
                    // conflict; that IS the deliberate override, so the busy-import
                    // guard the repository would otherwise run is skipped.
                    bookingRepository.createBooking(booking, overrideBusyConflict = true)
                }

                if (result.isSuccess) {
                    val targetId = result.getOrNull().orEmpty()
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = auntieRepository,
                        actionType       = if (isUpdate) "FORCE_UPDATE_BOOKING" else "FORCE_CREATE_BOOKING",
                        description      = "Force-${if (isUpdate) "updated" else "created"} booking despite conflict (${_state.value.conflictingBookings.size} conflicting bookings)",
                        targetId         = targetId,
                        targetCollection = "enhanced_bookings",
                    )
                    // #1841: a New Booking confirmed at once, forced past a
                    // conflict, is booked the way the plain save books it, with
                    // the household's confirmation the admin chose.
                    if (!isUpdate && booking.status == BookingStatus.ACCEPTED && targetId.isNotBlank()) {
                        approveBooking(booking.copy(id = targetId), notifyHousehold = pendingNotifyHousehold)
                    } else {
                        loadBookingsForDateRange()
                    }
                } else {
                    _state.value = _state.value.copy(
                        errorMessage = "Failed to force-${if (isUpdate) "update" else "create"} booking: ${result.exceptionOrNull()?.message}"
                    )
                }

                _state.value = _state.value.copy(
                    showConflictDialog = false,
                    conflictingBookings = emptyList(),
                    availabilityResult = null,
                    selectedBooking = null
                )
            }
        } else {
            // Cancel the conflicting booking action
            _state.value = _state.value.copy(
                showConflictDialog = false,
                conflictingBookings = emptyList(),
                availabilityResult = null,
                selectedBooking = null
            )
        }
    }

    fun clearError() {
        _state.value = _state.value.copy(errorMessage = null)
    }

    private suspend fun findLinkedSessionIds(sourceBookingId: String): Result<List<String>> =
        kinCareRepository.getKinCareSessionsBySourceBookingId(sourceBookingId)
            .map { sessions ->
                sessions
                    .filter { visitStatusCode(it.status) != VisitStatus.CANCELLED.name }
                    .map { it.id }
            }

    /**
     * A3: cancelling the booking cancels its linked sessions THROUGH THE
     * `transitionBookingStatus` CALLABLE, not through a direct status patch.
     *
     * This used to write `{status: CANCELLED, notes: ...}` straight to
     * `kin_care_sessions` via [KinCareRepository.patchKinCareSession]. That was
     * one of the four unaudited status writes A3 closed, and `firestore.rules`
     * now refuses it from any client. Two consequences worth naming:
     *
     *  - The server runs the state machine, so a session that is already
     *    COMPLETED is REFUSED here rather than silently overwritten. That is
     *    the intended behaviour: a visit that was performed does not become
     *    un-performed because the booking envelope was later called off.
     *    [findLinkedSessionIds] already skips CANCELLED ones.
     *  - The reason line is composed server-side, onto the SESSION's own notes.
     *    The old client version built it from the ENVELOPE booking's notes and
     *    wrote the result over the session's, discarding whatever the session
     *    had recorded.
     */
    private suspend fun bridgeCancellationToSession(booking: EnhancedBooking, reason: String): Result<HouseholdNoticeDto?> {
        val sessionIds = findLinkedSessionIds(booking.id).getOrElse { return Result.failure(it) }
        // #1838: no linked visit, nothing told: the server addresses no household.
        if (sessionIds.isEmpty()) {
            return Result.success(HouseholdNoticeDto(told = false, reason = "session_has_no_routing_ids", name = null, channels = emptyList()))
        }

        var notice: HouseholdNoticeDto? = null
        sessionIds.forEach { sessionId ->
            kinCareRepository.cancelSession(sessionId, reason)
                .onSuccess { if (notice == null) notice = it }
                .onFailure { e ->
                    Log.e("EnhancedSchedulingVM", "Failed to cancel linked KinCareSession $sessionId", e)
                    return Result.failure(e)
                }
        }
        return Result.success(notice)
    }

    /**
     * Apply an in-place edit to the unified [BusinessSettings] and persist the
     * fields [update] actually changed. Replaces the former AdminSettings
     * updater; booking config now lives on the single business_settings doc,
     * shared with the Settings screen, Service Management and the React admin,
     * which is why only the diff goes out (see [saveSettingsDiff]).
     *
     * Fail-loud: this used to discard the write result entirely, so a rejected
     * settings write left the screen showing an edit the server never took.
     */
    fun updateBusinessSettings(update: (BusinessSettings) -> BusinessSettings) {
        val newSettings = update(_state.value.businessSettings)
        _state.value = _state.value.copy(businessSettings = newSettings)
        viewModelScope.launch {
            saveSettingsDiff(newSettings).onFailure { e ->
                // #1214: a rejected write must not leave the edit on screen as
                // saved. Only the fields this save changed go back.
                _state.value = _state.value.copy(
                    businessSettings = revertUnsavedSettings(_state.value.businessSettings, newSettings),
                    errorMessage = settingsSaveFailureText("Failed to save settings", e)
                )
            }
        }
    }

    // === Utility Functions ===

    fun getBookingsForDate(date: LocalDate): List<EnhancedBooking> {
        return _state.value.bookings.filter { booking ->
            try {
                val bookingDate = LocalDateTime.parse(
                    booking.startDateTime,
                    DateTimeFormatter.ISO_LOCAL_DATE_TIME
                ).toLocalDate()
                bookingDate == date
            } catch (e: Exception) {
                false
            }
        }
    }

    fun getTimeSlotsForDate(date: LocalDate): List<BookingTimeSlot> {
        val dateString = date.format(DateTimeFormatter.ISO_LOCAL_DATE)
        return _state.value.timeSlots.filter { it.date == dateString }
    }

    fun isTimeSlotAvailable(date: LocalDate, startTime: String, endTime: String): Boolean {
        val dateString = date.format(DateTimeFormatter.ISO_LOCAL_DATE)
        val requestedStart = runCatching { LocalDateTime.of(date, LocalTime.parse(startTime)) }.getOrNull() ?: return false
        val requestedEnd = runCatching { LocalDateTime.of(date, LocalTime.parse(endTime)) }.getOrNull() ?: return false

        val blockedSlots = _state.value.timeSlots.filter {
            it.date == dateString && !it.isAvailable
        }
        val blockedConflict = blockedSlots.any { slot ->
            val slotStart = runCatching { LocalDateTime.of(date, LocalTime.parse(slot.startTime)) }.getOrNull() ?: return@any false
            val slotEnd = runCatching { LocalDateTime.of(date, LocalTime.parse(slot.endTime)) }.getOrNull() ?: return@any false
            intervalsOverlap(requestedStart, requestedEnd, slotStart, slotEnd)
        }

        val bookingConflict = getBookingsForDate(date)
            .filter { it.status == BookingStatus.DRAFT || it.status == BookingStatus.ACCEPTED }
            .any { booking ->
                val bookingStart = runCatching { LocalDateTime.parse(booking.startDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME) }.getOrNull() ?: return@any false
                val bookingEnd = runCatching { LocalDateTime.parse(booking.endDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME) }.getOrNull() ?: return@any false
                intervalsOverlap(requestedStart, requestedEnd, bookingStart, bookingEnd)
            }

        return !blockedConflict && !bookingConflict
    }

    private fun intervalsOverlap(
        startA: LocalDateTime,
        endA: LocalDateTime,
        startB: LocalDateTime,
        endB: LocalDateTime
    ): Boolean = startA.isBefore(endB) && endA.isAfter(startB)

    // === Legacy Event Conversion for Existing UI ===

    fun getEventsForCompatibility(): List<Event> {
        return _state.value.bookings.map { booking ->
            try {
                val startTime = LocalDateTime.parse(booking.startDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
                val endTime = LocalDateTime.parse(booking.endDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME)

                Event(
                    id = booking.id,
                    title = booking.title,
                    startTime = startTime,
                    endTime = endTime,
                    eventType = EventType.KIN_CARE,
                    status = booking.status,
                    notes = booking.notes,
                    kinName = booking.kinNames.joinToString(", ")
                )
            } catch (e: Exception) {
                Event(
                    id = booking.id,
                    title = booking.title,
                    startTime = LocalDateTime.now(),
                    endTime = LocalDateTime.now().plusHours(1),
                    eventType = EventType.KIN_CARE,
                    status = BookingStatus.DRAFT,
                    kinName = booking.kinfolkName
                )
            }
        }
    }
}
