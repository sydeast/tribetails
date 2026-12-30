package com.tribetails.auntieos.ui.admin

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Icon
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.composables.icons.lucide.Bell
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.ReceiptText
import com.tribetails.auntieos.data.model.Invoice
import com.tribetails.auntieos.domain.InvoiceAction
import com.tribetails.auntieos.domain.InvoiceState
import com.tribetails.auntieos.domain.invoiceActionsFor
import com.tribetails.auntieos.domain.invoiceActionsOffered
import com.tribetails.auntieos.domain.invoiceDisputeOrNull
import com.tribetails.auntieos.domain.invoiceIsArchived
import com.tribetails.auntieos.domain.invoiceIsOverdue
import com.tribetails.auntieos.domain.invoiceDayOrNull
import com.tribetails.auntieos.domain.isUnreadableDueDate
import com.tribetails.auntieos.domain.QuoteDecision
import com.tribetails.auntieos.domain.invoiceQuoteDecision
import com.tribetails.auntieos.domain.invoiceStateOrNull
import com.tribetails.auntieos.ui.components.AuntieAvatar
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.components.AuntieChip
import com.tribetails.auntieos.ui.components.AuntieDropdownField
import com.tribetails.auntieos.ui.components.AuntieEmptyState
import com.tribetails.auntieos.ui.components.AuntiePullRefresh
import com.tribetails.auntieos.ui.components.AuntieScreenScaffold
import com.tribetails.auntieos.ui.components.AuntieSearchField
import com.tribetails.auntieos.ui.components.AuntieStatusPill
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.DenPanel
import com.tribetails.auntieos.ui.components.DenScreenHeading
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.components.ShimmerCard
import com.tribetails.auntieos.ui.components.StatCard
import com.tribetails.auntieos.ui.components.color
import com.tribetails.auntieos.ui.theme.AuntieTheme
import com.tribetails.auntieos.ui.components.RailScreen
import com.tribetails.auntieos.ui.components.railKicker

/**
 * Den invoices view ("The Den · Invoices"), ported from the redesigned web spec
 * (web/composeApp/.../screens/invoices/InvoicesScreen.kt) onto the Android
 * AdminDataViewModel contract: an editorial heading, a three-card stat strip, a
 * filter row, and a single glass DenPanel list of invoice rows.
 *
 * Data wiring: drives off the existing [AdminDataViewModel] (invoices / isLoading
 * / error StateFlows). Paid / outstanding / draft are reads of the stored state
 * stamp the server persists on every invoice (ADR-0002); overdue is the one
 * client-side refinement, comparing dueDate to TODAY rather than flagging every
 * dated unpaid invoice.
 *
 * Per-row actions are all wired to live callables on [AdminDataViewModel]: a draft
 * row reviews-and-sends via postInvoiceEvent (reviewAndSendDraftInvoice), an unpaid
 * row sends an on-demand reminder via sendInvoiceReminder, and a paid row generates
 * a receipt via generateReceipt. No control is a dead button; each fires a real call
 * and confirms (or fails) loudly.
 */

/**
 * The archive facet's three states.
 *
 * `internal` rather than `private` so `InvoiceFacetTest` (same package) can
 * assert `archivedAllows` directly, the convention `householdFacets` already
 * follows in this file.
 */
internal enum class ArchivedMode(val label: String) {
    Hide("Hidden"),
    Include("Included"),
    Only("Only archived"),
}
/**
 * Does this invoice survive the archive facet?
 *
 * PRESENCE OF `archivedAt`, applied IN MEMORY over rows already loaded. It must
 * stay in memory: `whereEqualTo("archivedAt", null)` matches only documents that
 * HAVE the field, and every invoice predating Task 5.1 lacks it entirely, so a
 * server predicate would return ZERO rows and would do it silently. Converting
 * it needs a backfill first, which is a migration and not this task.
 */
internal fun archivedAllows(mode: ArchivedMode, invoice: Invoice): Boolean = when (mode) {
    ArchivedMode.Hide -> !invoiceIsArchived(invoice)
    ArchivedMode.Only -> invoiceIsArchived(invoice)
    ArchivedMode.Include -> true
}
/**
 * The Invoices panel subtitle.
 *
 * Names the archived exclusion rather than letting rows quietly disappear, and
 * says the count is within what is LOADED: a client-side exclusion cannot see
 * archived invoices it never read, so a bare number would read as a fact about
 * the books.
 */
internal fun invoiceListSubtitle(
    visible: Int,
    inScope: Int,
    archivedHidden: Int,
    mode: ArchivedMode = ArchivedMode.Hide,
): String {
    val base = "$visible of $inScope shown"
    if (archivedHidden <= 0) return base
    val plural = if (archivedHidden == 1) "" else "s"
    // #1609: under Only archived the hidden rows are the ones NOT archived.
    val what = if (mode == ArchivedMode.Only) "invoice$plural not archived" else "archived invoice$plural"
    return "$base · $archivedHidden $what hidden from those loaded here"
}
/**
 * #1609: BILLED MEANS SENT. A draft has gone to nobody and a quote is an
 * estimate the household has not agreed to, so neither counts toward Billed
 * total. Same rule as admin web's `isUnbilledState`. Pure; tested.
 */
