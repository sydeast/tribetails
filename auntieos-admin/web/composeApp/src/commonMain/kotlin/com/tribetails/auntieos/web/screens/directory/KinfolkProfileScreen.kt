package com.tribetails.auntieos.web.screens.directory

import kotlin.time.Instant
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import com.tribetails.auntieos.web.ui.AdminTime
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.AlarmClock
import com.composables.icons.lucide.Calendar
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.FileText
import com.composables.icons.lucide.HousePlus
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.MessageCircle
import com.composables.icons.lucide.NotebookPen
import com.composables.icons.lucide.PawPrint
import com.composables.icons.lucide.Phone
import com.composables.icons.lucide.PhoneCall
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Receipt
import com.composables.icons.lucide.ShieldAlert
import com.composables.icons.lucide.TriangleAlert
import com.composables.icons.lucide.Users
import com.composables.icons.lucide.Wallet
import com.tribetails.auntieos.web.data.CreditHistoryLoad
import com.tribetails.auntieos.web.data.GiveCreditEntry
import com.tribetails.auntieos.web.data.GiveCreditSubmissionKeys
import com.tribetails.auntieos.web.data.loadAccountCreditHistory
import com.tribetails.auntieos.web.data.submitGiveCredit
import com.tribetails.auntieos.web.data.UnappliedDecision
import com.tribetails.auntieos.web.data.UnappliedDecisionSubmissionKeys
import com.tribetails.auntieos.web.data.UnappliedPaymentDto
import com.tribetails.auntieos.web.data.UnappliedPaymentsLoad
import com.tribetails.auntieos.web.data.loadUnappliedPayments
import com.tribetails.auntieos.web.data.submitUnappliedDecision
import com.tribetails.auntieos.web.data.ContactOverride
import com.tribetails.auntieos.web.data.Dossier
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.HouseholdData
import com.tribetails.auntieos.web.data.Invoice
import com.tribetails.auntieos.web.data.Kin
import com.tribetails.auntieos.web.data.KinCareReport
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.NO_EMERGENCY_CONTACT
import com.tribetails.auntieos.web.data.emergencyContactsOf
import com.tribetails.auntieos.web.data.EMERGENCY_CONTACTS_MAX
import com.tribetails.auntieos.web.data.EMERGENCY_CONTACTS_OVER_LIMIT
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieAvatar
import com.tribetails.auntieos.web.ui.components.initialWords
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.LoadErrorBanner
import com.tribetails.auntieos.web.ui.components.NotFoundNotice
import com.tribetails.auntieos.web.ui.components.rememberReloadableRead
import com.tribetails.auntieos.web.ui.components.settlesRetry
import com.tribetails.auntieos.web.ui.components.AuntieChip
import com.tribetails.auntieos.web.ui.components.AuntieChipTone
import com.tribetails.auntieos.web.ui.components.AuntieEntityRow
import com.tribetails.auntieos.web.platform.launchSms
import com.tribetails.auntieos.web.platform.launchTel
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.AuntieDialog
import com.tribetails.auntieos.web.ui.components.StatusToast
import com.tribetails.auntieos.web.ui.components.ToastKind
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import com.tribetails.auntieos.web.ui.components.AuntieIconButton
import com.tribetails.auntieos.web.ui.components.AuntieIconTile
import com.tribetails.auntieos.web.ui.components.AuntieKeyValueRow
import com.tribetails.auntieos.web.ui.components.AuntieNoteCallout
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ProfileTagsSection
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.TagScope
import com.tribetails.auntieos.web.ui.components.SectionHeader
import com.tribetails.auntieos.web.ui.components.ShimmerCard
import com.tribetails.auntieos.web.util.householdLabel
import com.tribetails.auntieos.web.util.nowIso
import com.tribetails.auntieos.web.screens.invoices.formatMoney
import com.tribetails.auntieos.web.screens.LocalServiceCatalog
import com.tribetails.auntieos.web.data.CloudFormSchemaRepository
import com.tribetails.auntieos.web.data.FormSchema
import com.tribetails.auntieos.web.data.appliesToSchemaIds
import androidx.compose.runtime.LaunchedEffect
import com.tribetails.auntieos.web.ui.components.DynamicFormFieldsReadOnly
import com.tribetails.auntieos.web.ui.components.hasDynamicFieldValues
import com.tribetails.auntieos.web.screens.communicate.SYNTHESIZE_SUCCESS
import com.tribetails.auntieos.web.screens.communicate.kinCareStatusLabel
import com.tribetails.auntieos.web.screens.communicate.kinCountLabel
import com.tribetails.auntieos.web.util.businessTimeZone
import com.tribetails.auntieos.web.screens.schedule.businessDateTimeOf

