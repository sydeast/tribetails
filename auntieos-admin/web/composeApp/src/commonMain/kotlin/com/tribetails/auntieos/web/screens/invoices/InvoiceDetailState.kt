package com.tribetails.auntieos.web.screens.invoices

import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.Invoice
import com.tribetails.auntieos.web.data.InvoicePaymentEntry
import com.tribetails.auntieos.web.data.Payment

sealed interface InvoiceDetailState {
    object Loading : InvoiceDetailState
    data class Loaded(val invoice: Invoice) : InvoiceDetailState
    object NotFound : InvoiceDetailState
    data class Err(val message: String) : InvoiceDetailState
}

fun invoiceDetailStateFor(
    invoiceId: String,
    result: FirestoreResult<List<Invoice>>,
): InvoiceDetailState = when (result) {
    FirestoreResult.Loading    -> InvoiceDetailState.Loading
    is FirestoreResult.Error   -> InvoiceDetailState.Err(result.message)
    is FirestoreResult.Data    -> {
        val found = result.value.firstOrNull { it._id == invoiceId }
        if (found != null) InvoiceDetailState.Loaded(found) else InvoiceDetailState.NotFound
    }
}

/**
 * #1871: an edit just saved. [before] is the copy the sheet showed when Save
 * was pressed; [after] is the invoice read back from the server once the save
 * was confirmed.
 */
data class SavedInvoiceEdit(val before: Invoice, val after: Invoice)

/**
 * #1871: what the sheet shows. The invoices stream polls, so for up to a poll
 * after a save it still hands back the copy from before the edit. While it does,
 * the saved copy stands in; as soon as the stream says anything else, the
 * stream is the newer word (the edit itself, or a later payment or send).
 */
fun invoiceShownAfterEdit(stream: Invoice, saved: SavedInvoiceEdit?): Invoice =
    if (saved != null && saved.after._id == stream._id && stream == saved.before) saved.after else stream

/** #1871: never "updated" above figures that could not be read back. */
fun invoiceEditedNotice(figuresShown: Boolean): String =
    if (figuresShown) "Invoice updated." else "Invoice saved. Close and reopen it to see the new figures."

// #1199: the detail badge used to come from an `invoiceStatusFor` here that
// returned PAID whenever `amountDue <= 0`. It now reads the stored stamp, in
// InvoiceDetailStatus.kt (`invoiceDetailBadgeFor`).

/** True only when both look like YYYY-MM-DD and [a] is strictly before [b]. */
fun isIsoDateBefore(a: String, b: String): Boolean {
    if (!looksLikeIsoDate(a) || !looksLikeIsoDate(b)) return false
    return a < b // lexicographic compare is correct for zero-padded YYYY-MM-DD
}

private fun looksLikeIsoDate(s: String): Boolean =
    s.length == 10 && s[4] == '-' && s[7] == '-' &&
        s[0].isDigit() && s[1].isDigit() && s[2].isDigit() && s[3].isDigit() &&
        s[5].isDigit() && s[6].isDigit() && s[8].isDigit() && s[9].isDigit()

/**
 * Best-effort payment grouping for the detail screen. The [Payment] model has
 * NO invoiceId (or any per-invoice foreign key), so a payment cannot be joined
 * to a specific invoice with confidence. This returns payments for the same
 * kinfolk as a DISCLOSED heuristic only; callers must surface that these are
 * client-level, not invoice-linked. Returns empty when [kinfolkId] is blank.
 */
fun paymentsForKinfolk(payments: List<Payment>, kinfolkId: String): List<Payment> {
    if (kinfolkId.isBlank()) return emptyList()
    return payments.filter { it.kinfolkId == kinfolkId }
}

/**
 * Payments confidently linked to a specific invoice via the populated
 * [Payment.invoiceId] (written by match_payments_to_invoices.py and by the
 * Record-Payment-on-detail flow). This is the REAL per-invoice join, unlike the
 * disclosed kinfolk-level heuristic above. Returns empty when [invoiceId] is blank.
 */
