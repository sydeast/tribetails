package com.tribetails.auntieos.web.screens.directory

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2669: a household tag change leaves one Activity Log line naming the
 * household and what was added and removed, in the same words as admin web.
 */
class KinfolkTagActivityTest {

    @Test
    fun theLineNamesTheHouseholdNeverItsId() {
        assertEquals("Changed tags on Kinfolk Marla Whitfield", kinfolkTagWords("kf1", "Marla Whitfield"))
        assertEquals("Changed tags on a Kinfolk household", kinfolkTagWords("kf1", "kf1"))
        assertEquals("Changed tags on a Kinfolk household", kinfolkTagWords("kf1", "Unnamed Kinfolk"))
    }

    @Test
    fun theEntrySaysWhichTagsWereAddedAndRemoved() {
        val e = kinfolkTagActivityEntry("UPDATE_KINFOLK_TAGS", "kf1", "Marla Whitfield", listOf("VIP", "Slow pay"), listOf("VIP", "Gate code"))
        assertEquals("UPDATE_KINFOLK_TAGS", e.actionType)
        assertEquals("kinfolk", e.targetCollection)
        assertEquals("kf1", e.targetId)
        assertEquals(JsonArray(listOf(JsonPrimitive("Gate code"))), e.payload!!.jsonObject["addedTags"])
        assertEquals(JsonArray(listOf(JsonPrimitive("Slow pay"))), e.payload!!.jsonObject["removedTags"])
    }
}
