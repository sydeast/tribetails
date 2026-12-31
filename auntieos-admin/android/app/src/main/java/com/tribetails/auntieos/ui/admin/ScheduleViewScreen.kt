package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.data.repository.WarmableCallable
import com.tribetails.auntieos.domain.PICKED_START_PASSED
import com.tribetails.auntieos.domain.TIME_PASSED_MARK
import com.tribetails.auntieos.domain.passedRequestAdvice
import com.tribetails.auntieos.domain.passedRequestMark
import com.tribetails.auntieos.ui.admin.scheduling.CannotAcceptBanner
import com.tribetails.auntieos.ui.admin.scheduling.WarmOnOpen
import com.tribetails.auntieos.ui.admin.scheduling.WhoWillBeTold
import com.tribetails.auntieos.ui.admin.scheduling.answerNoticeKey
import com.tribetails.auntieos.ui.admin.scheduling.answeredBy
import com.tribetails.auntieos.ui.admin.scheduling.passedAdvice
import com.tribetails.auntieos.ui.admin.scheduling.passedCount
import com.tribetails.auntieos.ui.admin.scheduling.pickedNightPassed
import com.tribetails.auntieos.ui.admin.scheduling.rememberRequestNowMs
import com.tribetails.auntieos.ui.admin.scheduling.seriesNoticeKey
import com.tribetails.auntieos.domain.AdminTime
import com.composables.icons.lucide.*
import com.composables.icons.lucide.Lucide
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import com.tribetails.auntieos.domain.cutWhole
import com.tribetails.auntieos.ui.components.AuntieCheckbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import com.tribetails.auntieos.ui.components.AuntieToggle
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.tribetails.auntieos.data.admin.Event
import com.tribetails.auntieos.data.admin.EventType
import com.tribetails.auntieos.data.model.*
import com.tribetails.auntieos.domain.householdBlockLabel
import com.tribetails.auntieos.domain.householdTimeSettings
import com.tribetails.auntieos.ui.admin.scheduling.*
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.TextStyle
import java.time.format.DateTimeFormatter
import java.util.Locale
import com.tribetails.auntieos.ui.components.*
import com.tribetails.auntieos.ui.theme.*
import com.tribetails.auntieos.ui.directory.KinRemovalRequestsPanel
import com.tribetails.auntieos.ui.theme.AuntieTheme
import com.tribetails.auntieos.domain.householdNoticeConfirmLine
import com.tribetails.auntieos.domain.newVisitConfirmationLine
import kotlin.math.roundToInt

private const val DRAG_MINUTE_SNAP = 15
private const val DRAG_PIXELS_PER_MINUTE = 4f

// Stage 2 Step 2: reschedule from the agenda is wired for real to the
// rescheduleBooking callable. Android differs from web's drag-the-block gesture: a
// long-press on an agenda row (or a tap, then the RESCHEDULE block in the booking
// detail) opens the date/time reschedule, which calls rescheduleBooking with the
// new start/end. No dead "not wired" affordance remains.

private fun parseIsoDateTimeOrNull(value: String): LocalDateTime? =
    runCatching { LocalDateTime.parse(value, DateTimeFormatter.ISO_LOCAL_DATE_TIME) }.getOrNull()

/**
 * #9: snap an "HH:mm" time string to the nearest 15 minutes. Used by the reschedule
 * picker when BusinessSettings.snapRescheduleTo15Min is on. Unparseable input is
 * returned unchanged (fail-safe). Pure; tested.
 */
internal fun snapTimeStringTo15(time: String): String {
    val t = runCatching { LocalTime.parse(time) }.getOrNull() ?: return time
    val total = (t.hour * 60 + t.minute + 7) / 15 * 15 // round to nearest 15
    val wrapped = total % (24 * 60)
    return "%02d:%02d".format(wrapped / 60, wrapped % 60)
}

private fun intervalsOverlap(
    startA: LocalDateTime,
    endA: LocalDateTime,
    startB: LocalDateTime,
    endB: LocalDateTime
): Boolean = startA.isBefore(endB) && endA.isAfter(startB)

// ── booking status sections ────────────────────────────────────────────────

/** The three status blocks the Bookings mock heads with a live count. */
enum class BookingSectionKey { PENDING, SCHEDULED, HISTORY }

/**
 * One status block: the heading it carries and the rows under it. The twin of
 * the React admin's `BookingSection` (src/screens/Bookings.tsx), so the two
 * platforms answer "which section is this booking in" the same way.
 */
data class BookingSection(
    val key: BookingSectionKey,
    val label: String,
    val rows: List<EnhancedBooking>,
)

/**
 * Split bookings into the mock's three sections: ALWAYS all three, always in
 * this order, EMPTY ONES INCLUDED, so the screen can say what a section is
 * waiting for rather than dropping the heading and leaving the operator to
 * wonder whether it failed to load.
 *
 * Every branch is a POSITIVE membership test against `BookingStatus`, never a
 * negation of the other buckets: all four enum members are named here, so no
 * booking can fall through into no section at all. That is the same discipline
 * `src/lib/bookingFormat.ts` keeps on the web side, where the status is free
 * text and an unrecognized one is filed under History for the same reason.
 *
 * Sort order is per section because the sections are read for different
 * reasons: Scheduled is a to-do list, so it reads soonest first, and History is
 * a record, so it reads most recent first. Pending keeps the order the stream
 * delivered.
 *
 * Pure; tested in `BookingSectionsTest`.
 */
internal fun groupBookingsByStatus(rows: List<EnhancedBooking>): List<BookingSection> = listOf(
    BookingSection(
        key = BookingSectionKey.PENDING,
        // #1826: the office's saved drafts. "Visit requests" is the household
        // request queue above (ruling #1598), and the two blocks read the same.
        label = "Drafts",
        rows = rows.filter { it.status == BookingStatus.DRAFT },
    ),
    BookingSection(
        key = BookingSectionKey.SCHEDULED,
        label = "Scheduled",
        rows = rows.filter { it.status == BookingStatus.ACCEPTED }.sortedBy { it.startDateTime },
    ),
    BookingSection(
        key = BookingSectionKey.HISTORY,
        label = "History",
        rows = rows
            .filter { it.status == BookingStatus.COMPLETED || it.status == BookingStatus.REJECTED }
            .sortedByDescending { it.startDateTime },
    ),
)

/** One section by key. Always present: `groupBookingsByStatus` returns all three. */
internal fun List<BookingSection>.section(key: BookingSectionKey): BookingSection =
    first { it.key == key }

/**
 * #1868: the bookings the month grid and the week strip mark a day with. A
 * cancelled one (`REJECTED`) no longer holds the day, so it neither adds a dot
 * nor counts toward a cell's "+N"; the day's agenda still lists it, faded.
 * Pure; tested in `BookingSectionsTest`.
 */
internal fun liveGridBookings(rows: List<EnhancedBooking>): List<EnhancedBooking> =
    rows.filter { it.status != BookingStatus.REJECTED }

enum class CalendarViewType(val displayName: String) {
    DAY("Day"),
    WEEK("Week"),
    MONTH("Month"),
    SIX_WEEKS("6 Weeks")
}

@Composable
fun ScheduleViewScreen(
    onBack: () -> Unit,
    onNavigateToCommunicate: () -> Unit,
    onOpenSchedulingOptions: () -> Unit,
    viewModel: EnhancedSchedulingViewModel,
    /** #2367: a highlighted visit of a notice's booking opens its KinCare detail, by session id. */
    onOpenVisit: (sessionId: String) -> Unit = {},
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // #1158: everything below reads the BUSINESS's clock: today, now, the note lock.
    val zone = remember(state.businessSettings.timeZone) { businessZone(state.businessSettings.timeZone) }
    CompositionLocalProvider(LocalBusinessZone provides zone) {
        ScheduleViewScreenContent(onBack, onNavigateToCommunicate, onOpenSchedulingOptions, viewModel, onOpenVisit)
    }
}

