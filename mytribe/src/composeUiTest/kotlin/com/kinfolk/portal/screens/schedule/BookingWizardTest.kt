@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.schedule

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.runComposeUiTest
import kotlinx.datetime.toInstant
import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.screens.setThemedContent
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.time.Clock

/** Month header the picker prints for [d]'s month, e.g. "August 2026". */
private fun monthHeading(d: LocalDate): String {
    val names = listOf(
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    )
    return "${names[d.month.ordinal]} ${d.year}"
}

/** Step 1 (all Kin) -> step 2 (add a KinCare) -> step 3 (the date picker). */
private fun ComposeUiTest.goToStep3() {
    waitForIdle()
    onNodeWithText("Next").performScrollTo().performClick()
    waitForIdle()
    onNodeWithText("Auntie's In").performClick()
    onNodeWithText("Next").performScrollTo().performClick()
    waitForIdle()
}

/**
 * Taps the 10th of next month, which is always a bookable future date whatever
 * today is. Day numbers 1-5 collide with the step indicator, hence the 10th.
 *
 * #2613: a month that needs six calendar rows (January 2027 starts on a
 * Friday) pushes the Next button below the test window, where a bare
 * performClick lands on nothing and the wizard stays on Dates. Every Next tap
 * in these tests scrolls to the button first, as a household would.
 */
private fun ComposeUiTest.pickTenthOfNextMonth() {
    onNodeWithContentDescription("Next month").performClick()
    waitForIdle()
    onNodeWithText("10").performClick()
    waitForIdle()
}

class BookingWizardTest {

    private fun stubKinAndServices(fake: FakeFunctionsClient) {
        // #2211: a policy read that fails stops the wizard, so every test names its business's policy.
        fake.stub("getBookingPolicy", buildJsonObject {
            put("allowTimeBlockBooking", false)
            put("allowSpecificTimeBooking", true)
            put("defaultBookingMode", "SPECIFIC_TIME")
            put("timeBlocks", buildJsonArray {})
        })
        fake.stub("getMyKin", buildJsonObject {
            put("kin", buildJsonArray {
                add(buildJsonObject {
                    put("id", "k1"); put("name", "Buddy"); put("status", "active")
                })
                add(buildJsonObject {
                    put("id", "k2"); put("name", "Willow"); put("status", "active")
                })
            })
        })
        fake.stub("getServiceCatalog", buildJsonObject {
            put("services", buildJsonArray {
                add(buildJsonObject {
                    put("id", "s1"); put("name", "Auntie's In")
                    put("category", "Held Down at Home"); put("priceMinCents", 1500L); put("priceMaxCents", 8000L)
                })
                add(buildJsonObject {
                    put("id", "s2"); put("name", "Overnight Stays")
                    put("category", "Held Down at Home"); put("priceCents", 15000L); put("isOvernight", true)
                })
            })
        })
    }

