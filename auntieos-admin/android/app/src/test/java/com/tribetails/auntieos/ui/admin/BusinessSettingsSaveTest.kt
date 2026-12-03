package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.ReleaseMocksRule
import org.junit.ClassRule
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.data.model.TagColor
import com.tribetails.auntieos.data.model.TagDef
import com.tribetails.auntieos.data.model.TagScope
import com.tribetails.auntieos.data.model.encodeTagDefs
import com.tribetails.auntieos.data.model.paletteColor
import com.tribetails.auntieos.data.model.withPetTagDefs
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.BookingRepository
import com.tribetails.auntieos.data.repository.GoogleCalendarConnectionState
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.ServiceRepository
import com.tribetails.auntieos.ui.admin.scheduling.EnhancedSchedulingViewModel
import com.tribetails.auntieos.ui.admin.scheduling.GoogleCalendarConnection
import com.tribetails.auntieos.ui.admin.services.ServiceManagementViewModel
import io.mockk.CapturingSlot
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Every settings save writes a DIFF, not the model it loaded.
 *
 * `business_settings/business_settings` is ONE document with many editors. The
 * android side used to hand it `.set(wholeModel, merge())` from four different
 * screens; `merge()` protects fields OUTSIDE the written map and does nothing
 * about stale fields inside it, so all ~46 writable fields went back at whatever
 * the phone read. The React admin patches the same document PER SECTION
 * (`auntieos-admin/src/api/settingsWrite.ts`), so any web edit made between a
 * phone's load and its save was silently reverted - including `calendarSyncId`,
 * the payment handles and both tag vocabularies.
 *
 * THE CONCURRENT-EDIT TESTS BELOW ARE THE LOAD-BEARING ONES. A test that only
 * checks "the edited field was written" passes on the broken code too.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AdminSettingsBusinessSettingsSaveTest {
    companion object {
        // #2308: lets the mocks and ViewModels this class made go once it ends.
        @JvmField @ClassRule val releaseMocks = ReleaseMocksRule()
    }

    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var repo: AuntieRepository

    /** The document as it stood when the phone read it. */
    private val stored = BusinessSettings(
        businessName = "Tribe Tails",
        calendarSyncId = "old@group.calendar.google.com",
        venmoHandle = "@old-venmo",
        weatherLocation = "Austin, TX",
        brandWordmark = "AuntieOS",
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        repo = mockk()
        coEvery { repo.getBusinessSettings() } returns Result.success(stored)
        coEvery { repo.updateBusinessSettingsFields(any(), any()) } returns Result.success(Unit)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun captureChanges(): CapturingSlot<Map<String, Any?>> {
        val changes = slot<Map<String, Any?>>()
        coEvery { repo.updateBusinessSettingsFields(capture(changes), any()) } returns Result.success(Unit)
        return changes
    }

    private fun loadedViewModel(): AdminSettingsViewModel {
        val vm = AdminSettingsViewModel(repository = repo)
        vm.loadBusinessSettings()
        return vm
    }

    @Test
    fun `a save writes only the field the operator edited`() = runTest(testDispatcher) {
        val changes = captureChanges()
        val vm = loadedViewModel()

        vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(venmoHandle = "@new-venmo"))
        advanceUntilIdle()

        assertEquals(mapOf<String, Any?>("venmoHandle" to "@new-venmo"), changes.captured)
        assertTrue(vm.uiState.value.saveSuccess)
    }

    /**
     * #1410: the privacy policy link, through the exact call the Business
     * profile panel makes. Only that field reaches the write; the loaded name,
     * calendar id, handle, weather area and wordmark do not go back.
     */
    @Test
    fun `setting the privacy policy link writes that field and nothing else`() = runTest(testDispatcher) {
        val changes = captureChanges()
        val vm = loadedViewModel()

        vm.updateBusinessSettings(
            vm.uiState.value.businessSettings.copy(privacyPolicyUrl = "https://example.com/privacy"),
        )
        advanceUntilIdle()

        assertEquals(mapOf<String, Any?>("privacyPolicyUrl" to "https://example.com/privacy"), changes.captured)
        assertTrue(vm.uiState.value.saveSuccess)
    }

    /**
     * #517: the three Booking behavior toggles, through the exact call the panel
     * makes (`viewModel.updateBusinessSettings(settings.copy(field = next))`).
     *
     * Two of these already shipped as working switches here while the wasm admin
     * drew them a second time as permanently disabled placeholders; the third,
     * "Block bookings during busy events", was a placeholder and nothing else.
     * All three now exist once per surface, so all three are pinned to the write.
     *
     * The busy-block one is flipped OFF-ward on purpose: `enableConflictDetection`
     * defaults to `true`, so switching it on from the loaded default would
     * produce an empty diff and prove nothing.
     */
    @Test
    fun `each booking-behavior toggle writes its own field and nothing else`() = runTest(testDispatcher) {
        val autoConfirm = captureChanges()
        val vmA = loadedViewModel()
        vmA.updateBusinessSettings(vmA.uiState.value.businessSettings.copy(autoConfirmRepeatKinfolk = true))
        advanceUntilIdle()
        assertEquals(mapOf<String, Any?>("autoConfirmRepeatKinfolk" to true), autoConfirm.captured)

        val snap = captureChanges()
        val vmB = loadedViewModel()
        vmB.updateBusinessSettings(vmB.uiState.value.businessSettings.copy(snapRescheduleTo15Min = true))
        advanceUntilIdle()
        assertEquals(mapOf<String, Any?>("snapRescheduleTo15Min" to true), snap.captured)

        val busyBlock = captureChanges()
        val vmC = loadedViewModel()
        vmC.updateBusinessSettings(vmC.uiState.value.businessSettings.copy(enableConflictDetection = false))
        advanceUntilIdle()
        assertEquals(mapOf<String, Any?>("enableConflictDetection" to false), busyBlock.captured)
    }

    /**
     * #517: and it reads back. A switch whose new value is not what the screen
     * shows after the save is the same defect the placeholder rows were, one
     * step later.
     */
    @Test
    fun `the busy-block switch reads back at its saved value`() = runTest(testDispatcher) {
        captureChanges()
        val vm = loadedViewModel()
        assertTrue(
            "the model default arms the gate",
            vm.uiState.value.businessSettings.enableConflictDetection,
        )

        vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(enableConflictDetection = false))
        advanceUntilIdle()
        assertFalse(vm.uiState.value.businessSettings.enableConflictDetection)

        // A fresh load off a document that now stores `false` shows it off.
        coEvery { repo.getBusinessSettings() } returns
            Result.success(stored.copy(enableConflictDetection = false))
        val reloaded = loadedViewModel()
        assertFalse(reloaded.uiState.value.businessSettings.enableConflictDetection)
    }

    /**
     * THE CONCURRENT-EDIT CASE, and the reason this fix exists.
     *
     * An operator opens Settings on the phone. While it sits there, someone
     * pastes the real shared-calendar id into the React admin's Calendar
     * section, so `calendarSyncId` is now `new@...` on the server while the
     * phone's copy still says `old@...`. The operator then saves ONE unrelated
     * field on the Payments panel.
     *
     * The write must not mention `calendarSyncId` at all. Naming it, even at the
     * value the phone honestly read, points the nightly Google Calendar sync back
     * at the old calendar - and a sync aimed at a calendar it cannot see reports
     * "Imported 0 busy blocks", which reads exactly like a clear week.
     */
    @Test
    fun `a calendar id set on the web after the load is not reverted by an unrelated save`() =
        runTest(testDispatcher) {
            val changes = captureChanges()
            val vm = loadedViewModel()   // phone holds calendarSyncId = "old@..."

            vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(venmoHandle = "@new-venmo"))
            advanceUntilIdle()

            // The whole-model write is the bug itself: every field it carries is
            // a field it reverts.
            assertFalse(
                "the stale calendar id must not be in the written map: ${changes.captured}",
                changes.captured.containsKey("calendarSyncId"),
            )
            assertEquals(setOf("venmoHandle"), changes.captured.keys)
        }

    /** Branding commits five fields; it must still not carry the other forty-one. */
    @Test
    fun `saving branding leaves a concurrently edited payment handle alone`() = runTest(testDispatcher) {
        val changes = captureChanges()
        val vm = loadedViewModel()   // phone holds venmoHandle = "@old-venmo"

        vm.saveBranding("Tribe Tails", "Care with a capital C", "Morning", "Auntie.")
        advanceUntilIdle()

        assertFalse(
            "the stale venmo handle must not be in the written map: ${changes.captured}",
            changes.captured.containsKey("venmoHandle"),
        )
        assertEquals(
            setOf("brandWordmark", "brandTagline", "homeGreeting", "homeAccentTail"),
            changes.captured.keys,
        )
    }

    /**
     * NOTHING CHANGED MEANS NOTHING IS WRITTEN, not even the stamp. `updatedAt`
     * says when the doc last changed; moving it for a save that changed nothing
     * makes it lie. The Business Operations panel's Save button re-submits the
     * settings object unchanged, so this is a button an operator can genuinely
     * press twice.
     */
    @Test
    fun `a save that changes nothing writes nothing and still reports success`() = runTest(testDispatcher) {
        val vm = loadedViewModel()

        vm.updateBusinessSettings(vm.uiState.value.businessSettings)
        advanceUntilIdle()

        coVerify(exactly = 0) { repo.updateBusinessSettingsFields(any(), any()) }
        assertTrue("nothing to save is the same outcome as saved", vm.uiState.value.saveSuccess)
    }

    /**
     * The baseline moves to what the server now holds. Without this a second save
     * re-sends the first save's fields, which is the same clobber one step later.
     */
    @Test
    fun `a second save does not re-send the first save's field`() = runTest(testDispatcher) {
        val vm = loadedViewModel()
        vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(venmoHandle = "@new-venmo"))
        advanceUntilIdle()

        val changes = captureChanges()
        vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(weatherLocation = "Dallas, TX"))
        advanceUntilIdle()

        assertEquals(mapOf<String, Any?>("weatherLocation" to "Dallas, TX"), changes.captured)
    }

    /** A rejected write must leave the baseline where it was, so a retry re-sends the edit. */
    @Test
    fun `a failed save keeps the edit pending for the retry`() = runTest(testDispatcher) {
        coEvery { repo.updateBusinessSettingsFields(any(), any()) } returns
            Result.failure(RuntimeException("permission denied"))
        val vm = loadedViewModel()

        vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(venmoHandle = "@new-venmo"))
        advanceUntilIdle()
        assertNotNull(vm.uiState.value.error)

        // The retry is the panel's still-unsaved draft sent again (#1214: the
        // on-screen copy no longer pretends the edit landed, so the retry comes
        // from the draft, not from uiState).
        val changes = captureChanges()
        vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(venmoHandle = "@new-venmo"))
        advanceUntilIdle()
        assertEquals(mapOf<String, Any?>("venmoHandle" to "@new-venmo"), changes.captured)
        assertEquals("@new-venmo", vm.uiState.value.businessSettings.venmoHandle)
    }

    /**
     * #1214: a failed save must not leave the edit on screen as saved.
     *
     * Every panel seeds its draft from `uiState.businessSettings`. The VM used to
     * move that copy to the draft before the write, so after a rejection the
     * panel's saved copy equalled its draft: Save went dead and only the banner
     * admitted anything was wrong.
     */
    @Test
    fun `a failed save leaves the on-screen settings at the saved values and reports the error`() =
        runTest(testDispatcher) {
            coEvery { repo.updateBusinessSettingsFields(any(), any()) } returns
                Result.failure(RuntimeException("permission denied"))
            val vm = loadedViewModel()
            vm.updateBusinessSettings(vm.uiState.value.businessSettings.copy(venmoHandle = "@new-venmo"))
            advanceUntilIdle()
            val ui = vm.uiState.value
            assertEquals("@old-venmo", ui.businessSettings.venmoHandle)
            assertFalse(ui.saveSuccess)
            assertFalse(ui.settingsSaving)
            assertTrue(ui.error!!.contains("permission denied"))
        }
    /** Only the failed save's fields go back; another panel's untouched fields stay as they are. */
    @Test
    fun `a failed save does not touch other fields on the screen`() = runTest(testDispatcher) {
        coEvery { repo.updateBusinessSettingsFields(any(), any()) } returns
            Result.failure(RuntimeException("offline"))
        val vm = loadedViewModel()
        vm.updateBusinessSettings(
            vm.uiState.value.businessSettings.copy(venmoHandle = "@new-venmo", weatherLocation = "Dallas, TX"),
        )
        advanceUntilIdle()
        assertEquals("@old-venmo", vm.uiState.value.businessSettings.venmoHandle)
        assertEquals("Austin, TX", vm.uiState.value.businessSettings.weatherLocation)
        assertEquals("Tribe Tails", vm.uiState.value.businessSettings.businessName)
    }
    /** Branding goes through the same path and keeps its staged logo on failure. */
    @Test
    fun `a failed branding save leaves the wordmark at its saved value`() = runTest(testDispatcher) {
        coEvery { repo.updateBusinessSettingsFields(any(), any()) } returns
            Result.failure(RuntimeException("offline"))
        val vm = loadedViewModel()
        vm.saveBranding("New Wordmark", "", "", "")
        advanceUntilIdle()
        assertEquals("AuntieOS", vm.uiState.value.businessSettings.brandWordmark)
        assertFalse(vm.uiState.value.saveSuccess)
        assertNotNull(vm.uiState.value.error)
    }
    /**
     * A save before a successful load has no baseline to diff against, and the
     * screen starts on `BusinessSettings()` - all defaults. Writing that model
     * would blank the business name, the handles and the calendar id in one go.
     * Refuse loudly instead, the rule `DirectoryViewModel.saveKinfolkChanges`
     * already follows.
     */
    @Test
    fun `a save before the settings ever loaded is refused, not written`() = runTest(testDispatcher) {
        coEvery { repo.getBusinessSettings() } returns Result.failure(RuntimeException("offline"))
        val vm = AdminSettingsViewModel(repository = repo)
        vm.loadBusinessSettings()
        advanceUntilIdle()

        vm.updateBusinessSettings(BusinessSettings(venmoHandle = "@new-venmo"))
        advanceUntilIdle()

        coVerify(exactly = 0) { repo.updateBusinessSettingsFields(any(), any()) }
        assertFalse(vm.uiState.value.saveSuccess)
        assertNotNull("a refused save must say so", vm.uiState.value.error)
    }
    /** Hold every settings write until [gate] opens, recording each write's changes. */
    private fun gatedWrites(gate: CompletableDeferred<Unit>): MutableList<Map<String, Any?>> {
        val writes = mutableListOf<Map<String, Any?>>()
        coEvery { repo.updateBusinessSettingsFields(any(), any()) } coAnswers {
            writes += firstArg<Map<String, Any?>>()
            gate.await()
            Result.success(Unit)
        }
        return writes
    }
    /**
     * #1214 review: the instant-apply panels (US holidays, company holidays, the
     * GPS and scheduling switches) have no draft, so a second tap while a write
     * is in flight is built from the on-screen copy the first has not updated.
     * For a list field that second write replaces the server's list and drops the
     * first edit. The second save is refused while the first is in flight, says
     * so, and the retry from the settled copy carries both entries.
     */
    @Test
    fun `two overlapping holiday adds never drop the first one`() = runTest(testDispatcher) {
        val gate = CompletableDeferred<Unit>()
        val writes = gatedWrites(gate)
        val vm = loadedViewModel()
        val stale = vm.uiState.value.businessSettings
        vm.updateBusinessSettings(stale.copy(companyHolidays = stale.companyHolidays + "A"))
        assertTrue(vm.uiState.value.settingsSaving)
        // The second tap: built from the same stale copy, as the panel does.
        vm.updateBusinessSettings(stale.copy(companyHolidays = stale.companyHolidays + "B"))
        assertEquals("only the first write may be in flight", 1, writes.size)
        assertEquals(listOf("A"), writes.single()["companyHolidays"])
        assertNotNull("the refused tap must say so", vm.uiState.value.error)
        gate.complete(Unit)
        advanceUntilIdle()
        assertEquals(listOf("A"), vm.uiState.value.businessSettings.companyHolidays)
        // The retry starts from the settled copy and so carries both.
        val settled = vm.uiState.value.businessSettings
        vm.updateBusinessSettings(settled.copy(companyHolidays = settled.companyHolidays + "B"))
        advanceUntilIdle()
        assertEquals(listOf("A", "B"), writes.last()["companyHolidays"])
        assertEquals(listOf("A", "B"), vm.uiState.value.businessSettings.companyHolidays)
    }
    /** Two scalar switches, both taken by the server, both show their new value. */
    @Test
    fun `two overlapping scalar toggles both end up on screen`() = runTest(testDispatcher) {
        val gate = CompletableDeferred<Unit>()
        val writes = gatedWrites(gate)
        val vm = loadedViewModel()
        val stale = vm.uiState.value.businessSettings
        vm.updateBusinessSettings(stale.copy(enableConflictDetection = false))
        vm.updateBusinessSettings(stale.copy(snapRescheduleTo15Min = true))
        assertEquals(1, writes.size)
        gate.complete(Unit)
        advanceUntilIdle()
        val settled = vm.uiState.value.businessSettings
        assertFalse(settled.enableConflictDetection)
        vm.updateBusinessSettings(settled.copy(snapRescheduleTo15Min = true))
        advanceUntilIdle()
        val ui = vm.uiState.value
        assertFalse("the first toggle must not read back at its old value", ui.businessSettings.enableConflictDetection)
        assertTrue(ui.businessSettings.snapRescheduleTo15Min)
        assertEquals(mapOf<String, Any?>("snapRescheduleTo15Min" to true), writes.last())
    }
    /**
     * Success moves only the fields the save wrote. Replacing the on-screen copy
     * wholesale with the caller's snapshot put back a tag another action had
     * removed while the write was in flight.
     */
    @Test
    fun `a settled save keeps what changed on screen while it was in flight`() = runTest(testDispatcher) {
        val vip = TagDef(name = "VIP", color = paletteColor("teal"), icon = "")
        coEvery { repo.getBusinessSettings() } returns
            Result.success(stored.copy(householdTags = encodeTagDefs(listOf(vip))))
        coEvery { repo.removeBusinessTag("household", "VIP") } returns Result.success(0)
        val gate = CompletableDeferred<Unit>()
        gatedWrites(gate)
        val vm = loadedViewModel()
        val snapshot = vm.uiState.value.businessSettings
        vm.updateBusinessSettings(snapshot.copy(venmoHandle = "@new-venmo"))
        vm.removeBusinessTag(TagScope.HOUSEHOLD, "VIP")
        gate.complete(Unit)
        advanceUntilIdle()
        val ui = vm.uiState.value
        assertEquals("@new-venmo", ui.businessSettings.venmoHandle)
        assertTrue(tagVocabFor(ui.businessSettings, TagScope.HOUSEHOLD).isEmpty())
    }
}

