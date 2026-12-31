package com.tribetails.auntieos.web.screens.invoices

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.Bell
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.ReceiptText
import com.tribetails.auntieos.web.config.LocalFeatureFlags
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.Invoice
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.data.CheckedSend
import com.tribetails.auntieos.web.data.SendCheckAction
import com.tribetails.auntieos.web.data.SilenceKind
import com.tribetails.auntieos.web.data.SilenceOutcome
import com.tribetails.auntieos.web.data.checkedSend
import com.tribetails.auntieos.web.data.invoiceSentMessage
import com.tribetails.auntieos.web.data.reminderListLine
import com.tribetails.auntieos.web.data.mintInvoiceIdempotencyKey
import com.tribetails.auntieos.web.data.quoteCreatedMessage
import com.tribetails.auntieos.web.data.receiptGeneratedMessage
import com.tribetails.auntieos.web.data.reminderOutcomeMessage
import com.tribetails.auntieos.web.data.mintQuoteIdempotencyKey
import com.tribetails.auntieos.web.screens.cashFlowOutstanding
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieAvatar
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieChip
import com.tribetails.auntieos.web.ui.components.AuntieEmptyState
import com.tribetails.auntieos.web.ui.components.AuntieSearchField
import com.tribetails.auntieos.web.ui.components.AuntieSelectField
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.ShimmerCard
import com.tribetails.auntieos.web.ui.components.StatCard
import com.tribetails.auntieos.web.ui.components.color
import kotlinx.coroutines.launch
import com.tribetails.auntieos.web.util.businessTodayIso
import com.tribetails.auntieos.web.ui.shell.navKicker
import com.tribetails.auntieos.web.ui.shell.Destination

/**
 * Den invoices view ("The Den · Invoices"). Editorial heading, a three-card stat
 * strip, a filter row, and a single glass list of invoice rows, all built from
 * the shared DenScreenKit so the screen reads as part of the Den.
 *
 * Data wiring: the live invoicesStream() behind Loading / Error / Empty branches,
 * errors surfaced loudly via an Error banner (never swallowed). Paid / outstanding
 * / overdue are decided by the SHARED helpers in InvoiceFilters.kt so the list and
 * the detail screen never disagree, and overdue compares dueDate to TODAY (audit
 * fix) rather than flagging every dated unpaid invoice.
 *
 * Per-row actions are wired to real callables: createInvoice (composer),
 * sendInvoiceReminder (unpaid), reviewAndSendDraftInvoice via postInvoiceEvent
 * (draft), and generateReceipt (paid). onInvoiceClick(invoiceId) routes to the
 * real invoice-detail screen. Results surface via fail-loud banners.
 */

private fun matchesQuery(i: Invoice, query: String): Boolean {
    if (query.isBlank()) return true
    val q = query.trim().lowercase()
    return i.invoiceNumber.lowercase().contains(q) ||
        i.kinfolkName.lowercase().contains(q) ||
        i.client.lowercase().contains(q) ||
        com.tribetails.auntieos.web.util.moneyTextMatches(formatMoney(i.total), q)
}

/** A household facet option (spec 16.2). Empty [id] = "All households" sentinel. */
internal data class HouseholdFacet(val id: String, val name: String)

/** The "All households" sentinel (no filtering). */
internal val ALL_HOUSEHOLDS = HouseholdFacet("", "All households")

/**
 * Distinct households present on the invoices, for the facet picker. Built from the
 * invoices themselves (real kinfolkId + kinfolkName) so no extra stream is needed.
 * "All households" leads; the rest are name-sorted. Pure; unit-tested.
 */
internal fun householdFacets(invoices: List<Invoice>): List<HouseholdFacet> {
    val byId = invoices
        .filter { it.kinfolkId.isNotBlank() }
        .associate { it.kinfolkId to it.kinfolkName.ifBlank { it.client.ifBlank { "Unnamed household" } } }
    return listOf(ALL_HOUSEHOLDS) + byId.map { HouseholdFacet(it.key, it.value) }.sortedBy { it.name.lowercase() }
}

/** True when [facet] is "All households" or the invoice belongs to the picked household. */
internal fun matchesHouseholdFacet(i: Invoice, facet: HouseholdFacet): Boolean =
    facet.id.isBlank() || i.kinfolkId == facet.id