    @Test
    fun step1_defaultsToAllKinAndAllowsAdvance() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(
                kinfolkId = "3",
                portalApi = PortalApi(fake),
                onClose = {},
                onComplete = {},
            )
        }
        waitForIdle()
        onNodeWithText("All Kin in this home").assertIsDisplayed()
        onNodeWithText("Next").assertIsEnabled()
    }

    // #1822 / #1862, operator ruling 2026-11-12: every booking covers every Kin.
    // Step 1 names them and has no picker unless the office switched choosing on.
    @Test
    fun step1_namesEveryKinAndOffersNothingToTick() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        fake.stub("getHouseholdKinRoster", buildJsonObject {
            put("kin", buildJsonArray {
                add(buildJsonObject { put("id", "k1"); put("name", "Buddy") })
                add(buildJsonObject { put("id", "k2"); put("name", "Willow") })
            })
            put("chooseKin", false)
        })
        setThemedContent {
            BookingWizardScreen(
                kinfolkId = "3",
                portalApi = PortalApi(fake),
                onClose = {},
                onComplete = {},
            )
        }
        waitForIdle()
        onNodeWithText("Kin on this booking").assertIsDisplayed()
        onNodeWithText("Buddy, Willow").assertIsDisplayed()
        check(onAllNodesWithText("Choose specific Kin").fetchSemanticsNodes().isEmpty())
        check(onAllNodesWithText("Buddy").fetchSemanticsNodes().isEmpty()) { "no tick row per Kin while choosing is off" }
        onNodeWithText("Next").assertIsEnabled()
    }

    @Test
    fun step1_withChoosingOn_everyKinStartsTickedAndNoneLeftBlocksNext() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        fake.stub("getHouseholdKinRoster", buildJsonObject {
            put("kin", buildJsonArray {
                add(buildJsonObject { put("id", "k1"); put("name", "Buddy") })
                add(buildJsonObject { put("id", "k2"); put("name", "Willow") })
            })
            put("chooseKin", true)
        })
        setThemedContent {
            BookingWizardScreen(
                kinfolkId = "3",
                portalApi = PortalApi(fake),
                onClose = {},
                onComplete = {},
            )
        }
        waitForIdle()
        onNodeWithText("Select Kin").assertIsDisplayed()
        onNodeWithText("Next").assertIsEnabled()
        onNodeWithText("Buddy").performClick()
        waitForIdle()
        onNodeWithText("Next").assertIsEnabled()
        onNodeWithText("Willow").performClick()
        waitForIdle()
        onNodeWithText("Tick at least one Kin to go on.").assertIsDisplayed()
        onNodeWithText("Next").assertIsNotEnabled()
        onNodeWithText("Buddy").performClick()
        waitForIdle()
        onNodeWithText("Next").assertIsEnabled()
    }

    @Test
    fun step1_whenTheServerCannotSay_opensOnTheHouseholdsOwnKinWithNothingToTick() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        fake.stubError("getHouseholdKinRoster", IllegalStateException("internal"))
        setThemedContent {
            BookingWizardScreen(
                kinfolkId = "3",
                portalApi = PortalApi(fake),
                onClose = {},
                onComplete = {},
            )
        }
        waitForIdle()
        onNodeWithText("Kin on this booking").assertIsDisplayed()
        onNodeWithText("Buddy, Willow").assertIsDisplayed()
        onNodeWithText("Next").assertIsEnabled()
    }

    @Test
    fun step2_listsServicesAndAdvances() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(
                kinfolkId = "3",
                portalApi = PortalApi(fake),
                onClose = {},
                onComplete = {},
            )
        }
        waitForIdle()
        // Step 1 default = all kin → Next enabled immediately.
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        // #542: "my services are by time not activity" — this business's
        // catalog is priced by length of visit, so the kinfolk-facing word
        // for step 2 is a duration, not an activity.
        onNodeWithText("Choose KinCare Duration").assertIsDisplayed()
        onNodeWithText("Auntie's In").assertIsDisplayed()
        onNodeWithText("Overnight Stays").assertIsDisplayed()
        onNodeWithText("Next").assertIsNotEnabled()
        onNodeWithText("Auntie's In").performClick()
        waitForIdle()
        onNodeWithText("Next").assertIsEnabled()
    }

    @Test
    fun step3_dateAndTimeRequiredBeforeNext() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(
                kinfolkId = "3",
                portalApi = PortalApi(fake),
                onClose = {},
                onComplete = {},
            )
        }
        waitForIdle()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Auntie's In").performClick()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Schedule Dates").assertIsDisplayed()
        onNodeWithText("Next").assertIsNotEnabled()
    }

    /**
     * #544: "kinfolk are unable to change months preventing book ahead". The
     * picker was frozen on the current month with no control to leave it.
     */
    @Test
    fun step3_pagesForwardAndBackThroughMonths() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        goToStep3()

        val today = Clock.System.now().toLocalDateTime(TimeZone.currentSystemDefault()).date
        onNodeWithText(monthHeading(today)).assertIsDisplayed()

        onNodeWithContentDescription("Next month").performClick()
        waitForIdle()
        onNodeWithText(monthHeading(shiftMonth(today, 1))).assertIsDisplayed()

        onNodeWithContentDescription("Previous month").performClick()
        waitForIdle()
        onNodeWithText(monthHeading(today)).assertIsDisplayed()
    }

    /**
     * #544 + C1: the single closure window the wizard resolves spans the
     * whole horizon, so a company holiday in a month only reachable by
     * paging forward is already marked when that month is shown.
     */
    @Test
    fun step3_marksAClosureInAMonthReachedByPaging() = runComposeUiTest {
        val today = Clock.System.now().toLocalDateTime(TimeZone.currentSystemDefault()).date
        val twoMonthsOut = shiftMonth(today, 2)
        val closed = LocalDate(twoMonthsOut.year, twoMonthsOut.month, 10)

        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        fake.stub("getBusinessClosures", buildJsonObject {
            put("closures", buildJsonArray {
                add(buildJsonObject { put("date", bookingDateKey(closed)); put("name", "Staff retreat") })
            })
        })
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        goToStep3()

        onNodeWithContentDescription("Next month").performClick()
        waitForIdle()
        onNodeWithContentDescription("Next month").performClick()
        waitForIdle()
        onNodeWithText(monthHeading(closed)).assertIsDisplayed()
        // Day numbers 1-5 collide with the step indicator, hence the 10th/11th.
        onNodeWithText("10").assertHasNoClickAction()
        onNodeWithText("11").assertHasClickAction()
    }

    /**
     * #1406 (ruling on #1301: block every type): a weekday the operator has
     * left with no hours arrives from `getBusinessClosures` as a closure named
     * for the day ("Sundays"), and the picker greys it for an overnight exactly
     * as for a timed KinCare. The web mirror is BookingWizard.test.tsx's
     * closed-date cases; the server refuses the night too (#1406 functions tests).
     */
    @Test
    fun step3_greysAClosedWeekdayForAnOvernight() = runComposeUiTest {
        val today = Clock.System.now().toLocalDateTime(TimeZone.currentSystemDefault()).date
        val twoMonthsOut = shiftMonth(today, 2)
        val closed = LocalDate(twoMonthsOut.year, twoMonthsOut.month, 10)

        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        // Overnight Stays (s2) is a night-only KinCare (#1098).
        fake.stub("getBookingPolicy", buildJsonObject {
            put("startTimeServiceIds", buildJsonArray { add("s2") })
            put("allowTimeBlockBooking", false)
            put("allowSpecificTimeBooking", true)
            put("defaultBookingMode", "SPECIFIC_TIME")
            put("timeBlocks", buildJsonArray {})
        })
        fake.stub("getBusinessClosures", buildJsonObject {
            put("closures", buildJsonArray {
                add(buildJsonObject { put("date", bookingDateKey(closed)); put("name", "Sundays") })
            })
        })
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        waitForIdle()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Overnight Stays").performScrollTo().performClick()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()

        onNodeWithContentDescription("Next month").performClick()
        waitForIdle()
        onNodeWithContentDescription("Next month").performClick()
        waitForIdle()
        onNodeWithText(monthHeading(closed)).assertIsDisplayed()
        onNodeWithText("10").assertHasNoClickAction()
        onNodeWithText("11").assertHasClickAction()
        onNode(hasStateDescription("Closed: Sundays") and hasAnyDescendant(hasText("10"))).assertExists()
    }

    @Test
    fun step3_cannotPageBeforeTheCurrentMonth() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        goToStep3()

        val today = Clock.System.now().toLocalDateTime(TimeZone.currentSystemDefault()).date
        onNodeWithContentDescription("Previous month").assertHasNoClickAction()
        onNodeWithContentDescription("Next month").performClick()
        waitForIdle()
        onNodeWithContentDescription("Previous month").assertHasClickAction()
        onNodeWithText(monthHeading(shiftMonth(today, 1))).assertIsDisplayed()
    }

    /**
     * #541: a second duration used to REPLACE the first. Both must survive.
     */
    @Test
    fun step2_keepsBothDurationsWhenTwoAreAdded() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        waitForIdle()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Auntie's In").performClick()
        onNodeWithText("Overnight Stays").performClick()
        waitForIdle()
        onNodeWithText("KinCare in each day").assertIsDisplayed()
        onNodeWithText("1. Auntie's In").assertIsDisplayed()
        onNodeWithText("2. Overnight Stays").assertIsDisplayed()
    }

    /**
     * #543: two KinCares in ONE day. Tapping a duration card again asks for a
     * second one of it, rather than toggling the first one off.
     */
    @Test
    fun step2_addsASecondKinCareOfTheSameDurationAndRemovesOnlyOne() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        waitForIdle()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Auntie's In").performClick()
        onNodeWithText("Auntie's In").performClick()
        waitForIdle()
        onNodeWithText("1. Auntie's In").assertIsDisplayed()
        onNodeWithText("2. Auntie's In").assertIsDisplayed()
        // The card's own badge counts them.
        onNodeWithText("×2").assertIsDisplayed()

        onAllNodesWithText("Remove Auntie's In").onFirst().performClick()
        waitForIdle()
        onNodeWithText("1. Auntie's In").assertIsDisplayed()
        onNodeWithText("2. Auntie's In").assertDoesNotExist()
    }

    /**
     * #545: kinfolk should never see the invoice options screen. Step 4 is the
     * Extra Love & Context note the step indicator has always named.
     */
    @Test
    fun step4_isExtraLoveAndContextAndNeverInvoiceOptions() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        goToStep3()
        onNodeWithText("Invoice Options").assertDoesNotExist()
        pickTenthOfNextMonth()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Extra Love & Context").assertIsDisplayed()
        onNodeWithText("Invoice Options").assertDoesNotExist()
        onNodeWithText("Anything your Auntie should know before they arrive? Optional.").assertIsDisplayed()
    }

    /**
     * #546 + #547: the estimate is derived from the visit list, so two dates of
     * a $150.00 KinCare read $300.00 — and Review names both days rather than
     * printing a count. Overnight Stays is the fixed-price entry in the stub;
     * Auntie's In is range-priced and would only ever be a "from".
     */
    @Test
    fun review_multipliesTheEstimateByTheVisitsAndNamesEveryDate() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        waitForIdle()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Overnight Stays").performClick()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()

        onNodeWithContentDescription("Next month").performClick()
        waitForIdle()
        onNodeWithText("10").performClick()
        onNodeWithText("11").performClick()
        waitForIdle()

        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()

        onNodeWithText("Review & Confirm").assertIsDisplayed()
        onNodeWithText("$300.00").assertIsDisplayed()
        onNodeWithText("2 KinCare sessions").assertIsDisplayed()
        // Every date named, in the spec's spelling, not summarised to a count.
        val nextMonth = shiftMonth(Clock.System.now().toLocalDateTime(TimeZone.currentSystemDefault()).date, 1)
        for (day in listOf(10, 11)) {
            val visit = com.kinfolk.portal.portal.BookingVisit(
                startTimeMs = kotlinx.datetime.LocalDateTime(nextMonth.year, nextMonth.month, day, 9, 0)
                    .toInstant(TimeZone.currentSystemDefault()).toEpochMilliseconds(),
                endTimeMs = null,
                serviceId = "s2",
                serviceName = "Overnight Stays",
                priceCents = 15000L,
            )
            onNodeWithText(plannedVisitLine(renderPlannedVisits(listOf(visit)).single())).assertIsDisplayed()
        }
    }

    @Test
    fun cancel_callsOnClose() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        var closed = false
        setThemedContent {
            BookingWizardScreen(
                kinfolkId = "3",
                portalApi = PortalApi(fake),
                onClose = { closed = true },
                onComplete = {},
            )
        }
        waitForIdle()
        onNodeWithText("Cancel").performClick()
        waitForIdle()
        kotlin.test.assertTrue(closed, "onClose should fire from Cancel button")
    }

    /** #1504: the wizard wakes requestBooking once its Kin and KinCares load, and stepping through it never fires again. */
    @Test
    fun opening_warmsRequestBookingOnce_andAdvancingDoesNotFireItAgain() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        waitForIdle()
        kotlin.test.assertEquals(listOf("requestBooking"), fake.warmCalls)
        onNodeWithText("Next").performScrollTo().performClick()
        waitForIdle()
        kotlin.test.assertEquals(listOf("requestBooking"), fake.warmCalls)
        kotlin.test.assertTrue(fake.calls.none { it.first == "requestBooking" }, "a warm call is not a booking")
    }
    @Test
    fun aFailedWarmCall_staysOffTheScreen() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubKinAndServices(fake)
        fake.stubError("requestBooking", IllegalStateException("UNAVAILABLE: cold start"))
        setThemedContent {
            BookingWizardScreen(kinfolkId = "3", portalApi = PortalApi(fake), onClose = {}, onComplete = {})
        }
        waitForIdle()
        kotlin.test.assertEquals(listOf("requestBooking"), fake.warmCalls)
        onNodeWithText("All Kin in this home").assertIsDisplayed()
        onNodeWithText("UNAVAILABLE", substring = true).assertDoesNotExist()
    }
}
