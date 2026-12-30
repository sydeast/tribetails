package com.kinfolk.portal.screens.invoices

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kinfolk.portal.components.GlassCard
import com.kinfolk.portal.components.KinButton
import com.kinfolk.portal.components.KinGhostButton
import com.kinfolk.portal.components.KinCalendarBadge
import com.kinfolk.portal.components.KinSpinner
import com.kinfolk.portal.components.KinTintPill
import com.kinfolk.portal.components.ScreenHeader
import com.kinfolk.portal.nav.isWideShell
import com.kinfolk.portal.portal.CreditTarget
import com.kinfolk.portal.portal.Invoice
import com.kinfolk.portal.portal.InvoiceStatus
import com.kinfolk.portal.portal.QuoteDecision
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.theme.KinfolkBrand
import com.kinfolk.portal.theme.KinfolkGradients
import com.kinfolk.portal.theme.KinfolkShapes
import com.kinfolk.portal.theme.KinfolkSpacing
import com.kinfolk.portal.theme.LocalKinfolkTypography
import com.kinfolk.portal.util.calendarBadgeFromLabel
import com.kinfolk.portal.util.formatUsd
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.todayIn
import kotlin.time.Clock

/**
 * Invoices list, styled per ui-ideas/mytribe-invoices-2026-05-31.html: serif
 * page head, teal-to-purple Account Balance hero, glass section cards (Open
 * Invoices / Paid History) with calendar-tile rows and tinted status chips,
 * and the Credits aside. Wide (>= 880dp, shell breakpoint): two columns
 * 1.6fr/1fr like Home; narrow: one column.
 *
 * Detail selection stays lifted into nav: tapping a card emits
 * [onOpenInvoice] (id) and the host routes to InvoiceDetailRoute. The screen
 * still owns its list + pay/redeem state via the shared controller, which the
 * detail destination reuses so pay/redeem side-effects survive across nav.
 */
@Composable
fun InvoicesScreen(
    familyName: String,
    kinfolkId: String,
    portalApi: PortalApi,
    onOpenInvoice: (String) -> Unit = {},
    controller: InvoicesController = rememberInvoicesController(kinfolkId, portalApi),
    /**
     * ISSUE #1039: the signed-in viewer's own uid, so a decided quote's row
     * can say "You accepted/declined this" only when the viewer is the one
     * who actually did. Null renders every decided quote's row with the
     * actor's name (or neutral wording) instead of guessing "You" — the same
     * fallback an unauthenticated read would need.
     */
    viewerUid: String? = null,
) {
    val type = LocalKinfolkTypography.current
    val data = controller.data
    val error = controller.error
    val statusBanner = controller.statusBanner
    val scope = rememberCoroutineScope()

    LaunchedEffect(kinfolkId) { controller.reload() }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val wide = isWideShell(maxWidth.value)
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
        ) {
            // Page head (mockup hero-greet): mono kicker + serif title.
            Column(modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l)) {
                Text("BILLING", style = type.sansMeta.copy(color = KinfolkBrand.KinfolkOrange))
                Spacer(Modifier.height(KinfolkSpacing.xs))
                Text(
                    buildAnnotatedString {
                        append("Your ")
                        withStyle(SpanStyle(color = KinfolkBrand.PackPink)) { append("invoices") }
                        append(" and balance.")
                    },
                    style = type.heritageDisplay.copy(fontWeight = FontWeight.Normal),
                )
            }

            // Account balance hero — always visible when positive.
            if (data != null) {
                AccountBalanceHero(data.accountBalanceCents)
            }

            val mainColumn: @Composable () -> Unit = {
                OpenInvoicesCard(
                    data = controller.data,
                    error = error,
                    payingId = controller.paying,
                    checkingId = controller.checkingPayment,
                    notCheckedId = controller.paymentNotChecked,
                    beingRecordedId = controller.paymentBeingRecorded,
                    payErrorFor = controller::payErrorFor,
                    refreshing = controller.refreshing,
                    onRetry = { if (!controller.refreshing) scope.launch { controller.reload() } },
                    onPay = { controller.startPay(it) },
                    onCheckAgain = { controller.checkPaymentAgain(it.id) },
                    onOpenInvoice = onOpenInvoice,
                    viewerUid = viewerUid,
                )
                PaidHistoryCard(
                    data = controller.data,
                    error = error,
                    onOpenInvoice = onOpenInvoice,
                )
            }

            val asideColumn: @Composable () -> Unit = {
                CreditHistorySection(controller.creditHistory)
                if (data?.credits?.isNotEmpty() == true) {
                    GlassCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(KinfolkSpacing.m)) {
                        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m)) {
                            SectLabel("Credits")
                            data!!.credits.forEachIndexed { i, inv ->
                                if (i > 0) RowDivider()
                                CreditEntry(
                                    invoice = inv,
                                    redeeming = controller.redeeming == inv.id,
                                    onRedeem = { tgt -> controller.startRedeem(inv, tgt) },
                                    onClick = { onOpenInvoice(inv.id) },
                                )
                            }
                            if (statusBanner != null) {
                                Text(statusBanner, style = type.sansLabel.copy(color = KinfolkBrand.KinTeal))
                            }
                        }
                    }
                }
            }

            if (wide) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                    horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.l),
                    verticalAlignment = Alignment.Top,
                ) {
                    Column(modifier = Modifier.weight(1.6f), verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m)) {
                        mainColumn()
                    }
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m)) {
                        asideColumn()
                    }
                }
            } else {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                    verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
                ) {
                    mainColumn()
                    asideColumn()
                }
            }
            Spacer(Modifier.height(KinfolkSpacing.l))
        }
    }
}

