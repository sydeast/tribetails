package com.tribetails.auntieos.ui.directory

import com.tribetails.auntieos.data.model.CallEvent
import com.tribetails.auntieos.data.model.EmergencyContactDraft
import com.tribetails.auntieos.data.model.EMERGENCY_CONTACT_REQUIRED
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinfolkCreated
import com.tribetails.auntieos.data.repository.InvoiceRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.util.CallEventStore
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * `loadKinfolkForEdit` finds the household by scanning the directory it
 * already holds and, failing that, a fresh `repository.getKinfolk()` list -
 * never `getKinfolkById` (that call belongs to the Kin cold-arrival path, see
 * `DirectorySaveTest`). The two edit-path tests below stub `getKinfolk()` with
 * the target household in the list rather than `getKinfolkById`, to match.
 *
 * `getAllKin()` and `getKinCareSessions()` are stubbed too, even though no
 * test here asserts on them: `saveNewHouseholdEmergencyContacts` calls `loadDirectory()`
 * on both its success and failure branch, and `loadDirectory()` reads both. A
 * relaxed mock's synthesized answer for an unstubbed `Result<List<T>>>` is not
 * actually a list, so `loadDirectory()`'s `.groupBy` throws a
 * ClassCastException inside an un-awaited `launch` - silently swallowed, then
 * reported by kotlinx-coroutines-test as an "uncaught exception" on whichever
 * unrelated test happens to call `runTest` next.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class DirectoryViewModelEmergencyContactsTest {

    private val repo = mockk<AuntieRepository>(relaxed = true)
    private val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
    private lateinit var vm: DirectoryViewModel

    @Before fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        coEvery { repo.getKinfolk() } returns Result.success(emptyList())
        coEvery { repo.getAllKin() } returns Result.success(emptyList())
        coEvery { kinCareRepo.getKinCareSessions() } returns Result.success(emptyList())
        vm = DirectoryViewModel(repo, mockk<InvoiceRepository>(relaxed = true), kinCareRepo)
    }

    // #893 item 5: this store is app-wide and outlives any one test's JVM.
    @After fun tearDown() {
        Dispatchers.resetMain()
        CallEventStore.reset()
    }

    @Test
    fun `add refuses to create a household without an Emergency Contact`() {
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.saveKinfolk()
        assertEquals(EMERGENCY_CONTACT_REQUIRED, vm.addKinfolkState.value.error)
        coVerify(exactly = 0) { repo.createKinfolkComplete(any(), any(), any()) }
    }

    @Test
    fun `add creates the household, then saves the contact against the new id`() {
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-new"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-new", any()) } returns Result.success(emptyList())
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "5125550190"))
        vm.saveKinfolk()
        coVerify { repo.saveEmergencyContacts("kf-new", listOf(EmergencyContactDraft("Rae Halbrook", "5125550190"))) }
        assertTrue(vm.addKinfolkState.value.isSuccess)
    }

    @Test
    fun `a failed contact save keeps the new id so a retry never creates a second household`() {
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-new"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-new", any()) } returnsMany listOf(Result.failure(Exception("offline")), Result.success(emptyList()))
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "5125550190"))
        vm.saveKinfolk()
        assertEquals("kf-new", vm.addKinfolkState.value.createdKinfolkId)
        // #829 review item 4: the server's message first, no call-name prefix.
        assertTrue(vm.addKinfolkState.value.error.orEmpty().startsWith("offline The household was created"))
        assertFalse(vm.addKinfolkState.value.error.orEmpty().contains("Could not save"))
        vm.saveKinfolk()
        coVerify(exactly = 1) { repo.createKinfolkComplete(any(), any(), any()) }
        assertTrue(vm.addKinfolkState.value.isSuccess)
    }

    // #829 review item 6.
    @Test
    fun `leaving Add with a created household keeps it, so coming back continues that household`() {
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-new"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-new", any()) } returnsMany listOf(Result.failure(Exception("offline")), Result.success(emptyList()))
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "8055550199"))
        vm.saveKinfolk()

        vm.leaveAddKinfolk()
        assertEquals("kf-new", vm.addKinfolkState.value.createdKinfolkId)
        assertEquals("Jamie", vm.addKinfolkState.value.firstName)

        vm.saveKinfolk()
        coVerify(exactly = 1) { repo.createKinfolkComplete(any(), any(), any()) }
        assertTrue(vm.addKinfolkState.value.isSuccess)
    }

    @Test
    fun `leaving Add with only a draft clears it`() {
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.leaveAddKinfolk()
        assertEquals("", vm.addKinfolkState.value.firstName)
    }

    // #909: the CREATE_KINFOLK entry is the server's (createKinfolk writes it once,
    // at the create). Android logs none, whether the contact saves or not, and
    // the retry that saves the contact creates nothing, so it logs nothing either.
    @Test
    fun `Add logs no client CREATE audit, through a failed contact save and its retry`() {
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-new", firstName = "Jamie"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-new", any()) } returnsMany listOf(Result.failure(Exception("offline")), Result.success(emptyList()))
        coEvery { repo.logActivity(any()) } returns Result.success(Unit)
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "8055550199"))
        vm.saveKinfolk()
        assertEquals("kf-new", vm.addKinfolkState.value.createdKinfolkId)
        // The retry saves the contact against the same household; no second create.
        vm.saveKinfolk()
        assertTrue(vm.addKinfolkState.value.isSuccess)
        coVerify(exactly = 1) { repo.createKinfolkComplete(any(), any(), any()) }
        coVerify(exactly = 0) { repo.logActivity(match { it.actionType == "CREATE_KINFOLK" }) }
    }

    // #829 review item 16.
    @Test
    fun `a call prefills Add Kinfolk, which still requires the contact`() {
        vm.prefillAddKinfolkFromCall("  Jamie   Halbrook ", " +18055550100 ", "CA829prefill")
        val s = vm.addKinfolkState.value
        assertEquals("Jamie", s.firstName)
        assertEquals("Halbrook", s.lastName)
        assertEquals("+18055550100", s.phoneNumber)
        vm.saveKinfolk()
        assertEquals(EMERGENCY_CONTACT_REQUIRED, vm.addKinfolkState.value.error)
        coVerify(exactly = 0) { repo.createKinfolkComplete(any(), any(), any()) }
    }

    @Test
    fun `a call never overwrites a household still waiting on its contact`() {
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-new"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-new", any()) } returns Result.failure(Exception("offline"))
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "8055550199"))
        vm.saveKinfolk()
        vm.prefillAddKinfolkFromCall("Someone Else", "+18055550111", "CA829waiting")
        assertEquals("kf-new", vm.addKinfolkState.value.createdKinfolkId)
        assertEquals("Jamie", vm.addKinfolkState.value.firstName)
        // #893 item 3: the call is refused with a clear message instead of
        // silently doing nothing, and names both the pending household and the
        // caller so the operator knows the call is not linked.
        val message = vm.addKinfolkState.value.error.orEmpty()
        assertTrue(message.contains("Jamie"))
        assertTrue(message.contains("Someone Else"))
    }

    // A household made from a call is linked onto that call event, as the Calls
    // screen's direct create did on main before calls went through Add.
    @Test
    fun `a household created from a call is linked on the call event`() {
        CallEventStore.addEvent(CallEvent(callSid = "CA829linked", callerNumber = "+18055550122", transcript = "", popupUrl = ""))
        CallEventStore.clearActiveCall()
        var created: Kinfolk? = null
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers {
            Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-from-call").also { created = it }, null))
        }
        coEvery { repo.saveEmergencyContacts("kf-from-call", any()) } returns Result.success(emptyList())

        vm.prefillAddKinfolkFromCall("Jamie Halbrook", "+18055550122", "CA829linked")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "5125550190"))
        vm.saveKinfolk()

        assertTrue(vm.addKinfolkState.value.isSuccess)
        assertEquals("+18055550122", created?.phoneNumber)
        val event = CallEventStore.events.value.first { it.callSid == "CA829linked" }
        assertEquals("kf-from-call", event.kinfolkId)
        assertEquals(created?.displayName, event.kinfolkName)
    }

    @Test
    fun `cancelling Add from a call leaves the call unlinked, and a later Add does not link it`() {
        CallEventStore.addEvent(CallEvent(callSid = "CA829cancelled", callerNumber = "+18055550133", transcript = "", popupUrl = ""))
        CallEventStore.clearActiveCall()
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-later"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-later", any()) } returns Result.success(emptyList())

        vm.prefillAddKinfolkFromCall("Jamie Halbrook", "+18055550133", "CA829cancelled")
        vm.leaveAddKinfolk()

        assertNull(vm.addKinfolkState.value.sourceCallSid)
        coVerify(exactly = 0) { repo.createKinfolkComplete(any(), any(), any()) }
        val afterCancel = CallEventStore.events.value.first { it.callSid == "CA829cancelled" }
        assertNull(afterCancel.kinfolkId)
        assertNull(afterCancel.kinfolkName)

        // An ordinary Add opened from the Directory afterwards is not the call's household.
        vm.updateFirstName("Pat")
        vm.updateEmail("household@example.com")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Lee Park", "8055550144"))
        vm.saveKinfolk()
        assertTrue(vm.addKinfolkState.value.isSuccess)
        assertNull(CallEventStore.events.value.first { it.callSid == "CA829cancelled" }.kinfolkId)
    }

    /**
     * The retry runs against an ALREADY-CREATED household, so the operator
     * can still edit the contact fields on it. web's Fix round 1 (#829) found
     * this exact gap: skip re-validation and a cleared or household-matching
     * retry comes back as a callable-failure message instead of the plain
     * spec refusal, and never even reaches the second createKinfolkComplete
     * call it would otherwise have to avoid.
     */
    @Test
    fun `a retry with a cleared contact is refused before it ever calls the callable again`() {
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-new"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-new", any()) } returns Result.failure(Exception("offline"))
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "5125550190"))
        vm.saveKinfolk()
        assertEquals("kf-new", vm.addKinfolkState.value.createdKinfolkId)

        vm.updateAddEmergencyContact(0, EmergencyContactDraft())
        vm.saveKinfolk()

        assertEquals(EMERGENCY_CONTACT_REQUIRED, vm.addKinfolkState.value.error)
        assertEquals("kf-new", vm.addKinfolkState.value.createdKinfolkId)
        coVerify(exactly = 1) { repo.createKinfolkComplete(any(), any(), any()) }
        coVerify(exactly = 1) { repo.saveEmergencyContacts(any(), any()) }
    }

    /**
     * The household already exists once `createdKinfolkId` is set; only the
     * Emergency Contact should still be editable. Before the fix, every
     * household updater kept writing state.value regardless, so an edit made
     * during the retry was silently dropped on success (the form resets to
     * `AddKinfolkUiState(isSuccess = true)`, never carrying it to the server)
     * and the "outside the household" check compared the contact against
     * whatever was typed just now rather than what was actually saved.
     */
    @Test
    fun `household fields ignore updates once the household is created, so a retry cannot silently change what was saved`() {
        coEvery { repo.createKinfolkComplete(any(), any(), any()) } answers { Result.success(KinfolkCreated(firstArg<Kinfolk>().copy(id = "kf-new"), null)) }
        coEvery { repo.saveEmergencyContacts("kf-new", any()) } returnsMany listOf(Result.failure(Exception("offline")), Result.success(emptyList()))
        vm.updateFirstName("Jamie")
        vm.updateEmail("household@example.com")
        vm.updatePhoneNumber("5125550134")
        vm.updateAddEmergencyContact(0, EmergencyContactDraft("Rae Halbrook", "5125550190"))
        vm.saveKinfolk()
        assertEquals("kf-new", vm.addKinfolkState.value.createdKinfolkId)

        vm.updateFirstName("Someone Else")
        vm.updateLastName("Someone Else")
        vm.updatePhoneNumber("0000000000")
        vm.updateServiceAddress("A different address")
        vm.updateAddStatus("active")

        val locked = vm.addKinfolkState.value
        assertEquals("Jamie", locked.firstName)
        assertEquals("", locked.lastName)
        assertEquals("5125550134", locked.phoneNumber)
        assertEquals("", locked.serviceAddress)
        assertEquals("prospect", locked.status)

        vm.saveKinfolk()
        coVerify { repo.saveEmergencyContacts("kf-new", listOf(EmergencyContactDraft("Rae Halbrook", "5125550190"))) }
        assertTrue(vm.addKinfolkState.value.isSuccess)
    }

    @Test
    fun `edit with no other change still saves a changed contact, and never puts it in the diff`() {
        val stored = Kinfolk(id = "kf1", firstName = "Jamie", phoneNumber = "5125550134", emergencyContactName = "Rae", emergencyContactPhone = "5125550190")
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        coEvery { repo.saveEmergencyContacts("kf1", any()) } returns Result.success(emptyList())
        vm.loadKinfolkForEdit("kf1")
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Lee Park", "5125550177"))
        vm.saveKinfolkChanges()
        coVerify(exactly = 0) { repo.updateKinfolkFields(any(), any()) }
        coVerify { repo.saveEmergencyContacts("kf1", listOf(EmergencyContactDraft("Lee Park", "5125550177"))) }
    }
    // Operator ruling 2026-09-27 (Q2): one per household. Two on file from the
    // earlier rule are kept and shown; saving both back is refused, removing one saves.
    @Test
    fun `two on file cannot be saved back as two, and removing one saves the other`() {
        val stored = Kinfolk(
            id = "kf1", firstName = "Jamie", phoneNumber = "5125550134",
            emergencyContacts = listOf(
                mapOf("name" to "Rae", "phone" to "+15125550190"),
                mapOf("name" to "Lee Park", "phone" to "+15125550177"),
            ),
        )
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        coEvery { repo.saveEmergencyContacts("kf1", any()) } returns Result.success(emptyList())
        vm.loadKinfolkForEdit("kf1")
        assertEquals(2, vm.editKinfolkState.value.emergencyContacts.size)
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Rae", "+15125550190", "Sister"))
        vm.saveKinfolkChanges()
        assertEquals("A household can have only one Emergency Contact.", vm.editKinfolkState.value.emergencyContactsError)
        coVerify(exactly = 0) { repo.saveEmergencyContacts(any(), any()) }
        vm.removeEditEmergencyContact(0)
        vm.saveKinfolkChanges()
        coVerify { repo.saveEmergencyContacts("kf1", listOf(EmergencyContactDraft("Lee Park", "+15125550177"))) }
    }
    @Test
    fun `two on file never block an unrelated edit`() {
        val stored = Kinfolk(
            id = "kf1", firstName = "Jamie", phoneNumber = "5125550134",
            emergencyContacts = listOf(
                mapOf("name" to "Rae", "phone" to "+15125550190"),
                mapOf("name" to "Lee Park", "phone" to "+15125550177"),
            ),
        )
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        coEvery { repo.updateKinfolkFields("kf1", any()) } returns Result.success(Unit)
        vm.loadKinfolkForEdit("kf1")
        vm.updateEditFirstName("Jamey")
        vm.saveKinfolkChanges()
        coVerify { repo.updateKinfolkFields("kf1", mapOf("firstName" to "Jamey")) }
        coVerify(exactly = 0) { repo.saveEmergencyContacts(any(), any()) }
    }
    @Test
    fun `a household with none saves unrelated edits without being asked for one`() {
        val stored = Kinfolk(id = "kf1", firstName = "Jamie", phoneNumber = "5125550134")
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        coEvery { repo.updateKinfolkFields("kf1", any()) } returns Result.success(Unit)
        vm.loadKinfolkForEdit("kf1")
        vm.updateEditFirstName("Jamey")
        vm.saveKinfolkChanges()
        coVerify { repo.updateKinfolkFields("kf1", mapOf("firstName" to "Jamey")) }
        coVerify(exactly = 0) { repo.saveEmergencyContacts(any(), any()) }
        assertFalse(vm.editKinfolkState.value.error != null)
        assertNull(vm.editKinfolkState.value.savedNotice)
    }

    // #829 review item 14: the flag never blocks other edits.
    @Test
    fun `a half-filled contact does not block the household save, and the problem shows on the contact editor`() {
        val stored = Kinfolk(id = "kf1", firstName = "Jamie", phoneNumber = "8055550100", emergencyContactName = "Rae", emergencyContactPhone = "8055550199")
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        coEvery { repo.updateKinfolkFields("kf1", any()) } returns Result.success(Unit)
        vm.loadKinfolkForEdit("kf1")
        vm.updateEditFirstName("Jamey")
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Rae", ""))
        vm.saveKinfolkChanges()

        coVerify { repo.updateKinfolkFields("kf1", mapOf("firstName" to "Jamey")) }
        coVerify(exactly = 0) { repo.saveEmergencyContacts(any(), any()) }
        val s = vm.editKinfolkState.value
        assertEquals("An Emergency Contact needs a phone number.", s.emergencyContactsError)
        assertFalse(s.isSuccess)
        assertEquals(null, s.error)
        // #893 item 1: the household field DID save, matching web/desktop wording.
        assertEquals("Saved Jamey. The Emergency Contact still needs attention.", s.savedNotice)

        // Fixing the contact sends only the contact: the household field already landed.
        coEvery { repo.saveEmergencyContacts("kf1", any()) } returns Result.success(emptyList())
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Rae", "8055550188"))
        assertEquals(null, vm.editKinfolkState.value.emergencyContactsError)
        vm.saveKinfolkChanges()
        coVerify(exactly = 1) { repo.updateKinfolkFields(any(), any()) }
        coVerify(exactly = 1) { repo.saveEmergencyContacts("kf1", any()) }
    }

    // #893 item 1: a refused contact save with NO household field changed must
    // not claim a save that never happened.
    @Test
    fun `a refused contact save with no household change reports no savedNotice`() {
        val stored = Kinfolk(id = "kf1", firstName = "Jamie", phoneNumber = "8055550100")
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        coEvery { repo.saveEmergencyContacts("kf1", any()) } returns Result.failure(Exception("offline"))
        vm.loadKinfolkForEdit("kf1")
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Sam Ortiz", "8055550177"))
        vm.saveKinfolkChanges()

        val s = vm.editKinfolkState.value
        assertEquals("offline", s.emergencyContactsError)
        assertNull(s.savedNotice)
    }

    @Test
    fun `a refused contact save shows the server message on the contact editor, unprefixed`() {
        val stored = Kinfolk(id = "kf1", firstName = "Jamie", phoneNumber = "8055550100")
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        coEvery { repo.saveEmergencyContacts("kf1", any()) } returns Result.failure(Exception("An Emergency Contact has to be someone outside the household."))
        vm.loadKinfolkForEdit("kf1")
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Sam Ortiz", "8055550177"))
        vm.saveKinfolkChanges()
        assertEquals("An Emergency Contact has to be someone outside the household.", vm.editKinfolkState.value.emergencyContactsError)
        assertFalse(vm.editKinfolkState.value.isSuccess)
    }

    @Test
    fun `unsaved changes follow the save's own diff, ignoring whitespace on a contact`() {
        val stored = Kinfolk(id = "kf1", firstName = "Jamie", phoneNumber = "8055550100", emergencyContactName = "Rae", emergencyContactPhone = "8055550199")
        coEvery { repo.getKinfolk() } returns Result.success(listOf(stored))
        vm.loadKinfolkForEdit("kf1")
        assertFalse(vm.editHasUnsavedChanges())
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Rae ", " 8055550199"))
        assertFalse(vm.editHasUnsavedChanges())
        vm.updateEditEmergencyContact(0, EmergencyContactDraft("Rae", "8055550199", "Sister"))
        assertTrue(vm.editHasUnsavedChanges())
    }
}
