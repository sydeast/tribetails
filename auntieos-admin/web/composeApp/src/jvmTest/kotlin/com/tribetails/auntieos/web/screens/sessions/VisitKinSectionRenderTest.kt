package com.tribetails.auntieos.web.screens.sessions

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.HouseholdKinRoster
import com.tribetails.auntieos.web.data.RosterKin
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #2351: the visit's own Kin picker on the desktop console, as on admin web
 * and admin Android. Only with "Choose Kin for a visit" on; a Kin already on
 * the visit that is no longer in care is listed, ticked, and kept unless it is
 * unticked.
 */
@OptIn(ExperimentalTestApi::class)
class VisitKinSectionRenderTest {

    private val inCare = listOf(RosterKin("p1", "Biscuit"), RosterKin("p2", "Gravy"))

    private fun ComposeUiTest.show(
        saves: MutableList<List<String>>,
        chooseKin: Boolean = true,
        storedIds: List<String> = listOf("p1", "old"),
        roster: WriteResult<HouseholdKinRoster> = WriteResult.Ok(HouseholdKinRoster(inCare, chooseKin)),
        saveResult: WriteResult<Unit> = WriteResult.Ok(Unit),
    ) {
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                VisitKinSection(
                    sessionId = "s1",
                    kinfolkId = "kf1",
                    storedIds = storedIds,
                    kinNameFor = { if (it == "old") "Old Boy" else null },
                    loadRoster = { roster },
                    save = { _, ids -> saves += ids; saveResult },
                )
            }
        }
        waitForIdle()
    }

    private fun ComposeUiTest.count(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().size

    @Test
    fun aKinNoLongerInCareIsListedAndKeptWhenAnotherKinIsAdded() = runDesktopComposeUiTest {
        val saves = mutableListOf<List<String>>()
        show(saves)
        assertEquals(1, count("Old Boy (no longer in care)"))
        onNodeWithText("Gravy", useUnmergedTree = true).performClick()
        onNodeWithText("Save Kin", useUnmergedTree = true).performClick()
        waitUntil(timeoutMillis = 5_000) { saves.isNotEmpty() }
        assertEquals(listOf(listOf("p1", "old", "p2")), saves)
    }

    @Test
    fun uncheckingTheKinNoLongerInCareTakesItOff() = runDesktopComposeUiTest {
        val saves = mutableListOf<List<String>>()
        show(saves)
        onNodeWithText("Old Boy (no longer in care)", useUnmergedTree = true).performClick()
        onNodeWithText("Save Kin", useUnmergedTree = true).performClick()
        waitUntil(timeoutMillis = 5_000) { saves.isNotEmpty() }
        assertEquals(listOf(listOf("p1")), saves)
    }

    @Test
    fun uncheckingEveryKinSaysItMeansTheWholeHousehold() = runDesktopComposeUiTest {
        show(mutableListOf(), storedIds = listOf("p1"))
        onNodeWithText("Biscuit", useUnmergedTree = true).performClick()
        waitForIdle()
        assertEquals(1, count(VISIT_KIN_NONE_TICKED))
    }

    @Test
    fun aFailedSaveSaysSo() = runDesktopComposeUiTest {
        val saves = mutableListOf<List<String>>()
        show(saves, saveResult = WriteResult.Err("internal"))
        onNodeWithText("Gravy", useUnmergedTree = true).performClick()
        onNodeWithText("Save Kin", useUnmergedTree = true).performClick()
        waitUntil(timeoutMillis = 5_000) { count(VISIT_KIN_SAVE_FAILED) == 1 }
        assertEquals(0, count("internal"))
    }

    @Test
    fun withChoosingKinOffNothingIsOffered() = runDesktopComposeUiTest {
        val saves = mutableListOf<List<String>>()
        show(saves, chooseKin = false)
        assertEquals(0, count("Kin on this visit"))
        assertTrue(saves.isEmpty())
    }

    @Test
    fun whenTheRosterCannotBeReadNothingIsOffered() = runDesktopComposeUiTest {
        show(mutableListOf(), roster = WriteResult.Err("internal"))
        assertEquals(0, count("Kin on this visit"))
    }
}
