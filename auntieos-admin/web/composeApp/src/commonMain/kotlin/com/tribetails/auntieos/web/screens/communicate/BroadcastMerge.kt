package com.tribetails.auntieos.web.screens.communicate

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * #1610 for the desktop console: broadcast merge fields, the By status picker,
 * the pre-send count, and one subject on a generated email. Mirrors the React
 * admin (src/lib/broadcastMerge.ts, src/api/communicateGenerate.ts) and the
 * server (mytribe/functions/src/lib/broadcastMerge.ts), which fills the fields
 * per household on every channel. Pure, so commonTest covers it.
 */

/** The fields a broadcast fills per household. */
val BROADCAST_MERGE_FIELDS: List<String> = listOf("firstName", "lastName", "kinfolkName", "business", "Business")

/** Operator ruling, 2026-11-05: a blank first name reads "Kinfolk". */
const val KINFOLK_NAME_STAND_IN = "Kinfolk"

/** The Directory's kinfolk statuses, in its order. Archived is never matched by a broadcast. */
val BROADCAST_STATUS_OPTIONS: List<String> = listOf("active", "prospect", "inactive")

private val SIMPLE_TOKEN = Regex("""\{\{\s*([A-Za-z_]\w*)\s*\}\}""")
private val STRAY_BRACES = Regex("""\{\{[^}]*\}*\}?|\}\}""")

/** Every field (or stray brace run) a broadcast cannot fill, first-seen order, no repeats. */
fun unsupportedMergeFields(vararg texts: String?): List<String> {
    val out = LinkedHashSet<String>()
    for (text in texts) {
        if (text.isNullOrEmpty()) continue
        SIMPLE_TOKEN.findAll(text).forEach { m ->
            val name = m.groupValues[1]
            if (name !in BROADCAST_MERGE_FIELDS) out += name
        }
        STRAY_BRACES.findAll(text.replace(SIMPLE_TOKEN, "")).forEach { out += it.value.trim() }
    }
    return out.toList()
}

/** The composer's refusal for unfillable fields, or null. */
fun mergeFieldBlocker(subject: String, body: String): String? {
    val bad = unsupportedMergeFields(subject, body)
    if (bad.isEmpty()) return null
    return "A broadcast can fill {{firstName}}, {{lastName}}, {{kinfolkName}} and {{business}} only. Remove or fix: ${bad.joinToString(", ")}."
}

/** Toggles one status in or out of the comma-joined list, kept in picker order. */
fun toggleBroadcastStatus(statusesText: String, status: String, on: Boolean): String {
    val list = statusesText.split(',').map { it.trim() }.filter { it.isNotEmpty() && it != status }.toMutableList()
    if (on) list += status
    return BROADCAST_STATUS_OPTIONS.filter { it in list }.joinToString(", ")
}

/** The Live preview's sample household, the web's and Android's `BROADCAST_PREVIEW_SAMPLE`. */
val BROADCAST_PREVIEW_SAMPLE: Map<String, String> = mapOf(
    "firstName" to "Sandy",
    "lastName" to "Wren",
    "kinfolkName" to "Sandy Wren",
    "business" to "Tribe Tails",
    "Business" to "Tribe Tails",
)

private val BROADCAST_FIELD_TOKEN = Regex("""\{\{\s*([A-Za-z_]\w*)\s*\}\}""")

/** #2063: the confirm's subject and message with the merge fields filled from the sample household. Pure. */
fun fillBroadcastSample(text: String): String =
    BROADCAST_FIELD_TOKEN.replace(text) { m -> BROADCAST_PREVIEW_SAMPLE[m.groupValues[1]] ?: m.value }

/** #2063: whether [text] has a merge field the confirm fills. Pure. */
fun hasMergeField(text: String): Boolean = BROADCAST_FIELD_TOKEN.containsMatchIn(text)

/** #2063: said under the confirm's message when it has merge fields. */
const val BROADCAST_CONFIRM_SAMPLE_NOTE =
    "Merge fields are shown filled for a sample household, Sandy Wren. Each household reads its own."

/** What `previewBroadcastAudience` answers. */
data class BroadcastAudiencePreview(
    val targeted: Int,
    val withEmail: Int,
    val withPhone: Int,
    val withApp: Int,
    val withoutFirstName: Int,
    /** #2594: why a broadcast sent now would be held; null when it may go or an older backend did not say. */
    val held: String? = null,
)

