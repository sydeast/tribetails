package com.tribetails.auntieos.ui.admin

/**
 * The pure half of the KinCare types editor: rows in, maps out, and the view
 * order in between. Mirrors `KinCareRatesEditor.tsx` (auntieos-admin
 * src/screens/settings) rule for rule, so a rate card edited on the phone
 * folds to the same document the web editor writes.
 *
 * ISSUE #755 (the `auntieos-kincare-types` mock) is the first time the phone
 * can edit this at all. `business_settings.serviceRates` and
 * `serviceDurations` were decoded ([BusinessSettings]), diffed
 * ([businessSettingsFieldChanges]) and read by the schedule, the booking
 * wizard and the package builder, and no Android surface could change them.
 *
 * THREE COLUMNS. Mark 15 of the 2026-08-17 walk: a KinCare type has a
 * name/title, a duration and a price. `serviceRates` stays name -> rate, the
 * shape every reader has; durations go in the parallel `serviceDurations`,
 * keyed by the same name, and a blank duration writes NO key at all so the
 * name-parse fallback ([serviceDurationMinutes]) keeps running for that type.
 *
 * ROW IDENTITY IS NOT THE MAP KEY. A type name IS the key it is stored under,
 * so editing it in place needs an identity independent of the key that might
 * be mid-edit: the row's position in the list. Sorting is a VIEW over those
 * positions ([sortedKinCareView]) and never reorders what gets saved.
 *
 * BOOK AT A START TIME (issue #1092). [KinCareTypeRow.startTime] folds to
 * `serviceStartTimeBooking`, true entries only, keyed by the same name, so a
 * rename carries the flag. The server ends such a visit by the type's length,
 * so a flagged row with no length anywhere is refused at Save
 * ([kinCareStartTimeMissingLength]).
 *
 * [existing] is true for a row read from the stored rate card (#1593). Its
 * name cleared to blank is an error the operator has to see
 * ([kinCareRowProblems]); only a freshly added row left entirely empty is
 * dropped without a word.
 */
data class KinCareTypeRow(
    val type: String,
    val duration: String,
    val rate: String,
    val startTime: Boolean = false,
    val existing: Boolean = false,
) {
    companion object {
        val BLANK = KinCareTypeRow(type = "", duration = "", rate = "")
    }
}
/**
 * The switch's label on every row, matching the web editor. #1098: kinfolk ask
 * for the night and the operator sets the start time on approval, so the label
 * says who sets it.
 */
const val KIN_CARE_START_TIME_LABEL = "You set the start time"
/** The switch's tooltip text, matching the web editor's. */
const val KIN_CARE_START_TIME_TIP =
    "Kinfolk ask for the night. You set the start time when you approve the request. Use it for overnights."

/** The switch's accessible name for one row: "You set the start time for Overnight". */
fun kinCareStartTimeSwitchName(type: String): String =
    type.trim().let { if (it.isEmpty()) KIN_CARE_START_TIME_LABEL else "$KIN_CARE_START_TIME_LABEL for $it" }


/**
 * How the table is ordered on screen. Never how it is stored: `serviceRates`
 * is a map and Firestore keeps no key order, so there is no saved order to show
 * (#1980). [BOOKING] is the order a booking offers the types in, which is also
 * the order the rows load in.
 */
enum class KinCareSortKey(val label: String) {
    BOOKING("Booking order"),
    NAME("Name"),
    DURATION("Duration"),
    RATE("Rate"),
}

/**
 * One row per stored rate, in booking order (#1980), with its duration beside it
 * when one is stored. The map has no order of its own, so loading in booking
 * order is what keeps the list the same on every load and after a save in
 * another panel.
 */
fun kinCareRows(
    rates: Map<String, String>,
    durations: Map<String, String>,
    startTimes: Map<String, Boolean> = emptyMap(),
): List<KinCareTypeRow> =
    rates.entries.map { (type, rate) ->
        KinCareTypeRow(
            type = type,
            duration = durations[type].orEmpty(),
            rate = rate,
            startTime = startTimes[type] == true,
            existing = true,
        )
    }.sortedWith(KIN_CARE_BOOKING_ORDER)
/**
 * #1980 / #1983: the order a booking offers the types in, the portal's own
 * (`mapServiceRates` in getServiceCatalog): shortest first, no stated length
 * last, then by name.
 */
val KIN_CARE_BOOKING_ORDER: Comparator<KinCareTypeRow> =
    compareBy<KinCareTypeRow> { kinCareRowMinutes(it) ?: Int.MAX_VALUE }
        .thenBy(String.CASE_INSENSITIVE_ORDER) { it.type.trim() }
/** #1983: the preview is always in booking order, whatever the table is sorted by. */
fun kinCareBookingView(rows: List<KinCareTypeRow>): List<IndexedValue<KinCareTypeRow>> =
    rows.withIndex().sortedWith(compareBy(KIN_CARE_BOOKING_ORDER) { it.value })

