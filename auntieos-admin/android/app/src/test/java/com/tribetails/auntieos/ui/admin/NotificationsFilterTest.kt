package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.data.admin.NotificationEntry
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Notifications filter: All / Unread (real readAt-based read state, Step 4) /
 * category (spec 21 item 2).
 */
class NotificationsFilterTest {

    private val all = listOf(
        // n1 unread (no readAt), n2 read (readAt set), n3 unread (blank readAt).
        NotificationEntry(id = "n1", category = "booking", readAt = null),
        NotificationEntry(id = "n2", category = "payment", readAt = "2026-06-05T10:00:00Z"),
        NotificationEntry(id = "n3", category = "booking", readAt = ""),
    )

    @Test
    fun nullFilterReturnsAll() =
        assertEquals(listOf("n1", "n2", "n3"), notificationsForFilter(all, null).map { it.id })

    @Test
    fun unreadFilterUsesReadAtMarker() =
        assertEquals(listOf("n1", "n3"), notificationsForFilter(all, NOTIF_UNREAD_FILTER).map { it.id })

    @Test
    fun categoryFilterMatchesCategory() =
        assertEquals(listOf("n1", "n3"), notificationsForFilter(all, "booking").map { it.id })

    // #1611: Select all picks what the active chip shows, not the whole feed.
    @Test
    fun selectAllUnderUnreadSkipsReadRows() =
        assertEquals(setOf("n1", "n3"), selectAllTargets(all, NOTIF_UNREAD_FILTER))
    @Test
    fun selectAllUnderACategoryStaysInIt() =
        assertEquals(setOf("n2"), selectAllTargets(all, "payment"))
    @Test
    fun selectAllUnderAllTakesEverything() =
        assertEquals(setOf("n1", "n2", "n3"), selectAllTargets(all, null))

    // #1945: the "Needs a decision" chip, which its tile also selects.
    private fun request(id: String, batchId: String) = NotificationEntry(
        id = id, key = "kincare.requested", targetType = "booking", targetId = batchId,
        data = mapOf("kinfolkId" to "kf1"),
    )
    private val withRequests = all + listOf(request("r1", "b1"), request("r2", "gone"))
    private val waiting = setOf("kf1/b1")

    @Test
    fun decisionFilterShowsOnlyTheWaitingRequests() =
        assertEquals(listOf("r1"), notificationsForFilter(withRequests, NOTIF_DECISION_FILTER, waiting).map { it.id })
    @Test
    fun decisionFilterRowsAreTheRowsTheTileCounts() {
        val counted = withRequests.count { applicableNotificationActions(it, waiting).canApproveDeny }
        assertEquals(counted, notificationsForFilter(withRequests, NOTIF_DECISION_FILTER, waiting).size)
    }

    @Test
    fun decisionFilterShowsNothingUntilTheQueueIsKnown() =
        assertEquals(emptyList<String>(), notificationsForFilter(withRequests, NOTIF_DECISION_FILTER, null).map { it.id })

    // #2944: two notices about one request are one decision, and the newest speaks for it.
    private val twoNotices = listOf(request("newer", "b1"), request("other", "b2"), request("older", "b1"))

    @Test
    fun decisionFilterShowsARequestWithTwoNoticesOnceAsTheNewest() =
        assertEquals(
            listOf("newer", "other"),
            notificationsForFilter(twoNotices, NOTIF_DECISION_FILTER, setOf("kf1/b1", "kf1/b2")).map { it.id },
        )

    @Test
    fun theSameRequestIdInTwoHouseholdsIsTwoDecisions() {
        val otherHousehold = request("kf2row", "b1").copy(data = mapOf("kinfolkId" to "kf2"))
        assertEquals(
            listOf("newer", "kf2row"),
            notificationsForFilter(listOf(request("newer", "b1"), otherHousehold), NOTIF_DECISION_FILTER, setOf("kf1/b1", "kf2/b1"))
                .map { it.id },
        )
    }

    @Test
    fun bothNoticesStayUnderAllAndSelectAllUnderTheDecisionFilterTakesOnlyTheRowShown() {
        assertEquals(3, notificationsForFilter(twoNotices, null, waiting).size)
        assertEquals(setOf("newer"), selectAllTargets(twoNotices, NOTIF_DECISION_FILTER, waiting))
    }

    @Test
    fun selectAllUnderTheDecisionFilterStaysInIt() =
        assertEquals(setOf("r1"), selectAllTargets(withRequests, NOTIF_DECISION_FILTER, waiting))
}
