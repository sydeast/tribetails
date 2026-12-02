package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.domain.AdminTime
import com.tribetails.auntieos.data.repository.StaffMember
import com.tribetails.auntieos.data.repository.staffNamesByUid
import com.tribetails.auntieos.data.repository.staffRolesByUid
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.composables.icons.lucide.Activity
import com.composables.icons.lucide.Bell
import com.composables.icons.lucide.CalendarPlus
import com.composables.icons.lucide.Eye
import com.composables.icons.lucide.Flag
import com.composables.icons.lucide.History
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Receipt
import com.composables.icons.lucide.Settings2
import com.composables.icons.lucide.ShieldCheck
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.UserCheck
import com.tribetails.auntieos.data.admin.ActivityLogEntry
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.components.AuntieChip
import com.tribetails.auntieos.ui.components.AuntieIconTile
import com.tribetails.auntieos.ui.components.AuntiePullRefresh
import com.tribetails.auntieos.ui.components.AuntieScreenScaffold
import com.tribetails.auntieos.ui.components.AuntieSearchField
import com.tribetails.auntieos.ui.components.AuntieSpinner
import com.tribetails.auntieos.ui.components.AuntieStatusPill
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.DenScreenHeading
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.GlassSurface
import com.tribetails.auntieos.ui.components.AuntieEntityRow
import com.tribetails.auntieos.ui.components.AuntieModal
import com.tribetails.auntieos.ui.theme.AuntieTheme
import java.time.LocalDate
import java.time.ZoneId
import com.tribetails.auntieos.data.model.businessZone
import com.tribetails.auntieos.ui.components.RailScreen
import com.tribetails.auntieos.ui.components.railKicker

/**
 * Activity log (hash-chain audit trail) in the Den aesthetic, drawn to
 * `ui-ideas/auntieos-activity-log-2026-05-27.html` (issue #755) while keeping
 * the Android [AdminDataViewModel] contract: entries come from
 * [AdminDataViewModel.activityLog] and refresh runs through [loadActivityLog].
 *
 * The mock, top to bottom: the heading with the chain badge beside it, a row
 * of six category chips and the search box, then one untitled glass panel of
 * day separators and rows (time, category glyph tile, humanised title with the
 * raw code, actor and target, and the seq and hash on the right).
 *
 * Fail-loud honesty (per project policy), mirroring the web screen:
 *  - The "Chain verified" badge, the "Re-verify" action (verifyActivityLogChain
 *    via [AdminDataViewModel.verifyChain]), and the per-entry seq/hash column
 *    are all live. The Android [ActivityLogEntry] model carries the real
 *    seq/prevHash/entryHash fields, so a sealed row shows "#seq" over the first
 *    eight characters of its hash and a legacy row that predates the chain says
 *    "legacy" in the same column. Nothing is fabricated.
 *  - The chain is verified on arrival, as web has done since its Den port and
 *    as the mock's badge assumes; Re-verify runs it again.
 *  - Timestamp parsing tolerates non-ISO values without silently collapsing
 *    every row into one "Undated" group; if a meaningful share of rows have
 *    unparseable timestamps we raise a visible Warning banner so the
 *    writer/reader contract mismatch is not hidden.
 */

// Den filter buckets. Each maps a set of actionType prefixes onto a chip. "All"
// passes everything through. Filtering is purely client-side over the already
// loaded entries, so no new data call is introduced.
private enum class ActivityFilter(val label: String) {
    All("All"),
    Auth("Auth"),
    Bookings("Bookings"),
    KinTales("KinTales"),
    Notifications("Notifications"),
    Billing("Billing"),
    Admin("Admin"),
}

