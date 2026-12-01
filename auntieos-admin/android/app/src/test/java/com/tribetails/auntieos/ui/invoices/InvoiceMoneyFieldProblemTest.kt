package com.tribetails.auntieos.ui.invoices
import com.tribetails.auntieos.domain.lineQtyProblem
import com.tribetails.auntieos.domain.lineUnitProblem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
/**
 * #1967: a quantity, unit price or payment box that is typed and cannot be read
 * is named beside itself, in the words the save refuses with. An empty box is a
 * row still being typed and is not refused.
 */
class InvoiceMoneyFieldProblemTest {
    private fun row(qty: String, unit: String) = InvoiceEditLine("Extra walk", qty, unit, "", "")
    @Test
    fun `a typed unit price that cannot be read is named`() {
        for (unit in listOf("-5", "abc", "12.345")) {
            val preview = invoiceEditPreviewOf(listOf(row("1", unit)), "")
            assertEquals(
                listOf<String?>("Unit price for \"Extra walk\" needs a dollar amount, for example 25.00."),
                preview.unitProblems,
            )
            assertEquals(listOf<String?>(null), preview.qtyProblems)
            assertEquals(0, preview.unreadable)
            assertEquals(false, preview.hasTotal)
        }
    }
    @Test
    fun `a typed quantity that cannot be read is named`() {
        for (qty in listOf("-1", "0", "abc")) {
            val preview = invoiceEditPreviewOf(listOf(row(qty, "25")), "")
            assertEquals(
                listOf<String?>("Quantity for \"Extra walk\" must be a number greater than zero."),
                preview.qtyProblems,
            )
        }
    }
    @Test
    fun `an empty box is still being typed, not refused`() {
        val preview = invoiceEditPreviewOf(listOf(row("1", "")), "")
        assertEquals(listOf<String?>(null), preview.unitProblems)
        assertEquals(1, preview.unreadable)
    }
    @Test
    fun `the words match the save's refusal`() {
        assertEquals(
            invoiceEditLinesParse(listOf(row("1", "abc")), "").error,
            lineUnitProblem("Extra walk", 0, "abc"),
        )
        assertEquals(
            invoiceEditLinesParse(listOf(row("0", "25")), "").error,
            lineQtyProblem("Extra walk", 0, "0"),
        )
        assertEquals("Quantity for Line 2 must be a number greater than zero.", lineQtyProblem(" ", 1, "x"))
        assertNull(lineQtyProblem("Extra walk", 0, "2.5"))
    }
    @Test
    fun `record payment names the box it cannot read`() {
        assertEquals(emptyMap<String, String>(), recordPaymentBoxProblems("", "", "", "", ""))
        val problems = recordPaymentBoxProblems("-5", "abc", "", "", "")
        assertEquals("Amount needs a dollar amount, for example 25.00.", problems["Amount"])
        assertEquals("Tip needs a dollar amount, or leave it empty.", problems["Tip"])
        assertEquals(
            "Not yet: Amount and Tip cannot be read.",
            recordPaymentSplitCopy(null, null, unreadable = RECORD_PAYMENT_BOX_NAMES.filter { problems.containsKey(it) }),
        )
        assertEquals("Not yet: Fees cannot be read.", recordPaymentNotYetCopy(listOf("Fees")))
        assertEquals("Not yet: one of the amounts above cannot be read.", recordPaymentSplitCopy(null, null))
    }

    @Test
    fun `an empty Amount asks for it rather than saying it cannot be read`() {
        assertEquals("Not yet: fill in Amount.", recordPaymentSplitCopy(null, null, missing = listOf("Amount")))
        assertEquals("Not yet: Tip cannot be read.", recordPaymentNotYetCopy(listOf("Tip"), listOf("Amount")))
    }
}
