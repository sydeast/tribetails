package com.tribetails.auntieos.ui
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
/**
 * #2914 (a regression of #1828): the admin writes every date and time one way,
 * through AdminTime. The first sweeps looked for screens that CALLED a
 * formatter, so they never saw a screen that cut a stored stamp to its first ten
 * characters (the ISO form, and for an instant the UTC day) or built its own
 * clock. This reads the source for exactly those.
 *
 * A ratchet: each file below holds that many uses, every one a key, a parse, a
 * log line or a household-facing document, not text the Admin reads. A count that
 * goes up fails, and so does one that goes down. A new screen uses
 * `AdminTime.stampDay`, `AdminTime.storedDateTime` or `AdminTime.date`.
 */
class AdminDateShapeGuardTest {
    private data class Counts(val sliceTen: Int, val ownClock: Int)
    private val sliceTen = Regex("""\.take\(10\)|substring\(0, ?10\)""")
    private val ownClock = Regex("""SimpleDateFormat\(|ofLocalizedDate|"h:mm|"hh:mm""")
    private val known: Map<String, Counts> = mapOf(
        "MainActivity.kt" to Counts(1, 0),
        "data/repository/MembersRepository.kt" to Counts(1, 0),
        "domain/HouseholdVisitGaps.kt" to Counts(1, 0),
        "domain/InvoiceActions.kt" to Counts(1, 0),
        "domain/InvoiceReminder.kt" to Counts(0, 1),
        "domain/KinfolkProfileFeeds.kt" to Counts(1, 0),
        "domain/Stage2Step2Helpers.kt" to Counts(1, 0),
        "fcm/AuntieFirebaseMessagingService.kt" to Counts(1, 0),
        "ui/admin/ActivityLogScreen.kt" to Counts(1, 0),
        "ui/admin/InvoiceComposer.kt" to Counts(1, 0),
        "ui/admin/NotificationsScreen.kt" to Counts(1, 0),
        "ui/admin/UninvoicedVisitsPicker.kt" to Counts(1, 0),
        "ui/admin/scheduling/EnhancedSchedulingViewModel.kt" to Counts(2, 0),
        "ui/calls/CallsScreen.kt" to Counts(0, 1),
        "ui/communicate/MessagingScreen.kt" to Counts(0, 1),
        "ui/home/DashboardInsights.kt" to Counts(1, 0),
        "ui/kintales/KinTaleReportScreen.kt" to Counts(0, 1),
        "ui/location/LiveTrackingScreen.kt" to Counts(0, 1),
        "ui/location/RouteViewerScreen.kt" to Counts(0, 1),
        "ui/media/MediaPickerDialog.kt" to Counts(0, 1),
        "util/JoinDate.kt" to Counts(1, 1),
    )
    private fun strip(text: String): String =
        text.replace(Regex("""/\*.*?\*/""", RegexOption.DOT_MATCHES_ALL), "")
            .replace(Regex("""(?m)(^|[^:"\\])//[^\n]*"""), "$1")
    @Test
    fun noNewHandWrittenDateOutsideTheKnownFiles() {
        val roots = listOf("src/main/java").map { File(it) }
        assertTrue("run from the module directory, roots not found", roots.all { it.isDirectory })
        val found = sortedMapOf<String, Counts>()
        for (root in roots) {
            root.walkTopDown().filter { it.isFile && it.extension == "kt" }.forEach { f ->
                val text = strip(f.readText())
                val a = sliceTen.findAll(text).count()
                val b = ownClock.findAll(text).count()
                if (a > 0 || b > 0) found[f.name] = Counts(a, b)
            }
        }
        val expected = known.mapKeys { File(it.key).name }.toSortedMap()
        assertEquals(
            "A stored date or time is printed by hand somewhere. Use AdminTime.stampDay / storedDateTime / date.",
            expected.toString(),
            found.toString(),
        )
    }
}