/**
 * Rows to the rate map: blank-name rows dropped, last row wins on a duplicate
 * (the wasm editor's `associate`), every value trimmed. Save is held while
 * [kinCareRowProblems] names a blank or duplicate name (#1593), so the dropping
 * only ever applies to an abandoned add.
 */
fun foldKinCareRates(rows: List<KinCareTypeRow>): Map<String, String> {
    val edited = LinkedHashMap<String, String>()
    for (row in rows) {
        val type = row.type.trim()
        if (type.isEmpty()) continue
        edited[type] = row.rate.trim()
    }
    return edited
}

/**
 * Rows to the duration map, on the same rules and one more: a blank duration
 * writes no key. The map is meant to be sparse; an empty string there would be
 * a stored statement that the operator gave a length, which is exactly what
 * did not happen.
 */
fun foldKinCareDurations(rows: List<KinCareTypeRow>): Map<String, String> {
    val edited = LinkedHashMap<String, String>()
    for (row in rows) {
        val type = row.type.trim()
        val duration = row.duration.trim()
        if (type.isEmpty() || duration.isEmpty()) continue
        edited[type] = duration
    }
    return edited
}

/**
 * Rows to the start-time map: flagged rows only, always `true`, on the same
 * blank-name and last-row-wins rules, so an unflagged duplicate after a
 * flagged one removes the key just as it would replace the rate.
 */
fun foldKinCareStartTime(rows: List<KinCareTypeRow>): Map<String, Boolean> {
    val edited = LinkedHashMap<String, Boolean>()
    for (row in rows) {
        val type = row.type.trim()
        if (type.isEmpty()) continue
        if (row.startTime) edited[type] = true else edited.remove(type)
    }
    return edited
}
/**
 * The name of the first flagged row the server could not give an end to (no
 * length typed, none in the name), or null when every flagged row has one.
 */
fun kinCareStartTimeMissingLength(rows: List<KinCareTypeRow>): String? =
    rows.firstOrNull { it.startTime && it.type.isNotBlank() && kinCareRowMinutes(it) == null }
        ?.type?.trim()
/** The refusal Save shows for [kinCareStartTimeMissingLength], word for word the web editor's. */
fun kinCareNeedsLengthMessage(type: String): String =
    "\"$type\" needs a length so its end time can be worked out."
/**
 * Rate as a number for sorting. Unset or unparseable sorts LAST. The blank
 * check is not redundant: without it a priceless row would sort as free.
 */
fun kinCareRateRank(raw: String): Double {
    val trimmed = raw.trim().removePrefix("$")
    if (trimmed.isEmpty()) return Double.MAX_VALUE
    val n = trimmed.toDoubleOrNull() ?: return Double.MAX_VALUE
    return if (n.isFinite()) n else Double.MAX_VALUE
}

/** The minutes a row runs for: what the operator typed, else what the name states, else nothing. */
fun kinCareRowMinutes(row: KinCareTypeRow): Int? =
    storedDurationMinutes(row.duration) ?: serviceDurationMinutes(row.type)

/**
 * The table in display order, each row tagged with its STORED index so an
 * edit aimed at the third row on screen lands on the row it came from.
 * `sortedBy` is stable, so ties keep the order they were saved in.
 */
fun sortedKinCareView(rows: List<KinCareTypeRow>, key: KinCareSortKey): List<IndexedValue<KinCareTypeRow>> {
    val tagged = rows.withIndex().toList()
    return when (key) {
        // Booking order as loaded, with rows added this visit at the end until saved.
        KinCareSortKey.BOOKING -> tagged
        KinCareSortKey.NAME -> tagged.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.value.type.trim() })
        KinCareSortKey.RATE -> tagged.sortedBy { kinCareRateRank(it.value.rate) }
        KinCareSortKey.DURATION -> tagged.sortedBy { kinCareRowMinutes(it.value) ?: Int.MAX_VALUE }
    }
}

/**
 * The duration field's placeholder: what the name implies, shown greyed and
 * never written unless the operator types it. Matches the web placeholder.
 */
fun kinCareDurationPlaceholder(row: KinCareTypeRow): String {
    if (row.duration.isNotBlank()) return ""
    val implied = serviceDurationMinutes(row.type) ?: return "Not set"
    return "$implied (from the name)"
}

/**
 * The preview panel's chip text: the booking wizard's own label, with "No price
 * set" for a blank rate. A rate that does not pass [priceProblem] ("abc", "-5")
 * shows no price at all rather than "$abc" (#1593); the sentence under the
 * field says what is wrong with it.
 */
fun kinCarePreviewLabel(row: KinCareTypeRow): String {
    val name = row.type.trim().ifEmpty { "Untitled" }
    if (row.rate.isBlank()) return "$name · $KIN_CARE_NO_PRICE"
    return serviceChipLabel(
        ServiceOption(name = name, rate = row.rate.trim(), durationMinutes = kinCareRowMinutes(row)),
    )
}

/** The preview's words for a type with no rate yet. */
const val KIN_CARE_NO_PRICE = "No price set"

/** "1 type" / "3 types", the rows panel's detail line. */
fun kinCareTypeCount(count: Int): String = if (count == 1) "1 type" else "$count types"
