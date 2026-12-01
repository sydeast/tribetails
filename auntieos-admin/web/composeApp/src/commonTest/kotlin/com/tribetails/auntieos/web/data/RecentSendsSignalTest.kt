package com.tribetails.auntieos.web.data

import kotlin.test.Test
import kotlin.test.assertEquals

/** #2066: every send that went out bumps the version Recent reloads on. */
class RecentSendsSignalTest {
    @Test
    fun `each announce bumps the version once`() {
        val before = RecentSendsSignal.version.value
        RecentSendsSignal.announce()
        RecentSendsSignal.announce()
        assertEquals(before + 2, RecentSendsSignal.version.value)
    }
}