internal fun invoiceBilledTotal(invoices: List<Invoice>): Double =
    invoices.filter {
        val state = invoiceStateOrNull(it)
        // #2088: a withdrawn quote is CANCELLED, and a cancelled invoice is not money billed either.
        state != InvoiceState.DRAFT && state != InvoiceState.QUOTE && state != InvoiceState.CANCELLED
    }.sumOf { it.total }
/**
 * Den filter tabs. The same seven tabs, labels and order as the admin web
 * (`FILTERS` in src/screens/Invoices.tsx) and the desktop console; the three
 * clients' predicates are pinned against one fixture set by
 * `InvoiceFilterTest`, `InvoiceFilterTest` (desktop) and `Invoices.test.tsx`.
 */
internal enum class InvoiceFilter(val label: String) {
    All("All"),
    Open("Open"),
    Overdue("Overdue"),
    Paid("Paid"),
    Draft("Draft"),
    Quote("Quote"),
    Credit("Credit"),
}

/**
 * #2008: what the list says when the search or the tab left nothing, in plain
 * words: the search it ran, or the tab that emptied it, and the household
 * picked, if any. Pure; tested.
 */
internal fun invoiceNoMatchTitle(query: String, filter: InvoiceFilter, householdName: String = ""): String {
    val q = query.trim()
    val forWhom = householdName.trim().let { if (it.isEmpty()) "" else " for $it" }
    return when {
        q.isNotEmpty() -> "No invoices match \"$q\"$forWhom"
        filter != InvoiceFilter.All -> "No ${filter.label.lowercase()} invoices$forWhom"
        else -> "No invoices$forWhom"
    }
}

// ── invoice facets, all reads of the STORED state stamp (ADR-0002) ───────────
// domain/InvoiceActions.kt decodes the `status` the server persisted; nothing
// here re-derives state from the money. These stay as named facets because the
// filter row and the row chip read more clearly this way; each is a positive
// equality test against the decoded state, and an unstamped doc (null) simply
// matches none of them rather than being guessed into a bucket.

internal fun invoiceIsDraft(i: Invoice): Boolean = invoiceStateOrNull(i) == InvoiceState.DRAFT

/** A quote is an invoice whose stored state reads QUOTE (PART B). Pure; unit-tested. */
internal fun invoiceIsQuote(i: Invoice): Boolean = invoiceStateOrNull(i) == InvoiceState.QUOTE

internal fun invoiceIsPaid(i: Invoice): Boolean = invoiceStateOrNull(i) == InvoiceState.PAID

internal fun invoiceIsOutstanding(i: Invoice): Boolean = invoiceStateOrNull(i) == InvoiceState.OPEN

/**
 * The day this invoice is FILED UNDER, as an epoch day, or null when neither of
 * its two date fields names a real one.
 *
 * A REAL PARSE, not a prefix test, and that is the whole fix. The old helper
 * here took `date.take(10)` and accepted it if characters 4 and 7 were dashes.
 * It never checked that the other eight were digits. So `"abcd-ef-ghij"` read as
 * a valid date and, being a string sort, ranked ABOVE every real one (letters
 * outrank digits in UTF-8), while `"Feb 12, 2026"` failed the dash test, fell
 * through to the empty string, and sorted to the very bottom next to the invoices
 * that genuinely have no date. Both directions of that are the same bug the web
 * admin's "Last 30 days" window had, in sort clothing rather than filter clothing.
 *
 * `LocalDate.parse` is strict: it refuses `2026-13-45` and `2026-02-30` rather
 * than rolling them into a neighbouring month, so a row can only claim an
 * ordering it can actually justify.
 *
 * `dueDate` remains the fallback, as it always was: a draft raised with only a
 * due date set is still better placed by that than by nothing.
 */
internal fun invoiceSortDayOrNull(invoice: Invoice): Long? =
    invoiceEpochDayOrNull(invoice.date) ?: invoiceEpochDayOrNull(invoice.dueDate)

private fun invoiceEpochDayOrNull(raw: String): Long? {
    val iso = invoiceDayOrNull(raw) ?: return null
    return runCatching { java.time.LocalDate.parse(iso).toEpochDay() }.getOrNull()
}

/**
 * The list order: newest invoice date first.
 *
 * An invoice whose date cannot be read sorts LAST, explicitly rather than by
 * accident of what an unparseable string happens to compare as. `sortedWith` is
 * stable, so those rows keep the order the query delivered them in instead of
 * being shuffled into a new arbitrary one on every recomposition.
 *
 * Extracted from the inline lambda it used to be so that it is reachable from a
 * unit test at all, the same reason the facet helpers above are `internal`.
 */
internal fun invoicesByDateDesc(invoices: List<Invoice>): List<Invoice> =
    invoices.sortedWith(compareByDescending<Invoice> { invoiceSortDayOrNull(it) ?: Long.MIN_VALUE })

