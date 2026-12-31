package com.tribetails.auntieos.web.screens.notifications

import com.tribetails.auntieos.web.screens.booking.passedCount
import com.tribetails.auntieos.web.screens.notificationHeadline
import com.tribetails.auntieos.web.screens.notificationCategoryLabel
import com.tribetails.auntieos.web.screens.notificationMetaLine
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.ArrowUpRight
import com.composables.icons.lucide.Archive
import com.composables.icons.lucide.Banknote
import com.composables.icons.lucide.Bell
import com.composables.icons.lucide.CalendarPlus
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Receipt
import com.composables.icons.lucide.Mail
import com.composables.icons.lucide.MessageCircle
import com.composables.icons.lucide.PawPrint
import com.composables.icons.lucide.ShieldCheck
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.X
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.NotificationEntry
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieCheckbox
import com.tribetails.auntieos.web.ui.components.AuntieChip
import com.tribetails.auntieos.web.ui.components.AuntieChipTone
import com.tribetails.auntieos.web.ui.components.AuntieIconButton
import com.tribetails.auntieos.web.ui.components.AuntieIconTile
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.EmptyHint
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.data.NO_NOTIFICATIONS
import com.tribetails.auntieos.web.data.readOfficeNoticeLine
import com.tribetails.auntieos.web.screens.booking.BookingSeries
import com.tribetails.auntieos.web.screens.booking.householdLabel
import com.tribetails.auntieos.web.screens.booking.subject
import com.tribetails.auntieos.web.screens.booking.whenLine
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.ShimmerCard
import com.tribetails.auntieos.web.ui.components.StatCard
import kotlinx.coroutines.launch
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import com.tribetails.auntieos.web.observability.reportMessage
import com.tribetails.auntieos.web.observability.reportingExceptionHandler
import com.tribetails.auntieos.web.screens.booking.NewBookingMath
import com.tribetails.auntieos.web.screens.booking.SeriesDecisionDialog
import com.tribetails.auntieos.web.screens.booking.groupIncomingBySeries
import com.tribetails.auntieos.web.ui.shell.navKicker
import com.tribetails.auntieos.web.ui.shell.Destination

/**
 * Admin notification inbox ("The Den · Notifications").
 *
 * Shows catalog-dispatched notifications for the signed-in operator. The
 * Firestore rule (firestore.rules:403) is recipient-scoped, so reads are only
 * permitted when the underlying query is filtered to recipientUid == the signed
 * in uid. That filter lives in the platform stream (FirestoreInterop), NOT in
 * this screen. If it is missing the stream surfaces a PERMISSION_DENIED, which
 * this screen renders loudly via an [AuntieBanner] rather than swallowing.
 *
 * Stage 2 Step 4 (no flag): per-notification quick actions are wired to real
 * deployed callables and a real read/unread + archive model:
 *   - read/unread toggle  -> markNotificationRead / markNotificationUnread
 *     (the row's readAt drives the state),
 *   - open linked item    -> navigate by targetType/targetId via [onOpenTarget],
 *   - dismiss/archive      -> archiveNotification (single) + bulkArchiveNotifications
 *     (multi-select), with archived rows filtered out of the default list,
 *   - approve / deny       -> manageBookingSeries(APPROVE|CANCEL, kinfolkId, targetId)
 *     on the whole request (#1675; targetId is the request's batchId),
 *     shown ONLY on a `kincare.requested` row still waiting on a decision
 *     (#706, #1647); an answered request shows its outcome instead.
 * Every action is fail-loud: a WriteResult.Err surfaces the server message in an
 * error banner and the optimistic stream re-renders truth on the next snapshot.
 *
 * [onOpenTarget] routes the "open linked item" action to the booking / invoice /
 * kintale / kinfolk screen; the App owns the actual router wiring.
 */