@Composable
fun InvoicesScreen(
    onInvoiceClick: ((invoiceId: String) -> Unit)? = null,
    composeQuoteForKinfolkId: String? = null,
    onQuoteComposerConsumed: () -> Unit = {},
    /** #2899: lands on the Open tab, the invoices Home's Outstanding counts. */
    startOnOpen: Boolean = false,
) {
    val client = remember { FirestoreClient() }
    // P0-FLICKER: hoist the Flow via remember so it survives recomposition.
    val state by remember { client.invoicesStream() }.collectAsState(initial = FirestoreResult.Loading)
    val scope = rememberReportingScope()

    // Today as a YYYY-MM-DD prefix; lexical compare on that fixed shape is
    // chronological. Computed once per composition from the platform clock.
    val todayIso = remember { businessTodayIso() }

    var filter by remember { mutableStateOf(if (startOnOpen) InvoiceFilter.Open else InvoiceFilter.All) }
    var query  by remember { mutableStateOf("") }
    var household by remember { mutableStateOf(ALL_HOUSEHOLDS) }

    // Slice 2: composer dialog + a fail-loud action error banner. WriteResult.Err
    // from createInvoice / generateReceipt is surfaced here, never swallowed.
    var showComposer by remember { mutableStateOf(false) }
    // PART B: quote composer (createQuote). Reuses the invoice composer in quoteMode.
    var showQuoteComposer by remember { mutableStateOf(false) }
    // N1: a notification "Create quote" routes here seeded with a kinfolk; open the
    // composer preselected to that household and consume the trigger so it can't re-fire.
    var quoteSeedKinfolkId by remember { mutableStateOf("") }
    LaunchedEffect(composeQuoteForKinfolkId) {
        val kid = composeQuoteForKinfolkId
        if (!kid.isNullOrBlank()) {
            quoteSeedKinfolkId = kid
            showQuoteComposer = true
            onQuoteComposerConsumed()
        }
    }
    var actionError by remember { mutableStateOf<String?>(null) }
    /** #1609: the row send waiting on its confirm. */
    var rowSendConfirm by remember { mutableStateOf<Pair<String, HouseholdSend>?>(null) }

    var actionNotice by remember { mutableStateOf<String?>(null) }
    /**
     * #832: the notice text of a reminder the server refused. The banner turns
     * Warning only while the notice on screen IS that text, so any later action
     * that sets its own notice gets its own (Success) tone without every call
     * site having to clear a flag.
     */
    var reminderRefusalNotice by remember { mutableStateOf<String?>(null) }
    /**
     * #1507: the notice text of a send that reached the household in the app
     * only. Same mechanism as the refusal above: Warning while that text is on
     * screen, because nothing was emailed or texted and the words say so.
     * #1511: set by every send this screen reports (reminder, receipt, draft
     * send, created quote), not the reminder alone.
     */
    var appOnlyNotice by remember { mutableStateOf<String?>(null) }

    /**
     * #825: the submission each key was minted for, and the key. ONE KEY PER
     * SUBMISSION, NOT PER PRESS.
     *
     * #1178: the composer stays open after a refusal, so a retry is usually a
     * second press on the same composed request. It can also be the operator
     * closing, reopening and composing the same invoice again, because the
     * first attempt reported an error this console cannot classify (see
     * MoneyIdempotency.kt). Holding the key against the submission rather than
     * against the dialog makes either retry land on the first attempt's
     * invoice. It also stops the retry spending a second value from
     * `counters/invoiceNumber`, which is the half of #825 that cannot be
     * repaired afterwards: a consumed sequence value cannot be handed back.
     *
     * The signature is the whole [NewInvoiceRequest]: the draft `Invoice`, the
     * lines, the terms code, the discount, and `sendToKinfolk` for a quote (part
     * of the submission, not a modifier on it: a replay answers with what the
     * FIRST attempt did). The request is built from what was ticked and typed
     * plus today's date, so composing the same invoice on the same day rebuilds
     * an equal one and the held key survives.
     */
    var invoiceSubmission by remember { mutableStateOf<Pair<String, String>?>(null) }
    var quoteSubmission by remember { mutableStateOf<Pair<String, String>?>(null) }

    fun invoiceKeyFor(signature: String): String {
        invoiceSubmission?.let { (held, key) -> if (held == signature) return key }
        val minted = mintInvoiceIdempotencyKey()
        invoiceSubmission = signature to minted
        return minted
    }

    fun quoteKeyFor(signature: String): String {
        quoteSubmission?.let { (held, key) -> if (held == signature) return key }
        val minted = mintQuoteIdempotencyKey()
        quoteSubmission = signature to minted
        return minted
    }

    // #1567: what a timed-out send turned out to be. A landed send is the notice;
    // anything else is the error banner, worded as "not sent" or "cannot tell".
    val showSilence: (SilenceOutcome) -> Unit = { outcome ->
        if (outcome.kind == SilenceKind.SENT) {
            actionError = null
            actionNotice = outcome.message
        } else {
            actionError = outcome.message
        }
    }
    val onReceipt: (String) -> Unit = { invoiceId ->
        scope.launch {
            // #1567: a send that times out is re-read, never reported as failed.
            val checked = checkedSend(SendCheckAction.RECEIPT, { client.invoiceSendMarks(invoiceId) }) {
                client.generateReceipt(invoiceId)
            }
            when (checked) {
                is CheckedSend.Silent -> showSilence(checked.outcome)
                is CheckedSend.Answered -> when (val r = checked.result) {
                    is WriteResult.Err -> actionError = r.message
                    is WriteResult.Ok -> {
                        actionError = null
                        // #1511: honest about where the notice went.
                        val message = receiptGeneratedMessage(r.value.appOnly)
                        actionNotice = message
                        appOnlyNotice = if (r.value.appOnly) message else null
                    }
                }
            }
        }
    }

    /**
     * #832: invoices with a reminder press still waiting on the server. The row
     * button reads this to show "Sending..." and ignore further taps, so a
     * double-tap cannot fire two calls (the server would refuse the second, but
     * the operator should never have been able to send it).
     */
    var remindingIds by remember { mutableStateOf(emptySet<String>()) }

    val onSendReminder: (String) -> Unit = onSendReminder@{ invoiceId ->
        if (invoiceId in remindingIds) return@onSendReminder
        remindingIds = remindingIds + invoiceId
        scope.launch {
            val checked = checkedSend(SendCheckAction.REMINDER, { client.invoiceSendMarks(invoiceId) }) {
                client.sendInvoiceReminder(invoiceId)
            }
            when (checked) {
                is CheckedSend.Silent -> showSilence(checked.outcome)
                is CheckedSend.Answered -> when (val r = checked.result) {
                    is WriteResult.Err -> actionError = r.message
                    is WriteResult.Ok -> {
                        actionError = null
                        val message = reminderOutcomeMessage(r.value)
                        actionNotice = message
                        reminderRefusalNotice = if (r.value.sent) null else message
                        appOnlyNotice = if (r.value.sent && r.value.appOnly) message else null
                    }
                }
            }
            remindingIds = remindingIds - invoiceId
        }
    }

    // Review + send a DRAFT invoice: postInvoiceEvent merges status=sent onto the
    // existing doc and fires invoice.updated. familyId is the invoice kinfolkId.
    val onReviewSend: (Invoice) -> Unit = { invoice ->
        scope.launch {
            val checked = checkedSend(SendCheckAction.REVIEW_SEND, { client.invoiceSendMarks(invoice._id) }) {
                client.reviewAndSendDraftInvoice(invoice._id, invoice.kinfolkId)
            }
            when (checked) {
                is CheckedSend.Silent -> showSilence(checked.outcome)
                is CheckedSend.Answered -> when (val r = checked.result) {
                    is WriteResult.Err -> actionError = r.message
                    is WriteResult.Ok -> {
                        actionError = null
                        // #1511: honest about where the invoice went. #2087: a quote
                        // saved unsent went out as a quote.
                        val message = if (isQuoteDraft(invoice)) quoteSentMessage(r.value.appOnly) else invoiceSentMessage(r.value.appOnly)
                        actionNotice = message
                        appOnlyNotice = if (r.value.appOnly) message else null
                    }
                }
            }
        }
    }

    ScreenScaffold {
        DenScreenHeading(
            kicker     = navKicker(Destination.Invoices),
            title      = "Getting",
            accentTail = "paid.",
            trailing   = {
                Row(horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3)) {
                    GhostButton(label = "Create quote", onClick = { showQuoteComposer = true })
                    NewInvoiceCta(onClick = { showComposer = true })
                }
            },
        )

        Spacer(Modifier.height(AuntieTheme.dims.space5))

        actionError?.let { msg ->
            AuntieBanner(
                tone  = AuntieBannerTone.Error,
                title = "Invoice action failed",
                icon  = Lucide.ReceiptText,
                onDismiss = { actionError = null },
                body  = { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.error) },
            )
            Spacer(Modifier.height(AuntieTheme.dims.space4))
        }

        actionNotice?.let { msg ->
            val refused = msg == reminderRefusalNotice
            val appOnly = msg == appOnlyNotice
            AuntieBanner(
                tone  = if (refused || appOnly) AuntieBannerTone.Warning else AuntieBannerTone.Success,
                title = when {
                    refused -> "Reminder not sent"
                    appOnly -> "Done, but not all of it"
                    else -> "Done"
                },
                icon  = Lucide.ReceiptText,
                onDismiss = { actionNotice = null },
                body  = { Text(msg, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim) },
            )
            Spacer(Modifier.height(AuntieTheme.dims.space4))
        }

        when (val s = state) {
            FirestoreResult.Loading ->
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    repeat(4) { ShimmerCard(height = 96.dp) }
                }

            // Fail loud: surface the stream error as a dismiss-less Error banner.
            is FirestoreResult.Error ->
                AuntieBanner(
                    tone  = AuntieBannerTone.Error,
                    title = "Couldn't load invoices",
                    icon  = Lucide.ReceiptText,
                ) {
                    Text(
                        s.message,
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.textDim,
                    )
                }

            is FirestoreResult.Data -> {
                if (s.value.isEmpty()) {
                    EmptyState()
                } else {
                    SummaryStrip(s.value, todayIso)

                    Spacer(Modifier.height(AuntieTheme.dims.space5))

                    val households = remember(s.value) { householdFacets(s.value) }
                    // Reset a stale facet if the picked household leaves the data set.
                    if (household !in households) household = ALL_HOUSEHOLDS

                    FilterRow(
                        selected      = filter,
                        onSelect      = { filter = it },
                        query         = query,
                        onQueryChange = { query = it },
                        households    = households,
                        household     = household,
                        onHousehold   = { household = it },
                    )

                    Spacer(Modifier.height(AuntieTheme.dims.space4))

                    val sorted = s.value.sortedByDescending {
                        invoiceDayOrNull(it.date) ?: invoiceDayOrNull(it.dueDate) ?: ""
                    }
                    val visible = sorted.filter {
                        invoiceMatchesFilter(it, filter, todayIso) &&
                            matchesQuery(it, query) &&
                            matchesHouseholdFacet(it, household)
                    }

                    DenPanel(
                        title    = "Invoices",
                        // #1595: the count is a value, so it shows under the title
                        // (Android's detail line), not hidden in the info tip.
                        detail   = invoicesShownDetail(visible.size, s.value.size),
                    ) {
                        if (visible.isEmpty()) {
                            // #2008: name the search or the tab, and offer the next step.
                            AuntieEmptyState(
                                title   = invoiceNoMatchTitle(query, filter, household.name.takeIf { household.id.isNotBlank() }.orEmpty()),
                                icon    = Lucide.ReceiptText,
                                compact = true,
                                action  = {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        if (query.isNotBlank()) GhostButton(label = "Clear search", onClick = { query = "" })
                                        if (filter != InvoiceFilter.All) GhostButton(label = "Show all invoices", onClick = { filter = InvoiceFilter.All })
                                        if (household.id.isNotBlank()) GhostButton(label = "Show every household", onClick = { household = ALL_HOUSEHOLDS })
                                    }
                                },
                            )
                        } else {
                            InvoiceList(
                                invoices = visible,
                                todayIso = todayIso,
                                onInvoiceClick = onInvoiceClick,
                                onReceipt = onReceipt,
                                // #1609: both confirm first, naming who the send reaches.
                                onSendReminder = { id -> rowSendConfirm = id to HouseholdSend.REMINDER },
                                onReviewSend = { inv -> rowSendConfirm = inv._id to HouseholdSend.REVIEW_SEND },
                                remindingIds = remindingIds,
                            )
                            rowSendConfirm?.let { (id, send) ->
                                SendConfirmDialog(
                                    client = client,
                                    invoiceId = id,
                                    send = send,
                                    quote = s.value.firstOrNull { it._id == id }?.let(::isQuoteDraft) == true,
                                    onConfirm = {
                                        rowSendConfirm = null
                                        if (send == HouseholdSend.REMINDER) {
                                            onSendReminder(id)
                                        } else {
                                            s.value.firstOrNull { it._id == id }?.let(onReviewSend)
                                        }
                                    },
                                    onDismiss = { rowSendConfirm = null },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    /**
     * #1178: one create path for both composers. The dialog stays open while the
     * call is in flight and after a refusal, so a retry is a second press on the
     * same composed request, which the held #825 key turns into a replay of the
     * first attempt rather than a second invoice. The dialog closes on success.
     */
    var composerSubmitting by remember { mutableStateOf(false) }
    var composerError by remember { mutableStateOf<String?>(null) }
    val closeComposers: () -> Unit = {
        showComposer = false
        showQuoteComposer = false
        quoteSeedKinfolkId = ""
        composerError = null
    }
    val onComposed: (NewInvoiceRequest) -> Unit = onComposed@{ request ->
        if (composerSubmitting) return@onComposed
        composerSubmitting = true
        composerError = null
        // The whole request is the signature: the lines, terms and discount are
        // part of what was composed, and the send flag is part of a quote.
        val signature = request.toString()
        scope.launch {
            val r = if (request.isQuote) {
                client.createQuote(
                    request.invoice,
                    request.sendToKinfolk,
                    idempotencyKey = quoteKeyFor(signature),
                    termsCode = request.termsCode,
                    lineItems = request.lineItems,
                    invoiceDiscountCents = request.invoiceDiscountCents,
                )
            } else {
                client.createInvoice(
                    request.invoice,
                    idempotencyKey = invoiceKeyFor(signature),
                    termsCode = request.termsCode,
                    lineItems = request.lineItems,
                    invoiceDiscountCents = request.invoiceDiscountCents,
                )
            }
            composerSubmitting = false
            val savedQuoteId = (r as? WriteResult.Err)?.let { quoteSavedNotSentId(it.code, it.details) }
            when {
                // #2087: the quote was saved as a draft and only its send
                // failed. Close onto that draft, as admin web does, with the
                // server's sentence: a retry is Send quote on it, never a second
                // press here that would make a second quote.
                request.isQuote && savedQuoteId != null -> {
                    quoteSubmission = null
                    actionError = null
                    actionNotice = (r as WriteResult.Err).message
                    appOnlyNotice = null
                    closeComposers()
                    onInvoiceClick?.invoke(savedQuoteId)
                }
                r is WriteResult.Err -> composerError = r.message
                r is WriteResult.Ok -> {
                    // #825: the held key goes once the document exists, so a
                    // deliberate second invoice with identical fields is not a replay.
                    if (request.isQuote) quoteSubmission = null else invoiceSubmission = null
                    actionError = null
                    // #1511: a sent quote says where it went. The draft's flag is
                    // decoded and deliberately not shown: its sentence claims no
                    // send (see #1513).
                    val message = when {
                        !request.isQuote -> "Draft invoice created."
                        else -> quoteCreatedMessage(sent = request.sendToKinfolk, appOnly = r.value.appOnly)
                    }
                    actionNotice = message
                    appOnlyNotice = if (request.isQuote && request.sendToKinfolk && r.value.appOnly) message else null
                    closeComposers()
                }
            }
        }
    }
    if (showComposer) {
        NewInvoiceDialog(
            visible = showComposer,
            client = client,
            onDismiss = closeComposers,
            onConfirm = onComposed,
            submitting = composerSubmitting,
            submitError = composerError,
        )
    }
    if (showQuoteComposer) {
        NewInvoiceDialog(
            visible = showQuoteComposer,
            client = client,
            quoteMode = true,
            initialKinfolkId = quoteSeedKinfolkId,
            onDismiss = closeComposers,
            onConfirm = onComposed,
            submitting = composerSubmitting,
            submitError = composerError,
        )
    }
}
/**
 * Header CTA. Slice 2 wires the "New invoice" button to the createInvoice
 * callable behind flags.invoicesCreate (now on). When the flag is off (e.g. a
 * future kill-switch) we show a quiet "Not wired yet" pill rather than a dead
 * button so the operator is never misled.
 */
@Composable
private fun NewInvoiceCta(onClick: () -> Unit) {
    val c = AuntieTheme.colors
    val flags = LocalFeatureFlags.current
    if (flags.invoicesCreate) {
        PrimaryButton(
            label   = "New invoice",
            onClick = onClick,
            leading = {
                Icon(
                    imageVector = Lucide.Plus,
                    contentDescription = null,
                    tint = c.background,
                    modifier = Modifier.height(16.dp),
                )
            },
        )
    } else {
        AuntieStatusPill(
            label = "New invoice · disabled",
            tone  = AuntieStatusTone.Muted,
            mono  = true,
        )
    }
}

/**
 * #2529: the Billed total and Overdue tiles read the invoices left once archived
 * ones are set aside, as admin web and Android do with their archive filter's
 * default. The console lists archived invoices with the rest (#2168), so the
 * tiles set them aside themselves. Outstanding already does (#2255).
 */
internal fun invoicesForSummaryTiles(invoices: List<Invoice>): List<Invoice> =
    invoices.filterNot { invoiceIsArchived(it) }
/** #2529: the Overdue tile's count, archived invoices left out. */
internal fun overdueTileCount(invoices: List<Invoice>, todayIso: String): Int =
    invoicesForSummaryTiles(invoices).count { invoiceIsOverdue(it, todayIso) }
/** #1570: open invoices whose due date names no day; none of them can be counted overdue. */
internal fun unreadableDueOpenCount(invoices: List<Invoice>): Int =
    invoicesForSummaryTiles(invoices).count { invoiceStateOrNull(it) == InvoiceState.OPEN && isUnreadableDueDate(it.dueDate) }
/**
 * The Overdue card's line: the worst overdue invoice and its days past, and
 * (#1570) how many open invoices carry a due date that cannot be read, because
 * "all clear" over an invoice the console could not date is the silent skip.
 */
internal fun overdueCaptionFor(invoices: List<Invoice>, todayIso: String): String {
    val worst = invoicesForSummaryTiles(invoices).filter { invoiceIsOverdue(it, todayIso) }.maxByOrNull { daysOverdue(it, todayIso) ?: 0 }
    val worstLine = worst?.let {
        val who = it.kinfolkName.ifBlank { it.client.ifBlank { "a Kinfolk" } }
        val days = daysOverdue(it, todayIso)
        if (days != null) "$who, $days days past" else who
    }
    val unreadable = unreadableDueOpenCount(invoices)
    if (unreadable == 0) return worstLine ?: "all clear"
    val count = if (unreadable == 1) "1 open invoice has a due date" else "$unreadable open invoices have due dates"
    return (worstLine?.let { "$it. " } ?: "") + "$count that cannot be read"
}
@Composable
private fun SummaryStrip(invoices: List<Invoice>, todayIso: String) {
    // #2000: the SAME function Home's Cash Flow card reads, so the two screens
    // agree by construction: stored state OPEN, a balance above zero, not
    // archived. This tile used `invoiceIsOutstanding` (any unpaid balance), so
    // an unsent draft, a quote and an archived bill counted as owed here while
    // Home left them out. `invoiceIsOutstanding` stays for `invoiceIsPaid`.
    val outstanding = cashFlowOutstanding(invoices)
    val outstandingTotal = outstanding.total
    val billedTotal = invoiceBilledTotal(invoices)
    val overdueCount = overdueTileCount(invoices, todayIso)

    val overdueCaption = overdueCaptionFor(invoices, todayIso)
    val unreadableDue = unreadableDueOpenCount(invoices)

    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3),
    ) {
        StatCard(
            label    = "Outstanding",
            value    = formatMoney(outstandingTotal),
            trend    = "across ${outstanding.count} invoice${if (outstanding.count == 1) "" else "s"}",
            tone     = if (outstandingTotal > 0.0) AuntieStatusTone.Orange else AuntieStatusTone.Success,
            feature  = outstandingTotal > 0.0,
            modifier = Modifier.weight(1.4f),
        )
        // NOTE: mockup labels this "Paid this month" but there is no paidDate on
        // Invoice (paid date lives on Payment.date in the payments collection,
        // which is not joined to invoices). We surface the honest, computable
        // "Billed total" instead of faking a month-bounded paid figure.
        StatCard(
            label    = "Billed total",
            value    = formatMoney(billedTotal),
            trend    = "sent invoices on the books",
            tone     = AuntieStatusTone.Teal,
            modifier = Modifier.weight(1f),
        )
        StatCard(
            label    = "Overdue",
            value    = "$overdueCount",
            trend    = overdueCaption,
            tone     = if (overdueCount > 0 || unreadableDue > 0) AuntieStatusTone.Error else AuntieStatusTone.Muted,
            feature  = overdueCount > 0,
            modifier = Modifier.weight(1f),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilterRow(
    selected: InvoiceFilter,
    onSelect: (InvoiceFilter) -> Unit,
    query: String,
    onQueryChange: (String) -> Unit,
    households: List<HouseholdFacet>,
    household: HouseholdFacet,
    onHousehold: (HouseholdFacet) -> Unit,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space2),
        horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space2),
        ) {
            InvoiceFilter.entries.forEach { f ->
                AuntieChip(
                    label    = f.label,
                    selected = selected == f,
                    onClick  = { onSelect(f) },
                )
            }
        }
        // Kinfolk facet (spec 16.2): pin the list to one household. Only shown when
        // there is more than one household to choose between.
        if (households.size > 2) {
            AuntieSelectField(
                label = "Household",
                options = households,
                selected = household,
                onSelect = onHousehold,
                optionLabel = { it.name },
                modifier = Modifier.widthIn(min = 180.dp),
            )
        }
        AuntieSearchField(
            value         = query,
            onValueChange = onQueryChange,
            placeholder   = "Search invoice #, Kinfolk, or amount...",
            onClear       = { onQueryChange("") },
            modifier      = Modifier.weight(1f).widthIn(min = 160.dp),
        )
    }
}

@Composable
private fun InvoiceList(
    invoices: List<Invoice>,
    todayIso: String,
    onInvoiceClick: ((String) -> Unit)?,
    onReceipt: (String) -> Unit,
    onSendReminder: (String) -> Unit,
    onReviewSend: (Invoice) -> Unit,
    remindingIds: Set<String> = emptySet(),
) {
    Column {
        invoices.forEachIndexed { idx, invoice ->
            InvoiceRow(
                invoice,
                todayIso = todayIso,
                onInvoiceClick = onInvoiceClick,
                onReceipt = onReceipt,
                onSendReminder = onSendReminder,
                onReviewSend = onReviewSend,
                reminding = invoice._id in remindingIds,
            )
            if (idx < invoices.lastIndex) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(AuntieTheme.dims.borderHairline)
                        .background(AuntieTheme.colors.borderSoft),
                )
            }
        }
    }
}

