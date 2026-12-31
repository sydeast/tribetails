@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.ui

import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.screens.setThemedContent
import kotlin.test.Test
import kotlin.test.assertEquals

/** #2909: Sign out ends every session on the account, so it says so and waits for a yes. */
class SignOutEverywhereDialogTest {
    @Test
    fun saysEveryDeviceIsSignedOut_andWaitsForAYes() = runComposeUiTest {
        var signedOut = 0
        setThemedContent {
            val signOut = rememberConfirmedSignOut(signedIn = true, isOperator = false) { signedOut++ }
            TextButton(onClick = signOut) { Text("Sign out") }
        }
        onNodeWithText("Sign out").performClick()
        waitForIdle()
        onNodeWithText(SIGN_OUT_EVERYWHERE_TITLE).assertIsDisplayed()
        onNodeWithText("on this device and on every other phone, tablet and computer", substring = true).assertIsDisplayed()
        onNodeWithText("AuntieOS", substring = true).assertDoesNotExist()
        assertEquals(0, signedOut)
        onNodeWithText("Cancel").performClick()
        waitForIdle()
        onNodeWithText(SIGN_OUT_EVERYWHERE_TITLE).assertDoesNotExist()
        assertEquals(0, signedOut)
        onNodeWithText("Sign out").performClick()
        waitForIdle()
        onNodeWithText("Yes, sign out").performClick()
        waitForIdle()
        onNodeWithText(SIGN_OUT_EVERYWHERE_TITLE).assertDoesNotExist()
        assertEquals(1, signedOut)
    }

    @Test
    fun anOperatorIsToldAuntieOsIsSignedOutToo() = runComposeUiTest {
        setThemedContent {
            val signOut = rememberConfirmedSignOut(signedIn = true, isOperator = true) {}
            TextButton(onClick = signOut) { Text("Sign out") }
        }
        onNodeWithText("Sign out").performClick()
        waitForIdle()
        onNodeWithText("That includes AuntieOS.", substring = true).assertIsDisplayed()
    }

    @Test
    fun withNobodySignedIn_thereIsNothingToAsk() = runComposeUiTest {
        var left = 0
        setThemedContent {
            val signOut = rememberConfirmedSignOut(signedIn = false, isOperator = false) { left++ }
            TextButton(onClick = signOut) { Text("Go to sign in") }
        }
        onNodeWithText("Go to sign in").performClick()
        waitForIdle()
        onNodeWithText(SIGN_OUT_EVERYWHERE_TITLE).assertDoesNotExist()
        assertEquals(1, left)
    }
}
