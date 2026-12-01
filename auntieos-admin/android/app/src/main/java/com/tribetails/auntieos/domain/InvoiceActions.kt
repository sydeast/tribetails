package com.tribetails.auntieos.domain

import com.tribetails.auntieos.data.model.Invoice

/**
 * The ONE invoice state module both invoice surfaces read: the Den list
 * (ui/admin/InvoicesScreen.kt) and the detail screen (ui/invoices/
 * InvoiceDetailScreen.kt).
 *
 * THIS FILE NO LONGER CLASSIFIES. Under ADR-0002 the server's Invoice State
 * Classifier (`mytribe/functions/src/lib/invoiceEditPolicy.ts`) is the single
 * authority on what an invoice IS: every money-touching callable persists its
 * output onto the doc as two fields, `status` (one of the eight canonical
 * lowercase states in `INVOICE_STATES`) and `editScope`, and a backfill
 * stamped every pre-existing doc. What lives here now is the READ side:
 * decoding the stored stamp into typed values and mapping those values to the
 * affordances a screen may offer.
 *
 * The classifier this file used to hold (`invoiceStateOf`, precedence over
 * status text and money fields) is deleted, not moved. It was one of five
 * copies of the same rule at three different state cardinalities, and its
 * seven states lacked `redeemed` entirely: a credit the household had already
 * drawn down could not be rendered as such on Android at all. Consuming the
 * stored stamp closes that drift for good, because a state the server adds
 * arrives here as data instead of waiting for a ported branch.
 *
 * ABSENT OR UNRECOGNIZED STAMPS ARE NOT RE-DERIVED, deliberately. Re-deriving
 * "just for the fallback" would quietly resurrect the fifth classifier and the
 * AO-12 negation defect with it. Instead the failure is soft and visible:
 * [invoiceStateOrNull] returns null, the screens render the RAW stored string
 * where the state chip would be, [invoiceActionsFor] offers no actions, and
 * [invoiceEditScopeOf] offers no edit affordances. A doc that reaches the app
 * unstamped renders as exactly what it is - a doc this app does not claim to
 * understand - rather than as a guess.
 */

/**
 * The eight canonical invoice states, mirroring the server's `INVOICE_STATES`
 * one for one (order and all). `REDEEMED` is the state the deleted 7-state
 * classifier could never produce.
 */
enum class InvoiceState {
    QUOTE,
    DRAFT,
    CANCELLED,
    CREDIT,
    REDEEMED,
    PAID,
    ZERO,
    OPEN,
    /** #2090: the owner wrote off what was left. Nothing owed, and not paid. */
    WRITTEN_OFF,
}

/**
 * Decodes the stored state stamp, or null when the doc carries no
 * recognizable stamp.
 *
 * A DECODE, NOT A CLASSIFICATION: the only field read is `status`, and the
 * only tolerance applied is the repo's lowercase-before-compare convention
 * (the server always writes lowercase; trimming and lowercasing here means a
 * legacy hand-written `"Draft"` still decodes rather than falling to null).
 * No money field is consulted, ever - the server already did that, in the
 * same write that moved the money.
 *
 * Null is an honest answer, not an error: it means "this doc predates the
 * stamp or carries a vocabulary this build does not know", and every consumer
 * fails soft on it (raw string rendered, no actions, no edit affordances).
 */
fun invoiceStateOrNull(invoice: Invoice): InvoiceState? = when (invoice.status.trim().lowercase()) {
    "quote" -> InvoiceState.QUOTE
    "draft" -> InvoiceState.DRAFT
    "cancelled" -> InvoiceState.CANCELLED
    "credit" -> InvoiceState.CREDIT
    "redeemed" -> InvoiceState.REDEEMED
    "paid" -> InvoiceState.PAID
    "zero" -> InvoiceState.ZERO
    "open" -> InvoiceState.OPEN
    "written_off" -> InvoiceState.WRITTEN_OFF
    else -> null
}

