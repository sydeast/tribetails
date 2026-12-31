package com.tribetails.auntieos.web.ui
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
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
        "commonMain/kotlin/com/tribetails/auntieos/web/data/InvoiceLedgerCallable.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/activity/ActivityLogScreen.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/booking/BookingScreen.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/directory/JoinDate.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/home/DashboardInsights.kt" to Counts(4, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/invoices/InvoiceComposer.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/invoices/InvoiceDetailStatus.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/invoices/InvoiceFilters.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/invoices/UninvoicedVisitsPicker.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/notifications/NotificationsScreen.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/schedule/BookingDetailModal.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/screens/schedule/ScheduleScreen.kt" to Counts(1, 0),
        "commonMain/kotlin/com/tribetails/auntieos/web/util/Platform.kt" to Counts(1, 0),
    )
    private fun strip(text: String): String =
        text.replace(Regex("""/\*.*?\*/""", RegexOption.DOT_MATCHES_ALL), "")
            .replace(Regex("""(?m)(^|[^:"\\])//[^\n]*"""), "$1")
    @Test
    fun noNewHandWrittenDateOutsideTheKnownFiles() {
        val roots = listOf("src/commonMain", "src/jvmMain").map { File(it) }
        assertTrue(roots.all { it.isDirectory }, "run from the module directory, roots not found")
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
            expected.toString(),
            found.toString(),
            "A stored date or time is printed by hand somewhere. Use AdminTime.stampDay / storedDateTime / date.",
        )
    }
}