/** The Service Management screen's slice of the same document. */
@OptIn(ExperimentalCoroutinesApi::class)
class ServiceManagementSettingsSaveTest {

    private val testDispatcher = UnconfinedTestDispatcher()
    private lateinit var serviceRepo: ServiceRepository
    private lateinit var auntieRepo: AuntieRepository

    private val stored = BusinessSettings(
        calendarSyncId = "old@group.calendar.google.com",
        travelBufferMinutes = 30,
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        serviceRepo = mockk()
        auntieRepo = mockk()
        coEvery { serviceRepo.getBaseServices(any()) } returns Result.success(emptyList())
        coEvery { serviceRepo.getSupplementalServices(any()) } returns Result.success(emptyList())
        coEvery { serviceRepo.getSurcharges(any()) } returns Result.success(emptyList())
        coEvery { serviceRepo.getDiscounts(any()) } returns Result.success(emptyList())
        coEvery { serviceRepo.getPromoCodes(any()) } returns Result.success(emptyList())
        coEvery { auntieRepo.getBusinessSettings() } returns Result.success(stored)
        coEvery { auntieRepo.updateBusinessSettingsFields(any(), any()) } returns Result.success(Unit)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    @Test
    fun `a calendar id set on the web after the load is not reverted by an unrelated save`() =
        runTest(testDispatcher) {
            val changes = slot<Map<String, Any?>>()
            coEvery { auntieRepo.updateBusinessSettingsFields(capture(changes), any()) } returns
                Result.success(Unit)
            val vm = ServiceManagementViewModel(
                serviceRepository = serviceRepo,
                auntieRepository = auntieRepo,
            )
            advanceUntilIdle()

            vm.updateBusinessSettings(vm.state.value.businessSettings.copy(travelBufferMinutes = 45))
            advanceUntilIdle()

            assertEquals(mapOf<String, Any?>("travelBufferMinutes" to 45), changes.captured)
        }
}

/** The Scheduling screen's three writes into the same document. */
@OptIn(ExperimentalCoroutinesApi::class)
class SchedulingSettingsSaveTest {

