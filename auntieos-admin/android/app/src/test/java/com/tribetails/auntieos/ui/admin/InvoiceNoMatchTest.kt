package com.tribetails.auntieos.ui.admin
import org.junit.Assert.assertEquals
import org.junit.Test
/** #2008: an emptied list names the search or the tab, never "loaded" rows. */
class InvoiceNoMatchTest {
    @Test
    fun searchNamesWhatWasSearched() {
        assertEquals("No invoices match \"bakers\"", invoiceNoMatchTitle("  bakers ", InvoiceFilter.Paid))
    }
    @Test
    fun tabWithNoSearchNamesTheTab() {
        assertEquals("No draft invoices", invoiceNoMatchTitle("", InvoiceFilter.Draft))
        assertEquals("No invoices", invoiceNoMatchTitle(" ", InvoiceFilter.All))
    }
    @Test
    fun kinTalesSearchNamesWhatWasSearched() {
        assertEquals("No KinTales match \"zzzz\"", kinTaleNoMatchTitle(" zzzz"))
    }
}