fun paymentsForInvoice(payments: List<Payment>, invoiceId: String): List<Payment> {
    if (invoiceId.isBlank()) return emptyList()
    return payments.filter { it.invoiceId == invoiceId }
}

/**
 * Build a [Payment] prefilled from an invoice for the Record-Payment dialog,
 * crucially stamping [Payment.invoiceId]/[Payment.invoiceNumber] so the per-invoice
 * join ([paymentsForInvoice]) is populated going forward (spec 17 item 6). Pure;
 * unit-tested.
 */
fun buildInvoicePayment(
    invoice: Invoice,
    amount: Double,
    paymentMethod: String,
    referenceNumber: String,
    date: String,
    notes: String,
): Payment = Payment(
    kinfolkId = invoice.kinfolkId,
    kinfolkName = invoice.kinfolkName,
    date = date.trim(),
    paymentMethod = paymentMethod.trim(),
    referenceNumber = referenceNumber.trim(),
    amount = amount,
    notes = notes.trim(),
    invoiceId = invoice._id,
    invoiceNumber = invoice.invoiceNumber,
)

/** What the Record Payment form turned into: a request to send, or the sentence that says why not. */
sealed interface RecordPaymentForm {
    data class Ready(val entry: InvoicePaymentEntry) : RecordPaymentForm
    data class Invalid(val message: String) : RecordPaymentForm
}
/**
 * #881: the Record Payment dialog's fields, checked and turned into the
 * `recordPayment` request. Pure; unit-tested.
 *
 * [amountPaid] is the whole sum the client paid, gross tip included. [applyAmount]
 * is how much of it goes onto this invoice. A blank tip or fee is zero; anything
 * else that does not read as dollars is refused rather than dropped, because it
 * is a keystroke the operator meant. An apply plus tip larger than the payment is
 * refused here too, before the server is asked; the server refuses it as well.
 */
fun parseRecordPaymentForm(
    invoice: Invoice,
    amountPaid: String,
    applyAmount: String,
    tip: String,
    fee: String,
    method: String,
    reference: String,
    date: String,
    notes: String,
    /** #988: "Leave as account credit", dollars, blank for none. */
    credit: String,
    sendConfirmationEmail: Boolean,
    /** #1975: the tip she ticked as right when it is larger than the invoice's total, in cents. */
    bigTipConfirmedCents: Long? = null,
): RecordPaymentForm {
    fun money(s: String): Double? = normalizeMoneyText(s)?.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 }
    fun optionalMoney(s: String): Double? = if (s.isBlank()) 0.0 else money(s)
    val paid = money(amountPaid)?.takeIf { it > 0.0 }
        ?: return RecordPaymentForm.Invalid("\"${amountPaid.trim()}\" is not a payment amount. Enter dollars, for example 300 or 300.50.")
    money(applyAmount)?.takeIf { it > 0.0 }
        ?: return RecordPaymentForm.Invalid("\"${applyAmount.trim()}\" is not an amount to apply. Enter dollars, for example 120 or 120.50.")
    optionalMoney(tip)
        ?: return RecordPaymentForm.Invalid("\"${tip.trim()}\" is not a tip. Enter dollars, for example 10 or 10.50.")
    val feeValue = optionalMoney(fee)
        ?: return RecordPaymentForm.Invalid("\"${fee.trim()}\" is not a fee. Enter dollars, for example 2.71.")
    optionalMoney(credit)
        ?: return RecordPaymentForm.Invalid(
            "\"${credit.trim()}\" is not an amount of account credit. Enter dollars, for example 20 or 20.50, or leave it blank for none.",
        )
    if (method.isBlank()) return RecordPaymentForm.Invalid("Enter how the payment was made, for example Venmo or cash.")
    val split = when (val s = recordPaymentSplit(amountPaid, applyAmount, tip, credit, invoiceBalanceCents(invoice))) {
        is RecordPaymentSplit.Ok -> s
        is RecordPaymentSplit.Refused -> return RecordPaymentForm.Invalid(s.message)
        null -> return RecordPaymentForm.Invalid("One of the amounts cannot be read.")
    }
    if (split.creditCents > 0L && invoice.kinfolkId.isBlank()) {
        return RecordPaymentForm.Invalid("Account credit needs a household, and this invoice is not linked to one.")
    }
    // #1975: a fee larger than the payment is refused; a tip larger than the
    // invoice's total waits for her tick.
    feeOverPaymentError(kotlin.math.round(feeValue * 100).toLong(), split.paidCents)?.let {
        return RecordPaymentForm.Invalid(it)
    }
    if (tipNeedsConfirming(split.tipCents, invoiceTotalCents(invoice)) && bigTipConfirmedCents != split.tipCents) {
        return RecordPaymentForm.Invalid(BIG_TIP_UNCONFIRMED)
    }
    val payment = buildInvoicePayment(invoice, paid, method, reference, date, notes)
        .copy(client = invoice.client, tip = split.tipCents / 100.0)
    return RecordPaymentForm.Ready(
        InvoicePaymentEntry(
            payment = payment,
            // #1566: the split's applied part, which stops at the balance. The
            // rest of the Apply box is already in the tip on [payment].
            applyAmount = split.appliedCents / 100.0,
            fee = feeValue,
            creditToAccountCents = split.creditCents,
            sendConfirmationEmail = sendConfirmationEmail,
        ),
    )
}

