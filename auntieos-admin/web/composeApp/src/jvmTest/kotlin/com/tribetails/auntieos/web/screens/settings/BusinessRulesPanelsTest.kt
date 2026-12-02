package com.tribetails.auntieos.web.screens.settings

import com.tribetails.auntieos.web.data.BUSINESS_SETTINGS_SERVER_OWNED
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.DEFAULT_BUSINESS_TIME_ZONE
import com.tribetails.auntieos.web.data.TimeBlockDefinition
import com.tribetails.auntieos.web.data.businessSettingsChangedFields
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * ISSUE #519: the rules behind the desktop console's new Booking rules, Visits
 * and tracking, and Time zone panels — plus the diff write those panels now save
 * through.
 *
 * The panels are Compose and not exercised here, which is exactly why every
 * decision they make lives in a pure function rather than inside a composable.
 */
class BusinessRulesPanelsTest {

    private val codec = Json { encodeDefaults = true; ignoreUnknownKeys = true; isLenient = true }

    private val loaded = BusinessSettings(
        _id = "business_settings",
        businessName = "Tribe Tails",
        timeZone = "America/New_York",
        venmoHandle = "@tribetails",
        calendarSyncId = "cal@group.calendar.google.com",
        updatedAt = "2026-01-01T00:00:00Z",
        updatedBy = "auntie",
    )

    // ── the model now describes the shipped behavior ────────────────────────

    @Test
    fun `the 24 hour reminder defaults on, matching what the cron already does`() {
        assertTrue(BusinessSettings().enableAutoReminder24h)
    }

    // ── the desktop write is a diff, not the whole model ────────────────────

    @Test
    fun `an unchanged document diffs to nothing, so no save moves the stamp`() {
        assertEquals(emptyMap(), businessSettingsChangedFields(loaded, loaded.copy(), codec))
    }

    @Test
    fun `only the changed field appears`() {
        val changes = businessSettingsChangedFields(loaded, loaded.copy(travelBufferMinutes = 45), codec)
        assertEquals(setOf("travelBufferMinutes"), changes.keys)
        assertEquals(JsonPrimitive(45), changes["travelBufferMinutes"])
    }

    /** Clearing a value is an edit, not a no-op: the blank must be written. */
    @Test
    fun `a field cleared to blank is written as blank`() {
        val changes = businessSettingsChangedFields(loaded, loaded.copy(venmoHandle = ""), codec)
        assertEquals(mapOf("venmoHandle" to JsonPrimitive("")), changes)
    }

    /**
     * The whole point. A panel saving one toggle must not write back the sibling
     * fields it merely read, which is what the old whole-object merge did.
     */
    @Test
    fun `a panel save never names a field another surface may have changed since the read`() {
        val changes = businessSettingsChangedFields(loaded, loaded.copy(enableAutoReminder24h = false), codec)
        assertFalse(changes.containsKey("calendarSyncId"))
        assertFalse(changes.containsKey("venmoHandle"))
        assertFalse(changes.containsKey("businessName"))
    }

    @Test
    fun `the doc id and the two stamps are never round-tripped`() {
        val changes = businessSettingsChangedFields(
            loaded,
            loaded.copy(_id = "other", updatedAt = "2026-09-09T00:00:00Z", updatedBy = "someone-else"),
            codec,
        )
        assertEquals(emptyMap(), changes)
        // #1593: the server's SERVER_OWNED_SETTINGS_FIELDS, every one refused by name.
        assertEquals(
            setOf(
                "_id", "updatedAt", "updatedBy",
                "calendarSyncLastRunAt", "calendarSyncLastStatus", "calendarSyncLastImported", "calendarSyncLastError",
            ),
            BUSINESS_SETTINGS_SERVER_OWNED,
        )
    }

    /**
     * The failure mode this repo has hit before: rebuilding the model from form
     * state instead of copying the loaded one. Under a diff write it is worse
     * than under a merge — every field is named as changed and the Kotlin
     * defaults go over the operator's document.
     */
    @Test
    fun `rebuilding from form state instead would have written the defaults over everything`() {
        val rebuilt = BusinessSettings(travelBufferMinutes = 45)
        val changes = businessSettingsChangedFields(loaded, rebuilt, codec)
        assertTrue(changes.size > 1, "a rebuild names far more than the edited field")
        assertEquals(JsonPrimitive(""), changes["businessName"])
        assertEquals(JsonPrimitive(""), changes["calendarSyncId"])
    }

