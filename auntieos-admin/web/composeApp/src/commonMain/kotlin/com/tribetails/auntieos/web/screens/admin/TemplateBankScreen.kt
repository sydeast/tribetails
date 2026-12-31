package com.tribetails.auntieos.web.screens.admin

import com.tribetails.auntieos.web.screens.TEMPLATE_PREVIEW_HINT
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.Bold
import com.composables.icons.lucide.Braces
import com.composables.icons.lucide.CircleCheckBig
import com.composables.icons.lucide.Eye
import com.composables.icons.lucide.Heading
import com.composables.icons.lucide.Image
import com.composables.icons.lucide.Inbox
import com.composables.icons.lucide.Italic
import com.composables.icons.lucide.Link
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.X
import com.tribetails.auntieos.web.data.TemplateService
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieChip
import com.tribetails.auntieos.web.ui.components.AuntieChipTone
import com.tribetails.auntieos.web.ui.components.AuntieDialog
import com.tribetails.auntieos.web.ui.components.AuntieEmailPreviewCard
import com.tribetails.auntieos.web.ui.components.AuntieEmptyState
import com.tribetails.auntieos.web.ui.components.AuntieFieldLabel
import com.tribetails.auntieos.web.ui.components.AuntieSearchField
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.EmptyHint
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.AuntieIconButton
import com.tribetails.auntieos.web.ui.components.MultilineField
import com.tribetails.auntieos.web.ui.components.MultilineFieldValue
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.StatCard
import kotlinx.coroutines.launch
import com.tribetails.auntieos.web.ui.shell.navKicker
import com.tribetails.auntieos.web.ui.shell.Destination

// In-memory search box. The source EmailTemplate model carries no search index and
// TemplateService has no search callable, so this only narrows the already-loaded
// list by title / templateId client-side.

/**
 * Client-side Template Bank search: a blank query returns the list unchanged,
 * otherwise keeps templates whose title, templateId or subject contains the (case-insensitive)
 * query. Pure, so it is unit-tested directly.
 */
internal fun templateBankSearchFilter(
    templates: List<TemplateService.EmailTemplate>,
    query: String,
): List<TemplateService.EmailTemplate> {
    val q = query.trim()
    if (q.isBlank()) return templates
    return templates.filter {
        it.title.contains(q, ignoreCase = true) ||
            it.templateId.contains(q, ignoreCase = true) ||
            // #2080: a card's title is often its stored key, so the subject is
            // the only plain wording on it.
            it.subject.contains(q, ignoreCase = true)
    }
}

/**
 * Den-redesign Template Bank (admin email-template library).
 *
 * Mirrors ui-ideas/auntieos-template-bank-2026-05-27.html: a mono kicker + serif
 * heading, a stat strip, brand-tone filter chips, and a card grid of email
 * templates. Built on the real [TemplateService] callables (listTemplates /
 * saveTemplate); errors surface loudly in an inline banner.
 *
 * Bug fixes vs the prior build:
 *  - A card tap now opens a read-only view of the template (previously the Edit
 *    button was the only way to see a template's body).
 *  - "New template" now opens the editor in create mode and persists a fresh
 *    template via [TemplateService.saveTemplate] (upsert by a new templateId).
 */
/**
 * Standalone Template Bank screen. Kept for the desktop screenshot harness and any
 * direct route; the merged two-tab [TemplatesScreen] renders [TemplateBankBody]
 * directly inside its own scaffold. Both share identical content.
 */
@Composable
fun TemplateBankScreen(
    templateService: TemplateService = remember { TemplateService() },
) {
    ScreenScaffold { TemplateBankBody(templateService) }
}

