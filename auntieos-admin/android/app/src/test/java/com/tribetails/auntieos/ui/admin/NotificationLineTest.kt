package com.tribetails.auntieos.ui.admin
import com.tribetails.auntieos.data.admin.NotificationEntry
import com.tribetails.auntieos.data.admin.notificationEntryFromMap
import org.junit.Assert.assertEquals
import org.junit.Test
/**
 * #1943: the line under a Notifications row's title said what KIND of notice it
 * was ("Kinfolk/Auntie updated Profile (30-min inactive debounce)."). It is the
 * dispatcher's `staffLine` now, from the row's own facts, and never an older
 * row's catalog `description`.
 */
class NotificationLineTest {
    @Test
    fun `the line is the staff line from the row's facts`() {
        val row = notificationEntryFromMap("n1", mapOf("key" to "message.received", "description" to "A kinfolk sent your business a message.", "staffLine" to "Can you come at 3?"))
        assertEquals("Can you come at 3?", notificationLine(row))
    }
    @Test
    fun `an older row's catalog sentence is never drawn`() {
        val row = notificationEntryFromMap("n2", mapOf("key" to "profile.updated", "description" to "Kinfolk/Auntie updated Profile (30-min inactive debounce)."))
        assertEquals("", notificationLine(row))
    }
    @Test
    fun `a blank staff line draws nothing`() {
        assertEquals("", notificationLine(NotificationEntry(id = "n3", staffLine = "  ")))
    }
}
