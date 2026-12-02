package com.tribetails.auntieos.web.testing
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import kotlin.test.Test
import kotlin.test.assertTrue
/**
 * #2179: what one test leaves in [JvmFirestoreFixtures] is gone before the
 * next test runs, with neither test clearing it. Each test checks it starts
 * empty and then leaves a sent callable and a canned answer behind, so
 * whichever of the two runs second fails if anything leaks.
 */
class FixturesDoNotLeakTest {
    @Test
    fun firstOfTwoStartsEmptyAndLeavesFixturesBehind() = startEmptyThenLeaveFixtures()
    @Test
    fun secondOfTwoStartsEmptyAndLeavesFixturesBehind() = startEmptyThenLeaveFixtures()
    private fun startEmptyThenLeaveFixtures() {
        assertTrue(JvmFirestoreFixtures.callablePayloads.isEmpty(), "a sent callable leaked from the test before")
        assertTrue(JvmFirestoreFixtures.callableResponses.isEmpty(), "a canned answer leaked from the test before")
        JvmFirestoreFixtures.callablePayloads += "createInvoice" to "{}"
        JvmFirestoreFixtures.callableResponses = mapOf("createInvoice" to "{}")
    }
}
