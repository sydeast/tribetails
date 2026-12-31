@file:OptIn(kotlin.time.ExperimentalTime::class)

package com.tribetails.auntieos.web.screens.booking

import com.tribetails.auntieos.web.screens.schedule.passedRequestAdvice
import com.tribetails.auntieos.web.screens.schedule.passedRequestMark
import com.tribetails.auntieos.web.screens.bookingServiceName
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import com.tribetails.auntieos.web.screens.cutWhole
import kotlinx.coroutines.flow.first
import com.tribetails.auntieos.web.screens.notifications.parseVisitRequestKey
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import kotlin.time.Clock
import kotlin.time.ExperimentalTime
import kotlin.time.Instant
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import kotlinx.datetime.todayIn
import com.composables.icons.lucide.Ban
import com.composables.icons.lucide.CircleCheckBig
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.tribetails.auntieos.web.data.AuntieDataSource
import com.tribetails.auntieos.web.data.visitStatusCode
import com.tribetails.auntieos.web.data.BatchBookingResult
import com.tribetails.auntieos.web.data.CloudFormSchemaRepository
import com.tribetails.auntieos.web.data.DEFAULT_BUSINESS_TIME_ZONE
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.ScheduleOverride
import com.tribetails.auntieos.web.data.SeriesApproval
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.FormSchema
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.LocalTestMode
import com.tribetails.auntieos.web.data.NewBookingVisitInput
import com.tribetails.auntieos.web.data.TestMode
import com.tribetails.auntieos.web.screens.schedule.BookingDetailModal
import com.tribetails.auntieos.web.screens.schedule.NO_KINCARE_TYPES_MESSAGE
import com.tribetails.auntieos.web.screens.schedule.rateCardServiceTypes
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.data.appliesToSchemaIds
import com.tribetails.auntieos.web.data.HouseholdVisitTime
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieAvatar
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieCheckbox
import com.tribetails.auntieos.web.ui.components.AuntieChipGroup
import com.tribetails.auntieos.web.ui.components.AuntieDatePickerDialog
import com.tribetails.auntieos.web.ui.components.AuntieDialog
import com.tribetails.auntieos.web.ui.components.AuntieFieldLabel
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.DynamicFormFields
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.EmptyHint
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.GlassSurface
import com.tribetails.auntieos.web.ui.components.MultilineField
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ReadStatusBanner
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.ShimmerCard
import com.tribetails.auntieos.web.ui.components.color
import com.tribetails.auntieos.web.ui.components.rememberLiveRead
import kotlinx.coroutines.launch
import com.tribetails.auntieos.web.ui.shell.navKicker
import com.tribetails.auntieos.web.ui.shell.Destination

private sealed interface BookingRoute {
    data object List   : BookingRoute
    data object Create : BookingRoute
}

/**
 * Entry point. Uses the real FirestoreClient-backed data source.
 * Screens that need a test double pass [dataSource] directly.
 */
@Composable
fun BookingScreen(
    /**
     * #2028: the request a "Kinfolk requested a KinCare visit" notice opened
     * this screen for, as [com.tribetails.auntieos.web.screens.notifications.visitRequestKey]
     * (household/request id). Its detail opens once the queue holds it.
     */
    focusRequestKey: String? = null,
    onFocusRequestConsumed: () -> Unit = {},
    /** #2121: the Kin removal request a "Kinfolk asked to remove a Kin" notice opened this screen for. */
    focusKinRemovalId: String? = null,
    onKinRemovalFocusConsumed: () -> Unit = {},
) {
    val client = remember { FirestoreClient() }
    BookingScreenContent(
        dataSource = FirestoreClientBookingDataSource(client),
        client = client,
        focusRequestKey = focusRequestKey,
        onFocusRequestConsumed = onFocusRequestConsumed,
        focusKinRemovalId = focusKinRemovalId,
        onKinRemovalFocusConsumed = onKinRemovalFocusConsumed,
    )
}

@Composable
internal fun BookingScreenContent(
    dataSource: AuntieDataSource,
    client: FirestoreClient? = null,
    focusRequestKey: String? = null,
    onFocusRequestConsumed: () -> Unit = {},
    focusKinRemovalId: String? = null,
    onKinRemovalFocusConsumed: () -> Unit = {},
) {
    val vm = remember { BookingViewModel(dataSource) }
    var route by remember { mutableStateOf<BookingRoute>(BookingRoute.List) }

    when (route) {
        BookingRoute.List   -> BookingListScreen(
            vm           = vm,
            client       = client,
            onNewBooking = { route = BookingRoute.Create },
            focusRequestKey = focusRequestKey,
            onFocusRequestConsumed = onFocusRequestConsumed,
            focusKinRemovalId = focusKinRemovalId,
            onKinRemovalFocusConsumed = onKinRemovalFocusConsumed,
        )
        BookingRoute.Create -> BookingCreateScreen(
            vm     = vm,
            onBack = { route = BookingRoute.List },
        )
    }
}

/**
 * Stage-0I sandbox: "Incoming requests" is a collectionGroup('kinCares') query
 * spanning every tenant, so a test admin cannot read it at all — and unlike flat
 * kin_care_sessions (see bookingRequestsStream, which IS scoped to the tribe) it is
 * not scopeable by a simple field. Its permission-denied must therefore NOT paint
 * the red "Couldn't load ..." banner. In test mode swap it for a neutral sandbox
 * note; out of test mode behave exactly as before. Pure so the decision is tested.
 */
enum class RequestBanner { None, Error, Sandbox }

fun requestBanner(testMode: TestMode, state: FirestoreResult<*>): RequestBanner = when {
    state !is FirestoreResult.Error -> RequestBanner.None
    testMode.active                 -> RequestBanner.Sandbox
    else                            -> RequestBanner.Error
}

