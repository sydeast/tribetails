package com.kinfolk.portal.screens.home
import com.kinfolk.portal.portal.Booking
import com.kinfolk.portal.portal.BookingStatus
import kotlin.test.Test
import kotlin.test.assertEquals
/**
 * #1928: Schedule's Upcoming also holds a cancelled visit still ahead, with its
 * pill. Home's Up next lists what is going to happen, so it leaves those out.
 */
class UpNextTest {
    private fun b(id: String, s: BookingStatus) = Booking(id, "f", s, null, null, null, null, emptyList(), emptyList(), null, null, null, null, null)
    @Test
    fun upNextLeavesOutACancelledVisitStillAhead() {
        val list = listOf(b("a", BookingStatus.Confirmed), b("b", BookingStatus.Cancelled), b("c", BookingStatus.Requested))
        assertEquals(listOf("a", "c"), upNextOf(list).map { it.id })
    }
}