/**
 * #1256: the one action a list row offers, or null. Read off the STORED state
 * through [invoiceActionsFor], the same table the detail screen uses, with the
 * precedence web's `rowActionFor` and Android's `RowAction` use: review and
 * send, then reminder, then receipt. RECORD_PAYMENT is never a row action; it
 * needs the amount, method and reference dialog on the detail screen.
 *
 * Before this the row branched on `amountDue`, so a cancelled, credit,
 * redeemed or zero invoice with nothing owing, or a stamped `open` bill whose
 * `amountDue` reads 0 (the pre-2026-07-25 write), got a Receipt button, and a
 * receipt claims a payment.
 */
internal fun invoiceRowActionOrNull(invoice: Invoice): InvoiceAction? {
    // #2168: an archived draft is read-only until restored, so its row offers
    // no Review & send.
    val actions = invoiceActionsOffered(invoiceStateOrNull(invoice), invoiceIsArchived(invoice))
    return listOf(InvoiceAction.REVIEW_AND_SEND, InvoiceAction.SEND_REMINDER, InvoiceAction.GENERATE_RECEIPT)
        .firstOrNull { it in actions }
}

/**
 * #1258 (desktop half): the row's date line, read off the STORED state like
 * the web list's. "paid <date>" only for a PAID invoice; any other dated row
 * reads "dated <date>", and "due" belongs to an open bill.
 */