    // ── whole numbers and option lists ──────────────────────────────────────

    @Test
    fun `whole numbers parse inside their range and refuse everything else`() {
        assertEquals(30, parseWholeNumber("30", 0, 480))
        assertEquals(0, parseWholeNumber("0", 0, 480))
        assertNull(parseWholeNumber("  ", 0, 480))
        assertNull(parseWholeNumber("3O", 0, 480))
        assertNull(parseWholeNumber("4.5", 1, 24))
        assertNull(parseWholeNumber("481", 0, 480))
    }

    @Test
    fun `an option list parses, sorts and round-trips`() {
        assertEquals(listOf(5, 10, 15), parseOptionList(" 15,5 , 10 "))
        assertEquals(listOf(5, 10, 15), parseOptionList(formatOptionList(listOf(5, 10, 15))))
    }

    @Test
    fun `an empty, duplicated, zeroed or over-long option list is refused`() {
        assertNull(parseOptionList("   "))
        assertNull(parseOptionList("5, 10, 5"))
        assertNull(parseOptionList("0, 5"))
        assertNull(parseOptionList((1..MAX_OPTION_LIST_LENGTH + 1).joinToString(",")))
    }

    @Test
    fun `a default whose option was deleted moves to the nearest survivor, ties going smaller`() {
        assertEquals(15, clampToOptions(15, listOf(5, 10, 15)))
        assertEquals(10, clampToOptions(15, listOf(5, 10, 20)))
        assertEquals(10, clampToOptions(15, listOf(10, 20)))
        assertEquals(15, clampToOptions(15, emptyList()))
    }

    // ── time blocks ─────────────────────────────────────────────────────────

    private fun row(
        id: String = "midday",
        label: String = "Midday",
        start: String = "11:00",
        end: String = "15:00",
        active: Boolean = true,
    ) = TimeBlockRow(id, label, start, end, active)

    @Test
    fun `a well-formed set of blocks has nothing wrong with it`() {
        assertNull(timeBlockError(listOf(row(), row(id = "evening", label = "Evening", start = "17:00", end = "20:00"))))
    }

    @Test
    fun `a blank name, a duplicate name and a duplicate id are each refused`() {
        assertEquals("Every block needs a name.", timeBlockError(listOf(row(label = "  "))))
        assertNotNull(timeBlockError(listOf(row(), row(id = "b2", label = "MIDDAY"))))
        assertNotNull(timeBlockError(listOf(row(), row(label = "Evening"))))
    }

    @Test
    fun `a block that would wrap past midnight is refused, because resolveTimeBlock would never match it`() {
        assertEquals(
            "\"Midday\" has to end after it starts. A block cannot run past midnight.",
            timeBlockError(listOf(row(start = "22:00", end = "02:00"))),
        )
    }

    @Test
    fun `blocks convert to definitions with the label trimmed and the id untouched`() {
        assertEquals(
            listOf(TimeBlockDefinition(id = "midday", label = "Midday", startTime = "11:00", endTime = "15:00", isActive = true)),
            listOf(row(label = "  Midday  ")).toDefinitions(),
        )
    }

    @Test
    fun `a new block id is slugified and never collides`() {
        assertEquals("late-afternoon", slugifyBlockId("Late afternoon", emptyList()))
        assertEquals("block", slugifyBlockId("!!!", emptyList()))
        assertEquals("midday-2", slugifyBlockId("Midday", listOf("midday")))
    }

    @Test
    fun `a new block runs for the default block length, capped at the end of the day`() {
        assertEquals("13:00", defaultBlockEnd("09:00", 4))
        assertEquals("23:59", defaultBlockEnd("22:00", 6))
        assertEquals("23:59", defaultBlockEnd("nope", 4))
    }