// ---- Hero ----

/** Teal-to-purple balance hero (mockup `.balance`). Hidden when zero. */
@Composable
private fun AccountBalanceHero(balanceCents: Long) {
    val type = LocalKinfolkTypography.current
    if (balanceCents <= 0L) return
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = KinfolkSpacing.l)
            .clip(KinfolkShapes.card)
            .background(KinfolkGradients.tealToPurple)
            .padding(KinfolkSpacing.l),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            Text("Account Balance", style = type.sansMeta.copy(color = Color.White.copy(alpha = 0.92f)))
            Text(
                formatCents(balanceCents),
                style = type.heritageDisplay.copy(color = Color.White, fontSize = 44.sp, fontWeight = FontWeight.Normal),
            )
            Text(
                "What you can spend. Your Auntie applies it to an invoice for you.",
                style = type.sansBody.copy(color = Color.White.copy(alpha = 0.92f)),
            )
        }
    }
}

// ---- Section cards ----

@Composable
private fun OpenInvoicesCard(
    data: com.kinfolk.portal.portal.InvoicesResult?,
    error: String?,
    payingId: String?,
    checkingId: String?,
    notCheckedId: String?,
    beingRecordedId: String?,
    payErrorFor: (String) -> String?,
    refreshing: Boolean,
    onRetry: () -> Unit,
    onPay: (Invoice) -> Unit,
    onCheckAgain: (Invoice) -> Unit,
    onOpenInvoice: (String) -> Unit,
    viewerUid: String?,
) {
    GlassCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(KinfolkSpacing.m)) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            SectLabel("Open Invoices")
            // #2442: a list in hand whose later read failed keeps its rows
            // (the last copy read) and says the read failed, with a way to
            // read again, as the web portal does.
            if (data != null && error != null) {
                RefreshFailedLine(refreshing = refreshing, onRetry = onRetry)
            }
            when {
                // #2442: only a list with nothing to show is a list that
                // failed to load. A Pay that was refused prints its sentence
                // on its own row below and never takes the list away.
                data == null && error != null -> CardEmpty(title = "Couldn't load invoices", message = error)
                data == null -> Box(
                    modifier = Modifier.fillMaxWidth().padding(KinfolkSpacing.m),
                    contentAlignment = Alignment.Center,
                ) { KinSpinner() }
                data.open.isEmpty() -> CardEmpty(
                    title = "No open invoices",
                    message = "Quoted and pending invoices will appear here with payment options.",
                )
                else -> data.open.forEachIndexed { i, inv ->
                    if (i > 0) RowDivider()
                    OpenInvoiceRow(
                        invoice = inv,
                        paying = payingId == inv.id,
                        checking = checkingId == inv.id,
                        notChecked = notCheckedId == inv.id,
                        beingRecorded = beingRecordedId == inv.id,
                        payError = payErrorFor(inv.id),
                        onPay = { onPay(inv) },
                        onCheckAgain = { onCheckAgain(inv) },
                        onClick = { onOpenInvoice(inv.id) },
                        viewerUid = viewerUid,
                    )
                }
            }
        }
    }
}

