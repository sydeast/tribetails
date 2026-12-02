package com.tribetails.auntieos.ui.home

import com.tribetails.auntieos.TestFixtures
import com.tribetails.auntieos.data.model.ExpirationItem
import com.tribetails.auntieos.data.model.Kinfolk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** #2285: the pure parts of the Supplies and Expiration cards' add/edit forms. */
class HomeCardEditInsightsTest {

    @Test
    fun `a count is a whole number from 0 up`() {
        assertEquals(0, supplyCountOrNull("0"))
        assertEquals(12, supplyCountOrNull(" 12 "))
        assertNull(supplyCountOrNull(""))
        assertNull(supplyCountOrNull("-1"))
        assertNull(supplyCountOrNull("2.5"))
        assertNull(supplyCountOrNull("1000001"))
    }

    @Test
    fun `show all keeps lapsed and far-off rows, date ascending, unparseable last`() {
        val rows = allExpirations(
            listOf(
                ExpirationItem("far", "Far", "2027-09-30", "", "card"),
                ExpirationItem("vague", "Vague", "Net 30", "", "other"),
                ExpirationItem("past", "Past", "2026-07-10", "", "license"),
            ),
            "2026-07-20",
        )
        assertEquals(listOf("past", "far", "vague"), rows.map { it.id })
        assertEquals(-10, rows[0].daysUntil)
        assertEquals(Int.MIN_VALUE, rows[2].daysUntil)
    }

    @Test
    fun `the countdown rows carry the stored id so Edit can open them`() {
        val rows = upcomingExpirations(listOf(ExpirationItem("e7", "Soon", "2026-07-25", "", "gateCode")), "2026-07-20")
        assertEquals("e7", rows.single().id)
    }

    @Test
    fun `household choices name each household, hide archived ones, and keep the row's own`() {
        val archived = Kinfolk(id = "kf3", firstName = "Old", lastName = "Gone", status = "archived")
        val adams = Kinfolk(id = "kf2", firstName = "Cy", lastName = "Adams", status = "active")
        val list = Result.success(listOf(TestFixtures.kinfolk1, archived, adams))

        assertEquals(
            listOf("No household", "Cy Adams", "Rosa Parks"),
            householdChoices(list, "").map { it.label },
        )
        assertEquals(
            listOf("No household", "Cy Adams", "Old Gone", "Rosa Parks"),
            householdChoices(list, "kf3").map { it.label },
        )
        assertEquals("A household no longer listed", householdChoices(list, "kf-gone")[1].label)
    }

    @Test
    fun `while the list loads or fails, the row's own household stays chosen`() {
        assertEquals("kf1", householdChoices(null, "kf1")[1].id)
        assertEquals("Current household", householdChoices(Result.failure(RuntimeException("x")), "kf1")[1].label)
        assertEquals(1, householdChoices(null, "").size)
    }
}