@Composable
private fun ScheduleViewScreenContent(
    onBack: () -> Unit,
    onNavigateToCommunicate: () -> Unit,
    onOpenSchedulingOptions: () -> Unit,
    viewModel: EnhancedSchedulingViewModel,
    onOpenVisit: (sessionId: String) -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val bizZone = LocalBusinessZone.current
    // #2028: a notification's Open is for this visit to the screen only, so a
    // "no longer waiting" note does not greet the operator on a later return.
    androidx.compose.runtime.DisposableEffect(viewModel) {
        onDispose { viewModel.clearFocusedRequest() }
    }

    // Time-block descriptor for booking cards (spec 15 item 5). Resolver +
    // Business-Settings timeBlocks now exist (Stage 1 §A.8). Always on, same as
    // Auntie Time's block pills; null (no segment) when unresolved.
    val timeBlocks = state.businessSettings.timeBlocks
    // #1592: one catalog for every service mark on this screen, so the legend,
    // the rows and the month dots name and colour a stored key the same way.
    val serviceCatalog = remember(state.businessSettings.serviceRates, state.businessSettings.serviceDurations) {
        ServiceCatalog(state.businessSettings.serviceRates, state.businessSettings.serviceDurations)
    }
    // #1863 / #2034: the block the HOUSEHOLD sees for the booking, by the
    // shared rule on the business clock: the nearest block in Time Blocks
    // mode, none in Exact times mode.
    val householdTime = remember(state.businessSettings) { state.businessSettings.householdTimeSettings() }
    val timeBlockLabelFor: (EnhancedBooking) -> String? = { b ->
        householdBlockLabel(b.startDateTime, null, serviceCatalog.nameOf(b.baseServiceTitle), householdTime, bizZone)
    }

    var selectedServiceFilter by remember { mutableStateOf("All Services") }
    var selectedKinfolkFilter by remember { mutableStateOf("All Kinfolk") }

    val filteredBookings = remember(state.bookings, selectedServiceFilter, selectedKinfolkFilter) {
        state.bookings.filter { booking ->
            (selectedServiceFilter == "All Services" || booking.baseServiceTitle == selectedServiceFilter) &&
                (selectedKinfolkFilter == "All Kinfolk" || booking.kinfolkName == selectedKinfolkFilter)
        }
    }

    // The one classification the stat strip and the three section headings both
    // read, so a card and the heading of the same name cannot drift apart. They
    // used to be four separate filter expressions that happened to agree.
    val bookingSections = remember(filteredBookings) { groupBookingsByStatus(filteredBookings) }
    val pendingSection = bookingSections.section(BookingSectionKey.PENDING)
    val scheduledSection = bookingSections.section(BookingSectionKey.SCHEDULED)
    val historySection = bookingSections.section(BookingSectionKey.HISTORY)
    val pendingBookings = pendingSection.rows

    val weekDays = remember(state.selectedDate) { androidWeekStripDays(state.selectedDate) }
    val selectedDayBookings = remember(filteredBookings, state.selectedDate) {
        filteredBookings.filter { booking ->
            parseIsoDateTimeOrNull(booking.startDateTime)?.toLocalDate() == state.selectedDate
        }.sortedBy { it.startDateTime }
    }
    // BLOCKED time slots (Google Calendar busy imports + any other unavailable
    // window) for the selected day, placed by time. Mirrors web's per-slot BusyBlock:
    // filter !isAvailable, group by date, place in the 8a-6p window, generic "Busy"
    // label only (the slot carries hideDetailsFromKinfolk and no event detail).
    val selectedDayBlocked = remember(state.timeSlots, state.selectedDate) {
        val key = state.selectedDate.format(DateTimeFormatter.ISO_LOCAL_DATE)
        blockedSlotsByDate(state.timeSlots)[key].orEmpty()
    }
    // The BANDS are placement-filtered; the LIST below is not, and that split
    // matters: `busyPlacement` drops anything outside the drawn 8a-6p window, so
    // a whole-day block (00:00 to 23:59) never places. Feeding the manage dialog
    // the placed list would tell an operator "No blocked slots for this day" on a
    // day that is entirely blocked, with no way to unblock it from there.
    val selectedDayBusy = remember(selectedDayBlocked) {
        selectedDayBlocked.mapNotNull { slot -> busyPlacement(slot.startTime, slot.endTime)?.let { slot to it } }
    }

    val agendaLabel = remember(state.selectedDate, bizZone) {
        if (state.selectedDate == businessToday(bizZone)) "Today's agenda"
        else state.selectedDate.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.US) + ", " +
            state.selectedDate.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))
    }
    // Calendar-appropriate, data-driven range label that follows the active view
    // (spec 13 item 1). Mirrors the web Schedule reframe. Week is Monday-based to
    // match web `weekStripDays`.
    val rangeLabel = remember(state.selectedDate, state.viewMode) {
        val d = state.selectedDate
        when (state.viewMode) {
            CalendarViewMode.MONTH -> d.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US))
            CalendarViewMode.WEEK -> {
                val monday = d.with(java.time.DayOfWeek.MONDAY)
                val sunday = monday.plusDays(6)
                val startStr = monday.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))
                if (monday.month == sunday.month) "$startStr to ${sunday.dayOfMonth}"
                else "$startStr to ${sunday.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))}"
            }
            else -> d.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US))
        }
    }

    // Booking sections (mirror the Bookings web spec): pending DRAFT requests,
    // confirmed/active ACCEPTED, and history (completed + cancelled). All three
    // come off `bookingSections` above; see `groupBookingsByStatus` for why the
    // per-section sort order differs.
    val scheduledBookings = scheduledSection.rows
    val historyBookings = historySection.rows
    // Organized history (spec 15 item 4): split by outcome, each most-recent-first.
    val completedHistory = remember(historyBookings) {
        historyBookings.filter { it.status == BookingStatus.COMPLETED }
    }
    val cancelledHistory = remember(historyBookings) {
        historyBookings.filter { it.status == BookingStatus.REJECTED }
    }

    // Bulk multi-select (Stage 2 tail): wired to the batchUpdateBookings callable.
    // `selecting` reveals checkboxes on pending + scheduled cards; `selectedBookingIds`
    // is the working set fed to the batch action bar.
    var selecting by remember { mutableStateOf(false) }
    var selectedBookingIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    // #701: ONE mode, several controls. Operator: "Select needs to be near the
    // fucking block it's used for". The screen toolbar's Select sits above the
    // calendar, several hundred dp from the cards it reveals checkboxes on, so
    // the Pending approval and Scheduled panels carry their own, and all of them
    // press this one lambda rather than keeping separate modes.
    val toggleSelecting: () -> Unit = {
        selecting = !selecting
        if (!selecting) selectedBookingIds = emptySet()
    }
    // #574: the block/unblock dialog for the selected day. Opened from the month
    // grid's blocked-slot tap, which used to be wired to a no-op lambda.
    var showTimeSlotDialog by remember { mutableStateOf(false) }
    // Selectable bookings = pending DRAFT + confirmed ACCEPTED (the transitionable set).
    val selectableIds = remember(pendingBookings, scheduledBookings) {
        (pendingBookings + scheduledBookings).map { it.id }.toSet()
    }

    AuntieScreenScaffold(
        title = "Calendar",
        onBack = onBack,
        actions = {
            AuntieIconBtn(onClick = onOpenSchedulingOptions) {
                Icon(Lucide.SlidersHorizontal, contentDescription = "Scheduling options", tint = AuntieTheme.colors.kinfolkOrange)
            }
        },
    ) {
      Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            item {
                // Reframed as a calendar (spec 13 item 1): label follows active view +
                // range, not "this week's runs". The mislabeled route/active/upcoming
                // subtitle moved to Auntie Time (spec 14). The range reads off the
                // navigator below (#755), the way the mock draws it, so it is not
                // repeated on `detail`; the explanation is the info tooltip.
                DenScreenHeading(
                    kicker = railKicker(RailScreen.SCHEDULE),
                    title = "Schedule",
                    accentTail = "${state.viewMode.displayName.lowercase(Locale.US)}.",
                    subtitle = "Every KinCare visit on the books, with Google Calendar busy windows and your own blocked time laid over them.",
                )
            }

            // Write errors surface as a persistent banner, never a swallowed toast.
            state.errorMessage?.let { error ->
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Error,
                        title = "Something went wrong",
                        icon = Lucide.Ban,
                        onDismiss = { viewModel.clearError() },
                    ) {
                        Text(error, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                    }
                }
            }

            // Google Calendar "Busy" blocks are written server-side to
            // booking_time_slots by syncGoogleCalendarBusyEvents and streamed live
            // into state.timeSlots. Surface a load error loud ONLY when calendar sync
            // is configured (#4, 2026-06-08): with no calendarSyncId there is nothing
            // to load, so a permission/empty error must not surface. Mirrors web.
            if (state.businessSettings.calendarSyncId.isNotBlank()) state.busyError?.let { busyErr ->
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Error,
                        title = "Couldn't load busy blocks",
                        icon = Lucide.Ban,
                    ) {
                        Text(busyErr, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                    }
                }
            }

            if (state.conflictingBookings.isNotEmpty()) {
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Warning,
                        title = "Scheduling conflicts detected",
                        icon = Lucide.TriangleAlert,
                    ) {
                        Text(
                            "${state.conflictingBookings.size} scheduling conflicts detected.",
                            style = AuntieTheme.typography.bodySmall,
                            color = AuntieTheme.colors.textDim,
                        )
                    }
                }
            }

            if (state.isLoading) {
                item { AuntieLinearProgress(modifier = Modifier.fillMaxWidth()) }
            }

            // ── Controls: week nav + view picker + select toggle ──
            item {
                ScheduleControls(
                    rangeLabel = rangeLabel,
                    viewMode = state.viewMode,
                    selecting = selecting,
                    onToggleSelect = toggleSelecting,
                    onView = { mode -> viewModel.changeViewMode(mode) },
                    onPrev = {
                        val delta = if (state.viewMode == CalendarViewMode.MONTH) state.selectedDate.minusMonths(1) else state.selectedDate.minusWeeks(1)
                        viewModel.selectDate(delta)
                    },
                    onNext = {
                        val delta = if (state.viewMode == CalendarViewMode.MONTH) state.selectedDate.plusMonths(1) else state.selectedDate.plusWeeks(1)
                        viewModel.selectDate(delta)
                    },
                    onToday = { viewModel.selectDate(businessToday(bizZone)) },
                )
            }

            // B7 (A8): colour key for the schedule. Each entry is the resolved
            // name, toned by `serviceTone(name)`: the key `bookingServiceTone`
            // gives the agenda pill and the month dots (#1592), so a stored key
            // and its legend swatch always match.
            //
            // #392 (operator mark 5, 2026-08-17 walk): SCOPED to the types
            // actually present in the CURRENT view (`filteredBookings` -- the
            // same set the day agenda, week strip and month grid below already
            // render, service/kinfolk picker filters included -- narrowed to
            // `state.selectedDate`/`state.viewMode`'s visible range via
            // `bookingsInScheduleView`), never the operator's whole configured
            // `serviceRates` and never every booking regardless of range. A
            // type on screen but missing from `serviceRates` still gets a row;
            // an empty view yields an empty legend rather than a stale full
            // list. ORDER is unchanged: duration via `sortServiceTypesByDuration`
            // (B9), the operator-stated `serviceDurations` value first, the
            // length parsed out of the name as fallback.
            val bookingsInView = bookingsInScheduleView(filteredBookings, state.selectedDate, state.viewMode)
            val legendTypes = sortServiceTypesByDuration(
                // #1592: named against the KinCare catalog, so `visit_60` reads as the
                // operator's own name and two spellings of one service are one row.
                distinctServiceTypes(
                    bookingsInView.map {
                        if (it.baseServiceTitle.isBlank()) "" else serviceCatalog.nameOf(it.baseServiceTitle)
                    },
                ),
                state.businessSettings.serviceDurations,
            )
            // #755: a bare row, not a "Service key" panel. The mock draws the
            // legend between the head and the calendar with no box around it,
            // and the web screen does the same.
            if (legendTypes.isNotEmpty()) {
                item { ScheduleLegend(legendTypes, serviceCatalog) }
            }

            // Bulk action bar (Stage 2 tail): when selecting, apply ONE transition to
            // all checked bookings via batchUpdateBookings. Fail-loud: the VM surfaces
            // the server updated/failed counts in a banner below.
            if (selecting) {
                item {
                    BulkBookingActionBar(
                        selectedCount = selectedBookingIds.size,
                        // #1607: only what the picked rows can take.
                        offered = com.tribetails.auntieos.ui.admin.scheduling.bulkActionsForSelection(
                            selected = selectedBookingIds,
                            requestIds = pendingBookings.map { it.id }.toSet(),
                            scheduledIds = scheduledBookings.map { it.id }.toSet(),
                        ),
                        inFlight = state.bulkBookingInFlight,
                        allSelected = selectableIds.isNotEmpty() && selectedBookingIds == selectableIds,
                        onSelectAll = {
                            selectedBookingIds = if (selectedBookingIds == selectableIds) emptySet() else selectableIds
                        },
                        onAction = { action ->
                            if (action == "CANCEL") {
                                // #2283: a bulk Cancel asks first and says who each
                                // household will be told by. The picks stay until yes.
                                viewModel.askBulkCancel(selectedBookingIds.toList())
                            } else {
                                viewModel.batchUpdateBookings(selectedBookingIds.toList(), action)
                                selectedBookingIds = emptySet()
                                selecting = false
                            }
                        },
                        // The selection is NOT cleared here, unlike the three
                        // transitions above: nothing has been written yet, and
                        // an operator who backs out of the sheet must find their
                        // picks still ticked rather than having to re-hunt them.
                        onReschedule = { viewModel.openBulkReschedule(selectedBookingIds) },
                    )
                }
            }

            // Bulk result (Stage 2 tail): server updated/failed counts, dismissable.
            state.bulkBookingMessage?.let { msg ->
                item {
                    AuntieBanner(
                        tone = if (msg.contains("failed", ignoreCase = true)) AuntieBannerTone.Warning else AuntieBannerTone.Success,
                        title = "Bulk update",
                        icon = Lucide.CircleCheckBig,
                        onDismiss = { viewModel.clearBulkBookingMessage() },
                    ) {
                        Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                    }
                }
            }

            // 1025: the single-row analog of the bulk banner above. approveBooking/
            // cancelBooking used to report nothing on success; the row just moved
            // sections on the next load with no confirmation.
            state.bookingActionMessage?.let { msg ->
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Success,
                        title = "Booking",
                        icon = Lucide.CircleCheckBig,
                        onDismiss = { viewModel.clearBookingActionMessage() },
                    ) {
                        Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                    }
                }
            }

            // ── Stage 3 / 16.5: incoming MyTribe booking requests (per-envelope) ──
            state.incomingError?.let { msg ->
                item {
                    if (state.incomingOverride != null) {
                        // #1098: a busy or visit clash on an Overnight's chosen
                        // start time. Same banner and same override rule as a
                        // refused move, with the approval's own button.
                        ScheduleWriteBanner(
                            message = msg,
                            override = state.incomingOverride,
                            busy = state.seriesActionBatchId != null,
                            title = "Visit requests",
                            overrideLabel = "Approve anyway",
                            onOverride = { viewModel.retryIncomingWithOverride() },
                            onDismiss = { viewModel.clearIncomingError() },
                        )
                    } else {
                        AuntieBanner(
                            tone = AuntieBannerTone.Error,
                            title = "Visit requests",
                            icon = Lucide.CircleAlert,
                            onDismiss = { viewModel.clearIncomingError() },
                        ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.error) }
                    }
                }
            }
            // #2028 / #2367: a notification's Open named a booking the request
            // queue no longer holds. Its visits are looked up and shown
            // highlighted here, or this says it is no longer available.
            val focusStage = state.focusedBookingStage
            if (focusedBookingPanelShown(focusStage)) {
                item {
                    FocusedBookingPanel(
                        stage = focusStage,
                        catalog = serviceCatalog,
                        onOpenVisit = onOpenVisit,
                        onDismiss = { viewModel.clearFocusedRequest() },
                        onRetry = { viewModel.retryFocusedBookingLookup() },
                    )
                }
            }
            state.seriesActionMessage?.let { msg ->
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Success,
                        title = "Visit requests",
                        icon = Lucide.CircleCheckBig,
                        onDismiss = { viewModel.clearSeriesActionMessage() },
                    ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim) }
                }
            }
            if (state.incomingSeries.isNotEmpty()) {
                item {
                    DenPanel(
                        title = "Visit requests",
                        subtitle = "New requests from MyTribe. Approve a whole series at once; approving creates the visits on Auntie Time.",
                    ) {
                        WarmOnOpen(setOf(WarmableCallable.ManageBookingSeries))
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            state.incomingSeries.forEach { series ->
                                IncomingSeriesRow(
                                    series = series,
                                    inFlight = state.seriesActionBatchId == series.batchId,
                                    actionsLocked = state.seriesActionBatchId != null,
                                    startTimes = state.seriesStartTimes,
                                    onSetStartTime = { visitId, time -> viewModel.setSeriesStartTime(series, visitId, time) },
                                    onApprove = { note -> viewModel.approveSeries(series, note) },
                                    onCancel = { note -> viewModel.cancelSeries(series, note) },
                                    loadNotes = { viewModel.loadRequestNotes(series) },
                                    catalog = serviceCatalog,
                                    openDetailOnArrival = state.focusedRequestKey == series.requestKey,
                                    onDetailOpened = { viewModel.clearFocusedRequest() },
                                )
                            }
                        }
                    }
                }
            }

            // ── #438 (+ #399 item 2): change requests on visits that already
            //    exist. Above the stat row and the agenda because it is work
            //    waiting on a human, not a view of the schedule: a household
            //    asked to move or cancel a visit and nothing happens until
            //    someone here answers. #698: reserves its own panel while
            //    `loadVisitRequests` is still in flight, rather than popping in
            //    seconds after the rest of the screen has already settled, and
            //    says so plainly when both queues come back empty.
            state.visitRequestsError?.let { msg ->
                item {
                    if (state.visitRequestOverride != null) {
                        // #1100: a busy or visit clash on the household's new
                        // time. Same banner and same override rule as a refused
                        // move, with the accept's own button.
                        ScheduleWriteBanner(
                            message = msg,
                            override = state.visitRequestOverride,
                            busy = state.visitRequestKey != null,
                            title = "Change requests",
                            overrideLabel = "Accept anyway",
                            onOverride = { viewModel.retryVisitRequestWithOverride() },
                            onDismiss = { viewModel.clearVisitRequestsError() },
                        )
                    } else {
                        AuntieBanner(
                            tone = AuntieBannerTone.Error,
                            title = "Change requests",
                            icon = Lucide.CircleAlert,
                            onDismiss = { viewModel.clearVisitRequestsError() },
                        ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.error) }
                    }
                }
            }
            state.visitRequestMessage?.let { msg ->
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Success,
                        title = "Change requests",
                        icon = Lucide.CircleCheckBig,
                        onDismiss = { viewModel.clearVisitRequestMessage() },
                    ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim) }
                }
            }
            if (state.visitRequestsLoading) {
                item {
                    DenPanel(title = "Change requests", detail = "Checking for requests…") {
                        AuntieLinearProgress(modifier = Modifier.fillMaxWidth())
                    }
                }
            } else if (state.visitRequests.isNotEmpty()) {
                item {
                    DenPanel(
                        title = "Change requests",
                        subtitle = "Households asked to move or cancel these visits. Accepting writes the change to the schedule and to their portal; declining leaves the visit alone.",
                    ) {
                        WarmOnOpen(state.visitRequests.map { it.answeredBy }.toSet())
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            state.visitRequests.forEach { row ->
                                VisitRequestRowCard(
                                    row = row,
                                    inFlight = state.visitRequestKey == row.key,
                                    actionsLocked = state.visitRequestKey != null,
                                    onResolve = { decision, note ->
                                        viewModel.resolveVisitRequest(row, decision, note)
                                    },
                                    catalog = serviceCatalog,
                                )
                            }
                        }
                    }
                }
            } else if (state.visitRequestsError == null) {
                item {
                    DenPanel(title = "Change requests", detail = "No visit requests waiting.") {}
                }
            }

            // #1408: the other household request waiting on the office, a Kin
            // the household asked to remove. Its own read; nothing when empty.
            item { KinRemovalRequestsPanel() }

            // ── Stat row: counts mirror the booking sections ──
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    StatCard(
                        label = pendingSection.label,
                        value = pendingSection.rows.size.toString(),
                        trend = "not yet approved",
                        tone = AuntieStatusTone.Orange,
                        feature = true,
                        modifier = Modifier.weight(1f),
                    )
                    StatCard(
                        label = scheduledSection.label,
                        value = scheduledSection.rows.size.toString(),
                        trend = "on the books",
                        tone = AuntieStatusTone.Teal,
                        modifier = Modifier.weight(1f),
                    )
                    StatCard(
                        label = historySection.label,
                        value = historySection.rows.size.toString(),
                        trend = "completed and cancelled",
                        tone = AuntieStatusTone.Purple,
                        modifier = Modifier.weight(1f),
                    )
                }
            }

            // ── Day agenda: selected day's visits ──
            item {
                DenPanel(
                    title = agendaLabel,
                    subtitle = "Tap a visit to open its booking detail and notes. Long-press a confirmed visit and drag to move it.",
                ) {
                    if (selectedDayBookings.isEmpty() && selectedDayBusy.isEmpty()) {
                        EmptyHint("No KinCare sessions on this day.")
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            // #575: a dropped drag is a reschedule, and its refusal
                            // (with the "Move anyway" the server allows, and NOT the
                            // one it does not) belongs next to the agenda it came
                            // from. The detail sheet carries the same banner for the
                            // reschedule FORM; only one of the two is on screen at a
                            // time, because the sheet covers the agenda.
                            if (state.selectedBooking == null) {
                                ScheduleWriteBanner(
                                    message       = state.scheduleWriteError,
                                    override      = state.scheduleWriteOverride,
                                    busy          = state.scheduleWriteInFlight,
                                    title         = "Couldn’t move that visit",
                                    overrideLabel = "Move anyway",
                                    onOverride    = { viewModel.retryScheduleWriteWithOverride() },
                                    onDismiss     = { viewModel.clearScheduleWriteFeedback() },
                                )
                            }
                            // Read-only "Busy" bands placed by their start time (Google
                            // Calendar busy imports + manual blocks). No event detail:
                            // hideDetailsFromKinfolk, generic "Busy" label only. Parity
                            // with web BusyBlock; off-window/unparseable slots drop out.
                            selectedDayBusy.forEach { (slot, placement) ->
                                BusyBand(slot = slot, placement = placement)
                            }
                            selectedDayBookings.forEach { booking ->
                                val dragged = state.dragState?.draggedBooking?.id == booking.id
                                AdminBookingAgendaRow(
                                    booking = booking,
                                    catalog = serviceCatalog,
                                    onClick = { viewModel.selectBooking(booking) },
                                    // #9 already made this operator choice for the
                                    // reschedule FORM; the drag reads the same
                                    // setting so one gesture cannot land on a
                                    // granularity the other refuses.
                                    snapMinutes = if (state.businessSettings.snapRescheduleTo15Min) DRAG_MINUTE_SNAP else 1,
                                    isDragging = dragged,
                                    dragPreviewStart = if (dragged) state.dragState?.newStartTime else null,
                                    dragPreviewEnd = if (dragged) state.dragState?.newEndTime else null,
                                    onStartDrag = { b, start -> viewModel.startDragBooking(b, start) },
                                    onDragUpdate = { viewModel.updateDragPosition(it) },
                                    onDragComplete = { viewModel.completeDrag() },
                                    onDragCancel = { viewModel.cancelDrag() },
                                )
                            }
                        }
                    }
                }
            }

            // #12: calendar moved below the day agenda so the small day-detail card is
            // seen first, not folded under the dominant calendar.
            item {
                DenPanel(
                    title = "Calendar",
                    subtitle = "Tap a day to inspect its visits.",
                ) {
                    if (state.viewMode == CalendarViewMode.MONTH) {
                        EnhancedMonthView(
                            currentDate     = state.selectedDate,
                            bookings        = liveGridBookings(filteredBookings),
                            timeSlots       = state.timeSlots,
                            catalog         = serviceCatalog,
                            onBookingClick  = { viewModel.selectBooking(it) },
                            onDateClick     = { date ->
                                viewModel.selectDate(date)
                                viewModel.changeViewMode(CalendarViewMode.DAY)
                            },
                            // #574: was `{}` — a tap that looked live and did
                            // nothing. It opens the (previously unreachable)
                            // time-block dialog on the day it was tapped.
                            onTimeSlotClick = { slot ->
                                runCatching { LocalDate.parse(slot.date) }.getOrNull()?.let { viewModel.selectDate(it) }
                                showTimeSlotDialog = true
                            },
                        )
                    } else if (state.viewMode != CalendarViewMode.DAY) {
                        AndroidWeekStrip(
                            days         = weekDays,
                            selectedDate = state.selectedDate,
                            hasItems     = { day ->
                                liveGridBookings(filteredBookings).any { booking ->
                                    parseIsoDateTimeOrNull(booking.startDateTime)?.toLocalDate() == day
                                }
                            },
                            onSelect = { date -> viewModel.selectDate(date) },
                        )
                    } else {
                        EmptyHint("Day view. The selected day's agenda is above.")
                    }
                }
            }

            // ── The three booking sections (#755) ──
            // The mock (`auntieos-manage-bookings-2026-05-27-*.html`) draws each
            // status block as a bare serif heading with a quiet mono count and
            // the cards straight under it on the page: no panel around them.
            // These used to be three DenPanels, a glass box around glass cards,
            // and each carried an explanation the mock's `.sec h3` never has.
            // The head keeps the controls the operator put on the block (#701:
            // Select beside the rows it reveals checkboxes on; AO-25: the new
            // request button on the queue it feeds).

            // ── Pending approval (DRAFT requests) ──
            item {
                BookingSectionHead(
                    title = pendingSection.label,
                    count = pendingSection.rows.size,
                    trailing = {
                        // AO-25: create a multi-date / recurring request (envelope model).
                        AuntieTextBtn(onClick = { viewModel.showNewRequestDialog() }) { Text("+ New request") }
                        // #701: on the block it acts on, not only in the screen toolbar.
                        AuntieTextBtn(onClick = toggleSelecting) { Text(if (selecting) "Done" else "Select") }
                    },
                )
            }
            if (pendingBookings.isEmpty()) {
                item { EmptyHint("No drafts.") }
            } else {
                // Keyed by doc id when there is one, by position when there is
                // not: a LazyColumn throws on two equal keys, and a booking built
                // locally before its write lands has a blank `@DocumentId`.
                items(pendingBookings.size, key = { i -> "pending-" + pendingBookings[i].id.ifBlank { "at-$i" } }) { i ->
                    val booking = pendingBookings[i]
                    BookingSectionCard(
                        booking = booking,
                        catalog = serviceCatalog,
                        onClick = { viewModel.selectBooking(booking) },
                        onApprove = { viewModel.approveBooking(booking) },
                        onReject = { viewModel.cancelBooking(booking) },
                        onCancel = null,
                        timeBlockLabel = timeBlockLabelFor(booking),
                        selecting = selecting,
                        selected = booking.id in selectedBookingIds,
                        onToggleSelect = {
                            selectedBookingIds = if (booking.id in selectedBookingIds)
                                selectedBookingIds - booking.id else selectedBookingIds + booking.id
                        },
                    )
                }
            }

            // ── Scheduled (ACCEPTED) ──
            item {
                BookingSectionHead(
                    title = scheduledSection.label,
                    count = scheduledSection.rows.size,
                    trailing = {
                        // #701: the scheduled cards are selectable too, so the control
                        // that reveals their checkboxes sits on their own heading.
                        AuntieTextBtn(onClick = toggleSelecting) { Text(if (selecting) "Done" else "Select") }
                    },
                )
            }
            if (scheduledBookings.isEmpty()) {
                item { EmptyHint("Nothing scheduled. Approved requests appear here.") }
            } else {
                // Keyed by doc id when there is one, by position when there is
                // not: a LazyColumn throws on two equal keys, and a booking built
                // locally before its write lands has a blank `@DocumentId`.
                items(scheduledBookings.size, key = { i -> "scheduled-" + scheduledBookings[i].id.ifBlank { "at-$i" } }) { i ->
                    val booking = scheduledBookings[i]
                    BookingSectionCard(
                        booking = booking,
                        catalog = serviceCatalog,
                        onClick = { viewModel.selectBooking(booking) },
                        onApprove = null,
                        onReject = null,
                        onCancel = { viewModel.requestCancel(booking) },
                        timeBlockLabel = timeBlockLabelFor(booking),
                        selecting = selecting,
                        selected = booking.id in selectedBookingIds,
                        onToggleSelect = {
                            selectedBookingIds = if (booking.id in selectedBookingIds)
                                selectedBookingIds - booking.id else selectedBookingIds + booking.id
                        },
                    )
                }
            }

            // ── History (organized: sorted desc, split Completed / Cancelled, capped) ──
            // Auntie's complaint was "raw rows". Split by outcome, cap each subsection
            // (Show more), and show the real count instead of a literal "recent".
            item {
                BookingSectionHead(
                    title = historySection.label,
                    count = historySection.rows.size,
                )
            }
            if (historyBookings.isEmpty()) {
                item { EmptyHint("No past visits yet.") }
            } else {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        HistorySubsection("Completed", completedHistory, timeBlockLabelFor, serviceCatalog) { viewModel.selectBooking(it) }
                        HistorySubsection("Cancelled", cancelledHistory, timeBlockLabelFor, serviceCatalog) { viewModel.selectBooking(it) }
                    }
                }
            }
            // #2031: a request declined before approval has no visit record, so
            // it is read from the server; re-read when the request queue changes.
            item {
                com.tribetails.auntieos.ui.admin.scheduling.DeclinedRequestsSection(
                    zone = bizZone,
                    refreshKey = state.incomingSeries.size to pendingBookings.size,
                    load = { viewModel.listDeclinedRequests() },
                )
            }

            item { Spacer(Modifier.height(72.dp)) }
        }

        AuntieFab(
            onClick  = { viewModel.showAddBookingDialog() },
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp)
        ) {
            Icon(Lucide.Plus, contentDescription = "Add Booking", tint = AuntieTheme.colors.background)
        }

        if (state.showAddBookingDialog) {
            AddEnhancedBookingDialog(
                // #1703: the operator's rate-card KinCare types, the catalog web's
                // New visit uses, so the visit can be priced at invoice time.
                serviceRates     = state.businessSettings.serviceRates,
                serviceDurations = state.businessSettings.serviceDurations,
                allKinfolk   = state.allKinfolk,
                bookingMode  = state.bookingMode,
                initialDate  = state.selectedDate,
                onDismiss    = { viewModel.hideAddBookingDialog() },
                onSave       = { booking, internalNote, notifyHousehold ->
                    viewModel.createBooking(booking, internalNote, notifyHousehold)
                    viewModel.hideAddBookingDialog()
                },
                // #1841: what the confirmation would reach, from the server.
                confirmationPreview = state.newVisitPreview,
                onHouseholdPicked = { kinfolkId ->
                    viewModel.loadNewVisitPreview(kinfolkId)
                    // #1822: the Kin this visit covers, from the server's roster.
                    viewModel.loadKinForNewRequest(kinfolkId.orEmpty())
                },
                kin = state.newRequestKin,
                kinLoading = state.newRequestKinLoading,
                kinError = state.newRequestKinError,
                chooseKin = state.newRequestChooseKin,
                auntieSignedIn = state.auntieSignedIn,
                // #1574: a window that has ended is recorded as Completed, never booked.
                onRecordCompleted = { visit ->
                    viewModel.recordCompletedVisit(
                        kinfolkId = visit.kinfolkId,
                        kinfolkName = visit.kinfolkName,
                        serviceType = visit.serviceType,
                        startUtcIso = visit.startUtcIso,
                        endUtcIso = visit.endUtcIso,
                        durationMinutes = visit.durationMinutes,
                        notes = visit.notes,
                        kinIds = visit.kinIds,
                    )
                    viewModel.hideAddBookingDialog()
                },
                now = viewModel::businessNow,
                bookingSchemas = state.bookingFormSchemas,
                schemaError    = state.bookingSchemaError,
            )
        }

        if (state.showNewRequestDialog) {
            // D1: the five-step wizard, matching the web wizard PR #157 shipped.
            // Availability is decoded ONCE here from state the screen already
            // holds, so no composable inside the wizard touches Firestore.
            val availability = remember(
                state.businessSettings.companyHolidays,
                state.timeSlots,
                state.businessHours,
                state.busyError,
            ) {
                BookingAvailability(
                    closures = state.businessSettings.companyHolidays.map(::parseClosureEntry),
                    blockedByDate = blockedSlotsByDate(state.timeSlots),
                    businessHours = state.businessHours,
                    // Fail loud: a broken busy stream must read as "availability
                    // unknown" in the wizard, never as "nothing is blocked".
                    unknown = state.busyError?.let { "Blocked time couldn't be read ($it)." },
                )
            }
            NewBookingWizard(
                allKinfolk      = state.allKinfolk,
                kin             = state.newRequestKin,
                kinLoading      = state.newRequestKinLoading,
                kinError        = state.newRequestKinError,
                chooseKin       = state.newRequestChooseKin,
                serviceRates    = state.businessSettings.serviceRates,
                serviceDurations = state.businessSettings.serviceDurations,
                availability    = availability,
                businessZone    = businessZone(state.businessSettings.timeZone),
                inFlight        = state.newRequestInFlight,
                error           = state.newRequestError,
                busyOverridable = state.newRequestBusyOverridable,
                onKinfolkSelected = { viewModel.loadKinForNewRequest(it) },
                onDismiss       = { viewModel.hideNewRequestDialog() },
                onCreate        = { submission ->
                    viewModel.createBookingRequest(
                        kinfolkId = submission.kinfolkId,
                        visits = submission.visits,
                        staffNotes = submission.staffNotes,
                        pattern = submission.pattern,
                        weeklyDays = submission.weeklyDays,
                        overrideBusyConflict = submission.overrideBusyConflict,
                        kinIds = submission.kinIds,
                        billing = submission.billing,
                        communication = submission.communication,
                    )
                },
            )
        }

        if (state.showConflictDialog && state.conflictingBookings.isNotEmpty()) {
            ConflictResolutionDialog(
                conflicts          = state.conflictingBookings,
                availabilityResult = state.availabilityResult,
                onResolve          = { forceCreate -> viewModel.resolveConflict(forceCreate) },
                onDismiss          = { viewModel.resolveConflict(false) }
            )
        } else if (state.showConflictDialog && state.availabilityResult != null) {
            ConflictResolutionDialog(
                conflicts          = emptyList(),
                availabilityResult = state.availabilityResult,
                onResolve          = { forceCreate -> viewModel.resolveConflict(forceCreate) },
                onDismiss          = { viewModel.resolveConflict(false) }
            )
        }

        // #1838: the cancel question, with who the household notice reaches.
        state.pendingCancel?.let { booking ->
            AuntieDialog(
                visible = true,
                title = "Cancel this scheduled visit?",
                onDismiss = { viewModel.dismissCancel() },
                footer = {
                    GhostButton(label = "Back", onClick = { viewModel.dismissCancel() })
                    PrimaryButton(label = "Yes, cancel the visit", onClick = { viewModel.confirmCancel() })
                },
            ) {
                Text(
                    "${householdPossessive(booking.kinfolkName)} visit will be cancelled. This cannot be undone.",
                    style = AuntieTheme.typography.bodyMedium,
                    color = AuntieTheme.colors.textPrimary,
                )
                householdNoticeConfirmLine(state.cancelPreview, booking.kinfolkName, state.auntieSignedIn)?.let {
                    Text(it, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                }
            }
        }

        // #2027: a drag asks first, with who the move will tell.
        state.pendingMove?.let { move ->
            AuntieDialog(
                visible = true,
                title = "Move this visit?",
                onDismiss = { viewModel.dismissMove() },
                footer = {
                    GhostButton(label = "Keep it where it was", onClick = { viewModel.dismissMove() })
                    PrimaryButton(label = "Move visit", onClick = { viewModel.confirmMove() })
                },
            ) {
                Text(
                    moveConfirmText(move.booking.kinfolkName, move.startIso),
                    style = AuntieTheme.typography.bodyMedium,
                    color = AuntieTheme.colors.textPrimary,
                )
                householdNoticeConfirmLine(state.movePreview, move.booking.kinfolkName, state.auntieSignedIn)?.let {
                    Text(it, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                }
            }
        }

        state.selectedBooking?.let { booking ->
            BookingDetailsDialog(
                booking      = booking,
                onDismiss    = { viewModel.selectBooking(null) },
                onApprove    = { viewModel.approveBooking(booking) },
                onCancel     = { viewModel.requestCancel(booking) },
                // #1576: the same Mark Completed web Bookings offers beside Cancel.
                onMarkCompleted = { viewModel.markBookingCompleted(booking) },
                onArchive    = { reason -> viewModel.archiveBooking(booking.id, reason) },
                onUnarchive  = { viewModel.unarchiveBooking(booking.id) },
                onSaveNotes  = { newNotes, newSpecial ->
                    viewModel.updateBooking(
                        booking.copy(notes = newNotes, specialInstructions = newSpecial)
                    )
                },
                onReschedule = { date, time ->
                    // #9: snap the chosen reschedule time to 15 min when the operator
                    // enabled it (BusinessSettings.snapRescheduleTo15Min). Android
                    // reschedules via the date/time picker (no drag), so the snap
                    // applies here. Parity with the web drag snap.
                    val snapped = if (state.businessSettings.snapRescheduleTo15Min) snapTimeStringTo15(time) else time
                    viewModel.rescheduleSelectedBooking(date, snapped)
                },
                writeError          = state.scheduleWriteError,
                writeOverride       = state.scheduleWriteOverride,
                writeInFlight       = state.scheduleWriteInFlight,
                // #2027: who a move would tell, from the server.
                moveNoticeLine      = householdNoticeConfirmLine(state.selectedMovePreview, booking.kinfolkName, state.auntieSignedIn),
                onOverrideWrite     = { viewModel.retryScheduleWriteWithOverride() },
                onDismissWriteError = { viewModel.clearScheduleWriteFeedback() },
            )
        }

        // #2283: the bulk Cancel confirm, naming who each household will be told by.
        if (state.pendingBulkCancelIds.isNotEmpty()) {
            val n = state.pendingBulkCancelIds.size
            AuntieDialog(
                visible = true,
                title = if (n == 1) "Cancel 1 visit?" else "Cancel $n visits?",
                onDismiss = { viewModel.dismissBulkCancel() },
                footer = {
                    GhostButton(label = "Back", onClick = { viewModel.dismissBulkCancel() })
                    PrimaryButton(label = "Yes, cancel $n", onClick = {
                        viewModel.confirmBulkCancel()
                        selectedBookingIds = emptySet()
                        selecting = false
                    })
                },
            ) {
                Text(
                    "This cannot be undone.",
                    style = AuntieTheme.typography.bodyMedium,
                    color = AuntieTheme.colors.textPrimary,
                )
                if (state.bulkCancelNoticeLines.isNotEmpty()) {
                    Text(
                        state.bulkCancelNoticeLines.joinToString(" "),
                        style = AuntieTheme.typography.bodyMedium,
                        color = AuntieTheme.colors.textPrimary,
                        modifier = Modifier.testTag("bulkCancelNotice"),
                    )
                }
            }
        }
        // #397 M16: the per-visit review sheet the bulk bar's Reschedule opens.
        if (state.bulkRescheduleOpen) {
            BulkRescheduleSheet(
                targets = state.bulkRescheduleTargets,
                skipped = state.bulkRescheduleSkipped,
                results = state.bulkRescheduleResults,
                inFlight = state.bulkRescheduleInFlight,
                noticeLines = state.bulkRescheduleNoticeLines,
                onConfirm = { entries -> viewModel.bulkRescheduleVisits(entries) },
                onOverride = { bookingId -> viewModel.retryBulkRescheduleWithOverride(bookingId) },
                onDismiss = {
                    // Everything that landed leaves the selection; everything
                    // that did not stays picked, so a retry is one press and not
                    // a re-hunt through the calendar.
                    val moved = state.bulkRescheduleResults
                        .filter { it.status == BulkRescheduleStatus.MOVED }
                        .map { it.bookingId }
                        .toSet()
                    if (moved.isNotEmpty()) selectedBookingIds = selectedBookingIds - moved
                    viewModel.closeBulkReschedule()
                },
            )
        }

        if (showTimeSlotDialog) {
            TimeSlotManagementDialog(
                selectedDate = state.selectedDate,
                blockedSlots = selectedDayBlocked,
                onDismiss    = {
                    showTimeSlotDialog = false
                    viewModel.clearScheduleWriteFeedback()
                },
                onBlock      = { date, start, end, reason, editingSlotId ->
                    viewModel.blockTimeSlot(
                        dateText = date, startTime = start, endTime = end, reason = reason,
                        editingSlotId = editingSlotId,
                    )
                },
                onUnblock    = { viewModel.unblockTimeSlot(it) },
                writeError          = state.scheduleWriteError,
                writeOverride       = state.scheduleWriteOverride,
                writeInFlight       = state.scheduleWriteInFlight,
                onOverrideWrite     = { viewModel.retryScheduleWriteWithOverride() },
                onDismissWriteError = { viewModel.clearScheduleWriteFeedback() },
            )
        }
      }
    }
}