/** The two answers a household can give a quote (issue #385). */
enum class QuoteDecision { ACCEPTED, DENIED }
/**
 * The household's answer to a quote, or null when there is none.
 *
 * Verified rather than trusted, exactly like [invoiceStateOrNull] above: a
 * value outside the two the server writes is evidence something else wrote the
 * field, and it reads as "no answer" instead of being normalized into one.
 */
fun invoiceQuoteDecision(invoice: Invoice): QuoteDecision? =
    when (invoice.quoteDecision?.trim()?.lowercase()) {
        "accepted" -> QuoteDecision.ACCEPTED
        "denied" -> QuoteDecision.DENIED
        else -> null
    }
/**
 * The stored edit-scope stamp: how much of this invoice the server will let
 * an edit change. Mirrors the server's `InvoiceEditScope`
 * (`'all' | 'metadataOnly' | 'none'`).
 */
enum class InvoiceEditScope {
    ALL,
    METADATA_ONLY,
    NONE,
}

/**
 * Decodes the stored `editScope` stamp. Same decode-only contract as
 * [invoiceStateOrNull], same case tolerance.
 *
 * ABSENT OR UNRECOGNIZED READS AS [InvoiceEditScope.NONE]: no edit
 * affordances are offered for a doc whose editability the server has not
 * stated. That is the deliberate fail-soft ruling, not a shortcut - the
 * alternative (recomputing the policy from the money) is precisely the
 * client-side re-derivation ADR-0002 retires, and offering `ALL` on a shrug
 * would invite an edit the server will refuse anyway.
 *
 * READ BY THE INVOICE EDITOR (#1174, `ui/invoices/InvoiceEditForm.kt`):
 * `none` offers no Edit, `metadataOnly` opens the form with the money shown
 * read-only, `all` opens all of it. The linked-sessions editor is
 * deliberately NOT gated on editScope, mirroring the server's own ruling in
 * `admin/linkInvoiceSessions.ts` (attributing which sessions a bill covers is
 * not an edit of what the household was asked for).
 */
fun invoiceEditScopeOf(invoice: Invoice): InvoiceEditScope = when (invoice.editScope?.trim()?.lowercase()) {
    "all" -> InvoiceEditScope.ALL
    "metadataonly" -> InvoiceEditScope.METADATA_ONLY
    else -> InvoiceEditScope.NONE
}

/** Consequential actions an invoice surface may offer. */
enum class InvoiceAction {
    SEND_REMINDER,
    RECORD_PAYMENT,
    GENERATE_RECEIPT,
    REVIEW_AND_SEND,
}

/** NaN/Infinity read as "no evidence", never as a false 0 that could tip a comparison. */
private fun Double.finiteOrZero(): Double = if (isFinite()) this else 0.0

/** A YYYY-MM-DD prefix, or null when the field cannot be read as one. */
internal fun invoiceIsoDatePrefixOrNull(raw: String): String? {
    val s = raw.trim()
    if (s.length < 10) return null
    val candidate = s.take(10)
    if (candidate[4] != '-' || candidate[7] != '-') return null
    for (i in candidate.indices) {
        if (i == 4 || i == 7) continue
        if (!candidate[i].isDigit()) return null
    }
    return candidate
}

private val MONTH_NAME_DAY = Regex("^([A-Za-z]{3,9})\\s+(\\d{1,2}),?\\s+(\\d{4})$")
private val MONTH_NAMES = listOf(
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
)
private fun monthIndexOf(name: String): Int {
    val n = name.lowercase()
    val exact = MONTH_NAMES.indexOf(n)
    if (exact >= 0) return exact
    if (n.length != 3) return -1
    return MONTH_NAMES.indexOfFirst { it.startsWith(n) }
}
/**
 * #1570: which day a stored invoice `date`/`dueDate` names, as `YYYY-MM-DD`, or
 * null when it names none.
 *
 * [invoiceIsoDatePrefixOrNull] alone read only the `YYYY-MM-DD` shape, so an
 * invoice loaded from the old system with `dueDate = "July 14, 2026"` was never
 * overdue: the walk's `#1018`, OPEN and four months past due, read 0 on the
 * Overdue card. This reads that form too: an English month name (full or three
 * letters), a day, an optional comma and a four-digit year, checked against the
 * calendar. `07/14/2026` stays unreadable, because it is two different days
 * depending on who typed it.
 *
 * Same rule and fixtures as the server's `lib/invoiceDay.ts#invoiceDayOf` and
 * the web's `lib/invoiceFormat.ts#invoiceDayOrNull`.
 */
