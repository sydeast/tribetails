package com.tribetails.auntieos.ui.directory

import com.tribetails.auntieos.data.admin.ActivityLogEntry
import com.tribetails.auntieos.data.model.EmergencyContactDraft
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinfolkCreated
import com.tribetails.auntieos.data.repository.InvoiceRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import io.mockk.coEvery
import io.mockk.coVerify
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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Verifies DirectoryViewModel writes ActivityLogEntry rows via
 * AuntieRepository.logActivity for the five mutation paths the activity log
 * surface depends on (Create/Update/Archive/Unarchive kinfolk + Create/Update kin).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class DirectoryViewModelAuditLogTest {

    private lateinit var viewModel: DirectoryViewModel
    private val repository = mockk<AuntieRepository>(relaxed = true)
    private val invoiceRepository = mockk<InvoiceRepository>(relaxed = true)
    private val kinCareRepository = mockk<KinCareRepository>(relaxed = true)
    private val testDispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        coEvery { repository.getKinfolk() } returns Result.success(emptyList())
        coEvery { repository.getAllKin() } returns Result.success(emptyList<Kin>())
        coEvery { kinCareRepository.getKinCareSessions() } returns Result.success(emptyList())
        coEvery { repository.logActivity(any()) } returns Result.success(Unit)
        viewModel = DirectoryViewModel(repository, invoiceRepository, kinCareRepository)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    // #909: createKinfolk writes the CREATE_KINFOLK entry on the server, once per
    // household created. Android logging one too would record every Add twice.
    @Test
    fun `saveKinfolk writes no client CREATE_KINFOLK audit entry, the server does`() = runTest(testDispatcher) {
        coEvery { repository.createKinfolkComplete(any(), any(), any()) } returns
            Result.success(KinfolkCreated(Kinfolk(id = "new-id", firstName = "Pat", lastName = "S"), null))
        coEvery { repository.saveEmergencyContacts(any(), any()) } returns Result.success(emptyList())
        viewModel.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "5125550190"))
        viewModel.updateFirstName("Pat")
        viewModel.updateEmail("household@example.com")

        viewModel.saveKinfolk()
        advanceUntilIdle()

        coVerify(exactly = 1) { repository.createKinfolkComplete(any(), any(), any()) }
        coVerify(exactly = 0) { repository.logActivity(match<ActivityLogEntry> { it.actionType == "CREATE_KINFOLK" }) }
        assertTrue(viewModel.addKinfolkState.value.isSuccess)
    }

    /**
     * #2161: the owner-only `setKinfolkArchived` callable writes the
     * ARCHIVE_KINFOLK line on the server, once for every client. The client
     * writes none of its own, or an archive would leave two lines.
     */
    @Test
    fun `archiveKinfolk goes through the repository and writes no client audit entry`() =
        runTest(testDispatcher) {
            coEvery { repository.getKinfolk() } returns Result.success(
                listOf(Kinfolk(id = "kf-arch", firstName = "T", lastName = "U"))
            )
            viewModel = DirectoryViewModel(repository, invoiceRepository, kinCareRepository)
            viewModel.loadKinfolkForEdit("kf-arch")
            advanceUntilIdle()
            coEvery { repository.archiveKinfolk(any(), any()) } returns Result.success(Unit)

            viewModel.archiveKinfolk("moved away")
            advanceUntilIdle()

            coVerify(exactly = 1) { repository.archiveKinfolk("kf-arch", "moved away") }
            coVerify(exactly = 0) {
                repository.logActivity(match<ActivityLogEntry> { it.actionType == "ARCHIVE_KINFOLK" })
            }
        }

    @Test
    fun `unarchiveKinfolk goes through the repository and writes no client audit entry`() = runTest(testDispatcher) {
        coEvery { repository.getKinfolk() } returns Result.success(
            listOf(Kinfolk(id = "kf-un", firstName = "T", lastName = "U", status = "archived"))
        )
        viewModel = DirectoryViewModel(repository, invoiceRepository, kinCareRepository)
        viewModel.loadKinfolkForEdit("kf-un")
        advanceUntilIdle()
        coEvery { repository.unarchiveKinfolk(any()) } returns Result.success("active")

        viewModel.unarchiveKinfolk()
        advanceUntilIdle()

        coVerify(exactly = 1) { repository.unarchiveKinfolk("kf-un") }
        coVerify(exactly = 0) {
            repository.logActivity(match<ActivityLogEntry> {
                it.actionType == "RESTORE_KINFOLK" || it.actionType == "UNARCHIVE_KINFOLK"
            })
        }
        // The server's line still files under Admin on the Activity Log.
        assertEquals(
            com.tribetails.auntieos.ui.admin.ActivityCategory.Admin,
            com.tribetails.auntieos.ui.admin.activityCategoryOf("RESTORE_KINFOLK"),
        )
    }

    @Test
    fun `failed save does NOT fire audit entry`() = runTest(testDispatcher) {
        coEvery { repository.createKinfolkComplete(any(), any(), any()) } returns
            Result.failure(RuntimeException("nope"))
        coEvery { repository.saveEmergencyContacts(any(), any()) } returns Result.success(emptyList())
        viewModel.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "5125550190"))
        viewModel.updateFirstName("Pat")
        viewModel.updateEmail("household@example.com")

        viewModel.saveKinfolk()
        advanceUntilIdle()

        coVerify(exactly = 0) { repository.logActivity(any()) }
        assertTrue(viewModel.addKinfolkState.value.error != null)
    }
}