/**
 * Den schedule controls: a mono range navigator (‹ May 25 to 31 ›), the view
 * SegmentedPicker, a Today reset, and a Select toggle for the (gated) bulk path.
 * #701: that toggle is no longer the ONLY one. The Pending approval and Scheduled
 * panels carry their own, beside the cards it acts on; all three drive one mode.
 * Stacks for phone width via a wrapping Column of rows.
 */
@Composable
private fun ScheduleControls(
    rangeLabel: String,
    viewMode: CalendarViewMode,
    selecting: Boolean,
    onToggleSelect: () -> Unit,
    onView: (CalendarViewMode) -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onToday: () -> Unit,
) {
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Range navigator: ‹  May 25 to 31  ›. The label is the same
            // view-aware range the heading used to carry on `detail` (#755):
            // the mock puts the range here and nowhere else, and a navigator
            // that said "May 2026" over a week view named the wrong thing.
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(13.dp))
                    .background(c.surface2)
                    .border(AuntieTheme.dims.borderHairline, c.border, RoundedCornerShape(13.dp))
                    .padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                AuntieIconBtn(onClick = onPrev, modifier = Modifier.size(32.dp)) {
                    Icon(Lucide.ChevronLeft, contentDescription = "Previous", tint = c.textDim)
                }
                Text(
                    text = rangeLabel,
                    style = AuntieTheme.typography.mono.copy(fontSize = 12.5.sp),
                    color = c.textPrimary,
                    modifier = Modifier.padding(horizontal = 4.dp),
                )
                AuntieIconBtn(onClick = onNext, modifier = Modifier.size(32.dp)) {
                    Icon(Lucide.ChevronRight, contentDescription = "Next", tint = c.textDim)
                }
            }
            Spacer(Modifier.weight(1f))
            AuntieTextBtn(onClick = onToday) { Text("Today") }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            SegmentedPicker(
                options = CalendarViewMode.entries.filter { it != CalendarViewMode.AGENDA },
                selected = viewMode,
                onSelect = onView,
                label = { it.displayName },
            )
            Spacer(Modifier.weight(1f))
            GhostButton(
                label = if (selecting) "Done" else "Select",
                onClick = onToggleSelect,
            )
        }
    }
}

/**
 * Bulk action bar (Stage 2 tail) shown while multi-selecting bookings. Surfaces a
 * Select-all toggle, the live selected count, and one button per transition
 * (Approve / Reject / Cancel) that fires batchUpdateBookings on the working set.
 * Actions disable while a batch is in flight or nothing is selected.
 *
 * RESCHEDULE IS THE ONE BUTTON HERE THAT OPENS A SHEET INSTEAD OF FIRING A WRITE
 * (#397 M16). The other three are one transition applied to a list of ids; a
 * reschedule needs a distinct new window PER visit, which no bar of one-press
 * verbs can express, so this press hands the selection to [BulkRescheduleSheet]
 * and the sheet is what supplies each visit's own time.
 */
@Composable
private fun BulkBookingActionBar(
    selectedCount: Int,
    /** #1607: the transitions at least one picked row can take, plus "RESCHEDULE" when any can move. */
    offered: List<String>,
    inFlight: Boolean,
    allSelected: Boolean,
    onSelectAll: () -> Unit,
    onAction: (String) -> Unit,
    onReschedule: () -> Unit,
) {
    val canAct = selectedCount > 0 && !inFlight
    DenPanel(title = "Bulk actions") {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                GhostButton(
                    label = if (allSelected) "Clear all" else "Select all",
                    onClick = onSelectAll,
                )
                Spacer(Modifier.weight(1f))
                Text(
                    text = if (inFlight) "Applying…" else "$selectedCount selected",
                    style = AuntieTheme.typography.mono.copy(fontSize = 12.sp),
                    color = AuntieTheme.colors.textDim,
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                // #1607: Approve and Reject on scheduled visits could only ever skip.
                if ("APPROVE" in offered) PrimaryButton(label = "Approve", enabled = canAct, onClick = { onAction("APPROVE") })
                if ("REJECT" in offered) GhostButton(label = "Reject", onClick = { if (canAct) onAction("REJECT") }, enabled = canAct)
                if ("CANCEL" in offered) GhostButton(label = "Cancel", onClick = { if (canAct) onAction("CANCEL") }, enabled = canAct)
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if ("RESCHEDULE" in offered) GhostButton(label = "Reschedule", onClick = { if (canAct) onReschedule() }, enabled = canAct)
            }
        }
    }
}

/**
 * The per-visit review sheet (#397 M16): every selected visit with its OWN new
 * date and time, prefilled with the window it holds now, confirmed once.
 *
 * IT IS NOT ONE DELTA APPLIED TO EVERYTHING. Five selected visits do not share a
 * new window, so the sheet asks for one per visit and the ViewModel fires
 * `rescheduleBooking` once per visit with that visit's own times. A row left at
 * its prefilled time is not written at all: an audit entry and a household
 * notification for a move nobody made is worse than doing nothing.
 *
 * NOTHING IS SILENTLY DROPPED. [skipped] holds the selected bookings that were
 * never offered a field (a DRAFT has no visit to move) and says so before
 * anything is written; the result list afterwards names every visit that was
 * refused, with the server's own sentence, and offers the override the refusal
 * carries. That offer is drawn only while [BulkRescheduleRow.override] is
 * non-null, which the ViewModel clears after one try, so the same losing move is
 * never offered twice, and a company closure never carries one at all.
 */