@Composable
private fun PaidHistoryCard(
    data: com.kinfolk.portal.portal.InvoicesResult?,
    error: String?,
    onOpenInvoice: (String) -> Unit,
) {
    GlassCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(KinfolkSpacing.m), dim = true) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            SectLabel("Paid History")
            when {
                data == null && error == null -> Spacer(Modifier.height(KinfolkSpacing.s))
                data?.paid.isNullOrEmpty() -> CardEmpty(
                    title = "No paid invoices yet",
                    message = "Past payments and receipts will appear here.",
                )
                else -> data!!.paid.forEachIndexed { i, inv ->
                    if (i > 0) RowDivider()
                    PaidInvoiceRow(invoice = inv, onClick = { onOpenInvoice(inv.id) })
                }
            }
        }
    }
}

// ---- Rows ----

@Composable
private fun OpenInvoiceRow(
    invoice: Invoice,
    paying: Boolean,
    checking: Boolean,
    notChecked: Boolean,
    beingRecorded: Boolean,
    payError: String?,
    onPay: () -> Unit,
    onCheckAgain: () -> Unit,
    onClick: () -> Unit,
    viewerUid: String?,
) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(KinfolkShapes.cardSmall)
            .clickable { onClick() }
            .padding(horizontal = KinfolkSpacing.xs, vertical = KinfolkSpacing.s),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            KinCalendarBadge(calendarBadgeFromLabel(invoice.dueDate), accent = KinfolkBrand.KinfolkOrange)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    invoice.client ?: invoiceName(invoice),
                    style = type.sansBody.copy(fontWeight = FontWeight.SemiBold),
                )
                // With no client name the title is already the invoice's name: don't
                // repeat it; the due date below carries the meta line.
                if (invoice.client != null) {
                    Text(invoiceName(invoice), style = type.sansMeta)
                }
                Text(openRowMetaLabel(invoice, viewerUid), style = type.sansMeta)
                // #1976: what has been paid of a part-paid bill.
                invoicePartPaidLine(invoice)?.let { Text(it, style = type.sansMeta) }
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
                Text(formatUsd(invoice.amountDue), style = type.heritageTitle.copy(fontSize = 18.sp))
                StatusChip(invoice)
            }
        }
        // A QUOTE IS NOT A BILL, so it carries no Pay button. It used to: a
        // quote decoded as `Open` here, so the household was invited to pay a
        // proposal they had not agreed to (issue #385). Tapping the row opens
        // the detail screen, where the quote can be accepted or declined.
        // `offersPayment`, not `isPayable` alone: a paid invoice takes no payment
        // whatever its status label says (operator ruling 2026-09-27, docket Q5).
        if (offersPayment(invoice)) {
            // #2437: the server refused a Pay because a payment on this bill
            // is still being recorded. Its sentence goes above the held button.
            if (checking && beingRecorded) {
                Text(
                    PAYMENT_BEING_RECORDED,
                    style = type.sansMeta,
                    modifier = Modifier.fillMaxWidth().testTag("invoice-row-payment-being-recorded"),
                )
            }
            // #2366: held back while a payment just made is still landing.
            // #2402: and after a check that could not read the bill at all,
            // when the button checks again instead of paying.
            val action = openRowAction(checking = checking, notChecked = notChecked, paying = paying, amountDue = invoice.amountDue)
            KinButton(
                label = action.label,
                onClick = if (action.checksAgain) onCheckAgain else onPay,
                modifier = Modifier.fillMaxWidth(),
                enabled = action.enabled,
            )
        }
        // #2442: why this row's Pay did not open a checkout, in the server's
        // words, under the row it was tapped on. Drawn whatever the row now
        // offers: a refusal for a bill that turned out to be paid comes from
        // a row that no longer has a Pay button.
        if (payError != null) {
            Text(
                payError,
                style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                modifier = Modifier.fillMaxWidth().testTag("invoice-row-pay-error"),
            )
        }
    }
}

