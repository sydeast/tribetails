package com.tribetails.auntieos.web.screens.kintales

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2863: Ask Auntie is the owner's generator and refuses an Auntie, so the
 * desktop KinTale composer does not offer it to her, as admin web does. The
 * owner keeps it.
 */
@OptIn(ExperimentalTestApi::class)
class KinTaleAskAuntieRoleRenderTest {

    @BeforeTest
    fun setUp() = JvmFirestoreFixtures.clear()

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private fun ComposeUiTest.show(isAuntie: Boolean) {
        JvmFirestoreFixtures.sessions = listOf(
            KinCareSession(_id = "s1", kinfolkId = "kf1", kinfolkName = "The Whitfields", status = "DEPARTED"),
        )
        JvmFirestoreFixtures.kinfolk = listOf(Kinfolk(_id = "kf1"))
        JvmFirestoreFixtures.allKin = emptyList()
        JvmFirestoreFixtures.reports = emptyList()
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                KinTaleComposeScreen(sessionId = "s1", onClose = {}, isAuntie = isAuntie)
            }
        }
        // The tale's block is on screen, so an absent button is absent from
        // the composer, not from a screen still loading.
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("THE TALE", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun ComposeUiTest.askAuntieButtons() =
        onAllNodesWithText("Ask Auntie", useUnmergedTree = true).fetchSemanticsNodes().size

    @Test
    fun anAuntieIsNotOfferedAskAuntie() = runDesktopComposeUiTest {
        show(isAuntie = true)
        assertEquals(0, askAuntieButtons())
    }

    @Test
    fun theOwnerIsOfferedAskAuntie() = runDesktopComposeUiTest {
        show(isAuntie = false)
        assertEquals(1, askAuntieButtons())
    }
}