@Composable
private fun BulkRescheduleSheet(
    targets: List<BulkRescheduleTarget>,
    skipped: List<BulkRescheduleRow>,
    results: List<BulkRescheduleRow>,
    inFlight: Boolean,
    /** #2283: who each household will be told by. */
    noticeLines: List<String> = emptyList(),
    onConfirm: (List<BulkRescheduleEntry>) -> Unit,
    onOverride: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val c = AuntieTheme.colors
    // One draft per visit, seeded from its prefill. Keyed by the booking id, so
    // a row's fields cannot end up attached to another household's visit.
    val drafts = remember(targets) {
        mutableStateMapOf<String, Pair<String, String>>().apply {
            targets.forEach { put(it.bookingId, it.date to it.time) }
        }
    }
    val showingResults = results.isNotEmpty()

    // A back press or an outside tap reaches this dismiss, which no button's
    // `enabled` can gate. Dismissing mid-run would close the sheet while the
    // remaining visits are still being written, and the refusals those writes
    // come back with would land in state nothing renders: the operator would be
    // told nothing about writes that really happened.
    Dialog(
        onDismissRequest = { if (!inFlight) onDismiss() },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        AuntieCard(modifier = Modifier.fillMaxWidth(0.95f), containerColor = c.background) {
            Column(
                modifier = Modifier.padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = if (showingResults) bulkRescheduleSummary(results) else "Reschedule selected visits",
                    style = AuntieTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = c.textPrimary,
                )

                if (showingResults) {
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(results, key = { it.bookingId }) { row ->
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(
                                    text = row.name,
                                    style = AuntieTheme.typography.labelLarge,
                                    color = when (row.status) {
                                        BulkRescheduleStatus.MOVED -> c.textPrimary
                                        BulkRescheduleStatus.REFUSED -> c.error
                                        BulkRescheduleStatus.SKIPPED -> c.warning
                                    },
                                )
                                Text(row.message, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                row.override?.let { kind ->
                                    Text(
                                        com.tribetails.auntieos.data.repository.scheduleOverrideHint(kind),
                                        style = AuntieTheme.typography.labelSmall,
                                        color = c.textDim,
                                    )
                                    GhostButton(
                                        label = "Move anyway",
                                        enabled = !inFlight,
                                        onClick = { if (!inFlight) onOverride(row.bookingId) },
                                    )
                                }
                            }
                        }
                    }
                } else {
                    Text(
                        "Every visit keeps its own time. Adjust the ones that are moving and leave the " +
                            "rest, then confirm once. A visit left at the time it already has is not written.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                    // #2283: who each household will be told by, before anything moves.
                    if (noticeLines.isNotEmpty()) {
                        Text(
                            noticeLines.joinToString(" "),
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                            modifier = Modifier.testTag("bulkRescheduleNotice"),
                        )
                    }
                    if (targets.isEmpty()) {
                        Text(
                            "None of the selected bookings has a visit on the books to move.",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.warning,
                        )
                    }
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth().heightIn(max = 380.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(targets, key = { it.bookingId }) { target ->
                            val draft = drafts[target.bookingId] ?: (target.date to target.time)
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(target.name, style = AuntieTheme.typography.labelLarge, color = c.textPrimary)
                                Text(
                                    "Now ${target.currentStart.ifBlank { "not set" }}",
                                    style = AuntieTheme.typography.labelSmall,
                                    color = c.textDim,
                                )
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    AuntieField(
                                        value = draft.first,
                                        onValueChange = { drafts[target.bookingId] = it to draft.second },
                                        label = "Date (YYYY-MM-DD)",
                                        enabled = !inFlight,
                                        modifier = Modifier.weight(1f),
                                    )
                                    AuntieField(
                                        value = draft.second,
                                        onValueChange = { drafts[target.bookingId] = draft.first to it },
                                        label = "Time (HH:MM)",
                                        enabled = !inFlight,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                        }
                    }
                }

                if (skipped.isNotEmpty() && !showingResults) {
                    Text("NOT OFFERED A NEW TIME", style = AuntieTheme.typography.labelSmall, color = c.kinfolkOrange)
                    skipped.forEach { row ->
                        Text(
                            "${row.name}: ${row.message}",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                        )
                    }
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    if (showingResults) {
                        PrimaryButton(label = "Done", enabled = !inFlight, onClick = onDismiss)
                    } else {
                        AuntieTextBtn(onClick = { if (!inFlight) onDismiss() }) { Text("Back") }
                        Spacer(Modifier.width(8.dp))
                        PrimaryButton(
                            label = if (inFlight) "Moving…" else "Reschedule ${targets.size}",
                            enabled = targets.isNotEmpty() && !inFlight,
                            onClick = {
                                onConfirm(
                                    targets.map { target ->
                                        val draft = drafts[target.bookingId] ?: (target.date to target.time)
                                        BulkRescheduleEntry(target.bookingId, draft.first, draft.second)
                                    },
                                )
                            },
                        )
                    }
                }
            }
        }
    }
}

/** The mock's `.ct`: a quiet mono count beside a section title. */
@Composable
private fun SectionCount(count: String) {
    if (count.isBlank()) return
    Text(count, style = AuntieTheme.typography.mono, color = AuntieTheme.colors.textDim)
}

/**
 * The mock's `.sec h3` (#755): the section's name in the serif headline with
 * the count in quiet mono beside it, and the block's own controls at the right
 * edge. It sits on the page, not in a panel: the cards under it are the glass,
 * and a glass box around glass cards is what the three DenPanels here used to
 * draw. No explanation line, because the mock's heading carries none.
 */
@Composable
private fun BookingSectionHead(
    title: String,
    count: Int,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        // The title block takes the weight, so on a narrow phone the name
        // wraps under the controls rather than pushing them off the edge.
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            Text(
                title,
                style = AuntieTheme.typography.headlineMedium,
                color = AuntieTheme.colors.textPrimary,
                modifier = Modifier.weight(1f, fill = false).semantics { heading() },
            )
            SectionCount(count.toString())
        }
        if (trailing != null) trailing()
    }
}

/**
 * Day-agenda row in the Den vocabulary (mirrors the web ScheduleScreen DayAgenda):
 * a service-toned accent bar, the start time, then title + ServicePill +
 * AuntieStatusPill and a subtitle. The whole row opens the booking detail.
 *
 * DRAG-TO-RESCHEDULE LIVES HERE (#575), on the agenda the operator actually
 * uses, and it is a LONG-PRESS drag rather than a plain one for a reason: this
 * list scrolls, and a gesture that claimed every downward drag would eat the
 * scroll. Long-press was previously bound to "open the booking detail" — which
 * is exactly what a plain TAP already did, so it was a second way to do one
 * thing — and the panel's own subtitle already told the operator that
 * long-press is the reschedule gesture. Nothing is lost by making it the real
 * one.
 *
 * IT REPLACES A CHAIN THAT WAS NEVER CALLED. `EnhancedAgendaView` and
 * `EnhancedBookingCard` carried a working drag and an unreachable one:
 * nothing in the app rendered either, so the ViewModel's `startDragBooking` /
 * `completeDrag` were machinery with no gesture attached — and `completeDrag`
 * wrote `enhanced_bookings` straight from the client rather than calling the
 * reschedule callable. Both composables are deleted; the drag is now on the
 * row that is on screen, and the drop goes through
 * `EnhancedSchedulingViewModel.completeDrag`, which is the same
 * `rescheduleBooking` path the detail sheet's Reschedule form uses, guards,
 * overrides and all.
 *
 * ONLY A CONFIRMED VISIT IS DRAGGABLE, on the same test the detail sheet's
 * Reschedule block uses: a request nobody has approved has no visit to move.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun AdminBookingAgendaRow(
    booking: EnhancedBooking,
    onClick: () -> Unit,
    /** #1592: the KinCare catalog the service is named and coloured against. */
    catalog: ServiceCatalog = ServiceCatalog(),
    /** 15 when the operator turned on "Snap drag-to-reschedule to 15 min", else 1. Parity with web. */
    snapMinutes: Int = DRAG_MINUTE_SNAP,
    isDragging: Boolean = false,
    dragPreviewStart: LocalDateTime? = null,
    dragPreviewEnd: LocalDateTime? = null,
    onStartDrag: ((EnhancedBooking, LocalDateTime) -> Unit)? = null,
    onDragUpdate: ((LocalDateTime) -> Unit)? = null,
    onDragComplete: (() -> Unit)? = null,
    onDragCancel: (() -> Unit)? = null,
) {
    val c = AuntieTheme.colors
    val accent = bookingServiceTint(booking, catalog)
    val serviceName = booking.baseServiceTitle.takeIf { it.isNotBlank() }?.let { catalog.nameOf(it) }
    val serviceText = serviceName ?: booking.title.ifBlank { "KinCare Visit" }
    val bookingStart = parseIsoDateTimeOrNull(booking.startDateTime)
    // No start time we can read is no window we can move: the row still opens,
    // it just cannot be dragged onto a time nobody could name.
    val draggable = onStartDrag != null && booking.status == BookingStatus.ACCEPTED && bookingStart != null

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(if (isDragging) c.kinfolkOrange.copy(alpha = 0.18f).compositeOver(c.surfaceGlass) else c.surfaceGlass)
            .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(18.dp))
            .clickable(onClick = onClick)
            .then(
                // Keyed on the WINDOW as well as the id: `pointerInput` does not
                // restart while its keys compare equal, so keying on the id alone
                // would leave the gesture coroutine holding the booking it
                // captured before a successful move. The second drag of the same
                // visit would then compute from its pre-move start, which is the
                // stale-state write this whole PR exists to remove.
                if (!draggable) Modifier else Modifier.pointerInput(
                    booking.id, booking.startDateTime, booking.endDateTime, snapMinutes,
                ) {
                    var accumulatedY = 0f
                    detectDragGesturesAfterLongPress(
                        onDragStart = {
                            accumulatedY = 0f
                            onStartDrag?.invoke(booking, bookingStart!!)
                        },
                        onDragEnd = { accumulatedY = 0f; onDragComplete?.invoke() },
                        onDragCancel = { accumulatedY = 0f; onDragCancel?.invoke() },
                    ) { change, dragAmount ->
                        accumulatedY += dragAmount.y
                        val snap = if (snapMinutes <= 0) 1 else snapMinutes
                        val rawMinutes = (accumulatedY / DRAG_PIXELS_PER_MINUTE).roundToInt()
                        val snapped = (rawMinutes.toFloat() / snap).roundToInt() * snap
                        onDragUpdate?.invoke(bookingStart!!.plusMinutes(snapped.toLong()))
                        change.consume()
                    }
                }
            )
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .width(4.dp)
                .height(64.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(accent),
        )
        Text(
            text = bookingDisplayTime(booking.startDateTime),
            style = AuntieTheme.typography.titleLarge,
            color = c.textPrimary,
        )
        Box(modifier = Modifier.width(1.dp).height(64.dp).background(c.borderSoft))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = serviceText,
                    style = AuntieTheme.typography.titleMedium,
                    color = c.textPrimary,
                    modifier = Modifier.weight(1f),
                )
                AuntieStatusPill(
                    label = bookingStatusBadge(booking, LocalBusinessZone.current),
                    tone = bookingStatusTone(booking, LocalBusinessZone.current),
                    showDot = true,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (serviceName != null) {
                    // The pill tones by the name it shows, the legend swatch's key (#1592).
                    ServicePill(serviceName)
                }
                Text(text = bookingSubtitle(booking), style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            // Live preview of where the drop would land. Nothing is written
            // until the finger lifts, and a drop back where the visit already
            // was writes nothing at all.
            if (isDragging && dragPreviewStart != null && dragPreviewEnd != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = Lucide.GripVertical,
                        contentDescription = null,
                        tint = c.warning,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = "Move to " + dragPreviewStart.format(AdminTime.CLOCK) +
                            " - " + dragPreviewEnd.format(AdminTime.CLOCK),
                        style = AuntieTheme.typography.labelSmall,
                        color = c.textPrimary,
                    )
                }
            }
        }
    }
}

/** Most-recent rows shown per History subsection before "Show more". */
private const val HISTORY_PAGE = 6

/**
 * One organized History bucket (mirrors the web HistorySubsection): a labelled
 * sub-header with the real count, the most-recent [HISTORY_PAGE] rows, and a
 * Show-more/less toggle so a large legacy import never renders all at once.
 */
@Composable
private fun HistorySubsection(
    label: String,
    bookings: List<EnhancedBooking>,
    timeBlockLabelFor: (EnhancedBooking) -> String?,
    catalog: ServiceCatalog,
    onSelect: (EnhancedBooking) -> Unit,
) {
    if (bookings.isEmpty()) return
    var expanded by remember(label, bookings.size) { mutableStateOf(false) }
    val visible = if (expanded) bookings else bookings.take(HISTORY_PAGE)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(label, style = AuntieTheme.typography.titleSmall, color = AuntieTheme.colors.textPrimary)
            SectionCount(bookings.size.toString())
        }
        visible.forEach { booking ->
            BookingSectionCard(
                booking = booking,
                catalog = catalog,
                onClick = { onSelect(booking) },
                onApprove = null,
                onReject = null,
                onCancel = null,
                timeBlockLabel = timeBlockLabelFor(booking),
            )
        }
        if (bookings.size > HISTORY_PAGE) {
            GhostButton(
                label = if (expanded) "Show less" else "Show ${bookings.size - HISTORY_PAGE} more",
                onClick = { expanded = !expanded },
            )
        }
    }
}

/**
 * Booking-section card (mirrors the web Bookings row): status accent bar, the
 * household's initials avatar, name + service/date/block subtitle, optional
 * per-card actions, then a status pill and note preview. Used by the Pending /
 * Scheduled / History sections.
 *
 * #704 gave the web row the mock's full card anatomy; the avatar was the one
 * piece this card did not already carry, and the mock draws one on every card.
 * `AuntieAvatar` derives the monogram from the name itself, the same way the
 * Invoices row does.
 *
 * #755, the skin pass: the name is the mock's `.nm`, the serif at titleLarge
 * (it was Hanken titleMedium), and the pill and the note sit INSIDE the info
 * column under the service line, where the mock's `.info` puts them, rather
 * than as a full-width row under the whole card.
 */
@Composable
private fun BookingSectionCard(
    booking: EnhancedBooking,
    onClick: () -> Unit,
    /** #1592: the KinCare catalog the service is named against. */
    catalog: ServiceCatalog = ServiceCatalog(),
    onApprove: (() -> Unit)?,
    onReject: (() -> Unit)?,
    onCancel: (() -> Unit)?,
    timeBlockLabel: String? = null,
    selecting: Boolean = false,
    selected: Boolean = false,
    onToggleSelect: (() -> Unit)? = null,
) {
    val c = AuntieTheme.colors
    val tone = bookingStatusTone(booking, LocalBusinessZone.current)
    val hasName = booking.kinfolkName.isNotBlank()
    // In select mode the whole card toggles selection instead of opening the detail.
    val cardClick = if (selecting && onToggleSelect != null) onToggleSelect else onClick

    GlassSurface(cornerRadius = 18.dp, modifier = Modifier.fillMaxWidth().clickable(onClick = cardClick)) {
        Column(modifier = Modifier.padding(14.dp)) {
            // `IntrinsicSize.Min` on the row so the accent bar can stretch to
            // the card's full height (the mock's `align-self: stretch`): a card
            // with a note is taller than one without, and a 46dp bar beside a
            // four-line column stopped short of the note it belonged to.
            Row(
                modifier = Modifier.height(IntrinsicSize.Min),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(13.dp),
            ) {
                if (selecting && onToggleSelect != null) {
                    AuntieCheckbox(checked = selected, onCheckedChange = { onToggleSelect() })
                }
                Box(
                    Modifier
                        .width(4.dp)
                        .fillMaxHeight()
                        .defaultMinSize(minHeight = 46.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(tone.color(c)),
                )
                AuntieAvatar(
                    initials = if (hasName) booking.kinfolkName else "?",
                    gradientSeed = booking.kinfolkId.ifBlank { booking.kinfolkName },
                    size = 44.dp,
                    shape = RoundedCornerShape(13.dp),
                )
                Column(Modifier.weight(1f)) {
                    Text(
                        text = if (hasName) booking.kinfolkName else "Unnamed Kinfolk",
                        style = if (hasName) AuntieTheme.typography.titleLarge
                                else AuntieTheme.typography.titleLarge.copy(fontStyle = FontStyle.Italic),
                        color = if (hasName) c.textPrimary else c.textFaint,
                    )
                    Text(
                        text = "${booking.baseServiceTitle.takeIf { it.isNotBlank() }?.let { catalog.nameOf(it) } ?: booking.title.ifBlank { "Visit" }} · ${bookingDateLabel(booking, LocalBusinessZone.current)}" +
                            (timeBlockLabel?.let { " · $it block" } ?: ""),
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                    Spacer(Modifier.height(7.dp))
                    AuntieStatusPill(label = bookingStatusBadge(booking, LocalBusinessZone.current), tone = tone, mono = true)
                    val notePreview = booking.specialInstructions.ifBlank { booking.notes }
                    if (notePreview.isNotBlank()) {
                        Spacer(Modifier.height(7.dp))
                        Text(
                            text = "Note: ${cutWhole(notePreview, 120)}",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                        )
                    }
                }
                when {
                    // Per-card actions are suppressed in select mode (the bulk bar drives transitions).
                    selecting -> Unit
                    onApprove != null && onReject != null -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PrimaryButton(label = "Approve", onClick = onApprove)
                        GhostButton(label = "Reject", onClick = onReject)
                    }
                    onCancel != null -> GhostButton(label = "Cancel", onClick = onCancel)
                    else -> Unit
                }
            }
        }
    }
}

/**
 * B7 (A8): the schedule colour key. Mirror of the web ScheduleLegend — one swatch per
 * real service type plus the "Other / unmapped" and "Busy" fallbacks, so the operator
 * can read what the agenda colours mean.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ScheduleLegend(serviceTypes: List<String>, catalog: ServiceCatalog) {
    val c = AuntieTheme.colors
    // The mock's legend: one swatch per service type on screen, then Busy.
    // The "Other / unmapped" row that used to follow is gone (#755): the mock
    // has no such entry, and `serviceTone` gives every type a colour, so the
    // row keyed a swatch nothing on the calendar wore.
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // #2026: one entry per colour, naming every type that wears it.
        legendGroups(serviceTypes, catalog).forEach { (tone, types) ->
            LegendItem(types.joinToString(", ")) { Box(Modifier.size(11.dp).clip(RoundedCornerShape(4.dp)).background(tone.color(c))) }
        }
        LegendItem("Busy") { BusySwatch(Modifier.size(11.dp)) }
    }
}

/**
 * #2026: the legend's entries, one per colour, each naming every type that
 * wears it, in the order given. Since #1736 most KinCare types share one
 * orange, and three identical swatches keyed nothing.
 */
internal fun legendGroups(
    serviceTypes: List<String>,
    catalog: ServiceCatalog = ServiceCatalog(),
): List<Pair<com.tribetails.auntieos.ui.components.AuntieStatusTone, List<String>>> =
    serviceTypes.groupBy { visitTypeTone(it, catalog) }.map { (tone, types) -> tone to types }

@Composable
private fun LegendItem(label: String, swatch: @Composable () -> Unit) {
    val c = AuntieTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        swatch()
        Text(label, style = AuntieTheme.typography.bodySmall, color = c.textDim)
    }
}

/**
 * The hatch every busy mark on this screen wears (#755): the legend swatch,
 * the agenda band and the month cell's marker. The mock draws a busy block as
 * cream-dim stripes at 45 degrees over navy-3 inside a dashed hairline, and a
 * legend swatch that does not match the mark it stands for keys nothing.
 * Drawn behind the caller's own content, clipped to the box.
 */
private fun Modifier.busyHatch(fill: Color, stripe: Color, edge: Color, cornerDp: Float): Modifier = drawBehind {
    val corner = CornerRadius(cornerDp.dp.toPx(), cornerDp.dp.toPx())
    drawRoundRect(color = fill, cornerRadius = corner)
    clipRect {
        val step = 6.dp.toPx()
        val stroke = 3.dp.toPx()
        var x = -size.height
        while (x < size.width) {
            drawLine(color = stripe, start = Offset(x, size.height), end = Offset(x + size.height, 0f), strokeWidth = stroke)
            x += step * 2
        }
    }
    val strokePx = 1.dp.toPx()
    val inset = strokePx / 2f
    drawRoundRect(
        brush = SolidColor(edge),
        topLeft = Offset(inset, inset),
        size = Size(size.width - strokePx, size.height - strokePx),
        cornerRadius = corner,
        style = Stroke(width = strokePx, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()), 0f)),
    )
}

@Composable
private fun BusySwatch(modifier: Modifier = Modifier) {
    val c = AuntieTheme.colors
    Box(
        modifier.busyHatch(
            fill = c.surface2,
            stripe = c.textFaint.copy(alpha = 0.26f),
            edge = c.textDim.copy(alpha = 0.4f),
            cornerDp = 4f,
        ),
    )
}

/**
 * Service-type tint for a booking, faded when cancelled. Keyed on the resolved
 * service name ([bookingServiceTone], #1592), the same key the legend swatch
 * and the agenda pill use, so a stored `visit_60` wears its KinCare's colour.
 */
