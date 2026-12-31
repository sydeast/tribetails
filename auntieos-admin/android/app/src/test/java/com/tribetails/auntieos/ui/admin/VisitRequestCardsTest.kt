package com.tribetails.auntieos.ui.admin

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.tribetails.auntieos.data.contracts.CancelRequestDto
import com.tribetails.auntieos.data.contracts.RescheduleRequestDto
import com.tribetails.auntieos.data.repository.IncomingKinCare
import com.tribetails.auntieos.ui.admin.scheduling.LocalBusinessZone
import com.tribetails.auntieos.ui.admin.scheduling.VisitRequestRow
import com.tribetails.auntieos.ui.admin.scheduling.groupIncomingBySeries
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import com.tribetails.auntieos.domain.HouseholdNoticePreview
import com.tribetails.auntieos.ui.admin.scheduling.LocalHouseholdNoticeAsk
import com.tribetails.auntieos.ui.admin.scheduling.LocalRequestClock
import java.time.Clock
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #1577: the QA walk could not safely answer a request it had not made itself.
 * The cards named the service and never the household, the card body did not
 * open, and Accept fired in one tap without saying who it was for. These mount
 * the two request cards and drive them the way an operator does.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w1080dp-h4000dp-xhdpi")
class VisitRequestCardsTest {

    @get:Rule
    val rule = createComposeRule()

    private val zone = ZoneId.of("America/Chicago")

    /** Before every time in these fixtures; a test moves it past them. */
    private var clock: Clock = Clock.fixed(Instant.parse("2026-08-01T12:00:00Z"), ZoneOffset.UTC)

    /** What the server says about who a notice reaches: notices to households are off. */
    private val asked = mutableListOf<Pair<String, String>>()
    private var preview: HouseholdNoticePreview =
        HouseholdNoticePreview.Ready(willNotify = false, reason = "household_notices_off", name = null, channels = emptyList())
    private val ask: suspend (String, String) -> HouseholdNoticePreview = { family, key -> asked += family to key; preview }

    private val reschedule = VisitRequestRow.Reschedule(
        RescheduleRequestDto(
            kinfolkId = "fam-1",
            batchId = "b1",
            visitId = "v1",
            kinfolkName = "The Wrens",
            title = "Morning drop-in",
            serviceType = "Drop-in Visit",
            kinNames = listOf("Biscuit"), kinIds = emptyList(),
            status = "confirmed",
            currentStartTimeMs = 1_790_000_000_000L,
            currentEndTimeMs = null,
            proposedStartTimeMs = 1_790_100_000_000L,
            proposedEndTimeMs = null, currentWindow = null, proposedWindow = null,
            reason = "Flight moved",
            requestedAtMs = 1_789_000_000_000L,
        ),
    )

    private val cancel = VisitRequestRow.Cancel(
        CancelRequestDto(
            kinfolkId = "fam-2",
            batchId = "b2",
            visitId = "v2",
            kinfolkName = "The Devlins",
            title = "Evening sit",
            serviceType = "Pet Sitting",
            kinNames = listOf("Nutmeg"), kinIds = emptyList(),
            status = "confirmed",
            startTimeMs = 1_790_000_000_000L,
            endTimeMs = null,
            reason = "We are away",
            requestedAtMs = 1_789_000_000_000L,
        ),
    )

    private fun mountRow(row: VisitRequestRow, resolved: MutableList<String>) {
        rule.setContent {
            AuntieOSTheme {
                CompositionLocalProvider(
                    LocalBusinessZone provides zone,
                    LocalRequestClock provides clock,
                    LocalHouseholdNoticeAsk provides ask,
                ) {
                    VisitRequestRowCard(
                        row = row,
                        inFlight = false,
                        actionsLocked = false,
                        onResolve = { decision, _ -> resolved += decision },
                    )
                }
            }
        }
    }

