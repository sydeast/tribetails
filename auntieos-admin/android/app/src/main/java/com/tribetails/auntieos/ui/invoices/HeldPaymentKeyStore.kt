package com.tribetails.auntieos.ui.invoices

import android.content.Context
import com.tribetails.auntieos.AuntieOSApp

/**
 * #2516: where an unanswered Record payment key waits between screens, one per
 * invoice. The key of a press that failed without an answer is kept here from
 * the press until the server answers one, so leaving the invoice or closing
 * the app does not lose it, and re-entering that payment is answered from the
 * first press's row if it landed. The same rule as admin web
 * (`lib/paymentSubmissionKey.ts`) and the desktop console.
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

/** The app's own private preferences: survive leaving the invoice and a closed app. */
class PrefsHeldPaymentKeyStore(private val context: () -> Context?) : HeldPaymentKeyStore {
    private fun prefs() = runCatching { context()?.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }.getOrNull()

    override fun load(invoiceId: String): String? =
        runCatching { prefs()?.getString(invoiceId, null) }.getOrNull()?.takeIf { it.isNotBlank() }

    override fun save(invoiceId: String, key: String) {
        runCatching { prefs()?.edit()?.putString(invoiceId, key)?.apply() }
    }

    override fun clear(invoiceId: String) {
        runCatching { prefs()?.edit()?.remove(invoiceId)?.apply() }
    }

    private companion object {
        const val PREFS = "record_payment_held_keys"
    }
}

/** The store the invoice screen uses: the app's preferences once the app is up, nothing before. */
fun appHeldPaymentKeyStore(): HeldPaymentKeyStore = PrefsHeldPaymentKeyStore { AuntieOSApp.instanceOrNull() }