internal fun invoiceRowDateLine(invoice: Invoice, todayIso: String): String {
    val state = invoiceStateOrNull(invoice)
    // #1976: "Due Nov 1, 2026, now past due" replaces "12 days overdue".
    val pastDue = invoicePastDueLine(invoice, todayIso)
    // #1570: a due date that names no day is said, quoted, where the due date
    // would be, so the operator sees what is stored instead of a silent skip.
    val dueUnreadable = isUnreadableDueDate(invoice.dueDate) &&
        (state == InvoiceState.OPEN || invoice.date.isBlank())
    return when {
        state == InvoiceState.QUOTE -> "quote"
        state == InvoiceState.DRAFT -> "draft"
        dueUnreadable -> "due date cannot be read: \"${invoice.dueDate.trim()}\""
        pastDue != null -> pastDue
        state == InvoiceState.OPEN && invoice.dueDate.isNotBlank() -> "due ${humanizeDate(invoice.dueDate, todayIso)}"
        invoice.date.isNotBlank() ->
            "${if (state == InvoiceState.PAID) "paid" else "dated"} ${humanizeDate(invoice.date, todayIso)}"
        invoice.dueDate.isNotBlank() -> "due ${humanizeDate(invoice.dueDate, todayIso)}"
        else -> "no date"
    }
}

