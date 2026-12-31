package com.tribetails.auntieos.domain

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.data.model.TimeBlockDefinition
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/**
 * #1863 / #2034: the Android copy of the household-time rule runs the SAME
 * case table as the server and the admin web
 * (mytribe/functions/test/fixtures/householdVisitTime.json), so an Android
 * card and the household's portal cannot disagree about a visit.
 */
class HouseholdVisitTimeTest {

    private val table: JsonObject by lazy { fixture("householdVisitTime.json") }
    private fun fixture(name: String): JsonObject {
        // Gradle runs unit tests from the module dir; walk up to the repo root
        // rather than trust a fixed depth.
        var dir: File? = File("").absoluteFile
        var found: File? = null
        while (dir != null && found == null) {
            val candidate = File(dir, "mytribe/functions/test/fixtures/$name")
            if (candidate.isFile) found = candidate
            dir = dir.parentFile
        }
        return JsonParser.parseString(requireNotNull(found) { "shared fixture $name not found" }.readText()).asJsonObject
    }
    private fun blocksOf(json: com.google.gson.JsonArray) = json.map { e ->
        val o = e.asJsonObject
        TimeBlockDefinition(
            id = o["id"].asString,
            label = o["label"].asString,
            startTime = o["startTime"].asString,
            endTime = o["endTime"].asString,
            isActive = o["active"].asBoolean,
        )
    }

    private fun settingsFor(c: JsonObject): HouseholdTimeSettings {
        val raw = c["settings"]
        val mode = if (raw.isJsonPrimitive) table[raw.asString].asJsonObject else raw.asJsonObject
        val blocks = blocksOf((c["blocks"] ?: table["blocks"]).asJsonArray)
        val startTime = c["serviceStartTimeBooking"]?.asJsonObject?.entrySet()
            ?.associate { it.key to it.value.asBoolean }.orEmpty()
        return HouseholdTimeSettings(
            allowTimeBlockBooking = mode["allowTimeBlockBooking"]?.asBoolean ?: true,
            allowSpecificTimeBooking = mode["allowSpecificTimeBooking"]?.asBoolean ?: true,
            defaultBookingMode = mode["defaultBookingMode"]?.asString ?: "",
            timeBlocks = blocks,
            startTimeServiceIds = startTimeServiceIdsFrom(startTime),
            timeZone = table["timeZone"].asString,
        )
    }

    private fun startMs(localTime: String): Long =
        LocalDate.parse(table["date"].asString).atTime(LocalTime.parse(localTime))
            .atZone(ZoneId.of(table["timeZone"].asString)).toInstant().toEpochMilli()

    @Test
    fun `runs every case of the shared table`() {
        val cases = table["cases"].asJsonArray.map { it.asJsonObject }
        assertTrue("the shared table must be read, not skipped", cases.size >= 20)
        for (c in cases) {
            val name = c["name"].asString
            val settings = settingsFor(c)
            val expect = c["expect"].asJsonObject
            assertEquals(name, expect["mode"].asString, servedHouseholdTimeMode(settings))
            val visit = c["visit"].asJsonObject
            val block = householdBlockFor(
                startMs(visit["localTime"].asString),
                visit["timeBlockId"]?.asString,
                visit["serviceId"]?.asString,
                settings,
            )
            val want = expect["blockId"]
            assertEquals(name, if (want == null || want.isJsonNull) null else want.asString, block?.id)
        }
    }

    @Test
    fun `reads the business clock, never the device`() {
        val s = HouseholdTimeSettings(
            allowTimeBlockBooking = true, allowSpecificTimeBooking = false, defaultBookingMode = TIME_BLOCK_MODE,
            timeBlocks = blocksOf(table["blocks"].asJsonArray), startTimeServiceIds = emptyList(),
            timeZone = "America/Chicago",
        )
        val ms = startMs("12:30")
        assertEquals("midday", householdBlockFor(ms, null, null, s)?.id)
        assertEquals("morning", householdBlockFor(ms, null, null, s, ZoneId.of("America/Los_Angeles"))?.id)
    }
    @Test
    fun `#2906 an office card runs every case of the shared admin table`() {
        val cases = fixture("officeVisitBlock.json")["cases"].asJsonArray.map { it.asJsonObject }
        assertTrue("the shared table must be read, not skipped", cases.size >= 20)
        for (c in cases) {
            val visit = c["visit"].asJsonObject
            val time = visit["localTime"].takeUnless { it.isJsonNull }?.asString
            // Stored both ways: the business's bare wall clock, and a UTC instant.
            val stored = if (time == null) listOf("") else listOf("2026-11-17T$time:00", Instant.ofEpochMilli(startMs(time)).toString())
            for (start in stored) {
                assertEquals(
                    "${c["name"].asString} ($start)",
                    c["expect"].takeUnless { it.isJsonNull }?.asString,
                    officeBlockLabel(start, visit["timeBlockId"]?.asString, visit["serviceId"]?.asString, settingsFor(c)),
                )
            }
        }
    }

    @Test
    fun `an office card names no block before the settings read lands, and reads a bare clock`() {
        val settings = BusinessSettings(timeZone = "America/Chicago", timeBlocks = blocksOf(table["blocks"].asJsonArray))
            .withHouseholdTimeMode(TIME_BLOCK_MODE).householdTimeSettings()
        assertNull(officeBlockLabel("2026-11-17T12:30:00", "midday", null, null))
        assertEquals("Midday", officeBlockLabel("12:30", null, null, settings))
        assertNull(officeBlockLabel("15:30", null, null, settings))
        assertNull(officeBlockLabel("not a time", null, null, settings))
    }
    @Test
    fun `each mode is written as all three stored fields`() {
        val legacy = BusinessSettings(allowTimeBlockBooking = true, allowSpecificTimeBooking = true, defaultBookingMode = "SPECIFIC_TIME")
        assertEquals(EXACT_TIMES_MODE, storedHouseholdTimeMode(legacy))
        val blocks = legacy.withHouseholdTimeMode(TIME_BLOCK_MODE)
        assertEquals(Triple(TIME_BLOCK_MODE, true, false), Triple(blocks.defaultBookingMode, blocks.allowTimeBlockBooking, blocks.allowSpecificTimeBooking))
        val exact = blocks.withHouseholdTimeMode(EXACT_TIMES_MODE)
        assertEquals(Triple(EXACT_TIMES_MODE, false, true), Triple(exact.defaultBookingMode, exact.allowTimeBlockBooking, exact.allowSpecificTimeBooking))
    }
}
