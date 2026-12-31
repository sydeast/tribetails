package com.tribetails.auntieos.ui.home

import com.tribetails.auntieos.domain.AdminTime
import com.composables.icons.lucide.*
import com.composables.icons.lucide.Lucide
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.ui.draw.alpha
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tribetails.auntieos.data.model.Draft
import com.tribetails.auntieos.data.model.VisitStatus
import com.tribetails.auntieos.domain.cutWhole
import com.tribetails.auntieos.ui.branding.brandIdentity
import com.tribetails.auntieos.ui.admin.ServiceCatalog
import com.tribetails.auntieos.ui.admin.bookingServiceTone
import com.tribetails.auntieos.ui.admin.draftTypeLabel
import com.tribetails.auntieos.ui.admin.overdueOnAuntieTime
import com.tribetails.auntieos.ui.admin.serviceCatalog
import com.tribetails.auntieos.ui.branding.homeHeading
import com.tribetails.auntieos.ui.components.*
import com.tribetails.auntieos.domain.ClockStep
import com.tribetails.auntieos.ui.admin.ClockStepWarningDialog
import com.tribetails.auntieos.ui.admin.UndoDepartedButton
import com.tribetails.auntieos.ui.admin.clockStepWarningFor
import com.tribetails.auntieos.ui.components.AuntiePullRefresh
import com.tribetails.auntieos.ui.components.AuntieScreenScaffold
import com.tribetails.auntieos.ui.components.AnimatedMeshBackground
import com.tribetails.auntieos.ui.components.AuntieIconTile
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.DenPanel
import com.tribetails.auntieos.ui.components.DenScreenHeading
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.components.ServicePill
import com.tribetails.auntieos.ui.components.StatCard
import com.tribetails.auntieos.ui.components.StatusToast
import com.tribetails.auntieos.ui.components.ToastKind
import com.tribetails.auntieos.ui.components.SlideInCard
import com.tribetails.auntieos.ui.components.denCurrentHour
import com.tribetails.auntieos.ui.components.formatTime
import com.tribetails.auntieos.ui.components.greetingForHour
import com.tribetails.auntieos.ui.components.statusLabel
import com.tribetails.auntieos.ui.theme.*
import com.tribetails.auntieos.ui.theme.AuntieTheme
import kotlin.math.roundToInt

