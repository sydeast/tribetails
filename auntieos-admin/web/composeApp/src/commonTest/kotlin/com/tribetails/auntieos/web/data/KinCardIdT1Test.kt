package com.tribetails.auntieos.web.data

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #1842 #1896 (walk 2026-11-10, test household T1): a visit with four Kin, two
 * of them added by the household, so the visit and its KinTale store their card
 * ids (#2350). The desktop composer draws Moments, Kin mood and "Goes to" from
 * [kinRowsForDocument]; the KinTale view names its Kin through
 * [kinMapForDocument]. The links come from the real [confirmedCardLinks] over
 * the cards and records `mytribe/functions/src/lib/kinLink.ts` writes. Mirrors
 * admin web `src/testing/householdAddedKin.ts` and the Android
 * `HouseholdAddedKin` fixture. The desktop Kin page has no visits feed (#1914).
 */
class KinCardIdT1Test {
    private val t1 = "kf-t1"
    private fun path(card: String) = "families/$t1/kin/$card"

    private val cards = listOf(
        HouseholdCard("card-k1", legacyKinId = "rec-k1"),
        HouseholdCard("card-k2", legacyKinId = "rec-k2"),
    )
    private val records = listOf(
        HouseholdRecord("rec-k1", familyKinPath = path("card-k1")),
        HouseholdRecord("rec-k2", familyKinPath = path("card-k2")),
        HouseholdRecord("rec-k3"),
        HouseholdRecord("rec-k4"),
    )
    private val kin = listOf(
        Kin(_id = "rec-k1", kinfolkId = t1, name = "Juniper", familyKinPath = path("card-k1")),
        Kin(_id = "rec-k2", kinfolkId = t1, name = "Biscuit", familyKinPath = path("card-k2")),
        Kin(_id = "rec-k3", kinfolkId = t1, name = "Pepper"),
        Kin(_id = "rec-k4", kinfolkId = t1, name = "Mochi"),
    )
    private val visitKinIds = listOf("card-k1", "card-k2", "rec-k3", "rec-k4")

    @Test
    fun theComposerDrawsAllFourKinTwoUnderTheirCardIds() {
        val rows = kinRowsForDocument(visitKinIds, kin, confirmedCardLinks(t1, cards, records))
        assertEquals(listOf("Juniper", "Biscuit", "Pepper", "Mochi"), rows.map { it.name })
        assertEquals(visitKinIds, rows.map { it._id })
    }

    @Test
    fun theKinTaleViewNamesEachIdTheDraftStores() {
        val byId = kinMapForDocument(visitKinIds, kin, confirmedCardLinks(t1, cards, records))
        assertEquals(listOf("Juniper", "Biscuit", "Pepper", "Mochi"), visitKinIds.map { byId[it]?.name })
    }

    @Test
    fun withoutAConfirmedLinkTheWalksSymptomShows() {
        val rows = kinRowsForDocument(visitKinIds, kin, emptyMap())
        assertEquals(listOf("Pepper", "Mochi"), rows.map { it.name })
        val byId = kinMapForDocument(visitKinIds, kin, emptyMap())
        assertEquals(listOf(null, null, "Pepper", "Mochi"), visitKinIds.map { byId[it]?.name })
    }
}
