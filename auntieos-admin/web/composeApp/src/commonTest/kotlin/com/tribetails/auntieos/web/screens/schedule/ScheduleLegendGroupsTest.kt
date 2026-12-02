package com.tribetails.auntieos.web.screens.schedule

import com.tribetails.auntieos.web.ui.components.serviceTone
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2026: the Schedule legend gave three KinCare types the same orange swatch.
 * Types that share a colour now share one entry; the console half, the same cases as the web's
 * `Schedule.test.tsx`.
 */
class ScheduleLegendGroupsTest {

    @Test
    fun typesThatShareAColourShareOneEntryInTheOrderGiven() {
        val groups = scheduleLegendGroups(listOf("30 Minute Quick Check", "45 Minute Cuddles", "Dog Walk", "60 Minute"))
        assertEquals(
            listOf(
                serviceTone("30 Minute Quick Check") to listOf("30 Minute Quick Check", "45 Minute Cuddles", "60 Minute"),
                serviceTone("Dog Walk") to listOf("Dog Walk"),
            ),
            groups,
        )
    }

    @Test
    fun noTypesNoEntries() {
        assertEquals(emptyList<Any>(), scheduleLegendGroups(emptyList()))
    }
}