/**
 * Den-redesign Home dashboard (Android), ported from the web counterpart at
 * web/.../screens/home/HomeScreen.kt: a date kicker + time-aware serif greeting
 * (DenScreenHeading), a stat row, then a "Today's Pack" + "KinTales pending"
 * pair built from the shared Den component kit.
 *
 * Phone-width layout differs from web: the four stat cards wrap into a 2x2 grid
 * and the two panels stack vertically instead of sitting side by side.
 *
 * VM-state mapping (HomeUiState): Today's pack = todayVisits.size; KinTales to
 * review = pendingDraftCount; "Kin in care" = kinCount (no open-bookings stream
 * exists in the Android VM, so the web's "Open bookings" card is replaced with
 * an honest kin count rather than inventing a stream); Kinfolk = kinfolkCount.
 *
 * All visit lifecycle wiring, GPS, and notifier calls are preserved verbatim;
 * only the surrounding surface is restyled to the Den layout.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(
    viewModel: HomeViewModel,
    onNavigateToCommunicate: () -> Unit,
    onNavigateToCalls: () -> Unit,
    onNavigateToAuntieTime: () -> Unit = {},
    onNavigateToKinInCare: () -> Unit = {},
    onNavigateToInvoices: () -> Unit = {},
    /** #2899: Invoices on its Open tab, the ones Cash Flow's Outstanding counts. */
    onNavigateToOpenInvoices: () -> Unit = onNavigateToInvoices,
    onWriteKinTale: (sessionId: String) -> Unit,
    onLiveTrack: (sessionId: String, kinfolkId: String, kinfolkName: String) -> Unit = { _, _, _ -> },
    onViewRoute: (routeId: String, kinfolkName: String) -> Unit = { _, _ -> },
    /**
     * #1563: open one stored draft in Communicate for review, send or delete.
     * Each "KinTales pending" row opens its own; "Review & send tales" opens the
     * newest. Both used to open a blank Communicate with no draft loaded.
     */
    onOpenDraft: (draftId: String) -> Unit = { onNavigateToCommunicate() },
    /** #2002: a Today's Pack card's header opens that visit's detail. */
    onOpenVisit: (sessionId: String) -> Unit = {},
    /** #2002: a Gatekeeper row opens that household's profile. */
    onOpenHousehold: (kinfolkId: String) -> Unit = {},
) {
    val state by viewModel.uiState.collectAsState()
    val context = LocalContext.current

    // 17.2 Branding: resolve the operator's Home heading + brand identity off the
    // loaded settings (blank fields fall back to the shipped defaults).
    val heading = homeHeading(state.businessSettings, greetingForHour(denCurrentHour()))
    val brand = brandIdentity(state.businessSettings)

    // 17.3 Dashboard: resolved widget layout (empty -> default = today's exact set).
    // On a phone the cards stack full-width in order; reorder + hide are the mobile
    // customizations (size is a wide-screen/web concern, preserved on round-trip).
    // An Auntie never sees money (admin web, #2208): the owner's cards are kept off
    // her board and out of Hidden cards, and the revenue tile is not drawn. Until the
    // role is read the board is drawn as hers, so nothing of the owner's is painted
    // and then taken back, and no money read starts.
    val ownerView = state.isAuntie == false
    val dashboard = dashboardForViewer(resolvedDashboard(state.dashboardWidgets), isAuntie = !ownerView)
    var editing by remember { mutableStateOf(false) }

    // W16/W17: fetch weather only when a weather widget is on the dashboard.
    val showsWeather = dashboard.any { it.key == DashKey.WEATHER_WATCHDOG || it.key == DashKey.HEAT_INDEX }
    LaunchedEffect(showsWeather) { if (showsWeather) viewModel.loadWeather() }
    // AO-38: load conversations only while the Unread Messages widget is shown.
    val showsUnread = dashboard.any { it.key == DashKey.UNREAD_MESSAGES }
    LaunchedEffect(showsUnread) { if (showsUnread) viewModel.loadConversations() }
    // AO-36: load the kinfolk list only while the Safebox widget is shown.
    val showsSafebox = dashboard.any { it.key == DashKey.SAFEBOX }
    LaunchedEffect(showsSafebox) { if (showsSafebox) viewModel.loadSafeboxKinfolk() }
    // AO-39/40/41/35: load each callable-backed widget's data only while it is shown.
    val showsExpirations = dashboard.any { it.key == DashKey.EXPIRATIONS }
    LaunchedEffect(showsExpirations) { if (showsExpirations) viewModel.loadExpirations() }
    val showsExpenses = dashboard.any { it.key == DashKey.EXPENSE_LOG }
    LaunchedEffect(showsExpenses) { if (showsExpenses) viewModel.loadExpenses() }
    val showsSupplies = dashboard.any { it.key == DashKey.SUPPLIES }
    LaunchedEffect(showsSupplies) { if (showsSupplies) viewModel.loadSupplies() }
    val showsRoute = dashboard.any { it.key == DashKey.ROUTE_OPTIMIZER }
    LaunchedEffect(showsRoute) { if (showsRoute) viewModel.loadRoute() }

    // #2285: the Supplies and Expiration cards' add/edit forms.
    state.supplyEditor?.let { editor ->
        SupplyEditorDialog(
            editor = editor,
            onDismiss = { viewModel.closeSupplyEditor() },
            onSave = { name, unit, onHand, par -> viewModel.saveSupply(name, unit, onHand, par) },
        )
    }
    state.expirationEditor?.let { editor ->
        ExpirationEditorDialog(
            editor = editor,
            households = state.expirationHouseholds,
            onDismiss = { viewModel.closeExpirationEditor() },
            onSave = { label, dateIso, kind, kinfolkId -> viewModel.saveExpiration(label, dateIso, kind, kinfolkId) },
        )
    }

    AuntieScreenScaffold(
        title = null,
        backgroundFullBleed = true,
    ) {
    Box(modifier = Modifier.fillMaxSize()) {
        AnimatedMeshBackground()
        AuntiePullRefresh(
            isRefreshing = state.isLoading,
            onRefresh = { viewModel.load() },
        ) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
            contentPadding = PaddingValues(vertical = 24.dp)
        ) {

        // ── 17.2 brand block: shows once the operator sets a logo. Android has no
        // persistent nav rail (the web rail carries the brand there), so the logo
        // gets its home here, above the greeting. AuntieAvatar falls back to the
        // PawPrint glyph on a broken URL (fail-visible, never an empty hole).
        if (brand.logoUrl.isNotBlank()) {
            item {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    AuntieAvatar(
                        imageUrl = brand.logoUrl,
                        glyph = Lucide.PawPrint,
                        size = 40.dp,
                        shape = RoundedCornerShape(14.dp),
                        gradientSeed = brand.wordmark,
                    )
                    Column {
                        Text(
                            brand.wordmark,
                            style = AuntieTheme.typography.headlineSmall,
                            color = AuntieTheme.colors.textPrimary,
                        )
                        Text(
                            brand.tagline,
                            style = AuntieTheme.typography.bodySmall,
                            color = AuntieTheme.colors.textDim,
                        )
                    }
                }
            }
        }

        // ── heading: date kicker + time-aware serif greeting ──────────────
        item {
            DenScreenHeading(
                // #2001: cancelled visits are not on the books.
                kicker = todayPackCounts(state.todayVisits.map { it.session.status }).visits.let { n ->
                    "Today · $n visit${if (n == 1) "" else "s"} on the books"
                },
                title = heading.title,
                accentTail = heading.accentTail,
                trailing = {
                    if (!state.isLoading) {
                        GhostButton(
                            label = if (editing) "Done" else "Customize",
                            onClick = { editing = !editing },
                        )
                    }
                },
            )
        }

        // Offline banner
        if (state.isOffline) {
            item {
                OfflineBanner(onRetry = viewModel::load)
            }
        }

        if (!state.actionError.isNullOrBlank()) {
            item {
                OfflineBanner(
                    message = state.actionError.orEmpty(),
                    onRetry = {
                        viewModel.clearActionError()
                        viewModel.load()
                    }
                )
            }
        }

        // ISSUE #582: what the arrival-location check found. NOT an error tone
        // and no retry button, because the arrival landed in every case this
        // can report — a retry would offer to redo something that worked. It is
        // a warning, dismissible, and it is only ever raised while the operator
        // requires verification. `Warning` rather than `Error` for the same
        // reason: even the out-of-radius case leaves a recorded arrival behind,
        // it just leaves one the visit cannot be completed on.
        // #1794: what the household was told about the last clock tap. Never an
        // error: the visit moved either way, so there is nothing to retry here.
        if (!state.visitNotice.isNullOrBlank()) {
            item {
                AuntieBanner(
                    tone = if (state.visitNoticeSent) AuntieBannerTone.Success else AuntieBannerTone.Warning,
                    title = if (state.visitNoticeSent) "Household notified" else "Household not notified",
                    onDismiss = viewModel::clearVisitNotice,
                ) {
                    Text(
                        state.visitNotice.orEmpty(),
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.textPrimary,
                    )
                }
            }
        }

        if (!state.arrivalCheckNotice.isNullOrBlank()) {
            item {
                AuntieBanner(
                    tone = AuntieBannerTone.Warning,
                    title = "Arrival recorded",
                    onDismiss = viewModel::clearArrivalCheckNotice,
                ) {
                    Text(
                        state.arrivalCheckNotice.orEmpty(),
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.textPrimary,
                    )
                }
            }
        }

        // #1798: a visit Home could not mark Completed on its own. Its Complete
        // button on the card still works; this says why the automatic try stopped.
        state.autoCompleteRefusals.forEach { refusal ->
            item(key = "autoCompleteRefusal_${refusal.sessionId}") {
                AuntieBanner(
                    tone = AuntieBannerTone.Warning,
                    title = "Visit not completed",
                    onDismiss = { viewModel.dismissAutoCompleteRefusal(refusal.sessionId) },
                ) {
                    Text(
                        refusal.message,
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.textPrimary,
                    )
                }
            }
        }
        if (!state.isOffline) {
            // 17.3 Dashboard: render the widgets in the operator's saved order; hidden
            // widgets are omitted. On a phone everything stacks full-width. In edit mode
            // each widget gets a reorder/hide bar; hidden widgets are offered below.
            dashboard.forEach { w ->
                val idx = dashboard.indexOf(w)
                item(key = "dash_${w.key.name}") {
                    Column {
                        if (editing) {
                            WidgetEditBar(
                                label = dashLabel(w.key),
                                canMoveUp = idx > 0,
                                canMoveDown = idx in 0 until dashboard.lastIndex,
                                // Every change carries the sentence Home announces for
                                // it. The transform runs once and both the tokens and
                                // the wording come off that one result, so the position
                                // read out is always the position saved.
                                onUp = {
                                    val next = moveWidgetUp(dashboard, idx)
                                    viewModel.saveDashboard(
                                        next.toTokens(),
                                        widgetMovedAnnouncement(next, w.key, movedUp = true),
                                    )
                                },
                                onDown = {
                                    val next = moveWidgetDown(dashboard, idx)
                                    viewModel.saveDashboard(
                                        next.toTokens(),
                                        widgetMovedAnnouncement(next, w.key, movedUp = false),
                                    )
                                },
                                onHide = {
                                    viewModel.saveDashboard(
                                        hideWidget(dashboard, w.key).toTokens(),
                                        widgetRemovedAnnouncement(w.key),
                                    )
                                },
                            )
                            Spacer(Modifier.height(8.dp))
                        }
                        // 17.3 alive-widgets: staggered entrance (rise + fade) per
                        // the widget's seat in the layout, mirror of web DashRevealItem.
                        DashRevealItem(index = idx) {
                        when (w.key) {
                            DashKey.STATS -> {
                                val loadingValue = if (state.isLoading) "…" else null
                                // #2001: cancelled visits counted apart, departed ones as under way.
                                val pack = todayPackCounts(state.todayVisits.map { it.session.status })
                                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                                        StatCard(
                                            label = "Today's pack",
                                            value = loadingValue ?: pack.visits.toString(),
                                            numericValue = if (state.isLoading) null else pack.visits.toDouble(),
                                            formatValue = { it.roundToInt().toString() },
                                            trend = todayPackTrend(pack),
                                            tone = AuntieStatusTone.Orange,
                                            feature = true,
                                            modifier = Modifier.weight(1.5f),
                                            onClick = onNavigateToAuntieTime,
                                        )
                                        StatCard(
                                            label = "KinTales to review",
                                            value = loadingValue ?: state.pendingDraftCount.toString(),
                                            numericValue = if (state.isLoading) null else state.pendingDraftCount.toDouble(),
                                            formatValue = { it.roundToInt().toString() },
                                            // #1850: what the number counts, not the list's row cap.
                                            trend = kinTalesReviewTrend(state.pendingDraftCount),
                                            tone = AuntieStatusTone.Teal,
                                            modifier = Modifier.weight(1f),
                                            onClick = {
                                                val newest = reviewTarget(state.recentDrafts)
                                                if (newest != null) onOpenDraft(newest) else onNavigateToCommunicate()
                                            },
                                        )
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                                        StatCard(
                                            label = "Kin in care",
                                            value = loadingValue ?: state.kinCount.toString(),
                                            numericValue = if (state.isLoading) null else state.kinCount.toDouble(),
                                            formatValue = { it.roundToInt().toString() },
                                            trend = "across all households",
                                            tone = AuntieStatusTone.Purple,
                                            modifier = Modifier.weight(1f),
                                            onClick = onNavigateToKinInCare,
                                        )
                                        // Admin web draws no revenue tile, and so no way into
                                        // Invoices, for an Auntie.
                                        if (ownerView) {
                                            StatCard(
                                                label = "This week",
                                                value = loadingValue ?: formatRevenue(state.weeklyRevenue),
                                                numericValue = if (state.isLoading) null else state.weeklyRevenue,
                                                formatValue = { formatRevenue(it) },
                                                trend = "paid invoices this week",
                                                tone = AuntieStatusTone.Success,
                                                modifier = Modifier.weight(1f),
                                                onClick = onNavigateToInvoices,
                                            )
                                        }
                                    }
                                }
                            }
                            DashKey.TODAYS_PACK -> DenPanel(
                                title = "Today's Pack",
                                subtitle = "Your visit run for the day.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                // #1590: late work belongs on the card that opens the day. The
                                // count is Auntie Time's own Overdue rule over the same session
                                // list, so it matches the heading the row opens.
                                val overdueCount = if (state.gapsLoaded && !state.isLoading) {
                                    // #2036: counted on the business's day, as the board counts it.
                                    com.tribetails.auntieos.data.model.businessZone(state.businessSettings.timeZone).let { zone ->
                                        overdueOnAuntieTime(
                                            state.allSessions,
                                            com.tribetails.auntieos.ui.admin.scheduling.businessToday(zone).toString(),
                                            zone,
                                        )
                                    }
                                } else 0
                                val overdueLabel = todaysPackOverdueLabel(overdueCount)
                                if (!state.isLoading && !state.gapsLoaded) {
                                    EmptyHint("Couldn't check for overdue visits.", error = true)
                                }
                                if (overdueLabel != null) {
                                    TodaysPackOverdueRow(overdueLabel, onNavigateToAuntieTime)
                                }
                                when {
                                    state.isLoading -> EmptyHint("Loading today's visits…")
                                    state.todayVisits.isEmpty() && overdueLabel != null ->
                                        EmptyHint("Nothing else on the books today.")
                                    state.todayVisits.isEmpty() ->
                                        EmptyHint("Nothing on the books today. Enjoy the quiet.")
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        state.todayVisits.forEach { card ->
                                            SlideInCard(visible = true) {
                                                TodayVisitCardView(
                                                    card = card,
                                                    catalog = state.businessSettings.serviceCatalog(),
                                                    zone = com.tribetails.auntieos.data.model.businessZone(state.businessSettings.timeZone),
                                                    defaultEtaMinutes = state.businessSettings.defaultEtaMinutes,
                                                    etaOptions = state.businessSettings.etaMinuteOptions,
                                                    actionPending = state.pendingActionSessionId == card.session.id,
                                                    onMyWay = { eta -> viewModel.onMyWay(card.session.id, eta) },
                                                    onArrived = { viewModel.arrived(card.session.id, context) },
                                                    onDeparted = { viewModel.departed(card.session.id, context) },
                                                    onWriteKinTale = { onWriteKinTale(card.session.id) },
                                                    onComplete = { viewModel.complete(card.session.id) },
                                                    onDepartureUndone = { viewModel.load() },
                                                    onOpen = { onOpenVisit(card.session.id) },
                                                    onLiveTrack = {
                                                        val s = card.session
                                                        onLiveTrack(s.id, s.kinfolkId, s.kinfolkName)
                                                    },
                                                    onViewRoute = {
                                                        val s = card.session
                                                        onViewRoute(s.visitRouteId, s.kinfolkName)
                                                    },
                                                )
                                            }
                                        }
                                    }
                                }
                                Spacer(Modifier.height(12.dp))
                                GhostButton(
                                    label = "View Calls",
                                    onClick = onNavigateToCalls,
                                    modifier = Modifier.fillMaxWidth(),
                                    leading = { Icon(Lucide.Phone, contentDescription = null, modifier = Modifier.size(16.dp)) },
                                )
                            }
                            DashKey.KINTALES -> DenPanel(
                                title = "KinTales pending",
                                subtitle = "KinTales waiting for your sign-off.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                when {
                                    state.isLoading -> EmptyHint("Loading drafts…")
                                    state.recentDrafts.isEmpty() -> EmptyHint("All caught up, no drafts waiting.")
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(11.dp)) {
                                        state.recentDrafts.take(4).forEachIndexed { i, d ->
                                            TaleRow(d, i, onOpen = { onOpenDraft(d.id) })
                                        }
                                        // #1850: say when the list draws fewer than the card counts.
                                        pendingShownLine(state.recentDrafts.take(4).size, state.pendingDraftCount)?.let {
                                            Text(
                                                text = it,
                                                style = AuntieTheme.typography.labelSmall,
                                                color = AuntieTheme.colors.textDim,
                                            )
                                        }
                                    }
                                }
                                Spacer(Modifier.height(14.dp))
                                PrimaryButton(
                                    label = "Review & send tales",
                                    onClick = {
                                        val newest = reviewTarget(state.recentDrafts)
                                        if (newest != null) onOpenDraft(newest) else onNavigateToCommunicate()
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                    leading = { Icon(Lucide.Pencil, contentDescription = null, modifier = Modifier.size(16.dp)) },
                                )
                            }
                            DashKey.CASH_FLOW -> DenPanel(
                                title = "Cash Flow",
                                subtitle = "Money in this week, and what's still owed.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                when {
                                    state.isLoading -> EmptyHint("Loading invoices…")
                                    !state.invoicesLoaded -> EmptyHint("Couldn't load invoices. Pull to refresh.")
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        // #2002: each figure opens Invoices, as the Revenue card does.
                                        CashFlowRow("Earned this week", formatMoney(state.weeklyRevenue), AuntieStatusTone.Success, onNavigateToInvoices)
                                        CashFlowRow(
                                            "Outstanding", formatMoney(state.outstandingTotal),
                                            if (state.outstandingTotal > 0.0) AuntieStatusTone.Orange else AuntieStatusTone.Success,
                                            onNavigateToOpenInvoices,
                                        )
                                        Text(
                                            "${state.outstandingCount} unpaid invoice${if (state.outstandingCount == 1) "" else "s"}",
                                            style = AuntieTheme.typography.bodySmall,
                                            color = AuntieTheme.colors.textDim,
                                        )
                                    }
                                }
                            }
                            DashKey.GATEKEEPER -> DenPanel(
                                title = "Gatekeeper",
                                subtitle = "Households going longest without a visit. Close the gaps.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                when {
                                    state.isLoading -> EmptyHint("Loading visits…")
                                    !state.gapsLoaded -> EmptyHint("Couldn't load visits. Pull to refresh.")
                                    state.visitGaps.isEmpty() -> EmptyHint("No completed visits yet to measure gaps.")
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        state.visitGaps.forEach { gap -> GatekeeperRow(gap, onOpenHousehold) }
                                    }
                                }
                            }
                            DashKey.WEATHER_WATCHDOG -> DenPanel(
                                title = "Weather Watchdog",
                                subtitle = "Pavement heat + active weather alerts before you walk.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                WeatherWidgetBody(state.weather) { w ->
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        WeatherHeadRow(w)
                                        WeatherRiskRow("Pavement / paw risk", pawBurnRisk(w.tempF))
                                        if (w.alerts.isEmpty()) {
                                            Text("No active NWS alerts.", style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                                        } else {
                                            w.alerts.take(2).forEach { a ->
                                                Text("⚠ ${a.event}", style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.error)
                                            }
                                        }
                                    }
                                }
                            }
                            DashKey.HEAT_INDEX -> DenPanel(
                                title = "Heat Stroke Index",
                                subtitle = "Temperature + humidity, read as a canine heat-risk level.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                WeatherWidgetBody(state.weather) { w ->
                                    val hi = heatIndexF(w.tempF, w.humidityPct)
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        WeatherHeadRow(w)
                                        WeatherKeyValueRow("Feels like", hi?.let { "$it°F" } ?: "no reading")
                                        WeatherRiskRow("Canine heat risk", canineHeatRisk(hi))
                                    }
                                }
                            }
                            // AO-24: A8 insight widgets (android parity). Hidden by default;
                            // the operator adds them from Customize. Data lives on the VM state.
                            DashKey.WEEKLY_CAPACITY -> DenPanel(
                                title = "Weekly capacity",
                                subtitle = "This week's visits vs your busiest recent week.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                if (state.isLoading) EmptyHint("Loading visits…")
                                else WeeklyCapacityWidget(
                                    state.allSessions,
                                    com.tribetails.auntieos.ui.admin.businessTodayIso(state.businessSettings.timeZone),
                                    com.tribetails.auntieos.data.model.businessZone(state.businessSettings.timeZone),
                                )
                            }
                            DashKey.OVERDUE_TRACKER -> DenPanel(
                                title = "Overdue visits",
                                subtitle = "Visits more than a day past their date that nobody started, the same list as Overdue on Auntie Time.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                if (state.isLoading) EmptyHint("Loading visits…")
                                // #2095: "now" is the instant it is, never a bare date: the
                                // overdue test compares instants, and a date reads as nothing.
                                else OverdueVisitsWidget(
                                    state.allSessions,
                                    java.time.Instant.now().toString(),
                                    state.businessSettings.serviceCatalog(),
                                    com.tribetails.auntieos.data.model.businessZone(state.businessSettings.timeZone),
                                )
                            }
                            DashKey.PET_BREAKDOWN -> DenPanel(
                                title = "Kin by type",
                                subtitle = "Who's in the pack, by species.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                if (state.isLoading) EmptyHint("Loading the pack…")
                                else PetBreakdownWidget(state.kin)
                            }
                            DashKey.FREQUENT_FLYERS -> DenPanel(
                                title = "Frequent flyers",
                                subtitle = "Your most-visited households over the last 90 days.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                if (state.isLoading) EmptyHint("Loading visits…")
                                else FrequentFlyersWidget(
                                    state.allSessions,
                                    com.tribetails.auntieos.ui.admin.businessTodayIso(state.businessSettings.timeZone),
                                    com.tribetails.auntieos.data.model.businessZone(state.businessSettings.timeZone),
                                )
                            }
                            DashKey.HOLIDAY_RUNWAY -> DenPanel(
                                title = "Holiday runway",
                                subtitle = "The next big holidays for Kin care and what's already booked.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                if (state.isLoading) EmptyHint("Loading visits…")
                                else HolidayRunwayWidget(
                                    state.allSessions,
                                    com.tribetails.auntieos.ui.admin.businessTodayIso(state.businessSettings.timeZone),
                                    com.tribetails.auntieos.data.model.businessZone(state.businessSettings.timeZone),
                                )
                            }
                            DashKey.UNREAD_MESSAGES -> DenPanel(
                                title = "Unread Kinfolk messages",
                                subtitle = "Threads you have not opened yet, newest first.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                UnreadMessagesWidget(state.conversations)
                            }
                            DashKey.SAFEBOX -> DenPanel(
                                title = "Key & code safebox",
                                subtitle = "Access notes for your next visit only.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                SafeboxWidget(
                                    sessions = state.allSessions,
                                    sessionsLoading = state.isLoading,
                                    kinfolkResult = state.safeboxKinfolk,
                                    nowIso = java.time.Instant.now().toString(),
                                    catalog = state.businessSettings.serviceCatalog(),
                                    zone = com.tribetails.auntieos.data.model.businessZone(state.businessSettings.timeZone),
                                )
                            }
                            DashKey.CARE_FLAGS -> DenPanel(
                                title = "Care flags",
                                subtitle = "Reactive, medication, and feeding notes for today's kin.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                // #2538: cards read only for households whose visits store an id no record has.
                                val cardHouseholds = remember(state.allSessions, state.kin) {
                                    com.tribetails.auntieos.domain.householdsWithUnknownIds(
                                        state.allSessions.map { it.kinfolkId to it.kinIds },
                                        state.kin.map { it.id }.toSet(),
                                    )
                                }
                                val cardLinks by produceState(emptyMap<String, String>(), cardHouseholds) {
                                    value = if (cardHouseholds.isEmpty()) emptyMap() else viewModel.cardLinksFor(cardHouseholds)
                                }
                                CareFlagsWidget(
                                    sessions = state.allSessions,
                                    kin = state.kin,
                                    isLoading = state.isLoading,
                                    todayIso = java.time.LocalDate.now().toString(),
                                    cardLinks = cardLinks,
                                )
                            }
                            DashKey.EXPIRATIONS -> DenPanel(
                                title = "Expiration countdown",
                                subtitle = "Gate codes, vet records, and cards coming due.",
                                modifier = Modifier.fillMaxWidth(),
                                // #2285: Add sits in the heading, outside the empty state.
                                trailing = { GhostButton(label = "Add expiration", onClick = { viewModel.openExpirationEditor(null) }) },
                            ) {
                                ExpirationsWidget(
                                    state.expirations,
                                    java.time.LocalDate.now().toString(),
                                    onEdit = { row -> viewModel.openExpirationEditor(row) },
                                )
                            }
                            DashKey.ROUTE_OPTIMIZER -> DenPanel(
                                title = "Route optimizer",
                                subtitle = "Today's visits in the shortest drive order.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                RouteOptimizerWidget(state.route)
                            }
                            DashKey.EXPENSE_LOG -> DenPanel(
                                title = "Expense quick-log",
                                subtitle = "This week and month, plus your latest expenses.",
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                ExpenseLogWidget(state.expenses)
                            }
                            DashKey.SUPPLIES -> DenPanel(
                                title = "Supplies tracker",
                                subtitle = "What's running low against its reorder par.",
                                modifier = Modifier.fillMaxWidth(),
                                // #2285: Add sits in the heading, outside the empty state.
                                trailing = { GhostButton(label = "Add supply", onClick = { viewModel.openSupplyEditor(null) }) },
                            ) {
                                SuppliesWidget(
                                    state.supplies,
                                    onAdjust = { id -> viewModel.adjustSupply(id) },
                                    onEdit = { row -> viewModel.openSupplyEditor(row) },
                                )
                            }
                        }
                        }
                    }
                }
            }

            // 17.3: in edit mode, offer hidden cards for re-adding.
            if (editing) {
                val hidden = hiddenKeysFor(dashboard, isAuntie = !ownerView)
                if (hidden.isNotEmpty()) {
                    item(key = "dash_hidden") {
                        DenPanel(title = "Hidden cards", subtitle = "Add a card back to your dashboard.") {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                hidden.forEach { k ->
                                    GhostButton(
                                        label = dashLabel(k),
                                        onClick = {
                                            val next = showWidget(dashboard, k)
                                            viewModel.saveDashboard(
                                                next.toTokens(),
                                                widgetAddedAnnouncement(next, k),
                                            )
                                        },
                                        modifier = Modifier.fillMaxWidth(),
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

        // 17.3 Dashboard: the live region that narrates reorder / hide / add. It sits
        // OUTSIDE the LazyColumn on purpose, so it is mounted from the first frame and
        // is never recycled away mid-announcement.
        DashboardAnnouncer(state.dashboardAnnouncement)

        // 17.3 Dashboard: a save that did not land. The board has already been put back
        // to the layout the server confirmed, so this only has to say so; there is no
        // retry, because the next move saves normally.
        StatusToast(
            visible   = state.dashboardError != null,
            message   = state.dashboardError.orEmpty(),
            kind      = ToastKind.Error,
            onDismiss = viewModel::clearDashboardError,
            modifier  = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 16.dp, start = 16.dp, end = 16.dp),
        )
    }
    }
}

/**
 * 17.3 Dashboard: the polite live region Home narrates layout changes through.
 *
 * Present from the first frame and never conditional, because a live region added
 * at the same moment its text arrives is not announced: TalkBack has nothing to
 * observe a change against. It draws nothing. The contentDescription is the whole
 * point of it, and an empty one says nothing, which is the resting state.
 */
@Composable
internal fun DashboardAnnouncer(announcement: String, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .size(1.dp)
            .semantics {
                liveRegion = LiveRegionMode.Polite
                contentDescription = announcement
            },
    )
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

/** Load / error (fail-loud) / ready states for a weather widget. */
@Composable
private fun WeatherWidgetBody(
    state: Result<com.tribetails.auntieos.data.model.LocalWeather>?,
    content: @Composable (com.tribetails.auntieos.data.model.LocalWeather) -> Unit,
) {
    when {
        state == null -> EmptyHint("Loading weather…")
        state.isFailure -> {
            val msg = state.exceptionOrNull()?.message.orEmpty()
            val shown = if (msg.contains("weather_location_not_set")) {
                "Set your weather area (city, metro, or ZIP) in Settings to enable weather."
            } else {
                "Couldn't load weather: ${msg.ifBlank { "unknown error" }}"
            }
            EmptyHint(shown)
        }
        else -> content(state.getOrThrow())
    }
}

@Composable
private fun WeatherHeadRow(w: com.tribetails.auntieos.data.model.LocalWeather) {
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

@Composable
private fun WeatherKeyValueRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textDim)
        Text(value, style = AuntieTheme.typography.titleMedium, color = AuntieTheme.colors.textPrimary)
    }
}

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

