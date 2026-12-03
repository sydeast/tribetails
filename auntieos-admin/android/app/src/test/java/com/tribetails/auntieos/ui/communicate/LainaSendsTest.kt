package com.tribetails.auntieos.ui.communicate

import com.tribetails.auntieos.TestFixtures
import com.tribetails.auntieos.data.model.GenerateRequest
import com.tribetails.auntieos.data.model.GenerateResponse
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.ExternalSendResult
import com.tribetails.auntieos.data.repository.RecentComms
import com.tribetails.auntieos.ui.inbox.InboxViewModel
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * #2725 ruling, 2026-12-01: each owner send says which writing voice it
 * teaches (Auntie, LAINA or both; Auntie until she picks), and Communicate can
 * ask LAINA for a draft. Mirrors admin web's ExternalSendPanel, ThreadActionsCard,
 * CommunicateCompose and CommunicatePersonalize tests.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LainaSendsTest {

    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var repo: AuntieRepository

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        repo = mockk()
        coEvery { repo.getKinfolk() } returns Result.success(TestFixtures.allKinfolk)
        coEvery { repo.recentCommsForKinfolk(any()) } returns Result.success(RecentComms())
        coEvery { repo.latestThreadMessage(any()) } returns Result.success(null)
        coEvery { repo.getHouseholdBank(any()) } returns Result.success(null)
        coEvery { repo.listRecentSends() } returns Result.success(emptyList())
        every { repo.observeSmsMessages() } returns flowOf(emptyList())
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val sent = ExternalSendResult("email", "p1", "d***@example.com")

    // ── Send outside the tribe ───────────────────────────────────────────────

    // Ruling 2026-12-03: a send outside the tribe teaches no voice unless she ticks one.
    @Test
    fun `send outside the tribe starts on None and sends an empty voice list`() = runTest(testDispatcher) {
        val voices = slot<List<String>>()
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns Result.success(sent)
        val vm = CommunicateViewModel(repo = repo)
        assertEquals(TrainsChoice.NONE, vm.uiState.value.externalTrains)
        vm.setExternalTo("dana@example.com")
        vm.setExternalSubject("Nova")
        vm.setExternalBody("She had a big day.")
        vm.sendExternal()
        advanceUntilIdle()
        assertEquals(emptyList<String>(), voices.captured)
    }

    @Test
    fun `send outside the tribe teaches Auntie when the owner ticks Auntie`() = runTest(testDispatcher) {
        val voices = slot<List<String>>()
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns Result.success(sent)
        val vm = CommunicateViewModel(repo = repo)
        vm.setExternalTo("dana@example.com")
        vm.setExternalSubject("Nova")
        vm.setExternalBody("She had a big day.")
        vm.setExternalTrains(TrainsChoice.AUNTIE)
        vm.sendExternal()
        advanceUntilIdle()
        assertEquals(listOf("auntie"), voices.captured)
    }

    @Test
    fun `send outside the tribe carries LAINA, or both, when the owner picks it`() = runTest(testDispatcher) {
        val voices = mutableListOf<List<String>>()
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns Result.success(sent)
        val vm = CommunicateViewModel(repo = repo)
        vm.setExternalTo("dana@example.com")
        vm.setExternalSubject("Nova")
        vm.setExternalBody("She had a big day.")
        vm.setExternalTrains(TrainsChoice.LAINA)
        vm.sendExternal()
        advanceUntilIdle()
        vm.setExternalTrains(TrainsChoice.BOTH)
        vm.sendExternal()
        advanceUntilIdle()
        assertEquals(listOf(listOf("laina"), listOf("auntie", "laina")), voices)
    }

    // Ruling 2026-12-03: the choice is per send.
    @Test
    fun `send outside the tribe is back on None after a send goes out, so the next teaches nothing`() = runTest(testDispatcher) {
        val voices = mutableListOf<List<String>>()
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns Result.success(sent)
        val vm = CommunicateViewModel(repo = repo)
        vm.setExternalTo("dana@example.com")
        vm.setExternalSubject("Nova")
        vm.setExternalBody("She had a big day.")
        vm.setExternalTrains(TrainsChoice.BOTH)
        vm.sendExternal()
        advanceUntilIdle()
        assertEquals(TrainsChoice.NONE, vm.uiState.value.externalTrains)
        vm.sendExternal()
        advanceUntilIdle()
        assertEquals(listOf(listOf("auntie", "laina"), emptyList<String>()), voices)
    }

    @Test
    fun `a send outside the tribe that fails keeps her choice for the retry`() = runTest(testDispatcher) {
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), any()) } returns
            Result.failure(Exception("provider down"))
        val vm = CommunicateViewModel(repo = repo)
        vm.setExternalTo("dana@example.com")
        vm.setExternalSubject("Nova")
        vm.setExternalBody("She had a big day.")
        vm.setExternalTrains(TrainsChoice.LAINA)
        vm.sendExternal()
        advanceUntilIdle()
        assertTrue(vm.uiState.value.externalError != null)
        assertEquals(TrainsChoice.LAINA, vm.uiState.value.externalTrains)
    }

    // ── Broadcast ────────────────────────────────────────────────────────────

    @Test
    fun `a broadcast carries the voices the owner picked`() = runTest(testDispatcher) {
        val voices = slot<List<String>>()
        coEvery { repo.broadcastMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns
            Result.success(BroadcastResult("b1", 3, emptyMap()))
        val vm = CommunicateViewModel(repo = repo)
        vm.setBcChannels(setOf(BroadcastChannel.Email))
        vm.setBcSubject("Spring news")
        vm.setBcBody("The Den has news.")
        assertEquals(TrainsChoice.AUNTIE, vm.uiState.value.bcTrains)
        vm.setBcTrains(TrainsChoice.BOTH)
        vm.sendBroadcast()
        advanceUntilIdle()
        assertEquals(listOf("auntie", "laina"), voices.captured)
    }

    // ── Ask LAINA on Communicate ─────────────────────────────────────────────

    @Test
    fun `Generate draft asks Auntie with no voice, and Ask LAINA asks LAINA`() = runTest(testDispatcher) {
        val requests = mutableListOf<GenerateRequest>()
        coEvery { repo.generate(capture(requests), any()) } returnsMany listOf(
            Result.success(GenerateResponse(generatedCopy = "Auntie's words", draftId = "d1", voice = "auntie")),
            Result.success(GenerateResponse(generatedCopy = "LAINA's words", draftId = "d2", voice = "laina")),
        )
        val vm = CommunicateViewModel(repo = repo)
        vm.setCommType("blog_post")
        vm.setRawNotes("notes")
        vm.generate()
        advanceUntilIdle()
        assertNull(requests[0].voice)
        assertEquals(WritingVoice.AUNTIE, vm.uiState.value.generatedVoice)
        vm.generate(voice = WritingVoice.LAINA)
        advanceUntilIdle()
        assertEquals("laina", requests[1].voice)
        assertEquals(WritingVoice.LAINA, vm.uiState.value.generatedVoice)
        assertNull(vm.uiState.value.generatingVoice)
    }

    @Test
    fun `while one voice is writing the other cannot be asked`() = runTest(testDispatcher) {
        val gate = CompletableDeferred<Result<GenerateResponse>>()
        coEvery { repo.generate(any(), any()) } coAnswers { gate.await() }
        val vm = CommunicateViewModel(repo = repo)
        vm.setCommType("blog_post")
        vm.setRawNotes("notes")
        vm.generate(voice = WritingVoice.LAINA)
        assertTrue(vm.uiState.value.isGenerating)
        assertEquals(WritingVoice.LAINA, vm.uiState.value.generatingVoice)
        vm.generate()
        gate.complete(Result.success(GenerateResponse(generatedCopy = "LAINA's words", voice = "laina")))
        advanceUntilIdle()
        coVerify(exactly = 1) { repo.generate(any(), any()) }
        assertFalse(vm.uiState.value.isGenerating)
        assertEquals("LAINA's words", vm.uiState.value.generatedCopy)
    }

    // ── Messaging text ───────────────────────────────────────────────────────

    @Test
    fun `a Messaging text teaches Auntie unless the owner picks LAINA`() = runTest(testDispatcher) {
        val voices = mutableListOf<List<String>>()
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns
            Result.success(ExternalSendResult("sms", "SM1", "+1******0001"))
        val vm = MessagingViewModel(repo = repo)
        vm.selectKinfolk(TestFixtures.kinfolk1)
        vm.onInputChange("Great walk today!")
        vm.sendMessage()
        advanceUntilIdle()
        vm.setTrains(TrainsChoice.LAINA)
        vm.onInputChange("Thank you for the kind note.")
        vm.sendMessage()
        advanceUntilIdle()
        assertEquals(listOf(listOf("auntie"), listOf("laina")), voices)
    }

    // Ruling 2026-12-03: a text thread that names no household is someone outside the tribe.
    @Test
    fun `a Messaging thread with no household starts on None, sends an empty list, and goes back to None`() = runTest(testDispatcher) {
        val voices = mutableListOf<List<String>>()
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns
            Result.success(ExternalSendResult("sms", "SM1", "+1******0001"))
        val vm = MessagingViewModel(repo = repo)
        vm.selectKinfolk(TestFixtures.kinfolk1.copy(id = ""))
        assertEquals(TrainsChoice.NONE, vm.uiState.value.trains)
        vm.onInputChange("Thanks for the quote.")
        vm.sendMessage()
        advanceUntilIdle()
        vm.setTrains(TrainsChoice.AUNTIE)
        vm.onInputChange("Lovely to meet you.")
        vm.sendMessage()
        advanceUntilIdle()
        assertEquals(TrainsChoice.NONE, vm.uiState.value.trains)
        assertEquals(listOf(emptyList(), listOf("auntie")), voices)
    }

    @Test
    fun `a Messaging household thread starts on Auntie, even after a thread with none`() = runTest(testDispatcher) {
        val vm = MessagingViewModel(repo = repo)
        vm.selectKinfolk(TestFixtures.kinfolk1.copy(id = ""))
        assertEquals(TrainsChoice.NONE, vm.uiState.value.trains)
        vm.selectKinfolk(TestFixtures.kinfolk1)
        assertEquals(TrainsChoice.AUNTIE, vm.uiState.value.trains)
    }

    // ── Inbox text reply ─────────────────────────────────────────────────────

    @Test
    fun `an Inbox text reply carries the voices the owner picked`() = runTest(testDispatcher) {
        every { repo.observeVoicemails() } returns flowOf(emptyList())
        every { repo.observeCalls() } returns flowOf(emptyList())
        every { repo.observeEmails() } returns flowOf(emptyList())
        coEvery { repo.listConversations() } returns Result.success(emptyList())
        val voices = slot<List<String>>()
        coEvery { repo.sendExternalMessage(any(), any(), any(), any(), any(), any(), capture(voices)) } returns
            Result.success(ExternalSendResult("sms", "SM1", "+1******2671"))
        val vm = InboxViewModel(repository = repo)
        vm.sendSmsReply(
            recipientPhone = "+14155552671",
            body = "hi",
            kinfolkId = null,
            voicemailId = null,
            trainsVoices = TrainsChoice.BOTH.voices,
        )
        advanceUntilIdle()
        assertEquals(listOf("auntie", "laina"), voices.captured)
    }
}
