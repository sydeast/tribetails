package com.tribetails.auntieos.data.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class StaffReachTest {
    @Test
    fun saysWhichChannelInUseCannotReachThePerson() {
        val none = StaffReach(TextReach.NoNumber, 0)
        assertEquals(
            listOf(
                "Text messages cannot be sent to you until your Account page has a mobile number.",
                "Push notifications cannot be sent to you until you sign in to the AuntieOS Android app with notifications allowed.",
            ),
            myReachNotices(none, sms = true, push = true),
        )
        assertEquals(emptyList<String>(), myReachNotices(none, sms = false, push = false))
        assertEquals(
            listOf("Text messages cannot be sent to you: the phone on your Account page is not a valid number."),
            myReachNotices(StaffReach(TextReach.InvalidNumber, 1), sms = true, push = true),
        )
    }

    @Test
    fun claimsNothingWhenItIsUnknownOrFine() {
        assertEquals(emptyList<String>(), myReachNotices(null, sms = true, push = true))
        assertEquals(emptyList<String>(), myReachNotices(StaffReach(TextReach.Ready, 1), sms = true, push = true))
    }

    @Test
    fun namesWhoOfficeNoticesGoToAndNeverAnEmailOrAnId() {
        assertNull(officeNoticeLine(listOf("me" to "Office One"), null, "me"))
        assertEquals(
            "Office notices go to Auntie Nora and Office One, not to this account.",
            officeNoticeLine(listOf("a" to "Auntie Nora", "b" to "Office One"), null, "me"),
        )
        assertEquals(
            "Office notices go to another account, not to this account.",
            officeNoticeLine(listOf("a" to "e2e-admin@tribetails.com"), null, "me"),
        )
        assertEquals("Office notices are not going to anyone.", officeNoticeLine(emptyList(), null, "me"))
    }

    @Test
    fun decodesWhatTheServerAnswersAndNothingElse() {
        assertEquals(StaffReach(TextReach.NoNumber, 2), staffReachFromMap(mapOf("text" to "no_number", "pushDevices" to 2)))
        assertNull(staffReachFromMap(null))
        assertNull(staffReachFromMap(mapOf("text" to "something_new", "pushDevices" to 2)))
    }

    @Test
    fun theRosterLineSaysWhatCannotReachAPerson() {
        val member = businessAdminMemberFromMap(
            mapOf(
                "uid" to "op1", "displayName" to "Auntie Nora", "hasStaffRecord" to true,
                "reach" to mapOf("text" to "no_number", "pushDevices" to 0),
            ),
        )
        assertEquals(
            listOf("Auntie Nora (no texts: no mobile number on their Account page; no push: no device set up)"),
            businessAdminLines(BusinessAdminRoster(members = listOf(member))),
        )
    }

    @Test
    fun aRefusedPushSaysWhoRefusedIt() {
        assertEquals(
            "Google did not accept our push notification setup.",
            notifDeliveryPhrase("failed", null, "messaging/raw-code", "push_credentials_refused").detail,
        )
        assertEquals(
            "The recipient had no device set up for push notifications.",
            notifDeliveryPhrase("failed", null, "recipient op-uid-1 has no registered fcm tokens").detail,
        )
        assertEquals(
            "the recipient has no device set up for push notifications",
            notifSkipReasonWords("recipient_no_push_device"),
        )
    }
}
