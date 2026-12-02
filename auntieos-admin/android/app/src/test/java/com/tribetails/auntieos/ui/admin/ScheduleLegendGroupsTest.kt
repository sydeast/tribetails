package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.ui.components.serviceTone
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * #2026: the Schedule legend gave three KinCare types the same orange swatch.
 * Types that share a colour now share one entry; the same cases as the web's
 * `Schedule.test.tsx`.
 */
class ScheduleLegendGroupsTest {

    @Test
    fun typesThatShareAColourShareOneEntryInTheOrderGiven() {
        val groups = legendGroups(listOf("30 Minute Quick Check", "45 Minute Cuddles", "Dog Walk", "60 Minute"))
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
        assertEquals(emptyList<Any>(), legendGroups(emptyList()))
    }
}