    @Test
    fun theCardIsTitledWithTheHousehold() {
        mountRow(reschedule, mutableListOf())
        rule.onNodeWithText("The Wrens").assertExists()
        rule.onNodeWithText("Morning drop-in · Biscuit").assertExists()
    }

    @Test
    fun acceptAsksFirstAndTheConfirmNamesTheHousehold() {
        val resolved = mutableListOf<String>()
        mountRow(reschedule, resolved)

        rule.onNodeWithText("Move the visit").performClick()
        rule.onNodeWithText("Move this visit for The Wrens").assertExists()
        // Nothing is sent until the operator confirms.
        assertEquals(emptyList<String>(), resolved)

        rule.onAllNodesWithText("Move the visit")[1].performClick()
        rule.waitForIdle()
        assertEquals(listOf("accept"), resolved)
    }

    @Test
    fun declineIsHeadedWithTheHousehold() {
        mountRow(cancel, mutableListOf())
        rule.onNodeWithText("Decline").performClick()
        rule.onNodeWithText("Keep this visit for The Devlins").assertExists()
    }

    @Test
    fun theCardBodyOpensTheRequest() {
        mountRow(cancel, mutableListOf())
        rule.onNodeWithText("Evening sit · Nutmeg").performClick()
        rule.onNodeWithText("Cancel request from The Devlins").assertExists()
        // The reason shows on the card and again in the opened request.
        rule.onAllNodesWithText("We are away").assertCountEquals(2)
    }

    @Test
    fun anIncomingRequestOpensWithItsNotesAndConfirmsByHousehold() {
        val series = groupIncomingBySeries(
            listOf(
                IncomingKinCare(
                    familyId = "kf1", batchId = "b1", visitId = "v1", kinfolkId = "kf1",
                    kinfolkName = "The Rowans", serviceType = "Dog Walk",
                    startTime = "2026-12-03T15:00:00Z", status = "requested", kinNames = listOf("Rex"),
                ),
            ),
        ).single()
        var approved = 0
        rule.setContent {
            AuntieOSTheme {
                CompositionLocalProvider(
                    LocalBusinessZone provides zone,
                    LocalRequestClock provides clock,
                    LocalHouseholdNoticeAsk provides ask,
                ) {
                    IncomingSeriesRow(
                        series = series,
                        inFlight = false,
                        actionsLocked = false,
                        startTimes = emptyMap(),
                        onSetStartTime = { _, _ -> },
                        onApprove = { approved += 1 },
                        onCancel = {},
                        loadNotes = { Result.success("Gate code 1234") },
                    )
                }
            }
        }

        rule.onNodeWithText("The Rowans").performClick()
        rule.onNodeWithText("New request from The Rowans").assertExists()
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Gate code 1234").fetchSemanticsNodes().isNotEmpty() }

        rule.onNodeWithText("Approve").performClick()
        rule.onNodeWithText("Book this request for The Rowans").assertExists()
        assertEquals(0, approved)
        rule.onNodeWithText("Book it").performClick()
        rule.waitForIdle()
        assertEquals(1, approved)
    }

