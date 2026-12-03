package com.tribetails.auntieos.web.screens.sessions

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import com.tribetails.auntieos.web.screens.cutWhole
import kotlinx.coroutines.flow.Flow
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.Ban
import com.composables.icons.lucide.CalendarClock
import com.composables.icons.lucide.CircleCheckBig
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Footprints
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPinned
import com.composables.icons.lucide.PawPrint
import com.composables.icons.lucide.Radio
import com.composables.icons.lucide.Send
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.Undo2
import com.tribetails.auntieos.web.data.AuditLog
import com.tribetails.auntieos.web.data.AuthClient
import com.tribetails.auntieos.web.data.Breadcrumb
import com.tribetails.auntieos.web.data.FirestoreAuntieDataSource
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.kinTaleOwed
import com.tribetails.auntieos.web.data.kinTaleSent
import com.tribetails.auntieos.web.data.GpsPoint
import com.tribetails.auntieos.web.data.GpsSummary
import com.tribetails.auntieos.web.data.GpsTracker
import com.tribetails.auntieos.web.data.Kin
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.visitStatusCode
import com.tribetails.auntieos.web.data.HouseholdVisitTime
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.data.createGpsTracker
import com.tribetails.auntieos.web.screens.KinAvatar
import com.tribetails.auntieos.web.screens.kinAvatarsForSession
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.util.nowIso
import com.tribetails.auntieos.web.screens.booking.NewBookingMath
import com.tribetails.auntieos.web.screens.bookingServiceName
import com.tribetails.auntieos.web.screens.schedule.businessDateTimeOf
import com.tribetails.auntieos.web.screens.schedule.scheduleClockOf
import com.tribetails.auntieos.web.ui.components.AuntieDatePickerDialog
import kotlin.time.Clock
import kotlin.time.ExperimentalTime
import kotlinx.datetime.TimeZone
import com.tribetails.auntieos.web.util.openInMaps
import com.tribetails.auntieos.web.ui.components.AuntieAvatarStack
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieEmptyState
import com.tribetails.auntieos.web.ui.components.AuntieIconTile
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.AvatarSpec
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.GlassSurface
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.ShimmerCard
import com.tribetails.auntieos.web.ui.components.StatCard
import com.tribetails.auntieos.web.ui.components.StatusToast
import com.tribetails.auntieos.web.ui.components.ToastKind
import com.tribetails.auntieos.web.ui.components.color
import kotlinx.coroutines.launch
import com.tribetails.auntieos.web.ui.components.AuntieDialog
import com.tribetails.auntieos.web.ui.shell.navKicker
import com.tribetails.auntieos.web.ui.shell.Destination

// ---- Sub-routes inside Auntie Time (drill into operational detail) ----

private sealed interface AuntieTimeRoute {
    data object List                          : AuntieTimeRoute
    data class Detail(val kinCareId: String)  : AuntieTimeRoute
    data class Compose(val kinCareId: String) : AuntieTimeRoute
    /** #1799: the visit's sent KinTale, read-only (KinTaleReportScreen), not a new draft. */
    data class Report(val kinCareId: String)  : AuntieTimeRoute
}

@Composable
fun KinCareSessionsScreen(
    /** #1199: a visit to open straight away, from an invoice's bound line. */
    initialKinCareId: String? = null,
    /** #2863: an Auntie's sign-in; her KinTale composer offers no Ask Auntie. */
    isAuntie: Boolean = false,
) {
    var route by remember(initialKinCareId) {
        mutableStateOf<AuntieTimeRoute>(initialKinCareId?.let { AuntieTimeRoute.Detail(it) } ?: AuntieTimeRoute.List)
    }
    when (val r = route) {
        AuntieTimeRoute.List      -> AuntieTimeListScreen(
            onOpenDetail   = { route = AuntieTimeRoute.Detail(it) },
            onWriteKinTale = { route = AuntieTimeRoute.Compose(it) },
            onViewKinTale  = { route = AuntieTimeRoute.Report(it) },
        )
        is AuntieTimeRoute.Detail -> KinCareDetailScreen(
            kinCareId = r.kinCareId,
            onBack    = { route = AuntieTimeRoute.List },
        )
        is AuntieTimeRoute.Compose -> com.tribetails.auntieos.web.screens.kintales.KinTaleComposeScreen(
            sessionId = r.kinCareId,
            onClose   = { route = AuntieTimeRoute.List },
            isAuntie  = isAuntie,
        )
        is AuntieTimeRoute.Report -> {
            val dataSource = remember { FirestoreAuntieDataSource(FirestoreClient()) }
            com.tribetails.auntieos.web.screens.kintales.KinTaleReportScreen(
                sessionId  = r.kinCareId,
                dataSource = dataSource,
                onBack     = { route = AuntieTimeRoute.List },
            )
        }
    }
}

/**
 * The board's groups, in the order they are drawn.
 *
 * #2123: "KinTales to send" holds every completed visit the Auntie still owes a
 * KinTale ([kinTaleOwed], the server's stamp, no settings read), however old, until it
 * is sent. It sits right after Active: it is her work, not history.
 */
internal enum class AuntieTimePhase(val label: String, val tone: AuntieStatusTone) {
    Active        ("Active",           AuntieStatusTone.Teal),
    KinTalesToSend("KinTales to send", AuntieStatusTone.Teal),
    Overdue       ("Overdue",          AuntieStatusTone.Warning),
    Upcoming      ("Upcoming",         AuntieStatusTone.Orange),
    CompletedToday("Recent",           AuntieStatusTone.Muted),
}