@Composable
private fun bookingServiceTint(booking: EnhancedBooking, catalog: ServiceCatalog): Color {
    val c = AuntieTheme.colors
    if (booking.status == BookingStatus.REJECTED) return c.textFaint
    // #2026: the catalog's colour for the type, the one its legend swatch wears.
    val tone = if (booking.baseServiceTitle.isBlank()) visitTypeTone(booking.title, catalog) else bookingServiceTone(booking.baseServiceTitle, catalog)
    return tone.color(c)
}

/** Den status tone for a booking, keyed to its lifecycle (active-now is its own tone). */
private fun bookingStatusTone(booking: EnhancedBooking, zone: ZoneId): AuntieStatusTone = when (booking.status) {
    BookingStatus.COMPLETED -> AuntieStatusTone.Purple
    BookingStatus.ACCEPTED  -> if (isBookingActiveNow(booking, zone)) AuntieStatusTone.Success else AuntieStatusTone.Teal
    BookingStatus.DRAFT     -> AuntieStatusTone.Orange
    BookingStatus.REJECTED  -> AuntieStatusTone.Muted
}

/**
 * Uppercase status badge label, the same words the web pill shows. ACCEPTED
 * reads SCHEDULED (#755): the mock's pill says Scheduled, `bookingStateInfo`
 * on web says SCHEDULED, and "CONFIRMED" was a third word for one state.
 */
private fun bookingStatusBadge(booking: EnhancedBooking, zone: ZoneId): String = when (booking.status) {
    BookingStatus.COMPLETED -> "COMPLETED"
    BookingStatus.ACCEPTED  -> if (isBookingActiveNow(booking, zone)) "ACTIVE" else "SCHEDULED"
    BookingStatus.DRAFT     -> "PENDING"
    BookingStatus.REJECTED  -> "CANCELLED"
}

/** Human date for a booking row, mirroring the web bookingDateLabel fallback chain. */
private fun bookingDateLabel(booking: EnhancedBooking, zone: ZoneId): String {
    val raw = booking.startDateTime.ifBlank { booking.endDateTime }
    // #2095: the business day, not an instant's UTC day.
    return com.tribetails.auntieos.domain.storedBusinessDayLabel(raw, zone).ifBlank { "Date pending" }
}

@Suppress("unused")
@Composable
private fun KinfolkScheduleHero(
    familyLabel: String,
    hasPending: Boolean,
    onMessageAuntie: () -> Unit,
) {
    Row(
        modifier              = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment     = Alignment.CenterVertically,
    ) {
        Text(text = familyLabel, modifier = Modifier.weight(1f), style = AuntieTheme.typography.displayLarge, color = AuntieTheme.colors.background)

        Box(
            modifier = Modifier.size(56.dp).clip(CircleShape).background(AuntieTheme.colors.surfaceGlass).border(1.dp, AuntieTheme.colors.borderSoft, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Box(modifier = Modifier.size(14.dp).clip(CircleShape).background(if (hasPending) AuntieTheme.colors.error else AuntieTheme.colors.success))
        }

        Box(
            modifier = Modifier
                .height(72.dp)
                .clip(RoundedCornerShape(28.dp))
                .background(AuntieTheme.colors.surfaceGlass)
                .border(1.dp, AuntieTheme.colors.borderSoft, RoundedCornerShape(28.dp))
                .clickable(onClick = onMessageAuntie)
                .padding(horizontal = 16.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text("Message\nAuntie", style = AuntieTheme.typography.headlineMedium, color = AuntieTheme.colors.secondary)
        }
    }
}

/**
 * Den week strip: 7 day cells with a mono day-of-week kicker. The selected day
 * fills primary, today carries the coral accent, and a small dot marks days with
 * visits. Sits inside a DenPanel so it carries no card chrome of its own.
 *
 * #755: today is the mock's `.dcol.today`: the weekday goes coral and the
 * serif number sits in a 34dp coral square, one radius step under the cell.
 * Selected has no mark in the mock (it draws no agenda), so it keeps the
 * primary fill this strip has always used for the day the agenda is showing.
 */
@Composable
private fun AndroidWeekStrip(
    days: List<LocalDate>,
    selectedDate: LocalDate,
    hasItems: (LocalDate) -> Boolean,
    onSelect: (LocalDate) -> Unit,
) {
    val c = AuntieTheme.colors
    Row(
        modifier              = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val today = businessToday(LocalBusinessZone.current)
        days.forEach { day ->
            val selected = day == selectedDate
            val isToday  = day == today
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        when {
                            selected -> c.primary
                            isToday  -> c.coral.copy(alpha = 0.10f)
                            else     -> Color.Transparent
                        }
                    )
                    .border(
                        AuntieTheme.dims.borderHairline,
                        if (selected) Color.Transparent else c.borderSoft,
                        RoundedCornerShape(14.dp),
                    )
                    .clickable { onSelect(day) }
                    .padding(vertical = 9.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text  = day.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.US).uppercase(Locale.US),
                    style = AuntieTheme.typography.mono.copy(fontSize = 10.5.sp, letterSpacing = 1.sp),
                    color = when {
                        selected -> c.background
                        isToday  -> c.coral
                        else     -> c.textDim
                    },
                )
                Box(
                    modifier = if (isToday && !selected) {
                        Modifier.size(34.dp).clip(RoundedCornerShape(11.dp)).background(c.coral)
                    } else {
                        Modifier.height(34.dp)
                    },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text  = day.dayOfMonth.toString(),
                        style = AuntieTheme.typography.headlineSmall.copy(fontSize = 21.sp, fontWeight = FontWeight.Medium),
                        color = when {
                            selected -> c.background
                            isToday  -> BrandCream
                            else     -> c.textPrimary
                        },
                    )
                }
                if (hasItems(day)) {
                    Box(modifier = Modifier.size(5.dp).clip(CircleShape).background(if (selected) c.background.copy(alpha = 0.7f) else c.primary))
                } else {
                    Spacer(Modifier.height(5.dp))
                }
            }
        }
    }
}

@Suppress("unused")
@Composable
private fun ScreenshotBookingCard(
    booking: EnhancedBooking,
    onClick: () -> Unit,
) {
    val accent = screenshotStatusAccent(booking, LocalBusinessZone.current)
    val status = screenshotStatusLabel(booking, LocalBusinessZone.current)

    AuntieCard(
        modifier       = Modifier.fillMaxWidth().clickable(onClick = onClick),
        border         = BorderStroke(1.dp, AuntieTheme.colors.borderSoft),
        shape          = RoundedCornerShape(28.dp),
        containerColor = AuntieTheme.colors.surfaceGlass,
    ) {
        Row(modifier = Modifier.fillMaxWidth().padding(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(modifier = Modifier.width(6.dp).height(116.dp).clip(RoundedCornerShape(999.dp)).background(accent))
            Text(text = bookingDisplayTime(booking.startDateTime), style = AuntieTheme.typography.headlineLarge, color = AuntieTheme.colors.textPrimary)
            Box(modifier = Modifier.width(1.dp).height(84.dp).background(AuntieTheme.colors.borderSoft))
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(text = booking.title.ifBlank { booking.baseServiceTitle.ifBlank { "KinCare Visit" } }, style = AuntieTheme.typography.headlineLarge, color = AuntieTheme.colors.textPrimary)
                    Box(modifier = Modifier.clip(RoundedCornerShape(999.dp)).background(accent.copy(alpha = 0.16f)).padding(horizontal = 12.dp, vertical = 6.dp)) {
                        Text(text = status, style = AuntieTheme.typography.headlineSmall, color = accent)
                    }
                }
                Text(text = bookingSubtitle(booking), style = AuntieTheme.typography.headlineMedium, color = AuntieTheme.colors.textDim)
                booking.notes.takeIf { it.isNotBlank() }?.let {
                    Text(text = it, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim, maxLines = 2)
                }
            }
        }
    }
}

@Suppress("unused")
@Composable
private fun scheduleBackdropBrush(): Brush = Brush.verticalGradient(
    colors = listOf(
        AuntieTheme.colors.primary,
        AuntieTheme.colors.secondary,
        AuntieTheme.colors.tertiary,
        AuntieTheme.colors.accent,
    )
)

private fun androidWeekStripDays(selected: LocalDate): List<LocalDate> {
    val monday = selected.minusDays((selected.dayOfWeek.value - 1).toLong())
    return List(7) { monday.plusDays(it.toLong()) }
}

@Composable
private fun screenshotStatusAccent(booking: EnhancedBooking, zone: ZoneId): Color = when (booking.status) {
    BookingStatus.COMPLETED -> AuntieTheme.colors.secondary
    BookingStatus.ACCEPTED  -> if (isBookingActiveNow(booking, zone)) AuntieTheme.colors.secondary else AuntieTheme.colors.accent
    BookingStatus.DRAFT     -> AuntieTheme.colors.warning
    BookingStatus.REJECTED  -> AuntieTheme.colors.textFaint
}

private fun screenshotStatusLabel(booking: EnhancedBooking, zone: ZoneId): String = when (booking.status) {
    BookingStatus.COMPLETED -> "COMPLETED"
    BookingStatus.ACCEPTED  -> if (isBookingActiveNow(booking, zone)) "ACTIVE" else "CONFIRMED"
    BookingStatus.DRAFT     -> "PENDING"
    BookingStatus.REJECTED  -> "CANCELLED"
}

/** #1158: "now" is the business's wall clock, the same clock the zone-less window is on. */
private fun isBookingActiveNow(booking: EnhancedBooking, zone: ZoneId): Boolean {
    if (booking.status != BookingStatus.ACCEPTED) return false
    return isActiveAt(
        parseIsoDateTimeOrNull(booking.startDateTime),
        parseIsoDateTimeOrNull(booking.endDateTime),
        businessNow(zone),
    )
}

private fun bookingSubtitle(booking: EnhancedBooking): String {
    val who      = booking.kinfolkName.ifBlank { "Kinfolk" }
    val duration = runCatching {
        val start   = parseIsoDateTimeOrNull(booking.startDateTime) ?: return@runCatching null
        val end     = parseIsoDateTimeOrNull(booking.endDateTime)   ?: return@runCatching null
        val minutes = java.time.Duration.between(start, end).toMinutes().toInt()
        if (minutes > 0) "$who • $minutes mins" else who
    }.getOrDefault(who)
    return duration ?: who
}

private fun bookingDisplayTime(iso: String): String = runCatching {
    val dateTime = LocalDateTime.parse(iso, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
    dateTime.format(AdminTime.CLOCK)
}.getOrDefault(iso)

@Composable
fun QuickStatCard(
    title: String,
    value: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    color: Color
) {
    AuntieCard {
        Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Column {
                Text(text = value, style = AuntieTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = AuntieTheme.colors.textPrimary)
                Text(text = title, style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.textPrimary.copy(alpha = 0.7f))
            }
        }
    }
}

/**
 * Read-only "Busy" band for a BLOCKED [BookingTimeSlot] (Google Calendar busy import
 * or any other unavailable window) in the day agenda. Parity with the web BusyBlock:
 * shows NO event detail (the slot has hideDetailsFromKinfolk set and carries no
 * title), only a generic "Busy" label and its placed time range. The band height
 * reflects the slot's duration so longer blocks read as bigger, matching how the web
 * grid sizes a band by [BusyPlacement.heightMinutes]. Not clickable. The android
 * agenda is a vertical list (no pixel time-grid), so [BusyPlacement.topMinutes] is not
 * used for absolute Y here; ordering by start time is handled upstream.
 */
@Composable
private fun BusyBand(slot: BookingTimeSlot, placement: BusyPlacement) {
    val c = AuntieTheme.colors
    // Map duration to a readable band height: ~0.9dp/min, clamped so a short block is
    // still tappable-height and a long one doesn't dominate the agenda.
    val bandHeight = (placement.heightMinutes * 0.9f).dp.coerceIn(28.dp, 120.dp)
    val range = busyRangeLabel(slot.startTime, slot.endTime)

    // #755: the mock's `.ev.blocked`. Hatched over navy-3 inside a dashed
    // hairline, a lock in the corner, the window in mono, and the source line
    // for a Google Calendar mirror (the remedy for one of those is in Google
    // Calendar, not here). The flat faint fill this used to take read as an
    // empty slot rather than a taken one.
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(bandHeight)
            .clip(RoundedCornerShape(11.dp))
            .busyHatch(
                fill = c.surface2,
                stripe = c.textFaint.copy(alpha = 0.26f),
                edge = c.textDim.copy(alpha = 0.4f),
                cornerDp = 11f,
            )
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (range.isNotBlank()) {
                Text(
                    text = range,
                    style = AuntieTheme.typography.mono.copy(fontSize = 9.5.sp, letterSpacing = 0.4.sp),
                    color = c.textDim,
                    maxLines = 1,
                )
            }
            Text(
                // #2025: the reason typed for the block, or "Busy".
                text = com.tribetails.auntieos.ui.admin.scheduling.busySlotName(slot),
                style = AuntieTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = c.textPrimary.copy(alpha = 0.9f),
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            )
            if (slot.source == TimeSlotSource.GOOGLE_BUSY_IMPORT) {
                Text(
                    text = "Google Calendar",
                    style = AuntieTheme.typography.mono.copy(fontSize = 9.5.sp, letterSpacing = 0.5.sp),
                    color = c.textDim.copy(alpha = 0.7f),
                    maxLines = 1,
                )
            }
        }
        Icon(
            imageVector = Lucide.Lock,
            contentDescription = "Read only",
            tint = c.textDim.copy(alpha = 0.6f),
            modifier = Modifier.align(Alignment.TopEnd).size(11.dp),
        )
    }
}

/** "HH:mm to HH:mm" range label for a busy band; tolerant of a blank/short end. */
private fun busyRangeLabel(start: String, end: String): String {
    val s = start.take(5)
    if (s.isBlank()) return ""
    val e = end.take(5)
    return if (e.isNotBlank() && e != s) "$s to $e" else s
}

@Composable
fun EnhancedMonthView(
    currentDate: LocalDate,
    bookings: List<EnhancedBooking>,
    timeSlots: List<BookingTimeSlot>,
    /** #1592: a dot is tinted by the name its legend swatch carries. */
    catalog: ServiceCatalog = ServiceCatalog(),
    onBookingClick: (EnhancedBooking) -> Unit,
    onDateClick: (LocalDate) -> Unit,
    onTimeSlotClick: (BookingTimeSlot) -> Unit
) {
    val yearMonth     = YearMonth.from(currentDate)
    val daysInMonth   = yearMonth.lengthOfMonth()
    val firstDayOfWeek = yearMonth.atDay(1).dayOfWeek.value % 7

    val c = AuntieTheme.colors
    Column {
        // #755: the mock's `.dow` row, mono, tracked, dim. This used to draw in
        // whatever colour the Material default resolved to, which on the navy
        // ground was the one line on the calendar not in the palette.
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            listOf("S", "M", "T", "W", "T", "F", "S").forEach { day ->
                Text(
                    day,
                    modifier = Modifier.weight(1f),
                    textAlign = TextAlign.Center,
                    style = AuntieTheme.typography.mono.copy(fontSize = 10.5.sp, letterSpacing = 1.sp),
                    color = c.textDim,
                )
            }
        }
        Spacer(Modifier.height(8.dp))

        var currentDay = 1
        for (week in 0..5) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                for (dayOfWeek in 0..6) {
                    if (week == 0 && dayOfWeek < firstDayOfWeek || currentDay > daysInMonth) {
                        Box(modifier = Modifier.weight(1f).aspectRatio(1f))
                    } else {
                        val date        = yearMonth.atDay(currentDay)
                        val dayBookings = bookings.filter { booking ->
                            try {
                                val bookingDate = LocalDateTime.parse(booking.startDateTime, DateTimeFormatter.ISO_LOCAL_DATE_TIME).toLocalDate()
                                bookingDate == date
                            } catch (e: Exception) { false }
                        }
                        val dayTimeSlots = timeSlots.filter { it.date == date.format(DateTimeFormatter.ISO_LOCAL_DATE) }
                        EnhancedDayCell(
                            date           = date,
                            bookings       = dayBookings,
                            timeSlots      = dayTimeSlots,
                            catalog        = catalog,
                            modifier       = Modifier.weight(1f),
                            onDateClick    = onDateClick,
                            onBookingClick = onBookingClick,
                            onTimeSlotClick = onTimeSlotClick
                        )
                        currentDay++
                    }
                }
            }
        }
    }
}