@Composable
fun NotificationsScreen(
    onOpenTarget: (targetType: String, targetId: String) -> Unit = { _, _ -> },
    onCreateQuote: (kinfolkId: String) -> Unit = {},
    // #1003: `invoice.payment.unapplied` opens the household profile with that
    // payment's Decide dialog instead of the invoice (see [notificationOpenRoute]).
    onOpenUnappliedPayment: (kinfolkId: String, paymentId: String?) -> Unit = { _, _ -> },
    // #2028: a "Kinfolk requested a KinCare visit" row opens its request on Bookings.
    onOpenVisitRequest: (kinfolkId: String, batchId: String) -> Unit = { _, _ -> },
    // #2121: a "Kinfolk asked to remove a Kin" row opens that request on Bookings.
    onOpenKinRemoval: (requestId: String) -> Unit = {},
    // #1927: a "New message from a kinfolk" row opens that household's conversation.
    onOpenConversation: (kinfolkId: String) -> Unit = {},
    client: FirestoreClient = remember { FirestoreClient() },
    // #2910: the signed-in account, to say when office notices do not come to it. Blank asks nothing.
    ownUid: String = "",
) {
    var officeLine by remember(ownUid) { mutableStateOf<String?>(null) }
    LaunchedEffect(ownUid) { if (ownUid.isNotBlank()) officeLine = readOfficeNoticeLine(ownUid) }
    val openEntry: (NotificationEntry) -> Unit = { entry ->
        when (val r = notificationOpenRoute(entry)) {
            is NotificationOpenRoute.UnappliedPayment -> onOpenUnappliedPayment(r.kinfolkId, r.paymentId)
            is NotificationOpenRoute.VisitRequest -> onOpenVisitRequest(r.kinfolkId, r.batchId)
            is NotificationOpenRoute.KinRemoval -> onOpenKinRemoval(r.requestId)
            is NotificationOpenRoute.Conversation -> onOpenConversation(r.kinfolkId)
            is NotificationOpenRoute.Target -> onOpenTarget(r.targetType, r.targetId)
            // #2367: a malformed booking id; the row offers no Open for it.
            NotificationOpenRoute.None -> Unit
        }
    }
    val scope = rememberReportingScope()
    // #1829: Open marks an unread notice read. The mark runs on a scope that
    // outlives this screen, because Open navigates away at once and the
    // screen's own scope is cancelled when it leaves.
    val openAndMarkRead: (NotificationEntry) -> Unit = { entry ->
        openNotification(
            entry,
            markRead = { id ->
                openMarkScope.launch {
                    val r = client.markNotificationRead(id)
                    if (r is WriteResult.Err) reportMessage("Open did not mark the notification read: ${r.message}")
                }
            },
            open = openEntry,
        )
    }

    // P0-FLICKER: hoist the Flow via remember so it survives recomposition.
    val state by remember { client.notificationsStream() }.collectAsState(initial = FirestoreResult.Loading)

    // #2069: the requests still waiting, from the same incoming-requests queue
    // Bookings lists. A row is offered a decision only when this queue holds its
    // request; while it loads or when it fails, nothing is (Open still is).
    val incomingState by remember { client.incomingKinCaresStream() }.collectAsState(initial = FirestoreResult.Loading)
    val kinfolkState by remember { client.kinfolkStream() }.collectAsState(initial = FirestoreResult.Loading)
    val settingsState by remember { client.businessSettingsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val waitingSeries = remember(incomingState, kinfolkState) {
        val visits = (incomingState as? FirestoreResult.Data)?.value.orEmpty()
        val names = (kinfolkState as? FirestoreResult.Data)?.value.orEmpty().associate { it._id to it.displayName }
        groupIncomingBySeries(visits) { names[it] }
    }

    // #1877: a request answered here leaves the count at once; the next read of
    // the queue starts the list over.
    val answeredHere = remember(incomingState) { mutableStateListOf<String>() }
    val pending: Set<String>? =
        if (incomingState is FirestoreResult.Data) pendingLessAnswered(pendingRequestKeys(waitingSeries), answeredHere) else null
    val zone = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone)

    // #2907: the waiting requests whose time has gone by, by request key, with
    // the mark that stands where Approve would be.
    val nowMs = com.tribetails.auntieos.web.screens.booking.rememberRequestNowMs()
    val passedMarks: Map<String, String> = waitingSeries.mapNotNull { s ->
        com.tribetails.auntieos.web.screens.schedule.passedRequestMark(s.passedCount(nowMs, zone))
            ?.let { visitRequestKey(s.kinfolkId, s.batchId) to it }
    }.toMap()

    // Active category filter. null = "All". Selection is presentation-only; it
    // narrows the already-loaded list and never touches the data source.
    var activeFilter by remember { mutableStateOf<String?>(null) }

    // Fail-loud action feedback + multi-select archive state.
    var actionError by remember { mutableStateOf<String?>(null) }
    var actionNotice by remember { mutableStateOf<String?>(null) }
    val selectedIds = remember { mutableStateListOf<String>() }

    // ---- single-row action handlers (all fail-loud) -------------------------
    val onToggleRead: (NotificationEntry) -> Unit = { entry ->
        scope.launch {
            val r = if (entry.isRead) client.markNotificationUnread(entry._id)
            else client.markNotificationRead(entry._id)
            when (r) {
                is WriteResult.Err -> actionError = r.message
                is WriteResult.Ok -> {
                    actionError = null
                    actionNotice = if (entry.isRead) "Marked unread." else "Marked read."
                }
            }
        }
    }
    val onArchive: (NotificationEntry) -> Unit = { entry ->
        scope.launch {
            when (val r = client.archiveNotification(entry._id)) {
                is WriteResult.Err -> actionError = r.message
                is WriteResult.Ok -> {
                    actionError = null
                    selectedIds.remove(entry._id)
                    actionNotice = if (r.value > 0) "Archived." else "Nothing to archive."
                }
            }
        }
    }
    // #1875: Approve and Deny open a confirm step that names the household, the
    // day and who will be told, with the note box; nothing is sent from the row.
    var confirming by remember { mutableStateOf<Pair<NotificationEntry, Boolean>?>(null) }
    var answering by remember { mutableStateOf(false) }
    // #2946: why the server refused the start times just sent from the open step.
    var refusal by remember(confirming) { mutableStateOf<com.tribetails.auntieos.web.screens.booking.SeriesRefusal?>(null) }
    val onBookingAction: (NotificationEntry, String) -> Unit = { entry, action ->
        confirming = entry to (action != "APPROVE")
    }
    val confirmSeries = confirming?.let { (entry, _) ->
        waitingSeries.firstOrNull { visitRequestKey(it.kinfolkId, it.batchId) == notificationRequestKey(entry) }
    }
    val onBulkArchive: () -> Unit = {
        val ids = selectedIds.toList()
        if (ids.isNotEmpty()) scope.launch {
            when (val r = client.bulkArchiveNotifications(ids)) {
                is WriteResult.Err -> actionError = r.message
                is WriteResult.Ok -> {
                    actionError = null
                    selectedIds.clear()
                    actionNotice = "Archived ${r.value} notification${if (r.value == 1) "" else "s"}."
                }
            }
        }
    }

    ScreenScaffold {
        when (val s = state) {
            FirestoreResult.Loading -> {
                Heading(unreadCount = 0)
                Spacer(Modifier.height(20.dp))
                DenPanel(title = "Recent notifications") {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        repeat(4) { ShimmerCard(height = 84.dp) }
                    }
                }
            }

            is FirestoreResult.Error -> {
                Heading(unreadCount = 0)
                Spacer(Modifier.height(20.dp))
                // FAIL LOUD: surface the real Firestore error verbatim. The most
                // common cause is a missing recipientUid where-filter on the
                // platform stream (the /notifications rule is recipient-scoped),
                // which is fixed in FirestoreInterop, not on this screen.
                AuntieBanner(
                    tone = AuntieBannerTone.Error,
                    title = "Couldn't load notifications",
                    icon = Lucide.TriangleAlert,
                ) {
                    Text(
                        s.message,
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.textDim,
                    )
                }
            }

            is FirestoreResult.Data -> {
                // Archived notifications are filtered out of the active inbox.
                val all = activeNotifications(s.value).sortedByDescending { it.createdAt }
                val unreadCount = all.count { !it.isRead }
                // #1592 / R5: the strip counts the operator's work, not the
                // sender's. "Dispatched" was delivery-pipeline health.
                // #2910: counted from the queue of waiting requests, not from the
                // notices about them: an account office notices do not go to read
                // 0 with requests waiting.
                val decisionCount = pending?.size
                val unannounced = requestsWithoutNotice(all, waitingSeries, pending)

                Heading(unreadCount = unreadCount)
                Spacer(Modifier.height(20.dp))

                // Drop any selected id that has left the active list (e.g. archived
                // elsewhere) so the bulk bar count never lies.
                val activeIds = all.map { it._id }.toSet()
                selectedIds.retainAll { it in activeIds }

                // ── stat summary row (real counts) ───────────────────────────
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    StatCard(
                        label = "Active",
                        value = all.size.toString(),
                        trend = "in your notifications list",
                        tone = AuntieStatusTone.Purple,
                        modifier = Modifier.weight(1f),
                    )
                    StatCard(
                        label = "Unread",
                        value = unreadCount.toString(),
                        trend = "not opened yet",
                        tone = AuntieStatusTone.Warning,
                        feature = unreadCount > 0,
                        modifier = Modifier.weight(1f),
                    )
                    StatCard(
                        label = "Needs a decision",
                        value = decisionCount?.toString() ?: "…",
                        trend = "approve or deny",
                        tone = if ((decisionCount ?: 0) > 0) AuntieStatusTone.Warning else AuntieStatusTone.Neutral,
                        modifier = Modifier.weight(1f),
                        // #1945: the tile opens the rows it counts, through the chip of the same name.
                        onClick = {
                            if (activeFilter != NOTIF_DECISION_FILTER) selectedIds.clear()
                            activeFilter = NOTIF_DECISION_FILTER
                        },
                    )
                }
                Spacer(Modifier.height(20.dp))

                actionError?.let { msg ->
                    AuntieBanner(
                        tone = AuntieBannerTone.Error,
                        title = "Notification action failed",
                        icon = Lucide.TriangleAlert,
                        onDismiss = { actionError = null },
                        body = { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.error) },
                    )
                    Spacer(Modifier.height(16.dp))
                }
                actionNotice?.let { msg ->
                    AuntieBanner(
                        tone = AuntieBannerTone.Success,
                        title = "Done",
                        icon = Lucide.Check,
                        onDismiss = { actionNotice = null },
                        body = { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim) },
                    )
                    Spacer(Modifier.height(16.dp))
                }

                // Multi-select bulk-archive bar, shown only with a selection.
                if (selectedIds.isNotEmpty()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(AuntieTheme.colors.surface2)
                            .border(
                                AuntieTheme.dims.borderHairline,
                                SolidColor(AuntieTheme.colors.border),
                                RoundedCornerShape(14.dp),
                            )
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            text = "${selectedIds.size} selected",
                            style = AuntieTheme.typography.titleSmall,
                            color = AuntieTheme.colors.textPrimary,
                            modifier = Modifier.weight(1f),
                        )
                        GhostButton(label = "Clear", onClick = { selectedIds.clear() })
                        GhostButton(label = "Archive selected", onClick = onBulkArchive)
                    }
                    Spacer(Modifier.height(16.dp))
                }

                DenPanel(title = "Recent notifications") {
                    officeLine?.let { EmptyHint(it) }
                    if (all.isEmpty() && unannounced.isEmpty() && activeFilter != NOTIF_DECISION_FILTER) {
                        if (officeLine == null) EmptyHint(NO_NOTIFICATIONS)
                    } else {
                        // Filter chips reflect categories actually present in the
                        // feed, never an invented taxonomy. "All" + each category.
                        // #2070: the active category keeps its chip after its last row goes.
                        val categories = filterChipCategories(all.map { it.category }, activeFilter)

                        FilterRow(
                            categories = categories,
                            active = activeFilter,
                            onSelect = {
                                // #1611: a selection made under one chip must not
                                // ride into a bulk action on rows the next hides.
                                if (it != activeFilter) selectedIds.clear()
                                activeFilter = it
                            },
                        )
                        Spacer(Modifier.height(16.dp))

                        val visible = notificationsForFilter(all, activeFilter, pending)
                        val showUnannounced = activeFilter == NOTIF_DECISION_FILTER && unannounced.isNotEmpty()
                        if (showUnannounced) {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                DaySeparator("Waiting requests")
                                unannounced.forEach { series ->
                                    WaitingRequestRow(
                                        series = series,
                                        zone = zone,
                                        passedMark = passedMarks[visitRequestKey(series.kinfolkId, series.batchId)],
                                        onApprove = { onBookingAction(requestAsEntry(series), "APPROVE") },
                                        onDeny = { onBookingAction(requestAsEntry(series), "REJECT") },
                                        onOpen = { onOpenVisitRequest(series.kinfolkId, series.batchId) },
                                    )
                                }
                            }
                        }

                        if (visible.isEmpty() && activeFilter == NOTIF_DECISION_FILTER && pending == null) {
                            EmptyHint("The waiting requests have not loaded yet, so this list cannot say.")
                        } else if (visible.isEmpty() && activeFilter == NOTIF_DECISION_FILTER) {
                            if (!showUnannounced) EmptyHint("Nothing is waiting on a decision.")
                        } else if (all.isEmpty()) {
                            if (officeLine == null) EmptyHint(NO_NOTIFICATIONS)
                        } else if (visible.isEmpty()) {
                            EmptyHint("Nothing in this filter. No notifications match the selected category.")
                        } else {
                            Feed(
                                entries = visible,
                                selectedIds = selectedIds,
                                onToggleSelect = { id, checked ->
                                    if (checked) { if (id !in selectedIds) selectedIds.add(id) }
                                    else selectedIds.remove(id)
                                },
                                onToggleRead = onToggleRead,
                                onOpenTarget = openAndMarkRead,
                                onCreateQuote = onCreateQuote,
                                onArchive = onArchive,
                                onBookingAction = onBookingAction,
                                pending = pending,
                                passedMarks = passedMarks,
                                zone = zone,
                            )
                        }
                    }
                }
            }
        }
    }

    // #1875: the confirm step, shared with Bookings' Visit requests card. It stays
    // open on "Working…" until the server answers, so the wait is visible.
    SeriesDecisionDialog(
        series = confirmSeries,
        decline = confirming?.second == true,
        zone = zone,
        zoneRead = settingsState,
        busy = answering,
        refusal = refusal,
        onRefusalCleared = { refusal = null },
        onDismiss = { confirming = null },
        onConfirm = { note, approval ->
            val (entry, decline) = confirming ?: return@SeriesDecisionDialog
            answering = true
            scope.launch {
                val answer = answerBookingRequest(client, entry, approve = !decline, note = note, visitCount = confirmSeries?.visitCount ?: 0, approval = approval)
                answering = false
                if (answer.refusal != null) {
                    refusal = answer.refusal
                    return@launch
                }
                actionError = answer.error
                actionNotice = answer.notice
                if (answer.error == null) notificationRequestKey(entry)?.let { answeredHere.add(it) }
                confirming = null
            }
        },
        onDeclineInstead = { confirming = confirming?.copy(second = true) },
    )
}

