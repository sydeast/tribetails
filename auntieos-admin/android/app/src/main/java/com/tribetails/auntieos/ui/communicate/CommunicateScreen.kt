package com.tribetails.auntieos.ui.communicate

import com.tribetails.auntieos.domain.HELD_SEND_PREFIX
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.composables.icons.lucide.CalendarClock
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.ChevronUp
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Mail
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.Megaphone
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.Send
import com.composables.icons.lucide.Sparkles
import com.tribetails.auntieos.data.model.Dossier
import com.tribetails.auntieos.data.model.HouseholdBank
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.Kin411
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.ui.components.AuntieAvatar
import com.tribetails.auntieos.domain.broadcastSummaryLine
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.AuntieModal
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.components.AuntieChipGroup
import com.tribetails.auntieos.ui.components.AuntieDialog
import com.tribetails.auntieos.ui.components.AuntieEmailPreviewCard
import com.tribetails.auntieos.ui.components.MergePreview
import com.tribetails.auntieos.ui.components.AuntieEntityRow
import com.tribetails.auntieos.ui.components.AuntieField
import com.tribetails.auntieos.ui.components.AuntieFieldLabel
import com.tribetails.auntieos.ui.components.AuntieIconBtn
import com.tribetails.auntieos.ui.components.AuntieIconTile
import com.tribetails.auntieos.ui.components.AuntieScreenScaffold
import com.tribetails.auntieos.ui.components.AuntieSearchField
import com.tribetails.auntieos.ui.components.AuntieSpinner
import com.tribetails.auntieos.ui.components.AuntieStatusPill
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.TagChip
import com.tribetails.auntieos.ui.components.DenPanel
import com.tribetails.auntieos.ui.components.DenScreenHeading
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.components.SegmentedPicker
import com.tribetails.auntieos.config.LocalFeatureFlags
import com.tribetails.auntieos.ui.theme.AuntieColors
import com.tribetails.auntieos.ui.theme.AuntieTheme
import com.tribetails.auntieos.domain.engagementSummary
import com.tribetails.auntieos.domain.HouseholdTextAccount
import com.tribetails.auntieos.domain.householdTextAsSentLines
import com.tribetails.auntieos.domain.householdTextChannelLine
import com.tribetails.auntieos.domain.channelLabel
import com.tribetails.auntieos.domain.isoDatePrefixOrNull
import com.tribetails.auntieos.ui.components.RailScreen
import com.tribetails.auntieos.ui.components.railKicker

// ─────────────────────────────────────────────────────────────────────────────
// Communicate: the Den comms surface, ported from the web CommunicateScreen and
// stacked into a single phone-width column.
//
// Backed today (drives off CommunicateViewModel / CommunicateUiState):
//   - kinfolkList    : the recipient picker resolves a real Kinfolk, and the
//                      generate call now SENDS that kinfolk_id, so the server
//                      reads the household directly instead of fuzzy-matching
//                      the display name back into one of possibly several Danas.
//                      This comment used to make that claim while the id was
//                      being thrown away; it is true as of this slice.
//   - VM.generate    : turns recipient + tone + length + notes into an AI draft.
//   - VM.approveDraft: promotes the draft in Firestore and THEN writes the audit
//                      entry, in that order, the write gating everything after
//                      it. The audit half also only became real in this slice;
//                      before it, nothing in ui/communicate ever called
//                      logActivity while the on-screen caption promised it did.
//   - dossier / kin / kin411 + VM.synthesizeProfile : the recipient's living
//                      context panel.
//   - External / outside-tribe send to a raw email or phone, backed by the
//     deployed sendExternalMessage + suppressExternalRecipient callables
//     (see ExternalSendSection).
//   - Broadcast: saved segments, ad-hoc criteria, four channels, per-channel
//     tally. Gated by auntieos.communicate.broadcast, which defaults ON.
//   - Recent sends with engagement counts, via listRecentSends.
// ─────────────────────────────────────────────────────────────────────────────

/** Den compose modes. */
private enum class ComposeMode(val label: String) {
    Personalize("Personalize"),
    Broadcast("Broadcast"),
}

// Broadcast (auntieos.communicate.broadcast) ships dark behind the central FeatureFlags
// registry (read via LocalFeatureFlags.current); it has no backing ViewModel path yet, so
// it surfaces a Not-wired banner. External send is now built for real (no flag).

// The seven message types the composer offers, in the operator's order.
//
// A message type is a COPY FORMAT, not a delivery channel. `push` here asks the
// generator for a notification-shelf line: front-loaded, no greeting, no signoff,
// short enough to survive a lock screen. It has nothing to do with the broadcast
// push channel that actually delivers one, and approving a push draft in
// Personalize sends nothing.
//
// This list was four entries until 2026-07-24, which was two bugs at once. The
// archive declared `social_post` and `general` on its CommunicationType enum and
// mapped no UI option to them, so both were accepted by the function and
// reachable from nothing for that app's whole life. And `push` was not supported
// by the server at all. The bidirectional drift guard in
// web/functions/test/generate.test.js now fails if this list and the function's
// ALLOWED_TYPES disagree in EITHER direction, which is what makes a silently
// missing format impossible to reintroduce.
//
// `visit_report` reads "KinTale" because that is this product's word for a visit
// report. The WIRE value stays visit_report, because that is what generate.js
// switches its prompt framing and its training_documents lookup on; renaming it
// would quietly change the voice. There is still deliberately no KinTale
// BROADCAST channel: broadcastMessage dispatches inapp/email/sms/push and has no
// KinTale delivery leg, so such a chip could not deliver.
private val commTypeDisplayMap = mapOf(
    "email" to "Email",
    "sms" to "SMS",
    "push" to "Push",
    "social_post" to "Social",
    "blog_post" to "Blog",
    "general" to "General",
    "visit_report" to "KinTale",
)

private val commTypeOptions =
    listOf("email", "sms", "push", "social_post", "blog_post", "general", "visit_report")

/** The offered wire values, in order. Exposed for the catalog test. */
internal fun communicateMessageTypeOptions(): List<String> = commTypeOptions

/**
 * The operator-facing label for a wire value. An unknown value renders as
 * itself rather than blank or crashing, which is the honest fallback for a
 * format this build does not know about yet.
 */
internal fun communicateMessageTypeLabel(wire: String): String = commTypeDisplayMap[wire] ?: wire

/**
 * The draft callout's detail line: who it is for and what kind of message it
 * is, by its chip label. #1592: it also printed the model name and the draft
 * id ("for Dana · visit_report · claude-sonnet-5-5 · draft #d7"), which are
 * the generator's and the database's, not the operator's. Same line as web's
 * `draftSubtitle`.
 */
internal fun draftCalloutSubtitle(kinfolkName: String, commType: String): String =
    listOfNotNull(
        kinfolkName.trim().takeIf { it.isNotEmpty() }?.let { "for $it" },
        commType.trim().takeIf { it.isNotEmpty() }?.let(::communicateMessageTypeLabel),
    ).joinToString(" · ")

// The archive's Tone enum, verbatim. The previous Android set
// (warm/casual/celebratory/urgent/professional) was invented here and shared
// only one value with the archive and with web, so the same tone chip produced
// different copy depending on which surface the operator was standing in.
private val toneOptions = listOf("warm", "cheerful", "professional", "playful")
private val lengthOptions = listOf("short", "medium", "long")

/** The compose panel's place in the list. */
private const val COMPOSE_ITEM = "compose"

private fun titleCase(raw: String): String = raw.replaceFirstChar { it.uppercase() }

