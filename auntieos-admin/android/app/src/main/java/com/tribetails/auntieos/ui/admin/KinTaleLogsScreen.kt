package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.domain.AdminTime
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.composables.icons.lucide.Archive
import com.composables.icons.lucide.ClipboardList
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.FileText
import com.composables.icons.lucide.Images
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MailCheck
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.Send
import com.composables.icons.lucide.Settings
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.UserPlus
import com.composables.icons.lucide.X
import com.tribetails.auntieos.data.model.Draft
import com.tribetails.auntieos.data.model.DraftListPlace
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.model.isUntriagedOrphan
import com.tribetails.auntieos.domain.cutWhole
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.DenInfoTip
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.components.AuntieChip
import com.tribetails.auntieos.ui.components.AuntieDialog
import com.tribetails.auntieos.ui.components.AuntieEntityRow
import com.tribetails.auntieos.ui.components.AuntieField
import com.tribetails.auntieos.ui.components.AuntieIconTile
import com.tribetails.auntieos.ui.components.AuntiePullRefresh
import com.tribetails.auntieos.ui.components.AuntieScreenScaffold
import com.tribetails.auntieos.ui.components.AuntieSearchField
import com.tribetails.auntieos.ui.components.AuntieStatusPill
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.DenPanel
import com.tribetails.auntieos.ui.components.DenScreenHeading
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.components.StatusToast
import com.tribetails.auntieos.ui.components.ToastKind
import com.tribetails.auntieos.ui.kintales.sentViaWords
import com.tribetails.auntieos.ui.theme.AuntieTheme
import com.tribetails.auntieos.ui.components.RailScreen
import com.tribetails.auntieos.ui.components.railKicker

private enum class Bucket(val label: String) {
    Failed ("Needs another look"),
    Drafts ("Drafts"),
    Sent   ("Sent"),
    // #2457: an approved Social post, Blog post or General draft: saved, sent to nobody.
    Approved ("Approved"),
}

