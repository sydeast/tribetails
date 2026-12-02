package com.tribetails.auntieos.web.screens.settings

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #2147: the desktop Time Off add row writes yearly closures and one-click US
 * holidays as the same stored strings admin web and Android write
 * (`formatClosureEntry` in `src/lib/closureRecurrence.ts`).
 */
class YearlyClosureAddTest {
    private fun preset(id: String) = US_HOLIDAY_PRESETS.first { it.id == id }

    @Test
    fun `each kind is written the way web writes it and reads back the same`() {
        val entries = listOf(
            ClosureEntry(ClosureRecurrenceKind.ONCE, name = "Inventory", date = "2026-12-28") to "2026-12-28|Inventory",
            ClosureEntry(ClosureRecurrenceKind.YEARLY_FIXED, name = "Founders", month = 3, day = 9) to "yearly:03-09|Founders",
            ClosureEntry(ClosureRecurrenceKind.YEARLY_NTH_WEEKDAY, name = "Staff day", month = 4, weekday = 5, nth = 2) to "yearly-nth:04-5-2|Staff day",
            ClosureEntry(ClosureRecurrenceKind.YEARLY_LAST_WEEKDAY, name = "Deep clean", month = 8, weekday = 6) to "yearly-last:08-6|Deep clean",
        )
        for ((entry, wire) in entries) {
            assertEquals(wire, formatClosureEntry(entry))
            assertEquals(entry, parseClosureEntry(wire))
        }
    }

    @Test
    fun `a one-click holiday adds the string web's chip adds`() {
        assertEquals("yearly:07-04|Independence Day", closurePresetWire(preset("independence")))
        assertEquals("yearly-nth:11-4-4|Thanksgiving", closurePresetWire(preset("thanksgiving")))
        assertEquals("yearly-last:05-1|Memorial Day", closurePresetWire(preset("memorial")))
        assertEquals(11, US_HOLIDAY_PRESETS.map(::closurePresetWire).toSet().size)
        assertTrue(US_HOLIDAY_PRESETS.all { parseClosureEntry(closurePresetWire(it)).recurrence == it.recurrence })
    }

    @Test
    fun `a yearly closure asks for each pick it is missing, in web's words`() {
        assertEquals(
            mapOf("month" to "Pick a month.", "day" to "Pick a day.", "name" to "Give the closure a name."),
            yearlyClosureAddProblems(ClosureRecurrenceKind.YEARLY_FIXED, "", 0, 0, 0, 0),
        )
        assertEquals(
            setOf("weekday", "nth"),
            yearlyClosureAddProblems(ClosureRecurrenceKind.YEARLY_NTH_WEEKDAY, "Staff day", 4, 0, 0, 0).keys,
        )
        assertEquals(
            setOf("weekday"),
            yearlyClosureAddProblems(ClosureRecurrenceKind.YEARLY_LAST_WEEKDAY, "Deep clean", 8, 0, 0, 0).keys,
        )
        assertEquals(CLOSURE_NAME_PIPE, yearlyClosureAddProblems(ClosureRecurrenceKind.YEARLY_FIXED, "A|B", 3, 9, 0, 0)["name"])
    }

    @Test
    fun `a day the month never has is refused and Feb 29 is allowed`() {
        assertEquals("February has no day 30.", yearlyClosurePickProblems(ClosureRecurrenceKind.YEARLY_FIXED, 2, 30, 0, 0)["day"])
        assertEquals("April has no day 31.", yearlyClosurePickProblems(ClosureRecurrenceKind.YEARLY_FIXED, 4, 31, 0, 0)["day"])
        assertTrue(yearlyClosurePickProblems(ClosureRecurrenceKind.YEARLY_FIXED, 2, 29, 0, 0).isEmpty())
        assertTrue(yearlyClosureAddProblems(ClosureRecurrenceKind.YEARLY_NTH_WEEKDAY, "Staff day", 4, 0, 5, 2).isEmpty())
    }
}