/** What an open row's button says and does. Pure, so every state is tested without drawing the row. */
internal data class OpenRowAction(val label: String, val enabled: Boolean, val checksAgain: Boolean)
/**
 * Checking wins: nothing can be tapped while the bill is being read. Then the
 * check that read nothing (#2402): the button checks again, and never pays on a
 * copy from before the payment. Only after both does the row offer Pay.
 */
internal fun openRowAction(checking: Boolean, notChecked: Boolean, paying: Boolean, amountDue: Double): OpenRowAction = when {
    checking -> OpenRowAction("Checking payment…", enabled = false, checksAgain = false)
    notChecked -> OpenRowAction("Check payment again", enabled = true, checksAgain = true)
    paying -> OpenRowAction("Opening checkout…", enabled = false, checksAgain = false)
    else -> OpenRowAction("Pay ${formatUsd(amountDue)}", enabled = amountDue > 0.0, checksAgain = false)
}
@Composable
private fun PaidInvoiceRow(invoice: Invoice, onClick: () -> Unit) {
    val type = LocalKinfolkTypography.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(KinfolkShapes.cardSmall)
            .clickable { onClick() }
            .padding(horizontal = KinfolkSpacing.xs, vertical = KinfolkSpacing.s),
        horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        KinCalendarBadge(calendarBadgeFromLabel(invoice.date), accent = KinfolkBrand.KinTeal)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                invoice.client ?: invoiceName(invoice),
                style = type.sansBody.copy(fontWeight = FontWeight.SemiBold),
            )
            // Same de-duplication as OpenInvoiceRow: the paid date is the meta.
            if (invoice.client != null) {
                Text(invoiceName(invoice), style = type.sansMeta)
            }
            // #1330: the day with its year, the same label the web portal shows.
            Text(paidRowMetaLabel(invoice), style = type.sansMeta)
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
            Text(formatUsd(invoice.total), style = type.heritageTitle.copy(fontSize = 18.sp))
            StatusChip(invoice)
        }
    }
}

@Composable
private fun CreditEntry(
    invoice: Invoice,
    redeeming: Boolean,
    onRedeem: (CreditTarget) -> Unit,
    onClick: () -> Unit,
) {
    val type = LocalKinfolkTypography.current
    val cents = invoice.creditAmountCents ?: 0L
    val redeemed = invoice.creditRedeemedAtMs != null
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(KinfolkShapes.cardSmall)
            .clickable { onClick() }
            .padding(horizontal = KinfolkSpacing.xs, vertical = KinfolkSpacing.s),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    invoice.client ?: invoiceName(invoice),
                    style = type.sansBody.copy(fontWeight = FontWeight.SemiBold),
                )
                Text("Credit • ${invoiceName(invoice)}", style = type.sansMeta)
            }
            KinTintPill(
                if (redeemed) "REDEEMED" else "CREDIT",
                if (redeemed) KinfolkBrand.FamilyPurple else KinfolkBrand.PackPink,
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Credit amount", style = type.sansLabel)
            Text(formatCents(cents), style = type.heritageTitle.copy(color = KinfolkBrand.KinTeal, fontSize = 18.sp))
        }
        if (redeemed) {
            val saved = savedCreditWords(invoice)
            saved.detail?.let { Text(it, style = type.sansMeta) }
            Text(saved.status, style = type.sansMeta.copy(color = KinfolkBrand.KinTeal))
        } else {
            // #1294: a credit counts only once it is saved; nothing applies it.
            Text("Save it to your account balance to spend it.", style = type.sansMeta)
            KinButton(
                label = if (redeeming) "Working…" else "Save to Account Balance",
                onClick = { onRedeem(CreditTarget.AccountBalance) },
                modifier = Modifier.fillMaxWidth(),
                enabled = !redeeming,
            )
        }
    }
}

