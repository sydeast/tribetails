package com.tribetails.auntieos.web.screens.notifications

import com.tribetails.auntieos.web.data.NotificationEntry
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Notifications filter: All / Unread (real readAt-driven) / category (spec 21
 * item 2). Stage 2 Step 4: unread is now driven by the real `readAt` field, not
 * the pending-dispatch proxy.
 */
class NotificationsFilterTest {

    private val all = listOf(
        // n1 unread (blank readAt), n2 read, n3 unread.
        NotificationEntry(_id = "n1", category = "booking", readAt = ""),
        NotificationEntry(_id = "n2", category = "payment", readAt = "2026-06-05T10:00:00Z"),
        NotificationEntry(_id = "n3", category = "booking", readAt = ""),
    )

    @Test
    fun nullFilterReturnsAll() =
        assertEquals(listOf("n1", "n2", "n3"), notificationsForFilter(all, null).map { it._id })

    @Test
    fun unreadFilterUsesReadAt() =
        assertEquals(listOf("n1", "n3"), notificationsForFilter(all, NOTIF_UNREAD_FILTER).map { it._id })

    @Test
    fun categoryFilterMatchesCategory() =
        assertEquals(listOf("n1", "n3"), notificationsForFilter(all, "booking").map { it._id })

    // #1945: the "Needs a decision" chip, which its tile also selects.
    private fun request(id: String, batchId: String) = NotificationEntry(
        _id = id,
        key = "kincare.requested",
        targetType = "booking",
        targetId = batchId,
        data = buildJsonObject { put("kinfolkId", JsonPrimitive("kf1")) },
    )
    private val withRequests = all + listOf(request("r1", "b1"), request("r2", "gone"))
    private val waiting = setOf("kf1/b1")
    @Test
    fun decisionFilterShowsOnlyTheWaitingRequests() =
        assertEquals(listOf("r1"), notificationsForFilter(withRequests, NOTIF_DECISION_FILTER, waiting).map { it._id })
    @Test
    fun decisionFilterRowsAreTheRowsTheTileCounts() =
        assertEquals(
            needsDecisionCount(withRequests, waiting),
            notificationsForFilter(withRequests, NOTIF_DECISION_FILTER, waiting).size,
        )
    @Test
    fun decisionFilterShowsNothingUntilTheQueueIsKnown() =
        assertEquals(emptyList(), notificationsForFilter(withRequests, NOTIF_DECISION_FILTER, null))
}