/**
 * Template Bank content WITHOUT the outer [ScreenScaffold]. Renders inside either
 * the standalone screen above or the merged [TemplatesScreen]'s shared scaffold.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TemplateBankBody(
    templateService: TemplateService = remember { TemplateService() },
) {
    val c = AuntieTheme.colors
    val scope = rememberReportingScope()
    var templates by remember { mutableStateOf<List<TemplateService.EmailTemplate>>(emptyList()) }
    // Server-deduped category list (hybrid managed-collection ∪ distinct-on-templates).
    // Replaces the old hardcoded FILTER_OPTIONS + powers the editor's category picker.
    var categories by remember { mutableStateOf<List<String>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    // A refused save of the open editor, shown on the editor itself (#2251).
    var editorError by remember { mutableStateOf<String?>(null) }
    // 1025: a landed save used to close the editor and reload with nothing
    // confirming which template was saved, the same gap admin web (React) and
    // Android's #1013/#1024 closed for kin/kinfolk. The bank itself, not the
    // editor, shows this: the editor closes in the same breath that sets it.
    var notice by remember { mutableStateOf<String?>(null) }
    var selectedFilter by remember { mutableStateOf("All") }
    // Edit/create overlay target. `creating` distinguishes a fresh blank template
    // (Save persists a new doc) from editing an existing one.
    var editing by remember { mutableStateOf<TemplateService.EmailTemplate?>(null) }
    var creating by remember { mutableStateOf(false) }
    // FIX: read-only view target. A card tap sets this so the operator can read the
    // full subject / body / html / description without entering the editor.
    var viewing by remember { mutableStateOf<TemplateService.EmailTemplate?>(null) }
    var query by remember { mutableStateOf("") }

    // Drag-drop category assign (13.8): long-press a card, drop it on a category
    // chip. Each non-"All" chip records its window bounds below; the pure hit-test
    // in TemplateCategoryDrag.kt decides the target. "All" is excluded so a drop
    // there is a no-op (never silently clears the category).
    val categoryTargets = remember { mutableStateMapOf<String, Rect>() }
    var draggingId by remember { mutableStateOf<String?>(null) }
    var hoveredCategory by remember { mutableStateOf<String?>(null) }

    fun assignCategory(tpl: TemplateService.EmailTemplate, newCategory: String) {
        // #953: a non-null format is READ_ONLY on this device; drag-to-category
        // is a save like any other and must never touch it.
        // #2098: a kept entry has no email to file under a category.
        if (tpl.emailDeleted) {
            error = "This notification has no email left, so it cannot go under a category."
            return
        }
        if (!canReassignCategory(tpl)) {
            error = "Move this template on the web admin."
            return
        }
        val prev = templates
        // Optimistic: reflect the move immediately (chip counts derive from templates).
        templates = templates.map { if (it.templateId == tpl.templateId) it.copy(category = newCategory) else it }
        scope.launch {
            when (val r = templateService.saveTemplate(tpl.copy(category = newCategory))) {
                is WriteResult.Ok -> {}
                is WriteResult.Err -> {
                    // Fail loud: revert the optimistic move and surface the error.
                    templates = prev
                    error = "Couldn't move \"${tpl.title.ifBlank { tpl.templateId }}\" to $newCategory: ${r.message}"
                }
            }
        }
    }

    suspend fun reload() {
        loading = true
        when (val r = templateService.listTemplates()) {
            is WriteResult.Ok -> { templates = r.value; error = null }
            is WriteResult.Err -> { error = r.message }
        }
        // Category list is secondary chrome: a failure here must not blank the
        // template list, but it is surfaced (not silently swallowed).
        when (val cr = templateService.listCategories()) {
            is WriteResult.Ok -> categories = cr.value
            is WriteResult.Err -> if (error == null) error = "Categories unavailable: ${cr.message}"
        }
        loading = false
    }

    LaunchedEffect(Unit) { reload() }

    // Filter chips come from the real category list now (was hardcoded FILTER_OPTIONS).
    val filterOptions = remember(categories) { listOf("All") + categories }

    Column(Modifier.fillMaxWidth()) {
        DenScreenHeading(
            kicker = navKicker(Destination.Templates),
            title = "Template",
            accentTail = "Bank.",
            subtitle = "Browse, preview, and edit the email templates SendGrid delivers.",
            trailing = {
                // FIX: New template now works. Opens the editor in create mode with a
                // fresh blank template; Save persists via saveTemplate (upsert by a new
                // templateId). Backed by a real callable, so it ships live.
                PrimaryButton(
                    label = "New template",
                    onClick = {
                        creating = true
                        editing = TemplateService.EmailTemplate(
                            templateId = "",
                            subject = "",
                            body = "",
                            html = null,
                            title = "",
                            description = null,
                            tags = emptyList(),
                            category = null,
                        )
                    },
                    leading = {
                        Icon(
                            imageVector = Lucide.Plus,
                            contentDescription = null,
                            tint = c.background,
                            modifier = Modifier.size(16.dp),
                        )
                    },
                )
            },
        )
        Spacer(Modifier.height(20.dp))

        // ── stat strip ────────────────────────────────────────────────────────
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            StatCard(
                label = "Templates",
                value = if (loading) "…" else templates.size.toString(),
                trend = "in the bank",
                tone = AuntieStatusTone.Orange,
                feature = true,
                modifier = Modifier.weight(1f),
            )
            StatCard(
                label = "Categories",
                value = if (loading) "…" else categories.size.toString(),
                trend = "in use",
                tone = AuntieStatusTone.Purple,
                modifier = Modifier.weight(1f),
            )
            StatCard(
                label = "Untagged",
                value = if (loading) "…" else templates.count { it.tags.isEmpty() }.toString(),
                trend = "no tags yet",
                tone = AuntieStatusTone.Teal,
                modifier = Modifier.weight(1f),
            )
        }
        Spacer(Modifier.height(20.dp))

        // Fail-loud: surface load/save errors inline, never silently swallow them.
        error?.let { msg ->
            AuntieBanner(
                tone = AuntieBannerTone.Error,
                title = "Template Bank hit an error",
                icon = Lucide.X,
                onDismiss = { error = null },
                modifier = Modifier.padding(bottom = 20.dp),
            ) {
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }

        // 1025: confirms a landed save now that the editor has closed.
        notice?.let { msg ->
            AuntieBanner(
                tone = AuntieBannerTone.Success,
                title = "Saved",
                icon = Lucide.CircleCheckBig,
                onDismiss = { notice = null },
                modifier = Modifier.padding(bottom = 20.dp),
            ) {
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }

        DenPanel(
            title = "Templates",
            subtitle = "Tap a card to read it, or Edit to change the subject, body, and HTML. Long-press a card to drag it onto a category.",
            modifier = Modifier.fillMaxWidth(),
        ) {
            // Controls: real category filter chips (left) + SUGGESTION search (right).
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                filterOptions.forEach { opt ->
                    val count = if (opt == "All") {
                        templates.size
                    } else {
                        templates.count { it.category.equals(opt, ignoreCase = true) }
                    }
                    // Non-"All" chips double as drop targets while a card is dragged:
                    // record their window bounds and light up when hovered.
                    val dropHovered = draggingId != null && opt != "All" && hoveredCategory == opt
                    AuntieChip(
                        label = opt,
                        selected = selectedFilter == opt || dropHovered,
                        onClick = { selectedFilter = opt },
                        tone = AuntieChipTone.Orange,
                        trailingTag = count.toString(),
                        modifier = if (opt == "All") {
                            Modifier
                        } else {
                            Modifier.onGloballyPositioned { categoryTargets[opt] = it.boundsInWindow() }
                        },
                    )
                }
            }

            Spacer(Modifier.height(12.dp))
            AuntieSearchField(
                value = query,
                onValueChange = { query = it },
                placeholder = "Search templates by title, key or subject...",
                leadingIcon = Lucide.Search,
                onClear = { query = "" },
                modifier = Modifier.widthIn(max = 340.dp),
            )

            Spacer(Modifier.height(16.dp))

            when {
                loading -> EmptyHint("Loading templates…")
                else -> {
                    val byCategory = if (selectedFilter == "All") {
                        templates
                    } else {
                        templates.filter { it.category.equals(selectedFilter, ignoreCase = true) }
                    }
                    val filtered = templateBankSearchFilter(byCategory, query)

                    if (filtered.isEmpty()) {
                        AuntieEmptyState(
                            title = if (templates.isEmpty()) {
                                "No templates yet. Use New template to create one."
                            } else {
                                "No templates in this category."
                            },
                            icon = Lucide.Inbox,
                            compact = true,
                        )
                    } else {
                        FlowRow(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                            verticalArrangement = Arrangement.spacedBy(16.dp),
                        ) {
                            filtered.forEach { tpl ->
                                TemplateCard(
                                    tpl = tpl,
                                    onOpen = { viewing = tpl },
                                    onEdit = { creating = false; editing = tpl },
                                    isDragging = draggingId == tpl.templateId,
                                    onDragStart = { draggingId = tpl.templateId; hoveredCategory = null },
                                    onDragMove = { windowPos -> hoveredCategory = categoryDropTarget(windowPos, categoryTargets) },
                                    onDragEnd = { windowPos ->
                                        val target = categoryAssignmentForDrop(windowPos, categoryTargets, tpl.category)
                                        draggingId = null
                                        hoveredCategory = null
                                        if (target != null) assignCategory(tpl, target)
                                    },
                                    onDragCancel = { draggingId = null; hoveredCategory = null },
                                    modifier = Modifier.widthIn(min = 300.dp).weight(1f),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    // FIX: read-only viewer (card tap). Edit from here hands off to the editor.
    // #2098: a notification whose email was deleted opens on its kept text
    // message and push wording, from a tap or from Edit, with no email form.
    (viewing ?: editing)?.takeIf { it.emailDeleted }?.let { current ->
        KeptWordingDialog(
            template = current,
            templateService = templateService,
            onDismiss = { viewing = null; editing = null; creating = false; editorError = null },
        )
        return
    }

    viewing?.let { current ->
        TemplateViewOverlay(
            template = current,
            templateService = templateService,
            onDismiss = { viewing = null },
            onEdit = {
                viewing = null
                creating = false
                editing = current
            },
        )
    }

    editing?.let { current ->
        TemplateEditorOverlay(
            template = current,
            creating = creating,
            templateService = templateService,
            categories = categories,
            // Operator-supplied keys already taken (create mode collision guard).
            // #2098: a kept entry's id is free to make its email again.
            existingKeys = templates.filterNot { it.emailDeleted }.map { it.templateId },
            saveError = editorError,
            onDismiss = { editing = null; creating = false; editorError = null },
            onSave = { updated ->
                editorError = null
                scope.launch {
                    when (val r = templateService.saveTemplate(updated)) {
                        is WriteResult.Ok -> {
                            editing = null
                            creating = false
                            notice = templateSavedNotice(updated.title, r.value.warnings)
                            reload()
                        }
                        is WriteResult.Err -> editorError = r.message
                    }
                }
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TemplateCard(
    tpl: TemplateService.EmailTemplate,
    onOpen: () -> Unit,
    onEdit: () -> Unit,
    modifier: Modifier = Modifier,
    isDragging: Boolean = false,
    onDragStart: () -> Unit = {},
    onDragMove: (windowPos: Offset) -> Unit = {},
    onDragEnd: (windowPos: Offset) -> Unit = {},
    onDragCancel: () -> Unit = {},
) {
    val c = AuntieTheme.colors
    val shape = RoundedCornerShape(18.dp)
    val interaction = remember { MutableInteractionSource() }
    val hovered by interaction.collectIsHoveredAsState()
    val borderColor = when {
        isDragging -> c.primary
        hovered    -> c.primary.copy(alpha = 0.45f)
        else       -> c.border
    }

    // Drag-drop: long-press lifts the card, which then follows the pointer via a
    // graphicsLayer translation (draw-only, so [basePos] stays the true layout
    // position for the window-coordinate hit-test). The parent owns the target
    // hit-test + the assign; this just reports pointer positions.
    var basePos by remember { mutableStateOf(Offset.Zero) }
    var translation by remember { mutableStateOf(Offset.Zero) }
    var lastWindow by remember { mutableStateOf(Offset.Zero) }

    Column(
        modifier = modifier
            .onGloballyPositioned { basePos = it.positionInWindow() }
            .graphicsLayer {
                if (isDragging) {
                    translationX = translation.x
                    translationY = translation.y
                    alpha = 0.92f
                    scaleX = 1.02f
                    scaleY = 1.02f
                    shadowElevation = 16f
                }
            }
            .clip(shape)
            .background(c.surfaceGlass)
            .border(AuntieTheme.dims.borderHairline, borderColor, shape)
            .pointerInput(tpl.templateId) {
                detectDragGesturesAfterLongPress(
                    onDragStart = { startLocal ->
                        translation = Offset.Zero
                        lastWindow = basePos + startLocal
                        onDragStart()
                    },
                    onDrag = { change, dragAmount ->
                        change.consume()
                        translation += dragAmount
                        lastWindow = basePos + change.position
                        onDragMove(lastWindow)
                    },
                    onDragEnd = { onDragEnd(lastWindow); translation = Offset.Zero },
                    onDragCancel = { translation = Offset.Zero; onDragCancel() },
                )
            }
            // The whole card is tappable (read-only view); long-press starts a drag.
            .clickable(interaction, indication = null, onClick = onOpen)
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            titleWithBreaks(bankCardTitle(tpl.title, tpl.templateId)),
            style = AuntieTheme.typography.titleMedium,
            color = c.textPrimary,
        )

        // Category pill. #1887: the stored templateId key is not shown.
        if (!tpl.category.isNullOrBlank()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                tpl.category?.takeIf { it.isNotBlank() }?.let { cat ->
                    AuntieChip(label = cat, tone = AuntieChipTone.Purple, mono = true)
                }
            }
        }

        if (tpl.emailDeleted) {
            AuntieChip(label = EMAIL_DELETED_PILL, tone = AuntieChipTone.Orange)
        }
        Text(
            text = bankCardSubjectLine(tpl),
            style = AuntieTheme.typography.bodySmall,
            color = c.textDim,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )

        tpl.description?.takeIf { it.isNotBlank() }?.let { desc ->
            Text(
                desc,
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (tpl.tags.isNotEmpty()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.padding(top = 4.dp),
            ) {
                tpl.tags.take(4).forEach { tag ->
                    AuntieChip(label = tag, tone = AuntieChipTone.Orange)
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            GhostButton(
                label = "Open",
                onClick = onOpen,
                leading = { Icon(Lucide.Eye, contentDescription = null, modifier = Modifier.size(14.dp)) },
            )
            GhostButton(
                label = "Edit",
                onClick = onEdit,
                leading = { Icon(Lucide.Pencil, contentDescription = null, modifier = Modifier.size(14.dp)) },
            )
        }
    }
}

/** What the Bank and the kept-wording dialog say. Same words on web and Android. */
internal const val EMAIL_DELETED_NOTE =
    "The email for this notification was deleted. Its text message and push notification are still sent, and can be changed here."