@Composable
private fun BookingListScreen(
    vm: BookingViewModel,
    client: FirestoreClient?,
    onNewBooking: () -> Unit,
    focusRequestKey: String? = null,
    onFocusRequestConsumed: () -> Unit = {},
    focusKinRemovalId: String? = null,
    onKinRemovalFocusConsumed: () -> Unit = {},
) {
    val c     = AuntieTheme.colors
    val scope = rememberReportingScope()
    val testMode = LocalTestMode.current

    // History + Scheduled lifecycle come from the whole kin_care_sessions store
    // (this stays mapped through the VM so the VM test contract is unchanged).
    val sessionsState by remember(vm) { vm.bookingsStream() }.collectAsState(initial = FirestoreResult.Loading)

    // Pending approval reads the REAL requested-bookings source: the server-side
    // status=="DRAFT" query (bookingRequestsStream), NOT the full collection that
    // is dominated by legacy COMPLETED visit imports. When no client is injected
    // (unit-test path) this falls back to an empty Loading flow.
    val pendingState by remember(client) {
        client?.bookingRequestsStream() ?: emptyLoadingFlow()
    }.collectAsState(initial = FirestoreResult.Loading)

    // Bulk multi-select: a select-mode toggle + the chosen visit ids. The bulk
    // action targets the batchUpdateBookings callable, which resolves ids via
    // collectionGroup('kinCares'); the originating kinCare visit id is carried on
    // KinCareSession.kinCareVisitId, then sourceBookingId (see [bulkVisitId]).
    var selecting by remember { mutableStateOf(false) }
    val selectedIds = remember { mutableStateMapOf<String, Boolean>() }
    // Display name per selected id, so a refused id is reported by kinfolk name.
    val selectedNames = remember { mutableStateMapOf<String, String>() }
    // #1607: each picked row's status, so the bar offers only what fits them.
    val selectedStatuses = remember { mutableStateMapOf<String, String>() }
    var bulkBusy by remember { mutableStateOf(false) }
    var bulkNotice by remember { mutableStateOf<String?>(null) }
    // #2283: the picked visits, so a bulk Cancel can ask who each household will be told by.
    val selectedVisits = remember { mutableStateMapOf<String, KinCareSession>() }
    // #2283: a bulk Cancel asks first. Non-null while it waits on a yes.
    var bulkCancelLines by remember { mutableStateOf<List<String>?>(null) }
    // 1025: a landed single approve/reject used to report nothing -- the card
    // just moved sections on the next stream update, the same gap admin
    // web (React)'s BookingActions and Android's approveBooking/cancelBooking
    // closed for the same single-row shape. Screen-local, the same split
    // bulkNotice above already uses (the ViewModel owns the write + error,
    // this screen owns the confirmation).
    var actionNotice by remember { mutableStateOf<String?>(null) }
    // B2: tap a Pending/Scheduled/History card to open its detail modal (the modal
    // already existed but was wired to nothing). Lifted here so one modal serves all
    // three sections; rendered only when a real client is injected (not in fakes).
    var selectedBooking by remember { mutableStateOf<KinCareSession?>(null) }

    fun batchVisitId(b: KinCareSession): String = bulkVisitId(b)
    fun toggleSelect(b: KinCareSession) {
        val id = batchVisitId(b)
        if (selectedIds[id] == true) { selectedIds.remove(id); selectedNames.remove(id); selectedStatuses.remove(id); selectedVisits.remove(id) }
        else {
            selectedIds[id] = true
            selectedNames[id] = b.kinfolkName.ifBlank { b.kinfolkId }
            selectedStatuses[id] = b.status
            selectedVisits[id] = b
        }
    }

    fun clearSelection() { selectedIds.clear(); selectedNames.clear(); selectedStatuses.clear(); selectedVisits.clear() }

    // 1025: the single-row confirmations. Each awaits the ViewModel write (which
    // owns errorMessage) and only sets actionNotice when nothing failed, so a
    // refusal shows its own error banner instead of a false "Approved."
    fun runApprove(booking: KinCareSession) {
        scope.launch {
            vm.approveBooking(booking._id, singleVisitId(booking))
            if (vm.errorMessage == null) actionNotice = bookingActionNotice(BookingActionOutcome.APPROVED, booking)
        }
    }
    // #1145: the refused approval, sent again over the busy block or visit the server named.
    fun runApproveAnyway() {
        scope.launch {
            vm.approveAnyway()
            if (vm.errorMessage == null) actionNotice = "Approved over the schedule conflict. The request is now Scheduled."
        }
    }
    fun runReject(booking: KinCareSession) {
        scope.launch {
            vm.rejectBooking(booking._id, singleVisitId(booking))
            if (vm.errorMessage == null) actionNotice = bookingActionNotice(BookingActionOutcome.REJECTED, booking)
        }
    }
    fun runCancel(booking: KinCareSession) {
        scope.launch {
            vm.cancelBooking(booking._id, singleVisitId(booking))
            // #1838: the household half is the cancel's own answer.
            if (vm.errorMessage == null) {
                actionNotice = com.tribetails.auntieos.web.screens.withHouseholdLine(
                    bookingActionNotice(BookingActionOutcome.CANCELLED, booking),
                    com.tribetails.auntieos.web.screens.householdNoticeResultLine(vm.lastCancelNotice, booking.kinfolkName),
                )
            }
        }
    }

    // #1838: Cancel on a scheduled visit asks first, with who the household notice reaches.
    var cancelAsk by remember { mutableStateOf<KinCareSession?>(null) }
    var cancelPreview by remember {
        mutableStateOf<com.tribetails.auntieos.web.screens.HouseholdNoticePreview>(
            com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Checking,
        )
    }
    fun askCancel(booking: KinCareSession) {
        cancelAsk = booking
        cancelPreview = com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Checking
        scope.launch {
            val answer = client?.previewHouseholdNotice(
                booking.kinfolkId,
                com.tribetails.auntieos.web.screens.HouseholdNoticeKeys.CANCEL,
                booking._id,
            )
            cancelPreview = (answer as? WriteResult.Ok)?.value
                ?: com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Unknown
        }
    }

    /** #2283: a bulk Cancel asks first, naming who each household will be told by. */
    fun askBulkCancel() {
        val visits = selectedIds.filterValues { it }.keys.mapNotNull { selectedVisits[it] }
        bulkCancelLines = listOf("Checking who will be told.")
        scope.launch {
            val households = visits.distinctBy { it.kinfolkId.trim().ifEmpty { "visit:" + it._id } }
            val previews = households.map { b ->
                val answer = client?.previewHouseholdNotice(b.kinfolkId, com.tribetails.auntieos.web.screens.HouseholdNoticeKeys.CANCEL, b._id)
                b.kinfolkName to ((answer as? WriteResult.Ok)?.value ?: com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Unknown)
            }
            if (bulkCancelLines != null) bulkCancelLines = com.tribetails.auntieos.web.screens.bulkNoticeConfirmLines(previews)
        }
    }
    fun runBulk(action: String) {
        val ids = selectedIds.filterValues { it }.keys.toList()
        if (ids.isEmpty() || client == null) return
        bulkBusy = true
        scope.launch {
            when (val r = client.batchUpdateBookings(ids, action)) {
                is WriteResult.Err -> { vm.setError("Bulk $action failed: ${r.message}"); bulkNotice = null }
                is WriteResult.Ok  -> {
                    vm.setError(if (r.value.failedCount > 0)
                        "Bulk $action: ${r.value.failedCount} of ${ids.size} could not be updated. " +
                            bulkFailureText(r.value, selectedNames.toMap())
                    else null)
                    // #2283: what each household was told, from the notices the server returned.
                    val told = com.tribetails.auntieos.web.screens.bulkNoticeResultLines(
                        r.value.notices.map { (id, n) -> selectedNames[id].orEmpty() to n },
                    )
                    bulkNotice = com.tribetails.auntieos.web.screens.withHouseholdLine(
                        "$action applied: ${com.tribetails.auntieos.web.data.summarizeBatchResult(r.value)}.",
                        told.joinToString(" "),
                    )
                    clearSelection()
                }
            }
            bulkBusy = false
        }
    }

    // Time-block descriptor for booking cards (spec 15 item 5). The resolver +
    // Business-Settings timeBlocks now exist (Stage 1 §A.8), so the service line can
    // carry a real block label. Gated by the same flag as Auntie Time's block pills;
    // returns null (no segment shown) when off or unresolved, never a faked block.
    val settingsState by remember(client) {
        client?.businessSettingsStream() ?: emptyLoadingFlow()
    }.collectAsState(initial = FirestoreResult.Loading)
    // #1592: the KinCare catalog each card names its service against.
    val kinCareRates = remember(settingsState) {
        (settingsState as? FirestoreResult.Data)?.value?.serviceRates.orEmpty()
    }
    // #2906: the block the visit's time falls in, by the office's shared rule on
    // the business clock. A time in no block shows alone.
    val householdTime = remember(settingsState) {
        (settingsState as? FirestoreResult.Data)?.value?.let {
            HouseholdVisitTime.settingsOf(it) to NewBookingMath.businessTimeZone(it.timeZone)
        }
    }
    val timeBlockLabelFor: (KinCareSession) -> String? = { b ->
        householdTime?.let { (settings, zone) ->
            HouseholdVisitTime.cardBlockLabel(b.startTime, bookingServiceName(b.serviceType, kinCareRates), settings, zone)
        }
    }

    // 16.5: incoming MyTribe booking-envelope requests, grouped into series. The
    // kinfolk directory supplies the display name the child kinCare docs lack.
    val incomingState by remember(vm) { vm.incomingKinCaresStream() }.collectAsState(initial = FirestoreResult.Loading)
    val incomingKinfolkState by remember(vm) { vm.kinfolkStream() }.collectAsState(initial = FirestoreResult.Loading)
    val incomingSeries = remember(incomingState, incomingKinfolkState) {
        val visits = (incomingState as? FirestoreResult.Data)?.value.orEmpty()
        val names = (incomingKinfolkState as? FirestoreResult.Data)?.value.orEmpty().associate { it._id to it.displayName }
        groupIncomingBySeries(visits) { names[it] }
    }
    // #2243: the households' asks to move or cancel a booked visit, through the
    // callables admin web reads. Not read for a sandbox test admin (the server
    // refuses both), nor on the fake-data path (no client).
    val visitAsks = rememberVisitAskQueue(enabled = client != null && !testMode.active)
    // #2028: what became of the request a notice opened this screen for, once
    // the queue has answered: open its card, or look the booking up.
    val focus = focusRequestOutcome(focusRequestKey, incomingState, incomingSeries)
    var focusedKey by remember { mutableStateOf<String?>(null) }
    // #2367: the booking (household, request id) a notice opened, once the queue
    // has loaded without it. Held here because consuming the key clears it in the
    // App, so leaving Bookings and coming back does not show this again.
    var bookingLookup by remember { mutableStateOf<Pair<String, String>?>(null) }
    var bookingLookupGeneration by remember { mutableStateOf(0) }
    var bookingLookupRead by remember { mutableStateOf<FirestoreResult<List<KinCareSession>>>(FirestoreResult.Loading) }
    androidx.compose.runtime.LaunchedEffect(focusRequestKey, focus) {
        when (focus) {
            FocusRequestOutcome.Waiting -> Unit
            FocusRequestOutcome.Open -> { focusedKey = focusRequestKey; onFocusRequestConsumed() }
            FocusRequestOutcome.LookUpBooking -> { bookingLookup = parseVisitRequestKey(focusRequestKey); onFocusRequestConsumed() }
            FocusRequestOutcome.None -> Unit
        }
    }
    // #2367: the household's own visits, read once (the household read polls;
    // the first answer settles it, so the banner and highlight do not shift).
    androidx.compose.runtime.LaunchedEffect(bookingLookup, bookingLookupGeneration) {
        val (kinfolkId, _) = bookingLookup ?: return@LaunchedEffect
        bookingLookupRead = FirestoreResult.Loading
        bookingLookupRead = runCatchingCancellable {
            vm.sessionsForKinfolkStream(kinfolkId).first { it !is FirestoreResult.Loading }
        }.getOrElse { FirestoreResult.Error(it.message?.takeIf { m -> m.isNotBlank() } ?: BOOKING_LOOKUP_FAILED_FALLBACK) }
    }
    val bookingLookupStage = bookingLookup?.let { (kinfolkId, batchId) -> bookingLookupStage(kinfolkId, batchId, bookingLookupRead) }
    val highlightedIds: Set<String> = (bookingLookupStage as? BookingLookupStage.Booked)?.sessionIds.orEmpty().toSet()
    // #2121: the households' requests to remove a Kin with history, through the
    // callables admin web reads. Not read for a sandbox test admin (the server
    // refuses both), nor on the fake-data path (no client). The notice's request
    // is held here once taken, because taking it clears it in the App.
    val kinRemovals = rememberKinRemovalQueue(enabled = client != null && !testMode.active)
    var kinRemovalFocus by remember { mutableStateOf<String?>(null) }
    androidx.compose.runtime.LaunchedEffect(focusKinRemovalId) {
        val id = focusKinRemovalId ?: return@LaunchedEffect
        kinRemovalFocus = id
        onKinRemovalFocusConsumed()
    }

    ScreenScaffold {
        DenScreenHeading(
            kicker     = navKicker(Destination.Bookings),
            title      = "Bookings",
            subtitle   = "Pending requests and scheduled visits.",
            trailing   = {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    GhostButton(
                        label   = if (selecting) "Done" else "Select",
                        onClick = {
                            selecting = !selecting
                            if (!selecting) clearSelection()
                        },
                    )
                    PrimaryButton(
                        label   = "New booking",
                        onClick = onNewBooking,
                        leading = { Icon(Lucide.Plus, contentDescription = null, modifier = Modifier.size(15.dp)) },
                    )
                }
            },
        )
        Spacer(Modifier.height(20.dp))

        // Surface any write error (approve/reject/create) as a persistent banner,
        // never a swallowed toast.
        vm.errorMessage?.let { msg ->
            AuntieBanner(
                tone     = AuntieBannerTone.Error,
                title    = "Something went wrong",
                icon     = Lucide.Ban,
                onDismiss = { vm.clearError() },
                // #1145: the server's own sentence stays; a busy block or another visit can be approved over.
                trailing = vm.approveConflict?.let {
                    { GhostButton(label = "Approve anyway", onClick = { runApproveAnyway() }) }
                },
            ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            Spacer(Modifier.height(16.dp))
        }

        bulkNotice?.let { msg ->
            AuntieBanner(
                tone      = AuntieBannerTone.Success,
                title     = "Bulk action done",
                icon      = Lucide.Plus,
                onDismiss = { bulkNotice = null },
            ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            Spacer(Modifier.height(16.dp))
        }

        // 1025: confirms a single approve/reject now that the card has moved.
        actionNotice?.let { msg ->
            AuntieBanner(
                tone      = AuntieBannerTone.Success,
                title     = "Booking",
                icon      = Lucide.CircleCheckBig,
                onDismiss = { actionNotice = null },
            ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            Spacer(Modifier.height(16.dp))
        }

        // 1030: approveSeries/cancelSeries used to report nothing on success,
        // only on failure (vm.errorMessage). Confirms the way the single-row
        // actionNotice above does.
        vm.seriesActionMessage?.let { msg ->
            AuntieBanner(
                tone      = AuntieBannerTone.Success,
                title     = "Booking",
                icon      = Lucide.CircleCheckBig,
                onDismiss = { vm.clearSeriesActionMessage() },
            ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            Spacer(Modifier.height(16.dp))
        }

        // Bulk action bar: visible in select-mode. Applies ONE transition to all
        // selected bookings via batchUpdateBookings (real, fail-loud counts).
        if (selecting) {
            val selectedCount = selectedIds.count { it.value }
            GlassSurface(cornerRadius = 16.dp, modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text  = if (selectedCount == 0) "Select bookings to act on"
                                else "$selectedCount selected",
                        style = AuntieTheme.typography.titleSmall,
                        color = c.textPrimary,
                        modifier = Modifier.weight(1f),
                    )
                    // #1607: only the transitions at least one picked row can take.
                    // Approve and Reject on scheduled visits could only ever skip.
                    val offered = bulkActionsForStatuses(selectedStatuses.values)
                    if ("APPROVE" in offered) {
                        PrimaryButton(
                            label   = if (bulkBusy) "Working..." else "Approve",
                            onClick = { if (!bulkBusy) runBulk("APPROVE") },
                        )
                    }
                    if ("REJECT" in offered) {
                        GhostButton(
                            label   = "Reject",
                            onClick = { if (!bulkBusy) runBulk("REJECT") },
                        )
                    }
                    if ("CANCEL" in offered) {
                        GhostButton(
                            label   = "Cancel",
                            onClick = { if (!bulkBusy) askBulkCancel() },
                        )
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
        }

        // ── stat row: counts mirror the three sections ────────────────────────
        val pending   = (pendingState as? FirestoreResult.Data)?.value.orEmpty()
        val sessions  = (sessionsState as? FirestoreResult.Data)?.value.orEmpty()
        // #1578: a visit under way (on the way, arrived, departed) is still on
        // the books, so it sits with Scheduled rather than in History.
        val scheduled = sessions.filter { isOnTheBooks(it.status) }
        val history   = sessions.filter { !isOnTheBooks(it.status) && it.status.trim().uppercase() !in setOf("DRAFT", "PENDING") }
        val buckets   = bookingHistoryBuckets(history)
        // #2367: the first highlighted card in the order the sections draw, brought into view.
        val firstHighlightedId = if (highlightedIds.isEmpty()) null
            else (pending + scheduled + buckets.completed + buckets.cancelled + buckets.other)
                .firstOrNull { it._id in highlightedIds }?._id

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // #1826: this counts the office's drafts, not the household requests.
            StatRowCard(
                label = "Drafts",
                value = if (pendingState is FirestoreResult.Loading) "…" else pending.size.toString(),
                trend = "not yet approved",
                tone  = AuntieStatusTone.Orange,
                feature = true,
                modifier = Modifier.weight(1f),
            )
            StatRowCard(
                label = "Scheduled",
                value = if (sessionsState is FirestoreResult.Loading) "…" else scheduled.size.toString(),
                trend = "on the books",
                tone  = AuntieStatusTone.Teal,
                modifier = Modifier.weight(1f),
            )
            StatRowCard(
                label = "History",
                value = if (sessionsState is FirestoreResult.Loading) "…" else history.size.toString(),
                trend = "completed and cancelled",
                tone  = AuntieStatusTone.Purple,
                modifier = Modifier.weight(1f),
            )
        }
        Spacer(Modifier.height(20.dp))

        // #2367: what the household's visits say about the booking a notice opened.
        when (val stage = bookingLookupStage) {
            null -> Unit
            BookingLookupStage.LookingUp -> {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    com.tribetails.auntieos.web.ui.components.AuntieSpinner(modifier = Modifier.size(14.dp))
                    Text(BOOKING_LOOKUP_LOADING, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
                Spacer(Modifier.height(16.dp))
            }
            is BookingLookupStage.Booked -> {
                AuntieBanner(
                    tone = AuntieBannerTone.Info,
                    title = BOOKING_FOUND_TITLE,
                    onDismiss = { bookingLookup = null },
                    body = { Text(bookingFoundBody(stage.sessionIds.size), style = AuntieTheme.typography.bodySmall, color = c.textDim) },
                )
                Spacer(Modifier.height(16.dp))
            }
            BookingLookupStage.Gone -> {
                AuntieBanner(
                    tone = AuntieBannerTone.Info,
                    title = BOOKING_GONE_TITLE,
                    onDismiss = { bookingLookup = null },
                    body = { Text(BOOKING_GONE_BODY, style = AuntieTheme.typography.bodySmall, color = c.textDim) },
                )
                Spacer(Modifier.height(16.dp))
            }
            is BookingLookupStage.Failed -> {
                com.tribetails.auntieos.web.ui.components.LoadErrorBanner(
                    title = BOOKING_LOOKUP_FAILED_TITLE,
                    message = stage.message,
                    onRetry = { bookingLookupGeneration++ },
                )
                Spacer(Modifier.height(16.dp))
            }
        }
        // #2028: a notice that opened a request whose queue is still loading says so.
        if (focus == FocusRequestOutcome.Waiting) {
            EmptyHint("Opening the request\u2026")
            Spacer(Modifier.height(12.dp))
        }

        // ── 16.5 Incoming requests (MyTribe envelopes; approve/cancel a series) ──
        // #2243: a household's ask to move or cancel a booked visit waits here too.
        if (incomingSeries.isNotEmpty() || incomingState is FirestoreResult.Error || visitAsks.needsPanel || testMode.active) {
            DenPanel(
                title    = "Visit requests",
                subtitle = "Households asked to move, cancel, or book a visit and are waiting on an answer.",
                trailing = { SectionCount("${incomingSeries.size + visitAsks.rows.size}") },
            ) {
              Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                VisitAskSection(
                    state = visitAsks,
                    zone = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone),
                    sandbox = testMode.active,
                )
                when {
                    requestBanner(testMode, incomingState) == RequestBanner.Sandbox ->
                        EmptyHint("Visit requests aren't available in the sandbox (cross-tenant data).")
                    incomingState is FirestoreResult.Error ->
                        EmptyHint("Couldn't load visit requests: ${(incomingState as FirestoreResult.Error).message}", error = true)
                    else -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (incomingSeries.isNotEmpty()) WarmOnOpen(setOf(com.tribetails.auntieos.web.data.WarmableCallable.ManageBookingSeries))
                        incomingSeries.forEach { series ->
                            IncomingSeriesCard(
                                series = series,
                                openDetail = focusedKey == com.tribetails.auntieos.web.screens.notifications.visitRequestKey(series.kinfolkId, series.batchId),
                                onDetailClosed = { focusedKey = null },
                                busy = vm.seriesActionBatchId == series.batchId,
                                locked = vm.seriesActionBatchId != null,
                                onApprove = { note, approval, onAnswered ->
                                    scope.launch {
                                        onAnswered(vm.approveSeries(series.kinfolkId, series.batchId, series.kinfolkName, note, series.visitCount, approval))
                                    }
                                },
                                onCancel  = { note -> scope.launch { vm.cancelSeries(series.kinfolkId, series.batchId, series.kinfolkName, note) } },
                                zone      = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone),
                                zoneRead  = settingsState,
                            )
                        }
                    }
                }
              }
            }
            Spacer(Modifier.height(18.dp))
        }

        // ── Drafts (DRAFT sessions the office saved) ─────────────────────────
        // #1826: titled apart from the household Visit requests panel above.
        DenPanel(
            title    = "Drafts",
            subtitle = "Bookings saved as drafts, waiting for you to approve them.",
            trailing = { SectionCount(if (pendingState is FirestoreResult.Loading) "" else "${pending.size}") },
        ) {
            when {
                pendingState is FirestoreResult.Loading ->
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { repeat(2) { ShimmerCard(height = 92.dp) } }
                pendingState is FirestoreResult.Error ->
                    EmptyHint("Couldn't load drafts: ${(pendingState as FirestoreResult.Error).message}", error = true)
                pending.isEmpty() ->
                    EmptyHint("No drafts.")
                else -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    pending.forEach { booking ->
                        BookingCard(
                            booking   = booking,
                            selecting = selecting,
                            selected  = selectedIds[batchVisitId(booking)] == true,
                            onToggleSelect = { toggleSelect(booking) },
                            onApprove = { runApprove(booking) },
                            onReject  = { runReject(booking) },
                            onCancel  = null,
                            onOpenDetail = { selectedBooking = booking },
                            timeBlockLabel = timeBlockLabelFor(booking),
                            serviceRates = kinCareRates,
                            highlighted = booking._id in highlightedIds,
                            bringIntoView = booking._id == firstHighlightedId,
                        )
                    }
                }
            }
        }
        Spacer(Modifier.height(18.dp))

        // ── #2121 Kin removal requests (the other household request waiting on the office) ──
        when {
            client == null -> Unit
            testMode.active -> { KinRemovalSandboxHint(); Spacer(Modifier.height(18.dp)) }
            else -> {
                KinRemovalRequestsPanel(
                    state = kinRemovals,
                    zone = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone),
                    focusRequestId = kinRemovalFocus,
                    onFocusDismissed = { kinRemovalFocus = null },
                    householdName = { id -> (incomingKinfolkState as? FirestoreResult.Data)?.value?.firstOrNull { it._id == id }?.displayName },
                )
                Spacer(Modifier.height(18.dp))
            }
        }
        // ── Scheduled ─────────────────────────────────────────────────────────
        DenPanel(
            title    = "Scheduled",
            subtitle = "Approved visits on the calendar.",
            trailing = { SectionCount(if (sessionsState is FirestoreResult.Loading) "" else "${scheduled.size}") },
        ) {
            when {
                sessionsState is FirestoreResult.Loading ->
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { repeat(2) { ShimmerCard(height = 92.dp) } }
                sessionsState is FirestoreResult.Error ->
                    EmptyHint("Couldn't load visits: ${(sessionsState as FirestoreResult.Error).message}", error = true)
                scheduled.isEmpty() ->
                    EmptyHint("Nothing scheduled. Approved requests appear here.")
                else -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    scheduled.forEach { booking ->
                        BookingCard(
                            booking   = booking,
                            selecting = selecting,
                            selected  = selectedIds[batchVisitId(booking)] == true,
                            onToggleSelect = { toggleSelect(booking) },
                            onApprove = null,
                            onReject  = null,
                            onCancel  = { askCancel(booking) },
                            onOpenDetail = { selectedBooking = booking },
                            timeBlockLabel = timeBlockLabelFor(booking),
                            serviceRates = kinCareRates,
                            highlighted = booking._id in highlightedIds,
                            bringIntoView = booking._id == firstHighlightedId,
                        )
                    }
                }
            }
        }
        Spacer(Modifier.height(18.dp))

        // #2283: the bulk Cancel confirm, naming who each household will be told by.
        bulkCancelLines?.let { lines ->
            val n = selectedIds.count { it.value }
            com.tribetails.auntieos.web.ui.components.AuntieDialog(
                visible = true,
                title = if (n == 1) "Cancel 1 visit?" else "Cancel $n visits?",
                onDismiss = { bulkCancelLines = null },
                footer = {
                    GhostButton(label = "Back", onClick = { bulkCancelLines = null })
                    PrimaryButton(label = "Yes, cancel $n", onClick = {
                        bulkCancelLines = null
                        runBulk("CANCEL")
                    })
                },
            ) {
                Text("This cannot be undone.", style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                if (lines.isNotEmpty()) {
                    Text(lines.joinToString(" "), style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                }
            }
        }
        cancelAsk?.let { booking ->
            com.tribetails.auntieos.web.ui.components.AuntieDialog(
                visible = true,
                title = "Cancel this scheduled visit?",
                onDismiss = { cancelAsk = null },
                footer = {
                    GhostButton(label = "Back", onClick = { cancelAsk = null })
                    PrimaryButton(label = "Yes, cancel the visit", onClick = {
                        cancelAsk = null
                        runCancel(booking)
                    })
                },
            ) {
                Text(
                    "${booking.kinfolkName.ifBlank { "Unnamed" }}'s visit will be cancelled. This cannot be undone.",
                    style = AuntieTheme.typography.bodyMedium,
                    color = AuntieTheme.colors.textPrimary,
                )
                com.tribetails.auntieos.web.screens.householdNoticeConfirmLine(cancelPreview, booking.kinfolkName)?.let {
                    Text(it, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                }
            }
        }

        // ── History (organized: sorted desc, split Completed / Cancelled, capped) ──
        // Auntie's complaint was "raw rows". Sort by the real timestamp each row
        // carries, split by outcome, and cap each subsection (Show more) so the full
        // legacy import never renders at once. The trailing count is the real size,
        // not a literal "recent".
        DenPanel(
            title    = "History",
            subtitle = "Completed and cancelled visits, most recent first.",
            trailing = { SectionCount(if (sessionsState is FirestoreResult.Loading) "" else "${history.size}") },
        ) {
            when {
                sessionsState is FirestoreResult.Loading ->
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { repeat(2) { ShimmerCard(height = 92.dp) } }
                sessionsState is FirestoreResult.Error ->
                    EmptyHint("Couldn't load history: ${(sessionsState as FirestoreResult.Error).message}", error = true)
                history.isEmpty() ->
                    AuntieBannerEmpty()
                else -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    HistorySubsection("Completed", buckets.completed, selecting, timeBlockLabelFor, kinCareRates, highlightedIds, firstHighlightedId) { selectedBooking = it }
                    HistorySubsection("Cancelled", buckets.cancelled, selecting, timeBlockLabelFor, kinCareRates, highlightedIds, firstHighlightedId) { selectedBooking = it }
                    HistorySubsection("Other", buckets.other, selecting, timeBlockLabelFor, kinCareRates, highlightedIds, firstHighlightedId) { selectedBooking = it }
                }
            }
        }
        // #2031: a request declined before approval has no visit record, so the
        // History above cannot hold it; read from the server. Re-read when the
        // request queue changes. No client on the fake-data path, so no panel.
        if (client != null) {
            Spacer(Modifier.height(16.dp))
            DeclinedRequestsPanel(
                zone = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone),
                refreshKey = pending.size,
                load = { client.listDeclinedBookingRequests() },
            )
        }

        // B2: booking detail modal (Popup, one instance for all sections). Opens when
        // a card is tapped; needs a real injected client (absent only in fake tests).
        selectedBooking?.let { booking ->
            if (client != null) {
                BookingDetailModal(
                    session = booking,
                    onDismiss = { selectedBooking = null },
                    client = client,
                    zone = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone),
                )
            }
        }
    }
}

