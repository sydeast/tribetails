package com.tribetails.auntieos.web.screens.activity

import com.tribetails.auntieos.web.data.ActivityLogEntry
import com.tribetails.auntieos.web.data.activityDescriptionWords
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * #1839. A look at a household read as "Operator crosstenant access", its key
 * in capitals, a red flag and a line of ids. Since operator ruling 2026-11-12
 * only an Auntie's looks write it, in words; the rows stored before then still
 * show, in plain words and without the warning. Same cases as the web
 * (`ActivityLog.test.tsx`) and Android.
 */
class ActivityHouseholdLookTest {
    private val names = mapOf("aunt-uid" to "Jane Rivers", "owner-uid" to "Syd East")
    private val household = "Xk29fLq0aBcD3eFgH1jK"

    private fun look(description: String, actorId: String, status: String = "SUCCESS") = ActivityLogEntry(
        _id = "l1",
        timestamp = "2026-11-10T05:24:00Z",
        actionType = "OPERATOR_CROSSTENANT_ACCESS",
        description = description,
        status = status,
        actorId = actorId,
        targetId = household,
    )

    private val auntieLook = look("Jane Rivers looked at Kinfolk Dre East", "aunt-uid")
    private val storedLook = look("OPERATOR_CROSSTENANT_ACCESS uid=owner-uid target=$household", "owner-uid")

    @Test
    fun theTitleIsPlainAndTheKeyIsNotShown() {
        assertEquals("Household opened", activityTitle("OPERATOR_CROSSTENANT_ACCESS"))
        // #1818, #1881: every other kind reads as its key in words, brand words
        // in their casing, and no row prints the key itself.
        assertEquals("KinCare arrived", activityTitle("KINCARE_ARRIVED"))
        assertEquals("Create KinCare session", activityTitle("CREATE_KINCARE_SESSION"))
        assertEquals("KinTale draft deleted", activityTitle("KINTALE_DRAFT_DELETED"))
        assertEquals("Message draft deleted", activityTitle("MESSAGE_DRAFT_DELETED"))
        assertEquals("KinTale sent", activityTitle("CONTENT_KINTALE_SENT"))
        assertEquals("Event", activityTitle(""))
    }

    @Test
    fun anAuntiesLookReadsAsTheServersWordsWithNoIdAndNoSecondName() {
        assertEquals("Jane Rivers looked at Kinfolk Dre East", rowContext(auntieLook, names))
    }

    @Test
    fun aStoredLookReadsAsWordsWithThePersonsNameAndNoIds() {
        val line = rowContext(storedLook, names)
        assertEquals("Opened a household · Syd East", line)
        assertFalse(line.contains(household))
        assertFalse(line.contains("uid="))
        assertFalse(line.contains("OPERATOR"))
    }

    @Test
    fun aStoredLookNeverNamesThePersonByEmailOrUid() {
        // The roster labels a staff member with no name by her sign-in email.
        assertEquals("Opened a household", rowContext(storedLook, mapOf("owner-uid" to "e2e-admin@tribetails.com")))
        // Before the roster answers, the row would otherwise print the uid.
        assertEquals("Opened a household", rowContext(storedLook, emptyMap()))
    }

    @Test
    fun aLookIsNeverRedUnlessItFailed() {
        assertEquals(AuntieStatusTone.Neutral, rowTone("OPERATOR_CROSSTENANT_ACCESS", "SUCCESS"))
        assertEquals(AuntieStatusTone.Error, rowTone("OPERATOR_CROSSTENANT_ACCESS", "FAILURE"))
        // The Admin chip's own events keep its tone.
        assertEquals(AuntieStatusTone.Error, rowTone("PERM_GRANTED", "SUCCESS"))
        // It still files under Admin, so the filter does not lose it.
        assertEquals(ActivityCategory.Admin, activityCategoryOf("OPERATOR_CROSSTENANT_ACCESS"))
    }

    /** #1982: a Settings save is routine, never the Admin chip's red flag, unless it failed. */
    @Test
    fun aSettingsSaveIsNeverRedUnlessItFailed() {
        assertEquals(AuntieStatusTone.Neutral, rowTone("BUSINESS_SETTINGS_UPDATED", "SUCCESS"))
        assertEquals(AuntieStatusTone.Neutral, rowTone("BUSINESS_TAGS_CHANGED", "SUCCESS"))
        assertEquals(AuntieStatusTone.Neutral, rowTone("BUSINESS_TAG_RENAMED", "SUCCESS"))
        assertEquals(AuntieStatusTone.Error, rowTone("BUSINESS_SETTINGS_UPDATED", "FAILURE"))
        assertTrue(isSettingsChange("BUSINESS_SETTINGS_UPDATED"))
        assertFalse(isSettingsChange("PERM_GRANTED"))
    }

    @Test
    fun aLookIsFoundByItsPlainTitle() {
        assertTrue(matchesQuery(auntieLook, "household opened", names))
        assertTrue(matchesQuery(storedLook, "opened a household", names))
    }

    @Test
    fun theStoredBareKeyReadsAsWords() {
        assertEquals("Opened a household", activityDescriptionWords("OPERATOR_CROSSTENANT_ACCESS uid=u1 target=$household"))
        assertEquals("Opened a household", activityDescriptionWords("OPERATOR_CROSSTENANT_ACCESS"))
    }
}
