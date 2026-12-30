package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.ReleaseMocksRule
import org.junit.ClassRule
import com.tribetails.auntieos.data.model.Draft
import com.tribetails.auntieos.data.model.draftFromFields
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.ui.home.reviewTarget
import io.mockk.coEvery
import io.mockk.mockk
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * #1563: the KinTales list never read `generated_drafts`, so every draft Home
 * counted was missing from it, and a draft that came from `generate.js` decoded
 * blank because `toObject(Draft)` binds camelCase only. These pin the decode,
 * the Drafts-bucket filter, the row text and the load.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class KinTaleLogsDraftsTest {
    companion object {
        // #2308: lets the mocks and ViewModels this class made go once it ends.
        @JvmField @ClassRule val releaseMocks = ReleaseMocksRule()
    }

    private val dispatcher = UnconfinedTestDispatcher()

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }
    @After fun tearDown() { Dispatchers.resetMain() }

    // ── draftFromFields: both writers' spellings ────────────────────────────

    @Test
    fun `decodes a camelCase n8n-era draft`() {
        val d = draftFromFields(
            "gd1",
            mapOf(
                "status" to "pending",
                "communicationType" to "visit_report",
                "kinfolkId" to "kf1",
                "kinfolkName" to "Robyn",
                "generatedCopy" to "Biscuit had a great walk.",
                "createdOn" to "2026-05-23T22:23:00.000Z",
            ),
        )
        assertEquals("gd1", d.id)
        assertEquals("kf1", d.kinfolkId)
        assertEquals("Robyn", d.kinfolkName)
        assertEquals("Biscuit had a great walk.", d.generatedCopy)
        assertEquals("2026-05-23T22:23:00.000Z", d.createdOn)
        assertFalse(d.isPublished)
    }

    @Test
    fun `decodes a snake_case generate-js draft, which toObject read blank`() {
        val d = draftFromFields(
            "gd2",
            mapOf(
                "status" to "generated",
                "communication_type" to "visit_report",
                "kinfolk_id" to "kf2",
                "kinfolk_name" to "Olivia",
                "generated_copy" to "Mochi napped in the sun.",
                "generated_title" to "A sunny nap",
                "generated_at" to "2026-05-23T22:47:00.000Z",
            ),
        )
        assertEquals("kf2", d.kinfolkId)
        assertEquals("Olivia", d.kinfolkName)
        assertEquals("Mochi napped in the sun.", d.generatedCopy)
        assertEquals("A sunny nap", d.generatedTitle)
        assertEquals("2026-05-23T22:47:00.000Z", d.createdOn)
    }

    @Test
    fun `a blank status reads as pending, and a published draft says so`() {
        assertEquals("pending", draftFromFields("x", emptyMap()).status)
        assertTrue(draftFromFields("x", mapOf("publishedReportId" to "r1")).isPublished)
    }

    // ── the Drafts bucket ───────────────────────────────────────────────────

    @Test
    fun `lists only drafts nobody has sent, newest first`() {
        val drafts = listOf(
            Draft(id = "old", status = "pending", createdOn = "2026-05-01T00:00:00Z"),
            Draft(id = "sent", status = "published", publishedReportId = "r1", createdOn = "2026-05-30T00:00:00Z"),
            Draft(id = "approved", status = "approved", createdOn = "2026-05-29T00:00:00Z"),
            Draft(id = "new", status = "generated", createdOn = "2026-05-23T00:00:00Z"),
        )
        assertEquals(listOf("new", "old"), unsentGeneratedDrafts(drafts).map { it.id })
    }

    @Test
    fun `the row names the type and the date`() {
        val d = Draft(id = "a", communicationType = "visit_report", createdOn = "2026-05-23T22:23:00.000Z")
        assertEquals("visit report · May 23, 2026 17:23", draftSubmeta(d, currentYear = 2026))
        assertEquals("visit report · Date TBD", draftSubmeta(d.copy(createdOn = ""), currentYear = 2026))
        // #1599: a draft from another year says which year.
        assertEquals("visit report · May 23, 2026 17:23", draftSubmeta(d, currentYear = 2027))
    }

    @Test
    fun `search covers household, type and copy`() {
        val d = Draft(id = "a", kinfolkName = "Robyn", communicationType = "visit_report", generatedCopy = "Biscuit ran")
        assertTrue(matchesDraftSearch(d, "robyn"))
        assertTrue(matchesDraftSearch(d, "visit report"))
        assertTrue(matchesDraftSearch(d, "biscuit"))
        assertFalse(matchesDraftSearch(d, "olivia"))
        assertTrue(matchesDraftSearch(d, "  "))
    }

    // ── the load ────────────────────────────────────────────────────────────

    @Test
    fun `loadGeneratedDrafts fills the Drafts bucket with the unsent drafts`() = runTest(dispatcher) {
        val repo = mockk<AuntieRepository>()
        coEvery { repo.getWaitingDrafts() } returns Result.success(emptyList())
        coEvery { repo.getGeneratedDrafts(any()) } returns Result.success(
            listOf(
                Draft(id = "gd1", status = "pending", createdOn = "2026-05-23T00:00:00Z"),
                Draft(id = "gd2", status = "approved", createdOn = "2026-05-24T00:00:00Z"),
            ),
        )
        val vm = AdminDataViewModel(repository = repo, invoiceRepository = mockk(relaxed = true), kinCareRepository = mockk<KinCareRepository>())
        vm.loadGeneratedDrafts()
        advanceUntilIdle()
        assertEquals(listOf("gd1"), vm.generatedDrafts.value.map { it.id })
        assertNull(vm.generatedDraftsError.value)
    }

    // #2915: a draft behind fifty newer ones is not in the newest-50 read; the waiting read lists it.
    @Test
    fun `a waiting draft the newest 50 did not hold is listed once`() = runTest(dispatcher) {
        val repo = mockk<AuntieRepository>()
        val old = Draft(id = "old", status = "generated", generatedCopy = "Old copy", createdOn = "2025-03-01T00:00:00Z")
        coEvery { repo.getWaitingDrafts() } returns Result.success(listOf(old))
        coEvery { repo.getGeneratedDrafts(any()) } returns Result.success(
            listOf(
                Draft(id = "gd1", status = "pending", generatedCopy = "New copy", createdOn = "2026-12-01T00:00:00Z"),
                old,
            ),
        )
        val vm = AdminDataViewModel(repository = repo, invoiceRepository = mockk(relaxed = true), kinCareRepository = mockk<KinCareRepository>())
        vm.loadGeneratedDrafts()
        advanceUntilIdle()
        assertEquals(setOf("gd1", "old"), vm.generatedDrafts.value.map { it.id }.toSet())
        assertEquals(1, vm.generatedDrafts.value.count { it.id == "old" })
    }
    @Test
    fun `a failed drafts read is reported, never shown as no drafts`() = runTest(dispatcher) {
        val repo = mockk<AuntieRepository>()
        coEvery { repo.getWaitingDrafts() } returns Result.success(emptyList())
        coEvery { repo.getGeneratedDrafts(any()) } returns Result.failure(RuntimeException("permission-denied"))
        val vm = AdminDataViewModel(repository = repo, invoiceRepository = mockk(relaxed = true), kinCareRepository = mockk<KinCareRepository>())
        vm.loadGeneratedDrafts()
        advanceUntilIdle()
        assertEquals("permission-denied", vm.generatedDraftsError.value)
    }

    // ── Home's button ───────────────────────────────────────────────────────

    @Test
    fun `Home's Review and send opens the newest draft, or nothing when there is none`() {
        assertEquals("gd1", reviewTarget(listOf(Draft(id = "gd1"), Draft(id = "gd2"))))
        assertNull(reviewTarget(emptyList()))
    }
    @Test
    fun `#2293 a held Push draft is listed under Drafts again, a sent one is not`() {
        val held = draftFromFields(
            "held",
            mapOf(
                "status" to "approved", "communication_type" to "push", "kinfolk_id" to "kf1",
                "generated_copy" to "Hi", "pushOutcome" to "held", "pushReason" to "household_notices_off",
                "createdOn" to "2026-11-14T00:00:00Z",
            ),
        )
        assertTrue(held.isHeldPush)
        assertEquals("household_notices_off", held.pushReason)
        assertFalse(held.isUnsent)
        val sent = held.copy(id = "sent", pushOutcome = "sent")
        val listedOnly = held.copy(id = "listed", pushOutcome = "listed")
        val noStamp = held.copy(id = "nostamp", pushOutcome = "")
        val sms = held.copy(id = "sms", communicationType = "sms")
        // #1999: a held Push, and one with no answer (#2381), are Communicate >
        // Saved drafts now, never KinTales > Drafts.
        assertEquals(emptyList<String>(), unsentGeneratedDrafts(listOf(held, sent, listedOnly, noStamp, sms)).map { it.id })
        assertEquals(
            listOf("held", "nostamp"),
            com.tribetails.auntieos.data.model.savedCommunicateDrafts(listOf(held, sent, listedOnly, noStamp, sms), 0L).map { it.id },
        )
    }
    @Test
    fun `#2381 an approved Push draft whose send never answered stays under Drafts`() {
        val unanswered = draftFromFields(
            "unanswered",
            mapOf(
                "status" to "approved", "communication_type" to "push", "kinfolk_id" to "kf1",
                "generatedCopy" to "Hi", "createdOn" to "2026-11-14T00:00:00Z",
            ),
        )
        assertTrue(unanswered.isUnansweredPush)
        assertFalse(unanswered.isHeldPush)
        assertFalse(unanswered.isUnsent)
        // Any answer on it, another type, or a push nobody approved: not unanswered.
        listOf("sent", "listed", "held").forEach { assertFalse(it, unanswered.copy(pushOutcome = it).isUnansweredPush) }
        assertFalse(unanswered.copy(communicationType = "email").isUnansweredPush)
        assertFalse(unanswered.copy(communicationType = "visit_report").isUnansweredPush)
        assertFalse(unanswered.copy(status = "generated").isUnansweredPush)
        val approvedEmail = unanswered.copy(id = "email", communicationType = "email")
        // #1999: it is a Communicate saved draft, not a KinTales one.
        assertEquals(emptyList<String>(), unsentGeneratedDrafts(listOf(unanswered, approvedEmail)).map { it.id })
        assertEquals(
            listOf("unanswered"),
            com.tribetails.auntieos.data.model.savedCommunicateDrafts(listOf(unanswered, approvedEmail), 0L).map { it.id },
        )
        // Home's count is unchanged.
        assertEquals(0, com.tribetails.auntieos.data.model.pendingDraftCountOf(listOf(unanswered)))
    }

    @Test
    fun `#2440 the load keeps the drafts that went out, beside the Drafts bucket`() = runTest(dispatcher) {
        val repo = mockk<AuntieRepository>()
        coEvery { repo.getWaitingDrafts() } returns Result.success(emptyList())
        coEvery { repo.getGeneratedDrafts(any()) } returns Result.success(
            listOf(
                Draft(id = "pending", status = "pending", communicationType = "visit_report", createdOn = "2026-11-14T00:00:00Z"),
                // #1999: an unsent Email is a Communicate saved draft, not listed here.
                Draft(id = "pendingEmail", status = "pending", communicationType = "email", createdOn = "2026-11-14T00:00:01Z"),
                Draft(id = "sentEmail", status = "approved", communicationType = "email", sentAt = "2026-11-15T00:00:05Z", createdOn = "2026-11-15T00:00:00Z"),
                Draft(id = "sentPush", status = "approved", communicationType = "push", pushOutcome = "sent", createdOn = "2026-11-16T00:00:00Z"),
                Draft(
                    id = "lost", status = "approved", communicationType = "sms",
                    sendClaimedAt = "2026-11-17T00:00:00Z", sendUnconfirmedAt = "2026-11-17T00:00:31Z", createdOn = "2026-11-17T00:00:00Z",
                ),
                Draft(id = "tale", status = "published", communicationType = "visit_report", publishedReportId = "r1", createdOn = "2026-11-18T00:00:00Z"),
            ),
        )
        val vm = AdminDataViewModel(repository = repo, invoiceRepository = mockk(relaxed = true), kinCareRepository = mockk<KinCareRepository>())
        vm.loadGeneratedDrafts()
        advanceUntilIdle()
        // The Drafts bucket is what it was.
        assertEquals(listOf("pending"), vm.generatedDrafts.value.map { it.id })
        // A sent KinTale is listed as its report, never here.
        assertEquals(listOf("lost", "sentPush", "sentEmail"), vm.goneGeneratedDrafts.value.map { it.id })
    }
}