    // ── ISSUE #519 (block manager): overlap and ordering ────────────────────
    @Test
    fun `two ACTIVE blocks that overlap are refused, naming both`() {
        val err = timeBlockError(listOf(
            row(id = "morning", label = "Morning", start = "09:00", end = "13:00"),
            row(id = "midday", label = "Midday", start = "11:00", end = "15:00"),
        ))
        assertNotNull(err)
        assertTrue(err!!.contains("\"Morning\" and \"Midday\" overlap"))
    }
    @Test
    fun `blocks that merely touch are allowed, because the range is half open`() {
        assertNull(timeBlockError(listOf(
            row(id = "morning", label = "Morning", start = "09:00", end = "11:00"),
            row(id = "midday", label = "Midday", start = "11:00", end = "15:00"),
        )))
    }
    /** A parked seasonal block is not a conflict until it is switched on. */
    @Test
    fun `an INACTIVE block may overlap a live one`() {
        assertNull(timeBlockError(listOf(
            row(id = "morning", label = "Morning", start = "09:00", end = "13:00", active = false),
            row(id = "midday", label = "Midday", start = "11:00", end = "15:00"),
        )))
    }
    @Test
    fun `blocks are stored start-ordered whatever order they were typed in`() {
        val defs = listOf(
            row(id = "evening", label = "Evening", start = "17:00", end = "20:00"),
            row(id = "dawn", label = "Dawn", start = "06:00", end = "08:00"),
            row(id = "midday", label = "Midday", start = "11:00", end = "15:00"),
        ).toDefinitions()
        assertEquals(listOf("dawn", "midday", "evening"), defs.map { it.id })
    }
    @Test
    fun `firstActiveOverlap ignores inactive rows and names the live pair`() {
        assertNull(firstActiveOverlap(listOf(
            row(id = "a", label = "A", start = "09:00", end = "12:00", active = false),
            row(id = "b", label = "B", start = "11:00", end = "13:00"),
        )))
        assertEquals(
            "A" to "B",
            firstActiveOverlap(listOf(
                row(id = "a", label = "A", start = "09:00", end = "12:00"),
                row(id = "b", label = "B", start = "11:00", end = "13:00"),
            )),
        )
    }

    // #2451: a block with no label is named in plain words, never by its id.
    @Test
    fun `firstActiveOverlap names an unlabelled block in words, not its id`() {
        assertEquals(
            "Unnamed block" to "B",
            firstActiveOverlap(listOf(
                row(id = "a9f3", label = "", start = "09:00", end = "12:00"),
                row(id = "b", label = "B", start = "11:00", end = "13:00"),
            )),
        )
    }

    // ── panel-level rules ───────────────────────────────────────────────────

    private fun bookingError(
        mode: String = "SPECIFIC_TIME",
        hours: String = "4",
        buffer: String = "30",
        blocks: List<TimeBlockRow> = listOf(row()),
        zoneUsable: Boolean = true,
    ) = bookingRulesError(mode, hours, buffer, blocks, "America/New_York", zoneUsable)
    @Test
    fun `a sound booking-rules draft has nothing wrong with it`() {
        assertNull(bookingError())
        assertNull(bookingError(mode = "TIME_BLOCK"))
    }
    @Test
    fun `#1863 Time Blocks with no active block behind it is refused in the server's words`() {
        assertEquals(
            "Time Blocks needs at least one block turned on. Turn one on, or pick Exact times.",
            bookingError(mode = "TIME_BLOCK", blocks = listOf(row(active = false))),
        )
    }
    @Test
    fun `#1863 Exact times may keep every block switched off`() {
        assertNull(bookingError(mode = "SPECIFIC_TIME", blocks = listOf(row(active = false))))
    }
    @Test
    fun `#1863 the panel offers the one mode as Time Blocks or Exact times`() {
        assertEquals("Kinfolk book and see", TIME_MODE_FIELD_LABEL)
        assertEquals(listOf("TIME_BLOCK" to "Time Blocks", "SPECIFIC_TIME" to "Exact times"), TIME_MODE_WIRE)
    }
    @Test
    fun `#1863 the stored mode seeds the choice, and only a changed mode is part of the save`() {
        val legacyBlocks = BusinessSettings(defaultBookingMode = "TIME_BLOCK")
        val storedRows = legacyBlocks.timeBlocks.map { it.toRow() }
        assertFalse(bookingRulesEdits(legacyBlocks, "TIME_BLOCK", "MONTH", "4", "30", storedRows).modes)
        assertTrue(bookingRulesEdits(legacyBlocks, "SPECIFIC_TIME", "MONTH", "4", "30", storedRows).modes)
        val untouched = BusinessSettings()
        assertFalse(bookingRulesEdits(untouched, "SPECIFIC_TIME", "MONTH", "4", "30", storedRows).modes)
    }
    @Test
    fun `a bad number is named by its field`() {
        assertTrue(bookingError(hours = "0")!!.startsWith("Default block length"))
        assertTrue(bookingError(buffer = "many")!!.startsWith("Travel buffer"))
    }

