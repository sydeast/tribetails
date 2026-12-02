package com.tribetails.auntieos.web.ui.shell

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.Test
import kotlin.test.assertEquals

/** #2132: the shell's Sign out asks first; only "Yes, sign out" ends the session. */
@OptIn(ExperimentalTestApi::class)
class SignOutConfirmRenderTest {

    @Test
    fun signOutAsksFirstAndCancelKeepsTheSession() = runDesktopComposeUiTest {
        var signOuts = 0
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                AppShell(current = Destination.Home, onNavigate = {}, onSignOut = { signOuts++ }) {}
            }
        }
        onAllNodesWithText("Sign out").onFirst().performClick()
        waitForIdle()
        onNodeWithText(SIGN_OUT_CONFIRM_TITLE).assertExists()
        assertEquals(0, signOuts)
        onNodeWithText("Cancel").performClick()
        waitForIdle()
        onNodeWithText(SIGN_OUT_CONFIRM_TITLE).assertDoesNotExist()
        assertEquals(0, signOuts)

        onAllNodesWithText("Sign out").onFirst().performClick()
        waitForIdle()
        onNodeWithText(SIGN_OUT_CONFIRM_LABEL).performClick()
        waitForIdle()
        assertEquals(1, signOuts)
        onNodeWithText(SIGN_OUT_CONFIRM_TITLE).assertDoesNotExist()
    }
}
