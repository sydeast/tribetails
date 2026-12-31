package com.kinfolk.portal.screens.invoices

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import com.kinfolk.portal.components.GlassCard
import com.kinfolk.portal.components.KinButton
import com.kinfolk.portal.components.KinGhostButton
import com.kinfolk.portal.components.KinLoading
import com.kinfolk.portal.components.ScreenHeader
import com.kinfolk.portal.portal.CreditTarget
import com.kinfolk.portal.portal.Invoice
import com.kinfolk.portal.portal.InvoiceStatus
import com.kinfolk.portal.portal.PayMethod
import com.kinfolk.portal.portal.PayMethodKind
import com.kinfolk.portal.portal.QuoteDecision
import com.kinfolk.portal.portal.paymentRowMethodLabel
import com.kinfolk.portal.theme.KinfolkBrand
import com.kinfolk.portal.theme.KinfolkSpacing
import com.kinfolk.portal.theme.LocalKinfolkTypography
import com.kinfolk.portal.util.formatUsd
import com.kinfolk.portal.util.invoiceDayLabel
import com.kinfolk.portal.util.invoiceDiscountAmount
import com.kinfolk.portal.util.invoiceLineDiscount
import com.kinfolk.portal.util.invoiceLineUnits
import com.kinfolk.portal.util.relativeTime

