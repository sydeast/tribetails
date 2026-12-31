package com.tribetails.auntieos.web.screens.home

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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import com.tribetails.auntieos.web.screens.cutWhole
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import androidx.compose.ui.Alignment
import kotlin.math.roundToInt
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.ArrowDown
import com.composables.icons.lucide.ArrowUp
import com.composables.icons.lucide.CalendarClock
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Eye
import com.composables.icons.lucide.EyeOff
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.PawPrint
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.SlidersHorizontal
import com.tribetails.auntieos.web.branding.homeHeading
import com.tribetails.auntieos.web.data.AuthUser
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.UserProfile
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.screens.inbox.ConversationSummary
import com.tribetails.auntieos.web.screens.kintales.draftTypeLabel
import com.tribetails.auntieos.web.screens.BookingServicePill
import com.tribetails.auntieos.web.screens.LocalServiceCatalog
import com.tribetails.auntieos.web.screens.bookingServiceTone
import com.tribetails.auntieos.web.data.ExpenseSummary
import com.tribetails.auntieos.web.data.ExpirationItem
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.SupplyItem
import com.tribetails.auntieos.web.data.GeneratedDraft
import com.tribetails.auntieos.web.data.draftsAwaitingReview
import com.tribetails.auntieos.web.data.kinTaleDraftReportCount
import com.tribetails.auntieos.web.data.Kin
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.RouteResult
import com.tribetails.auntieos.web.data.SupplySummary
import com.tribetails.auntieos.web.screens.invoices.formatMoney
import com.tribetails.auntieos.web.screens.sessions.overdueOnAuntieTime
import com.tribetails.auntieos.web.screens.cashFlowOutstanding
import com.tribetails.auntieos.web.screens.weeklyRevenue
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieIconButton
import com.tribetails.auntieos.web.ui.components.AuntieIconTile
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.DashRevealItem
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.PulsingBadge
import com.tribetails.auntieos.web.ui.components.color
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.EmptyHint
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.ServicePill
import com.tribetails.auntieos.web.ui.components.StatCard
import com.tribetails.auntieos.web.ui.components.denCurrentHour
import com.tribetails.auntieos.web.ui.components.formatTime
import com.tribetails.auntieos.web.ui.components.greetingForHour
import com.tribetails.auntieos.web.ui.components.statusLabel
import com.tribetails.auntieos.web.ui.shell.Destination
import com.tribetails.auntieos.web.util.nowIso
import com.tribetails.auntieos.web.screens.schedule.scheduleClockOf
import kotlin.time.Clock
import kotlin.time.ExperimentalTime
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.TimeZone
import kotlinx.datetime.isoDayNumber
import kotlinx.datetime.plus
import kotlinx.datetime.todayIn
import com.tribetails.auntieos.web.screens.booking.NewBookingMath
import com.tribetails.auntieos.web.screens.sessions.businessDayOf
import com.tribetails.auntieos.web.screens.sessions.businessInstantOf
import com.tribetails.auntieos.web.util.businessTodayIso
import com.tribetails.auntieos.web.util.businessTimeZone

/**
 * What a stat card shows for a given stream state.
 *
 * Every count on this screen is derived with `(state as? Data)?.value?.size ?: 0`,
 * so an Error collapses to 0 before it ever reaches the card. Printing that 0
 * makes a broken read look identical to an empty one. Caught live on production
 * 2026-07-15: `bookingRequestsStream()` was permission-denied and "Open bookings"
 * rendered "0 / needs a reply" with nothing anywhere saying it had failed.
 *
 * [ready] is what to show once the data is really there (already the `?: 0` value,
 * which is exactly why it must not be trusted on Error).
 */
internal fun statCardValue(state: FirestoreResult<*>, ready: String): String = when (state) {
    is FirestoreResult.Loading -> "…"
    is FirestoreResult.Error -> "-"
    is FirestoreResult.Data -> ready
}

/** Trend line under a stat card: says what broke on Error, normal copy otherwise. */
internal fun statCardTrend(state: FirestoreResult<*>, ready: String, failed: String): String =
    if (state is FirestoreResult.Error) failed else ready

/**
 * Value for the count-up roll, or null to suppress it. Rolling to 0 on a failed
 * read would animate the lie rather than just print it.
 */
internal fun statCardNumeric(state: FirestoreResult<*>, ready: Double): Double? =
    if (state is FirestoreResult.Data) ready else null

/**
 * Den-redesign Home ("The Den · Home" dashboard).
 *
 * Mirrors ui-ideas/auntieos-redesign-2026-05-27.html: a date kicker + time-aware
 * greeting, a four-card stat row, and a two-column "Today's Pack" / "KinTales
 * pending" grid - all built from the shared DenScreenKit. Counts/lists are wired
 * to real Firestore streams; the mockup's "This week $" revenue stat has no
 * aggregation yet so it is gated behind [LocalFeatureFlags] (off → the 4th card
 * shows the real active-Kinfolk count instead).
 */
