package com.tribetails.auntieos.ui.kintales

import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * #1828: the KinTale detail's Arrived and Departed read the admin way,
 * "Nov 10, 2026 23:30" on the business clock. The walk saw "2026-11-10 22:32"
 * here while every other admin screen wrote the month as a word.
 */
class BusinessStampTest {
    private val chicago = ZoneId.of("America/Chicago")

    @Test
    fun anEveningArrivalReadsOnItsBusinessDay() {
        // 05:30 UTC on Nov 11 is 23:30 on Nov 10 in Chicago.
        assertEquals("Nov 10, 2026 23:30", businessStamp("2026-11-11T05:30:00Z", chicago))
    }

    @Test
    fun aStampThatDoesNotReadIsShownAsItCame() {
        assertEquals("soon", businessStamp("soon", chicago))
        assertEquals("", businessStamp(null, chicago))
    }
}