    @Test
    fun `the visit-records draft names the list that is wrong`() {
        assertNull(visitRecordsError("90", "5, 10", "30, 60"))
        assertTrue(visitRecordsError("0", "5", "30")!!.startsWith("Keep routes for"))
        assertTrue(visitRecordsError("90", "5, 5", "30")!!.startsWith("On-my-way choices"))
        assertTrue(visitRecordsError("90", "5", "30, 30")!!.startsWith("Draft-retention choices"))
    }

    /**
     * ISSUE #582. The bounds are the rules guard's own
     * (`bsInt('arrivalRadiusMeters', 10, 5000)`), so the operator reads what is
     * wrong here rather than watching the save bounce off firestore.rules with
     * no usable message.
     */
    @Test
    fun `the visit-records draft refuses an arrival radius the rules would refuse`() {
        assertNull(visitRecordsError("90", "5, 10", "30, 60", "150"))
        assertNull(visitRecordsError("90", "5, 10", "30, 60", "10"))
        assertNull(visitRecordsError("90", "5, 10", "30, 60", "5000"))
        // Tighter than a consumer GPS fix's own error bar: it would refuse everybody.
        assertTrue(
            visitRecordsError("90", "5, 10", "30, 60", "9")!!.startsWith("Arrival must be within"),
        )
        // Wider than 5 km is not a check.
        assertTrue(
            visitRecordsError("90", "5, 10", "30, 60", "5001")!!.startsWith("Arrival must be within"),
        )
        // A cleared box is an unfinished edit, never a silent zero.
        assertTrue(
            visitRecordsError("90", "5, 10", "30, 60", "")!!.startsWith("Arrival must be within"),
        )
        assertTrue(
            visitRecordsError("90", "5, 10", "30, 60", "abc")!!.startsWith("Arrival must be within"),
        )
    }

    @Test
    fun `an unknown stored vocabulary value stays offered rather than snapping to a legal one`() {
        val out = optionsIncluding(BOOKING_MODE_WIRE, "LEGACY_MODE")
        assertEquals(BOOKING_MODE_WIRE.size + 1, out.size)
        assertEquals("LEGACY_MODE" to "LEGACY_MODE (not a known value)", out.last())
        assertEquals(BOOKING_MODE_WIRE, optionsIncluding(BOOKING_MODE_WIRE, "TIME_BLOCK"))
    }

    // ── time zone ───────────────────────────────────────────────────────────

    @Test
    fun `the zone picker keeps a stored value this runtime does not know, and always the default`() {
        assertTrue(timeZoneOptions("Mars/Olympus").contains("Mars/Olympus"))
        assertTrue(timeZoneOptions("").contains("America/Chicago"))
    }

    @Test
    fun `a missing, blank or unreadable zone resolves to America Chicago, a stored one wins (#1109)`() {
        assertEquals("America/Chicago", DEFAULT_BUSINESS_TIME_ZONE)
        assertEquals("America/Chicago", resolveBusinessTimeZone(null))
        assertEquals("America/Chicago", resolveBusinessTimeZone(""))
        assertEquals("America/Chicago", resolveBusinessTimeZone("   "))
        assertEquals("America/Chicago", resolveBusinessTimeZone("Mars/Olympus"))
        assertEquals("America/Los_Angeles", resolveBusinessTimeZone(" America/Los_Angeles "))
    }
    @Test
    fun `a settings document with no zone is flagged as unset, a saved one is not (#1109)`() {
        assertEquals("", BusinessSettings().timeZone)
        assertTrue(timeZoneIsUnset(BusinessSettings().timeZone))
        assertTrue(timeZoneIsUnset(null))
        assertTrue(timeZoneIsUnset("  "))
        assertFalse(timeZoneIsUnset("America/Chicago"))
    }
    @Test
    fun `an unusable zone is caught before it is saved`() {
        assertTrue(platformTimeZoneUsable("America/Chicago"))
        assertFalse(platformTimeZoneUsable("Mars/Olympus"))
        assertFalse(platformTimeZoneUsable("   "))
    }

    // ── ISSUE #1612: a new block, and an overlap shown on its rows ──────────

