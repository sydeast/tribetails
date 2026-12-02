package com.tribetails.auntieos.ui.inbox

/**
 * #2008: the Inbox search, over the Messages threads and the Channels rows the
 * screen already holds. The admin web (`src/lib/inboxSearch.ts`) and the
 * desktop console (`screens/inbox/InboxSearch.kt`) match by the same rules.
 *
 * Text matches ignore case. A query that is a phone number ("555-0148",
 * "(512) 555 0148") matches on its digits, so the operator can type a number
 * the way the row prints it while the record stores `+15125550148`.
 */

private val PHONE_QUERY = Regex("^[\\d\\s().+-]+$")

/** Digits of a query that reads as a phone number, or null when it does not. */
private fun phoneDigits(query: String): String? {
    if (!PHONE_QUERY.matches(query)) return null
    val digits = query.filter { it.isDigit() }
    return if (digits.length >= 3) digits else null
}

internal fun inboxSearchMatches(query: String, fields: List<String>): Boolean {
    val q = query.trim()
    if (q.isEmpty()) return true
    if (fields.any { it.contains(q, ignoreCase = true) }) return true
    val digits = phoneDigits(q) ?: return false
    return fields.any { f -> f.filter { it.isDigit() }.contains(digits) }
}

/** A Messages thread: the household and the last message's text. */
internal fun ConversationSummary.matchesInboxSearch(query: String): Boolean =
    inboxSearchMatches(query, listOf(kinfolkName, lastMessagePreview))

/** A Channels row: the household, the number or address, and the message text. */
internal fun InboxEntry.matchesInboxSearch(query: String): Boolean =
    inboxSearchMatches(query, listOf(kinfolkName, counterpart, preview))

/**
 * What an emptied list says, in the Directory's form ('No matches for "x".').
 * A channel chip other than All is named, because the search alone did not
 * empty the list.
 */
internal fun inboxNoMatchSentence(query: String, filterLabel: String?): String {
    val q = query.trim()
    return if (filterLabel == null) "No matches for \"$q\"." else "No matches for \"$q\" in $filterLabel."
}
