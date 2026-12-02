package com.tribetails.auntieos.web.screens.admin

import com.tribetails.auntieos.web.data.TemplateService
import com.tribetails.auntieos.web.data.TemplateService.TemplateSection
import com.tribetails.auntieos.web.data.saveTemplatePayload
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** #2535: usage instructions and sections on the desktop console, with the web's #2084 rule. */
class TemplateGuidanceTest {

    private val tpl = TemplateService.EmailTemplate(
        templateId = "invoice.sent", subject = "S", body = "B", html = null, title = "Invoice sent",
        description = null, tags = emptyList(), category = null,
    )

    @Test
    fun anEmptyRowIsDroppedAndTheRestTrimmed() {
        assertEquals(
            listOf(TemplateSection("Opening", "The greeting")),
            parseTemplateSections(listOf(TemplateSection(" Opening ", " The greeting "), TemplateSection(" ", ""))),
        )
    }

    @Test
    fun aRowWithTextAndNoTitleIsNamed() {
        val rows = listOf(TemplateSection("", "Typed"), TemplateSection("", ""), TemplateSection("Ok", ""))
        assertEquals(mapOf(0 to "Give this section a title, or remove it."), templateSectionTitleErrors(rows))
    }

    @Test
    fun untouchedFieldsKeepWhatWasLoadedNullIncluded() {
        assertEquals(null to null, guidanceToSave(null, null, "", emptyList()))
        val loaded = listOf(TemplateSection("A", "a"))
        assertEquals("Use" to loaded, guidanceToSave("Use", loaded, "Use", loaded))
        assertEquals(
            "Edited" to listOf(TemplateSection("B", "")),
            guidanceToSave("Use", loaded, " Edited ", listOf(TemplateSection(" B ", ""), TemplateSection("", ""))),
        )
    }

    @Test
    fun thePayloadSendsBothWhenKnownAndLeavesThemOutWhenNot() {
        val known = saveTemplatePayload(
            tpl.copy(usageInstructions = " Use on send ", sectionDefinitions = listOf(TemplateSection("A", "a"), TemplateSection("", ""))),
        )
        assertEquals("Use on send", known["usageInstructions"]?.jsonPrimitive?.content)
        val rows = known["sectionDefinitions"] as JsonArray
        assertEquals(1, rows.size)
        assertEquals(JsonPrimitive("A"), rows[0].jsonObject["title"])
        val unknown = saveTemplatePayload(tpl)
        assertFalse(unknown.containsKey("usageInstructions"))
        assertFalse(unknown.containsKey("sectionDefinitions"))
    }
}
