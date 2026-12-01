package com.tribetails.auntieos.ui.communicate

import com.tribetails.auntieos.domain.HeldSendKind
import com.tribetails.auntieos.domain.broadcastHeldNote
import com.tribetails.auntieos.domain.heldSendText

// ─────────────────────────────────────────────────────────────────────────────
// Broadcast (Stage 2 step 6): pure criteria model + validation + payload/decode
// helpers. Android parity with web
// (web/.../screens/communicate/Broadcast.kt). All decision logic lives here so
// it is unit-tested at unit-test scope (testDebugUnitTest). The server
// (MyTribe functions/src/admin/{broadcastMessage,audienceSegments}.ts) is the
// source of truth and re-validates everything.
// ─────────────────────────────────────────────────────────────────────────────

/** A broadcast delivery channel. Wire value matches the broadcastMessage callable. */
enum class BroadcastChannel(val wire: String, val label: String) {
    InApp("inapp", "In-app"),
    Email("email", "Email"),
    Sms("sms", "Text"),
    Push("push", "Push"),
}

/** How a saved segment selects kinfolk. Wire value matches the criteria schema. */
enum class SegmentKind(val wire: String, val label: String) {
    All("all", "All active kinfolk"),
    Status("status", "By status"),
    Tags("tags", "By tag"),
}

/** Tag match mode for [SegmentKind.Tags]. */
enum class TagMatch(val wire: String, val label: String) {
    Any("any", "Any tag"),
    All("all", "All tags"),
}

/** Audience segment criteria. Mirrors the server CriteriaSchema. */
data class BroadcastCriteria(
    val kind: SegmentKind = SegmentKind.All,
    val statuses: List<String> = emptyList(),
    val tags: List<String> = emptyList(),
    val tagMatch: TagMatch = TagMatch.Any,
) {
    /** Serializes to the callable's wire shape (only fields relevant to [kind]). */
    fun toPayload(): Map<String, Any?> = buildMap {
        put("kind", kind.wire)
        when (kind) {
            SegmentKind.All -> Unit
            SegmentKind.Status -> put("statuses", statuses.map { it.trim() }.filter { it.isNotEmpty() })
            SegmentKind.Tags -> {
                put("tags", tags.map { it.trim() }.filter { it.isNotEmpty() })
                put("tagMatch", tagMatch.wire)
            }
        }
    }
}

/** A saved audience segment returned by listAudienceSegments. */
data class AudienceSegment(
    val id: String,
    val name: String,
    val criteria: BroadcastCriteria,
    val description: String,
    val updatedAtMs: Long,
)

/** Per-channel fan-out tally from a broadcast send. */
data class ChannelCounts(val sent: Int = 0, val skipped: Int = 0, val failed: Int = 0)

/** Result of a successful broadcastMessage call. */
data class BroadcastResult(
    val broadcastId: String,
    val recipientCount: Int,
    val perChannel: Map<String, ChannelCounts>,
    /**
     * #814. The server recognised this send's `idempotencyKey` and answered from
     * the broadcast an earlier attempt already sent. Nothing left the building
     * on this attempt.
     */
    val deduped: Boolean = false,
    /**
     * #814. The fan-out has not finished, so the counts are a snapshot.
     *
     * #823 made this the ORDINARY reply for any audience past about sixty
     * households: `broadcastMessage` sends for fifteen seconds and a cron sweep
     * carries the rest, because five thousand households cannot be reached
     * inside a function's 540-second ceiling.
     */
    val pending: Boolean = false,
    /** #823. Households the send has reached a verdict on, out of [audienceSize]. */
    val sent: Int = 0,
    /** #823. The frozen roster's size. */
    val audienceSize: Int = 0,
)

/**
 * Whole-form readiness for a broadcast. Returns the first blocking reason, or
 * null when ready. Mirrors the server gate. Pure; unit-tested.
 */
fun broadcastBlocker(
    channels: Set<BroadcastChannel>,
    criteria: BroadcastCriteria,
    subject: String,
    body: String,
): String? {
    if (channels.isEmpty()) return "Pick at least one channel."
    val needsSubject = BroadcastChannel.Email in channels || BroadcastChannel.InApp in channels
    if (needsSubject && subject.trim().isEmpty()) return "Add a subject (it is the title for email and in-app)."
    if (body.trim().isEmpty()) return "Write a message first."
    when (criteria.kind) {
        SegmentKind.All -> Unit
        SegmentKind.Status -> if (criteria.statuses.none { it.isNotBlank() }) return "Choose at least one status for this audience."
        SegmentKind.Tags -> if (criteria.tags.none { it.isNotBlank() }) return "Choose at least one tag for this audience."
    }
    return null
}