/**
 * One organized History bucket: a labelled sub-header with the real count, the
 * most-recent [HISTORY_PAGE] rows, and a Show-more/less toggle so a large legacy
 * import never renders all at once. Returns nothing when the bucket is empty.
 */
@Composable
private fun HistorySubsection(
    label: String,
    bookings: List<KinCareSession>,
    selecting: Boolean,
    timeBlockLabelFor: (KinCareSession) -> String?,
    serviceRates: Map<String, String>,
    /** #2367: the visits of the booking a notice opened. */
    highlighted: Set<String>,
    bringIntoViewId: String?,
    onOpenDetail: (KinCareSession) -> Unit,
) {
    if (bookings.isEmpty()) return
    var expanded by remember(label, bookings.size) { mutableStateOf(false) }
    // #2367: a highlighted visit past the first page is shown, never left behind "Show more".
    val highlightHidden = bookings.drop(HISTORY_PAGE).any { it._id in highlighted }
    val visible = if (expanded || highlightHidden) bookings else bookings.take(HISTORY_PAGE)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text  = label,
                style = AuntieTheme.typography.titleSmall,
                color = AuntieTheme.colors.textPrimary,
            )
            SectionCount("${bookings.size}")
        }
        visible.forEach { booking ->
            BookingCard(
                booking   = booking,
                selecting = selecting,
                onApprove = null,
                onReject  = null,
                onCancel  = null,
                onOpenDetail = { onOpenDetail(booking) },
                timeBlockLabel = timeBlockLabelFor(booking),
                serviceRates = serviceRates,
                highlighted = booking._id in highlighted,
                bringIntoView = booking._id == bringIntoViewId,
            )
        }
        if (bookings.size > HISTORY_PAGE && !highlightHidden) {
            GhostButton(
                label   = if (expanded) "Show less" else "Show ${bookings.size - HISTORY_PAGE} more",
                onClick = { expanded = !expanded },
            )
        }
    }
}

