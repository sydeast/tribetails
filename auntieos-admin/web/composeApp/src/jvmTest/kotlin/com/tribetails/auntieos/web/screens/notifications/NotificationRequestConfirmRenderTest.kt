package com.tribetails.auntieos.web.screens.notifications

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ComposeUiTest
import com.tribetails.auntieos.web.screens.booking.LocalRequestNow
import kotlin.time.Instant
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.KinCareVisit
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.NotificationEntry
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #1875: one press of Deny on a waiting request's row declined it and told the
 * household, with no confirm. The press now opens the confirm step (household,
 * day, who will be told, note box) and nothing is sent until it is confirmed.
 * #2069: an old unstamped row the queue does not hold offers no decision.
 * #2028: Open on a request row hands back the household and request id.
 */
@OptIn(ExperimentalTestApi::class, kotlin.time.ExperimentalTime::class)
class NotificationRequestConfirmRenderTest {

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private fun request(id: String, batchId: String) = NotificationEntry(
        _id = id,
        key = "kincare.requested",
        title = "Kinfolk requested a KinCare visit",
        targetType = "booking",
        targetId = batchId,
        createdAt = "2026-11-12T16:50:00Z",
        data = buildJsonObject { put("kinfolkId", JsonPrimitive("kf1")) },
    )

    private fun seed(vararg rows: NotificationEntry) {
        JvmFirestoreFixtures.notifications = rows.toList()
        JvmFirestoreFixtures.businessSettings = BusinessSettings(timeZone = "America/Chicago")
        JvmFirestoreFixtures.kinfolk = listOf(Kinfolk(_id = "kf1", firstName = "Ada", lastName = "Wren"))
        JvmFirestoreFixtures.incomingKinCares = listOf(
            KinCareVisit(
                _id = "v1",
                path = "families/kf1/bookings/req_new/kinCares/v1",
                kinfolkName = "The Wrens",
                startTime = "2026-11-19T17:00:00Z",
                status = "requested",
            ),
        )
    }

