package com.tribetails.auntieos.ui.admin

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #2132: Sign out asks first, the way the Account screen wires it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SignOutConfirmDialogTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private var signOuts = 0

    private fun show() {
        composeRule.setContent {
            AuntieOSTheme {
                var asking by remember { mutableStateOf(false) }
                PrimaryButton(label = "Sign out", onClick = { asking = true })
                SignOutConfirmDialog(
                    visible = asking,
                    onCancel = { asking = false },
                    onConfirm = { asking = false; signOuts++ },
                )
            }
        }
    }

    @Test
    fun `a tap asks first and Cancel keeps the session`() {
        show()
        composeRule.onNodeWithText("Sign out").performClick()
        composeRule.onNodeWithText(SIGN_OUT_CONFIRM_TITLE).assertExists()
        composeRule.onNodeWithText("Cancel").performClick()
        composeRule.onNodeWithText(SIGN_OUT_CONFIRM_TITLE).assertDoesNotExist()
        assertEquals(0, signOuts)
    }

    @Test
    fun `Yes, sign out ends the session once`() {
        show()
        composeRule.onNodeWithText("Sign out").performClick()
        composeRule.onNodeWithText(SIGN_OUT_CONFIRM_LABEL).performClick()
        composeRule.onNodeWithText(SIGN_OUT_CONFIRM_TITLE).assertDoesNotExist()
        assertEquals(1, signOuts)
        assertEquals("Sign out of AuntieOS?", SIGN_OUT_CONFIRM_TITLE)
    }
}
