package com.tribetails.auntieos.web.screens.schedule

import com.tribetails.auntieos.web.data.StaffingRecordIds
import com.tribetails.auntieos.web.data.decodeStaffingRecordIds
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * #2555 (operator ruling 2026-12-01): an older visit with no booking record is
 * given one when the owner opens it, with the owner as its Auntie.
 */
class OlderVisitStaffingRecordTest {
    @Test
    fun `asks only for a visit with no record that is not cancelled`() {
        assertTrue(staffingRecordNeeded("s1", "kf1", null, null, "SCHEDULED"))
        assertTrue(staffingRecordNeeded("s1", "kf1", "", "", "COMPLETED"))
        assertFalse(staffingRecordNeeded("s1", "kf1", "b1", "v1", "SCHEDULED"))
        assertFalse(staffingRecordNeeded("s1", "kf1", null, null, "CANCELLED"))
        assertFalse(staffingRecordNeeded("s1", "kf1", null, null, "canceled"))
        assertFalse(staffingRecordNeeded("", "kf1", null, null, "SCHEDULED"))
    }

    @Test
    fun `reads the record ids back whole or not at all`() {
        assertEquals(
            StaffingRecordIds("kf1", "ses_s1", "ses_s1"),
            decodeStaffingRecordIds("""{"ok":true,"kinfolkId":"kf1","batchId":"ses_s1","visitId":"ses_s1","created":true}"""),
        )
        assertNull(decodeStaffingRecordIds("""{"kinfolkId":"kf1","batchId":"b"}"""))
        assertNull(decodeStaffingRecordIds("not json"))
    }

    @Test
    fun `the wait line is plain words`() {
        assertFalse(STAFFING_RECORD_PENDING_LINE.contains("—"))
        assertTrue(STAFFING_RECORD_PENDING_LINE.startsWith("Setting up staffing"))
    }
}