fun invoiceDayOrNull(raw: String): String? {
    invoiceIsoDatePrefixOrNull(raw)?.let { return it }
    val named = MONTH_NAME_DAY.matchEntire(raw.trim()) ?: return null
    val year = named.groupValues[3].toIntOrNull() ?: return null
    val month = monthIndexOf(named.groupValues[1])
    val day = named.groupValues[2].toIntOrNull() ?: return null
    if (month < 0) return null
    return runCatching { java.time.LocalDate.of(year, month + 1, day).toString() }.getOrNull()
}
/**
 * #1570: true when an invoice HAS a due date and it names no day. It can never
 * be counted overdue, so the screens flag it and count it rather than leaving
 * it out silently.
 */
fun isUnreadableDueDate(raw: String): Boolean = raw.isNotBlank() && invoiceDayOrNull(raw) == null
/**
 * True only when the stored stamp reads [InvoiceState.OPEN] AND dueDate parses
 * to a date strictly before [todayIso]. Overdue stays a CLIENT-side display
 * refinement of open because it is a function of the clock, which a persisted
 * stamp cannot carry: the server cannot rewrite every invoice at midnight.
 * A draft, a quote, a credit, a redeemed credit, a paid invoice, and an
 * UNSTAMPED doc are never "overdue" no matter how stale their dueDate reads.
 * Lexicographic compare is correct on zero-padded YYYY-MM-DD.
 */
fun invoiceIsOverdue(invoice: Invoice, todayIso: String): Boolean {
    if (invoiceStateOrNull(invoice) != InvoiceState.OPEN) return false
    val due = invoiceDayOrNull(invoice.dueDate) ?: return false
    return due < todayIso
}

/**
 * #1976 (ruling 2026-12-01): the chip word on a past-due invoice, here and in
 * the MyTribe portal, so the household and the business read the same word.
 */
const val PAST_DUE_CHIP = "PAST DUE"

private val PAST_DUE_MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/**
 * #1976: "Due Nov 1, 2026, now past due", or null when the invoice is not past
 * due. Gated on [invoiceIsOverdue], so the line and the chip always agree. The
 * day is the stored calendar day, never shifted through a time zone.
 */
fun invoicePastDueLine(invoice: Invoice, todayIso: String): String? {
    if (!invoiceIsOverdue(invoice, todayIso)) return null
    val iso = invoiceDayOrNull(invoice.dueDate) ?: return null
    val month = PAST_DUE_MONTHS.getOrNull((iso.substring(5, 7).toIntOrNull() ?: 0) - 1) ?: return null
    return "Due $month ${iso.substring(8, 10).toInt()}, ${iso.substring(0, 4)}, now past due"
}

/** #1976: "$957.00 of $1,174.00 paid", the portal's words for a part-paid invoice. */
fun invoicePartPaidLine(paidCents: Long, total: Double): String =
    "${formatUsdCents(paidCents)} of ${formatUsd(total)} paid"

/**
 * Which actions an invoice whose stored stamp reads [state] may be offered, on
 * the list row and in the detail screen alike.
 *
 * TOTAL AND NON-OVERLAPPING by construction: the `when` is exhaustive over the
 * enum plus null with no `else`, so a ninth server state (arriving here as a
 * new enum entry) is a compile error rather than a silent fallthrough, and the
 * argument is the single decoded state rather than a bag of booleans, so an
 * invoice cannot land in two buckets at once.
 *
 * NULL - an unstamped or unrecognized doc - OFFERS NOTHING. Fabricating an
 * affordance for a doc the app does not understand is how a cancelled invoice
 * once offered a Receipt button; the row stays tappable through to the detail
 * screen, where the raw status renders.
 *
 * The OVERDUE edge case, ruled explicitly: overdue is not a state (see
 * [invoiceIsOverdue]), so an overdue invoice gets exactly the OPEN set.
 *
 * RECORD_PAYMENT is Android's spelling of the web's "Mark paid": the same
 * transition, through the Record-payment dialog that also writes the
 * Payment.invoiceId audit link.
 */
