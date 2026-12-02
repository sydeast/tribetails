package com.tribetails.auntieos.ui.admin

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * ISSUE #755: the KinCare types editor's pure half. Mirror of the web
 * `KinCareRatesEditor.test.tsx` fold and sort cases, so a rate card edited on
 * the phone writes the document the web editor would.
 */
class KinCareTypesEditorTest {

    private val threeTypes = kinCareRows(
        rates = linkedMapOf("Overnight" to "80.00", "30Minute" to "15.00", "Consultation" to ""),
        durations = mapOf("Overnight" to "720"),
    )

    @Test
    fun `rows come out in booking order with their stored duration beside them`() {
        assertEquals(
            listOf(
                KinCareTypeRow("30Minute", "", "15.00", existing = true),
                KinCareTypeRow("Overnight", "720", "80.00", existing = true),
                KinCareTypeRow("Consultation", "", "", existing = true),
            ),
            threeTypes,
        )
    }
    /** #1980: the map has no order, so the same entries in any key order load the same. */
    @Test
    fun `the same types in two key orders load in the same order, ties by name`() {
        val a = kinCareRows(
            rates = linkedMapOf("Walk B" to "1", "2Hrs" to "2", "Walk A" to "3", "30Minute" to "4"),
            durations = mapOf("Walk A" to "30", "Walk B" to "30"),
        )
        val b = kinCareRows(
            rates = linkedMapOf("30Minute" to "4", "Walk A" to "3", "2Hrs" to "2", "Walk B" to "1"),
            durations = mapOf("Walk B" to "30", "Walk A" to "30"),
        )
        assertEquals(listOf("30Minute", "Walk A", "Walk B", "2Hrs"), a.map { it.type })
        assertEquals(a, b)
    }
    /** #1983: the preview is in booking order whatever the table's sort. */
    @Test
    fun `the preview stays in booking order when the table is sorted by name`() {
        val rows = threeTypes + KinCareTypeRow("1Hr", "", "20.00")
        assertEquals(
            listOf("30Minute", "1Hr", "Overnight", "Consultation"),
            kinCareBookingView(rows).map { it.value.type },
        )
        assertEquals(3, kinCareBookingView(rows)[1].index)
        assertEquals(
            listOf("1Hr", "30Minute", "Consultation", "Overnight"),
            sortedKinCareView(rows, KinCareSortKey.NAME).map { it.value.type },
        )
    }

    @Test
    fun `folding drops blank names, trims, and lets the last duplicate win`() {
        val rows = listOf(
            KinCareTypeRow(" Walk ", "", " 10.00 "),
            KinCareTypeRow("", "30", "5.00"),
            KinCareTypeRow("Walk", "", "12.00"),
        )
        assertEquals(mapOf("Walk" to "12.00"), foldKinCareRates(rows))
    }

    @Test
    fun `durations stay sparse, a blank duration writes no key at all`() {
        val rows = listOf(
            KinCareTypeRow("Walk", " 45 ", "10.00"),
            KinCareTypeRow("Overnight", "", "80.00"),
            KinCareTypeRow("", "30", ""),
        )
        assertEquals(mapOf("Walk" to "45"), foldKinCareDurations(rows))
    }

    // ── You set the start time (#1092, #1098) ──
    @Test
    fun `a stored true flag seeds its row, and anything else reads as off`() {
        val rows = kinCareRows(
            rates = linkedMapOf("Overnight" to "80.00", "Walk" to "10.00"),
            durations = emptyMap(),
            startTimes = mapOf("Overnight" to true, "Walk" to false),
        )
        assertEquals(listOf(true, false), rows.map { it.startTime })
    }
    @Test
    fun `the start-time fold writes flagged rows only, trimmed, and follows a rename`() {
        val rows = listOf(
            KinCareTypeRow(" Overnight Stay ", "720", "80.00", startTime = true),
            KinCareTypeRow("Walk", "", "10.00"),
            KinCareTypeRow("", "30", "", startTime = true),
        )
        assertEquals(mapOf("Overnight Stay" to true), foldKinCareStartTime(rows))
    }
    @Test
    fun `on a duplicate name the last row wins the flag, as it wins the rate`() {
        val rows = listOf(
            KinCareTypeRow("Overnight", "720", "80.00", startTime = true),
            KinCareTypeRow("Overnight", "", "15.00"),
        )
        assertEquals(emptyMap<String, Boolean>(), foldKinCareStartTime(rows))
    }
    @Test
    fun `the switch says the operator sets the time, and the tip says when (#1098)`() {
        assertEquals("You set the start time", KIN_CARE_START_TIME_LABEL)
        assertEquals("You set the start time for Overnight", kinCareStartTimeSwitchName(" Overnight "))
        assertEquals("You set the start time", kinCareStartTimeSwitchName(""))
        assertEquals(
            "Kinfolk ask for the night. You set the start time when you approve the request. Use it for overnights.",
            KIN_CARE_START_TIME_TIP,
        )
    }
    @Test
    fun `a flagged row needs a length typed or in its name`() {
        assertEquals(
            "Overnight",
            kinCareStartTimeMissingLength(listOf(KinCareTypeRow(" Overnight ", "", "80.00", startTime = true))),
        )
        assertNull(kinCareStartTimeMissingLength(listOf(KinCareTypeRow("Overnight", "720", "80.00", startTime = true))))
        assertNull(kinCareStartTimeMissingLength(listOf(KinCareTypeRow("Overnight 12Hrs", "", "80.00", startTime = true))))
        // An unflagged row with no length is the ordinary case and is fine.
        assertNull(kinCareStartTimeMissingLength(listOf(KinCareTypeRow("Consultation", "", ""))))
        assertEquals(
            "\"Overnight\" needs a length so its end time can be worked out.",
            kinCareNeedsLengthMessage("Overnight"),
        )
    }
    @Test
    fun `an added blank row folds to nothing, so an abandoned add is not dirty`() {
        val rows = threeTypes + KinCareTypeRow.BLANK
        assertEquals(foldKinCareRates(threeTypes), foldKinCareRates(rows))
        assertEquals(foldKinCareDurations(threeTypes), foldKinCareDurations(rows))
    }