    /** Operator ruling: the app never picks a block's hours. It used to open at 09:00, on top of Midday. */
    @Test
    fun `a new block opens with no start and no end time`() {
        val added = newTimeBlockRow(listOf("midday"))
        assertEquals("", added.startTime)
        assertEquals("", added.endTime)
        assertEquals("", added.label)
        assertTrue(added.active)
        assertTrue(added.id.isNotBlank() && added.id != "midday")
    }

    @Test
    fun `a start typed into a row with no end runs it for the default block length`() {
        val blank = newTimeBlockRow(emptyList())
        assertEquals("19:00", blank.withStartTime("16:00", 3).endTime)
        // Half typed: nothing is filled until the start is a real time.
        assertEquals("", blank.withStartTime("16:0", 3).endTime)
        // An end the operator already gave is never overwritten.
        assertEquals("20:00", blank.copy(endTime = "20:00").withStartTime("16:00", 3).endTime)
    }

    @Test
    fun `an overlap is flagged on both rows while the new one has no name yet`() {
        val rows = listOf(row(), row(id = "block-2", label = "", start = "09:00", end = "13:00"))
        assertEquals(listOf(listOf("a block with no name yet"), listOf("Midday")), blockOverlaps(rows))
        // The banner still stops at the missing name; the rows carry the clash.
        assertEquals("Every block needs a name.", timeBlockError(rows))
    }

    @Test
    fun `a long block is flagged against every block it covers, not only its neighbour`() {
        val rows = listOf(
            row(id = "day", label = "All day", start = "08:00", end = "18:00"),
            row(id = "am", label = "Morning", start = "09:00", end = "10:00"),
            row(id = "pm", label = "Afternoon", start = "14:00", end = "15:00"),
        )
        assertEquals(
            listOf(listOf("Morning", "Afternoon"), listOf("All day"), listOf("All day")),
            blockOverlaps(rows),
        )
    }

    @Test
    fun `touching ends, switched-off rows and rows with no times yet are not overlaps`() {
        val rows = listOf(
            row(),
            row(id = "eve", label = "Evening", start = "15:00", end = "19:00"),
            row(id = "parked", label = "Parked", start = "12:00", end = "13:00", active = false),
            row(id = "blank", label = "", start = "", end = ""),
        )
        assertEquals(listOf(emptyList<String>(), emptyList(), emptyList(), emptyList()), blockOverlaps(rows))
    }

    @Test
    fun `the overlap note names every clashing block`() {
        assertEquals("Overlaps Midday.", overlapNote(listOf("Midday")))
        assertEquals("Overlaps Morning and Midday.", overlapNote(listOf("Morning", "Midday")))
        assertEquals("Overlaps A, B and C.", overlapNote(listOf("A", "B", "C")))
    }

    // ── ISSUE #1612: the copy says one thing about the reminder ─────────────

    @Test
    fun `booking rules and notifications state the same reminder timing`() {
        assertEquals("Remind kinfolk 24 to 48 hours before a visit", VISIT_REMINDER_TOGGLE_TITLE)
        assertTrue(VISIT_REMINDER_NOTE.contains("$VISIT_REMINDER_TIMING each visit"))
        assertFalse(VISIT_REMINDER_TOGGLE_DESCRIPTION.contains("day before"))
        // #1884: the switch says it decides, and what the other one is for.
        assertTrue(VISIT_REMINDER_TOGGLE_DESCRIPTION.contains("none go out, whatever Notifications says"))
    }

    @Test
    fun `the arrival radius note names the switch it depends on`() {
        assertTrue(ARRIVAL_RADIUS_NOTE.startsWith("Only applies while Verify arrival and departure by location is on."))
        assertFalse(ARRIVAL_RADIUS_NOTE.contains("switch above"))
    }

    /**
     * #2279: the range decides who can START a visit. The note used to say an
     * arrival outside it stops the visit completing, which no longer happens.
     */
    @Test
    fun `the arrival radius note says an Auntie cannot start outside it and the owner can`() {
        assertTrue(ARRIVAL_RADIUS_NOTE.contains("An Auntie cannot start a visit, with On my way or Arrived, from further than this"))
        assertTrue(ARRIVAL_RADIUS_NOTE.contains("You can start from anywhere"))
        assertTrue(ARRIVAL_RADIUS_NOTE.contains("recorded on the visit and in the Activity Log"))
        assertFalse(ARRIVAL_RADIUS_NOTE.contains("marked complete"))
    }
}
