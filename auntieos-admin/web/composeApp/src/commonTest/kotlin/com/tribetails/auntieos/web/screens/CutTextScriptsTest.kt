package com.tribetails.auntieos.web.screens

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2412: a cut never ends inside a letter in any script. Every expected value
 * here is what the server and the web apps give with `Intl.Segmenter` (Node,
 * ICU 78) for the same text and limit.
 */
class CutTextScriptsTest {
    @Test
    fun hebrewKeepsAPointWithItsLetter() {
        assertEquals("ab", cutWhole("ab\u05E9\u05B8", 3))
        // Plain letters still cut one by one.
        assertEquals("\u05E9\u05DC", cutWhole("\u05E9\u05DC\u05D5\u05DD", 2))
    }

    @Test
    fun arabicKeepsItsVowelMarksWithTheLetter() {
        assertEquals("a", cutWhole("a\u0645\u064F", 2))
        assertEquals("a", cutWhole("a\u0645\u0651\u064E", 3))
        // A number sign belongs to the digit after it.
        assertEquals("", cutWhole("\u0600\u0661", 1))
    }

    @Test
    fun devanagariKeepsVowelSignsViramaAndConjunctsWhole() {
        assertEquals("a", cutWhole("a\u0937\u093F", 2))
        assertEquals("a", cutWhole("a\u0915\u094D\u0937", 2))
        assertEquals("a", cutWhole("a\u0915\u094D\u0937", 3))
        // Two consonants with no virama are two letters.
        assertEquals("\u0915", cutWhole("\u0915\u0937", 1))
    }

    @Test
    fun thaiKeepsToneMarksAndVowelsWithTheConsonant() {
        assertEquals("a", cutWhole("a\u0E19\u0E49\u0E33", 2))
        assertEquals("a", cutWhole("a\u0E19\u0E49\u0E33", 3))
    }

    @Test
    fun koreanTypedAsJamoIsOneSyllable() {
        assertEquals("a", cutWhole("a\u1100\u1161", 2))
        assertEquals("a", cutWhole("a\u1100\u1161\u11A8", 3))
        assertEquals("", cutWhole("\uAC00\u11A8", 1))
        // Two whole syllables still cut between them.
        assertEquals("\uAC00", cutWhole("\uAC00\uAC01", 1))
    }

    @Test
    fun aNonJoinerAndAHalfWidthVoicedMarkStayWithTheLetterBefore() {
        assertEquals("", cutWhole("a\u200Cb", 1))
        assertEquals("", cutWhole("\uFF76\uFF9E", 1))
    }
}