@Composable
internal fun InvoiceRow(
    invoice: Invoice,
    todayIso: String,
    onInvoiceClick: ((String) -> Unit)?,
    onReceipt: (String) -> Unit,
    onSendReminder: (String) -> Unit,
    onReviewSend: (Invoice) -> Unit,
    reminding: Boolean = false,
) {
    val c = AuntieTheme.colors
    val overdue = invoiceIsOverdue(invoice, todayIso)
    // #1256: every row affordance reads the stored stamp through the shared table.
    val action = invoiceRowActionOrNull(invoice)
    // #871/#1238: the reminder line follows the same table as the button.
    val remindable = invoiceIsRemindable(invoice)

    val statusLabel = invoiceChipLabel(invoice, todayIso)
    val statusTone = when (statusLabel) {
        "Past due" -> AuntieStatusTone.Error
        "Part paid" -> AuntieStatusTone.Purple
        "Quote" -> AuntieStatusTone.Purple
        "Open" -> AuntieStatusTone.Orange
        "Paid" -> AuntieStatusTone.Success
        "Credit" -> AuntieStatusTone.Teal
        else -> AuntieStatusTone.Muted
    }
    val amountColor = statusTone.color(c)

    var rowModifier = Modifier.fillMaxWidth()
    if (onInvoiceClick != null) {
        rowModifier = rowModifier.clickable(
            interactionSource = remember { MutableInteractionSource() },
            indication = null,
        ) { onInvoiceClick(invoice._id) }
    }

    Row(
        modifier = rowModifier.padding(
            horizontal = AuntieTheme.dims.space2,
            vertical   = AuntieTheme.dims.space4,
        ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space4),
    ) {
        // Invoice number (mono).
        Column(
            modifier = Modifier.widthIn(min = 84.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text  = "invoice",
                style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                color = c.textDim,
            )
            Text(
                text  = invoiceNumberLabel(invoice.invoiceNumber),
                style = AuntieTheme.typography.mono.copy(fontWeight = FontWeight.Medium),
                color = c.textPrimary,
            )
        }

        // Who: kinfolk avatar + name.
        Row(
            modifier = Modifier.weight(1.7f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3),
        ) {
            AuntieAvatar(
                initials     = invoice.kinfolkName.ifBlank { invoice.client },
                gradientSeed = invoice.kinfolkId.ifBlank { invoice.kinfolkName },
                size         = 40.dp,
            )
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    text  = invoice.kinfolkName.ifBlank { invoice.client.ifBlank { "Unknown" } },
                    style = AuntieTheme.typography.titleSmall,
                    color = c.textPrimary,
                )
                val secondary = invoice.client.takeIf { it.isNotBlank() && it != invoice.kinfolkName }
                if (secondary != null) {
                    Text(secondary, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
        }

        // Meta: humanized due / paid line (+ days overdue) + linked visits.
        Column(
            modifier = Modifier.weight(1.1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            val line1 = invoiceRowDateLine(invoice, todayIso)
            Text(
                line1,
                style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                color = if (overdue) c.error else c.textDim,
            )
            // #1976: what came in on a part-paid invoice, the portal's words,
            // then what is left, the same line the web admin's row reads.
            invoicePartPaidOf(invoice)?.let { part ->
                Text(
                    "${invoicePartPaidTrend(invoice, part)}, ${formatEditCents(part.remainingCents)} still owed",
                    style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                    color = c.textDim,
                )
            }
            // #832: when the household was last chased about this bill, so the
            // operator can see it before pressing Send reminder, not after.
            if (remindable) {
                Text(
                    text  = reminderListLine(invoice.reminderNotifiedAtMs, invoice.reminderNotifiedAppOnly, invoice.reminderHeldAtMs),
                    style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                    color = c.textDim,
                )
            }
            val visitCount = invoice.sessionIds.size
            if (visitCount > 0) {
                Text(
                    text  = "linked to $visitCount visit${if (visitCount == 1) "" else "s"}",
                    style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                    color = c.accent,
                )
            }
        }

        // Right: amount + status pill + action.
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space4),
        ) {
            Text(
                text  = formatMoney(invoice.total),
                style = AuntieTheme.typography.titleLarge,
                color = amountColor,
            )
            AuntieStatusPill(label = statusLabel, tone = statusTone, mono = true)
            // #2168: the console lists archived invoices with the rest, so the
            // row says which ones are, as web and Android do.
            // #2087: BESIDE the Draft pill: it really is a draft, which goes out as a quote.
            if (isQuoteDraft(invoice)) {
                AuntieStatusPill(label = "Quote", tone = AuntieStatusTone.Purple, mono = true)
            }
            if (invoiceIsArchived(invoice)) {
                AuntieStatusPill(label = "Archived", tone = AuntieStatusTone.Neutral, mono = true)
            }
            RowAction(
                action = action,
                onReceipt = { onReceipt(invoice._id) },
                onSendReminder = { onSendReminder(invoice._id) },
                onReviewSend = { onReviewSend(invoice) },
                quoteDraft = isQuoteDraft(invoice),
                reminding = reminding,
            )
        }
    }
}

