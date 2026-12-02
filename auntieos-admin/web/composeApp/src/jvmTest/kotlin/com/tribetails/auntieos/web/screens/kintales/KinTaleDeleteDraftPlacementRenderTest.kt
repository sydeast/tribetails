package com.tribetails.auntieos.web.screens.kintales

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.KinCareReport
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * #2055 on the desktop console: Delete draft arrives with the first save. In the
 * composer's header it sat between Close and Send, so its arrival pushed Close
 * left and put Delete draft where Close had been. It now sits on the far side
 * of the header's spacer, left of Close, so Close and Send keep their places.
 */
@OptIn(ExperimentalTestApi::class)
class KinTaleDeleteDraftPlacementRenderTest {

    @BeforeTest
    fun setUp() = JvmFirestoreFixtures.clear()

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private val draft = KinCareReport(
        _id = "r-draft",
        sessionId = "s1",
        kinfolkId = "kf1",
        kinfolkName = "The Whitfields",
        title = "Park day",
        bodyCopy = "Biscuit found a stick.",
        status = "DRAFT",
        createdAt = "2026-07-16T15:00:00Z",
        updatedAt = "2026-07-16T15:05:00Z",
    )

    private fun ComposeUiTest.waitForText(text: String) =
        waitUntil(timeoutMillis = 10_000) { onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }

    private fun ComposeUiTest.leftOf(text: String): Float =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().first().boundsInRoot.left

    @Test
    fun deleteDraftSitsLeftOfCloseAndSend() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.sessions = listOf(
            KinCareSession(_id = "s1", kinfolkId = "kf1", kinfolkName = "The Whitfields", status = "DEPARTED"),
        )
        JvmFirestoreFixtures.kinfolk = listOf(Kinfolk(_id = "kf1"))
        JvmFirestoreFixtures.allKin = emptyList()
        JvmFirestoreFixtures.reports = listOf(draft)
        setContent { AuntieAppTheme(themeMode = ThemeMode.DARK) { KinTaleComposeScreen(sessionId = "s1", onClose = {}) } }

        waitForText("Delete draft")
        waitForText("Close")
        val delete = leftOf("Delete draft")
        val close = leftOf("Close")
        assertTrue(delete < close, "Delete draft ($delete) should sit left of Close ($close)")
    }
}