    private val testDispatcher = UnconfinedTestDispatcher()

    private lateinit var bookingRepo: BookingRepository
    private lateinit var serviceRepo: ServiceRepository
    private lateinit var auntieRepo: AuntieRepository
    private lateinit var kinCareRepo: KinCareRepository

    private val stored = BusinessSettings(
        venmoHandle = "@old-venmo",
        calendarSyncId = "old@group.calendar.google.com",
        defaultBookingMode = "SPECIFIC_TIME",
        travelBufferMinutes = 30,
    )

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
        bookingRepo = mockk()
        serviceRepo = mockk()
        auntieRepo = mockk()
        kinCareRepo = mockk()

        coEvery { serviceRepo.getBaseServices() } returns Result.success(emptyList())
        coEvery { serviceRepo.getSupplementalServices() } returns Result.success(emptyList())
        coEvery { auntieRepo.getKinfolk() } returns Result.success(emptyList())
        coEvery { auntieRepo.isTestAdminActive() } returns false
        coEvery { auntieRepo.getBusinessSettings() } returns Result.success(stored)
        coEvery { auntieRepo.getCalendarSyncRun() } returns Result.success(null)
        coEvery { auntieRepo.updateBusinessSettingsFields(any(), any()) } returns Result.success(Unit)
        coEvery { auntieRepo.logActivity(any()) } returns Result.success(Unit)
        coEvery { bookingRepo.getBookings(any(), any(), any(), any()) } returns Result.success(emptyList())
        coEvery { bookingRepo.getTimeSlots(any(), any(), any()) } returns Result.success(emptyList())
        every { bookingRepo.bookingTimeSlotsStream() } returns flowOf(Result.success(emptyList()))
        every { bookingRepo.incomingKinCareRequestsStream() } returns flowOf(Result.success(emptyList()))
        coEvery { bookingRepo.getGoogleCalendarConnection() } returns
            Result.success(GoogleCalendarConnectionState(GoogleCalendarConnection(), "", ""))
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun captureChanges(): CapturingSlot<Map<String, Any?>> {
        val changes = slot<Map<String, Any?>>()
        coEvery { auntieRepo.updateBusinessSettingsFields(capture(changes), any()) } returns
            Result.success(Unit)
        return changes
    }