/**
 * 1030: which single-row transition just landed. Named by outcome, not by the
 * callable invoked underneath -- [BookingScreen]'s own `runReject` (pending
 * card) and `runCancel` (scheduled card) both call `vm.rejectBooking`, but
 * read as different sentences to the operator, the same distinction admin
 * web's `ActionDef` (REJECT vs CANCEL) draws.
 */
internal enum class BookingActionOutcome { APPROVED, REJECTED, CANCELLED }

/**
 * 1025/1030: the single-row approve/reject/cancel confirmation text. Pure +
 * unit-tested for the same reason [bookingHistoryBuckets] is: the wording is
 * covered without a live callable or a full Compose render. Wording matches
 * admin web's `BookingActions.tsx` `ActionDef.confirmedToast` sentences
 * exactly (#1030): this app had been sending "Approved {name}." /
 * "Cancelled {name}." instead, a drift #1030 closes the same way #1009 closed
 * it for kinfolk saves.
 */
internal fun bookingActionNotice(outcome: BookingActionOutcome, booking: KinCareSession): String {
    val name = booking.kinfolkName.ifBlank { booking.kinfolkId }
    return when (outcome) {
        BookingActionOutcome.APPROVED  -> "$name's request is now Scheduled."
        BookingActionOutcome.REJECTED  -> "$name's request is cancelled."
        BookingActionOutcome.CANCELLED -> "$name's visit is cancelled."
    }
}

/**
 * The id `batchUpdateBookings` resolves for a row: the kinCares visit id the
 * session was booked from (`kinCareVisitId`, what admin web's `bookingBulk.ts`
 * and Android send), then the legacy `sourceBookingId` back-reference, and only
 * for a direct session with neither, its own row id. #1122: the row id of a
 * `kin_care_sessions` doc is not an `enhanced_bookings` or `kinCares` id.
 */
internal fun bulkVisitId(b: KinCareSession): String =
    b.kinCareVisitId.orEmpty().trim().ifBlank { b.sourceBookingId.trim() }.ifBlank { b._id }
/**
 * #1129: the visit id a single-row Approve / Reject / Cancel sends to the server,
 * or null for a direct session with no visit behind it (which takes the
 * session-level callable instead).
 */
internal fun singleVisitId(b: KinCareSession): String? = bulkVisitId(b).takeIf { it != b._id }
/** One refusal reason in plain words; shared by the bulk bar and the single-row actions. */
internal fun bulkFailureReason(error: String): String = when (val e = error.trim()) {
    "", "write-failed" -> "The change could not be saved."
    "not-found" -> "That booking was not found."
    else -> e
}

/**
 * Per-id refusals in plain words, each naming the booking it belongs to.
 * [names] maps the id that was sent to the kinfolk name shown on that row.
 */
internal fun bulkFailureText(result: BatchBookingResult, names: Map<String, String>): String =
    result.failed.joinToString(" ") { f ->
        val who = names[f.id]?.takeIf { it.isNotBlank() } ?: "A booking"
        "$who: ${bulkFailureReason(f.error).trimEnd()}"
    }
/** Most-recent rows shown per History subsection before "Show more". */
private const val HISTORY_PAGE = 6

/** Sort key for history rows: the real timestamp the row carries, ISO-sortable. */
internal fun historySortKey(b: KinCareSession): String =
    b.startTime.ifBlank { b.completedAt }.ifBlank { b.departedAt }.ifBlank { b.createdAt }

/** Outcome-split, most-recent-first history buckets. Pure; unit-tested. */
internal data class HistoryBuckets(
    val completed: List<KinCareSession>,
    val cancelled: List<KinCareSession>,
    val other: List<KinCareSession>,
)

private val CANCELLED_STATUSES = setOf("CANCELLED", "CANCELED", "REJECTED")

/**
 * Splits already-filtered history rows by outcome and sorts each bucket by the real
 * timestamp descending (spec 15 item 4). The `other` bucket is a defensive catch-all
 * so an uncategorized status is never silently dropped.
 */
internal fun bookingHistoryBuckets(history: List<KinCareSession>): HistoryBuckets {
    val completed = history.filter { it.status.uppercase() == "COMPLETED" }
        .sortedByDescending { historySortKey(it) }
    val cancelled = history.filter { it.status.uppercase() in CANCELLED_STATUSES }
        .sortedByDescending { historySortKey(it) }
    val other = history.filter {
        it.status.uppercase() != "COMPLETED" && it.status.uppercase() !in CANCELLED_STATUSES
    }.sortedByDescending { historySortKey(it) }
    return HistoryBuckets(completed, cancelled, other)
}

/** A quiet inline empty for History so the section never looks broken. */
@Composable
private fun AuntieBannerEmpty() {
    EmptyHint("No past visits yet.")
}

/**
 * Den stat card (local thin wrapper so the booking sections own their tone
 * without re-importing the Home dashboard's StatCard onClick semantics).
 */
@Composable
private fun StatRowCard(
    label: String,
    value: String,
    trend: String,
    tone: AuntieStatusTone,
    modifier: Modifier = Modifier,
    feature: Boolean = false,
) {
    com.tribetails.auntieos.web.ui.components.StatCard(
        label = label, value = value, trend = trend, tone = tone, modifier = modifier, feature = feature,
    )
}

/** Trailing mono count chip for a DenPanel header. */
@Composable
private fun SectionCount(count: String) {
    if (count.isBlank()) return
    Text(count, style = AuntieTheme.typography.mono, color = AuntieTheme.colors.textDim)
}

// 16.5: one incoming booking envelope (1..N visits). Approve/cancel the whole
// series via manageBookingSeries (backend creates the linked sessions).
//
// #1577: the household is the card's title, the card body opens the request,
// and both Approve and Cancel go through a confirm step titled with the
// household, the same as the web and Android queues.
@Composable
private fun IncomingSeriesCard(
    series: BookingSeries,
    busy: Boolean,
    locked: Boolean,
    /**
     * #2030: [note] is the operator's note for the household, blank when they left none.
     * #2946: [onAnswered] hands back the refusal of an approval with nights in it, null when it landed.
     */
    onApprove: (note: String, approval: SeriesApproval?, onAnswered: (SeriesRefusal?) -> Unit) -> Unit,
    onCancel: (note: String) -> Unit,
    zone: TimeZone,
    /** The settings read [zone] came from; see [SeriesDecisionDialog]. */
    zoneRead: FirestoreResult<*>,
    /** #2028: a notification opened this request, so its detail opens on arrival. */
    openDetail: Boolean = false,
    onDetailClosed: () -> Unit = {},
) {
    val c = AuntieTheme.colors
    var confirming by remember(series.kinfolkId, series.batchId) { mutableStateOf<String?>(null) }
    var detailOpen by remember(series.kinfolkId, series.batchId) { mutableStateOf(openDetail) }
    // #2946: an approval that sets a night's time stays on its step until the
    // server answers, so a refused time can be changed there.
    var sending by remember(series.kinfolkId, series.batchId) { mutableStateOf(false) }
    var refusal by remember(series.kinfolkId, series.batchId, confirming) { mutableStateOf<SeriesRefusal?>(null) }
    androidx.compose.runtime.LaunchedEffect(openDetail) { if (openDetail) detailOpen = true }
    // #2907: the server books a request whole or not at all, so one visit gone
    // by means the request can only be declined.
    val nowMs = rememberRequestNowMs()
    val passedVisits = series.passedCount(nowMs, zone)
    val passed = passedRequestAdvice(passedVisits)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(c.surface)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().clickable(onClickLabel = "Open the request") { detailOpen = true },
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(series.householdLabel(), style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
                passedRequestMark(passedVisits)?.let { AuntieStatusPill(label = it, tone = AuntieStatusTone.Warning) }
            }
            Text(series.subject(com.tribetails.auntieos.web.screens.LocalServiceCatalog.current), style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }
        if (passed != null) CannotAcceptBanner(passed)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (passed == null) {
                PrimaryButton(label = if (busy) "Working…" else "Approve series", onClick = { confirming = "approve" }, enabled = !locked)
            }
            // The banner above says to decline it, so the button does too.
            GhostButton(
                label = if (passed != null) (if (busy) "Working…" else "Decline") else "Cancel",
                onClick = { confirming = "cancel" },
                enabled = !locked,
            )
        }
    }

    SeriesDecisionDialog(
        series = series.takeIf { confirming != null },
        decline = confirming == "cancel",
        zone = zone,
        zoneRead = zoneRead,
        busy = sending,
        enabled = !locked,
        onDismiss = { confirming = null },
        onConfirm = { note, approval ->
            when {
                confirming == "cancel" -> { confirming = null; onCancel(note) }
                approval == null -> { confirming = null; onApprove(note, null) {} }
                else -> {
                    sending = true
                    onApprove(note, approval) { refused ->
                        sending = false
                        if (refused == null) confirming = null else refusal = refused
                    }
                }
            }
        },
        refusal = refusal,
        onRefusalCleared = { refusal = null },
        onDeclineInstead = { confirming = "cancel" },
    )

    AuntieDialog(
        visible = detailOpen,
        title = series.detailTitle(),
        onDismiss = { detailOpen = false; onDetailClosed() },
        footer = {
            GhostButton(label = "Close", onClick = { detailOpen = false; onDetailClosed() })
            GhostButton(
                label = if (passed != null) "Decline" else "Cancel",
                onClick = {
                    detailOpen = false
                    onDetailClosed()
                    confirming = "cancel"
                },
                enabled = !locked,
            )
            if (passed == null) {
                PrimaryButton(
                    label = "Approve",
                    onClick = {
                        detailOpen = false
                        onDetailClosed()
                        confirming = "approve"
                    },
                    enabled = !locked,
                )
            }
        },
    ) {
        if (passed != null) CannotAcceptBanner(passed)
        IncomingFact("Household", series.householdLabel())
        IncomingFact("Service", series.serviceName(com.tribetails.auntieos.web.screens.LocalServiceCatalog.current).ifBlank { "Not on the request" })
        IncomingFact("Kin", series.kinFact())
        IncomingFact(
            if (series.visitCount == 1) "Visit" else "${series.visitCount} visits",
            series.visitLines(zone, nowMs).joinToString("\n"),
        )
        val notes = series.visits.map { it.notes.trim() }.filter { it.isNotEmpty() }.distinct()
        IncomingFact("Notes on the request", notes.joinToString("\n").ifBlank { "None given" })
    }
}