    @Test
    fun `sorting by name`() {
        assertEquals(
            listOf("30Minute", "Consultation", "Overnight"),
            sortedKinCareView(threeTypes, KinCareSortKey.NAME).map { it.value.type },
        )
    }

    @Test
    fun `sorting by rate puts an unset price last rather than free`() {
        assertEquals(
            listOf("30Minute", "Overnight", "Consultation"),
            sortedKinCareView(threeTypes, KinCareSortKey.RATE).map { it.value.type },
        )
        assertEquals(Double.MAX_VALUE, kinCareRateRank(""), 0.0)
        assertEquals(Double.MAX_VALUE, kinCareRateRank("free"), 0.0)
        assertEquals(28.0, kinCareRateRank("\$28"), 0.0)
    }

    @Test
    fun `sorting by duration prefers the stored minutes over the name`() {
        assertEquals(
            listOf("30Minute", "Overnight", "Consultation"),
            sortedKinCareView(threeTypes, KinCareSortKey.DURATION).map { it.value.type },
        )
    }

    @Test
    fun `a sorted view keeps every row's STORED index, so an edit lands on the right row`() {
        val byName = sortedKinCareView(threeTypes, KinCareSortKey.NAME)
        // Third on screen under this sort is Overnight, second in the rows.
        assertEquals(1, byName[2].index)
        assertEquals("Overnight", byName[2].value.type)
        assertEquals(
            threeTypes.indices.toList(),
            sortedKinCareView(threeTypes, KinCareSortKey.BOOKING).map { it.index },
        )
    }

    @Test
    fun `the duration placeholder shows what the name implies and nothing when a length is stored`() {
        assertEquals("30 (from the name)", kinCareDurationPlaceholder(KinCareTypeRow("30Minute", "", "")))
        assertEquals("Not set", kinCareDurationPlaceholder(KinCareTypeRow("Consultation", "", "")))
        assertEquals("", kinCareDurationPlaceholder(KinCareTypeRow("30Minute", "45", "")))
        assertNull(kinCareRowMinutes(KinCareTypeRow("Consultation", "", "")))
        assertEquals(720, kinCareRowMinutes(KinCareTypeRow("Overnight", "720", "")))
    }

    @Test
    fun `the preview label is the booking wizard's own, with a blank name shown as Untitled`() {
        assertEquals("Walk · \$10.00", kinCarePreviewLabel(KinCareTypeRow("Walk", "", "10.00")))
        assertEquals("Overnight · No price set", kinCarePreviewLabel(KinCareTypeRow("Overnight", "", "")))
        assertEquals("Untitled · No price set", kinCarePreviewLabel(KinCareTypeRow.BLANK))
    }

    /** #1593: the preview never shows a price the server would refuse. */
    @Test
    fun `the preview shows no price at all for a rate that does not pass`() {
        assertEquals("Walk", kinCarePreviewLabel(KinCareTypeRow("Walk", "", "abc")))
        assertEquals("Walk", kinCarePreviewLabel(KinCareTypeRow("Walk", "", "-5")))
        assertEquals("Walk", kinCarePreviewLabel(KinCareTypeRow("Walk", "", "1.234")))
        assertEquals("Walk · No price set", kinCarePreviewLabel(KinCareTypeRow("Walk", "", "   ")))
        assertEquals("Walk · \$0", kinCarePreviewLabel(KinCareTypeRow("Walk", "", "0")))
    }

    @Test
    fun `the type count reads as a sentence fragment`() {
        assertEquals("1 type", kinCareTypeCount(1))
        assertEquals("3 types", kinCareTypeCount(3))
    }
}