private fun ActivityFilter.matches(actionType: String): Boolean {
    if (this == ActivityFilter.All) return true
    return activityCategoryOf(actionType)?.name == name
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ActivityLogScreen(
    viewModel: AdminDataViewModel = viewModel(),
    onBack: () -> Unit,
    /**
     * The staff roster from `listStaff`, read once. #1592 takes each actor's
     * name from it (#1564's fallback) and #1820 takes whether they are the
     * owner or an Auntie. A failed read is an empty list.
     */
    loadStaff: suspend () -> List<StaffMember> = {
        runCatching { com.tribetails.auntieos.AuntieOSApp.instance.kinCareRepository.listStaff() }
            .getOrNull()?.getOrNull().orEmpty()
    },
) {
    val entries   by viewModel.activityLog.collectAsState()
    val isLoading by viewModel.isLoading.collectAsState()
    // The business's clock (#1585): America/Chicago until the settings read lands or if it fails.
    val zoneId by viewModel.businessTimeZone.collectAsState()
    val zone = remember(zoneId) { businessZone(zoneId) }
    val chainVerify by viewModel.chainVerify.collectAsState()
    val older by viewModel.olderActivity.collectAsState()
    var staff by remember { mutableStateOf<List<StaffMember>>(emptyList()) }
    LaunchedEffect(Unit) { staff = loadStaff() }
    val staffNames = remember(staff) { staffNamesByUid(staff) }
    val staffRoles = remember(staff) { staffRolesByUid(staff) }
    // #1818: the household by name on an opened entry, never its id.
    val directory by viewModel.kinfolkDirectory.collectAsState()
    val households = remember(directory) { householdNamesById(directory) }

    // Verify on arrival as well as on demand: the mock's badge reads "Chain
    // verified" the moment the screen opens, and web has verified on mount
    // since its Den port. Before this the badge said "Tap Re-verify" until
    // someone did.
    LaunchedEffect(Unit) {
        viewModel.loadActivityLog()
        viewModel.verifyChain()
        viewModel.loadKinfolkDirectory()
    }

    var filter by remember { mutableStateOf(ActivityFilter.All) }
    var query by remember { mutableStateOf("") }
    // Clicked entry opens a read-only detail overlay (spec 22 item 1).
    var selectedEntry by remember { mutableStateOf<ActivityLogEntry?>(null) }

    selectedEntry?.let { entry ->
        ActivityDetailModal(
            entry = entry,
            zone = zone,
            onDismiss = { selectedEntry = null },
            names = staffNames,
            roles = staffRoles,
            households = households,
        )
    }

    AuntieScreenScaffold(title = "Activity Log", onBack = onBack) {
        AuntiePullRefresh(
            isRefreshing = isLoading,
            onRefresh    = { viewModel.loadActivityLog() },
            modifier     = Modifier.weight(1f),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 16.dp),
            ) {
                DenScreenHeading(
                    kicker     = railKicker(RailScreen.ACTIVITY),
                    title      = "Every move,",
                    accentTail = "sealed.",
                    subtitle   = "Everything the app records, newest first: every sign-in, edit and system event. Each entry is sealed to the one before it, so a changed or missing entry shows. Tap an entry for the full record. Re-verify checks the whole record again.",
                    // The mock draws the badge beside the title. A phone row
                    // cannot hold the serif title and a three-part badge, so
                    // it takes the band's content slot (#780) under the title,
                    // inside the band rather than beneath it.
                    content = {
                        ChainBadge(
                            verifyState = chainVerify,
                            onVerify    = { viewModel.verifyChain() },
                        )
                    },
                )
                Spacer(Modifier.height(16.dp))

                FilterChipRow(selected = filter, onSelect = { filter = it })
                Spacer(Modifier.height(10.dp))

                // The kit field draws the mock's magnifier when no leading
                // icon is supplied; the Activity glyph it used to carry was
                // not the mock's.
                AuntieSearchField(
                    value         = query,
                    onValueChange = { query = it },
                    placeholder   = "Search activity",
                    onClear       = { query = "" },
                    modifier      = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(16.dp))

                LogPanel(
                    all                = entries,
                    isLoading          = isLoading,
                    filter             = filter,
                    query              = query,
                    zone               = zone,
                    onRowClick         = { selectedEntry = it },
                    staffNames         = staffNames,
                    staffRoles         = staffRoles,
                    older              = older,
                    onLoadOlder        = { viewModel.loadOlderActivityLog() },
                )
            }
        }
    }
}

@Composable
private fun LogPanel(
    all: List<ActivityLogEntry>,
    isLoading: Boolean,
    filter: ActivityFilter,
    query: String,
    zone: ZoneId,
    onRowClick: (ActivityLogEntry) -> Unit,
    staffNames: Map<String, String> = emptyMap(),
    staffRoles: Map<String, String> = emptyMap(),
    older: OlderActivityState = OlderActivityState(exhausted = true),
    onLoadOlder: () -> Unit = {},
) {
    // The mock's `.log`: one glass panel with no title, rows running edge to
    // edge, so this is the kit surface rather than a DenPanel with a heading
    // nothing in the mock draws.
    GlassSurface(cornerRadius = 20.dp, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
            if (all.isEmpty()) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    if (isLoading) {
                        EmptyHint("Loading the audit trail.")
                    } else {
                        EmptyState()
                    }
                }
                return@GlassSurface
            }

            // VM already sorts newest-first (loadActivityLog), but re-sort defensively
            // so a different feed path can't quietly reorder the rendered list.
            val sortedAll = all.sortedByDescending { it.timestamp }

            // Timestamp-contract guard: if a meaningful share of rows have unparseable
            // timestamps, the writer may be storing Firestore Timestamp objects instead
            // of ISO-8601 strings. Surface that loudly rather than collapsing to one
            // "Undated" bucket and pretending the ordering is meaningful.
            val unparseable = sortedAll.count { !isParseableTimestamp(it.timestamp) }
            if (unparseable > 0 && unparseable >= sortedAll.size / 2) {
                Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                    AuntieBanner(
                        tone   = AuntieBannerTone.Warning,
                        title  = "Timestamps look unparseable",
                        icon   = Lucide.TriangleAlert,
                        dashed = true,
                    ) {
                        Text(
                            unreadableTimesNote(unparseable, sortedAll.size),
                            style = AuntieTheme.typography.bodySmall,
                            color = AuntieTheme.colors.textDim,
                        )
                    }
                }
            }

            val visible = sortedAll
                .filter { filter.matches(it.actionType) }
                .filter { matchesQuery(it, query, staffNames) }

            if (visible.isEmpty()) {
                Column(Modifier.padding(horizontal = 20.dp)) { NoMatchesState() }
                return@GlassSurface
            }

            // Stable insertion-ordered grouping; list is already newest-first.
            // Days are the BUSINESS's (#1585): a 9:34 pm Chicago event stamped 02:34Z
            // belongs to the day before, and "Today" is Chicago's today.
            val todayKey = LocalDate.now(zone).toString()
            val yesterdayKey = isoDateMinusOneDay(todayKey)
            val grouped = visible.groupBy { activityWhen(it.timestamp, zone)?.dayKey ?: it.timestamp.take(10) }

            grouped.forEach { (dateIso, dayEntries) ->
                DaySeparator(label = relativeDayLabel(dateIso, todayKey, yesterdayKey))
                dayEntries.forEach { entry -> ActivityRow(entry, zone = zone, names = staffNames, roles = staffRoles, onClick = { onRowClick(entry) }) }
            }
            if (showsLoadOlder(all.size, older)) OlderEntries(older, onLoadOlder)
        }
    }
}