    private fun buildViewModel(): EnhancedSchedulingViewModel = EnhancedSchedulingViewModel(
        bookingRepository = bookingRepo,
        serviceRepository = serviceRepo,
        auntieRepository = auntieRepo,
        kinCareRepository = kinCareRepo,
    )

    /**
     * The calendar id is the field a web operator is MOST likely to be editing at
     * the same time - it is the one setting the React admin's Calendar section
     * exists to hold - and switching the phone's calendar view used to rewrite it.
     */
    @Test
    fun `changing the booking mode does not revert a calendar id set on the web`() =
        runTest(testDispatcher) {
            val vm = buildViewModel()
            advanceUntilIdle()
            val changes = captureChanges()

            vm.changeBookingMode(com.tribetails.auntieos.data.model.BookingMode.TIME_BLOCK)
            advanceUntilIdle()

            // #1863: the one mode goes out with its switch in step (allowTimeBlockBooking
            // was already on), and nothing beside it: the calendar id stays put.
            assertEquals(
                mapOf<String, Any?>("defaultBookingMode" to "TIME_BLOCK", "allowSpecificTimeBooking" to false),
                changes.captured,
            )
        }

    @Test
    fun `saving the calendar id does not revert a payment handle set on the web`() =
        runTest(testDispatcher) {
            val vm = buildViewModel()
            advanceUntilIdle()
            val changes = captureChanges()

            vm.saveCalendarSyncId("new@group.calendar.google.com")
            advanceUntilIdle()

            assertEquals(
                mapOf<String, Any?>("calendarSyncId" to "new@group.calendar.google.com"),
                changes.captured,
            )
            assertTrue(vm.state.value.calendarSyncIdSaved)
        }

