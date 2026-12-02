package com.tribetails.auntieos

import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.domain.HouseholdCard
import com.tribetails.auntieos.domain.HouseholdRecord
import com.tribetails.auntieos.domain.confirmedCardLinks

/**
 * #1842 #1896 #1914 (#2350): test household T1 as the Nov 10 walk found it.
 * Four Kin on one visit. Kin 1 and Kin 2 were added by the household in
 * MyTribe, so the visit stores their household card ids. Kin 3 and Kin 4 were
 * made by the office, so the visit stores their admin record ids.
 *
 * The links are the ones `mytribe/functions/src/lib/kinLink.ts` writes for a
 * household-added Kin: the card carries `legacyKinId` (its record) and the
 * record carries `familyKinPath` (its card). Mirrors the admin web fixture
 * `src/testing/householdAddedKin.ts`.
 */
object HouseholdAddedKin {
    const val T1 = "kf-t1"

    private fun path(card: String) = "families/$T1/kin/$card"

    val cards = listOf(
        HouseholdCard("card-k1", legacyKinId = "rec-k1"),
        HouseholdCard("card-k2", legacyKinId = "rec-k2"),
    )

    val records = listOf(
        HouseholdRecord("rec-k1", familyKinPath = path("card-k1")),
        HouseholdRecord("rec-k2", familyKinPath = path("card-k2")),
        HouseholdRecord("rec-k3"),
        HouseholdRecord("rec-k4"),
    )

    /** The household's Kin as `getKin(T1)` reads them: by record id. */
    val kin = listOf(
        Kin(id = "rec-k1", kinfolkId = T1, name = "Juniper", species = "Dog"),
        Kin(id = "rec-k2", kinfolkId = T1, name = "Biscuit", species = "Cat"),
        Kin(id = "rec-k3", kinfolkId = T1, name = "Pepper", species = "Dog"),
        Kin(id = "rec-k4", kinfolkId = T1, name = "Mochi", species = "Cat"),
    )

    /** The ids the visit (and its KinTale) stores, in the order it stores them. */
    val visitKinIds = listOf("card-k1", "card-k2", "rec-k3", "rec-k4")

    /** The links the real check confirms for T1: card-k1 to rec-k1, card-k2 to rec-k2. */
    fun cardLinks(): Map<String, String> = confirmedCardLinks(T1, cards, records)
}