@OptIn(ExperimentalTime::class)
@Composable
fun HomeScreen(
    authUser: AuthUser? = null,
    /**
     * The Auntie's sign-in. Admin web draws her no money on Home: no revenue tile
     * (so no way into Invoices), no Cash Flow, no Expense quick-log, and opens no
     * invoices read. False for the owner and the Stage 0I test admin.
     */
    isAuntie: Boolean = false,
    onNavigate: (Destination) -> Unit,
    /**
     * #1563: open one stored draft in Communicate for review, send or delete.
     * Each "KinTales pending" row opens its own; "Review & send tales" and the
     * "KinTales to review" card open the newest. They used to open a blank
     * Communicate with no draft loaded.
     */
    onOpenDraft: (GeneratedDraft) -> Unit = { onNavigate(Destination.Communicate) },
    /** #2002: a Today's Pack row opens that visit in Auntie Time. */
    onOpenVisit: (sessionId: String) -> Unit = { onNavigate(Destination.Sessions) },
    /** #2002: a Gatekeeper row opens that household's profile. */
    onOpenHousehold: (kinfolkId: String) -> Unit = { onNavigate(Destination.Directory) },
    /** #2899: Cash Flow's Outstanding opens Invoices on its Open tab, the ones it counts. */
    onOpenOutstanding: () -> Unit = { onNavigate(Destination.Invoices) },
) {
    val c = AuntieTheme.colors
    val client = remember { FirestoreClient() }

    // P0-FLICKER: hoist Flow construction via remember so the same Flow survives
    // recomposition (otherwise data flickers Loading -> Data each frame).
    val sessionsState by remember { client.sessionsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val draftsState   by remember { client.generatedDraftsStream() }.collectAsState(initial = FirestoreResult.Loading)
    // #2915: visit KinTales still in draft count with the generated drafts, as the KinTales Drafts bucket lists them.
    val draftReportsState by remember { client.reportsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val kinfolkState  by remember { client.kinfolkStream() }.collectAsState(initial = FirestoreResult.Loading)
    val bookingsState by remember { client.bookingRequestsStream() }.collectAsState(initial = FirestoreResult.Loading)
    // Never opened for an Auntie, as on admin web; Loading then raises no error banner.
    val invoicesState by remember(isAuntie) {
        if (isAuntie) flowOf(FirestoreResult.Loading) else client.invoicesStream()
    }.collectAsState(initial = FirestoreResult.Loading)
    // 17.2 Branding: operator-editable Home greeting + accent word (blank -> shipped default).
    val settingsState by remember { client.businessSettingsStream() }.collectAsState(initial = FirestoreResult.Loading)
    // 17.3 Dashboard: per-admin widget layout, persisted to users/{uid}.dashboardWidgets.
    val uid = authUser?.uid
    val profileState by remember(uid) {
        uid?.let { client.userProfileStream(it) } ?: flowOf(FirestoreResult.Data<UserProfile?>(null))
    }.collectAsState(initial = FirestoreResult.Loading)

    val sessions = (sessionsState as? FirestoreResult.Data)?.value.orEmpty()
    // Drop content-less junk docs (leftover all-null import/seed rows with no
    // generatedCopy): they are nothing to review and would render as "No recipient".
    val drafts   = (draftsState as? FirestoreResult.Data)?.value.orEmpty()
        .filter { it.body().isNotBlank() }
    // #2095: today and each visit's day on the BUSINESS's calendar. A visit
    // stored as an instant used to be filed by its UTC date, so after about
    // 6 PM in Chicago the evening's visits left Today's Pack for tomorrow's.
    val homeZone = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone)
    val todayKey = businessTodayIso()
    val todaySessions = sessions.filter { businessDayOf(it.startTime, homeZone) == todayKey }
        .sortedBy { businessInstantOf(it.startTime, homeZone)?.toEpochMilliseconds() ?: Long.MAX_VALUE }
    // #2001: cancelled visits counted apart, departed ones as under way.
    val pack = todayPackCounts(todaySessions.map { it.status })

    // #1563: unsent drafts only, newest first. A draft already sent as a KinTale
    // (`publishedReportId`) is waiting on nobody.
    val draftsPending = draftsAwaitingReview(drafts)
    // #2915: one state for the number: a failed half is a failed count, never the half that read.
    val reviewState: FirestoreResult<*> =
        if (draftsState !is FirestoreResult.Data) draftsState else draftReportsState
    val reviewCount = draftsPending.size +
        kinTaleDraftReportCount((draftReportsState as? FirestoreResult.Data)?.value.orEmpty())
    val openNewestDraft = {
        draftsPending.firstOrNull()?.let(onOpenDraft) ?: onNavigate(Destination.Communicate)
    }
    val kinfolkCount = (kinfolkState as? FirestoreResult.Data)?.value?.count { it.status != "archived" } ?: 0
    // Bookings stream is pre-filtered to booking requests server-side; count the
    // stream length (the old `status=='pending'` predicate was dead - stream is DRAFT).
    val openBookings = (bookingsState as? FirestoreResult.Data)?.value?.size ?: 0

    // "This week $" revenue: sum of PAID invoices dated within the current local
    // week (Monday..today). Real aggregation over the loaded invoices stream via
    // the pure weeklyRevenue() helper. Fail loud on a stream error below.
    val invoices = (invoicesState as? FirestoreResult.Data)?.value.orEmpty()
    val weekStartKey = remember { localWeekStartIso() }
    val weekRevenue = weeklyRevenue(invoices, weekStartKey, todayKey)
    // Cash Flow widget: sent invoices still owed, the Invoices rule (#2000).
    val outstanding = cashFlowOutstanding(invoices)
    val outstandingTotal = outstanding.total
    // Gatekeeper widget: households with the longest gap since their last visit.
    val visitGaps = householdVisitGaps(sessions, todayKey, limit = 5)

    // Resolve the heading: operator overrides (if set) else the time-aware default.
    val businessSettings = (settingsState as? FirestoreResult.Data)?.value ?: BusinessSettings()
    val heading = homeHeading(businessSettings, greetingForHour(denCurrentHour()))

    // 17.3 Dashboard customization. layout seeds from the saved tokens (empty -> the
    // default = today's exact layout, zero regression); edits persist to users/{uid}
    // via updateUserProfile, serialized behind a Mutex and copied onto the LIVE profile
    // so theme/branding/etc are never clobbered. Fail loud on a save error.
    val profile = (profileState as? FirestoreResult.Data)?.value
    val liveProfile by rememberUpdatedState(profile)
    val savedTokens = profile?.dashboardWidgets ?: emptyList()
    var editing by remember { mutableStateOf(false) }
    var layout by remember(savedTokens) { mutableStateOf(resolvedDashboard(savedTokens)) }
    // An Auntie never sees money (admin web, #2208): the board she is shown has no
    // Cash Flow or Expense quick-log, and every edit, lazy read and the Hidden cards
    // strip below work off this list, as web derives its board through the same filter.
    val shown = dashboardForViewer(layout, isAuntie)
    var dashError by remember { mutableStateOf<String?>(null) }

    // W16/W17 weather: a one-shot callable (server-cached ~30min), loaded only when a
    // weather widget is actually on the dashboard. null = not loaded yet.
    val showsWeather = shown.any { it.key == DashKey.WEATHER_WATCHDOG || it.key == DashKey.HEAT_INDEX }
    var weather by remember { mutableStateOf<WriteResult<LocalWeather>?>(null) }
    LaunchedEffect(showsWeather) { if (showsWeather && weather == null) weather = client.getLocalWeather() }
    // W10 pets-by-type + AO-37 care flags: the all-kin stream is only subscribed
    // while one of those widgets is on the dashboard (same lazy pattern as the
    // weather widgets).
    val showsPets = shown.any { it.key == DashKey.PET_BREAKDOWN }
    val showsCareFlags = shown.any { it.key == DashKey.CARE_FLAGS }
    val showsAllKin = showsPets || showsCareFlags
    val allKinState by remember(showsAllKin) {
        if (showsAllKin) client.allKinStream() else flowOf<FirestoreResult<List<Kin>>>(FirestoreResult.Loading)
    }.collectAsState(initial = FirestoreResult.Loading)
    // AO-38 unread messages: one-shot listConversations (callable, not a stream),
    // loaded only while the widget is on the dashboard. null = not loaded yet.
    val showsUnread = shown.any { it.key == DashKey.UNREAD_MESSAGES }
    var conversations by remember { mutableStateOf<WriteResult<List<ConversationSummary>>?>(null) }
    LaunchedEffect(showsUnread) { if (showsUnread && conversations == null) conversations = client.listConversations() }
    // AO-39 expirations: one-shot listExpirations, loaded only while shown.
    val showsExpirations = shown.any { it.key == DashKey.EXPIRATIONS }
    var expirations by remember { mutableStateOf<WriteResult<List<ExpirationItem>>?>(null) }
    // #2285: bumped after an add/edit save so the card re-reads its rows.
    var expirationsReloadKey by remember { mutableStateOf(0) }
    LaunchedEffect(showsExpirations, expirationsReloadKey) {
        if (showsExpirations && (expirations == null || expirationsReloadKey > 0)) expirations = client.listExpirations()
    }
    // AO-40 expenses: one-shot listExpenses, loaded only while shown.
    val showsExpenses = shown.any { it.key == DashKey.EXPENSE_LOG }
    var expenses by remember { mutableStateOf<WriteResult<ExpenseSummary>?>(null) }
    LaunchedEffect(showsExpenses) { if (showsExpenses && expenses == null) expenses = client.listExpenses() }
    // AO-35 route optimizer: one-shot optimizeRoute for today, loaded only while shown.
    val showsRoute = shown.any { it.key == DashKey.ROUTE_OPTIMIZER }
    var route by remember { mutableStateOf<WriteResult<RouteResult>?>(null) }
    LaunchedEffect(showsRoute) { if (showsRoute && route == null) route = client.optimizeRoute(businessTodayIso()) }
    // AO-41 supplies: one-shot listSupplies, re-fetched whenever a +1 adjust bumps
    // the reload key so the low list stays honest after a restock write.
    val showsSupplies = shown.any { it.key == DashKey.SUPPLIES }
    var supplies by remember { mutableStateOf<WriteResult<SupplySummary>?>(null) }
    var suppliesReloadKey by remember { mutableStateOf(0) }
    LaunchedEffect(showsSupplies, suppliesReloadKey) { if (showsSupplies) supplies = client.listSupplies() }
    val dashScope = rememberReportingScope()
    val dashSaveMutex = remember { Mutex() }
    // AO-41: +1 restock. Write via adjustSupply, then bump the reload key so the
    // list re-fetches; a write error surfaces on the dashboard's fail-loud banner.
    val onAdjustSupply: (String) -> Unit = { supplyId ->
        dashScope.launch {
            when (val r = client.adjustSupply(supplyId, 1)) {
                is WriteResult.Err -> dashError = "Couldn't update supply: ${r.message}"
                is WriteResult.Ok -> { dashError = null; suppliesReloadKey += 1 }
            }
        }
    }
    // #2285: the Supplies and Expiration cards' add/edit forms. A stored row,
    // NEW_ROW for Add, null when closed.
    var supplyEditing by remember { mutableStateOf<SupplyItem?>(null) }
    var supplyAdding by remember { mutableStateOf(false) }
    var expirationEditing by remember { mutableStateOf<ExpirationItem?>(null) }
    var expirationAdding by remember { mutableStateOf(false) }
    if (supplyAdding || supplyEditing != null) {
        SupplyEditorDialog(
            editing = supplyEditing,
            onDismiss = { supplyAdding = false; supplyEditing = null },
            save = { name, unit, onHand, par -> client.upsertSupply(supplyEditing?._id, name, unit, onHand, par) },
            onSaved = { supplyAdding = false; supplyEditing = null; suppliesReloadKey += 1 },
        )
    }
    if (expirationAdding || expirationEditing != null) {
        val ks = kinfolkState
        ExpirationEditorDialog(
            editing = expirationEditing,
            households = (ks as? FirestoreResult.Data<List<Kinfolk>>)?.value,
            householdsFailed = ks is FirestoreResult.Error,
            today = remember(todayKey) { kotlinx.datetime.LocalDate.parse(todayKey) },
            onDismiss = { expirationAdding = false; expirationEditing = null },
            save = { label, dateIso, kind, kinfolkId ->
                client.upsertExpiration(expirationEditing?._id, label, dateIso, kind, kinfolkId)
            },
            onSaved = { expirationAdding = false; expirationEditing = null; expirationsReloadKey += 1 },
        )
    }
    val applyLayout: (List<DashWidget>) -> Unit = { next ->
        layout = next
        liveProfile?.let { base ->
            dashScope.launch {
                dashSaveMutex.withLock {
                    // #897: a masked write of dashboardWidgets only, never the whole document.
                    when (val r = client.updateUserProfile(uid ?: base.uid, base, base.copy(dashboardWidgets = next.toTokens()))) {
                        is WriteResult.Err -> dashError = "Couldn't save dashboard: ${r.message}"
                        is WriteResult.Ok -> dashError = null
                    }
                }
            }
        }
    }

    ScreenScaffold {
        DenScreenHeading(
            kicker     = "Today · ${pack.visits} visit${if (pack.visits == 1) "" else "s"} on the books",
            title      = heading.title,
            accentTail = heading.accentTail,
            trailing = {
                if (profile != null) {
                    GhostButton(
                        label = if (editing) "Done" else "Customize",
                        onClick = { editing = !editing; if (!editing) dashError = null },
                    )
                }
            },
        )
        Spacer(Modifier.height(20.dp))

        // Fail loud: disclose when the branding/settings stream errored - the heading
        // and nav-rail brand fall back to shipped defaults, which must not be passed
        // off as the operator's own customization (17.2).
        (settingsState as? FirestoreResult.Error)?.let { err ->
            AuntieBanner(
                tone  = AuntieBannerTone.Error,
                title = "Couldn't load branding; showing defaults",
            ) {
                Text(err.message, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            Spacer(Modifier.height(16.dp))
        }

        // Fail loud: a broken invoices stream must not silently render $0.00 revenue.
        (invoicesState as? FirestoreResult.Error)?.let { err ->
            AuntieBanner(
                tone  = AuntieBannerTone.Error,
                title = "Couldn't load this week's revenue",
            ) {
                Text(err.message, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            Spacer(Modifier.height(16.dp))
        }

        // Fail loud: a dashboard layout save failure must not pass as saved.
        dashError?.let { msg ->
            AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't save dashboard") {
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            Spacer(Modifier.height(16.dp))
        }

        // 17.3: render the dashboard widgets per the resolved layout. A WIDE widget is a
        // full-width row; consecutive COMPACT widgets pair two-to-a-row.
        packRows(shown).forEach { row ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                row.forEach { w ->
                    val idx = shown.indexOf(w)
                    Column(modifier = Modifier.weight(1f)) {
                        if (editing) {
                            WidgetEditBar(
                                label = dashLabel(w.key),
                                canMoveUp = idx > 0,
                                canMoveDown = idx >= 0 && idx < shown.lastIndex,
                                isWide = w.size == DashSize.WIDE,
                                resizable = w.key != DashKey.STATS,
                                onUp = { applyLayout(moveWidgetUp(shown, idx)) },
                                onDown = { applyLayout(moveWidgetDown(shown, idx)) },
                                onToggleSize = {
                                    applyLayout(setWidgetSize(shown, w.key, if (w.size == DashSize.WIDE) DashSize.COMPACT else DashSize.WIDE))
                                },
                                onHide = { applyLayout(hideWidget(shown, w.key)) },
                            )
                            Spacer(Modifier.height(8.dp))
                        }
                        DashRevealItem(index = if (idx >= 0) idx else 0) {
                        when (w.key) {
                            DashKey.STATS -> Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                StatCard(
                                    label = "Today's pack",
                                    value = statCardValue(sessionsState, pack.visits.toString()),
                                    numericValue = statCardNumeric(sessionsState, pack.visits.toDouble()),
                                    formatValue = { it.roundToInt().toString() },
                                    trend = statCardTrend(
                                        sessionsState,
                                        ready = todayPackTrend(pack),
                                        failed = "Couldn't load visits",
                                    ),
                                    tone = AuntieStatusTone.Orange,
                                    feature = true,
                                    modifier = Modifier.weight(1.5f),
                                    onClick = { onNavigate(Destination.Sessions) },
                                )
                                StatCard(
                                    label = "KinTales to review",
                                    value = statCardValue(reviewState, reviewCount.toString()),
                                    numericValue = statCardNumeric(reviewState, reviewCount.toDouble()),
                                    formatValue = { it.roundToInt().toString() },
                                    trend = statCardTrend(
                                        reviewState,
                                        // #1850: what the number counts. "N total drafts"
                                        // counted sent drafts too, so it disagreed with it.
                                        ready = kinTalesReviewTrend(reviewCount),
                                        failed = "Couldn't load drafts",
                                    ),
                                    tone = AuntieStatusTone.Teal,
                                    modifier = Modifier.weight(1f),
                                    onClick = openNewestDraft,
                                )
                                // Home has no bookings PANEL, so this card is the only place a
                                // bookingRequestsStream failure can ever surface. Before this, a
                                // permission-denied rendered as "0 / needs a reply" and the
                                // operator had no way to know requests were waiting.
                                StatCard(
                                    label = "Open bookings",
                                    value = statCardValue(bookingsState, openBookings.toString()),
                                    numericValue = statCardNumeric(bookingsState, openBookings.toDouble()),
                                    formatValue = { it.roundToInt().toString() },
                                    trend = statCardTrend(
                                        bookingsState,
                                        ready = "needs a reply",
                                        failed = "Couldn't load bookings",
                                    ),
                                    tone = AuntieStatusTone.Purple,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onNavigate(Destination.Bookings) },
                                )
                                // Admin web draws no revenue tile, and so no way into Invoices, for an Auntie.
                                if (!isAuntie) {
                                    StatCard(
                                        label = "This week",
                                        value = when {
                                            invoicesState is FirestoreResult.Loading -> "…"
                                            invoicesState is FirestoreResult.Error    -> "-"
                                            else                                       -> formatMoney(weekRevenue)
                                        },
                                        numericValue = statCardNumeric(invoicesState, weekRevenue),
                                        formatValue = { formatMoney(it) },
                                        // "see error above" pointed at nothing: Home renders no
                                        // invoices panel, so this card must say it itself.
                                        trend = statCardTrend(
                                            invoicesState,
                                            ready = "revenue from paid invoices",
                                            failed = "Couldn't load invoices",
                                        ),
                                        tone = AuntieStatusTone.Success,
                                        modifier = Modifier.weight(1f),
                                        onClick = { onNavigate(Destination.Invoices) },
                                    )
                                }
                            }
                            DashKey.TODAYS_PACK -> DenPanel(
                                title = "Today's Pack",
                                subtitle = "Your visit run for the day. Tap a card to open the booking.",
                                modifier = Modifier.fillMaxWidth(),
                                hoverLift = true,
                            ) {
                                // #1590: late work belongs on the card that opens the day. The
                                // count is Auntie Time's own Overdue rule over the same stream.
                                val overdueLabel = if (sessionsState is FirestoreResult.Data) {
                                    // #2036: counted on the business's day, as the board counts it.
                                    todaysPackOverdueLabel(
                                        scheduleClockOf(businessSettings.timeZone, Clock.System.now()).let { clock ->
                                            overdueOnAuntieTime(sessions, clock.today.toString(), clock.zone)
                                        },
                                    )
                                } else null
                                if (overdueLabel != null) {
                                    TodaysPackOverdueRow(overdueLabel) { onNavigate(Destination.Sessions) }
                                }
                                when {
                                    sessionsState is FirestoreResult.Loading ->
                                        EmptyHint("Loading today's visits…")
                                    sessionsState is FirestoreResult.Error ->
                                        EmptyHint("Couldn't load visits: ${(sessionsState as FirestoreResult.Error).message}", error = true)
                                    todaySessions.isEmpty() && overdueLabel != null ->
                                        EmptyHint("Nothing else on the books today.")
                                    todaySessions.isEmpty() ->
                                        EmptyHint("Nothing on the books today. Enjoy the quiet.")
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        todaySessions.take(6).forEach { s -> VisitRow(s) { onOpenVisit(s._id) } }
                                    }
                                }
                                Spacer(Modifier.height(12.dp))
                                GhostButton(label = "Open full schedule →", onClick = { onNavigate(Destination.Schedule) })
                            }
                            DashKey.KINTALES -> DenPanel(
                                title = "KinTales pending",
                                subtitle = "KinTales waiting for your sign-off.",
                                modifier = Modifier.fillMaxWidth(),
                                hoverLift = true,
                            ) {
                                when {
                                    draftsState is FirestoreResult.Loading -> EmptyHint("Loading drafts…")
                                    draftsState is FirestoreResult.Error ->
                                        EmptyHint("Couldn't load drafts: ${(draftsState as FirestoreResult.Error).message}", error = true)
                                    draftsPending.isEmpty() -> EmptyHint("All caught up, no drafts waiting.")
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(11.dp)) {
                                        draftsPending.take(4).forEachIndexed { i, d -> TaleRow(d, i, onOpen = { onOpenDraft(d) }) }
                                        // #1850: say when the list draws fewer than the card counts.
                                        pendingShownLine(draftsPending.take(4).size, reviewCount)?.let {
                                            Text(it, style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.textDim)
                                        }
                                    }
                                }
                                Spacer(Modifier.height(14.dp))
                                PrimaryButton(
                                    label = "Review & send tales",
                                    onClick = openNewestDraft,
                                    modifier = Modifier.fillMaxWidth(),
                                    leading = { Icon(Lucide.Pencil, contentDescription = null, modifier = Modifier.size(14.dp)) },
                                )
                            }
                            DashKey.CASH_FLOW -> DenPanel(
                                title = "Cash Flow",
                                subtitle = "Money in this week, and what's still owed.",
                                modifier = Modifier.fillMaxWidth(),
                                hoverLift = true,
                            ) {
                                when {
                                    invoicesState is FirestoreResult.Loading -> EmptyHint("Loading invoices…")
                                    invoicesState is FirestoreResult.Error ->
                                        EmptyHint("Couldn't load invoices: ${(invoicesState as FirestoreResult.Error).message}", error = true)
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        // #2002: each figure opens Invoices, as the Revenue card does.
                                        CashFlowRow("Earned this week", formatMoney(weekRevenue), AuntieStatusTone.Success) {
                                            onNavigate(Destination.Invoices)
                                        }
                                        CashFlowRow(
                                            "Outstanding", formatMoney(outstandingTotal),
                                            if (outstandingTotal > 0.0) AuntieStatusTone.Orange else AuntieStatusTone.Success,
                                        ) { onOpenOutstanding() }
                                        Text(
                                            "${outstanding.count} unpaid invoice${if (outstanding.count == 1) "" else "s"}",
                                            style = AuntieTheme.typography.bodySmall,
                                            color = AuntieTheme.colors.textDim,
                                        )
                                    }
                                }
                                Spacer(Modifier.height(12.dp))
                                GhostButton(label = "Open invoices →", onClick = { onNavigate(Destination.Invoices) })
                            }
                            DashKey.GATEKEEPER -> DenPanel(
                                title = "Gatekeeper",
                                subtitle = "Households going longest without a visit. Close the gaps.",
                                modifier = Modifier.fillMaxWidth(),
                                hoverLift = true,
                            ) {
                                when {
                                    sessionsState is FirestoreResult.Loading -> EmptyHint("Loading visits…")
                                    sessionsState is FirestoreResult.Error ->
                                        EmptyHint("Couldn't load visits: ${(sessionsState as FirestoreResult.Error).message}", error = true)
                                    visitGaps.isEmpty() -> EmptyHint("No completed visits yet to measure gaps.")
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        visitGaps.forEach { gap ->
                                            val gapColor = when {
                                                gap.daysSinceLastVisit >= 14 -> AuntieTheme.colors.error
                                                gap.daysSinceLastVisit >= 7 -> AuntieStatusTone.Orange.color(AuntieTheme.colors)
                                                else -> AuntieStatusTone.Success.color(AuntieTheme.colors)
                                            }
                                            // #2002: the row opens the household it names; no id, nowhere to go.
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .then(
                                                        if (gap.kinfolkId.isNotBlank()) Modifier.clickable { onOpenHousehold(gap.kinfolkId) }
                                                        else Modifier,
                                                    )
                                                    .padding(vertical = 4.dp),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    if (gap.daysSinceLastVisit >= 14) {
                                                        PulsingBadge(color = gapColor, size = 8.dp)
                                                    }
                                                    Text(gap.household, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                                                }
                                                Text("${gap.daysSinceLastVisit}d", style = AuntieTheme.typography.titleMedium, color = gapColor)
                                            }
                                        }
                                    }
                                }
                            }
                            DashKey.WEATHER_WATCHDOG -> DenPanel(
                                title = "Weather Watchdog",
                                subtitle = "Pavement heat + active weather alerts before you walk.",
                                modifier = Modifier.fillMaxWidth(),
                                hoverLift = true,
                            ) {
                                WeatherWidgetBody(weather) { w ->
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        WeatherHeadRow(w)
                                        WeatherRiskRow("Pavement / paw risk", pawBurnRisk(w.tempF))
                                        if (w.alerts.isEmpty()) {
                                            Text("No active NWS alerts.", style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                                        } else {
                                            w.alerts.take(2).forEach { a ->
                                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    PulsingBadge(color = AuntieTheme.colors.error, size = 8.dp)
                                                    Text("⚠ ${a.event}", style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.error)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            DashKey.HEAT_INDEX -> DenPanel(
                                title = "Heat Stroke Index",
                                subtitle = "Temperature + humidity, read as a canine heat-risk level.",
                                modifier = Modifier.fillMaxWidth(),
                                hoverLift = true,
                            ) {
                                WeatherWidgetBody(weather) { w ->
                                    val hi = heatIndexF(w.tempF, w.humidityPct)
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        WeatherHeadRow(w)
                                        CashFlowRow("Feels like", hi?.let { "$it°F" } ?: "no reading", AuntieStatusTone.Teal)
                                        WeatherRiskRow("Canine heat risk", canineHeatRisk(hi))
                                    }
                                }
                            }
                            DashKey.WEEKLY_CAPACITY -> WeeklyCapacityWidget(sessionsState, todayKey)
                            DashKey.OVERDUE_TRACKER -> OverdueVisitsWidget(sessionsState, nowIso(), homeZone)
                            DashKey.PET_BREAKDOWN -> PetBreakdownWidget(allKinState)
                            DashKey.FREQUENT_FLYERS -> FrequentFlyersWidget(sessionsState, todayKey)
                            DashKey.HOLIDAY_RUNWAY -> HolidayRunwayWidget(sessionsState, todayKey)
                            DashKey.UNREAD_MESSAGES -> UnreadMessagesWidget(conversations)
                            DashKey.SAFEBOX -> SafeboxWidget(sessionsState, kinfolkState, nowIso(), homeZone)
                            DashKey.CARE_FLAGS -> CareFlagsWidget(sessionsState, allKinState, todayKey)
                            DashKey.EXPIRATIONS -> ExpirationsWidget(
                                expirations,
                                todayKey,
                                onAdd = { expirationEditing = null; expirationAdding = true },
                                onEdit = { row -> expirationAdding = false; expirationEditing = row },
                            )
                            DashKey.ROUTE_OPTIMIZER -> RouteOptimizerWidget(route)
                            DashKey.EXPENSE_LOG -> ExpenseLogWidget(expenses)
                            DashKey.SUPPLIES -> SuppliesWidget(
                                supplies,
                                onAdjustSupply,
                                onAdd = { supplyEditing = null; supplyAdding = true },
                                onEdit = { row -> supplyAdding = false; supplyEditing = row },
                            )
                        }
                        }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
        }

        // 17.3: in edit mode, offer any hidden cards for re-adding.
        if (editing) {
            val hidden = hiddenKeysFor(shown, isAuntie)
            if (hidden.isNotEmpty()) {
                DenPanel(title = "Hidden cards", subtitle = "Add a card back to your dashboard.") {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        hidden.forEach { k ->
                            GhostButton(label = dashLabel(k), onClick = { applyLayout(showWidget(shown, k)) })
                        }
                    }
                }
            }
        }
    }
}

/** Human label for a dashboard widget key (edit chrome + hidden strip). */
internal fun dashLabel(key: DashKey): String = when (key) {
    DashKey.STATS -> "Stats"
    DashKey.TODAYS_PACK -> "Today's Pack"
    DashKey.KINTALES -> "KinTales"
    DashKey.CASH_FLOW -> "Cash Flow"
    DashKey.GATEKEEPER -> "Gatekeeper"
    DashKey.WEATHER_WATCHDOG -> "Weather Watchdog"
    DashKey.HEAT_INDEX -> "Heat Stroke Index"
    DashKey.WEEKLY_CAPACITY -> "Weekly capacity"
    DashKey.OVERDUE_TRACKER -> "Overdue visits"
    DashKey.PET_BREAKDOWN -> "Kin by type"
    DashKey.FREQUENT_FLYERS -> "Frequent flyers"
    DashKey.HOLIDAY_RUNWAY -> "Holiday runway"
    DashKey.UNREAD_MESSAGES -> "Unread messages"
    DashKey.SAFEBOX -> "Key & code safebox"
    DashKey.CARE_FLAGS -> "Care flags"
    DashKey.EXPIRATIONS -> "Expiration countdown"
    DashKey.ROUTE_OPTIMIZER -> "Route optimizer"
    DashKey.EXPENSE_LOG -> "Expense quick-log"
    DashKey.SUPPLIES -> "Supplies tracker"
}

/** Den tone for a [WeatherRisk] level. */
private fun weatherRiskTone(risk: WeatherRisk): AuntieStatusTone = when (risk) {
    WeatherRisk.Ok -> AuntieStatusTone.Success
    WeatherRisk.Caution -> AuntieStatusTone.Orange
    WeatherRisk.High -> AuntieStatusTone.Orange
    WeatherRisk.Danger -> AuntieStatusTone.Purple
}

private fun weatherRiskLabel(risk: WeatherRisk): String = when (risk) {
    WeatherRisk.Ok -> "OK"
    WeatherRisk.Caution -> "Caution"
    WeatherRisk.High -> "High"
    WeatherRisk.Danger -> "Danger"
}

/** Handles the weather widget's load / error (fail-loud) / ready states. */
@Composable
private fun WeatherWidgetBody(state: WriteResult<LocalWeather>?, content: @Composable (LocalWeather) -> Unit) {
    when (state) {
        null -> EmptyHint("Loading weather…")
        is WriteResult.Err -> {
            val msg = if (state.message.contains("weather_location_not_set")) {
                "Set your weather area (city, metro, or ZIP) in Settings to enable weather."
            } else {
                "Couldn't load weather: ${state.message}"
            }
            EmptyHint(msg, error = true)
        }
        is WriteResult.Ok -> content(state.value)
    }
}

/** City + current temp + short forecast line shared by both weather widgets. */
@Composable
private fun WeatherHeadRow(w: LocalWeather) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column {
            Text(
                listOf(w.city, w.state).filter { it.isNotBlank() }.joinToString(", ").ifBlank { "Local" },
                style = AuntieTheme.typography.bodyMedium,
                color = AuntieTheme.colors.textPrimary,
            )
            if (w.shortForecast.isNotBlank()) {
                Text(w.shortForecast, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
            }
        }
        Text(
            w.tempF?.let { "$it°F" } ?: "no reading",
            style = AuntieTheme.typography.headlineSmall,
            color = AuntieTheme.colors.textPrimary,
        )
    }
}

/** A labelled, tone-coloured risk pill row. */
@Composable
private fun WeatherRiskRow(label: String, risk: WeatherRisk) {
    val tone = weatherRiskTone(risk)
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textDim)
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(tone.color(AuntieTheme.colors).copy(alpha = 0.16f))
                .padding(horizontal = 12.dp, vertical = 4.dp),
        ) {
            Text(weatherRiskLabel(risk), style = AuntieTheme.typography.labelMedium, color = tone.color(AuntieTheme.colors))
        }
    }
}

