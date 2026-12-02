package com.tribetails.auntieos.ui.admin

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #2022: "New package" added its card on a row under the three tall tiers,
 * about two screens down, and nothing on screen changed. On a phone-sized
 * window the new card must be scrolled into view.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class CoveragePackageRevealTest {

    @get:Rule
    val rule = createComposeRule()

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    @Test
    fun aNewPackageCardIsScrolledIntoView() {
        val repo = mockk<AuntieRepository>(relaxed = true)
        coEvery { repo.getBusinessSettings() } returns Result.success(
            BusinessSettings(serviceRates = mapOf("30 Minute" to "25", "60 Minute" to "40")),
        )
        rule.setContent {
            AuntieOSTheme {
                CoveragePackageScreen(onBack = {}, viewModel = CoveragePackageViewModel(repository = repo))
            }
        }
        rule.waitForIdle()
        val before = rule.onAllNodesWithText("Package ", substring = true).fetchSemanticsNodes().size

        rule.onNodeWithText("New package").performScrollTo().performClick()
        rule.waitForIdle()

        val added = rule.onAllNodes(hasSetTextAction() and hasText("Package ", substring = true))
        val count = added.fetchSemanticsNodes().size
        check(count > 0) {
            val fields = rule.onAllNodes(hasSetTextAction(), useUnmergedTree = true).fetchSemanticsNodes()
                .map { n -> n.config.firstOrNull { it.key.name == "EditableText" || it.key.name == "Text" }?.value?.toString() }
            "no package name field after New package (before: $before, fields: $fields)"
        }
        added[count - 1].assertIsDisplayed()
    }
}