@Composable
fun KinfolkProfileScreen(
    kinfolkId: String,
    onBack: () -> Unit,
    onEdit: () -> Unit,
    onAddKin: () -> Unit,
    // B4: tapping a Kin card opens its read-only VIEW (not the edit form).
    onViewKin: (kinId: String) -> Unit,
    onOpenHousehold: () -> Unit = {},
    onOpenTale: (sessionId: String) -> Unit = {},
    // #1003: set when the screen was opened from an `invoice.payment.unapplied`
    // notice ("" when the notice named no payment). The "Payments needing a
    // decision" list shows, and that payment's Decide dialog opens once if it
    // is still waiting.
    decidePaymentId: String? = null,
) {
    val client = remember { FirestoreClient() }
    // #2274: the household tag vocabulary for the hero's tag chips.
    val householdSettings by remember { client.businessSettingsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val reload = rememberReloadableRead()
    val state    by remember(reload.generation) { client.kinfolkStream().settlesRetry(reload) }.collectAsState(initial = FirestoreResult.Loading)
    val dossier  by remember(kinfolkId) { client.dossierStream(kinfolkId) }.collectAsState(initial = FirestoreResult.Loading)
    val kinList  by remember(kinfolkId) { client.kinStream(kinfolkId) }.collectAsState(initial = FirestoreResult.Loading)
    // Profile feed sources: filtered by kinfolkId via the pure helpers below.
    val invoicesState by remember { client.invoicesStream() }.collectAsState(initial = FirestoreResult.Loading)
    val sessionsState by remember { client.sessionsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val reportsState  by remember { client.reportsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val now = remember { nowIso() }

    val kinfolk = remember(state, kinfolkId) {
        (state as? FirestoreResult.Data)?.value?.firstOrNull { it._id == kinfolkId }
    }

    // Custom KINFOLK form_schemas, loaded read-only so the saved dynamic-field VALUES show on
    // the profile (not only the edit screen). Only fields that have a value render (below).
    val schemaRepo = remember { CloudFormSchemaRepository() }
    var kinfolkSchemas by remember { mutableStateOf<List<FormSchema>>(emptyList()) }
    var schemaError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        when (val list = schemaRepo.listSchemas()) {
            is WriteResult.Ok -> {
                val loaded = mutableListOf<FormSchema>()
                for (id in appliesToSchemaIds(list.value, "KINFOLK")) {
                    when (val s = schemaRepo.getSchema(id)) {
                        is WriteResult.Ok  -> loaded.add(s.value)
                        is WriteResult.Err -> schemaError = s.message
                    }
                }
                kinfolkSchemas = loaded
            }
            is WriteResult.Err -> schemaError = list.message
        }
    }

    // #14: invite this kinfolk to the kinfolk portal (mints a PRIMARY claim email
    // via the inviteKinfolkToPortal callable). Fail-loud toast on every outcome.
    val scope = rememberReportingScope()
    var inviteBusy by remember { mutableStateOf(false) }
    // #1602: the ask before the invite goes out.
    var confirmPortalInvite by remember { mutableStateOf(false) }
    // #1888: null until read, and after a failed read (the server still refuses a repeat).
    var portalPrimaryActive by remember(kinfolkId) { mutableStateOf<Boolean?>(null) }
    var portalPrimaryReading by remember(kinfolkId) { mutableStateOf(true) }
    LaunchedEffect(kinfolkId) {
        portalPrimaryActive = (client.householdHasActivePrimary(kinfolkId) as? WriteResult.Ok)?.value
        portalPrimaryReading = false
    }
    // #1271: true while a household tag write is unanswered. Holds the header's
    // Back so the screen is not left with the write in flight.
    var tagsSaving by remember { mutableStateOf(false) }
    // #2669: the household's tags as last saved here, for each tag line's added/removed.
    var lastSavedTags by remember(kinfolkId) { mutableStateOf<List<String>?>(null) }
    var inviteToast by remember { mutableStateOf<Pair<String, ToastKind>?>(null) }
    fun sendPortalInvite() {
        val k = kinfolk ?: return
        if (inviteBusy) return
        inviteBusy = true
        scope.launch {
            inviteToast = when (val r = client.inviteKinfolkToPortal(kinfolkId)) {
                is WriteResult.Ok -> when (r.value.status) {
                    "sent" -> "Portal invite emailed to ${k.email}" to ToastKind.Success
                    "already_active" -> {
                        portalPrimaryActive = true
                        "${k.displayName} already has portal access" to ToastKind.Info
                    }
                    "no_email" -> "No email on file for ${k.displayName}" to ToastKind.Error
                    else -> "Invite: ${r.value.status}" to ToastKind.Info
                }
                is WriteResult.Err -> "Invite failed: ${r.message}" to ToastKind.Error
            }
            inviteBusy = false
        }
    }

    // Refresh intelligence: re-runs reconcile synthesis for this whole household via the
    // admin synthesize_kinfolk_profile callable, then the live dossier/411 streams re-emit.
    // In-flight guarded; fail-loud toast on every outcome.
    var refreshBusy by remember { mutableStateOf(false) }
    var refreshToast by remember { mutableStateOf<Pair<String, ToastKind>?>(null) }
    fun doRefresh() {
        if (refreshBusy) return
        refreshBusy = true
        scope.launch {
            refreshToast = when (val r = client.synthesizeProfile(kinfolkId)) {
                is WriteResult.Ok  -> SYNTHESIZE_SUCCESS to ToastKind.Success
                is WriteResult.Err -> "Refresh failed: ${r.message}" to ToastKind.Error
            }
            refreshBusy = false
        }
    }

    // Q6: account credit. The history read, the Give credit dialog, and one key
    // per submission so a retry of the same credit cannot give it twice.
    var creditGeneration by remember { mutableStateOf(0) }
    var creditLoad by remember(kinfolkId) { mutableStateOf<CreditHistoryLoad?>(null) }
    LaunchedEffect(kinfolkId, creditGeneration) {
        creditLoad = loadAccountCreditHistory(client, kinfolkId)
    }
    val creditKeys = remember(kinfolkId) { GiveCreditSubmissionKeys() }
    var showGiveCredit by remember { mutableStateOf(false) }
    var givingCredit by remember { mutableStateOf(false) }
    var giveCreditError by remember { mutableStateOf<String?>(null) }
    var creditToast by remember { mutableStateOf<Pair<String, ToastKind>?>(null) }
    fun giveCredit(entry: GiveCreditEntry) {
        if (givingCredit) return
        givingCredit = true
        giveCreditError = null
        scope.launch {
            when (val r = submitGiveCredit(client, entry, creditKeys)) {
                is WriteResult.Ok -> {
                    showGiveCredit = false
                    creditToast = giveCreditSuccessText(r.value.newAccountBalanceCents) to ToastKind.Success
                    creditGeneration += 1
                }
                // The key is kept (submitGiveCredit), so pressing again retries this credit.
                is WriteResult.Err -> giveCreditError = giveCreditRefusalText(r.message)
            }
            givingCredit = false
        }
    }

    // #1003: card payments waiting on a decision, and the Decide dialog. The
    // dialog builds its request from its own fields; nothing stored is rebuilt.
    var unappliedGeneration by remember { mutableStateOf(0) }
    var unappliedLoad by remember(kinfolkId) { mutableStateOf<UnappliedPaymentsLoad?>(null) }
    LaunchedEffect(kinfolkId, unappliedGeneration) {
        unappliedLoad = loadUnappliedPayments(client, kinfolkId)
    }
    val decisionKeys = remember(kinfolkId) { UnappliedDecisionSubmissionKeys() }
    var deciding by remember(kinfolkId) { mutableStateOf<UnappliedPaymentDto?>(null) }
    var decisionSaving by remember { mutableStateOf(false) }
    var decisionError by remember { mutableStateOf<String?>(null) }
    var decisionNote by remember(kinfolkId) { mutableStateOf<String?>(null) }
    var noticeConsumed by remember(kinfolkId, decidePaymentId) { mutableStateOf(false) }
    LaunchedEffect(unappliedLoad, decidePaymentId) {
        if (noticeConsumed || decidePaymentId.isNullOrBlank()) return@LaunchedEffect
        if (unappliedLoad !is UnappliedPaymentsLoad.Loaded) return@LaunchedEffect
        noticeConsumed = true
        paymentToOpenFromNotice(unappliedLoad, decidePaymentId)?.let {
            decisionError = null
            deciding = it
        }
    }
    fun saveDecision(decision: UnappliedDecision) {
        if (decisionSaving) return
        decisionSaving = true
        decisionError = null
        scope.launch {
            when (val r = submitUnappliedDecision(client, decision, decisionKeys)) {
                is WriteResult.Ok -> {
                    deciding = null
                    decisionNote = decisionResultText(r.value)
                    unappliedGeneration += 1
                    creditGeneration += 1
                }
                // The key is kept, so pressing Save decision again retries this decision.
                is WriteResult.Err -> decisionError = r.message
            }
            decisionSaving = false
        }
    }

    ScreenScaffold {
        inviteToast?.let { (msg, kind) ->
            StatusToast(visible = true, message = msg, kind = kind, onDismiss = { inviteToast = null })
        }
        refreshToast?.let { (msg, kind) ->
            StatusToast(visible = true, message = msg, kind = kind, onDismiss = { refreshToast = null })
        }
        creditToast?.let { (msg, kind) ->
            StatusToast(visible = true, message = msg, kind = kind, onDismiss = { creditToast = null })
        }
        GiveCreditDialog(
            visible = showGiveCredit,
            kinfolkId = kinfolkId,
            balanceCents = (creditLoad as? CreditHistoryLoad.Loaded)?.history?.accountBalanceCents ?: 0L,
            submitting = givingCredit,
            error = giveCreditError,
            onDismiss = {
                // Not while the call is in flight: its answer has to land somewhere.
                if (!givingCredit) {
                    showGiveCredit = false
                    giveCreditError = null
                }
            },
            onInvalid = { giveCreditError = it },
            onClearError = { giveCreditError = null },
            onSubmit = { entry -> giveCredit(entry) },
        )
        DecideUnappliedPaymentDialog(
            payment = deciding,
            openInvoices = (unappliedLoad as? UnappliedPaymentsLoad.Loaded)?.list?.openInvoices.orEmpty(),
            saving = decisionSaving,
            error = decisionError,
            onDismiss = {
                if (decideDialogCanDismiss(decisionSaving)) {
                    deciding = null
                    decisionError = null
                }
            },
            onSubmit = { decision -> saveDecision(decision) },
        )
        if (kinfolk == null) {
            val loadError = (state as? FirestoreResult.Error)?.message
            SectionHeader(
                title    = if (loadError != null) "Kinfolk" else "Loading…",
                subtitle = if (loadError != null) "" else "Loading the profile",
                icon     = Lucide.Users,
                onBack   = onBack,
                breadcrumbs = listOf("Directory", "Kinfolk"),
            )
            // #867: a failed read shows its error, not a shimmer that never ends.
            if (loadError != null) {
                LoadErrorBanner("Couldn't load this household", loadError, onRetry = reload::retry, retrying = reload.retrying)
                return@ScreenScaffold
            }
            // #898: the read answered and this id is not in it (deleted, or a
            // stale link), distinct from still-loading, which used to shimmer forever.
            if (state is FirestoreResult.Data) {
                NotFoundNotice("This household couldn't be found. It may have been removed.", onBack = onBack)
                return@ScreenScaffold
            }
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                repeat(4) { ShimmerCard(height = 72.dp) }
            }
            return@ScreenScaffold
        }

        SectionHeader(
            title    = kinfolk.displayName,
            subtitle = subtitle(kinfolk),
            icon     = Lucide.Users,
            onBack   = onBack,
            // #1271: held while a tag write is unanswered; the Tags panel says "Saving…".
            backEnabled = !tagsSaving,
            breadcrumbs = listOf("Directory", "Kinfolk"),
        )

        // ---- Hero: avatar, identity, tenure + status tags, quick actions ----
        ProfileHero(
            kinfolk  = kinfolk,
            onEdit   = onEdit,
            onAddKin = onAddKin,
            onOpenHousehold = onOpenHousehold,
            householdTags = (householdSettings as? FirestoreResult.Data)?.value?.householdTags,
        )
        Spacer(Modifier.height(18.dp))

        // #1957: an archived household says so, with the reason typed.
        if (isKinArchivedStatus(kinfolk.status)) {
            AuntieBanner(
                tone  = AuntieBannerTone.Warning,
                title = kinfolkArchivedTitle(kinfolk.archivedAt),
            ) {
                Text(kinfolkArchivedReasonLine(kinfolk.archivedReason), style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
            }
            Spacer(Modifier.height(18.dp))
        }
        // ---- Active contact override banner (Phase 4 read-side) ----
        kinfolk.contactOverride?.let { override ->
            if (override.channel.isNotBlank()) {
                ContactOverrideBanner(override)
                Spacer(Modifier.height(18.dp))
            }
        }

        // #14: two columns on wide screens so the panels stop spanning full width with
        // empty space (operator: "boring, too many gaps"). One column on narrow.
        val leftCol: @Composable () -> Unit = {
            // ---- Tags (household) ----
            // The names live on this kinfolk doc as a flat `tags` list; the color and
            // emoji come from the `householdTags` vocabulary in business_settings,
            // resolved at render time. Saving goes through updateKinfolkTags, which
            // always sends the whole tag list as a tags-only merge (#1271), so no
            // other field on the doc is touched.
            ProfileTagsSection(
                scope = TagScope.HOUSEHOLD,
                initialTags = kinfolk.tags,
                client = client,
                onSaveTags = { next ->
                    val before = lastSavedTags ?: kinfolk.tags
                    client.updateKinfolkTags(kinfolk, next).also { r ->
                        // #2669: a tag change that went through leaves its line, as
                        // a Kin's does (#2018). Sent while Back is held for the
                        // save; its result is never read, so it cannot fail the save.
                        if (r is WriteResult.Ok) {
                            lastSavedTags = next
                            runCatching {
                                client.logActivity(
                                    kinfolkTagActivityEntry(
                                        "UPDATE_KINFOLK_TAGS", kinfolk._id, kinfolk.displayName,
                                        tagsBefore = before, tagsAfter = next,
                                    ),
                                )
                            }
                        }
                    }
                },
                onSavingChange = { tagsSaving = it },
            )
            Spacer(Modifier.height(18.dp))
            // ---- Identity & contact ----
            Panel(
                title = "Contact",
                icon = Lucide.Phone,
                tone = AuntieStatusTone.Teal,
                trailing = {
                    // #1957: an archived household keeps the invite in place, off, with the reason.
                    archivedActionReason(kinfolk.status)?.let { reason ->
                        Text(reason, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                    }
                    // #1602: asks first and names the address, never one click.
                    GhostButton(
                        label = portalInviteLabel(inviteBusy, portalPrimaryReading, portalPrimaryActive),
                        // #2901: one width for all four of its labels, so the archived
                        // reason beside it does not move when the check ends.
                        modifier = Modifier.widthIn(min = PORTAL_INVITE_BUTTON_MIN_WIDTH_DP.dp),
                        enabled = !inviteBusy && !portalPrimaryReading && portalPrimaryActive != true &&
                            kinfolk.email.isNotBlank() && !isKinArchivedStatus(kinfolk.status),
                        onClick = { confirmPortalInvite = true },
                    )
                    AuntieDialog(
                        visible = confirmPortalInvite,
                        title = "Invite to portal",
                        onDismiss = { confirmPortalInvite = false },
                        maxWidth = 440.dp,
                        footer = {
                            GhostButton(label = "Cancel", onClick = { confirmPortalInvite = false })
                            PrimaryButton(
                                label = "Send invite",
                                onClick = {
                                    confirmPortalInvite = false
                                    sendPortalInvite()
                                },
                            )
                        },
                    ) {
                        Text(
                            portalInviteConfirmText(kinfolk.displayName, kinfolk.email),
                            style = AuntieTheme.typography.bodyMedium,
                            color = AuntieTheme.colors.textPrimary,
                        )
                    }
                },
            ) {
                FactRow(label = "Phone",           value = formatPhone(kinfolk.phoneNumber), mono = true)
                FactRow(label = "Secondary phone", value = formatPhone(kinfolk.secondaryPhone), mono = true)
                FactRow(label = "Email",           value = kinfolk.email)
                FactRow(label = "Secondary email", value = kinfolk.secondaryEmail, last = true)
                // K2: "Preferred contact method" removed from the profile per operator —
                // unusable now that kinfolk set their own notification prefs. Model field kept.
            }
            Spacer(Modifier.height(18.dp))
            // ---- Home & access ----
            Panel(title = "Home & access", icon = Lucide.MapPin, tone = AuntieStatusTone.Teal) {
                FactRow(label = "Service address", value = kinfolk.serviceAddress)
                FactRow(label = "Gate code",       value = kinfolk.gateCode, mono = true)
                FactRow(label = "Parking",         value = kinfolk.parkingInstructions)
                FactRow(label = "Wi-Fi",           value = wifiSummary(kinfolk))
                FactRow(label = "Entry notes",     value = kinfolk.entryNotes, last = true)
            }
            // ---- Emergency ----
            // #829: always rendered. A household with none shows the flag rather
            // than hiding the panel, so the gap is visible.
            Spacer(Modifier.height(18.dp))
            Panel(title = "Emergency Contacts", icon = Lucide.ShieldAlert, tone = AuntieStatusTone.Orange) {
                val emergencyContacts = emergencyContactsOf(kinfolk)
                if (emergencyContacts.isEmpty()) {
                    AuntieStatusPill(label = NO_EMERGENCY_CONTACT, tone = AuntieStatusTone.Orange)
                } else {
                    // 2026-09-27 Q2: one per household. Two on file from the
                    // earlier rule both show, under the notice, until one is
                    // removed on Edit.
                    if (emergencyContacts.size > EMERGENCY_CONTACTS_MAX) {
                        Text(EMERGENCY_CONTACTS_OVER_LIMIT, style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.warning)
                        Spacer(Modifier.height(6.dp))
                    }
                    emergencyContacts.forEachIndexed { i, ec ->
                        FactRow(label = "Name",         value = ec.name)
                        FactRow(label = "Phone",        value = formatPhone(ec.phone), mono = true)
                        FactRow(label = "Relationship", value = ec.relationship.orEmpty(), last = i == emergencyContacts.lastIndex)
                    }
                }
            }
            // ---- Secondary kinfolk (2026-09-27, Q3 and Q4) ----
            // People in the household with no portal account yet. Added here
            // with no invite; only the household's primary can invite one.
            Spacer(Modifier.height(18.dp))
            Panel(title = "Secondary kinfolk", icon = Lucide.Users, tone = AuntieStatusTone.Teal) {
                SecondaryKinfolkSection(client = client, kinfolkId = kinfolkId, householdName = kinfolk.displayName)
            }
            // ---- Vet Clinic (household-level) ----
            if (kinfolk.vetClinicName.isNotBlank() ||
                kinfolk.vetClinicPhone.isNotBlank() ||
                kinfolk.vetClinicAddress.isNotBlank()) {
                Spacer(Modifier.height(18.dp))
                Panel(title = "Vet Clinic", icon = Lucide.HousePlus, tone = AuntieStatusTone.Teal) {
                    FactRow(label = "Clinic",  value = kinfolk.vetClinicName)
                    FactRow(label = "Phone",   value = formatPhone(kinfolk.vetClinicPhone), mono = true)
                    FactRow(label = "Address", value = kinfolk.vetClinicAddress, last = true)
                }
            }
            // ---- Notes ----
            if (kinfolk.internalNotes.isNotBlank() || kinfolk.referralSource.isNotBlank()) {
                Spacer(Modifier.height(18.dp))
                Panel(title = "Notes", icon = Lucide.NotebookPen, tone = AuntieStatusTone.Muted) {
                    FactRow(label = "Internal notes", value = kinfolk.internalNotes)
                    FactRow(label = "Referral",       value = kinfolk.referralSource, last = true)
                }
            }
            // ---- Custom fields (admin-authored KINFOLK form_schemas) ----
            if (hasDynamicFieldValues(kinfolkSchemas, kinfolk.formValues)) {
                Spacer(Modifier.height(18.dp))
                Panel(title = "Additional info", icon = Lucide.FileText, tone = AuntieStatusTone.Muted) {
                    DynamicFormFieldsReadOnly(kinfolkSchemas, kinfolk.formValues) { label, value ->
                        FactRow(label = label, value = value)
                    }
                }
            } else if (schemaError != null && kinfolk.formValues.isNotEmpty()) {
                // Fail loud: saved custom values exist but their labels could not be loaded.
                Spacer(Modifier.height(18.dp))
                Panel(title = "Additional info", icon = Lucide.FileText, tone = AuntieStatusTone.Orange) {
                    Text(
                        "Couldn't load the custom field labels. $schemaError",
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.error,
                    )
                }
            }
            Spacer(Modifier.height(18.dp))
            // ---- Kin list ----
            Panel(
                title = "Kin",
                icon = Lucide.PawPrint,
                tone = AuntieStatusTone.Teal,
                count = (kinList as? FirestoreResult.Data)?.value
                    ?.map { it.status }
                    ?.filter { kinCareStatusLabel(it) != "Archived" }
                    ?.let { kinCountLabel(it) },
                trailing = {
                    PrimaryButton(
                        label = "Add Kin",
                        onClick = onAddKin,
                        leading = {
                            AuntieIconTile(
                                icon = Lucide.Plus,
                                tone = AuntieStatusTone.Orange,
                                size = 18.dp,
                            )
                        },
                    )
                },
            ) {
                when (val ks = kinList) {
                    FirestoreResult.Loading ->
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            repeat(2) { ShimmerCard(height = 72.dp) }
                        }
                    is FirestoreResult.Error -> EmptyKin("Couldn't load kin: ${ks.message}")
                    is FirestoreResult.Data  -> {
                        val active = ks.value.filter { kinCareStatusLabel(it.status) != "Archived" }
                        if (active.isEmpty()) {
                            EmptyKin("No kin on file yet for ${kinfolk.firstName.ifBlank { "this household" }}.")
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                active.forEachIndexed { idx, kin ->
                                    KinRow(
                                        kin = kin,
                                        showDivider = idx < active.lastIndex,
                                        onClick = { onViewKin(kin._id) },
                                    )
                                }
                            }
                        }
                    }
                }
            }
            // ---- Internal notes (Auntie's admin-only notes) ----
            if (kinfolk.internalNotes.isNotBlank()) {
                Spacer(Modifier.height(18.dp))
                Panel(title = "Auntie's notes", icon = Lucide.NotebookPen, tone = AuntieStatusTone.Purple, count = "admin only") {
                    AuntieNoteCallout(text = kinfolk.internalNotes)
                }
            }
        }

        // Recent KinTales / Upcoming visits / Invoices for this kinfolk: real joins over
        // reportsStream / sessionsStream / invoicesStream (filtered by kinfolkId via
        // KinfolkProfileFeeds.kt). Fail-loud per result state; no fabricated rows.
        val rightCol: @Composable () -> Unit = {
            // ---- Dossier (reconcile-managed narrative) ----
            Panel(
                title = "Dossier",
                icon = Lucide.NotebookPen,
                tone = AuntieStatusTone.Purple,
                trailing = {
                    GhostButton(
                        label = if (refreshBusy) "Refreshing…" else "Refresh intelligence",
                        enabled = !refreshBusy,
                        onClick = { doRefresh() },
                    )
                },
            ) {
                Text(
                    "Rebuilds this household's dossier and every Kin's 411 from recent messages, calls, and notes.",
                    style = AuntieTheme.typography.labelSmall,
                    color = AuntieTheme.colors.textDim,
                )
                DossierBody(dossier)
            }

            // K3: the household-notes migration box (incl. the "Clear from dossier"
            // action) moved to the kin EDIT screen per operator. Removed from the profile.

            Spacer(Modifier.height(18.dp))
            Panel(title = "Recent KinTales", icon = Lucide.FileText, tone = AuntieStatusTone.Orange) {
                FeedState(reportsState) { all ->
                    val tales = recentTalesFor(all, kinfolkId)
                    if (tales.isEmpty()) {
                        EmptyKin("No KinTales sent to this kinfolk yet.")
                    } else {
                        tales.forEachIndexed { i, r ->
                            AuntieKeyValueRow(
                                label = r.title.ifBlank { if (r.serviceType.isBlank()) "KinTale" else LocalServiceCatalog.current.nameOf(r.serviceType) },
                                value = (r.sentAt.ifBlank { r.visitDate }).let { com.tribetails.auntieos.web.ui.AdminTime.stampDay(it) ?: it }.ifBlank { null },
                                // K1: open the tale. sessionId routes to KinTaleReportScreen.
                                onValueClick = r.sessionId.takeIf { it.isNotBlank() }?.let { sid -> { onOpenTale(sid) } },
                                showDivider = i != tales.lastIndex,
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
            Panel(title = "Upcoming visits", icon = Lucide.Calendar, tone = AuntieStatusTone.Teal) {
                FeedState(sessionsState) { all ->
                    val ups = upcomingVisitsFor(all, kinfolkId, now)
                    if (ups.isEmpty()) {
                        EmptyKin("No upcoming visits scheduled.")
                    } else {
                        ups.forEachIndexed { i, s ->
                            AuntieKeyValueRow(
                                label = LocalServiceCatalog.current.nameOf(s.serviceType),
                                value = businessDateTimeOf(s.startTime.trim(), businessTimeZone())
                                    ?.let { AdminTime.dateTime(it) }
                                    ?: (AdminTime.dateTimeOfWallClock(s.startTime) ?: s.startTime.trim()).ifBlank { null },
                                showDivider = i != ups.lastIndex,
                            )
                        }
                    }
                }
            }
            // ---- Account credit (Q6). Hidden when the server refuses this account. ----
            val credit = creditLoad
            if (credit !is CreditHistoryLoad.Hidden) {
                Spacer(Modifier.height(18.dp))
                Panel(
                    title = "Account credit",
                    icon = Lucide.Wallet,
                    tone = AuntieStatusTone.Purple,
                    trailing = {
                        if (credit is CreditHistoryLoad.Loaded) {
                            // #1957: off on an archived household, with the reason beside it.
                            archivedActionReason(kinfolk.status)?.let { reason ->
                                Text(reason, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                            }
                            GhostButton(
                                label = "Give credit",
                                enabled = !givingCredit && !isKinArchivedStatus(kinfolk.status),
                                onClick = {
                                    giveCreditError = null
                                    showGiveCredit = true
                                },
                            )
                        }
                    },
                ) {
                    if (credit == null) AccountCreditLoading()
                    else AccountCreditBody(credit, onRetry = { creditGeneration += 1 })
                    // #1003: payments needing a decision, inside the same panel.
                    UnappliedPaymentsSection(
                        load = unappliedLoad,
                        openedFromNotice = decidePaymentId != null,
                        resultNote = decisionNote,
                        enabled = !decisionSaving,
                        onRetry = { unappliedGeneration += 1 },
                        onDecide = { p ->
                            decisionError = null
                            decisionNote = null
                            deciding = p
                        },
                    )
                }
            }
            Spacer(Modifier.height(18.dp))
            Panel(title = "Invoices", icon = Lucide.Receipt, tone = AuntieStatusTone.Orange) {
                FeedState(invoicesState) { all ->
                    val invs = invoicesForKinfolk(all, kinfolkId)
                    if (invs.isEmpty()) {
                        EmptyKin("No invoices for this kinfolk yet.")
                    } else {
                        invs.forEachIndexed { i, inv ->
                            AuntieKeyValueRow(
                                label = inv.invoiceNumber.ifBlank { "Invoice" } +
                                    (if (inv.date.isNotBlank()) " · ${com.tribetails.auntieos.web.ui.AdminTime.stampDay(inv.date) ?: inv.date}" else ""),
                                value = formatMoney(if (inv.amountDue > 0) inv.amountDue else inv.total),
                                valueMono = true,
                                showDivider = i != invs.lastIndex,
                            )
                        }
                    }
                }
            }
        }

        BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
            if (maxWidth >= 900.dp) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    Column(modifier = Modifier.weight(1f)) { leftCol() }
                    Column(modifier = Modifier.weight(1.1f)) { rightCol() }
                }
            } else {
                Column(modifier = Modifier.fillMaxWidth()) {
                    leftCol()
                    Spacer(Modifier.height(18.dp))
                    rightCol()
                }
            }
        }
    }
}

private fun subtitle(k: Kinfolk): String {
    // K2: preferred-contact-method dropped from the subtitle per operator.
    val parts = listOfNotNull(
        k.serviceAddress.takeIf { it.isNotBlank() },
    )
    return parts.joinToString(" · ").ifBlank { "Kinfolk profile" }
}

private fun wifiSummary(k: Kinfolk): String {
    if (k.wifiName.isBlank() && k.wifiPassword.isBlank()) return ""
    val name = k.wifiName.ifBlank { "(unnamed)" }
    val pass = if (k.wifiPassword.isNotBlank()) " · password on file" else ""
    return "$name$pass"
}

/** Initials for the hero avatar, derived from the real name fields. */
private fun initialsFor(k: Kinfolk): String {
    // #1956: by letter, so a name that starts with an emoji never gives half of one.
    val f = initialWords(k.firstName).firstOrNull()?.take(1)
    val l = initialWords(k.lastName).firstOrNull()?.take(1)
    return listOfNotNull(f, l).joinToString("").uppercase().ifBlank { "?" }
}

/** Hero subtitle: "the {lastName}s · {address} · kinfolk since {joinDate}". */
private fun heroWhere(k: Kinfolk): String {
    val household = k.lastName.takeIf { it.isNotBlank() }?.let { householdLabel(it) }
    // #1602: one shape for every household: a sound day is formatted, anything
    // else stored says it needs fixing, blank says nothing.
    val since = when {
        k.joinDate.isBlank() -> null
        else -> profileJoinDateLabel(k.joinDate, localToday())?.let { "kinfolk since $it" } ?: JOIN_DATE_NEEDS_FIXING
    }
    return listOfNotNull(household, k.serviceAddress.takeIf { it.isNotBlank() }, since)
        .joinToString(" · ")
}

@Composable
private fun ProfileHero(
    kinfolk: Kinfolk,
    onEdit: () -> Unit,
    onAddKin: () -> Unit,
    onOpenHousehold: () -> Unit,
    /** #2274: the household tag vocabulary, or null until it is read. */
    householdTags: List<com.tribetails.auntieos.web.data.TagDef>? = null,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(24.dp))
            .background(
                Brush.linearGradient(listOf(c.surface2, c.surfaceGlass)),
            )
            .border(dims.borderHairline, c.border, RoundedCornerShape(24.dp))
            .padding(dims.space6),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(dims.space5),
        ) {
            AuntieAvatar(
                imageUrl = kinfolk.profilePictureUrl.takeIf { it.isNotBlank() },
                initials = initialsFor(kinfolk),
                size = 84.dp,
                shape = RoundedCornerShape(24.dp),
                gradientSeed = kinfolk._id.ifBlank { kinfolk.displayName },
            )

            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(dims.space2),
            ) {
                Text(
                    text = kinfolk.displayName,
                    style = AuntieTheme.typography.displayMedium,
                    color = c.textPrimary,
                )
                val where = heroWhere(kinfolk)
                if (where.isNotBlank()) {
                    Text(where, style = AuntieTheme.typography.bodyMedium, color = c.textDim)
                }
                Row(
                    horizontalArrangement = Arrangement.spacedBy(dims.space2),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val statusTone = when (kinfolk.status.lowercase()) {
                        "active"   -> AuntieChipTone.Teal
                        "archived" -> AuntieChipTone.Neutral
                        else       -> AuntieChipTone.Orange
                    }
                    AuntieChip(
                        label = kinfolk.status.ifBlank { "active" }.replaceFirstChar { it.uppercase() },
                        tone = statusTone,
                        mono = true,
                    )
                    // Tenure chip only for a join date the console can stand
                    // behind (#1602): a readable day from 2025 through today.
                    profileJoinDateLabel(kinfolk.joinDate, localToday())?.let { join ->
                        AuntieChip(
                            label = "since $join",
                            tone = AuntieChipTone.Purple,
                            mono = true,
                        )
                    }
                    // #2274: the same chip the Tags panel draws, resolved against
                    // the household tag vocabulary, so a tag carries its icon and
                    // colour. Until the vocabulary is read, the plain chip.
                    val vocab = householdTags
                    kinfolk.tags.forEach { tag ->
                        if (tag.isNotBlank()) {
                            if (vocab != null) {
                                com.tribetails.auntieos.web.ui.components.TagChip(name = tag, vocab = vocab)
                            } else {
                                AuntieChip(label = tag, tone = AuntieChipTone.Neutral, mono = true)
                            }
                        }
                    }
                }
            }

            // Quick actions. Phone / Text mirror the hero's call + text affordances;
            // Edit + Household stay wired to the existing navigation callbacks.
            // #1957: an archived household keeps Call and Text in place but off,
            // with the reason under the row.
            val archivedReason = archivedActionReason(kinfolk.status)
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(dims.space1)) {
                Row(horizontalArrangement = Arrangement.spacedBy(dims.space2)) {
                    if (kinfolk.phoneNumber.isNotBlank()) {
                        AuntieIconButton(
                            icon = Lucide.PhoneCall,
                            contentDescription = "Call",
                            onClick = { launchTel(kinfolk.phoneNumber) },
                            size = 46.dp,
                            enabled = archivedReason == null,
                        )
                        AuntieIconButton(
                            icon = Lucide.MessageCircle,
                            contentDescription = "Text",
                            onClick = { launchSms(kinfolk.phoneNumber) },
                            size = 46.dp,
                            enabled = archivedReason == null,
                        )
                    }
                    AuntieIconButton(
                        icon = Lucide.HousePlus,
                        contentDescription = "Household",
                        onClick = onOpenHousehold,
                        size = 46.dp,
                    )
                    PrimaryButton(
                        label = "Edit",
                        onClick = onEdit,
                    )
                }
                if (archivedReason != null && kinfolk.phoneNumber.isNotBlank()) {
                    Text(archivedReason, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
                }
            }
        }
    }
}

