package com.tribetails.auntieos.web.screens.admin
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
/** #2082: the same cases as admin Android's MergeFieldsTest and the web `oldFormatFieldKeys` test. */
class OwnMergeFieldTokensTest {
    @Test
    fun anOldFormatTemplateOffersTheFieldsItUsesSortedAcrossSubjectBodyAndHtml() {
        assertEquals(
            listOf("{{claimUrl}}", "{{expiresInDays}}", "{{primaryDisplayName}}", "{{tribeName}}"),
            ownMergeFieldTokens(
                listOf(
                    "Join {{tribeName}} on MyTribe",
                    "Hello {{primaryDisplayName}}, open {{claimUrl}} ({{ claimUrl }} again)",
                    "<p>{{expiresInDays}} days</p>",
                ),
            ),
        )
    }
    @Test
    fun itNeverOffersTheUsualFieldsATemplateDoesNotUse() {
        val tokens = ownMergeFieldTokens(listOf("Hi {{primaryDisplayName}}"))
        assertEquals(listOf("{{primaryDisplayName}}"), tokens)
        assertTrue("{{kinName}}" !in tokens && "{{serviceType}}" !in tokens)
    }
    @Test
    fun aLoopLocalNameIsNotAFieldToInsert() {
        assertEquals(
            listOf("{{visits}}"),
            ownMergeFieldTokens(listOf("{{#each visits}}{{this.date}} {{this}}{{/each}} {{visits}}")),
        )
    }
    @Test
    fun aTemplateThatUsesNoFieldYetStartsFromTheUsualSet() {
        assertEquals(MERGE_FIELD_CHIP_TOKENS, ownMergeFieldTokens(listOf("Hello there", "")))
    }
}