@Composable
fun InvoiceDetailScreen(
    familyName: String,
    invoice: Invoice,
    paying: Boolean = false,
    redeeming: Boolean = false,
    downloadingPdf: Boolean = false,
    /**
     * PR30: one row per configured payment option, resolved server-side.
     * Empty renders no payment row at all — same contract as the web
     * `PayOptions` component — so a caller with nothing configured (or that
     * hasn't loaded yet) never shows a broken action.
     *
     * ISSUE #409: the caller picks the list (`InvoicesController.payMethodsFor`
     * prefers the invoice's own over the business-wide one). This screen only
     * renders what it is handed.
     */
    payMethods: List<PayMethod> = emptyList(),
    /** True while this household's answer to a quote is in flight (issue #385). */
    decidingQuote: Boolean = false,
    /** The server's refusal of that answer, shown on the quote panel itself. */
    quoteError: String? = null,
    /**
     * ISSUE #1039: the signed-in viewer's own uid, so the decided-quote
     * sentence can say "You accepted/declined this quote" only when the
     * viewer is the one who did — see `quoteActorLabel`. Null (the default)
     * always falls back to naming the actor or, when neither is known,
     * neutral wording; it never guesses "You".
     */
    viewerUid: String? = null,
    /**
     * #2366: true while the bill is read again after the household came back
     * from Stripe. Pay is held back and the screen says so; the status above
     * stays whatever the server last said.
     */
    checkingPayment: Boolean = false,
    /** #2366: the check ran out with the bill still owed. */
    paymentNotSeen: Boolean = false,
    /**
     * #2402: the check ran out and no read got through. Nothing is known about
     * the payment, so Pay stays held back and the screen offers Check again.
     */
    paymentNotChecked: Boolean = false,
    /**
     * #2437: the check is running because the server refused a Pay: a payment
     * on this invoice is still being recorded. Its sentence is printed where
     * Pay was, above the check.
     */
    paymentBeingRecorded: Boolean = false,
    /**
     * #2442: why the last Pay on this invoice did not open a checkout, in the
     * server's words. This screen used to show nothing at all for it.
     */
    payError: String? = null,
    /** #2442: why the PDF could not be prepared. */
    pdfError: String? = null,
    onCheckPaymentAgain: () -> Unit = {},
    onPayMethod: (PayMethod) -> Unit = {},
    /** `true` accepts the quote, `false` declines it. */
    onQuoteDecision: (Boolean) -> Unit = {},
    onRedeem: (CreditTarget) -> Unit = {},
    onDownloadPdf: () -> Unit = {},
    onBack: () -> Unit,
) {
    val type = LocalKinfolkTypography.current
    // THE WHOLE CREDIT FAMILY, both states of it. The stamp writes `redeemed`
    // once a credit is spent, and a redeemed credit still carries every credit
    // field this screen renders, so checking `Credit` alone dropped a spent
    // credit out of the credit branches entirely and left it rendering as a
    // pending bill (issue #449). Same read as the web portal's `isCredit`.
    val isCredit = invoice.status == InvoiceStatus.Credit || invoice.status == InvoiceStatus.Redeemed
    // A proposal, not a bill. `quoteDecision` is what separates one still
    // waiting for an answer from one already answered: a DECLINED quote keeps
    // its `quote` status server-side (functions/src/portal/quoteDecision.ts),
    // and an ACCEPTED one is an open invoice by the time it reaches here.
    val isQuote = invoice.status == InvoiceStatus.Quote
    val awaitingDecision = isQuote && invoice.quoteDecision == null
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.s),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "Back to invoices",
                    tint = KinfolkBrand.Navy,
                )
            }
            Text(invoiceName(invoice), style = type.heritageTitle)
        }
        GlassCard(
            modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
            contentPadding = PaddingValues(KinfolkSpacing.l),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    // #2090: a written-off invoice reads "Nothing to pay" (invoiceHeadline).
                    val (label, amt) = invoiceHeadline(invoice)
                    Text(label, style = type.sansLabel)
                    Text(amt, style = type.heritageDisplay)
                }
                if (invoice.status == InvoiceStatus.WrittenOff) {
                    if (invoice.paidCents > 0L) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Paid", style = type.sansLabel)
                            Text(formatUsd(invoice.paidCents / 100.0), style = type.sansBody)
                        }
                    }
                    invoice.writtenOffCents?.takeIf { it > 0L }?.let { cents ->
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Written off", style = type.sansLabel)
                            Text(formatUsd(cents / 100.0), style = type.sansBody)
                        }
                    }
                }
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Total", style = type.sansLabel)
                    Text(formatUsd(invoice.total), style = type.sansBody)
                }
                Spacer(Modifier.height(KinfolkSpacing.xs))
                // Same friendly labels as the list's status chips (never enum names).
                // #1976: past due and part paid included, with their two lines.
                DetailRow("Status", invoiceDisplayLabel(invoice))
                invoicePastDueLine(invoice)?.let { Text(it, style = type.sansBody) }
                invoicePartPaidLine(invoice)?.let { Text(it, style = type.sansBody) }
                // #1288: the household the bill was issued under when it names no client.
                DetailRow("Kinfolk", invoice.client ?: invoice.kinfolkName)
                // #1330: "Jul 01, 2026", as the web detail prints it, not the stored string.
                DetailRow("Date", com.kinfolk.portal.util.invoiceDayLabel(invoice.date))
                DetailRow("Due Date", com.kinfolk.portal.util.invoiceDayLabel(invoice.dueDate))
                // #1974: an invoice built from lines shows its discount as an
                // amount under the lines; only one with no stored lines (or an
                // older server) keeps the free-text row.
                if (invoice.subtotalCents == null) DetailRow("Discount", invoice.discount)
                DetailRow("Terms", invoice.terms)
                DetailRow("Address", invoice.address)
                // #2334: each payment on this bill, how it was paid, the day and
                // the amount; then the old system's free text on a migrated bill.
                if (invoice.payments.isNotEmpty() || !invoice.paymentsHistory.isNullOrBlank()) {
                    Spacer(Modifier.height(KinfolkSpacing.s))
                    Text("Payment History", style = type.sansLabel)
                    invoice.payments.forEach { p ->
                        Row(
                            modifier = Modifier.fillMaxWidth().testTag("payment-history-row"),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(paymentRowMethodLabel(p), style = type.sansBody)
                                val day = invoiceDayLabel(p.paidDay)
                                if (day.isNotEmpty()) Text(day, style = type.sansLabel)
                            }
                            Text(formatUsd(p.amountCents / 100.0), style = type.sansBody)
                        }
                    }
                    invoice.paymentsHistory?.takeIf { it.isNotBlank() }?.let { Text(it, style = type.sansBody) }
                }
            }
        }

        // Per-visit breakdown, only when the backend sent line items.
        val lineItems = invoice.lineItems
        if (!lineItems.isNullOrEmpty()) {
            GlassCard(
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                contentPadding = PaddingValues(KinfolkSpacing.l),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                    Text("What this covers", style = type.sansLabel)
                    lineItems.forEach { item ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(item.label ?: "KinCare", style = type.sansBody)
                                // The DAY the work happened, not the raw
                                // timestamp the server stores (#408). Every
                                // invoice built from work carries these now.
                                val day = invoiceDayLabel(item.dateIso)
                                if (day.isNotBlank()) {
                                    Text(day, style = type.sansMeta)
                                }
                                // The working behind the amount, when there is
                                // any: a line billed 3 x $20 must not read as a
                                // bare $60.
                                val units = invoiceLineUnits(item.qty, item.unitCents)
                                if (units.isNotBlank()) {
                                    Text(units, style = type.sansMeta)
                                }
                                // #1974: what was taken off, already out of the amount.
                                val off = invoiceLineDiscount(item.discountCents)
                                if (off.isNotBlank()) {
                                    Text(off, style = type.sansMeta)
                                }
                            }
                            item.amountCents?.let { cents ->
                                Text(formatUsd(cents.toDouble() / 100.0), style = type.sansBody)
                            }
                        }
                    }
                    // #1974: an invoice built from lines closes the sum, as the
                    // web portal and the PDF do: subtotal, the invoice discount
                    // as an amount, then the total.
                    val subtotal = invoice.subtotalCents
                    if (subtotal != null) {
                        Spacer(Modifier.height(KinfolkSpacing.xs))
                        AmountRow("Subtotal", formatUsd(subtotal.toDouble() / 100.0), INVOICE_SUBTOTAL_TAG)
                        val off = invoice.invoiceDiscountCents ?: 0L
                        if (off > 0L) {
                            AmountRow("Discount", invoiceDiscountAmount(off), INVOICE_DISCOUNT_TAG)
                            invoice.discount?.trim()?.takeIf { it.isNotEmpty() }?.let { note ->
                                Text(note, style = type.sansMeta)
                            }
                        }
                        AmountRow("Total", formatUsd(invoice.total), null)
                    }
                }
            }
        }

        if (awaitingDecision) {
            QuoteDecisionPanel(
                deciding = decidingQuote,
                error = quoteError,
                onDecision = onQuoteDecision,
            )
        } else if (invoice.quoteDecision != null) {
            // #1039: "You" only when the viewer is the one who answered;
            // otherwise the actor's name, or a subject-less neutral sentence
            // when no name was stored.
            val actor = quoteActorLabel(invoice, viewerUid)
            val decided = when (invoice.quoteDecision) {
                QuoteDecision.Accepted -> if (actor != null) "$actor accepted this quote" else "Accepted"
                QuoteDecision.Denied -> if (actor != null) "$actor declined this quote" else "Declined"
            }
            val whenLabel = relativeTime(invoice.quoteDecidedAtMs).takeIf { it.isNotBlank() }
            Text(
                if (whenLabel != null) "$decided $whenLabel" else decided,
                style = type.sansLabel.copy(
                    color = if (invoice.quoteDecision == QuoteDecision.Accepted) KinfolkBrand.KinTeal else KinfolkBrand.Navy,
                ),
                modifier = Modifier.padding(horizontal = KinfolkSpacing.l),
            )
        }
        // Redemption is offered for an UNSPENT credit only, and both halves of
        // that are checked: the stamp says `Credit` rather than `Redeemed`, and
        // no redemption time is recorded. The second half is the fail-soft the
        // web portal keeps for the same reason: an unstamped doc can still say
        // `credit` while carrying a redemption time, and a credit that has
        // already been spent must never be offered for spending again.
        if (invoice.status == InvoiceStatus.Credit && invoice.creditRedeemedAtMs == null) {
            CreditRedeemPanel(
                redeeming = redeeming,
                onRedeem = onRedeem,
            )
        } else if (isCredit) {
            val saved = savedCreditWords(invoice)
            Text(
                saved.status,
                style = type.sansLabel.copy(color = KinfolkBrand.KinTeal),
                modifier = Modifier.padding(horizontal = KinfolkSpacing.l),
            )
            saved.detail?.let {
                Text(
                    it,
                    style = type.sansMeta,
                    modifier = Modifier.padding(horizontal = KinfolkSpacing.l),
                )
            }
        // Payment is offered for a SENT, UNSETTLED BILL and nothing else. Read
        // off the state rather than off the money, because the money does not
        // always disagree: `invoiceEditPolicy.ts` documents a redeemed credit
        // that carries a positive `amountDue`, which under the old money-only
        // condition put a Pay button on a credit the household had already
        // spent (issue #449). `isPayable` is the same list the invoice list
        // uses, so the row and the detail screen cannot offer different things.
        } else if (offersPayment(invoice) && checkingPayment) {
            // #2366: a second payment while the first is still landing would
            // go to account credit, and there are no refunds.
            if (paymentBeingRecorded) {
                Text(
                    PAYMENT_BEING_RECORDED,
                    style = type.sansMeta,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = KinfolkSpacing.l)
                        .testTag("invoice-payment-being-recorded"),
                )
            }
            KinLoading(
                text = "Checking payment…",
                onSync = onCheckPaymentAgain,
                modifier = Modifier.padding(horizontal = KinfolkSpacing.l),
            )
        } else if (offersPayment(invoice) && paymentNotChecked) {
            // #2402: no read since the household came back says this bill is
            // still owed, so Pay is not offered on the copy from before.
            Column(
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs),
            ) {
                Text(PAYMENT_NOT_CHECKED, style = type.sansMeta)
                KinGhostButton(
                    label = "Check again",
                    onClick = onCheckPaymentAgain,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        } else if (offersPayment(invoice)) {
            if (paymentNotSeen) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                    verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs),
                ) {
                    Text(
                        "This payment has not shown up yet. If you finished paying, check again in a minute.",
                        style = type.sansMeta,
                    )
                    KinGhostButton(
                        label = "Check again",
                        onClick = onCheckPaymentAgain,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            PayOptions(
                methods = payMethods,
                amountDue = invoice.amountDue,
                paying = paying,
                onPayMethod = onPayMethod,
                modifier = Modifier.padding(horizontal = KinfolkSpacing.l, vertical = KinfolkSpacing.s),
            )
        } else {
            // #2410: an open bill the server says cannot take a payment. No
            // pay option is drawn, and its sentence goes where they would be.
            payBlockedReason(invoice)?.let { why ->
                Text(
                    why,
                    style = type.sansMeta,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = KinfolkSpacing.l, vertical = KinfolkSpacing.s)
                        .testTag("invoice-pay-blocked"),
                )
            }
        }

        // #2442: a refused Pay prints its sentence here. The one exception is
        // the blocked bill's own sentence (#2410), which the branch above
        // already prints where the pay options would be.
        val blockedShown = !offersPayment(invoice) && payBlockedReason(invoice) != null
        if (payError != null && !(blockedShown && payError == payBlockedReason(invoice))) {
            Text(
                payError,
                style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = KinfolkSpacing.l)
                    .testTag("invoice-pay-error"),
            )
        }
        // 16.2 LIVE: renders the invoice PDF server-side (getMyInvoicePdf) and
        // opens the returned download URL.
        KinGhostButton(
            label = if (downloadingPdf) "Preparing PDF…" else "Download PDF",
            onClick = onDownloadPdf,
            modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
            enabled = !downloadingPdf,
        )
        if (pdfError != null) {
            Text(
                pdfError,
                style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = KinfolkSpacing.l)
                    .testTag("invoice-pdf-error"),
            )
        }
        Spacer(Modifier.height(KinfolkSpacing.l))
    }
}

