package com.tribetails.auntieos.ui.admin

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId

/** #1920: a household's Time Block ask reads as its window on the office's request rows. */
class VisitAskTimeTest {
    private val chicago = ZoneId.of("America/Chicago")

    // Fri, Nov 13, 2026, 11:00 AM in Chicago (CST, UTC-6).
    private val fridayElevenAm = java.time.ZonedDateTime.of(2026, 11, 13, 11, 0, 0, 0, chicago).toInstant().toEpochMilli()

    @Test
    fun `a time with a window keeps the clock and adds the window`() {
        val clock = visitAskTime(fridayElevenAm, null, chicago)
        assertEquals("$clock · Midday (11 AM to 3 PM)", visitAskTime(fridayElevenAm, "Midday (11 AM to 3 PM)", chicago))
    }

    @Test
    fun `a time with no window keeps the clock`() {
        val clock = visitAskTime(fridayElevenAm, null, chicago)
        assertEquals("Nov 13, 2026 11:00", clock)
        assert(!clock.contains("Midday")) { clock }
        assertEquals(clock, visitAskTime(fridayElevenAm, "  ", chicago))
    }

    /** #2545: the auntieOS form, no weekday, 24-hour clock, same as desktop and admin web. */
    @Test
    fun `an afternoon ask reads on the 24-hour clock with no weekday`() {
        val twoPm = java.time.ZonedDateTime.of(2026, 11, 19, 14, 0, 0, 0, chicago).toInstant().toEpochMilli()
        assertEquals("Nov 19, 2026 14:00", visitAskTime(twoPm, null, chicago))
    }
    @Test
    fun `no time says Not set`() {
        assertEquals("Not set", visitAskTime(null, "Midday (11 AM to 3 PM)", chicago))
    }
}