/**
 * Editorial heading via [DenScreenHeading], with a coral unread badge in the
 * trailing slot when there are unread notifications.
 */
@Composable
private fun Heading(unreadCount: Int) {
    val c = AuntieTheme.colors
    val typo = AuntieTheme.typography

    DenScreenHeading(
        kicker = navKicker(Destination.Notifications),
        title = "Notifications",
        subtitle = "Events that need you, and the household each one is about. Activity Log keeps the audit trail.",
        trailing = {
            if (unreadCount > 0) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(c.coral)
                        .padding(horizontal = 12.dp, vertical = 4.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "$unreadCount unread",
                        style = typo.labelMedium.copy(fontWeight = FontWeight.Bold),
                        color = c.background,
                    )
                }
            }
        },
    )
}

/**
 * #2070: the category chips to draw: every category present (a blank one is
 * "uncategorized"), plus the active filter when it is a category whose last row
 * has gone (archived, restored or deleted under it). Dropping that chip left
 * the filter on with nothing highlighted and an empty list. Pure; unit-tested.
 */
internal fun filterChipCategories(categories: List<String>, active: String?): List<String> {
    val present = categories.map { it.ifBlank { "uncategorized" } }.distinct().sorted()
    if (active == null || active == NOTIF_UNREAD_FILTER || active == NOTIF_DECISION_FILTER || active in present) {
        return present
    }
    return (present + active).sorted()
}
/** Category filter chips. "All" plus every category present in the feed. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilterRow(
    categories: List<String>,
    active: String?,
    onSelect: (String?) -> Unit,
) {
    val dims = AuntieTheme.dims
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(dims.space2),
        verticalArrangement = Arrangement.spacedBy(dims.space2),
    ) {
        AuntieChip(
            label = "All",
            selected = active == null,
            onClick = { onSelect(null) },
            tone = AuntieChipTone.Accent,
        )
        // "Unread" filter using the real readAt-driven state (spec 21 item 2).
        AuntieChip(
            label = "Unread",
            selected = active == NOTIF_UNREAD_FILTER,
            onClick = { onSelect(NOTIF_UNREAD_FILTER) },
            tone = AuntieChipTone.Accent,
        )
        // #1945: the rows the "Needs a decision" tile counts; the tile selects it too.
        AuntieChip(
            label = "Needs a decision",
            selected = active == NOTIF_DECISION_FILTER,
            onClick = { onSelect(NOTIF_DECISION_FILTER) },
            tone = AuntieChipTone.Accent,
        )
        categories.forEach { category ->
            AuntieChip(
                // #1592: the chip says the word; the filter value stays the stored category.
                label = notificationCategoryLabel(category),
                selected = active == category,
                onClick = { onSelect(category) },
                tone = AuntieChipTone.Accent,
            )
        }
    }
}

/**
 * Day-separated feed. The list arrives newest-first; we split on the most recent
 * notification's own date so the freshest batch sits under "Recent" and the rest
 * under "Earlier". This leans only on the createdAt strings themselves (no clock
 * is fabricated). When createdAt is unusable everything falls under one group.
 */