/** Readiness for saving a segment: needs a name + a valid (non-empty) criteria. */
fun segmentSaveBlocker(name: String, criteria: BroadcastCriteria): String? {
    if (name.trim().isEmpty()) return "Name this segment first."
    return when (criteria.kind) {
        SegmentKind.All -> null
        SegmentKind.Status -> if (criteria.statuses.none { it.isNotBlank() }) "Choose at least one status." else null
        SegmentKind.Tags -> if (criteria.tags.none { it.isNotBlank() }) "Choose at least one tag." else null
    }
}

// ── decode (from Firebase callable Map payloads) ──────────────────────────────

/** Decodes a criteria map (from a segment doc) into the model. Unknown kind -> All. */
@Suppress("UNCHECKED_CAST")
internal fun decodeCriteria(raw: Map<String, Any?>?): BroadcastCriteria {
    if (raw == null) return BroadcastCriteria()
    val kind = when (raw["kind"] as? String) {
        "status" -> SegmentKind.Status
        "tags" -> SegmentKind.Tags
        else -> SegmentKind.All
    }
    val statuses = (raw["statuses"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
    val tags = (raw["tags"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
    val tagMatch = if (raw["tagMatch"] as? String == "all") TagMatch.All else TagMatch.Any
    return BroadcastCriteria(kind = kind, statuses = statuses, tags = tags, tagMatch = tagMatch)
}

/** Decodes the listAudienceSegments payload into models. Pure; unit-tested. */
@Suppress("UNCHECKED_CAST")
internal fun decodeSegments(raw: Map<String, Any?>?): List<AudienceSegment> {
    val arr = raw?.get("segments") as? List<*> ?: return emptyList()
    return arr.mapNotNull { el ->
        val s = el as? Map<String, Any?> ?: return@mapNotNull null
        val id = s["id"] as? String ?: return@mapNotNull null
        AudienceSegment(
            id = id,
            name = (s["name"] as? String).orEmpty(),
            criteria = decodeCriteria(s["criteria"] as? Map<String, Any?>),
            description = (s["description"] as? String).orEmpty(),
            updatedAtMs = (s["updatedAtMs"] as? Number)?.toLong() ?: 0L,
        )
    }
}

/** Decodes the broadcastMessage payload into a [BroadcastResult]. Pure; unit-tested. */
@Suppress("UNCHECKED_CAST")
internal fun decodeBroadcastResult(raw: Map<String, Any?>?): BroadcastResult {
    val per = (raw?.get("perChannel") as? Map<String, Any?>)?.mapNotNull { (k, v) ->
        val c = v as? Map<String, Any?> ?: return@mapNotNull null
        k to ChannelCounts(
            sent = (c["sent"] as? Number)?.toInt() ?: 0,
            skipped = (c["skipped"] as? Number)?.toInt() ?: 0,
            failed = (c["failed"] as? Number)?.toInt() ?: 0,
        )
    }?.toMap() ?: emptyMap()
    return BroadcastResult(
        broadcastId = (raw?.get("broadcastId") as? String).orEmpty(),
        recipientCount = (raw?.get("recipientCount") as? Number)?.toInt() ?: 0,
        perChannel = per,
        // `== true`, so a backend older than these fields reads as false rather
        // than as an unknown some branch might take for true.
        deduped = raw?.get("deduped") == true,
        pending = raw?.get("pending") == true,
        sent = (raw?.get("sent") as? Number)?.toInt() ?: 0,
        audienceSize = (raw?.get("audienceSize") as? Number)?.toInt() ?: 0,
    )
}

// ── #823: a broadcast whose fan-out outlived its call ────────────────────────
/** How a broadcast's fan-out is doing. */
enum class BroadcastFanoutState(val wire: String) {
    Running("running"),
    /** Running with a long-dead lease: a send that stopped moving. */
    Stalled("stalled"),
    Complete("complete"),
    Failed("failed"),
    Cancelled("cancelled"),
    ;
    companion object {
        /**
         * An unknown state, and a missing one, read as [Complete]. A send from a
         * backend that does not report progress is not in flight, and a progress
         * bar that could never move would be worse than none.
         */
        fun fromWire(wire: String?): BroadcastFanoutState =
            entries.firstOrNull { it.wire == wire } ?: Complete
    }
}
data class BroadcastProgress(
    val broadcastId: String = "",
    val fanoutState: BroadcastFanoutState = BroadcastFanoutState.Complete,
    /** Households the send has reached a verdict on. */
    val sent: Int = 0,
    /** The frozen roster's size. */
    val audienceSize: Int = 0,
    /** Households that received it on at least one channel. */
    val reached: Int = 0,
    /** Households whose channels all resolved OFF, so nothing was attempted. */
    val suppressedByPrefs: Int = 0,
    /** True when a stop has been asked for and the fan-out has not confirmed it. */
    val stopRequested: Boolean = false,
) {
    /** True while there is still something to watch, and something to stop. */
    val running: Boolean
        get() = fanoutState == BroadcastFanoutState.Running || fanoutState == BroadcastFanoutState.Stalled
    /** 0f..1f for the progress bar, or 0f when the roster size is unknown. */
    val progress: Float get() = if (audienceSize > 0) sent.toFloat() / audienceSize else 0f
}
/** Decodes the getBroadcastProgress payload. Pure. */
fun decodeBroadcastProgress(broadcastId: String, raw: Map<String, Any?>?): BroadcastProgress = BroadcastProgress(
    broadcastId = broadcastId,
    fanoutState = BroadcastFanoutState.fromWire(raw?.get("fanoutState") as? String),
    sent = (raw?.get("sent") as? Number)?.toInt() ?: 0,
    audienceSize = (raw?.get("audienceSize") as? Number)?.toInt() ?: 0,
    reached = (raw?.get("reached") as? Number)?.toInt() ?: 0,
    suppressedByPrefs = (raw?.get("suppressedByPrefs") as? Number)?.toInt() ?: 0,
    stopRequested = raw?.get("stopRequested") == true,
)
data class StopBroadcastResult(
    /** Households already contacted. Nothing here can be recalled. */
    val sent: Int = 0,
    /** Households the roster still held. These will not be contacted. */
    val neverSent: Int = 0,
)
/** Decodes the stopBroadcast payload. Pure. */
fun decodeStopBroadcastResult(raw: Map<String, Any?>?): StopBroadcastResult = StopBroadcastResult(
    sent = (raw?.get("sent") as? Number)?.toInt() ?: 0,
    neverSent = (raw?.get("neverSent") as? Number)?.toInt() ?: 0,
)
/**
 * What the operator is told after stopping a send part-way. Pure.
 *
 * Counts rather than a word, because "stopped" on its own would invite the
 * reading that nothing went out. Mirrors the sentence
 * `auntieos-admin/src/screens/CommunicateCompose.tsx` renders.
 */
fun stopBroadcastNotice(result: StopBroadcastResult): String {
    val have = if (result.sent == 1) "household has" else "households have"
    return "Stopping. ${result.sent} $have already been contacted and cannot be called back. " +
        "${result.neverSent} will not be."
}
/** The still-sending line: how far a broadcast has got, or that it stopped moving. Pure. */
fun broadcastSendingLabel(progress: BroadcastProgress): String = when {
    !progress.running -> "Finished. ${progress.sent} of ${progress.audienceSize} households."
    progress.fanoutState == BroadcastFanoutState.Stalled ->
        "Stopped at ${progress.sent} of ${progress.audienceSize} households. It picks up again within a minute."
    else -> "${progress.sent} of ${progress.audienceSize} households so far."
}
/** Decodes the saved-segment id from saveAudienceSegment. Pure. */
internal fun decodeSavedSegmentId(raw: Map<String, Any?>?): String = (raw?.get("id") as? String).orEmpty()

/** Maps a raw callable error to operator-facing text (server sentinels + passthrough). */
fun broadcastErrorText(message: String): String = when {
    // #1834: held while notices to households are off, or broadcasts are turned off.
    heldSendText(message, HeldSendKind.Broadcast) != null -> heldSendText(message, HeldSendKind.Broadcast)!!
    message.contains("no_recipients", ignoreCase = true) ->
        "That audience has no kinfolk right now. Nothing was sent."
    // #1610: the server refuses a merge field it cannot fill.
    message.contains("unsupported_merge_fields", ignoreCase = true) -> {
        val list = message.substringAfter("unsupported_merge_fields:", "").trim()
        "The message has merge fields a broadcast cannot fill" + (if (list.isNotEmpty()) " ($list)" else "") + ". Nothing was sent."
    }
    message.contains("broadcast_all_failed", ignoreCase = true) ->
        "Every send failed. Nothing reached anyone. Check the provider settings and try again."
    // #823's two, from `stopBroadcast`. Both mean the press changed nothing and
    // both are good news, so the raw sentinel would read as a failure it is not.
    message.contains("already_finished", ignoreCase = true) ->
        "It had already finished sending, so there was nothing left to stop."
    message.contains("already_stopping", ignoreCase = true) ->
        "A stop is already going through. It finishes within a minute."
    else -> message
}

/** One-line human summary of a broadcast result. Pure. */
fun broadcastSummary(result: BroadcastResult): String {
    // #814: a deduped reply describes a broadcast an EARLIER attempt sent, so it
    // must not be read as this press having sent one.
    if (result.deduped && result.pending) {
        return "You already sent this message, and it is still going out. Nothing went out twice."
    }
    if (result.deduped) return "You already sent this message. Nothing went out twice."
    val parts = result.perChannel.entries
        .filter { it.value.sent > 0 || it.value.failed > 0 || it.value.skipped > 0 }
        .map { (ch, c) -> "$ch: ${c.sent} sent" + (if (c.skipped > 0) ", ${c.skipped} skipped" else "") + (if (c.failed > 0) ", ${c.failed} failed" else "") }
    return "Reached ${result.recipientCount} kinfolk. " + parts.joinToString("; ")
}

// ── #1610: merge fields, the By status picker, and the pre-send count ──────

/** The fields a broadcast fills per household. Mirrors mytribe/functions/src/lib/broadcastMerge.ts. */
val BROADCAST_MERGE_FIELDS: List<String> = listOf("firstName", "lastName", "kinfolkName", "business", "Business")

/** Operator ruling, 2026-11-05: a blank first name reads "Kinfolk". */
const val KINFOLK_NAME_STAND_IN = "Kinfolk"

/** The Directory's kinfolk statuses, in its order. Archived is never matched by a broadcast. */
val BROADCAST_STATUS_OPTIONS: List<String> = listOf("active", "prospect", "inactive")

/**
 * #2063: the confirm's subject and message with the merge fields filled the way
 * the Live preview fills them, from the sample household. A field nothing
 * fills stays as written. Pure.
 */
fun fillBroadcastSample(text: String): String =
    BROADCAST_FIELD_TOKEN.replace(text) { m -> BROADCAST_PREVIEW_SAMPLE[m.groupValues[1]] ?: m.value }

/** #2063: whether [text] has a merge field the confirm fills. Pure. */
fun hasMergeField(text: String): Boolean = BROADCAST_FIELD_TOKEN.containsMatchIn(text)

private val BROADCAST_FIELD_TOKEN = Regex("""\{\{\s*([A-Za-z_]\w*)\s*\}\}""")

/** #2063: said under the confirm's message when it has merge fields. */
val BROADCAST_CONFIRM_SAMPLE_NOTE: String
    get() = "Merge fields are shown filled for a sample household, ${BROADCAST_PREVIEW_SAMPLE["kinfolkName"]}. Each household reads its own."

/** The preview's sample household. */
val BROADCAST_PREVIEW_SAMPLE: Map<String, String> = mapOf(
    "firstName" to "Sandy",
    "lastName" to "Wren",
    "kinfolkName" to "Sandy Wren",
    "business" to "Tribe Tails",
    "Business" to "Tribe Tails",
)

private val SIMPLE_TOKEN = Regex("""\{\{\s*([A-Za-z_]\w*)\s*\}\}""")
private val STRAY_BRACES = Regex("""\{\{[^}]*\}*\}?|\}\}""")

/** Every field (or stray brace run) a broadcast cannot fill, first-seen order, no repeats. Pure. */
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

/** The composer's refusal for unfillable fields, or null. Mirrors the React admin's mergeFieldBlocker. Pure. */
fun mergeFieldBlocker(subject: String, body: String): String? {
    val bad = unsupportedMergeFields(subject, body)
    if (bad.isEmpty()) return null
    return "A broadcast can fill {{firstName}}, {{lastName}}, {{kinfolkName}} and {{business}} only. Remove or fix: ${bad.joinToString(", ")}."
}

/** Toggles one status in or out of the comma-joined list, kept in picker order. Pure. */
fun toggleBroadcastStatus(statusesText: String, status: String, on: Boolean): String {
    val list = statusesText.split(',').map { it.trim() }.filter { it.isNotEmpty() && it != status }.toMutableList()
    if (on) list += status
    return BROADCAST_STATUS_OPTIONS.filter { it in list }.joinToString(", ")
}

/** What `previewBroadcastAudience` answers: households a broadcast audience reaches. */
data class BroadcastAudiencePreview(
    val targeted: Int,
    val withEmail: Int,
    val withPhone: Int,
    val withApp: Int,
    val withoutFirstName: Int,
    /** #2594: why a broadcast sent now would be held; null when it may go or an older backend did not say. */
    val held: String? = null,
)

private fun anyInt(v: Any?): Int = when (v) {
    is Number -> v.toInt()
    else -> 0
}

/** Decodes the callable reply; null when it is not one. Pure. */
fun decodeBroadcastAudiencePreview(raw: Map<String, Any?>?): BroadcastAudiencePreview? {
    if (raw == null || raw["targeted"] !is Number) return null
    return BroadcastAudiencePreview(
        targeted = anyInt(raw["targeted"]),
        withEmail = anyInt(raw["withEmail"]),
        withPhone = anyInt(raw["withPhone"]),
        withApp = anyInt(raw["withApp"]),
        withoutFirstName = anyInt(raw["withoutFirstName"]),
        held = raw["held"] as? String,
    )
}

/** The confirm's reach line. Mirrors the React admin's reachLine word for word. Pure. */
fun reachLine(p: BroadcastAudiencePreview): String {
    val base = "${p.targeted} kinfolk match this audience (${p.withEmail} with an email address, " +
        "${p.withPhone} with a phone number, ${p.withApp} with the app)."
    if (p.withoutFirstName == 0) return base
    val who = if (p.withoutFirstName == 1) "1 has" else "${p.withoutFirstName} have"
    return "$base $who no first name on file and will read \"$KINFOLK_NAME_STAND_IN\" where you wrote {{firstName}}."
}

/** The pre-send count on the broadcast confirm. */
sealed interface BroadcastReachState {
    data object Loading : BroadcastReachState
    data class Ready(val preview: BroadcastAudiencePreview) : BroadcastReachState
    data class Failed(val message: String) : BroadcastReachState
}

/**
 * #1879: Send stays off while the count is out, and for an audience the count
 * says is nobody. A count that failed to load does not block: the owner may
 * still decide, and the server refuses an empty audience itself.
 */
fun broadcastSendBlocked(reach: BroadcastReachState): Boolean = when (reach) {
    BroadcastReachState.Loading -> true
    // #2594: also off while the broadcast would be held, since the press could only be refused.
    is BroadcastReachState.Ready -> reach.preview.targeted == 0 || broadcastHeldNote(reach.preview.held) != null
    is BroadcastReachState.Failed -> false
}

/** #1879: the line under the reach. It must not promise a send that cannot happen. Pure. */
fun broadcastConfirmNote(reach: BroadcastReachState): String {
    val held = (reach as? BroadcastReachState.Ready)?.preview?.held?.let(::broadcastHeldNote)
    return if (reach is BroadcastReachState.Ready && reach.preview.targeted == 0) {
        "Nobody matches this audience, so nothing can be sent. Cancel and choose a different audience."
    } else if (held != null) {
        held
    } else {
        "This goes out right now. A household that switched a channel off does not get it there; the result shows who was reached."
    }
}

/** #1878: said when the thread read failed, in place of a false "no messages". */
const val COMMS_THREAD_FAILED = "The message thread could not be read, so a newer message may be missing here."

/** Generated copy split into its own subject line (if any) and the body without it (#1610). */
data class SubjectSplit(val subject: String, val body: String)

private val SUBJECT_LINE = Regex("""^\s*(?:\*\*)?\s*subject\s*:\s*(.*?)\s*(?:\*\*)?\s*(?:\r?\n|$)""", RegexOption.IGNORE_CASE)

/**
 * #1610: cuts a leading `Subject: ...` line and the blank lines after it from
 * generated copy. Mirrors `splitSubjectLine` in the React admin's
 * api/communicateGenerate.ts and the generator itself. Pure.
 */
fun splitSubjectLine(text: String): SubjectSplit {
    val m = SUBJECT_LINE.find(text) ?: return SubjectSplit("", text)
    if (m.range.first != 0) return SubjectSplit("", text)
    val body = text.substring(m.range.last + 1).replace(Regex("""^\s*\n"""), "").trimStart()
    return SubjectSplit(m.groupValues[1].replace("**", "").trim(), body)
}
