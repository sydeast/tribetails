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
fun <T> kinByEitherId(records: List<T>, idOf: (T) -> String, cardLinks: Map<String, String>): Map<String, T> {
    val out = LinkedHashMap<String, T>()
    records.forEach { r -> idOf(r).takeIf { it.isNotBlank() }?.let { out[it] = r } }
    val byId = HashMap(out)
    // #2538: only links the household's own cards confirm ([confirmedCardLinks]).
    // A record's familyKinPath alone is never used: a crossing points it at the
    // newer Kin's card. With no links, no card id resolves.
    cardLinks.forEach { (card, recordId) ->
        if (byId.containsKey(card)) return@forEach
        byId[recordId]?.let { out[card] = it }
    }
    return out
}

/** A household card (`families/{kinfolkId}/kin/{id}`) as the link check reads it. */
data class HouseholdCard(val id: String, val legacyKinId: String = "", val status: String = "")

/** An admin record (`kin/{id}`) of the same household, as the link check reads it. */
data class HouseholdRecord(val id: String, val familyKinPath: String = "", val status: String = "")

/** Mirrors functions `lib/kinStatus.ts` INACTIVE_KIN_STATUSES. */
private val INACTIVE_KIN_STATUSES = setOf("inactive", "archived", "noLongerWithUs")

/**
 * #2538: each household card id that safely names one admin record, mapped to
 * that record's id. PURE. [records] must be the household's whole record set
 * (`kin` where `kinfolkId` is this household), archived ones included.
 *
 * Mirrors the server's `linkedRecordOf` + `crossedCardIds` (functions
 * `lib/kinRoster.ts`, #2829): a card links to the record its `legacyKinId`
 * stamps when that record exists, else to the record whose `familyKinPath`
 * names it, else to a record under its own id. Every card that shares its
 * record with another card, and every live card on an inactive record, is
 * crossed and left out. Stricter than the server: a stamped card is never
 * resolved by the pointer. Mirrors web `lib/kinCardId.ts#confirmedCardLinks`.
 */
fun confirmedCardLinks(kinfolkId: String, cards: List<HouseholdCard>, records: List<HouseholdRecord>): Map<String, String> {
    val recordIds = records.map { it.id }.toSet()
    val statusOf = records.associate { it.id to it.status }
    fun linkOf(card: HouseholdCard): String? {
        val stamped = card.legacyKinId.trim()
        if (stamped.isNotEmpty() && stamped in recordIds) return stamped
        records.firstOrNull { it.familyKinPath.trim() == "families/$kinfolkId/kin/${card.id}" }?.let { return it.id }
        return if (card.id in recordIds) card.id else null
    }
    val links = LinkedHashMap<String, String>()
    val claimants = HashMap<String, MutableList<String>>()
    val crossed = HashSet<String>()
    cards.forEach { card ->
        val linked = linkOf(card) ?: return@forEach
        links[card.id] = linked
        claimants.getOrPut(linked) { mutableListOf() }.add(card.id)
        if (card.status !in INACTIVE_KIN_STATUSES && statusOf[linked] in INACTIVE_KIN_STATUSES) crossed.add(card.id)
    }
    claimants.values.filter { it.size > 1 }.forEach { crossed.addAll(it) }
    val out = LinkedHashMap<String, String>()
    cards.forEach { card ->
        val linked = links[card.id] ?: return@forEach
        if (linked == card.id || card.id in crossed) return@forEach
        val stamped = card.legacyKinId.trim()
        if (stamped.isNotEmpty() && stamped != linked) return@forEach
        out[card.id] = linked
    }
    return out
}

/**
 * The households whose documents store an id no record has, the only ones whose
 * cards need reading. Sorted and de-duplicated. Mirrors web householdsWithUnknownIds.
 */
fun householdsWithUnknownIds(docs: List<Pair<String, List<String>>>, recordIds: Set<String>): List<String> =
    docs.filter { (kf, ids) -> kf.isNotBlank() && ids.any { it.isNotBlank() && it !in recordIds } }
        .map { it.first }.distinct().sorted()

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
