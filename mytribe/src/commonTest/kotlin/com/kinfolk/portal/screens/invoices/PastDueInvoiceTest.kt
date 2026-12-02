package com.kinfolk.portal.screens.invoices

import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.Invoice
import com.kinfolk.portal.portal.InvoiceStatus
import com.kinfolk.portal.portal.PortalApi
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.LocalDate
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * #1976 (ruling 2026-12-01): a past-due bill wears PAST DUE, says "Due <date>,
 * now past due", and a part-paid one says "$X of $Y paid". The same words the
 * web portal and auntieOS use for the same invoice. Display only.
 */
class PastDueInvoiceTest {

    private val today = LocalDate(2026, 11, 12)

    private fun bill(
        status: InvoiceStatus = InvoiceStatus.Open,
        dueDate: String? = "2026-11-01",
        partiallyPaid: Boolean = false,
        paidCents: Long = 0L,
    ): Invoice = Invoice(
        id = "inv-1",
        kinfolkId = "kin-1",
        kinfolkName = null,
        client = null,
        total = 50.0,
        amountDue = 30.0,
        isPaid = false,
        status = status,
        date = "2026-10-01",
        dueDate = dueDate,
        discount = null,
        terms = null,
        paymentsHistory = null,
        address = null,
        viewed = false,
        creditAmountCents = null,
        creditTarget = null,
        creditRedeemedAtMs = null,
        originalPaymentIntentId = null,
        payMethods = emptyList(),
        paidCents = paidCents,
        partiallyPaid = partiallyPaid,
    )

    @Test
    fun anOpenBillPastItsDueDayIsPastDueAndSaysWhenItWasDue() {
        assertTrue(invoiceIsPastDue(bill(), today))
        assertEquals("Due Nov 1, 2026, now past due", invoicePastDueLine(bill(), today))
        assertEquals("Due Nov 11, 2026, now past due", invoicePastDueLine(bill(dueDate = "2026-11-11"), today))
        assertEquals("PAST DUE", invoiceDisplayChipLabel(bill(), today))
        assertEquals("Past due", invoiceDisplayLabel(bill(), today))
    }

    @Test
    fun dueTodayLaterMissingOrUnreadableIsNotPastDue() {
        assertNull(invoicePastDueLine(bill(dueDate = "2026-11-12"), today))
        assertNull(invoicePastDueLine(bill(dueDate = "2026-12-01"), today))
        assertNull(invoicePastDueLine(bill(dueDate = null), today))
        assertNull(invoicePastDueLine(bill(dueDate = "Net 14"), today))
        assertEquals("PENDING", invoiceDisplayChipLabel(bill(dueDate = "2026-12-01"), today))
    }

    @Test
    fun anImportedMonthNameDueDateCountsTheSameAsTheWebPortal() {
        assertEquals("Due Sep 17, 2025, now past due", invoicePastDueLine(bill(dueDate = "Sep 17, 2025"), today))
        assertEquals("Due Jul 14, 2020, now past due", invoicePastDueLine(bill(dueDate = "July 14, 2020"), today))
        assertNull(invoicePastDueLine(bill(dueDate = "Sep 17, 2999"), today))
        assertNull(invoicePastDueLine(bill(dueDate = "Smarch 3, 2020"), today))
    }

    @Test
    fun onlyAnOpenBillIsEverPastDue() {
        for (status in InvoiceStatus.entries.filter { it != InvoiceStatus.Open }) {
            assertFalse(invoiceIsPastDue(bill(status = status, dueDate = "2020-01-01"), today), status.name)
        }
    }

    @Test
    fun pastDueOutranksPartPaidAndThePaidLineStillShows() {
        val late = bill(partiallyPaid = true, paidCents = 2000L)
        assertEquals("PAST DUE", invoiceDisplayChipLabel(late, today))
        assertEquals("$20.00 of $50.00 paid", invoicePartPaidLine(late))
        val notYet = bill(dueDate = "2026-12-01", partiallyPaid = true, paidCents = 2000L)
        assertEquals("PART PAID", invoiceDisplayChipLabel(notYet, today))
        assertEquals("Part paid", invoiceDisplayLabel(notYet, today))
        assertNull(invoicePartPaidLine(bill()))
    }

    @Test
    fun decodesPartiallyPaidAndDefaultsItToFalse() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "pp-1")
                    put("kinfolkId", "kin-1")
                    put("total", 50.0)
                    put("amountDue", 30.0)
                    put("isPaid", false)
                    put("status", "open")
                    put("paidCents", 2000L)
                    put("partiallyPaid", true)
                })
                add(buildJsonObject {
                    put("id", "old-server")
                    put("kinfolkId", "kin-1")
                    put("total", 50.0)
                    put("amountDue", 50.0)
                    put("isPaid", false)
                    put("status", "open")
                })
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        val res = PortalApi(fake).getMyInvoices()
        assertTrue(res.open.first { it.id == "pp-1" }.partiallyPaid)
        assertFalse(res.open.first { it.id == "old-server" }.partiallyPaid)
    }
}
