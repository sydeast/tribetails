package com.tribetails.auntieos.ui.admin

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.data.model.RenamedTag
import com.tribetails.auntieos.data.model.TagDef
import com.tribetails.auntieos.data.model.TagScope
import com.tribetails.auntieos.data.model.encodeTagDefs
import com.tribetails.auntieos.data.model.paletteColor
import com.tribetails.auntieos.data.model.renameTag
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import com.tribetails.auntieos.ui.theme.ThemeMode
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #1990: a tag can be renamed on Settings > Tags. The rename goes through
 * `renameBusinessTag` (list row and every record carrying the name), keeps the
 * colour and emoji, and a refused name is said in the dialog before anything
 * is sent.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TagRenameTest {

    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var mockRepo: AuntieRepository

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        mockRepo = mockk()
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun def(name: String, token: String = "teal", icon: String = "") =
        TagDef(name = name, color = paletteColor(token), icon = icon)

    private fun settings(household: List<TagDef> = emptyList(), pet: List<TagDef> = emptyList()) =
        BusinessSettings(householdTags = encodeTagDefs(household), petTags = encodeTagDefs(pet))

    private suspend fun loadedViewModel(settings: BusinessSettings): AdminSettingsViewModel {
        coEvery { mockRepo.getBusinessSettings() } returns Result.success(settings)
        val vm = AdminSettingsViewModel(repository = mockRepo)
        vm.loadBusinessSettings()
        return vm
    }

    // ── The pure list half ──────────────────────────────────────────────────

    @Test
    fun `renameTag renames in place, keeps colour and emoji, and allows a casing change`() {
        assertEquals(
            listOf(def("VIP"), def("Slow pay", "gold", "🐢")),
            renameTag(listOf(def("VIP"), def("Slow pyy", "gold", "🐢")), "slow PYY", "  Slow   pay "),
        )
        assertEquals(listOf(def("VIP")), renameTag(listOf(def("vip")), "vip", "VIP"))
    }

    @Test
    fun `renameTag refuses a blank, unchanged or taken name in the web's words`() {
        val vocab = listOf(def("VIP"), def("Walks"))
        assertEquals("A tag name is required.", assertThrows(IllegalArgumentException::class.java) { renameTag(vocab, "Walks", " ") }.message)
        assertEquals(
            "The new name is the same as the old one.",
            assertThrows(IllegalArgumentException::class.java) { renameTag(vocab, "Walks", "Walks ") }.message,
        )
        assertEquals(
            "A \"VIP\" tag already exists.",
            assertThrows(IllegalArgumentException::class.java) { renameTag(vocab, "Walks", "vip") }.message,
        )
    }

    @Test
    fun `the summary names both names and the server's count`() {
        assertEquals("\"A\" is now \"B\" on 2 households.", tagRenamedSummary(TagScope.HOUSEHOLD, "A", "B", 2))
        assertEquals("\"A\" is now \"B\" on 1 household.", tagRenamedSummary(TagScope.HOUSEHOLD, "A", "B", 1))
        assertEquals("\"A\" is now \"B\". No Kin were carrying it.", tagRenamedSummary(TagScope.PET, "A", "B", 0))
    }

    // ── The view-model action ───────────────────────────────────────────────

    @Test
    fun `sends scope, old and new name, then renames the row in place and reports the count`() =
        runTest(testDispatcher) {
            val vm = loadedViewModel(settings(household = listOf(def("VIP"), def("Slow pyy", "gold", "🐢"))))
            coEvery { mockRepo.renameBusinessTag("household", "Slow pyy", "Slow pay") } returns
                Result.success(RenamedTag("Slow pyy", "Slow pay", 2))

            vm.renameBusinessTag(TagScope.HOUSEHOLD, "Slow pyy", "Slow pay")
            advanceUntilIdle()

            coVerify(exactly = 1) { mockRepo.renameBusinessTag("household", "Slow pyy", "Slow pay") }
            val state = vm.uiState.value
            assertEquals(
                listOf(def("VIP"), def("Slow pay", "gold", "🐢")),
                tagVocabFor(state.businessSettings, TagScope.HOUSEHOLD),
            )
            assertEquals("\"Slow pyy\" is now \"Slow pay\" on 2 households.", state.tagRenameMessage)
            assertNull(state.tagRenameError)
            assertEquals(false, state.tagRenameBusy)
        }

    @Test
    fun `a refused rename changes nothing and keeps the server's sentence`() =
        runTest(testDispatcher) {
            val vm = loadedViewModel(settings(pet = listOf(def("Meds"))))
            coEvery { mockRepo.renameBusinessTag("pet", "Meds", "VIP") } returns
                Result.failure(IllegalStateException("A \"VIP\" tag already exists."))

            vm.renameBusinessTag(TagScope.PET, "Meds", "VIP")
            advanceUntilIdle()

            val state = vm.uiState.value
            assertEquals(listOf("Meds"), tagVocabFor(state.businessSettings, TagScope.PET).map { it.name })
            assertEquals("A \"VIP\" tag already exists.", state.tagRenameError)
            assertNull(state.tagRenameMessage)
        }

    // ── The panel ───────────────────────────────────────────────────────────

    private fun showPanel(
        settings: BusinessSettings,
        onRename: (TagScope, String, String) -> Unit,
    ) {
        rule.setContent {
            AuntieOSTheme(themeMode = ThemeMode.DARK) {
                TagVocabularyPanel(
                    settings = settings,
                    isLoading = false,
                    saveBusy = false,
                    saveError = null,
                    saved = false,
                    onSaveTags = { _, _ -> },
                    onReloadTags = {},
                    removeBusy = false,
                    removeMessage = null,
                    removeError = null,
                    onRemoveTag = { _, _ -> },
                    onDismissRemoveFeedback = {},
                    onRenameTag = onRename,
                )
            }
        }
    }

    @Test
    fun `Rename opens a dialog with the name, and confirming sends the new name`() {
        var sent: Triple<TagScope, String, String>? = null
        showPanel(settings(household = listOf(def("Slow pyy")))) { s, f, t -> sent = Triple(s, f, t) }

        rule.onNodeWithText("Rename").performClick()
        rule.onNodeWithText("Rename \"Slow pyy\"").assertIsDisplayed()
        val box = rule.onNode(hasSetTextAction() and hasText("Slow pyy"))
        box.performTextReplacement("Slow pay")
        rule.onAllNodesWithText("Rename")[1].performClick()

        assertEquals(Triple(TagScope.HOUSEHOLD, "Slow pyy", "Slow pay"), sent)
    }

    @Test
    fun `a taken name is refused in the dialog and nothing is sent`() {
        var sent = false
        showPanel(settings(household = listOf(def("Walks"), def("VIP")))) { _, _, _ -> sent = true }

        rule.onAllNodesWithText("Rename")[0].performClick()
        val box = rule.onNode(hasSetTextAction() and hasText("Walks"))
        box.performTextReplacement("vip")
        rule.onAllNodesWithText("Rename")[2].performClick()

        rule.onNodeWithText("A \"VIP\" tag already exists.").assertIsDisplayed()
        assertEquals(false, sent)
    }
}
