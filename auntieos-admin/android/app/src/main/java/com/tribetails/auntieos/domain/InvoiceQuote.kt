package com.tribetails.auntieos.domain

import com.tribetails.auntieos.data.model.Invoice

/**
 * #2087 / #2088 / #2195: what the office can do with a quote once it exists.
 * Pure, so every rule and sentence here is pinned by a unit test. The server
 * (`mytribe/functions/src/admin/quoteActions.ts`, `reviewAndSendDraftInvoice`)
 * is the enforcement; these decide only what the screen offers and says.
 */

/**
 * A quote saved with "Send to kinfolk now" off: a draft only the office sees,
 * whose send makes it a Quote rather than a bill. Its stamped state is DRAFT;
 * the `quoteDraft` mark is the difference.
 */
fun isQuoteDraft(invoice: Invoice): Boolean =
    invoice.quoteDraft == true && invoiceStateOrNull(invoice) == InvoiceState.DRAFT

/**
 * Whether the office can still turn this quote into an invoice or withdraw
 * it: a quote saved unsent, or a sent one the household has not accepted, and
 * not archived (an archived invoice is read-only until it is restored).
 */
fun quoteIsChangeable(invoice: Invoice): Boolean {
    if (invoiceIsArchived(invoice)) return false
    if (invoiceQuoteDecision(invoice) == QuoteDecision.ACCEPTED) return false
    return isQuoteDraft(invoice) || invoiceStateOrNull(invoice) == InvoiceState.QUOTE
}

/**
 * #2092: the detail screen's heading. A quote, sent or saved unsent, is named
 * as one; an accepted quote is an open invoice now and is named as an invoice.
 */
fun invoiceDocTitle(invoice: Invoice): String {
    val quote = isQuoteDraft(invoice) || invoiceStateOrNull(invoice) == InvoiceState.QUOTE
    val noun = if (quote) "Quote" else "Invoice"
    val number = invoice.invoiceNumber.trim().trimStart('#').trim()
    return if (number.isEmpty()) "$noun with no number" else "$noun #$number"
}

/** The draft panel's line: a quote saved unsent, or a draft invoice (#2092: Kinfolk, never "client"). */
fun draftPanelLine(quoteDraft: Boolean): String =
    if (quoteDraft) {
        "This quote is saved but not sent, so the household cannot see it. Send it when it is ready."
    } else {
        "This invoice is still a draft. Review it, then send it to let the Kinfolk know."
    }

/** `details.code` when `createQuote` saved the quote as a draft but could not send it (#2087). */
const val QUOTE_SAVED_NOT_SENT_CODE: String = "quote_saved_not_sent"

/**
 * The quote WAS created (a draft only the office sees) and only its send
 * failed. Carries the saved quote's id, so the composer closes onto it like
 * admin web's does, and a retry is Send quote on that draft rather than a
 * second press that would make a second quote. [message] is the server's.
 */
class QuoteSavedNotSentException(val invoiceId: String, message: String) : Exception(message)

/**
 * The saved quote's id from a `createQuote` refusal's `details`, or null when
 * the refusal is anything else. Pure, so the branch is tested without Firebase.
 */
fun quoteSavedNotSentId(details: Any?): String? {
    val map = details as? Map<*, *> ?: return null
    if (map["code"] != QUOTE_SAVED_NOT_SENT_CODE) return null
    return (map["invoiceId"] as? String)?.takeIf { it.isNotBlank() }
}

/** The same, for an archived quote as it would be once restored (#2195). */
fun quoteIsChangeableOnRestore(invoice: Invoice): Boolean =
    quoteIsChangeable(invoice.copy(archivedAt = null))

/** The confirm before a quote saved unsent is sent. */
const val SEND_QUOTE_CONFIRM_COPY: String =
    "This sends the quote to the household, who can then accept or decline it. It is not a bill until they accept."

/** The toast after a quote saved unsent is sent (#2087), honest about where it went (#1511). */
fun quoteSentMessage(appOnly: Boolean): String =
    if (appOnly) "Quote sent in the app only. $APP_ONLY_NOTE The household can accept or decline it now."
    else "Quote sent. The household can accept or decline it now."

/** The confirm before a quote becomes a draft invoice (#2088). */
const val CONVERT_QUOTE_CONFIRM_COPY: String =
    "This turns the quote into a draft invoice. It keeps its number, its lines and its visits, and any " +
        "answer from the household is cleared. The household sees nothing until you send the invoice with " +
        "Review and send."

/**
 * #2258: which payment terms the invoice a quote turns into will carry, shown in
 * the Turn into invoice confirm. Repeats the server's `convertedQuoteTermsSource`
 * (`admin/quoteActions.ts`), which decides: custom terms or a due date typed
 * with no code are kept, the quote's own code is kept, and a quote with no
 * terms takes the business's Payment terms setting.
 */
