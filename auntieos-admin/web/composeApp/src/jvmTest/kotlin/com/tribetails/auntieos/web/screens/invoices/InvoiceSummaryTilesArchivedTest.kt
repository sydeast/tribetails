package com.tribetails.auntieos.web.screens.invoices

import com.tribetails.auntieos.web.data.Invoice
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2529: the desktop Invoices screen lists archived invoices with the rest, and
 * its Billed total and Overdue tiles counted them. Admin web and Android work
 * the tiles out from the invoices left after the archive filter, which hides
 * archived ones by default. Outstanding already left them out (#2255).
 */
class InvoiceSummaryTilesArchivedTest {
    private val today = "2026-11-20"
    private fun inv(id: String, total: Double, due: String = "2026-12-31", status: String = "open", archived: Boolean = false, name: String = "Loretta") = Invoice(
        _id = id,
        invoiceNumber = id,
        kinfolkName = name,
        status = status,
        total = total,
        amountDue = if (status == "paid") 0.0 else total,
        date = "2026-10-01",
        dueDate = due,
        archivedAt = if (archived) JsonPrimitive("2026-11-01T00:00:00Z") else null,
    )

    private val books = listOf(
        inv("a", 40.0),
        inv("b", 25.0, status = "paid"),
        inv("c", 60.0, due = "2026-11-01", name = "Dana"),
        // Archived: one paid, one open past due.
        inv("d", 500.0, status = "paid", archived = true),
        inv("e", 300.0, due = "2026-10-01", archived = true, name = "Rue"),
    )

    @Test
    fun `the Billed total leaves archived invoices out`() {
        assertEquals(125.0, invoiceBilledTotal(books))
    }

    @Test
    fun `the Overdue count and its line leave archived invoices out`() {
        assertEquals(1, overdueTileCount(books, today))
        assertEquals("Dana, 19 days past", overdueCaptionFor(books, today))
    }

    @Test
    fun `only archived overdue invoices reads all clear`() {
        val onlyArchived = listOf(inv("e", 300.0, due = "2026-10-01", archived = true))
        assertEquals(0, overdueTileCount(onlyArchived, today))
        assertEquals("all clear", overdueCaptionFor(onlyArchived, today))
        assertEquals(0, unreadableDueOpenCount(listOf(inv("f", 10.0, due = "Net 14", archived = true))))
    }
}
