package com.tribetails.auntieos.web.screens.settings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.FakeAuntieDataSource
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2147: the desktop Time Off panel adds a yearly closure and the eleven US
 * holidays in one click each, writing the stored strings web and Android
 * write. Before, its add row only took a one-time date and a name.
 */
@OptIn(ExperimentalTestApi::class)
class TimeOffYearlyRenderTest {
    @AfterTest fun tearDown() = JvmFirestoreFixtures.clear()

    private var stored: List<String> = emptyList()

    private fun ComposeUiTest.showPanel(initial: List<String> = emptyList()) {
        stored = initial
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                var holidays by remember { mutableStateOf(initial) }
                var date by remember { mutableStateOf("") }
                var name by remember { mutableStateOf("") }
                TimeOffPanel(
                    client = remember { FirestoreClient() },
                    vm = remember { SettingsViewModel(FakeAuntieDataSource()) },
                    settingsData = BusinessSettings(timeZone = "America/Chicago"),
                    settingsLoaded = true,
                    scope = rememberCoroutineScope(),
                    businessName = "", businessEmail = "", businessPhone = "", businessAddress = "",
                    businessHours = emptyMap(),
                    observedHolidays = emptySet(), onObservedHolidays = {},
                    companyHolidays = holidays, onCompanyHolidays = { holidays = it; stored = it },
                    newHolidayDate = date, onNewHolidayDate = { date = it },
                    newHolidayName = name, onNewHolidayName = { name = it },
                )
            }
        }
        onNodeWithText("Time Off", useUnmergedTree = true).performClick()
        waitForIdle()
    }

    /** Opens the select showing [current] and picks [option] from its menu (the menu item is the last match). */
    private fun ComposeUiTest.pick(current: String, option: String) {
        onNode(hasText(current) and hasClickAction()).performClick()
        waitForIdle()
        val items = onAllNodes(hasText(option) and hasClickAction())
        items[items.fetchSemanticsNodes().size - 1].performClick()
        waitForIdle()
    }

    @Test
    fun aOneClickHolidayAddsTheYearlyEntryAndIsNotOfferedTwice() = runDesktopComposeUiTest(width = 1400, height = 3200) {
        showPanel()
        onNode(hasText("Thanksgiving") and hasClickAction() and hasAnyAncestor(hasTestTag(TIME_OFF_PRESETS_TAG))).performClick()
        waitForIdle()
        assertEquals(listOf("yearly-nth:11-4-4|Thanksgiving"), stored)
        // The chip is held once its holiday is on the list: a second press adds nothing.
        onNode(hasText("Thanksgiving") and hasAnyAncestor(hasTestTag(TIME_OFF_PRESETS_TAG)), useUnmergedTree = true).performClick()
        waitForIdle()
        assertEquals(listOf("yearly-nth:11-4-4|Thanksgiving"), stored)
        onNode(hasText("Christmas Day") and hasClickAction() and hasAnyAncestor(hasTestTag(TIME_OFF_PRESETS_TAG))).assertIsEnabled()
    }

    @Test
    fun aYearlyLastWeekdayClosureIsAddedFromThePicks() = runDesktopComposeUiTest(width = 1400, height = 3200) {
        showPanel()
        pick("One time (pick a date)", "Every year, last weekday of the month (e.g. last Monday)")
        pick("Pick a month", "August")
        pick("Pick a weekday", "Saturday")
        // Nothing can be added until the name is in.
        onAllNodes(hasText("Add") and hasClickAction())[0].assertIsNotEnabled()
        // The first text field in the panel is the closure name (Special hours' fields come after).
        onAllNodes(hasSetTextAction())[0].performTextInput("Deep clean")
        waitForIdle()
        onAllNodes(hasText("Add") and hasClickAction())[0].performClick()
        waitForIdle()
        assertEquals(listOf("yearly-last:08-6|Deep clean"), stored)
    }
}
