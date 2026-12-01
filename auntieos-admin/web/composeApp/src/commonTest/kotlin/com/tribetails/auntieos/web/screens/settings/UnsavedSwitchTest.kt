package com.tribetails.auntieos.web.screens.settings

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * #1981: a section switch asks first while anything on the open section is
 * unsaved, for every section and not only Business hours, and never asks for a
 * click on the section already open or when nothing is unsaved.
 */
class UnsavedSwitchTest {
    @Test fun `any unsaved editor asks before a switch`() {
        assertTrue(switchAsksFirst(hoursDirty = false, dirtyEditors = 1, selected = "bookingRules", target = "payments"))
        assertTrue(switchAsksFirst(hoursDirty = true, dirtyEditors = 0, selected = "hours", target = "payments"))
    }

    @Test fun `nothing unsaved, or the same section, switches straight away`() {
        assertFalse(switchAsksFirst(hoursDirty = false, dirtyEditors = 0, selected = "bookingRules", target = "payments"))
        assertFalse(switchAsksFirst(hoursDirty = true, dirtyEditors = 2, selected = "hours", target = "hours"))
    }

    @Test fun `the ask is general, not about business hours`() {
        assertEquals("Your edits in this section have not been saved yet.", UNSAVED_SWITCH_HINT)
        assertEquals("Switching sections drops them and keeps what was last saved.", UNSAVED_SWITCH_BODY)
    }
}