@Composable
private fun Feed(
    entries: List<NotificationEntry>,
    selectedIds: List<String>,
    onToggleSelect: (String, Boolean) -> Unit,
    onToggleRead: (NotificationEntry) -> Unit,
    onOpenTarget: (NotificationEntry) -> Unit,
    onCreateQuote: (String) -> Unit,
    onArchive: (NotificationEntry) -> Unit,
    onBookingAction: (NotificationEntry, String) -> Unit,
    pending: Set<String>?,
    passedMarks: Map<String, String>,
    zone: kotlinx.datetime.TimeZone,
) {
    val newestDate = entries.firstOrNull()?.createdAt?.let { datePrefix(it) }
    val (recentItems, earlierItems) = entries.partition {
        newestDate != null && datePrefix(it.createdAt) == newestDate
    }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (recentItems.isNotEmpty()) {
            DaySeparator("Recent")
            recentItems.forEach { row(it, selectedIds, onToggleSelect, onToggleRead, onOpenTarget, onCreateQuote, onArchive, onBookingAction, pending, passedMarks, zone) }
        }
        if (earlierItems.isNotEmpty()) {
            if (recentItems.isNotEmpty()) Spacer(Modifier.height(6.dp))
            DaySeparator("Earlier")
            earlierItems.forEach { row(it, selectedIds, onToggleSelect, onToggleRead, onOpenTarget, onCreateQuote, onArchive, onBookingAction, pending, passedMarks, zone) }
        }
    }
}