@Composable
fun EnhancedDayCell(
    date: LocalDate,
    bookings: List<EnhancedBooking>,
    timeSlots: List<BookingTimeSlot>,
    catalog: ServiceCatalog = ServiceCatalog(),
    modifier: Modifier,
    onDateClick: (LocalDate) -> Unit,
    onBookingClick: (EnhancedBooking) -> Unit,
    onTimeSlotClick: (BookingTimeSlot) -> Unit
) {
    val c = AuntieTheme.colors
    val isToday        = date == businessToday(LocalBusinessZone.current)
    val blockedSlots   = timeSlots.filter { !it.isAvailable }
    val hasBlockedSlots = blockedSlots.isNotEmpty()

    // #755: every colour off the theme. This cell drew `Color.Red` for a
    // blocked day and `Color.Green` for an accepted visit, neither of which
    // is in the palette, and filled today orange when the mock puts today's
    // number in a coral square and tints nothing else. The dots read the same
    // `serviceTone` the legend and the agenda rows use, faded when cancelled,
    // and a blocked day wears the hatch every other busy mark wears.
    Column(
        modifier = modifier
            .aspectRatio(1f)
            .padding(2.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(c.surface2)
            .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(8.dp))
            .clickable { onDateClick(date) }
            .padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            modifier = if (isToday) Modifier.size(22.dp).clip(RoundedCornerShape(7.dp)).background(c.coral) else Modifier.height(22.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text       = date.dayOfMonth.toString(),
                style      = AuntieTheme.typography.titleSmall,
                color      = if (isToday) BrandCream else c.textPrimary,
                fontWeight = if (isToday) FontWeight.Medium else FontWeight.Normal,
            )
        }
        if (bookings.isNotEmpty()) {
            Spacer(Modifier.height(2.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                bookings.take(3).forEach { booking ->
                    Box(
                        modifier = Modifier.size(4.dp).clip(CircleShape)
                            .background(bookingServiceTint(booking, catalog))
                            .clickable { onBookingClick(booking) }
                    )
                }
                if (bookings.size > 3) {
                    Text(text = "+${bookings.size - 3}", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                }
            }
        }
        if (hasBlockedSlots) {
            Spacer(Modifier.height(2.dp))
            Row(
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                verticalAlignment     = Alignment.CenterVertically,
                modifier              = Modifier.clickable { blockedSlots.firstOrNull()?.let(onTimeSlotClick) }
            ) {
                BusySwatch(Modifier.size(width = 12.dp, height = 7.dp))
                Text(
                    text = com.tribetails.auntieos.ui.admin.scheduling.monthBusyLine(blockedSlots),
                    maxLines = 1,
                    overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                    style = AuntieTheme.typography.labelSmall,
                    color = c.textDim,
                )
            }
        }
    }
}

// `EnhancedAgendaView` and `EnhancedBookingCard` stood here: a whole second
// agenda list, with the app's only drag gesture on it, that NOTHING rendered.
// Their drop called `completeDrag`, which wrote `enhanced_bookings` straight
// from the client instead of the reschedule callable, so the machinery was
// both unreachable and wrong. #575 moved the drag onto `AdminBookingAgendaRow`,
// the row the operator is actually looking at, and routed the drop through
// `rescheduleBooking`. Deleted rather than left as a spare: an unreachable
// second copy of a gesture is where the next divergence starts.

/**
 * Block and unblock windows on ONE day, from the calendar (#574).
 *
 * REACHABLE AS OF #574, and that is half the fix. This dialog was written,
 * never opened by anything, and the month grid's blocked-slot tap was wired to
 * `onTimeSlotClick = {}` — a control that looked live and did nothing. The tap
 * now opens this, so the Schedule screen has the block-time entry point the web
 * and desktop admins already have.
 *
 * The other half is where the write goes. "Block Time" here used to reach
 * `createTimeSlot`, a direct client write to a collection `firestore.rules`
 * denies every client write to; it now goes through `createBlockedTimeSlot`,
 * with the date parsed and the window ordered before anything is sent, and the
 * server's refusal (plus its "Block anyway", where one is allowed) shown in
 * [ScheduleWriteBanner].
 */
@Composable
fun TimeSlotManagementDialog(
    selectedDate: LocalDate,
    blockedSlots: List<BookingTimeSlot>,
    onDismiss: () -> Unit,
    /** [editingSlotId] is set when the form is changing an existing block (#2025). */
    onBlock: (date: String, start: String, end: String, reason: String, editingSlotId: String?) -> Unit,
    onUnblock: (String) -> Unit,
    writeError: String? = null,
    writeOverride: com.tribetails.auntieos.data.repository.ScheduleOverrideKind? = null,
    writeInFlight: Boolean = false,
    onOverrideWrite: () -> Unit = {},
    onDismissWriteError: () -> Unit = {},
) {
    var startTime by remember { mutableStateOf("09:00") }
    var endTime   by remember { mutableStateOf("17:00") }
    var reason    by remember { mutableStateOf("Blocked") }
    // #2025: the block the form is changing, or null when it makes a new one.
    var editingId by remember { mutableStateOf<String?>(null) }
    val labels = blockFormLabels(editing = editingId != null)

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        AuntieCard(
            modifier       = Modifier.fillMaxWidth(0.95f).fillMaxHeight(0.85f),
            containerColor = AuntieTheme.colors.background
        ) {
            Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(text = "Manage Time Blocks", style = AuntieTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = AuntieTheme.colors.textPrimary)
                    AuntieIconBtn(onClick = onDismiss) { Icon(Lucide.X, contentDescription = "Close", tint = AuntieTheme.colors.textDim) }
                }
                Text(text = selectedDate.format(DateTimeFormatter.ofPattern("EEEE, MMM d")), style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary.copy(alpha = 0.75f))
                Box(modifier = Modifier.padding(vertical = 10.dp).fillMaxWidth().height(1.dp).background(AuntieTheme.colors.border))
                AuntieField(value = startTime, onValueChange = { startTime = it }, label = "START TIME (HH:MM)", modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                AuntieField(value = endTime, onValueChange = { endTime = it }, label = "END TIME (HH:MM)", modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                AuntieField(value = reason, onValueChange = { reason = it }, label = "REASON", modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(12.dp))
                PrimaryButton(
                    label    = if (writeInFlight) labels.busy else labels.action,
                    onClick  = {
                        onBlock(
                            selectedDate.format(DateTimeFormatter.ISO_LOCAL_DATE),
                            startTime,
                            endTime,
                            reason,
                            editingId,
                        )
                    },
                    enabled  = !writeInFlight,
                    modifier = Modifier.fillMaxWidth()
                )
                if (editingId != null) {
                    GhostButton(
                        label = "Cancel edit",
                        onClick = {
                            editingId = null
                            startTime = "09:00"
                            endTime = "17:00"
                            reason = "Blocked"
                            onDismissWriteError()
                        },
                        enabled = !writeInFlight,
                    )
                }
                ScheduleWriteBanner(
                    message       = writeError,
                    override      = writeOverride,
                    busy          = writeInFlight,
                    title         = labels.errorTitle,
                    overrideLabel = labels.override,
                    onOverride    = onOverrideWrite,
                    onDismiss     = onDismissWriteError,
                )
                Box(modifier = Modifier.padding(vertical = 10.dp).fillMaxWidth().height(1.dp).background(AuntieTheme.colors.border))
                Text(text = "Blocked Slots", style = AuntieTheme.typography.titleMedium, fontWeight = FontWeight.Medium, color = AuntieTheme.colors.textPrimary)
                if (blockedSlots.isEmpty()) {
                    Box(modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp), contentAlignment = Alignment.Center) {
                        Text("No blocked slots for this day.", color = AuntieTheme.colors.textPrimary.copy(alpha = 0.7f))
                    }
                } else {
                    LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(blockedSlots) { slot ->
                            AuntieCard(containerColor = AuntieTheme.colors.surface) {
                                Row(modifier = Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(text = "${slot.startTime} - ${slot.endTime}", style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary, fontWeight = FontWeight.Medium)
                                        if (slot.notes.isNotBlank()) {
                                            Text(text = slot.notes, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textPrimary.copy(alpha = 0.7f))
                                        }
                                    }
                                    // Unblock only on the operator's OWN blocks: a
                                    // Google Calendar mirror comes straight back on
                                    // the next sync, so the server refuses to delete
                                    // it and this must not offer to.
                                    if (slot.source == TimeSlotSource.GOOGLE_BUSY_IMPORT) {
                                        Text(
                                            text  = "From Google Calendar",
                                            style = AuntieTheme.typography.labelSmall,
                                            color = AuntieTheme.colors.textPrimary.copy(alpha = 0.7f),
                                        )
                                    } else {
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                            // #2025: Edit loads this block into the form above.
                                            GhostButton(
                                                label = "Edit",
                                                onClick = {
                                                    editingId = slot.id
                                                    startTime = slot.startTime
                                                    endTime = slot.endTime
                                                    reason = slot.notes
                                                    onDismissWriteError()
                                                },
                                                enabled = !writeInFlight,
                                            )
                                            // #2025: asks first.
                                            com.tribetails.auntieos.ui.admin.scheduling.UnblockControl(
                                                enabled = !writeInFlight,
                                                onUnblock = { onUnblock(slot.id) },
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** #1574: what New Booking hands back when the window has ended and the visit is written down as Completed. */
data class RecordCompletedVisit(
    val kinfolkId: String,
    val kinfolkName: String,
    val serviceType: String,
    val startUtcIso: String,
    val endUtcIso: String,
    val durationMinutes: Int,
    val notes: String,
    /** #1822: the Kin chosen on the form. Empty is every Kin. */
    val kinIds: List<String> = emptyList(),
)

/** #1703: said when Settings has no KinCare types to book a visit against. */
internal const val NO_KINCARE_TYPES_MESSAGE = "No KinCare types yet. Add one in Settings before booking a visit."
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddEnhancedBookingDialog(
    /**
     * #1703: `business_settings.serviceRates`. The picker offers its keys
     * ([serviceOptionsFromRates], the same catalog web's New visit and the
     * NewBookingWizard use), because pricing is by exact name against this map
     * (`listUninvoicedSessions`). A base service's title is not a rate-card key,
     * and a visit named by one landed unpriceable.
     */
    serviceRates: Map<String, String>,
    serviceDurations: Map<String, String> = emptyMap(),
    allKinfolk: List<Kinfolk>,
    bookingMode: BookingMode,
    initialDate: LocalDate,
    onDismiss: () -> Unit,
    /** The booking, its internal note, and (#1841) whether the household is sent a confirmation. */
    onSave: (EnhancedBooking, String, Boolean) -> Unit,
    /** #1841: the server's answer for the picked household's confirmation. */
    confirmationPreview: com.tribetails.auntieos.domain.HouseholdNoticePreview =
        com.tribetails.auntieos.domain.HouseholdNoticePreview.Unknown,
    onHouseholdPicked: (String?) -> Unit = {},
    /**
     * #1822 (operator ruling 2026-11-12): the picked household's Kin, from the
     * server's roster. Every visit covers every Kin, so the form names them;
     * with [chooseKin] on each is a chip, all chosen to begin with.
     */
    kin: List<com.tribetails.auntieos.domain.RosterKin> = emptyList(),
    kinLoading: Boolean = false,
    kinError: String? = null,
    chooseKin: Boolean = false,
    auntieSignedIn: Boolean = false,
    bookingSchemas: List<FormSchema> = emptyList(),
    schemaError: String? = null,
    /**
     * #1574, operator ruling 2026-11-05: a visit created with a past date is
     * allowed only as already Completed, never Scheduled. For a window that has
     * ended the button becomes "Record completed visit" and this is called
     * instead of [onSave]; null leaves the dialog refusing a past window outright.
     */
    onRecordCompleted: ((RecordCompletedVisit) -> Unit)? = null,
    /** Now, on the business clock. A parameter so a test can stand at a known instant. */
    now: () -> LocalDateTime = { LocalDateTime.now() },
) {
    val businessZone = LocalBusinessZone.current
    var selectedKinfolk by remember { mutableStateOf<Kinfolk?>(null) }
    val serviceOptions = remember(serviceRates, serviceDurations) { serviceOptionsFromRates(serviceRates, serviceDurations) }
    var selectedService by remember(serviceOptions) { mutableStateOf<ServiceOption?>(serviceOptions.firstOrNull()) }
    // Phase 14: answers to BOOKING-placed custom fields; persisted into EnhancedBooking.formValues.
    val formValues = remember { mutableStateMapOf<String, String>() }

    val datePickerState = rememberDatePickerState(
        initialSelectedDateMillis = initialDate.toEpochDay() * 86_400_000L
    )
    var showDatePicker by remember { mutableStateOf(false) }
    val selectedDateDisplay = remember(datePickerState.selectedDateMillis) {
        datePickerState.selectedDateMillis?.let {
            com.tribetails.auntieos.domain.AdminTime.date(LocalDate.ofEpochDay(it / 86_400_000L))
        } ?: com.tribetails.auntieos.domain.AdminTime.date(initialDate)
    }

    var startTimeText by remember { mutableStateOf("09:00") }
    var endTimeText   by remember { mutableStateOf("10:00") }
    var timeError     by remember { mutableStateOf<String?>(null) }
    var notes         by remember { mutableStateOf("") }
    var internalNotes by remember { mutableStateOf("") }
    var publishImmediately by remember { mutableStateOf(false) }
    // #1841: on by default; offered only for a visit confirmed now and still ahead.
    var sendConfirmation by remember { mutableStateOf(true) }
    // `KinChoice()` is every Kin. Another household's Kin are not this one's.
    var kinChoice by remember(selectedKinfolk?.id) { mutableStateOf(com.tribetails.auntieos.domain.KinChoice()) }
    LaunchedEffect(selectedKinfolk?.id) { onHouseholdPicked(selectedKinfolk?.id) }
    val draftTiming: com.tribetails.auntieos.domain.VisitWindowTiming? = run {
        val epochDay = datePickerState.selectedDateMillis?.let { it / 86_400_000L } ?: initialDate.toEpochDay()
        val s = runCatching { LocalTime.parse(startTimeText) }.getOrNull()
        val e = runCatching { LocalTime.parse(endTimeText) }.getOrNull()
        if (s == null || e == null || !e.isAfter(s)) null
        else com.tribetails.auntieos.domain.newVisitTiming(LocalDate.ofEpochDay(epochDay), s, e, now())
    }

    if (showDatePicker) {
        DatePickerDialog(
            onDismissRequest = { showDatePicker = false },
            confirmButton    = { AuntieTextBtn(onClick = { showDatePicker = false }) { Text("OK") } },
            dismissButton    = { AuntieTextBtn(onClick = { showDatePicker = false }) { Text("Cancel") } }
        ) { DatePicker(state = datePickerState) }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        AuntieCard(
            modifier       = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            shape          = RoundedCornerShape(20.dp),
            containerColor = AuntieTheme.colors.surface,
        ) {
            LazyColumn(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                item {
                    Text("New Booking", style = AuntieTheme.typography.titleLarge, color = AuntieTheme.colors.textPrimary)
                }
                item {
                    AuntieDropdownField(
                        value       = selectedKinfolk,
                        options     = listOf<Kinfolk?>(null) + allKinfolk,
                        onSelect    = { selectedKinfolk = it },
                        displayText = { it?.displayName ?: "Select kinfolk *" },
                        label       = "KINFOLK",
                        modifier    = Modifier.fillMaxWidth()
                    )
                }
                if (selectedKinfolk != null) {
                    item {
                        com.tribetails.auntieos.ui.admin.scheduling.KinCoveredField(
                            kin = kin,
                            loading = kinLoading,
                            error = kinError,
                            chooseKin = chooseKin,
                            choice = kinChoice,
                            onToggle = { id -> kinChoice = kinChoice.toggle(id, kin) },
                        )
                    }
                }
                item {
                    AuntieDropdownField(
                        value       = selectedService,
                        options     = serviceOptions,
                        onSelect    = { selectedService = it },
                        displayText = { it.name },
                        label       = "SERVICE",
                        placeholder = "Select service *",
                        enabled     = serviceOptions.isNotEmpty(),
                        modifier    = Modifier.fillMaxWidth()
                    )
                    if (serviceOptions.isEmpty()) {
                        Text(
                            NO_KINCARE_TYPES_MESSAGE,
                            style = AuntieTheme.typography.bodySmall,
                            color = AuntieTheme.colors.error,
                        )
                    }
                }
                item {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .border(1.dp, AuntieTheme.colors.border, RoundedCornerShape(8.dp))
                            .background(AuntieTheme.colors.surface)
                            .clickable { showDatePicker = true }
                            .padding(horizontal = 12.dp, vertical = 16.dp),
                    ) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(selectedDateDisplay, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                            Icon(Lucide.CalendarDays, contentDescription = "Pick date", tint = AuntieTheme.colors.kinfolkOrange, modifier = Modifier.size(20.dp))
                        }
                    }
                }
                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AuntieField(value = startTimeText, onValueChange = { startTimeText = it; timeError = null }, label = "START (HH:MM)", modifier = Modifier.weight(1f), singleLine = true)
                        AuntieField(value = endTimeText,   onValueChange = { endTimeText = it; timeError = null },   label = "END (HH:MM)",   modifier = Modifier.weight(1f), singleLine = true)
                    }
                    timeError?.let {
                        Text(it, color = AuntieTheme.colors.error, style = AuntieTheme.typography.bodySmall)
                    }
                    // #1574: read on every recomposition, so the form changes the
                    // moment the typed window crosses into the past.
                    when (draftTiming) {
                        com.tribetails.auntieos.domain.VisitWindowTiming.ENDED -> Text(
                            com.tribetails.auntieos.domain.RECORD_COMPLETED_HINT,
                            color = AuntieTheme.colors.textFaint,
                            style = AuntieTheme.typography.bodySmall,
                        )
                        com.tribetails.auntieos.domain.VisitWindowTiming.UNDERWAY -> Text(
                            com.tribetails.auntieos.domain.VISIT_UNDERWAY_MESSAGE,
                            color = AuntieTheme.colors.error,
                            style = AuntieTheme.typography.bodySmall,
                        )
                        else -> Unit
                    }
                }
                item {
                    AuntieField(
                        value = notes,
                        onValueChange = { notes = it },
                        label = "ADDITIONAL INFO FOR AUNTIE",
                        placeholder = "Visible to kinfolk; editable until 3hr before visit.",
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = false,
                        minLines = 2,
                    )
                }
                item {
                    AuntieField(
                        value = internalNotes,
                        onValueChange = { internalNotes = it },
                        label = "INTERNAL NOTES (ADMIN ONLY)",
                        placeholder = "Hidden from kinfolk. Visible to staff on every session of this booking.",
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = false,
                        minLines = 2,
                    )
                }
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        AuntieToggle(
                            checked         = publishImmediately,
                            onCheckedChange = { publishImmediately = it },
                        )
                        Spacer(Modifier.width(8.dp))
                        Text("Confirm immediately (skip draft)", style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                    }
                }
                newVisitConfirmationLine(
                    confirmNow = publishImmediately,
                    timing = draftTiming,
                    householdPicked = selectedKinfolk != null,
                    sendConfirmation = sendConfirmation,
                    preview = confirmationPreview,
                    household = selectedKinfolk?.displayName.orEmpty(),
                    auntie = auntieSignedIn,
                )?.let { line ->
                    item {
                        Column {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                AuntieToggle(checked = sendConfirmation, onCheckedChange = { sendConfirmation = it })
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    "Send the household a confirmation",
                                    style = AuntieTheme.typography.bodyMedium,
                                    color = AuntieTheme.colors.textPrimary,
                                )
                            }
                            if (line.isNotEmpty()) {
                                Text(line, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                            }
                        }
                    }
                }
                // Phase 14: admin-authored BOOKING custom fields. Only shown when a
                // BOOKING schema exists or a load failed; answers ride into formValues.
                if (bookingSchemas.isNotEmpty() || schemaError != null) {
                    item {
                        Text("CUSTOM FIELDS", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.kinfolkOrange)
                    }
                    item {
                        when {
                            // Fail loud: surface a schema load failure, never swallow it.
                            schemaError != null -> Text(
                                "Couldn't load the custom fields: $schemaError",
                                style = AuntieTheme.typography.bodySmall,
                                color = AuntieTheme.colors.error,
                            )
                            else -> DynamicFormFields(
                                schemas = bookingSchemas,
                                values = formValues,
                                onValueChange = { k, v -> formValues[k] = v },
                            )
                        }
                    }
                }
                item {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GhostButton(label = "Cancel", onClick = onDismiss, modifier = Modifier.weight(1f))
                        PrimaryButton(
                            label    = when {
                                draftTiming == com.tribetails.auntieos.domain.VisitWindowTiming.ENDED -> "Record completed visit"
                                publishImmediately -> "Confirm"
                                else -> "Save Draft"
                            },
                            onClick  = {
                                val epochDay  = datePickerState.selectedDateMillis?.let { it / 86_400_000L } ?: initialDate.toEpochDay()
                                val date      = LocalDate.ofEpochDay(epochDay)
                                val startTime = runCatching { LocalTime.parse(startTimeText) }.getOrNull()
                                val endTime   = runCatching { LocalTime.parse(endTimeText) }.getOrNull()
                                if (startTime == null || endTime == null) { timeError = "Use HH:mm format (e.g. 09:00)"; return@PrimaryButton }
                                if (!endTime.isAfter(startTime)) { timeError = "End time must be after start"; return@PrimaryButton }
                                val svc = selectedService
                                // #1703: a visit with no rate-card service cannot be priced.
                                if (svc == null) {
                                    timeError = if (serviceOptions.isEmpty()) NO_KINCARE_TYPES_MESSAGE else "Pick a service."
                                    return@PrimaryButton
                                }
                                // #1822: reachable only with choosing Kin switched on. A visit for no Kin is not booked.
                                if (selectedKinfolk != null && kinChoice.noneChosen(kin, chooseKin)) {
                                    timeError = "Choose at least one Kin."
                                    return@PrimaryButton
                                }
                                // #1574: never a booking in the past. Judged again
                                // at the tap, on the clock as it is now.
                                when (com.tribetails.auntieos.domain.newVisitTiming(date, startTime, endTime, now())) {
                                    com.tribetails.auntieos.domain.VisitWindowTiming.UNDERWAY -> {
                                        timeError = com.tribetails.auntieos.domain.VISIT_UNDERWAY_MESSAGE
                                        return@PrimaryButton
                                    }
                                    com.tribetails.auntieos.domain.VisitWindowTiming.ENDED -> {
                                        val kinfolk = selectedKinfolk
                                        if (onRecordCompleted == null || kinfolk == null) {
                                            timeError = "That time has already passed. Pick a household to record it as completed."
                                            return@PrimaryButton
                                        }
                                        onRecordCompleted(
                                            RecordCompletedVisit(
                                                kinfolkId = kinfolk.id,
                                                kinfolkName = kinfolk.displayName,
                                                serviceType = svc.name,
                                                startUtcIso = com.tribetails.auntieos.domain.wallClockToUtcIso(date, startTime, businessZone),
                                                endUtcIso = com.tribetails.auntieos.domain.wallClockToUtcIso(date, endTime, businessZone),
                                                durationMinutes = java.time.Duration.between(startTime, endTime).toMinutes().toInt(),
                                                notes = notes,
                                                kinIds = kinChoice.kinIdsToSend(kin, chooseKin),
                                            ),
                                        )
                                        return@PrimaryButton
                                    }
                                    com.tribetails.auntieos.domain.VisitWindowTiming.AHEAD -> Unit
                                }
                                onSave(
                                    EnhancedBooking(
                                        title            = svc.name,
                                        // No base_services doc behind a rate-card type; the
                                        // approval bridge names the visit by baseServiceTitle.
                                        baseServiceId    = "",
                                        baseServiceTitle = svc.name,
                                        kinfolkId        = selectedKinfolk?.id ?: "",
                                        kinfolkName      = selectedKinfolk?.displayName ?: "",
                                        // #1822: empty is every Kin; the server stores the whole roster for it.
                                        kinIds           = kinChoice.kinIdsToSend(kin, chooseKin),
                                        // Named beside the ids, so Booking details names a narrowed choice.
                                        kinNames         = kinChoice.kinNamesToStore(kin, chooseKin),
                                        // #2347: approval keeps a subset only from a draft saved with choosing on.
                                        kinChosenWithFlagOn = kinChoice.chosenWithFlagOn(chooseKin),
                                        startDateTime    = LocalDateTime.of(date, startTime).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME),
                                        endDateTime      = LocalDateTime.of(date, endTime).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME),
                                        bookingMode      = bookingMode,
                                        notes            = notes,
                                        status           = if (publishImmediately) BookingStatus.ACCEPTED else BookingStatus.DRAFT,
                                        formValues       = formValues.toMap(),
                                    ),
                                    internalNotes,
                                    // #1841: only a booking confirmed now can send one.
                                    publishImmediately && sendConfirmation,
                                )
                            },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun ConflictResolutionDialog(
    conflicts: List<EnhancedBooking>,
    availabilityResult: BookingAvailabilityResult? = null,
    onResolve: (Boolean) -> Unit,
    onDismiss: () -> Unit
) {
    var waitlistChecked by remember { mutableStateOf(false) }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        AuntieCard(modifier = Modifier.fillMaxWidth(0.9f), containerColor = AuntieTheme.colors.background) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Scheduling Conflicts Detected", style = AuntieTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = AuntieTheme.colors.textPrimary)

                availabilityResult?.message?.let {
                    Text(it, color = AuntieTheme.colors.textPrimary)
                }
                if (conflicts.isNotEmpty()) {
                    Text("The following bookings conflict with your new booking:", color = AuntieTheme.colors.textPrimary)
                    conflicts.forEach { conflict ->
                        Text(text = "• ${conflict.title} - ${conflict.kinfolkName}", style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textPrimary)
                    }
                }
                if (availabilityResult?.suggestedOptions?.isNotEmpty() == true) {
                    Text("Next available options:", color = AuntieTheme.colors.textPrimary)
                    availabilityResult.suggestedOptions.forEach { option ->
                        Text(text = "• ${option.startDateTime.replace('T', ' ')}", style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textPrimary)
                    }
                }
                if (availabilityResult?.showWaitlist == true) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        AuntieCheckbox(checked = waitlistChecked, onCheckedChange = { waitlistChecked = it })
                        Text("Add this kinfolk to waitlist for this time block", color = AuntieTheme.colors.textPrimary)
                    }
                }

                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    AuntieTextBtn(onClick = { onResolve(false) }) { Text("Cancel") }
                    Spacer(Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(AuntieTheme.colors.error.copy(alpha = 0.15f))
                            .clickable { onResolve(true) }
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text("Force Create", color = AuntieTheme.colors.error, style = AuntieTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
fun BookingDetailsDialog(
    booking: EnhancedBooking,
    onDismiss: () -> Unit,
    onApprove: () -> Unit,
    onCancel: () -> Unit,
    /** #1576: shown for a scheduled (ACCEPTED) visit only; null hides it. */
    onMarkCompleted: (() -> Unit)? = null,
    onArchive: (reason: String) -> Unit = {},
    onUnarchive: () -> Unit = {},
    onSaveNotes: (notes: String, specialInstructions: String) -> Unit = { _, _ -> },
    onReschedule: (date: String, time: String) -> Unit = { _, _ -> },
    // #575: the reschedule's own refusal, and the override the operator may take.
    // The sheet stays open on a refusal (the ViewModel clears the selection only
    // on success), so this is where the operator reads it and retries.
    writeError: String? = null,
    writeOverride: com.tribetails.auntieos.data.repository.ScheduleOverrideKind? = null,
    writeInFlight: Boolean = false,
    onOverrideWrite: () -> Unit = {},
    onDismissWriteError: () -> Unit = {},
    /** #2027: who a move would tell, or null to say nothing. */
    moveNoticeLine: String? = null,
) {
    var notes              by remember(booking.id) { mutableStateOf(booking.notes) }
    var specialInstructions by remember(booking.id) { mutableStateOf(booking.specialInstructions) }
    var showArchiveDialog  by remember { mutableStateOf(false) }
    // #1576: asked first, as on the web; a completed visit cannot be reopened.
    var confirmComplete    by remember(booking.id) { mutableStateOf(false) }
    var archiveReason      by remember { mutableStateOf("") }
    // Reschedule prefill from the current start (wires Stage-1 rescheduleBooking, §A.9).
    // #2095: on the business clock, so an unchanged save never moves the visit.
    val prefillZone = LocalBusinessZone.current
    var reDate by remember(booking.id) {
        mutableStateOf(com.tribetails.auntieos.ui.admin.scheduling.rescheduleDatePrefill(booking.startDateTime, prefillZone))
    }
    var reTime by remember(booking.id) {
        mutableStateOf(com.tribetails.auntieos.ui.admin.scheduling.rescheduleTimePrefill(booking.startDateTime, prefillZone))
    }

    // #1158: the zone-less start is the business's wall clock, not the phone's.
    val startMs = visitStartMs(booking.startDateTime, LocalBusinessZone.current)
    val locked = com.tribetails.auntieos.ui.admin.scheduling.isNoteEditLocked(
        nowMs   = System.currentTimeMillis(),
        startMs = startMs,
    )
    val isArchived = booking.archivedAt.isNotBlank()
    val notesDirty = notes != booking.notes || specialInstructions != booking.specialInstructions

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        AuntieCard(modifier = Modifier.fillMaxWidth(0.9f), containerColor = AuntieTheme.colors.background) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Booking Details", style = AuntieTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = AuntieTheme.colors.textPrimary)
                    if (isArchived) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(AuntieTheme.colors.error.copy(alpha = 0.15f))
                                .padding(horizontal = 8.dp, vertical = 4.dp),
                        ) {
                            Text("ARCHIVED", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.error)
                        }
                    }
                }
                Text("Service: ${booking.baseServiceTitle.ifBlank { "Not set" }}", color = AuntieTheme.colors.textPrimary)
                Text("Kinfolk: ${booking.kinfolkName.ifBlank { "Not set" }}", color = AuntieTheme.colors.textPrimary)
                // #2032: always says which Kin the visit is for.
                Text("Kin: ${com.tribetails.auntieos.domain.visitKinLine(booking.kinIds, booking.kinNames)}", color = AuntieTheme.colors.textPrimary)
                Text("Status: ${booking.status.name}", color = AuntieTheme.colors.textPrimary)
                Text("Start: ${booking.startDateTime}", color = AuntieTheme.colors.textPrimary)
                Text("End: ${booking.endDateTime}", color = AuntieTheme.colors.textPrimary)

                com.tribetails.auntieos.ui.admin.scheduling.noteCutoffWarning(locked)?.let { msg ->
                    Text(msg, style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.warning)
                }

                Spacer(Modifier.height(4.dp))
                Text("KINFOLK-FACING NOTES", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.kinfolkOrange)
                AuntieField(
                    value         = specialInstructions,
                    onValueChange = { specialInstructions = it },
                    placeholder   = if (locked) "Locked until after the visit" else "Notes the kinfolk sees on the booking",
                    enabled       = !locked && !isArchived,
                    singleLine    = false,
                    minLines      = 2,
                    modifier      = Modifier.fillMaxWidth(),
                )

                Spacer(Modifier.height(4.dp))
                Text("ADMIN NOTES (INTERNAL)", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.kinfolkOrange)
                AuntieField(
                    value         = notes,
                    onValueChange = { notes = it },
                    placeholder   = if (locked) "Locked until after the visit" else "Internal-only - not shown to kinfolk",
                    // Locked on the same cutoff as the kinfolk-facing field
                    // above. Both threads freeze before a visit, and both
                    // callables enforce it server-side; see
                    // scheduling/BookingNoteCutoff.kt.
                    enabled       = !locked && !isArchived,
                    singleLine    = false,
                    minLines      = 2,
                    modifier      = Modifier.fillMaxWidth(),
                )

                if (notesDirty && !isArchived) {
                    PrimaryButton(
                        label    = "Save Notes",
                        onClick  = { onSaveNotes(notes, specialInstructions) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                // ── Reschedule (real rescheduleBooking write; SCHEDULED visits only) ──
                if (booking.status == BookingStatus.ACCEPTED && !isArchived) {
                    Spacer(Modifier.height(4.dp))
                    Text("RESCHEDULE", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.kinfolkOrange)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AuntieField(value = reDate, onValueChange = { reDate = it }, label = "Date (YYYY-MM-DD)", modifier = Modifier.weight(1f))
                        AuntieField(value = reTime, onValueChange = { reTime = it }, label = "Time (HH:MM)", modifier = Modifier.weight(1f))
                    }
                    // #2027: before the move, who the household notice reaches.
                    moveNoticeLine?.let {
                        Text(it, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                    }
                    PrimaryButton(
                        label    = if (writeInFlight) "Moving…" else "Reschedule visit",
                        onClick  = { onReschedule(reDate, reTime) },
                        enabled  = reDate.length == 10 && reTime.length == 5 && !writeInFlight,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    com.tribetails.auntieos.ui.admin.scheduling.ScheduleWriteBanner(
                        message       = writeError,
                        override      = writeOverride,
                        busy          = writeInFlight,
                        title         = "Couldn’t move that visit",
                        overrideLabel = "Move anyway",
                        onOverride    = onOverrideWrite,
                        onDismiss     = onDismissWriteError,
                    )
                }

                Spacer(Modifier.height(4.dp))
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    if (isArchived) {
                        AuntieTextBtn(onClick = onUnarchive, contentColor = AuntieTheme.colors.kinfolkOrange) {
                            Text("Unarchive")
                        }
                    } else {
                        AuntieTextBtn(onClick = { showArchiveDialog = true }, contentColor = AuntieTheme.colors.warning) {
                            Text("Archive")
                        }
                        Spacer(Modifier.width(4.dp))
                        AuntieTextBtn(onClick = onCancel, contentColor = AuntieTheme.colors.error) {
                            Text("Cancel Booking")
                        }
                        if (onMarkCompleted != null && booking.status == BookingStatus.ACCEPTED) {
                            Spacer(Modifier.width(4.dp))
                            AuntieTextBtn(onClick = { confirmComplete = true }) { Text("Mark Completed") }
                        }
                    }
                    Spacer(Modifier.width(4.dp))
                    AuntieTextBtn(onClick = onDismiss) { Text("Close") }
                    if (!isArchived) {
                        Spacer(Modifier.width(4.dp))
                        AuntieTextBtn(onClick = onApprove) { Text("Confirm") }
                    }
                }
            }
        }
    }

    if (confirmComplete && onMarkCompleted != null) {
        AuntieModal(
            onDismissRequest = { confirmComplete = false },
            title            = "Mark this visit completed?",
            confirmButton    = {
                AuntieTextBtn(onClick = { confirmComplete = false; onMarkCompleted() }) { Text("Yes, mark it completed") }
            },
            dismissButton    = {
                AuntieTextBtn(onClick = { confirmComplete = false }) { Text("Keep it") }
            },
        ) {
            Text("${booking.kinfolkName.ifBlank { "This household" }}'s visit will be marked Completed and leave the scheduled list.")
        }
    }
    if (showArchiveDialog) {
        AuntieModal(
            onDismissRequest = { showArchiveDialog = false; archiveReason = "" },
            title            = "Archive Booking",
            confirmButton    = {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(AuntieTheme.colors.warning)
                        .clickable {
                            onArchive(archiveReason)
                            showArchiveDialog = false
                            archiveReason = ""
                        }
                        .padding(horizontal = 18.dp, vertical = 10.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    // Navy on the filled warning, the way every filled brand
                    // button paints its label (#755). `Color.White` was the one
                    // literal colour left on this dialog.
                    Text("Archive", style = AuntieTheme.typography.labelLarge, color = AuntieTheme.colors.background)
                }
            },
            dismissButton    = {
                AuntieTextBtn(onClick = { showArchiveDialog = false; archiveReason = "" }) { Text("Cancel") }
            },
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Hide this booking from active lists. Reversible - unarchive any time from the booking detail.")
                AuntieField(
                    value         = archiveReason,
                    onValueChange = { archiveReason = it },
                    label         = "Reason (optional)",
                    placeholder   = "e.g. duplicate booking, schedule mistake",
                    singleLine    = false,
                    minLines      = 2,
                )
            }
        }
    }
}

@Composable
fun DayCell(date: LocalDate, events: List<Event>, modifier: Modifier) {
    val isToday = date == LocalDate.now()
    Column(
        modifier = modifier
            .aspectRatio(1f)
            .padding(2.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (isToday) AuntieTheme.colors.kinfolkOrange.copy(alpha = 0.2f) else AuntieTheme.colors.surface)
            .clickable { }
            .padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(text = date.dayOfMonth.toString(), color = if (isToday) AuntieTheme.colors.kinfolkOrange else AuntieTheme.colors.textPrimary, fontWeight = if (isToday) FontWeight.Bold else FontWeight.Normal)
        if (events.isNotEmpty()) {
            Spacer(Modifier.height(2.dp))
            Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(AuntieTheme.colors.kinfolkOrange))
        }
    }
}

@Composable
fun AgendaView(currentDate: LocalDate, events: List<Event>) {
    val sortedEvents = events.sortedBy { it.startTime }
    if (sortedEvents.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("No events scheduled.", color = AuntieTheme.colors.textDim)
        }
    } else {
        LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(sortedEvents) { event ->
                AuntieCard(modifier = Modifier.fillMaxWidth(), containerColor = AuntieTheme.colors.surface2) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                            Text(event.title, fontWeight = FontWeight.Bold, color = AuntieTheme.colors.textPrimary)
                            Text(event.eventType.name, style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.kinfolkOrange)
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(
                            event.startTime.format(AdminTime.DATE_TIME),
                            style = AuntieTheme.typography.bodyMedium,
                            color = AuntieTheme.colors.textPrimary
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun AddEventDialog(onDismiss: () -> Unit, onAdd: (Event) -> Unit) {
    var title by remember { mutableStateOf("") }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        AuntieCard(modifier = Modifier.fillMaxWidth(0.9f), containerColor = AuntieTheme.colors.background) {
            Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Add Event", style = AuntieTheme.typography.titleLarge, color = AuntieTheme.colors.textPrimary)
                AuntieField(value = title, onValueChange = { title = it }, label = "EVENT TITLE", modifier = Modifier.fillMaxWidth())
                Text("Type: KinCare / Holiday / Blocked", style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    AuntieTextBtn(onClick = onDismiss) { Text("Cancel") }
                    Spacer(Modifier.width(8.dp))
                    PrimaryButton(
                        label   = "Save",
                        onClick = {
                            if (title.isNotBlank()) {
                                onAdd(Event(
                                    id        = System.currentTimeMillis().toString(),
                                    title     = title,
                                    startTime = LocalDateTime.now(),
                                    endTime   = LocalDateTime.now().plusHours(1),
                                    eventType = EventType.KIN_CARE
                                ))
                            }
                        }
                    )
                }
            }
        }
    }
}
// ─────────────────────────────────────────────────────────────────────────────
// Stage 3 / 16.5: one incoming booking envelope (1..N visits). Approve/cancel the
// whole series via manageBookingSeries; approving creates the linked sessions
// server-side so the visits show up on Auntie Time.
// ─────────────────────────────────────────────────────────────────────────────
/**
 * One row in the change-request queue (#438, #399 item 2).
 *
 * #1577: the card names the household first, the card body opens the request,
 * and Accept goes through a confirm step titled with the household, so an
 * operator never answers a request without seeing whose it is. Decline opens
 * an inline note field first, headed with the household. #700: the note is
 * optional, not a gate. The office does not owe the household a reason, so
 * "Send the decline" is never held back on it.
 */
@Composable
internal fun VisitRequestRowCard(
    row: VisitRequestRow,
    inFlight: Boolean,
    actionsLocked: Boolean,
    onResolve: (decision: String, note: String?) -> Unit,
    /** #1744: the request names its KinCare, never a stored key. */
    catalog: ServiceCatalog = ServiceCatalog(),
) {
    val c = AuntieTheme.colors
    val zone = LocalBusinessZone.current
    // #2907: a proposed time that has gone by cannot be moved to.
    val passed = row.passedAdvice(rememberRequestNowMs())
    var declining by remember(row.key) { mutableStateOf(false) }
    var note by remember(row.key) { mutableStateOf("") }
    var confirmingAccept by remember(row.key) { mutableStateOf(false) }
    var detailOpen by remember(row.key) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClickLabel = "Open the request") { detailOpen = true },
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                AuntieStatusPill(
                    label = row.kindLabel(),
                    tone = if (row is VisitRequestRow.Cancel) AuntieStatusTone.Orange else AuntieStatusTone.Teal,
                )
                Text(text = row.householdLabel(), style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
                if (passed != null) AuntieStatusPill(label = TIME_PASSED_MARK, tone = AuntieStatusTone.Warning)
            }
            Text(text = row.subject(catalog), style = AuntieTheme.typography.bodySmall, color = c.textDim)
            Text(text = visitRequestWhen(row, zone), style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
            row.reason?.takeIf { it.isNotBlank() }?.let {
                Text(text = it, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
        if (passed != null && !declining) CannotAcceptBanner(passed)
        if (declining) {
            WarmOnOpen(setOf(row.answeredBy))
            Text(text = row.declineConfirmTitle(), style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
            WhoWillBeTold(row.kinfolkId, row.answerNoticeKey("decline"), row.householdName.orEmpty())
            AuntieField(
                value = note,
                onValueChange = { note = cutWhole(it, 500) },
                label = row.declineNoteLabel(),
                singleLine = false,
                enabled = !actionsLocked,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PrimaryButton(
                    label = if (inFlight) "Working…" else "Send the decline",
                    onClick = { onResolve("decline", note) },
                    enabled = !actionsLocked,
                )
                GhostButton(
                    label = "Never mind",
                    onClick = { declining = false },
                    enabled = !actionsLocked,
                )
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (passed == null) {
                    PrimaryButton(
                        label = if (inFlight) "Working…" else row.acceptLabel(),
                        onClick = { confirmingAccept = true },
                        enabled = !actionsLocked,
                    )
                }
                GhostButton(
                    label = "Decline",
                    onClick = { declining = true },
                    enabled = !actionsLocked,
                )
            }
        }
    }
    AuntieDialog(
        visible = confirmingAccept,
        title = row.acceptConfirmTitle(),
        onDismiss = { confirmingAccept = false },
        footer = {
            GhostButton(label = "Never mind", onClick = { confirmingAccept = false })
            PrimaryButton(
                // #2907: the time can pass while this step is open.
                label = if (passed == null) row.acceptLabel() else "Decline it",
                onClick = {
                    confirmingAccept = false
                    if (passed == null) onResolve("accept", null) else declining = true
                },
                enabled = !actionsLocked,
            )
        },
    ) {
        WarmOnOpen(setOf(row.answeredBy))
        Text(text = row.subject(catalog), style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
        Text(text = visitRequestWhen(row, zone), style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
        if (passed != null) CannotAcceptBanner(passed)
        else WhoWillBeTold(row.kinfolkId, row.answerNoticeKey("accept"), row.householdName.orEmpty())
    }
    AuntieDialog(
        visible = detailOpen,
        title = "${row.kindLabel()} request${householdSuffix(row.householdName, "from")}",
        onDismiss = { detailOpen = false },
        footer = {
            GhostButton(label = "Close", onClick = { detailOpen = false })
            GhostButton(
                label = "Decline",
                onClick = {
                    detailOpen = false
                    declining = true
                },
                enabled = !actionsLocked,
            )
            if (passed == null) {
                PrimaryButton(
                    label = "Accept",
                    onClick = {
                        detailOpen = false
                        confirmingAccept = true
                    },
                    enabled = !actionsLocked,
                )
            }
        },
    ) {
        if (passed != null) CannotAcceptBanner(passed)
        RequestFact("Household", row.householdLabel())
        RequestFact("Visit", row.titleIn(catalog))
        RequestFact("Kin", com.tribetails.auntieos.domain.requestKinLine(row.kinIds, row.kinNameList, none = "Not on the visit"))
        when (row) {
            is VisitRequestRow.Cancel -> RequestFact("Booked for", visitRequestTime(row.dto.startTimeMs, zone))
            is VisitRequestRow.Reschedule -> {
                RequestFact("Booked for", visitAskTime(row.dto.currentStartTimeMs, row.dto.currentWindow, zone))
                RequestFact("Asked to move to", visitAskTime(row.dto.proposedStartTimeMs, row.dto.proposedWindow, zone))
            }
        }
        RequestFact("Reason given", row.reason?.takeIf { it.isNotBlank() } ?: "None given")
        RequestFact("Asked", visitRequestTime(row.requestedAtMs, zone))
    }
}
/** One labelled fact in a request's detail sheet. */
@Composable
private fun RequestFact(label: String, value: String) {
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.padding(bottom = 10.dp)) {
        Text(text = label.uppercase(), style = AuntieTheme.typography.labelSmall, color = c.textDim)
        Text(text = value, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
    }
}

/**
 * The times on a row. A reschedule shows both windows, because the decision is
 * about the difference between them; a cancellation shows the visit that would
 * come off the books.
 */
private fun visitRequestWhen(row: VisitRequestRow, zone: ZoneId): String = when (row) {
    is VisitRequestRow.Cancel -> visitRequestTime(row.dto.startTimeMs, zone)
    is VisitRequestRow.Reschedule ->
        "${visitAskTime(row.dto.currentStartTimeMs, row.dto.currentWindow, zone)} → " +
            visitAskTime(row.dto.proposedStartTimeMs, row.dto.proposedWindow, zone)
}

/** The minutes an Overnight's start can be set to, the New booking wizard's steps. */
private val NIGHT_MINUTE_STEPS = listOf(0, 15, 30, 45)

/** "Not set" rather than an epoch, when the record carries no time. */
/**
 * #1920: a reschedule time carries the Time Block window the household sees
 * beside the clock the office books by, the way a booking row adds its block.
 * `window` comes from listRescheduleRequests. Mirrors web's `askWhenLabel`.
 */
internal fun visitAskTime(ms: Long?, window: String?, zone: ZoneId): String {
    if (ms == null) return "Not set"
    val clock = visitRequestTime(ms, zone)
    return if (window.isNullOrBlank()) clock else "$clock · $window"
}
private fun visitRequestTime(ms: Long?, zone: ZoneId): String {
    if (ms == null) return "Not set"
    // #1158: on the business's clock, the same one the schedule reads.
    // #2545: "Nov 19, 2026 11:00", no weekday in front (ruling 2026-11-12).
    val local = java.time.Instant.ofEpochMilli(ms).atZone(zone)
    return local.format(java.time.format.DateTimeFormatter.ofPattern(AdminTime.DATE_TIME_PATTERN, java.util.Locale.US))
}

/**
 * One incoming booking request (#533 / 16.5).
 *
 * #1577: the household is the card's title, the card body opens the request
 * with every visit and the household's notes, and both Approve and Cancel go
 * through a confirm step titled with the household.
 */
/** #2030: the server takes up to 500 characters of note (`manageBookingSeries`). */
internal const val HOUSEHOLD_NOTE_MAX = 500

/**
 * The confirm step for answering a whole incoming request: titled with the
 * household (#1577), naming each date the request covers and who is told
 * (#1875), with the note for the household (#2030).
 *
 * One composable for both places a request is answered, its Visit requests
 * card here and its row on Notifications, so the two cannot say different
 * things. [readyToBook] false means a night still needs its start time (#1098),
 * which only the card can set: the approval is refused with that reason and
 * [notReadyAction] offers the way there.
 */
@Composable
internal fun SeriesDecisionDialog(
    visible: Boolean,
    series: IncomingSeries,
    decline: Boolean,
    note: String,
    onNoteChange: (String) -> Unit,
    enabled: Boolean,
    readyToBook: Boolean,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
    catalog: ServiceCatalog = ServiceCatalog(),
    notReadyAction: (@Composable () -> Unit)? = null,
    /** #2907: the request passed while its booking step was open, so the step becomes the decline. */
    onDeclineInstead: () -> Unit = onDismiss,
    /**
     * #1870: the staff roster, read only when the request's assignee has no
     * stored name. A failed read is an empty list.
     */
    loadStaff: suspend () -> List<com.tribetails.auntieos.data.repository.StaffMember> = {
        runCatching { com.tribetails.auntieos.AuntieOSApp.instance.kinCareRepository.listStaff() }
            .getOrNull()?.getOrNull().orEmpty()
    },
) {
    val c = AuntieTheme.colors
    val zone = LocalBusinessZone.current
    val nowMs = rememberRequestNowMs()
    val passed = if (decline) null else passedRequestAdvice(series.passedCount(nowMs, zone))
    val blocked = !decline && !readyToBook
    var assigneeRoster by remember(series.batchId) { mutableStateOf<List<com.tribetails.auntieos.data.repository.StaffMember>?>(null) }
    val assigneeLine = if (decline) null else series.acceptAssigneeLine(assigneeRoster)
    LaunchedEffect(visible, series.batchId, decline) {
        if (visible && !decline && assigneeRoster == null && series.acceptAssigneeLine(null) == null) {
            assigneeRoster = loadStaff()
        }
    }
    AuntieDialog(
        visible = visible,
        title = if (decline) series.declineConfirmTitle() else series.approveConfirmTitle(),
        onDismiss = onDismiss,
        footer = {
            GhostButton(label = "Never mind", onClick = onDismiss)
            if (passed != null) {
                PrimaryButton(label = "Decline it", onClick = onDeclineInstead, enabled = enabled)
            } else if (blocked && notReadyAction != null) {
                notReadyAction()
            } else {
                PrimaryButton(
                    label = if (decline) "Turn it down" else "Book it",
                    onClick = onConfirm,
                    enabled = enabled && !blocked,
                )
            }
        },
    ) {
        WarmOnOpen(setOf(WarmableCallable.ManageBookingSeries))
        Text(text = series.subject(catalog), style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
        // #1875: the dates, so nobody answers a request without seeing which one.
        series.visitLines(zone, catalog, nowMs).forEach { line ->
            Text(text = line, style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }
        if (passed != null) {
            CannotAcceptBanner(passed)
            return@AuntieDialog
        }
        Text(
            text = when {
                decline -> "Nothing will be booked."
                blocked -> if (series.pendingNights.size == 1) {
                    "This request has a night with no start time yet. Set it on the request before booking."
                } else {
                    "This request has nights with no start time yet. Set them on the request before booking."
                }
                series.visitCount == 1 -> "This visit will go on the schedule and on the household's portal."
                else -> "All ${series.visitCount} visits will go on the schedule and on the household's portal."
            },
            style = AuntieTheme.typography.bodyMedium,
            color = c.textPrimary,
        )
        // #2919: who will be told and how, or that nobody will be, from the server.
        if (!blocked) WhoWillBeTold(series.kinfolkId, seriesNoticeKey(decline), series.kinfolkName)
        if (!blocked && assigneeLine != null) {
            Text(text = assigneeLine, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
        }
        if (!blocked) {
            // #2030: the same two labels as the web's dialog.
            AuntieField(
                value = note,
                onValueChange = { onNoteChange(cutWhole(it, HOUSEHOLD_NOTE_MAX)) },
                label = if (decline) "Anything to add for the household (optional)" else "Note for the household (optional)",
                singleLine = false,
                minLines = 3,
                enabled = enabled,
                modifier = Modifier.fillMaxWidth(),
                fieldModifier = Modifier.testTag("householdNote"),
            )
        }
    }
}
@Composable
internal fun IncomingSeriesRow(
    series: IncomingSeries,
    inFlight: Boolean,
    actionsLocked: Boolean,
    startTimes: Map<String, LocalTime>,
    onSetStartTime: (visitId: String, time: LocalTime) -> Unit,
    /** #2030: [note] is the operator's note for the household, blank when they left none. */
    onApprove: (note: String) -> Unit,
    onCancel: (note: String) -> Unit,
    loadNotes: suspend () -> Result<String> = { Result.success("") },
    /** #1744: the request names its KinCare, never a stored key. */
    catalog: ServiceCatalog = ServiceCatalog(),
    /**
     * #2028: a notification's Open brought the operator here for THIS request,
     * so its detail sheet is open on arrival. [onDetailOpened] then clears the
     * ask, so coming back to the screen later does not open it again.
     */
    openDetailOnArrival: Boolean = false,
    onDetailOpened: () -> Unit = {},
) {
    val c = AuntieTheme.colors
    val zone = LocalBusinessZone.current
    val nights = series.pendingNights
    val nowMs = rememberRequestNowMs()
    // #2907: the server books a request whole or not at all, so one visit gone
    // by means the request can only be declined.
    val passedVisits = series.passedCount(nowMs, zone)
    val passed = passedRequestAdvice(passedVisits)
    val pickPassed = series.pickedNightPassed(startTimes, nowMs, zone)
    val ready = seriesReadyToApprove(series, startTimes)
    val seriesKey = seriesNightKey(series, "")
    var confirming by remember(seriesKey) { mutableStateOf<String?>(null) }
    var detailOpen by remember(seriesKey) { mutableStateOf(openDetailOnArrival) }
    LaunchedEffect(openDetailOnArrival) {
        if (openDetailOnArrival) {
            detailOpen = true
            onDetailOpened()
        }
    }
    // #2030: what the operator writes the household with the answer. The
    // household reads it on the booking and in the answer's notice. Cleared on
    // every new confirm, so a note meant for a decline never rides an approval.
    var householdNote by remember(seriesKey) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClickLabel = "Open the request") { detailOpen = true },
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = series.householdLabel(),
                    style = AuntieTheme.typography.titleSmall,
                    color = c.textPrimary,
                )
                passedRequestMark(passedVisits)?.let { AuntieStatusPill(label = it, tone = AuntieStatusTone.Warning) }
            }
            Text(
                text = series.subject(catalog),
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
        }
        // #1098: an Overnight is asked for as a night. Its start time is the
        // operator's to set, with the same hour and minute pickers the New
        // booking wizard uses, and Approve waits until every night has one.
        if (passed != null) CannotAcceptBanner(passed)
        if (passed == null) nights.forEach { night ->
            val picked = startTimes[seriesNightKey(series, night.visitId)]
            val name = (if (night.serviceType.isBlank()) "" else catalog.nameOf(night.serviceType))
                .ifBlank { series.serviceName(catalog).ifBlank { "KinCare" } }
            val title = if (night.requestedDate.isBlank()) name else "$name on ${nightLabel(night.requestedDate)}"
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(text = title, style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    AuntieDropdownField(
                        value = picked?.hour,
                        options = (0..23).toList(),
                        onSelect = { h -> onSetStartTime(night.visitId, LocalTime.of(h, picked?.minute ?: 0)) },
                        displayText = { formatClock(it, 0) },
                        label = "Start time",
                        placeholder = "Hour",
                        enabled = !actionsLocked,
                        modifier = Modifier
                            .fillMaxWidth(0.5f)
                            .semantics { contentDescription = "Start time for $title" },
                    )
                    AuntieDropdownField(
                        value = picked?.minute,
                        options = NIGHT_MINUTE_STEPS,
                        onSelect = { m -> picked?.let { onSetStartTime(night.visitId, LocalTime.of(it.hour, m)) } },
                        displayText = { ":%02d".format(it) },
                        label = "Minute",
                        placeholder = ":00",
                        enabled = !actionsLocked && picked != null,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
        if (passed == null && pickPassed) {
            Text(text = PICKED_START_PASSED, style = AuntieTheme.typography.bodySmall, color = c.error)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (passed == null) {
                PrimaryButton(
                    label = when {
                        inFlight -> "Working…"
                        !ready && nights.size == 1 -> "Set the start time first"
                        !ready -> "Set the start times first"
                        else -> "Approve series"
                    },
                    onClick = { householdNote = ""; confirming = "approve" },
                    enabled = !actionsLocked && ready && !pickPassed,
                )
            }
            GhostButton(
                // The banner above says to decline it, so the button does too.
                label = if (passed != null) (if (inFlight) "Working…" else "Decline") else "Cancel",
                onClick = { householdNote = ""; confirming = "cancel" },
                enabled = !actionsLocked,
            )
        }
    }
    SeriesDecisionDialog(
        visible = confirming != null,
        series = series,
        decline = confirming == "cancel",
        note = householdNote,
        onNoteChange = { householdNote = it },
        enabled = !actionsLocked,
        // The card's Approve stays off until every night has its time.
        readyToBook = true,
        onDismiss = { confirming = null },
        onConfirm = {
            val decision = confirming
            val note = householdNote.trim()
            confirming = null
            householdNote = ""
            if (decision == "cancel") onCancel(note) else onApprove(note)
        },
        catalog = catalog,
        onDeclineInstead = { householdNote = ""; confirming = "cancel" },
    )
    if (detailOpen) {
        var notes by remember(seriesKey) { mutableStateOf<Result<String>?>(null) }
        LaunchedEffect(seriesKey) { notes = loadNotes() }
        AuntieDialog(
            visible = true,
            title = "New request${householdSuffix(series.kinfolkName, "from")}",
            onDismiss = { detailOpen = false },
            footer = {
                GhostButton(label = "Close", onClick = { detailOpen = false })
                GhostButton(
                    label = if (passed != null) "Decline" else "Cancel",
                    onClick = {
                        detailOpen = false
                        householdNote = ""
                        confirming = "cancel"
                    },
                    enabled = !actionsLocked,
                )
                if (passed == null) {
                    PrimaryButton(
                        label = "Approve",
                        onClick = {
                            detailOpen = false
                            householdNote = ""
                            confirming = "approve"
                        },
                        enabled = !actionsLocked && ready && !pickPassed,
                    )
                }
            },
        ) {
            if (passed != null) CannotAcceptBanner(passed)
            RequestFact("Household", series.householdLabel())
            RequestFact("Service", series.serviceName(catalog).ifBlank { "Not on the request" })
            RequestFact("Kin", series.kinFact())
            RequestFact(
                if (series.visitCount == 1) "Visit" else "${series.visitCount} visits",
                series.visitLines(zone, catalog, nowMs).joinToString("\n"),
            )
            val loaded = notes
            when {
                loaded == null -> {
                    Text(text = "NOTES ON THE REQUEST", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                    AuntieLinearProgress(modifier = Modifier.fillMaxWidth())
                }
                loaded.isFailure -> RequestFact(
                    "Notes on the request",
                    "Couldn't load the notes: ${loaded.exceptionOrNull()?.message ?: "the read did not land"}",
                )
                else -> RequestFact("Notes on the request", loaded.getOrNull().orEmpty().ifBlank { "None given" })
            }
            if (!ready && passed == null) {
                Text(
                    text = if (nights.size == 1) "Set the start time on the card before approving." else "Set the start times on the card before approving.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
        }
    }
}

/**
 * #2027: the drag question's first sentence, "The Wrens's visit moves to Nov
 * 17, 2026 09:00." The time is the wall clock the drag wrote, the way auntieOS
 * writes a time (#1828, #2777: month as a word, 24-hour, no weekday). An
 * unreadable time says "a new time".
 */
internal fun moveConfirmText(kinfolkName: String, startIso: String): String {
    val at = runCatching {
        LocalDateTime.parse(startIso, DateTimeFormatter.ISO_LOCAL_DATE_TIME)
            .format(AdminTime.DATE_TIME)
    }.getOrNull() ?: "a new time"
    return "${householdPossessive(kinfolkName)} visit moves to $at."
}
