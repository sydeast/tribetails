package com.tribetails.auntieos.ui.communicate

import com.tribetails.auntieos.data.model.CallLog
import com.tribetails.auntieos.data.model.EmailMessage
import com.tribetails.auntieos.data.model.SmsMessage
import com.tribetails.auntieos.data.model.VoicemailLog
import com.tribetails.auntieos.domain.cutWhole

/**
 * Pure helpers for the Communicate recipient-context panel. No Compose, no IO —
 * unit-tested in src/test (testDebugUnitTest). Duplicated verbatim from web (separate codebase).
 */

/** tldr if non-blank; else rawSummary truncated to [max] with an ellipsis; else "". */
fun summaryLine(tldr: String, rawSummary: String, max: Int): String {
    val t = tldr.trim()
    if (t.isNotEmpty()) return t
    val r = rawSummary.trim()
    if (r.isEmpty()) return ""
    if (max <= 0 || r.length <= max) return r
    return cutWhole(r, max).trimEnd() + "…"
}

/**
 * #1878: the newest message of the household's thread with the office. It lives
 * apart from the four logs, so a household could have a full thread and read
 * "No messages on file yet." [preview] is one plain line from the server.
 */
data class LatestThreadMessage(val preview: String, val createdAtMs: Long)

/** The channel word on the Latest message line. Never the stored key. Pure. */
fun commsChannelLabel(channel: String): String = when (channel) {
    "sms" -> "Text"
    "email" -> "Email"
    "call" -> "Call"
    "voicemail" -> "Voicemail"
    "thread" -> "MyTribe message"
    else -> "Message"
}

/**
 * #1878: a stored instant as a local YYYY-MM-DD, so an evening message reads the
 * day the Inbox shows it on, never the next UTC day. Anything else is returned as it is.
 */
fun commsLocalDay(timestamp: String, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String {
    if ('T' !in timestamp) return timestamp
    return runCatching { java.time.Instant.parse(timestamp.trim()).atZone(zone).toLocalDate().toString() }
        .getOrDefault(timestamp)
}

data class LatestComm(
    val channel: String,   // "sms" | "email" | "call" | "voicemail"
    val timestamp: String, // ISO-8601 UTC string
    val snippet: String,
)

private fun commSnippet(text: String, max: Int = 140): String {
    val t = text.trim()
    return if (t.length <= max) t else cutWhole(t, max).trimEnd() + "…"
}

/**
 * The single most recent record across the four comms lists, by ISO timestamp
 * (lexicographic compare — same UTC format sorts correctly). Entries with a
 * blank timestamp are ignored. null if nothing qualifies.
 */
fun latestCommunication(
    sms: List<SmsMessage>,
    emails: List<EmailMessage>,
    calls: List<CallLog>,
    voicemails: List<VoicemailLog>,
    thread: LatestThreadMessage? = null,
): LatestComm? {
    val candidates = buildList {
        sms.forEach { if (it.timestamp.isNotBlank()) add(LatestComm("sms", it.timestamp, commSnippet(it.body))) }
        emails.forEach { if (it.timestamp.isNotBlank()) add(LatestComm("email", it.timestamp, commSnippet(it.subject.ifBlank { it.body }))) }
        calls.forEach { if (it.timestamp.isNotBlank()) add(LatestComm("call", it.timestamp, commSnippet(it.transcript.ifBlank { it.status }))) }
        voicemails.forEach { if (it.timestamp.isNotBlank()) add(LatestComm("voicemail", it.timestamp, commSnippet(it.transcript))) }
        thread?.takeIf { it.createdAtMs > 0 }?.let {
            add(LatestComm("thread", java.time.Instant.ofEpochMilli(it.createdAtMs).toString(), commSnippet(it.preview)))
        }
    }
    return candidates.maxByOrNull { it.timestamp }
}

sealed class CommsBoxState {
    data class AiRecap(val recap: String) : CommsBoxState()
    data class RawLatest(val latest: LatestComm, val disclosedFallback: Boolean) : CommsBoxState()
    data object Empty : CommsBoxState()
}

/**
 * Which comms-box variant to render. Encodes the disclosed-fallback rule:
 * - flag on + non-blank recap -> AiRecap
 * - else if a latest record exists -> RawLatest (disclosedFallback = flagOn: a
 *   note is shown only when the flag is on but we fell back to raw)
 * - else -> Empty
 */
fun commsBoxState(flagOn: Boolean, recap: String?, latest: LatestComm?): CommsBoxState {
    val r = recap?.trim().orEmpty()
    if (flagOn && r.isNotEmpty()) return CommsBoxState.AiRecap(r)
    if (latest != null) return CommsBoxState.RawLatest(latest, disclosedFallback = flagOn)
    return CommsBoxState.Empty
}

/**
 * #2349: the status a Kin card under "The 411" shows beside the name when the
 * Kin is not in active care ("Inactive", "Archived"), or null when it is. The
 * same test as the Home "Kin in care" count: a blank status is in care.
 */
fun kinCareStatusLabel(status: String): String? = when (status.trim().lowercase()) {
    "inactive" -> "Inactive"
    "archived" -> "Archived"
    else -> null
}
