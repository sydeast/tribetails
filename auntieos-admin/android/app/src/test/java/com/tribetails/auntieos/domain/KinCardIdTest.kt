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
    private fun lookup(vararg kin: Kin) = kinByEitherId(kin.toList(), { it.id }, { it.familyKinPath })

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
    fun `a record id wins over a card id, and a card two records name finds neither`() {
        val a = Kin(id = "rec1", familyKinPath = "families/kf1/kin/rec2")
        val b = Kin(id = "rec2")
        assertEquals(b, lookup(a, b)["rec2"])
        val c = Kin(id = "rec3", familyKinPath = "families/kf1/kin/card9")
        val d = Kin(id = "rec4", familyKinPath = "families/kf1/kin/card9")
        assertFalse(lookup(c, d).containsKey("card9"))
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
