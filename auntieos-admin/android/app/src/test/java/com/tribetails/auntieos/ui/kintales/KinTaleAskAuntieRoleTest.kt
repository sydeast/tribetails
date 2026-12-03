package com.tribetails.auntieos.ui.kintales

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import com.tribetails.auntieos.data.model.MediaEntityType
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.media.MediaUploadManager
import com.tribetails.auntieos.notifications.VisitNotifier
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import com.tribetails.auntieos.ui.theme.ThemeMode
import com.tribetails.auntieos.visual.AndroidDemoFixtures
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #2863: Ask Auntie is the owner's generator and refuses an Auntie, so the
 * KinTale composer does not offer it to her, as admin web does. A sign-in
 * whose role could not be read is offered nothing either.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w1440dp-h4000dp-xhdpi")
class KinTaleAskAuntieRoleTest {

    @get:Rule
    val compose = createComposeRule()

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()

    private fun show(role: Result<Boolean>): KinTaleReportViewModel {
        val repo = mockk<AuntieRepository>(relaxed = true)
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("demo-s1") } returns Result.success(AndroidDemoFixtures.kinTaleSession)
        coEvery { repo.getKinfolkById("demo-kf-1") } returns Result.success(AndroidDemoFixtures.kinfolk.first())
        coEvery { repo.getKin("demo-kf-1") } returns Result.success(AndroidDemoFixtures.kinTaleKin)
        coEvery { repo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { kinCareRepo.getKinCareReport("demo-report-1") } returns Result.success(AndroidDemoFixtures.kinTaleReport)
        coEvery { repo.getMediaFiles("demo-s1", MediaEntityType.VISIT_LOG) } returns Result.success(AndroidDemoFixtures.kinTaleMedia)
        coEvery { repo.isCurrentUserAuntie() } returns role
        val vm = KinTaleReportViewModel(
            repository = repo,
            kinCareRepository = kinCareRepo,
            mediaUploader = mockk<MediaUploadManager>(relaxed = true),
            notifier = mockk<VisitNotifier>(relaxed = true),
        )
        vm.load("demo-s1", "demo-report-1")
        compose.setContent {
            AuntieOSTheme(themeMode = ThemeMode.DARK) {
                KinTaleReportScreen(
                    sessionId = "demo-s1",
                    existingReportId = "demo-report-1",
                    onBack = {},
                    viewModel = vm,
                )
            }
        }
        // The narrative is on screen, so an absent button is absent from it,
        // not from a screen still loading.
        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("KinTale Narrative").fetchSemanticsNodes().isNotEmpty()
        }
        return vm
    }

    private fun askAuntieButtons() = compose.onAllNodesWithText("Ask Auntie").fetchSemanticsNodes().size

    @Test
    fun `an Auntie is not offered Ask Auntie`() {
        val vm = show(Result.success(true))
        assertEquals(false, vm.uiState.value.canAskAuntie)
        assertEquals(0, askAuntieButtons())
    }

    @Test
    fun `the owner is offered Ask Auntie`() {
        val vm = show(Result.success(false))
        assertEquals(true, vm.uiState.value.canAskAuntie)
        assertEquals(1, askAuntieButtons())
    }

    @Test
    fun `a role that could not be read offers nothing`() {
        val vm = show(Result.failure(IllegalStateException("token unavailable")))
        assertEquals(null, vm.uiState.value.signedInAsAuntie)
        assertEquals(0, askAuntieButtons())
    }
}
