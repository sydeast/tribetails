package com.tribetails.auntieos.web.data

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2946: a requested visit as `requestBooking` stores it. The server writes
 * `visitProgress: null` on every request, and `startTime: null` on a night that
 * waits for its start time. A null on a field that cannot hold one makes the
 * reader drop the whole visit, so the request never reached the queue.
 */
class RequestedVisitDecodeTest {

    private fun decode(json: String) = JvmFirestoreRest.codec.decodeFromString(KinCareVisit.serializer(), json)
    private fun decodeAsRead(json: String) =
        JvmFirestoreRest.codec.decodeFromJsonElement(KinCareVisit.serializer(), JvmFirestoreRest.codec.parseToJsonElement(json))

    @Test
    fun aTimedRequestDecodesWithNoProgressYet() {
        val visit = decodeAsRead(
            """{"_id":"v1","_path":"families/kf1/bookings/b1/kinCares/v1","status":"requested",
               "visitProgress":null,"startTime":"2026-10-09T14:00:00Z","assignedAuntieUid":null,"auntieDisplayName":null}""",
        )
        assertEquals("2026-10-09T14:00:00Z", visit.startTime)
        assertEquals("", visit.visitProgress)
    }

    @Test
    fun aNightWithNoStartTimeDecodes() {
        val visit = decodeAsRead(
            """{"_id":"v1","_path":"families/kf1/bookings/b1/kinCares/v1","status":"requested",
               "visitProgress":"","startTime":null,"endTime":null,"startTimePending":true,"requestedDate":"2026-10-09"}""",
        )
        assertEquals("", visit.startTime)
        assertEquals("2026-10-09", visit.requestedDate)
    }

    @Test
    fun aVisitWithNeitherFieldStillDecodes() {
        val visit = decode("""{"_id":"v1"}""")
        assertEquals("", visit.startTime)
        assertEquals("", visit.visitProgress)
    }
}
