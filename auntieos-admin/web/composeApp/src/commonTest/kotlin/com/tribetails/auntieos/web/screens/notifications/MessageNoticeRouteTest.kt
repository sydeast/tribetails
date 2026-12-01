package com.tribetails.auntieos.web.screens.notifications
import com.tribetails.auntieos.web.data.NotificationEntry
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
/**
 * #1927: Open on "New message from a kinfolk" landed on the household profile,
 * where the message is not. It opens that household's Inbox conversation, as
 * admin web (`/inbox?thread=`) and admin Android do.
 */
class MessageNoticeRouteTest {
    private fun notice(kinfolkId: String?, targetId: String = "kf1") = NotificationEntry(
        _id = "n1",
        key = "message.received",
        title = "New message from a kinfolk",
        targetType = "kinfolk",
        targetId = targetId,
        data = buildJsonObject {
            kinfolkId?.let { put("kinfolkId", JsonPrimitive(it)) }
            put("messageId", JsonPrimitive("m1"))
        },
    )
    @Test
    fun openGoesToTheConversationNotTheHousehold() {
        assertEquals(NotificationOpenRoute.Conversation("kf1"), notificationOpenRoute(notice("kf1")))
        assertTrue(NotificationAction.OpenTarget in applicableActions(notice("kf1")))
    }
    @Test
    fun theHouseholdComesFromTheTargetWhenTheDataNamesNone() {
        assertEquals(NotificationOpenRoute.Conversation("kf1"), notificationOpenRoute(notice(null)))
    }
    @Test
    fun anIdThatIsNotAPlainRecordIdNeverOpensAConversation() {
        assertTrue(notificationOpenRoute(notice("kf/1", targetId = "kf/1")) !is NotificationOpenRoute.Conversation)
    }
    @Test
    fun otherHouseholdNoticesKeepTheirTarget() {
        val other = notice("kf1").copy(key = "profile.updated")
        assertEquals(NotificationOpenRoute.Target("kinfolk", "kf1"), notificationOpenRoute(other))
    }
}