/**
 * Per-row action button for the [action] [invoiceRowActionOrNull] picked. All
 * variants are wired to real callables:
 *   - REVIEW_AND_SEND (draft) -> reviewAndSendDraftInvoice (postInvoiceEvent status=sent)
 *   - SEND_REMINDER (open)    -> sendInvoiceReminder (#871)
 *   - GENERATE_RECEIPT (paid) -> generateReceipt
 *   - null (quote, cancelled, credit, redeemed, zero, unstamped) -> no button;
 *     the row still opens the detail screen.
 * The generate-receipt variant remains behind flags.invoicesGenerateReceipt
 * (default on) as a kill-switch.
 */
@Composable
private fun RowAction(
    action: InvoiceAction?,
    onReceipt: () -> Unit,
    onSendReminder: () -> Unit,
    onReviewSend: () -> Unit,
    reminding: Boolean = false,
    /** #2087: a quote saved unsent, whose send makes it a Quote. */
    quoteDraft: Boolean = false,
) {
    val c = AuntieTheme.colors
    val flags = LocalFeatureFlags.current
    when (action) {
        InvoiceAction.REVIEW_AND_SEND ->
            PrimaryButton(label = if (quoteDraft) "Send quote" else "Review & send", onClick = onReviewSend)
        InvoiceAction.SEND_REMINDER -> PrimaryButton(
            label = if (reminding) "Sending..." else "Send reminder",
            onClick = { if (!reminding) onSendReminder() },
            enabled = !reminding,
            leading = {
            Icon(
                imageVector = Lucide.Bell,
                contentDescription = null,
                tint = c.background,
                modifier = Modifier.height(14.dp),
            )
        })
        InvoiceAction.GENERATE_RECEIPT -> if (flags.invoicesGenerateReceipt) {
            GhostButton(label = "Receipt", onClick = onReceipt)
        } else {
            DisabledPill("receipt")
        }
        // Never a row action: recording a payment needs the detail screen's dialog.
        InvoiceAction.RECORD_PAYMENT, null -> { /* nothing to offer from a list row */ }
    }
}

