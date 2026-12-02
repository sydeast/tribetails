package com.tribetails.auntieos.ui.inbox

// ─────────────────────────────────────────────────────────────────────────────
// Inbox conversations (Stage 2 step 7 / Message Auntie 16.4): pure models +
// decode (from Firebase callable Map payloads) + validation. Android parity with
// web (web/.../screens/inbox/Conversations.kt). Unit-tested at unit-test scope.
// ─────────────────────────────────────────────────────────────────────────────

/** A conversation thread summary (one per kinfolk household). */
data class ConversationSummary(
    val kinfolkId: String,
    val kinfolkName: String,
    val lastMessagePreview: String,
    val lastMessageAtMs: Long,
    val lastSenderRole: String,
    val unreadForAdmin: Boolean,
    val messageCount: Int,
)

/** A single message in a thread. */
data class ThreadMessage(
    val id: String,
    val senderRole: String, // "kinfolk" | "auntie"
    val senderUid: String,
    val body: String,
    val createdAtMs: Long,
) {
    val isFromAuntie: Boolean get() = senderRole == "auntie"
}

/** The name a conversation shows for a household with no name on file (#2626). */
internal const val UNNAMED_KINFOLK = "Unnamed Kinfolk"

/** Decodes the listConversations payload. Pure; unit-tested. */
@Suppress("UNCHECKED_CAST")
internal fun decodeConversations(raw: Map<String, Any?>?): List<ConversationSummary> {
    val arr = raw?.get("conversations") as? List<*> ?: return emptyList()
    return arr.mapNotNull { el ->
        val c = el as? Map<String, Any?> ?: return@mapNotNull null
        val id = c["kinfolkId"] as? String ?: return@mapNotNull null
        ConversationSummary(
            kinfolkId = id,
            // #2626: a household with no name reads "Unnamed Kinfolk", never its record id.
            kinfolkName = (c["kinfolkName"] as? String)?.trim().orEmpty().ifBlank { UNNAMED_KINFOLK },
            lastMessagePreview = (c["lastMessagePreview"] as? String).orEmpty(),
            lastMessageAtMs = (c["lastMessageAtMs"] as? Number)?.toLong() ?: 0L,
            lastSenderRole = (c["lastSenderRole"] as? String).orEmpty(),
            unreadForAdmin = c["unreadForAdmin"] == true,
            messageCount = (c["messageCount"] as? Number)?.toInt() ?: 0,
        )
    }
}

/** Decodes a thread payload into messages. Pure; unit-tested. */
@Suppress("UNCHECKED_CAST")
internal fun decodeThread(raw: Map<String, Any?>?): List<ThreadMessage> {
    val arr = raw?.get("messages") as? List<*> ?: return emptyList()
    return arr.mapNotNull { el ->
        val m = el as? Map<String, Any?> ?: return@mapNotNull null
        val id = m["id"] as? String ?: return@mapNotNull null
        ThreadMessage(
            id = id,
            senderRole = (m["senderRole"] as? String) ?: "kinfolk",
            senderUid = (m["senderUid"] as? String).orEmpty(),
            body = (m["body"] as? String).orEmpty(),
            createdAtMs = (m["createdAtMs"] as? Number)?.toLong() ?: 0L,
        )
    }
}

/** Decodes a reply's messageId. Pure. */
internal fun decodeReplyMessageId(raw: Map<String, Any?>?): String = (raw?.get("messageId") as? String).orEmpty()

/** Reply readiness: a non-blank body within the server max. Returns reason or null. */
fun replyBlocker(body: String): String? {
    if (body.trim().isEmpty()) return "Write a reply first."
    if (body.length > 5000) return "Message is too long (5000 character max)."
    return null
}

/** Count of threads with an unread kinfolk message. Pure. */
fun unreadConversationCount(list: List<ConversationSummary>): Int = list.count { it.unreadForAdmin }

// ─────────────────────────────────────────────────────────────────────────────
// Waiting/answered grouping. Android parity with `groupThreadsByWaiting` in
// the React admin's src/lib/inboxFormat.ts, including the rule that BOTH
// sections always come back: a missing "Waiting on a reply" header looks the
// same as a list that has not loaded, while an empty one answers the
// operator's actual question ("is anyone waiting on me") outright.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * [FLAT] is not a third section. It is the SINGLE pseudo-section the flat
 * arrangement returns so both arms of the A/B flag hand the screen the same
 * type, and it carries an empty label because that arrangement draws no header
 * at all. `MessagesSection` renders a header for every key except this one.
 */
enum class ThreadSectionKey { WAITING, ANSWERED, FLAT }

data class ThreadSection(
    val key: ThreadSectionKey,
    val label: String,
    val threads: List<ConversationSummary>,
)

/**
 * True when the household spoke last and Auntie has not written back.
 *
 * Positive match on [ConversationSummary.lastSenderRole], never "not auntie".
 * A summary written before that field existed cannot say who spoke last, so it
 * falls back to the stored unread flag, the only signal it has. Mirrors
 * `threadAwaitsReply` in the React admin's src/lib/inboxFormat.ts.
 */
fun threadAwaitsReply(t: ConversationSummary): Boolean = when (t.lastSenderRole.trim().lowercase()) {
    "kinfolk" -> true
    "auntie" -> false
    else -> t.unreadForAdmin
}
/**
 * Splits threads into waiting-first, answered-second. Pure, and deliberately
 * order-preserving within a section: the server already returns the list newest
 * first, and re-sorting here would put this function in disagreement with it.
 *
 * WAITING MEANS THE LAST MESSAGE CAME FROM THE HOUSEHOLD ([threadAwaitsReply]),
 * not that the thread is unread. Opening a thread clears the unread flag
 * server-side, and splitting on that flag moved a message that still needed an
 * answer into "Answered" the moment it was read (#1572). The unread dot and the
 * "Mark all read" count keep asking the read question; this asks who spoke last.
 */
fun groupThreadsByWaiting(list: List<ConversationSummary>): List<ThreadSection> {
    val (waiting, answered) = list.partition { threadAwaitsReply(it) }
    return listOf(
        ThreadSection(ThreadSectionKey.WAITING, "Waiting on a reply", waiting),
        ThreadSection(ThreadSectionKey.ANSWERED, "Answered", answered),
    )
}
/**
 * The thread list's shape under whichever arrangement the operator's
 * `auntieos.inbox.waitingSections` flag has selected.
 *
 * ON: the waiting/answered sections above, the arrangement PR #301 shipped.
 * OFF: one headerless run of threads in the server's own newest-first order,
 * which is exactly what android's Inbox showed before #301. Android never
 * grouped this list by calendar day (the React admin did, and its OFF arm keeps
 * its day headers), so this arm restores what android actually had rather than
 * importing the other client's layout.
 *
 * Pure, and the only place the flag changes the list's shape, so both arms are
 * decided in one testable function instead of inside a Composable.
 */
fun arrangeThreads(
    list: List<ConversationSummary>,
    waitingSections: Boolean,
): List<ThreadSection> =
    if (waitingSections) groupThreadsByWaiting(list)
    else listOf(ThreadSection(ThreadSectionKey.FLAT, "", list))

/**
 * The number of threads `markAllThreadsRead` actually cleared, or null when the
 * response carries no count.
 *
 * Null rather than 0: a missing field means the response is not what this
 * client expects, and "0 threads marked read" would report a successful no-op
 * for a write that may well have cleared the whole inbox.
 */
internal fun decodeClearedCount(raw: Map<String, Any?>?): Int? =
    (raw?.get("cleared") as? Number)?.toInt()