/** One labelled money row for the Cash Flow widget. */
@Composable
private fun CashFlowRow(label: String, value: String, tone: AuntieStatusTone, onOpen: (() -> Unit)? = null) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .then(if (onOpen != null) Modifier.clickable(onClick = onOpen) else Modifier)
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textDim)
        Text(value, style = AuntieTheme.typography.titleMedium, color = tone.color(AuntieTheme.colors))
    }
}

/** [kinfolkId] (#2002) is the household the Gatekeeper row opens; blank when the visits carried none. */
data class HouseholdGap(val household: String, val daysSinceLastVisit: Int, val kinfolkId: String = "")

/**
 * Gatekeeper widget logic: per-household days since the last COMPLETED visit,
 * longest gap first. Parses the visit date off completedAt (else startTime); a
 * household with no parseable completed visit, or a future date, is dropped.
 */
internal fun householdVisitGaps(
    sessions: List<KinCareSession>,
    todayIso: String,
    limit: Int = 5,
): List<HouseholdGap> {
    val today = runCatchingCancellable { kotlinx.datetime.LocalDate.parse(todayIso) }.getOrNull() ?: return emptyList()
    return sessions
        .filter { it.status.uppercase() == "COMPLETED" }
        .groupBy { it.kinfolkId.ifBlank { it.kinfolkName } }
        .mapNotNull { (_, group) ->
            val name = group.firstOrNull { it.kinfolkName.isNotBlank() }?.kinfolkName ?: return@mapNotNull null
            val kinfolkId = group.first().kinfolkId.trim()
            val lastDate = group
                .mapNotNull { s ->
                    runCatchingCancellable { kotlinx.datetime.LocalDate.parse(businessDayOf(s.completedAt.ifBlank { s.startTime }, businessTimeZone())) }.getOrNull()
                }
                .maxOrNull() ?: return@mapNotNull null
            val days = (today.toEpochDays() - lastDate.toEpochDays()).toInt()
            if (days < 0) null else HouseholdGap(name, days, kinfolkId)
        }
        .sortedByDescending { it.daysSinceLastVisit }
        .take(limit)
}