@Composable
fun CommunicateScreen(
    viewModel: CommunicateViewModel,
    onNavigateToMarketingBlasts: () -> Unit = {},
) {
    val state by viewModel.uiState.collectAsState()
    val dims = AuntieTheme.dims
    LaunchedEffect(Unit) { viewModel.loadRecentSends() }
    // #1999: Saved drafts, read again whenever a draft is made, opened, sent
    // or deleted, so a sent or deleted one leaves the list.
    LaunchedEffect(
        state.draftId, state.savedDraftId, state.successMessage, state.sentNotice, state.pushNotice, state.draftDeleted,
    ) { viewModel.loadSavedDrafts() }

    var mode by remember { mutableStateOf(ComposeMode.Personalize) }
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    // #2912: each draft written or opened is brought into view. Saved drafts is
    // at the foot of the list, where the compose panel is not drawn, so the
    // list goes to the panel first and the panel shows the draft.
    val draftReveal = remember { DraftReveal() }
    // Saved, so coming back to this screen does not move it to a draft already shown.
    var shownDraft by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(0) }
    LaunchedEffect(state.draftReveal) {
        if (state.draftReveal == 0 || state.draftReveal == shownDraft) return@LaunchedEffect
        shownDraft = state.draftReveal
        draftReveal.show()
        if (listState.layoutInfo.visibleItemsInfo.none { it.key == COMPOSE_ITEM }) {
            listState.scrollToItem(2 + listOf(state.error, state.successMessage).count { it != null })
        }
    }
    AuntieScreenScaffold(
        title = "Communicate",
        imePaddingEnabled = true,
        actions = {
            // Marketing blasts (scheduled campaigns) is Communicate's sibling: the
            // same act at a later time. Operator ruling 2026-09-12: it stays with
            // communication rather than the admin dashboard's catch-all, so it is
            // reached from here, the way Calendar reaches Scheduling Options
            // (ScheduleViewScreen's `actions` icon) — not a new pattern. Not the
            // Megaphone glyph: that already means "send now" on this screen (the
            // Broadcast mode above), and a scheduled send is a different act.
            AuntieIconBtn(onClick = onNavigateToMarketingBlasts) {
                Icon(
                    imageVector = Lucide.CalendarClock,
                    contentDescription = "Marketing blasts",
                    tint = AuntieTheme.colors.textDim,
                )
            }
        },
    ) {
        LazyColumn(
            state = listState,
            modifier = Modifier
                .fillMaxSize()
                .releasesDraft(draftReveal)
                .padding(horizontal = dims.space4),
            verticalArrangement = Arrangement.spacedBy(dims.space5),
            contentPadding = PaddingValues(
                top = dims.space6,
                bottom = 96.dp,
            ),
        ) {
            // ── Heading ──────────────────────────────────────────────────────
            // The mock's one title, "Talk to your kinfolk", over both modes
            // (`ui-ideas/auntieos-communicate-2026-05-27.html`); the web screen
            // prints the same words. The explanation follows the mode, behind
            // the info button.
            item {
                DenScreenHeading(
                    kicker = railKicker(RailScreen.COMMUNICATE),
                    title = "Talk to your",
                    accentTail = "Kinfolk",
                    subtitle = if (mode == ComposeMode.Broadcast)
                        "Send to a saved audience or one you build here, across in-app, email, text, and push."
                    else
                        "Give Auntie the notes, pick a tone and a length, then read the draft and approve it before it goes home.",
                )
            }

            // ── Compose mode switch (Personalize / Broadcast) ─────────────────
            // The mock's `.modesw`: one track with the selected segment filled,
            // which is the kit's SegmentedPicker, not a row of filter chips.
            item {
                SegmentedPicker(
                    options = ComposeMode.values().toList(),
                    selected = mode,
                    onSelect = { mode = it },
                    label = { it.label },
                )
            }

            // ── Status banners (fail-loud) ────────────────────────────────────
            if (state.error != null) {
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Error,
                        icon = Lucide.Mail,
                        onDismiss = viewModel::clearError,
                    ) {
                        Text(
                            text = state.error!!,
                            style = AuntieTheme.typography.bodyMedium,
                            color = AuntieTheme.colors.error,
                        )
                    }
                }
            }
            if (state.successMessage != null) {
                item {
                    AuntieBanner(
                        tone = AuntieBannerTone.Success,
                        icon = Lucide.Send,
                        onDismiss = viewModel::clearSuccess,
                    ) {
                        Text(
                            text = state.successMessage!!,
                            style = AuntieTheme.typography.bodyMedium,
                            color = AuntieTheme.colors.success,
                        )
                    }
                }
            }

            // ── Compose panel ────────────────────────────────────────────────
            item(key = COMPOSE_ITEM) {
                ComposePanel(
                    mode = mode,
                    state = state,
                    viewModel = viewModel,
                    draftReveal = draftReveal,
                )
            }

            // ── Live preview ──────────────────────────────────────────────────
            item {
                val textMessage = approveDeliveryChannel(state.commType) == ExternalChannel.Sms
                val textHousehold = textHouseholdId(state)
                // #2316: the preview shows the text this household gets, so it
                // asks whether they have a MyTribe account when either changes.
                LaunchedEffect(textMessage, textHousehold) {
                    if (textMessage && textHousehold != null) viewModel.checkTextAccount(textHousehold)
                }
                PreviewPanel(
                    recipientName = state.selectedKinfolk?.displayName.orEmpty(),
                    subject = state.subject,
                    body = state.generatedCopy,
                    textMessage = textMessage,
                    // No household chosen yet: the general short form. A household
                    // whose answer is not in yet: Checking, never a guess.
                    textAccount = when {
                        textHousehold == null -> HouseholdTextAccount.Account
                        state.textAccountFor == textHousehold -> state.textAccount
                        else -> HouseholdTextAccount.Checking
                    },
                )
            }

            // ── Where things last left off (comms box) ────────────────────────
            if (state.selectedKinfolk != null) {
                item {
                    LastCommunicationBox(state = state, viewModel = viewModel)
                }
            }

            // ── Recipient context (dossier + kin + 411) ───────────────────────
            if (state.selectedKinfolk != null) {
                item {
                    ContextPanel(state = state, viewModel = viewModel)
                }
            }

            // ── Saved drafts (#1999) ─────────────────────────────────────────
            // Email, Text and Push drafts (and Social, Blog, General) not sent
            // yet. KinTales > Drafts lists KinTale drafts only.
            item {
                SavedDraftsPanel(
                    state = state,
                    onOpen = { id ->
                        mode = ComposeMode.Personalize
                        viewModel.loadDraft(id)
                        scope.launch { listState.animateScrollToItem(0) }
                    },
                )
            }

            // ── Recent (sends + engagement) ───────────────────────────────────
            item { RecentPanel(state) }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Compose panel
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun ComposePanel(
    mode: ComposeMode,
    state: CommunicateUiState,
    viewModel: CommunicateViewModel,
    draftReveal: DraftReveal,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val flags = LocalFeatureFlags.current
    // #2725: LAINA is the owner's own pen name. An Auntie is never offered her,
    // nor the choice of which voice a send teaches.
    val isOwner = rememberIsOwner()

    DenPanel(
        title = if (mode == ComposeMode.Broadcast) "Broadcast" else "Personalize",
        subtitle = if (mode == ComposeMode.Broadcast)
            "Send one message to a group."
        else
            "A 1:1 note that uses the recipient's dossier and kin context.",
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space4)) {

            if (mode == ComposeMode.Broadcast) {
                if (flags.communicateBroadcast) {
                    // Live (Stage 2 step 6): saved segments + multichannel fan-out.
                    BroadcastSection(state = state, viewModel = viewModel, isOwner = isOwner)
                } else {
                    // Kill-switch off: surface it loud, never a silent blank.
                    AuntieBanner(
                        tone = AuntieBannerTone.Suggestion,
                        title = "Broadcast is turned off",
                        icon = Lucide.Megaphone,
                        pillLabel = "OFF",
                        dashed = true,
                    ) {
                        Text(
                            text = "Broadcast is built but currently disabled by a feature flag. " +
                                "Turn auntieos.communicate.broadcast on to use it.",
                            style = AuntieTheme.typography.bodyMedium,
                            color = c.textDim,
                        )
                    }
                }
                return@Column
            }

            // ── #1563: a stored draft opened from KinTales or Home ─────────────
            if (state.draftLoading) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(dims.space2)) {
                    AuntieSpinner()
                    Text("Opening the draft…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
            state.draftLoadError?.let { msg ->
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Draft did not open", icon = Lucide.TriangleAlert) {
                    Text(text = msg, style = AuntieTheme.typography.bodyMedium, color = c.error)
                }
            }
            // ── Message type (spec 19 item 1) ─────────────────────────────────
            // Chips, not a dropdown: four options that change what the whole rest
            // of the form means should be visible at once, and this matches the
            // archive and the web twin.
            Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                AuntieFieldLabel(text = "Message type")
                AuntieChipGroup(
                    options = commTypeOptions,
                    selected = setOf(state.commType),
                    onSelectionChange = { next -> next.firstOrNull()?.let(viewModel::setCommType) },
                    label = { commTypeDisplayMap[it] ?: it },
                    singleSelect = true,
                )
            }

            // ── Recipient ── omitted for recipient-less blog/social (spec 19 item 2)
            if (needsRecipient(state.commType)) {
                AuntieFieldLabel(text = "Recipient")
                RecipientPicker(
                    recipient = state.selectedKinfolk,
                    kinfolkList = state.kinfolkList,
                    loading = state.kinfolkLoading,
                    onPick = viewModel::selectKinfolk,
                )
            }

            // ── Subject (spec 19 item 3) ── author-typed; bound to the preview ─
            AuntieField(
                value = state.subject,
                onValueChange = viewModel::setSubject,
                label = "Subject",
                placeholder = "What is this about?",
                modifier = Modifier.fillMaxWidth(),
            )

            // ── Tone + Length ──────────────────────────────────────────────────
            Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                AuntieFieldLabel(text = "Tone")
                AuntieChipGroup(
                    options = toneOptions,
                    selected = setOf(state.toneHint),
                    onSelectionChange = { next -> next.firstOrNull()?.let(viewModel::setToneHint) },
                    label = ::titleCase,
                    singleSelect = true,
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                AuntieFieldLabel(text = "Length")
                AuntieChipGroup(
                    options = lengthOptions,
                    selected = setOf(state.messageLength),
                    onSelectionChange = { next -> next.firstOrNull()?.let(viewModel::setMessageLength) },
                    label = ::titleCase,
                    singleSelect = true,
                )
            }

            // ── Raw notes ──────────────────────────────────────────────────────
            Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
                AuntieFieldLabel(text = "What is it about?")
                AuntieField(
                    value = state.rawNotes,
                    onValueChange = viewModel::setRawNotes,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp),
                    placeholder = "Bullets or free-form. The more honest, the warmer the draft.",
                    singleLine = false,
                    minLines = 5,
                )
            }

            // ── Generate / Regenerate ──────────────────────────────────────────
            // #2725: one generate at a time, so each button waits on the other,
            // and only the one that was pressed shows it is working.
            Row(horizontalArrangement = Arrangement.spacedBy(dims.space3)) {
                PrimaryButton(
                    label = if (state.generatedCopy.isBlank()) "Generate draft" else "Regenerate",
                    onClick = { viewModel.generate(flags.communicateGenerateViaFunction) },
                    enabled = !state.isGenerating && !state.isSaving,
                    loading = state.generatingVoice == WritingVoice.AUNTIE,
                    leading = {
                        Icon(
                            imageVector = if (state.generatedCopy.isBlank()) Lucide.Sparkles else Lucide.RefreshCw,
                            contentDescription = null,
                            tint = c.background,
                            modifier = Modifier.size(14.dp),
                        )
                    },
                )
                // #2725: the owner may ask LAINA, her own pen name, instead.
                if (isOwner) {
                    GhostButton(
                        label = askVoiceLabel(
                            WritingVoice.LAINA,
                            state.generatingVoice,
                            hasAskedBefore = state.generatedCopy.isNotBlank(),
                        ),
                        onClick = { viewModel.generate(flags.communicateGenerateViaFunction, WritingVoice.LAINA) },
                        enabled = !state.isGenerating && !state.isSaving,
                    )
                }
            }

            // ── Generated draft callout + editor ───────────────────────────────
            if (state.generatedCopy.isNotBlank()) {
                if (!state.isGenerating) DraftBelowLine(onShow = draftReveal::show)
                Box(Modifier.shownBy(draftReveal)) {
                    DraftCallout(
                        subtitle = draftCalloutSubtitle(state.generatedKinfolkName, state.generatedCommType),
                        // #2428: a draft that was approved or sent no longer says it needs approval.
                        needsApproval = draftNeedsApproval(
                            sent = state.publishedReportId != null,
                            approved = state.savedDraftId != null,
                        ),
                    )
                }
                Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
                    AuntieFieldLabel(text = "Edit before approving")
                    AuntieField(
                        value = state.generatedCopy,
                        onValueChange = viewModel::setGeneratedCopy,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 180.dp),
                        singleLine = false,
                        minLines = 7,
                    )
                }

                // ── Approve bar ────────────────────────────────────────────────
                // #1563: a KinTale sends to the household's portal, so it asks
                // first. #1625: a Text or Email approve sends too, through its
                // own confirm (requestApprove).
                val approveChannel = approveDeliveryChannel(state.commType)
                val isKinTale = state.commType == "visit_report"
                // #2061: approving a Push sends it to the household's devices.
                val isPush = isPushType(state.commType)
                val sent = state.publishedReportId != null
                var confirmSend by remember { mutableStateOf(false) }
                var confirmDelete by remember { mutableStateOf(false) }
                if (sent && state.publishedBefore) {
                    Text(
                        text = "This KinTale was already sent to ${state.selectedKinfolk?.displayName ?: state.generatedKinfolkName.ifBlank { "the household" }}.",
                        style = AuntieTheme.typography.bodyMedium,
                        color = c.textDim,
                    )
                }
                // #2913: every send to a household has the choice. A push that did
                // not go out keeps it, because Try again sends it.
                val sendable = (isKinTale || approveChannel != null || isPush) && state.draftId != null
                val unsent = (state.savedDraftId == null && !sent) || state.pushNotice?.retryable == true
                VoiceChoice(
                    value = state.draftTrains,
                    onChange = viewModel::setDraftTrains,
                    visible = isOwner && sendable && unsent,
                    enabled = !state.isSaving && !state.isGenerating && !state.isRetryingPush && !state.isDeletingDraft,
                    legend = VOICE_LEARNS_FROM_EDITS,
                )
                Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
                    PrimaryButton(
                        // #2452: "Sent" only for a send somebody vouches for.
                        label = approveButtonLabel(
                            sent = sent,
                            notice = state.sentNotice,
                            approved = state.savedDraftId != null,
                            sends = isKinTale || approveChannel != null || isPush,
                        ),
                        onClick = { if (isKinTale) confirmSend = true else viewModel.requestApprove() },
                        enabled = state.draftId != null && state.savedDraftId == null && !sent &&
                            !state.isSaving && !state.isGenerating && !state.isDeletingDraft,
                        loading = state.isSaving,
                        leading = {
                            Icon(
                                imageVector = Lucide.Send,
                                contentDescription = null,
                                tint = c.background,
                                modifier = Modifier.size(14.dp),
                            )
                        },
                    )
                    Text(
                        text = when {
                            approveChannel != null ->
                                "Approving sends this to the household by " +
                                    (if (approveChannel == ExternalChannel.Email) "email" else "text") +
                                    " and marks the draft sent. A draft is sent once."
                            isKinTale -> "Approving sends this KinTale to the household's portal."
                            isPush -> "Approving saves the draft, logs it, then pushes it to the household. The line below says what reached them."
                            else -> "Approving saves the draft. Nothing is sent from here for this type."
                        },
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                    // #2381: an approved Push that did not go out keeps its Delete.
                    if (canDeleteDraft(state.draftId != null, sent, state.savedDraftId != null, state.pushNotice)) {
                        GhostButton(
                            label = if (state.isDeletingDraft) "Deleting…" else "Delete draft",
                            onClick = { confirmDelete = true },
                            enabled = !state.isSaving && !state.isGenerating && !state.isDeletingDraft && !state.isRetryingPush,
                        )
                    }
                }
                AuntieDialog(
                    visible = confirmSend,
                    title = "Send this KinTale?",
                    onDismiss = { if (!state.isSaving) confirmSend = false },
                    footer = {
                        GhostButton(label = "Cancel", onClick = { confirmSend = false }, enabled = !state.isSaving)
                        PrimaryButton(
                            label = "Send now",
                            onClick = {
                                confirmSend = false
                                viewModel.approveDraft()
                            },
                            enabled = !state.isSaving,
                        )
                    },
                ) {
                    Text(
                        text = "To: ${state.selectedKinfolk?.displayName ?: state.generatedKinfolkName.ifBlank { "nobody" }}",
                        style = AuntieTheme.typography.bodyMedium,
                        color = c.textPrimary,
                    )
                    Text(text = "Channel: KinTale, on their portal", style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                    Text(
                        text = "This goes to the household as soon as you press Send now. A sent message cannot be called back.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                }
                AuntieDialog(
                    visible = confirmDelete,
                    title = "Delete this draft?",
                    onDismiss = { confirmDelete = false },
                    footer = {
                        GhostButton(label = "Cancel", onClick = { confirmDelete = false })
                        PrimaryButton(
                            label = "Delete",
                            onClick = {
                                confirmDelete = false
                                viewModel.deleteDraft()
                            },
                        )
                    },
                ) {
                    Text(
                        text = deleteDraftConfirmLine(state.pushNotice),
                        style = AuntieTheme.typography.bodyMedium,
                        color = c.textPrimary,
                    )
                }
                if (state.approveConfirmOpen && approveChannel != null) {
                    ApproveSendConfirm(state = state, channel = approveChannel, viewModel = viewModel)
                }
                if (state.approveConfirmOpen && isPush) {
                    PushSendConfirm(state = state, viewModel = viewModel)
                }
                state.pushNotice?.let { notice ->
                    HouseholdPushNoticeBlock(notice = notice, retrying = state.isRetryingPush, onRetry = viewModel::retryHouseholdPush)
                }
                // #2428: an Email or Text that had already gone out says so here,
                // where Approve would be.
                state.sentNotice?.let { notice ->
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        // #2452: a send nobody can vouch for is in the warning colour.
                        Text(
                            notice.title,
                            style = AuntieTheme.typography.bodyMedium,
                            color = if (notice.confirmed) c.textPrimary else c.warning,
                        )
                        Text(notice.body, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                }
            }

            // ── External send (one-off email/SMS to a non-kinfolk recipient) ─────
            ExternalSendSection(state = state, viewModel = viewModel, isOwner = isOwner)
        }
    }
}