private val previewJson = Json { ignoreUnknownKeys = true; isLenient = true }

/** Decodes the callable body. Throws when it carries no count, so the caller reports why. */
fun decodeBroadcastAudiencePreview(dataJson: String): BroadcastAudiencePreview {
    val o = previewJson.parseToJsonElement(dataJson).jsonObject
    fun n(k: String): Int = o[k]?.jsonPrimitive?.intOrNull ?: 0
    requireNotNull(o["targeted"]?.jsonPrimitive?.intOrNull) { "previewBroadcastAudience returned no count" }
    val held = o["held"]?.jsonPrimitive?.takeIf { it.isString }?.content
    return BroadcastAudiencePreview(n("targeted"), n("withEmail"), n("withPhone"), n("withApp"), n("withoutFirstName"), held)
}

/** The confirm's reach line, word for word the React admin's. */
fun reachLine(p: BroadcastAudiencePreview): String {
    val base = "${p.targeted} kinfolk match this audience (${p.withEmail} with an email address, " +
        "${p.withPhone} with a phone number, ${p.withApp} with the app)."
    if (p.withoutFirstName == 0) return base
    val who = if (p.withoutFirstName == 1) "1 has" else "${p.withoutFirstName} have"
    return "$base $who no first name on file and will read \"$KINFOLK_NAME_STAND_IN\" where you wrote {{firstName}}."
}

/**
 * #1879: Send stays off while the count is out (null), and for an audience the
 * count says is nobody. A count that failed to load does not block: the owner
 * may still decide, and the server refuses an empty audience itself.
 */
fun broadcastSendBlocked(targeted: Int?, countFailed: Boolean, held: String? = null): Boolean =
    // #2594: also off while the broadcast would be held, since the press could only be refused.
    if (countFailed) false else targeted == null || targeted == 0 || broadcastHeldNote(held) != null

/** #1879: the line under the reach. It must not promise a send that cannot happen. Pure. */
fun broadcastConfirmNote(targeted: Int?, held: String? = null): String =
    if (targeted == 0) {
        "Nobody matches this audience, so nothing can be sent. Cancel and choose a different audience."
    } else if (broadcastHeldNote(held) != null) {
        broadcastHeldNote(held)!!
    } else {
        "This goes out right now. A household that switched a channel off does not get it there; the result shows who was reached."
    }

/** #1878: decodes `getLatestConversationMessage`. Null when the household has no thread. */
fun decodeLatestThreadMessage(dataJson: String): LatestThreadMessage? {
    val message = previewJson.parseToJsonElement(dataJson).jsonObject["message"] as? kotlinx.serialization.json.JsonObject
        ?: return null
    val at = message["createdAtMs"]?.jsonPrimitive?.content?.toDoubleOrNull()?.toLong() ?: 0L
    if (at <= 0L) return null
    return LatestThreadMessage(message["preview"]?.jsonPrimitive?.content.orEmpty(), at)
}

/** #1878: said when the thread read failed, in place of a false "no messages". */
const val COMMS_THREAD_FAILED = "The message thread could not be read, so a newer message may be missing here."

/** Generated copy split into its own subject line (if any) and the body without it. */
data class SubjectSplit(val subject: String, val body: String)

private val SUBJECT_LINE = Regex("""^\s*(?:\*\*)?\s*subject\s*:\s*(.*?)\s*(?:\*\*)?\s*(?:\r?\n|$)""", RegexOption.IGNORE_CASE)

/** Cuts a leading `Subject: ...` line and the blank lines after it from generated copy. */
fun splitSubjectLine(text: String): SubjectSplit {
    val m = SUBJECT_LINE.find(text) ?: return SubjectSplit("", text)
    if (m.range.first != 0) return SubjectSplit("", text)
    val body = text.substring(m.range.last + 1).replace(Regex("""^\s*\n"""), "").trimStart()
    return SubjectSplit(m.groupValues[1].replace("**", "").trim(), body)
}

/** "12 kinfolk · Email, Text" for a broadcast row in Recent. */
fun broadcastSummaryLine(send: RecentSend): String {
    val via = send.channels.joinToString(", ") { channelLabel(it) }
    return if (via.isBlank()) "${send.recipientCount} kinfolk" else "${send.recipientCount} kinfolk · $via"
}
