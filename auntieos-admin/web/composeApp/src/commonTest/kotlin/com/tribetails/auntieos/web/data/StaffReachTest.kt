package com.tribetails.auntieos.web.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.test.runTest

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
    fun readsReachWithThePrefs() = runTest {
        val repo = CloudAdminNotificationPrefsRepository { _, _ ->
            WriteResult.Ok("""{"prefs":null,"updatedAtMs":null,"reach":{"text":"no_number","pushDevices":0}}""")
        }
        assertEquals(StaffReach(TextReach.NoNumber, 0), (repo.get() as WriteResult.Ok).value.reach)
    }

    @Test
    fun aFailedReadOfTheListSaysItCouldNotCheck() = runTest {
        assertEquals(OFFICE_NOTICE_UNKNOWN, readOfficeNoticeLine("me") { _, _ -> WriteResult.Err("offline") })
        assertNull(readOfficeNoticeLine("me") { _, _ -> WriteResult.Ok("""{"members":[{"uid":"me","displayName":null}]}""") })
    }
}