    // #2030: the confirm step takes a note for the household and hands it over.
    @Test
    fun theConfirmStepCarriesTheNoteForTheHousehold() {
        val series = groupIncomingBySeries(
            listOf(
                IncomingKinCare(
                    familyId = "kf1", batchId = "b1", visitId = "v1", kinfolkId = "kf1",
                    kinfolkName = "The Rowans", serviceType = "Dog Walk",
                    startTime = "2026-12-03T15:00:00Z", status = "requested", kinNames = listOf("Rex"),
                ),
            ),
        ).single()
        val approved = mutableListOf<String>()
        val declined = mutableListOf<String>()
        rule.setContent {
            AuntieOSTheme {
                CompositionLocalProvider(
                    LocalBusinessZone provides zone,
                    LocalRequestClock provides clock,
                    LocalHouseholdNoticeAsk provides ask,
                ) {
                    IncomingSeriesRow(
                        series = series,
                        inFlight = false,
                        actionsLocked = false,
                        startTimes = emptyMap(),
                        onSetStartTime = { _, _ -> },
                        onApprove = { approved += it },
                        onCancel = { declined += it },
                    )
                }
            }
        }
        rule.onNodeWithText("Approve series").performClick()
        rule.onNodeWithText("NOTE FOR THE HOUSEHOLD (OPTIONAL)").assertExists()
        rule.onNodeWithTag("householdNote").performTextInput("  Booked. Bring the spare key.  ")
        rule.onNodeWithText("Book it").performClick()
        rule.waitForIdle()
        assertEquals(listOf("Booked. Bring the spare key."), approved)
        // A fresh confirm starts blank: the approval's note never rides a decline.
        rule.onNodeWithText("Cancel").performClick()
        rule.onNodeWithText("ANYTHING TO ADD FOR THE HOUSEHOLD (OPTIONAL)").assertExists()
        rule.onNodeWithText("Booked. Bring the spare key.").assertDoesNotExist()
        rule.onNodeWithTag("householdNote").performTextInput("We are full that week.")
        rule.onNodeWithText("Turn it down").performClick()
        rule.waitForIdle()
        assertEquals(listOf("We are full that week."), declined)
    }
    // #2028: a notification's Open lands with this request's sheet already open,
    // and says so once, so coming back later does not open it again.
    @Test
    fun aRequestOpenedFromANotificationArrivesWithItsSheetOpen() {
        val series = groupIncomingBySeries(
            listOf(
                IncomingKinCare(
                    familyId = "kf1", batchId = "b1", visitId = "v1", kinfolkId = "kf1",
                    kinfolkName = "The Rowans", serviceType = "Dog Walk",
                    startTime = "2026-12-03T15:00:00Z", status = "requested", kinNames = listOf("Rex"),
                ),
            ),
        ).single()
        var opened = 0
        rule.setContent {
            AuntieOSTheme {
                CompositionLocalProvider(
                    LocalBusinessZone provides zone,
                    LocalRequestClock provides clock,
                    LocalHouseholdNoticeAsk provides ask,
                ) {
                    IncomingSeriesRow(
                        series = series,
                        inFlight = false,
                        actionsLocked = false,
                        startTimes = emptyMap(),
                        onSetStartTime = { _, _ -> },
                        onApprove = {},
                        onCancel = {},
                        openDetailOnArrival = true,
                        onDetailOpened = { opened += 1 },
                    )
                }
            }
        }
        rule.onNodeWithText("New request from The Rowans").assertExists()
        rule.waitForIdle()
        assertEquals(1, opened)
    }
    // #1875: the confirm step names the date it answers, not only the household.
    @Test
    fun theConfirmStepNamesTheDates() {
        val series = groupIncomingBySeries(
            listOf(
                IncomingKinCare(
                    familyId = "kf1", batchId = "b1", visitId = "v1", kinfolkId = "kf1",
                    kinfolkName = "The Rowans", serviceType = "Dog Walk",
                    startTime = "2026-12-03T15:00:00Z", status = "requested", kinNames = listOf("Rex"),
                ),
            ),
        ).single()
        rule.setContent {
            AuntieOSTheme {
                CompositionLocalProvider(
                    LocalBusinessZone provides zone,
                    LocalRequestClock provides clock,
                    LocalHouseholdNoticeAsk provides ask,
                ) {
                    IncomingSeriesRow(
                        series = series,
                        inFlight = false,
                        actionsLocked = false,
                        startTimes = emptyMap(),
                        onSetStartTime = { _, _ -> },
                        onApprove = {},
                        onCancel = {},
                    )
                }
            }
        }
        rule.onNodeWithText("Cancel").performClick()
        rule.onNodeWithText("Dec 3, 2026 09:00").assertExists()
        rule.onNodeWithText("Nothing will be booked.").assertExists()
        // #2919: notices to households are off, so the step says nobody will be told.
        rule.onNodeWithText("Nobody will be told: notices to households are off in Settings.").assertExists()
        assertEquals(listOf("kf1" to "kincare.request.declined"), asked)
    }
    private fun visit(id: String, start: String) = IncomingKinCare(
        familyId = "kf1", batchId = "b1", visitId = id, kinfolkId = "kf1",
        kinfolkName = "The Rowans", serviceType = "Dog Walk", startTime = start, status = "requested",
    )
    private fun mountSeries(
        visits: List<IncomingKinCare>,
        answers: MutableList<String> = mutableListOf(),
        picks: Map<String, LocalTime> = emptyMap(),
    ) {
        val series = groupIncomingBySeries(visits).single()
        rule.setContent {
            AuntieOSTheme {
                CompositionLocalProvider(
                    LocalBusinessZone provides zone,
                    LocalRequestClock provides clock,
                    LocalHouseholdNoticeAsk provides ask,
                ) {
                    IncomingSeriesRow(
                        series = series,
                        inFlight = false,
                        actionsLocked = false,
                        startTimes = picks,
                        onSetStartTime = { _, _ -> },
                        onApprove = { answers += "approve" },
                        onCancel = { answers += "decline" },
                    )
                }
            }
        }
    }
    // #2919: before Book it, who will be told and how, or that nobody will be.
    @Test
    fun bookItSaysWhoWillBeToldBeforeItIsPressed() {
        preview = HouseholdNoticePreview.Ready(willNotify = true, reason = null, name = "The Rowans", channels = listOf("email", "sms"))
        mountSeries(listOf(visit("v1", "2026-12-03T15:00:00Z")))
        rule.onNodeWithText("Approve series").performClick()
        rule.onNodeWithText("The Rowans will get an email and a text.").assertExists()
        assertEquals(listOf("kf1" to "kincare.booking.confirm"), asked)
    }

