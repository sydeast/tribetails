package com.tribetails.auntieos.web.data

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
 * web and Android:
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

/** Every Kin keyed by its own id, plus by its card id where no Kin has that id and no second Kin names the card. */
fun kinByEitherId(records: List<Kin>): Map<String, Kin> {
    val out = LinkedHashMap<String, Kin>()
    records.forEach { r -> if (r._id.isNotBlank()) out[r._id] = r }
    val byCard = LinkedHashMap<String, Kin?>()
    records.forEach { r ->
        val card = cardIdOf(r.familyKinPath)
        if (card.isBlank() || card == r._id || out.containsKey(card)) return@forEach
        // Two records naming one card: neither is sure, so neither is used.
        byCard[card] = if (byCard.containsKey(card)) null else r
    }
    byCard.forEach { (card, r) -> if (r != null) out[card] = r }
    return out
}

/**
 * The Kin behind each id one visit or KinTale stores, in order, or null where
 * there is none. A card id whose Kin the same document already names is null:
 * two ids are never folded into one Kin.
 */
fun kinForDocument(ids: List<String>, lookup: Map<String, Kin>): List<Kin?> {
    val claimed = ids.filter { id -> lookup[id]?._id == id }.toMutableSet()
    return ids.map { id ->
        val record = lookup[id] ?: return@map null
        when {
            record._id == id -> record
            !claimed.add(record._id) -> null
            else -> record
        }
    }
}

/**
 * The Kin map one document's screen reads: every Kin by its own id, plus each
 * id the document stores that [kinForDocument] finds by a card id.
 */
fun kinMapForDocument(ids: List<String>, records: List<Kin>): Map<String, Kin> {
    val lookup = kinByEitherId(records)
    val out = LinkedHashMap<String, Kin>()
    records.forEach { r -> if (r._id.isNotBlank()) out[r._id] = r }
    ids.zip(kinForDocument(ids, lookup)).forEach { (id, k) -> if (k != null && !out.containsKey(id)) out[id] = k }
    return out
}
