package com.tribetails.auntieos.web.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/**
 * #2516: a Record payment key whose press got no answer outlives the invoice
 * screen, so re-entering that payment after leaving the invoice or closing the
 * console is answered from the first press's row instead of recorded twice.
 */
class HeldPaymentKeyTest {
    private class MemoryStore : HeldPaymentKeyStore {
        val rows = mutableMapOf<String, String>()
        override fun load(invoiceId: String): String? = rows[invoiceId]
        override fun save(invoiceId: String, key: String) { rows[invoiceId] = key }
        override fun clear(invoiceId: String) { rows.remove(invoiceId) }
    }

    private fun minter(prefix: String): () -> String {
        var n = 0
        return { "pay_${prefix}_${n++}" }
    }

    @Test fun aNewScreenOnTheSameInvoicePressesWithTheUnansweredKey() {
        val store = MemoryStore()
        val key = PaymentSubmissionKeys(minter("a"), store).keyFor("inv1", "20")
        assertEquals(key, PaymentSubmissionKeys(minter("b"), store).keyFor("inv1", "20"))
    }

    @Test fun aReplayUnderAKeptKeyIsTheEarlierPaymentEvenWithTheSameFigures() {
        val store = MemoryStore()
        PaymentSubmissionKeys(minter("a"), store).keyFor("inv1", "20")
        val second = PaymentSubmissionKeys(minter("b"), store)
        second.open()
        second.keyFor("inv1", "20")
        assertTrue(second.settle(replayed = true, sameMoney = true))
        assertTrue(store.rows.isEmpty())
    }

    @Test fun aFirstTimeAnswerUnderAKeptKeyIsThisEntryAndLetsTheKeyGo() {
        val store = MemoryStore()
        PaymentSubmissionKeys(minter("a"), store).keyFor("inv1", "20")
        val second = PaymentSubmissionKeys(minter("b"), store)
        second.keyFor("inv1", "25")
        assertFalse(second.settle(replayed = false, sameMoney = true))
        assertTrue(store.rows.isEmpty())
        assertEquals("pay_b_0", second.keyFor("inv1", "25"))
    }

    @Test fun releaseLetsTheKeptKeyGo() {
        val store = MemoryStore()
        val keys = PaymentSubmissionKeys(minter("a"), store)
        keys.keyFor("inv1", "20")
        keys.release()
        assertTrue(store.rows.isEmpty())
    }

    @Test fun aPressOnAnotherInvoiceLeavesTheFirstInvoicesKeyKept() {
        val store = MemoryStore()
        val keys = PaymentSubmissionKeys(minter("a"), store)
        val first = keys.keyFor("inv1", "20")
        val other = keys.keyFor("inv2", "20")
        assertNotEquals(first, other)
        assertEquals(first, store.rows["inv1"])
        assertEquals(first, PaymentSubmissionKeys(minter("b"), store).keyFor("inv1", "20"))
    }
}