/**
 * #988: WHERE ONE PAYMENT GOES, in integer cents. Pure; unit-tested.
 *
 * Operator ruling, 2026-09-27: an overpayment is all tip, the processor fee
 * comes out of the tip, and account credit happens only when she enters an
 * amount. So `paid = applied + tip + credit`, exactly:
 *
 * - a blank TIP takes the rest, paid minus applied minus credit;
 * - a typed tip has to make the three add up to the amount paid;
 * - the CREDIT defaults to nothing and cannot be more than what is left after
 *   the applied part.
 *
 * Same rules as admin web (`paymentSplit`) and admin Android. Null while a box
 * cannot be read.
 */
sealed interface RecordPaymentSplit {
    data class Ok(
        val paidCents: Long,
        val appliedCents: Long,
        val tipCents: Long,
        val creditCents: Long,
        /** #1566: what of the Apply box was over the balance and moved to the tip. Inside [tipCents]. */
        val overCents: Long = 0L,
    ) : RecordPaymentSplit
    data class Refused(val message: String) : RecordPaymentSplit
}
/**
 * #1566: the balance the applied part stops at, from the invoice as read, or
 * null when it cannot be trusted. Pure; unit-tested.
 *
 * Only a POSITIVE `amountDue` is believed. On an invoice the old partial-payment
 * write touched, that scalar reads 0 while money is still owed, and capping at a
 * stale zero would make the whole payment tip. Null caps nothing: the server
 * refuses an apply above what its recorded payments leave owed, and says what
 * that is.
 */
fun invoiceBalanceCents(invoice: Invoice): Long? =
    if (invoice.amountDue > 0.0) kotlin.math.round(invoice.amountDue * 100).toLong() else null
/**
 * #1566: THE APPLIED PART STOPS AT THE BALANCE. An overpayment is all tip
 * (2026-09-27), so an Apply figure above what the invoice owes is split: the
 * invoice takes [amountDueCents] and the rest joins the tip, where the fee
 * comes out of it. Same rule and words as admin web and admin Android.
 */