    @Test
    fun whenTheServerCannotBeAskedTheStepClaimsNothing() {
        preview = HouseholdNoticePreview.Unknown
        mountSeries(listOf(visit("v1", "2026-12-03T15:00:00Z")))
        rule.onNodeWithText("Cancel").performClick()
        rule.onNodeWithText("Nothing will be booked.").assertExists()
        rule.onNodeWithText("told", substring = true).assertDoesNotExist()
    }
    // #2907: a request whose time has gone by is marked, and only a decline is offered.
    @Test
    fun aPassedRequestIsMarkedAndCanOnlyBeDeclined() {
        clock = Clock.fixed(Instant.parse("2026-12-03T15:00:01Z"), ZoneOffset.UTC)
        val answers = mutableListOf<String>()
        mountSeries(listOf(visit("v1", "2026-12-03T15:00:00Z")), answers)
        rule.onNodeWithText("Time passed").assertExists()
        rule.onNodeWithText("This can no longer be accepted").assertExists()
        rule.onNodeWithText("The time this request asked for has passed", substring = true).assertExists()
        rule.onNodeWithText("Approve series").assertDoesNotExist()
        rule.onNodeWithText("Decline").performClick()
        rule.onNodeWithText("Turn it down").performClick()
        rule.waitForIdle()
        assertEquals(listOf("decline"), answers)
    }

    @Test
    fun aStartExactlyNowCanStillBeBooked() {
        clock = Clock.fixed(Instant.parse("2026-12-03T15:00:00Z"), ZoneOffset.UTC)
        mountSeries(listOf(visit("v1", "2026-12-03T15:00:00Z")))
        rule.onNodeWithText("Approve series").assertExists()
        rule.onNodeWithText("Time passed").assertDoesNotExist()
    }

