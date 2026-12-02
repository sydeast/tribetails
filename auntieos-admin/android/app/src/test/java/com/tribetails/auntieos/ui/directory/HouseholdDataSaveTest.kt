package com.tribetails.auntieos.ui.directory

import com.tribetails.auntieos.data.model.HouseholdData
import com.tribetails.auntieos.data.repository.AuntieRepository
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.lang.reflect.Modifier

/**
 * The household save writes a DIFF, not the model it loaded.
 *
 * Android used to `.set(loadedModel.copy(updatedAt = now), merge())`. `merge()`
 * only protects fields OUTSIDE the written map; every one of the ~32 fields
 * INSIDE it was written back at whatever value the phone read minutes earlier,
 * so any edit made on the React admin between the load and the save was
 * silently reverted. That is the failure mode the web side already fixed and
 * documented (`auntieos-admin/src/api/householdData.ts:110-127`, citing the
 * 2026-07-20 `familyKinPath` data-loss incident).
 *
 * The concurrent-edit test below is the load-bearing one: a test that only
 * checks "the edited field was written" passes on the broken code too.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class HouseholdDataSaveTest {

    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var repo: AuntieRepository

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        repo = mockk()
        coEvery { repo.getDossier(any()) } returns Result.success(null)
        coEvery { repo.getVetClinicsOnce() } returns Result.success(emptyList())
        coEvery { repo.updateHouseholdFields(any(), any()) } returns Result.success(Unit)
        coEvery { repo.saveHouseholdData(any()) } returns Result.success("hd_new")
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    /** The record as it stood when the phone read it. */
    private val stored = HouseholdData(
        id = "hd1",
        kinfolkId = "kf1",
        primaryVetClinicId = "clinic_old",
        foodLocation = "pantry",
        householdRules = "shoes off",
    )

    private fun TestScope.loadedViewModel(record: HouseholdData): HouseholdDataViewModel {
        coEvery { repo.getHouseholdData(record.kinfolkId) } returns Result.success(record)
        val vm = HouseholdDataViewModel(repository = repo)
        vm.loadHouseholdData(record.kinfolkId)
        advanceUntilIdle()
        return vm
    }

    private fun captureChanges(): io.mockk.CapturingSlot<Map<String, String>> {
        val changes = slot<Map<String, String>>()
        coEvery { repo.updateHouseholdFields(any(), capture(changes)) } returns Result.success(Unit)
        return changes
    }

    @Test
    fun `#1959 a save the server took writes one Activity Log line naming the household`() = runTest(testDispatcher) {
        captureChanges()
        val entry = slot<com.tribetails.auntieos.data.admin.ActivityLogEntry>()
        coEvery { repo.logActivity(capture(entry)) } returns Result.success(Unit)
        val vm = loadedViewModel(stored)
        vm.householdName = "Dana Mercer"
        vm.updateFoodLocation("garage shelf")
        vm.saveHouseholdData()
        advanceUntilIdle()
        coVerify(exactly = 1) { repo.logActivity(any()) }
        assertEquals("HOUSEHOLD_DATA_SAVED", entry.captured.actionType)
        assertEquals("Saved household details for Kinfolk Dana Mercer", entry.captured.description)
        assertEquals("kf1", entry.captured.targetId)
    }
    @Test
    fun `#1959 a save that changed nothing or failed writes no line`() = runTest(testDispatcher) {
        coEvery { repo.logActivity(any()) } returns Result.success(Unit)
        val vm = loadedViewModel(stored)
        vm.saveHouseholdData()
        advanceUntilIdle()
        coEvery { repo.updateHouseholdFields(any(), any()) } returns Result.failure(IllegalStateException("denied"))
        vm.updateFoodLocation("garage shelf")
        vm.saveHouseholdData()
        advanceUntilIdle()
        coVerify(exactly = 0) { repo.logActivity(any()) }
    }
    @Test
    fun `#1959 the words never carry the household id`() {
        assertEquals("Saved household details", householdDataSavedWords("kf1", "kf1"))
        assertEquals("Saved household details", householdDataSavedWords("kf1", "  "))
        assertEquals("Saved household details for Kinfolk Dana Mercer", householdDataSavedWords("kf1", " Dana Mercer "))
    }
    @Test
    fun `a save writes only the field the operator edited`() = runTest(testDispatcher) {
        val changes = captureChanges()
        val vm = loadedViewModel(stored)

        vm.updateFoodLocation("garage shelf")
        vm.saveHouseholdData()
        advanceUntilIdle()

        assertEquals(mapOf("foodLocation" to "garage shelf"), changes.captured)
    }

    /**
     * THE CONCURRENT-EDIT CASE, and the reason this fix exists.
     *
     * An operator opens Household Data on the phone. While it sits there, someone
     * re-picks the household's vet in the React admin, so `primaryVetClinicId` is
     * now `clinic_new` on the server while the phone's copy still says
     * `clinic_old`. The operator then saves ONE unrelated field.
     *
     * The write must not mention `primaryVetClinicId` at all. Naming it, even at
     * the value the phone honestly read, reverts the web's vet re-pick, and the
     * vet is the number a sitter dials in an emergency.
     */
    @Test
    fun `a vet re-picked on the web after the load is not reverted by an unrelated save`() = runTest(testDispatcher) {
        val changes = captureChanges()
        val vm = loadedViewModel(stored)   // phone holds primaryVetClinicId = "clinic_old"

        vm.updateFoodLocation("garage shelf")
        vm.saveHouseholdData()
        advanceUntilIdle()

        // The whole-model write is the bug itself: every field it carries is a
        // field it reverts.
        coVerify(exactly = 0) { repo.saveHouseholdData(any()) }
        assertFalse(
            "the stale vet must not be in the written map: ${changes.captured}",
            changes.captured.containsKey("primaryVetClinicId"),
        )
        assertFalse(
            "no untouched field may be written: ${changes.captured}",
            changes.captured.containsKey("householdRules"),
        )
        assertEquals(setOf("foodLocation"), changes.captured.keys)
    }

    /**
     * The baseline moves to what was just written. Otherwise the second save
     * re-sends the first save's field, which is the same clobber one step later:
     * save A, web edits A, save B, and A is reverted.
     */
    @Test
    fun `a second save does not rewrite the first save's field`() = runTest(testDispatcher) {
        val changes = captureChanges()
        val vm = loadedViewModel(stored)

        vm.updateFoodLocation("garage shelf")
        vm.saveHouseholdData()
        advanceUntilIdle()

        vm.updateHouseholdRules("shoes off, gate closed")
        vm.saveHouseholdData()
        advanceUntilIdle()

        assertEquals(setOf("householdRules"), changes.captured.keys)
    }

    /** Nothing changed means nothing to write, and no stamp claiming otherwise. */
    @Test
    fun `saving an untouched record writes nothing`() = runTest(testDispatcher) {
        val vm = loadedViewModel(stored)

        vm.saveHouseholdData()
        advanceUntilIdle()

        coVerify(exactly = 0) { repo.updateHouseholdFields(any(), any()) }
        coVerify(exactly = 0) { repo.saveHouseholdData(any()) }
        assertTrue("the button must still settle", vm.uiState.value.isSuccess)
        assertFalse(vm.uiState.value.isSaving)
    }

    /**
     * The CREATE path hands the repository the form as the operator filled it.
     * What goes on the wire is the repository's to choose
     * ([householdCreateFields]: only what was filled in, merged into the
     * household's one record), and `AuntieRepositoryHouseholdCreateTest` pins it.
     */
    @Test
    fun `a household with no record yet goes through the create path`() = runTest(testDispatcher) {
        val written = slot<HouseholdData>()
        coEvery { repo.saveHouseholdData(capture(written)) } returns Result.success("kf9")
        coEvery { repo.getHouseholdData("kf9") } returns Result.success(null)

        val vm = HouseholdDataViewModel(repository = repo)
        vm.loadHouseholdData("kf9")
        advanceUntilIdle()
        vm.updateFoodLocation("pantry")
        vm.saveHouseholdData()
        advanceUntilIdle()

        assertEquals("kf9", written.captured.kinfolkId)
        assertEquals("pantry", written.captured.foodLocation)
        coVerify(exactly = 0) { repo.updateHouseholdFields(any(), any()) }
    }

    /**
     * #2289, the issue's own sequence. The screen loaded with no record. The
     * household then picked a vet in the portal, which made the record. The
     * operator saves: that save joins the household's record, so what is stored
     * holds a vet this form never had.
     *
     * The screen must show that vet, and it must become the baseline. With the
     * form kept as the baseline, the vet card stayed empty until the screen was
     * reopened.
     */
    @Test
    fun `the household picked a vet while this screen sat open - the first save shows it and the next save leaves it alone`() = runTest(testDispatcher) {
        val joined = HouseholdData(id = "kf9", kinfolkId = "kf9", primaryVetClinicId = "clinic_riverside", foodLocation = "pantry")
        coEvery { repo.getHouseholdData("kf9") } returns Result.success(null) andThen Result.success(joined)
        coEvery { repo.saveHouseholdData(any()) } returns Result.success("kf9")
        val changes = captureChanges()

        val vm = HouseholdDataViewModel(repository = repo)
        vm.loadHouseholdData("kf9")
        advanceUntilIdle()
        vm.updateFoodLocation("pantry")
        vm.saveHouseholdData()
        advanceUntilIdle()

        assertTrue(vm.uiState.value.isSuccess)
        assertEquals("kf9", vm.uiState.value.householdData.id)
        assertEquals("clinic_riverside", vm.uiState.value.householdData.primaryVetClinicId)
        assertEquals("pantry", vm.uiState.value.householdData.foodLocation)

        vm.updateHouseholdRules("shoes off")
        vm.saveHouseholdData()
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.saveHouseholdData(any()) }
        assertEquals(mapOf("householdRules" to "shoes off"), changes.captured)
    }

    /** The clinic list failed to load: the read-back must not swap that error for a vet resolved against nothing. */
    @Test
    fun `a first save keeps the clinic list error on the vet card`() = runTest(testDispatcher) {
        val joined = HouseholdData(id = "kf9", kinfolkId = "kf9", primaryVetClinicId = "clinic_riverside", foodLocation = "pantry")
        coEvery { repo.getVetClinicsOnce() } returns Result.failure(RuntimeException("offline"))
        coEvery { repo.getHouseholdData("kf9") } returns Result.success(null) andThen Result.success(joined)
        coEvery { repo.saveHouseholdData(any()) } returns Result.success("kf9")

        val vm = HouseholdDataViewModel(repository = repo)
        vm.loadHouseholdData("kf9")
        advanceUntilIdle()
        vm.updateFoodLocation("pantry")
        vm.saveHouseholdData()
        advanceUntilIdle()

        assertTrue(vm.uiState.value.isSuccess)
        assertEquals("clinic_riverside", vm.uiState.value.householdData.primaryVetClinicId)
        assertEquals(null, vm.uiState.value.vet)
        assertTrue(vm.uiState.value.vetError.orEmpty().isNotBlank())
    }

    /** The read-back is a courtesy. When it fails, the save still succeeded and the form is what was written. */
    @Test
    fun `a first save whose read-back fails keeps the form and the new id`() = runTest(testDispatcher) {
        coEvery { repo.getHouseholdData("kf9") } returns Result.success(null) andThen Result.failure(RuntimeException("offline"))
        coEvery { repo.saveHouseholdData(any()) } returns Result.success("kf9")

        val vm = HouseholdDataViewModel(repository = repo)
        vm.loadHouseholdData("kf9")
        advanceUntilIdle()
        vm.updateFoodLocation("pantry")
        vm.saveHouseholdData()
        advanceUntilIdle()

        assertTrue(vm.uiState.value.isSuccess)
        assertFalse(vm.uiState.value.isSaving)
        assertEquals("kf9", vm.uiState.value.householdData.id)
        assertEquals("pantry", vm.uiState.value.householdData.foodLocation)
    }

    @Test
    fun `a first save the server refuses says so and keeps the edit`() = runTest(testDispatcher) {
        coEvery { repo.getHouseholdData("kf9") } returns Result.success(null)
        coEvery { repo.saveHouseholdData(any()) } returns Result.failure(RuntimeException("PERMISSION_DENIED"))

        val vm = HouseholdDataViewModel(repository = repo)
        vm.loadHouseholdData("kf9")
        advanceUntilIdle()
        vm.updateFoodLocation("pantry")
        vm.saveHouseholdData()
        advanceUntilIdle()

        assertFalse(vm.uiState.value.isSuccess)
        assertFalse(vm.uiState.value.isSaving)
        assertTrue(vm.uiState.value.error.orEmpty().contains("PERMISSION_DENIED"))
        assertEquals("pantry", vm.uiState.value.householdData.foodLocation)
        assertEquals("", vm.uiState.value.householdData.id)
    }

    /**
     * SAVING TWICE FROM A BLANK RECORD MUST NOT CREATE TWO DOCUMENTS.
     *
     * The create branch minted a document id inside the repository and threw it
     * away (`saveHouseholdData` returned `Result<Unit>`), so the ViewModel's
     * record kept a blank id. A second press of Save therefore took the create
     * branch AGAIN and wrote a SECOND `household_data` document for the same
     * household. `getHouseholdData` reads `whereEqualTo("kinfolkId").limit(1)`,
     * so which twin the app shows afterwards is arbitrary, and every later edit
     * lands on whichever one the screen happened to be holding.
     *
     * The second save must be an EDIT, addressed to the id the create returned.
     */
    @Test
    fun `a second save from a blank record edits the created document instead of creating another`() = runTest(testDispatcher) {
        coEvery { repo.getHouseholdData("kf9") } returns Result.success(null)
        val editedId = slot<String>()
        val changes = slot<Map<String, String>>()
        coEvery { repo.updateHouseholdFields(capture(editedId), capture(changes)) } returns Result.success(Unit)

        val vm = HouseholdDataViewModel(repository = repo)
        vm.loadHouseholdData("kf9")
        advanceUntilIdle()

        vm.updateFoodLocation("pantry")
        vm.saveHouseholdData()
        advanceUntilIdle()

        vm.updateHouseholdRules("shoes off")
        vm.saveHouseholdData()
        advanceUntilIdle()

        coVerify(exactly = 1) { repo.saveHouseholdData(any()) }
        assertEquals("hd_new", editedId.captured)
        assertEquals(setOf("householdRules"), changes.captured.keys)
        assertEquals("hd_new", vm.uiState.value.householdData.id)
    }

    @Test
    fun `a failed save leaves the baseline alone so the edit is retried`() = runTest(testDispatcher) {
        coEvery { repo.updateHouseholdFields(any(), any()) } returns Result.failure(RuntimeException("offline"))
        val vm = loadedViewModel(stored)

        vm.updateFoodLocation("garage shelf")
        vm.saveHouseholdData()
        advanceUntilIdle()
        assertTrue(vm.uiState.value.error != null)

        val changes = captureChanges()
        vm.saveHouseholdData()
        advanceUntilIdle()
        assertEquals(mapOf("foodLocation" to "garage shelf"), changes.captured)
    }

    /**
     * Issue #677: the record predates the catalog and still carries the old
     * typed primary vet, alongside a clean emergency slot. `clearLegacyVetLeftovers`
     * must blank every legacy key that is actually set, through the same diffed
     * write every other edit here uses, and must never touch the clinic ids.
     */
    @Test
    fun `clearLegacyVetLeftovers writes only the legacy keys that were set, never the clinic ids`() = runTest(testDispatcher) {
        val withLeftovers = stored.copy(
            primaryVetName = "dd",
            primaryVetPhone = "555-0000",
        )
        val changes = captureChanges()
        val vm = loadedViewModel(withLeftovers)

        vm.clearLegacyVetLeftovers()
        advanceUntilIdle()

        assertEquals(mapOf("primaryVetName" to "", "primaryVetPhone" to ""), changes.captured)
    }

    /** A household with nothing left over has nothing to write; the call must not error. */
    @Test
    fun `clearLegacyVetLeftovers on a record with nothing to clear writes nothing`() = runTest(testDispatcher) {
        val vm = loadedViewModel(stored)

        vm.clearLegacyVetLeftovers()
        advanceUntilIdle()

        coVerify(exactly = 0) { repo.updateHouseholdFields(any(), any()) }
    }
}