internal const val EMAIL_DELETED_PILL = "Email deleted"
internal const val EMAIL_DELETED_SUBJECT_LINE = "Text message and push notification only"

/** The card's one line under the title: the subject, or what a kept entry still sends (#2098). */
internal fun bankCardSubjectLine(tpl: TemplateService.EmailTemplate): String =
    if (tpl.emailDeleted) EMAIL_DELETED_SUBJECT_LINE else tpl.subject.ifBlank { "No subject set" }

/**
 * #2098 (operator ruling 2026-12-01, option keep): the Template Bank entry for a
 * notification whose email template was deleted. Only the email went; the text
 * message and push wording are kept and still sent, so this shows those two,
 * editable, with no email form.
 */
@Composable
internal fun KeptWordingDialog(
    template: TemplateService.EmailTemplate,
    templateService: TemplateService,
    onDismiss: () -> Unit,
) {
    val c = AuntieTheme.colors
    AuntieDialog(
        visible = true,
        title = template.title.ifBlank { "Template" },
        onDismiss = onDismiss,
        maxWidth = 860.dp,
        closeIcon = Lucide.X,
        footer = { GhostButton(label = "Close", onClick = onDismiss, modifier = Modifier.weight(1f)) },
    ) {
        AuntieChip(label = EMAIL_DELETED_PILL, tone = AuntieChipTone.Orange)
        Text(
            EMAIL_DELETED_NOTE,
            style = AuntieTheme.typography.bodyMedium,
            color = c.textDim,
            modifier = Modifier.padding(top = 10.dp, bottom = 16.dp),
        )
        TemplateChannelWording(
            templateId = template.templateId,
            service = templateService,
        )
    }
}