/**
 * #2061: the confirm before a Push approve, which reaches a real household's
 * phone. Names who gets it and how, as the web admin's confirm does.
 */
@Composable
private fun PushSendConfirm(state: CommunicateUiState, viewModel: CommunicateViewModel) {
    val c = AuntieTheme.colors
    val kf = state.kinfolkList.firstOrNull { state.kinfolkId != null && it.id == state.kinfolkId } ?: state.selectedKinfolk
    AuntieModal(
        onDismissRequest = viewModel::cancelApproveConfirm,
        title = "Send this push?",
        confirmButton = {
            PrimaryButton(
                label = if (state.isSaving) "Sending…" else "Approve and send",
                onClick = viewModel::approveDraft,
                enabled = !state.isSaving,
                loading = state.isSaving,
            )
        },
        dismissButton = { GhostButton(label = "Cancel", onClick = viewModel::cancelApproveConfirm) },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "To: ${kf?.displayName ?: state.generatedKinfolkName.ifBlank { "This household" }}",
                style = AuntieTheme.typography.bodyMedium,
                color = c.textPrimary,
            )
            Text(
                "Channel: Push, to their phone and their notifications list",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            Text(
                "This goes to the household as soon as you press Send now. A sent message cannot be called back.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
        }
    }
}

/** #2061: what the push send answered, with a way to try a held push again. */
@Composable
private fun HouseholdPushNoticeBlock(notice: HouseholdPushNotice, retrying: Boolean, onRetry: () -> Unit) {
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(notice.title, style = AuntieTheme.typography.bodyMedium, color = if (notice.retryable) c.error else c.textPrimary)
        Text(notice.body, style = AuntieTheme.typography.bodySmall, color = c.textDim)
        if (notice.retryable) {
            GhostButton(
                label = if (retrying) "Trying again…" else "Try again",
                onClick = onRetry,
                enabled = !retrying,
            )
        }
    }
}

