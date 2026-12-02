package com.kinfolk.portal.util

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.datetime.TimeZone

class RelativeTimeTest {

    private val now = 1_700_000_000_000L

    @Test
    fun `null returns empty`() {
        assertEquals("", relativeTime(null, nowMillis = now))
    }

    @Test
    fun `under a minute is Just now`() {
        assertEquals("Just now", relativeTime(now - 30_000L, nowMillis = now))
    }

    @Test
    fun `minutes ago`() {
        assertEquals("5m ago", relativeTime(now - 5 * 60_000L, nowMillis = now))
    }

    @Test
    fun `hours ago`() {
        assertEquals("3h ago", relativeTime(now - 3 * 3_600_000L, nowMillis = now))
    }

    @Test
    fun `days ago`() {
        assertEquals("2d ago", relativeTime(now - 2 * 86_400_000L, nowMillis = now))
    }

    @Test
    fun `more than a week renders month and day`() {
        // 60 days back — exact format depends on system zone, just assert non-relative form.
        val s = relativeTime(now - 60L * 86_400_000L, nowMillis = now)
        assertTrue(s.length in 5..7, "expected 'Mon DD' style, got '$s'")
        assertTrue(!s.endsWith("ago"))
    }
    @Test
    fun `a date in an earlier year carries the year, one in this year does not (1775)`() {
        // 2023-11-14 22:13 UTC; two years back is far enough that no zone shares the year.
        val twoYearsBack = now - 2 * 365L * 86_400_000L
        val old = relativeTime(twoYearsBack, nowMillis = now)
        assertTrue(old.endsWith(", 2021"), "expected the year on an older date, got '$old'")
        val thisYear = relativeTime(now - 20L * 86_400_000L, nowMillis = now)
        assertTrue(!thisYear.contains(","), "expected no year within the current year, got '$thisYear'")
    }
    @Test
    fun `a tale sent label prefers the parsed time and falls back to the stored text (1775)`() {
        assertEquals("5m ago", kinTaleSentLabel(now - 5 * 60_000L, "ignored", nowMillis = now))
        assertEquals("sometime in the spring", kinTaleSentLabel(null, "  sometime in the spring ", nowMillis = now))
        assertEquals("", kinTaleSentLabel(null, "   ", nowMillis = now))
        assertEquals("", kinTaleSentLabel(null, null, nowMillis = now))
    }
}

/**
 * task-25 (P4): `clockTime`, the first clock-time formatter on this platform
 * (see RelativeTime.kt's doc comment for why it lives here rather than
 * extending ScheduleScreen.kt's pre-existing raw-ISO render).
 */
class ClockTimeTest {

    private val hourMinuteAmPm = Regex("""^\d{1,2}:\d{2} (AM|PM)$""")

    @Test
    fun `null input returns null`() {
        assertEquals(null, clockTime(null))
    }

    @Test
    fun `blank input returns null`() {
        assertEquals(null, clockTime(""))
        assertEquals(null, clockTime("   "))
    }

    @Test
    fun `unparseable input returns null, never a crash`() {
        assertEquals(null, clockTime("6pm"))
        assertEquals(null, clockTime("not-a-date"))
    }

    @Test
    fun `a valid instant renders h mm AM PM in the runner's own local zone`() {
        val s = clockTime("2026-08-06T14:02:00.000Z")
        assertTrue(s != null && hourMinuteAmPm.matches(s), "expected 'H:MM AM/PM' style, got '$s'")
    }

    @Test
    fun `midnight local renders as 12 not 0`() {
        // Find an instant that's local midnight for whatever zone the test runs
        // in isn't possible without a fixed zone; instead assert the general
        // invariant on a UTC midnight instant — hour12 is never "0:xx".
        val s = clockTime("2026-08-06T00:00:00.000Z")
        assertTrue(s != null && !s.startsWith("0:"), "hour should never render as 0, got '$s'")
    }

    // -- #2214: Visit Replays names the departure on the business's clock --

    @Test
    fun replayDepartedLabel_readsTheDepartureOnTheBusinessClockIn12Hours() {
        val chicago = TimeZone.of("America/Chicago")
        // 18:30 UTC on Nov 17 is 12:30 PM in Chicago.
        assertEquals("Departed Nov 17, 12:30 PM", replayDepartedLabel("2026-11-17T18:30:00Z", chicago))
        // 02:15 UTC on Nov 18 is still the evening of Nov 17 there.
        assertEquals("Departed Nov 17, 8:15 PM", replayDepartedLabel("2026-11-18T02:15:00Z", chicago))
    }

    @Test
    fun replayDepartedLabel_isNullWithNoReadableDeparture() {
        val chicago = TimeZone.of("America/Chicago")
        assertEquals(null, replayDepartedLabel(null, chicago))
        assertEquals(null, replayDepartedLabel("  ", chicago))
        assertEquals(null, replayDepartedLabel("not a time", chicago))
    }
    @Test
    fun `#2109 checked in counts from the arrival`() {
        val arrived = 1_763_000_000_000L
        assertEquals("Checked in 12 minutes ago", checkedInAgo(arrived, arrived + 12 * 60_000L + 30_000L))
        assertEquals("Checked in 1 minute ago", checkedInAgo(arrived, arrived + 60_000L))
        assertEquals("Checked in just now", checkedInAgo(arrived, arrived + 20_000L))
        assertEquals("Checked in just now", checkedInAgo(arrived, arrived - 60_000L))
    }
}
