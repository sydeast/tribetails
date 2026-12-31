package com.tribetails.auntieos.web.screens.booking

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.KinCareVisit
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.NotificationEntry
import com.tribetails.auntieos.web.screens.notifications.NotificationsScreen
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.time.Instant

/**
 * #2946: the desktop console offered Book it on an Overnight with no start time
 * and nowhere to set one, so the server refused every one. Its booking step now
 * takes the time for each night, on Bookings and on Notifications.
 */
@OptIn(ExperimentalTestApi::class, kotlin.time.ExperimentalTime::class)
class OvernightStartTimeRenderTest {

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private val now = Instant.parse("2026-10-09T17:00:00Z").toEpochMilliseconds()
    private val nineAtNight = Instant.parse("2026-10-10T02:00:00Z").toEpochMilliseconds().toString()
    private val field = "Overnight on Oct 9, 2026, start time (HH:MM)"

    private fun night(id: String, date: String) = KinCareVisit(
        _id = id,
        path = "families/kf1/bookings/req_o/kinCares/$id",
        kinfolkName = "The Wrens",
        serviceType = "Overnight",
        status = "requested",
        requestedDate = date,
        startTimePending = true,
    )

    private fun seed(vararg nights: KinCareVisit = arrayOf(night("n1", "2026-10-09"))) {
        JvmFirestoreFixtures.businessSettings = BusinessSettings(timeZone = "America/Chicago")
        JvmFirestoreFixtures.kinfolk = listOf(Kinfolk(_id = "kf1", firstName = "Ada", lastName = "Wren"))
        JvmFirestoreFixtures.incomingKinCares = nights.toList()
        JvmFirestoreFixtures.bookingRequests = emptyList()
        JvmFirestoreFixtures.sessions = emptyList()
        JvmFirestoreFixtures.callableResponses = answers
    }

    private val answers = mapOf(
        "listKinRemovalRequests" to """{"requests":[]}""",
        "listRescheduleRequests" to """{"requests":[]}""",
        "listCancelRequests" to """{"requests":[]}""",
        "previewVisitNotification" to """{"willNotify":false,"reason":"household_notices_off","name":null,"channels":[]}""",
        "manageBookingSeries" to """{"ok":true,"affectedVisits":1,"failedVisits":0,"newlyConfirmed":1}""",
    )

    private fun ComposeUiTest.showBookings() {
        setContent {
            CompositionLocalProvider(LocalRequestNow provides { now }) {
                AuntieAppTheme(themeMode = ThemeMode.DARK) { BookingScreen() }
            }
        }
        waitUntil(timeoutMillis = 10_000) { shows("Approve series") }
    }

    private fun ComposeUiTest.openOnBookings() {
        showBookings()
        press("Approve series")
    }

    private fun ComposeUiTest.shows(text: String) =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.type(description: String, value: String) {
        onNode(hasSetTextAction() and hasContentDescription(description)).performTextReplacement(value)
        waitForIdle()
    }

    private fun ComposeUiTest.press(label: String) {
        onNodeWithText(label, useUnmergedTree = true).performClick()
        waitForIdle()
    }

    private fun sent(): List<JsonObject> = JvmFirestoreFixtures.callablePayloads
        .filter { it.first == "manageBookingSeries" && "__warm" !in it.second }
        .map { Json.parseToJsonElement(it.second).jsonObject }

    private fun JsonObject.start(id: String) = this["startTimes"]!!.jsonObject[id]!!.jsonPrimitive.content

    @Test
    fun theStepTakesTheNightsTimeAndSendsIt() = runDesktopComposeUiTest {
        seed()
        openOnBookings()
        assertTrue(shows("Book this request for The Wrens"))
        assertTrue(shows("The night of Oct 9, 2026 will go on the schedule and on the household's portal."))
        onNode(hasText("Set the start time first") and hasClickAction()).assertIsNotEnabled()

        type(field, "21:00")
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { sent().size == 1 }
        assertEquals("APPROVE", sent().single()["action"]!!.jsonPrimitive.content)
        assertEquals(nineAtNight, sent().single().start("n1"))
        waitUntil(timeoutMillis = 10_000) { !shows("Book this request for The Wrens") }
    }

    @Test
    fun everyNightNeedsATime() = runDesktopComposeUiTest {
        seed(night("n1", "2026-10-09"), night("n2", "2026-10-10"))
        openOnBookings()
        onNode(hasText("Set the start times first") and hasClickAction()).assertIsNotEnabled()
        type(field, "21:00")
        onNode(hasText("Set the start times first") and hasClickAction()).assertIsNotEnabled()
        type("Overnight on Oct 10, 2026, start time (HH:MM)", "20:30")
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { sent().size == 1 }
        assertEquals(setOf("n1", "n2"), sent().single()["startTimes"]!!.jsonObject.keys)
    }

    @Test
    fun aTimeThatCannotBeReadOrHasPassedIsNotSent() = runDesktopComposeUiTest {
        seed()
        openOnBookings()
        type(field, "9 pm")
        press("Book it")
        assertTrue(shows(START_TIME_UNREADABLE))
        // 08:00 in Chicago is four hours before now.
        type(field, "08:00")
        assertTrue(!shows(START_TIME_UNREADABLE), "a changed time clears the old problem")
        press("Book it")
        assertTrue(shows(START_TIME_PASSED))
        assertTrue(sent().isEmpty())
    }

