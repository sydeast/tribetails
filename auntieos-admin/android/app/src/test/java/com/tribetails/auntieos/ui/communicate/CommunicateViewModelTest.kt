package com.tribetails.auntieos.ui.communicate

import com.tribetails.auntieos.TestFixtures
import com.tribetails.auntieos.data.model.GenerateResponse
import com.tribetails.auntieos.data.model.HouseholdBank
import com.tribetails.auntieos.data.model.SmsMessage
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.RecentComms
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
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
class CommunicateViewModelTest {

    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var mockRepo: AuntieRepository

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        mockRepo = mockk()
        coEvery { mockRepo.getKinfolk() } returns Result.success(TestFixtures.allKinfolk)
        // Comms-box reads are screen-driven (loadCommsBox), not triggered by
        // selectKinfolk, but stub sensible defaults so any flow that does reach them
        // never NPEs on a bare mock.
        coEvery { mockRepo.recentCommsForKinfolk(any()) } returns Result.success(RecentComms())
        coEvery { mockRepo.latestThreadMessage(any()) } returns Result.success(null)
        // The household bank is the third destination (issue #461) and is read in
        // the same batch as the dossier, so every selectKinfolk flow reaches it.
        // Default it to "no bank on file", which is the common real state.
        coEvery { mockRepo.getHouseholdBank(any()) } returns Result.success(null)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun buildViewModel() = CommunicateViewModel(repo = mockRepo)

    @Test
    fun `init loads kinfolk list`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()

