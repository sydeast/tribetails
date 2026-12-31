package com.tribetails.auntieos.ui.admin.scheduling

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.domain.HouseholdNoticeKeys
import com.tribetails.auntieos.domain.HouseholdNoticePreview
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #2936: Review had an "Email confirmation" switch that nothing read. It now
 * says that creating the request sends nothing, and who the server says will be
 * told once the request is booked.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w1080dp-h4000dp-xhdpi")
class NewBookingWhoIsToldTest {

    @get:Rule
    val rule = createComposeRule()

    private val asked = mutableListOf<Pair<String, String>>()
    private val created = mutableListOf<BookingWizardSubmission>()

    private fun openReview(answer: HouseholdNoticePreview) {
        rule.setContent {
            AuntieOSTheme {
                CompositionLocalProvider(
                    LocalHouseholdNoticeAsk provides { familyId, key -> asked += familyId to key; answer },
                ) {
                    NewBookingWizard(
                        allKinfolk = listOf(Kinfolk(id = "kf1", firstName = "Ada", lastName = "Wren")),
                        kin = emptyList(),
                        kinLoading = false,
                        kinError = null,
                        serviceRates = emptyMap(),
                        availability = BookingAvailability(),
                        businessZone = ZoneId.of("America/Chicago"),
                        inFlight = false,
                        error = null,
                        busyOverridable = false,
                        onKinfolkSelected = {},
                        onDismiss = {},
                        onCreate = { created += it },
                    )
                }
            }
        }
        rule.onNodeWithText("Select a household").performClick()
        rule.onNodeWithText("Ada Wren").performClick()
        next()
        rule.onNode(hasSetTextAction()).performTextInput("Dog Walk")
        next()
        rule.onNodeWithText("Repeating").performClick()
        rule.onNode(hasText("M") and hasClickAction()).performScrollTo().performClick()
        next()
        next()
        rule.waitForIdle()
    }

    private fun next() {
        rule.onNodeWithText("Next").performClick()
        rule.waitForIdle()
    }

    @Test
    fun reviewSaysNothingGoesOutNowAndWhoIsToldOnceItIsBooked() {
        openReview(HouseholdNoticePreview.Ready(true, null, "Ada Wren", listOf("email")))
        rule.onNodeWithText("Email confirmation").assertDoesNotExist()
        rule.onNodeWithText("Creating this request sends them nothing.").assertExists()
        rule.onNodeWithText("Once it is booked").assertExists()
        rule.onNodeWithText("Ada Wren will get an email.").assertExists()
        assertEquals(listOf("kf1" to HouseholdNoticeKeys.CONFIRM), asked)
    }

    @Test
    fun reviewSaysNobodyWillBeToldWhileHouseholdNoticesAreOff() {
        openReview(HouseholdNoticePreview.Ready(false, "household_notices_off", null, emptyList()))
        rule.onNodeWithText("Nobody will be told: notices to households are off in Settings.").assertExists()
    }

    @Test
    fun whenTheServerCannotBeAskedReviewClaimsNothingAboutLaterAndStillCreates() {
        openReview(HouseholdNoticePreview.Unknown)
        rule.onNodeWithText("Creating this request sends them nothing.").assertExists()
        rule.onNodeWithText("Once it is booked").assertDoesNotExist()
        rule.onNodeWithText("Create 4 visit(s)").performClick()
        rule.waitForIdle()
        assertEquals(listOf("kf1"), created.map { it.kinfolkId })
    }
}