/**
 * Read-only viewer (FIX: card-tap open). Renders the full template plus an inbox
 * preview so the operator can read it without entering edit mode. Edit hands off
 * to [TemplateEditorOverlay].
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TemplateViewOverlay(
    template: TemplateService.EmailTemplate,
    templateService: TemplateService,
    onDismiss: () -> Unit,
    onEdit: () -> Unit,
) {
    val c = AuntieTheme.colors
    AuntieDialog(
        visible = true,
        title = template.title.ifBlank { template.templateId.ifBlank { "Template" } },
        onDismiss = onDismiss,
        maxWidth = 860.dp,
        closeIcon = Lucide.X,
        hint = TEMPLATE_PREVIEW_HINT,
        footer = {
            GhostButton(label = "Close", onClick = onDismiss, modifier = Modifier.weight(1f))
            PrimaryButton(
                label = "Edit",
                onClick = onEdit,
                modifier = Modifier.weight(1f),
                leading = { Icon(Lucide.Pencil, contentDescription = null, modifier = Modifier.size(14.dp)) },
            )
        },
    ) {
        TemplateChannelTitle(CHANNEL_EMAIL, Modifier.padding(bottom = 12.dp))
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(20.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Column(
                modifier = Modifier.widthIn(min = 300.dp).weight(1f),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (template.templateId.isNotBlank()) {
                    ReadField("Key", template.templateId, mono = true)
                }
                template.category?.takeIf { it.isNotBlank() }?.let { ReadField("Category", it) }
                ReadField("Subject", template.subject.ifBlank { "(none)" })
                ReadField("Body", template.body.ifBlank { "(empty)" })
                template.html?.takeIf { it.isNotBlank() }?.let { ReadField("HTML", it, mono = true) }
                template.description?.takeIf { it.isNotBlank() }?.let { ReadField("Description", it) }
                if (template.tags.isNotEmpty()) {
                    Column {
                        AuntieFieldLabel(text = "Tags")
                        Spacer(Modifier.height(6.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            template.tags.forEach { AuntieChip(label = it, tone = AuntieChipTone.Orange) }
                        }
                    }
                }
            }

            Column(
                modifier = Modifier.widthIn(min = 280.dp).weight(1f),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                AuntieFieldLabel(text = "Inbox preview")
                AuntieEmailPreviewCard(
                    subject = template.subject,
                    body = template.body,
                    html = template.html?.takeIf { it.isNotBlank() },
                    highlightTokens = true,
                    footer = "merge fields resolve at send",
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        // #1935: what this template says by text message and by push, read only here.
        TemplateChannelWording(
            templateId = template.templateId.takeIf { it.isNotBlank() },
            service = templateService,
            modifier = Modifier.padding(top = 20.dp),
            editable = false,
        )
    }
}

@Composable
private fun ReadField(label: String, value: String, mono: Boolean = false) {
    val c = AuntieTheme.colors
    Column {
        AuntieFieldLabel(text = label)
        Spacer(Modifier.height(6.dp))
        Text(
            value,
            style = if (mono) AuntieTheme.typography.mono else AuntieTheme.typography.bodyMedium,
            color = c.textPrimary,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
/** 13.3/13.4 formatting toolbar: Bold/Italic wrap the selection; the rest insert a
 *  Markdown snippet at the cursor (the "variable" button wraps with {{ }}). */
