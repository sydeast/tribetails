package com.tribetails.auntieos.ui.directory

import com.tribetails.auntieos.data.model.Kinfolk
import org.junit.Assert.assertEquals
import org.junit.Test

/** #1960: one phone style on the kinfolk profile and the Directory cards. */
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

    @Test
    fun theContactPanelWritesBothPhonesOneWay() {
        val rows = contactFields(Kinfolk(phoneNumber = "512-555-1000", secondaryPhone = "+15125552000"))
        assertEquals("(512) 555-1000", rows.first { it.label == "Phone" }.value)
        assertEquals("(512) 555-2000", rows.first { it.label == "Secondary phone" }.value)
    }
}