/**
 * THE QUOTE PANEL (issue #385): the one place on this screen where the
 * household is asked a question rather than shown a figure.
 *
 * Both buttons go dead together while an answer is in flight, so a second tap
 * cannot send a second answer, and the refusal printed underneath is the
 * SERVER'S sentence, because it is the side that knows whether this quote was
 * already answered from the web portal, archived or withdrawn by the office.
 * #2088: a quote has no expiry, so the panel names no "good through" date.
 */
@Composable
private fun QuoteDecisionPanel(
    deciding: Boolean,
    error: String?,
    onDecision: (Boolean) -> Unit,
) {
    val type = LocalKinfolkTypography.current
    GlassCard(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        contentPadding = PaddingValues(KinfolkSpacing.l),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            Text("This is a quote", style = type.heritageTitle)
            Text(
                "Nothing has been billed yet. Accept it and it becomes an invoice you can pay. " +
                    "Decline it and your Auntie will know you have passed on it.",
                style = type.sansBody,
            )
            KinButton(
                label = if (deciding) "Working…" else "Accept quote",
                onClick = { onDecision(true) },
                modifier = Modifier.fillMaxWidth(),
                enabled = !deciding,
            )
            KinGhostButton(
                label = "Decline",
                onClick = { onDecision(false) },
                modifier = Modifier.fillMaxWidth(),
                enabled = !deciding,
            )
            if (!error.isNullOrBlank()) {
                Text(error, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
            }
        }
    }
}
@Composable
private fun CreditRedeemPanel(
    redeeming: Boolean,
    onRedeem: (CreditTarget) -> Unit,
) {
    val type = LocalKinfolkTypography.current
    GlassCard(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        contentPadding = PaddingValues(KinfolkSpacing.l),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            Text("Redeem Credit", style = type.heritageTitle)
            Text(
                "Your Auntie applies your Account Balance to an invoice for you.",
                style = type.sansBody,
            )
            Button(
                onClick = { onRedeem(CreditTarget.AccountBalance) },
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.buttonColors(
                    containerColor = KinfolkBrand.KinTeal,
                    contentColor = Color.White,
                ),
                enabled = !redeeming,
            ) { Text(if (redeeming) "Working…" else "Save to Account Balance") }
        }
    }
}