/**
 * The mock's `.chain`: a lit dot, the verdict, a mono line of numbers and the
 * Re-verify button, on the panel glass behind a teal hairline.
 *
 * Re-verify calls the deployed `verifyActivityLogChain` admin callable (via
 * AdminDataViewModel.verifyChain) and renders the REAL verdict. The dot is teal
 * and lit only for a verified chain, coral for a broken one or a failed call,
 * and while the callable is in flight the dot gives way to the spinner (issue
 * #714: verifyActivityLogChain cold-starts at up to 8.3s, and a surface that
 * only changed its button label left 8 seconds with nothing moving). A broken
 * chain also raises the loud banner under the badge.
 */
@Composable
internal fun ChainBadge(
    verifyState: ChainVerifyUiState,
    onVerify: () -> Unit,
) {
    val c = AuntieTheme.colors
    val verifying = verifyState is ChainVerifyUiState.Loading
    val alarming = verifyState is ChainVerifyUiState.Error ||
        (verifyState as? ChainVerifyUiState.Done)?.result?.ok == false
    val verified = (verifyState as? ChainVerifyUiState.Done)?.result?.ok == true
    val rim = when {
        alarming -> c.error.copy(alpha = 0.55f)
        else -> c.kinTeal.copy(alpha = 0.45f)
    }

    Column(Modifier.fillMaxWidth()) {
        GlassSurface(
            cornerRadius = 15.dp,
            modifier = Modifier.fillMaxWidth().border(1.dp, rim, RoundedCornerShape(15.dp)),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(11.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 15.dp, vertical = 11.dp),
            ) {
                if (verifying) {
                    AuntieSpinner(modifier = Modifier.size(12.dp), strokeWidth = 2.dp, color = c.textDim)
                } else {
                    AuntieStatusPill(
                        label = "",
                        dotOnly = true,
                        glow = verified,
                        tone = if (alarming) AuntieStatusTone.Error else AuntieStatusTone.Teal,
                    )
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        chainVerdict(verifyState),
                        style = AuntieTheme.typography.titleSmall,
                        color = c.textPrimary,
                    )
                    Text(
                        text  = chainVerdictLine(verifyState),
                        style = AuntieTheme.typography.mono.copy(fontSize = 10.5.sp),
                        color = if (alarming) c.error else c.textDim,
                    )
                }
                GhostButton(
                    label = "Re-verify",
                    onClick = onVerify,
                    enabled = !verifying,
                )
            }
        }

        // Fail-loud break detail when the chain does not validate.
        val broken = (verifyState as? ChainVerifyUiState.Done)?.result?.takeIf { !it.ok }
        if (broken != null) {
            Spacer(Modifier.height(12.dp))
            AuntieBanner(
                tone   = AuntieBannerTone.Error,
                title  = "The record may have been changed",
                icon   = Lucide.ShieldCheck,
            ) {
                Text(
                    anomalyWords(broken.anomalyCode, broken.anomalySeq) + " Look into it before trusting later entries.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
        }
    }
}

/**
 * The badge's bold word for each verify state; never a pass that was not read.
 * #2589: plain words, the same as the web badge and the desktop console.
 */
internal fun chainVerdict(state: ChainVerifyUiState): String = when (state) {
    is ChainVerifyUiState.Idle, is ChainVerifyUiState.Loading -> "Checking the record"
    is ChainVerifyUiState.Error -> "The check could not run"
    is ChainVerifyUiState.Done -> if (state.result.ok) "Record intact" else "Record not intact"
}

/**
 * What went wrong, in words (#2589). "#7" is the number the row itself shows;
 * the stored code ("seq_gap" and the rest) never reaches the screen.
 */
internal fun anomalyWords(code: String?, seq: Int?): String {
    val entry = seq?.let { "Entry #$it" } ?: "An entry"
    return when (code?.lowercase()) {
        "seq_gap" -> if (seq != null) "An entry is missing before entry #$seq." else "An entry is missing."
        "prev_hash_mismatch" -> "$entry does not follow on from the entry before it."
        "entry_hash_mismatch" -> "$entry was changed after it was written."
        "head_mismatch" -> "The newest entry does not match the sealed record."
        else -> "$entry does not match the sealed record."
    }
}

private fun checkedWords(scanned: Int): String = "$scanned ${if (scanned == 1) "entry" else "entries"} checked"

/**
 * The badge's line under the verdict: how many entries the check read, and how
 * many older ones sit outside it (#2589: no sequence ranges or stored codes).
 * Same words as the web badge, so the clients report one verdict. Never
 * fabricates a pass.
 */
internal fun chainVerdictLine(state: ChainVerifyUiState): String = when (state) {
    is ChainVerifyUiState.Idle, is ChainVerifyUiState.Loading -> "Reading every entry to confirm none was changed."
    is ChainVerifyUiState.Error -> state.message
    is ChainVerifyUiState.Done -> {
        val r = state.result
        if (r.ok) {
            val older = r.unchainedCount
            val outside = if (older > 0) " · $older older ${if (older == 1) "entry" else "entries"} outside the check" else ""
            checkedWords(r.scanned) + outside
        } else {
            anomalyWords(r.anomalyCode, r.anomalySeq) + " " + checkedWords(r.scanned) + "."
        }
    }
}