@Composable
private fun MarkdownToolbar(onWrap: (String, String) -> Unit, onInsert: (String) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        AuntieIconButton(Lucide.Bold, "Bold", { onWrap("**", "**") }, size = 32.dp)
        AuntieIconButton(Lucide.Italic, "Italic", { onWrap("_", "_") }, size = 32.dp)
        AuntieIconButton(Lucide.Heading, "Heading", { onInsert("## ") }, size = 32.dp)
        AuntieIconButton(Lucide.Link, "Link", { onInsert("[text](https://)") }, size = 32.dp)
        AuntieIconButton(Lucide.Image, "Image", { onInsert("![alt](https://)") }, size = 32.dp)
        AuntieIconButton(Lucide.Braces, "Insert variable", { onWrap("{{", "}}") }, size = 32.dp)
    }
}

/**
 * #2487: the merge fields the chips insert. Each is one a notification send fills:
 * a token the server's enricher hydrates (`ENRICHABLE` in
 * mytribe/functions/src/notifications/enrichTemplateData.ts), or `{{link}}`, which
 * the channel trigger fills with the notice's item. The chips used to insert
 * `{{kinfolk_name}}`, `{{date}}` and the like, which nothing fills, so a template
 * written with them sent blanks.
 */
internal val MERGE_FIELD_CHIP_TOKENS: List<String> = listOf(
    "{{kinfolkName}}", "{{kinName}}", "{{bookingDate}}", "{{bookingTime}}",
    "{{serviceType}}", "{{invoiceNumber}}", "{{amount}}", "{{link}}",
)