fun recordPaymentSplit(
    amountPaid: String,
    applyAmount: String,
    tip: String,
    credit: String,
    amountDueCents: Long? = null,
): RecordPaymentSplit? {
    fun money(s: String): Double? = normalizeMoneyText(s)?.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 }
    fun optionalMoney(s: String): Double? = if (s.isBlank()) 0.0 else money(s)
    // Compared in cents, so 0.1 + 0.2 style float error cannot refuse a payment that fits.
    fun cents(d: Double) = kotlin.math.round(d * 100).toLong()
    fun usd(c: Long) = formatMoney(c / 100.0)
    val paidCents = cents(money(amountPaid) ?: return null)
    val typedAppliedCents = cents(money(applyAmount) ?: return null)
    val tipBlank = tip.isBlank()
    val creditCents = cents(optionalMoney(credit) ?: return null)
    val overCents = if (amountDueCents != null && typedAppliedCents > amountDueCents) {
        typedAppliedCents - amountDueCents
    } else {
        0L
    }
    val appliedCents = typedAppliedCents - overCents
    if (overCents > 0L && appliedCents <= 0L) {
        return RecordPaymentSplit.Refused("This invoice owes nothing, so no payment can be recorded against it.")
    }
    // The part over the balance is tip, added to any tip she typed.
    val tipCentsTyped = cents(optionalMoney(tip) ?: return null) + overCents
    val overNote = if (overCents > 0L) {
        " The invoice owes ${usd(appliedCents)}, so ${usd(overCents)} of the amount applied counts as tip."
    } else {
        ""
    }
    if (appliedCents + tipCentsTyped > paidCents) {
        return RecordPaymentSplit.Refused(
            "A payment of ${usd(paidCents)} does not cover ${usd(appliedCents)} applied plus a ${usd(tipCentsTyped)} tip.$overNote " +
                "Raise the payment amount, or lower one of the other two.",
        )
    }
    val leftoverCents = paidCents - appliedCents
    if (creditCents > leftoverCents) {
        return RecordPaymentSplit.Refused(
            "Account credit of ${usd(creditCents)} is more than the ${usd(leftoverCents)} left after the ${usd(appliedCents)} applied to this invoice.",
        )
    }
    val tipCents = if (tipBlank) leftoverCents - creditCents else tipCentsTyped
    val sum = appliedCents + tipCents + creditCents
    if (sum != paidCents) {
        return RecordPaymentSplit.Refused(
            "${usd(appliedCents)} applied, a ${usd(tipCents)} tip and ${usd(creditCents)} account credit add up to ${usd(sum)}, " +
                "not the ${usd(paidCents)} paid.$overNote Change the tip or the credit, or leave the tip blank to take the rest.",
        )
    }
    return RecordPaymentSplit.Ok(paidCents, appliedCents, tipCents, creditCents, overCents)
}
/** #1967: the Record payment boxes by the names their labels carry, in screen order. */
val RECORD_PAYMENT_BOX_NAMES: List<String> = listOf("Amount paid", "Apply to this invoice", "Tip", "Processor fee", "Account credit")
/**
 * #1967: the sentence beside each Record payment box whose text cannot be read
 * as dollars (-5, abc), keyed by the box's name. A blank box is never refused
 * here: the two required boxes are simply not filled yet, and the rest have a
 * meaning when blank (the rest as tip, no fee, no credit). Same reading as
 * [recordPaymentSplit].
 */
fun recordPaymentBoxProblems(
    amountPaid: String,
    applyAmount: String,
    tip: String,
    fee: String,
    credit: String,
): Map<String, String> {
    fun readable(s: String): Boolean =
        s.isBlank() || normalizeMoneyText(s)?.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 } != null
    val required = setOf("Amount paid", "Apply to this invoice")
    return RECORD_PAYMENT_BOX_NAMES.zip(listOf(amountPaid, applyAmount, tip, fee, credit))
        .filter { (_, text) -> !readable(text) }
        .associate { (name, _) ->
            name to if (name in required) {
                "$name needs a dollar amount, for example 25.00."
            } else {
                "$name needs a dollar amount, or leave it empty."
            }
        }
}
/**
 * #1967: "Not yet: Amount paid cannot be read." naming each box; "Not yet: fill
 * in Amount paid." when a required box is only empty; the general sentence otherwise.
 */