fun invoiceActionsFor(state: InvoiceState?): List<InvoiceAction> = when (state) {
    // A real, unpaid balance: collect it.
    InvoiceState.OPEN -> listOf(InvoiceAction.SEND_REMINDER, InvoiceAction.RECORD_PAYMENT)
    // Settled. A receipt is all that is left; re-collecting is the reported bug
    // (a paid invoice still offering "Mark paid", which the server rejects, and
    // "Send reminder", which would nag a household that already paid).
    InvoiceState.PAID -> listOf(InvoiceAction.GENERATE_RECEIPT)
    // Not sent yet, so nothing to remind about and nothing to collect.
    InvoiceState.DRAFT -> listOf(InvoiceAction.REVIEW_AND_SEND)
    // A quote is not a bill; it gains payment actions only once converted.
    InvoiceState.QUOTE -> emptyList()
    // Withdrawn: acting on it would contradict the withdrawal.
    InvoiceState.CANCELLED -> emptyList()
    // Money owed TO the household; redemption is its own flow.
    InvoiceState.CREDIT -> emptyList()
    // Already drawn down. Nothing left to collect, remind about, or receipt.
    // The deleted classifier had no such state, so before the stamp a redeemed
    // credit on Android fell wherever its money fields happened to point.
    InvoiceState.REDEEMED -> emptyList()
    // Nothing was ever billed, so nothing to collect and nothing to receipt.
    InvoiceState.ZERO -> emptyList()
    // #2090: written off. Nothing to collect or remind about, and no receipt:
    // a receipt says money arrived.
    InvoiceState.WRITTEN_OFF -> emptyList()
    // No recognizable stamp: no affordance is fabricated for a doc this app
    // does not claim to understand.
    null -> emptyList()
}

/**
 * #2168: what an invoice is offered once archiving is counted in. An archived
 * invoice is read-only until restored (the server refuses to send, edit or
 * link one, `invoice_archived`), so REVIEW_AND_SEND is never offered on it,
 * from the list row or the detail screen.
 *
 * #2090: nor SEND_REMINDER. The server refuses a reminder on an archived
 * invoice, and only an invoice with nothing owed can be archived now. Recording
 * a payment stays as the state gives it: archiving does not stop a household
 * paying. Same rule as web and the desktop console.
 */
fun invoiceActionsOffered(state: InvoiceState?, archived: Boolean): List<InvoiceAction> =
    invoiceActionsFor(state).let {
        if (archived) it - InvoiceAction.REVIEW_AND_SEND - InvoiceAction.SEND_REMINDER else it
    }

/**
 * #2090: the cents an invoice still owes that the owner could write off, or
 * null when there is nothing to write off: anything but a stamped OPEN invoice
 * with a balance, or an archived one (restored first). The server decides
 * again on its own read; this only keeps the button off an invoice it would
 * refuse. Mirrors web's `writeOffOwedCents`.
 */
fun invoiceWriteOffOwedCents(invoice: Invoice): Long? {
    if (invoiceStateOrNull(invoice) != InvoiceState.OPEN) return null
    if (invoiceIsArchived(invoice)) return null
    val cents = if (invoice.amountDueCents > 0L) {
        invoice.amountDueCents
    } else if (invoice.amountDue.isFinite()) {
        Math.round(invoice.amountDue * 100.0)
    } else {
        0L
    }
    return cents.takeIf { it > 0L }
}

/**
 * #2435: the balance the server's write-off refusal names ("The balance on this
 * invoice is now $25.00, not $40.00. ..."), in cents, or null for any other
 * failure. The stored figure the button offers can be above what the payments
 * leave owing, and the server writes off only that, so the confirm reopens at
 * the server's figure instead of offering the refused one again. Web reads the
 * same figure off the refusal's `owedCents`.
 */
