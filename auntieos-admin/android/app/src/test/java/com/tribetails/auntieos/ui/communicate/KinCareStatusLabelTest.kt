package com.tribetails.auntieos.ui.communicate

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** #2349: a Kin not in active care says so beside its name under "The 411". */
class KinCareStatusLabelTest {

    @Test
    fun namesOnlyKinOutOfCare() {
        assertEquals("Inactive", kinCareStatusLabel(" Inactive "))
        assertEquals("Archived", kinCareStatusLabel("archived"))
        assertNull(kinCareStatusLabel("active"))
        assertNull(kinCareStatusLabel(""))
    }
}
