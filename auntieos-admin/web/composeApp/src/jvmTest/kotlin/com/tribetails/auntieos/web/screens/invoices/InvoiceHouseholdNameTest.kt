package com.tribetails.auntieos.web.screens.invoices

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.Test
import kotlin.test.assertEquals

/** #1955: on the console, an invoice's household name opens its kinfolk profile. */
@OptIn(ExperimentalTestApi::class)
class InvoiceHouseholdNameTest {

    @Test
    fun theHouseholdNameOpensItsProfile() = runDesktopComposeUiTest {
        var opened: String? = null
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                InvoiceHouseholdName("Wanda Thorne", " fam1 ") { opened = it }
            }
        }
        onNodeWithText("Wanda Thorne").assertHasClickAction().performClick()
        waitForIdle()
        assertEquals("fam1", opened)
    }

    @Test
    fun noHouseholdIdKeepsThePlainName() = runDesktopComposeUiTest {
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                InvoiceHouseholdName("Wanda Thorne", "") {}
            }
        }
        onNodeWithText("Wanda Thorne").assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnClick))
    }

    @Test
    fun noWayToOpenItKeepsThePlainName() = runDesktopComposeUiTest {
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                InvoiceHouseholdName("Wanda Thorne", "fam1", null)
            }
        }
        onNodeWithText("Wanda Thorne").assert(SemanticsMatcher.keyNotDefined(SemanticsActions.OnClick))
    }
}
