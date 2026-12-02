package com.tribetails.auntieos.ui.admin

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.tribetails.auntieos.domain.HouseholdKinRoster
import com.tribetails.auntieos.domain.RosterKin
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #2351: the visit's own Kin picker on admin Android, as on admin web. Only
 * with "Choose Kin for a visit" on; a Kin already on the visit that is no
 * longer in care is listed, ticked, and kept unless it is unticked.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class VisitKinSectionTest {

    @get:Rule
    val rule = createComposeRule()

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    private val inCare = listOf(RosterKin("p1", "Biscuit"), RosterKin("p2", "Gravy"))
    private val saves = mutableListOf<List<String>>()
    private var saved = 0

    private fun mount(
        chooseKin: Boolean = true,
        storedIds: List<String> = listOf("p1", "old"),
        roster: Result<HouseholdKinRoster> = Result.success(HouseholdKinRoster(inCare, chooseKin)),
        saveResult: Result<Unit> = Result.success(Unit),
    ) {
        rule.setContent {
            AuntieOSTheme {
                VisitKinSection(
                    sessionId = "s1",
                    kinfolkId = "kf1",
                    storedIds = storedIds,
                    kinNameFor = { if (it == "old") "Old Boy" else null },
                    loadRoster = { roster },
                    save = { _, ids -> saves += ids; saveResult },
                    onSaved = { saved++ },
                )
            }
        }
        rule.waitForIdle()
    }

    @Test
    fun `a Kin already on the visit that is no longer in care is listed ticked, and kept when another Kin is added`() {
        mount()
        rule.onNodeWithText("Old Boy (no longer in care)").assertIsOn()
        rule.onNodeWithText("Biscuit").assertIsOn()
        rule.onNodeWithText("Gravy").assertIsOff()
        rule.onNodeWithText("Save Kin").assertIsNotEnabled()
        rule.onNodeWithText("Gravy").performClick()
        rule.onNodeWithText("Save Kin").performClick()
        rule.waitForIdle()
        assertEquals(listOf(listOf("p1", "old", "p2")), saves)
        assertEquals(1, saved)
    }

    @Test
    fun `unticking the Kin no longer in care takes it off`() {
        mount()
        rule.onNodeWithText("Old Boy (no longer in care)").performClick()
        rule.onNodeWithText("Save Kin").performClick()
        rule.waitForIdle()
        assertEquals(listOf(listOf("p1")), saves)
    }

    @Test
    fun `unticking every Kin says it means the whole household`() {
        mount(storedIds = listOf("p1"))
        rule.onNodeWithText("Biscuit").performClick()
        rule.onNodeWithText(VISIT_KIN_NONE_TICKED).assertExists()
    }

    @Test
    fun `a failed save says so and keeps the choice`() {
        mount(saveResult = Result.failure(IllegalStateException("internal")))
        rule.onNodeWithText("Gravy").performClick()
        rule.onNodeWithText("Save Kin").performClick()
        rule.waitForIdle()
        rule.onNodeWithText(VISIT_KIN_SAVE_FAILED).assertExists()
        rule.onNodeWithText("Gravy").assertIsOn()
        assertEquals(0, saved)
    }

    @Test
    fun `with choosing Kin off, nothing is offered`() {
        mount(chooseKin = false)
        rule.onNodeWithText("Kin on this visit").assertDoesNotExist()
        assertTrue(saves.isEmpty())
    }

    @Test
    fun `when the roster cannot be read, nothing is offered`() {
        mount(roster = Result.failure(IllegalStateException("internal")))
        rule.onNodeWithText("Kin on this visit").assertDoesNotExist()
    }
}
