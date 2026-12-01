package com.tribetails.auntieos.ui.inbox

import com.tribetails.auntieos.data.repository.AuntieRepository
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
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
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * #1927: Open on a household's message notice opens its conversation, and
 * coming back to the screen never closes it the way a second row tap does.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class InboxViewModelShowConversationTest {
    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var mockRepo: AuntieRepository

    @Before fun setUp() {
        Dispatchers.setMain(testDispatcher)
        mockRepo = mockk()
        every { mockRepo.observeVoicemails() } returns flowOf(emptyList())
        every { mockRepo.observeCalls() } returns flowOf(emptyList())
        every { mockRepo.observeSmsMessages() } returns flowOf(emptyList())
        every { mockRepo.observeEmails() } returns flowOf(emptyList())
        coEvery { mockRepo.listConversations() } returns Result.success(emptyList())
        coEvery { mockRepo.getConversationThread("fam1") } returns Result.success(emptyList())
    }

    @After fun tearDown() { Dispatchers.resetMain() }

    @Test
    fun `opens the named conversation and reads its thread`() = runTest(testDispatcher) {
        val vm = InboxViewModel(repository = mockRepo)
        advanceUntilIdle()
        vm.showConversation("fam1")
        advanceUntilIdle()
        assertEquals("fam1", vm.selectedConversationId.value)
        coVerify(exactly = 1) { mockRepo.getConversationThread("fam1") }
    }

    @Test
    fun `asking again leaves it open and does not read it twice`() = runTest(testDispatcher) {
        val vm = InboxViewModel(repository = mockRepo)
        advanceUntilIdle()
        vm.showConversation("fam1")
        vm.showConversation("fam1")
        advanceUntilIdle()
        assertEquals("fam1", vm.selectedConversationId.value)
        coVerify(exactly = 1) { mockRepo.getConversationThread("fam1") }
    }

    @Test
    fun `no household opens nothing`() = runTest(testDispatcher) {
        val vm = InboxViewModel(repository = mockRepo)
        advanceUntilIdle()
        vm.showConversation("  ")
        advanceUntilIdle()
        assertNull(vm.selectedConversationId.value)
        coVerify(exactly = 0) { mockRepo.getConversationThread(any()) }
    }
}