@Composable
private fun row(
    entry: NotificationEntry,
    selectedIds: List<String>,
    onToggleSelect: (String, Boolean) -> Unit,
    onToggleRead: (NotificationEntry) -> Unit,
    onOpenTarget: (NotificationEntry) -> Unit,
    onCreateQuote: (String) -> Unit,
    onArchive: (NotificationEntry) -> Unit,
    onBookingAction: (NotificationEntry, String) -> Unit,
    pending: Set<String>?,
    passedMarks: Map<String, String>,
    zone: kotlinx.datetime.TimeZone,
) {
    NotificationRow(
        entry = entry,
        pending = pending,
        passedMark = notificationRequestKey(entry)?.let { passedMarks[it] },
        zone = zone,
        selected = entry._id in selectedIds,
        onToggleSelect = { checked -> onToggleSelect(entry._id, checked) },
        onToggleRead = { onToggleRead(entry) },
        onOpenTarget = { onOpenTarget(entry) },
        onCreateQuote = { onCreateQuote(entry.targetId) },
        onArchive = { onArchive(entry) },
        onApprove = { onBookingAction(entry, "APPROVE") },
        onDeny = { onBookingAction(entry, "REJECT") },
    )
}

@Composable
private fun DaySeparator(label: String) {
    val c = AuntieTheme.colors
    Text(
        text = label.uppercase(),
        style = AuntieTheme.typography.mono.copy(
            fontSize = 10.sp,
            letterSpacing = 1.4.sp,
        ),
        color = c.textDim.copy(alpha = 0.7f),
        modifier = Modifier.padding(start = 2.dp, top = 6.dp, bottom = 2.dp),
    )
}

