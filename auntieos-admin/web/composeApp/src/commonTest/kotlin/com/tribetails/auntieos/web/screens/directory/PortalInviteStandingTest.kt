package com.tribetails.auntieos.web.screens.directory

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** #1888: Invite to portal is off until the household's standing is known. */
class PortalInviteStandingTest {
    @Test fun `only an active primary counts as on the portal`() {
        assertTrue(decodeHasActivePrimary("""{"members":[{"role":"PRIMARY","status":"ACTIVE"}]}"""))
        assertFalse(decodeHasActivePrimary("""{"members":[{"role":"PRIMARY","status":"INVITED"}]}"""))
        assertFalse(decodeHasActivePrimary("""{"members":[{"role":"SECONDARY","status":"ACTIVE"}]}"""))
        assertFalse(decodeHasActivePrimary("""{"members":[]}"""))
    }

    @Test fun `a reply with no members is an error, never a no`() {
        assertFailsWith<IllegalStateException> { decodeHasActivePrimary("""{"ok":true}""") }
    }

    @Test fun `the button says where the household stands`() {
        assertEquals("Sending", portalInviteLabel(true, true, null))
        assertEquals("Checking portal…", portalInviteLabel(false, true, null))
        assertEquals("Already on the portal", portalInviteLabel(false, false, true))
        assertEquals("Invite to portal", portalInviteLabel(false, false, false))
        assertEquals("Invite to portal", portalInviteLabel(false, false, null))
    }
    // #2901: the label swaps when the check ends; the width must not.
    @Test fun `the button holds one width across every label it can wear`() {
        val labels = listOf(
            portalInviteLabel(true, false, null),
            portalInviteLabel(false, true, null),
            portalInviteLabel(false, false, true),
            portalInviteLabel(false, false, false),
        )
        val longest = labels.maxOf { it.length }
        assertEquals("Already on the portal".length, longest)
        // About 7dp a character at the label size, plus the button's padding, fits inside the minimum.
        assertTrue(longest * 7 + 36 <= PORTAL_INVITE_BUTTON_MIN_WIDTH_DP)
    }
}