        assertEquals(2, vm.uiState.value.kinfolkList.size)
        assertFalse(vm.uiState.value.kinfolkLoading)
    }

    @Test
    fun `init sets error when kinfolk load fails`() = runTest(testDispatcher) {
        coEvery { mockRepo.getKinfolk() } returns Result.failure(RuntimeException("Network error"))

        val vm = buildViewModel()
        advanceUntilIdle()

        assertNotNull(vm.uiState.value.error)
        assertFalse(vm.uiState.value.kinfolkLoading)
    }

    @Test
    fun `setCommType updates commType in state`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        vm.setCommType("follow_up")
        assertEquals("follow_up", vm.uiState.value.commType)
    }

    @Test
    fun `generate sets error when rawNotes is blank`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()

        vm.setRawNotes("")
        vm.generate()

        assertNotNull(vm.uiState.value.error)
        assertFalse(vm.uiState.value.isGenerating)
    }

    @Test
    fun `generate populates generatedCopy on success`() = runTest(testDispatcher) {
        val response = GenerateResponse(
            generatedCopy = "Great visit!",
            draftId = "d1",
            kinfolkId = "kf1",
            kinfolkName = "Rosa Parks",
            communicationType = "visit_report",
            model = "claude-3"
        )
        coEvery { mockRepo.generate(any()) } returns Result.success(response)

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.setCommType("blog_post") // recipient-less, so no recipient required
        vm.setRawNotes("Biscuit was great today")
        vm.generate()
        advanceUntilIdle()

        val state = vm.uiState.value
        assertEquals("Great visit!", state.generatedCopy)
        assertEquals("d1", state.draftId)
        assertFalse(state.isGenerating)
        assertNull(state.error)
    }

    @Test
    fun `generate sets error on failure`() = runTest(testDispatcher) {
        coEvery { mockRepo.generate(any()) } returns Result.failure(RuntimeException("AI error"))

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.setCommType("blog_post") // recipient-less, so generate reaches the AI call
        vm.setRawNotes("Some notes")
        vm.generate()
        advanceUntilIdle()

        assertNotNull(vm.uiState.value.error)
        assertFalse(vm.uiState.value.isGenerating)
    }

    @Test
    fun `approveDraft sets error when no draftId`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()

        vm.approveDraft()

        assertNotNull(vm.uiState.value.error)
    }

    @Test
    fun `approveDraft sets savedDraftId on success`() = runTest(testDispatcher) {
        val response = GenerateResponse(
            generatedCopy = "Great!",
            draftId = "d1",
            kinfolkId = "kf1"
        )
        coEvery { mockRepo.generate(any()) } returns Result.success(response)
        coEvery { mockRepo.approveDraft(any(), any(), any()) } returns Result.success(Unit)
        // Approve writes an audit entry after the promote lands, so the happy
        // path reaches this call too. Leaving it unstubbed against a strict mockk
        // is what exposed the swallowed-exception bug this stub now steps past.
        coEvery { mockRepo.logActivity(any()) } returns Result.success(Unit)

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.setCommType("blog_post") // recipient-less, so generate proceeds
        vm.setRawNotes("notes")
        vm.generate()
        advanceUntilIdle()

        vm.approveDraft()
        advanceUntilIdle()

        assertEquals("d1", vm.uiState.value.savedDraftId)
        assertNotNull(vm.uiState.value.successMessage)
        assertFalse(vm.uiState.value.isSaving)
    }

    @Test
    fun `approveDraft sets error on failure`() = runTest(testDispatcher) {
        val response = GenerateResponse(generatedCopy = "Great!", draftId = "d1", kinfolkId = "kf1")
        coEvery { mockRepo.generate(any()) } returns Result.success(response)
        coEvery { mockRepo.approveDraft(any(), any(), any()) } returns Result.failure(RuntimeException("Save failed"))

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.setCommType("blog_post") // recipient-less, so generate proceeds
        vm.setRawNotes("notes")
        vm.generate()
        advanceUntilIdle()

        vm.approveDraft()
        advanceUntilIdle()

        assertNotNull(vm.uiState.value.error)
        assertFalse(vm.uiState.value.isSaving)
    }

    @Test
    fun `selectKinfolk sets selectedKinfolk and loads profiles`() = runTest(testDispatcher) {
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.selectKinfolk(TestFixtures.kinfolk1)
        advanceUntilIdle()

        assertEquals(TestFixtures.kinfolk1, vm.uiState.value.selectedKinfolk)
    }

    @Test
    fun `selectKinfolk loads the household bank alongside the dossier`() = runTest(testDispatcher) {
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        coEvery { mockRepo.getHouseholdBank(any()) } returns Result.success(
            HouseholdBank(householdId = TestFixtures.kinfolk1.id, tldr = "Side gate, code on the lockbox."),
        )

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.selectKinfolk(TestFixtures.kinfolk1)
        advanceUntilIdle()

        coVerify { mockRepo.getHouseholdBank(TestFixtures.kinfolk1.id) }
        assertEquals("Side gate, code on the lockbox.", vm.uiState.value.householdBank?.tldr)
    }

    @Test
    fun `a household with no bank yet reads as null, which is not an error`() = runTest(testDispatcher) {
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.selectKinfolk(TestFixtures.kinfolk1)
        advanceUntilIdle()

        assertNull(vm.uiState.value.householdBank)
        assertNull(vm.uiState.value.error)
    }

    @Test
    fun `switching recipients drops the previous household's bank`() = runTest(testDispatcher) {
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        coEvery { mockRepo.getHouseholdBank(TestFixtures.kinfolk1.id) } returns Result.success(
            HouseholdBank(householdId = TestFixtures.kinfolk1.id, tldr = "First household."),
        )
        coEvery { mockRepo.getHouseholdBank(TestFixtures.kinfolk2.id) } returns Result.success(null)

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.selectKinfolk(TestFixtures.kinfolk1)
        advanceUntilIdle()
        assertEquals("First household.", vm.uiState.value.householdBank?.tldr)

        // A bank is one household's, so it must not linger on the next one.
        vm.selectKinfolk(TestFixtures.kinfolk2)
        advanceUntilIdle()
        assertNull(vm.uiState.value.householdBank)
    }

    @Test
    fun `loadCommsBox with flag off loads raw-latest box without calling recap`() = runTest(testDispatcher) {
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        coEvery { mockRepo.recentCommsForKinfolk(any()) } returns Result.success(
            RecentComms(
                sms = listOf(
                    SmsMessage(
                        id = "s1",
                        kinfolkId = "kf1",
                        timestamp = "2026-06-10T00:00:00Z",
                        body = "see you Tuesday",
                    ),
                ),
            ),
        )

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.selectKinfolk(TestFixtures.kinfolk1.copy(id = "kf1"))
        vm.loadCommsBox("kf1", recapFlagOn = false) // flag OFF -> recap callable not invoked
        advanceUntilIdle()

        val box = vm.uiState.value.commsBox
        assertTrue(box is CommsBoxState.RawLatest)
        assertNull(vm.uiState.value.commsRecapError)
        coVerify(exactly = 0) { mockRepo.recapRecentComms(any()) }
    }

    @Test
    fun `clearError resets error to null`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        vm.generate()

        assertNotNull(vm.uiState.value.error)
        vm.clearError()
        assertNull(vm.uiState.value.error)
    }

    @Test
    fun `generate called twice while in-flight only invokes repo once`() {
        // Uses StandardTestDispatcher so coroutines are NOT auto-advanced, letting us
        // call generate() a second time while the first coroutine is still queued.
        val std = StandardTestDispatcher()
        Dispatchers.setMain(std)
        val localRepo: AuntieRepository = mockk()
        coEvery { localRepo.getKinfolk() } returns Result.success(emptyList())
        coEvery { localRepo.generate(any()) } returns Result.success(
            GenerateResponse(
                generatedCopy = "Hello",
                draftId = "d1",
                kinfolkId = "kf1",
                kinfolkName = "Rosa",
                communicationType = "visit_report",
                model = "claude-3"
            )
        )
        kotlinx.coroutines.test.TestScope(std).run {
            val vm = CommunicateViewModel(repo = localRepo)
            advanceUntilIdle()

            vm.setCommType("blog_post") // recipient-less, so generate proceeds
            vm.setRawNotes("Visited today, dogs were great")
            vm.generate()       // sets isGenerating=true synchronously, queues coroutine
            vm.generate()       // isGenerating is true -> should be ignored
            advanceUntilIdle()

            coVerify(exactly = 1) { localRepo.generate(any()) }
        }
        Dispatchers.setMain(testDispatcher)
    }

    // H-A3: synthesizeProfile with no kinfolk selected must set error - not silently return
    @Test
    fun `synthesizeProfile sets error when no kinfolk is selected`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()

        // No kinfolk selected - selectedKinfolk is null
        vm.synthesizeProfile()
        advanceUntilIdle()

        assertNotNull(
            "synthesizeProfile() must set an error when called with no kinfolk selected",
            vm.uiState.value.error
        )
        assertFalse(vm.uiState.value.isSynthesizing)
    }

    @Test
    fun `synthesizeProfile sets error on failure`() = runTest(testDispatcher) {
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        coEvery { mockRepo.synthesizeProfile(any()) } returns Result.failure(RuntimeException("Synth failed"))

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.selectKinfolk(TestFixtures.kinfolk1)
        advanceUntilIdle()

        vm.synthesizeProfile()
        advanceUntilIdle()

        assertNotNull(vm.uiState.value.error)
        assertFalse(vm.uiState.value.isSynthesizing)
    }

    @Test
    fun `synthesizeProfile sets successMessage on success`() = runTest(testDispatcher) {
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        coEvery { mockRepo.synthesizeProfile(any()) } returns Result.success(Unit)

        val vm = buildViewModel()
        advanceUntilIdle()

        vm.selectKinfolk(TestFixtures.kinfolk1)
        advanceUntilIdle()

        vm.synthesizeProfile()
        advanceUntilIdle()

        assertFalse(vm.uiState.value.isSynthesizing)
        assertEquals("Profile updated from recent history.", vm.uiState.value.successMessage)
        assertNull(vm.uiState.value.error)
    }

    // spec 19 item 2: recipient-needing types require a recipient before generate.
    @Test
    fun `generate sets error when recipient-needing type has no recipient`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()

        vm.setCommType("visit_report") // needs a recipient
        vm.setRawNotes("Biscuit was great")
        vm.generate()
        advanceUntilIdle()

        assertNotNull(vm.uiState.value.error)
        assertEquals("", vm.uiState.value.generatedCopy)
    }

    @Test
    fun `needsRecipient is false only for blog and social`() {
        assertFalse(needsRecipient("blog_post"))
        assertFalse(needsRecipient("social_post"))
        assertTrue(needsRecipient("visit_report"))
        assertTrue(needsRecipient("email"))
        assertTrue(needsRecipient("sms"))
    }

    // ── kinfolk_id on the generate request ──────────────────────────────────
    // The picker has always resolved a real Kinfolk; until this slice the id was
    // thrown away and the server re-derived the household from the display name
    // by a case-folded startsWith scan, so two Danas could feed the model the
    // wrong dossier.
    @Test
    fun `generate sends the resolved kinfolk id, not just the display name`() = runTest(testDispatcher) {
        val captured = slot<com.tribetails.auntieos.data.model.GenerateRequest>()
        coEvery { mockRepo.generate(capture(captured)) } returns
            Result.success(GenerateResponse(generatedCopy = "copy", draftId = "d1"))
        coEvery { mockRepo.getDossier(any()) } returns Result.success(null)
        coEvery { mockRepo.getKin(any()) } returns Result.success(emptyList())
        val vm = buildViewModel()
        advanceUntilIdle()
        val kf = TestFixtures.allKinfolk.first()
        vm.selectKinfolk(kf)
        vm.setCommType("email")
        vm.setRawNotes("notes")
        vm.generate()
        advanceUntilIdle()
        assertEquals(kf.id, captured.captured.kinfolk_id)
        assertEquals(kf.displayName, captured.captured.recipient)
    }
    @Test
    fun `generate sends no kinfolk id for a recipient-less type`() = runTest(testDispatcher) {
        val captured = slot<com.tribetails.auntieos.data.model.GenerateRequest>()
        coEvery { mockRepo.generate(capture(captured)) } returns
            Result.success(GenerateResponse(generatedCopy = "copy", draftId = "d1"))
        val vm = buildViewModel()
        advanceUntilIdle()
        vm.setCommType("blog_post")
        vm.setRawNotes("notes")
        vm.generate()
        advanceUntilIdle()
        assertNull(captured.captured.kinfolk_id)
        assertEquals("", captured.captured.recipient)
    }
    // ── approve writes an audit entry, AFTER the Firestore write ────────────
    // The screen has printed "logs it to the audit trail" since it was written,
    // and nothing in ui/communicate ever called logActivity. Ordering matters:
    // an entry written after a FAILED promote would assert an approval that does
    // not exist.
    @Test
    fun `approveDraft writes a DRAFT_APPROVED audit entry with the draft as target and the household as familyId`() =
        runTest(testDispatcher) {
            val entry = slot<com.tribetails.auntieos.data.admin.ActivityLogEntry>()
            coEvery { mockRepo.generate(any()) } returns
                Result.success(GenerateResponse(generatedCopy = "copy", draftId = "d1", kinfolkId = "kf1"))
            coEvery { mockRepo.approveDraft(any(), any(), any()) } returns Result.success(Unit)
            coEvery { mockRepo.logActivity(capture(entry)) } returns Result.success(Unit)
            val vm = buildViewModel()
            advanceUntilIdle()
            vm.setCommType("blog_post")
            vm.setRawNotes("notes")
            vm.generate()
            advanceUntilIdle()
            vm.approveDraft()
            advanceUntilIdle()
            assertEquals("DRAFT_APPROVED", entry.captured.actionType)
            assertEquals("d1", entry.captured.targetId)
            assertEquals("generated_drafts", entry.captured.targetCollection)
            assertEquals("SUCCESS", entry.captured.status)
            // #1747: words for the Activity Log; the household rides as familyId.
            assertEquals("Approved an Auntie AI draft", entry.captured.description)
            assertEquals("kf1", entry.captured.familyId)
        }
    @Test
    fun `approveDraft writes NO audit entry when the Firestore promote fails`() = runTest(testDispatcher) {
        coEvery { mockRepo.generate(any()) } returns
            Result.success(GenerateResponse(generatedCopy = "copy", draftId = "d1", kinfolkId = "kf1"))
        coEvery { mockRepo.approveDraft(any(), any(), any()) } returns Result.failure(RuntimeException("denied"))
        coEvery { mockRepo.logActivity(any()) } returns Result.success(Unit)
        val vm = buildViewModel()
        advanceUntilIdle()
        vm.setCommType("blog_post")
        vm.setRawNotes("notes")
        vm.generate()
        advanceUntilIdle()
        vm.approveDraft()
        advanceUntilIdle()
        coVerify(exactly = 0) { mockRepo.logActivity(any()) }
        assertNull(vm.uiState.value.savedDraftId)
    }
    // The regression guard for the bug the missing stub above exposed. A Result
    // failure is the polite case; this is the rude one. The repo wraps the audit
    // call in runCatching so it should never throw, and trusting that was the
    // mistake: the state update recording the approval sits below the audit call,
    // so anything escaping there skips it, and viewModelScope's SupervisorJob
    // swallows the exception without a word. The operator is then left with a
    // spinner on a draft that IS approved, no message, and every reason to click
    // Approve again.
    @Test
    fun `approveDraft still reports the approval when the audit call THROWS rather than returning a failure`() =
        runTest(testDispatcher) {
            coEvery { mockRepo.generate(any()) } returns
                Result.success(GenerateResponse(generatedCopy = "copy", draftId = "d1", kinfolkId = "kf1"))
            coEvery { mockRepo.approveDraft(any(), any(), any()) } returns Result.success(Unit)
            coEvery { mockRepo.logActivity(any()) } throws IllegalStateException("callable transport died")

            val vm = buildViewModel()
            advanceUntilIdle()
            vm.setCommType("blog_post")
            vm.setRawNotes("notes")
            vm.generate()
            advanceUntilIdle()
            vm.approveDraft()
            advanceUntilIdle()

            // The draft really was promoted, so the UI must say so.
            assertEquals("d1", vm.uiState.value.savedDraftId)
            assertFalse(vm.uiState.value.isSaving)
            assertTrue(vm.uiState.value.successMessage!!.contains("callable transport died"))
        }

    @Test
    fun `approveDraft still reports success when the audit entry fails, and says the entry is missing`() =
        runTest(testDispatcher) {
            coEvery { mockRepo.generate(any()) } returns
                Result.success(GenerateResponse(generatedCopy = "copy", draftId = "d1", kinfolkId = "kf1"))
            coEvery { mockRepo.approveDraft(any(), any(), any()) } returns Result.success(Unit)
            coEvery { mockRepo.logActivity(any()) } returns Result.failure(RuntimeException("audit chain busy"))
            val vm = buildViewModel()
            advanceUntilIdle()
            vm.setCommType("blog_post")
            vm.setRawNotes("notes")
            vm.generate()
            advanceUntilIdle()
            vm.approveDraft()
            advanceUntilIdle()
            assertEquals("d1", vm.uiState.value.savedDraftId)
            assertTrue(vm.uiState.value.successMessage!!.contains("audit chain busy"))
        }
    // ── external send ───────────────────────────────────────────────────────
    @Test
    fun `sendExternal marks the message transactional, so a marketing opt-out cannot drop it`() =
        runTest(testDispatcher) {
            val transactional = slot<Boolean>()
            coEvery {
                mockRepo.sendExternalMessage(any(), any(), any(), any(), capture(transactional), trainsVoices = any())
            } returns Result.success(
                com.tribetails.auntieos.data.repository.ExternalSendResult("email", "p1", "d***@example.com"),
            )
            val vm = buildViewModel()
            advanceUntilIdle()
            vm.setExternalTo("dana@example.com")
            vm.setExternalSubject("Nova")
            vm.setExternalBody("She had a big day.")
            vm.sendExternal()
            advanceUntilIdle()
            assertTrue(transactional.captured)
        }
    @Test
    fun `sendExternal replaces the opt-out sentinel with copy the operator can act on`() =
        runTest(testDispatcher) {
            coEvery { mockRepo.sendExternalMessage(any(), any(), any(), any(), any(), trainsVoices = any()) } returns
                Result.failure(RuntimeException("FAILED_PRECONDITION: recipient_opted_out"))
            val vm = buildViewModel()
            advanceUntilIdle()
            vm.setExternalTo("dana@example.com")
            vm.setExternalSubject("Nova")
            vm.setExternalBody("Body")
            vm.sendExternal()
            advanceUntilIdle()
            assertEquals(
                "This recipient has opted out. Nothing was sent. Remove their suppression before sending again.",
                vm.uiState.value.externalError,
            )
        }
    @Test
    fun `sendExternal accepts an international number the old US-only rule blocked`() = runTest(testDispatcher) {
        coEvery { mockRepo.sendExternalMessage(any(), any(), any(), any(), any(), trainsVoices = any()) } returns
            Result.success(com.tribetails.auntieos.data.repository.ExternalSendResult("sms", "p1", "+4****0123"))
        val vm = buildViewModel()
        advanceUntilIdle()
        vm.setExternalChannel(ExternalChannel.Sms)
        vm.setExternalTo("+447700900123")
        vm.setExternalBody("Body")
        vm.sendExternal()
        advanceUntilIdle()
        assertNull(vm.uiState.value.externalError)
        assertEquals("+4****0123", vm.uiState.value.externalSentRedacted)
    }
    // ── #1999 Saved drafts ──────────────────────────────────────────────────
    @Test
    fun `#1999 loadSavedDrafts lists Communicate drafts only, never a KinTale draft`() = runTest(testDispatcher) {
        coEvery { mockRepo.getGeneratedDrafts(any()) } returns Result.success(
            listOf(
                com.tribetails.auntieos.data.model.Draft(id = "tale", status = "pending", communicationType = "visit_report", generatedCopy = "A tale"),
                com.tribetails.auntieos.data.model.Draft(id = "email", status = "pending", communicationType = "email", generatedCopy = "An email"),
            ),
        )
        val vm = buildViewModel()
        vm.loadSavedDrafts()
        advanceUntilIdle()
        val s = vm.uiState.value
        assertEquals(listOf("email"), s.savedDrafts.map { it.id })
        assertTrue(s.savedDraftsLoaded)
        assertNull(s.savedDraftsError)
        assertFalse(s.savedDraftsCapped)
    }
    @Test
    fun `#1999 a failed Saved drafts read says so, never an empty list`() = runTest(testDispatcher) {
        coEvery { mockRepo.getGeneratedDrafts(any()) } returns Result.failure(RuntimeException("denied"))
        val vm = buildViewModel()
        vm.loadSavedDrafts()
        advanceUntilIdle()
        val s = vm.uiState.value
        assertEquals("denied", s.savedDraftsError)
        assertFalse(s.savedDraftsLoaded)
        assertFalse(s.savedDraftsLoading)
    }
}