fun recordPaymentNotYetLine(unreadable: List<String>, missing: List<String> = emptyList()): String = when (unreadable.size) {
    0 -> if (missing.isNotEmpty()) "Not yet: fill in ${missing.joinToString(" and ")}." else "Not yet: one of the amounts above cannot be read."
    1 -> "Not yet: ${unreadable[0]} cannot be read."
    else -> "Not yet: ${unreadable.dropLast(1).joinToString(", ")} and ${unreadable.last()} cannot be read."
}
/** #988: the line under the Record Payment fields, before Save. Pure; unit-tested. */
fun recordPaymentSplitLine(
    split: RecordPaymentSplit?,
    fee: String,
    unreadable: List<String> = emptyList(),
    missing: List<String> = emptyList(),
): String = when (split) {
    null -> recordPaymentNotYetLine(unreadable, missing)
    is RecordPaymentSplit.Refused -> split.message
    is RecordPaymentSplit.Ok -> {
        val feeValue = normalizeMoneyText(fee)?.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0.0 }
        val feeCents = feeValue?.let { kotlin.math.round(it * 100).toLong() }
        // #1975: a fee larger than the payment is refused here, before Save.
        val feeError = feeCents?.let { feeOverPaymentError(it, split.paidCents) }
        // #1975: a fee larger than the tip comes out of the payment, not the tip.
        val feeClause = when {
            feeCents == null -> ""
            feeCents <= split.tipCents -> " (the ${formatMoney(feeCents / 100.0)} fee comes out of it)"
            else -> " (the ${formatMoney(feeCents / 100.0)} fee comes out of the payment)"
        }
        // #1566: said out loud when the Apply figure was over the balance.
        val overClause = if (split.overCents > 0L) {
            " The invoice owes ${formatMoney(split.appliedCents / 100.0)}, so the ${formatMoney(split.overCents / 100.0)} over it is tip."
        } else {
            ""
        }
        feeError ?: ("${formatMoney(split.paidCents / 100.0)} paid: ${formatMoney(split.appliedCents / 100.0)} to this invoice, " +
            "${formatMoney(split.tipCents / 100.0)} tip$feeClause, ${formatMoney(split.creditCents / 100.0)} account credit.$overClause")
    }
}
// ── #1975: the figures questioned before Save. Same rules and words as admin
// web (`lib/recordPaymentChecks.ts`) and admin Android. ──────────────────────
/** A processor fee larger than the payment it came out of, refused. Null when it fits. */
fun feeOverPaymentError(feeCents: Long, paidCents: Long): String? =
    if (feeCents <= paidCents) null
    else "A fee of ${formatMoney(feeCents / 100.0)} is more than the ${formatMoney(paidCents / 100.0)} payment it came out of. Check the fee."
/** The invoice's total in cents, or null when it cannot be read. */
fun invoiceTotalCents(invoice: Invoice): Long? =
    if (invoice.total.isFinite() && invoice.total >= 0.0) kotlin.math.round(invoice.total * 100).toLong() else null
/** True when the tip is larger than the invoice's total and has to be confirmed. */
fun tipNeedsConfirming(tipCents: Long, invoiceTotalCents: Long?): Boolean =
    invoiceTotalCents != null && tipCents > invoiceTotalCents
/** The tick box beside a tip larger than the invoice. */
fun bigTipConfirmLabel(tipCents: Long, invoiceTotalCents: Long): String =
    "The ${formatMoney(tipCents / 100.0)} tip is right. It is more than this invoice's ${formatMoney(invoiceTotalCents / 100.0)} total."
/** What Record says when the tip has not been confirmed. */
const val BIG_TIP_UNCONFIRMED: String =
    "The tip is more than this invoice's total. Check the amounts, or tick the box to say the tip is right."