    @Test
    fun denyOpensAConfirmAndSendsNothingUntilConfirmed() = runDesktopComposeUiTest {
        seed(request("n1", "req_new"))
        JvmFirestoreFixtures.callableResponses =
            mapOf("manageBookingSeries" to """{"ok":true,"action":"CANCEL","batchId":"req_new","affectedVisits":1,"failedVisits":0,"householdNotified":false,"notice":{"told":false,"reason":"household_notices_off","name":null,"channels":[]}}""",
                "previewVisitNotification" to """{"willNotify":false,"reason":"household_notices_off","name":null,"channels":[]}""")
        show()

        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithContentDescription("Deny booking", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithContentDescription("Deny booking", useUnmergedTree = true).performClick()
        waitForIdle()

        onNodeWithText("Turn down this request from The Wrens", useUnmergedTree = true).assertExists()
        onNodeWithText("Nov 19, 2026 11:00 will not be booked.", useUnmergedTree = true).assertExists()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Nobody will be told: notices to households are off in Settings.", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithText("Anything to add for the household (optional)", ignoreCase = true, useUnmergedTree = true).assertExists()
        assertTrue(JvmFirestoreFixtures.callablePayloads.none { it.first == "manageBookingSeries" && "__warm" !in it.second }, "nothing is sent on the row press")

        onNodeWithText("Turn it down", useUnmergedTree = true).performClick()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Request declined. Nobody was told: notices to households are off in Settings.", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        assertEquals(1, JvmFirestoreFixtures.callablePayloads.count { it.first == "manageBookingSeries" && "__warm" !in it.second })
    }

    /** Before the request's visit; a test moves it past. */
    private var now = Instant.parse("2026-11-12T17:00:00Z").toEpochMilliseconds()

    private fun ComposeUiTest.show(ownUid: String = "") {
        setContent {
            CompositionLocalProvider(LocalRequestNow provides { now }) {
                AuntieAppTheme(themeMode = ThemeMode.DARK) { NotificationsScreen(client = FirestoreClient(), ownUid = ownUid) }
            }
        }
    }

    // #2907: a request whose time has gone by carries the mark and offers only Deny.
    @Test
    fun aPassedRequestIsMarkedAndOffersNoApprove() = runDesktopComposeUiTest {
        seed(request("n1", "req_new"))
        now = Instant.parse("2026-11-19T17:00:01Z").toEpochMilliseconds()
        show()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Time passed", ignoreCase = true, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        assertTrue(onAllNodesWithContentDescription("Approve booking", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        onNodeWithContentDescription("Deny booking", useUnmergedTree = true).assertExists()
    }

    @Test
    fun neverMindSendsNothing() = runDesktopComposeUiTest {
        seed(request("n1", "req_new"))
        show()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithContentDescription("Approve booking", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithContentDescription("Approve booking", useUnmergedTree = true).performClick()
        waitForIdle()
        onNodeWithText("Book this request for The Wrens", useUnmergedTree = true).assertExists()
        onNodeWithText("Never mind", useUnmergedTree = true).performClick()
        waitForIdle()
        onNodeWithText("Book this request for The Wrens", useUnmergedTree = true).assertDoesNotExist()
        assertTrue(JvmFirestoreFixtures.callablePayloads.none { it.first == "manageBookingSeries" && "__warm" !in it.second })
    }

    @Test
    fun anOldRowTheQueueDoesNotHoldOffersNoDecision() = runDesktopComposeUiTest {
        seed(request("n2", "req_august"))
        show()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Answered", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        assertTrue(onAllNodesWithContentDescription("Approve booking", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertTrue(onAllNodesWithContentDescription("Deny booking", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        onNodeWithContentDescription("Open linked item", useUnmergedTree = true).assertExists()
    }

    // #2944: the older notice comes first here, so the screen has to pick the newest itself.
    @Test
    fun aRequestWithTwoNoticesIsListedOnceAsTheNewest() = runDesktopComposeUiTest {
        seed(
            request("n0", "req_new").copy(title = "An earlier notice", createdAt = "2026-11-11T16:50:00Z"),
            request("n1", "req_new"),
        )
        setContent { AuntieAppTheme(themeMode = ThemeMode.DARK) { NotificationsScreen(client = FirestoreClient()) } }
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithContentDescription("Approve booking", useUnmergedTree = true).fetchSemanticsNodes().size == 2
        }
        onAllNodesWithText("Needs a decision", ignoreCase = true)[0].performClick()
        waitForIdle()
        assertEquals(1, onAllNodesWithContentDescription("Approve booking", useUnmergedTree = true).fetchSemanticsNodes().size)
        assertEquals(1, onAllNodesWithContentDescription("Deny booking", useUnmergedTree = true).fetchSemanticsNodes().size)
        onNodeWithText("Kinfolk requested a KinCare visit", useUnmergedTree = true).assertExists()
        onNodeWithText("An earlier notice", useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun openOnARequestRowHandsBackTheHouseholdAndRequest() = runDesktopComposeUiTest {
        seed(request("n1", "req_new"))
        var opened: Pair<String, String>? = null
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                NotificationsScreen(client = FirestoreClient(), onOpenVisitRequest = { k, b -> opened = k to b })
            }
        }
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithContentDescription("Open linked item", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithContentDescription("Open linked item", useUnmergedTree = true).performClick()
        waitForIdle()
        assertEquals("kf1" to "req_new", opened)
    }

    // #2367: an office copy of a booking confirmation names the whole booking.
    @Test
    fun openOnABookingConfirmationHandsBackTheHouseholdAndBookingNotAVisit() = runDesktopComposeUiTest {
        val confirm = NotificationEntry(
            _id = "n9",
            key = "kincare.booking.confirm",
            title = "Your KinCare booking is confirmed",
            targetType = "booking",
            targetId = "b_booked",
            createdAt = "2026-11-12T16:50:00Z",
            data = buildJsonObject {
                put("kinfolkId", JsonPrimitive("kf1"))
                put("batchId", JsonPrimitive("b_booked"))
            },
        )
        seed(confirm)
        var opened: Pair<String, String>? = null
        var target: Pair<String, String>? = null
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                NotificationsScreen(
                    client = FirestoreClient(),
                    onOpenVisitRequest = { k, b -> opened = k to b },
                    onOpenTarget = { t, i -> target = t to i },
                )
            }
        }
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithContentDescription("Open linked item", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithContentDescription("Open linked item", useUnmergedTree = true).performClick()
        waitForIdle()
        assertEquals("kf1" to "b_booked", opened)
        assertEquals(null, target)
    }

    // #2907: a passed request with no notice of its own carries the mark too.
    @Test
    fun aPassedRequestWithNoNoticeIsMarkedAndOffersNoApprove() = runDesktopComposeUiTest {
        seed()
        now = Instant.parse("2026-11-19T17:00:01Z").toEpochMilliseconds()
        show()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Needs a decision", ignoreCase = true).fetchSemanticsNodes().isNotEmpty()
        }
        onAllNodesWithText("Needs a decision", ignoreCase = true)[0].performClick()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Time passed", ignoreCase = true, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        onNodeWithText("Approve", useUnmergedTree = true).assertDoesNotExist()
        onNodeWithText("Deny", useUnmergedTree = true).assertExists()
    }

    // #2910: the account the walk used had no notices at all while requests waited.
    @Test
    fun withNoNoticesTheWaitingRequestIsStillListedAndAnswered() = runDesktopComposeUiTest {
        seed()
        JvmFirestoreFixtures.callableResponses = mapOf(
            "manageBookingSeries" to """{"ok":true,"action":"APPROVE","batchId":"req_new","affectedVisits":1,"failedVisits":0}""",
            "listBusinessAdmins" to """{"members":[{"uid":"staff-9","displayName":"Auntie Nora"}],"source":"roster"}""",
        )
        show(ownUid = "staff-1")
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Office notices go to Auntie Nora, not to this account.", useUnmergedTree = true)
                .fetchSemanticsNodes().isNotEmpty()
        }
        onAllNodesWithText("Needs a decision", ignoreCase = true)[0].performClick()
        waitForIdle()
        onNodeWithText("The Wrens", useUnmergedTree = true).assertExists()
        onNodeWithText("Nothing is waiting on a decision.", useUnmergedTree = true).assertDoesNotExist()
        onNodeWithText("Approve", useUnmergedTree = true).performClick()
        waitForIdle()
        onNodeWithText("Book this request for The Wrens", useUnmergedTree = true).assertExists()
        onNodeWithText("Book it", useUnmergedTree = true).performClick()
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("Request approved.", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        }
        assertEquals(1, JvmFirestoreFixtures.callablePayloads.count { it.first == "manageBookingSeries" && "__warm" !in it.second })
        // Answered here, so it leaves the list at once.
        onNodeWithText("Nothing is waiting on a decision.", useUnmergedTree = true).assertExists()
    }
}
