package com.tribetails.auntieos.web.screens.kintales
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.KinCareReport
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.screens.communicate.LocalIsAuntie
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue
/** #2932: the composer's send confirm asks the owner which writing voice the KinTale teaches. */
@OptIn(ExperimentalTestApi::class)
class KinTaleSendVoiceRenderTest {
    @BeforeTest
    fun setUp() = JvmFirestoreFixtures.clear()
    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()
    private fun ComposeUiTest.shown(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.press(label: String) {
        onAllNodes(hasText(label) and hasClickAction()).onFirst().performSemanticsAction(SemanticsActions.OnClick)
        waitForIdle()
    }
    private fun ComposeUiTest.openConfirm(isAuntie: Boolean) {
        JvmFirestoreFixtures.sessions = listOf(
            KinCareSession(_id = "s1", kinfolkId = "kf1", kinfolkName = "The Whitfields", status = "DEPARTED"),
        )
        JvmFirestoreFixtures.kinfolk = listOf(Kinfolk(_id = "kf1"))
        JvmFirestoreFixtures.allKin = emptyList()
        JvmFirestoreFixtures.reports = listOf(
            KinCareReport(
                _id = "r-draft", sessionId = "s1", kinfolkId = "kf1", kinfolkName = "The Whitfields",
                title = "Park day", bodyCopy = "Biscuit found a stick.", status = "DRAFT",
                createdAt = "2026-07-16T15:00:00Z", updatedAt = "2026-07-16T15:05:00Z",
            ),
        )
        JvmFirestoreFixtures.callableResponses = mapOf(
            "sendKinTaleReport" to """{"ok":true,"reportId":"r-draft","alreadySent":false}""",
        )
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                CompositionLocalProvider(LocalIsAuntie provides isAuntie) {
                    KinTaleComposeScreen(sessionId = "s1", onClose = {})
                }
            }
        }
        waitUntil(timeoutMillis = 10_000) { shown("Park day") }
        press("Send to The Whitfields")
        waitUntil(timeoutMillis = 10_000) { shown("Send this KinTale?") }
    }
    private fun sent() = JvmFirestoreFixtures.callablePayloads.filter { it.first == "sendKinTaleReport" }.map { it.second }
    @Test
    fun theSendCarriesTheVoiceTheOwnerPicked() = runDesktopComposeUiTest {
        openConfirm(isAuntie = false)
        press("LAINA")
        press("Send KinTale")
        waitUntil(timeoutMillis = 10_000) { sent().isNotEmpty() }
        assertTrue(sent().single().contains("\"trainsVoices\":[\"laina\"]"), sent().single())
    }
    @Test
    fun anAuntieIsNotOfferedTheChoice() = runDesktopComposeUiTest {
        openConfirm(isAuntie = true)
        assertFalse(shown("LAINA"), "An Auntie was offered LAINA")
    }
}