    /**
     * Re-saving the id the document already holds sends nothing, and must not
     * log an audit entry either. "Set Google Calendar sync id" against a save
     * that wrote no bytes is the same lie a moved `updatedAt` tells, one
     * collection over.
     */
    @Test
    fun `re-saving the calendar id the doc already holds writes nothing and audits nothing`() =
        runTest(testDispatcher) {
            val vm = buildViewModel()
            advanceUntilIdle()

            vm.saveCalendarSyncId("  old@group.calendar.google.com  ")
            advanceUntilIdle()

            coVerify(exactly = 0) { auntieRepo.updateBusinessSettingsFields(any(), any()) }
            coVerify(exactly = 0) { auntieRepo.logActivity(any()) }
            assertTrue("nothing to save is the same outcome as saved", vm.state.value.calendarSyncIdSaved)
        }

    // ── ISSUE #519: the calendar opens on the view the operator chose ──────────
    //
    // `defaultCalendarView` was decoded and defaulted by all three admin models,
    // editable on none of them, and read by none of them either. Without the seed
    // the screen always opened on `EnhancedSchedulingUiState`'s own default, WEEK,
    // which does not even agree with the MONTH every model states.
    //
    // DAY, not WEEK, is the value asserted below for exactly that reason: WEEK is
    // what the unfixed screen shows anyway, so a WEEK case would pass against the
    // defect it is supposed to catch.
    @Test
    fun `the scheduling calendar opens on the stored defaultCalendarView`() =
        runTest(testDispatcher) {
            coEvery { auntieRepo.getBusinessSettings() } returns
                Result.success(stored.copy(defaultCalendarView = "DAY"))
            val vm = buildViewModel()
            advanceUntilIdle()
            assertEquals(
                com.tribetails.auntieos.ui.admin.scheduling.CalendarViewMode.DAY,
                vm.state.value.viewMode,
            )
        }
    @Test
    fun `an unreadable stored view falls back to MONTH rather than throwing`() =
        runTest(testDispatcher) {
            coEvery { auntieRepo.getBusinessSettings() } returns
                Result.success(stored.copy(defaultCalendarView = "GANTT"))
            val vm = buildViewModel()
            advanceUntilIdle()
            assertEquals(
                com.tribetails.auntieos.ui.admin.scheduling.CalendarViewMode.MONTH,
                vm.state.value.viewMode,
            )
        }
    @Test
    fun `the in-place settings updater writes only what its lambda changed`() =
        runTest(testDispatcher) {
            val vm = buildViewModel()
            advanceUntilIdle()
            val changes = captureChanges()

            vm.updateBusinessSettings { it.copy(travelBufferMinutes = 45) }
            advanceUntilIdle()

            assertEquals(mapOf<String, Any?>("travelBufferMinutes" to 45), changes.captured)
        }