/** The differ itself, away from the ViewModel. */
class HouseholdFieldChangesTest {

    private val loaded = HouseholdData(
        id = "hd1",
        kinfolkId = "kf1",
        primaryVetClinicId = "clinic_old",
        foodLocation = "pantry",
        createdAt = "2026-01-01T00:00:00Z",
        updatedAt = "2026-01-01T00:00:00Z",
    )

    @Test
    fun `an unchanged record diffs to nothing`() {
        assertEquals(emptyMap<String, String>(), householdFieldChanges(loaded, loaded.copy()))
    }

    @Test
    fun `only the changed field appears`() {
        val changes = householdFieldChanges(loaded, loaded.copy(foodLocation = "garage"))
        assertEquals(mapOf("foodLocation" to "garage"), changes)
    }

    /** Clearing a field is an edit, not a no-op: the blank must be written. */
    @Test
    fun `a field cleared to blank is written as blank`() {
        val changes = householdFieldChanges(loaded, loaded.copy(foodLocation = ""))
        assertEquals(mapOf("foodLocation" to ""), changes)
    }

    /** The stamps and the identity fields are the repository's business, never the diff's. */
    @Test
    fun `timestamps and identity never enter the diff`() {
        val changes = householdFieldChanges(
            loaded,
            loaded.copy(createdAt = "later", updatedAt = "later", kinfolkId = "kf2"),
        )
        assertEquals(emptyMap<String, String>(), changes)
    }

    /**
     * DRIFT GUARD. A hand-written field list silently stops saving any field
     * added to `HouseholdData` later, which would be a new quiet data-loss mode
     * introduced by the fix itself. Every mutable String on the model except the
     * identity and stamp fields must be diffed.
     */
    @Test
    fun `every model field is covered by the differ`() {
        val exempt = setOf("id", "kinfolkId", "createdAt", "updatedAt")
        val modelled = HouseholdData::class.java.declaredFields
            .filter { !Modifier.isStatic(it.modifiers) && it.type == String::class.java }
            .map { it.name }
            .filterNot { it in exempt }
            .toSet()

        assertEquals(
            "HouseholdData gained or lost a field; update HOUSEHOLD_DIFF_FIELDS",
            modelled,
            HOUSEHOLD_DIFF_FIELDS.keys,
        )
    }
}