/**
 * 17.3 edit-mode header on each dashboard widget: reorder / hide.
 *
 * No resize control, deliberately: a phone board is one column, so compact versus
 * wide is a wide-screen concern. The size still round-trips through the model, so
 * a size set on the web is preserved here rather than flattened.
 *
 * The bounds arrive as [canMoveUp] / [canMoveDown] rather than being worked out
 * here, and a control that cannot act is genuinely disabled. The model's move
 * helpers are no-ops out of bounds, so a live button at the top of the board would
 * announce a move that never happened.
 */
@Composable
internal fun WidgetEditBar(
    label: String,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onUp: () -> Unit,
    onDown: () -> Unit,
    onHide: () -> Unit,
) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.surface)
            .border(AuntieTheme.dims.borderHairline, c.border, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(label, style = AuntieTheme.typography.labelSmall, color = c.textPrimary, modifier = Modifier.weight(1f))
        EditCtl(Lucide.ArrowUp, "Move $label up", canMoveUp, onUp)
        EditCtl(Lucide.ArrowDown, "Move $label down", canMoveDown, onDown)
        EditCtl(Lucide.EyeOff, "Hide $label", true, onHide)
    }
}

/**
 * One control in the widget edit bar.
 *
 * `clickable(enabled = ...)` rather than dropping the modifier when unavailable.
 * Omitting it only removed the tap: the node stayed focusable and TalkBack still
 * read it as a live button, so the top card's "move up" announced itself as
 * something the operator could do and then did nothing. Passing `enabled` makes it
 * genuinely disabled: Compose marks the node disabled, so it is announced as
 * unavailable, and drops it from focus traversal, so keyboard and D-pad skip it.
 * The 35% alpha stays, as the visual half of the same statement.
 */