/**
 * The mock's `.fchip` row: six chips, the active one cream filled with navy
 * text (`.fchip.on`), not the kit chip's orange. Scrolls sideways on a phone
 * rather than wrapping, so the row stays the one line the mock draws.
 */
@Composable
private fun FilterChipRow(selected: ActivityFilter, onSelect: (ActivityFilter) -> Unit) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        ActivityFilter.entries.forEach { f ->
            AuntieChip(
                label    = f.label,
                selected = f == selected,
                onClick  = { onSelect(f) },
                selectedContainerColor = c.textPrimary,
                selectedLabelColor = c.background,
            )
        }
    }
}

/** #1880: the words, shared with the tests. */
internal const val LOAD_OLDER_LABEL = "Load older entries"
internal const val LOADING_OLDER_LABEL = "Loading older entries…"
internal const val OLDER_FAILED = "Couldn't load older entries"
/** #1880: the way to the older entries shows under a full first page until a page comes back short. */
internal fun showsLoadOlder(loaded: Int, older: OlderActivityState): Boolean =
    loaded >= com.tribetails.auntieos.data.repository.ACTIVITY_LOG_PAGE && !older.exhausted
/** #1880: the way to the entries below the newest page, with its wait and its failure. */
@Composable
internal fun OlderEntries(state: OlderActivityState, onLoad: () -> Unit) {
    val c = AuntieTheme.colors
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        when {
            state.loading -> Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                AuntieSpinner(modifier = Modifier.size(16.dp))
                Text(LOADING_OLDER_LABEL, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            state.error != null -> {
                AuntieBanner(tone = AuntieBannerTone.Error, title = OLDER_FAILED, icon = Lucide.TriangleAlert) {
                    Text(state.error, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
                GhostButton(label = "Try again", onClick = onLoad)
            }
            else -> GhostButton(label = LOAD_OLDER_LABEL, onClick = onLoad)
        }
    }
}
/** The mock's `.daysep`: mono, uppercase, letter-spaced, dim, at the log's edge padding. */
@Composable
private fun DaySeparator(label: String) {
    val c = AuntieTheme.colors
    Text(
        text     = label.uppercase(),
        style    = AuntieTheme.typography.mono.copy(fontSize = 10.sp, letterSpacing = 1.4.sp),
        color    = c.textFaint,
        modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 8.dp),
    )
}

/**
 * Read-only detail overlay for a clicked activity entry (spec 22 item 1). Surfaces
 * the FULL record the row truncates. All fields already on the model; nothing faked.
 *
 * ── OPERATOR RULING R5, 2026-08-03 ─────────────────────────────────────────
 * "the Activity Log is seriously lacking, cant see shit or what the fuck
 * actually happened."
 *
 * Android was ahead of web here. Rows were already clickable and this overlay
 * already existed, and it STILL could not answer that, because it showed six
 * fields and none of them was `payload`. `writeAuditEntry` puts every event
 * type's specifics there (a NOTIFICATION_RECEIVED entry's recipient and provider
 * message id, a BOOKING_SUBMITTED entry's household and visit count) and calls
 * the field "retained for forensic value ... surfaced in detail views". It was
 * surfaced in none, on either platform. Same for `severity`, `actorRole`,
 * `familyId`, `requestId`, `ip` and `userAgent`, all sealed since 2026-05-19.
 *
 * So the overlay now shows the full record in three blocks (identity and
 * provenance, what happened, and the chain seal), matching the web
 * build's opened row field for field.
 */
@Composable
private fun ActivityDetailModal(
    entry: ActivityLogEntry,
    zone: ZoneId,
    onDismiss: () -> Unit,
    names: Map<String, String> = emptyMap(),
    roles: Map<String, String> = emptyMap(),
    households: Map<String, String> = emptyMap(),
) {
    val payload = activityPayloadRows(entry, zone)
    val chain = activityChainRows(entry)
    AuntieModal(
        onDismissRequest = onDismiss,
        title = activityEntryTitle(entry),
        confirmButton = { GhostButton(label = "Close", onClick = onDismiss) },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            activityDetailRows(entry, zone, names, roles, households).forEach { (label, value) -> DetailKv(label, value) }

            DetailSectionHeading("What happened")
            if (payload.isEmpty()) {
                // Stated, not omitted. An entry whose writer recorded no
                // specifics is a fact about the writer, and a vanished section
                // would read as "this screen has nothing more to show".
                Text(
                    "Nothing more was recorded.",
                    style = AuntieTheme.typography.bodySmall,
                    color = AuntieTheme.colors.textDim,
                )
            } else {
                payload.forEach { (label, value) -> DetailKv(label, value, mono = true) }
            }

            DetailSectionHeading("Chain seal")
            if (chain.isEmpty()) {
                Text(
                    "An older entry, written before sealing began. The record check does not cover it.",
                    style = AuntieTheme.typography.bodySmall,
                    color = AuntieTheme.colors.textDim,
                )
            } else {
                chain.forEach { (label, value) -> DetailKv(label, value, mono = true) }
            }
        }
    }
}

@Composable
private fun DetailSectionHeading(label: String) {
    Text(
        label.uppercase(),
        style = AuntieTheme.typography.labelSmall,
        color = AuntieTheme.colors.textDim,
    )
}

/**
 * One labelled fact. `mono` is for the payload and the chain seal: both are
 * machine values an operator compares character by character, and the payload's
 * dotted-path labels are not prose so they are not upper-cased either.
 */
