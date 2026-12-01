package com.tribetails.auntieos.ui.invoices
import com.tribetails.auntieos.data.model.Invoice
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
/**
 * #2592: Edit opens every stored line, the unreadable ones included, so a save
 * never deletes a line the owner did not remove. The save names such a line.
 */
class InvoiceEditKeepsLinesTest {
    private fun invoiceWith(lines: Any?, scope: String = "all") = Invoice(
        id = "inv1",
        invoiceNumber = "1042",
        date = "2026-10-01",
        dueDate = "2026-10-15",
        total = 70.0,
        amountDue = 70.0,
        status = "open",
        editScope = scope,
        address = "12 Elm Row",
        lineItems = lines,
    )
    @Test
    fun `never itemized reads as null`() {
        assertNull(invoiceEditRowsOf(null))
        assertNull(invoiceEditRowsOf("oops"))
        assertEquals(emptyList<InvoiceEditLine>(), invoiceEditRowsOf(emptyList<Any>()))
    }
    @Test
    fun `an unreadable stored line opens with its unreadable box empty and the save names it`() {
        val draft = invoiceEditDraftOf(
            invoiceWith(
                listOf(
                    mapOf("description" to "Dog walk", "qty" to 2, "unitCents" to 2500L),
                    mapOf("description" to "Old charge", "qty" to 1, "unitCents" to "twenty"),
                    "junk",
                ),
            ),
        )!!
        assertEquals(3, draft.lines.size)
        assertEquals(InvoiceEditLine("Dog walk", "2", "25.00", "", ""), draft.lines[0])
        assertEquals(InvoiceEditLine("Old charge", "1", "", "", ""), draft.lines[1])
        assertEquals(InvoiceEditLine("", "", "", "", ""), draft.lines[2])
        assertEquals(
            "Unit price for \"Old charge\" needs a dollar amount, for example 25.00.",
            invoiceEditLinesParse(draft.lines.take(2), "").error,
        )
    }
    @Test
    fun `a line from a visit has no boxes, so the save names it and says what to do`() {
        val rows = invoiceEditRowsOf(listOf(mapOf("description" to "Walk", "qty" to 1, "sessionId" to "s1")))!!
        assertEquals("s1", rows[0].sessionId)
        assertEquals(
            "The line \"Walk\" comes from a visit, and its quantity or price cannot be read. " +
                "Remove it to save, or open the visit to fix it.",
            invoiceEditLinesParse(rows, "").error,
        )
    }

    private val withBadLine = listOf(
        mapOf("description" to "Dog walk", "qty" to 2, "unitCents" to 2500L),
        mapOf("description" to "Old charge", "qty" to 1, "unitCents" to "twenty"),
    )
    @Test
    fun `a date change on a fully editable invoice is refused while the line cannot be read`() {
        val invoice = invoiceWith(withBadLine)
        val draft = invoiceEditDraftOf(invoice)!!.copy(dueDate = "2026-10-20")
        val outcome = invoiceEditPatchOf(invoice, draft)
        assertNull(outcome.patch)
        assertEquals("Unit price for \"Old charge\" needs a dollar amount, for example 25.00.", outcome.error)
    }
    @Test
    fun `an invoice whose money is read-only still saves an address, sending no lines`() {
        val invoice = invoiceWith(withBadLine, scope = "metadataOnly")
        val draft = invoiceEditDraftOf(invoice)!!.copy(address = "14 Elm Row")
        val outcome = invoiceEditPatchOf(invoice, draft)
        assertNull(outcome.error)
        assertEquals("14 Elm Row", outcome.patch!!.address)
        assertNull(outcome.patch!!.lineItems)
    }
}