private val OWN_FIELD_TOKEN = Regex("""\{\{\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*}}""")
/**
 * #2082: the chips an old-format template offers. The fields it already uses
 * across [texts] (subject, body, html), sorted, less the names local to an
 * `{{#each}}` loop (`this`, `this.date`). A template that uses none yet starts
 * from [fallback]. The same rule as the admin Android `ownMergeFieldKeys` and the
 * web editor's own-fields list: the portal invites are direct sends, so no
 * notification names their fields, and the fixed list offered them kinName and
 * serviceType instead of the fields they use. This screen has no unknown-field
 * warning to keep in step.
 */
internal fun ownMergeFieldTokens(texts: List<String>, fallback: List<String> = MERGE_FIELD_CHIP_TOKENS): List<String> {
    val own = texts.flatMap { text -> OWN_FIELD_TOKEN.findAll(text).map { it.groupValues[1] }.toList() }
        .filter { it != "this" && !it.startsWith("this.") }
        .distinct()
        .sorted()
        .map { "{{$it}}" }
    return own.ifEmpty { fallback }
}
/**
 * #15: named merge-field chips (mock auntieos-email-creation). Click drops the specific
 * {{token}} at the cursor; the tokens resolve per-recipient at send via Handlebars.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MergeFieldChips(tokens: List<String>, onInsert: (String) -> Unit) {
    Column {
        AuntieFieldLabel(text = "Insert merge field")
        Spacer(Modifier.height(6.dp))
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            tokens.forEach { tok ->
                AuntieChip(label = tok, onClick = { onInsert(tok) }, mono = true, tone = AuntieChipTone.Teal)
            }
        }
    }
}

@Composable
private fun TemplateEditorOverlay(
    template: TemplateService.EmailTemplate,
    creating: Boolean,
    templateService: TemplateService,
    categories: List<String>,
    existingKeys: List<String>,
    saveError: String?,
    onDismiss: () -> Unit,
    onSave: (TemplateService.EmailTemplate) -> Unit,
) {
    val c = AuntieTheme.colors
    // In create mode the operator names a fresh templateId + title. In edit mode the
    // key is immutable (changing it would orphan the old doc), so it stays read-only.
    var templateId by remember(template.templateId, creating) { mutableStateOf(template.templateId) }
    var title by remember(template.templateId, creating) { mutableStateOf(template.title) }
    var subject by remember(template.templateId, creating) { mutableStateOf(template.subject) }
    // 13.3/13.4: body is edited as Markdown (TextFieldValue for selection-aware toolbar
    // wrapping); the email HTML is DERIVED on save (markdownToHtml), so the operator
    // never hand-edits raw HTML.
    var bodyValue by remember(template.templateId, creating) { mutableStateOf(TextFieldValue(template.body)) }
    // #2082: this template's own fields, from what it was saved with, so the chips
    // hold still while the author types.
    val ownTokens = remember(template.templateId, template.subject, template.body, template.html) {
        ownMergeFieldTokens(listOf(template.subject, template.body, template.html.orEmpty()))
    }
    var category by remember(template.templateId, creating) { mutableStateOf(template.category ?: "") }
    var description by remember(template.templateId, creating) { mutableStateOf(template.description ?: "") }
    // #2535: the web editor's usage instructions and sections, here too.
    var usage by remember(template.templateId, creating) { mutableStateOf(template.usageInstructions.orEmpty()) }
    var sections by remember(template.templateId, creating) { mutableStateOf(template.sectionDefinitions.orEmpty()) }
    var sectionErrors by remember(template.templateId, creating) { mutableStateOf<Map<Int, String>>(emptyMap()) }

    // #1614: a required field left blank says so at the field, not only by greying Save.
    var subjectTouched by remember(template.templateId, creating) { mutableStateOf(false) }
    val keyTaken = creating && templateId.trim() in existingKeys
    val keyValid = !creating || (templateId.isNotBlank() && !keyTaken)
    val mode = remember(template.templateId, creating) { templateEditMode(template, creating) }
    // #2251: a subject or body the sender could not fill in says so beside
    // its field, and Save stays off until it is fixed.
    val subjectMarkup = templateMarkupError("The subject", subject)
    val bodyMarkup = if (mode == TemplateEditMode.FULL) templateMarkupError("The body", bodyValue.text) else null
    val canSave = subjectMarkup == null && bodyMarkup == null && when (mode) {
        TemplateEditMode.READ_ONLY -> false
        TemplateEditMode.SUBJECT_ONLY -> subject.isNotBlank() && keyValid
        TemplateEditMode.FULL -> subject.isNotBlank() && bodyValue.text.isNotBlank() && keyValid
    }

    AuntieDialog(
        visible = true,
        title = if (creating) "New template" else "Edit: ${template.title}",
        onDismiss = onDismiss,
        maxWidth = 860.dp,
        closeIcon = Lucide.X,
        hint = TEMPLATE_PREVIEW_HINT,
        footer = {
            GhostButton(label = "Cancel", onClick = onDismiss, modifier = Modifier.weight(1f))
            if (mode != TemplateEditMode.READ_ONLY) {
                PrimaryButton(
                    label = if (creating) "Create" else "Save",
                    enabled = canSave,
                    onClick = {
                        // #2084 / #2535: a section with text and no title stops
                        // the save with a sentence at that row.
                        sectionErrors = templateSectionTitleErrors(sections)
                        if (sectionErrors.isEmpty()) {
                            val base = templateToSave(template, mode, editedSubject = subject, editedBody = bodyValue.text)
                            val (savedUsage, savedSections) = guidanceToSave(
                                template.usageInstructions, template.sectionDefinitions, usage, sections,
                            )
                            onSave(
                                base.copy(
                                    templateId = templateId.trim(),
                                    title = title.ifBlank { templateId.trim() },
                                    category = category.ifBlank { null },
                                    description = description.ifBlank { null },
                                    usageInstructions = savedUsage,
                                    sectionDefinitions = savedSections,
                                ),
                            )
                        }
                    },
                    modifier = Modifier.weight(1f),
                )
            }
        },
    ) {
        // #2251: the server's refusal of this save, shown on the dialog the
        // operator is looking at rather than on the page under it.
        saveError?.let { msg ->
            AuntieBanner(
                tone = AuntieBannerTone.Error,
                title = "Couldn't save",
                modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp),
            ) {
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
        if (keyTaken) {
            AuntieBanner(
                tone = AuntieBannerTone.Warning,
                title = "That key is already taken",
                modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp),
            ) {
                Text(
                    "A template with key \"${templateId.trim()}\" already exists. Pick a unique key, or close and edit the existing one.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
        }

        TemplateChannelTitle(CHANNEL_EMAIL, Modifier.padding(bottom = 12.dp))
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(20.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Column(
                modifier = Modifier.widthIn(min = 320.dp).weight(1f),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                if (creating) {
                    // Key is the doc id and immutable after create, so it is only
                    // editable here. Title is operator chrome (not customer copy).
                    BottomBorderField(
                        value = templateId,
                        onValueChange = { templateId = it },
                        label = "Key (e.g. booking.confirmed)",
                        modifier = Modifier.fillMaxWidth(),
                    )
                    BottomBorderField(
                        value = title,
                        onValueChange = { title = it },
                        label = "Title",
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                // Category: free-text entry plus tap-to-fill suggestion chips drawn
                // from the server-deduped list. Editable in both create + edit modes
                // (it is metadata, not the immutable key). Picking a brand-new name is
                // fine: saveTemplate persists it into the pool so it appears next time.
                BottomBorderField(
                    value = category,
                    onValueChange = { category = it },
                    label = "Category (optional)",
                    enabled = mode != TemplateEditMode.READ_ONLY,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (categories.isNotEmpty()) {
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        categories.forEach { cat ->
                            AuntieChip(
                                label = cat,
                                selected = category.equals(cat, ignoreCase = true),
                                onClick = { category = cat },
                                enabled = mode != TemplateEditMode.READ_ONLY,
                                tone = AuntieChipTone.Orange,
                            )
                        }
                    }
                }
                BottomBorderField(
                    value = subject,
                    onValueChange = { subject = it; subjectTouched = true },
                    label = "Subject",
                    enabled = mode != TemplateEditMode.READ_ONLY,
                    modifier = Modifier.fillMaxWidth(),
                )
                (requiredFieldHint("Subject", subject, subjectTouched) ?: subjectMarkup)?.let {
                    Text(it, style = AuntieTheme.typography.bodySmall, color = c.error)
                }
                // FULL keeps the markdown toolbar + body field, unchanged.
                // SUBJECT_ONLY shows the hand-authored body read-only, with a
                // note this device may not touch it. READ_ONLY (a visual
                // template) shows neither: nothing here reflects the design.
                when (mode) {
                    TemplateEditMode.FULL -> {
                        // #15: click a named merge-field chip to drop its {{token}} at the cursor.
                        MergeFieldChips(tokens = ownTokens, onInsert = { snip ->
                            val e = insertSnippet(bodyValue.text, bodyValue.selection.start, snip)
                            bodyValue = TextFieldValue(e.text, TextRange(e.cursor))
                        })
                        // 13.3/13.4 Markdown toolbar: Bold/Italic wrap the selection; the rest
                        // insert a snippet at the cursor. The email HTML is generated on save.
                        MarkdownToolbar(
                            onWrap = { p, s ->
                                val e = wrapSelection(bodyValue.text, bodyValue.selection.start, bodyValue.selection.end, p, s)
                                bodyValue = TextFieldValue(e.text, TextRange(e.cursor))
                            },
                            onInsert = { snip ->
                                val e = insertSnippet(bodyValue.text, bodyValue.selection.start, snip)
                                bodyValue = TextFieldValue(e.text, TextRange(e.cursor))
                            },
                        )
                        MultilineFieldValue(
                            value = bodyValue,
                            onValueChange = { bodyValue = it },
                            label = "Body (Markdown + Handlebars)",
                            minLines = 6,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        bodyMarkup?.let {
                            Text(it, style = AuntieTheme.typography.bodySmall, color = c.error)
                        }
                    }
                    TemplateEditMode.SUBJECT_ONLY -> {
                        Text(template.body, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                        Text(
                            "This email has a custom design. Edit its body on the web admin.",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                        )
                    }
                    TemplateEditMode.READ_ONLY -> {
                        Text(
                            "Edit this template on the web admin.",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                        )
                    }
                }
                MultilineField(
                    value = description,
                    // MultilineField has no `enabled` param; guard the callback the
                    // same way the Subject field's mode check reads, so READ_ONLY
                    // rejects the keystroke instead of hiding it.
                    onValueChange = { if (mode != TemplateEditMode.READ_ONLY) description = it },
                    label = "Description",
                    minLines = 2,
                    modifier = Modifier.fillMaxWidth(),
                )
                TemplateGuidanceFields(
                    usage = usage,
                    onUsageChange = { usage = it },
                    sections = sections,
                    onSectionsChange = { sections = it; sectionErrors = emptyMap() },
                    sectionErrors = sectionErrors,
                    enabled = mode != TemplateEditMode.READ_ONLY,
                )
            }

            Column(
                modifier = Modifier.widthIn(min = 280.dp).weight(1f),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                AuntieFieldLabel(text = "Live preview")
                if (showsMarkdownPreview(mode)) {
                    if (subject.isNotBlank()) {
                        Text(subject, style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
                    }
                    // Renders the SAME parsed blocks the save path emits to HTML, so what the
                    // operator sees here is what SendGrid sends. {{vars}} show literally.
                    MarkdownPreview(bodyValue.text, modifier = Modifier.fillMaxWidth())
                } else if (mode == TemplateEditMode.SUBJECT_ONLY) {
                    // The real send is this hand-authored html, not a markdown render of
                    // body. Same card and parameters TemplateViewOverlay's "Inbox preview"
                    // renders, so the editor and the read-only view never disagree; subject
                    // is the live-edited field since SUBJECT_ONLY lets it change.
                    AuntieEmailPreviewCard(
                        subject = subject,
                        body = template.body,
                        html = template.html?.takeIf { it.isNotBlank() },
                        highlightTokens = true,
                        footer = "merge fields resolve at send",
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    // READ_ONLY: a visual template built on the web admin. No stored
                    // html this device can show.
                    Text(
                        "Preview this design on the web admin.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                }
            }
        }
        // #1935: the other two channels. Saved on their own, in every edit mode;
        // a template that is not saved yet has neither.
        TemplateChannelWording(
            templateId = template.templateId.takeIf { !creating && it.isNotBlank() },
            service = templateService,
            modifier = Modifier.padding(top = 20.dp),
        )
    }
}

/** #1614: "Subject is required." once the operator has touched the field and left it blank. */
internal fun requiredFieldHint(label: String, value: String, touched: Boolean): String? =
    if (touched && value.isBlank()) "$label is required." else null

