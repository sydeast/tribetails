package com.tribetails.auntieos.web.screens.invoices

import com.tribetails.auntieos.web.data.Invoice
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * #2380: whether the Stripe payment links still open when an invoice was paid,
 * written off or cancelled were closed. The server records the sweep on the
 * invoice (`checkoutSweep`), and admin web and Android show it as one line,
 * with Try again when a link could not be closed. Mirrors web's
 * `invoiceCheckoutClosure` (`src/api/invoices.ts`) and Android's
 * `domain/InvoiceCheckoutClosure.kt`.
 */

/** One Checkout Session Stripe would not expire, with Stripe's own plain reason. */
data class InvoiceCheckoutFailure(val sessionId: String, val reason: String)

/** What the invoice detail says about the open payment links. */
data class InvoiceCheckoutClosure(
    /** Open links the server expired. */
    val closedCount: Int,
    /** Links still open at Stripe. */
    val failed: List<InvoiceCheckoutFailure>,
)

private const val CHECKOUT_FALLBACK_REASON = "Stripe refused the request."

private fun JsonPrimitive.stringOrNull(): String? = if (isString) contentOrNull else null

/**
 * The line's facts, or null when there is nothing to say: no sweep record (the
 * invoice had no open link) or one that closed nothing and failed nothing. The
 * stored value is raw document data, so each element is checked. A failure for
 * a session the server has since closed (`closedCheckoutSessionIds`) is stale
 * and never shown as still open.
 */
fun invoiceCheckoutClosureOrNull(invoice: Invoice): InvoiceCheckoutClosure? {
    val sweep = invoice.checkoutSweep as? JsonObject ?: return null
    val closed = (sweep["expiredIds"] as? JsonArray)
        ?.count { (it as? JsonPrimitive)?.stringOrNull()?.isNotEmpty() == true } ?: 0
    val closedNow = (invoice.closedCheckoutSessionIds as? JsonArray).orEmpty()
        .mapNotNull { (it as? JsonPrimitive)?.stringOrNull() }.toSet()
    val failed = (sweep["failed"] as? JsonArray).orEmpty().mapNotNull { entry ->
        val row = entry as? JsonObject ?: return@mapNotNull null
        val id = (row["sessionId"] as? JsonPrimitive)?.stringOrNull()
            ?.takeIf { it.isNotEmpty() && it !in closedNow } ?: return@mapNotNull null
        val reason = (row["reason"] as? JsonPrimitive)?.stringOrNull()?.trim()
            ?.takeIf { it.isNotEmpty() } ?: CHECKOUT_FALLBACK_REASON
        InvoiceCheckoutFailure(id, reason)
    }
    if (closed == 0 && failed.isEmpty()) return null
    return InvoiceCheckoutClosure(closed, failed)
}

/** The one line on the screen. Same words as admin web and Android. */
fun checkoutClosureLine(closure: InvoiceCheckoutClosure): String {
    if (closure.failed.isEmpty()) return "Open payment links closed (${closure.closedCount})"
    val what = if (closure.failed.size == 1) "an open payment link" else "${closure.failed.size} open payment links"
    return "Could not close $what: ${closure.failed.first().reason}"
}

/** What Try again says once the server has answered, from how many links are still open. */
fun checkoutRetryNotice(failedCount: Int): String =
    if (failedCount > 0) "The open payment links still could not be closed. The reason is on the line above."
    else "Open payment links closed."
