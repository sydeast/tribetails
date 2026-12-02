package com.tribetails.auntieos.ui.admin.scheduling

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure-JVM tests for the "can this visit be assigned at all" gate. Mirrors web
 * BookingDetailModal's isEnvelopeVisit.
 *
 * Assignment lives on the MyTribe kinCare visit doc at
 * families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}, so a session that
 * does not carry all three ids has no doc to assign against. Before this, the
 * screen hid the whole section when they were missing, which left an operator
 * unable to tell "nobody is assigned" from "this cannot be assigned".
 */
class AuntieAssignmentTest {

    @Test
    fun `canAssignAuntie true when every envelope id is present`() {
        assertTrue(canAssignAuntie("kf1", "b1", "v1"))
    }

    @Test
    fun `canAssignAuntie false when any single id is missing`() {
        assertFalse(canAssignAuntie("", "b1", "v1"))
        assertFalse(canAssignAuntie("kf1", "", "v1"))
        assertFalse(canAssignAuntie("kf1", "b1", ""))
    }

    @Test
    fun `canAssignAuntie false on null or whitespace ids`() {
        assertFalse(canAssignAuntie(null, "b1", "v1"))
        assertFalse(canAssignAuntie("kf1", null, "v1"))
        assertFalse(canAssignAuntie("kf1", "b1", null))
        assertFalse(canAssignAuntie("  ", "b1", "v1"))
    }

    @Test
    fun `assignUnavailableReason explains why rather than only naming the state`() {
        val reason = assignUnavailableReason()
        assertTrue("must name the booking request", reason.contains("booking request"))
        assertTrue("must say why this visit has none", reason.contains("added to the calendar directly"))
        // #1883: the owner's words, not the data model's.
        assertFalse("no developer wording", Regex("visit record|assign against|lives on the request").containsMatchIn(reason))
        assertFalse("no em dashes in operator copy", reason.contains("—"))
    }

    // #1941: Staffing is read-only on a cancelled visit, like its actions.
    @Test
    fun `a cancelled visit in any spelling is read-only`() {
        for (status in listOf("CANCELLED", "cancelled", "CANCELED", " Canceled ", "REJECTED")) {
            assertTrue(status, isCancelledVisitStatus(status))
        }
    }

    @Test
    fun `a live or finished visit keeps its staffing controls`() {
        for (status in listOf("SCHEDULED", "ON_MY_WAY", "ARRIVED", "DEPARTED", "COMPLETED", "", null)) {
            assertFalse(status.toString(), isCancelledVisitStatus(status))
        }
    }

    @Test
    fun `the read-only line is the owner's words`() {
        assertTrue(CANCELLED_VISIT_ASSIGN_LINE.contains("cancelled"))
        assertFalse(CANCELLED_VISIT_ASSIGN_LINE.contains("—"))
    }

    @Test
    fun `#2555 the owner asks for an older visit's staffing record only when it has none`() {
        assertTrue(shouldEnsureStaffingRecord("s1", "kf1", null, null, "SCHEDULED", isAuntie = false))
        assertTrue(shouldEnsureStaffingRecord("s1", "kf1", "", "", "COMPLETED", isAuntie = false))
        assertFalse(shouldEnsureStaffingRecord("s1", "kf1", "b1", "v1", "SCHEDULED", isAuntie = false))
        assertFalse(shouldEnsureStaffingRecord("s1", "kf1", null, null, "CANCELLED", isAuntie = false))
        assertFalse(shouldEnsureStaffingRecord("s1", "kf1", null, null, "SCHEDULED", isAuntie = true))
        assertFalse(shouldEnsureStaffingRecord("", "kf1", null, null, "SCHEDULED", isAuntie = false))
    }

    @Test
    fun `#2555 the record's ids are read back whole or not at all`() {
        val ids = com.tribetails.auntieos.data.repository.decodeStaffingRecordIds(
            mapOf("ok" to true, "kinfolkId" to "kf1", "batchId" to "ses_s1", "visitId" to "ses_s1", "created" to true),
        )
        org.junit.Assert.assertEquals(
            com.tribetails.auntieos.data.repository.StaffingRecordIds("kf1", "ses_s1", "ses_s1"),
            ids,
        )
        org.junit.Assert.assertNull(
            com.tribetails.auntieos.data.repository.decodeStaffingRecordIds(mapOf("kinfolkId" to "kf1", "batchId" to "b")),
        )
        org.junit.Assert.assertNull(com.tribetails.auntieos.data.repository.decodeStaffingRecordIds(null))
    }
}