@Composable
private fun DetailKv(label: String, value: String, mono: Boolean = false) {
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            if (mono) label else label.uppercase(),
            style = if (mono) AuntieTheme.typography.mono.copy(fontSize = 10.sp)
                    else AuntieTheme.typography.labelSmall,
            color = if (mono) c.textDim else c.kinfolkOrange,
        )
        Text(
            value,
            style = if (mono) AuntieTheme.typography.mono.copy(fontSize = 11.sp)
                    else AuntieTheme.typography.bodyMedium,
            color = c.textPrimary,
        )
    }
}

// ---- the FULL sealed record, as pure lists (R5) -------------------------------
//
// Mirrors the web build's `lib/activityDetail.ts` decision for decision (same
// field order, same drop-the-blanks rule, same dotted-path payload flattening)
// so the two clients cannot disagree about what an audit entry says.
//
// Nothing here reformats what the writer recorded. The audit trail is EVIDENCE,
// and a detail view that prettied its contents would be editing the record on
// the way to the reader. The one transformation applied is flattening nested
// payload maps to dotted paths, which is presentation of structure, not content.

/**
 * Identity and provenance, in a fixed order, blanks dropped.
 *
 * The FULL ISO timestamp leads rather than the `HH:mm` slice the row shows: the
 * point of opening an entry is to see what the row truncates, and "which second"
 * is routinely the question when reconciling against a provider's logs.
 * Pure; unit-tested.
 */
internal fun activityDetailRows(
    entry: ActivityLogEntry,
    zone: ZoneId = businessZone(null),
    /** uid -> name (`listStaff`), #1592. Only a real name is shown, never an email or a uid. */
    names: Map<String, String> = emptyMap(),
    /** uid -> "owner" | "auntie" (`listStaff`), #1820. See [actorRoleFor]. */
    roles: Map<String, String> = emptyMap(),
    /** household id -> name, #1818. A household it does not hold is left out. */
    households: Map<String, String> = emptyMap(),
): List<Pair<String, String>> {
    val rows = mutableListOf<Pair<String, String>>()
    fun add(label: String, value: String) {
        if (value.isNotBlank()) rows += label to value.trim()
    }
    // #1818: one readable time, in the business zone (#1585). The raw UTC stamp,
    // the stored key, the actor's uid, the household's id, the target's path
    // and the request ids stay on the sealed entry, and search still finds them.
    add("When", activityWhen(entry.timestamp, zone)?.let(::activityWhenWords).orEmpty())
    add("Status", activityStatusWords(entry))
    add("Severity", severityWords(entry.severity))
    add("Actor", activityActorName(entry, names))
    add("Actor role", actorRoleFor(entry.actorRole, entry.actorId, entry.payload, roles))
    add("Household", households[entry.familyId.trim()].orEmpty())
    // #1747: a stored path reads as words; the entry itself is never rewritten.
    add("Detail", activityEntryDescription(entry))
    add("IP", entry.ip)
    add("User agent", entry.userAgent)
    return rows
}

/** `Nov 11, 2026 11:33`: an entry's time as the opened entry reads it (#1818), in the admin shape (#1828). */
internal fun activityWhenWords(w: ActivityWhen): String =
    "${com.tribetails.auntieos.domain.AdminTime.dayKeyLabel(w.dayKey)} ${w.clock}"

private val SEVERITY_WORDS = mapOf("info" to "Info", "warn" to "Warning", "critical" to "Critical")
private fun severityWords(raw: String): String {
    val s = raw.trim().lowercase()
    return if (s.isEmpty()) "" else SEVERITY_WORDS[s] ?: brandWords(s)
}

/**
 * The chain seal, or an empty list for a legacy pre-chain entry so the caller can
 * say so rather than showing a blank block.
 *
 * FULL hashes, never the row's 8-character prefix: an opened entry is where
 * someone verifies a hash by eye against verifyActivityLogChain, and a truncated
 * hash verifies nothing. Pure; unit-tested.
 */
internal fun activityChainRows(entry: ActivityLogEntry): List<Pair<String, String>> {
    val seq = entry.seq ?: return emptyList()
    val rows = mutableListOf("Sequence" to "#$seq")
    if (entry.entryHash.isNotBlank()) rows += "Entry hash" to entry.entryHash
    if (entry.prevHash.isNotBlank()) rows += "Previous hash" to entry.prevHash
    return rows
}

/**
 * The `payload` map flattened to sorted dotted paths.
 *
 * THIS IS THE FIELD THAT ANSWERS "what the fuck actually happened", and it was
 * rendered nowhere. Sorted so two entries of the same type list their fields in
 * the same order, which is what makes them comparable by eye; `writeAuditEntry`
 * already sorts these keys at write time because the hash is computed over the
 * canonical form, so the order is stable on the wire too. Pure; unit-tested.
 */