    @Test
    fun aClashStaysOnTheStepAndCanBeApprovedOver() = runDesktopComposeUiTest {
        seed()
        JvmFirestoreFixtures.callableErrors = mapOf("manageBookingSeries" to "There is a busy block at that time.")
        JvmFirestoreFixtures.callableErrorCodes = mapOf("manageBookingSeries" to "booking_busy_conflict")
        openOnBookings()
        type(field, "21:00")
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { shows("There is a busy block at that time.") }
        assertTrue(shows("Book this request for The Wrens"), "the step stays open")

        // The other clash comes up on the retry; both overrides then go together.
        JvmFirestoreFixtures.callableErrors = mapOf("manageBookingSeries" to "Another visit overlaps.")
        JvmFirestoreFixtures.callableErrorCodes = mapOf("manageBookingSeries" to "visit_overlap_conflict")
        press("Approve anyway")
        waitUntil(timeoutMillis = 10_000) { shows("Another visit overlaps.") }
        assertEquals("true", sent().last()["overrideBusyConflict"]!!.jsonPrimitive.content)
        assertTrue("overrideVisitConflict" !in sent().last())

        JvmFirestoreFixtures.callableErrors = emptyMap()
        press("Approve anyway")
        waitUntil(timeoutMillis = 10_000) { !shows("Book this request for The Wrens") }
        assertEquals(3, sent().size)
        assertEquals("true", sent().last()["overrideBusyConflict"]!!.jsonPrimitive.content)
        assertEquals("true", sent().last()["overrideVisitConflict"]!!.jsonPrimitive.content)
    }

    @Test
    fun aChangedTimeDropsAnOverrideAlreadyGiven() = runDesktopComposeUiTest {
        seed()
        JvmFirestoreFixtures.callableErrors = mapOf("manageBookingSeries" to "There is a busy block at that time.")
        JvmFirestoreFixtures.callableErrorCodes = mapOf("manageBookingSeries" to "booking_busy_conflict")
        openOnBookings()
        type(field, "21:00")
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { shows("Approve anyway") }
        press("Approve anyway")
        waitUntil(timeoutMillis = 10_000) { sent().size == 2 && shows("Not done") }
        assertTrue(!shows("Approve anyway"), "the same override is not offered twice")

        type(field, "22:00")
        assertTrue(!shows("Not done"))
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { sent().size == 3 }
        assertTrue("overrideBusyConflict" !in sent().last())
    }

    @Test
    fun aClosedDayOffersNoWayPast() = runDesktopComposeUiTest {
        seed()
        JvmFirestoreFixtures.callableErrors = mapOf("manageBookingSeries" to "The business is closed that day.")
        JvmFirestoreFixtures.callableErrorCodes = mapOf("manageBookingSeries" to "company_holiday_conflict")
        openOnBookings()
        type(field, "21:00")
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { shows("The business is closed that day.") }
        assertTrue(!shows("Approve anyway"))
    }

    @Test
    fun aFailedSettingsReadSaysWhichZoneTheTimesAreIn() = runDesktopComposeUiTest {
        seed()
        JvmFirestoreFixtures.businessSettingsError = "offline"
        openOnBookings()
        assertTrue(shows("Using America/Chicago"))
        type(field, "21:00")
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { sent().size == 1 }
        assertEquals(nineAtNight, sent().single().start("n1"))
    }

    @Test
    fun decliningANightAsksForNoTime() = runDesktopComposeUiTest {
        seed()
        showBookings()
        press("Cancel")
        assertTrue(shows("The night of Oct 9, 2026 will not be booked."))
        assertTrue(onAllNodesWithContentDescription(field).fetchSemanticsNodes().isEmpty())
        press("Turn it down")
        waitUntil(timeoutMillis = 10_000) { sent().size == 1 }
        assertTrue("startTimes" !in sent().single())
    }

    @Test
    fun theNotificationRowTakesTheTimeToo() = runDesktopComposeUiTest {
        seed()
        JvmFirestoreFixtures.notifications = listOf(
            NotificationEntry(
                _id = "note1",
                key = "kincare.requested",
                title = "Kinfolk requested a KinCare visit",
                targetType = "booking",
                targetId = "req_o",
                createdAt = "2026-10-08T16:50:00Z",
                data = buildJsonObject { put("kinfolkId", JsonPrimitive("kf1")) },
            ),
        )
        JvmFirestoreFixtures.callableErrors = mapOf("manageBookingSeries" to "There is a busy block at that time.")
        JvmFirestoreFixtures.callableErrorCodes = mapOf("manageBookingSeries" to "booking_busy_conflict")
        setContent {
            CompositionLocalProvider(LocalRequestNow provides { now }) {
                AuntieAppTheme(themeMode = ThemeMode.DARK) { NotificationsScreen(client = FirestoreClient()) }
            }
        }
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithContentDescription("Approve booking", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithContentDescription("Approve booking", useUnmergedTree = true).performClick()
        waitForIdle()
        type(field, "21:00")
        press("Book it")
        waitUntil(timeoutMillis = 10_000) { shows("There is a busy block at that time.") }
        JvmFirestoreFixtures.callableErrors = emptyMap()
        press("Approve anyway")
        waitUntil(timeoutMillis = 10_000) { shows("Request approved.") }
        assertEquals(nineAtNight, sent().last().start("n1"))
        assertEquals("true", sent().last()["overrideBusyConflict"]!!.jsonPrimitive.content)
    }
}
