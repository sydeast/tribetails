package com.tribetails.auntieos.web.data

import kotlin.test.Test
import kotlin.test.assertEquals

/** #2081: a field no sender fills in comes back from saveTemplate as a warning, never a refusal. */
class SavedTemplateDecodeTest {
    @Test
    fun decodesTheWarnings() {
        assertEquals(
            SavedTemplate("qa-r1.template", listOf("{{nopeVar}} is not a field the app fills in.")),
            decodeSavedTemplate("""{"templateId":"qa-r1.template","warnings":["{{nopeVar}} is not a field the app fills in."]}"""),
        )
    }

    @Test
    fun anOlderReplyHasNoWarnings() {
        assertEquals(SavedTemplate("k"), decodeSavedTemplate("""{"templateId":"k"}"""))
    }

    @Test
    fun aMalformedWarningsFieldReadsAsNone() {
        assertEquals(SavedTemplate("k"), decodeSavedTemplate("""{"templateId":"k","warnings":"nope"}"""))
    }
}
