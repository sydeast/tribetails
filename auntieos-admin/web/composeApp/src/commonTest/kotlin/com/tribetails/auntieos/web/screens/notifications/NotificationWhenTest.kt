package com.tribetails.auntieos.web.screens.notifications

import kotlinx.datetime.TimeZone
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #1828: a notification card's time reads the admin way, "May 27, 2026 09:02"
 * on the business clock. It used to print the stored UTC characters
 * ("05-27 14:02"): no month name, no year, and five hours off a Chicago office.
 */
class NotificationWhenTest {
    private val chicago = TimeZone.of("America/Chicago")

    @Test
    fun aUtcStampReadsOnTheBusinessClock() {
        assertEquals("May 27, 2026 09:02", notificationWhen("2026-05-27T14:02:11Z", chicago))
    }

    @Test
    fun anEveningStampKeepsItsBusinessDay() {
        // 02:30 UTC on Nov 11 is 20:30 on Nov 10 in Chicago.
        assertEquals("Nov 10, 2026 20:30", notificationWhen("2026-11-11T02:30:00Z", chicago))
    }

    @Test
    fun aMissingStampSaysSo() {
        assertEquals("(no time)", notificationWhen("", chicago))
    }

    @Test
    fun anUnreadableStampIsShownAsItCame() {
        assertEquals("sometime", notificationWhen("sometime", chicago))
    }
}
