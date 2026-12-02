package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.data.model.KinCareSession
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId

/**
 * #2043: the Auntie Time card shows the arrival and departure the clock
 * stamped, on the business clock. Same cases as the web's
 * `sessionFormat.test.ts` (`clockStampsLine`).
 */
class AuntieTimeClockStampsTest {
    private val chicago = ZoneId.of("America/Chicago")

    @Test
    fun `a departed visit reads its arrival and departure on the business clock`() {
        val s = KinCareSession(
            id = "s", status = "DEPARTED",
            arrivedAt = "2026-11-11T03:54:00Z", departedAt = "2026-11-11T03:56:00Z",
        )
        assertEquals("Arrived 21:54 · Departed 21:56", clockStampsLine(s, chicago))
    }

    @Test
    fun `an arrived visit shows the arrival alone`() {
        val s = KinCareSession(id = "s", status = "ARRIVED", arrivedAt = "2026-11-11T03:54:00Z", departedAt = "")
        assertEquals("Arrived 21:54", clockStampsLine(s, chicago))
    }

    @Test
    fun `no stamp, an unreadable stamp, or a visit not clocked in shows nothing`() {
        assertEquals("", clockStampsLine(KinCareSession(id = "s", status = "COMPLETED", arrivedAt = "", departedAt = null), chicago))
        assertEquals("", clockStampsLine(KinCareSession(id = "s", status = "ARRIVED", arrivedAt = "soon"), chicago))
        assertEquals("", clockStampsLine(KinCareSession(id = "s", status = "SCHEDULED", arrivedAt = "2026-11-11T03:54:00Z"), chicago))
    }
}