/** 17.3 edit-mode header on each dashboard widget: reorder / resize / hide. */
@Composable
private fun WidgetEditBar(
    label: String,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    isWide: Boolean,
    resizable: Boolean,
    onUp: () -> Unit,
    onDown: () -> Unit,
    onToggleSize: () -> Unit,
    onHide: () -> Unit,
) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.surface)
            .border(AuntieTheme.dims.borderHairline, c.border, RoundedCornerShape(12.dp))
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(label, style = AuntieTheme.typography.labelLarge, color = c.textPrimary, modifier = Modifier.weight(1f))
        AuntieIconButton(icon = Lucide.ArrowUp, contentDescription = "Move $label up", onClick = onUp, size = 30.dp, enabled = canMoveUp)
        AuntieIconButton(icon = Lucide.ArrowDown, contentDescription = "Move $label down", onClick = onDown, size = 30.dp, enabled = canMoveDown)
        if (resizable) {
            GhostButton(label = if (isWide) "Wide" else "Compact", onClick = onToggleSize)
        }
        AuntieIconButton(icon = Lucide.EyeOff, contentDescription = "Hide $label", onClick = onHide, size = 30.dp, destructive = true)
    }
}

/** A single visit row in Today's Pack: tinted paw avatar, name + service,
 *  service pill, time + status. */
