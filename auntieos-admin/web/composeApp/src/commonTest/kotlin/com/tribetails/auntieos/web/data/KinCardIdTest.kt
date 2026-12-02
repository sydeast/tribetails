package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.screens.kinAvatarsForSession
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * #2538: admin screens find a visit's Kin by its MyTribe card id too, but a card
 * id resolves only to the Kin whose household card owns it. Mirrors admin web
 * `lib/kinCardId.test.ts` and Android `domain/KinCardIdTest.kt`.
 */
class KinCardIdTest {
    private val juniper = Kin(_id = "rec1", name = "Juniper", familyKinPath = "families/kf1/kin/card1")
    private val biscuit = Kin(_id = "rec9", name = "Biscuit")
    private val confirmed = mapOf("card1" to "rec1")

    @Test
    fun readsTheCardIdOffAHouseholdCardPathOnly() {
        assertEquals("card1", cardIdOf("families/kf1/kin/card1"))
        assertEquals("", cardIdOf(""))
        assertEquals("", cardIdOf(null))
        assertEquals("", cardIdOf("families/kf1/bookings/b1"))
    }

    @Test
    fun findsAKinByItsRecordIdAndAConfirmedCardId() {
        val map = kinByEitherId(listOf(juniper, biscuit), confirmed)
        assertEquals(juniper, map["rec1"])
        assertEquals(juniper, map["card1"])
    }

    @Test
    fun aRecordIdWinsAndWithNoConfirmedLinkFamilyKinPathFindsNothing() {
        val a = Kin(_id = "rec1")
        val b = Kin(_id = "rec2")
        assertEquals(b, kinByEitherId(listOf(a, b), mapOf("rec2" to "rec1"))["rec2"])
        assertFalse(kinByEitherId(listOf(juniper), emptyMap()).containsKey("card1"))
        assertFalse(kinByEitherId(listOf(juniper), mapOf("card1" to "rec7")).containsKey("card1"))
    }

    @Test
    fun aStampedCardLinksToItsRecord() {
        val links = confirmedCardLinks(
            "kf1",
            listOf(HouseholdCard("card1", "rec1")),
            listOf(HouseholdRecord("rec1", "families/kf1/kin/card1")),
        )
        assertEquals(mapOf("card1" to "rec1"), links)
    }

    // The held case: a crossing pointed rec1 at the newer card and both cards
    // stamp rec1. Neither resolves, so a visit under the newer card id never
    // shows the older Kin's record.
    @Test
    fun aCrossedPairTwoCardsOnOneRecordResolvesNeitherCard() {
        val links = confirmedCardLinks(
            "kf1",
            listOf(HouseholdCard("older", "rec1"), HouseholdCard("newer", "rec1")),
            listOf(HouseholdRecord("rec1", "families/kf1/kin/newer")),
        )
        assertTrue(links.isEmpty())
        val older = Kin(_id = "rec1", name = "Juniper", familyKinPath = "families/kf1/kin/newer")
        assertNull(kinMapForDocument(listOf("newer"), listOf(older), links)["newer"])
    }

    @Test
    fun theStampDecidesOwnershipNotThePointer() {
        val links = confirmedCardLinks(
            "kf1",
            listOf(HouseholdCard("older", "rec1"), HouseholdCard("newer", "rec2")),
            listOf(HouseholdRecord("rec1", "families/kf1/kin/newer"), HouseholdRecord("rec2", "families/kf1/kin/newer")),
        )
        assertEquals(mapOf("older" to "rec1", "newer" to "rec2"), links)
        // The pointer decides only for a card with no stamp.
        assertEquals("rec1", confirmedCardLinks("kf1", listOf(HouseholdCard("c")), listOf(HouseholdRecord("rec1", "families/kf1/kin/c")))["c"])
        // A stamp naming a record that is gone links nothing.
        assertTrue(confirmedCardLinks("kf1", listOf(HouseholdCard("c", "gone")), listOf(HouseholdRecord("rec1", "families/kf1/kin/c"))).isEmpty())
        // A pointer into another household links nothing.
        assertTrue(confirmedCardLinks("kf1", listOf(HouseholdCard("c")), listOf(HouseholdRecord("rec1", "families/kf2/kin/c"))).isEmpty())
    }

    @Test
    fun aPointerClaimCountsTowardACrossingAndALiveCardOnAnInactiveRecordIsCrossed() {
        assertTrue(
            confirmedCardLinks(
                "kf1",
                listOf(HouseholdCard("a"), HouseholdCard("b", "rec1")),
                listOf(HouseholdRecord("rec1", "families/kf1/kin/a")),
            ).isEmpty(),
        )
        for (status in listOf("archived", "inactive", "noLongerWithUs")) {
            assertTrue(confirmedCardLinks("kf1", listOf(HouseholdCard("c", "rec1", "active")), listOf(HouseholdRecord("rec1", status = status))).isEmpty())
        }
        assertEquals(
            "rec1",
            confirmedCardLinks("kf1", listOf(HouseholdCard("c", "rec1", "noLongerWithUs")), listOf(HouseholdRecord("rec1", status = "noLongerWithUs")))["c"],
        )
    }

    @Test
    fun cardsAreReadOnlyForHouseholdsWhoseDocumentsStoreAnUnknownId() {
        val docs = listOf("kf2" to listOf("card9"), "kf1" to listOf("rec1"), "kf3" to listOf("rec1", "card3"), "kf2" to listOf("card8"), "" to listOf("x"))
        assertEquals(listOf("kf2", "kf3"), householdsWithUnknownIds(docs, setOf("rec1")))
    }

    @Test
    fun neverFoldsTwoIdsOnOneDocumentIntoOneKin() {
        val map = kinByEitherId(listOf(juniper, biscuit), confirmed)
        assertEquals(listOf(juniper, biscuit), kinForDocument(listOf("card1", "rec9"), map))
        assertEquals(listOf(juniper, null), kinForDocument(listOf("rec1", "card1"), map))
        assertEquals(listOf(null, juniper), kinForDocument(listOf("card1", "rec1"), map))
        assertEquals(listOf<Kin?>(null), kinForDocument(listOf("nope"), map))
        assertNull(kinMapForDocument(listOf("rec1", "card1"), listOf(juniper), confirmed)["card1"])
        assertEquals(juniper, kinMapForDocument(listOf("card1"), listOf(juniper), confirmed)["card1"])
        assertNull(kinMapForDocument(listOf("card1"), listOf(juniper), emptyMap())["card1"])
    }

    @Test
    fun auntieTimeAvatarsFindAKinStoredUnderItsCardIdOnlyWhenTheCardConfirmsIt() {
        val visit = KinCareSession(_id = "s1", kinIds = listOf("card1"))
        assertEquals(listOf("Juniper"), kinAvatarsForSession(visit, kinByEitherId(listOf(juniper), confirmed)).map { it.initials })
        assertTrue(kinAvatarsForSession(visit, kinByEitherId(listOf(juniper), emptyMap())).isEmpty())
    }
}
