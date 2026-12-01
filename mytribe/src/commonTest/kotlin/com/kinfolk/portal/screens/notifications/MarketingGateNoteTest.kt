package com.kinfolk.portal.screens.notifications

import com.kinfolk.portal.notifications.MarketingCategory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** #1929: a gated marketing row names the chip that opens it, with no internal words. */
class MarketingGateNoteTest {
    @Test
    fun namesTheChipThatOpensTheRow() {
        assertEquals(
            "Off until you turn on Newsletters & Announcements under Marketing Opt-Ins.",
            marketingGateNote(MarketingCategory.NEWSLETTER),
        )
    }

    @Test
    fun noInternalWordsInAnyGateOrTheCategoryNote() {
        val texts = MarketingCategory.entries.map { marketingGateNote(it) } + CATEGORY_OVERRIDE_NOTE
        texts.forEach { t ->
            assertFalse(Regex("parent|master switch|\\bkeys?\\b", RegexOption.IGNORE_CASE).containsMatchIn(t), t)
        }
    }
}