@Composable
internal fun EditCtl(icon: ImageVector, desc: String, enabled: Boolean, onClick: () -> Unit) {
    val c = AuntieTheme.colors
    Box(
        modifier = Modifier
            .size(32.dp)
            .clip(RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .alpha(if (enabled) 1f else 0.35f),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = desc, tint = c.textDim, modifier = Modifier.size(18.dp))
    }
}

/** One labelled money row for the Cash Flow widget (mirror of web CashFlowRow). */
@Composable
private fun CashFlowRow(label: String, value: String, tone: AuntieStatusTone, onOpen: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClickLabel = "Open invoices", role = Role.Button, onClick = onOpen)
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textDim)
        Text(value, style = AuntieTheme.typography.titleMedium, color = tone.color(AuntieTheme.colors))
    }
}

/**
 * One Gatekeeper household row: name + days since the last completed visit,
 * tinted by urgency (>=14d red with a pulsing dot, >=7d orange, else green).
 */
@Composable
private fun GatekeeperRow(gap: com.tribetails.auntieos.domain.HouseholdGap, onOpen: (kinfolkId: String) -> Unit) {
    val gapColor = when {
        gap.daysSinceLastVisit >= 14 -> AuntieTheme.colors.error
        gap.daysSinceLastVisit >= 7 -> AuntieStatusTone.Orange.color(AuntieTheme.colors)
        else -> AuntieStatusTone.Success.color(AuntieTheme.colors)
    }
    // #2002: the row opens the household it names; a row with no household id has nowhere to go.
    val opens = gap.kinfolkId.isNotBlank()
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .then(
                if (opens) Modifier.clickable(onClickLabel = "Open household", role = Role.Button) { onOpen(gap.kinfolkId) }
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

/** Compact USD label with cents for the Cash Flow rows, e.g. 1280.5 -> "$1,280.50", 1280.0 -> "$1,280". Pure. */
internal fun formatMoney(amount: Double): String = com.tribetails.auntieos.domain.formatUsdCompact(amount)

/** Compact USD label for the weekly-revenue tile, e.g. 1280.0 -> "$1,280". Pure. */
internal fun formatRevenue(amount: Double): String {
    val rounded = kotlin.math.round(amount).toLong()
    val grouped = rounded.toString().reversed().chunked(3).joinToString(",").reversed()
    return "$$grouped"
}

@Composable
fun OfflineBanner(
    message: String = "Couldn't reach the server. Check your connection and tap retry.",
    onRetry: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(AuntieTheme.colors.error.copy(alpha = 0.12f))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(
            message,
            color = AuntieTheme.colors.error,
            style = AuntieTheme.typography.bodySmall,
            modifier = Modifier.weight(1f)
        )
        AuntieIconBtn(onClick = onRetry) {
            Icon(Lucide.RotateCcw, contentDescription = "Retry", tint = AuntieTheme.colors.error)
        }
    }
}

/** A KinTales-pending tale row: colored mark, type + recipient, mono meta line. */
@Composable
private fun TaleRow(draft: Draft, index: Int, onOpen: () -> Unit) {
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
                draftTypeLabel(draft.communicationType),
                style = AuntieTheme.typography.titleSmall, color = c.textPrimary,
            )
            // item 6: blurb = first line of the real draft copy (was a redundant
            // second copy of kinfolkName, which then repeated in the meta line).
            Text(
                draft.generatedCopy.lineSequence().firstOrNull { it.isNotBlank() }?.trim()?.let { cutWhole(it, 80) }
                    ?.ifBlank { null } ?: "No copy yet",
                style = AuntieTheme.typography.bodySmall, color = c.textDim,
                maxLines = 1,
            )
            Spacer(Modifier.height(5.dp))
            // item 6: meta = DRAFT · household (name once now) · createdOn when present.
            Text(
                taleRowMeta(draft),
                style = AuntieTheme.typography.mono.copy(fontSize = 10.5.sp, letterSpacing = 0.4.sp),
                color = c.textFaint,
            )
        }
    }
}

