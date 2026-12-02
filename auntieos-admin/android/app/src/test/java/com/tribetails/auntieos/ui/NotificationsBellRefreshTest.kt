package com.tribetails.auntieos.ui

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #1876: the bell beside the rail counts the shell's own notifications read,
 * which used to be taken once, when the app opened. The Notifications screen
 * reads the server afresh on every open, so the two numbers drifted apart: a
 * current list under an old bell count, and Mark read or Archive on the screen
 * never reached the bell either.
 *
 * The wiring lives in `Navigation.kt`'s Notifications destination: opening the
 * screen re-reads the shell's copy, and closing it re-reads again. Pinned at
 * the source because the destination is a NavHost lambda with no seam a unit
 * test can drive.
 */
class NotificationsBellRefreshTest {

    private fun notificationsDestination(): String {
        val nav = File("src/main/java/com/tribetails/auntieos/ui/Navigation.kt")
        assertTrue("run from the app module directory: ${nav.absolutePath}", nav.isFile)
        val src = nav.readText()
        val start = src.indexOf("composable(Screen.AdminNotifications.route)")
        assertTrue("Notifications destination not found", start >= 0)
        val end = src.indexOf("NotificationsScreen(", start)
        assertTrue("NotificationsScreen call not found in its destination", end > start)
        return src.substring(start, end)
    }

    @Test
    fun opening_the_screen_rereads_the_bell() {
        val block = notificationsDestination()
        assertTrue(block.contains("DisposableEffect(Unit)"))
        val effect = block.substringAfter("DisposableEffect(Unit)")
        assertTrue(
            "the bell must re-read when the screen opens",
            effect.substringBefore("onDispose").contains("adminVm.loadNotifications()"),
        )
    }

    @Test
    fun closing_the_screen_rereads_the_bell() {
        val block = notificationsDestination()
        assertTrue(
            "the bell must re-read when the screen closes, after any Mark read or Archive",
            Regex("""onDispose\s*\{\s*adminVm\.loadNotifications\(\)\s*}""").containsMatchIn(block),
        )
    }
}
