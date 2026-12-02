package com.tribetails.auntieos.web.screens.sessions

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2041: sixteen stale Overdue cards stood between the operator and today's
 * next visit. The Overdue group folds to its heading and count; the same
 * cases as the web's `Sessions.test.tsx`.
 */
class AuntieTimeOverdueFoldTest {

    @Test
    fun anOverdueGroupWithCardsOffersHideThenShow() {
        assertEquals(PhaseFold("Hide", cardsShown = true), phaseFold(isOverdue = true, count = 16, open = true))
        assertEquals(PhaseFold("Show", cardsShown = false), phaseFold(isOverdue = true, count = 16, open = false))
    }

    @Test
    fun anEmptyOverdueGroupOrAnyOtherGroupOffersNoFold() {
        assertEquals(PhaseFold.NONE, phaseFold(isOverdue = true, count = 0, open = false))
        assertEquals(PhaseFold.NONE, phaseFold(isOverdue = false, count = 5, open = false))
    }
}