@Composable
private fun TodayVisitCardView(
    card: TodayVisitCard,
    /** #1592: the card names the KinCare, never the stored `visit_60`. */
    catalog: ServiceCatalog,
    /** #2039: the business clock an odd clock tap is judged on. */
    zone: java.time.ZoneId,
    defaultEtaMinutes: Int,
    etaOptions: List<Int>,
    actionPending: Boolean,
    onMyWay: (Int) -> Unit,
    onArrived: () -> Unit,
    onDeparted: () -> Unit,
    onWriteKinTale: () -> Unit,
    onComplete: () -> Unit,
    onLiveTrack: () -> Unit = {},
    onViewRoute: () -> Unit = {},
    /** #2250: the screen re-reads after an undone departure. */
    onDepartureUndone: () -> Unit = {},
    /** #2002: the header opens the visit; the step buttons below keep their own actions. */
    onOpen: () -> Unit = {},
) {
    val session = card.session
    val status = VisitStatus.fromStored(session.status) ?: VisitStatus.SCHEDULED
    val kinName = card.kinfolk?.displayName ?: session.kinfolkName.ifBlank { "Unknown Kinfolk" }
    val serviceName = catalog.nameOf(session.serviceType)
    val tone = bookingServiceTone(session.serviceType, catalog)

    var etaMinutes by remember(session.id) { mutableStateOf(defaultEtaMinutes) }
    // #2039: a tap that does not fit the booking asks first; one that fits
    // writes straight away, as it always has.
    var clockAsk by remember(session.id) { mutableStateOf<Pair<ClockStep, String>?>(null) }
    fun clockTap(step: ClockStep, write: () -> Unit) {
        val warning = clockStepWarningFor(step, session, zone)
        if (warning == null) write() else clockAsk = step to warning
    }
    clockAsk?.let { (step, warning) ->
        ClockStepWarningDialog(
            step = step,
            warning = warning,
            onConfirm = {
                clockAsk = null
                if (step == ClockStep.DEPARTED) onDeparted() else onArrived()
            },
            onDismiss = { clockAsk = null },
        )
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(13.dp))
            .background(AuntieTheme.colors.surfaceGlass)
            .border(AuntieTheme.dims.borderHairline, statusColor(status).copy(alpha = 0.4f), RoundedCornerShape(13.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        // Header row: paw avatar + name/service, service pill, time + status.
        // #2002: pressing it opens the visit.
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .clickable(onClickLabel = "Open visit", role = Role.Button, onClick = onOpen),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(13.dp),
        ) {
            AuntieIconTile(icon = Lucide.PawPrint, tone = tone, size = 38.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(kinName, style = AuntieTheme.typography.titleSmall, color = AuntieTheme.colors.textPrimary)
                Text(
                    serviceName,
                    style = AuntieTheme.typography.bodySmall,
                    color = AuntieTheme.colors.textDim
                )
            }
            ServicePill(serviceName, tone)
            Spacer(Modifier.width(4.dp))
            Column(horizontalAlignment = Alignment.End) {
                Text(formatTime(session.startTime, zone), style = AuntieTheme.typography.titleSmall, color = AuntieTheme.colors.textPrimary)
                Text(statusLabel(session.status), style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
            }
        }

        // Notes
        val noteText = listOfNotNull(
            session.notes.takeIf { it.isNotBlank() },
            session.kinfolkNotes.takeIf { it.isNotBlank() }?.let { "From kinfolk: $it" }
        ).joinToString("\n")
        if (noteText.isNotBlank()) {
            Text(noteText, style = AuntieTheme.typography.bodySmall)
        }

        // ETA dropdown (visible until ARRIVED)
        if (status == VisitStatus.SCHEDULED || status == VisitStatus.ON_MY_WAY) {
            AuntieDropdownField(
                value = etaMinutes,
                options = etaOptions,
                onSelect = { etaMinutes = it },
                displayText = { "$it min" },
                label = "ETA",
                modifier = Modifier.fillMaxWidth(),
                enabled = !actionPending,
            )
        }

        // Lifecycle buttons. Each button is enabled only at the appropriate stage.
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LifecycleButton(
                label = "On My Way",
                icon = Lucide.Car,
                enabled = !actionPending && status == VisitStatus.SCHEDULED,
                onClick = { onMyWay(etaMinutes) }
            )
            LifecycleButton(
                label = "Arrived",
                icon = Lucide.MapPin,
                enabled = !actionPending && (status == VisitStatus.SCHEDULED || status == VisitStatus.ON_MY_WAY),
                onClick = { clockTap(ClockStep.ARRIVED, onArrived) }
            )
            LifecycleButton(
                label = "Departed",
                icon = Lucide.House,
                enabled = !actionPending && status == VisitStatus.ARRIVED,
                onClick = { clockTap(ClockStep.DEPARTED, onDeparted) }
            )
            // KinTale entry. Only appears once kin care has actually started (Arrived).
            // Hidden (not disabled) before that, per Auntie's UX direction.
            val canWriteKinTale = status == VisitStatus.ARRIVED ||
                status == VisitStatus.DEPARTED ||
                status == VisitStatus.COMPLETED
            if (canWriteKinTale) {
                LifecycleButton(
                    label = if (session.sentReportCount > 0) "Start another KinTale Update" else "Start KinTale Update",
                    icon = Lucide.Pencil,
                    enabled = !actionPending,
                    onClick = onWriteKinTale
                )
            }
            LifecycleButton(
                label = "Complete",
                icon = Lucide.CircleCheckBig,
                // #2123: Completed at departure, never waiting on a KinTale.
                enabled = !actionPending && status == VisitStatus.DEPARTED,
                onClick = onComplete
            )
            // #2250: for a few minutes after Departed. Draws nothing otherwise.
            UndoDepartedButton(session, kinName, onUndone = onDepartureUndone)

            // Location tools. Visible while session is active or has a saved route.
            val isActive = status == VisitStatus.ARRIVED
            val hasRoute = session.visitRouteId.isNotBlank()
            if (isActive) {
                LifecycleButton(
                    label = "Live tracking",
                    icon = Lucide.MapPin,
                    enabled = !actionPending,
                    onClick = onLiveTrack
                )
            }
            if (hasRoute) {
                LifecycleButton(
                    label = "View visit route",
                    icon = Lucide.Car,
                    enabled = !actionPending,
                    onClick = onViewRoute
                )
            }
        }
    }
}