@Composable
private fun VisitRow(session: KinCareSession, onClick: () -> Unit) {
    val c = AuntieTheme.colors
    // #1592: the KinCare's name and that name's tone, never the stored `visit_60`.
    val catalog = LocalServiceCatalog.current
    val tone = bookingServiceTone(session.serviceType, catalog)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(13.dp))
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(13.dp),
    ) {
        AuntieIconTile(icon = Lucide.PawPrint, tone = tone, size = 38.dp)
        Column(Modifier.weight(1f)) {
            Text(
                session.kinfolkName.ifBlank { "Kinfolk" },
                style = AuntieTheme.typography.titleSmall, color = c.textPrimary,
            )
            Text(
                catalog.nameOf(session.serviceType),
                style = AuntieTheme.typography.bodySmall, color = c.textDim,
            )
        }
        BookingServicePill(session.serviceType, catalog)
        Spacer(Modifier.width(4.dp))
        Column(horizontalAlignment = Alignment.End) {
            Text(formatTime(session.startTime), style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
            Text(statusLabel(session.status), style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }
    }
}

/**
 * YYYY-MM-DD of the Monday that begins the current local week. Used as the lower
 * bound for the "This week $" revenue window (weeklyRevenue takes Monday..today).
 */
@OptIn(ExperimentalTime::class)
private fun localWeekStartIso(): String {
    val zone = TimeZone.currentSystemDefault()
    val today = Clock.System.todayIn(zone)
    val monday = today.plus(-(today.dayOfWeek.isoDayNumber - 1), DateTimeUnit.DAY)
    return monday.toString()
}

/** A KinTales-pending tale row: colored mark, title, blurb, mono meta line. */
@Composable
private fun TaleRow(draft: GeneratedDraft, index: Int, onOpen: () -> Unit) {
    val c = AuntieTheme.colors
    val markTone = when (index % 3) { 0 -> c.primary; 1 -> c.secondary; else -> c.accent }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(13.dp))
            .background(c.surfaceGlass)
            .border(AuntieTheme.dims.borderHairline, c.border, RoundedCornerShape(13.dp))
            // #1563: the row opens its draft. It used to do nothing.
            .clickable(onClickLabel = "Open draft", onClick = onOpen)
            .padding(13.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Box(Modifier.width(4.dp).height(40.dp).clip(RoundedCornerShape(4.dp)).background(markTone))
        Column(Modifier.weight(1f)) {
            Text(
                draftTypeLabel(draft.type()),
                style = AuntieTheme.typography.titleSmall, color = c.textPrimary,
            )
            // item 6: blurb = first line of the real draft copy (was a redundant
            // second copy of kinfolkName, which then repeated in the meta line).
            Text(
                draft.body().lineSequence().firstOrNull { it.isNotBlank() }?.trim()?.let { cutWhole(it, 80) }
                    ?.ifBlank { null } ?: "No copy yet",
                style = AuntieTheme.typography.bodySmall, color = c.textDim,
                maxLines = 1,
            )
            Spacer(Modifier.height(5.dp))
            // item 6: meta = DRAFT · household (name appears ONCE now). createdOn
            // appended only when present (no fabricated relative time).
            Text(
                taleRowMeta(draft),
                style = AuntieTheme.typography.mono.copy(fontSize = 10.5.sp, letterSpacing = 0.4.sp),
                color = c.textFaint,
            )
        }
    }
}

