package com.tribetails.auntieos.web.screens

/**
 * #2323: a cut that never ends on part of a character. `take(n)` counts
 * storage units: an emoji is two, a flag four, and a family emoji is several
 * emoji glued with an invisible joiner. A cut inside one draws a box or a
 * different emoji. The result is never longer than [max] units and ends only
 * between whole characters, the rule the server and the web apps apply with
 * `Intl.Segmenter`.
 *
 * Pure Kotlin on purpose, so a unit test and a phone answer the same way: no
 * platform text library. It refuses to end a cut between the two halves of a
 * surrogate pair, next to an invisible joiner, before a variation selector,
 * keycap mark, combining mark (any script, #2412), skin tone or flag tag,
 * after a prefix sign or a virama inside a conjunct, inside a Hangul syllable
 * typed as jamo, inside a pair of flag letters, or between the two halves of a
 * line break. A character longer than the whole budget is dropped, never halved.
 */
fun cutWhole(text: String, max: Int): String {
    if (text.length <= max) return text
    if (max <= 0) return ""
    var end = max
    while (end > 0 && !isCharacterBoundary(text, end)) end--
    return text.substring(0, end)
}

/** The zero width joiner that glues several emoji into one. */
private const val JOINER = '\u200D'

/** Whether a cut before `text[i]` falls between two whole characters. 0 < i < text.length. */
internal fun isCharacterBoundary(text: String, i: Int): Boolean {
    val before = text[i - 1]
    val next = text[i]
    if (before.isHighSurrogate() && next.isLowSurrogate()) return false
    if (before == '\r' && next == '\n') return false
    if (before == JOINER || next == JOINER) return false
    if (isMark(next)) return false
    // #2412: a prefix sign (Arabic number signs) belongs to the character after it.
    if (isPrepend(before)) return false
    // #2412: Korean typed as separate jamo is one syllable until it ends.
    if (joinsHangul(before, next)) return false
    // #2412: a virama between two consonants makes one conjunct letter (Hindi "क्ष").
    if (isLinker(before) && i >= 2 && next.category == CharCategory.OTHER_LETTER &&
        text[i - 2].category == CharCategory.OTHER_LETTER
    ) return false
    if (i + 1 < text.length) {
        val low = text[i + 1]
        // Skin tones U+1F3FB..U+1F3FF.
        if (next == '\uD83C' && low in '\uDFFB'..'\uDFFF') return false
        // The tag letters of a subdivision flag U+E0020..U+E007F, and the
        // variation selectors U+E0100..U+E01EF.
        if (next == '\uDB40' && (low in '\uDC20'..'\uDC7F' || low in '\uDD00'..'\uDDEF')) return false
    }
    // Flag letters pair up from the start of their run: a cut after an odd count splits a flag.
    if (isFlagLetter(text, i)) {
        var run = 0
        var j = i - 2
        while (j >= 0 && isFlagLetter(text, j)) {
            run++
            j -= 2
        }
        if (run % 2 == 1) return false
    }
    return true
}

/**
 * A character that belongs to the one before it. #2412: every combining mark
 * by its Unicode category (Hebrew points, Arabic vowel marks, Thai tone marks
 * and vowels, Devanagari vowel signs and virama, the Latin accents, the
 * variation selectors, the keycap mark), plus the few that Unicode files under
 * another category but still glues on: the zero width non-joiner, the
 * half-width katakana voiced marks and the Thai and Lao "am" vowels.
 */
private fun isMark(c: Char): Boolean = when (c.category) {
    CharCategory.NON_SPACING_MARK, CharCategory.COMBINING_SPACING_MARK, CharCategory.ENCLOSING_MARK -> true
    else -> c == '\u200C' || c == '\uFF9E' || c == '\uFF9F' || c == '\u0E33' || c == '\u0EB3'
}

/** Signs written before the character they belong to (Unicode's Prepend, the ones in the first plane). */
private fun isPrepend(c: Char): Boolean =
    c in '\u0600'..'\u0605' || c == '\u06DD' || c == '\u070F' || c in '\u0890'..'\u0891' ||
        c == '\u08E2' || c == '\u0D4E'

/** The virama that joins two consonants, in the Indic scripts that write conjuncts. */
private fun isLinker(c: Char): Boolean =
    c == '\u094D' || c == '\u09CD' || c == '\u0ACD' || c == '\u0B4D' || c == '\u0C4D' || c == '\u0D4D'

/** Unicode's Hangul syllable rules: a lead jamo, then a vowel, then a tail, all one syllable. */
private fun joinsHangul(before: Char, next: Char): Boolean {
    val b = hangulKind(before)
    val n = hangulKind(next)
    return when (b) {
        HANGUL_L -> n == HANGUL_L || n == HANGUL_V || n == HANGUL_LV || n == HANGUL_LVT
        HANGUL_V, HANGUL_LV -> n == HANGUL_V || n == HANGUL_T
        HANGUL_T, HANGUL_LVT -> n == HANGUL_T
        else -> false
    }
}

private const val HANGUL_NONE = 0
private const val HANGUL_L = 1
private const val HANGUL_V = 2
private const val HANGUL_T = 3
private const val HANGUL_LV = 4
private const val HANGUL_LVT = 5

private fun hangulKind(c: Char): Int = when (c) {
    in '\u1100'..'\u115F', in '\uA960'..'\uA97C' -> HANGUL_L
    in '\u1160'..'\u11A7', in '\uD7B0'..'\uD7C6' -> HANGUL_V
    in '\u11A8'..'\u11FF', in '\uD7CB'..'\uD7FB' -> HANGUL_T
    in '\uAC00'..'\uD7A3' -> if ((c.code - 0xAC00) % 28 == 0) HANGUL_LV else HANGUL_LVT
    else -> HANGUL_NONE
}

/** A regional indicator letter U+1F1E6..U+1F1FF starts at `text[i]`. Two of them make a flag. */
private fun isFlagLetter(text: String, i: Int): Boolean =
    i + 1 < text.length && text[i] == '\uD83C' && text[i + 1] in '\uDDE6'..'\uDDFF'
