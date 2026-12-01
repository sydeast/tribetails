package com.tribetails.auntieos.web.screens.invoices
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
/**
 * #1967: a quantity, unit price or payment box that is typed and cannot be read
 * is named beside itself, in the words the save refuses with. An empty box is a
 * row still being typed and is not refused.
 */
class InvoiceMoneyFieldProblemTest {
    private fun row(qty: String, unit: String) = InvoiceEditLine("Extra walk", qty, unit, "", "")
    @Test
    fun aTypedUnitPriceThatCannotBeReadIsNamed() {
        for (unit in listOf("-5", "abc", "12.345")) {
            val preview = invoiceEditPreviewOf(listOf(row("1", unit)), "")
            assertEquals(
                listOf<String?>("Unit price for \"Extra walk\" needs a dollar amount, for example 25.00."),
                preview.unitProblems,
            )
            assertEquals(listOf<String?>(null), preview.qtyProblems)
            assertEquals(0, preview.unreadable)
            assertFalse(preview.hasTotal)
        }
    }
    @Test
    fun aTypedQuantityThatCannotBeReadIsNamed() {
        for (qty in listOf("-1", "0", "abc")) {
            assertEquals(
                listOf<String?>("Quantity for \"Extra walk\" must be a number greater than zero."),
                invoiceEditPreviewOf(listOf(row(qty, "25")), "").qtyProblems,
            )
        }
    }
    @Test
    fun anEmptyBoxIsStillBeingTyped() {
        val preview = invoiceEditPreviewOf(listOf(row("1", "")), "")
        assertEquals(listOf<String?>(null), preview.unitProblems)
        assertEquals(1, preview.unreadable)
    }
    @Test
    fun theWordsMatchTheSaveRefusal() {
        assertEquals(invoiceEditLinesParse(listOf(row("1", "abc")), "").error, lineUnitProblem("Extra walk", 0, "abc"))
        assertEquals(invoiceEditLinesParse(listOf(row("0", "25")), "").error, lineQtyProblem("Extra walk", 0, "0"))
        assertEquals("Quantity for Line 2 must be a number greater than zero.", lineQtyProblem(" ", 1, "x"))
        assertNull(lineQtyProblem("Extra walk", 0, "2.5"))
    }
    @Test
    fun recordPaymentNamesTheBoxItCannotRead() {
        assertEquals(emptyMap(), recordPaymentBoxProblems("", "", "", "", ""))
        val problems = recordPaymentBoxProblems("-5", "", "abc", "", "")
        assertEquals("Amount paid needs a dollar amount, for example 25.00.", problems["Amount paid"])
        assertEquals("Tip needs a dollar amount, or leave it empty.", problems["Tip"])
        assertEquals(
            "Not yet: Amount paid and Tip cannot be read.",
            recordPaymentSplitLine(null, "", RECORD_PAYMENT_BOX_NAMES.filter { problems.containsKey(it) }),
        )
        assertEquals("Not yet: one of the amounts above cannot be read.", recordPaymentSplitLine(null, ""))
    }

    @Test
    fun emptyRequiredBoxesAreAskedForRatherThanCalledUnreadable() {
        assertEquals(
            "Not yet: fill in Amount paid and Apply to this invoice.",
            recordPaymentSplitLine(null, "", emptyList(), listOf("Amount paid", "Apply to this invoice")),
        )
    }
}
