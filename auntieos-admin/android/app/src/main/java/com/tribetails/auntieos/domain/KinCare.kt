package com.tribetails.auntieos.domain
import com.tribetails.auntieos.data.model.Kin
/**
 * Whether a pet counts as "in care": anything not marked inactive or archived.
 * A blank status counts, since no writer sets the field on every `kin` doc.
 *
 * ONE RULE FOR TWO SURFACES (#1601). Home's "Kin in care" card counts with it
 * and the Directory's Kin tab "In care" filter lists with it, so the card's
 * number is the length of the list it opens. It used to count every kin
 * record, which put an inactive pet in the total.
 */
fun isKinInCare(status: String): Boolean {
    val s = status.trim().lowercase()
    return s != "inactive" && s != "archived"
}
fun kinInCareCount(kin: List<Kin>): Int = kin.count { isKinInCare(it.status) }

/** #2903: the chip beside a Kin that is not in care ("Inactive", "Archived"), or null when it is. */
fun kinCareStatusLabel(status: String): String? = when (status.trim().lowercase()) {
    "inactive" -> "Inactive"
    "archived" -> "Archived"
    else -> null
}

/**
 * #2903: the count beside "Kin" on a household profile. With every Kin in care
 * it is the plain count; otherwise it says how many are active, because the
 * list under it holds the others too.
 */
fun kinCountLabel(kin: List<Kin>): String {
    val active = kinInCareCount(kin)
    if (active == kin.size) return "${kin.size} Kin"
    val archived = kin.count { kinCareStatusLabel(it.status) == "Archived" }
    val inactive = kin.size - active - archived
    return listOfNotNull(
        "$active active",
        "$inactive inactive".takeIf { inactive > 0 },
        "$archived archived".takeIf { archived > 0 },
    ).joinToString(", ")
}
