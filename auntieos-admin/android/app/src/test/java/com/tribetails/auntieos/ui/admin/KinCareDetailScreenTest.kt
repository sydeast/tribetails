package com.tribetails.auntieos.ui.admin

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.firebase.firestore.FirebaseFirestoreException
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.data.model.GpsSummary
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.BookingNotesRepository
import com.tribetails.auntieos.data.contracts.ListVisitInternalNotesResult
import com.tribetails.auntieos.data.contracts.ListVisitInternalNotesResultNote
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performScrollToNode
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.repository.StaffMember
import com.tribetails.auntieos.data.repository.StaffingRecordIds
import com.tribetails.auntieos.ui.admin.scheduling.assignUnavailableReason
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.verify
import org.junit.Assert.assertEquals
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #446: this screen used to resolve its visit by reading every
 * `kin_care_sessions` doc and scanning for the matching id. These tests pin
 * the by-id fetch (`KinCareRepository.getKinCareSession`, never
 * `getKinCareSessions`) and the three states it must produce, mirroring
 * `useDocById` on web (PR #432, `lib/firestore.ts`): opening, not available
 * (covers both a missing doc and one denied by Firestore rules - the sandbox
 * "not yours to see" case), and a genuine read error with Retry.
 *
 * Every entry point (`KinCareSessionsScreen.onOpenDetail` from both the
 * AuntieTime tab and Admin Data, and the `booking` notification deep link via
 * `sessionIdForVisit`) lands here with nothing but a flat session id, so one
 * successful-load test through the same `kinCareId` contract those callers
 * use covers all three - see `Navigation.kt`.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w1080dp-h4000dp-xhdpi")
class KinCareDetailScreenTest {

    @get:Rule
    val rule = createComposeRule()

    @Before fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())
    @After fun tearDown() = Dispatchers.resetMain()
    /** #1580: what `listVisitInternalNotes` answers in [mount]; a test sets it first. */
    private var internalNotes = ListVisitInternalNotesResult(notes = emptyList(), canMarkAdminOnly = false, hasBookingRecord = true)
    /** #2227: what each subscription to the Kinfolk-facing thread answers, in order; the last one repeats. */
    private var kinfolkNoteAnswers: List<Result<List<BookingNotesRepository.BookingNote>>> = listOf(Result.success(emptyList()))
    private var kinfolkNoteSubscriptions = 0
    private lateinit var notesRepoRef: BookingNotesRepository
    /** #2227: the roster that names staff writers. */
    private var staff: List<StaffMember> = emptyList()
    /** #2555: the role [mount] reports; the screen's `currentUid` is the owner. */
    private var signedInAsAuntie = false
    /**
     * #2555: what `ensureVisitStaffingRecord` answers. A server refusal by
     * default, so a test about something else keeps its visit without a record.
     */
    private var staffingRecordAnswer: Result<StaffingRecordIds> =
        Result.failure(IllegalStateException(STAFFING_REFUSED))

    private fun mount(
        kinCareRepo: KinCareRepository,
        repo: AuntieRepository = mockk(relaxed = true),
        settings: BusinessSettings = BusinessSettings(timeZone = "America/Chicago"),
    ) {
        // Explicit, not relaxed-default: `Result<T>` is a value class and the
        // relaxed default is not a return value these call sites can safely
        // unwrap. Harmless to set even on the not-found/error tests, which
        // never reach these calls (guarded by `s != null` in the screen).
        coEvery { repo.getKinfolk() } returns Result.success(emptyList())
        coEvery { repo.getKinByIds(any()) } returns Result.success(emptyMap())
        coEvery { repo.getKinByCardIds(any(), any()) } returns Result.success(emptyMap())
        coEvery { repo.get411ByKinIds(any()) } returns Result.success(emptyMap())
        coEvery { repo.getBusinessSettings() } returns Result.success(settings)
        // #2555: opening a visit with no booking record asks the role, then (for
        // the owner) the server for the record. Both answer `Result`, so the
        // relaxed default would throw ClassCastException in the screen's effect.
        coEvery { repo.isCurrentUserAuntie() } returns Result.success(signedInAsAuntie)
        coEvery { kinCareRepo.ensureVisitStaffingRecord(any()) } returns staffingRecordAnswer
        // #2265: the KinTales read is the equality-only one. Left unmocked on
        // purpose when a test sets its own answer first.
        if (!stubbedVisitTales) coEvery { kinCareRepo.getReportsForVisit(any()) } returns Result.success(emptyList())
        coEvery { kinCareRepo.listStaff() } returns Result.success(staff)
        coEvery { kinCareRepo.getKinCareAssignment(any(), any(), any()) } returns Result.success(com.tribetails.auntieos.data.model.KinCareAssignment())
        // #760's route panel reads the breadcrumb subcollection, so this joins
        // the list above for the reason stated above rather than as
        // boilerplate: left to the relaxed default, `onSuccess` on the returned
        // value throws ClassCastException the moment a session actually
        // resolves, which is every test below that renders a visit.
        coEvery { kinCareRepo.getBreadcrumbs(any()) } returns Result.success(emptyList())
        // #2351: the visit's Kin picker asks the roster; with the flag off it draws nothing.
        coEvery { kinCareRepo.getHouseholdKinRoster(any()) } returns
            Result.success(com.tribetails.auntieos.domain.HouseholdKinRoster(emptyList(), chooseKin = false))
        val notesRepo = mockk<BookingNotesRepository>(relaxed = true)
        notesRepoRef = notesRepo
        every { notesRepo.streamVisitKinfolkNotes(any(), any(), any()) } answers {
            val answer = kinfolkNoteAnswers[minOf(kinfolkNoteSubscriptions, kinfolkNoteAnswers.lastIndex)]
            kinfolkNoteSubscriptions += 1
            flowOf(answer)
        }
        // #1580: the internal list is read through the callable, by session.
        coEvery { notesRepo.listVisitInternalNotes(any()) } returns Result.success(internalNotes)
        rule.setContent {
            AuntieOSTheme {
                KinCareDetailScreen(
                    kinCareId = "vis_ses1",
                    onBack = {},
                    // No household coordinate, so no purple house marker. The
                    // production default answers null under Robolectric anyway
                    // (it catches the uninitialised FirebaseApp), but saying so
                    // here keeps this screen's specs off Firebase by contract
                    // rather than by a caught exception.
                    householdLocation = { null },
                    repo = repo,
                    kinCareRepo = kinCareRepo,
                    notesRepo = notesRepo,
                    currentUid = { "u-owner" },
                )
            }
        }
        rule.waitForIdle()
    }
    private var stubbedVisitTales = false
    /** Brings a row of the lazy list into view before it is asserted on. */
    private fun scrollTo(text: String) {
        rule.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText(text))
    }
    private val envelopeVisit = KinCareSession(
        id = "vis_ses1",
        kinfolkId = "fam1",
        kinfolkName = "The Wrens",
        serviceType = "Dog walk",
        kinCareBatchId = "batch1",
        kinCareVisitId = "visit1",
    )
    // --- #2265: the visit's KinTales -------------------------------------------------
    @Test
    fun `#2265 the KinTales panel reads by visit without an index and lists the sent ones only`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(envelopeVisit)
        stubbedVisitTales = true
        coEvery { kinCareRepo.getReportsForVisit("vis_ses1") } returns Result.success(
            listOf(
                KinCareReport(id = "r1", sessionId = "vis_ses1", status = "SENT", bodyCopy = "Biscuit had a grand walk", sentAt = "2026-08-19T15:00:00Z"),
                KinCareReport(id = "r2", sessionId = "vis_ses1", status = "DRAFT", bodyCopy = "Half-written draft"),
            ),
        )
        coEvery { kinCareRepo.getReportsForSession(any()) } throws AssertionError("needs an index that does not exist")
        mount(kinCareRepo)
        scrollTo("Biscuit had a grand walk")
        rule.onNodeWithText("Biscuit had a grand walk").assertIsDisplayed()
        rule.onAllNodesWithText("Half-written draft").assertCountEquals(0)
        // #1828: the sent time reads as a date with the month as a word, never the stored ISO text.
        rule.onAllNodesWithText("2026-08-19T15:00:00Z").assertCountEquals(0)
        rule.onNodeWithText("Aug 19", substring = true).assertIsDisplayed()
        coVerify(exactly = 0) { kinCareRepo.getReportsForSession(any()) }
    }
    @Test
    fun `#2265 a visit with no sent KinTale says none were sent`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(envelopeVisit)
        mount(kinCareRepo)
        scrollTo("No KinTales sent yet during this KinCare.")
        rule.onNodeWithText("No KinTales sent yet during this KinCare.").assertIsDisplayed()
    }
    @Test
    fun `#2265 a failed KinTales read says so with Try again, and Try again reads again`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(envelopeVisit)
        stubbedVisitTales = true
        var reads = 0
        coEvery { kinCareRepo.getReportsForVisit("vis_ses1") } answers {
            reads += 1
            if (reads == 1) Result.failure(RuntimeException("FAILED_PRECONDITION: The query requires an index"))
            else Result.success(listOf(KinCareReport(id = "r1", status = "SENT", bodyCopy = "Second read landed")))
        }
        mount(kinCareRepo)
        scrollTo(VISIT_TALES_FAILED)
        rule.onNodeWithText(VISIT_TALES_FAILED).assertIsDisplayed()
        rule.onAllNodesWithText("No KinTales sent yet during this KinCare.").assertCountEquals(0)
        // Plain words, never the raw Firestore message.
        rule.onAllNodesWithText("FAILED_PRECONDITION: The query requires an index", substring = true).assertCountEquals(0)
        rule.onAllNodesWithText("Try again").assertCountEquals(1)
        rule.onNodeWithText("Try again").performClick()
        rule.waitForIdle()
        scrollTo("Second read landed")
        rule.onNodeWithText("Second read landed").assertIsDisplayed()
        rule.onAllNodesWithText(VISIT_TALES_FAILED).assertCountEquals(0)
    }
    // --- #2227: the visit's Kinfolk-facing notes -------------------------------------
    @Test
    fun `#2227 the Kinfolk-facing panel lists the household's and the office's notes, by writer`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(envelopeVisit)
        staff = listOf(StaffMember(uid = "u-owner", displayName = "Syd", email = null))
        kinfolkNoteAnswers = listOf(
            Result.success(
                listOf(
                    BookingNotesRepository.BookingNote(id = "n1", authorRole = "kinfolk", body = "Side gate code changed", createdAtMs = 1_000L),
                    BookingNotesRepository.BookingNote(id = "request-accepted", authorUid = "u-owner", authorRole = "admin", body = "See you Tuesday", createdAtMs = 2_000L),
                ),
            ),
        )
        mount(kinCareRepo)
        scrollTo("Side gate code changed")
        rule.onNodeWithText("Side gate code changed").assertIsDisplayed()
        rule.onNodeWithText("See you Tuesday").assertIsDisplayed()
        // #2024: each byline also carries the note's time, so the writer is matched within it.
        rule.onAllNodesWithText("Kinfolk · ", substring = true).onFirst().assertIsDisplayed()
        rule.onNodeWithText("Syd · ", substring = true).assertIsDisplayed()
        rule.onAllNodesWithText("No Kinfolk-facing notes yet.").assertCountEquals(0)
        verify { notesRepoRef.streamVisitKinfolkNotes("fam1", "batch1", "visit1") }
    }
    @Test
    fun `#2227 a failed notes read says so with Try again, and Try again listens again`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(envelopeVisit)
        kinfolkNoteAnswers = listOf(
            Result.failure(RuntimeException("PERMISSION_DENIED")),
            Result.success(listOf(BookingNotesRepository.BookingNote(id = "n1", authorRole = "kinfolk", body = "Back again"))),
        )
        mount(kinCareRepo)
        scrollTo(KINFOLK_NOTES_FAILED)
        rule.onNodeWithText(KINFOLK_NOTES_FAILED).assertIsDisplayed()
        rule.onAllNodesWithText("No Kinfolk-facing notes yet.").assertCountEquals(0)
        rule.onAllNodesWithText("PERMISSION_DENIED", substring = true).assertCountEquals(0)
        rule.onNodeWithText("Try again").performClick()
        rule.waitForIdle()
        scrollTo("Back again")
        rule.onNodeWithText("Back again").assertIsDisplayed()
        rule.onAllNodesWithText(KINFOLK_NOTES_FAILED).assertCountEquals(0)
        assertEquals(2, kinfolkNoteSubscriptions)
    }
    @Test
    fun `#2227 a visit with no booking request says it has no notes to show, and reads nothing`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(
            envelopeVisit.copy(kinCareBatchId = null, kinCareVisitId = null),
        )
        mount(kinCareRepo)
        scrollTo(KINFOLK_NOTES_NO_RECORD)
        rule.onNodeWithText(KINFOLK_NOTES_NO_RECORD).assertIsDisplayed()
        rule.onAllNodesWithText("No Kinfolk-facing notes yet.").assertCountEquals(0)
        assertEquals(0, kinfolkNoteSubscriptions)
    }

    /**
     * The AuntieTime tab, the Admin Data > Kin Care Sessions list, and the
     * `booking` notification deep link all pass the same flat session id
     * into this screen; this proves that contract resolves to a real visit
     * via the by-id fetch, not the collection scan it replaces.
     */
    @Test
    fun `#1744 the title and Service row name the KinCare, never the stored key`() {
        val session = KinCareSession(
            id = "vis_ses1",
            kinfolkId = "fam1",
            kinfolkName = "The Wrens",
            serviceType = "visit_45",
            startTime = "2026-08-19T14:00:00",
            endTime = "2026-08-19T14:45:00",
        )
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(session)
        // "Long walk" runs 45 minutes, so a stored `visit_45` reads as "Long walk".
        mount(
            kinCareRepo,
            settings = BusinessSettings(
                timeZone = "America/Chicago",
                serviceRates = mapOf("Long walk" to "45"),
                serviceDurations = mapOf("Long walk" to "45"),
            ),
        )
        rule.onAllNodesWithText("Long walk").onFirst().assertIsDisplayed()
        rule.onAllNodesWithText("visit_45").assertCountEquals(0)
    }
    @Test
    fun `an entry point's session id fetches by id and renders the visit`() {
        val session = KinCareSession(
            id = "vis_ses1",
            kinfolkId = "fam1",
            kinfolkName = "The Wrens",
            serviceType = "Dog walk",
            startTime = "2026-08-19T14:00:00",
            endTime = "2026-08-19T14:30:00",
        )
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(session)
        coEvery { kinCareRepo.getKinCareSessions() } throws AssertionError(
            "must fetch by id, not scan the whole collection"
        )

        mount(kinCareRepo)

        // #755: the hero names the visit by its Kin and service (no Kin on
        // this record, so the service alone), and puts the window and the
        // household on the line under it, the mock's "Wed May 27 · 9:00 to
        // 9:30a · the Wrens". The household is also the top bar's title and
        // the trail's last step, hence "first".
        rule.onAllNodesWithText("Dog walk").onFirst().assertIsDisplayed()
        rule.onNodeWithText("Aug 19, 2026 14:00 - 14:30 · The Wrens").assertIsDisplayed()
        rule.onAllNodesWithText("The Wrens").onFirst().assertIsDisplayed()
        // The status pill hangs off the hero, and the lifecycle stepper draws
        // every node whatever the record holds.
        rule.onNodeWithText("SCHEDULED").assertIsDisplayed()
        rule.onNodeWithText("Visit lifecycle").assertIsDisplayed()
        rule.onNodeWithText("Completed").assertIsDisplayed()
        rule.onNodeWithText("Kinfolk-facing note").assertIsDisplayed()
        rule.onNodeWithText("Internal notes").assertIsDisplayed()
    }
    /**
     * #1580: the one internal list, as the server hands it over. Operator ruling
     * 2026-11-05: two kinds, shared and admin-only; the writer marks each note.
     */
    @Test
    fun `the internal panel lists the visit's one list, admin-only notes marked, and offers the owner the mark`() {
        val session = KinCareSession(id = "vis_ses1", kinfolkId = "fam1", kinfolkName = "The Wrens", serviceType = "Dog walk")
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(session)
        internalNotes = ListVisitInternalNotesResult(
            notes = listOf(
                ListVisitInternalNotesResultNote("session:vis_ses1", "Gate sticks", "unknown", null, null, "shared", "visitRecord"),
                ListVisitInternalNotesResultNote("a1", "Rate goes up in January", "admin", "Syd", 1_000.0, "adminOnly", "thread"),
            ),
            canMarkAdminOnly = true,
            hasBookingRecord = true,
        )
        mount(kinCareRepo)
        rule.onNodeWithText("Gate sticks").assertIsDisplayed()
        rule.onNodeWithText("Rate goes up in January").assertIsDisplayed()
        rule.onNodeWithText("Admin only (Aunties will not see it)").assertIsDisplayed()
    }
    @Test
    fun `an Auntie is not offered the admin-only mark`() {
        val session = KinCareSession(id = "vis_ses1", kinfolkId = "fam1", kinfolkName = "The Wrens", serviceType = "Dog walk")
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(session)
        internalNotes = ListVisitInternalNotesResult(notes = emptyList(), canMarkAdminOnly = false, hasBookingRecord = true)
        mount(kinCareRepo)
        rule.onNodeWithText("No internal notes yet.").assertIsDisplayed()
        rule.onAllNodesWithText("Admin only (Aunties will not see it)").assertCountEquals(0)
    }

    @Test
    fun `a session id with no document shows the not-available copy, not an empty screen`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(null)

        mount(kinCareRepo)

        rule.onNodeWithText(
            "This KinCare isn't available to open. A visit gets its own record " +
                "only once the request is approved, so a request still waiting on " +
                "you has none yet. Otherwise it may have been cancelled or removed.",
        ).assertIsDisplayed()
    }

    /**
     * A sandbox test admin opening a session outside their scope gets
     * PERMISSION_DENIED straight from the Firestore rule, not a missing doc.
     * `useDocById` folds that into the same "not available" answer rather
     * than a rules error, so this screen must too - a distinct scary error
     * here would turn the deep link into an existence oracle.
     */
    @Test
    fun `a session this caller may not see shows the same not-available copy, not an error`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        val denied = mockk<FirebaseFirestoreException>()
        every { denied.code } returns FirebaseFirestoreException.Code.PERMISSION_DENIED
        every { denied.message } returns "PERMISSION_DENIED"
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.failure(denied)

        mount(kinCareRepo)

        rule.onNodeWithText(
            "This KinCare isn't available to open. A visit gets its own record " +
                "only once the request is approved, so a request still waiting on " +
                "you has none yet. Otherwise it may have been cancelled or removed.",
        ).assertIsDisplayed()
    }

    @Test
    fun `a genuine read failure gets its own error message and a Retry, and retry re-fetches`() {
        val session = KinCareSession(id = "vis_ses1", kinfolkId = "fam1", kinfolkName = "The Devlins")
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        var attempt = 0
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } answers {
            attempt += 1
            if (attempt == 1) Result.failure(RuntimeException("Network unreachable"))
            else Result.success(session)
        }

        mount(kinCareRepo)

        rule.onNodeWithText("Network unreachable").assertIsDisplayed()
        rule.onNodeWithText("Retry").assertIsDisplayed()
        rule.onNodeWithText(
            "This KinCare isn't available to open. A visit gets its own record " +
                "only once the request is approved, so a request still waiting on " +
                "you has none yet. Otherwise it may have been cancelled or removed.",
        ).assertDoesNotExist()

        rule.onNodeWithText("Retry").performClick()
        rule.waitForIdle()

        rule.onAllNodesWithText("The Devlins").onFirst().assertIsDisplayed()
        rule.onNodeWithText("Network unreachable").assertDoesNotExist()
    }

    /**
     * #754: the Location section used to be OMITTED once the visit was
     * neither active nor carried a `visitRouteId`, so a finished visit that
     * was simply never clocked in with GPS on told the office nothing at all.
     */
    @Test
    fun `a finished visit with no route and no GPS summary names itself never tracked`() {
        val session = KinCareSession(
            id = "vis_ses1",
            kinfolkId = "fam1",
            kinfolkName = "The Osei family",
            status = "COMPLETED",
            arrivedAt = "",
            departedAt = "",
            visitRouteId = "",
            gpsSummary = null,
        )
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(session)

        mount(kinCareRepo)

        rule.onNodeWithText(
            "No GPS breadcrumbs were recorded for this KinCare because it was never tracked.",
        ).assertIsDisplayed()
    }

    /**
     * #754: a `gpsSummary` can exist (distance/duration saved on DEPARTED)
     * with no `visitRouteId` ever set, which is a different true fact from
     * never tracked and must say so rather than reusing that sentence.
     */
    @Test
    fun `a finished visit with a GPS summary but no route to view names itself summary-only`() {
        val session = KinCareSession(
            id = "vis_ses1",
            kinfolkId = "fam1",
            kinfolkName = "The Osei family",
            status = "COMPLETED",
            arrivedAt = "2026-08-19T14:00:00",
            departedAt = "2026-08-19T14:30:00",
            visitRouteId = "",
            gpsSummary = GpsSummary(distanceMeters = 400.0, durationSeconds = 300L),
        )
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(session)

        mount(kinCareRepo)

        rule.onNodeWithText(
            "A GPS summary was saved for this KinCare, but it has no route to view.",
        ).assertIsDisplayed()
    }

    /**
     * #754 regression guard: a session that has not been clocked into yet also
     * has no `arrivedAt`, no `visitRouteId`, and no `gpsSummary` - the same
     * shape as a truly never-tracked finished visit. Without the SCHEDULED /
     * ON_MY_WAY carve-out, "never tracked" would render on a booking that
     * simply has not happened yet.
     */
    @Test
    fun `a scheduled visit says tracking has not started, not never tracked`() {
        val session = KinCareSession(
            id = "vis_ses1",
            kinfolkId = "fam1",
            kinfolkName = "The Osei family",
            status = "SCHEDULED",
            arrivedAt = "",
            departedAt = "",
            visitRouteId = "",
            gpsSummary = null,
        )
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(session)

        mount(kinCareRepo)

        rule.onNodeWithText(
            "Tracking starts once an Auntie clocks in for this KinCare.",
        ).assertIsDisplayed()
    }

    // --- #2555: an older visit gets its booking record on first open ------------------
    private val olderVisit = envelopeVisit.copy(kinCareBatchId = null, kinCareVisitId = null)

    @Test
    fun `#2555 the owner opening an older visit gets its staffing record, and Staffing opens on it`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(olderVisit)
        staffingRecordAnswer = Result.success(StaffingRecordIds("fam1", "ses_vis_ses1", "ses_vis_ses1"))
        mount(kinCareRepo)
        coVerify(exactly = 1) { kinCareRepo.ensureVisitStaffingRecord("vis_ses1") }
        // The Assigned Auntie panel reads the new record, not the "cannot assign" line.
        coVerify { kinCareRepo.getKinCareAssignment("fam1", "ses_vis_ses1", "ses_vis_ses1") }
        rule.onAllNodesWithText(assignUnavailableReason()).assertCountEquals(0)
    }

    @Test
    fun `#2555 a refused staffing record says why in plain words`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(olderVisit)
        mount(kinCareRepo)
        scrollTo(STAFFING_REFUSED)
        rule.onNodeWithText(STAFFING_REFUSED).assertIsDisplayed()
        coVerify(exactly = 0) { kinCareRepo.getKinCareAssignment(any(), any(), any()) }
    }

    @Test
    fun `#2555 an Auntie opening an older visit never asks for its staffing record`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(olderVisit)
        signedInAsAuntie = true
        mount(kinCareRepo)
        coVerify(exactly = 0) { kinCareRepo.ensureVisitStaffingRecord(any()) }
        scrollTo(assignUnavailableReason())
        rule.onNodeWithText(assignUnavailableReason()).assertIsDisplayed()
    }

    @Test
    fun `#2555 a visit that already has its record is never sent to the server`() {
        val kinCareRepo = mockk<KinCareRepository>(relaxed = true)
        coEvery { kinCareRepo.getKinCareSession("vis_ses1") } returns Result.success(envelopeVisit)
        mount(kinCareRepo)
        coVerify(exactly = 0) { kinCareRepo.ensureVisitStaffingRecord(any()) }
    }

    private companion object {
        const val STAFFING_REFUSED = "This visit is not approved yet, so it has no staffing record."
    }
}
