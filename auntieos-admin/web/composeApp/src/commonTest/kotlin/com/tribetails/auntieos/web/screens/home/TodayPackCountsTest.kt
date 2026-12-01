package com.tribetails.auntieos.web.screens.home

import kotlin.test.Test
import kotlin.test.assertEquals

/** #2001: Today's pack leaves cancelled visits out of its count and names them apart. */
class TodayPackCountsTest {
    @Test
    fun `2001 a cancelled visit is counted apart and a departed one is under way`() {
        // The walk's day: Departed, Cancelled, Cancelled, Completed.
        val c = todayPackCounts(listOf("DEPARTED", "CANCELLED", "canceled", "COMPLETED"))
        assertEquals(TodayPackCounts(visits = 2, done = 1, underWay = 1, cancelled = 2), c)
        assertEquals("1 done, 1 under way, 2 cancelled", todayPackTrend(c))
        assertEquals("0 done, 2 under way", todayPackTrend(todayPackCounts(listOf("ON_MY_WAY", "ARRIVED", "SCHEDULED").take(2))))
        assertEquals(3, todayPackCounts(listOf("SCHEDULED", "ON_MY_WAY", "COMPLETED")).visits)
    }
}
