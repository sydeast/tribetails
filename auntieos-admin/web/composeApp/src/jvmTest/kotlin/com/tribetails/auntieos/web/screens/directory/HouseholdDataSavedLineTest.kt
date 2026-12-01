package com.tribetails.auntieos.web.screens.directory

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** #1959 on the console: a Household data save leaves one Activity Log line naming the household. */
class HouseholdDataSavedLineTest {

    @Test
    fun theWordsNameTheHousehold() {
        assertEquals("Saved household details for Kinfolk Dana Mercer", householdDataSavedWords("kf1", " Dana Mercer "))
    }

    @Test
    fun theWordsNeverCarryAnIdOrTheStandIn() {
        assertEquals("Saved household details", householdDataSavedWords("kf1", "kf1"))
        assertEquals("Saved household details", householdDataSavedWords("kf1", "Kinfolk"))
        assertEquals("Saved household details", householdDataSavedWords("kf1", " "))
        assertFalse(householdDataSavedWords("kf1", "Dana Mercer").contains("kf1"))
    }
}