/**
 * The Today's Pack overdue line: a real clickable row, because it navigates to
 * Auntie Time, where the same visits sit under the Overdue heading.
 */
@Composable
internal fun TodaysPackOverdueRow(label: String, onClick: () -> Unit) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 10.dp)
            .clip(RoundedCornerShape(12.dp))
            .border(1.dp, c.warning, RoundedCornerShape(12.dp))
            .background(c.warning.copy(alpha = 0.12f))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Lucide.CalendarClock, contentDescription = null, tint = c.warning, modifier = Modifier.size(18.dp))
        Text(label, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
    }
}

/**
 * The mono meta line of a "KinTales pending" row: DRAFT, the household, the day.
 * #1598 ruling (2026-11-05): a written but unsent KinTale is a "Draft"
 * everywhere, Home included. Every row is unsent ([draftsAwaitingReview]), so
 * the word is constant; the stored status printed PENDING or GENERATED and
 * disagreed with KinTales > Drafts. Pure; tested.
 */
internal fun taleRowMeta(
    draft: GeneratedDraft,
    zone: kotlinx.datetime.TimeZone = kotlinx.datetime.TimeZone.currentSystemDefault(),
): String = buildString {
    append("DRAFT")
    if (draft.household().isNotBlank()) append(" · ${draft.household()}")
    // #2914: "Nov 10, 2026", not the first ten characters of the stored stamp.
    com.tribetails.auntieos.web.ui.AdminTime.stampDay(draft.created(), zone)?.let { append(" · $it") }
}
/**
 * #1850: the line under "KinTales to review": what its number counts, never a
 * second, different count beside it.
 */
fun kinTalesReviewTrend(pending: Int): String =
    if (pending == 0) "all caught up" else "drafts waiting to send"
/** #1850: "Newest 4 of 12 drafts." under KinTales pending when it draws fewer than are waiting. */
fun pendingShownLine(shown: Int, total: Int): String? =
    if (total > shown) "Newest $shown of $total drafts." else null
