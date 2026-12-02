package com.tribetails.auntieos.ui.directory

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * #2669: a household tag change leaves one Activity Log line naming the
 * household and what was added and removed, in the same words as admin web.
 */
class KinfolkProfileTagActivityTest {

    @Test fun `the line names the household, never its id`() {
        assertEquals("Changed tags on Kinfolk Marla Whitfield", kinfolkTagWords("kf1", "Marla Whitfield"))
        assertEquals("Changed tags on a Kinfolk household", kinfolkTagWords("kf1", "kf1"))
        assertEquals("Changed tags on a Kinfolk household", kinfolkTagWords("kf1", "  "))
    }

    @Test fun `the payload says which tags were added and which removed`() {
        val payload = kinfolkTagsPayload("kf1", listOf("VIP", "Slow pay"), listOf("VIP", "Gate code"))
        assertEquals("kf1", payload["kinfolkId"])
        assertEquals(listOf("VIP", "Gate code"), payload["tags"])
        assertEquals(listOf("Gate code"), payload["addedTags"])
        assertEquals(listOf("Slow pay"), payload["removedTags"])
    }
}
