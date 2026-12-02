package com.tribetails.auntieos.ui.admin

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.components.ReportUnsaved
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import com.tribetails.auntieos.ui.theme.ThemeMode
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #1981: going back from a Settings section to the list with edits that are not
 * saved asks first, because the section's drafts do not survive leaving it.
 * Nothing is asked when nothing is unsaved.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SettingsUnsavedGuardTest {

    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private var backs = 0

    private fun show(startDirty: Boolean) {
        rule.setContent {
            AuntieOSTheme(themeMode = ThemeMode.DARK) {
                AdminSettingsSectionNav(
                    selected = SettingsSection.BookingRules,
                    onSelect = {},
                    onBackToList = { backs++ },
                    detail = {
                        var dirty by remember { mutableStateOf(startDirty) }
                        ReportUnsaved(dirty)
                        PrimaryButton(label = if (dirty) "Make clean" else "Make dirty", onClick = { dirty = !dirty })
                    },
                )
            }
        }
    }

    @Test
    fun `with unsaved edits, All settings asks, Keep editing stays, Discard goes back`() {
        show(startDirty = true)
        rule.onNodeWithText("All settings").performClick()
        rule.onNodeWithText(UNSAVED_LEAVE_TITLE).assertIsDisplayed()
        rule.onNodeWithText(UNSAVED_LEAVE_BODY).assertIsDisplayed()
        rule.onNodeWithText("Keep editing").performClick()
        rule.onNodeWithText(UNSAVED_LEAVE_TITLE).assertDoesNotExist()
        assertEquals(0, backs)

        rule.onNodeWithText("All settings").performClick()
        rule.onNodeWithText("Discard changes").performClick()
        assertEquals(1, backs)
    }

    @Test
    fun `with nothing unsaved, All settings goes straight back`() {
        show(startDirty = false)
        rule.onNodeWithText("All settings").performClick()
        rule.onNodeWithText(UNSAVED_LEAVE_TITLE).assertDoesNotExist()
        assertEquals(1, backs)
    }

    @Test
    fun `an edit made clean again stops asking`() {
        show(startDirty = true)
        rule.onNodeWithText("Make clean").performClick()
        rule.onNodeWithText("All settings").performClick()
        rule.onNodeWithText(UNSAVED_LEAVE_TITLE).assertDoesNotExist()
        assertEquals(1, backs)
    }
}
