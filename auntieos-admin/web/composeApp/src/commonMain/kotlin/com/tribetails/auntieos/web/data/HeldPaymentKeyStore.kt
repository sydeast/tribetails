package com.tribetails.auntieos.web.data

/**
 * #2516: where an unanswered Record payment key waits between screens, one per
 * invoice. The key of a press that failed without an answer is kept here from
 * the press until the server answers one, so leaving the invoice or closing
 * the console does not lose it, and re-entering that payment is answered from
 * the first press's row if it landed. The same rule as admin web
 * (`lib/paymentSubmissionKey.ts`) and Android.
 *
 * A store that cannot be read or written behaves as empty: the key is then
 * held only as long as the screen, as before.
 */
interface HeldPaymentKeyStore {
    fun load(invoiceId: String): String?
    fun save(invoiceId: String, key: String)
    fun clear(invoiceId: String)
}

/** Keeps nothing: the key lives as long as the screen. */
object NoHeldPaymentKeyStore : HeldPaymentKeyStore {
    override fun load(invoiceId: String): String? = null
    override fun save(invoiceId: String, key: String) = Unit
    override fun clear(invoiceId: String) = Unit
}

/** The console's own store on this computer. */
expect fun platformHeldPaymentKeyStore(): HeldPaymentKeyStore