    /** #1214: a rejected in-place update must not leave the edit on screen as saved. */
    @Test
    fun `a failed in-place settings update puts the edited field back`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()
        coEvery { auntieRepo.updateBusinessSettingsFields(any(), any()) } returns
            Result.failure(RuntimeException("permission denied"))
        vm.updateBusinessSettings { it.copy(travelBufferMinutes = 45) }
        advanceUntilIdle()
        assertEquals(30, vm.state.value.businessSettings.travelBufferMinutes)
        assertNotNull(vm.state.value.errorMessage)
    }
    /** #1214: and a failed booking-mode save returns the picker to the stored mode. */
    @Test
    fun `a failed booking mode save returns to the stored mode`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()
        val before = vm.state.value.bookingMode
        coEvery { auntieRepo.updateBusinessSettingsFields(any(), any()) } returns
            Result.failure(RuntimeException("offline"))
        vm.changeBookingMode(com.tribetails.auntieos.data.model.BookingMode.TIME_BLOCK)
        advanceUntilIdle()
        assertEquals(before, vm.state.value.bookingMode)
        assertEquals(stored.defaultBookingMode, vm.state.value.businessSettings.defaultBookingMode)
        assertNotNull(vm.state.value.errorMessage)
    }
    /**
     * This screen falls back to `BusinessSettings()` when the settings read fails,
     * so before the fix a save after a failed load wrote a near-DEFAULT document
     * over the real one: business name blanked, handles blanked, calendar id
     * blanked. With no baseline there is nothing to diff against, so refuse.
     */
    @Test
    fun `a save after a failed settings load writes nothing`() = runTest(testDispatcher) {
        coEvery { auntieRepo.getBusinessSettings() } returns Result.failure(RuntimeException("offline"))
        val vm = buildViewModel()
        advanceUntilIdle()

        vm.updateBusinessSettings { it.copy(travelBufferMinutes = 45) }
        vm.changeBookingMode(com.tribetails.auntieos.data.model.BookingMode.TIME_BLOCK)
        vm.saveCalendarSyncId("new@group.calendar.google.com")
        advanceUntilIdle()

        coVerify(exactly = 0) { auntieRepo.updateBusinessSettingsFields(any(), any()) }
        assertNotNull("a refused save must say so", vm.state.value.errorMessage)
    }

    /** The vocabularies live on this doc too, and no scheduling write may touch them. */
    @Test
    fun `a scheduling save never names a tag vocabulary`() = runTest(testDispatcher) {
        val vocab = listOf(
            TagDef(name = "VIP", color = TagColor(token = "accent", css = "var(--color-accent)"), icon = "*"),
        )
        coEvery { auntieRepo.getBusinessSettings() } returns
            Result.success(stored.copy(householdTags = encodeTagDefs(vocab)))
        val vm = buildViewModel()
        advanceUntilIdle()
        val changes = captureChanges()

        vm.updateBusinessSettings { it.copy(travelBufferMinutes = 45) }
        advanceUntilIdle()

        assertFalse(
            "a scheduling save must not carry the tag vocabularies: ${changes.captured}",
            changes.captured.containsKey("householdTags") || changes.captured.containsKey("petTags"),
        )
    }

    /** A re-encoded EMPTY vocabulary must not be written over "never configured" either. */
    @Test
    fun `a scheduling save leaves an absent pet vocabulary absent`() = runTest(testDispatcher) {
        val vm = buildViewModel()
        advanceUntilIdle()
        val changes = captureChanges()

        vm.updateBusinessSettings { it.withPetTagDefs(it.petTagDefs()).copy(travelBufferMinutes = 45) }
        advanceUntilIdle()

        assertEquals(mapOf<String, Any?>("travelBufferMinutes" to 45), changes.captured)
    }
}
