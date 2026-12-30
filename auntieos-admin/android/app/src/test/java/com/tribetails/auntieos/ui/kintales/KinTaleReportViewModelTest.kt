package com.tribetails.auntieos.ui.kintales

import com.tribetails.auntieos.HouseholdAddedKin
import com.tribetails.auntieos.TestFixtures
import com.tribetails.auntieos.data.model.GenerateCareTask
import com.tribetails.auntieos.data.model.GenerateRequest
import com.tribetails.auntieos.data.model.GenerateResponse
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.KinTaleTemplate
import com.tribetails.auntieos.data.model.ReportStatus
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.media.MediaUploadManager
import com.tribetails.auntieos.notifications.VisitNotifier
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class KinTaleReportViewModelTest {

    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var mockRepo: AuntieRepository
    private lateinit var mockKinCareRepo: KinCareRepository
    private lateinit var mockUploader: MediaUploadManager
    private lateinit var mockNotifier: VisitNotifier

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        mockRepo = mockk()
        mockKinCareRepo = mockk()
        // #2040: a new KinTale first looks for the visit's saved draft. None here.
        coEvery { mockKinCareRepo.getReportsForVisit(any()) } returns Result.success(emptyList())
        // #2538: no household card confirms a card id unless a test says so.
        coEvery { mockRepo.getCardLinks(any()) } returns Result.success(emptyMap())
        mockUploader = mockk(relaxed = true)
        mockNotifier = mockk(relaxed = true)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun buildViewModel() = KinTaleReportViewModel(
        repository = mockRepo,
        kinCareRepository = mockKinCareRepo,
        mediaUploader = mockUploader,
        notifier = mockNotifier
    )

    @Test
    fun `load sets error when session not found`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession(any()) } returns Result.success(null)

        val vm = buildViewModel()
        vm.load("ses99", null)
        advanceUntilIdle()

        assertFalse(vm.uiState.value.isLoading)
        assertNotNull(vm.uiState.value.error)
        assertEquals("Session not found", vm.uiState.value.error)
    }

    @Test
    fun `load populates session and kinfolk on success`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        val state = vm.uiState.value
        assertFalse(state.isLoading)
        assertNull(state.error)
        assertEquals(TestFixtures.session1, state.session)
        assertEquals(TestFixtures.kinfolk1, state.kinfolk)
    }

    @Test
    fun `updateBodyCopy updates report bodyCopy in state`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        // The editor now autosaves what is typed, so the create this test
        // never needed has to be stubbed. A requirement of the code, not
        // test hygiene.
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep-auto")

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        vm.updateBodyCopy("Biscuit had a great walk!")

        assertEquals("Biscuit had a great walk!", vm.uiState.value.report.bodyCopy)
    }

    @Test
    fun `send sets error when no content`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        vm.send()

        assertNotNull(vm.uiState.value.error)
    }

    @Test
    fun `persistDraft does nothing when report has no content`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        vm.persistDraft()
        advanceUntilIdle()

        assertEquals(SaveStatus.IDLE, vm.uiState.value.saveStatus)
    }

    @Test
    fun `persistDraft creates new report when it has content and no id`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("newId")

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        vm.updateBodyCopy("Great visit!")
        vm.persistDraft()
        advanceUntilIdle()

        assertEquals(SaveStatus.SAVED, vm.uiState.value.saveStatus)
        assertEquals("newId", vm.uiState.value.report.id)
    }

    // H-A1: send() when session has empty kinfolkId (kinfolk = null) must surface an error
    @Test
    fun `send sets error when kinfolk is null because session kinfolkId is empty`() = runTest(testDispatcher) {
        val sessionNoKinfolk = TestFixtures.session1.copy(kinfolkId = "")
        coEvery { mockKinCareRepo.getKinCareSession("ses-nk") } returns Result.success(sessionNoKinfolk)
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        // The editor now autosaves what is typed, so the create this test
        // never needed has to be stubbed. A requirement of the code, not
        // test hygiene.
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep-auto")

        val vm = buildViewModel()
        vm.load("ses-nk", null)
        advanceUntilIdle()

        // Give the report some content so the only barrier is missing kinfolk
        vm.updateBodyCopy("Great visit!")
        vm.send()
        advanceUntilIdle()

        assertFalse(vm.uiState.value.isSending)
        assertNotNull(
            "send() must set an error when kinfolk is null - not silently return",
            vm.uiState.value.error
        )
    }

    // ---- Slice 5: delivery receipt from the dispatch pipeline ----

    @Test
    fun `send writes the first dispatchId as the delivery receipt`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep-1")
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), any()) } returns Result.success(Unit)
        coEvery { mockNotifier.notify(VisitNotifier.Event.REPORT_SENT, any(), any(), any(), any(), any()) } returns
            Result.success(VisitNotifier.DispatchResult(dispatchIds = listOf("n8n_77", "n8n_88"), suppressed = false))

        val viaSlot = slot<String>()
        val receiptSlot = slot<String>()
        val voicesSlot = slot<List<String>?>()
        coEvery {
            mockKinCareRepo.markReportSent(any(), any(), capture(viaSlot), capture(receiptSlot), captureNullable(voicesSlot))
        } returns Result.success(Unit)

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()
        vm.updateBodyCopy("Biscuit had a great walk!")
        // #2932: it starts on Auntie, and the send carries what the owner picked.
        assertEquals(com.tribetails.auntieos.ui.communicate.TrainsChoice.AUNTIE, vm.uiState.value.sendTrains)
        vm.setSendTrains(com.tribetails.auntieos.ui.communicate.TrainsChoice.LAINA)
        vm.send()
        advanceUntilIdle()

        assertTrue(vm.uiState.value.sentSuccessfully)
        assertEquals("catalog", viaSlot.captured)
        assertEquals(listOf("laina"), voicesSlot.captured)
        assertEquals("n8n_77", receiptSlot.captured)
        assertNull(vm.uiState.value.error)
        // #832: the dispatch names the report it announces, so a second KinTale
        // for the same visit is its own notification.
        coVerify(exactly = 1) {
            mockNotifier.notify(VisitNotifier.Event.REPORT_SENT, any(), any(), any(), any(), "rep-1")
        }
    }

    /**
     * #2058: the server marks the tale sent (and takes its copy of the care
     * tasks). If it refuses, the screen says so and the tale stays a draft, never
     * "sent" on a write that did not happen.
     */
    @Test
    fun `a refused mark-sent says so and leaves the tale a draft`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep-1")
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), any()) } returns Result.success(Unit)
        coEvery { mockNotifier.notify(VisitNotifier.Event.REPORT_SENT, any(), any(), any(), any(), any()) } returns
            Result.success(VisitNotifier.DispatchResult(dispatchIds = listOf("n8n_77"), suppressed = false))
        coEvery { mockKinCareRepo.markReportSent(any(), any(), any(), any(), any()) } returns
            Result.failure(RuntimeException("unavailable"))
        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()
        vm.updateBodyCopy("Biscuit had a great walk!")
        vm.send()
        advanceUntilIdle()
        assertFalse(vm.uiState.value.sentSuccessfully)
        assertFalse(vm.uiState.value.isSending)
        assertEquals(ReportStatus.DRAFT.name, vm.uiState.value.report.status)
        assertTrue(vm.uiState.value.error!!.contains("Couldn't finish sending"))
    }
    @Test
    fun `send dispatch failure leaves status DRAFT and sets error`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep-1")
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), any()) } returns Result.success(Unit)
        coEvery { mockNotifier.notify(VisitNotifier.Event.REPORT_SENT, any(), any(), any(), any(), any()) } returns
            Result.failure(IllegalStateException("session not booking-originated"))

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()
        vm.updateBodyCopy("Biscuit had a great walk!")
        vm.send()
        advanceUntilIdle()

        assertFalse(vm.uiState.value.sentSuccessfully)
        assertNotNull(vm.uiState.value.error)
        // Status never flipped to SENT, so the auntie can retry.
        assertFalse(vm.uiState.value.report.status == ReportStatus.SENT.name)
    }

    // ---- Slice 3: headline (title) + pet-mood persistence ----

    @Test
    fun `updateTitle updates report title in state`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        // The editor now autosaves what is typed, so the create this test
        // never needed has to be stubbed. A requirement of the code, not
        // test hygiene.
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep-auto")

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        vm.updateTitle("Checking on Biscuit")

        assertEquals("Checking on Biscuit", vm.uiState.value.report.title)
    }

    @Test
    fun `persistDraft persists the typed title and mood on the created report`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        val captured = slot<KinCareReport>()
        coEvery { mockKinCareRepo.createKinCareReport(capture(captured)) } returns Result.success("newId")

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        // updateTitle alone is enough content to persist (title counts in hasContent).
        vm.updateTitle("Checking on Biscuit")
        vm.setMoodForKin("kinA", "happy") // setMoodForKin auto-persists
        advanceUntilIdle()

        assertEquals(SaveStatus.SAVED, vm.uiState.value.saveStatus)
        assertEquals("Checking on Biscuit", captured.captured.title)
        assertEquals("happy", captured.captured.petMoodSelections["kinA"])
    }

    @Test
    fun `persistDraft surfaces error on create failure and keeps the title`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.failure(RuntimeException("write failed"))

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        vm.updateTitle("Checking on Biscuit")
        vm.persistDraft()
        advanceUntilIdle()

        assertEquals(SaveStatus.ERROR, vm.uiState.value.saveStatus)
        // Local draft intact so a retry still carries the headline.
        assertEquals("Checking on Biscuit", vm.uiState.value.report.title)
    }

    @Test
    fun `clearError resets error to null`() = runTest(testDispatcher) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        vm.send()
        assertNotNull(vm.uiState.value.error)

        vm.clearError()
        assertNull(vm.uiState.value.error)
    }

    // ---- Slice 9: kin-name join integration (load() -> uiState.kinList -> heading) ----

    private val biscuit = com.tribetails.auntieos.data.model.Kin(
        id = "kin1", name = "Biscuit", kinfolkId = "kf1", species = "Dog", breed = "Labrador",
    )
    private val gravy = com.tribetails.auntieos.data.model.Kin(
        id = "kin2", name = "Gravy", kinfolkId = "kf1", species = "Cat",
    )

    @Test
    fun `load populates kinList filtered by session kinIds and joins heading`() = runTest(testDispatcher) {
        val session = TestFixtures.session1.copy(kinfolkId = "kf1", kinIds = listOf("kin1"))
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(session)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(listOf(biscuit, gravy))
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        val state = vm.uiState.value
        // Only the kin in session.kinIds is kept; the join reads name/species/breed.
        assertEquals(listOf("kin1"), state.kinList.map { it.id })
        assertEquals("Biscuit · Dog · Labrador", kinHeading(state.kinList.first()))
        assertNull(state.error)
    }

    @Test
    fun `load yields empty kinList when no kin resolve`() = runTest(testDispatcher) {
        val session = TestFixtures.session1.copy(kinfolkId = "kf1", kinIds = emptyList())
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(session)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        assertTrue(vm.uiState.value.kinList.isEmpty())
        assertNull(vm.uiState.value.error)
    }

    @Test
    fun `load with failing getKin keeps kinList empty and does not crash`() = runTest(testDispatcher) {
        val session = TestFixtures.session1.copy(kinfolkId = "kf1", kinIds = listOf("kin1"))
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(session)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.failure(RuntimeException("kin query failed"))
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()

        // load() uses getOrDefault(emptyList()): a kin failure must not blow up the screen.
        assertTrue(vm.uiState.value.kinList.isEmpty())
        // Session still resolved, so this is not the "Session not found" error path.
        assertNull(vm.uiState.value.error)
    }

    // ---- View-as-kinfolk preview + share link ----------------------------------

    @Test
    fun `toggleViewAsKinfolk flips the preview flag`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        assertFalse(vm.uiState.value.viewAsKinfolk)
        vm.toggleViewAsKinfolk()
        assertTrue(vm.uiState.value.viewAsKinfolk)
        vm.toggleViewAsKinfolk()
        assertFalse(vm.uiState.value.viewAsKinfolk)
    }

    @Test
    fun `requestShareLink fails loud when report not saved`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        // No load: report.id is blank.
        vm.requestShareLink()
        advanceUntilIdle()
        assertEquals("Save the report before sharing.", vm.uiState.value.shareError)
        assertNull(vm.uiState.value.shareUrl)
    }

    /** Loads an existing report doc so report.id + kinfolkId are populated. */
    private fun kotlinx.coroutines.test.TestScope.loadExistingReport(vm: KinTaleReportViewModel, report: KinCareReport) {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(
            TestFixtures.session1.copy(kinfolkId = "kf1"),
        )
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockRepo.listFormSchemas() } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.getKinCareReport("rep1") } returns Result.success(report)
        vm.load("ses1", "rep1")
        advanceUntilIdle()
    }

    @Test
    fun `requestShareLink fails loud when kinfolkId missing`() = runTest(testDispatcher) {
        val report = KinCareReport(id = "rep1", kinfolkId = "", status = ReportStatus.SENT.name)
        val vm = buildViewModel()
        loadExistingReport(vm, report)
        vm.requestShareLink()
        advanceUntilIdle()
        assertEquals("Could not share: recipient kinfolk is missing.", vm.uiState.value.shareError)
        assertNull(vm.uiState.value.shareUrl)
    }

    @Test
    fun `requestShareLink stores url on success`() = runTest(testDispatcher) {
        val report = KinCareReport(id = "rep1", kinfolkId = "kf1", status = ReportStatus.SENT.name)
        coEvery { mockKinCareRepo.createShareLink("rep1", "kf1", any()) } returns
            Result.success(KinCareRepository.ShareLinkResult("share123", "https://share/share123"))
        val vm = buildViewModel()
        loadExistingReport(vm, report)
        vm.requestShareLink()
        advanceUntilIdle()
        assertEquals("https://share/share123", vm.uiState.value.shareUrl)
        assertNull(vm.uiState.value.shareError)
        assertFalse(vm.uiState.value.isSharing)
    }

    /**
     * ISSUE #579. The three clients disagreed on `includePhotos`: the desktop
     * console and the React admin sent `true`, Android sent `false` -- not by
     * decision, but because nothing passed the argument and the repository
     * default mirrored the callable schema's `z.boolean().default(false)`. So the
     * same KinTale shared from a phone and from a browser produced links with
     * different content, and nothing in the UI told the operator which they had
     * just made.
     *
     * Pinned with an EXPLICIT `true` rather than `any()`, which is what let the
     * divergence sit unnoticed under a passing suite next door.
     */
    @Test
    fun `requestShareLink shares the photos, matching desktop and the React admin`() = runTest(testDispatcher) {
        val report = KinCareReport(id = "rep1", kinfolkId = "kf1", status = ReportStatus.SENT.name)
        coEvery { mockKinCareRepo.createShareLink("rep1", "kf1", true) } returns
            Result.success(KinCareRepository.ShareLinkResult("share123", "https://share/share123"))
        val vm = buildViewModel()
        loadExistingReport(vm, report)
        vm.requestShareLink()
        advanceUntilIdle()
        coVerify(exactly = 1) { mockKinCareRepo.createShareLink("rep1", "kf1", true) }
        coVerify(exactly = 0) { mockKinCareRepo.createShareLink("rep1", "kf1", false) }
        assertEquals("https://share/share123", vm.uiState.value.shareUrl)
    }
    @Test
    fun `requestShareLink surfaces callable failure as shareError`() = runTest(testDispatcher) {
        val report = KinCareReport(id = "rep1", kinfolkId = "kf1", status = ReportStatus.SENT.name)
        coEvery { mockKinCareRepo.createShareLink("rep1", "kf1", any()) } returns
            Result.failure(RuntimeException("permission-denied"))
        val vm = buildViewModel()
        loadExistingReport(vm, report)
        vm.requestShareLink()
        advanceUntilIdle()
        assertNull(vm.uiState.value.shareUrl)
        assertTrue(vm.uiState.value.shareError!!.contains("permission-denied"))
        assertFalse(vm.uiState.value.isSharing)
    }

    @Test
    fun `clearShareError resets shareError to null`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        vm.requestShareLink() // sets the "save first" error
        assertNotNull(vm.uiState.value.shareError)
        vm.clearShareError()
        assertNull(vm.uiState.value.shareError)
    }

    // ---- View-as-kinfolk pure preview helpers ----------------------------------

    @Test
    fun `kinfolkPreviewBody prefers body copy then honest fallback`() {
        assertEquals("Walked the block.", kinfolkPreviewBody(KinCareReport(bodyCopy = "Walked the block.")))
        assertEquals("No narrative was written for this visit.", kinfolkPreviewBody(KinCareReport(bodyCopy = "")))
    }

    @Test
    fun `kinfolkPreviewHeadline prefers title then author-recipient line`() {
        assertEquals("Clementine day", kinfolkPreviewHeadline(KinCareReport(title = "Clementine day")))
        assertEquals(
            "From Auntie Mae for The Smiths",
            kinfolkPreviewHeadline(
                KinCareReport(title = "", authorDisplayName = "Auntie Mae", kinfolkName = "The Smiths"),
            ),
        )
        assertEquals(
            "From Auntie for your kinfolk",
            kinfolkPreviewHeadline(KinCareReport(title = "", authorDisplayName = "", kinfolkName = "")),
        )
    }

    // ── Generate-draft action (Scope C) ──────────────────────────────────────
    private suspend fun kotlinx.coroutines.test.TestScope.loadedVmWithKinfolk(): KinTaleReportViewModel {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById(any()) } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep1")
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), any()) } returns Result.success(Unit)
        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()
        return vm
    }

    // #2052: the draft is OFFERED. It used to replace the narrative and autosave
    // over it, so the typed notes were gone with no way back.
    @Test
    fun `generateDraft offers the draft and leaves the typed notes in the narrative`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("fed mia and milo, cleaned the boxes")
        val reqSlot = slot<GenerateRequest>()
        coEvery { mockRepo.generate(capture(reqSlot), any()) } returns
            Result.success(GenerateResponse(generatedCopy = "The cats were already at the door."))
        vm.generateDraft(useFunction = true)
        advanceUntilIdle()
        val state = vm.uiState.value
        assertFalse(state.isGenerating)
        assertEquals("fed mia and milo, cleaned the boxes", state.report.bodyCopy)
        assertEquals("The cats were already at the door.", state.auntieDraft)
        assertNull(state.keptNotes)
        assertEquals("The", state.lastOpening)
        assertEquals("visit_report", reqSlot.captured.communication_type)
        assertEquals("fed mia and milo, cleaned the boxes", reqSlot.captured.raw_notes)
        assertNull(reqSlot.captured.avoid_opening)
        // The linked household's real id, so the server reads that doc rather
        // than re-deriving it from the display name and risking a second
        // household with the same first name.
        assertEquals("kf1", reqSlot.captured.kinfolk_id)
        // #2079: the visit, so the server writes from that visit's own Kin.
        assertEquals("ses1", reqSlot.captured.session_id)
        assertEquals(emptyList<GenerateCareTask>(), reqSlot.captured.care_tasks)
        // #2067: no drafts-list row; the tale is its own draft.
        assertEquals(false, reqSlot.captured.keep_in_drafts)
        val json = com.google.gson.Gson().toJson(reqSlot.captured)
        assertTrue(json.contains("\"keep_in_drafts\":false"))
        // Communicate's request leaves it out, so the server keeps its row.
        assertFalse(
            com.google.gson.Gson().toJson(
                GenerateRequest(communication_type = "email", recipient = "Dana", raw_notes = "x", tone_hint = "", max_length = ""),
            ).contains("keep_in_drafts"),
        )
    }
    // A fact the draft made up must not become the Auntie's words, or her saved
    // draft, just by arriving.
    @Test
    fun `an offered draft is never saved as the narrative`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("all ate, water topped up")
        advanceUntilIdle()
        val writes = mutableListOf<Map<String, Any?>>()
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), capture(writes)) } returns Result.success(Unit)
        coEvery { mockRepo.generate(any(), any()) } returns
            Result.success(GenerateResponse(generatedCopy = "Running late today, and I locked up on the way out."))
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals("all ate, water topped up", vm.uiState.value.report.bodyCopy)
        assertTrue(writes.none { it.values.any { v -> v.toString().contains("locked up") } })
    }
    @Test
    fun `useAuntieDraft puts the draft in and restoreNotes brings the typed notes back`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("all ate, water topped up")
        coEvery { mockRepo.generate(any(), any()) } returns
            Result.success(GenerateResponse(generatedCopy = "Everyone ate and the water is topped up."))
        vm.generateDraft()
        advanceUntilIdle()
        vm.useAuntieDraft()
        advanceUntilIdle()
        assertEquals("Everyone ate and the water is topped up.", vm.uiState.value.report.bodyCopy)
        assertNull(vm.uiState.value.auntieDraft)
        assertEquals("all ate, water topped up", vm.uiState.value.keptNotes?.notes)
        vm.updateBodyCopy("Everyone ate and the water is topped up. Edited.")
        vm.restoreNotes()
        advanceUntilIdle()
        assertEquals("all ate, water topped up", vm.uiState.value.report.bodyCopy)
        assertNull(vm.uiState.value.keptNotes)
    }
    @Test
    fun `dismissAuntieDraft sets the draft aside and changes nothing else`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("all ate")
        coEvery { mockRepo.generate(any(), any()) } returns
            Result.success(GenerateResponse(generatedCopy = "Everyone ate."))
        vm.generateDraft()
        advanceUntilIdle()
        vm.dismissAuntieDraft()
        assertNull(vm.uiState.value.auntieDraft)
        assertNull(vm.uiState.value.keptNotes)
        assertEquals("all ate", vm.uiState.value.report.bodyCopy)
    }
    // #2052: "Back to my notes" survives closing the composer, because the
    // notes are saved on the tale in the same write as the draft that replaced
    // them.
    @Test
    fun `taking a draft saves the typed notes with it in one write, and going back clears them`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("all ate, water topped up")
        advanceUntilIdle()
        val writes = mutableListOf<Map<String, Any?>>()
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), capture(writes)) } returns Result.success(Unit)
        coEvery { mockRepo.generate(any(), any()) } returns
            Result.success(GenerateResponse(generatedCopy = "Everyone ate and the water is topped up."))
        vm.generateDraft()
        advanceUntilIdle()
        vm.useAuntieDraft()
        advanceUntilIdle()
        assertEquals(
            listOf(
                mapOf(
                    "bodyCopy" to "Everyone ate and the water is topped up.",
                    "keptNotes" to "all ate, water topped up",
                    "keptNotesDraft" to "Everyone ate and the water is topped up.",
                ),
            ),
            writes.toList(),
        )
        writes.clear()
        vm.restoreNotes()
        advanceUntilIdle()
        assertEquals(
            listOf(mapOf("bodyCopy" to "all ate, water topped up", "keptNotes" to "", "keptNotesDraft" to "")),
            writes.toList(),
        )
    }
    private suspend fun kotlinx.coroutines.test.TestScope.reopenedVm(saved: KinCareReport): KinTaleReportViewModel {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById(any()) } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.getKinCareReport(saved.id) } returns Result.success(saved)
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), any()) } returns Result.success(Unit)
        val vm = buildViewModel()
        vm.load("ses1", saved.id)
        advanceUntilIdle()
        return vm
    }
    private val takenDraft = KinCareReport(
        id = "rep9",
        sessionId = "ses1",
        kinfolkId = "kf1",
        bodyCopy = "Everyone ate and the water is topped up.",
        keptNotes = "all ate, water topped up",
        keptNotesDraft = "Everyone ate and the water is topped up.",
    )
    @Test
    fun `a tale opened again still offers the notes she typed, and puts them back`() = runTest(testDispatcher) {
        val vm = reopenedVm(takenDraft)
        assertEquals("all ate, water topped up", vm.uiState.value.keptNotes?.notes)
        val writes = mutableListOf<Map<String, Any?>>()
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), capture(writes)) } returns Result.success(Unit)
        vm.restoreNotes()
        advanceUntilIdle()
        assertEquals("all ate, water topped up", vm.uiState.value.report.bodyCopy)
        assertNull(vm.uiState.value.keptNotes)
        assertEquals(
            listOf(mapOf("bodyCopy" to "all ate, water topped up", "keptNotes" to "", "keptNotesDraft" to "")),
            writes.toList(),
        )
    }
    @Test
    fun `asking again after a reopen works from her notes, or from the narrative once she changed it`() = runTest(testDispatcher) {
        val reqs = mutableListOf<GenerateRequest>()
        coEvery { mockRepo.generate(capture(reqs), any()) } returns
            Result.success(GenerateResponse(generatedCopy = "Another."))
        val vm = reopenedVm(takenDraft)
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals("all ate, water topped up", reqs[0].raw_notes)
        vm.updateBodyCopy("Everyone ate and the water is topped up. And a nap.")
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals("Everyone ate and the water is topped up. And a nap.", reqs[1].raw_notes)
    }
    @Test
    fun `a tale saved before the notes were kept opens with nothing to put back`() = runTest(testDispatcher) {
        val old = takenDraft.copy(keptNotes = null, keptNotesDraft = null)
        val vm = reopenedVm(old)
        assertNull(vm.uiState.value.keptNotes)
        val writes = mutableListOf<Map<String, Any?>>()
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), capture(writes)) } returns Result.success(Unit)
        vm.restoreNotes()
        vm.updateBodyCopy("Typed over.")
        vm.persistDraft()
        advanceUntilIdle()
        // A stored null and a blank are the same thing: neither is written back.
        assertEquals(listOf(mapOf<String, Any?>("bodyCopy" to "Typed over.")), writes.toList())
    }
    @Test
    fun `a sent tale that still carries notes offers none back`() = runTest(testDispatcher) {
        val vm = reopenedVm(takenDraft.copy(status = "SENT"))
        assertNull(vm.uiState.value.keptNotes)
        vm.restoreNotes()
        advanceUntilIdle()
        assertEquals("Everyone ate and the water is topped up.", vm.uiState.value.report.bodyCopy)
    }
    @Test
    fun `a tale already sent never has the notes saved onto it`() = runTest(testDispatcher) {
        coEvery { mockRepo.generate(any(), any()) } returns
            Result.success(GenerateResponse(generatedCopy = "A new draft."))
        val vm = reopenedVm(
            KinCareReport(id = "rep9", sessionId = "ses1", kinfolkId = "kf1", bodyCopy = "typed", status = "SENT"),
        )
        vm.generateDraft()
        advanceUntilIdle()
        vm.useAuntieDraft()
        advanceUntilIdle()
        val report = vm.uiState.value.report
        assertEquals("A new draft.", report.bodyCopy)
        assertEquals("", report.keptNotes)
        assertEquals("", report.keptNotesDraft)
        // Still on screen, so she can go back before she saves her changes.
        assertEquals("typed", vm.uiState.value.keptNotes?.notes)
    }
    @Test
    fun `asking again works from the typed notes and feeds the prior opener back`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("fed the cats")
        val reqs = mutableListOf<GenerateRequest>()
        coEvery { mockRepo.generate(capture(reqs), any()) } returnsMany listOf(
            Result.success(GenerateResponse(generatedCopy = "Well!!!! they were great.")),
            Result.success(GenerateResponse(generatedCopy = "Nova greeted me at the door.")),
            Result.success(GenerateResponse(generatedCopy = "Third.")),
        )
        vm.generateDraft()
        advanceUntilIdle()
        // Asked again while the first is only offered.
        vm.generateDraft()
        advanceUntilIdle()
        // Asked again after TAKING a draft: still her notes, never the draft.
        vm.useAuntieDraft()
        advanceUntilIdle()
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals(3, reqs.size)
        assertNull(reqs[0].avoid_opening)
        assertEquals("Well!!!!", reqs[1].avoid_opening)
        assertEquals("fed the cats", reqs[1].raw_notes)
        assertEquals("fed the cats", reqs[2].raw_notes)
        assertEquals("Nova", reqs[2].avoid_opening)
        // A second draft taken over the first still goes back to what she typed.
        vm.useAuntieDraft()
        vm.restoreNotes()
        advanceUntilIdle()
        assertEquals("fed the cats", vm.uiState.value.report.bodyCopy)
    }
    @Test
    fun `generateDraft with blank notes errors and never calls the generator`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals(AskAuntieCopy.NEEDS_NOTES, vm.uiState.value.askError)
        // #2053: under the button, not on the page banner at the bottom.
        assertNull(vm.uiState.value.error)
        vm.updateBodyCopy("a walk")
        assertNull(vm.uiState.value.askError)
        coVerify(exactly = 0) { mockRepo.generate(any(), any()) }
    }
    @Test
    fun `a failed generate says so plainly and keeps the notes`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("all ate")
        coEvery { mockRepo.generate(any(), any()) } returnsMany listOf(
            Result.failure(IllegalStateException("generate failed with code 502: {\"error\":\"Claude API error: overloaded req_011\"}")),
            Result.failure(java.net.UnknownHostException("Unable to resolve host auntieos-ttpc.web.app")),
            Result.failure(GenerateFailure("Auntie's draft kept bringing up Kiwi, who is not on this visit, so it was thrown away.")),
        )
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals(AskAuntieCopy.FAILED, vm.uiState.value.askError)
        assertFalse(vm.uiState.value.isGenerating)
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals(AskAuntieCopy.UNREACHABLE, vm.uiState.value.askError)
        vm.generateDraft()
        advanceUntilIdle()
        assertEquals(
            "Auntie's draft kept bringing up Kiwi, who is not on this visit, so it was thrown away.",
            vm.uiState.value.askError,
        )
        assertEquals("all ate", vm.uiState.value.report.bodyCopy)
        assertNull(vm.uiState.value.auntieDraft)
    }
    // ---- #1816: the send says who the household told, from the server ----
    private fun stubSendable() {
        coEvery { mockKinCareRepo.getKinCareSession("ses1") } returns Result.success(TestFixtures.session1)
        coEvery { mockRepo.getKinfolkById("kf1") } returns Result.success(TestFixtures.kinfolk1)
        coEvery { mockRepo.getKin("kf1") } returns Result.success(emptyList())
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        coEvery { mockKinCareRepo.createKinCareReport(any()) } returns Result.success("rep-1")
        coEvery { mockKinCareRepo.updateKinCareReportFields(any(), any()) } returns Result.success(Unit)
        coEvery { mockKinCareRepo.markReportSent(any(), any(), any(), any(), any()) } returns Result.success(Unit)
        coEvery { mockRepo.isCurrentUserOwner() } returns Result.success(true)
    }
    @Test
    fun `1816 HAPPY Send asks first, names who will be told, and the message says who was`() = runTest(testDispatcher) {
        stubSendable()
        coEvery { mockNotifier.previewHousehold("kf1", "kintale.published", null) } returns
            Result.success(com.tribetails.auntieos.domain.HouseholdNoticePreview.Ready(true, null, "Dre East", listOf("email")))
        coEvery { mockNotifier.notify(VisitNotifier.Event.REPORT_SENT, any(), any(), any(), any(), any()) } returns
            Result.success(
                VisitNotifier.DispatchResult(
                    dispatchIds = listOf("n1"),
                    suppressed = false,
                    notice = com.tribetails.auntieos.data.contracts.HouseholdNoticeDto(true, null, "Dre East", listOf("email")),
                ),
            )
        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()
        vm.updateBodyCopy("Biscuit had a great walk!")
        vm.requestSend()
        advanceUntilIdle()
        assertTrue(vm.uiState.value.sendConfirmOpen)
        coVerify(exactly = 0) { mockNotifier.notify(any(), any(), any(), any(), any(), any()) }
        assertEquals("Dre East will get an email.", vm.sendConfirmLine())
        assertEquals(
            "Send to Rosa Parks. Dre East will get an email. This cannot be undone.",
            kinTaleSendConfirmText("Rosa Parks", vm.sendConfirmLine()),
        )
        vm.send()
        advanceUntilIdle()
        assertTrue(vm.uiState.value.sentSuccessfully)
        assertEquals("KinTale sent. Dre East was sent an email.", vm.uiState.value.sentMessage)
    }
    @Test
    fun `1816 SAD notices off and no account are said, never a promise`() = runTest(testDispatcher) {
        stubSendable()
        coEvery { mockNotifier.previewHousehold(any(), any(), any()) } returns
            Result.success(com.tribetails.auntieos.domain.HouseholdNoticePreview.Ready(false, "household_has_no_portal_account", "Dre East", emptyList()))
        coEvery { mockNotifier.notify(VisitNotifier.Event.REPORT_SENT, any(), any(), any(), any(), any()) } returns
            Result.success(
                VisitNotifier.DispatchResult(
                    dispatchIds = emptyList(),
                    suppressed = true,
                    reason = "household_notices_off",
                    notice = com.tribetails.auntieos.data.contracts.HouseholdNoticeDto(false, "household_notices_off", "Dre East", emptyList()),
                ),
            )
        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()
        vm.updateBodyCopy("Biscuit had a great walk!")
        vm.requestSend()
        advanceUntilIdle()
        assertEquals("Nobody will be told: Dre East has no portal account.", vm.sendConfirmLine())
        vm.send()
        advanceUntilIdle()
        assertEquals(
            "KinTale sent. Nobody was told: notices to households are off in Settings.",
            vm.uiState.value.sentMessage,
        )
    }
    @Test
    fun `1816 ERROR the server cannot be asked and an older server answers no notice`() = runTest(testDispatcher) {
        stubSendable()
        coEvery { mockNotifier.previewHousehold(any(), any(), any()) } returns Result.failure(RuntimeException("offline"))
        coEvery { mockNotifier.notify(VisitNotifier.Event.REPORT_SENT, any(), any(), any(), any(), any()) } returns
            Result.success(VisitNotifier.DispatchResult(dispatchIds = listOf("n1"), suppressed = false))
        val vm = buildViewModel()
        vm.load("ses1", null)
        advanceUntilIdle()
        vm.updateBodyCopy("Biscuit had a great walk!")
        vm.requestSend()
        advanceUntilIdle()
        assertNull(vm.sendConfirmLine())
        assertEquals("Send to Rosa Parks. This cannot be undone.", kinTaleSendConfirmText("Rosa Parks", null))
        vm.cancelSendConfirm()
        assertFalse(vm.uiState.value.sendConfirmOpen)
        vm.send()
        advanceUntilIdle()
        assertEquals("KinTale sent.", vm.uiState.value.sentMessage)
    }

    // ── #2725: Ask LAINA beside Ask Auntie ───────────────────────────────────

    @Test
    fun `#2725 Ask Auntie sends no voice, and Ask LAINA sends laina and labels the draft hers`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("fed mia and milo")
        val reqs = mutableListOf<GenerateRequest>()
        coEvery { mockRepo.generate(capture(reqs), any()) } returnsMany listOf(
            Result.success(GenerateResponse(generatedCopy = "The cats met me at the door.", voice = "auntie")),
            Result.success(GenerateResponse(generatedCopy = "Mia and Milo were wonderful company.", voice = "laina")),
        )
        vm.generateDraft()
        advanceUntilIdle()
        assertNull(reqs[0].voice)
        assertFalse(com.google.gson.Gson().toJson(reqs[0]).contains("voice"))
        assertEquals(com.tribetails.auntieos.ui.communicate.WritingVoice.AUNTIE, vm.uiState.value.auntieDraftVoice)

        vm.generateDraft(voice = com.tribetails.auntieos.ui.communicate.WritingVoice.LAINA)
        advanceUntilIdle()
        assertEquals("laina", reqs[1].voice)
        assertEquals("Mia and Milo were wonderful company.", vm.uiState.value.auntieDraft)
        assertEquals(com.tribetails.auntieos.ui.communicate.WritingVoice.LAINA, vm.uiState.value.auntieDraftVoice)
        assertEquals(
            "LAINA's draft",
            com.tribetails.auntieos.ui.communicate.voiceDraftLabel(vm.uiState.value.auntieDraftVoice),
        )
        assertNull(vm.uiState.value.generatingVoice)
    }

    @Test
    fun `#2725 while one voice is writing the other is not asked`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("fed mia and milo")
        val gate = kotlinx.coroutines.CompletableDeferred<Result<GenerateResponse>>()
        coEvery { mockRepo.generate(any(), any()) } coAnswers { gate.await() }
        vm.generateDraft()
        assertTrue(vm.uiState.value.isGenerating)
        assertEquals(com.tribetails.auntieos.ui.communicate.WritingVoice.AUNTIE, vm.uiState.value.generatingVoice)
        vm.generateDraft(voice = com.tribetails.auntieos.ui.communicate.WritingVoice.LAINA)
        gate.complete(Result.success(GenerateResponse(generatedCopy = "Everyone ate.", voice = "auntie")))
        advanceUntilIdle()
        coVerify(exactly = 1) { mockRepo.generate(any(), any()) }
        assertEquals(com.tribetails.auntieos.ui.communicate.WritingVoice.AUNTIE, vm.uiState.value.auntieDraftVoice)
        assertFalse(vm.uiState.value.isGenerating)
    }

    @Test
    fun `#2725 Ask LAINA with no notes names LAINA`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("")
        vm.generateDraft(voice = com.tribetails.auntieos.ui.communicate.WritingVoice.LAINA)
        assertEquals("Jot a few notes first so LAINA has something to work with.", vm.uiState.value.askError)
    }

    @Test
    fun `#2725 a LAINA ask the generator answered as Auntie shows no draft`() = runTest(testDispatcher) {
        val vm = loadedVmWithKinfolk()
        vm.updateBodyCopy("fed mia and milo")
        coEvery { mockRepo.generate(any(), any()) } returns
            Result.failure(GenerateFailure(com.tribetails.auntieos.ui.communicate.LAINA_NOT_READY_COPY))
        vm.generateDraft(voice = com.tribetails.auntieos.ui.communicate.WritingVoice.LAINA)
        advanceUntilIdle()
        assertNull(vm.uiState.value.auntieDraft)
        assertEquals("LAINA cannot write drafts yet. Ask Auntie for now.", vm.uiState.value.askError)
    }

    // ── #1842 #1896 (walk 2026-11-10, test household T1) ────────────────────
    // The composer's Moments and its "Goes to" row ("On this visit") both draw
    // from kinList. Kin 1 and Kin 2 were added by the household, so the visit
    // stores their card ids (#2350); since #2839 they are found by card id when
    // the household's cards confirm the link (the real check over T1's cards).
    private fun loadT1(links: Map<String, String>): KinTaleReportViewModel {
        val visit = KinCareSession(
            id = "ses-t1",
            kinfolkId = HouseholdAddedKin.T1,
            serviceType = "30 Minute Quick Check",
            status = "DEPARTED",
            kinIds = HouseholdAddedKin.visitKinIds,
        )
        coEvery { mockKinCareRepo.getKinCareSession("ses-t1") } returns Result.success(visit)
        coEvery { mockRepo.getKinfolkById(HouseholdAddedKin.T1) } returns Result.success(null)
        coEvery { mockRepo.getKin(HouseholdAddedKin.T1) } returns Result.success(HouseholdAddedKin.kin)
        coEvery { mockRepo.getCardLinks(HouseholdAddedKin.T1) } returns Result.success(links)
        coEvery { mockRepo.getActiveTemplateForService(any()) } returns Result.success(null)
        coEvery { mockRepo.getMediaFiles(any(), any()) } returns Result.success(emptyList())
        val vm = buildViewModel()
        vm.load("ses-t1", null)
        return vm
    }
    @Test
    fun `#1842 #1896 a T1 visit lists all four Kin, two under their card ids`() = runTest(testDispatcher) {
        val vm = loadT1(HouseholdAddedKin.cardLinks())
        advanceUntilIdle()
        val state = vm.uiState.value
        assertNull(state.error)
        assertEquals(listOf("Juniper", "Biscuit", "Pepper", "Mochi"), state.kinList.map { it.name })
        // Each row keeps the id the visit stores, so Moments answers attach to it.
        assertEquals(HouseholdAddedKin.visitKinIds, state.kinList.map { it.id })
    }
    @Test
    fun `#1842 #1896 without a confirmed card link a T1 visit shows the walk's symptom`() = runTest(testDispatcher) {
        val vm = loadT1(emptyMap())
        advanceUntilIdle()
        val state = vm.uiState.value
        assertEquals(listOf("Pepper", "Mochi"), state.kinList.map { it.name })
    }
}
