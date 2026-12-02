package com.kinfolk.portal.util

/** First (featured) KinTales card on web: `tale.body.slice(0, 90)`. */
const val KIN_TALE_HEADLINE_FEATURED_CHARS = 90

/** Every other KinTales card on web: `tale.body.slice(0, 70)`. */
const val KIN_TALE_HEADLINE_CARD_CHARS = 70

/** Home's Recent KinTales row on web: `t.body.slice(0, 60)`. */
const val KIN_TALE_HEADLINE_HOME_CHARS = 60

private val WHITESPACE_RUN = Regex("\\s+")

/**
 * A KinTale's headline as the web portal shows it (#2166): the Auntie's own
 * title, whole, or the opening [fallbackChars] characters of the body when
 * there is none (an older tale written before titles existed). No ellipsis
 * is added to the cut, matching web's `title || body.slice(0, n)`.
 *
 * Whitespace runs collapse to one space and the ends are trimmed, which is
 * how the browser lays the same text out; without that, a newline inside the
 * body's opening would break the headline across lines on Android only. A
 * title that is only whitespace counts as no title. Returns null when there
 * is nothing to show, so the card draws no empty headline line.
 */
fun kinTaleHeadline(title: String?, body: String, fallbackChars: Int): String? {
    val ownTitle = title?.normalizeHeadline()?.takeIf { it.isNotEmpty() }
    if (ownTitle != null) return ownTitle
    // #2323: never end on part of an emoji, a joined emoji or a flag.
    return cutWhole(body, fallbackChars).normalizeHeadline().takeIf { it.isNotEmpty() }
}

private fun String.normalizeHeadline(): String = replace(WHITESPACE_RUN, " ").trim()

/**
 * The byline under a KinTale headline, worded by day as both web surfaces
 * write it (#2193), never as an age ("1D AGO"):
 *  - Home's Recent KinTales row: "FROM AUNTIE SAM · YESTERDAY" (`relativeDay`).
 *  - a KinTales card ([withClock], [photoCount]): "FROM AUNTIE SAM · 2 PHOTOS ·
 *    YESTERDAY, 6:12 PM" (web's `taleMetaLabel` / `shortTimestamp`).
 * Read on the device's clock, as the web portal reads it. A migrated tale with
 * no readable date shows its stored text as written (#1775); no date at all
 * leaves the separator off.
 */
fun kinTaleByline(
    authorDisplayName: String?,
    sentAtMs: Long?,
    sentAtText: String?,
    photoCount: Int = 0,
    withClock: Boolean = false,
    nowMillis: Long = kotlin.time.Clock.System.now().toEpochMilliseconds(),
    timeZone: kotlinx.datetime.TimeZone = kotlinx.datetime.TimeZone.currentSystemDefault(),
): String = buildString {
    append("FROM ")
    append((auntieName(authorDisplayName) ?: "YOUR AUNTIE").uppercase())
    if (photoCount > 0) {
        append(" · ")
        append(if (photoCount == 1) "1 PHOTO" else "$photoCount PHOTOS")
    }
    if (sentAtMs != null) {
        append(" · ")
        append(relativeDay(sentAtMs, nowMillis, timeZone).uppercase())
        if (withClock) {
            append(", ")
            append(weekdayTime(sentAtMs, timeZone).substringAfter(", "))
        }
    } else {
        sentAtText?.trim()?.takeIf { it.isNotEmpty() }?.let {
            append(" · ")
            append(it)
        }
    }
}
