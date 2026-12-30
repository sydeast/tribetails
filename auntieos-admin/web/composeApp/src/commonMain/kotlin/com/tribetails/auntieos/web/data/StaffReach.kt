package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.observability.runCatchingCancellable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * #2910: whether a text or a push can reach a staff account at all, as
 * `listBusinessAdmins` and `getMyAdminNotificationPrefs` answer it
 * (mytribe/functions/src/lib/staffReach.ts). A channel can be switched on and
 * still have nowhere to go; the screens that draw the switches say so. Same
 * words as admin web's `lib/staffReach.ts`.
 */
enum class TextReach { Ready, NoNumber, InvalidNumber }
data class StaffReach(
    val text: TextReach,
    /** Devices registered for push under the account. */
    val pushDevices: Int,
)

private fun textReachOf(raw: String?): TextReach? = when (raw) {
    "ready" -> TextReach.Ready
    "no_number" -> TextReach.NoNumber
    "invalid_number" -> TextReach.InvalidNumber
    else -> null
}

/** Null when the server could not read it, or predates it: unknown, so nothing is claimed. */
fun decodeStaffReach(raw: JsonElement?): StaffReach? {
    val o = raw as? JsonObject ?: return null
    val text = textReachOf((o["text"] as? JsonPrimitive)?.contentOrNull) ?: return null
    val devices = (o["pushDevices"] as? JsonPrimitive)?.intOrNull ?: return null
    return StaffReach(text, devices)
}

/** What stops each channel in use reaching the signed-in person. Empty when nothing does, or when it is unknown. */
fun myReachNotices(reach: StaffReach?, sms: Boolean, push: Boolean): List<String> {
    if (reach == null) return emptyList()
    return buildList {
        if (sms && reach.text == TextReach.NoNumber) {
            add("Text messages cannot be sent to you until your Account page has a mobile number.")
        }
        if (sms && reach.text == TextReach.InvalidNumber) {
            add("Text messages cannot be sent to you: the phone on your Account page is not a valid number.")
        }
        if (push && reach.pushDevices == 0) {
            add("Push notifications cannot be sent to you until you sign in to the AuntieOS Android app with notifications allowed.")
        }
    }
}

/** Whether any notification on this person's screen would go out on [channel], as the switches stand. */
fun channelInUse(matrix: NotificationMatrix, prefs: AdminNotificationPrefs, streams: List<String>, channel: String): Boolean =
    streams.any { stream ->
        adminVisibleNotifications(matrix, stream).any { entry ->
            channel in adminGateEnabledChannels(matrix, entry, stream) &&
                (adminChannelForced(matrix, entry, stream, channel) || prefs.userChannelChoice(entry.key, entry.category, channel))
        }
    }

/**
 * #2910: whether office notices come to the signed-in account, in words.
 *
 * Every office notice is written once per account on the business admin list,
 * and the Notifications list shows an account its own copies only, so an owner
 * account that is not on the list has an empty list for good. Null when they
 * do come here.
 */
fun officeNoticeLine(members: List<Pair<String, String?>>, reason: String?, uid: String): String? {
    if (members.any { it.first == uid }) return null
    if (members.isEmpty()) return reason ?: "Office notices are not going to anyone."
    val names = members.map { it.second?.trim().orEmpty() }.filter { it.isNotEmpty() && '@' !in it }
    val to = when (names.size) {
        0 -> "another account"
        1 -> names.single()
        else -> names.dropLast(1).joinToString(", ") + " and " + names.last()
    }
    return "Office notices go to $to, not to this account."
}

const val OFFICE_NOTICE_UNKNOWN = "Could not check whether office notices come to this account."
const val NO_NOTIFICATIONS =
    "This account has no notifications. New ones appear here as your households book, message and update their records."

/** [officeNoticeLine] for [uid], read from `listBusinessAdmins`. A failed read says it could not check. */
suspend fun readOfficeNoticeLine(
    uid: String,
    invoke: suspend (name: String, payloadJson: String) -> WriteResult<String> = ::platformInvokeCallable,
): String? = when (val r = invoke("listBusinessAdmins", "{}")) {
    is WriteResult.Err -> OFFICE_NOTICE_UNKNOWN
    is WriteResult.Ok -> runCatchingCancellable {
        val o = Json.parseToJsonElement(r.value).jsonObject
        val members = (o["members"] as? JsonArray).orEmpty().mapNotNull { m ->
            val member = m as? JsonObject ?: return@mapNotNull null
            val memberUid = (member["uid"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            memberUid to (member["displayName"] as? JsonPrimitive)?.contentOrNull
        }
        officeNoticeLine(members, (o["reason"] as? JsonPrimitive)?.contentOrNull, uid)
    }.getOrElse { OFFICE_NOTICE_UNKNOWN }
}
