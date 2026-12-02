package com.tribetails.auntieos.domain

/**
 * #2538 (lead decision a): admin screens find a visit's Kin by either of its
 * two ids.
 *
 * A Kin a household added itself has a card in MyTribe
 * (`families/{kinfolkId}/kin/{cardId}`) and an admin record (`kin/{id}`). The
 * record names its card in `familyKinPath`. Visits and KinTales should store
 * the record id (#2350); `backfill:visit-kin-ids` moves the ones stored under a
 * card id but lists and leaves some for good, and those showed their Kin
 * nowhere on the admin screens.
 *
 * Three rules keep a card id from ever showing the wrong Kin, the same on admin
 * web and the desktop console:
 *  - a record's own id always wins over a card id that happens to match it;
 *  - a card id resolves only when exactly one record names that card;
 *  - on one document, a card id whose record is already named there (directly
 *    or by another card id) does not resolve, so two ids never fold into one
 *    Kin (#2530). That Kin keeps the name stored on the visit, as before.
 */

/** The card id at the end of a record's `familyKinPath` (`families/{kf}/kin/{cardId}`), or "" when it has none. */
fun cardIdOf(familyKinPath: String?): String {
    val parts = familyKinPath.orEmpty().trim().split('/')
    if (parts.size != 4 || parts[0] != "families" || parts[2] != "kin") return ""
    return parts[3].trim()
}

/** Every record keyed by its own id, plus by its card id where no record has that id and no second record names the card. */
fun <T> kinByEitherId(records: List<T>, idOf: (T) -> String, pathOf: (T) -> String?): Map<String, T> {
    val out = LinkedHashMap<String, T>()
    records.forEach { r -> idOf(r).takeIf { it.isNotBlank() }?.let { out[it] = r } }
    val byCard = LinkedHashMap<String, T?>()
    records.forEach { r ->
        val card = cardIdOf(pathOf(r))
        if (card.isBlank() || card == idOf(r) || out.containsKey(card)) return@forEach
        // Two records naming one card: neither is sure, so neither is used.
        byCard[card] = if (byCard.containsKey(card)) null else r
    }
    byCard.forEach { (card, r) -> if (r != null) out[card] = r }
    return out
}

/**
 * The record behind each id one visit or KinTale stores, in order, or null
 * where there is none. A card id whose record the same document already names
 * is null: two ids are never folded into one Kin.
 */
fun <T> kinForDocument(ids: List<String>, lookup: Map<String, T>, idOf: (T) -> String): List<T?> {
    val claimed = ids.filter { id -> lookup[id]?.let { idOf(it) == id } == true }.toMutableSet()
    return ids.map { id ->
        val record = lookup[id] ?: return@map null
        val recordId = idOf(record)
        when {
            recordId == id -> record
            !claimed.add(recordId) -> null
            else -> record
        }
    }
}
