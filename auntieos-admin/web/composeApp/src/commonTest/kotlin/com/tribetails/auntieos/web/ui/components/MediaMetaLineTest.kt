package com.tribetails.auntieos.web.ui.components

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Pure-helper tests for [mediaMetaLine] (spec 28 item 3): the caption meta line
 * surfaces real uploadedAt (date prefix) + uploadedBy, dropping blank or
 * fabricated ("auntie") parts rather than printing them.
 */
class MediaMetaLineTest {

    @Test
    fun joinsDateAndAuthor() {
        assertEquals("May 27, 2026 · Jo", mediaMetaLine("2026-05-27T09:41:00Z", "Jo"))
    }

    /** #1882: the walk read "2026-07-20 · [email]" under a picture. */
    @Test
    fun leavesOffAnEmailOrAnUnknownUid() {
        assertEquals("May 27, 2026", mediaMetaLine("2026-05-27T09:41:00Z", "e2e-admin@tribetails.com"))
        assertEquals("May 27, 2026", mediaMetaLine("2026-05-27T09:41:00Z", "nppJNdMNYJfUigibGKUQj3n4obt2"))
    }

    @Test
    fun dropsPlaceholderAuntieAuthor() {
        assertEquals("May 27, 2026", mediaMetaLine("2026-05-27T09:41:00Z", "auntie"))
    }

    @Test
    fun dropsBlankAuthor() {
        assertEquals("May 27, 2026", mediaMetaLine("2026-05-27", ""))
    }

    @Test
    fun dropsUnparseableDate() {
        assertEquals("uid-123", mediaMetaLine("not-a-date", "uid-123"))
    }

    @Test
    fun emptyWhenNothingReal() {
        assertEquals("", mediaMetaLine("", "auntie"))
    }

    /** #1564: uploads store the uploader's uid; the line shows their name. */
    @Test
    fun showsTheUploadersNameForAKnownUid() {
        val names = mapOf("nppJNdMNYJfUigibGKUQj3n4obt2" to "E2E Admin")
        assertEquals(
            "May 27, 2026 · E2E Admin",
            mediaMetaLine("2026-05-27T09:41:00Z", "nppJNdMNYJfUigibGKUQj3n4obt2", names),
        )
    }

    @Test
    fun uploaderNamesUseNameThenRoleNeverEmail() {
        val names = com.tribetails.auntieos.web.data.uploaderNamesFrom(
            listOf(
                com.tribetails.auntieos.web.data.StaffMember("a", "E2E Admin", null),
                com.tribetails.auntieos.web.data.StaffMember("b", null, "catch@hanasamku.com", role = "owner"),
                com.tribetails.auntieos.web.data.StaffMember("c", "pawsome@hanasamku.com", null, role = "auntie"),
                com.tribetails.auntieos.web.data.StaffMember("d", null, null),
            ),
        )
        // #1882: no name on file reads as the role, the words the visit notes sign with.
        assertEquals(mapOf("a" to "E2E Admin", "b" to "Office", "c" to "Auntie", "d" to "Staff"), names)
    }
}
