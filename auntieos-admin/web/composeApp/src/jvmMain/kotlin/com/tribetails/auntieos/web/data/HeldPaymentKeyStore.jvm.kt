package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.observability.runCatchingCancellable
import java.util.prefs.Preferences

// #2516: the user's preferences on this computer, like the theme cache.
// Synchronous, never throws, null when absent.
private object PrefsHeldPaymentKeyStore : HeldPaymentKeyStore {
    private val node: Preferences? =
        runCatchingCancellable { Preferences.userRoot().node("com/tribetails/auntieos/recordPaymentHeldKeys") }.getOrNull()

    override fun load(invoiceId: String): String? =
        runCatchingCancellable { node?.get(invoiceId, null) }.getOrNull()?.takeIf { it.isNotBlank() }

    override fun save(invoiceId: String, key: String) {
        runCatchingCancellable {
            node?.put(invoiceId, key)
            node?.flush()
        }
    }

    override fun clear(invoiceId: String) {
        runCatchingCancellable {
            node?.remove(invoiceId)
            node?.flush()
        }
    }
}

/**
 * Under the test run (the same `auntieos.test.blockNetwork` property the build
 * sets for every test task) nothing is kept, so a rendered invoice screen in a
 * test never writes into this computer's real preferences.
 */
actual fun platformHeldPaymentKeyStore(): HeldPaymentKeyStore =
    if (System.getProperty("auntieos.test.blockNetwork") == "true") NoHeldPaymentKeyStore else PrefsHeldPaymentKeyStore
