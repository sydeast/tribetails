package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.screens.kinAvatarsForSession
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

/** #2538: admin screens find a visit's Kin by its MyTribe card id too, and never show the wrong Kin. */
class KinCardIdTest {
    private val juniper = Kin(_id = "rec1", name = "Juniper", familyKinPath = "families/kf1/kin/card1")
    private val biscuit = Kin(_id = "rec9", name = "Biscuit")

    @Test
    fun readsTheCardIdOffAHouseholdCardPathOnly() {
        assertEquals("card1", cardIdOf("families/kf1/kin/card1"))
        assertEquals("", cardIdOf(""))
        assertEquals("", cardIdOf(null))
        assertEquals("", cardIdOf("families/kf1/bookings/b1"))
    }

    @Test
    fun findsAKinByItsRecordIdAndItsCardId() {
        val map = kinByEitherId(listOf(juniper, biscuit))
        assertEquals(juniper, map["rec1"])
        assertEquals(juniper, map["card1"])
    }

    @Test
    fun aRecordIdWinsAndACardTwoRecordsNameFindsNeither() {
        val a = Kin(_id = "rec1", familyKinPath = "families/kf1/kin/rec2")
        val b = Kin(_id = "rec2")
        assertEquals(b, kinByEitherId(listOf(a, b))["rec2"])
        val c = Kin(_id = "rec3", familyKinPath = "families/kf1/kin/card9")
        val d = Kin(_id = "rec4", familyKinPath = "families/kf1/kin/card9")
        assertFalse(kinByEitherId(listOf(c, d)).containsKey("card9"))
    }

    @Test
    fun neverFoldsTwoIdsOnOneDocumentIntoOneKin() {
        val map = kinByEitherId(listOf(juniper, biscuit))
        assertEquals(listOf(juniper, biscuit), kinForDocument(listOf("card1", "rec9"), map))
        assertEquals(listOf(juniper, null), kinForDocument(listOf("rec1", "card1"), map))
        assertNull(kinMapForDocument(listOf("rec1", "card1"), listOf(juniper))["card1"])
        assertEquals(juniper, kinMapForDocument(listOf("card1"), listOf(juniper))["card1"])
    }

    @Test
    fun auntieTimeAvatarsFindAKinStoredUnderItsCardId() {
        val lookup = kinByEitherId(listOf(juniper))
        val visit = KinCareSession(_id = "s1", kinIds = listOf("card1"))
        assertEquals(listOf("Juniper"), kinAvatarsForSession(visit, lookup).map { it.initials })
    }
}