// Triage sheet routing: null = closed. Each variant carries the orphan being
// triaged so the modal stays in sync after recomposition.
private sealed class TriageSheet {
    data class Assign(val report: KinCareReport)    : TriageSheet()
    data class Duplicate(val report: KinCareReport) : TriageSheet()
    data class Archive(val report: KinCareReport)   : TriageSheet()
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun KinTaleLogsScreen(
    viewModel: AdminDataViewModel = viewModel(),
    onBack: () -> Unit,
    onOpenReport: (sessionId: String) -> Unit = {},
    /**
     * #1563: opens one `generated_drafts` doc in Communicate, where a draft is
     * reviewed, sent or deleted. Drafts were not listed here at all before.
     */
    onOpenDraft: (draftId: String) -> Unit = {},
    /**
     * The logs mock's one head control, "Edit templates", which opens the
     * KinTale template editor. Null renders no control at all rather than a
     * button that no-ops (the Buttons.tsx ControlShell rule, applied here).
     */
    onOpenTemplates: (() -> Unit)? = null,
) {
    val reports by viewModel.kinCareReports.collectAsState()
    val generatedDrafts by viewModel.generatedDrafts.collectAsState()
    // #2440: the Communicate drafts that are past approving.
    val goneDrafts by viewModel.goneGeneratedDrafts.collectAsState()
    val draftsError by viewModel.generatedDraftsError.collectAsState()
    val isLoading by viewModel.isLoading.collectAsState()
    val kinfolkList by viewModel.kinfolkDirectory.collectAsState()
    val triageResult by viewModel.triageResult.collectAsState()
    // #1592: rows name their service from the KinCare catalog, never `visit_60`.
    val serviceRates by viewModel.serviceRates.collectAsState()
    // Read for the count chip only. A failed read leaves `isLoading` false and
    // the list empty, so without this the chip would report "0 loaded" about a
    // collection it never managed to read. The screen's own empty state over a
    // failed read is a separate, pre-existing gap and is untouched here.
    val loadError by viewModel.error.collectAsState()
    // #1594: the search and the sort survive opening a KinTale and coming Back.
    // Plain `remember` state is dropped when this destination leaves the screen.
    val listFilter = rememberKinTaleListFilter()
    var searchQuery by listFilter::search
    var sortMode by listFilter::sort
    var activeSheet by remember { mutableStateOf<TriageSheet?>(null) }

    LaunchedEffect(Unit) {
        viewModel.loadKinCareReports()
        viewModel.loadGeneratedDrafts()
        viewModel.loadKinfolkDirectory()
    }

    // Split orphans out and exclude triaged reports from the main buckets.
    // Triaged rows (assigned / duplicate / archived_bad_data) are intentionally
    // hidden - admin already handled them. A future "Triage History" view can
    // surface them again once we add filter chips.
    val orphans = reports.filter { it.isUntriagedOrphan() }
    val nonOrphanActive = reports.filter { !it.isUntriagedOrphan() && it.triageStatus.isBlank() }

    // List search (always on, finished + wired). Client-side filter over loaded
    // KinTales only; no server-side report search exists.
    val matching = nonOrphanActive.filter { matchesSearch(it, searchQuery) }
    val grouped = sortReports(matching, sortMode).groupBy { bucketFor(it) }
    // #1563: the generated drafts join the Drafts bucket and every count.
    val matchingDrafts = generatedDrafts.filter { matchesDraftSearch(it, searchQuery) }
    // #2440: a draft that went out is listed under Sent. #2452: one whose
    // send got no answer is under Needs another look, never Sent.
    val nowMs = remember(goneDrafts) { System.currentTimeMillis() }
    val matchingGone = goneDrafts.filter { matchesDraftSearch(it, searchQuery) }
    val loadedCount = nonOrphanActive.size + generatedDrafts.size + goneDrafts.size
    val matchingCount = matching.size + matchingDrafts.size + matchingGone.size

    // The two readings of that filter, both decided in one place so the chip in
    // the heading and the list below it can never tell different stories.
    val countLabel = resultCountLabel(
        loaded = loadedCount,
        matching = matchingCount,
        isLoading = isLoading,
        hasError = loadError != null,
    )
    val outcome = listOutcome(
        loaded = loadedCount,
        matching = matchingCount,
        orphans = orphans.size,
        isLoading = isLoading,
    )

    AuntieScreenScaffold(title = "KinTales", onBack = onBack) {
        Box(modifier = Modifier.fillMaxSize()) {
            AuntiePullRefresh(
                isRefreshing = isLoading,
                onRefresh = {
                    viewModel.loadKinCareReports()
                    viewModel.loadGeneratedDrafts()
                },
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(20.dp),
                ) {
                    Spacer(Modifier.size(4.dp))

                    DenScreenHeading(
                        kicker   = railKicker(RailScreen.KINTALES),
                        title    = "KinTales",
                        subtitle = "Every recap that goes home to a Kinfolk after care",
                        // The mock's `.head .ico`: the ClipboardList tile in the
                        // orange wash, 42dp, before the title block.
                        leading = {
                            AuntieIconTile(icon = Lucide.ClipboardList, tone = AuntieStatusTone.Orange, size = 42.dp)
                        },
                        // The result-count chip (mock SUGGESTION 3), on the band's
                        // badge row now that the trailing slot holds the mock's
                        // control. Absent, not zero, until there is something
                        // real to count.
                        badges = countLabel?.let {
                            { AuntieStatusPill(label = it, mono = true, compact = true) }
                        },
                        // The mock's one head control. There is no "New KinTale"
                        // here: a KinTale is only ever started from a Kin Care
                        // (operator ruling 2026-09-10, #676).
                        trailing = onOpenTemplates?.let { open ->
                            {
                                GhostButton(
                                    label = "Edit templates",
                                    onClick = open,
                                    leading = {
                                        Icon(Lucide.Settings, contentDescription = null, modifier = Modifier.size(14.dp))
                                    },
                                )
                            }
                        },
                    )

                    // List search (always on). Client-side filter over loaded KinTales
                    // only; disclose that limitation (fail loud) so it is not mistaken
                    // for a full-archive search.
                    AuntieSearchField(
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                        placeholder = "Search KinTales by Kinfolk, headline or body...",
                        leadingIcon = Lucide.Search,
                        onClear = { searchQuery = "" },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.size(6.dp))
                    // #1827: what the search reaches is guidance, an info tip, not a line under the field.
                    DenInfoTip("Filters the KinTales loaded here, not the full archive.")

                    // KT1 (A8): operator-chosen ordering for the list (organizes Sent).
                    SortChipRow(selected = sortMode, onSelect = { sortMode = it })

                    // The triage queue is drawn from the outcome above, never
                    // filtered by the search: an untriaged migration row is work
                    // owed regardless of what the operator typed, and hiding it
                    // behind a query would quietly retire it.
                    if (orphans.isNotEmpty()) {
                        NeedsTriageSection(
                            orphans     = orphans,
                            onAssign    = { activeSheet = TriageSheet.Assign(it) },
                            onDuplicate = { activeSheet = TriageSheet.Duplicate(it) },
                            onArchive   = { activeSheet = TriageSheet.Archive(it) },
                        )
                    }

                    when (outcome) {
                        // The pull-refresh indicator is already saying this.
                        ListOutcome.Loading -> Unit
                        ListOutcome.Empty   -> EmptyState()
                        ListOutcome.NoMatch -> NoMatchState(searchQuery) { searchQuery = "" }
                        ListOutcome.Rows    -> Bucket.entries.forEach { bucket ->
                            val items = grouped[bucket].orEmpty()
                            val drafts = draftsInBucket(bucket.name, matchingDrafts, matchingGone, nowMs)
                            if (items.isNotEmpty() || drafts.isNotEmpty()) {
                                BucketGroup(
                                    bucket       = bucket,
                                    reports      = items,
                                    drafts       = drafts,
                                    nowMs        = nowMs,
                                    serviceRates = serviceRates,
                                    onOpenReport = onOpenReport,
                                    onOpenDraft  = onOpenDraft,
                                )
                            }
                        }
                    }
                    // A failed drafts read never passes for "no drafts".
                    draftsError?.let { msg ->
                        Text(
                            text  = "Drafts could not be loaded ($msg), so the Drafts count is missing them.",
                            style = AuntieTheme.typography.bodySmall,
                            color = AuntieTheme.colors.error,
                        )
                    }

                    Spacer(Modifier.size(4.dp))
                }
            }

            // Status toast for triage actions. Anchored to top of the screen so
            // it stays visible even when the modal closes mid-action.
            StatusToast(
                visible = triageResult != null,
                message = triageResult?.message.orEmpty(),
                kind    = if (triageResult?.success == true) ToastKind.Success else ToastKind.Error,
                onDismiss = { viewModel.clearTriageResult() },
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(horizontal = 16.dp),
            )
        }
    }

