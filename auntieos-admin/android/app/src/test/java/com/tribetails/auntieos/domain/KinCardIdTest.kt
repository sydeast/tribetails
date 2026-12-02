package com.tribetails.auntieos.domain

import com.tribetails.auntieos.data.model.Kin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** #2538: admin screens find a visit's Kin by its MyTribe card id too, and never show the wrong Kin. */
class KinCardIdTest {
    private val juniper = Kin(id = "rec1", name = "Juniper", familyKinPath = "families/kf1/kin/card1")
    private val other = Kin(id = "rec9", name = "Biscuit")
    private val confirmed = mapOf("card1" to "rec1")
    private fun lookup(vararg kin: Kin, links: Map<String, String> = confirmed) = kinByEitherId(kin.toList(), { it.id }, links)

    @Test
    fun `reads the card id off a household card path, nothing off a malformed one`() {
        assertEquals("card1", cardIdOf("families/kf1/kin/card1"))
        assertEquals("", cardIdOf(""))
        assertEquals("", cardIdOf(null))
        assertEquals("", cardIdOf("families/kf1/bookings/b1"))
    }

    @Test
    fun `finds a Kin by its record id and by its card id`() {
        val map = lookup(juniper, other)
        assertEquals(juniper, map["rec1"])
        assertEquals(juniper, map["card1"])
    }

    @Test
    fun `a record id wins over a card id, and with no confirmed link familyKinPath finds nothing`() {
        val a = Kin(id = "rec1")
        val b = Kin(id = "rec2")
        assertEquals(b, lookup(a, b, links = mapOf("rec2" to "rec1"))["rec2"])
        assertFalse(lookup(juniper, links = emptyMap()).containsKey("card1"))
        assertFalse(lookup(juniper, links = mapOf("card1" to "rec7")).containsKey("card1"))
    }

    // The held case: a crossing pointed rec1 at the newer card and both cards
    // stamp rec1. Neither resolves, so a visit under the newer card id never
    // shows the older Kin's record.
    @Test
    fun `a crossed pair (two cards on one record) resolves neither card`() {
        val links = confirmedCardLinks(
            "kf1",
            listOf(HouseholdCard("older", "rec1"), HouseholdCard("newer", "rec1")),
            listOf(HouseholdRecord("rec1", "families/kf1/kin/newer")),
        )
        assertTrue(links.isEmpty())
    }

    @Test
    fun `the stamp decides ownership, not the pointer`() {
        val links = confirmedCardLinks(
            "kf1",
            listOf(HouseholdCard("older", "rec1"), HouseholdCard("newer", "rec2")),
            listOf(HouseholdRecord("rec1", "families/kf1/kin/newer"), HouseholdRecord("rec2", "families/kf1/kin/newer")),
        )
        assertEquals(mapOf("older" to "rec1", "newer" to "rec2"), links)
        assertEquals("rec1", confirmedCardLinks("kf1", listOf(HouseholdCard("c")), listOf(HouseholdRecord("rec1", "families/kf1/kin/c")))["c"])
        assertTrue(confirmedCardLinks("kf1", listOf(HouseholdCard("c", "gone")), listOf(HouseholdRecord("rec1", "families/kf1/kin/c"))).isEmpty())
    }

    @Test
    fun `a pointer claim counts toward a crossing, and a live card on an inactive record is crossed`() {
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
    fun `cards are read only for households whose documents store an unknown id`() {
        val docs = listOf("kf2" to listOf("card9"), "kf1" to listOf("rec1"), "kf3" to listOf("rec1", "card3"), "" to listOf("x"))
        assertEquals(listOf("kf2", "kf3"), householdsWithUnknownIds(docs, setOf("rec1")))
    }

    @Test
    fun `a visit stored under the card id finds its Kin, and two ids never fold into one`() {
        val map = lookup(juniper, other)
        assertEquals(listOf(juniper, other), kinForDocument(listOf("card1", "rec9"), map) { it.id })
        assertEquals(listOf(juniper, null), kinForDocument(listOf("rec1", "card1"), map) { it.id })
        assertEquals(listOf(null, juniper), kinForDocument(listOf("card1", "rec1"), map) { it.id })
        assertEquals(listOf<Kin?>(null), kinForDocument(listOf("nope"), map) { it.id })
    }

    @Test
    fun `a Kin's page lists rows stored under its card id`() {
        assertTrue(coversKin(listOf("card1"), "rec1", "card1"))
        assertFalse(coversKin(listOf("card2"), "rec1", "card1"))
        assertFalse(coversKin(listOf("card1"), "rec1"))
    }
}
