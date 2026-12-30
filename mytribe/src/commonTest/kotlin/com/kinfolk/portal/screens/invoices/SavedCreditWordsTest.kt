package com.kinfolk.portal.screens.invoices

import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.CreditTarget
import com.kinfolk.portal.portal.Invoice
import com.kinfolk.portal.portal.InvoiceStatus
import com.kinfolk.portal.portal.PortalApi
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * #2922: the Credits card said a fully spent credit was in the account balance.
 * The same cases as the web portal's `savedCreditWords`.
 */
class SavedCreditWordsTest {

    private fun credit(left: Long?, target: CreditTarget? = CreditTarget.AccountBalance): Invoice = Invoice(
        id = "c1",
        kinfolkId = "kin-1",
        kinfolkName = null,
        client = null,
        total = -20.0,
        amountDue = -20.0,
        isPaid = false,
        status = InvoiceStatus.Redeemed,
        date = null,
        dueDate = null,
        discount = null,
        terms = null,
        paymentsHistory = null,
        address = null,
        viewed = false,
        creditAmountCents = 2000L,
        creditTarget = target,
        creditRedeemedAtMs = 1_750_000_000_000L,
        creditRemainingCents = left,
        originalPaymentIntentId = null,
    )

    @Test
    fun `a spent credit is all applied and not in the balance`() {
        assertEquals(
            SavedCreditWords("All applied", "It has all been used on your invoices."),
            savedCreditWords(credit(0L)),
        )
    }

    @Test
    fun `an unspent or part spent credit says what is left`() {
        assertEquals("It is in your account balance.", savedCreditWords(credit(2000L)).detail)
        assertEquals("$12.50 of it is left in your account balance.", savedCreditWords(credit(1250L)).detail)
        assertEquals("Saved to Account Balance", savedCreditWords(credit(1250L)).status)
    }

    @Test
    fun `a server that does not say gets a sentence about the past`() {
        assertEquals("It was saved to your account balance.", savedCreditWords(credit(null)).detail)
    }

    @Test
    fun `a credit that did not go to the balance claims nothing about it`() {
        assertNull(savedCreditWords(credit(null, target = null)).detail)
        assertEquals("Redeemed", savedCreditWords(credit(null, target = null)).status)
    }

    @Test
    fun `the figure is read off the wire and absent on an older server`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {
                add(buildJsonObject {
                    put("id", "new")
                    put("kinfolkId", "3")
                    put("status", "redeemed")
                    put("creditRemainingCents", 0L)
                })
                add(buildJsonObject {
                    put("id", "old")
                    put("kinfolkId", "3")
                    put("status", "redeemed")
                })
            })
        })
        val credits = PortalApi(fake).getMyInvoices("3").credits
        assertEquals(0L, credits.first { it.id == "new" }.creditRemainingCents)
        assertNull(credits.first { it.id == "old" }.creditRemainingCents)
    }
}