/**
 * PR30: one row per configured payment option. `Checkout` (Stripe) is the
 * existing pay flow, styled the same [KinButton] the old single Pay button
 * used; `Link` (Venmo/PayPal/Cash App) is [KinGhostButton] plus a caption
 * stating the amount to send — a link method cannot be handed an amount, so
 * without the caption a household guesses and the operator reconciles the
 * mismatch by hand.
 *
 * ISSUE #409 adds `Instructions`: a method with no target to tap, so it draws
 * the operator's own words under a heading and carries the same amount
 * caption for the same reason. There is no button and no click handler,
 * which is what keeps it from ever becoming a dead link.
 *
 * Mirrors the web `PayOptions` component's contract: renders nothing for an
 * empty `methods` list rather than a broken row.
 */
@Composable
private fun PayOptions(
    methods: List<PayMethod>,
    amountDue: Double,
    paying: Boolean,
    onPayMethod: (PayMethod) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (methods.isEmpty()) return
    val type = LocalKinfolkTypography.current
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
        for (method in methods) {
            when (method.kind) {
                PayMethodKind.Checkout -> KinButton(
                    label = if (paying) "Opening checkout…" else method.label,
                    onClick = { onPayMethod(method) },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !paying,
                )
                PayMethodKind.Link -> {
                    KinGhostButton(
                        label = method.label,
                        onClick = { onPayMethod(method) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text(
                        "Send ${formatUsd(amountDue)}, then let your Auntie know it’s on its way.",
                        style = type.sansMeta,
                    )
                }
                PayMethodKind.Instructions -> {
                    Text(method.label, style = type.sansLabel)
                    Text(method.instructions.orEmpty(), style = type.sansBody)
                    Text(
                        "Send ${formatUsd(amountDue)}, then let your Auntie know it’s on its way.",
                        style = type.sansMeta,
                    )
                }
            }
        }
    }
}

internal const val INVOICE_SUBTOTAL_TAG = "invoice-subtotal"
internal const val INVOICE_DISCOUNT_TAG = "invoice-discount"

@Composable
private fun AmountRow(label: String, value: String, tag: String?) {
    val type = LocalKinfolkTypography.current
    Row(
        modifier = Modifier.fillMaxWidth().let { if (tag != null) it.testTag(tag) else it },
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, style = type.sansLabel)
        Text(value, style = type.sansBody)
    }
}

@Composable
private fun DetailRow(label: String, value: String?) {
    if (value.isNullOrBlank()) return
    val type = LocalKinfolkTypography.current
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = type.sansLabel)
        Text(value, style = type.sansBody)
    }
}