// ---- Shared bits ----

/** What the portal says about a credit the household saved to its balance. */
internal data class SavedCreditWords(
    val status: String,
    /** Where the money is now, or null when the record does not say it went to the balance. */
    val detail: String?,
)

/**
 * #2922: a saved credit is spent like any other balance, and the card went on
 * saying "Saved to Account Balance" after it was gone. The server says what is
 * left of it, the figure the account credit history shows, whose word for a
 * spent one is "All applied". A server that does not say gets a sentence about
 * the past, which stays true. Mirrors the web portal's `savedCreditWords`.
 */
internal fun savedCreditWords(invoice: Invoice): SavedCreditWords {
    when (invoice.creditTarget) {
        CreditTarget.AccountBalance -> Unit
        CreditTarget.OriginalPaymentMethod -> return SavedCreditWords("Returned to Original Payment Method", null)
        null -> return SavedCreditWords("Redeemed", null)
    }
    val status = "Saved to Account Balance"
    val left = invoice.creditRemainingCents
        ?: return SavedCreditWords(status, "It was saved to your account balance.")
    return when {
        left <= 0L -> SavedCreditWords("All applied", "It has all been used on your invoices.")
        left >= (invoice.creditAmountCents ?: 0L) -> SavedCreditWords(status, "It is in your account balance.")
        else -> SavedCreditWords(status, "${formatCents(left)} of it is left in your account balance.")
    }
}

/**
 * ISSUE #1039: who to name in "___ accepted/declined this [quote]".
 *
 * A SECONDARY with billing access can answer a quote as of
 * D-2026-09-28-BILLING-ACCESS-PAYS, so the signed-in viewer is not always the
 * one who did — this used to be hardcoded "You" no matter who was looking at
 * the screen, which told the PRIMARY they had answered a quote their
 * household-mate actually decided.
 *
 *   - [viewerUid] matches the stored actor -> "You"
 *   - it does not, but a name was stored   -> that name
 *   - no name stored                       -> null
 *
 * The last case is not a bug: `quoteDecidedByName` is new in #1039 and was
 * never backfilled, so a quote answered by someone else before it shipped has
 * a uid but no name. Callers drop the subject ("Accepted", "Declined") rather
 * than guess.
 */
internal fun quoteActorLabel(invoice: Invoice, viewerUid: String?): String? = when {
    invoice.quoteDecidedByUid != null && viewerUid != null && invoice.quoteDecidedByUid == viewerUid -> "You"
    !invoice.quoteDecidedByName.isNullOrBlank() -> invoice.quoteDecidedByName
    else -> null
}

/**
 * #2092: what the document is called on screen. A quote (answered or not) is a
 * "Quote"; an accepted one is an open invoice now and is an "Invoice". The same
 * rule as the web portal's `documentNoun`.
 */
/**
 * #1848: how the portal names one invoice, "Invoice #1042" or "Quote #1042".
 * The stored id used to stand after the "#", a string nobody can quote. An
 * invoice with no number reads "Invoice with no number" (or "Quote with no
 * number"), the words the office's apps, the web portal and the server use.
 *
 * A server older than the field does not say (null). That is not "has no
 * number", so the name is the bare noun: "Invoice".
 */
internal fun invoiceName(invoice: Invoice): String {
    val noun = invoiceDocNoun(invoice)
    val number = invoice.invoiceNumber?.trim() ?: return noun
    return if (number.isEmpty()) "$noun with no number" else "$noun #$number"
}

internal fun invoiceDocNoun(invoice: Invoice): String =
    if (invoice.status == InvoiceStatus.Quote) "Quote" else "Invoice"

/**
 * The meta line under an open-bucket row. A quote is not due on a date the way
 * a bill is: it is either waiting for the household's answer or already
 * answered, and that is what the line says. A $0 invoice is not due on a date
 * either, because there is nothing to be late with, so it says that instead
 * of printing "Due" over an empty due date (issue #449).
 */