/**
 * #1625: the confirm before an approve that reaches a household. Names who gets
 * it, the address it goes to and the channel, the same facts the web admin's
 * confirm dialog shows.
 */
@Composable
private fun ApproveSendConfirm(state: CommunicateUiState, channel: ExternalChannel, viewModel: CommunicateViewModel) {
    val c = AuntieTheme.colors
    val kf = state.kinfolkList.firstOrNull { state.kinfolkId != null && it.id == state.kinfolkId } ?: state.selectedKinfolk
    val address = if (channel == ExternalChannel.Email) kf?.email.orEmpty() else kf?.phoneNumber.orEmpty()
    AuntieModal(
        onDismissRequest = viewModel::cancelApproveConfirm,
        title = if (channel == ExternalChannel.Email) "Send this email?" else "Send this text?",
        confirmButton = {
            PrimaryButton(
                label = if (state.isSaving) "Sending…" else "Approve and send",
                onClick = viewModel::approveDraft,
                enabled = !state.isSaving,
                loading = state.isSaving,
            )
        },
        dismissButton = { GhostButton(label = "Cancel", onClick = viewModel::cancelApproveConfirm) },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "To: ${kf?.displayName ?: "This household"} ($address)",
                style = AuntieTheme.typography.bodyMedium,
                color = c.textPrimary,
            )
            Text(
                "Channel: ${if (channel == ExternalChannel.Email) "Email" else householdTextChannelLine(state.textAccount)}",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            if (channel == ExternalChannel.Email) {
                Text("Subject: ${state.subject.trim()}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            } else {
                // #2408, #2316: what the household is texted, not the draft it is
                // cut from: short with a link, or whole when they have no
                // MyTribe account, and neither until the server has said.
                householdTextAsSentLines(state.generatedCopy, state.textAccount).forEach { line ->
                    Text(line, style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
                }
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Broadcast (Stage 2 step 6): pick a saved audience segment (or build an ad-hoc
// one), choose channels, write the message, send. Saved segments load via
// listAudienceSegments; the send routes through broadcastMessage which resolves
// the audience server-side and fans out, honoring opt-outs. Fail-loud.
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun BroadcastSection(state: CommunicateUiState, viewModel: CommunicateViewModel, isOwner: Boolean) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims

    LaunchedEffect(Unit) {
        viewModel.loadSegments()
        // The household tag vocabulary the "By tag" audience picks from.
        viewModel.loadHouseholdTagVocab()
    }

    Column(verticalArrangement = Arrangement.spacedBy(dims.space4)) {
        // ── Audience ────────────────────────────────────────────────────────
        AuntieFieldLabel(text = "Audience")
        if (state.segmentsLoading) {
            Text("Loading segments…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }
        // null id = ad-hoc; the rest are saved segment ids.
        val audienceOptions: List<String?> = listOf<String?>(null) + state.segments.map { it.id }
        AuntieChipGroup(
            options = audienceOptions,
            selected = setOf(state.selectedSegmentId),
            onSelectionChange = { next -> viewModel.selectSegment(next.firstOrNull()) },
            label = { id -> if (id == null) "Ad-hoc" else state.segments.firstOrNull { it.id == id }?.name ?: id },
            singleSelect = true,
        )
        if (state.selectedSegmentId != null) {
            GhostButton(
                label = "Delete this segment",
                onClick = { state.selectedSegmentId?.let(viewModel::deleteSegment) },
            )
        }

        // ── Ad-hoc criteria builder ───────────────────────────────────────────
        if (state.selectedSegmentId == null) {
            AuntieFieldLabel(text = "Who is this for?")
            AuntieChipGroup(
                options = SegmentKind.values().toList(),
                selected = setOf(state.bcKind),
                onSelectionChange = { next -> next.firstOrNull()?.let(viewModel::setBcKind) },
                label = { it.label },
                singleSelect = true,
            )
            if (state.bcKind == SegmentKind.Status) {
                // #1610: picked from the Directory's statuses, never typed, so a
                // misspelled status cannot quietly match nobody.
                AuntieFieldLabel(text = "Statuses")
                val picked = state.bcStatusesText.split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSet()
                AuntieChipGroup(
                    options = BROADCAST_STATUS_OPTIONS,
                    selected = picked,
                    onSelectionChange = { next ->
                        BROADCAST_STATUS_OPTIONS.forEach { s -> viewModel.toggleBcStatus(s, s in next) }
                    },
                    label = { it.replaceFirstChar { ch -> ch.uppercase() } },
                    singleSelect = false,
                )
            }
            if (state.bcKind == SegmentKind.Tags) {
                AuntieFieldLabel(text = "Household tags")
                Text(
                    text = "A broadcast matches tags on the household, not tags on individual Kin.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )

                state.tagVocabError?.let { msg ->
                    AuntieBanner(
                        tone = AuntieBannerTone.Error,
                        title = "Your tag list did not load",
                        icon = Lucide.TriangleAlert,
                    ) {
                        Text(
                            text = "$msg. You can still type a tag name, but spell it exactly as it appears on the household.",
                            style = AuntieTheme.typography.bodyMedium,
                            color = c.textDim,
                        )
                    }
                }

                // The chosen tags, painted from the vocabulary entry so the chip
                // here reads the same as the chip on the profile.
                if (state.bcSelectedTags.isNotEmpty()) {
                    TagChipFlow {
                        state.bcSelectedTags.forEach { name ->
                            TagChip(
                                name = name,
                                vocab = state.householdTagVocab,
                                onRemove = { viewModel.removeBcTag(name) },
                            )
                        }
                    }
                }

                AuntieSearchField(
                    value = state.bcTagQuery,
                    onValueChange = viewModel::setBcTagQuery,
                    placeholder = "Type or pick a household tag",
                    leadingIcon = Lucide.Search,
                    onClear = { viewModel.setBcTagQuery("") },
                    // Submit takes what was typed, so a free-form tag that predates
                    // the vocabulary is still reachable.
                    onSubmit = { viewModel.addBcTag(state.bcTagQuery) },
                    modifier = Modifier.fillMaxWidth(),
                )

                val suggestions = broadcastTagSuggestions(
                    query = state.bcTagQuery,
                    vocab = state.householdTagVocab,
                    selected = state.bcSelectedTags,
                )
                when {
                    !state.tagVocabLoaded && state.tagVocabError == null ->
                        Text("Loading your tag list…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    state.householdTagVocab.isEmpty() ->
                        Text(
                            text = "No household tags yet. Add some in Settings, Tags, or type one here to use it anyway.",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                        )
                    suggestions.isEmpty() && state.bcTagQuery.isNotBlank() ->
                        Text(
                            text = "Nothing in your list matches \"${state.bcTagQuery.trim()}\". Press the keyboard's search key to use it anyway.",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                        )
                    suggestions.isEmpty() ->
                        Text(
                            text = "Every household tag is already on this audience.",
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textDim,
                        )
                    // TagChip is a read-only pill (its only affordance is remove),
                    // so a suggestion gets its tap target from the wrapper.
                    else -> TagChipFlow {
                        suggestions.forEach { def ->
                            Box(modifier = Modifier.clickable { viewModel.addBcTag(def.name) }) {
                                TagChip(name = def.name, vocab = state.householdTagVocab)
                            }
                        }
                    }
                }

                // Fail loud on both counts: a tag nobody carries would report a
                // clean zero, and going over the cap is a whole-call rejection.
                broadcastTagVocabWarning(
                    selected = state.bcSelectedTags,
                    vocab = state.householdTagVocab,
                    vocabLoaded = state.tagVocabLoaded,
                )?.let { warn ->
                    AuntieBanner(
                        tone = AuntieBannerTone.Warning,
                        title = "Check these tag names",
                        icon = Lucide.TriangleAlert,
                    ) {
                        Text(text = warn, style = AuntieTheme.typography.bodyMedium, color = c.textDim)
                    }
                }
                broadcastTagCapProblem(state.bcSelectedTags)?.let { problem ->
                    AuntieBanner(
                        tone = AuntieBannerTone.Error,
                        title = "Too many tags",
                        icon = Lucide.TriangleAlert,
                    ) {
                        Text(text = problem, style = AuntieTheme.typography.bodyMedium, color = c.textDim)
                    }
                }

                AuntieChipGroup(
                    options = TagMatch.values().toList(),
                    selected = setOf(state.bcTagMatch),
                    onSelectionChange = { next -> next.firstOrNull()?.let(viewModel::setBcTagMatch) },
                    label = { it.label },
                    singleSelect = true,
                )
            }
            // Save the current ad-hoc criteria as a reusable segment.
            AuntieField(
                value = state.bcNewSegmentName,
                onValueChange = viewModel::setBcNewSegmentName,
                label = "Save this audience as",
                placeholder = "Segment name",
                modifier = Modifier.fillMaxWidth(),
            )
            GhostButton(
                label = if (state.isSavingSegment) "Saving…" else "Save segment",
                onClick = viewModel::saveSegment,
                enabled = !state.isSavingSegment,
            )
        }

        // ── Channels (multi-select) ───────────────────────────────────────────
        AuntieFieldLabel(text = "Channels")
        AuntieChipGroup(
            options = BroadcastChannel.values().toList(),
            selected = state.bcChannels,
            onSelectionChange = viewModel::setBcChannels,
            label = { it.label },
            singleSelect = false,
        )

        // ── Message ────────────────────────────────────────────────────────────
        AuntieField(
            value = state.bcSubject,
            onValueChange = viewModel::setBcSubject,
            label = "Subject / title",
            placeholder = "Used as the email subject and in-app title",
            modifier = Modifier.fillMaxWidth(),
        )
        AuntieField(
            value = state.bcBody,
            onValueChange = viewModel::setBcBody,
            label = "Message",
            placeholder = "Write the message you want to send to this audience.",
            singleLine = false,
            minLines = 4,
            modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp),
        )

        // #1610: `broadcastMessage` fills {{firstName}}, {{lastName}},
        // {{kinfolkName}} and {{business}} per household on every channel, so
        // the preview fills them from a sample household. Any other token is
        // refused before Review (mergeFieldBlocker). Matches
        // CommunicateCompose.tsx word for word.
        MergePreview(
            subject = state.bcSubject,
            body = state.bcBody,
            sample = BROADCAST_PREVIEW_SAMPLE,
            footnote = "Filled per household on every channel. A household with no first name on file reads \"$KINFOLK_NAME_STAND_IN\".",
            modifier = Modifier.fillMaxWidth(),
        )
        mergeFieldBlocker(state.bcSubject, state.bcBody)?.let { msg ->
            Text(text = msg, style = AuntieTheme.typography.bodySmall, color = c.error)
        }

        // #2725: which writing voice this broadcast teaches.
        VoiceChoice(
            value = state.bcTrains,
            onChange = viewModel::setBcTrains,
            visible = isOwner,
            enabled = !state.isBroadcasting,
        )

        PrimaryButton(
            label = "Review broadcast",
            onClick = viewModel::requestBroadcast,
            enabled = !state.isBroadcasting,
            loading = state.isBroadcasting,
            leading = {
                Icon(Lucide.Megaphone, contentDescription = null, tint = c.background, modifier = Modifier.size(14.dp))
            },
        )

        if (state.bcConfirmOpen) BroadcastConfirm(state = state, viewModel = viewModel)

        state.broadcastError?.let { msg ->
            // #1834: a broadcast held while notices to households are off is not a failure.
            val held = msg.startsWith(HELD_SEND_PREFIX)
            AuntieBanner(
                tone = if (held) AuntieBannerTone.Warning else AuntieBannerTone.Error,
                title = if (held) "Broadcast held" else "Broadcast blocked",
                icon = Lucide.Megaphone,
            ) {
                Text(text = msg, style = AuntieTheme.typography.bodyMedium, color = if (held) c.textDim else c.error)
            }
        }
        state.broadcastResult?.let { r ->
            // #823. A send past about sixty households does not finish inside the
            // callable: it sends for fifteen seconds and a cron sweep carries the
            // rest. "Broadcast sent" over one leg of that would be a confident
            // wrong number on the one number that matters most.
            val sending = r.pending
            AuntieBanner(
                tone = if (sending) AuntieBannerTone.Warning else AuntieBannerTone.Success,
                title = if (sending) "Broadcast sending" else "Broadcast sent",
                icon = Lucide.Megaphone,
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
                    Text(text = broadcastSummary(r), style = AuntieTheme.typography.bodyMedium, color = c.textDim)
                    if (sending) StillSending(state = state, viewModel = viewModel)
                }
            }
        }
    }
}

/**
 * #1610: the confirm before a broadcast. Says who it is for, on which channels,
 * and how many kinfolk the audience reaches, counted by the server the way the
 * send counts them, before anything goes out.
 */
@Composable
private fun BroadcastConfirm(state: CommunicateUiState, viewModel: CommunicateViewModel) {
    val c = AuntieTheme.colors
    AuntieModal(
        onDismissRequest = viewModel::cancelBroadcastConfirm,
        title = "Send this broadcast?",
        confirmButton = {
            PrimaryButton(
                label = if (state.isBroadcasting) "Sending…" else "Send now",
                onClick = viewModel::sendBroadcast,
                enabled = !state.isBroadcasting && !broadcastSendBlocked(state.bcReach),
                loading = state.isBroadcasting,
            )
        },
        dismissButton = { GhostButton(label = "Cancel", onClick = viewModel::cancelBroadcastConfirm) },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "Channels: ${state.bcChannels.joinToString(", ") { com.tribetails.auntieos.domain.channelLabel(it.wire) }}",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            // #2063: filled the way the Live preview fills them, not as raw merge fields.
            state.bcSubject.trim().takeIf { it.isNotEmpty() }?.let {
                Text("Subject: ${fillBroadcastSample(it)}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            Text("Message: ${fillBroadcastSample(state.bcBody.trim())}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            if (hasMergeField("${state.bcSubject} ${state.bcBody}")) {
                Text(BROADCAST_CONFIRM_SAMPLE_NOTE, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            Text(
                text = when (val r = state.bcReach) {
                    BroadcastReachState.Loading -> "Counting who this reaches…"
                    is BroadcastReachState.Ready -> reachLine(r.preview)
                    is BroadcastReachState.Failed -> "The count did not load (${r.message}). The send still reports who it reached."
                },
                style = AuntieTheme.typography.bodyMedium,
                color = c.textPrimary,
            )
            Text(
                broadcastConfirmNote(state.bcReach),
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
        }
    }
}

/**
 * What a broadcast that is still going shows the operator (#823).
 *
 * The numbers are ASKED for, not pushed: the fan-out is on the server, the sweep
 * runs once a minute, and the count moves about once every twenty-five seconds.
 * So this borrows the treatment `ui/components/SlowWait.kt` built for the
 * 2026-09-12 ruling, say what is being waited on, offer a manual sync, rather
 * than inventing a second progress language or a poll.
 *
 * Stopping is honest about what it cannot do: email and SMS already sent cannot
 * be recalled, so the button stops the REMAINDER and the confirmation says which
 * households that leaves, in numbers rather than in a word.
 */
@Composable
private fun StillSending(state: CommunicateUiState, viewModel: CommunicateViewModel) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val progress = state.broadcastProgress

    Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
        state.stopBroadcastNotice?.let { msg ->
            Text(text = msg, style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
        }
        if (progress != null) {
            Text(
                text = broadcastSendingLabel(progress),
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            LinearProgressIndicator(
                progress = { progress.progress },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(4.dp)
                    .clip(AuntieTheme.shapes.pill),
                color = c.primary,
                trackColor = c.border,
                gapSize = 0.dp,
                drawStopIndicator = {},
            )
        }
        if (progress == null || progress.running) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(dims.space2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (state.broadcastChecks > 0) {
                        "Asked again. Still going."
                    } else {
                        "This carries on in the background."
                    },
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                    modifier = Modifier.weight(1f),
                )
                GhostButton(
                    label = if (state.broadcastChecks > 0) "Ask again" else "Check again",
                    onClick = { viewModel.checkBroadcastProgress() },
                )
            }
            if (progress != null && !progress.stopRequested) {
                GhostButton(
                    label = if (state.stoppingBroadcast) "Stopping..." else "Stop the rest",
                    onClick = { viewModel.stopBroadcast() },
                    enabled = !state.stoppingBroadcast,
                )
            }
        }
    }
}

/** Wrapping row of tag chips, so a long vocabulary never pushes the form sideways. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TagChipFlow(content: @Composable () -> Unit) {
    val dims = AuntieTheme.dims
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(dims.space2),
        verticalArrangement = Arrangement.spacedBy(dims.space2),
    ) { content() }
}

// ─────────────────────────────────────────────────────────────────────────────
// External send: a one-off email or SMS to an arbitrary recipient (not a kinfolk),
// backed by the deployed sendExternalMessage / suppressExternalRecipient callables.
// Validation is client-side first (fail fast) and the server consent gate + audit
// + provider send are authoritative. On success the SERVER-REDACTED recipient is
// shown; on failure the verbatim server error (including recipient_opted_out)
// surfaces fail-loud. The operator authors all customer-facing words (subject/body).
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun ExternalSendSection(state: CommunicateUiState, viewModel: CommunicateViewModel, isOwner: Boolean) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims

    DenPanel(
        title = "Send outside the tribe",
        subtitle = "A one-off email or text to someone who is not a Kinfolk yet.",
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space4)) {

            // ── Channel selector ──────────────────────────────────────────────
            Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                AuntieFieldLabel(text = "Channel")
                AuntieChipGroup(
                    options = ExternalChannel.values().toList(),
                    selected = setOf(state.externalChannel),
                    onSelectionChange = { next ->
                        next.firstOrNull()?.let(viewModel::setExternalChannel)
                    },
                    label = { if (it == ExternalChannel.Email) "Email" else "SMS" },
                    singleSelect = true,
                )
            }

            // ── Recipient ─────────────────────────────────────────────────────
            AuntieField(
                value = state.externalTo,
                onValueChange = viewModel::setExternalTo,
                label = if (state.externalChannel == ExternalChannel.Email) "Recipient email" else "Recipient phone",
                placeholder = if (state.externalChannel == ExternalChannel.Email)
                    "name@example.com" else "Phone number",
                modifier = Modifier.fillMaxWidth(),
            )

            // ── Subject (email only) ──────────────────────────────────────────
            if (state.externalChannel == ExternalChannel.Email) {
                AuntieField(
                    value = state.externalSubject,
                    onValueChange = viewModel::setExternalSubject,
                    label = "Subject",
                    placeholder = "What is this about?",
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            // ── Body ──────────────────────────────────────────────────────────
            Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
                AuntieFieldLabel(text = "Message")
                AuntieField(
                    value = state.externalBody,
                    onValueChange = viewModel::setExternalBody,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp),
                    placeholder = "Type the message to send.",
                    singleLine = false,
                    minLines = 5,
                )
            }

            // #2725: which writing voice this message teaches.
            VoiceChoice(
                value = state.externalTrains,
                onChange = viewModel::setExternalTrains,
                visible = isOwner,
                enabled = !state.isSendingExternal && !state.isSuppressing,
                withNone = true,
            )

            // ── Fail-loud error banner (client validation + server errors) ────
            if (state.externalError != null) {
                AuntieBanner(
                    tone = AuntieBannerTone.Error,
                    icon = Lucide.Mail,
                    onDismiss = viewModel::clearExternalError,
                ) {
                    Text(
                        text = state.externalError,
                        style = AuntieTheme.typography.bodyMedium,
                        color = c.error,
                    )
                }
            }

            // ── Success banner: server-redacted recipient ─────────────────────
            if (state.externalSentRedacted != null) {
                AuntieBanner(
                    tone = AuntieBannerTone.Success,
                    icon = Lucide.Send,
                    onDismiss = viewModel::clearExternalSent,
                ) {
                    Text(
                        text = "Sent to ${state.externalSentRedacted}.",
                        style = AuntieTheme.typography.bodyMedium,
                        color = c.success,
                    )
                }
            }

            // ── Suppression confirmation banner ───────────────────────────────
            if (state.externalSuppressedRedacted != null) {
                AuntieBanner(
                    tone = AuntieBannerTone.Info,
                    icon = Lucide.Mail,
                    onDismiss = viewModel::clearExternalSuppressed,
                ) {
                    Text(
                        text = "${state.externalSuppressedRedacted} will no longer receive messages.",
                        style = AuntieTheme.typography.bodyMedium,
                        color = c.textDim,
                    )
                }
            }

            // ── Send action ───────────────────────────────────────────────────
            PrimaryButton(
                label = "Send message",
                onClick = viewModel::sendExternal,
                enabled = !state.isSendingExternal && !state.isSuppressing,
                loading = state.isSendingExternal,
                leading = {
                    Icon(
                        imageVector = Lucide.Send,
                        contentDescription = null,
                        tint = c.background,
                        modifier = Modifier.size(14.dp),
                    )
                },
            )

            // ── Opt-out action ────────────────────────────────────────────────
            GhostButton(
                label = "Mark recipient opted out",
                onClick = viewModel::suppressExternal,
                enabled = !state.isSendingExternal && !state.isSuppressing,
                leading = {
                    if (state.isSuppressing) {
                        AuntieSpinner(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
                    } else {
                        Icon(Lucide.Mail, contentDescription = null, modifier = Modifier.size(14.dp))
                    }
                },
            )
            Text(
                text = "opting out records a suppression so future sends to this recipient are blocked at the source",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
        }
    }
}

/**
 * Recipient picker. Resolves a real [Kinfolk] from the VM's kinfolk list so a
 * kinfolk_id is chosen client-side instead of leaving the generator to
 * fuzzy-match a typed name. Shows the selected kinfolk as a card with a
 * "Change" toggle that reveals a searchable list of households.
 */
@Composable
private fun RecipientPicker(
    recipient: Kinfolk?,
    kinfolkList: List<Kinfolk>,
    loading: Boolean,
    onPick: (Kinfolk?) -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    var expanded by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }

    Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
        // Selected recipient card (or a prompt when none chosen).
        AuntieEntityRow(
            title = recipient?.displayName ?: "No recipient selected",
            subtitle = if (recipient != null) "uses their dossier and kin context" else "pick a household to personalize",
            leading = {
                AuntieAvatar(
                    imageUrl = recipient?.profilePictureUrl,
                    initials = recipient?.displayName?.take(2) ?: "?",
                    size = 42.dp,
                    gradientSeed = recipient?.id ?: "kinfolk",
                )
            },
            trailing = {
                GhostButton(
                    label = if (expanded) "Close" else if (recipient != null) "Change" else "Choose",
                    onClick = { expanded = !expanded },
                )
            },
        )

        if (expanded) {
            AuntieSearchField(
                value = query,
                onValueChange = { query = it },
                placeholder = "Search Kinfolk by name or email",
                onClear = { query = "" },
            )
            when {
                loading -> EmptyHint("Loading Kinfolk…")
                else -> {
                    val matches = kinfolkList
                        .filter { !it.isArchived }
                        .filter {
                            query.isBlank() ||
                                it.displayName.contains(query, ignoreCase = true) ||
                                it.email.contains(query, ignoreCase = true)
                        }
                        .sortedBy { it.displayName.lowercase() }
                    if (matches.isEmpty()) {
                        EmptyHint(
                            if (query.isBlank()) "No Kinfolk on file yet."
                            else "No Kinfolk match \"$query\".",
                        )
                    } else {
                        Column(
                            modifier = Modifier.fillMaxWidth().heightIn(max = 320.dp),
                            verticalArrangement = Arrangement.spacedBy(dims.space2),
                        ) {
                            matches.take(40).forEach { k ->
                                AuntieEntityRow(
                                    title = k.displayName,
                                    subtitle = k.email.ifBlank { k.phoneNumber.ifBlank { "no contact on file" } },
                                    selected = recipient?.id == k.id,
                                    leading = {
                                        AuntieAvatar(
                                            imageUrl = k.profilePictureUrl,
                                            initials = k.displayName.take(2),
                                            size = 34.dp,
                                            gradientSeed = k.id,
                                        )
                                    },
                                    onClick = {
                                        onPick(k)
                                        expanded = false
                                        query = ""
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** "Auntie AI draft" callout above the editable copy, with "needs approval" until the draft is approved or sent. */
@Composable
private fun DraftCallout(subtitle: String, needsApproval: Boolean = true) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(dims.space3),
    ) {
        AuntieIconTile(
            icon = Lucide.Sparkles,
            tone = AuntieStatusTone.Purple,
            size = 30.dp,
            contentDescription = null,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "Auntie AI draft",
                style = AuntieTheme.typography.titleMedium,
                color = c.textPrimary,
            )
            if (subtitle.isNotBlank()) {
                Text(
                    text = subtitle,
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
        }
        if (needsApproval) {
            AuntieStatusPill(
                label = "needs approval",
                tone = AuntieStatusTone.Purple,
                mono = true,
            )
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Preview panel. Binds straight to the editable body so it updates the moment a
// draft is generated or edited (no network round-trip).
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun PreviewPanel(
    recipientName: String,
    subject: String,
    body: String,
    textMessage: Boolean = false,
    textAccount: HouseholdTextAccount = HouseholdTextAccount.Account,
) {
    val dims = AuntieTheme.dims
    DenPanel(
        title = "Live preview",
        subtitle = "How Kinfolk see it",
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
            // #2408: a Text is sent short with a link to the whole message in
            // MyTribe, so its preview is that text and not an email card.
            // #2316: or the whole message, for a household with no account.
            if (textMessage) {
                val lines = if (body.isBlank()) listOf("Generate a draft and it shows up here.") else householdTextAsSentLines(body, textAccount)
                lines.forEach { line ->
                    Text(
                        text = line,
                        style = AuntieTheme.typography.bodyMedium,
                        color = AuntieTheme.colors.textPrimary,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            } else AuntieEmailPreviewCard(
                modifier = Modifier.fillMaxWidth(),
                // Author-typed subject (spec 19 item 3); computed placeholder only
                // until the author types one. CTA stays placeholder.
                subject = subject.ifBlank {
                    if (recipientName.isNotBlank()) "A note about $recipientName" else "A note from Auntie"
                },
                body = body.ifBlank { "Generate a draft and it shows up here." },
                ctaLabel = "Book a visit",
                highlightTokens = true,
            )
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// "Where things last left off": a short read on the recipient's most recent
// contact. When auntieos.communicate.commsRecap is on it shows the AI recap;
// otherwise (or if the recap fails) it discloses the raw latest message. Reads
// are fail-loud: a load error is shown, never a silent blank.
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun LastCommunicationBox(state: CommunicateUiState, viewModel: CommunicateViewModel) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val flags = LocalFeatureFlags.current

    LaunchedEffect(state.selectedKinfolk?.id, flags.communicateCommsRecap) {
        state.selectedKinfolk?.id?.takeIf { it.isNotBlank() }?.let { id ->
            viewModel.loadCommsBox(id, flags.communicateCommsRecap)
        }
    }

    DenPanel(
        title = "Where things last left off",
        subtitle = "The recipient's most recent contact",
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
            // Fail-loud: surface any recap error and disclose the raw fallback.
            state.commsRecapError?.let { msg ->
                AuntieBanner(
                    tone = AuntieBannerTone.Warning,
                    icon = Lucide.TriangleAlert,
                    dashed = true,
                ) {
                    Text(
                        text = "The summary could not be made ($msg). Showing the latest message instead.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textPrimary,
                    )
                }
            }

            if (state.commsBoxLoading) {
                Text("Loading recent messages…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            } else {
                when (val cb = state.commsBox) {
                    is CommsBoxState.AiRecap -> {
                        Text(cb.recap, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                    }
                    is CommsBoxState.RawLatest -> {
                        AuntieFieldLabel(text = "Latest message")
                        Text(
                            text = "${commsChannelLabel(cb.latest.channel)} · ${humanizeDate(commsLocalDay(cb.latest.timestamp))} · ${cb.latest.snippet}",
                            style = AuntieTheme.typography.bodyMedium,
                            color = c.textPrimary,
                        )
                        if (cb.disclosedFallback) {
                            Text(
                                text = "Showing the latest message as it was written. The summary could not be made, so reload to try again.",
                                style = AuntieTheme.typography.labelSmall,
                                color = c.textDim,
                            )
                        }
                    }
                    CommsBoxState.Empty -> {
                        if (!state.commsThreadFailed) {
                            Text(
                                text = "No messages on file yet.",
                                style = AuntieTheme.typography.bodySmall,
                                color = c.textDim,
                            )
                        }
                    }
                }
                if (state.commsThreadFailed) {
                    AuntieBanner(tone = AuntieBannerTone.Warning, icon = Lucide.TriangleAlert, dashed = true) {
                        Text(
                            text = COMMS_THREAD_FAILED,
                            style = AuntieTheme.typography.bodySmall,
                            color = c.textPrimary,
                        )
                    }
                }
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Recipient context: the dossier + kin + 411 panel. Backed by VM.loadProfiles
// and VM.synthesizeProfile.
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun ContextPanel(state: CommunicateUiState, viewModel: CommunicateViewModel) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    DenPanel(
        title = "Recipient context",
        subtitle = "Dossier, household bank and kin Auntie reads before drafting",
        modifier = Modifier.fillMaxWidth(),
    ) {
        // This panel is internal admin context, not customer-facing copy.
        Text(
            text = "Admin only / internal",
            style = AuntieTheme.typography.labelSmall,
            color = c.textDim,
            modifier = Modifier.padding(bottom = dims.space3),
        )
        if (state.profileLoading) {
            Box(modifier = Modifier.fillMaxWidth().height(60.dp), contentAlignment = Alignment.Center) {
                AuntieSpinner(color = c.primary, strokeWidth = 2.dp)
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(dims.space4)) {
                state.dossier?.let { DossierPanel(it) }
                state.householdBank?.let { HouseholdBankPanel(it) }

                if (state.kin.isNotEmpty()) {
                    AuntieFieldLabel(text = "The 411")
                    state.kin.forEach { kin ->
                        KinCard(kin, state.kin411Map[kin.id])
                    }
                }
            }
        }
    }
}

@Composable
private fun DossierPanel(dossier: Dossier) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    var expanded by remember { mutableStateOf(true) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.surfaceGlass)
            .padding(dims.space4),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("THE DOSSIER", style = AuntieTheme.typography.labelSmall, color = c.primary)
            Icon(
                if (expanded) Lucide.ChevronUp else Lucide.ChevronDown,
                contentDescription = null, tint = c.textDim,
            )
        }
        AnimatedVisibility(visible = expanded) {
            Column(
                modifier = Modifier.padding(top = dims.space3),
                verticalArrangement = Arrangement.spacedBy(dims.space3),
            ) {
                ContextField("Summary", summaryLine(dossier.tldr, dossier.rawSummary, 280))
            }
        }
    }
}

/**
 * The household bank (issue #461), the peer of [DossierPanel] and built to the
 * same recipe: same card, same collapsible header, same summary line, same
 * [ContextField] that hides a blank or a "Not yet documented." placeholder.
 *
 * Read-only, exactly as the dossier and the 411 are here. The only thing that
 * writes any of the three is the reconcile pipeline, reachable from this screen
 * through the existing "Refresh intelligence" action, so there is no editor to
 * add and no control that would do nothing.
 */
@Composable
private fun HouseholdBankPanel(bank: HouseholdBank) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    var expanded by remember { mutableStateOf(true) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.surfaceGlass)
            .padding(dims.space4),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("THE HOUSEHOLD BANK", style = AuntieTheme.typography.labelSmall, color = c.primary)
            Icon(
                if (expanded) Lucide.ChevronUp else Lucide.ChevronDown,
                contentDescription = null, tint = c.textDim,
            )
        }
        AnimatedVisibility(visible = expanded) {
            Column(
                modifier = Modifier.padding(top = dims.space3),
                verticalArrangement = Arrangement.spacedBy(dims.space3),
            ) {
                ContextField("Summary", summaryLine(bank.tldr, bank.rawSummary, 280))
                ContextField("Access and entry", bank.accessAndEntry)
                ContextField("The property", bank.propertyNotes)
                ContextField("How the home runs", bank.householdRoutine)
                ContextField("Standing instructions", bank.standingInstructions)
                ContextField("Scheduling", bank.schedulingNotes)
            }
        }
    }
}

@Composable
private fun KinCard(kin: Kin, kin411: Kin411?) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    var expanded by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.surface2)
            .padding(dims.space3),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                AuntieAvatar(
                    imageUrl = kin.photos.firstOrNull()?.url,
                    initials = kin.name.take(2).ifBlank { "?" },
                    size = 44.dp,
                    shape = CircleShape,
                    gradientSeed = kin.id,
                )
                Spacer(Modifier.size(dims.space3))
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(dims.space2)) {
                        Text(kin.name.ifBlank { "(unnamed)" }, style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
                        // #2349: a Kin not in active care says so beside the name.
                        kinCareStatusLabel(kin.status)?.let {
                            AuntieStatusPill(label = it, tone = AuntieStatusTone.Muted, compact = true)
                        }
                    }
                    val meta = listOf(
                        kin.species.takeIf { it.isNotBlank() },
                        kin411?.breed?.takeIf { it.isNotBlank() },
                    ).filterNotNull().joinToString(" · ")
                    if (meta.isNotBlank()) Text(meta, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
            Icon(
                if (expanded) Lucide.ChevronUp else Lucide.ChevronDown,
                contentDescription = null, tint = c.textDim,
            )
        }

        AnimatedVisibility(visible = expanded) {
            Column(
                modifier = Modifier.padding(top = dims.space2),
                verticalArrangement = Arrangement.spacedBy(dims.space3),
            ) {
                kin411?.let { f ->
                    ContextField("411", summaryLine(f.tldr, f.rawSummary, 200))
                }
            }
        }
    }
}

@Composable
private fun ContextField(label: String, value: String) {
    if (value.isBlank() || value == "Not yet documented.") return
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        AuntieFieldLabel(text = label)
        Text(value, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
    }
}

/**
 * "Recent" sends + engagement. Reads recent external sends from the VM (listRecentSends
 * callable) and shows the delivery / open / click counts the SendGrid + Twilio webhooks
 * reported. Honest: only measured events are shown (no fabricated rates); fail-loud on
 * a load error. Counts populate as provider events arrive.
 */
@Composable
private fun SavedDraftsPanel(state: CommunicateUiState, onOpen: (String) -> Unit) {
    val c = AuntieTheme.colors
    DenPanel(
        title = "Saved drafts",
        modifier = Modifier.fillMaxWidth(),
    ) {
        when {
            state.savedDraftsError != null -> AuntieBanner(
                tone = AuntieBannerTone.Warning,
                icon = Lucide.TriangleAlert,
                dashed = true,
            ) {
                Text(
                    text = "Couldn't load saved drafts: ${state.savedDraftsError}",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textPrimary,
                )
            }
            !state.savedDraftsLoaded -> Text(
                text = "Loading saved drafts…",
                style = AuntieTheme.typography.bodyMedium,
                color = c.textDim,
            )
            state.savedDrafts.isEmpty() -> Text(
                text = "No saved drafts.",
                style = AuntieTheme.typography.bodyMedium,
                color = c.textDim,
            )
            else -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                state.savedDrafts.forEach { d ->
                    AuntieEntityRow(
                        title = communicateMessageTypeLabel(d.communicationType.trim().lowercase()),
                        subtitle = savedDraftRowLine(d),
                        selected = d.id == state.draftId,
                        onClick = { onOpen(d.id) },
                        modifier = Modifier.testTag("saved-draft-${d.id}"),
                    )
                }
                if (state.savedDraftsCapped) {
                    Text(
                        text = "Read from the newest ${com.tribetails.auntieos.data.repository.GENERATED_DRAFTS_LIST_MAX} drafts; older ones are not listed.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                }
            }
        }
    }
}

/**
 * #1999: a Saved drafts row's line: where it stands, the household and the
 * copy's first line. Pure; tested.
 */
internal fun savedDraftRowLine(d: com.tribetails.auntieos.data.model.Draft, nowMs: Long = System.currentTimeMillis()): String {
    val standing = when {
        d.isHeldPush -> "Held"
        d.isUnansweredPush -> "No answer yet"
        d.listPlace(nowMs) == com.tribetails.auntieos.data.model.DraftListPlace.Sending -> "Sending"
        else -> "Draft"
    }
    val firstLine = d.generatedCopy.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }
        ?.let { if (it.length > 90) it.take(89).trimEnd() + "…" else it }
        ?: "No copy yet"
    return listOfNotNull(standing, d.kinfolkName?.trim()?.ifBlank { null }, firstLine).joinToString(" · ")
}

@Composable
private fun RecentPanel(state: CommunicateUiState) {
    val c = AuntieTheme.colors
    DenPanel(
        title = "Recent",
        modifier = Modifier.fillMaxWidth(),
    ) {
        when {
            state.recentSendsLoading -> Text(
                text = "Loading recent sends…",
                style = AuntieTheme.typography.bodyMedium,
                color = c.textDim,
            )
            state.recentSendsError != null -> AuntieBanner(
                tone = AuntieBannerTone.Warning,
                icon = Lucide.TriangleAlert,
                dashed = true,
            ) {
                Text(
                    text = "Couldn't load recent sends: ${state.recentSendsError}",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textPrimary,
                )
            }
            state.recentSends.isEmpty() -> Text(
                text = "Nothing sent yet. Emails, texts, broadcasts and Inbox replies show here, newest first.",
                style = AuntieTheme.typography.bodyMedium,
                color = c.textDim,
            )
            else -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                state.recentSends.forEach { snd ->
                    // The mock's `.br`: a 9dp dot in the channel's tone leads
                    // the row. Teal for email (the mock's default), orange for
                    // a text, purple for push, dim for anything else.
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(11.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(9.dp)
                                .clip(CircleShape)
                                .background(recentSendDot(snd.channel, c)),
                        )
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = "${channelLabel(snd.channel)} · ${snd.recipientRedacted}",
                                style = AuntieTheme.typography.titleMedium,
                                color = c.textPrimary,
                            )
                            snd.subject?.takeIf { it.isNotBlank() }?.let { subj ->
                                Text(subj, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            }
                            // #1610: an Inbox reply shows what was written.
                            snd.preview?.takeIf { snd.kind == "reply" }?.let { p ->
                                Text(p, style = AuntieTheme.typography.bodySmall, color = c.textDim, maxLines = 2)
                            }
                            Text(
                                text = if (snd.kind == "broadcast") broadcastSummaryLine(snd) else engagementSummary(snd.channel, snd.counts),
                                style = AuntieTheme.typography.bodySmall,
                                color = c.textDim,
                            )
                        }
                    }
                }
            }
        }
    }
}

/** The Recent row's dot colour per channel; mirrors `.communicate__row-dot` on web. */
private fun recentSendDot(channel: String, c: AuntieColors): Color =
    when (channel.trim().lowercase()) {
        "email" -> c.accent
        "sms" -> c.primary
        "push" -> c.tertiary
        "broadcast", "message" -> c.secondary
        else -> c.textFaint
    }

// ─────────────────────────────────────────────────────────────────────────────
// Formatting helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * "MMM d" label from an ISO timestamp or date string, "MMM d, yyyy" when it is
 * not [currentYear] (#1599); falls back to the raw string.
 */
internal fun humanizeDate(date: String, currentYear: Int = java.time.LocalDate.now().year): String {
    val iso = isoDatePrefixOrNull(date) ?: return date.trim()
    return runCatching {
        val d = java.time.LocalDate.parse(iso)
        val month = d.month.name.lowercase().replaceFirstChar { it.uppercase() }.take(3)
        // #2914: always with the year; [currentYear] no longer changes it.
        "$month ${d.dayOfMonth}, ${d.year}"
    }.getOrDefault(date.trim())
}
