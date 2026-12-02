package com.tribetails.auntieos.ui.components

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** #1956: an avatar tile never draws half of an emoji's surrogate pair. */
class MonogramTest {

    private val dog = "🐶"
    private val family = "👨‍👩‍👧"

    private fun noSurrogateHalf(s: String) = assertTrue("\"$s\" holds a surrogate half", s.none { it.isSurrogate() })

    @Test
    fun aNameEndingInAnEmojiGivesTwoCleanInitials() {
        assertEquals("BB", nameInitials("Biscuit Boy $dog"))
        assertEquals("RM", nameInitials("${dog}Rex Mercer"))
        assertEquals("RE", nameInitials("Rex$dog"))
    }

    @Test
    fun aNameOfOnlyEmojiFallsBackToAQuestionMark() {
        assertEquals("?", nameInitials("$dog $family"))
        assertEquals("?", nameInitials("   "))
    }

    @Test
    fun plainNamesKeepTheirMonograms() {
        assertEquals("JS", nameInitials("John Smith"))
        assertEquals("CH", nameInitials("Cher"))
        assertEquals("ZÜ", nameInitials("Zoë Ünal"))
        assertEquals(listOf("Biscuit", "Boy"), initialWords("  Biscuit   Boy $dog "))
        assertEquals("Rex", monogramLetters("Rex$dog!"))
    }

    @Test
    fun theAvatarDropsBrokenHalvesButKeepsQuestionMarkAndPlusCounts() {
        assertEquals("B", normalizeInitials("B\uD83D"))
        assertEquals("B", normalizeInitials("B$dog"))
        assertEquals("?", normalizeInitials("?"))
        assertEquals("+2", normalizeInitials("+2"))
        assertEquals("JS", normalizeInitials(" j s "))
        assertEquals("AB", normalizeInitials("${family}AB"))
        noSurrogateHalf(normalizeInitials("\uDE36\uD83D"))
    }
}