internal fun openRowMetaLabel(invoice: Invoice, viewerUid: String?): String = when {
    invoice.status == InvoiceStatus.Zero -> "Nothing due"
    // #1976: a past-due bill says so, in the words auntieOS uses for it.
    invoice.status != InvoiceStatus.Quote -> invoicePastDueLine(invoice)
        ?: invoice.dueDate?.takeIf { it.isNotBlank() }?.let { "Due $it" } ?: "No due date"
    invoice.quoteDecision == QuoteDecision.Denied ->
        quoteActorLabel(invoice, viewerUid)?.let { "$it declined this" } ?: "Declined"
    invoice.quoteDecision == QuoteDecision.Accepted ->
        quoteActorLabel(invoice, viewerUid)?.let { "$it accepted this" } ?: "Accepted"
    else -> "Needs your answer"
}

/** #2090: the row's money line on a written-off invoice. Same words as the web portal. */
internal const val WRITTEN_OFF_ROW_LABEL = "Written off, nothing to pay"

/** #2090: the Amount Due cell on a written-off invoice. */
internal const val NOTHING_TO_PAY = "Nothing to pay"

/** The meta line under a Paid History row: the paid day, or the write-off (#2090). */
internal fun paidRowMetaLabel(invoice: Invoice): String =
    if (invoice.status == InvoiceStatus.WrittenOff) {
        WRITTEN_OFF_ROW_LABEL
    } else {
        com.kinfolk.portal.util.invoiceDayLabel(invoice.date).let { if (it.isEmpty()) "Paid" else "Paid $it" }
    }

/**
 * #2090: the detail screen's headline figure. A written-off invoice says there
 * is nothing to pay, never "Paid" its total: the household did not pay the part
 * that was written off.
 */
internal fun invoiceHeadline(invoice: Invoice): Pair<String, String> {
    val isCredit = invoice.status == InvoiceStatus.Credit || invoice.status == InvoiceStatus.Redeemed
    return when {
        isCredit -> "Credit" to formatUsd(invoice.creditAmountCents?.toDouble()?.div(100.0) ?: 0.0)
        invoice.status == InvoiceStatus.WrittenOff -> "Amount Due" to NOTHING_TO_PAY
        invoice.isPaid -> "Paid" to formatUsd(invoice.total)
        else -> "Amount Due" to formatUsd(invoice.amountDue)
    }
}

/**
 * Whether THIS invoice offers a way to pay: the row's Pay button, the detail
 * screen's pay options, and the controller's own check before it calls
 * `payInvoice` or opens a pay link.
 *
 * A PAID INVOICE TAKES NO PAYMENT (operator ruling 2026-09-27, docket Q5), so
 * `isPaid` refuses on its own, even when a stale status or a positive balance
 * says otherwise. One function for all three, so the list and the detail
 * screen cannot offer different things.
 */
internal fun offersPayment(invoice: Invoice): Boolean =
    isPayable(invoice.status) && !invoice.isPaid && invoice.amountDue > 0.0 && invoice.payBlockedReason.isNullOrBlank()

/**
 * #2410: the server's sentence for an open bill with a balance that offers no
 * way to pay, or null. [offersPayment] is false for it, so no screen draws a
 * Pay button or a pay option; the invoice screen prints this where they would
 * be, and the controller answers a stale tap with it. Null on anything that
 * is not a bill waiting to be paid: a quote, a credit and a paid invoice
 * already say what they are.
 */
internal fun payBlockedReason(invoice: Invoice): String? =
    invoice.payBlockedReason
        ?.takeIf { it.isNotBlank() }
        ?.takeIf { isPayable(invoice.status) && !invoice.isPaid && invoice.amountDue > 0.0 }

/** The sentence the server sends for a paid invoice; shown when a stale screen tries anyway. */
internal const val PAID_INVOICE_REFUSAL = "This invoice is already paid, so it cannot take another payment."

/**
 * #2437: the sentence `payInvoice` refuses with while a payment on the invoice
 * has finished at Stripe and is not recorded yet. Printed where Pay was while
 * the bill is read again.
 */
internal const val PAYMENT_BEING_RECORDED = "A payment on this invoice is still being recorded. Check again in a minute."