@Composable
private fun LifecycleButton(
    label: String,
    icon: ImageVector,
    enabled: Boolean,
    onClick: () -> Unit
) {
    PrimaryButton(
        label = label,
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth(),
        leading = { Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp)) }
    )
}

@androidx.compose.runtime.Composable
@androidx.compose.runtime.ReadOnlyComposable
private fun statusColor(status: VisitStatus): Color = when (status) {
    VisitStatus.SCHEDULED -> AuntieTheme.colors.kinfolkOrange
    VisitStatus.ON_MY_WAY -> AuntieTheme.colors.kinfolkOrange
    VisitStatus.ARRIVED -> AuntieTheme.colors.success
    VisitStatus.DEPARTED -> AuntieTheme.colors.success
    VisitStatus.COMPLETED -> AuntieTheme.colors.success
    VisitStatus.CANCELLED -> AuntieTheme.colors.error
}

/**
 * The Today's Pack overdue line: a real button, because it navigates to Auntie
 * Time, where the same visits sit under the Overdue heading.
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
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Lucide.CalendarClock, contentDescription = null, tint = c.warning, modifier = Modifier.size(18.dp))
        Text(label, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
    }
}

/**
 * #1563: the draft "Review & send tales" opens: the newest listed, or null when
 * there is none (the button then opens a blank Communicate). Pure; tested.
 */
