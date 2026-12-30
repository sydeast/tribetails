package com.tribetails.auntieos.ui.directory

import com.tribetails.auntieos.HouseholdAddedKin
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.Kin411
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.KinRemovalRequestRepository
import com.tribetails.auntieos.data.repository.KinRemovalRequestRow
import com.tribetails.auntieos.data.repository.KinRemovalResolution
import com.tribetails.auntieos.domain.AddKinToVisitsAnswer
import io.mockk.CapturingSlot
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * The Kin detail screen's reads.
 *
 * The load-bearing ones are the COLD ARRIVAL (this screen is reachable from the
 * Directory's Kin tab with nothing loaded behind it, which is the case the old
 * `profileState.kinList` lookup could not serve at all) and the NARROWING (a
 * household's KinTales and visits, kept to the rows that cover this pet).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class KinDetailViewModelTest {

    private val testDispatcher = UnconfinedTestDispatcher()
    private val repo = mockk<AuntieRepository>(relaxed = true)
    private val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
    private val removalRepo = mockk<KinRemovalRequestRepository>()

    private val biscuit = Kin(
        id = "k1",
        kinfolkId = "kf1",
        name = "Biscuit",
        species = "Dog",
        breed = "Labrador Retriever",
        age = "5",
        sex = "Male",
        spayedNeutered = true,
        weight = "68 lbs",
        officeNotes = "Obsessed with sticks.",
        tags = listOf("reactive"),
    )

    private val wrens = Kinfolk(id = "kf1", firstName = "Lorna", lastName = "Wren")

    /** Inside the "next 7 days" window whichever day this suite runs. */
    private val soon: String = Instant.now().plus(2, ChronoUnit.DAYS).toString()

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        coEvery { repo.getKinByIds(any()) } returns Result.success(mapOf(biscuit.id to biscuit))
        // #2538: no household card confirms a card id unless a test says so.
        coEvery { repo.getCardLinks(any()) } returns Result.success(emptyMap())
        coEvery { repo.get411ForKin(any()) } returns Result.success(null)
        coEvery { repo.getKinfolkById(any()) } returns Result.success(wrens)
        coEvery { repo.listFormSchemas() } returns Result.success(emptyList())
        coEvery { repo.updateKinFields(any(), any()) } returns Result.success(Unit)
        coEvery { kinCareRepo.getAllKinCareReports() } returns Result.success(emptyList())
        coEvery { kinCareRepo.getKinCareSessionsForKinfolk(any()) } returns Result.success(emptyList())
        coEvery { removalRepo.list(any()) } returns Result.success(emptyList())
        coEvery { kinCareRepo.addKinToUpcomingVisits(any(), any(), any()) } returns
            Result.success(AddKinToVisitsAnswer("k1", "Biscuit", upcoming = 0, added = 0))
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun viewModel() = KinDetailViewModel(repo, kinCareRepo, removalRepo)

    private fun captureKinChanges(): CapturingSlot<Map<String, Any>> {
        val changes = slot<Map<String, Any>>()
        coEvery { repo.updateKinFields(any(), capture(changes)) } returns Result.success(Unit)
        return changes
    }

    // ── the pet itself ───────────────────────────────────────────────────────

    /**
     * BY DOCUMENT ID, not out of a list some other screen happened to load.
     * That is the whole reason this screen has its own view model.
     */
    @Test
    fun `the pet is fetched by id with nothing loaded behind it`() = runTest(testDispatcher) {
        val vm = viewModel()

        vm.load("k1")
        advanceUntilIdle()

        val state = vm.uiState.value
        assertEquals("Biscuit", state.kin?.name)
        assertEquals("Lorna Wren", state.householdName)
        assertEquals("kf1", state.householdId)
        assertNull(state.error)
        coVerify { repo.getKinByIds(listOf("k1")) }
    }

    /** A pet that is not there FAILS LOUD rather than rendering an empty page. */
    @Test
    fun `a pet that cannot be read says so`() = runTest(testDispatcher) {
        coEvery { repo.getKinByIds(any()) } returns Result.success(emptyMap())
        val vm = viewModel()

        vm.load("ghost")
        advanceUntilIdle()

        assertNull(vm.uiState.value.kin)
        assertEquals("Kin not found: ghost", vm.uiState.value.error)
    }

    @Test
    fun `a blank id is refused without a read`() = runTest(testDispatcher) {
        val vm = viewModel()

        vm.load("")
        advanceUntilIdle()

        assertEquals("No kin id to open.", vm.uiState.value.error)
        coVerify(exactly = 0) { repo.getKinByIds(any()) }
    }

    /**
     * A 411 that fails must say so ON ITS OWN PANEL while the rest of the page
     * stands. Four reads, four verdicts, not one banner over the whole screen.
     */
    @Test
    fun `a failed 411 read does not take the page down with it`() = runTest(testDispatcher) {
        coEvery { repo.get411ForKin(any()) } returns Result.failure(RuntimeException("permission-denied"))
        val vm = viewModel()

        vm.load("k1")
        advanceUntilIdle()

        val state = vm.uiState.value
        assertNotNull("the pet must still render", state.kin)
        assertNull(state.error)
        assertEquals("permission-denied", state.kin411Error)
    }

    @Test
    fun `the pet's own 411 is read`() = runTest(testDispatcher) {
        coEvery { repo.get411ForKin("k1") } returns Result.success(
            Kin411(kinId = "k1", personality = "Easygoing and eager."),
        )
        val vm = viewModel()

        vm.load("k1")
        advanceUntilIdle()

        assertEquals("Easygoing and eager.", vm.uiState.value.kin411?.personality)
    }

    // ── the feeds, narrowed to this pet ──────────────────────────────────────

    @Test
    fun `KinTales about another pet in the same home are left out`() = runTest(testDispatcher) {
        coEvery { kinCareRepo.getAllKinCareReports() } returns Result.success(
            listOf(
                KinCareReport(
                    id = "r1", sessionId = "s1", kinfolkId = "kf1", kinIds = listOf("k1"),
                    status = "SENT", title = "Hit the trail", sentAt = "2026-09-01T09:42:00Z",
                ),
                KinCareReport(
                    id = "r2", sessionId = "s2", kinfolkId = "kf1", kinIds = listOf("k9"),
                    status = "SENT", title = "The cat's day", sentAt = "2026-09-02T09:42:00Z",
                ),
            ),
        )
        val vm = viewModel()

        vm.load("k1")
        advanceUntilIdle()

        assertEquals(listOf("Hit the trail"), vm.uiState.value.tales.map { it.title })
        assertEquals(1, vm.uiState.value.taleCount)
    }

    /** R1 again: a pre-roster row names no pets and still belongs to this one. */
    @Test
    fun `a legacy KinTale naming no pets still counts as this pet's`() = runTest(testDispatcher) {
        coEvery { kinCareRepo.getAllKinCareReports() } returns Result.success(
            listOf(
                KinCareReport(
                    id = "r1", sessionId = "s1", kinfolkId = "kf1", kinIds = emptyList(),
                    status = "SENT", title = "Before the roster", sentAt = "2026-01-02T09:42:00Z",
                ),
            ),
        )
        val vm = viewModel()

        vm.load("k1")
        advanceUntilIdle()

        assertEquals(listOf("Before the roster"), vm.uiState.value.tales.map { it.title })
    }

    @Test
    fun `upcoming visits are narrowed to this pet`() = runTest(testDispatcher) {
        coEvery { kinCareRepo.getKinCareSessionsForKinfolk("kf1") } returns Result.success(
            listOf(
                KinCareSession(
                    id = "s1", kinfolkId = "kf1", kinIds = listOf("k1"),
                    startTime = soon, serviceType = "Walk", status = "SCHEDULED",
                ),
                KinCareSession(
                    id = "s2", kinfolkId = "kf1", kinIds = listOf("k9"),
                    startTime = soon, serviceType = "Drop-in", status = "SCHEDULED",
                ),
            ),
        )
        val vm = viewModel()

        vm.load("k1")
        advanceUntilIdle()

        assertEquals(listOf("s1"), vm.uiState.value.upcomingVisits.map { it.id })
    }

    /**
     * A pet with no household on file has no feed to narrow: KinTales and visits
     * are booked against a household. The screen says so rather than reading as
     * "none", and no household-scoped query goes out on a blank id.
     */
    @Test
    fun `a pet with no household reads no household feeds`() = runTest(testDispatcher) {
        coEvery { repo.getKinByIds(any()) } returns
            Result.success(mapOf("k1" to biscuit.copy(kinfolkId = "")))
        val vm = viewModel()

        vm.load("k1")
        advanceUntilIdle()

        assertEquals("", vm.uiState.value.householdId)
        assertTrue(vm.uiState.value.upcomingVisits.isEmpty())
        coVerify(exactly = 0) { kinCareRepo.getKinCareSessionsForKinfolk(any()) }
    }

    // ── the one write on this screen ─────────────────────────────────────────

    /**
     * ONE FIELD. The whole-model save is the bug `DirectoryFieldChanges.kt`
     * documents: adding a tag used to write back every field the phone had read,
     * reverting anything corrected on the web in between, and a `Kin` rebuilt
     * from screen state wrote Kotlin defaults over the fields no control
     * carried. Tagging a pet must not be able to touch its medication note.
     */
    @Test
    fun `saving tags writes the tag list and nothing else`() = runTest(testDispatcher) {
        val changes = captureKinChanges()
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()

        vm.saveTags("k1", "kf1", listOf("reactive", "senior"))
        advanceUntilIdle()

        assertEquals(setOf("tags"), changes.captured.keys)
        assertEquals(listOf("reactive", "senior"), changes.captured["tags"])
        coVerify(exactly = 1) { repo.updateKinFields("k1", any()) }
    }

    @Test
    fun `a saved tag list is reflected on the screen without a reload`() = runTest(testDispatcher) {
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()

        vm.saveTags("k1", "kf1", listOf("senior"))
        advanceUntilIdle()

        assertEquals(listOf("senior"), vm.uiState.value.kin?.tagNames())
    }

    /** #2018: a tag change leaves one Activity Log line naming the Kin and what changed. */
    @Test
    fun `#2018 a saved tag change leaves an UPDATE_KIN_TAGS line`() = runTest(testDispatcher) {
        val entry = slot<com.tribetails.auntieos.data.admin.ActivityLogEntry>()
        coEvery { repo.logActivity(capture(entry)) } returns Result.success(Unit)
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()

        vm.saveTags("k1", "kf1", listOf("senior"))
        advanceUntilIdle()

        assertEquals("UPDATE_KIN_TAGS", entry.captured.actionType)
        assertEquals("Changed tags on Kin Biscuit", entry.captured.description)
        assertEquals("k1", entry.captured.targetId)
        assertEquals("kin", entry.captured.targetCollection)
        assertEquals(listOf("senior"), entry.captured.payload["addedTags"])
        assertEquals(listOf("reactive"), entry.captured.payload["removedTags"])
        assertEquals("kf1", entry.captured.payload["kinfolkId"])
    }

    /** #2018: a refused tag write leaves no line. */
    @Test
    fun `#2018 a refused tag write leaves no line`() = runTest(testDispatcher) {
        coEvery { repo.updateKinFields(any(), any()) } returns Result.failure(RuntimeException("permission-denied"))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()

        runCatching { vm.saveTags("k1", "kf1", listOf("senior")) }
        advanceUntilIdle()

        coVerify(exactly = 0) { repo.logActivity(match { it.actionType == "UPDATE_KIN_TAGS" }) }
    }

    @Test
    fun `#2018 Kin activity words name the Kin, never its id`() {
        assertEquals("Added Kin Biscuit", kinActivityWords("CREATE_KIN", "k1", "Biscuit"))
        assertEquals("Updated Kin Biscuit", kinActivityWords("UPDATE_KIN", "k1", "Biscuit"))
        assertEquals("Updated a Kin", kinActivityWords("UPDATE_KIN", "k1", "k1"))
        assertEquals("Changed tags on a Kin", kinActivityWords("UPDATE_KIN_TAGS", "k1", " "))
    }

    /**
     * #1271: on desktop, "add a tag, then remove it" diffed the removal against
     * the pet as first read, found nothing to write, and the tag stayed. Here
     * every save sends its list, so the removal, back to the list the pet was
     * read with, is written too.
     */
    @Test
    fun `removing a tag just added still writes the shortened list`() = runTest(testDispatcher) {
        val sent = mutableListOf<Any?>()
        coEvery { repo.updateKinFields(any(), any()) } answers {
            sent += secondArg<Map<String, Any>>()["tags"]
            Result.success(Unit)
        }
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        val asRead = vm.uiState.value.kin?.tagNames().orEmpty()

        vm.saveTags("k1", "kf1", asRead + "cuddly")
        vm.saveTags("k1", "kf1", asRead)
        advanceUntilIdle()

        assertEquals(listOf<Any?>(asRead + "cuddly", asRead), sent)
        assertEquals(asRead, vm.uiState.value.kin?.tagNames())
    }

    /** Fail-loud: a rejected tag write throws, which is what reverts the chip. */
    @Test(expected = RuntimeException::class)
    fun `a rejected tag write throws`() = runTest(testDispatcher) {
        coEvery { repo.updateKinFields(any(), any()) } returns
            Result.failure(RuntimeException("permission-denied"))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()

        vm.saveTags("k1", "kf1", listOf("senior"))
    }

    // ── #1408: the household's removal request ───────────────────────────────

    private val pending = KinRemovalRequestRow(
        id = "kf1_fk1",
        kinfolkId = "kf1",
        kinId = "fk1",
        flatKinId = "k1",
        kinName = "Biscuit",
        reason = "Rehomed",
        status = "pending",
        requestedAtMs = 1_793_620_800_000L,
        resolvedAtMs = null,
        resolutionNote = null,
    )

    @Test
    fun `the pending removal request is read by this pet's flat id`() = runTest(testDispatcher) {
        coEvery { removalRepo.list("k1") } returns Result.success(listOf(pending, pending.copy(id = "old", status = "declined")))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        val state = vm.uiState.value
        assertEquals(listOf("kf1_fk1"), state.removalRequests.map { it.id })
        assertNull(state.removalError)
        assertTrue(!state.removalLoading)
        coVerify { removalRepo.list("k1") }
    }

    @Test
    fun `a failed removal read is its own error, and the page stands`() = runTest(testDispatcher) {
        coEvery { removalRepo.list(any()) } returns Result.failure(RuntimeException("network"))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        assertEquals("network", vm.uiState.value.removalError)
        assertEquals("Biscuit", vm.uiState.value.kin?.name)
    }

    @Test
    fun `archive clears the request, says so, and re-reads the pet`() = runTest(testDispatcher) {
        coEvery { removalRepo.list(any()) } returns Result.success(listOf(pending))
        coEvery { removalRepo.resolve("kf1_fk1", "archive", "Take care.") } returns
            Result.success(KinRemovalResolution("archive", pending.copy(status = "archived"), householdNotified = true, notice = com.tribetails.auntieos.data.contracts.HouseholdNoticeDto(true, null, "The Rowans", listOf("email"))))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        coEvery { repo.getKinByIds(any()) } returns Result.success(mapOf("k1" to biscuit.copy(status = "archived")))
        vm.resolveRemoval("k1", "kf1_fk1", "archive", "Take care.")
        advanceUntilIdle()
        val state = vm.uiState.value
        assertTrue(state.removalRequests.isEmpty())
        assertNull(state.removalInFlight)
        assertEquals("Biscuit is archived. The Rowans was sent an email.", state.removalMessage)
        assertEquals("archived", state.kin?.status)
    }

    @Test
    fun `a refused answer keeps the request and shows the server sentence`() = runTest(testDispatcher) {
        coEvery { removalRepo.list(any()) } returns Result.success(listOf(pending))
        coEvery { removalRepo.resolve(any(), any(), any()) } returns
            Result.failure(RuntimeException("This removal request has already been answered."))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        vm.resolveRemoval("k1", "kf1_fk1", "decline", "")
        advanceUntilIdle()
        val state = vm.uiState.value
        assertEquals(listOf("kf1_fk1"), state.removalRequests.map { it.id })
        assertEquals("This removal request has already been answered.", state.removalActionError)
        assertEquals("kf1_fk1", state.removalActionErrorFor)
        assertNull(state.removalMessage)
    }

    // ── #1822: adding this Kin to visits booked before it joined ───────────
    @Test
    fun `the upcoming visits missing this Kin are counted for its household, after the page is drawable`() = runTest(testDispatcher) {
        coEvery { kinCareRepo.addKinToUpcomingVisits("kf1", "k1", false) } returns
            Result.success(AddKinToVisitsAnswer("k1", "Biscuit", upcoming = 3, added = 0))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        val state = vm.uiState.value
        assertEquals(3, state.missingVisits)
        assertNull(state.missingError)
        assertTrue(!state.missingLoading)
        coVerify(exactly = 0) { kinCareRepo.addKinToUpcomingVisits(any(), any(), true) }
    }
    @Test
    fun `a failed count is its own error, and the page stands`() = runTest(testDispatcher) {
        coEvery { kinCareRepo.addKinToUpcomingVisits(any(), any(), false) } returns Result.failure(RuntimeException("offline"))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        assertEquals("offline", vm.uiState.value.missingError)
        assertNull(vm.uiState.value.missingVisits)
        assertEquals("Biscuit", vm.uiState.value.kin?.name)
    }
    @Test
    fun `a pet with no household asks nothing`() = runTest(testDispatcher) {
        coEvery { repo.getKinByIds(any()) } returns Result.success(mapOf("k1" to biscuit.copy(kinfolkId = "")))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        coVerify(exactly = 0) { kinCareRepo.addKinToUpcomingVisits(any(), any(), any()) }
        assertNull(vm.uiState.value.missingVisits)
    }
    @Test
    fun `adding puts the Kin on the visits, says so, and reads the count again`() = runTest(testDispatcher) {
        coEvery { kinCareRepo.addKinToUpcomingVisits("kf1", "k1", false) } returnsMany listOf(
            Result.success(AddKinToVisitsAnswer("k1", "Biscuit", upcoming = 2, added = 0)),
            Result.success(AddKinToVisitsAnswer("k1", "Biscuit", upcoming = 0, added = 0)),
        )
        coEvery { kinCareRepo.addKinToUpcomingVisits("kf1", "k1", true) } returns
            Result.success(AddKinToVisitsAnswer("k1", "Biscuit", upcoming = 2, added = 2))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        vm.addToUpcomingVisits("kf1", "k1", "Biscuit")
        advanceUntilIdle()
        val state = vm.uiState.value
        assertEquals("Added Biscuit to 2 upcoming visits.", state.addToVisitsMessage)
        assertEquals(0, state.missingVisits)
        assertTrue(!state.addingToVisits)
        assertNull(state.addToVisitsError)
        coVerify(exactly = 1) { kinCareRepo.addKinToUpcomingVisits("kf1", "k1", true) }
        coVerify(exactly = 2) { kinCareRepo.addKinToUpcomingVisits("kf1", "k1", false) }
    }
    @Test
    fun `a refused add keeps the count and shows the reason`() = runTest(testDispatcher) {
        coEvery { kinCareRepo.addKinToUpcomingVisits("kf1", "k1", false) } returns
            Result.success(AddKinToVisitsAnswer("k1", "Biscuit", upcoming = 2, added = 0))
        coEvery { kinCareRepo.addKinToUpcomingVisits("kf1", "k1", true) } returns
            Result.failure(RuntimeException("Only the owner can add a Kin to visits already booked."))
        val vm = viewModel()
        vm.load("k1")
        advanceUntilIdle()
        vm.addToUpcomingVisits("kf1", "k1", "Biscuit")
        advanceUntilIdle()
        val state = vm.uiState.value
        assertEquals("Only the owner can add a Kin to visits already booked.", state.addToVisitsError)
        assertEquals(2, state.missingVisits)
        assertNull(state.addToVisitsMessage)
        assertTrue(!state.addingToVisits)
    }

    // ── #1914 (walk 2026-11-10, test household T1) ──────────────────────────
    // Kin 2's page said "No visits booked" and "0 total" KinTales while the
    // household profile listed Kin 2 on two visits. Kin 2 was added by the
    // household, so those rows store its card id (#2350); since #2839 its page
    // lists them when the household's cards confirm the card as Kin 2's.
    private fun loadKin2(links: Map<String, String>): KinDetailViewModel {
        val t1 = HouseholdAddedKin.T1
        val kin2 = HouseholdAddedKin.kin.first { it.id == "rec-k2" }
        coEvery { repo.getKinByIds(any()) } returns Result.success(mapOf(kin2.id to kin2))
        coEvery { repo.getCardLinks(t1) } returns Result.success(links)
        val ids = HouseholdAddedKin.visitKinIds
        val later = Instant.now().plus(3, ChronoUnit.DAYS).toString()
        coEvery { kinCareRepo.getKinCareSessionsForKinfolk(t1) } returns Result.success(
            listOf(
                KinCareSession(id = "s13", kinfolkId = t1, kinIds = ids, startTime = soon, serviceType = "Walk", status = "SCHEDULED"),
                KinCareSession(id = "s14", kinfolkId = t1, kinIds = ids, startTime = later, serviceType = "Walk", status = "SCHEDULED"),
            ),
        )
        coEvery { kinCareRepo.getAllKinCareReports() } returns Result.success(
            listOf(
                KinCareReport(
                    id = "r1", sessionId = "s0", kinfolkId = t1, kinIds = ids,
                    status = "SENT", title = "Four on the porch", sentAt = "2026-11-09T09:42:00Z",
                ),
            ),
        )
        return viewModel().also { it.load("rec-k2") }
    }
    @Test
    fun `#1914 Kin 2 lists the visits and KinTale stored under its card id`() = runTest(testDispatcher) {
        val vm = loadKin2(HouseholdAddedKin.cardLinks())
        advanceUntilIdle()
        val state = vm.uiState.value
        assertEquals(listOf("s13", "s14"), state.upcomingVisits.map { it.id })
        assertEquals(1, state.taleCount)
    }
    @Test
    fun `#1914 without a confirmed card link Kin 2 shows the walk's symptom`() = runTest(testDispatcher) {
        val vm = loadKin2(emptyMap())
        advanceUntilIdle()
        val state = vm.uiState.value
        assertTrue(state.upcomingVisits.isEmpty())
        assertEquals(0, state.taleCount)
    }
}
