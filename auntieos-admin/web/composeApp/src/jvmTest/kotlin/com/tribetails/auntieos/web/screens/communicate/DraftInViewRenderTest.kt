package com.tribetails.auntieos.web.screens.communicate
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.data.GeneratedDraft
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
/**
 * #2912: a draft is brought into view and stays there while what is above it is
 * still loading. #2913: the owner picks which voice learns from her edits.
 */
@OptIn(ExperimentalTestApi::class)
class DraftInViewRenderTest {
    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()
    private val draft = GeneratedDraft(
        _id = "gd1",
        status = "generated",
        communication_type = "visit_report",
        kinfolk_id = "kf1",
        kinfolk_name = "Dana Halbrook",
        generated_copy = "Biscuit chased every leaf in the yard.",
        generated_title = "Leaf patrol",
        raw_notes = "chased leaves, ate dinner",
    )
    private fun ComposeUiTest.shown(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private var above by mutableStateOf(1_500.dp)
    private val reveal = DraftReveal()
    private fun ComposeUiTest.page() = setContent {
        AuntieAppTheme(themeMode = ThemeMode.DARK) {
            Box(Modifier.fillMaxWidth().height(600.dp)) {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Column(Modifier.fillMaxWidth().draftPage(reveal)) {
                        Spacer(Modifier.height(above).testTag("above"))
                        Box(Modifier.shownBy(reveal).fillMaxWidth().height(60.dp).testTag("draft"))
                        Spacer(Modifier.height(1_500.dp))
                    }
                }
            }
        }
    }
    private fun ComposeUiTest.draftTop() = onNodeWithTag("draft").getUnclippedBoundsInRoot().top
    @Test
    fun theDraftIsShownAndStaysShownWhileThePageAboveItGrows() = runDesktopComposeUiTest {
        page()
        waitForIdle()
        assertTrue(draftTop() > 600.dp, "the draft starts below the screen")
        reveal.show()
        waitForIdle()
        assertTrue(draftTop() in 0.dp..540.dp, "the draft was not brought into view: ${draftTop()}")
        above = 2_300.dp
        waitForIdle()
        assertTrue(draftTop() in 0.dp..540.dp, "content above pushed the draft away: ${draftTop()}")
    }
    @Test
    fun aPressOnThePageLetsTheDraftGo() = runDesktopComposeUiTest {
        page()
        reveal.show()
        waitForIdle()
        onNodeWithTag("draft").performTouchInput { click(Offset(5f, 5f)) }
        waitForIdle()
        assertFalse(reveal.holding)
        val before = draftTop()
        above = 2_300.dp
        waitForIdle()
        assertEquals(before + 800.dp, draftTop(), "the page moved under the operator")
    }
    private fun ComposeUiTest.openDraft(auntie: Boolean, row: GeneratedDraft = draft) {
        JvmFirestoreFixtures.kinfolk = listOf(Kinfolk(_id = "kf1", firstName = "Dana", lastName = "Halbrook"))
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                CompositionLocalProvider(LocalIsAuntie provides auntie) { CommunicateScreen(openDraft = row) }
            }
        }
        waitUntil(timeoutMillis = 10_000) { shown(DRAFT_BELOW_COPY) }
    }
    @Test
    fun anOpenedDraftBringsItsNotesAndCarriesTheVoiceTheOwnerPicked() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.callableResponses = mapOf("publishGeneratedDraft" to """{"ok":true,"reportId":"r9"}""")
        openDraft(auntie = false)
        assertTrue(shown("chased leaves, ate dinner"), "the notes were not restored")
        assertTrue(shown("WHICH VOICE LEARNS FROM YOUR EDITS"), "the owner was not offered the voice choice")
        onNode(hasText("Both") and hasClickAction()).performScrollTo().performClick()
        onNode(hasText("Approve and send") and hasClickAction()).performScrollTo().performClick()
        waitUntil(timeoutMillis = 10_000) { shown("Send now") }
        onNode(hasText("Send now") and hasClickAction()).performClick()
        waitUntil(timeoutMillis = 10_000) { JvmFirestoreFixtures.lastCallableName == "publishGeneratedDraft" }
        val sent = Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson!!).jsonObject
        assertEquals(listOf("auntie", "laina"), sent["trainsVoices"]!!.jsonArray.map { it.jsonPrimitive.content })
    }
    @Test
    fun anAuntieIsOfferedNoVoice() = runDesktopComposeUiTest {
        openDraft(auntie = true)
        assertFalse(shown("WHICH VOICE LEARNS FROM YOUR EDITS"))
    }
    @Test
    fun aBlogDraftIsSentToNobodySoItHasNoVoiceChoice() = runDesktopComposeUiTest {
        openDraft(auntie = false, row = draft.copy(communication_type = "blog_post"))
        assertFalse(shown("WHICH VOICE LEARNS FROM YOUR EDITS"))
    }
    @Test
    fun olderNotesAreReadInTheirOwnSpelling() {
        assertEquals("older", GeneratedDraft(rawNotes = " older ").notes())
        assertEquals("newer", GeneratedDraft(raw_notes = "newer", rawNotes = "older").notes())
        assertEquals("", GeneratedDraft().notes())
    }
}
