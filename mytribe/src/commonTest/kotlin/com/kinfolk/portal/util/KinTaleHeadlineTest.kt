package com.kinfolk.portal.util

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * #2166: the headline rule both web surfaces use, `title || body.slice(0, n)`
 * (KinTales.tsx: 90 on the featured card, 70 on the rest; Home.tsx: 60).
 */
class KinTaleHeadlineTest {

    private val longBody =
        "Miso ate every bite of dinner, then claimed the windowsill for the whole afternoon and watched the birds."

    @Test
    fun aTitleIsShownWhole() {
        assertEquals("Miso ate every bite", kinTaleHeadline("Miso ate every bite", longBody, KIN_TALE_HEADLINE_CARD_CHARS))
    }

    @Test
    fun aLongTitleIsNeverCut() {
        val title = "Miso ate every bite, then claimed the windowsill, then the couch, then the whole bed for the night"
        assertEquals(title, kinTaleHeadline(title, "b", KIN_TALE_HEADLINE_CARD_CHARS))
        assertEquals(title, kinTaleHeadline(title, "b", KIN_TALE_HEADLINE_HOME_CHARS))
    }

    @Test
    fun noTitleFallsBackToTheBodyOpeningAtEachSurfaceLength() {
        assertEquals(longBody.take(70).trim(), kinTaleHeadline("", longBody, KIN_TALE_HEADLINE_CARD_CHARS))
        assertEquals(longBody.take(90).trim(), kinTaleHeadline("", longBody, KIN_TALE_HEADLINE_FEATURED_CHARS))
        assertEquals(longBody.take(60).trim(), kinTaleHeadline("", longBody, KIN_TALE_HEADLINE_HOME_CHARS))
        assertEquals(longBody.take(70).trim(), kinTaleHeadline(null, longBody, KIN_TALE_HEADLINE_CARD_CHARS))
    }

    @Test
    fun theFallbackCutAddsNoEllipsis() {
        val headline = kinTaleHeadline("", longBody, KIN_TALE_HEADLINE_CARD_CHARS)!!
        assertEquals(false, headline.endsWith("…") || headline.endsWith("..."))
    }

    @Test
    fun aShortBodyIsShownWholeAsTheHeadline() {
        assertEquals("Just a story.", kinTaleHeadline("", "Just a story.", KIN_TALE_HEADLINE_CARD_CHARS))
    }

    @Test
    fun aWhitespaceOnlyTitleCountsAsNoTitle() {
        assertEquals("Just a story.", kinTaleHeadline("   \n ", "Just a story.", KIN_TALE_HEADLINE_CARD_CHARS))
    }

    @Test
    fun noTitleAndABlankBodyMeansNoHeadlineAtAll() {
        assertNull(kinTaleHeadline("", "", KIN_TALE_HEADLINE_CARD_CHARS))
        assertNull(kinTaleHeadline(null, "  \n\n ", KIN_TALE_HEADLINE_CARD_CHARS))
    }

    @Test
    fun lineBreaksInTheBodyOpeningReadAsSpacesAsTheyDoOnWeb() {
        assertEquals("Fed Miso. Walked Kai.", kinTaleHeadline("", "Fed Miso.\n\nWalked   Kai.", KIN_TALE_HEADLINE_CARD_CHARS))
        assertEquals("Two lines of title", kinTaleHeadline("Two lines\nof title", "b", KIN_TALE_HEADLINE_CARD_CHARS))
    }

    @Test
    fun theCutNeverEndsOnHalfAnEmoji() {
        // 69 letters then a paw: the 70th char is the paw's high surrogate.
        val body = "a".repeat(69) + "🐾 and more"
        assertEquals("a".repeat(69), kinTaleHeadline("", body, KIN_TALE_HEADLINE_CARD_CHARS))
    }

    @Test
    fun theBylineNamesTheAuntieAndTheSentLabel() {
        assertEquals("FROM AUNTIE MAYA · sometime in the spring", kinTaleByline("Maya", null, " sometime in the spring "))
        assertEquals("FROM YOUR AUNTIE", kinTaleByline(null, null, null))
        assertEquals("FROM AUNTIE AVERY", kinTaleByline("Auntie Avery", null, "  "))
    }

    // -- #2193: the byline is worded by day, as on the web portal --

    private val chicago = kotlinx.datetime.TimeZone.of("America/Chicago")
    // 2026-11-12T00:12:00Z is 6:12 PM on Nov 11 in Chicago.
    private val sixTwelvePmNov11 = 1_794_442_320_000L
    // 2026-11-12T15:00:00Z, 9 AM on Nov 12 in Chicago.
    private val nov12Morning = 1_794_495_600_000L

    @Test
    fun theHomeRowSaysTheDayNeverAnAge() {
        assertEquals(
            "FROM AUNTIE SAM · YESTERDAY",
            kinTaleByline("Sam", sixTwelvePmNov11, null, nowMillis = nov12Morning, timeZone = chicago),
        )
        assertEquals(
            "FROM AUNTIE SAM · TODAY",
            kinTaleByline("Sam", nov12Morning - 60_000L, null, nowMillis = nov12Morning, timeZone = chicago),
        )
        assertEquals(
            "FROM AUNTIE SAM · 3 DAYS AGO",
            kinTaleByline("Sam", sixTwelvePmNov11 - 2 * 86_400_000L, null, nowMillis = nov12Morning, timeZone = chicago),
        )
    }

    @Test
    fun theKinTalesCardAddsThePhotoCountAndTheClockTime() {
        assertEquals(
            "FROM AUNTIE SAM · 2 PHOTOS · YESTERDAY, 6:12 PM",
            kinTaleByline("Sam", sixTwelvePmNov11, null, photoCount = 2, withClock = true, nowMillis = nov12Morning, timeZone = chicago),
        )
        assertEquals(
            "FROM AUNTIE SAM · 1 PHOTO · YESTERDAY, 6:12 PM",
            kinTaleByline("Sam", sixTwelvePmNov11, null, photoCount = 1, withClock = true, nowMillis = nov12Morning, timeZone = chicago),
        )
        // No photos: no count, as on the web card.
        assertEquals(
            "FROM AUNTIE SAM · YESTERDAY, 6:12 PM",
            kinTaleByline("Sam", sixTwelvePmNov11, null, withClock = true, nowMillis = nov12Morning, timeZone = chicago),
        )
    }
}
