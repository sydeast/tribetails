package com.tribetails.auntieos.web.screens.kintales
import com.tribetails.auntieos.web.data.KinCareReport
import com.tribetails.auntieos.web.data.KinTaleTemplate
import com.tribetails.auntieos.web.data.MoodOption
/**
 * #2051: the "Kin mood" palette the composer offers, when the template has the
 * section on: its mood options in order, leaving out any with neither an emoji
 * nor a label (it would show only its stored key). Empty when the section is
 * off. Pure; unit-tested.
 */
internal fun kinMoodChoices(template: KinTaleTemplate): List<MoodOption> =
    if (!template.petMoodEnabled) emptyList()
    else template.moodOptions
        .filter { it.key.isNotBlank() && "${it.emoji} ${it.label}".isNotBlank() }
        .sortedBy { it.order }
/** The chip's words: emoji and label, whichever are set. */
internal fun kinMoodLabel(option: MoodOption): String = "${option.emoji} ${option.label}".trim()
/** #2051: picking a Kin's mood sets it; picking another replaces it (as on Android). */
internal fun pickKinMood(report: KinCareReport, kinId: String, moodKey: String): KinCareReport =
    report.copy(petMoodSelections = report.petMoodSelections + (kinId to moodKey))
