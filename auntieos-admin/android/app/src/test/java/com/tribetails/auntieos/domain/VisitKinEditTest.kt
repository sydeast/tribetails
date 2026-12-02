package com.tribetails.auntieos.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** #2351: the rows and starting choice of a saved visit's Kin picker. */
class VisitKinEditTest {

    private val roster = listOf(
        RosterKin("k1", "Biscuit", householdId = "flat1"),
        RosterKin("k2", "Gravy"),
        RosterKin("k3", null),
    )
    private val names = mapOf("gone" to "Old Boy")

    @Test
    fun `lists the Kin in care, then each Kin on the visit the roster does not list`() {
        val rows = visitKinRows(listOf("k1", "gone", "mystery"), roster) { names[it] }
        assertEquals(
            listOf("Biscuit", "Gravy", "Unnamed Kin", "Old Boy (no longer in care)", "Unnamed Kin (no longer in care)"),
            rows.map { it.label },
        )
        assertEquals(listOf("k1", "gone", "mystery"), savedVisitKinChoice(listOf("k1", "gone", "mystery"), roster, rows))
    }

    @Test
    fun `a Kin stored under its MyTribe card id is the Kin in care, not a second row`() {
        val rows = visitKinRows(listOf("flat1"), roster) { null }
        assertTrue(rows.all { it.inCare })
        assertEquals(listOf("k1"), savedVisitKinChoice(listOf("flat1"), roster, rows))
    }

    @Test
    fun `toggling keeps order and a change is a different set`() {
        assertEquals(listOf("k1", "k2"), toggleVisitKin(listOf("k1"), "k2"))
        assertEquals(listOf("k2"), toggleVisitKin(listOf("k1", "k2"), "k1"))
        assertFalse(visitKinChanged(listOf("k2", "k1"), listOf("k1", "k2")))
        assertTrue(visitKinChanged(listOf("k1"), listOf("k1", "k2")))
    }

    @Test
    fun `the roster decodes the MyTribe card id`() {
        val decoded = householdKinRosterOf(mapOf("kin" to listOf(mapOf("id" to "k1", "name" to "Biscuit", "householdId" to "flat1")), "chooseKin" to true))
        assertEquals(RosterKin("k1", "Biscuit", householdId = "flat1"), decoded?.kin?.single())
    }
}
