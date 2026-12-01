package com.tribetails.auntieos.web.screens.directory

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** #2018 on the console: adding a Kin, saving an edit and changing its tags each leave one line. */
class KinActivityLineTest {

    private fun words(vararg w: String) = JsonArray(w.map { JsonPrimitive(it) })

    @Test
    fun theWordsNameTheKinAndNeverItsId() {
        assertEquals("Added Kin Biscuit", kinActivityWords("CREATE_KIN", "k1", " Biscuit "))
        assertEquals("Updated Kin Biscuit", kinActivityWords("UPDATE_KIN", "k1", "Biscuit"))
        assertEquals("Changed tags on Kin Biscuit", kinActivityWords("UPDATE_KIN_TAGS", "k1", "Biscuit"))
        assertEquals("Updated a Kin", kinActivityWords("UPDATE_KIN", "k1", "k1"))
        assertEquals("Added a Kin", kinActivityWords("CREATE_KIN", "k1", " "))
        assertFalse(kinActivityWords("UPDATE_KIN", "k1", "Biscuit").contains("k1"))
    }

    @Test
    fun anAddedKinNamesItsHousehold() {
        val e = kinActivityEntry("CREATE_KIN", "k1", "Biscuit", "kf1")
        assertEquals("CREATE_KIN", e.actionType)
        assertEquals("k1", e.targetId)
        assertEquals("kin", e.targetCollection)
        assertEquals("kf1", e.familyId)
        assertEquals(JsonObject(mapOf("kinId" to JsonPrimitive("k1"), "kinfolkId" to JsonPrimitive("kf1"))), e.payload)
    }

    @Test
    fun anEditCarriesTheChangedFieldNames() {
        val e = kinActivityEntry("UPDATE_KIN", "k1", "Biscuit", "kf1", changedFields = listOf("weight", "colorMarkings"))
        assertEquals(words("weight", "colorMarkings"), (e.payload as JsonObject)["changedFields"])
    }

    @Test
    fun aTagChangeSaysWhatWasAddedAndRemoved() {
        val e = kinActivityEntry(
            "UPDATE_KIN_TAGS", "k1", "Biscuit", "kf1",
            tagsBefore = listOf("Reactive", "Senior"), tagsAfter = listOf("Reactive", "Meds"),
        )
        val p = e.payload as JsonObject
        assertEquals("Changed tags on Kin Biscuit", e.description)
        assertEquals(words("Reactive", "Meds"), p["tags"])
        assertEquals(words("Meds"), p["addedTags"])
        assertEquals(words("Senior"), p["removedTags"])
    }
}
