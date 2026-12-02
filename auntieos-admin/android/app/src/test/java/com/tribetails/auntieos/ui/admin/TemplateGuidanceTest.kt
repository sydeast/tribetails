package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.data.repository.TemplateRepository
import com.tribetails.auntieos.data.repository.TemplateRepository.TemplateSection
import com.tribetails.auntieos.data.repository.saveTemplatePayload
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** #2535: usage instructions and sections, with the web's #2084 rule. */
class TemplateGuidanceTest {

    private val tpl = TemplateRepository.EmailTemplate(
        templateId = "invoice.sent", subject = "S", body = "B", html = null, title = "Invoice sent",
        description = null, tags = emptyList(), category = null,
    )

    @Test
    fun `an empty row is dropped and the rest are trimmed`() {
        assertEquals(
            listOf(TemplateSection("Opening", "The greeting")),
            parseTemplateSections(listOf(TemplateSection("  Opening ", " The greeting "), TemplateSection(" ", " "))),
        )
    }

    @Test
    fun `a row with text and no title is named, an empty one is not`() {
        val rows = listOf(TemplateSection("", "Typed words"), TemplateSection("", ""), TemplateSection("Ok", ""))
        assertEquals(mapOf(0 to SECTION_TITLE_REQUIRED), templateSectionTitleErrors(rows))
        assertEquals("Give this section a title, or remove it.", SECTION_TITLE_REQUIRED)
    }

    @Test
    fun `untouched fields keep what was loaded, null included`() {
        assertEquals(null to null, guidanceToSave(null, null, "", emptyList()))
        val loaded = listOf(TemplateSection("A", "a"))
        assertEquals("Use it" to loaded, guidanceToSave("Use it", loaded, "Use it", loaded))
    }

    @Test
    fun `edited fields are saved trimmed with empty rows dropped`() {
        assertEquals(
            "When booking" to listOf(TemplateSection("A", "")),
            guidanceToSave(null, null, " When booking ", listOf(TemplateSection(" A ", ""), TemplateSection("", ""))),
        )
        // Clearing both is an edit too: the save writes the empty values.
        assertEquals("" to emptyList<TemplateSection>(), guidanceToSave("Old", listOf(TemplateSection("A", "")), "", emptyList()))
    }

    @Test
    fun `the payload sends both when known and leaves them out when not`() {
        val known = saveTemplatePayload(
            tpl.copy(usageInstructions = " Use on send ", sectionDefinitions = listOf(TemplateSection("A", "a"), TemplateSection(" ", ""))),
            expectNew = false,
        )
        assertEquals("Use on send", known["usageInstructions"])
        assertEquals(listOf(mapOf("title" to "A", "description" to "a")), known["sectionDefinitions"])
        val unknown = saveTemplatePayload(tpl, expectNew = false)
        assertFalse(unknown.containsKey("usageInstructions"))
        assertFalse(unknown.containsKey("sectionDefinitions"))
    }

    @Test
    fun `the visual draft carries both, and an untouched draft saves the template as loaded`() {
        val visual = tpl.copy(format = VISUAL_FORMAT, headline = "H", content = "<p>Hi</p>")
        val draft = VisualDraft.from(visual)
        assertEquals("", draft.usageInstructions)
        assertEquals(visual, visualTemplateToSave(visual, draft))
        val edited = visualTemplateToSave(visual, draft.copy(usageInstructions = "Note", sections = listOf(TemplateSection("A", ""))))
        assertEquals("Note", edited.usageInstructions)
        assertEquals(listOf(TemplateSection("A", "")), edited.sectionDefinitions)
        assertNull(visualTemplateToSave(visual, draft).usageInstructions)
    }
}