/** #2910: a waiting request with no notice on this list, with the same Approve and Deny a request notice carries. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WaitingRequestRow(
    series: BookingSeries,
    zone: kotlinx.datetime.TimeZone,
    /** #2907: "Time passed" when the request can no longer be booked, which leaves only Deny. */
    passedMark: String?,
    onApprove: () -> Unit,
    onDeny: () -> Unit,
    onOpen: () -> Unit,
) {
    val c = AuntieTheme.colors
    val typo = AuntieTheme.typography
    val whenLine = series.whenLine(zone)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(c.surface2)
            .border(AuntieTheme.dims.borderHairline, SolidColor(c.accent.copy(alpha = 0.4f)), RoundedCornerShape(16.dp))
            .padding(15.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(series.householdLabel(), style = typo.labelMedium.copy(fontWeight = FontWeight.Bold), color = c.accent)
        Text(series.subject(com.tribetails.auntieos.web.screens.LocalServiceCatalog.current), style = typo.titleMedium, color = c.textPrimary)
        if (whenLine != null) {
            Text(
                whenLine,
                style = typo.bodySmall,
                color = c.textDim,
            )
        }
        Spacer(Modifier.height(8.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space2)) {
            if (passedMark == null) PrimaryButton(label = "Approve", onClick = onApprove)
            else AuntieStatusPill(label = passedMark, tone = AuntieStatusTone.Warning)
            GhostButton(label = "Deny", onClick = onDeny)
            GhostButton(label = "Open", onClick = onOpen)
        }
    }
}

/**
 * A single notification row. Leads with a multi-select checkbox + an
 * [AuntieIconTile] keyed off the category, then the title and the category in
 * words. No transports and no dispatch-status pill (#1592, matching web's R5:
 * those are Activity Log, not notification). The right rail carries the
 * timestamp, an unread dot, and the real quick-action buttons returned by
 * [applicableActions]: read/unread toggle, open-linked, approve/deny (booking
 * only), and archive.
 */
