package com.tribetails.auntieos.web.screens.invoices
import com.tribetails.auntieos.web.data.Invoice
import com.tribetails.auntieos.web.data.JvmFirestoreRest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
/**
 * #2592: Edit opens every stored line, the unreadable ones included, so a save
 * never deletes a line the owner did not remove. The save names such a line.
 */
class InvoiceEditKeepsLinesTest {
    private fun invoiceFromJson(json: String): Invoice = JvmFirestoreRest.codec.decodeFromString(Invoice.serializer(), json)
    private fun invoiceWith(lines: String, scope: String = "all") = invoiceFromJson(
        """{"_id":"inv1","invoiceNumber":"1042","date":"2026-10-01","dueDate":"2026-10-15","total":70.0,
           "address":"12 Elm Row","amountDue":70.0,"status":"open","editScope":"$scope","lineItems":$lines}""",
    )
    @Test
    fun neverItemizedReadsAsNull() {
        assertNull(invoiceEditRowsOf(invoiceFromJson("""{"_id":"x","lineItems":"oops"}""")))
        assertEquals(emptyList(), invoiceEditRowsOf(invoiceWith("[]")))
    }
    @Test
    fun anUnreadableStoredLineOpensWithItsBoxEmptyAndTheSaveNamesIt() {
        val draft = invoiceEditDraftOf(
            invoiceWith(
                """[{"description":"Dog walk","qty":2,"unitCents":2500},
                    {"description":"Old charge","qty":1,"unitCents":"twenty"},
                    "junk"]""",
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
    fun aLineFromAVisitIsNamedOnSave() {
        val rows = invoiceEditRowsOf(invoiceWith("""[{"description":"Walk","qty":1,"sessionId":"s1"}]"""))!!
        assertEquals("s1", rows[0].sessionId)
        assertEquals(
            "The line \"Walk\" comes from a visit, and its quantity or price cannot be read. " +
                "Remove it to save, or open the visit to fix it.",
            invoiceEditLinesParse(rows, "").error,
        )
    }

    private val withBadLine =
        """[{"description":"Dog walk","qty":2,"unitCents":2500},{"description":"Old charge","qty":1,"unitCents":"twenty"}]"""
    @Test
    fun aDateChangeOnAFullyEditableInvoiceIsRefusedWhileTheLineCannotBeRead() {
        val invoice = invoiceWith(withBadLine)
        val outcome = invoiceEditPatchOf(invoice, invoiceEditDraftOf(invoice)!!.copy(dueDate = "2026-10-20"))
        assertNull(outcome.patch)
        assertEquals("Unit price for \"Old charge\" needs a dollar amount, for example 25.00.", outcome.error)
    }
    @Test
    fun anInvoiceWhoseMoneyIsReadOnlyStillSavesAnAddressSendingNoLines() {
        val invoice = invoiceWith(withBadLine, scope = "metadataOnly")
        val outcome = invoiceEditPatchOf(invoice, invoiceEditDraftOf(invoice)!!.copy(address = "14 Elm Row"))
        assertNull(outcome.error)
        val patch = outcome.patch!!
        assertEquals("14 Elm Row", (patch["address"] as kotlinx.serialization.json.JsonPrimitive).content)
        assertNull(patch["lineItems"])
    }
}
