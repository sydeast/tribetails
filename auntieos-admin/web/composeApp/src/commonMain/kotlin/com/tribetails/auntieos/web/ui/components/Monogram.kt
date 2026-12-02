package com.tribetails.auntieos.web.ui.components

/*
 * #1956: the pieces a monogram is built from. A name like "Biscuit Boy" plus a
 * trailing emoji once gave "B" and half of the emoji's surrogate pair, which draws
 * as the broken-character diamond. Nothing here ever keeps half a pair: a
 * surrogate pair (an emoji, almost always) is dropped whole, and only letters and
 * digits count toward a word.
 */

/** A word's letters and digits. Emoji, symbols and surrogate halves are dropped. */
internal fun monogramLetters(word: String): String = buildString {
    for (ch in word) if (!ch.isSurrogate() && ch.isLetterOrDigit()) append(ch)
}

/** The words of a name that carry a letter or digit, each reduced to those. */
internal fun initialWords(name: String): List<String> =
    name.trim().split(Regex("\\s+")).map(::monogramLetters).filter { it.isNotEmpty() }

/**
 * First and last word's first letters, or a single word's first two, or "?" when
 * the name has no letter at all.
 */
internal fun nameInitials(name: String): String {
    val words = initialWords(name)
    return when (words.size) {
        0 -> "?"
        1 -> words[0].take(2).uppercase()
        else -> (words.first().take(1) + words.last().take(1)).uppercase()
    }
}

/**
 * A ready-made monogram made safe to draw: whitespace, surrogate halves, the
 * zero-width joiner and variation selectors are dropped, then two characters are
 * kept. "?" and "+2" survive, since a caller may pass those on purpose.
 */
internal fun drawableInitials(raw: String): String =
    raw.filter { !it.isWhitespace() && !it.isSurrogate() && it != '‍' && it !in '︀'..'️' }
        .take(2)
