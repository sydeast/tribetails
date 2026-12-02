package com.tribetails.auntieos.web.screens.directory

import kotlin.test.assertEquals
import kotlin.test.Test

/** #1960: one phone style on the console's kinfolk profile. */
class PhoneFormatTest {

    @Test
    fun everyUsShapeReadsTheSame() {
        assertEquals("(512) 555-0142", formatPhone("512-555-0142"))
        assertEquals("(512) 555-0142", formatPhone("+15125550142"))
        assertEquals("(512) 555-0142", formatPhone("5125550142"))
        assertEquals("(512) 555-0142", formatPhone("(512) 555-0142"))
        assertEquals("(512) 555-0142", formatPhone("1 512 555 0142"))
    }

    @Test
    fun aNumberThatIsNotUsIsLeftAsTyped() {
        assertEquals("+44 20 7946 0958", formatPhone("+44 20 7946 0958"))
        assertEquals("555-0142", formatPhone("555-0142"))
        assertEquals("", formatPhone("   "))
        assertEquals("", formatPhone(null))
    }
}
