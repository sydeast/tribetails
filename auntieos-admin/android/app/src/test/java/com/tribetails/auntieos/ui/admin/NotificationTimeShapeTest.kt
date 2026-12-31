package com.tribetails.auntieos.ui.admin
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Test
/** #2914: a notification's time is written the admin way, not as the stored characters. */
class NotificationTimeShapeTest {
    private val chicago = ZoneId.of("America/Chicago")
    @Test
    fun anInstantReadsOnTheZoneInTheAdminShape() {
        assertEquals("May 27, 2026 09:02", relativeTime("2026-05-27T14:02:11Z", chicago))
    }
    @Test
    fun anInstantNearMidnightMovesToTheZonesDay() {
        assertEquals("Nov 10, 2026 22:30", relativeTime("2026-11-11T04:30:00Z", chicago))
    }
    @Test
    fun aStampThatIsNoTimeIsShownAsStoredAndABlankSaysSo() {
        assertEquals("yesterday-ish", relativeTime("yesterday-ish", chicago))
        assertEquals("(no time)", relativeTime("", chicago))
    }
}