/**
 * #1889: a title that is really a key ("security.failedLogin.attempts.operator")
 * broke mid-word. A zero-width space after each separator lets it wrap between
 * its parts. Display only; a title with spaces already wraps at them. Pure.
 */
internal fun titleWithBreaks(title: String): String =
    if (title.trim().any { it.isWhitespace() }) title
    else title.replace(Regex("([._-])(?=.)"), "$1\u200B")

/**
 * The notice after a template is saved (#1747): its title, or "the untitled
 * template" when it has none, never its id. The web `templateSavedNotice`.
 */
internal fun templateSavedNotice(title: String, warnings: List<String> = emptyList()): String =
    // #2081: a field no sender fills in rides along; the save itself went through.
    (listOf(title.trim().let { if (it.isEmpty()) "Saved the untitled template." else "Saved $it." }) + warnings)
        .joinToString(" ")

/**
 * #1887: a Template Bank card's title. A doc with no title comes back titled
 * with its stored key ("account.welcome.kinfolk"), which reads as words here.
 */
internal fun bankCardTitle(title: String, templateId: String): String {
    val t = title.trim()
    if (t.isNotEmpty() && t != templateId.trim()) return title
    return com.tribetails.auntieos.web.screens.humanizeKey(templateId).ifBlank { "Untitled template" }
}