fun convertQuoteTermsLine(invoice: Invoice): String {
    val code = parseInvoiceTermsCode(invoice.termsCode)
    val typedDue = invoice.dueDate.trim()
    return when {
        code == InvoiceTermsCode.CUSTOM || (code == null && typedDue.isNotEmpty()) ->
            "It keeps the due date picked on the quote."
        code != null -> "It keeps the quote's payment terms: ${code.words}."
        else -> "The quote has no payment terms, so it takes your Payment terms setting."
    }
}

/** The confirm before a quote is withdrawn (#2088). */
const val WITHDRAW_QUOTE_CONFIRM_COPY: String =
    "This withdraws the quote. The household no longer sees it, and the visits it holds go back on the " +
        "not yet invoiced list. It is kept as cancelled, not deleted."

/**
 * #2358 (operator ruling 2026-11-20): an invoice with any applied payment is
 * never cancelled, and withdrawing a quote is how one is cancelled. The same
 * sentence the server refuses with, on admin web and the desktop console too.
 */
const val WITHDRAW_PAID_REASON: String = "A payment is recorded on this quote, so it cannot be withdrawn."
/**
 * #2358: why Withdraw quote is held, or null when it is not. Reads the stored
 * `paidCents` (every applied payment, credit included, moves it). The server
 * reads the payment rows again and refuses on its own; this only keeps the
 * button from offering what it would refuse.
 */
fun quoteWithdrawHeldReason(invoice: Invoice): String? =
    // #2470: what was paid before it was brought over holds it too.
    if (invoiceAppliedCents(invoice) > 0L) WITHDRAW_PAID_REASON else null
/** The toast once a quote is a draft invoice. */
const val QUOTE_CONVERTED_MESSAGE: String =
    "Quote turned into a draft invoice. Send it with Review and send when it is ready."

/** The toast once a quote is withdrawn, naming how many visits went back on the list. */
fun quoteWithdrawnMessage(released: Int): String = when {
    released <= 0 -> "Quote withdrawn. The household no longer sees it."
    released == 1 ->
        "Quote withdrawn. The household no longer sees it, and its visit is back on the not yet invoiced list."
    else ->
        "Quote withdrawn. The household no longer sees it, and its $released visits are back on the not yet invoiced list."
}

/** #2195: the archive confirm for a quote, which the household stops seeing. */
const val ARCHIVE_QUOTE_CONFIRM_COPY: String =
    "This takes the quote out of the working list. The household no longer sees it and cannot answer it, and " +
        "the visits it holds go back on the not yet invoiced list. It is not deleted, and Restore brings it back."

/** #2195: the restore confirm for a sent quote nobody has answered, which goes back in front of the household. */
const val RESTORE_QUOTE_CONFIRM_COPY: String =
    "This puts the quote back into the working list, and back in front of the household, who can answer it " +
        "again. It takes back the visits no other invoice has billed since."

/**
 * #2195: the restore confirm for an archived quote. Only a SENT quote nobody
 * has answered goes back in front of the household to be answered; a quote
 * saved unsent comes back as the hidden draft it was, and a declined one comes
 * back declined, holding no visits. Same words as admin web and the console.
 */
fun restoreQuoteConfirmCopy(invoice: Invoice): String = when {
    isQuoteDraft(invoice) ->
        "This puts the quote back into the working list as a draft. The household still cannot see it until " +
            "you send it. It takes back the visits no other invoice has billed since."
    invoiceQuoteDecision(invoice) == QuoteDecision.DENIED ->
        "This puts the quote back into the working list. The household sees it again, as declined."
    else -> RESTORE_QUOTE_CONFIRM_COPY
}

/** #2195: the toast once an archived quote is restored; [quoteDraft] for one saved unsent, still hidden. */
fun quoteRestoredMessage(quoteDraft: Boolean): String =
    if (quoteDraft) "Quote restored as a draft. The household cannot see it until you send it."
    else "Quote restored. The household can see it again."

/** #2195: the Archived banner on a quote, which the household cannot see while it is archived. */
fun archivedQuoteBannerCopy(invoice: Invoice): String = when {
    isQuoteDraft(invoice) ->
        "This quote is out of the working list. It was never sent, so the household cannot see it, and the " +
            "visits it held are back on the not yet invoiced list."
    invoiceQuoteDecision(invoice) == QuoteDecision.DENIED ->
        "This quote is out of the working list. The household cannot see it until it is restored."
    else ->
        "This quote is out of the working list. The household cannot see it or answer it until it is restored, " +
            "and the visits it held are back on the not yet invoiced list."
}
