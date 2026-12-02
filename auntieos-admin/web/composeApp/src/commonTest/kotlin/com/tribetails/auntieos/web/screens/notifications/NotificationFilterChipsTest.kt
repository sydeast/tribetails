package com.tribetails.auntieos.web.screens.notifications
import kotlin.test.Test
import kotlin.test.assertEquals
/** #2070: the active category keeps its chip after its last row goes. */
class NotificationFilterChipsTest {
    @Test
    fun theActiveCategoryKeepsItsChipWhenNoRowIsLeft() {
        assertEquals(listOf("payments", "schedule"), filterChipCategories(listOf("payments"), "schedule"))
    }
    @Test
    fun nothingIsAddedForAllUnreadDecisionOrAPresentCategory() {
        val present = listOf("payments", "", "payments")
        assertEquals(listOf("payments", "uncategorized"), filterChipCategories(present, null))
        assertEquals(listOf("payments", "uncategorized"), filterChipCategories(present, NOTIF_UNREAD_FILTER))
        assertEquals(listOf("payments", "uncategorized"), filterChipCategories(present, NOTIF_DECISION_FILTER))
        assertEquals(listOf("payments", "uncategorized"), filterChipCategories(present, "payments"))
    }
}