/**
 * #1577 / #2030 / #1875: the one confirm step for answering a request, used by
 * the Visit requests card and by the notification row, so both say the same
 * thing: the household (title), what is asked, the day and time, who will be
 * told, and the note box. Visible while [series] is non-null. [busy] keeps the
 * step open on "Working…" while the answer is out, for a caller that waits on it.
 */
@Composable
internal fun SeriesDecisionDialog(
    series: BookingSeries?,
    decline: Boolean,
    zone: TimeZone,
    busy: Boolean,
    enabled: Boolean = true,
    onDismiss: () -> Unit,
    /** #2946: [approval] is set only when the request has nights waiting for a start time. */
    onConfirm: (note: String, approval: SeriesApproval?) -> Unit,
    /** The settings read [zone] came from. A night's time waits for it, and a failed read says which zone stands in. */
    zoneRead: FirestoreResult<*>,
    /** #2946: why the server refused the times just sent, until one is changed or sent again. */
    refusal: SeriesRefusal? = null,
    onRefusalCleared: () -> Unit = {},
    /** #2907: the request passed while its booking step was open, so the step becomes the decline. */
    onDeclineInstead: () -> Unit = onDismiss,
    /** #1870: the staff roster, read only when the assignee has no stored name. Null when the read fails. */
    loadStaff: suspend () -> List<com.tribetails.auntieos.web.data.StaffMember>? = {
        (FirestoreClient().listStaff() as? WriteResult.Ok)?.value
    },
) {
    val c = AuntieTheme.colors
    // #2030: cleared for every new confirm, so a note meant for a decline never
    // rides an approval.
    var householdNote by remember(series?.kinfolkId, series?.batchId, decline) { mutableStateOf("") }
    val nowMs = rememberRequestNowMs()
    val passed = if (decline || series == null) null else passedRequestAdvice(series.passedCount(nowMs, zone))
    // #2946: the nights to start, what was typed for each, and the clashes
    // already approved over. A changed time drops them: it is a new question.
    val nights = if (decline) emptyList() else series?.pendingNights.orEmpty()
    var times by remember(series?.kinfolkId, series?.batchId) { mutableStateOf(emptyMap<String, String>()) }
    var granted by remember(series?.kinfolkId, series?.batchId) { mutableStateOf(emptySet<ScheduleOverride>()) }
    var problem by remember(series?.kinfolkId, series?.batchId, decline) { mutableStateOf<String?>(null) }
    val clock = LocalRequestNow.current
    val unset = nights.any { times[it._id].isNullOrBlank() }
    val zoneLoading = nights.isNotEmpty() && zoneRead is FirestoreResult.Loading
    fun send(overrides: Set<ScheduleOverride>) {
        if (series == null || nights.isEmpty()) {
            onConfirm(householdNote.trim(), null)
            return
        }
        val starts = series.startTimesMs(times, zone)
        problem = when {
            starts == null -> START_TIME_UNREADABLE
            starts.values.any { it < clock() } -> START_TIME_PASSED
            else -> null
        }
        onRefusalCleared()
        if (starts == null || problem != null) return
        granted = overrides
        onConfirm(householdNote.trim(), SeriesApproval(starts, overrides))
    }
    // #1870: who the visits go to, said before Book it.
    var assigneeRoster by remember(series?.batchId) { mutableStateOf<List<com.tribetails.auntieos.web.data.StaffMember>?>(null) }
    LaunchedEffect(series?.batchId, decline) {
        if (series != null && !decline && assigneeRoster == null && series.acceptAssigneeLine(null) == null) {
            assigneeRoster = loadStaff() ?: emptyList()
        }
    }
    AuntieDialog(
        visible = series != null,
        title = when {
            series == null -> ""
            decline -> series.declineConfirmTitle()
            else -> series.approveConfirmTitle()
        },
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GhostButton(label = "Never mind", onClick = onDismiss, enabled = !busy)
            if (passed != null && !busy) {
                PrimaryButton(label = "Decline it", onClick = onDeclineInstead, enabled = enabled)
            } else {
                PrimaryButton(
                    label = when {
                        busy -> "Working\u2026"
                        decline -> "Turn it down"
                        zoneLoading -> "Loading\u2026"
                        unset -> if (nights.size == 1) "Set the start time first" else "Set the start times first"
                        else -> "Book it"
                    },
                    onClick = { send(granted) },
                    enabled = enabled && !busy && !unset && !zoneLoading,
                )
            }
        },
    ) {
        if (series != null) {
            Text(series.subject(com.tribetails.auntieos.web.screens.LocalServiceCatalog.current), style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
            WarmOnOpen(setOf(com.tribetails.auntieos.web.data.WarmableCallable.ManageBookingSeries))
            if (passed != null && !busy) {
                CannotAcceptBanner(passed)
                return@AuntieDialog
            }
            Text(series.decisionLine(decline, zone), style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
            // #2919: who will be told and how, or that nobody will be, from the server.
            WhoWillBeTold(series.kinfolkId, seriesNoticeKey(decline), series.kinfolkName)
            if (!decline) {
                series.acceptAssigneeLine(assigneeRoster)?.let { line ->
                    Text(line, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                }
            }
            val catalog = com.tribetails.auntieos.web.screens.LocalServiceCatalog.current
            nights.forEach { night ->
                BottomBorderField(
                    value = times[night._id].orEmpty(),
                    onValueChange = {
                        times = times + (night._id to it)
                        granted = emptySet()
                        problem = null
                        onRefusalCleared()
                    },
                    label = "${series.nightName(night, catalog)}, start time (HH:MM)",
                    placeholder = "21:00",
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (nights.isNotEmpty() && zoneRead is FirestoreResult.Error) {
                AuntieBanner(tone = AuntieBannerTone.Warning, title = "Using $DEFAULT_BUSINESS_TIME_ZONE") {
                    Text(
                        "Your business time zone did not load, so these times are read in $DEFAULT_BUSINESS_TIME_ZONE. If your business is set to another zone, reload before approving.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                }
            }
            // #2030: the same two labels as the web's and Android's dialogs.
            MultilineField(
                value = householdNote,
                onValueChange = { householdNote = cutWhole(it, com.tribetails.auntieos.web.screens.notifications.HOUSEHOLD_NOTE_MAX) },
                label = if (decline) "Anything to add for the household (optional)" else "Note for the household (optional)",
                minLines = 3,
                modifier = Modifier.fillMaxWidth(),
            )
            (problem ?: refusal?.message)?.takeIf { !busy }?.let { why ->
                val retry = if (problem == null) refusal?.retry(granted) else null
                AuntieBanner(
                    tone = AuntieBannerTone.Error,
                    title = "Not done",
                    trailing = retry?.let { { GhostButton(label = "Approve anyway", onClick = { send(granted + it) }, enabled = enabled) } },
                ) { Text(why, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            }
        }
    }
}

/**
 * #2028: what the request queue says about the booking a notification opened
 * Bookings for. #2367: [LookUpBooking] (the queue loaded without it) used to end
 * on "That request is no longer waiting"; a booked request has visits, so the
 * household's visits are now looked up ([bookingLookupStage]).
 */
internal enum class FocusRequestOutcome { None, Waiting, Open, LookUpBooking }

/**
 * #2028: open the request's card once the live queue holds it; while the queue
 * is loading, wait; once it has loaded without it, look the booking up. A
 * failed queue paints its own error on the Visit requests panel, so nothing
 * more is done. Pure; unit-tested.
 */
internal fun focusRequestOutcome(
    focusKey: String?,
    incoming: FirestoreResult<*>,
    series: List<BookingSeries>,
): FocusRequestOutcome = when {
    focusKey.isNullOrBlank() -> FocusRequestOutcome.None
    incoming is FirestoreResult.Loading -> FocusRequestOutcome.Waiting
    incoming is FirestoreResult.Error -> FocusRequestOutcome.None
    focusKey in com.tribetails.auntieos.web.screens.notifications.pendingRequestKeys(series) -> FocusRequestOutcome.Open
    else -> FocusRequestOutcome.LookUpBooking
}

/** #2367: what a household's visits say about a booking that has left the request queue. */
internal sealed interface BookingLookupStage {
    /** The household read has not answered yet. */
    data object LookingUp : BookingLookupStage
    /** It was booked: these visits (session ids), earliest first, are highlighted. */
    data class Booked(val sessionIds: List<String>) : BookingLookupStage
    /** No visit of the household carries it: turned down, withdrawn or removed. */
    data object Gone : BookingLookupStage
    /** The household read failed, with its own words. */
    data class Failed(val message: String) : BookingLookupStage
}

/**
 * #2367: the booking's visits are the household's `kin_care_sessions` whose
 * `kinCareBatchId` is [batchId]. Both the household AND the request id must
 * match: a request id is only unique within a household. Pure; unit-tested.
 */
internal fun bookingLookupStage(
    kinfolkId: String,
    batchId: String,
    read: FirestoreResult<List<KinCareSession>>,
): BookingLookupStage = when (read) {
    FirestoreResult.Loading -> BookingLookupStage.LookingUp
    is FirestoreResult.Error -> BookingLookupStage.Failed(read.message)
    is FirestoreResult.Data -> {
        val household = kinfolkId.trim()
        val booking = batchId.trim()
        val ids = if (household.isEmpty() || booking.isEmpty()) emptyList()
        else read.value
            .filter { it.kinfolkId.trim() == household && it.kinCareBatchId?.trim() == booking }
            .sortedBy { it.startTime }
            .map { it._id }
            .distinct()
        if (ids.isEmpty()) BookingLookupStage.Gone else BookingLookupStage.Booked(ids)
    }
}

/** #2367: the cue while the household's visits are read. */
internal const val BOOKING_LOOKUP_LOADING = "Looking this booking up…"
internal const val BOOKING_FOUND_TITLE = "This booking"
internal const val BOOKING_GONE_TITLE = "This booking is no longer available"
internal const val BOOKING_GONE_BODY = "It was turned down, withdrawn or removed, so there is nothing to open."
internal const val BOOKING_LOOKUP_FAILED_TITLE = "Couldn't look this booking up"
/** #2367: said when a failed read brought no words of its own. */
internal const val BOOKING_LOOKUP_FAILED_FALLBACK = "The household's visits did not load."
/** #2367: the test tag on a visit card of the booking a notice opened. */
const val BOOKING_HIGHLIGHT_TAG = "booking-highlight"

/** #2367: the banner body under "This booking". */
internal fun bookingFoundBody(count: Int): String =
    if (count == 1) "Its visit is highlighted below." else "Its $count visits are highlighted below."

@Composable
private fun IncomingFact(label: String, value: String) {
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.padding(bottom = 10.dp)) {
        Text(label.uppercase(), style = AuntieTheme.typography.labelSmall, color = c.textDim)
        Text(value, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
    }
}

@Composable
private fun BookingCard(
    booking: KinCareSession,
    selecting: Boolean,
    onApprove: (() -> Unit)?,
    onReject: (() -> Unit)?,
    onCancel: (() -> Unit)?,
    onOpenDetail: () -> Unit,
    timeBlockLabel: String? = null,
    selected: Boolean = false,
    onToggleSelect: (() -> Unit)? = null,
    /** #1592: the KinCare catalog the service is named against. */
    serviceRates: Map<String, String> = emptyMap(),
    /** #2367: a visit of the booking a notice opened: outlined and labelled. */
    highlighted: Boolean = false,
    /** #2367: the first such visit is scrolled into view. */
    bringIntoView: Boolean = false,
) {
    val c    = AuntieTheme.colors
    val tone = bookingStatusTone(booking.status)
    val notePreview = booking.kinfolkNotes.ifBlank { booking.notes }
    val hasName = booking.kinfolkName.isNotBlank()
    val viewRequester = remember { androidx.compose.foundation.relocation.BringIntoViewRequester() }
    if (bringIntoView) {
        LaunchedEffect(booking._id) {
            androidx.compose.runtime.withFrameNanos { }
            viewRequester.bringIntoView()
        }
    }

    GlassSurface(
        cornerRadius = 18.dp,
        modifier = Modifier
            .fillMaxWidth()
            .then(
                if (highlighted) Modifier
                    .border(2.dp, c.accent, RoundedCornerShape(18.dp))
                    .testTag(BOOKING_HIGHLIGHT_TAG)
                    .semantics { stateDescription = BOOKING_FOUND_TITLE }
                else Modifier,
            )
            .then(if (bringIntoView) Modifier.bringIntoViewRequester(viewRequester) else Modifier),
    ) {
        // Single Column so the row body, status pill, and note flow vertically
        // instead of z-stacking inside the GlassSurface Box (the old overlap bug).
        // Tap the card body to open its detail (B2). Disabled in select-mode so the
        // checkbox owns the tap there. Child buttons (Approve/Reject/Cancel) consume
        // their own taps, so they never trigger onOpenDetail.
        Column(
            modifier = Modifier
                .then(if (!selecting) Modifier.clickable(onClick = onOpenDetail) else Modifier)
                .padding(14.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(13.dp)) {
                // Bulk multi-select checkbox (only in select-mode, only for cards
                // that support batch action).
                if (selecting && onToggleSelect != null) {
                    AuntieCheckbox(
                        checked = selected,
                        onCheckedChange = { onToggleSelect() },
                    )
                }
                // Left status accent bar (mockup acc-pending/scheduled/completed).
                Box(
                    Modifier
                        .width(4.dp)
                        .height(46.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(tone.color(c)),
                )
                AuntieAvatar(
                    initials     = initialsFor(booking.kinfolkName),
                    gradientSeed = booking.kinfolkName.ifBlank { booking._id },
                    size         = 44.dp,
                )
                Column(Modifier.weight(1f)) {
                    Text(
                        text  = if (hasName) booking.kinfolkName else "Unnamed Kinfolk",
                        style = if (hasName) AuntieTheme.typography.titleMedium
                                else AuntieTheme.typography.titleMedium.copy(fontStyle = FontStyle.Italic),
                        color = if (hasName) c.textPrimary else c.textFaint,
                    )
                    Text(
                        text  = "${bookingServiceName(booking.serviceType, serviceRates)} · ${bookingDateLabel(booking)}" +
                                (timeBlockLabel?.let { " · $it block" } ?: ""),
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                }
                // Per-card actions. Hidden while in select-mode (the card shows a
                // checkbox there and the bulk action bar drives the transition).
                if (!selecting) {
                    when {
                        onApprove != null && onReject != null -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            PrimaryButton(label = "Approve", onClick = onApprove)
                            GhostButton(label   = "Reject",  onClick = onReject)
                        }
                        onCancel != null -> GhostButton(label = "Cancel", onClick = onCancel)
                        else -> Unit
                    }
                }
            }

            Spacer(Modifier.height(9.dp))
            if (highlighted) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    AuntieStatusPill(label = bookingStatusLabel(booking.status), tone = tone, mono = true)
                    AuntieStatusPill(label = BOOKING_FOUND_TITLE, tone = AuntieStatusTone.Teal)
                }
            } else {
                AuntieStatusPill(label = bookingStatusLabel(booking.status), tone = tone, mono = true)
            }
            if (notePreview.isNotBlank()) {
                Spacer(Modifier.height(7.dp))
                Text(
                    text  = "Note: ${cutWhole(notePreview, 120)}",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
        }
    }
}

/**
 * Resolves a human date for a booking row. Legacy/imported kin_care_sessions have
 * an empty [startTime] (the visit date lives in completedAt / createdAt), so the
 * old `startTime.take(10)` produced "No date" on every history row. Fall back
 * through the timestamps that real docs actually carry.
 */
private fun bookingDateLabel(b: KinCareSession): String {
    val raw = b.startTime
        .ifBlank { b.completedAt }
        .ifBlank { b.departedAt }
        .ifBlank { b.createdAt }
    // #1828: "Nov 10, 2026" on the business's calendar. `take(10)` of a UTC
    // instant was the next day for a late evening visit.
    return com.tribetails.auntieos.web.ui.AdminTime.storedDay(raw, com.tribetails.auntieos.web.util.businessTimeZone())
        ?: com.tribetails.auntieos.web.ui.AdminTime.dayKeyLabel(raw.take(10)).ifBlank { "Date pending" }
}

/**
 * B9: order KinCare-type chips by parsed duration (ascending) instead of the
 * scrambled Business-Settings Map order. Pulls "<n> hr|min" out of the label;
 * hours convert to minutes; the largest match wins (e.g. "Half-Day 6Hrs" -> 360).
 * Unparseable labels (e.g. "Consultation") sort last, keeping their input order
 * (stable). Default ordering only — the operator can still curate it later.
 */
internal fun sortServiceTypesByDuration(types: List<String>): List<String> {
    val re = Regex("""(\d+)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)""", RegexOption.IGNORE_CASE)
    fun minutes(label: String): Int =
        re.findAll(label)
            .map { mr -> mr.groupValues[1].toInt().let { n -> if (mr.groupValues[2].startsWith("h", true)) n * 60 else n } }
            .maxOrNull() ?: Int.MAX_VALUE
    return types.sortedBy { minutes(it) }
}

@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, ExperimentalTime::class)
/** AO-25 booking repeat mode for the create form. */
enum class BookingRepeat { SINGLE, MULTI, WEEKLY }

private val WEEKDAY_LABELS = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")

/** Parse "HH:MM" to (hour, minute); defaults to 09:00 when blank/unparseable. */
private fun parseHourMinute(time: String): Pair<Int, Int> {
    val parts = time.trim().split(":")
    val h = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 9
    val m = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0
    return h to m
}

/**
 * Build the visit start times (epoch ms) for the chosen repeat mode, on the
 * business's clock in [zone] (#1150). Internal so a test can drive it.
 */
internal fun buildStartTimesMs(
    mode: BookingRepeat,
    startDateIso: String,
    extraDatesIso: List<String>,
    time: String,
    weekdays: Set<Int>,
    weeks: Int,
    zone: TimeZone,
): List<Long> {
    val (h, m) = parseHourMinute(time)
    val start = runCatchingCancellable { kotlinx.datetime.LocalDate.parse(startDateIso) }.getOrNull() ?: return emptyList()
    return when (mode) {
        BookingRepeat.SINGLE -> listOf(NewBookingMath.localMs(start, h, m, zone))
        BookingRepeat.MULTI -> {
            val all = (listOf(startDateIso) + extraDatesIso)
                .mapNotNull { runCatchingCancellable { kotlinx.datetime.LocalDate.parse(it) }.getOrNull() }
            NewBookingMath.visitMs(all.map { NewBookingMath.localMs(it, h, m, zone) })
        }
        BookingRepeat.WEEKLY -> NewBookingMath.expandWeekly(start, h, m, weekdays, weeks, zone)
    }
}

// #898: internal, not private, so a render test can drive it directly with
// JvmFirestoreFixtures rather than navigating there through BookingListScreen.
@Composable
internal fun BookingCreateScreen(
    vm: BookingViewModel,
    onBack: () -> Unit,
) {
    val c     = AuntieTheme.colors
    val scope = rememberReportingScope()
    val client = remember { FirestoreClient() }
    // #898: a failed read used to leave the kinfolk picker showing zero
    // households with nothing to explain why.
    val kinfolkRead = rememberLiveRead { client.kinfolkStream() }
    // KinCare types are sourced from Business Settings serviceRates (NOT hardcoded), per the
    // create-booking mockup. #1703: no fallback names, which priced nothing at invoice time.
    val settingsResult by remember { client.businessSettingsStream() }.collectAsState(initial = FirestoreResult.Loading)

    var kinfolkSearch   by remember { mutableStateOf("") }
    var selectedKinfolk by remember { mutableStateOf<Kinfolk?>(null) }
    var serviceType     by remember { mutableStateOf("") }
    var startDate       by remember { mutableStateOf("") }
    var startTime       by remember { mutableStateOf("") }
    var showDatePicker  by remember { mutableStateOf(false) }
    // #1150: MULTI/WEEKLY visit instants are built in the business's zone, and
    // "today" on the pickers is the business's today. SINGLE sends a bare
    // "dateTtime" string, which the server already reads in that zone.
    val businessZone = NewBookingMath.businessTimeZone((settingsResult as? FirestoreResult.Data)?.value?.timeZone)
    val today = remember(businessZone) { Clock.System.todayIn(businessZone) }
    var kinRoster by remember { mutableStateOf<com.tribetails.auntieos.web.data.KinRosterState>(com.tribetails.auntieos.web.data.KinRosterState.Idle) }
    var kinChoice by remember { mutableStateOf(com.tribetails.auntieos.web.data.KinChoice()) }
    androidx.compose.runtime.LaunchedEffect(selectedKinfolk?._id) {
        val id = selectedKinfolk?._id.orEmpty()
        // Another household's Kin are not this one's.
        kinChoice = com.tribetails.auntieos.web.data.KinChoice()
        kinRoster = if (id.isBlank()) com.tribetails.auntieos.web.data.KinRosterState.Idle
        else com.tribetails.auntieos.web.data.KinRosterState.Loading
        if (id.isNotBlank()) {
            kinRoster = when (val r = client.getHouseholdKinRoster(id)) {
                is WriteResult.Ok -> com.tribetails.auntieos.web.data.KinRosterState.Ready(r.value)
                is WriteResult.Err -> com.tribetails.auntieos.web.data.KinRosterState.Failed
            }
        }
    }
    var kinfolkAdditionalInfo by remember { mutableStateOf("") }
    var adminInternalNotes    by remember { mutableStateOf("") }
    var saving          by remember { mutableStateOf(false) }

    // AO-25: multi-date / recurring request. Since #1674 every mode routes Submit
    // to createMultiDateBookingRequest (the envelope model / Incoming-requests
    // queue), and since #1726 Save draft writes one draft per visit. startDate is visit 1 (MULTI)
    // or the recurrence start (WEEKLY); startTime is the shared time.
    var repeatMode         by remember { mutableStateOf(BookingRepeat.SINGLE) }
    var extraDates         by remember { mutableStateOf<List<String>>(emptyList()) }
    var showExtraDatePicker by remember { mutableStateOf(false) }
    var weekdays           by remember { mutableStateOf<Set<Int>>(emptySet()) }
    var weeks              by remember { mutableStateOf(4) }

    // Phase 14: BOOKING form_schemas (appliesTo == BOOKING) rendered at booking-create
    // time; answers persist into KinCareSession.formValues (one map, shared with the
    // SESSION render context). Mirrors the KIN precare flow.
    val bookingFormValues = remember { mutableStateMapOf<String, String>() }
    val schemaRepo = remember { CloudFormSchemaRepository() }
    var bookingSchemas by remember { mutableStateOf<List<FormSchema>>(emptyList()) }
    var schemaError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        when (val list = schemaRepo.listSchemas()) {
            is WriteResult.Err -> schemaError = list.message
            is WriteResult.Ok  -> {
                val loaded = mutableListOf<FormSchema>()
                for (id in appliesToSchemaIds(list.value, "BOOKING")) {
                    when (val s = schemaRepo.getSchema(id)) {
                        is WriteResult.Ok  -> loaded.add(s.value)
                        is WriteResult.Err -> schemaError = s.message
                    }
                }
                bookingSchemas = loaded
            }
        }
    }

    val allKinfolk: List<Kinfolk> = kinfolkRead.data
        ?.filter { it.status != "archived" }
        ?: emptyList()

    val filteredKinfolk = if (kinfolkSearch.isBlank()) emptyList()
    else allKinfolk.filter {
        it.displayName.lowercase().contains(kinfolkSearch.trim().lowercase())
    }.take(5)

    val serviceRates: Map<String, String> =
        (settingsResult as? FirestoreResult.Data)?.value?.serviceRates ?: emptyMap()
    val serviceOptions: List<String> = rateCardServiceTypes(serviceRates)
    // The first KinCare type is picked once the rates land, as the hardcoded first
    // one used to be; a pick the operator made is kept while it is still a key.
    LaunchedEffect(serviceOptions) {
        if (serviceType !in serviceOptions) serviceType = serviceOptions.firstOrNull().orEmpty()
    }
    val hasService = serviceType in serviceOptions

    ScreenScaffold {
        DenScreenHeading(
            kicker     = "Bookings · New booking",
            title      = "New booking",
            subtitle   = "Pick the Kinfolk, KinCare type, date and time.",
            trailing   = { GhostButton(label = "Back", onClick = onBack) },
        )
        Spacer(Modifier.height(20.dp))

        vm.errorMessage?.let { msg ->
            AuntieBanner(
                tone      = AuntieBannerTone.Error,
                title     = "Couldn't save",
                icon      = Lucide.Ban,
                onDismiss = { vm.clearError() },
            ) { Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            Spacer(Modifier.height(16.dp))
        }

        ReadStatusBanner(kinfolkRead, "Kinfolk")

        DenPanel(title = "Details") {
            // ── Kinfolk selector ───────────────────────────────────────────────
            AuntieFieldLabel(text = "Kinfolk")
            if (selectedKinfolk != null) {
                GlassSurface(cornerRadius = 12.dp, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            AuntieAvatar(
                                initials     = initialsFor(selectedKinfolk!!.displayName),
                                gradientSeed = selectedKinfolk!!.displayName,
                                size         = 42.dp,
                            )
                            Column(Modifier.weight(1f)) {
                                Text(selectedKinfolk!!.displayName, style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
                                if (selectedKinfolk!!.phoneNumber.isNotBlank()) {
                                    Text(selectedKinfolk!!.phoneNumber, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                }
                            }
                            GhostButton(label = "Change", onClick = { selectedKinfolk = null; kinfolkSearch = "" })
                        }
                    }
                }
            } else {
                BottomBorderField(
                    value         = kinfolkSearch,
                    onValueChange = { kinfolkSearch = it },
                    label         = "Search Kinfolk",
                    placeholder   = "Type a name to search...",
                    modifier      = Modifier.fillMaxWidth(),
                )
                if (filteredKinfolk.isNotEmpty()) {
                    Spacer(Modifier.height(4.dp))
                    GlassSurface(cornerRadius = 12.dp, modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(4.dp)) {
                            filteredKinfolk.forEach { kf ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .padding(8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(11.dp),
                                ) {
                                    AuntieAvatar(initials = initialsFor(kf.displayName), gradientSeed = kf.displayName, size = 36.dp)
                                    Column(Modifier.weight(1f)) {
                                        Text(kf.displayName, style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
                                        if (kf.phoneNumber.isNotBlank()) {
                                            Text(kf.phoneNumber, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                        }
                                    }
                                    GhostButton(label = "Select", onClick = { selectedKinfolk = kf; kinfolkSearch = "" })
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(7.dp))
                Text(
                    text  = "Type a name to search.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
            // #1822 (operator ruling 2026-11-12): every visit covers every Kin. The
            // form names the household's Kin from the server's roster; a tick box
            // per Kin only with the "Visits: choose Kin" flag on.
            if (selectedKinfolk != null) {
                Spacer(Modifier.height(14.dp))
                com.tribetails.auntieos.web.screens.schedule.KinCoveredField(
                    roster = kinRoster,
                    choice = kinChoice,
                    onToggle = { id -> kinChoice = kinChoice.toggle(id, kinRoster.kin) },
                )
            }
            Spacer(Modifier.height(20.dp))

            // ── KinCare type (from Business Settings serviceRates, NOT hardcoded) ──
            AuntieFieldLabel(text = "KinCare type", optionalNote = "Managed in Business Settings")
            when {
                settingsResult is FirestoreResult.Loading -> EmptyHint("Loading KinCare types...")
                settingsResult is FirestoreResult.Error ->
                    EmptyHint("Couldn't load KinCare types: ${(settingsResult as FirestoreResult.Error).message}", error = true)
                serviceOptions.isEmpty() -> EmptyHint(NO_KINCARE_TYPES_MESSAGE, error = true)
            }
            AuntieChipGroup(
                options           = serviceOptions,
                selected          = setOf(serviceType),
                onSelectionChange = { next -> next.firstOrNull()?.let { serviceType = it } },
                label             = { it },
                singleSelect      = true,
                // #1593: a rate shows only when it reads as dollars; blank says "No price set".
                monoSuffix        = { type -> serviceRates[type]?.let { com.tribetails.auntieos.web.data.SettingsChecks.priceLabel(type, it) } },
                modifier          = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(20.dp))

            // ── Date & time ─────────────────────────────────────────────────────
            // SUGGESTION (mockup): non-consecutive multi-date calendar + Time Block
            // chips + recurring options + optional specific-start-time with a
            // kinfolk-facing disclaimer. The repeat modes below expand to concrete
            // visits (buildStartTimesMs) for both Submit and Save draft.
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                // #1: calendar-style date picker (tap to open) instead of a typed field.
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "DATE",
                        style = AuntieTheme.typography.labelSmall,
                        color = AuntieTheme.colors.textDim,
                    )
                    Spacer(Modifier.height(6.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .border(AuntieTheme.dims.borderHairline, AuntieTheme.colors.border, RoundedCornerShape(8.dp))
                            .clickable { showDatePicker = true }
                            .padding(horizontal = 12.dp, vertical = 12.dp),
                    ) {
                        Text(
                            text  = startDate.ifBlank { "Pick a date" },
                            style = AuntieTheme.typography.bodyMedium,
                            color = if (startDate.isBlank()) AuntieTheme.colors.textDim else AuntieTheme.colors.textPrimary,
                        )
                    }
                }
                BottomBorderField(
                    value         = startTime,
                    onValueChange = { startTime = it },
                    label         = "Time (HH:MM)",
                    placeholder   = "09:00",
                    keyboardType  = KeyboardType.Number,
                    modifier      = Modifier.weight(1f),
                )
            }
            // Wasm-safe picker (B1): Material3 DatePickerDialog freezes the app on
            // wasm (invisible modal scrim eats all input). AuntieDatePickerDialog is
            // built over AuntieDialog's Popup and renders on every platform.
            AuntieDatePickerDialog(
                visible = showDatePicker,
                selectedDate = startDate.takeIf { it.isNotBlank() }
                    ?.let { runCatchingCancellable { kotlinx.datetime.LocalDate.parse(it) }.getOrNull() },
                today = today,
                onPick = { picked ->
                    startDate = picked.toString()
                    showDatePicker = false
                },
                onDismiss = { showDatePicker = false },
            )
            Spacer(Modifier.height(20.dp))

            // ── AO-25: repeat / multi-date (non-consecutive dates OR weekly) ─────
            AuntieFieldLabel(text = "Repeat", optionalNote = "Multiple dates or weekly")
            AuntieChipGroup(
                options = listOf("Single", "Multiple dates", "Weekly"),
                selected = setOf(
                    when (repeatMode) {
                        BookingRepeat.SINGLE -> "Single"
                        BookingRepeat.MULTI -> "Multiple dates"
                        BookingRepeat.WEEKLY -> "Weekly"
                    },
                ),
                onSelectionChange = { next ->
                    next.firstOrNull()?.let {
                        repeatMode = when (it) {
                            "Multiple dates" -> BookingRepeat.MULTI
                            "Weekly" -> BookingRepeat.WEEKLY
                            else -> BookingRepeat.SINGLE
                        }
                    }
                },
                label = { it },
                singleSelect = true,
                modifier = Modifier.fillMaxWidth(),
            )
            if (repeatMode == BookingRepeat.MULTI) {
                Spacer(Modifier.height(10.dp))
                if (extraDates.isNotEmpty()) {
                    Text(
                        "Also on: ${extraDates.joinToString(", ")}",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                    Spacer(Modifier.height(6.dp))
                }
                GhostButton(label = "Add another date", onClick = { showExtraDatePicker = true })
                AuntieDatePickerDialog(
                    visible = showExtraDatePicker,
                    selectedDate = null,
                    today = today,
                    onPick = { picked ->
                        val iso = picked.toString()
                        if (iso != startDate && iso !in extraDates) extraDates = extraDates + iso
                        showExtraDatePicker = false
                    },
                    onDismiss = { showExtraDatePicker = false },
                )
            }
            if (repeatMode == BookingRepeat.WEEKLY) {
                Spacer(Modifier.height(10.dp))
                AuntieChipGroup(
                    options = WEEKDAY_LABELS,
                    selected = weekdays.map { WEEKDAY_LABELS[it] }.toSet(),
                    onSelectionChange = { next ->
                        weekdays = next.mapNotNull { WEEKDAY_LABELS.indexOf(it).takeIf { i -> i >= 0 } }.toSet()
                    },
                    label = { it },
                    singleSelect = false,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                AuntieFieldLabel(text = "For how many weeks")
                AuntieChipGroup(
                    options = (1..12).map { it.toString() },
                    selected = setOf(weeks.toString()),
                    onSelectionChange = { next -> next.firstOrNull()?.toIntOrNull()?.let { weeks = it } },
                    label = { it },
                    singleSelect = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (repeatMode != BookingRepeat.SINGLE) {
                val previewCount = buildStartTimesMs(repeatMode, startDate, extraDates, startTime, weekdays, weeks, businessZone).size
                Spacer(Modifier.height(6.dp))
                Text(
                    if (previewCount > 0) "$previewCount visit(s) will be requested for approval." else "Pick date(s) to request.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
            Spacer(Modifier.height(20.dp))

            // ── Kinfolk-facing note (visible to kinfolk, editable until 3hr before) ──
            MultilineField(
                value         = kinfolkAdditionalInfo,
                onValueChange = { kinfolkAdditionalInfo = it },
                label         = "Additional Information for Auntie",
                // TODO(copy): kinfolk-facing placeholder; final wording author-owned.
                placeholder   = "What should Auntie know? Visible to kinfolk; editable until 3hr before visit.",
                minLines      = 3,
                modifier      = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(6.dp))
            Text("Kinfolk-facing.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            Spacer(Modifier.height(16.dp))

            // ── Admin-internal note (admin-only; hidden from kinfolk forever) ──
            AuntieFieldLabel(text = "Internal · staff only")
            MultilineField(
                value         = adminInternalNotes,
                onValueChange = { adminInternalNotes = it },
                label         = "Internal Notes (admin only)",
                placeholder   = "Hidden from kinfolk. Visible to staff on all KinCare sessions.",
                minLines      = 3,
                modifier      = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(6.dp))
            Text("Admin-internal note.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            Spacer(Modifier.height(24.dp))

            // ── Custom fields (admin-authored BOOKING form_schemas, Phase 14) ──────
            if (bookingSchemas.isNotEmpty() || schemaError != null) {
                AuntieFieldLabel(text = "Custom fields")
                when {
                    // Fail loud: surface a schema load failure, never swallow it.
                    schemaError != null -> AuntieBanner(
                        tone  = AuntieBannerTone.Error,
                        title = "Couldn't load the custom fields",
                        icon  = Lucide.Ban,
                    ) { Text(schemaError!!, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
                    else -> DynamicFormFields(
                        schemas = bookingSchemas,
                        values = bookingFormValues,
                        onValueChange = { k, v -> bookingFormValues[k] = v },
                    )
                }
                Spacer(Modifier.height(24.dp))
            }

            val hasKinfolk  = selectedKinfolk != null
            val hasDate     = startDate.isNotBlank()
            // AO-25: in MULTI/WEEKLY the request also needs at least one resolved visit
            // (e.g. Weekly with no weekday selected yields none).
            // #1674: every mode, one visit included, is a request with a booking
            // record, so it can be staffed and noted once approved. A blank time is
            // the field's own 09:00 placeholder, as it already was for several dates.
            val requestVisits = buildStartTimesMs(repeatMode, startDate, extraDates, startTime, weekdays, weeks, businessZone)
            val canSubmit   = hasKinfolk && hasService && hasDate && requestVisits.isNotEmpty() &&
                !kinChoice.noneChosen(kinRoster)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                GhostButton(label = "Cancel", onClick = onBack, modifier = Modifier.weight(1f))
                // #1726: one draft per visit the form names, every repeat mode, so
                // it needs the same visits Submit does; approving one writes its
                // booking record. The notes ride on the draft (see saveDraft).
                GhostButton(
                    label   = "Save draft",
                    enabled = canSubmit && !saving,
                    onClick = {
                        scope.launch {
                            saving = true
                            vm.saveDraft(
                                kinfolkId = selectedKinfolk!!._id,
                                kinfolkName = selectedKinfolk!!.displayName,
                                serviceType = serviceType,
                                visitStartsMs = requestVisits,
                                kinfolkNote = kinfolkAdditionalInfo,
                                staffNote = adminInternalNotes,
                                formValues = bookingFormValues.toMap(),
                                kinIds = kinChoice.kinIdsToSend(kinRoster),
                                kinNames = kinChoice.kinNamesToStore(kinRoster),
                            )
                            saving = false
                            if (vm.errorMessage == null) onBack()
                        }
                    },
                    modifier = Modifier.weight(1f),
                )
                PrimaryButton(
                    label   = if (repeatMode == BookingRepeat.SINGLE) "Submit request" else "Submit ${requestVisits.size} visit(s)",
                    enabled = canSubmit && !saving,
                    loading = saving,
                    onClick = {
                        scope.launch {
                            saving = true
                            vm.submitBookingRequest(
                                kinfolkId = selectedKinfolk!!._id,
                                serviceType = serviceType,
                                visitStartsMs = requestVisits,
                                repeat = repeatMode,
                                weekdays = weekdays,
                                kinfolkNote = kinfolkAdditionalInfo,
                                staffNote = adminInternalNotes,
                                kinIds = kinChoice.kinIdsToSend(kinRoster),
                            )
                            saving = false
                            if (vm.errorMessage == null) onBack()
                        }
                    },
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

/** Two-letter monogram for the avatar, derived from a kinfolk display name. */
private fun initialsFor(name: String): String {
    val parts = name.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
    return when {
        parts.isEmpty() -> "?"
        parts.size == 1 -> parts[0].take(2)
        else            -> "${parts.first().first()}${parts.last().first()}"
    }
}

/** #1578: the three in-visit statuses the field app writes. */
internal val IN_FLIGHT_STATUSES: Set<String> = setOf("ON_MY_WAY", "ARRIVED", "DEPARTED")
/**
 * #1578: a visit still on the books, scheduled or under way. The server
 * completes or cancels from all four (`bookingTransitions.ts`), so they share
 * the Scheduled section and its Cancel.
 */
internal fun isOnTheBooks(status: String): Boolean =
    status.trim().uppercase().let { it == "SCHEDULED" || it in IN_FLIGHT_STATUSES }
/**
 * The pill's words: the stored status, with ON_MY_WAY read as Auntie Time reads it.
 * #2268: through [visitStatusCode], so a one-L CANCELED visit reads CANCELLED.
 */
internal fun bookingStatusLabel(status: String): String =
    visitStatusCode(status).let { if (it == "ON_MY_WAY") "ON THE WAY" else it }
private fun bookingStatusTone(status: String): AuntieStatusTone = when (visitStatusCode(status)) {
    "DRAFT"     -> AuntieStatusTone.Orange
    "PENDING"   -> AuntieStatusTone.Warning
    "SCHEDULED" -> AuntieStatusTone.Teal
    // #1578: Auntie Time's in-visit hues.
    "ON_MY_WAY" -> AuntieStatusTone.Orange
    "ARRIVED"   -> AuntieStatusTone.Teal
    "DEPARTED"  -> AuntieStatusTone.Purple
    "COMPLETED" -> AuntieStatusTone.Purple
    "CANCELLED" -> AuntieStatusTone.Muted
    else        -> AuntieStatusTone.Neutral
}

/** Empty Loading flow for the unit-test path where no FirestoreClient is injected. */
private fun <T> emptyLoadingFlow(): kotlinx.coroutines.flow.Flow<FirestoreResult<T>> =
    kotlinx.coroutines.flow.flowOf(FirestoreResult.Loading)

/**
 * Thin adapter so [BookingScreen] can use the real [FirestoreClient] without
 * pulling all of [FirestoreClient]'s platform specifics into [AuntieDataSource].
 * The adapter is internal. Tests inject [FakeAuntieDataSource] directly via
 * [BookingScreenContent].
 */
private class FirestoreClientBookingDataSource(
    private val client: FirestoreClient,
) : com.tribetails.auntieos.web.data.AuntieDataSource {
    override fun invoicesStream() = client.invoicesStream()
    override fun kinfolkStream()  = client.kinfolkStream()
    override fun sessionsStream() = client.sessionsStream()
    // #2367: the household read a whole booking is looked up in.
    override fun sessionsForKinfolkStream(kinfolkId: String) = client.sessionsForKinfolkStream(kinfolkId)
    override fun paymentsStream() = client.paymentsStream()
    override suspend fun recordPayment(payment: com.tribetails.auntieos.web.data.Payment) = client.recordPayment(payment)

    override fun businessSettingsStream() = client.businessSettingsStream()
    override suspend fun saveBusinessSettings(settings: com.tribetails.auntieos.web.data.BusinessSettings) =
        client.saveBusinessSettings(settings)

    override suspend fun approveBooking(bookingId: String, visitId: String?) = client.approveBooking(bookingId, visitId)
    override suspend fun approveBookingOverriding(bookingId: String, visitId: String?, override: com.tribetails.auntieos.web.data.ScheduleOverride) =
        client.approveBooking(bookingId, visitId, override)
    override suspend fun rejectBooking(bookingId: String, visitId: String?)  = client.rejectBooking(bookingId, visitId)
    override suspend fun cancelBooking(bookingId: String, visitId: String?)  = client.cancelBooking(bookingId, visitId)
    override suspend fun cancelBookingNotice(bookingId: String, visitId: String?) = client.cancelBookingNotice(bookingId, visitId)
    override suspend fun createBooking(booking: KinCareSession): com.tribetails.auntieos.web.data.WriteResult<String> =
        client.createBookingRequest(booking)
    override fun incomingKinCaresStream() = client.incomingKinCaresStream()
    override suspend fun manageBookingSeries(action: String, kinfolkId: String, batchId: String, note: String?, approval: SeriesApproval?) =
        client.manageBookingSeries(action, kinfolkId, batchId, note, approval)

    override fun mediaStream(entityId: String, entityType: String) = client.mediaStream(entityId, entityType)
    override suspend fun uploadMedia(entityId: String, entityType: String, bytes: ByteArray, mimeType: String) =
        client.uploadMedia(entityId, entityType, bytes, mimeType)
    override suspend fun deleteMedia(mediaId: String, entityId: String) = client.deleteMedia(mediaId, entityId)

    override fun reportForSessionStream(sessionId: String) = client.reportForSessionStream(sessionId)
    override suspend fun saveReport(loaded: com.tribetails.auntieos.web.data.KinCareReport, edited: com.tribetails.auntieos.web.data.KinCareReport) = client.saveReport(loaded, edited)
    override suspend fun sendReport(report: com.tribetails.auntieos.web.data.KinCareReport, session: com.tribetails.auntieos.web.data.KinCareSession, trainsVoices: List<String>?) = client.sendReport(report, session, trainsVoices)
    override suspend fun previewHouseholdNotice(familyId: String, key: String, sessionId: String?) = client.previewHouseholdNotice(familyId, key, sessionId)
    override suspend fun logActivity(entry: com.tribetails.auntieos.web.data.ActivityLogEntry) = client.logActivity(entry)
    override fun trainingDocsStream() = client.trainingDocsStream()
    override fun bookingNotesStream(kinfolkId: String, bookingId: String) =
        client.bookingNotesStream(kinfolkId, bookingId, internal = false)
    override fun bookingInternalNotesStream(kinfolkId: String, bookingId: String) =
        client.bookingNotesStream(kinfolkId, bookingId, internal = true)
    override suspend fun addBookingNote(kinfolkId: String, bookingId: String, body: String) =
        client.addBookingNote(kinfolkId, bookingId, body, internal = false)
    override suspend fun addInternalBookingNote(kinfolkId: String, bookingId: String, body: String) =
        client.addBookingNote(kinfolkId, bookingId, body, internal = true)
    override fun kinTaleCommentsStream(taleId: String, kinfolkId: String) =
        client.kinTaleCommentsStream(taleId, kinfolkId)
    override suspend fun addKinTaleComment(taleId: String, kinfolkId: String, body: String, parentCommentId: String?, trainsVoices: List<String>?) =
        client.addKinTaleComment(taleId, kinfolkId, body, parentCommentId, trainsVoices)
}

/**
 * #1607: the bulk transitions worth offering for a selection, in the bar's
 * order: Approve and Reject for a request (DRAFT / PENDING), Cancel for a visit
 * on the books (SCHEDULED, or under way). The web's `bulkActionsFor`.
 */
internal fun bulkActionsForStatuses(statuses: Collection<String>): List<String> {
    val up = statuses.map { it.trim().uppercase() }
    val request = up.any { it == "DRAFT" || it == "PENDING" }
    val onTheBooks = up.any { it == "SCHEDULED" || it == "ON_MY_WAY" || it == "ARRIVED" || it == "DEPARTED" }
    return buildList {
        if (request) { add("APPROVE"); add("REJECT") }
        if (onTheBooks) add("CANCEL")
    }
}