@OptIn(ExperimentalTime::class)
@Composable
internal fun AuntieTimeListScreen(
    onOpenDetail: (String) -> Unit,
    onWriteKinTale: (String) -> Unit,
    onViewKinTale: (String) -> Unit,
) {
    val client = remember { FirestoreClient() }
    val auth   = remember { AuthClient() }
    val authUser by auth.authStateStream().collectAsState(initial = null)
    val state    by remember { client.sessionsStream() }.collectAsState(initial = FirestoreResult.Loading)
    // #2257: the visits with a saved KinTale draft, for the card's button.
    val draftReports by remember { client.reportsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val draftVisits = (draftReports as? FirestoreResult.Data)?.value?.let(::visitsWithSavedDraft).orEmpty()
    val kinfolks by remember { client.kinfolkStream() }.collectAsState(initial = FirestoreResult.Loading)
    // Multi-pet avatars: a single screen-level kin subscription, joined per session
    // by kinId/kinIds via the pure kinAvatarsForSession helper (no N+1 listeners).
    val allKinState by remember { client.allKinStream() }.collectAsState(initial = FirestoreResult.Loading)
    // #2538: keyed by each Kin's card id too, so a visit stored under it still shows
    // its Kin, only where the household's cards confirm it. Cards are read only for
    // households whose visits store an id no record has.
    val sessionCardHouseholds = remember(allKinState, state) {
        val known = (allKinState as? FirestoreResult.Data)?.value?.map { it._id }?.toSet()
        val visits = (state as? FirestoreResult.Data)?.value
        if (known == null || visits == null) emptyList()
        else com.tribetails.auntieos.web.data.householdsWithUnknownIds(visits.map { it.kinfolkId to it.kinIds }, known)
    }
    val sessionCardLinks = com.tribetails.auntieos.web.data.rememberCardLinks(client, sessionCardHouseholds)
    val kinById = remember(allKinState, sessionCardLinks) {
        com.tribetails.auntieos.web.data.kinByEitherId((allKinState as? FirestoreResult.Data)?.value.orEmpty(), sessionCardLinks)
    }
    // §A.8: Business-Settings time blocks drive the "Evening block" descriptor on cards.
    val settingsState by remember { client.businessSettingsStream() }.collectAsState(initial = FirestoreResult.Loading)
    // #2036: "today", and every day a visit is filed under, is the BUSINESS's
    // calendar day (`business_settings.timeZone`), never the UTC date.
    val storedZone = (settingsState as? FirestoreResult.Data)?.value?.timeZone
    val clock = remember(storedZone) { scheduleClockOf(storedZone, Clock.System.now()) }
    val zone = clock.zone
    // #2036: the Archive. Older visits had no list on the console. A null range
    // means the operator has not set a box and the opening range stands.
    var archiveOpen by remember { mutableStateOf(false) }
    var pickedRange by remember { mutableStateOf<ArchiveRange?>(null) }
    var pickingFrom by remember { mutableStateOf(false) }
    var pickingTo by remember { mutableStateOf(false) }
    val archiveRange = pickedRange ?: archiveDefaultRange(clock.today)
    // #1608: "Verify arrival and departure", read raw (absent is off, as on the
    // server). Null until read, or when the read fails: then the server decides.
    val arrivalRule by produceState<Boolean?>(initialValue = null) {
        value = (client.arrivalRuleRequired() as? WriteResult.Ok)?.value
    }
    // #1863 / #2034: the block the household sees for the visit, by the shared
    // rule on the business clock: none in Exact times mode, the nearest block
    // in Time Blocks mode.
    val householdTime = remember(settingsState) {
        (settingsState as? FirestoreResult.Data)?.value?.let { HouseholdVisitTime.settingsOf(it) to it.serviceRates }
    }
    val timeBlockLabelFor: (KinCareSession) -> String? = { s ->
        householdTime?.let { (settings, rates) ->
            HouseholdVisitTime.cardBlockLabel(s.startTime, bookingServiceName(s.serviceType, rates), settings, zone)
        }
    }

    var toast        by remember { mutableStateOf("") }
    var toastVisible by remember { mutableStateOf(false) }
    var toastKind    by remember { mutableStateOf(ToastKind.Info) }

    fun showToast(msg: String, kind: ToastKind = ToastKind.Info) {
        toast = msg; toastKind = kind; toastVisible = true
    }

    val scope = rememberReportingScope()

    // ---- Per-session GPS trackers (one watchPosition per ARRIVED session) ----
    val trackers = remember { mutableStateMapOf<String, GpsTracker>() }
    DisposableEffect(Unit) {
        onDispose { trackers.values.forEach { it.stop() }; trackers.clear() }
    }

    fun startGpsFor(sessionId: String) {
        if (sessionId.isBlank() || trackers.containsKey(sessionId)) return
        val tracker = createGpsTracker(client)
        trackers[sessionId] = tracker
        tracker.start(
            sessionId = sessionId,
            onPing    = { /* live polyline UI subscribes via breadcrumbsStream */ },
            onError   = { msg ->
                showToast("GPS: $msg", ToastKind.Error)
            },
        )
        AuditLog.fire(
            scope            = scope,
            client           = client,
            actorId          = authUser?.uid.orEmpty(),
            actionType       = "GPS_START",
            description      = "Session GPS started",
            targetId         = sessionId,
            targetCollection = "kin_care_sessions",
        )
    }

    fun stopGpsFor(sessionId: String) {
        val tracker = trackers.remove(sessionId) ?: return
        tracker.stop()
        AuditLog.fire(
            scope            = scope,
            client           = client,
            actorId          = authUser?.uid.orEmpty(),
            actionType       = "GPS_STOP",
            description      = "Session GPS stopped",
            targetId         = sessionId,
            targetCollection = "kin_care_sessions",
        )
        // Bake the final route + summary onto the parent session doc so MyTribe +
        // the future Departed-email flow can render replay without re-reading the
        // breadcrumb subcollection. Fail-loud surfaces via toast; absence is OK
        // because GPS is best-effort, not journal-blocking.
        scope.launch {
            when (val r = client.getBreadcrumbs(sessionId)) {
                is WriteResult.Err -> showToast("GPS summary skipped: ${r.message}", ToastKind.Error)
                is WriteResult.Ok  -> {
                    val crumbs = r.value
                    val summary = buildGpsSummary(crumbs)
                    when (val w = client.saveSessionGpsSummary(sessionId, summary)) {
                        is WriteResult.Err -> showToast("Could not save GPS summary: ${w.message}", ToastKind.Error)
                        is WriteResult.Ok  -> Unit
                    }
                }
            }
        }
    }

    /** Lookup helper for resolving the kinfolk record by id (service address + photo). */
    val kinfolkById: (String) -> Kinfolk? = remember(kinfolks) {
        val byId = (kinfolks as? FirestoreResult.Data)?.value?.associateBy { it._id } ?: emptyMap()
        ({ id -> byId[id] })
    }

    // #2283: Cancel on a card asks the server who the household will be told by.
    val cancelPreview: suspend (KinCareSession) -> com.tribetails.auntieos.web.screens.HouseholdNoticePreview = remember(client) {
        { visit ->
            val answer = client.previewHouseholdNotice(visit.kinfolkId, com.tribetails.auntieos.web.screens.HouseholdNoticeKeys.CANCEL, visit._id)
            (answer as? WriteResult.Ok)?.value ?: com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Unknown
        }
    }
    CompositionLocalProvider(
        LocalAuntieTimeZone provides zone,
        LocalKinTaleDraftVisits provides draftVisits,
        LocalCancelNoticePreview provides cancelPreview,
    ) {
    ScreenScaffold {
        // Den editorial header: mono kicker + Fraunces title + sub, mirrors the
        // Auntie Time mockup (.head .kick / .head h2 / .head .sub).
        // This screen OWNS the "today's route / active visits / upcoming care windows"
        // framing (spec 13 item 1 / spec 14): the route map (§A.10) renders below on the
        // in-flight card, and Active/Upcoming/Recent phases cover active + upcoming. The
        // mislabeled Schedule subtitle was removed; that content lives here, not nowhere.
        // TODO(auntie copy): any subtitle rewording to surface "route" is author-owned.
        DenScreenHeading(
            kicker     = navKicker(Destination.Sessions),
            title      = "Auntie",
            accentTail = "Time.",
            subtitle   = if (archiveOpen) {
                "Older history, by day. Pick a range; the year shows on any day outside this one."
            } else {
                "Day-of view. Clock in, clock out, every KinCare in flight."
            },
            // Same words as the web board's heading link.
            trailing   = {
                GhostButton(
                    label   = if (archiveOpen) "Back to Auntie Time" else "Archive",
                    onClick = { archiveOpen = !archiveOpen },
                )
            },
        )
        Spacer(Modifier.height(20.dp))
        if (archiveOpen) {
            // The Archive's FROM and TO boxes, labelled as on web. Both days are
            // in the list whole, on the business's calendar.
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("FROM", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.textDim)
                GhostButton(label = archiveBoxLabel(archiveRange.from), onClick = { pickingFrom = true })
                Text("TO", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.textDim)
                GhostButton(label = archiveBoxLabel(archiveRange.to), onClick = { pickingTo = true })
            }
            Spacer(Modifier.height(20.dp))
            AuntieDatePickerDialog(
                visible      = pickingFrom,
                selectedDate = archiveRange.from,
                today        = clock.today,
                onPick       = { pickedRange = archiveRange.withFrom(it); pickingFrom = false },
                onDismiss    = { pickingFrom = false },
            )
            AuntieDatePickerDialog(
                visible      = pickingTo,
                selectedDate = archiveRange.to,
                today        = clock.today,
                onPick       = { pickedRange = archiveRange.withTo(it); pickingTo = false },
                onDismiss    = { pickingTo = false },
            )
        }

        // Transient write-feedback toast (clock-in/out, GPS). Stream-load errors do
        // NOT use this path: per the fail-loud policy a load failure shows a
        // persistent banner below, never a dismissible toast that can flash away
        // and leave the screen looking simply empty.
        StatusToast(
            visible   = toastVisible,
            message   = toast,
            kind      = toastKind,
            onDismiss = { toastVisible = false },
        )

        when (val s = state) {
            FirestoreResult.Loading ->
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    repeat(4) { ShimmerCard(height = 110.dp) }
                }

            // FAIL-LOUD FIX (audit auntie-time): a kin_care_sessions listen error
            // previously rendered as an auto-dismissing StatusToast, so a permission
            // denial flashed once then left a blank page indistinguishable from
            // "no work today". It now stays on screen as a persistent error banner.
            is FirestoreResult.Error ->
                AuntieBanner(
                    tone  = AuntieBannerTone.Error,
                    title = "Could not load your KinCares",
                    icon  = Lucide.TriangleAlert,
                ) {
                    Text(
                        text  = s.message,
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.textDim,
                    )
                }

            is FirestoreResult.Data -> {
                val today = clock.today.toString()
                // Only show sessions that are relevant for a day-of operational view:
                //   Active:   always (any date, currently in flight)
                //   Overdue:  SCHEDULED more than a day past its slot, back 30 days (#702, #1590)
                //   Upcoming: yesterday through the next 14 days (hides stale migration noise)
                //   Recent:   completed/cancelled today or yesterday only
                // NOTE (audit): DRAFT/PENDING bookings are intentionally excluded;
                // a booking surfaces here only once it is approved to SCHEDULED.
                //   KinTales to send (#2123): a completed visit whose KinTale is owed, any date
                val grouped = auntieTimeBoard(s.value, today, zone)

                // One writer for both lists, so an Archive card does exactly what
                // the same card does on the board.
                val writeFn: (String, KinCareWrite, String) -> Unit = { id, write, successMsg ->
                    // #2357: the visit as it read BEFORE the write. An undo clears
                    // `arrivedAt`, and that stamp names the server's record of it.
                    val before = s.value.firstOrNull { it._id == id }
                    scope.launch {
                        // #1617: the two terminal actions go through
                        // transitionBookingStatus; the rules refuse a
                        // client write of COMPLETED or CANCELLED.
                        // #2283: a cancel answers with what the household was told.
                        var cancelNotice: com.tribetails.auntieos.web.screens.HouseholdNotice? = null
                        val r = when (write) {
                            is KinCareWrite.Patch -> client.patchKinCare(id, write.fields)
                            is KinCareWrite.Transition -> when (write.action) {
                                "COMPLETE" -> client.completeKinCare(id, write.completedAt.orEmpty())
                                else       -> when (val c = client.cancelBookingNotice(id)) {
                                    is WriteResult.Ok -> { cancelNotice = c.value; WriteResult.Ok(Unit) }
                                    is WriteResult.Err -> c
                                }
                            }
                        }
                        when (r) {
                            is WriteResult.Ok  -> {
                                when (gpsEffectAfter(write)) {
                                    GpsEffect.Start -> startGpsFor(id)
                                    GpsEffect.Stop  -> stopGpsFor(id)
                                    GpsEffect.None  -> Unit
                                }
                                // #1840: the toast says what the household was told,
                                // or why not. #2037: the server tells them from the
                                // saved step; this reads the server's record of it,
                                // and says it is checking while it waits.
                                val session = s.value.firstOrNull { it._id == id }
                                val notice = (write as? KinCareWrite.Patch)?.let { visitNoticeEventOf(it.fields) }
                                val checking = if (session != null && notice != null) visitNoticeCheckingSentence(session) else ""
                                // #2038, #2357: an undo is quiet. The server takes the
                                // arrival's notice off the household's notifications
                                // list from this write and records what came off. The
                                // toast says it is checking, then says a notice came
                                // off only when that record names one.
                                val undone = before != null && write is KinCareWrite.Patch && isUndoArrivalPatch(write.fields)
                                val toldLine = com.tribetails.auntieos.web.screens.householdNoticeResultLine(cancelNotice, before?.kinfolkName.orEmpty())
                                showToast(
                                    when {
                                        undone -> UNDO_ARRIVAL_CHECKING
                                        toldLine.isNotEmpty() -> com.tribetails.auntieos.web.screens.withHouseholdLine(successMsg, toldLine)
                                        checking.isBlank() -> successMsg
                                        else -> "$successMsg $checking"
                                    },
                                    ToastKind.Success,
                                )
                                if (undone && before != null) {
                                    val off = awaitUndoneArrivalNotices(
                                        sessionId = id,
                                        arrivedAtIso = before.arrivedAt,
                                        waitMs = com.tribetails.auntieos.web.data.VISIT_NOTICE_WAIT_MS,
                                    ) { com.tribetails.auntieos.web.data.platformVisitStepNoticeDoc(it) }
                                    showToast(
                                        undoArrivalDoneSentence(off, before.status.trim().uppercase() == "DEPARTED"),
                                        ToastKind.Success,
                                    )
                                }
                                if (session != null && notice != null) {
                                    val said = visitNoticeOutcomeSentence(
                                        clockNoticeOutcome(session, notice) { event, atMs ->
                                            client.visitClockNoticeRecord(session, event, atMs)
                                        },
                                        visitNoticeHousehold(session),
                                    )
                                    if (said.isNotBlank()) showToast("$successMsg $said", ToastKind.Info)
                                }
                            }
                            is WriteResult.Err -> showToast("Couldn't update: ${r.message}", ToastKind.Error)
                        }
                    }
                }
                if (archiveOpen) {
                    val archive = remember(s.value, archiveRange, zone) { archiveDays(s.value, archiveRange, zone) }
                    if (archive.isEmpty()) {
                        Text(
                            text  = "No KinCares in this range.",
                            style = AuntieTheme.typography.bodySmall,
                            color = AuntieTheme.colors.textDim,
                        )
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                        archive.forEach { day ->
                            PhaseGroup(
                                title    = archiveDayLabel(day.day, clock.today),
                                count    = null,
                                tone     = AuntieStatusTone.Muted,
                                sessions = day.sessions,
                                kinfolkById = kinfolkById,
                                kinById = kinById,
                                arrivalRule = arrivalRule,
                                onRefused = { msg -> showToast("Couldn't complete: $msg", ToastKind.Error) },
                                breadcrumbsFor = { client.breadcrumbsStream(it) },
                                lastPingFor = { client.lastBreadcrumbStream(it) },
                                timeBlockLabelFor = timeBlockLabelFor,
                                onOpenDetail = onOpenDetail,
                                onWriteKinTale = onWriteKinTale,
                                onViewKinTale = onViewKinTale,
                                onWrite = writeFn,
                            )
                        }
                    }
                } else if (grouped.isEmpty()) {
                    EmptyState()
                } else {
                    // Real stat row, computed from the same stream (no extra fetch):
                    // in-flight count, today's scheduled run, and today's wraps.
                    val activeCount   = grouped[AuntieTimePhase.Active].orEmpty().size
                    val upcomingToday = grouped[AuntieTimePhase.Upcoming].orEmpty().count { businessDayOf(it.startTime, zone) == today }
                    // #2123: a visit wrapped today whose KinTale is owed is filed
                    // under KinTales to send, and it still wrapped today.
                    val recentDone    = (grouped[AuntieTimePhase.CompletedToday].orEmpty() +
                        grouped[AuntieTimePhase.KinTalesToSend].orEmpty())
                        .count { it.status.uppercase() == "COMPLETED" && businessDayOf(it.completedAt, zone) == today }

                    StatRow(activeCount = activeCount, upcomingToday = upcomingToday, recentDone = recentDone)
                    Spacer(Modifier.height(20.dp))

                    // §A.8: time-block labels are WIRED. Multi-pet avatars are now WIRED
                    // too (per-session kin join via kinAvatarsForSession). Surface a
                    // loud error only if the kin stream itself failed.
                    (allKinState as? FirestoreResult.Error)?.let { err ->
                        AuntieBanner(
                            tone  = AuntieBannerTone.Error,
                            title = "Couldn't load pet avatars",
                        ) {
                            Text(err.message, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                        }
                        Spacer(Modifier.height(16.dp))
                    }

                    // #2041: Overdue sits between Active and Upcoming (#702), and a long
                    // run of stale visits buried today's next one; it folds to its count.
                    var overdueOpen by remember { mutableStateOf(true) }
                    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                        AuntieTimePhase.entries.forEach { phase ->
                            val items = grouped[phase].orEmpty()
                            if (items.isNotEmpty()) {
                                PhaseGroup(
                                    title   = phase.label,
                                    count   = items.size,
                                    tone    = phase.tone,
                                    sessions = items,
                                    fold    = phaseFold(phase == AuntieTimePhase.Overdue, items.size, overdueOpen),
                                    onToggleFold = { overdueOpen = !overdueOpen },
                                    kinfolkById = kinfolkById,
                                    kinById = kinById,
                                    arrivalRule = arrivalRule,
                                    onRefused = { msg -> showToast("Couldn't complete: $msg", ToastKind.Error) },
                                    breadcrumbsFor = { client.breadcrumbsStream(it) },
                                    lastPingFor = { client.lastBreadcrumbStream(it) },
                                    timeBlockLabelFor = timeBlockLabelFor,
                                    onOpenDetail = onOpenDetail,
                                    onWriteKinTale = onWriteKinTale,
                                    onViewKinTale = onViewKinTale,
                                    onWrite = writeFn,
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

// ---------- Stat row (Den StatCards, computed from the live stream) ----------

@Composable
private fun StatRow(activeCount: Int, upcomingToday: Int, recentDone: Int) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        StatCard(
            label   = "In flight",
            value   = activeCount.toString(),
            trend   = "on the way, arrived, departed",
            tone    = AuntieStatusTone.Teal,
            feature = true,
            modifier = Modifier.weight(1f),
        )
        StatCard(
            label   = "Up next today",
            value   = upcomingToday.toString(),
            trend   = "scheduled for today",
            tone    = AuntieStatusTone.Orange,
            modifier = Modifier.weight(1f),
        )
        StatCard(
            label   = "Wrapped today",
            value   = recentDone.toString(),
            trend   = "completed KinCares",
            tone    = AuntieStatusTone.Success,
            modifier = Modifier.weight(1f),
        )
    }
}

/**
 * #2041: the Overdue panel (between Active and Upcoming, the #702 ruling)
 * folds to its heading and count, so a long run of stale visits no longer
 * buries today's next one. Only a panel that holds cards offers the fold.
 */
internal data class PhaseFold(val toggleLabel: String?, val cardsShown: Boolean) {
    companion object {
        val NONE = PhaseFold(toggleLabel = null, cardsShown = true)
    }
}

internal fun phaseFold(isOverdue: Boolean, count: Int, open: Boolean): PhaseFold =
    if (!isOverdue || count == 0) PhaseFold.NONE else PhaseFold(if (open) "Hide" else "Show", cardsShown = open)

@Composable
private fun PhaseGroup(
    /** The panel's title: a phase name on the board, a day in the Archive. */
    title: String,
    /** The count pill, or null for a panel with no pill. */
    count: Int?,
    tone: AuntieStatusTone,
    sessions: List<KinCareSession>,
    /** #2041: whether the panel offers Hide / Show, and whether its cards are drawn. */
    fold: PhaseFold = PhaseFold.NONE,
    onToggleFold: () -> Unit = {},
    kinfolkById: (String) -> Kinfolk?,
    kinById: Map<String, Kin>,
    arrivalRule: Boolean?,
    onRefused: (String) -> Unit,
    breadcrumbsFor: (String) -> Flow<FirestoreResult<List<Breadcrumb>>>,
    /** #2386: the visit's newest breadcrumb (0 or 1), for the Arrived card's GPS line. */
    lastPingFor: (String) -> Flow<FirestoreResult<List<Breadcrumb>>>,
    timeBlockLabelFor: (KinCareSession) -> String?,
    onOpenDetail: (String) -> Unit,
    onWriteKinTale: (String) -> Unit,
    onViewKinTale: (String) -> Unit,
    onWrite: (id: String, write: KinCareWrite, successMsg: String) -> Unit,
) {
    // Each phase is a Den glass panel; the count rides in the panel trailing slot
    // as a toned status pill (replaces the bespoke mockup .phlab chip).
    DenPanel(
        title    = title,
        modifier = Modifier.fillMaxWidth(),
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (count != null) {
                    AuntieStatusPill(
                        label = count.toString(),
                        tone  = tone,
                        mono  = true,
                    )
                }
                fold.toggleLabel?.let { toggle -> GhostButton(label = toggle, onClick = onToggleFold) }
            }
        },
    ) {
        if (fold.cardsShown) Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            sessions.forEach { session ->
                val kinfolk = kinfolkById(session.kinfolkId)
                KinCareCard(
                    session     = session,
                    address     = kinfolk?.serviceAddress.orEmpty(),
                    photoUrl    = kinfolk?.profilePictureUrl.orEmpty(),
                    kinAvatars  = kinAvatarsForSession(session, kinById),
                    arrivalRule = arrivalRule,
                    onRefused   = onRefused,
                    breadcrumbsFor = breadcrumbsFor,
                    lastPingFor = lastPingFor,
                    timeBlockLabel = timeBlockLabelFor(session),
                    onOpenDetail = { onOpenDetail(session._id) },
                    onWriteKinTale = { onWriteKinTale(session._id) },
                    onViewKinTale = { onViewKinTale(session._id) },
                    onWrite     = onWrite,
                )
            }
        }
    }
}

@OptIn(ExperimentalTime::class)
@Composable
private fun KinCareCard(
    session: KinCareSession,
    address: String,
    photoUrl: String,
    kinAvatars: List<KinAvatar>,
    arrivalRule: Boolean?,
    onRefused: (String) -> Unit,
    breadcrumbsFor: (String) -> Flow<FirestoreResult<List<Breadcrumb>>>,
    /** #2386: the visit's newest breadcrumb (0 or 1), for the Arrived card's GPS line. */
    lastPingFor: (String) -> Flow<FirestoreResult<List<Breadcrumb>>>,
    timeBlockLabel: String?,
    onOpenDetail: () -> Unit,
    onWriteKinTale: () -> Unit,
    onViewKinTale: () -> Unit,
    onWrite: (id: String, write: KinCareWrite, successMsg: String) -> Unit,
) {
    val c = AuntieTheme.colors
    val tone = statusTone(session.status)
    val accent = tone.color(c)
    val isArrived = session.status.equals("ARRIVED", ignoreCase = true)
    val isInFlight = session.status.uppercase() in setOf("ARRIVED", "DEPARTED")

    GlassSurface(cornerRadius = 16.dp, modifier = Modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                // Live ARRIVED cards lift to a soft teal radial wash (mockup .card.live).
                .then(
                    if (isArrived) Modifier.background(
                        Brush.radialGradient(
                            colors = listOf(c.accent.copy(alpha = 0.10f), Color.Transparent),
                        ),
                    ) else Modifier
                )
                .padding(15.dp),
            verticalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            // ---- Header: leading element + identity + status pill + kebab ----
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = onOpenDetail,
                    ),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // Stacked per-kin (pet) avatars when the session's kin resolve, else
                // the kinfolk photo, else a status glyph tile. The pet cluster is the
                // real multi-pet avatar affordance (kinAvatarsForSession join).
                when {
                    kinAvatars.isNotEmpty() -> {
                        AuntieAvatarStack(
                            avatars = kinAvatars.map {
                                AvatarSpec(
                                    imageUrl = it.imageUrl.takeIf { url -> url.isNotBlank() },
                                    initials = it.initials.ifBlank { "Kin" },
                                )
                            },
                            max = 4,
                            avatarSize = 34.dp,
                        )
                    }
                    photoUrl.isNotBlank() -> {
                        AuntieAvatarStack(
                            avatars = listOf(
                                AvatarSpec(
                                    imageUrl = photoUrl,
                                    initials = session.kinfolkName.ifBlank { "Kin" },
                                ),
                            ),
                            max = 4,
                            avatarSize = 34.dp,
                        )
                    }
                    else -> {
                        AuntieIconTile(
                            icon = statusGlyph(session.status),
                            size = 42.dp,
                            tone = tone,
                        )
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text  = session.kinfolkName.ifBlank { "Unnamed Kinfolk" },
                        style = AuntieTheme.typography.titleMedium,
                        color = c.textPrimary,
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (session.serviceType.isNotBlank()) {
                            // #1744: the KinCare's name, never the stored `visit_60`.
                            Text(com.tribetails.auntieos.web.screens.LocalServiceCatalog.current.nameOf(session.serviceType), style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            Text("·", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
                        }
                        Text(sessionWindow(session, LocalAuntieTimeZone.current), style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                }
                // §A.8: Business-Settings time-block descriptor (e.g. "Evening block"),
                // resolved from the session start time. Null when the session falls in
                // no block or the flag is off.
                timeBlockLabel?.let { block ->
                    AuntieStatusPill(label = "$block block", tone = AuntieStatusTone.Muted, mono = true)
                }
                AuntieStatusPill(
                    label = statusLabel(session.status),
                    tone  = tone,
                    mono  = true,
                )
                KebabMenu(session = session, arrivalRule = arrivalRule, onRefused = onRefused, onWrite = onWrite)
            }

            // #2043: when the Auntie arrived and left, beside the booked window.
            val stamps = clockStampsLine(session, LocalAuntieTimeZone.current)
            if (stamps.isNotEmpty()) {
                Text(stamps, style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
            }
            // The session's breadcrumbs, for the GPS line and the route map.
            val crumbsState = if (isInFlight) {
                val r by remember(session._id) { breadcrumbsFor(session._id) }
                    .collectAsState(initial = FirestoreResult.Loading)
                r
            } else {
                null
            }

            // ---- GPS line while ARRIVED (#2338, #2386). The console never tracks a
            // visit itself: live while the route has a recent ping, else the last ping. ----
            if (isArrived) {
                // The clock, read again on a tick so "live" ages out when pings stop.
                var nowMs by remember { mutableStateOf(Clock.System.now().toEpochMilliseconds()) }
                androidx.compose.runtime.LaunchedEffect(session._id) {
                    while (true) {
                        kotlinx.coroutines.delay(GPS_LINE_TICK_MS)
                        nowMs = Clock.System.now().toEpochMilliseconds()
                    }
                }
                // The newest ping only (#2386): the console reads it by itself, one
                // document per poll, rather than the whole route.
                val lastPing by remember(session._id) { lastPingFor(session._id) }
                    .collectAsState(initial = FirestoreResult.Loading)
                GpsLiveRow(
                    gpsLineFor(
                        trackingHere = false,
                        crumbs = (lastPing as? FirestoreResult.Data)?.value,
                        zone = LocalAuntieTimeZone.current,
                        nowMs = nowMs,
                    ),
                )
            }

            // ---- Today's-route map (§A.10): render the live/replay RouteMap inline for
            // in-flight visits, fed by the session's breadcrumb subcollection. Only shown
            // once at least one crumb exists (no empty canvas / fake route). ----
            if (isInFlight) {
                val crumbs = (crumbsState as? FirestoreResult.Data)?.value.orEmpty()
                if (crumbs.isNotEmpty()) {
                    RouteMap(breadcrumbs = crumbs, live = isArrived)
                }
            }

            // ---- Address chip (clickable → maps) ----
            if (address.isNotBlank()) {
                AddressChip(address)
            }
            // #1602: "18605" was all the walk's chip said, with no hint.
            if (addressLooksIncomplete(address)) {
                Text(
                    INCOMPLETE_ADDRESS_HINT,
                    style = AuntieTheme.typography.labelSmall,
                    color = AuntieTheme.colors.warning,
                )
            }

            // ---- One-line notes preview ----
            if (session.notes.isNotBlank()) {
                Text(
                    text  = cutWhole(session.notes, 120) + if (session.notes.length > 120) "…" else "",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }

            // ---- Invoice attribution chip (reciprocal link session → invoice) ----
            if (session.invoiceId.isNotBlank()) {
                AuntieStatusPill(
                    label = "Invoice linked",
                    tone  = AuntieStatusTone.Teal,
                )
            }

            // ---- State-aware action row ----
            ActionRow(
                session        = session,
                arrivalRule    = arrivalRule,
                onRefused      = onRefused,
                onWrite        = onWrite,
                onWriteKinTale = onWriteKinTale,
                onViewKinTale  = onViewKinTale,
            )
        }
    }
}

@Composable
private fun ActionRow(
    session: KinCareSession,
    arrivalRule: Boolean?,
    onRefused: (String) -> Unit,
    onWrite: (id: String, write: KinCareWrite, successMsg: String) -> Unit,
    onWriteKinTale: () -> Unit,
    onViewKinTale: () -> Unit,
) {
    // Fires [action] through the shared pure patch/message builders so the button
    // wiring holds no transition logic of its own (see kinCarePatch below). The
    // stamp is read at the tap, a UTC instant (#2095), and the household notice
    // is named from that same string (`visitNoticeEventOf`).
    fun fire(action: AuntieTimeAction) =
        onWrite(session._id, kinCareWrite(session, action, nowIso()), kinCareSuccessMessage(action))

    // #2039: a clock tap that does not fit the booking asks first, with the
    // reason; one that fits writes at once, as before.
    val zone = LocalAuntieTimeZone.current
    var pendingClock by remember(session._id) { mutableStateOf<Pair<AuntieTimeAction, String>?>(null) }
    @OptIn(kotlin.time.ExperimentalTime::class)
    fun clock(action: AuntieTimeAction) {
        val warning = clockStepWarning(action, session, kotlin.time.Clock.System.now().toEpochMilliseconds(), zone)
        if (warning == null) fire(action) else pendingClock = action to warning
    }
    // #2263: Complete asks "Check the time" too, after the arrival rule's refusal.
    fun complete() = completeOrWarn(session, arrivalRule, zone, onRefused, onWrite) {
        pendingClock = AuntieTimeAction.MarkCompleted to it
    }
    pendingClock?.let { (action, warning) ->
        AuntieDialog(
            visible = true,
            title = CLOCK_STEP_WARNING_TITLE,
            onDismiss = { pendingClock = null },
            maxWidth = 480.dp,
            footer = {
                GhostButton(label = "Not yet", onClick = { pendingClock = null })
                PrimaryButton(
                    label = clockStepConfirmLabel(action),
                    onClick = {
                        pendingClock = null
                        if (action == AuntieTimeAction.MarkCompleted) markCompleted(session, arrivalRule, onRefused, onWrite)
                        else fire(action)
                    },
                )
            },
        ) {
            Text(warning, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
        }
    }

    when (visitStatusCode(session.status)) {
        "SCHEDULED" -> Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PrimaryButton(
                label   = "OMW",
                onClick = { fire(AuntieTimeAction.OnMyWay) },
                modifier = Modifier.weight(1f),
            )
            GhostButton(
                label   = "Arrived",
                onClick = { clock(AuntieTimeAction.Arrived) },
                modifier = Modifier.weight(1f),
            )
            // #2123: Complete completes the visit. It used to open the composer,
            // when sending the KinTale was what completed a visit.
            GhostButton(
                label   = "Complete",
                onClick = { complete() },
                modifier = Modifier.weight(1f),
            )
        }

        "ON_MY_WAY" -> Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PrimaryButton(
                label   = "Arrived",
                onClick = { clock(AuntieTimeAction.Arrived) },
                modifier = Modifier.weight(1f),
            )
            // #2123: Complete completes the visit. It used to open the composer,
            // when sending the KinTale was what completed a visit.
            GhostButton(
                label   = "Complete",
                onClick = { complete() },
                modifier = Modifier.weight(1f),
            )
        }

        "ARRIVED" -> Row(
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PrimaryButton(
                label   = "Departed",
                onClick = { clock(AuntieTimeAction.Departed) },
                modifier = Modifier.weight(1f),
            )
            GhostButton(
                label   = "Undo Arrived",
                onClick = { fire(AuntieTimeAction.UndoArrived) },
                modifier = Modifier.weight(1f),
                leading = { Icon(Lucide.Undo2, contentDescription = null, modifier = Modifier.size(13.dp)) },
            )
        }

        // #2123: the server marks a visit Completed as soon as it is DEPARTED,
        // so this card is on screen only for that moment, or while the
        // operator's arrival rule holds it back. Complete is the manual path
        // (and says why it was refused); the KinTale button no longer decides
        // anything about the visit.
        "DEPARTED" -> {
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                PrimaryButton(
                    label   = "Complete",
                    onClick = { complete() },
                    modifier = Modifier.weight(1f),
                    leading = { Icon(Lucide.CircleCheckBig, contentDescription = null, modifier = Modifier.size(13.dp)) },
                )
                KinTaleButton(session, onWriteKinTale, onViewKinTale, Modifier.weight(1f))
            }
            // #2250: for a few minutes after Departed. Draws nothing otherwise.
            UndoDepartedButton(session, session.kinfolkName, Modifier.padding(top = 4.dp))
        }

        // COMPLETED: "Send the KinTale" until one is sent, then the sent tale
        // (#1804: the Report route, never a blank composer).
        "COMPLETED" -> {
            KinTaleButton(session, onWriteKinTale, onViewKinTale, Modifier.fillMaxWidth().padding(top = 4.dp))
            // #2250: a departure completes the visit, so its undo is here.
            UndoDepartedButton(session, session.kinfolkName, Modifier.padding(top = 4.dp))
        }

        // CANCELLED: no action buttons.
        else -> Unit
    }
}

/**
 * #2123: the KinTale button on a DEPARTED or COMPLETED card ([kinTaleCardAction]).
 * "Send the KinTale" opens the composer; "View KinTale" opens the sent tale.
 */
@Composable
private fun KinTaleButton(
    session: KinCareSession,
    onWriteKinTale: () -> Unit,
    onViewKinTale: () -> Unit,
    modifier: Modifier,
) {
    when (kinTaleCardAction(session)) {
        KinTaleCardAction.Send -> PrimaryButton(
            label   = sendTheKinTaleLabel(session._id in LocalKinTaleDraftVisits.current),
            onClick = onWriteKinTale,
            modifier = modifier,
            leading = { Icon(Lucide.Send, contentDescription = null, modifier = Modifier.size(13.dp)) },
        )
        KinTaleCardAction.View -> GhostButton(
            label   = "View KinTale",
            onClick = onViewKinTale,
            modifier = modifier,
        )
        KinTaleCardAction.None -> Unit
    }
}

/** #2283: asks the server who a cancelled visit's household will be told by. Null outside the screen. */
internal val LocalCancelNoticePreview =
    androidx.compose.runtime.staticCompositionLocalOf<(suspend (KinCareSession) -> com.tribetails.auntieos.web.screens.HouseholdNoticePreview)?> { null }
@Composable
private fun KebabMenu(
    session: KinCareSession,
    arrivalRule: Boolean?,
    onRefused: (String) -> Unit,
    onWrite: (id: String, write: KinCareWrite, successMsg: String) -> Unit,
) {
    val c = AuntieTheme.colors
    val terminal = visitStatusCode(session.status) in setOf("COMPLETED", "CANCELLED")
    if (terminal) return

    var open by remember { mutableStateOf(false) }
    // #2283: Cancel KinCare asks first, naming who the household will be told by.
    val previewCancel = LocalCancelNoticePreview.current
    val menuScope = rememberCoroutineScope()
    var cancelAsk by remember(session._id) { mutableStateOf(false) }
    var cancelPreview by remember(session._id) {
        mutableStateOf<com.tribetails.auntieos.web.screens.HouseholdNoticePreview>(com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Checking)
    }
    if (cancelAsk) {
        AuntieDialog(
            visible = true,
            title = "Cancel this KinCare?",
            onDismiss = { cancelAsk = false },
            footer = {
                GhostButton(label = "Back", onClick = { cancelAsk = false })
                PrimaryButton(label = "Yes, cancel the visit", onClick = {
                    cancelAsk = false
                    val a = AuntieTimeAction.Cancel
                    onWrite(session._id, kinCareWrite(session, a, nowIso()), kinCareSuccessMessage(a))
                })
            },
        ) {
            Text(
                "${session.kinfolkName.ifBlank { "Unnamed" }}'s visit will be cancelled. This cannot be undone.",
                style = AuntieTheme.typography.bodyMedium,
                color = AuntieTheme.colors.textPrimary,
            )
            com.tribetails.auntieos.web.screens.householdNoticeConfirmLine(cancelPreview, session.kinfolkName)?.let {
                Text(it, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
            }
        }
    }
    // #2263: the menu's Mark Completed asks "Check the time" as the card's does.
    val zone = LocalAuntieTimeZone.current
    var completeWarning by remember(session._id) { mutableStateOf<String?>(null) }
    completeWarning?.let { warning ->
        AuntieDialog(
            visible = true,
            title = CLOCK_STEP_WARNING_TITLE,
            onDismiss = { completeWarning = null },
            maxWidth = 480.dp,
            footer = {
                GhostButton(label = "Not yet", onClick = { completeWarning = null })
                PrimaryButton(
                    label = clockStepConfirmLabel(AuntieTimeAction.MarkCompleted),
                    onClick = {
                        completeWarning = null
                        markCompleted(session, arrivalRule, onRefused, onWrite)
                    },
                )
            },
        ) {
            Text(warning, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
        }
    }

    Box {
        Box(
            modifier = Modifier
                .size(28.dp)
                .clip(RoundedCornerShape(6.dp))
                .clickable { open = true }
                .padding(4.dp),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Lucide.EllipsisVertical, contentDescription = "More", tint = c.textDim, modifier = Modifier.size(16.dp))
        }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
        ) {
            DropdownMenuItem(
                text = { Text("Mark Completed") },
                onClick = {
                    open = false
                    completeOrWarn(session, arrivalRule, zone, onRefused, onWrite) { completeWarning = it }
                },
                leadingIcon = { Icon(Lucide.CircleCheckBig, contentDescription = null, modifier = Modifier.size(16.dp)) },
            )
            DropdownMenuItem(
                text = { Text("Cancel KinCare") },
                onClick = {
                    open = false
                    // #2283: asks first, and says who the household will be told by.
                    cancelPreview = com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Checking
                    cancelAsk = true
                    previewCancel?.let { ask -> menuScope.launch { cancelPreview = ask(session) } }
                        ?: run { cancelPreview = com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Unknown }
                },
                leadingIcon = { Icon(Lucide.Ban, contentDescription = null, modifier = Modifier.size(16.dp)) },
            )
        }
    }
}

// ---------- Live GPS row (mockup .gpslive: pulsing teal dot + label) ----------

@Composable
private fun GpsLiveRow(line: GpsLine?) {
    if (line == null) return
    val c = AuntieTheme.colors
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // Reuse the Den status LED in glow mode for the pulsing "live" dot,
        // only on the live line (`GpsLine.kt` says when that is).
        if (line.live) {
            AuntieStatusPill(
                label   = "",
                tone    = AuntieStatusTone.Teal,
                dotOnly = true,
                glow    = true,
            )
        }
        Text(
            text  = line.text,
            style = AuntieTheme.typography.mono,
            color = c.accent,
        )
    }
}

// ---------- Address chip → opens platform maps ----------

@Composable
private fun AddressChip(address: String) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(c.surface2)
            .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(10.dp))
            .clickable { openInMaps(address) }
            .padding(horizontal = 11.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Icon(Lucide.MapPinned, contentDescription = null, tint = c.textDim, modifier = Modifier.size(12.dp))
        Text(
            text  = address,
            style = AuntieTheme.typography.bodySmall,
            color = c.textDim,
            maxLines = 1,
        )
    }
}

// ---------- Empty state ----------

@Composable
private fun EmptyState() {
    // Clean empty state. Per the audit this is a data-coverage outcome
    // (DRAFT/PENDING bookings and stale-dated docs are filtered out by design),
    // not a code bug, so it explains where Kin Cares come from rather than
    // implying something is broken.
    GlassSurface(cornerRadius = 16.dp, modifier = Modifier.fillMaxWidth()) {
        AuntieEmptyState(
            title   = "Nothing in flight right now",
            message = "Approved KinCares for today and the next two weeks land here, plus anything " +
                      "completed or cancelled since yesterday. New bookings show up once you approve them " +
                      "on the Bookings screen.",
            icon    = Lucide.PawPrint,
        )
    }
}

// ---------- Status state machine (pure; extracted from ActionRow + KebabMenu) ----------

/**
 * The status transitions the Auntie Time action row and kebab can fire. Extracted
 * from the composables so the state machine is testable without a Compose runtime
 * (same pattern as `bookingHistoryBuckets` / `resolveTimeBlock` / `kinAvatarsForSession`).
 */
internal enum class AuntieTimeAction {
    OnMyWay, Arrived, Departed, UndoArrived, MarkCompleted, Cancel,
}

/**
 * The exact Firestore patch an in-visit clock action writes. [now] is the
 * caller's clock (`nowIso()` at the tap, a UTC instant) so the field set is deterministic
 * under test. Mark Completed and Cancel are not patches; see [kinCareWrite].
 *
 * Undo Arrived is the subtle one: it rewinds to ON_MY_WAY only when the session
 * actually recorded an on-my-way stamp, otherwise all the way to SCHEDULED, and
 * it always clears `arrivedAt` so the card cannot show a stale arrival time.
 *
 * ISSUE #582 adds the arrival-location evidence to that clear, for the same
 * reason and a sharper one. The three fields are the distance
 * `verifyVisitArrival` measured for the arrival being undone; leaving them
 * behind means the NEXT arrival — quite possibly at a different door, quite
 * possibly offline, so with no new measurement of its own — inherits the old
 * one. That is wrong evidence, and wrong evidence can refuse a COMPLETE that
 * should pass or pass one that should be refused.
 *
 * They are cleared to `""` rather than removed, because this patch is a
 * `Map<String, String>` and the server reads a non-numeric value on those
 * fields as "no evidence" (`readArrivalEvidence`), which is exactly the state
 * an undone arrival should be in. Same treatment `arrivedAt` already gets here.
 */
internal fun kinCarePatch(
    session: KinCareSession,
    action: AuntieTimeAction,
    now: String,
): Map<String, String> = when (action) {
    AuntieTimeAction.OnMyWay       -> mapOf("status" to "ON_MY_WAY", "onMyWayAt" to now)
    AuntieTimeAction.Arrived       -> mapOf("status" to "ARRIVED", "arrivedAt" to now)
    AuntieTimeAction.Departed      -> mapOf("status" to "DEPARTED", "departedAt" to now)
    AuntieTimeAction.UndoArrived   -> mapOf(
        "status"                   to if (session.onMyWayAt.isNotBlank()) "ON_MY_WAY" else "SCHEDULED",
        "arrivedAt"                to "",
        "arrivalDistanceMeters"    to "",
        "arrivalAccuracyMeters"    to "",
        "arrivalLocationCheckedAt" to "",
    )
    AuntieTimeAction.MarkCompleted,
    AuntieTimeAction.Cancel        -> throw IllegalArgumentException(
        "$action is a terminal transition and goes through transitionBookingStatus, never a patch (#1617)",
    )
}

/**
 * How one Auntie Time action reaches the server.
 *
 * ISSUE #1617: the kebab's Mark Completed and Cancel KinCare used to be a
 * [kinCarePatch] like the clock buttons, writing `status=COMPLETED` or
 * `CANCELLED` straight to the document. `firestore.rules`
 * (`bookingTerminalFieldsUntouched`) refuses a client write of a terminal
 * status or `completedAt` for every caller, so both items failed every time on
 * this client. Web (`Sessions.tsx`) and Android (`KinCareRepository`) already
 * send them through `transitionBookingStatus`, which runs the transition
 * machine, the operator's arrival rule and the audit trail. This client now
 * does the same; the in-visit clock stays a direct patch, which the rules allow
 * so the field app keeps working offline.
 */
internal sealed interface KinCareWrite {
    /** A direct field patch on `kin_care_sessions/{id}`: the in-visit clock. */
    data class Patch(val fields: Map<String, String>) : KinCareWrite

    /** A `transitionBookingStatus` call. [completedAt] rides only on COMPLETE. */
    data class Transition(val action: String, val completedAt: String? = null) : KinCareWrite
}

/** The write [action] makes on [session], with [now] as the stamp. */
internal fun kinCareWrite(
    session: KinCareSession,
    action: AuntieTimeAction,
    now: String,
): KinCareWrite = when (action) {
    AuntieTimeAction.MarkCompleted -> KinCareWrite.Transition("COMPLETE", completedAt = now)
    AuntieTimeAction.Cancel        -> KinCareWrite.Transition("CANCEL")
    else                           -> KinCareWrite.Patch(kinCarePatch(session, action, now))
}

/** #2123: the KinTale button a card carries. */
internal enum class KinTaleCardAction {
    /** DEPARTED or COMPLETED with no KinTale sent: "Send the KinTale", required or not. */
    Send,

    /** DEPARTED or COMPLETED with its KinTale sent and a report to open: "View KinTale". */
    View,

    /** Not yet departed, called off, or sent with no report id to open: no KinTale button. */
    None,
}

/** #2123: which KinTale button [session]'s card carries. */
internal fun kinTaleCardAction(session: KinCareSession): KinTaleCardAction =
    when (session.status.trim().uppercase()) {
        "DEPARTED", "COMPLETED" -> when {
            !kinTaleSent(session)                        -> KinTaleCardAction.Send
            session.reportIds.any { it.isNotBlank() }    -> KinTaleCardAction.View
            else                                         -> KinTaleCardAction.None
        }
        else                    -> KinTaleCardAction.None
    }

/**
 * Mark Completed, from the kebab or a departed card's Complete.
 * #1608: one the server is certain to refuse is not sent; the operator reads
 * the same sentence straight away. #1617: one that may land goes through
 * transitionBookingStatus ([kinCareWrite] gives a Transition, never a patch).
 */
/**
 * #2263: Complete, checked in the order the operator needs: the arrival rule's
 * refusal first (the server would refuse anyway), then "Check the time" when
 * the visit has not started or ran under half its length, then the write.
 */
@OptIn(kotlin.time.ExperimentalTime::class)
internal fun completeOrWarn(
    session: KinCareSession,
    arrivalRule: Boolean?,
    zone: TimeZone,
    onRefused: (String) -> Unit,
    onWrite: (id: String, write: KinCareWrite, successMsg: String) -> Unit,
    nowMs: Long = kotlin.time.Clock.System.now().toEpochMilliseconds(),
    onWarn: (String) -> Unit,
) {
    val refusal = completeRefusal(arrivalRule, session)
    if (refusal != null) {
        onRefused(refusal)
        return
    }
    val warning = clockStepWarning(AuntieTimeAction.MarkCompleted, session, nowMs, zone)
    if (warning == null) markCompleted(session, arrivalRule, onRefused, onWrite) else onWarn(warning)
}

internal fun markCompleted(
    session: KinCareSession,
    arrivalRule: Boolean?,
    onRefused: (String) -> Unit,
    onWrite: (id: String, write: KinCareWrite, successMsg: String) -> Unit,
    now: String = nowIso(),
) {
    val refusal = completeRefusal(arrivalRule, session)
    if (refusal != null) {
        onRefused(refusal)
    } else {
        val a = AuntieTimeAction.MarkCompleted
        onWrite(session._id, kinCareWrite(session, a, now), kinCareSuccessMessage(a))
    }
}

/** Success-toast copy for a transition. */
internal fun kinCareSuccessMessage(action: AuntieTimeAction): String = when (action) {
    AuntieTimeAction.OnMyWay       -> "On the way."
    AuntieTimeAction.Arrived       -> "Arrived. GPS started."
    // #2123: the server marks the visit Completed the moment it is DEPARTED.
    AuntieTimeAction.Departed      -> "Departed. GPS saved. The visit is marked Completed."
    // #2038: the undo is quiet. The server sends the household nothing and
    // takes the arrival's notice off their notifications list, from this write.
    // #2357: whether a notice came off is the server's to say. The screen's
    // writer reads its record and says so (`UndoArrivalNotice.kt`); this line
    // is what is true of every undo.
    AuntieTimeAction.UndoArrived   -> undoArrivalDoneSentence(null, fromDeparted = false)
    AuntieTimeAction.MarkCompleted -> "Marked Completed."
    AuntieTimeAction.Cancel        -> "Cancelled."
}

/** What a successful patch does to the per-session GPS tracker. */
internal enum class GpsEffect { Start, Stop, None }

/**
 * GPS side effect for a write that has already succeeded. A terminal transition
 * ends the visit, so it stops tracking, as the COMPLETED and CANCELLED patches
 * did before #1617.
 */
internal fun gpsEffectAfter(write: KinCareWrite): GpsEffect = when (write) {
    is KinCareWrite.Patch      -> gpsEffectFor(write.fields)
    is KinCareWrite.Transition -> GpsEffect.Stop
}

/**
 * GPS side effect for a patch that has already been written successfully.
 * ARRIVED is the only status that starts tracking; every other known status
 * stops it (which also bakes the route summary onto the session doc). An
 * unrecognised or status-less patch touches the tracker not at all.
 */
internal fun gpsEffectFor(patch: Map<String, String>): GpsEffect =
    when (patch["status"]?.uppercase()) {
        "ARRIVED"   -> GpsEffect.Start
        "DEPARTED",
        "ON_MY_WAY",
        "SCHEDULED",
        "COMPLETED",
        "CANCELLED" -> GpsEffect.Stop
        else        -> GpsEffect.None
    }

/**
 * Day-of window filter for the Auntie Time list, given [today] as "YYYY-MM-DD".
 *
 *   in flight (ON_MY_WAY / ARRIVED / DEPARTED) -> always visible, any date
 *   SCHEDULED                                  -> any past date .. today + 14 days
 *   COMPLETED / CANCELLED                      -> yesterday onward
 *   anything else (DRAFT / PENDING / REJECTED)  -> hidden BY DESIGN (AO-60)
 *
 * A booking surfaces here only once it is approved to SCHEDULED; the Bookings
 * screen owns the DRAFT/PENDING queue.
 *
 * The SCHEDULED lower bound used to be yesterday, so a visit that missed its
 * slot by more than a day vanished from the board (#702 fixed web and Android;
 * #1590 brings this console level, because Home now links to the Overdue group).
 * #1590 still capped it at 30 days back; #1704 drops the cap, because
 * web's Auntie Time also reads every SCHEDULED visit older than its window
 * (`overdueBeforeWindowQuery`, #1607's one definition of overdue), so a July visit
 * nobody closed out is Overdue here and in Home's Today's Pack count too.
 */
internal fun isVisibleOnAuntieTime(
    session: KinCareSession,
    today: String,
    zone: TimeZone = NewBookingMath.businessTimeZone(null),
): Boolean {
    val status    = visitStatusCode(session.status)
    // #2036: the BUSINESS day the visit starts on, not the stored text's UTC day.
    val date      = businessDayOf(session.startTime, zone)
    val yesterday = dateSubDays(today, 1)
    val cutoff    = dateAddDays(today, 14)
    return when {
        status in setOf("ON_MY_WAY", "ARRIVED", "DEPARTED") -> true
        status == "SCHEDULED"                               -> date.length == 10 && date <= cutoff
        status in setOf("COMPLETED", "CANCELLED")           -> date >= yesterday
        else                                                -> false
    }
}
/**
 * A SCHEDULED visit whose slot passed more than a day ago (#702): yesterday is
 * still "today's run sheet", the day before is a problem to close out.
 */
internal fun isOverdueScheduled(
    session: KinCareSession,
    today: String,
    zone: TimeZone = NewBookingMath.businessTimeZone(null),
): Boolean {
    if (visitStatusCode(session.status) != "SCHEDULED") return false
    val date = businessDayOf(session.startTime, zone)
    if (date.length < 10) return false
    return date < dateSubDays(today, 1)
}
/**
 * How many sessions the board files under Overdue: on the board AND overdue.
 * Home's Today's Pack reads this so its count is the heading's count (#1590).
 */
internal fun overdueOnAuntieTime(
    sessions: List<KinCareSession>,
    today: String,
    zone: TimeZone = NewBookingMath.businessTimeZone(null),
): Int = sessions.count { isVisibleOnAuntieTime(it, today, zone) && isOverdueScheduled(it, today, zone) }
// ---------- Status mapping ----------

/** Maps a session status to the Den status tone (color signature). */
private fun statusTone(status: String): AuntieStatusTone = when (visitStatusCode(status)) {
    "ON_MY_WAY"          -> AuntieStatusTone.Orange
    "ARRIVED"            -> AuntieStatusTone.Teal
    "DEPARTED"           -> AuntieStatusTone.Purple
    "COMPLETED"          -> AuntieStatusTone.Success
    "CANCELLED"          -> AuntieStatusTone.Muted
    else /* SCHEDULED */ -> AuntieStatusTone.Neutral
}

/** Title-case pill label from the SCREAMING_SNAKE status code. */
private fun statusLabel(status: String): String =
    visitStatusCode(status).lowercase().replace('_', ' ')

/** Leading glyph for the icon tile (non-photo cards). */
private fun statusGlyph(status: String) = when (visitStatusCode(status)) {
    "ON_MY_WAY"           -> Lucide.Footprints
    "ARRIVED", "DEPARTED" -> Lucide.Radio
    "COMPLETED"           -> Lucide.CircleCheckBig
    "CANCELLED"           -> Lucide.Ban
    else                  -> Lucide.CalendarClock
}

private fun phaseFor(s: KinCareSession, today: String, zone: TimeZone): AuntieTimePhase = when {
    kinTaleOwed(s)                                                  -> AuntieTimePhase.KinTalesToSend
    visitStatusCode(s.status) in setOf("ON_MY_WAY", "ARRIVED", "DEPARTED") -> AuntieTimePhase.Active
    visitStatusCode(s.status) == "SCHEDULED"                             ->
        if (isOverdueScheduled(s, today, zone)) AuntieTimePhase.Overdue else AuntieTimePhase.Upcoming
    else                                                            -> AuntieTimePhase.CompletedToday
}

/**
 * The board: every session on the day-of window ([isVisibleOnAuntieTime]) plus,
 * #2123, every visit whose KinTale is owed ([kinTaleOwed]) whatever its date,
 * filed by phase, earliest first inside each. An owed visit is in
 * [AuntieTimePhase.KinTalesToSend] and nowhere else. Empty phases are absent.
 */
internal fun auntieTimeBoard(
    sessions: List<KinCareSession>,
    today: String,
    zone: TimeZone,
): Map<AuntieTimePhase, List<KinCareSession>> =
    sessions
        .filter { isVisibleOnAuntieTime(it, today, zone) || kinTaleOwed(it) }
        .sortedBy { it.startTime }
        .groupBy { phaseFor(it, today, zone) }

/**
 * #2043: "Arrived 21:54 · Departed 21:56", the times the clock taps stamped, on
 * the business clock. A blank or unreadable stamp drops out; "" with neither.
 * Only a visit that has been clocked in (Arrived, Departed, Completed) has any.
 */
internal fun clockStampsLine(s: KinCareSession, zone: TimeZone): String {
    if (visitStatusCode(s.status) !in setOf("ARRIVED", "DEPARTED", "COMPLETED")) return ""
    fun clock(iso: String): String? = iso.trim().takeIf { it.isNotEmpty() }
        ?.let { businessDateTimeOf(it, zone) }
        ?.let { "${it.hour.toString().padStart(2, '0')}:${it.minute.toString().padStart(2, '0')}" }
    return listOfNotNull(
        clock(s.arrivedAt)?.let { "Arrived $it" },
        clock(s.departedAt)?.let { "Departed $it" },
    ).joinToString(" · ")
}
/** #2036: the card's day and clock are the business's, not the stored instant's UTC characters. */
internal fun sessionWindow(s: KinCareSession, zone: TimeZone): String {
    val start = businessShortDateTime(s.startTime, zone)
    val end   = businessShortTime(s.endTime, zone)
    return when {
        start.isBlank() && end.isBlank() -> "Time TBD"
        end.isBlank()                    -> start
        else                             -> "$start to $end"
    }
}

/** Add [days] days to an ISO date string "YYYY-MM-DD". Handles month/year rollover. */
private fun dateAddDays(iso: String, days: Int): String = dateOffset(iso, days)

/** Subtract [days] days from an ISO date string "YYYY-MM-DD". */
private fun dateSubDays(iso: String, days: Int): String = dateOffset(iso, -days)

private fun dateOffset(iso: String, offsetDays: Int): String = runCatchingCancellable {
    if (iso.length < 10) return@runCatchingCancellable iso
    var y = iso.substring(0, 4).toInt()
    var m = iso.substring(5, 7).toInt()
    var d = iso.substring(8, 10).toInt() + offsetDays
    // Roll over months
    while (d < 1)  { m--; if (m < 1)  { m = 12; y-- }; d += daysInMonth(y, m) }
    while (d > daysInMonth(y, m)) { d -= daysInMonth(y, m); m++; if (m > 12) { m = 1; y++ } }
    val ys = y.toString().padStart(4, '0')
    val ms = m.toString().padStart(2, '0')
    val ds = d.toString().padStart(2, '0')
    "$ys-$ms-$ds"
}.getOrDefault(iso)

private fun daysInMonth(y: Int, m: Int) = when (m) {
    1,3,5,7,8,10,12 -> 31
    4,6,9,11         -> 30
    2                -> if (y % 400 == 0 || (y % 4 == 0 && y % 100 != 0)) 29 else 28
    else             -> 30
}

/**
 * Builds a [GpsSummary] from raw breadcrumbs. Down-samples to <= 1_000 points
 * so the resulting Firestore doc stays well under the 1MB limit even for
 * multi-hour overnights. Distance + duration use the full series so accuracy
 * is preserved.
 */
internal fun buildGpsSummary(crumbs: List<Breadcrumb>): GpsSummary {
    if (crumbs.isEmpty()) return GpsSummary(computedAt = nowIso())
    val distance = totalDistanceMeters(crumbs)
    val duration = durationMillis(crumbs) / 1000L
    val first = crumbs.first()
    val last = crumbs.last()
    val downsampled = downsample(crumbs, 1_000)
    return GpsSummary(
        distanceMeters = distance,
        durationSeconds = duration,
        startLat = first.lat,
        startLng = first.lng,
        endLat = last.lat,
        endLng = last.lng,
        // `t = 0` is the wire's documented "clock unknown" (see GpsPoint), and the
        // readers honour it as such (#610/#614). It is written HERE, at the one
        // place that knows the parse failed, rather than defaulted inside the
        // parser — so a shape this cannot read is a decision made in the open
        // instead of a bug wearing a sentinel's clothes (#615).
        route = downsampled.map { GpsPoint(lat = it.lat, lng = it.lng, t = parseBreadcrumbMillis(it.timestamp) ?: 0L) },
        computedAt = nowIso(),
    )
}

private fun downsample(crumbs: List<Breadcrumb>, target: Int): List<Breadcrumb> {
    if (crumbs.size <= target) return crumbs
    val step = crumbs.size.toDouble() / target.toDouble()
    val out = ArrayList<Breadcrumb>(target)
    var i = 0.0
    // Fill to target - 1, reserving the final slot for the last crumb below.
    // Filling to `target` and THEN appending returned target + 1 for every input
    // over the cap, quietly breaking the "<= target" contract this function
    // documents (measured: 1001 points for n = 1001, 1500, 2500, and 10000).
    while (out.size < target - 1 && i.toInt() < crumbs.size) {
        out.add(crumbs[i.toInt()])
        i += step
    }
    // Always keep the last point so the polyline ends where Auntie finished.
    if (out.lastOrNull()?.timestamp != crumbs.last().timestamp) out.add(crumbs.last())
    return out
}

