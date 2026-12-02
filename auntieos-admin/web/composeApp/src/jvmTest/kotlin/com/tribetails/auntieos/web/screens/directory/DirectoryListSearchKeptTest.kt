package com.tribetails.auntieos.web.screens.directory

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.FakeAuntieDataSource
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #1954 on the console: the Directory list leaves composition when a household card
 * opens its profile. Its search text lives in the view model DirectoryScreen holds,
 * so coming Back draws the list with the same text and the same narrowed cards.
 */
@OptIn(ExperimentalTestApi::class)
class DirectoryListSearchKeptTest {

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    @Test
    fun searchTextSurvivesTheListLeavingAndComingBack() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.allKin = emptyList()
        JvmFirestoreFixtures.sessions = emptyList()
        JvmFirestoreFixtures.reports = emptyList()
        val fake = FakeAuntieDataSource()
        fake.emitKinfolk(
            FirestoreResult.Data(
                listOf(
                    Kinfolk(_id = "a", firstName = "Jamie", lastName = "Halbrook", phoneNumber = "8055550100"),
                    Kinfolk(_id = "b", firstName = "Amy", lastName = "Adams", phoneNumber = "8055550101"),
                ),
            ),
        )
        val vm = DirectoryViewModel(fake)
        var showList by mutableStateOf(true)
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                if (showList) {
                    DirectoryListScreen(
                        vm = vm,
                        activeTab = "Kinfolk",
                        onTabChange = {},
                        onOpenKinfolk = {},
                        onAddKinfolk = {},
                        onEditKin = { _, _ -> },
                    )
                }
            }
        }
        waitUntil(timeoutMillis = 10_000) { onAllNodesWithText("Jamie Halbrook", substring = true).fetchSemanticsNodes().isNotEmpty() }
        onNode(hasSetTextAction()).performTextInput("Amy")
        waitUntil(timeoutMillis = 10_000) { onAllNodesWithText("Jamie Halbrook", substring = true).fetchSemanticsNodes().isEmpty() }

        // A card opened the profile: the list left composition.
        showList = false
        waitForIdle()
        assertTrue(onAllNodesWithText("Amy Adams", substring = true).fetchSemanticsNodes().isEmpty())

        // Back.
        showList = true
        waitUntil(timeoutMillis = 10_000) { onAllNodesWithText("Amy Adams", substring = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(1, onAllNodes(hasSetTextAction() and hasText("Amy")).fetchSemanticsNodes().size)
        assertTrue(onAllNodesWithText("Jamie Halbrook", substring = true).fetchSemanticsNodes().isEmpty())
    }
}
