package com.tribetails.auntieos.location

import com.tribetails.auntieos.config.MapboxConfig
import com.tribetails.auntieos.data.model.LocationPoint
import com.tribetails.auntieos.domain.LIVE_PING_WINDOW_MS
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #2475: a tracking phone that has not moved saves its last point again once a
 * minute, so other devices keep reading the visit as tracked, and the route
 * keeps its distance and shape.
 */
class StillPhonePingTest {

    private val last = LocationPoint(latitude = 30.2672, longitude = -97.7431, accuracy = 12f, timestamp = 10_000L, speed = 1.4f, bearing = 90f)

    @Test
    fun `nothing is due before a minute has passed since the last point`() {
        assertEquals(60_000L, MapboxConfig.STILL_PING_INTERVAL_MS)
        assertNull(stillPhonePing(last, nowMs = 10_000L + 59_999L))
        assertNull(stillPhonePing(null, nowMs = 999_999L))
    }

    @Test
    fun `after a minute the same place is saved again, at the new time, with no speed`() {
        val ping = stillPhonePing(last, nowMs = 70_000L)!!
        assertEquals(last.copy(timestamp = 70_000L, speed = 0f), ping)
        assertEquals(0.0, last.distanceTo(ping), 0.0)
    }

    @Test
    fun `a still ping arrives well inside the live window, with room for one late one`() {
        assertTrue(2 * MapboxConfig.STILL_PING_INTERVAL_MS < LIVE_PING_WINDOW_MS)
    }

    @Test
    fun `still pings add no distance to the route`() {
        var points = listOf(last)
        var now = last.timestamp
        repeat(5) {
            now += MapboxConfig.STILL_PING_INTERVAL_MS
            points = points + stillPhonePing(points.last(), now)!!
        }
        assertEquals(0.0, computeVisitRouteStats(points).totalDistanceMeters, 0.0)
        assertEquals(5 * MapboxConfig.STILL_PING_INTERVAL_MS, computeVisitRouteStats(points).totalDurationMs)
    }
}
