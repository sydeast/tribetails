package com.tribetails.auntieos.ui.admin

import org.junit.Assert.assertEquals
import org.junit.Test

/** #2523: the row under a notice's title never shows an email address as a name. */
class NotificationMetaLineTest {

    @Test
    fun leadsWithTheNameThenTheCategory() {
        assertEquals("Mia Torres · Visits", notificationMetaLine("  Mia Torres ", "visit"))
    }

    @Test
    fun anEmailAsTheNameIsDroppedAndTheCategoryStands() {
        assertEquals("Visits", notificationMetaLine("catch@hanasamku.com", "visit"))
    }

    @Test
    fun noNameReadsTheCategoryAlone() {
        assertEquals("Visits", notificationMetaLine(null, "visit"))
        assertEquals("Visits", notificationMetaLine("  ", "visit"))
    }

    @Test
    fun theServersWordsForANamelessAuntieAreKept() {
        assertEquals("An Auntie · Visits", notificationMetaLine("An Auntie", "visit"))
    }
}