    @Test
    fun aSeriesWithSomeDatesGoneSaysHowManyAndWhich() {
        clock = Clock.fixed(Instant.parse("2026-12-04T00:00:00Z"), ZoneOffset.UTC)
        mountSeries(listOf(visit("v1", "2026-12-03T15:00:00Z"), visit("v2", "2026-12-05T15:00:00Z"), visit("v3", "2026-12-06T15:00:00Z")))
        rule.onNodeWithText("1 of 3 visits passed").assertExists()
        rule.onNodeWithText("Approve series").assertDoesNotExist()
        rule.onNodeWithText("The Rowans").performClick()
        rule.onNodeWithText("Dec 3, 2026 09:00 · Passed", substring = true).assertExists()
        rule.onNodeWithText("Approve").assertDoesNotExist()
        rule.onAllNodesWithText(
            "1 of the 3 visits in this request has passed, so it cannot be booked. Decline it, then use New request for the dates still ahead.",
        ).assertCountEquals(2)
    }
    // #2907: the time can pass while the booking step is open; it turns into the decline.
    @Test
    fun theBookingStepTurnsIntoTheDeclineWhenTheTimePasses() {
        val start = Instant.parse("2026-12-03T15:00:00Z")
        var now = start.minusSeconds(5)
        clock = object : Clock() {
            override fun getZone(): ZoneId = ZoneOffset.UTC
            override fun withZone(zone: ZoneId): Clock = this
            override fun instant(): Instant = now
        }
        val answers = mutableListOf<String>()
        mountSeries(listOf(visit("v1", "2026-12-03T15:00:00Z")), answers)
        rule.onNodeWithText("Approve series").performClick()
        rule.onNodeWithText("Book it").assertExists()
        now = start.plusSeconds(60)
        rule.mainClock.advanceTimeBy(31_000)
        rule.waitForIdle()
        rule.onNodeWithText("Book it").assertDoesNotExist()
        rule.onNodeWithText("Decline it").performClick()
        rule.onNodeWithText("Turn it down").performClick()
        rule.waitForIdle()
        assertEquals(listOf("decline"), answers)
    }

    @Test
    fun aPickedStartAlreadyGoneByHoldsTheApproval() {
        clock = Clock.fixed(Instant.parse("2026-12-04T02:00:00Z"), ZoneOffset.UTC) // 20:00 on Dec 3 in Chicago
        val night = visit("n1", "").copy(serviceType = "Overnight", startTimePending = true, requestedDate = "2026-12-03")
        mountSeries(listOf(night), picks = mapOf("kf1/b1/n1" to LocalTime.of(19, 0)))
        rule.onNodeWithText("That start time has already passed. Pick a time still ahead.").assertExists()
        rule.onNodeWithText("Approve series").assertIsNotEnabled()
    }
    // #2907: a proposed new time that has gone by.
    @Test
    fun aPassedMoveCanOnlyBeDeclined() {
        clock = Clock.fixed(Instant.ofEpochMilli(1_790_100_000_001L), ZoneOffset.UTC)
        val resolved = mutableListOf<String>()
        mountRow(reschedule, resolved)
        rule.onNodeWithText("Time passed").assertExists()
        rule.onNodeWithText("Move the visit").assertDoesNotExist()
        rule.onNodeWithText("You can move it to another time from the booking.", substring = true).assertExists()
        rule.onNodeWithText("Decline").performClick()
        rule.onNodeWithText("No notice goes to The Wrens for this.").assertExists()
        rule.onNodeWithText("Send the decline").performClick()
        rule.waitForIdle()
        assertEquals(listOf("decline"), resolved)
        assertEquals(emptyList<Pair<String, String>>(), asked)
    }

    @Test
    fun acceptingACancellationSaysWhoWillBeTold() {
        mountRow(cancel, mutableListOf())
        rule.onNodeWithText("Cancel the visit").performClick()
        rule.onNodeWithText("Nobody will be told: notices to households are off in Settings.").assertExists()
        assertEquals(listOf("fam-2" to "kincare.booking.cancel"), asked)
    }
}
