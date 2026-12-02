@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.home

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.portal.PortalHomeSection
import com.kinfolk.portal.screens.setThemedContent
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * #1909 on the MyTribe app: once Home has drawn, a later read that fails or
 * hangs never takes it back to its loading or failure lines. The web mirror is
 * `Home.keepsDrawn.test.tsx`.
 */
class HomeKeepsDrawnTest {
    private companion object { const val TEST_POLL_MS = 2_000L }

    private val now = kotlin.time.Clock.System.now().toEpochMilliseconds()

    private val onTheWay = buildJsonObject {
        put("id", "v1")
        put("kinfolkId", "3")
        put("batchId", "batch-1")
        put("status", "enRoute")
        put("visitProgress", "enRoute")
        put("serviceType", "visit_30")
        put("serviceLabel", "30 Minute Quick Check")
        put("startTimeMs", now - 4 * 60_000L)
        put("sessionId", "vis_v1")
        put("auntieDisplayName", "Maya")
        put("kinNames", buildJsonArray { add("Biscuit") })
    }

    private fun fake(): FakeFunctionsClient {
        val fake = FakeFunctionsClient()
        fake.stub("getMyBookings", buildJsonObject {
            put("liveVisit", onTheWay)
            put("upcoming", buildJsonArray { add(onTheWay) })
            put("recent", buildJsonArray {})
        })
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("title", "Ball day")
                    put("body", "Buddy chased the ball all afternoon.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                })
            })
        })
        return fake
    }

    @Test
    fun aFollowUpReadThatFails_leavesTheVisitDrawn() = runComposeUiTest {
        val fake = fake()
        setThemedContent { HomeScreen("The Foster", "3", PortalApi(fake), pollMs = TEST_POLL_MS) }
        waitForIdle()
        onNode(hasTestTag(HOME_LIVE_VISIT_TAG) and hasText("On the way to Biscuit", substring = true)).assertIsDisplayed()

        fake.stubError("getMyBookings", IllegalStateException("deadline-exceeded"))
        mainClock.advanceTimeBy(TEST_POLL_MS + 100)
        waitForIdle()

        assertTrue(fake.calls.count { it.first == "getMyBookings" } >= 2, "the follow-up read must have run")
        onNode(hasTestTag(HOME_LIVE_VISIT_TAG) and hasText("On the way to Biscuit", substring = true)).assertIsDisplayed()
        onNode(hasText("30 Minute Quick Check") and !hasTestTag(HOME_LIVE_VISIT_TAG)).assertIsDisplayed()
        onNodeWithText("Loading your schedule…").assertDoesNotExist()
        onNodeWithText("Couldn't load Home").assertDoesNotExist()
    }

    @Test
    fun aTalesReReadThatFails_leavesTheTalesDrawn() = runComposeUiTest {
        val fake = fake()
        var sections by mutableStateOf(emptyList<PortalHomeSection>())
        setThemedContent { HomeScreen("The Foster", "3", PortalApi(fake), sections = sections, pollMs = TEST_POLL_MS) }
        waitForIdle()
        onNodeWithText("Buddy chased the ball all afternoon.").assertIsDisplayed()

        // The office changes the tales limit: Home reads the tales again, and that read fails.
        fake.stubError("getMyKinTales", IllegalStateException("deadline-exceeded"))
        sections = listOf(
            PortalHomeSection("upNext"),
            PortalHomeSection("tales", enabled = true, limit = 2),
        )
        waitForIdle()

        assertTrue(fake.calls.count { it.first == "getMyKinTales" } >= 2, "the re-read must have run")
        onNodeWithText("Buddy chased the ball all afternoon.").assertIsDisplayed()
        onNodeWithText("KinTales unavailable").assertDoesNotExist()
        onNodeWithText("Loading recent KinTales…").assertDoesNotExist()
    }

    @Test
    fun aFirstReadThatFails_withNothingDrawn_stillSaysSo() = runComposeUiTest {
        val fake = fake()
        fake.stubError("getMyKinTales", IllegalStateException("tales down"))
        setThemedContent { HomeScreen("The Foster", "3", PortalApi(fake), pollMs = TEST_POLL_MS) }
        waitForIdle()
        onNodeWithText("KinTales unavailable").assertIsDisplayed()
    }
}