internal fun activityPayloadRows(
    entry: ActivityLogEntry,
    zone: ZoneId = businessZone(null),
): List<Pair<String, String>> {
    val out = mutableListOf<Pair<String, String>>()

    fun renderScalar(v: Any?): String = when (v) {
        // A recorded null is a decision the writer made; blanking it hides that.
        // It reads as the word "none", not the literal "null" (#1592).
        null -> "none"
        is String -> payloadValueWords(v, zone)
        is Boolean -> if (v) "yes" else "no"
        is Number -> v.toString()
        else -> v.toString()
    }

    fun walk(value: Any?, path: String, leaf: String) {
        // #1818: an id, a stored key, a hash or a path is not shown. It stays on
        // the sealed entry, and the search box still finds the row by it.
        if (isHiddenPayloadKey(leaf)) return
        when (value) {
            // Arrays render on one line: an audit payload's lists are short.
            is List<*> -> {
                val items = value.map { renderScalar(it) }.filter { it.isNotEmpty() && !looksLikeId(it) }
                if (items.isNotEmpty()) out += payloadLabel(path) to items.joinToString(", ")
            }
            is Map<*, *> -> value.keys.map { it.toString() }.sorted()
                .forEach { k -> walk(value[k], if (path.isEmpty()) k else "$path.$k", k) }
            else -> {
                val text = renderScalar(value)
                if (text.isNotEmpty() && !looksLikeId(text)) out += payloadLabel(path) to text
            }
        }
    }

    entry.payload.keys.sorted().forEach { k -> walk(entry.payload[k], k, k) }
    return out
}

/** `affectedVisits` reads "Affected visits"; `result.scanned` reads "Result scanned". */
internal fun payloadLabel(path: String): String =
    brandWords(path.replace(Regex("([a-z0-9])([A-Z])"), "$1 $2"))

private val HIDDEN_KEY_SUFFIX = Regex("(?:^|[a-z0-9])(?:Id|Ids|Uid|Uids|Key|Keys|Hash|Path)$")
private val HIDDEN_KEYS = setOf("id", "ids", "uid", "uids", "key", "keys", "hash", "path", "admin", "staffrole", "code")

/** A key whose value is an id, a stored key, a hash or a database path (#1818). */
internal fun isHiddenPayloadKey(key: String): Boolean =
    HIDDEN_KEY_SUFFIX.containsMatchIn(key) || key.lowercase() in HIDDEN_KEYS

/** A value that is an id or a path rather than words (#1818). */
internal fun looksLikeId(text: String): Boolean {
    val t = text.trim()
    if (t.any { it.isWhitespace() }) return false
    if (Regex("^[A-Za-z]{2,6}_[A-Za-z0-9_-]{8,}$").matches(t)) return true
    if (Regex("^[A-Za-z0-9_-]{16,}$").matches(t) && t.any { it.isDigit() } && t.any { it.isLetter() }) return true
    return Regex("^[\\w-]+(?:/[\\w-]+)+$").matches(t)
}

/** A stored value in words: a time in the business zone, a stored status or key as words (#1818). */
internal fun payloadValueWords(raw: String, zone: ZoneId): String {
    val t = raw.trim()
    if (Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}.*").matches(t)) {
        activityWhen(t, zone)?.let { return activityWhenWords(it) }
    }
    if (Regex("^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[A-Z]{3,}$").matches(t)) return brandWords(t)
    if (Regex("^[a-z]+(?:\\.[a-z_]+)+$").matches(t)) return brandWords(t)
    if (Regex("^[a-z]+(?:_[a-z]+)+$").matches(t)) return brandWords(t)
    return raw
}

/**
 * The mock's `.row`: time, a 26dp category tile, the humanised title with the
 * raw code, the actor and target line, and on the right the seq over the
 * first eight characters of the hash behind a lit teal dot.
 *
 * No status pill: the mock draws none, and a failure row reads at a glance
 * from its coral warning tile (see [actionIcon]). The status itself is in the
 * opened record. A legacy row that predates the chain says "legacy" where the
 * seq would be; it never wears a made-up seal.
 */
@Composable
internal fun ActivityRow(
    entry: ActivityLogEntry,
    onClick: () -> Unit,
    zone: ZoneId = businessZone(null),
    names: Map<String, String> = emptyMap(),
    roles: Map<String, String> = emptyMap(),
) {
    val c = AuntieTheme.colors
    val tone = rowTone(entry.actionType, entry.status)

    AuntieEntityRow(
        title    = activityEntryTitle(entry),
        subtitle = rowContext(entry, names, roles).ifBlank { null },
        onClick  = onClick,
        modifier = Modifier.padding(horizontal = 8.dp),
        leading = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text     = shortTime(entry.timestamp, zone),
                    style    = AuntieTheme.typography.mono.copy(fontSize = 11.5.sp),
                    color    = c.textDim,
                    modifier = Modifier.width(54.dp),
                )
                AuntieIconTile(
                    icon = actionIcon(entry.actionType, entry.status),
                    tone = tone,
                    size = 26.dp,
                )
            }
        },
        // #1818: no stored key under the title. The title says it in words.
        trailing = { SeqColumn(seq = entry.seq, entryHash = entry.entryHash) },
    )
}

/** The mock's `.seq`: "#1482" in cream over the hash in teal behind a lit dot. */
@Composable
private fun SeqColumn(seq: Long?, entryHash: String) {
    val c = AuntieTheme.colors
    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        if (seq == null) {
            Text(
                text  = "legacy",
                style = AuntieTheme.typography.mono.copy(fontSize = 12.sp),
                color = c.textDim,
            )
            return@Column
        }
        Text(
            text  = "#$seq",
            style = AuntieTheme.typography.mono.copy(fontSize = 12.sp),
            color = c.textPrimary,
        )
        val short = entryHash.take(8)
        if (short.isNotBlank()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                AuntieStatusPill(label = "", dotOnly = true, tone = AuntieStatusTone.Teal)
                Text(
                    text  = short,
                    style = AuntieTheme.typography.mono.copy(fontSize = 10.5.sp),
                    color = c.kinTeal.copy(alpha = 0.85f),
                )
            }
        }
    }
}