/**
 * Den panel: a glass card with a tone-tinted icon tile header, optional [count]
 * caption and optional [trailing] action, then caller content. Mirrors the
 * mockup ".panel > h3" treatment.
 */
@Composable
private fun Panel(
    title: String,
    icon: ImageVector,
    tone: AuntieStatusTone,
    count: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Brush.linearGradient(listOf(c.surface2, c.surfaceGlass)))
            .border(dims.borderHairline, c.border, RoundedCornerShape(20.dp))
            .padding(dims.space5),
        verticalArrangement = Arrangement.spacedBy(dims.space4),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(dims.space3),
        ) {
            AuntieIconTile(icon = icon, tone = tone, size = 32.dp)
            Text(title, style = AuntieTheme.typography.titleLarge, color = c.textPrimary)
            if (count != null) {
                Text(count, style = AuntieTheme.typography.mono, color = c.textDim)
            }
            Box(modifier = Modifier.weight(1f))
            trailing?.invoke()
        }
        content()
    }
}

@Composable
private fun FactRow(label: String, value: String, mono: Boolean = false, last: Boolean = false) {
    if (value.isBlank()) return
    AuntieKeyValueRow(
        label = label,
        value = value,
        valueMono = mono,
        showDivider = !last,
    )
}

@Composable
private fun ContactOverrideBanner(override: ContactOverride) {
    val c = AuntieTheme.colors
    AuntieBanner(
        tone = AuntieBannerTone.Warning,
        icon = Lucide.AlarmClock,
        title = "Reach via ${override.channel} for now",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val window = listOfNotNull(
                override.effectiveFrom.takeIf { it.isNotBlank() },
                override.effectiveUntil.takeIf { it.isNotBlank() },
            ).joinToString(" → ")
            if (window.isNotBlank()) {
                Text(window, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            if (override.note.isNotBlank()) {
                Text(override.note, style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
            }
            // K2: the "default channel is <preferred>" line removed — operator wants
            // preferred-contact-method gone everywhere, not just the static row.
        }
    }
}

/**
 * D1: strip inline [[source: <channel> on YYYY-MM-DD]] citations from dossier prose
 * at render time (Firestore data is untouched). The operator finds the dated
 * citations too long; this removes the citation plus its leading space, then tidies
 * any double spaces and space-before-punctuation left behind.
 */
internal fun stripDossierSources(text: String): String =
    text
        .replace(Regex("""\s*\[\[source:[^\]]*]]"""), "")
        .replace(Regex("""[ \t]{2,}"""), " ")
        .replace(Regex("""\s+([.,;:!?])"""), "$1")
        .trim()

@Composable
private fun DossierBody(dossier: FirestoreResult<Dossier?>) {
    val c = AuntieTheme.colors
    when (dossier) {
        FirestoreResult.Loading      -> ShimmerCard(height = 60.dp)
        is FirestoreResult.Error     -> Text(
            "Couldn't load dossier: ${dossier.message}",
            style = AuntieTheme.typography.bodySmall,
            color = c.error,
        )
        is FirestoreResult.Data       -> {
            val d = dossier.value
            if (d == null || d.needsMoreSamples) {
                NeedsMoreSamplesBanner(
                    "Not enough comms history yet to summarize this kinfolk. Send/receive a few more messages.",
                )
            } else if (d.rawSummary.isBlank()) {
                Text(
                    text = "No dossier prose yet. Once the comms reconcile pipeline starts merging messages, the warm narrative builds up here.",
                    style = AuntieTheme.typography.bodyMedium,
                    color = c.textDim,
                )
            } else {
                AuntieNoteCallout(text = stripDossierSources(d.rawSummary), dashed = false, italic = false)
                if (d.lastReconciledAt.isNotBlank()) {
                    Text(
                        "Last enriched ${com.tribetails.auntieos.web.ui.AdminTime.stampDay(d.lastReconciledAt) ?: d.lastReconciledAt}",
                        style = AuntieTheme.typography.labelSmall,
                        color = c.textFaint,
                    )
                }
            }
        }
    }
}

/**
 * Admin-only box for migrating the free-text `dossier.householdNotes` blob into the
 * structured HouseholdData collection. Shows the blob read-only, a list of structured
 * fields still empty (from [missingHouseholdFields]), a jump to the household editor,
 * and a fail-loud "Clear from dossier" action. Caller only renders this when [notes]
 * is non-blank; the box auto-hides after a clear because the dossier stream re-emits "".
 */
@Composable
// K3: internal + nullable onOpenHousehold so the kin EDIT screen can render this
// (the clear-from-dossier action moved there per operator). On the edit screen there
// is no household-data nav, so onOpenHousehold is null and that button is hidden.
internal fun HouseholdNotesMigrationBox(
    notes: String,
    household: HouseholdData?,
    onClear: suspend () -> WriteResult<Unit>,
    scope: CoroutineScope,
    onOpenHousehold: (() -> Unit)? = null,
    // #898: the one-shot household read this box depends on failed silently
    // before this, leaving "Loading household data…" showing forever. Null
    // household with a null error just means the read has not answered yet.
    householdError: String? = null,
    onRetryHousehold: (() -> Unit)? = null,
    retryingHousehold: Boolean = false,
) {
    val c = AuntieTheme.colors
    var clearBusy by remember { mutableStateOf(false) }
    var clearToast by remember { mutableStateOf<Pair<String, ToastKind>?>(null) }

    Panel(title = "Household notes (from dossier)", icon = Lucide.NotebookPen, tone = AuntieStatusTone.Orange) {
        Text("Admin only / internal", style = AuntieTheme.typography.labelSmall, color = c.textDim)
        Text(notes, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)

        val gaps = household?.let { missingHouseholdFields(it) }.orEmpty()
        when {
            householdError != null ->
                LoadErrorBanner(
                    "Couldn't load household data",
                    householdError,
                    onRetry = onRetryHousehold,
                    retrying = retryingHousehold,
                )
            household == null ->
                Text("Loading household data…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            gaps.isNotEmpty() -> {
                Text(
                    "Still missing in Household Data (${gaps.size}):",
                    style = AuntieTheme.typography.labelSmall,
                    color = c.textDim,
                )
                Text(
                    gaps.joinToString(", ") { it.label },
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textPrimary,
                )
                onOpenHousehold?.let { GhostButton(label = "Open household data", onClick = it) }
            }
            else ->
                Text(
                    "Every household field is filled. Safe to clear this from the dossier.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textPrimary,
                )
        }

        GhostButton(
            label = if (clearBusy) "Clearing" else "Clear from dossier",
            enabled = !clearBusy,
            onClick = {
                clearBusy = true
                scope.launch {
                    clearToast = when (val r = onClear()) {
                        is WriteResult.Ok  -> "Cleared the household notes from the dossier." to ToastKind.Success
                        is WriteResult.Err -> "Clear failed: ${r.message}" to ToastKind.Error
                    }
                    clearBusy = false
                    // dossierStream is live, so the box hides itself once householdNotes clears.
                }
            },
        )
    }
    clearToast?.let { (msg, kind) ->
        StatusToast(visible = true, message = msg, kind = kind, onDismiss = { clearToast = null })
    }
}

@Composable
private fun KinRow(kin: Kin, showDivider: Boolean, onClick: () -> Unit) {
    val client = remember { FirestoreClient() }
    val info   by remember(kin._id) { client.kin411Stream(kin._id) }.collectAsState(initial = FirestoreResult.Loading)
    val c = AuntieTheme.colors

    val sub = listOf(kin.species, kin.breed, kin.sex, kin.age.takeIf { it.isNotBlank() })
        .filterNot { it.isNullOrBlank() }
        .joinToString(" · ")

    // Append the warm 411 snippet (or a needs-more-samples hint) to the subtitle so
    // the row mirrors the mockup's "loves sticks, hates the mailman" descriptor line.
    val resolvedInfo = info
    val kin411Data = (resolvedInfo as? FirestoreResult.Data)?.value
    val snippet: String? = when {
        resolvedInfo is FirestoreResult.Data && (kin411Data == null || kin411Data.needsMoreSamples) ->
            "Not enough notes about ${kin.name.ifBlank { "this kin" }} yet."
        resolvedInfo is FirestoreResult.Data -> {
            val d = resolvedInfo.value
            d?.rawSummary?.takeIf { it.isNotBlank() }
                ?: listOf(d?.personality, d?.medicalNotes, d?.dietaryDetails)
                    .firstOrNull { !it.isNullOrBlank() }
        }
        else -> null
    }

    val subtitle = listOfNotNull(
        sub.takeIf { it.isNotBlank() },
        snippet?.takeIf { it.isNotBlank() },
    ).joinToString(" · ").ifBlank { null }

    AuntieEntityRow(
        title = kin.name.ifBlank { "Unnamed" },
        subtitle = subtitle,
        showDivider = showDivider,
        onClick = onClick,
        leading = {
            AuntieAvatar(
                imageUrl = null,
                glyph = Lucide.PawPrint,
                size = 52.dp,
                gradientSeed = kin._id.ifBlank { kin.name },
            )
        },
        trailing = { KinRowEnd(status = kin.status, onClick = onClick) },
    )
}

/** The far edge of a Kin row: the chip a Kin not in care carries (#2903), then the way in. */
@Composable
internal fun KinRowEnd(status: String, onClick: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        kinCareStatusLabel(status)?.let {
            AuntieStatusPill(label = it, tone = AuntieStatusTone.Muted, compact = true)
        }
        AuntieIconButton(
            icon = Lucide.ChevronRight,
            contentDescription = "Open kin",
            onClick = onClick,
            size = 32.dp,
        )
    }
}

@Composable
private fun NeedsMoreSamplesBanner(message: String) {
    AuntieBanner(
        tone = AuntieBannerTone.Warning,
        icon = Lucide.TriangleAlert,
        dashed = true,
    ) {
        Text(message, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textPrimary)
    }
}

/**
 * Renders a profile feed panel body from a stream result, fail-loud per state:
 * Loading -> shimmer, Error -> visible banner, Data -> caller content.
 */
@Composable
private fun <T> FeedState(
    state: FirestoreResult<List<T>>,
    content: @Composable (List<T>) -> Unit,
) {
    when (state) {
        is FirestoreResult.Loading -> ShimmerCard(height = 64.dp)
        is FirestoreResult.Error -> AuntieBanner(
            tone = AuntieBannerTone.Warning,
            icon = Lucide.TriangleAlert,
        ) {
            Text(
                "Couldn't load: ${state.message}",
                style = AuntieTheme.typography.bodySmall,
                color = AuntieTheme.colors.textPrimary,
            )
        }
        is FirestoreResult.Data -> content(state.value)
    }
}

@Composable
private fun EmptyKin(message: String) {
    val c = AuntieTheme.colors
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(c.surfaceGlass)
            .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(10.dp))
            .padding(20.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(message, style = AuntieTheme.typography.bodyMedium, color = c.textDim)
    }
}

