package com.tribetails.auntieos.ui.admin.scheduling

import com.tribetails.auntieos.data.model.BookingTimeSlot
import com.tribetails.auntieos.data.model.TimeSlotSource
import org.junit.Assert.assertEquals
import org.junit.Test

/** #2025: a blocked time reads as the reason typed for it. */
class BlockedTimeLabelsTest {
    @Test fun `an operator block is named by its reason`() {
        assertEquals("Vet appointment", busySlotName(BookingTimeSlot(notes = "  Vet appointment ")))
    }

    @Test fun `a block with no reason is Busy`() {
        assertEquals("Busy", busySlotName(BookingTimeSlot(notes = "  ")))
    }

    @Test fun `a Google Calendar mirror is always Busy`() {
        assertEquals(
            "Busy",
            busySlotName(BookingTimeSlot(notes = "Imported busy event", source = TimeSlotSource.GOOGLE_BUSY_IMPORT)),
        )
    }

    @Test fun `a month cell names its one block, and counts several`() {
        assertEquals("Vet appointment", monthBusyLine(listOf(BookingTimeSlot(notes = "Vet appointment"))))
        assertEquals("Busy ×2", monthBusyLine(listOf(BookingTimeSlot(notes = "A"), BookingTimeSlot(notes = "B"))))
    }

    @Test
    fun `#2025 the block form names an edit as an edit`() {
        val edit = blockFormLabels(editing = true)
        assertEquals("Save changes", edit.action)
        assertEquals("Couldn’t save the change", edit.errorTitle)
        assertEquals("Save anyway", edit.override)
        assertEquals("Block Time", blockFormLabels(editing = false).action)
    }
}
