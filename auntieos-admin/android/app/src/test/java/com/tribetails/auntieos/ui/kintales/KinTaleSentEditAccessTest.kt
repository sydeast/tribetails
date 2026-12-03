package com.tribetails.auntieos.ui.kintales
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.MediaEntityType
import com.tribetails.auntieos.data.model.ReportStatus
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.KinTaleCommentsRepository
import com.tribetails.auntieos.data.repository.KinTaleCommentsRepository.CommentsState
import com.tribetails.auntieos.media.MediaUploadManager
import com.tribetails.auntieos.notifications.VisitNotifier
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import com.tribetails.auntieos.ui.theme.ThemeMode
import com.tribetails.auntieos.visual.AndroidDemoFixtures
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
/**
 * A sent KinTale's text is changed by the owner or by whoever made it, as
 * `mytribe/firestore.rules` holds it. An Auntie on a sent tale someone else
 * made is not offered Save changes or the line about saving, as on admin web.
 * A visit's draft stays open to whoever writes that visit's KinTale (#2040).
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w1440dp-h4000dp-xhdpi")
class KinTaleSentEditAccessTest {
    @get:Rule
    val compose = createComposeRule()
    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()
    private val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
    private fun sent(authorId: String): KinCareReport = AndroidDemoFixtures.kinTaleReport.copy(
        status = ReportStatus.SENT.name,
        sentAt = "2026-06-02T11:00:00Z",
        sentVia = "catalog",
        authorId = authorId,
    )
    private fun show(report: KinCareReport, auntie: Boolean, uid: String): KinTaleReportViewModel {
        val repo = mockk<AuntieRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("demo-s1") } returns Result.success(AndroidDemoFixtures.kinTaleSession)
        coEvery { repo.getKinfolkById("demo-kf-1") } returns Result.success(AndroidDemoFixtures.kinfolk.first())
        coEvery { repo.getKin("demo-kf-1") } returns Result.success(AndroidDemoFixtures.kinTaleKin)
        coEvery { repo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { kinCareRepo.getKinCareReport("demo-report-1") } returns Result.success(report)
        coEvery { kinCareRepo.updateKinCareReportFields(any(), any()) } returns Result.success(Unit)
        coEvery { repo.getMediaFiles("demo-s1", MediaEntityType.VISIT_LOG) } returns Result.success(AndroidDemoFixtures.kinTaleMedia)
        coEvery { repo.isCurrentUserAuntie() } returns Result.success(auntie)
        every { repo.currentUid() } returns uid
        val vm = KinTaleReportViewModel(
            repository = repo,
            kinCareRepository = kinCareRepo,
            mediaUploader = mockk<MediaUploadManager>(relaxed = true),
            notifier = mockk<VisitNotifier>(relaxed = true),
            commentsRepo = mockk<KinTaleCommentsRepository>(relaxed = true).also {
                every { it.streamComments(any()) } returns flowOf(CommentsState.Data(emptyList()))
            },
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
        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("KinTale Narrative").fetchSemanticsNodes().isNotEmpty()
        }
        return vm
    }
    private fun saveChangesButtons() = compose.onAllNodesWithText("Save changes").fetchSemanticsNodes().size
    private fun sentNotes() =
        compose.onAllNodesWithText("will see your changes once you save them", substring = true).fetchSemanticsNodes().size
    @Test
    fun `an Auntie is not offered Save changes on a sent tale the owner made`() {
        val vm = show(sent("owner-1"), auntie = true, uid = "auntie-1")
        assertFalse(vm.uiState.value.canSaveSentChanges)
        assertEquals(0, saveChangesButtons())
        assertEquals(0, sentNotes())
        vm.updateBodyCopy("Rewritten.")
        vm.saveChanges()
        coVerify(exactly = 0) { kinCareRepo.updateKinCareReportFields(any(), any()) }
    }
    @Test
    fun `an Auntie is not offered Save changes on a sent tale with no author on record`() {
        val vm = show(sent(""), auntie = true, uid = "auntie-1")
        assertFalse(vm.uiState.value.canSaveSentChanges)
        assertEquals(0, saveChangesButtons())
    }
    @Test
    fun `an Auntie keeps Save changes on a sent tale she made`() {
        val vm = show(sent("auntie-1"), auntie = true, uid = "auntie-1")
        assertTrue(vm.uiState.value.canSaveSentChanges)
        assertEquals(1, saveChangesButtons())
        assertEquals(1, sentNotes())
        vm.updateBodyCopy("Added a line.")
        vm.saveChanges()
        coVerify(exactly = 1) { kinCareRepo.updateKinCareReportFields("demo-report-1", any()) }
    }
    @Test
    fun `the owner keeps Save changes on an Auntie's sent tale`() {
        val vm = show(sent("auntie-1"), auntie = false, uid = "owner-1")
        assertTrue(vm.uiState.value.canSaveSentChanges)
        assertEquals(1, saveChangesButtons())
    }
    @Test
    fun `an Auntie still finishes a visit draft the owner started`() {
        val vm = show(AndroidDemoFixtures.kinTaleReport.copy(authorId = "owner-1"), auntie = true, uid = "auntie-1")
        assertTrue(vm.uiState.value.canSaveSentChanges)
        assertEquals(0, saveChangesButtons())
    }
}
/** The pure rule, the same answer as admin web's `canEditKinTale`. */
class CanEditKinTaleTest {
    private val draft = KinCareReport(status = ReportStatus.DRAFT.name, authorId = "owner-1")
    private val sentByOwner = KinCareReport(status = ReportStatus.SENT.name, authorId = "owner-1")
    @Test
    fun `a draft is open to everyone on staff`() {
        assertTrue(canEditKinTale(draft, signedInAsAuntie = true, uid = "auntie-1"))
        assertTrue(canEditKinTale(draft.copy(authorId = ""), signedInAsAuntie = true, uid = "auntie-1"))
    }
    @Test
    fun `a sent tale is open to the owner, and to the Auntie who made it`() {
        assertTrue(canEditKinTale(sentByOwner, signedInAsAuntie = false, uid = "owner-1"))
        assertTrue(canEditKinTale(sentByOwner.copy(authorId = "auntie-1"), signedInAsAuntie = true, uid = "auntie-1"))
    }
    @Test
    fun `an Auntie does not change someone else's sent tale, or one with no author`() {
        assertFalse(canEditKinTale(sentByOwner, signedInAsAuntie = true, uid = "auntie-1"))
        assertFalse(canEditKinTale(sentByOwner.copy(authorId = ""), signedInAsAuntie = true, uid = "auntie-1"))
        assertFalse(canEditKinTale(sentByOwner.copy(authorId = "auntie-1"), signedInAsAuntie = true, uid = null))
    }
    @Test
    fun `a role that could not be read is left to the server`() {
        assertTrue(canEditKinTale(sentByOwner, signedInAsAuntie = null, uid = "auntie-1"))
    }
}
