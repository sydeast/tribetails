package com.tribetails.auntieos.ui.invoices

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.tribetails.auntieos.data.model.Invoice
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #1955: the household name on an invoice opens that household's kinfolk profile. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w1080dp-h4000dp-xhdpi")
class InvoiceHeaderHouseholdLinkTest {

    @get:Rule
    val rule = createComposeRule()

    private fun invoice(kinfolkId: String) = Invoice(
        id = "inv1",
        kinfolkId = kinfolkId,
        kinfolkName = "Wanda Thorne",
        invoiceNumber = "1029",
        total = 40.00,
        status = "open",
    )

    @Test
    fun theHouseholdNameOpensItsProfile() {
        var opened: String? = null
        rule.setContent {
            AuntieOSTheme {
                InvoiceHeaderBar(invoice = invoice("fam1"), state = null, overdue = false, onOpenKinfolk = { opened = it })
            }
        }
        rule.onNodeWithText("Wanda Thorne").assertHasClickAction().performClick()
        assertEquals("fam1", opened)
    }

    @Test
    fun anInvoiceWithNoHouseholdIdKeepsThePlainName() {
        rule.setContent {
            AuntieOSTheme {
                InvoiceHeaderBar(invoice = invoice(""), state = null, overdue = false, onOpenKinfolk = {})
            }
        }
        rule.onNodeWithText("Wanda Thorne").assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnClick))
    }
}
