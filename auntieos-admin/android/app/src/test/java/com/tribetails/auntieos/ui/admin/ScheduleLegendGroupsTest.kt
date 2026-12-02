package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.ui.components.AuntieStatusTone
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

    /** #2026 ruling 2026-12-01: each KinCare wears its own mock colour. */
    @Test
    fun eachKinCareInTheCatalogWearsItsOwnMockColour() {
        val catalog = ServiceCatalog(
            serviceRates = mapOf("60 Minute" to "45", "30 Minute Quick Check" to "25", "Dog Walk" to "30", "45 Minute Cuddles" to "35"),
        )
        assertEquals(
            mapOf(
                "Dog Walk" to AuntieStatusTone.Teal,
                "30 Minute Quick Check" to AuntieStatusTone.Orange,
                "45 Minute Cuddles" to AuntieStatusTone.Pink,
                "60 Minute" to AuntieStatusTone.Purple,
            ),
            visitTypeTones(catalog),
        )
        // One entry per type now that no two share a colour.
        assertEquals(4, legendGroups(listOf("30 Minute Quick Check", "45 Minute Cuddles", "Dog Walk", "60 Minute"), catalog).size)
        // A stored key wears the colour of the KinCare it resolves to.
        assertEquals(AuntieStatusTone.Purple, bookingServiceTone("visit_60", catalog))
    }

    @Test
    fun withMoreKinCareThanColoursTheSharedColourListsEveryTypeUnderOneSwatch() {
        val names = listOf("15 Minute", "30 Minute", "45 Minute", "60 Minute", "90 Minute")
        val catalog = ServiceCatalog(serviceRates = names.associateWith { "1" })
        assertEquals(
            listOf(
                AuntieStatusTone.Teal to listOf("15 Minute", "90 Minute"),
                AuntieStatusTone.Orange to listOf("30 Minute"),
                AuntieStatusTone.Pink to listOf("45 Minute"),
                AuntieStatusTone.Purple to listOf("60 Minute"),
            ),
            legendGroups(names, catalog),
        )
    }

    @Test
    fun aHouseSitWearsTheMockPinkAndAnUnknownTypeOrange() {
        val empty = ServiceCatalog()
        assertEquals(AuntieStatusTone.Pink, visitTypeTone("House Sit", empty))
        assertEquals(AuntieStatusTone.Purple, visitTypeTone("Meet and greet", empty))
        assertEquals(AuntieStatusTone.Orange, visitTypeTone("Off-Book Visit", empty))
        assertEquals(listOf(AuntieStatusTone.Teal, AuntieStatusTone.Orange, AuntieStatusTone.Pink, AuntieStatusTone.Purple), VISIT_TYPE_PALETTE)
    }
}
