package com.tribetails.auntieos.web.screens.invoices
import com.tribetails.auntieos.web.screens.kintales.kinTaleNoMatchTitle
import kotlin.test.Test
import kotlin.test.assertEquals
/** #2008: an emptied list names the search or the tab, never "loaded" rows. */
class InvoiceNoMatchTest {
    @Test
    fun `a search names what was searched`() {
        assertEquals("No invoices match \"bakers\"", invoiceNoMatchTitle("  bakers ", InvoiceFilter.Paid))
    }
    @Test
    fun `a tab with no search names the tab`() {
        assertEquals("No draft invoices", invoiceNoMatchTitle("", InvoiceFilter.Draft))
        assertEquals("No invoices", invoiceNoMatchTitle(" ", InvoiceFilter.All))
        // A household pick that leaves nothing names the household.
        assertEquals("No invoices for the Bakers", invoiceNoMatchTitle("", InvoiceFilter.All, "the Bakers"))
        assertEquals("No paid invoices for the Bakers", invoiceNoMatchTitle("", InvoiceFilter.Paid, " the Bakers "))
    }
    @Test
    fun `a KinTales search names what was searched`() {
        assertEquals("No KinTales match \"zzzz\"", kinTaleNoMatchTitle(" zzzz"))
    }
}