internal fun reviewTarget(drafts: List<Draft>): String? = drafts.firstOrNull { it.id.isNotBlank() }?.id
/**
 * #1850: the line under "KinTales to review". It read "3 recent drafts" under a
 * 12: the 3 was how many rows KinTales pending loads, not what the card counts.
 * Pure; tested.
 */
internal fun kinTalesReviewTrend(pending: Int): String =
    if (pending == 0) "all caught up" else "drafts waiting to send"
/**
 * #1850: "Newest 3 of 12 drafts." under KinTales pending when it draws fewer
 * than are waiting, else null. Pure; tested.
 */
internal fun pendingShownLine(shown: Int, total: Int): String? =
    if (total > shown) "Newest $shown of $total drafts." else null

/**
 * The mono meta line of a "KinTales pending" row: DRAFT, the household, the day.
 * #1598 ruling (2026-11-05): a written but unsent KinTale is a "Draft"
 * everywhere, Home included. Every row is unsent ([AuntieRepository.getRecentDrafts]
 * keeps only [Draft.isUnsent]), so the word is constant; the stored status
 * printed PENDING or GENERATED and disagreed with KinTales > Drafts. Pure; tested.
 */
internal fun taleRowMeta(draft: Draft, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String = buildString {
    append("DRAFT")
    if (!draft.kinfolkName.isNullOrBlank()) append(" · ${draft.kinfolkName}")
    // #2914: "Nov 10, 2026", not the first ten characters of the stored stamp.
    AdminTime.stampDay(draft.createdOn, zone)?.let { append(" · $it") }
}