/**
 * #2437: whether a failed `payInvoice` call is that refusal. Read off the
 * sentence and not off the error's details: this app reaches the server three
 * ways (Android, desktop, web) and each hands back the details in a different
 * shape, while the message carries the sentence on all three.
 */
internal fun isPaymentBeingRecorded(t: Throwable): Boolean =
    t.message?.contains(PAYMENT_BEING_RECORDED) == true

/**
 * Whether this state is one the household can hand money over for.
 *
 * STATED POSITIVELY, and total over the enum, so a state added to
 * [InvoiceStatus] later is a compile error here rather than a Pay button
 * appearing on it by default. That default is exactly how issue #385 happened
 * and how issue #449 was set up to happen again: the old rule was "everything
 * except a quote", so a $0 invoice and a spent credit both qualified.
 *
 * `open` alone matches the web portal (`payable = inv.status === 'open'`) and
 * the server's own bucket table, which lists `draft` as "visible, not payable"
 * A draft has not been sent to anybody yet, so inviting payment for it asks
 * the household to settle a bill the office is still writing.
 */
internal fun isPayable(status: InvoiceStatus): Boolean = when (status) {
    InvoiceStatus.Open -> true
    InvoiceStatus.Draft,
    InvoiceStatus.Quote,
    InvoiceStatus.Zero,
    InvoiceStatus.Paid,
    InvoiceStatus.Credit,
    InvoiceStatus.Redeemed,
    InvoiceStatus.Cancelled,
    InvoiceStatus.WrittenOff,
    -> false
}

/**
 * #1976 (ruling 2026-12-01): an OPEN bill whose due day is before [today] is
 * past due. Due today is not, and an unreadable or missing due date never is.
 * Display only: the stored status, the bucket and Pay are unchanged.
 */
internal fun invoiceIsPastDue(invoice: Invoice, today: LocalDate = localToday()): Boolean {
    if (invoice.status != InvoiceStatus.Open) return false
    val due = com.kinfolk.portal.util.invoiceDayOrNull(invoice.dueDate) ?: return false
    return due < today
}

/** #1976: "Due Nov 1, 2026, now past due", or null when the bill is not past due. */
internal fun invoicePastDueLine(invoice: Invoice, today: LocalDate = localToday()): String? {
    if (!invoiceIsPastDue(invoice, today)) return null
    val due = com.kinfolk.portal.util.invoiceDayOrNull(invoice.dueDate) ?: return null
    return com.kinfolk.portal.util.pastDueLineFor(due)
}

/** #1976: "$20.00 of $50.00 paid" on a part-paid bill, the web portal's words, or null. */
internal fun invoicePartPaidLine(invoice: Invoice): String? =
    if (!invoice.partiallyPaid) null
    else "${formatUsd(invoice.paidCents / 100.0)} of ${formatUsd(invoice.total)} paid"

/**
 * #1976: the word one bill wears, past due and part paid included. PAST DUE
 * outranks PART PAID: a late bill is, first, late. Same order as the web portal.
 */
internal fun invoiceDisplayLabel(invoice: Invoice, today: LocalDate = localToday()): String = when {
    invoiceIsPastDue(invoice, today) -> "Past due"
    invoice.partiallyPaid && invoice.status == InvoiceStatus.Open -> "Part paid"
    else -> invoiceStatusLabel(invoice.status)
}

internal fun invoiceDisplayChipLabel(invoice: Invoice, today: LocalDate = localToday()): String = when {
    invoiceIsPastDue(invoice, today) -> "PAST DUE"
    invoice.partiallyPaid && invoice.status == InvoiceStatus.Open -> "PART PAID"
    else -> invoiceStatusChipLabel(invoice.status)
}

private fun localToday(): LocalDate = Clock.System.todayIn(TimeZone.currentSystemDefault())

/**
 * Friendly invoice status label shared by the list chips and the detail
 * screen's Status row. Never the raw enum name.
 */