@Composable
private fun NotificationRow(
    entry: NotificationEntry,
    pending: Set<String>?,
    /** #2907: "Time passed" when the waiting request can no longer be booked. */
    passedMark: String?,
    zone: kotlinx.datetime.TimeZone,
    selected: Boolean,
    onToggleSelect: (Boolean) -> Unit,
    onToggleRead: () -> Unit,
    onOpenTarget: () -> Unit,
    onCreateQuote: () -> Unit,
    onArchive: () -> Unit,
    onApprove: () -> Unit,
    onDeny: () -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val typo = AuntieTheme.typography
    val unread = !entry.isRead
    val offered = applicableActions(entry, pending)
    // Only a request still waiting carries the mark; an answered one shows how it ended.
    val mark = passedMark?.takeIf { NotificationAction.ApproveBooking in offered }
    val actions = if (mark == null) offered else offered - NotificationAction.ApproveBooking

    val border = if (unread) c.accent.copy(alpha = 0.4f) else c.border

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(c.surface2)
            .border(dims.borderHairline, SolidColor(border), RoundedCornerShape(16.dp))
            .padding(15.dp),
        horizontalArrangement = Arrangement.spacedBy(13.dp),
        verticalAlignment = Alignment.Top,
    ) {
        AuntieCheckbox(checked = selected, onCheckedChange = onToggleSelect)

        AuntieIconTile(
            icon = iconFor(entry),
            tone = toneFor(entry),
            size = 42.dp,
        )

        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                // #1592: the catalog title, else the key as words, never the key.
                text = notificationHeadline(entry.key, entry.title),
                style = typo.titleMedium,
                color = c.textPrimary,
            )
            Text(
                // #1592: the category in words. The delivery mode was a key too.
                // #2277: led by who caused it, as on admin web and Android.
                text = notificationMetaLine(entry.actorName, entry.category),
                style = typo.bodySmall,
                color = c.textDim,
            )
            Spacer(Modifier.height(2.dp))
            // #1647: an answered request says how it ended, where the Approve
            // and Deny buttons used to sit.
            requestOutcomeLabel(entry, pending)?.let { outcome ->
                AuntieStatusPill(
                    label = outcome,
                    tone = if (outcome == "Booked") AuntieStatusTone.Success else AuntieStatusTone.Neutral,
                )
            }
            mark?.let { AuntieStatusPill(label = it, tone = AuntieStatusTone.Warning) }

            // Real, fail-loud quick actions (Stage 2 Step 4). Each maps to a
            // deployed callable; the parent surfaces any error loudly.
            Spacer(Modifier.height(6.dp))
            QuickActionBar(
                actions = actions,
                onToggleRead = onToggleRead,
                onOpenTarget = onOpenTarget,
                onCreateQuote = onCreateQuote,
                onArchive = onArchive,
                onApprove = onApprove,
                onDeny = onDeny,
            )
        }

        Column(
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = notificationWhen(entry.createdAt, zone),
                style = typo.mono.copy(fontSize = 10.5.sp),
                color = c.textDim,
            )
            if (unread) {
                Box(
                    modifier = Modifier
                        .width(9.dp)
                        .height(9.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(c.accent),
                )
            }
        }
    }
}

/** Row of icon-button quick actions derived from [applicableActions]. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickActionBar(
    actions: List<NotificationAction>,
    onToggleRead: () -> Unit,
    onOpenTarget: () -> Unit,
    onCreateQuote: () -> Unit,
    onArchive: () -> Unit,
    onApprove: () -> Unit,
    onDeny: () -> Unit,
) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        actions.forEach { action ->
            when (action) {
                NotificationAction.MarkRead -> AuntieIconButton(
                    icon = Lucide.Check,
                    contentDescription = "Mark read",
                    onClick = onToggleRead,
                    size = 32.dp,
                )
                NotificationAction.MarkUnread -> AuntieIconButton(
                    icon = Lucide.Mail,
                    contentDescription = "Mark unread",
                    onClick = onToggleRead,
                    size = 32.dp,
                )
                NotificationAction.OpenTarget -> AuntieIconButton(
                    icon = Lucide.ArrowUpRight,
                    contentDescription = "Open linked item",
                    onClick = onOpenTarget,
                    size = 32.dp,
                )
                NotificationAction.ApproveBooking -> AuntieIconButton(
                    icon = Lucide.Check,
                    contentDescription = "Approve booking",
                    onClick = onApprove,
                    size = 32.dp,
                )
                NotificationAction.DenyBooking -> AuntieIconButton(
                    icon = Lucide.X,
                    contentDescription = "Deny booking",
                    onClick = onDeny,
                    size = 32.dp,
                    destructive = true,
                )
                NotificationAction.CreateQuote -> AuntieIconButton(
                    icon = Lucide.Receipt,
                    contentDescription = "Create quote",
                    onClick = onCreateQuote,
                    size = 32.dp,
                )
                NotificationAction.Archive -> AuntieIconButton(
                    icon = Lucide.Archive,
                    contentDescription = "Archive",
                    onClick = onArchive,
                    size = 32.dp,
                )
            }
        }
    }
}

// ---- presentation-only derivations (no backend data invented) -----------------

/** Sentinel filter value for the "Unread" chip (never a real category). */
internal const val NOTIF_UNREAD_FILTER = " unread"

/** #1945: sentinel filter value for the "Needs a decision" chip (never a real category). */
internal const val NOTIF_DECISION_FILTER = " decision"