fun writeOffRefusedOwedCents(message: String): Long? {
    val match = Regex("""balance on this invoice is now \$([0-9,]+)\.([0-9]{2}), not""").find(message) ?: return null
    val dollars = match.groupValues[1].replace(",", "").toLongOrNull() ?: return null
    val cents = match.groupValues[2].toLongOrNull() ?: return null
    return (dollars * 100L + cents).takeIf { it > 0L }
}

/** #2090: the archive prompt on an invoice with money owed. Same words as the server, web and desktop. */
fun cannotArchiveOwedText(owedCents: Long): String =
    "This invoice still has ${formatUsdCents(owedCents)} owing, so it cannot be archived. " +
        "Record the payment, or write off the balance first."

/** #2090: the write-off confirm, naming the household, the invoice and the amount. Same words on every admin client. */
fun writeOffConfirmText(household: String, invoiceNumber: String, owedCents: Long): String {
    val which = if (invoiceNumber.isBlank()) "this invoice" else "invoice ${invoiceNumber.trim()}"
    return "Write off ${formatUsdCents(owedCents)} on $which for $household? The household will no longer be " +
        "asked to pay it, and it stops counting as outstanding. It is not recorded as a payment or as account " +
        "credit, and it cannot be undone."
}

/** #2090: the notice once the balance is written off. */
fun writeOffNoticeText(writtenOffCents: Long): String =
    "Balance of ${formatUsdCents(writtenOffCents)} written off. The household is no longer asked to pay it, " +
        "and the invoice can be archived now."

/**
 * What has been collected against an invoice, and what is left, in integer
 * cents. Null when the invoice is not part-paid.
 *
 * PART-PAID IS A DISPLAY REFINEMENT OF [InvoiceState.OPEN], NOT A NINTH
 * STATE, exactly like [invoiceIsOverdue] and for the same reason: it changes
 * the chip and the copy, and it never changes which actions the invoice may be
 * offered. A part-paid invoice is still an open invoice with a real balance, so
 * it keeps the whole outstanding action set, which is precisely what makes
 * collecting the rest possible.
 *
 * READS [Invoice.paidCents], NEVER `total - amountDue`. Those are float dollars,
 * and on every invoice the pre-2026-07-25 write touched `amountDue` reads 0.0
 * while a real balance is owed, so the subtraction reports the whole total as
 * collected on exactly the rows that are wrong. An invoice with no `paidCents`
 * is not claimed to be part-paid, because there is no record that it is.
 *
 * Mirrors the web `src/lib/invoiceFormat.ts#invoicePartialPayment` so the two
 * admin surfaces cannot disagree about what an invoice is.
 */
data class InvoicePartPayment(
    val paidCents: Long,
    val remainingCents: Long,
)
/**
 * #2470: WHAT HAS BEEN APPLIED TO AN INVOICE, in integer cents: the stored
 * [Invoice.paidCents] (the payment rows' sum) plus
 * [Invoice.broughtOverPaidCents], what was paid before the invoice was brought
 * over from the old system, which has no row. The server's
 * `invoiceMath.ts#appliedCentsOf`, and the web's `invoiceAppliedCents`.
 */
fun invoiceAppliedCents(invoice: Invoice): Long =
    invoice.paidCents.coerceAtLeast(0L) + invoice.broughtOverPaidCents.coerceAtLeast(0L)
/** #2470: the line the Payments panel shows for [Invoice.broughtOverPaidCents]. */
const val BROUGHT_OVER_LINE: String = "Paid in the old system"
fun invoicePartPaid(invoice: Invoice): InvoicePartPayment? {
    if (invoiceStateOrNull(invoice) != InvoiceState.OPEN) return null
    val paidCents = invoiceAppliedCents(invoice)
    if (paidCents <= 0L) return null
    val amountDue = invoice.amountDue.finiteOrZero()
    val remainingCents = Math.round(amountDue * 100.0)
    if (remainingCents <= 0L) return null
    return InvoicePartPayment(paidCents = paidCents, remainingCents = remainingCents)
}
/** "$20.00" from an integer count of cents. */
fun formatCentsUsd(cents: Long): String = formatUsdCents(cents)
