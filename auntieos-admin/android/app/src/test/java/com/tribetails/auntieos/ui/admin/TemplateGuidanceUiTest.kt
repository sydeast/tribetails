package com.tribetails.auntieos.ui.admin

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import com.tribetails.auntieos.data.repository.TemplateRepository
import com.tribetails.auntieos.data.repository.TemplateRepository.TemplateSection
import com.tribetails.auntieos.data.repository.decodeTemplateChannels
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #2535: both Android editors show and save usage instructions and sections, with the #2084 rule. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h3000dp")
class TemplateGuidanceUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private val plain = TemplateRepository.EmailTemplate(
        templateId = "invoice.sent", subject = "Your invoice", body = "Hi there", html = null,
        title = "Invoice sent", description = null, tags = emptyList(), category = null,
        usageInstructions = "Send when an invoice goes out", sectionDefinitions = listOf(TemplateSection("Opening", "The greeting")),
    )
    private val visual = plain.copy(
        templateId = "auth.password.reset", title = "Password reset", body = "", format = "visual",
        headline = "Choose a new password", content = "<p>Hi {{displayName}}</p>",
    )

    private fun repo(t: TemplateRepository.EmailTemplate): TemplateRepository {
        val r = mockk<TemplateRepository>()
        coEvery { r.getTemplateChannels(any()) } returns Result.success(decodeTemplateChannels(emptyMap()))
        coEvery { r.listTemplates() } returns Result.success(listOf(t))
        coEvery { r.listCategories() } returns Result.success(emptyList())
        coEvery { r.listBindings() } returns Result.success(emptyList())
        coEvery { r.previewEmailTemplate(any(), any(), any(), any(), any()) } returns
            Result.success(TemplateRepository.EmailPreview("s", "<p>x</p>", "x", emptyList()))
        coEvery { r.saveTemplate(any(), any()) } returns Result.success(TemplateRepository.SavedTemplate(t.templateId))
        return r
    }

    private fun open(r: TemplateRepository) {
        composeRule.setContent { AuntieOSTheme { TemplateBankBody(templateRepo = r) } }
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Edit").performClick()
        composeRule.waitForIdle()
    }

    @Test
    fun `the markdown editor shows both, refuses an untitled section with text, then saves the edit`() {
        val r = repo(plain)
        open(r)
        composeRule.onNodeWithText("Send when an invoice goes out").assertExists()
        composeRule.onNodeWithText("Opening").assertExists()
        composeRule.onNodeWithTag(ADD_SECTION_TAG).performClick()
        composeRule.onNodeWithTag(sectionDescriptionTag(1)).performTextReplacement("Where the total sits")
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText(SECTION_TITLE_REQUIRED).assertExists()
        coVerify(exactly = 0) { r.saveTemplate(any(), any()) }

        composeRule.onNodeWithTag(sectionTitleTag(1)).performTextReplacement("Total")
        composeRule.onNodeWithText(SECTION_TITLE_REQUIRED).assertDoesNotExist()
        composeRule.onNodeWithTag(USAGE_INSTRUCTIONS_TAG).performTextReplacement("Send with every invoice")
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()
        coVerify(exactly = 1) {
            r.saveTemplate(
                match {
                    it.usageInstructions == "Send with every invoice" &&
                        it.sectionDefinitions == listOf(TemplateSection("Opening", "The greeting"), TemplateSection("Total", "Where the total sits"))
                },
                false,
            )
        }
    }

    @Test
    fun `the markdown editor saves the loaded values when they were not touched`() {
        val r = repo(plain)
        open(r)
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()
        coVerify(exactly = 1) {
            r.saveTemplate(
                match { it.usageInstructions == plain.usageInstructions && it.sectionDefinitions == plain.sectionDefinitions },
                false,
            )
        }
    }

    @Test
    fun `the visual editor shows both and saves a removed section`() {
        val r = repo(visual)
        open(r)
        composeRule.onNodeWithText("Send when an invoice goes out").assertExists()
        composeRule.onNodeWithText("Remove section 1").performClick()
        composeRule.onNodeWithTag(VISUAL_SAVE_TAG).performClick()
        composeRule.waitForIdle()
        coVerify(exactly = 1) {
            r.saveTemplate(match { it.format == "visual" && it.sectionDefinitions == emptyList<TemplateSection>() }, false)
        }
    }

    @Test
    fun `the visual editor refuses an untitled section with text`() {
        val r = repo(visual)
        open(r)
        composeRule.onNodeWithTag(sectionTitleTag(0)).performTextReplacement(" ")
        composeRule.onNodeWithTag(VISUAL_SAVE_TAG).performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithText(SECTION_TITLE_REQUIRED).assertExists()
        coVerify(exactly = 0) { r.saveTemplate(any(), any()) }
    }
}