/** Whole days the invoice is past due, or null if not computable. */
private fun daysOverdue(i: Invoice, todayIso: String): Int? {
    val due = invoiceDayOrNull(i.dueDate) ?: return null
    return runCatching {
        val d = java.time.LocalDate.parse(due)
        val t = java.time.LocalDate.parse(todayIso)
        java.time.temporal.ChronoUnit.DAYS.between(d, t).toInt().takeIf { it > 0 }
    }.getOrNull()
}

/**
 * #1258: the list row's date line, read off the STORED state like the web
 * list's (`src/screens/Invoices.tsx`). "paid <date>" only for a PAID invoice;
 * a cancelled, credit, redeemed or zero row with a date reads "dated <date>",
 * because "paid" claims a payment. The old fallback printed "paid" under every
 * row that was not an open bill.
 */
internal fun invoiceRowDateLine(invoice: Invoice, todayIso: String): String {
    val state = invoiceStateOrNull(invoice)
    // #1976: "Due Nov 1, 2026, now past due" replaces "12 days overdue".
    val pastDue = com.tribetails.auntieos.domain.invoicePastDueLine(invoice, todayIso)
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
/** Compact USD formatting from a Double total: "$1,280" / "$1,280.50". */
private fun formatMoney(amount: Double): String = com.tribetails.auntieos.domain.formatUsdCompact(amount)

/**
 * "Jul 2", or "Jul 2, 2025" when it is not this year (#1599: a paid row from a
 * past year read as this summer). Echoes the input when it has no date in it.
 */
private fun humanizeDate(date: String, todayIso: String): String {
    val iso = invoiceDayOrNull(date) ?: return date
    return visitDayLabel(iso, todayIso)
}

private fun nowDateIso(): String =
    runCatching { java.time.LocalDate.now().toString() }.getOrDefault("9999-12-31")

internal fun matchesFilter(i: Invoice, filter: InvoiceFilter, todayIso: String): Boolean = when (filter) {
    InvoiceFilter.All -> true
    InvoiceFilter.Open -> invoiceIsOutstanding(i)
    InvoiceFilter.Overdue -> invoiceIsOverdue(i, todayIso)
    InvoiceFilter.Paid -> invoiceIsPaid(i)
    InvoiceFilter.Draft -> invoiceIsDraft(i)
    InvoiceFilter.Quote -> invoiceIsQuote(i)
    // Credit also takes `redeemed`, as on web.
    InvoiceFilter.Credit -> invoiceStateOrNull(i).let { it == InvoiceState.CREDIT || it == InvoiceState.REDEEMED }
}
private fun matchesQuery(i: Invoice, query: String): Boolean {
    if (query.isBlank()) return true
    val q = query.trim().lowercase()
    return i.invoiceNumber.lowercase().contains(q) ||
        i.kinfolkName.lowercase().contains(q) ||
        i.client.lowercase().contains(q) ||
        com.tribetails.auntieos.domain.moneyTextMatches(formatMoney(i.total), q)
}

/** A household facet option (spec 16.2). Empty [id] = "All households" sentinel. */
internal data class HouseholdFacet(val id: String, val name: String)
internal val ALL_HOUSEHOLDS = HouseholdFacet("", "All households")

/** Distinct households on the invoices, "All households" first then name-sorted. Pure; tested. */
internal fun householdFacets(invoices: List<Invoice>): List<HouseholdFacet> {
    val byId = invoices
        .filter { it.kinfolkId.isNotBlank() }
        .associate { it.kinfolkId to it.kinfolkName.ifBlank { it.client.ifBlank { "Unnamed household" } } }
    return listOf(ALL_HOUSEHOLDS) + byId.map { HouseholdFacet(it.key, it.value) }.sortedBy { it.name.lowercase() }
}

/** True when [facet] is "All households" or the invoice belongs to the picked household. */
internal fun matchesHouseholdFacet(i: Invoice, facet: HouseholdFacet): Boolean =
    facet.id.isBlank() || i.kinfolkId == facet.id

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun InvoicesScreen(
    viewModel: AdminDataViewModel = viewModel(),
    onBack: () -> Unit,
    onOpenDetail: (invoiceId: String) -> Unit = {},
    // #408: the composer's bound rows route to the visit they bill for, because
    // the way to change a bound line's money is to change the visit.
    onOpenVisit: (sessionId: String) -> Unit = {},
    composeQuoteFor: String? = null,
    /** #2899: lands on the Open tab, the invoices Home's Outstanding counts. */
    startOnOpen: Boolean = false,
) {
    val invoices by viewModel.invoices.collectAsState()
    val isLoading by viewModel.isLoading.collectAsState()
    val error by viewModel.error.collectAsState()
    val kinfolk by viewModel.kinfolkDirectory.collectAsState()
    val actionMessage by viewModel.invoiceActionMessage.collectAsState()
    val remindingIds by viewModel.remindingInvoiceIds.collectAsState()

    LaunchedEffect(Unit) {
        viewModel.loadInvoices()
        viewModel.loadKinfolkDirectory()
    }

    val todayIso = remember { nowDateIso() }

    var filter by remember { mutableStateOf(if (startOnOpen) InvoiceFilter.Open else InvoiceFilter.All) }
    var query by remember { mutableStateOf("") }
    var household by remember { mutableStateOf(ALL_HOUSEHOLDS) }
    // Archived invoices are HIDDEN by default, matching the web. Three states:
    // hide them, show them alongside, show only them.
    var archived by remember { mutableStateOf(ArchivedMode.Hide) }
    /** #1609: the row send waiting on its confirm, and which send it is. */
    var rowSendConfirm by remember { mutableStateOf<Pair<Invoice, String>?>(null) }
    var showComposer by remember { mutableStateOf(false) }
    // #1966: New invoice starts on the Payment terms setting; read it each time the composer opens.
    val invoiceTermsSetting by viewModel.invoiceTermsSetting.collectAsState()
    LaunchedEffect(showComposer) { if (showComposer) viewModel.loadInvoiceTermsSetting() }
    // ONE COMPOSER, ONE BUTTON (#408). A quote is an invoice in QUOTE status, so
    // the kind is a field inside the dialog rather than a second CTA the operator
    // has to choose between before seeing what the work looks like. This is only
    // which kind the dialog OPENS on.
    var composerKind by remember { mutableStateOf(InvoiceCreateKind.INVOICE) }
    // N1: a notification routed here to compose a quote; open the composer in
    // quote mode preselected to that household.
    var quoteSeedKinfolkId by remember { mutableStateOf("") }
    // The create is in flight, and the dialog stays open with the form intact
    // until the server has actually written something.
    var creating by remember { mutableStateOf(false) }
    var createError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(composeQuoteFor) {
        val kid = composeQuoteFor
        if (!kid.isNullOrBlank()) {
            quoteSeedKinfolkId = kid
            composerKind = InvoiceCreateKind.QUOTE
            showComposer = true
        }
    }

    AuntieScreenScaffold(title = "Invoices", onBack = onBack) {
        AuntiePullRefresh(
            isRefreshing = isLoading,
            onRefresh = { viewModel.loadInvoices() },
        ) {
            LazyColumn(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 16.dp),
                contentPadding = PaddingValues(vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space4),
            ) {
                item {
                    DenScreenHeading(
                        kicker = railKicker(RailScreen.INVOICES),
                        title = "Getting",
                        accentTail = "paid.",
                        trailing = {
                            HeaderCtas(
                                onNewInvoice = {
                                    composerKind = InvoiceCreateKind.INVOICE
                                    quoteSeedKinfolkId = ""
                                    createError = null
                                    showComposer = true
                                },
                            )
                        },
                    )
                }

                // Loud confirmation for a per-row action (reminder / draft sent /
                // receipt). Errors render in the Error banner below via [error].
                actionMessage?.let { msg ->
                    item {
                        AuntieBanner(
                            tone = AuntieBannerTone.Success,
                            title = msg,
                            icon = Lucide.ReceiptText,
                            onDismiss = { viewModel.clearInvoiceActionMessage() },
                        ) {}
                    }
                }

                when {
                    // Fail loud: surface the VM stream error as a dismiss-less Error banner.
                    error != null -> item {
                        AuntieBanner(
                            tone = AuntieBannerTone.Error,
                            title = "Couldn't load invoices",
                            icon = Lucide.ReceiptText,
                        ) {
                            Text(
                                error ?: "",
                                style = AuntieTheme.typography.bodySmall,
                                color = AuntieTheme.colors.textDim,
                            )
                        }
                    }

                    isLoading && invoices.isEmpty() -> item {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            repeat(4) { ShimmerCard(height = 96) }
                        }
                    }

                    invoices.isEmpty() -> item { EmptyState() }

                    else -> {
                        val sorted = invoicesByDateDesc(invoices)
                        val households = householdFacets(invoices)
                        if (household !in households) household = ALL_HOUSEHOLDS

                        // THE ARCHIVE FACET IS LIST-WIDE, NOT A TAB. It decides
                        // which invoices this screen is ABOUT, so the summary
                        // tiles below are computed from the SURVIVORS rather than
                        // from the raw list. An archived invoice counted into
                        // Outstanding would be money the operator has already
                        // decided to stop chasing, and one counted into Billed
                        // would contradict what the web reports for the same week.
                        //
                        // Applied IN MEMORY, and it must stay that way:
                        // `whereEqualTo("archivedAt", null)` matches only
                        // documents that HAVE the field, and every invoice
                        // predating Task 5.1 lacks it, so a server predicate would
                        // return zero rows and raise no error at all.
                        val inScope = sorted.filter { archivedAllows(archived, it) }
                        val archivedHidden = sorted.size - inScope.size

                        val visible = inScope.filter {
                            matchesFilter(it, filter, todayIso) &&
                                matchesQuery(it, query) &&
                                matchesHouseholdFacet(it, household)
                        }

                        item { SummaryStrip(inScope, todayIso) }

                        item {
                            FilterRow(
                                selected = filter,
                                onSelect = { filter = it },
                                query = query,
                                onQueryChange = { query = it },
                                households = households,
                                household = household,
                                onHousehold = { household = it },
                                archived = archived,
                                onArchived = { archived = it },
                            )
                        }

                        item {
                            DenPanel(
                                title = "Invoices",
                                detail = invoiceListSubtitle(visible.size, inScope.size, archivedHidden, archived),
                            ) {
                                if (visible.isEmpty()) {
                                    // #2008: name the search or the tab, and offer the next step.
                                    AuntieEmptyState(
                                        title = invoiceNoMatchTitle(query, filter, household.name.takeIf { household.id.isNotBlank() }.orEmpty()),
                                        icon = Lucide.ReceiptText,
                                        compact = true,
                                        action = {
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
                                        onOpenDetail = onOpenDetail,
                                        onReceipt = { viewModel.generateReceipt(it.id) },
                                        // #1609: both confirm first, naming who the send reaches.
                                        onSendReminder = { rowSendConfirm = it to "reminder" },
                                        onSendDraft = { rowSendConfirm = it to "reviewSend" },
                                        remindingIds = remindingIds,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // #1609: the row's household sends confirm first, naming the person and channel.
    rowSendConfirm?.let { (invoice, action) ->
        var preview by remember(invoice.id, action) { mutableStateOf<String?>(null) }
        LaunchedEffect(invoice.id, action) {
            preview = viewModel.invoiceNoticePreviewSentence(invoice.id, action)
        }
        val quoteSend = action != "reminder" && com.tribetails.auntieos.domain.isQuoteDraft(invoice)
        com.tribetails.auntieos.ui.components.AuntieDialog(
            visible   = true,
            title     = when {
                action == "reminder" -> "Send a payment reminder?"
                quoteSend -> "Send this quote?"
                else -> "Send this draft?"
            },
            onDismiss = { rowSendConfirm = null },
            footer = {
                GhostButton(label = "Cancel", onClick = { rowSendConfirm = null })
                PrimaryButton(
                    label   = when {
                        action == "reminder" -> "Send reminder"
                        quoteSend -> "Send quote"
                        else -> "Review and send"
                    },
                    onClick = {
                        rowSendConfirm = null
                        if (action == "reminder") viewModel.sendInvoiceReminder(invoice.id)
                        else viewModel.reviewAndSendDraftInvoice(invoice)
                    },
                )
            },
        ) {
            androidx.compose.material3.Text(
                text  = preview ?: "Checking who this reaches…",
                style = AuntieTheme.typography.bodySmall,
                color = AuntieTheme.colors.textPrimary,
            )
        }
    }

    NewInvoiceDialog(
        visible = showComposer,
        kinfolk = kinfolk,
        todayIso = todayIso,
        initialKind = composerKind,
        initialKinfolkId = quoteSeedKinfolkId,
        submitting = creating,
        submitError = createError,
        termsSetting = invoiceTermsSetting,
        onRetryTermsSetting = { viewModel.loadInvoiceTermsSetting() },
        onDismiss = { showComposer = false; quoteSeedKinfolkId = ""; createError = null },
        onOpenVisit = { sessionId -> showComposer = false; onOpenVisit(sessionId) },
        loadUninvoiced = { kinfolkId, from, to -> viewModel.loadUninvoicedSessions(kinfolkId, from, to) },
        setDoNotInvoice = { ids, doNotInvoice, reason ->
            viewModel.setSessionDoNotInvoice(ids, doNotInvoice, reason)
        },
        onConfirm = { request ->
            creating = true
            createError = null
            viewModel.composeInvoice(request) { result ->
                creating = false
                result
                    .onSuccess { invoiceId ->
                        // LAND ON THE INVOICE. Creating one and being dropped back
                        // on a list is how an operator ends up hunting for the row
                        // they just made in order to check it.
                        showComposer = false
                        quoteSeedKinfolkId = ""
                        onOpenDetail(invoiceId)
                    }
                    .onFailure { throwable ->
                        createError = throwable.message ?: "The server refused this invoice."
                    }
            }
        },
    )
}

/**
 * The header CTA. ONE BUTTON, not two (#408): a quote is an invoice in QUOTE
 * status, which is what the status filters here have always said, so the kind is
 * chosen inside the composer once the operator can see the household's work.
 */
@Composable
private fun HeaderCtas(onNewInvoice: () -> Unit) {
    val c = AuntieTheme.colors
    Row(horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space2)) {
        PrimaryButton(
            label = "New invoice",
            onClick = onNewInvoice,
            leading = {
                Icon(
                    imageVector = Lucide.Plus,
                    contentDescription = null,
                    tint = c.background,
                    modifier = Modifier.height(16.dp),
                )
            },
        )
    }
}

/** #1570: open invoices whose due date names no day; none of them can be counted overdue. */
internal fun unreadableDueOpenCount(invoices: List<Invoice>): Int =
    invoices.count { invoiceStateOrNull(it) == InvoiceState.OPEN && isUnreadableDueDate(it.dueDate) }
/**
 * The Overdue card's line: who is worst and by how long, and (#1570) how many
 * open invoices carry a due date that cannot be read, because "all clear" over
 * an invoice the app could not date is the silent skip the walk found.
 */
internal fun overdueCaptionFor(invoices: List<Invoice>, todayIso: String): String {
    val worst = invoices.filter { invoiceIsOverdue(it, todayIso) }.maxByOrNull { daysOverdue(it, todayIso) ?: 0 }
    val worstLine = worst?.let {
        val who = it.kinfolkName.ifBlank { it.client.ifBlank { "a kinfolk" } }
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
    val outstanding = invoices.filter { invoiceIsOutstanding(it) }
    val outstandingTotal = outstanding.sumOf { it.amountDue }
    val billedTotal = invoiceBilledTotal(invoices)
    val overdueInvoices = invoices.filter { invoiceIsOverdue(it, todayIso) }
    val overdueCount = overdueInvoices.size

    val overdueCaption = overdueCaptionFor(invoices, todayIso)
    val unreadableDue = unreadableDueOpenCount(invoices)

    // Stacked vertically for phone width (web lays these three across a row).
    Column(verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3)) {
        StatCard(
            label = "Outstanding",
            value = formatMoney(outstandingTotal),
            trend = "across ${outstanding.size} invoice${if (outstanding.size == 1) "" else "s"}",
            tone = if (outstandingTotal > 0.0) AuntieStatusTone.Orange else AuntieStatusTone.Success,
            feature = outstandingTotal > 0.0,
            modifier = Modifier.fillMaxWidth(),
        )
        // Honest, computable "Billed total": there is no paidDate on Invoice, so a
        // month-bounded "paid this month" figure can't be derived without faking it.
        StatCard(
            label = "Billed total",
            value = formatMoney(billedTotal),
            trend = "sent invoices on the books",
            tone = AuntieStatusTone.Teal,
            modifier = Modifier.fillMaxWidth(),
        )
        StatCard(
            label = "Overdue",
            value = "$overdueCount",
            trend = overdueCaption,
            tone = if (overdueCount > 0 || unreadableDue > 0) AuntieStatusTone.Error else AuntieStatusTone.Muted,
            feature = overdueCount > 0,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun FilterRow(
    selected: InvoiceFilter,
    onSelect: (InvoiceFilter) -> Unit,
    query: String,
    onQueryChange: (String) -> Unit,
    households: List<HouseholdFacet>,
    household: HouseholdFacet,
    onHousehold: (HouseholdFacet) -> Unit,
    archived: ArchivedMode,
    onArchived: (ArchivedMode) -> Unit,
) {
    // Stacked vertically for phone width: chips, then household facet, then search.
    Column(verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3)) {
        // Seven tabs do not fit a phone row, so the row scrolls sideways.
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space2),
        ) {
            InvoiceFilter.entries.forEach { f ->
                AuntieChip(
                    selected = selected == f,
                    onClick = { onSelect(f) },
                    label = f.label,
                )
            }
        }
        // Kinfolk facet (spec 16.2): pin the list to one household. Shown only when
        // there is more than one household to choose between.
        if (households.size > 2) {
            AuntieDropdownField(
                value = household,
                options = households,
                onSelect = onHousehold,
                displayText = { it.name },
                label = "Household",
                modifier = Modifier.fillMaxWidth(),
            )
        }
        // Archive facet. Always shown, unlike the household one: the operator
        // needs a way back to an invoice they archived even when there is only
        // one household, and a hidden control is how an archive becomes a
        // one-way door.
        AuntieDropdownField(
            value = archived,
            options = ArchivedMode.entries,
            onSelect = onArchived,
            displayText = { it.label },
            label = "Archived",
            modifier = Modifier.fillMaxWidth(),
        )
        AuntieSearchField(
            value = query,
            onValueChange = onQueryChange,
            placeholder = "Search invoice #, kinfolk, or amount...",
            onClear = { onQueryChange("") },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun InvoiceList(
    invoices: List<Invoice>,
    todayIso: String,
    onOpenDetail: (invoiceId: String) -> Unit,
    onReceipt: (Invoice) -> Unit,
    onSendReminder: (Invoice) -> Unit,
    onSendDraft: (Invoice) -> Unit,
    remindingIds: Set<String> = emptySet(),
) {
    Column {
        invoices.forEachIndexed { idx, invoice ->
            InvoiceRow(
                invoice,
                todayIso = todayIso,
                onOpenDetail = onOpenDetail,
                onReceipt = onReceipt,
                onSendReminder = onSendReminder,
                onSendDraft = onSendDraft,
                reminding = invoice.id in remindingIds,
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

@Composable
private fun InvoiceRow(
    invoice: Invoice,
    todayIso: String,
    onOpenDetail: (invoiceId: String) -> Unit,
    onReceipt: (Invoice) -> Unit,
    onSendReminder: (Invoice) -> Unit,
    onSendDraft: (Invoice) -> Unit,
    reminding: Boolean = false,
) {
    val c = AuntieTheme.colors
    val state = invoiceStateOrNull(invoice)
    val overdue = invoiceIsOverdue(invoice, todayIso)

    // Every chip is a positive read of the STORED state. The old `else ->
    // "Paid"` fallback labelled a credit, a cancelled invoice, and a $0 row as
    // PAID, which is the same negation defect the gating below fixes. A doc
    // with no recognizable stamp shows its raw stored string: fail-soft, and
    // never a re-derivation from the money.
    // #1976 (ruling 2026-12-01): the words the MyTribe portal shows the
    // household: PAST DUE first, then PART PAID, both refinements of Open.
    val partPaid = com.tribetails.auntieos.domain.invoicePartPaid(invoice)
    val (statusLabel, statusTone) = if (overdue) {
        "Past due" to AuntieStatusTone.Error
    } else if (partPaid != null) {
        "Part paid" to AuntieStatusTone.Purple
    } else {
        when (state) {
            // A quote the household turned down keeps QUOTE status (issue #385:
            // `cancelled` would mean the office withdrew it), so the label is
            // what tells a dead quote from one still out for an answer.
            InvoiceState.QUOTE ->
                if (invoiceQuoteDecision(invoice) == QuoteDecision.DENIED) {
                    "Quote declined" to AuntieStatusTone.Muted
                } else {
                    "Quote" to AuntieStatusTone.Purple
                }
            InvoiceState.DRAFT -> "Draft" to AuntieStatusTone.Muted
            InvoiceState.CANCELLED -> "Cancelled" to AuntieStatusTone.Muted
            InvoiceState.CREDIT -> "Credit" to AuntieStatusTone.Teal
            InvoiceState.REDEEMED -> "Redeemed" to AuntieStatusTone.Muted
            InvoiceState.ZERO -> "Zero" to AuntieStatusTone.Muted
            InvoiceState.WRITTEN_OFF -> "Written off" to AuntieStatusTone.Muted
            InvoiceState.OPEN -> "Open" to AuntieStatusTone.Orange
            InvoiceState.PAID -> "Paid" to AuntieStatusTone.Success
            null -> invoice.status.trim().ifBlank { "No status" } to AuntieStatusTone.Muted
        }
    }
    val amountColor = statusTone.color(c)

    // Stacked vertically for phone width: identity row up top, then the meta line,
    // then amount + status + action. (The web spec lays all four across one row.)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onOpenDetail(invoice.id) }
            .padding(
                horizontal = AuntieTheme.dims.space2,
                vertical = AuntieTheme.dims.space4,
            ),
        verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3),
    ) {
        // Top: invoice number (mono) + kinfolk avatar + name.
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3),
        ) {
            AuntieAvatar(
                initials = invoice.kinfolkName.ifBlank { invoice.client },
                gradientSeed = invoice.kinfolkId.ifBlank { invoice.kinfolkName },
                size = 40.dp,
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = invoice.kinfolkName.ifBlank { invoice.client.ifBlank { "Unknown" } },
                    style = AuntieTheme.typography.titleSmall,
                    color = c.textPrimary,
                )
                val secondary = invoice.client.takeIf { it.isNotBlank() && it != invoice.kinfolkName }
                if (secondary != null) {
                    Text(secondary, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    text = "invoice",
                    style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                    color = c.textDim,
                )
                Text(
                    text = invoiceNumberLabel(invoice.invoiceNumber),
                    style = AuntieTheme.typography.mono.copy(fontWeight = FontWeight.Medium),
                    color = c.textPrimary,
                )
            }
        }

        // Meta: humanized due / paid line (past due included) + linked visits.
        val line1 = invoiceRowDateLine(invoice, todayIso)
        Text(
            line1,
            style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
            color = if (overdue) c.error else c.textDim,
        )
        // #1976: what came in on a part-paid invoice, the portal's words, then
        // what is left, the same line the web admin's row reads.
        if (partPaid != null) {
            Text(
                "${com.tribetails.auntieos.domain.invoicePartPaidLine(partPaid.paidCents, invoice.total)}, " +
                    "${com.tribetails.auntieos.domain.formatCentsUsd(partPaid.remainingCents)} still owed",
                style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                color = c.textDim,
            )
        }
        // #832: when the household was last chased about this bill, visible
        // before the operator presses Send reminder rather than only after.
        if (InvoiceAction.SEND_REMINDER in invoiceActionsFor(state)) {
            Text(
                text = com.tribetails.auntieos.domain.reminderListLine(
                    invoice.reminderNotifiedAtMs,
                    invoice.reminderNotifiedAppOnly,
                    invoice.reminderHeldAtMs,
                ),
                style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                color = c.textDim,
            )
        }
        val visitCount = invoice.sessionIds.size
        if (visitCount > 0) {
            Text(
                text = "linked to $visitCount visit${if (visitCount == 1) "" else "s"}",
                style = AuntieTheme.typography.mono.copy(fontSize = 11.sp),
                color = c.accent,
            )
        }

        // Bottom: amount + status pill + action.
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3),
        ) {
            Text(
                text = formatMoney(invoice.total),
                style = AuntieTheme.typography.titleLarge,
                color = amountColor,
            )
            AuntieStatusPill(label = statusLabel, tone = statusTone, mono = true)
            // A DISPUTED ROW LOOKS EXACTLY LIKE A SETTLED ONE WITHOUT THIS. A
            // chargeback deliberately leaves `status: paid` and `amountDue: 0`
            // alone, so the row keeps its green PAID pill while the money is
            // being pulled back out of the Stripe balance.
            //
            // It sits BESIDE the state pill rather than replacing it: a dispute
            // is not one of the eight stamped invoice states, and re-labelling
            // the row would be classifying, which no client does.
            //
            // OPEN DISPUTES ONLY. Nothing ever clears `disputeStatus` — the
            // contest happened and stays on record — so marking every invoice
            // that carries one would put a permanent badge on every invoice ever
            // disputed and won. A marker that never goes away is one the eye
            // stops seeing, which would cost exactly the row this exists for.
            // The won history lives on the detail screen, where it is read on
            // purpose rather than scanned past.
            if (invoiceDisputeOrNull(invoice)?.open == true) {
                AuntieStatusPill(label = "Disputed", tone = AuntieStatusTone.Error, mono = true)
            }
            // #2087: BESIDE the Draft pill, for the same reason: it really is a
            // draft the household cannot see, and it goes out as a quote.
            val quoteDraft = com.tribetails.auntieos.domain.isQuoteDraft(invoice)
            if (quoteDraft) {
                AuntieStatusPill(label = "Quote", tone = AuntieStatusTone.Purple, mono = true)
            }
            Spacer(Modifier.weight(1f))
            RowAction(
                // #2168: an archived draft's row offers no Review & send.
                actions = invoiceActionsOffered(state, com.tribetails.auntieos.domain.invoiceIsArchived(invoice)),
                onReceipt = { onReceipt(invoice) },
                onSendReminder = { onSendReminder(invoice) },
                onSendDraft = { onSendDraft(invoice) },
                reminding = reminding,
                quoteDraft = quoteDraft,
            )
        }
    }
}

/**
 * Per-row action button, chosen from the SHARED action set (domain/
 * InvoiceActions.kt) so a row can never offer an action the detail screen
 * withholds, or the reverse. Every variant fires a live callable: a draft
 * reviews and sends (reviewAndSendDraftInvoice), an unpaid invoice sends an
 * on-demand reminder (sendInvoiceReminder), and a paid one generates a receipt
 * (generateReceipt). No control is a dead button.
 *
 * The old version branched on three booleans with `else -> Receipt`, so a
 * quote was the only row without an action and everything unclassified, a
 * credit, a cancelled invoice, a $0 row, got a Receipt button it had no
 * business offering. A state with no available action now renders nothing;
 * the row itself is still tappable through to the detail screen.
 *
 * RECORD_PAYMENT is intentionally absent here: recording a payment needs the
 * amount/method/reference dialog, which lives on the detail screen.
 */
@Composable
private fun RowAction(
    actions: List<InvoiceAction>,
    onReceipt: () -> Unit,
    onSendReminder: () -> Unit,
    onSendDraft: () -> Unit,
    reminding: Boolean = false,
    /** #2087: a quote saved unsent, whose send makes it a Quote. */
    quoteDraft: Boolean = false,
) {
    val c = AuntieTheme.colors
    when {
        InvoiceAction.REVIEW_AND_SEND in actions ->
            PrimaryButton(label = if (quoteDraft) "Send quote" else "Review & send", onClick = onSendDraft)
        // Pessimistic (#832): busy and disabled until the server answers.
        InvoiceAction.SEND_REMINDER in actions -> PrimaryButton(
            label = if (reminding) "Sending…" else "Send reminder",
            onClick = { if (!reminding) onSendReminder() },
            enabled = !reminding,
            leading = {
                Icon(
                    imageVector = Lucide.Bell,
                    contentDescription = null,
                    tint = c.background,
                    modifier = Modifier.height(14.dp),
                )
            },
        )
        InvoiceAction.GENERATE_RECEIPT in actions -> GhostButton(label = "Receipt", onClick = onReceipt)
        // Quote, cancelled, credit, zero: nothing to offer from a list row.
        else -> Unit
    }
}

@Composable
private fun EmptyState() {
    AuntieEmptyState(
        title = "No invoices on the books yet",
        message = "Tap New invoice up top to create the first one. Outstanding sit on top, paid tuck beneath.",
        icon = Lucide.ReceiptText,
    )
}

/**
 * #1609: the row's number, or "No number" in words rather than "#(none)".
 * #2917: a "#" kept in the number itself is dropped, so no row reads "##1026".
 */
internal fun invoiceNumberLabel(number: String): String =
    number.trim().trimStart('#').trim().let { if (it.isEmpty()) "No number" else "#$it" }