@Composable
private fun EmptyState() {
    val c = AuntieTheme.colors
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        AuntieIconTile(icon = Lucide.History, tone = AuntieStatusTone.Muted, size = 48.dp)
        Text("The audit trail is quiet", style = AuntieTheme.typography.headlineSmall, color = c.textPrimary)
        Text(
            text  = "Events will appear here once audit hooks start writing: logins, kinfolk edits, settings changes, reconcile runs. An empty collection means nothing has been sealed yet, not that anything is broken.",
            style = AuntieTheme.typography.bodyMedium,
            color = c.textDim,
        )
    }
}

@Composable
private fun NoMatchesState() {
    val c = AuntieTheme.colors
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        AuntieIconTile(icon = Lucide.Activity, tone = AuntieStatusTone.Muted, size = 48.dp)
        Text("No matching events", style = AuntieTheme.typography.titleLarge, color = c.textPrimary)
        Text(
            text  = "Nothing matches the current filter or search. Try a different category or clear the search.",
            style = AuntieTheme.typography.bodyMedium,
            color = c.textDim,
        )
    }
}

// ---------- styling + formatting helpers (pure, JVM-testable) ----------

internal fun matchesQuery(entry: ActivityLogEntry, query: String, names: Map<String, String> = emptyMap()): Boolean {
    val q = query.trim()
    if (q.isBlank()) return true
    val hay = listOf(
        entry.actionType,
        activityTitle(entry.actionType),
        entry.description,
        activityDescriptionWords(entry.description),
        // #1819: a held notice's title, sentence and status, as the row shows them.
        activityEntryTitle(entry),
        activityEntryDescription(entry),
        activityStatusWords(entry),
        entry.actorId,
        names[entry.actorId.trim()].orEmpty(),
        entry.targetId,
        entry.targetCollection,
        entry.status,
        entry.familyId,
        // #1818: the ids the screen no longer shows still find their row.
        entry.payload.toString(),
    ).joinToString(" ").lowercase()
    return hay.contains(q.lowercase())
}

/**
 * The collapsed row's grey line (#1818): the sentence, then who did it. No
 * database path, no id, no email. A sentence that only repeats the title is
 * left off; a stored "<KEY> uid=<id>" reads as nothing for the same reason.
 */
internal fun rowContext(
    entry: ActivityLogEntry,
    names: Map<String, String> = emptyMap(),
    roles: Map<String, String> = emptyMap(),
): String {
    val parts = mutableListOf<String>()
    val words = activityEntryDescription(entry).trim()
    val title = activityEntryTitle(entry).trim()
    if (words.isNotEmpty() && !words.equals(title, ignoreCase = true)) parts += words
    if (isHouseholdLook(entry.actionType)) {
        // #1839: a look the server wrote in words already names the Auntie and
        // the household. A look stored as the bare key keeps the name.
        val namedInWords = words.isNotEmpty() && words == entry.description.trim()
        val who = if (namedInWords) "" else activityActorName(entry, names)
        if (who.isNotEmpty()) parts += who
        return parts.joinToString(" · ")
    }
    val who = activityActorWords(entry, names, roles)
    if (who.isNotEmpty()) parts += who
    return parts.joinToString(" · ")
}

/**
 * #1818: the actor's name, or nothing. The roster's label falls back to a
 * sign-in email and then the uid, and neither belongs on screen.
 */
internal fun activityActorName(entry: ActivityLogEntry, names: Map<String, String>): String {
    val actor = entry.actorId.trim()
    if (actor.isEmpty()) return ""
    val name = names[actor].orEmpty().trim()
    return if (name.isEmpty() || name == actor || '@' in name) "" else name
}

/** #1818: the person's name, or the role they held when the roster has no name for them. Never an id. */
internal fun activityActorWords(
    entry: ActivityLogEntry,
    names: Map<String, String>,
    roles: Map<String, String> = emptyMap(),
): String {
    val name = activityActorName(entry, names)
    if (name.isNotEmpty()) return name
    if (entry.actorId.isBlank() && entry.actorRole.isBlank()) return ""
    return actorRoleFor(entry.actorRole, entry.actorId, entry.payload, roles)
}

/** Household id to name, real names only (#1818). */
internal fun householdNamesById(directory: List<com.tribetails.auntieos.data.model.Kinfolk>): Map<String, String> =
    directory
        .filter { it.firstName.isNotBlank() || it.lastName.isNotBlank() }
        .associate { it.id to it.displayName }

/**
 * The row tile's tone. A failure is the error tone whatever its kind; a look at
 * a household (#1839) is routine, so it files under Admin for the filter but
 * never wears that chip's red; everything else takes its category's tone.
 */
internal fun rowTone(actionType: String, status: String): AuntieStatusTone = when {
    status.equals("FAILURE", ignoreCase = true) || status.equals("ERROR", ignoreCase = true) -> AuntieStatusTone.Error
    isHouseholdLook(actionType) -> AuntieStatusTone.Neutral
    // #1982: a Settings save is routine: never the Admin chip's red.
    isSettingsChange(actionType) -> AuntieStatusTone.Neutral
    else -> categoryTone(actionType)
}
/**
 * #1982: a Settings save (business settings, the tag lists). Files under Admin
 * for the filter, wears the settings icon in a neutral tile. Same rule as the
 * web (`activityIsSettingsChange` in `lib/activityDetail.ts`).
 */
internal fun isSettingsChange(actionType: String): Boolean {
    val a = actionType.trim().uppercase()
    return a.contains("SETTINGS") || a.startsWith("BUSINESS_TAG")
}