/**
 * #2944: one row per waiting request, the first notice in [all] about it. The
 * screen passes [all] newest first, so that is the newest. Two notices about one
 * request are one decision, and the tile counts requests. As admin web's
 * `notificationsNeedingDecision`. Pure; unit-tested.
 */
internal fun notificationsNeedingDecision(
    all: List<NotificationEntry>,
    pending: Set<String>?,
): List<NotificationEntry> =
    all.filter { NotificationAction.ApproveBooking in applicableActions(it, pending) }
        .distinctBy { notificationRequestKey(it) }

/**
 * Visible notifications for the active filter: null = All, [NOTIF_UNREAD_FILTER] =
 * unread (driven by the real readAt field), else a category match (spec 21 item 2).
 * Pure; unit-tested.
 */
internal fun notificationsForFilter(
    all: List<NotificationEntry>,
    filter: String?,
    // #1945: the live request queue, for the "Needs a decision" chip. Null while unknown.
    pending: Set<String>? = null,
): List<NotificationEntry> =
    when (filter) {
        NOTIF_DECISION_FILTER -> notificationsNeedingDecision(all, pending)
        null -> all
        NOTIF_UNREAD_FILTER -> all.filter { !it.isRead }
        else -> all.filter { it.category.ifBlank { "uncategorized" } == filter }
    }

/**
 * Map a notification to an icon-tile tone. Keyed off the category / key family so
 * the feed reads as one coherent brand palette, mirroring the mockup's colored
 * tiles (bookings=orange, payments=teal, kintales=purple, system=coral).
 */
private fun toneFor(entry: NotificationEntry): AuntieStatusTone {
    val family = "${entry.category} ${entry.key}".lowercase()
    return when {
        family.contains("overdue") || family.contains("breach") || family.contains("alert") ->
            AuntieStatusTone.Error
        family.contains("booking") || family.contains("kincare") || family.contains("visit") ->
            AuntieStatusTone.Orange
        family.contains("payment") || family.contains("invoice") || family.contains("payout") ->
            AuntieStatusTone.Teal
        family.contains("kintale") || family.contains("comment") || family.contains("tale") ->
            AuntieStatusTone.Purple
        family.contains("kinfolk") || family.contains("welcome") || family.contains("onboard") ->
            AuntieStatusTone.Purple
        family.contains("security") || family.contains("device") || family.contains("auth") ->
            AuntieStatusTone.Error
        else -> AuntieStatusTone.Neutral
    }
}

/** Map a notification to a leading glyph, mirroring the mockup's tile icons. */
private fun iconFor(entry: NotificationEntry): ImageVector {
    val family = "${entry.category} ${entry.key}".lowercase()
    return when {
        family.contains("overdue") || family.contains("alert") -> Lucide.TriangleAlert
        family.contains("booking") || family.contains("kincare") || family.contains("visit") ->
            Lucide.CalendarPlus
        family.contains("payment") || family.contains("payout") -> Lucide.Banknote
        family.contains("invoice") -> Lucide.Banknote
        family.contains("kintale") || family.contains("comment") || family.contains("tale") ->
            Lucide.MessageCircle
        family.contains("kinfolk") || family.contains("welcome") || family.contains("onboard") ->
            Lucide.PawPrint
        family.contains("security") || family.contains("device") || family.contains("auth") ->
            Lucide.ShieldCheck
        family.contains("system") -> Lucide.Sparkles
        else -> Lucide.Bell
    }
}

/**
 * Pull the YYYY-MM-DD date portion out of an ISO-8601 createdAt string. Returns
 * null when the string is blank or shorter than a date, so callers can decide
 * how to group rather than guessing at a malformed value.
 */
private fun datePrefix(createdAt: String): String? =
    createdAt.takeIf { it.length >= 10 }?.substring(0, 10)

/**
 * Render a compact timestamp. createdAt is an ISO-8601 string; we surface the
 * date portion (and time when present) without fabricating a "2m / 18m / 1h"
 * delta the screen cannot compute without a clock.
 */
/**
 * #1828: a card's time as "May 27, 2026 09:02" on the business clock, the admin
 * shape. It used to print the stored UTC characters ("05-27 14:02"), five hours
 * off a Chicago office and with no month name or year.
 */
internal fun notificationWhen(createdAt: String, zone: kotlinx.datetime.TimeZone): String {
    if (createdAt.isBlank()) return "(no time)"
    return com.tribetails.auntieos.web.ui.AdminTime.storedDateTime(createdAt, zone) ?: createdAt
}
/** #1829: where Open's mark-read runs, so leaving the screen does not cancel it. */
private val openMarkScope = CoroutineScope(SupervisorJob() + reportingExceptionHandler("markNotificationRead on Open"))