/**
 * #2901: the button's labels run from "Sending" to "Already on the portal" and swap when the
 * portal check ends. A minimum width that fits the longest keeps the row where it was.
 */
internal const val PORTAL_INVITE_BUTTON_MIN_WIDTH_DP = 208
/** `INVITE_TTL_DAYS` in `mytribe/functions/src/lib/schema.ts`. */
internal const val PORTAL_INVITE_TTL_DAYS = 14

/** #1888: the button's words, so a household already on the portal reads so from the start. Pure. */
internal fun portalInviteLabel(busy: Boolean, reading: Boolean, hasActivePrimary: Boolean?): String = when {
    busy -> "Sending"
    reading -> "Checking portal…"
    hasActivePrimary == true -> "Already on the portal"
    else -> "Invite to portal"
}

/** #1888: true when `listMembers` holds an ACTIVE PRIMARY. Throws on a reply with no members. */
internal fun decodeHasActivePrimary(dataJson: String): Boolean {
    val root = kotlinx.serialization.json.Json.parseToJsonElement(dataJson) as kotlinx.serialization.json.JsonObject
    val rows = root["members"] as? kotlinx.serialization.json.JsonArray
        ?: error("listMembers: response carried no members")
    return rows.any { row ->
        val m = row as? kotlinx.serialization.json.JsonObject ?: return@any false
        fun text(key: String) = (m[key] as? kotlinx.serialization.json.JsonPrimitive)?.content
        text("role") == "PRIMARY" && text("status") == "ACTIVE"
    }
}

