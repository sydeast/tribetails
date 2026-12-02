package com.tribetails.auntieos.web.screens.settings

import com.tribetails.auntieos.web.data.RenamedTag
import com.tribetails.auntieos.web.data.TAG_PALETTE
import com.tribetails.auntieos.web.data.TagDef
import com.tribetails.auntieos.web.data.decodeRenamedTag
import com.tribetails.auntieos.web.data.renameTag
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/**
 * #1990: a tag can be renamed on the desktop console's Tags panel, through
 * `renameBusinessTag`, with the colour and emoji kept and a refused name said
 * before anything is sent. The same rules as admin web and Android.
 */
class TagRenameTest {
    private val teal = TAG_PALETTE[0]
    private val gold = TAG_PALETTE[5]

    @Test fun `renameTag renames in place, keeps colour and emoji, and allows a casing change`() {
        assertEquals(
            listOf(TagDef("VIP", teal, ""), TagDef("Slow pay", gold, "🐢")),
            renameTag(listOf(TagDef("VIP", teal, ""), TagDef("Slow pyy", gold, "🐢")), "slow PYY", "  Slow   pay "),
        )
        assertEquals(listOf(TagDef("VIP", teal, "")), renameTag(listOf(TagDef("vip", teal, "")), "vip", "VIP"))
    }

    @Test fun `renameTag refuses a blank, unchanged or taken name in the web's words`() {
        val vocab = listOf(TagDef("VIP", teal, ""), TagDef("Walks", teal, ""))
        assertEquals("A tag name is required.", assertFailsWith<IllegalArgumentException> { renameTag(vocab, "Walks", " ") }.message)
        assertEquals(
            "The new name is the same as the old one.",
            assertFailsWith<IllegalArgumentException> { renameTag(vocab, "Walks", "Walks ") }.message,
        )
        assertEquals("A \"VIP\" tag already exists.", assertFailsWith<IllegalArgumentException> { renameTag(vocab, "Walks", "vip") }.message)
    }

    @Test fun `the answer decodes, and falls back to what was sent`() {
        assertEquals(
            RenamedTag("Slow pyy", "Slow pay", 3),
            decodeRenamedTag("""{"ok":true,"scope":"household","from":"Slow pyy","to":"Slow pay","recordsTouched":3}""", "x", "y"),
        )
        assertEquals(RenamedTag("x", "y", 0), decodeRenamedTag("not json", "x", "y"))
    }

    @Test fun `the summary and the dialog line name the right records`() {
        assertEquals("\"A\" is now \"B\" on 2 households.", tagRenamedSummary("household", "A", "B", 2))
        assertEquals("\"A\" is now \"B\" on 1 Kin.", tagRenamedSummary("pet", "A", "B", 1))
        assertEquals("\"A\" is now \"B\". No Kin were carrying it.", tagRenamedSummary("pet", "A", "B", 0))
        assertEquals(
            "Every Kin carrying it keeps it under the new name. It happens right away, without waiting for Save.",
            tagRenameBody("pet"),
        )
    }
}