    // Triage modals - at most one open at a time, gated by activeSheet.
    when (val sheet = activeSheet) {
        is TriageSheet.Assign -> AssignKinfolkDialog(
            report   = sheet.report,
            kinfolk  = kinfolkList,
            onCancel = { activeSheet = null },
            onConfirm = { kinfolk ->
                val fullName = listOf(kinfolk.firstName, kinfolk.lastName)
                    .filter { it.isNotBlank() }
                    .joinToString(" ")
                    .ifBlank { "Unnamed Kinfolk" }
                viewModel.assignOrphanReport(sheet.report.id, kinfolk.id, fullName)
                activeSheet = null
            },
        )
        is TriageSheet.Duplicate -> MarkDuplicateDialog(
            report      = sheet.report,
            candidates  = nonOrphanActive,
            onCancel    = { activeSheet = null },
            onConfirm   = { canonicalId ->
                viewModel.markOrphanAsDuplicate(sheet.report.id, canonicalId)
                activeSheet = null
            },
        )
        is TriageSheet.Archive -> ArchiveBadDataDialog(
            report    = sheet.report,
            onCancel  = { activeSheet = null },
            onConfirm = { reason ->
                viewModel.archiveOrphanAsBad(sheet.report.id, reason)
                activeSheet = null
            },
        )
        null -> Unit
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Needs Triage section - orphan list + per-row action buttons
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun NeedsTriageSection(
    orphans: List<KinCareReport>,
    onAssign: (KinCareReport) -> Unit,
    onDuplicate: (KinCareReport) -> Unit,
    onArchive: (KinCareReport) -> Unit,
) {
    DenPanel(
        title    = "Needs triage",
        subtitle = "Pre-cutover visit logs migrated without a Kinfolk link. Assign, mark duplicate, or archive each.",
        trailing = {
            AuntieStatusPill(
                label = "${orphans.size} orphan${if (orphans.size == 1) "" else "s"}",
                tone  = AuntieStatusTone.Orange,
                mono  = true,
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            // Warning banner: surfaces the migration orphans that still need an
            // admin decision. Copy is verbatim from the prior source.
            AuntieBanner(
                tone = AuntieBannerTone.Warning,
                icon = Lucide.TriangleAlert,
            ) {
                Text(
                    text  = "These rows have no Kinfolk and no triage decision yet. Resolve each before it counts as a real KinTale.",
                    style = AuntieTheme.typography.bodySmall,
                    color = AuntieTheme.colors.textDim,
                )
            }

            orphans.forEach { report ->
                OrphanRow(
                    report = report,
                    onAssign = { onAssign(report) },
                    onDuplicate = { onDuplicate(report) },
                    onArchive = { onArchive(report) },
                )
            }
        }
    }
}

@Composable
private fun OrphanRow(
    report: KinCareReport,
    onAssign: () -> Unit,
    onDuplicate: () -> Unit,
    onArchive: () -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(c.surfaceGlass)
            .border(dims.borderHairline, c.borderSoft, RoundedCornerShape(10.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text  = orphanWhen(report, java.time.LocalDate.now().year),
                style = AuntieTheme.typography.mono.copy(fontWeight = FontWeight.SemiBold),
                color = c.textDim,
            )
            Text("·", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
            Text(
                text  = sentViaWords(report.sentVia) ?: "imported",
                style = AuntieTheme.typography.mono,
                color = c.textDim,
            )
        }
        Text(
            text  = bodyPreview(report.bodyCopy),
            style = AuntieTheme.typography.bodyMedium,
            color = c.textPrimary,
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PrimaryButton(
                label   = "Assign",
                onClick = onAssign,
                modifier = Modifier.weight(1f),
                leading = { Icon(Lucide.UserPlus, contentDescription = null, modifier = Modifier.size(14.dp)) },
            )
            GhostButton(
                label   = "Duplicate",
                onClick = onDuplicate,
                modifier = Modifier.weight(1f),
                leading = { Icon(Lucide.Copy, contentDescription = null, modifier = Modifier.size(14.dp)) },
            )
            GhostButton(
                label   = "Archive",
                onClick = onArchive,
                modifier = Modifier.weight(1f),
                leading = { Icon(Lucide.Archive, contentDescription = null, modifier = Modifier.size(14.dp)) },
            )
        }
    }
}

/**
 * Trim the report body to roughly 80 chars for the list-row preview. We collapse
 * whitespace so multi-line drafts don't blow out the row height.
 */
internal fun bodyPreview(body: String): String {
    val cleaned = body.replace(Regex("\\s+"), " ").trim()
    if (cleaned.isBlank()) return "(empty body)"
    return if (cleaned.length <= 80) cleaned else cutWhole(cleaned, 80) + "…"
}

// ─────────────────────────────────────────────────────────────────────────────
// Triage dialogs (Den modal scaffold)
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun AssignKinfolkDialog(
    report: KinCareReport,
    kinfolk: List<Kinfolk>,
    onCancel: () -> Unit,
    onConfirm: (Kinfolk) -> Unit,
) {
    var selected by remember { mutableStateOf<Kinfolk?>(null) }
    var query by remember { mutableStateOf("") }
    val filtered = remember(kinfolk, query) {
        val q = query.lowercase().trim()
        if (q.isBlank()) kinfolk
        else kinfolk.filter {
            "${it.firstName} ${it.lastName}".lowercase().contains(q) ||
                it.phoneNumber.lowercase().contains(q) ||
                it.email.lowercase().contains(q)
        }
    }

    AuntieDialog(
        visible = true,
        title = TRIAGE_ASSIGN_TITLE,
        onDismiss = onCancel,
        maxWidth = 520.dp,
        closeIcon = Lucide.X,
        leadingIcon = { AuntieIconTile(icon = Lucide.UserPlus, tone = AuntieStatusTone.Orange, size = 36.dp) },
        footer = {
            GhostButton(label = "Cancel", onClick = onCancel)
            PrimaryButton(
                label = "Assign",
                enabled = selected != null,
                onClick = { selected?.let(onConfirm) },
            )
        },
    ) {
        AuntieField(
            value = query,
            onValueChange = { query = it },
            placeholder = "Search Kinfolk by name, phone, or email",
            leading = { Icon(Lucide.Search, contentDescription = null) },
            modifier = Modifier.fillMaxWidth(),
        )
        if (kinfolk.isEmpty()) {
            EmptyHint("No Kinfolk loaded. Pull to refresh.", error = true)
        } else {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 320.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (filtered.isEmpty()) {
                    EmptyHint("No matching Kinfolk.")
                } else {
                    filtered.forEach { k ->
                        val name = "${k.firstName} ${k.lastName}".trim().ifBlank { "Unnamed Kinfolk" }
                        val sub = listOfNotNull(
                            k.phoneNumber.ifBlank { null },
                            k.email.ifBlank { null },
                        ).joinToString(" · ")
                        AuntieEntityRow(
                            title = name,
                            subtitle = sub.ifBlank { null },
                            selected = selected?.id == k.id,
                            onClick = { selected = k },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MarkDuplicateDialog(
    report: KinCareReport,
    candidates: List<KinCareReport>,
    onCancel: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var selectedId by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    val filtered = remember(candidates, query) {
        val q = query.lowercase().trim()
        val pool = candidates.filter { it.id != report.id }
        if (q.isBlank()) pool.take(50)
        else pool.filter {
            it.kinfolkName.lowercase().contains(q) ||
                it.bodyCopy.lowercase().contains(q) ||
                it.id.lowercase().contains(q)
        }
    }

    AuntieDialog(
        visible = true,
        title = TRIAGE_DUPLICATE_TITLE,
        onDismiss = onCancel,
        maxWidth = 520.dp,
        closeIcon = Lucide.X,
        hint = "Pick the existing KinTale that this orphan duplicates. Triaged rows are hidden from search.",
        leadingIcon = { AuntieIconTile(icon = Lucide.Copy, tone = AuntieStatusTone.Purple, size = 36.dp) },
        footer = {
            GhostButton(label = "Cancel", onClick = onCancel)
            PrimaryButton(
                label = "Mark duplicate",
                enabled = selectedId.isNotBlank(),
                onClick = { onConfirm(selectedId) },
            )
        },
    ) {
        AuntieField(
            value = query,
            onValueChange = { query = it },
            placeholder = "Search by Kinfolk name or body",
            leading = { Icon(Lucide.Search, contentDescription = null) },
            modifier = Modifier.fillMaxWidth(),
        )
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 320.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (filtered.isEmpty()) {
                EmptyHint("No matching reports.")
            } else {
                filtered.forEach { canon ->
                    AuntieEntityRow(
                        title = duplicateCandidateLabel(canon, java.time.LocalDate.now().year),
                        subtitle = bodyPreview(canon.bodyCopy),
                        selected = selectedId == canon.id,
                        onClick = { selectedId = canon.id },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

@Composable
private fun ArchiveBadDataDialog(
    report: KinCareReport,
    onCancel: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    val c = AuntieTheme.colors
    var reason by remember { mutableStateOf("") }
    val trimmed = reason.trim()
    val valid = trimmed.length >= 5

    AuntieDialog(
        visible = true,
        title = TRIAGE_ARCHIVE_TITLE,
        onDismiss = onCancel,
        maxWidth = 520.dp,
        closeIcon = Lucide.X,
        hint = TRIAGE_ARCHIVE_HINT,
        leadingIcon = { AuntieIconTile(icon = Lucide.Archive, tone = AuntieStatusTone.Error, size = 36.dp) },
        footer = {
            GhostButton(label = "Cancel", onClick = onCancel)
            PrimaryButton(
                label = "Archive",
                enabled = valid,
                onClick = { onConfirm(trimmed) },
            )
        },
    ) {
        AuntieField(
            value = reason,
            onValueChange = { reason = it },
            label = "Archive reason (≥ 5 chars)",
            placeholder = "e.g. test data from May 10 migration",
            singleLine = false,
            minLines = 2,
            maxLines = 4,
            isError = reason.isNotEmpty() && !valid,
            modifier = Modifier.fillMaxWidth(),
        )
        if (reason.isNotEmpty() && !valid) {
            Text(
                text = "Reason must be at least 5 characters.",
                style = AuntieTheme.typography.labelSmall,
                color = c.error,
            )
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Report buckets - Den panel + status-icon-tile rows
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun BucketGroup(
    bucket: Bucket,
    reports: List<KinCareReport>,
    drafts: List<Draft> = emptyList(),
    nowMs: Long = System.currentTimeMillis(),
    serviceRates: Map<String, String> = emptyMap(),
    onOpenReport: (sessionId: String) -> Unit = {},
    onOpenDraft: (draftId: String) -> Unit = {},
) {
    // The mock's `.bucket-head`: the label, then the count as the mono note on
    // the rule (`DenPanel.meta`), never a pill that reads as a status.
    DenPanel(
        title = bucket.label,
        meta = "${reports.size + drafts.size}",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            reports.forEach { ReportRow(it, onOpenReport, serviceRates) }
            drafts.forEach { GeneratedDraftRow(it, onOpenDraft, it.listPlace(nowMs)) }
        }
    }
}
/**
 * #2440: the generated drafts one bucket lists. [unsent] is the Drafts bucket
 * as it was; [gone] are the Communicate drafts past approving, filed by
 * [Draft.listPlace]: Sent for one that went out, Needs another look for an
 * Email or Text whose send got no answer (#2452), and Drafts for one still
 * being sent. [bucket] is the bucket's name. Pure; tested.
 */
internal fun draftsInBucket(bucket: String, unsent: List<Draft>, gone: List<Draft>, nowMs: Long): List<Draft> {
    fun placed(place: DraftListPlace) = gone.filter { it.listPlace(nowMs) == place }
    return when (bucket) {
        "Failed" -> placed(DraftListPlace.Unconfirmed)
        // #1999: a Communicate draft still being sent is in Communicate >
        // Saved drafts; only a KinTale one could be filed here.
        "Drafts" -> unsent + placed(DraftListPlace.Sending).filter { it.isKinTaleDraft }
        "Sent" -> placed(DraftListPlace.Sent)
        "Approved" -> placed(DraftListPlace.Approved)
        else -> emptyList()
    }
}
/** #2440: the words on a draft row's pill, by where the list files it. Pure; tested. */
internal fun draftRowPillLabel(place: DraftListPlace?): String = when (place) {
    DraftListPlace.Sent -> "Sent"
    DraftListPlace.Unconfirmed -> "Not confirmed"
    DraftListPlace.Sending -> "Sending"
    DraftListPlace.Approved -> "Approved"
    // #1598: "Draft" everywhere, never the stored `pending` / `generated`.
    null -> "Draft"
}
/**
 * #1563: one `generated_drafts` doc in the Drafts bucket. Same frame as
 * [ReportRow]; the submeta names the draft's type ("visit report", "sms"),
 * because the generator writes every kind of message into this collection.
 * Always tappable: it opens the draft in Communicate.
 *
 * #2440: [place] is where the list files a Communicate draft that is past
 * approving. It picks the tile and the pill; null is a draft.
 */
@Composable
internal fun GeneratedDraftRow(draft: Draft, onOpenDraft: (draftId: String) -> Unit, place: DraftListPlace? = null) {
    val tone = when (place) {
        DraftListPlace.Sent -> AuntieStatusTone.Success
        DraftListPlace.Unconfirmed -> AuntieStatusTone.Error
        DraftListPlace.Sending, null -> AuntieStatusTone.Neutral
        DraftListPlace.Approved -> AuntieStatusTone.Teal
    }
    val icon = when (place) {
        DraftListPlace.Sent -> Lucide.MailCheck
        DraftListPlace.Unconfirmed -> Lucide.TriangleAlert
        DraftListPlace.Sending, DraftListPlace.Approved, null -> Lucide.FileText
    }
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val name = draft.kinfolkName.orEmpty()
    val shape = RoundedCornerShape(10.dp)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(c.surfaceGlass)
            .border(dims.borderHairline, c.border, shape)
            .clickable(onClickLabel = "Open draft") { onOpenDraft(draft.id) }
            .padding(horizontal = 15.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(13.dp),
    ) {
        AuntieIconTile(icon = icon, tone = tone, size = 36.dp)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                text  = name.ifBlank { "Unnamed Kinfolk" },
                style = if (name.isBlank()) {
                    AuntieTheme.typography.titleMedium.copy(fontStyle = FontStyle.Italic, fontWeight = FontWeight.Normal)
                } else {
                    AuntieTheme.typography.titleMedium
                },
                color = if (name.isBlank()) c.textDim else c.textPrimary,
            )
            Text(
                text  = draftSubmeta(draft),
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            kinTaleRowHeadline(draft.generatedTitle)?.let { KinTaleRowHeadline(it) }
        }
        AuntieStatusPill(label = draftRowPillLabel(place), tone = tone, compact = true)
    }
}

/**
 * A KinTale report row, hand-rolled because [AuntieEntityRow] exposes only a
 * String? subtitle and so cannot host the multi-line submeta + pip stack. Layout
 * mirrors the web counterpart's row: a status-icon tile, then a text column
 * (Fraunces name, serviceType · visit-timestamp submeta, media/channel pips),
 * then a trailing status pill. The whole row is tappable when a sessionId is
 * present and routes to the report via [onOpenReport].
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ReportRow(
    report: KinCareReport,
    onOpenReport: (sessionId: String) -> Unit = {},
    serviceRates: Map<String, String> = emptyMap(),
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val tone = statusTone(report.status)
    val icon = statusIcon(report.status)
    val tappable = report.sessionId.isNotBlank()
    val unnamed = report.kinfolkName.isBlank()

    val interaction = remember { MutableInteractionSource() }
    val hovered by interaction.collectIsHoveredAsState()
    val shape = RoundedCornerShape(10.dp)
    val borderColor = if (hovered && tappable) c.primary.copy(alpha = 0.4f) else c.border

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(c.surfaceGlass)
            .border(dims.borderHairline, borderColor, shape)
            .then(
                if (tappable) {
                    Modifier.clickable(
                        interactionSource = interaction,
                        indication = null,
                        onClick = { onOpenReport(report.sessionId) },
                    )
                } else {
                    Modifier
                },
            )
            .padding(horizontal = 15.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(13.dp),
    ) {
        AuntieIconTile(icon = icon, tone = tone, size = 36.dp)

        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                text  = report.kinfolkName.ifBlank { "Unnamed Kinfolk" },
                style = if (unnamed) {
                    AuntieTheme.typography.titleMedium.copy(fontStyle = FontStyle.Italic, fontWeight = FontWeight.Normal)
                } else {
                    AuntieTheme.typography.titleMedium
                },
                color = if (unnamed) c.textDim else c.textPrimary,
            )
            SubMetaColumn(report, serviceRates)
            kinTaleRowHeadline(report.title)?.let { KinTaleRowHeadline(it) }
        }

        // The mock's `.pill`: the compact capsule at the row's right edge.
        AuntieStatusPill(
            label = report.status.lowercase().replace('_', ' '),
            tone = tone,
            compact = true,
        )
    }
}

/** Test tag on a KinTale row's headline line (#2059). */
internal const val KIN_TALE_ROW_HEADLINE_TAG = "kintale-row-headline"
/**
 * #2059: the headline a KinTale row shows, or null when it has none. Blank and
 * whitespace-only both mean none, so the row draws no empty line. Pure; tested.
 */
internal fun kinTaleRowHeadline(title: String?): String? = title?.trim()?.takeIf { it.isNotEmpty() }
/**
 * #2059 (operator ruling 2026-11-13): the tale's headline as the last, lighter
 * line of a Drafts or Sent row, so two tales for one household and KinCare can
 * be told apart. The mock draws no headline, so it takes the submeta's face and
 * dim colour. One line with an ellipsis; the full text is the content
 * description, so TalkBack reads all of it.
 */
@Composable
internal fun KinTaleRowHeadline(text: String) {
    Text(
        text = text,
        style = AuntieTheme.typography.bodySmall,
        color = AuntieTheme.colors.textDim,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .testTag(KIN_TALE_ROW_HEADLINE_TAG)
            .semantics { contentDescription = text },
    )
}
/**
 * The text under the Kinfolk name: serviceType · visit timestamp, then the meta
 * pips (media count, send channel).
 */
@Composable
private fun SubMetaColumn(report: KinCareReport, serviceRates: Map<String, String>) {
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val serviceType = kinTaleServiceLabel(report.serviceType, serviceRates)
            if (serviceType.isNotBlank()) {
                Text(serviceType, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                Text("·", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
            }
            Text(visitTimestamp(report), style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }
        MetaRow(report)
    }
}

@Composable
private fun MetaRow(report: KinCareReport) {
    val c = AuntieTheme.colors
    val mediaCount = report.mediaFileIds.size
    // #1817: a stored marker this screen cannot say in words draws no pip.
    val sentVia    = report.sentVia.takeIf { it.isNotBlank() }?.let(::sentViaWords)

    if (mediaCount == 0 && sentVia == null) return

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (mediaCount > 0) {
            Pip(icon = Lucide.Images, label = "$mediaCount", tint = c.textDim)
        }
        if (sentVia != null) {
            Pip(icon = Lucide.Send, label = sentVia, tint = c.textDim)
        }
    }
}


@Composable
private fun Pip(icon: ImageVector, label: String, tint: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(11.dp))
        Text(label, style = AuntieTheme.typography.mono, color = tint)
    }
}

@Composable
private fun EmptyState() {
    DenPanel(title = "KinTales") {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            AuntieIconTile(icon = Lucide.ClipboardList, tone = AuntieStatusTone.Neutral, size = 44.dp)
            Text(
                text = "No KinTales found",
                style = AuntieTheme.typography.headlineSmall,
                color = AuntieTheme.colors.textPrimary,
            )
            EmptyHint("No KinTale records found in this workspace.")
        }
    }
}

/** #2008: the no-match line names the search, as the Directory's does. Pure; tested. */
internal fun kinTaleNoMatchTitle(query: String): String = "No KinTales match \"${query.trim()}\""
/**
 * A search that matched none of the loaded KinTales, said out loud, with the
 * way back (#2008: it used to talk about "loaded" rows and offer nothing).
 *
 * Deliberately worded apart from [EmptyState]'s "No KinTales found": one means
 * the workspace has none, the other means this query has none, and a screen that
 * renders the same nothing for both is the defect. Same copy as the web screen's
 * own no-match hint.
 */
@Composable
private fun NoMatchState(query: String, onClear: () -> Unit) {
    DenPanel(title = "KinTales") {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            AuntieIconTile(icon = Lucide.Search, tone = AuntieStatusTone.Neutral, size = 44.dp)
            Text(
                text  = kinTaleNoMatchTitle(query),
                style = AuntieTheme.typography.headlineSmall,
                color = AuntieTheme.colors.textPrimary,
            )
            GhostButton(label = "Clear search", onClick = onClear)
        }
    }
}

@Composable
private fun statusTone(status: String): AuntieStatusTone = when (status.uppercase()) {
    "SENT"   -> AuntieStatusTone.Success
    "FAILED" -> AuntieStatusTone.Error
    else     -> AuntieStatusTone.Neutral
}

private fun statusIcon(status: String): ImageVector = when (status.uppercase()) {
    "SENT"   -> Lucide.MailCheck
    "FAILED" -> Lucide.TriangleAlert
    else     -> Lucide.FileText
}

private fun bucketFor(r: KinCareReport): Bucket = when (r.status.uppercase()) {
    "SENT"   -> Bucket.Sent
    "FAILED" -> Bucket.Failed
    else     -> Bucket.Drafts
}

/** KT1: the sort selector: one chip per ReportSort, wraps on a narrow screen. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SortChipRow(selected: ReportSort, onSelect: (ReportSort) -> Unit) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ReportSort.entries.forEach { mode ->
            AuntieChip(label = mode.label, selected = mode == selected, onClick = { onSelect(mode) })
        }
    }
}

/**
 * The date a row sorts on: the first non-blank of its date fields, PARSED
 * (#1599). Raw strings put the migrated free text ("September 3, 2025 2:02pm")
 * above every ISO row, so this is epoch milliseconds, null when unreadable.
 */
internal fun sortMillis(r: KinCareReport): Long? =
    // #1856: the same fields, in the same order, as the row's date label
    // (`reportWhen`). Sorting on sentAt first put rows out of the order their
    // labels read, so a list ran "newest first" by a date nobody could see.
    kinTaleSortMillis(sequenceOf(r.visitDate, r.arrivedAt, r.sentAt, r.createdAt).firstOrNull { !it.isNullOrBlank() })

/** KT1 (A8): operator-chosen ordering for the KinTales list. Mirror of web ReportSort. */
internal enum class ReportSort(val label: String) {
    Newest("Newest"), Oldest("Oldest"), Kinfolk("Kinfolk A–Z"), Service("Service type"),
}

internal fun sortReports(reports: List<KinCareReport>, mode: ReportSort): List<KinCareReport> = when (mode) {
    ReportSort.Newest  -> reports.sortedWith(kinTaleDateComparator(true, ::sortMillis))
    ReportSort.Oldest  -> reports.sortedWith(kinTaleDateComparator(false, ::sortMillis))
    ReportSort.Kinfolk -> reports.sortedWith(
        compareBy<KinCareReport> { it.kinfolkName.lowercase() }.then(kinTaleDateComparator(true, ::sortMillis)),
    )
    ReportSort.Service -> reports.sortedWith(
        compareBy<KinCareReport> { it.serviceType.orEmpty().lowercase() }.then(kinTaleDateComparator(true, ::sortMillis)),
    )
}

/**
 * The result-count chip's text, or null for "render no chip at all".
 *
 * Null is the whole reason this is a function. Before the first read lands, or
 * after one has failed, there is no count, and a pill reading "0 loaded" over a
 * collection nobody has managed to read is a confident zero about an unknown,
 * which is the exact failure class this app refuses. A FAILED read is the
 * sharper half of that: it leaves `isLoading` false and the list empty, so
 * nothing else in the state distinguishes it from an empty workspace.
 *
 * Rows already on screen settle it either way. A refresh, failed or in flight,
 * over twelve visible rows still leaves twelve visible rows, so the chip keeps
 * describing them rather than blinking out.
 *
 * #2008: it names what it counts ("12 KinTales", "3 of 12 KinTales"), the same
 * words the web screen uses, never "loaded". The line under the search field
 * already says those rows are what the search covers. A search that matched
 * nothing renders no chip: the list says so in a sentence, and "0 of 12" beside
 * it is noise.
 *
 * Both platforms pick between the two forms by whether anything was actually
 * excluded, not by whether a control is set, so a search that happens to match
 * every row reads as the plain count rather than as the noise "12 of 12".
 */
internal fun resultCountLabel(
    loaded: Int,
    matching: Int,
    isLoading: Boolean,
    hasError: Boolean,
): String? {
    if (loaded == 0 && (isLoading || hasError)) return null
    if (matching == 0 && loaded > 0) return null
    return if (matching == loaded) {
        "$loaded KinTale${if (loaded == 1) "" else "s"}"
    } else {
        "$matching of $loaded KinTales"
    }
}

/** What the list area below the triage section should render. See [listOutcome]. */
internal enum class ListOutcome { Loading, Empty, NoMatch, Rows }

/**
 * Which of the four list states is true, decided once so the buckets and the
 * copy can never disagree.
 *
 * [NoMatch] exists because it used to be unrepresentable: a search that excluded
 * every row left this screen rendering a search field over nothing at all, with
 * no line saying why, and no way to tell that from an empty workspace. The two
 * are different facts and the screen now says which one it means.
 *
 * Orphans are counted separately from [loaded] and never suppress the triage
 * section: a search that empties the list does not settle an untriaged migration
 * row, and orphans on their own are content, not an empty workspace.
 */
internal fun listOutcome(loaded: Int, matching: Int, orphans: Int, isLoading: Boolean): ListOutcome =
    when {
        loaded == 0 && orphans == 0 && isLoading -> ListOutcome.Loading
        loaded == 0 && orphans == 0              -> ListOutcome.Empty
        loaded > 0 && matching == 0              -> ListOutcome.NoMatch
        else                                     -> ListOutcome.Rows
    }

/** #1592: a KinTale row's service in words; blank stays blank (no "Visit" stand-in). */
internal fun kinTaleServiceLabel(serviceType: String?, serviceRates: Map<String, String>): String {
    val stored = serviceType?.trim().orEmpty()
    return if (stored.isEmpty()) "" else bookingServiceName(stored, serviceRates)
}

/** #2916: a stored `visit_report` draft is a KinTale wherever the Admin reads it. */
internal fun draftTypeLabel(communicationType: String): String {
    val type = communicationType.trim()
    return if (type == "" || type == "visit_report") "KinTale" else type.replace('_', ' ')
}
/**
 * #1563: a draft row's line under the household: its type, then its date
 * (with the year when it is not [currentYear], #1599). Pure; tested.
 */
internal fun draftSubmeta(d: Draft, currentYear: Int = java.time.LocalDate.now().year): String {
    val type = draftTypeLabel(d.communicationType)
    val whenText = if (d.createdOn.isBlank()) "Date TBD" else kinTaleShortDateTime(d.createdOn, currentYear)
    return "$type · $whenText"
}
/** #1563: the list search over a draft (household, headline, type, copy). Pure; tested. */
internal fun matchesDraftSearch(d: Draft, query: String): Boolean {
    val q = query.lowercase().trim()
    if (q.isBlank()) return true
    return d.kinfolkName.orEmpty().lowercase().contains(q) ||
        d.generatedTitle.lowercase().contains(q) ||
        d.communicationType.replace('_', ' ').lowercase().contains(q) ||
        d.generatedCopy.lowercase().contains(q)
}
/** List-level search predicate (Kinfolk name, headline, service, body). */
internal fun matchesSearch(r: KinCareReport, query: String): Boolean {
    val q = query.lowercase().trim()
    if (q.isBlank()) return true
    return r.kinfolkName.lowercase().contains(q) ||
        r.title.lowercase().contains(q) ||
        r.serviceType.orEmpty().lowercase().contains(q) ||
        r.bodyCopy.lowercase().contains(q)
}

/**
 * #1592: Needs triage named each orphan, and each duplicate candidate, by its
 * document id (`legacy_79`). The operator reads when it was written and whose
 * it is instead; the id still keys every write. Same words as web.
 */
internal const val TRIAGE_ASSIGN_TITLE = "Assign Kinfolk to this KinTale"
internal const val TRIAGE_DUPLICATE_TITLE = "Mark this KinTale as a duplicate"
internal const val TRIAGE_ARCHIVE_TITLE = "Archive this KinTale as bad data"
/** Web's archive hint. It said the report "stays in Firestore" and the reason "is recorded in activity_log". */
internal const val TRIAGE_ARCHIVE_HINT =
    "Archiving hides the report from these lists and keeps it on file. The reason is recorded in the activity log."
/** An orphan row's lead: when it was written, never its id. */
internal fun orphanWhen(r: KinCareReport, currentYear: Int): String = reportWhen(r, currentYear)
/** A duplicate candidate: whose KinTale and when, never its id. */
internal fun duplicateCandidateLabel(r: KinCareReport, currentYear: Int): String =
    "${r.kinfolkName.trim().ifBlank { "Unnamed Kinfolk" }} · ${reportWhen(r, currentYear)}"
private fun reportWhen(r: KinCareReport, currentYear: Int): String {
    val raw = sequenceOf(r.visitDate, r.arrivedAt, r.sentAt, r.createdAt)
        .firstOrNull { !it.isNullOrBlank() } ?: return "Date TBD"
    return kinTaleShortDateTime(raw, currentYear)
}
private fun visitTimestamp(r: KinCareReport): String {
    val raw = sequenceOf(r.visitDate, r.arrivedAt, r.sentAt, r.createdAt)
        .firstOrNull { !it.isNullOrBlank() } ?: return "Date TBD"
    return kinTaleShortDateTime(raw, java.time.LocalDate.now().year)
}

/**
 * "Sep 3, 2025 14:02" (#1828: the admin day and 24-hour clock, always with the
 * year; [currentYear] no longer changes it). Echoes text that is not an ISO
 * timestamp.
 */
@Suppress("UNUSED_PARAMETER")
internal fun kinTaleShortDateTime(
    iso: String,
    currentYear: Int,
    zone: java.time.ZoneId = com.tribetails.auntieos.data.model.businessZone(null),
): String =
    runCatching {
        parseLegacyKinTaleStamp(iso)?.let { s ->
            return@runCatching AdminTime.dateTime(s.year, s.month, s.day, s.hour, s.minute)
        }
        if (iso.length < 16) return@runCatching iso
        // #1828: an instant reads on the business clock, never its UTC characters.
        AdminTime.storedDateTime(iso, zone)?.let { return@runCatching it }
        AdminTime.dateTime(
            iso.substring(0, 4).toInt(), iso.substring(5, 7).toInt(), iso.substring(8, 10).toInt(),
            iso.substring(11, 13).toInt(), iso.substring(14, 16).toInt(),
        )
    }.getOrDefault(iso)


/**
 * #1594: the KinTale list's search and sort, kept across opening a KinTale.
 * The list is its own back-stack destination, and Navigation drops plain
 * `remember` state when a destination leaves the screen, so Back used to land
 * on an unfiltered, re-sorted list. Saveable state is restored on Back.
 */
internal class KinTaleListFilter(search: String = "", sort: ReportSort = ReportSort.Newest) {
    var search by mutableStateOf(search)
    var sort by mutableStateOf(sort)

    companion object {
        val Saver: Saver<KinTaleListFilter, Any> = listSaver(
            save = { listOf(it.search, it.sort.name) },
            restore = { KinTaleListFilter(it[0], ReportSort.valueOf(it[1])) },
        )
    }
}

@Composable
internal fun rememberKinTaleListFilter(): KinTaleListFilter =
    rememberSaveable(saver = KinTaleListFilter.Saver) { KinTaleListFilter() }