/**
 * #1602: what the confirm says before a portal invite goes out. It names the
 * address that will be mailed, because the invite used to fire on one click
 * with no recipient shown. Same words as the admin web and Android. Pure.
 */
internal fun portalInviteConfirmText(householdName: String, email: String): String =
    "Send ${householdName.trim().ifBlank { "this household" }}'s portal claim link to ${email.trim()}? " +
        "The link expires in $PORTAL_INVITE_TTL_DAYS days, and whoever opens it becomes the primary " +
        "for this household."
/** #1957: "Archived Nov 10, 2026", or "Archived" when the stored instant cannot be read. */
@OptIn(kotlin.time.ExperimentalTime::class)
internal fun kinfolkArchivedTitle(archivedAt: String, zone: TimeZone = TimeZone.currentSystemDefault()): String {
    val day = runCatching { Instant.parse(archivedAt.trim()).toLocalDateTime(zone).date }.getOrNull()
        ?: return "Archived"
    val month = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")[day.monthNumber - 1]
    return "Archived $month ${day.dayOfMonth}, ${day.year}"
}
/** #1957: the reason the Archive dialog took, in a sentence. */
internal fun kinfolkArchivedReasonLine(reason: String): String =
    reason.trim().let { if (it.isNotEmpty()) "Reason: $it" else "No reason was given." }