internal fun invoiceStatusLabel(status: InvoiceStatus): String = when (status) {
    // A quote is a proposal, and it stays one after a decline: the server keeps
    // `quote` status and marks the decision (issue #385), so the answered case
    // is spelled out by the caller rather than by this bare status label.
    InvoiceStatus.Quote -> "Quote"
    InvoiceStatus.Open -> "Pending"
    // Not "Paid": nothing was collected. Same wording as the web portal.
    InvoiceStatus.Zero -> "Zero balance"
    InvoiceStatus.Paid -> "Paid"
    InvoiceStatus.Draft -> "Draft"
    InvoiceStatus.Credit -> "Credit"
    InvoiceStatus.Redeemed -> "Redeemed"
    InvoiceStatus.Cancelled -> "Cancelled"
    // #2090: same words as the web portal.
    InvoiceStatus.WrittenOff -> "Written off"
}

/**
 * The chip word. Usually the label in caps, except that a chip is a couple of
 * inches wide: "ZERO BALANCE" wraps where "ZERO" does not, and "ZERO" is what
 * the web portal's chip says, so the two clients keep saying the same word.
 */
internal fun invoiceStatusChipLabel(status: InvoiceStatus): String = when (status) {
    InvoiceStatus.Zero -> "ZERO"
    else -> invoiceStatusLabel(status).uppercase()
}

@Composable
private fun StatusChip(invoice: Invoice) {
    // #1976: past due and part paid are display refinements of an open bill.
    val color = when {
        invoiceIsPastDue(invoice) -> KinfolkBrand.SnuggleCoral
        invoice.partiallyPaid && invoice.status == InvoiceStatus.Open -> KinfolkBrand.FamilyPurple
        else -> statusChipColor(invoice.status)
    }
    KinTintPill(invoiceDisplayChipLabel(invoice), color)
}

private fun statusChipColor(status: InvoiceStatus) =
    when (status) {
        InvoiceStatus.Quote -> KinfolkBrand.KinTeal
        InvoiceStatus.Open -> KinfolkBrand.KinfolkOrange
        InvoiceStatus.Zero -> KinfolkBrand.NavySoft
        InvoiceStatus.Paid -> KinfolkBrand.KinTeal
        InvoiceStatus.Draft -> KinfolkBrand.NavySoft
        InvoiceStatus.Credit -> KinfolkBrand.PackPink
        // The same purple the credits card already uses for a spent credit.
        InvoiceStatus.Redeemed -> KinfolkBrand.FamilyPurple
        InvoiceStatus.Cancelled -> KinfolkBrand.SnuggleCoral
        // #2090: closed by a write-off. Quiet, never the paid teal.
        InvoiceStatus.WrittenOff -> KinfolkBrand.NavySoft
    }

@Composable
private fun SectLabel(text: String) {
    val type = LocalKinfolkTypography.current
    Text(text, style = type.sansMeta, modifier = Modifier.padding(bottom = KinfolkSpacing.xs))
}

@Composable
private fun RowDivider() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = KinfolkSpacing.xs)
            .height(1.dp)
            .background(KinfolkBrand.NavyHairline),
    )
}

/** In-card empty state (mockup `.empty`): centered serif title + muted note. */
@Composable
private fun CardEmpty(title: String, message: String) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = KinfolkSpacing.l),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text(title, style = type.heritageSection)
        Text(
            message,
            style = type.sansBody.copy(color = KinfolkBrand.NavyMuted),
            modifier = Modifier.padding(horizontal = KinfolkSpacing.m),
        )
    }
}

/**
 * #2442: a later read of a list already on screen did not get through. The
 * rows stay; this says so and reads again. The spinner shows while that read
 * is out.
 */
@Composable
private fun RefreshFailedLine(refreshing: Boolean, onRetry: () -> Unit) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier.fillMaxWidth().testTag("invoices-refresh-failed"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text(
            "Couldn't refresh your invoices.",
            style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
        )
        if (refreshing) {
            KinSpinner(modifier = Modifier.testTag("invoices-refresh-spinner"), size = 24.dp)
        } else {
            KinGhostButton(label = "Try again", onClick = onRetry)
        }
    }
}

private fun formatCents(cents: Long): String = formatUsd(cents.toDouble() / 100.0)
