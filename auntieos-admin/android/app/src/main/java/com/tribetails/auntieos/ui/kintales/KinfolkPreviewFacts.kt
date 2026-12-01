package com.tribetails.auntieos.ui.kintales

import com.tribetails.auntieos.data.model.CARE_TASK_COPY_VERSION
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.KinTaleTemplate
import com.tribetails.auntieos.domain.storedBusinessLocal
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/**
 * #2057: what the "View as kinfolk" preview adds below the text, so it matches
 * the household's feed: the visit line and the care tasks done this visit.
 *
 * A sent tale's own copy of its care tasks (`careTasks.done`, stamped by the
 * server) is what the feed reads, so it is read first. A tale without the copy
 * falls back to its ticked answers, labelled off the template; a tick whose
 * label cannot be found is left out rather than shown as its stored key.
 */
internal data class DoneCareTask(val key: String, val text: String, val kinIds: List<String>)

internal fun doneCareTasks(report: KinCareReport, template: KinTaleTemplate): List<DoneCareTask> {
    val copy = report.careTasks
    val rows: List<Triple<String, String, String>>
    val perVisit: Set<String>
    if (copy != null && copy.v == CARE_TASK_COPY_VERSION) {
        perVisit = copy.items.filter { !it.scope.equals("PER_PET", ignoreCase = true) }.map { it.key }.toSet()
        rows = copy.done.map { Triple(it.key.trim(), it.text.trim(), it.kinId.trim()) }
    } else {
        val byKey = template.checklistItems.associateBy { it.key }
        perVisit = template.checklistItems.filter { !it.scope.equals("PER_PET", ignoreCase = true) }.map { it.key }.toSet()
        rows = report.fieldResponses.values
            .filter { it.boolValue == true }
            .map { Triple(it.fieldKey, byKey[it.fieldKey]?.text?.trim().orEmpty(), it.kinId.trim()) }
    }
    val out = LinkedHashMap<String, DoneCareTask>()
    for ((key, text, kinId) in rows) {
        if (key.isEmpty() || text.isEmpty()) continue
        val row = out.getOrPut(key) { DoneCareTask(key, text, emptyList()) }
        if (kinId.isNotEmpty() && key !in perVisit && kinId !in row.kinIds) {
            out[key] = row.copy(kinIds = row.kinIds + kinId)
        }
    }
    return out.values.toList()
}

/** "Biscuit", "Biscuit and Mochi", "Biscuit, Mochi and Pip". */
internal fun kinNameList(names: List<String>): String {
    val clean = names.map { it.trim() }.filter { it.isNotEmpty() }
    if (clean.size <= 1) return clean.firstOrNull().orEmpty()
    return clean.dropLast(1).joinToString(", ") + " and " + clean.last()
}

/** "Fed for Biscuit", or just "Fed"; a Kin with no name on file is left out. */
internal fun doneCareTaskLabel(task: DoneCareTask, kinName: (String) -> String): String {
    val forKin = kinNameList(task.kinIds.map(kinName))
    return if (forKin.isEmpty()) task.text else "${task.text} for $forKin"
}

private fun clock12(raw: String?, zone: ZoneId): String? {
    val t = storedBusinessLocal(raw, zone) ?: return null
    val h = if (t.hour % 12 == 0) 12 else t.hour % 12
    return "$h:${t.minute.toString().padStart(2, '0')} ${if (t.hour < 12) "AM" else "PM"}"
}

/**
 * "Thu, Jul 16 · Arrived 9:02 AM · Departed 1:45 PM": the visit's day, then the
 * clock taps, in the household's 12-hour clock since this box shows what the
 * household reads. A missing part is left out; "" when nothing is readable.
 */
internal fun kinfolkVisitLine(
    visitDate: String,
    arrivedAt: String?,
    departedAt: String?,
    zone: ZoneId,
    today: LocalDate = LocalDate.now(zone),
): String {
    val day = Regex("""^(\d{4})-(\d{2})-(\d{2})""").find(visitDate.trim())?.let { m ->
        runCatching {
            val d = LocalDate.of(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt())
            val base = "${d.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.US)}, " +
                "${d.month.getDisplayName(TextStyle.SHORT, Locale.US)} ${d.dayOfMonth}"
            if (d.year == today.year) base else "$base, ${d.year}"
        }.getOrNull()
    }
    return listOfNotNull(
        day,
        clock12(arrivedAt, zone)?.let { "Arrived $it" },
        clock12(departedAt, zone)?.let { "Departed $it" },
    ).joinToString(" · ")
}
