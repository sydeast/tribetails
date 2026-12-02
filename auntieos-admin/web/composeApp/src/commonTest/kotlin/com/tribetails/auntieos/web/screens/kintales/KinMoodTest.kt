package com.tribetails.auntieos.web.screens.kintales
import com.tribetails.auntieos.web.data.KinCareReport
import com.tribetails.auntieos.web.data.KinTaleTemplate
import com.tribetails.auntieos.web.data.MoodOption
import kotlin.test.Test
import kotlin.test.assertEquals
/** #2051: the console composer offers the template's Kin mood palette. */
class KinMoodTest {
    private val moods = listOf(
        MoodOption(key = "calm", label = "Calm", emoji = "😌", order = 1),
        MoodOption(key = "happy", label = "Happy", emoji = "😊", order = 0),
        MoodOption(key = "blank", label = "", emoji = "", order = 2),
    )
    @Test
    fun offersThePaletteInOrderWithoutKeyOnlyOptions() {
        val choices = kinMoodChoices(KinTaleTemplate(petMoodEnabled = true, moodOptions = moods))
        assertEquals(listOf("😊 Happy", "😌 Calm"), choices.map(::kinMoodLabel))
    }
    @Test
    fun offersNothingWhenTheSectionIsOff() {
        assertEquals(emptyList(), kinMoodChoices(KinTaleTemplate(petMoodEnabled = false, moodOptions = moods)))
    }
    @Test
    fun aPickSetsThatKinAndAnotherPickReplacesIt() {
        val first = pickKinMood(KinCareReport(petMoodSelections = mapOf("k2" to "calm")), "k1", "happy")
        assertEquals(mapOf("k2" to "calm", "k1" to "happy"), first.petMoodSelections)
        assertEquals(mapOf("k2" to "calm", "k1" to "calm"), pickKinMood(first, "k1", "calm").petMoodSelections)
    }
}