private fun categoryTone(actionType: String): AuntieStatusTone = when (activityCategoryOf(actionType)) {
    ActivityCategory.Auth          -> AuntieStatusTone.Purple
    ActivityCategory.Bookings      -> AuntieStatusTone.Orange
    ActivityCategory.KinTales      -> AuntieStatusTone.Success
    ActivityCategory.Notifications -> AuntieStatusTone.Teal
    ActivityCategory.Billing       -> AuntieStatusTone.Warning
    ActivityCategory.Admin         -> AuntieStatusTone.Error
    null                           -> AuntieStatusTone.Neutral
}

private fun statusTone(status: String): AuntieStatusTone = when (status.uppercase()) {
    "FAILURE", "ERROR" -> AuntieStatusTone.Error
    "SUCCESS"          -> AuntieStatusTone.Success
    "PENDING"          -> AuntieStatusTone.Warning
    else               -> AuntieStatusTone.Muted
}

private fun actionIcon(actionType: String, status: String): ImageVector {
    if (status.equals("FAILURE", ignoreCase = true) ||
        status.equals("ERROR", ignoreCase = true)
    ) {
        return Lucide.TriangleAlert
    }
    if (isHouseholdLook(actionType)) return Lucide.Eye
    return when (activityCategoryOf(actionType)) {
        ActivityCategory.Auth          -> Lucide.UserCheck
        ActivityCategory.Bookings      -> Lucide.CalendarPlus
        ActivityCategory.KinTales      -> Lucide.History
        ActivityCategory.Notifications -> Lucide.Bell
        ActivityCategory.Billing       -> Lucide.Receipt
        ActivityCategory.Admin         -> if (isSettingsChange(actionType)) Lucide.Settings2 else Lucide.Flag
        null                           -> Lucide.Activity
    }
}

/** `KINCARE_ARRIVED` reads "KinCare arrived": brand words in their casing (#1881). */
internal fun humanizeAction(actionType: String): String = brandWords(actionType).ifEmpty { "Event" }


/**
 * #1839: the stored key of a look at a household. Since operator ruling
 * 2026-11-12 only an Auntie's looks write it; rows stored before then carry the
 * owner's looks too. A routine look, never a warning. Same rule as the web
 * (`activityTitle` in `lib/activityDetail.ts`) and the other Kotlin client.
 */
internal const val HOUSEHOLD_LOOK_ACTION = "OPERATOR_CROSSTENANT_ACCESS"
internal const val HOUSEHOLD_LOOK_TITLE = "Household opened"

internal fun isHouseholdLook(actionType: String): Boolean = actionType.trim().uppercase() == HOUSEHOLD_LOOK_ACTION

/**
 * The row's bold line: the kind's plain title, or its key in words (#1818,
 * #1881). The stored key itself is never on screen. Same rule as the web and
 * the desktop console.
 */
internal fun activityTitle(actionType: String): String = activityTitleWords(actionType)

/** True when [iso] looks like a parseable ISO-8601 date-time (at least yyyy-MM-dd). */
private fun isParseableTimestamp(iso: String): Boolean = runCatching {
    if (iso.length < 10) return@runCatching false
    iso.substring(0, 4).toInt()
    iso.substring(5, 7).toInt() in 1..12
    iso.substring(8, 10).toInt() in 1..31
    true
}.getOrDefault(false)

/** Mockup-style relative-day label: "Today / May 27", "Yesterday / May 26", else "May 24". */
internal fun relativeDayLabel(dateIso: String, todayKey: String, yesterdayKey: String): String {
    val pretty = prettyDate(dateIso)
    return when (dateIso) {
        todayKey     -> "Today · $pretty"
        yesterdayKey -> "Yesterday · $pretty"
        // #1599: a day from another year says which, the log spans more than one.
        else         -> if (dateIso.take(4) == todayKey.take(4)) pretty else "$pretty, ${dateIso.take(4)}"
    }
}

private fun prettyDate(iso: String): String = runCatching {
    if (iso.length < 10) return@runCatching iso.ifBlank { "Undated" }
    val month = MONTHS[iso.substring(5, 7).toInt() - 1]
    val day = iso.substring(8, 10).trimStart('0').ifBlank { "0" }
    "$month $day"
}.getOrDefault(iso.ifBlank { "Undated" })

private fun shortTime(iso: String, zone: ZoneId): String =
    activityWhen(iso, zone)?.clock ?: iso.ifBlank { "--:--" }

/**
 * Decrements an ISO date key (yyyy-MM-dd) by one day for the "Yesterday" label.
 * Returns a non-matching sentinel if [todayKey] is not a parseable date, so we
 * simply never label anything "Yesterday" rather than mislabel.
 */
private fun isoDateMinusOneDay(todayKey: String): String = runCatching {
    if (todayKey.length < 10) return@runCatching ""
    var year = todayKey.substring(0, 4).toInt()
    var month = todayKey.substring(5, 7).toInt()
    var day = todayKey.substring(8, 10).toInt() - 1
    if (day < 1) {
        month -= 1
        if (month < 1) { month = 12; year -= 1 }
        day = daysInMonth(year, month)
    }
    "${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}"
}.getOrDefault("")

private fun daysInMonth(year: Int, month: Int): Int = when (month) {
    1, 3, 5, 7, 8, 10, 12 -> 31
    4, 6, 9, 11           -> 30
    2 -> if ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0) 29 else 28
    else -> 30
}

private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
