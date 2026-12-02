package com.tribetails.auntieos.web.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** #2351: the rows and starting choice of a saved visit's Kin picker. */
class VisitKinEditTest {

    private val roster = listOf(
        RosterKin("k1", "Biscuit", householdId = "flat1"),
        RosterKin("k2", "Gravy"),
        RosterKin("k3", null),
    )
    private val names = mapOf("gone" to "Old Boy")

    @Test
    fun listsTheKinInCareThenEachKinOnTheVisitTheRosterDoesNotList() {
        val rows = visitKinRows(listOf("k1", "gone", "mystery"), roster) { names[it] }
        assertEquals(
            listOf("Biscuit", "Gravy", "Unnamed Kin", "Old Boy (no longer in care)", "Unnamed Kin (no longer in care)"),
            rows.map { it.label },
        )
        assertEquals(listOf("k1", "gone", "mystery"), savedVisitKinChoice(listOf("k1", "gone", "mystery"), roster, rows))
    }

    @Test
    fun aKinStoredUnderItsMyTribeCardIdIsTheKinInCareNotASecondRow() {
        val rows = visitKinRows(listOf("flat1"), roster) { null }
        assertTrue(rows.all { it.inCare })
        assertEquals(listOf("k1"), savedVisitKinChoice(listOf("flat1"), roster, rows))
    }

    @Test
    fun theRecordNamesAnIdOnlyWhenItHoldsOneNamePerId() {
        assertEquals("Old Boy", storedKinName("gone", listOf("k1", "gone"), listOf("Biscuit", "Old Boy")))
        assertNull(storedKinName("gone", listOf("k1", "gone"), listOf("Old Boy")))
        assertNull(storedKinName("nope", listOf("k1"), listOf("Biscuit")))
    }

    @Test
    fun togglingKeepsOrderAndAChangeIsADifferentSet() {
        assertEquals(listOf("k1", "k2"), toggleVisitKin(listOf("k1"), "k2"))
        assertEquals(listOf("k2"), toggleVisitKin(listOf("k1", "k2"), "k1"))
        assertFalse(visitKinChanged(listOf("k2", "k1"), listOf("k1", "k2")))
        assertTrue(visitKinChanged(listOf("k1"), listOf("k1", "k2")))
    }

    @Test
    fun theRosterDecodesTheMyTribeCardId() {
        val decoded = householdKinRosterOf("""{"kin":[{"id":"k1","name":"Biscuit","householdId":"flat1"}],"chooseKin":true}""")
        assertEquals(RosterKin("k1", "Biscuit", householdId = "flat1"), decoded?.kin?.single())
    }
}