/** A quiet muted pill for a per-row action whose kill-switch flag is OFF. The
 *  feature is built + live by default; this only appears if an admin disables it. */
@Composable
private fun DisabledPill(action: String) {
    AuntieStatusPill(
        label = "$action · disabled",
        tone  = AuntieStatusTone.Muted,
        mono  = true,
    )
}

@Composable
private fun EmptyState() {
    AuntieEmptyState(
        title   = "No invoices on the books yet",
        message = "Tap New invoice up top to create the first one. Outstanding sit on top, paid tuck beneath.",
        icon    = Lucide.ReceiptText,
    )
}

/**
 * #1609: the row's number, or "No number" in words rather than "#(none)".
 * #2917: a "#" kept in the number itself is dropped, so no row reads "##1026".
 */
internal fun invoiceNumberLabel(number: String): String =
    number.trim().trimStart('#').trim().let { if (it.isEmpty()) "No number" else "#$it" }
/**
 * #1609: BILLED MEANS SENT. A draft has gone to nobody and a quote is an
 * estimate the household has not agreed to, so neither counts toward Billed
 * total. Same rule as admin web and admin Android. Pure; tested.
 */
internal fun invoiceBilledTotal(invoices: List<Invoice>): Double =
    invoicesForSummaryTiles(invoices).filter {
        val state = invoiceStateOrNull(it)
        // #2088: a withdrawn quote is CANCELLED, and a cancelled invoice is not money billed either.
        state != InvoiceState.DRAFT && state != InvoiceState.QUOTE && state != InvoiceState.CANCELLED
    }.sumOf { it.total }
