package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.observability.runCatchingCancellable
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.booleanOrNull

/**
 * Desktop (JVM) Firestore actuals.
 *
 * Two layers:
 *  1. [JvmFirestoreFixtures] is the TEST seam: the Roborazzi/screenshot tests set the
 *     lists they need before rendering, and the read actuals return those verbatim. When
 *     a fixture is null (i.e. the real desktop app, not a test), the actual falls through
 *     to the REAL Firestore REST layer ([JvmFirestoreRest]) using the signed-in user's
 *     token. Writes go straight to REST.
 *  2. A few GPS/media paths (breadcrumb subcollections, byte uploads) are not part of the
 *     desktop admin browse/manage surface and remain honest fail-loud stubs rather than
 *     faked.
 */
object JvmFirestoreFixtures {
    var kinfolk: List<Kinfolk>? = null
    var allKin: List<Kin>? = null
    var kinByKinfolk: Map<String, List<Kin>> = emptyMap()
    /** #2538: household cards per kinfolkId, for the card-id link check. */
    var householdCards: Map<String, List<HouseholdCard>> = emptyMap()
    var sessions: List<KinCareSession>? = null
    var reports: List<KinCareReport>? = null
    /** #2050: the `kintale_templates` read. Null falls through to the real read. */
    var kinTaleTemplates: List<KinTaleTemplate>? = null
    /** #2050: the `kintale_templates` read as a live stream (a failed read, then a good one). Wins over [kinTaleTemplates]. */
    var kinTaleTemplatesFlow: Flow<FirestoreResult<List<KinTaleTemplate>>>? = null
    /** #2050: when set, a KinTale create is recorded here and answered without the network. */
    var createdKinTaleReports: MutableList<KinCareReport>? = null
    var invoices: List<Invoice>? = null
    var payments: List<Payment>? = null
    var bookingTimeSlots: List<BookingTimeSlot>? = null
    var notifications: List<NotificationEntry>? = null
    var generatedDrafts: List<GeneratedDraft>? = null
    var bookingRequests: List<KinCareSession>? = null
    var sessionsForKinfolk: List<KinCareSession>? = null
    var provideUserProfile: Boolean = false
    var userProfile: UserProfile? = null
    var voicemails: List<VoicemailLog>? = null
    var calls: List<CallLog>? = null
    var sms: List<SmsMessage>? = null
    var emails: List<EmailMessage>? = null
    var activity: List<ActivityLogEntry>? = null
    var trainingDocs: List<TrainingDocument>? = null
    var dynamicFields: List<DynamicField>? = null
    var businessSettings: BusinessSettings? = null
    /** #2123: the settings read refused with this message, as the rules refuse an Auntie. */
    var businessSettingsError: String? = null
    /** #1608: the raw `requireArrivalDepartureVerification` value; null reads as an absent key. */
    var arrivalRuleRaw: Boolean? = null
    var callableResponses: Map<String, String> = emptyMap()
    /** #867 review, #890: callables that answer with this Err message, so a test can show a screen a failed call. */
    var callableErrors: Map<String, String> = emptyMap()
    /** #1145: the `details.code` a [callableErrors] refusal carries, by callable name. */
    var callableErrorCodes: Map<String, String> = emptyMap()
    /** #1935: the `details` JSON a [callableErrors] refusal carries, by callable name. */
    var callableErrorDetails: Map<String, String> = emptyMap()
    /** #867 re-review: the admin's `broadcasts` rows, flat JSON with `_id`, for [platformBroadcastRowsForCurrentAdmin]. */
    var broadcastRows: List<JsonObject>? = null
    var incomingKinCares: List<KinCareVisit>? = null
    /** Keyed by "familyId/batchId/visitId"; answers platformGetKinCareAssignment in tests. */
    var kinCareAssignments: Map<String, KinCareAssignment> = emptyMap()

    /**
     * NOTE-53: capture the most-recent (name -> payloadJson) pair sent to
     * [platformInvokeCallable] so tests can assert on what was included in the
     * dispatch payload without needing a real network call. Null until the first
     * callable is invoked in the current test run. Reset by [clear].
     */
    var lastCallableName: String? = null
    var lastCallablePayloadJson: String? = null

    /** #907: every (name, payloadJson) sent this test, in order, for a screen that makes several calls. */
    val callablePayloads: MutableList<Pair<String, String>> = mutableListOf()

    /**
     * ISSUE #616: the last direct-REST write [JvmFirestoreRest] was ASKED to
     * perform, recorded before the auth token is fetched so it captures the
     * intent even when a test has no token and the call goes no further.
     *
     * This is what lets a test say "the desktop delete issues a DELETE, and does
     * not PATCH a `deleted` field" without a network. [lastCallableName] does the
     * same job for the callable path; this is its direct-write twin, for the
     * collections that are client-written by design (`kintale_templates` among
     * them, per its `allow write: if isAuntie()` rule).
     */
    var lastWrite: RestWrite? = null

    /**
     * #867 review: points [JvmFirestoreRest] at a test server with a token, so a
     * test can give a real write actual a slow server and see what the screen gets.
     * Null (the app, and every other test) leaves the live endpoint and sign-in alone.
     */
    @Volatile
    var restTransport: RestTestTransport? = null

    /** #2386: each session's newest breadcrumb (absent means none). Null falls through to the real read. */
    var lastBreadcrumbs: Map<String, Breadcrumb>? = null
    /** #2227: each visit's kinfolk-facing notes, keyed "kinfolkId/batchId/visitId". Null falls through to the real read. */
    var kinfolkFacingNotes: Map<String, List<BookingNote>>? = null

    /** True when ANY fixture is set, i.e. we are inside a screenshot test, not the live app. */
    val active: Boolean
        get() = kinfolk != null || allKin != null || sessions != null || reports != null ||
            invoices != null || payments != null || bookingTimeSlots != null || notifications != null || generatedDrafts != null ||
            bookingRequests != null || sessionsForKinfolk != null || provideUserProfile ||
            voicemails != null || calls != null || sms != null || emails != null ||
            activity != null || trainingDocs != null || dynamicFields != null ||
            businessSettings != null || callableResponses.isNotEmpty() || callableErrors.isNotEmpty() || kinByKinfolk.isNotEmpty() ||
            incomingKinCares != null || kinCareAssignments.isNotEmpty()

    /** Reset everything to null (call in test teardown to avoid cross-test bleed). */
    fun clear() {
        kinfolk = null; allKin = null; kinByKinfolk = emptyMap(); householdCards = emptyMap()
        sessions = null; reports = null; invoices = null; kinTaleTemplates = null
        kinTaleTemplatesFlow = null; createdKinTaleReports = null
        payments = null; bookingTimeSlots = null; notifications = null
        generatedDrafts = null; bookingRequests = null; sessionsForKinfolk = null
        provideUserProfile = false; userProfile = null
        voicemails = null; calls = null; sms = null; emails = null
        activity = null; trainingDocs = null; dynamicFields = null; businessSettings = null; businessSettingsError = null
        callableResponses = emptyMap(); callableErrors = emptyMap(); callableErrorCodes = emptyMap(); callableErrorDetails = emptyMap(); broadcastRows = null; incomingKinCares = null
        arrivalRuleRaw = null
        kinCareAssignments = emptyMap()
        lastCallableName = null; lastCallablePayloadJson = null; callablePayloads.clear()
        lastWrite = null
        restTransport = null
        lastBreadcrumbs = null
        kinfolkFacingNotes = null
        JvmFirestoreRest.clearTimestampPaths()
        // #1593: the settings baseline is the last read; a new test has read nothing.
        resetBusinessSettingsBaseline()
    }
}

/** Where [JvmFirestoreFixtures.restTransport] sends REST calls: a client, a documents base URL and a bearer token. */
class RestTestTransport(val http: io.ktor.client.HttpClient, val base: String, val token: String)

/** One direct-REST write, as [JvmFirestoreFixtures.lastWrite] records it. */
data class RestWrite(
    val op: String,
    val collection: String,
    val id: String,
    /**
     * Field names carried by a field-level PATCH (`patchFields`) or a MERGE
     * (`mergeDoc`, its updateMask), and since #829 the top-level body keys of a
     * POST (`addDoc`). Empty for a DELETE and a whole-document PATCH (`setDoc`),
     * which records only WHICH document was addressed.
     */
    val fields: Set<String> = emptySet(),
)

private val jsonOut = Json { encodeDefaults = true; ignoreUnknownKeys = true; isLenient = true }

private fun <T> fixtureFlow(fixture: List<T>): Flow<FirestoreResult<List<T>>> =
    flowOf(FirestoreResult.Data(fixture))

private fun <T> stubFlow(reason: String = "Desktop Firestore not yet implemented"): Flow<FirestoreResult<T>> =
    flowOf(FirestoreResult.Error(reason))

private fun <T> stubWriteResult(reason: String = "Not available on desktop"): WriteResult<T> = WriteResult.Err(reason)

/**
 * #867: a write whose REST call answers true/false. A refused write is
 * `Err(failure)`, and a failed REQUEST (a timeout, a dropped connection, a missing
 * precondition) is an `Err` with its message too, rather than a throw. A throw
 * here ended the screen's coroutine with its saving flag still set and nothing on
 * screen. Cancellation and [NetworkBlockedError] (an Error) still propagate.
 */
internal suspend fun transportWrite(failure: String, block: suspend () -> Boolean): WriteResult<Unit> =
    try {
        if (block()) WriteResult.Ok(Unit) else WriteResult.Err(failure)
    } catch (c: kotlin.coroutines.cancellation.CancellationException) {
        throw c
    } catch (c: CancellationException) {
        throw c
    } catch (e: Exception) {
        WriteResult.Err(e.transportMessage(failure))
    }

/**
 * #867 review: [transportWrite] for an actual that builds its own result. A thrown
 * failure becomes `Err`, with a timeout read as [AUNTIE_TIMEOUT_MESSAGE] instead of
 * Ktor's text. It catches `Exception` only, so cancellation and
 * [NetworkBlockedError] still propagate (the `runCatchingCancellable` these replaced caught
 * `Throwable` and turned a test network leak into a quiet Err).
 */
internal suspend fun <T> transportResult(failure: String, block: suspend () -> WriteResult<T>): WriteResult<T> =
    try {
        block()
    } catch (c: kotlin.coroutines.cancellation.CancellationException) {
        throw c
    } catch (c: CancellationException) {
        throw c
    } catch (e: Exception) {
        WriteResult.Err(e.transportMessage(failure))
    }

// ── reads: fixture (test) else live REST ────────────────────────────────────

internal actual fun platformKinfolkStream(): Flow<FirestoreResult<List<Kinfolk>>> =
    JvmFirestoreFixtures.kinfolk?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<Kinfolk>("kinfolk") }

// Stage 0I scoped streams. They honour the same fixtures so a test admin's scoped
// read uses seeded data, never live; in production they push the EQ predicate /
// doc-id GET to the server so rules don't permission-deny on an unconstrained list.
internal actual fun platformKinfolkByIdStream(kinfolkId: String): Flow<FirestoreResult<List<Kinfolk>>> =
    JvmFirestoreFixtures.kinfolk?.let { fixtureFlow(it.filter { k -> k._id == kinfolkId }) }
        ?: JvmFirestoreRest.pollingStream {
            JvmFirestoreRest.getDoc<Kinfolk>("kinfolk", kinfolkId)?.let { listOf(it) } ?: emptyList()
        }

internal actual fun platformInvoicesForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<Invoice>>> =
    JvmFirestoreFixtures.invoices?.let { fixtureFlow(it.filter { i -> i.kinfolkId == kinfolkId }) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.listWhereEq<Invoice>("invoices", "kinfolkId", kinfolkId) }

internal actual fun platformPaymentsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<Payment>>> =
    JvmFirestoreFixtures.payments?.let { fixtureFlow(it.filter { p -> p.kinfolkId == kinfolkId }) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.listWhereEq<Payment>("payments", "kinfolkId", kinfolkId) }

internal actual fun platformReportsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<KinCareReport>>> =
    JvmFirestoreFixtures.reports?.let { fixtureFlow(it.filter { r -> r.kinfolkId == kinfolkId }) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.listWhereEq<KinCareReport>("kin_care_reports", "kinfolkId", kinfolkId) }

internal actual fun platformKinStream(kinfolkId: String): Flow<FirestoreResult<List<Kin>>> =
    JvmFirestoreFixtures.kinByKinfolk[kinfolkId]?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream {
            JvmFirestoreRest.list<Kin>("kin") { it["kinfolkId"]?.jsonPrimitive?.content == kinfolkId }
        }

/** #2538: a top-level string field of a flattened doc, or "" (a map or list reads as ""). */
private fun JsonObject.textField(key: String): String =
    (this[key] as? JsonPrimitive)?.contentOrNull.orEmpty()

internal actual suspend fun platformHouseholdCards(kinfolkId: String): List<HouseholdCard> =
    JvmFirestoreFixtures.householdCards[kinfolkId]
        ?: JvmFirestoreRest.rawCollectionSuspend("families/$kinfolkId/kin").map { doc ->
            HouseholdCard(doc.textField("_id"), doc.textField("legacyKinId"), doc.textField("status"))
        }

// Raw docs from the server-side `kinfolkId ==` query, as admin web and Android
// read them: a record that fails to decode as a Kin still counts toward a crossing.
internal actual suspend fun platformHouseholdRecords(kinfolkId: String): List<HouseholdRecord> =
    JvmFirestoreFixtures.kinByKinfolk[kinfolkId]?.map { HouseholdRecord(it._id, it.familyKinPath, it.status) }
        ?: JvmFirestoreRest.runQueryWhereEq("kin", "kinfolkId", kinfolkId).map { doc ->
            HouseholdRecord(doc.textField("_id"), doc.textField("familyKinPath"), doc.textField("status"))
        }

internal actual fun platformAllKinStream(): Flow<FirestoreResult<List<Kin>>> =
    JvmFirestoreFixtures.allKin?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<Kin>("kin") }

internal actual fun platformSessionsStream(): Flow<FirestoreResult<List<KinCareSession>>> =
    JvmFirestoreFixtures.sessions?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<KinCareSession>("kin_care_sessions") }

internal actual fun platformSessionsBySourceBookingIdStream(sourceBookingId: String): Flow<FirestoreResult<List<KinCareSession>>> =
    JvmFirestoreRest.pollingStream {
        JvmFirestoreRest.list<KinCareSession>("kin_care_sessions") { it["sourceBookingId"]?.jsonPrimitive?.content == sourceBookingId }
    }

internal actual fun platformSessionsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<KinCareSession>>> =
    JvmFirestoreFixtures.sessionsForKinfolk?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream {
            JvmFirestoreRest.list<KinCareSession>("kin_care_sessions") { it["kinfolkId"]?.jsonPrimitive?.content == kinfolkId }
        }

internal actual fun platformGeneratedDraftsStream(): Flow<FirestoreResult<List<GeneratedDraft>>> =
    JvmFirestoreFixtures.generatedDrafts?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<GeneratedDraft>("generated_drafts") }

internal actual fun platformGeneratedDraftsForKinfolkStream(
    kinfolkId: String,
): Flow<FirestoreResult<List<GeneratedDraft>>> =
    // Defensive: desktop (jvm) is always a real admin, so the scoped branch never
    // runs here in practice; still push the EQ filter to the server (snake_case
    // `kinfolk_id`, matching generate.js + the rule) so it is correct if it ever does.
    JvmFirestoreFixtures.generatedDrafts?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream {
            JvmFirestoreRest.listWhereEq<GeneratedDraft>("generated_drafts", "kinfolk_id", kinfolkId)
        }

internal actual fun platformReportsStream(): Flow<FirestoreResult<List<KinCareReport>>> =
    JvmFirestoreFixtures.reports?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<KinCareReport>("kin_care_reports") }

internal actual fun platformVoicemailsStream(): Flow<FirestoreResult<List<VoicemailLog>>> =
    JvmFirestoreFixtures.voicemails?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<VoicemailLog>("voicemails") }

internal actual fun platformCallsStream(): Flow<FirestoreResult<List<CallLog>>> =
    JvmFirestoreFixtures.calls?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<CallLog>("calls_log") }

internal actual fun platformSmsStream(): Flow<FirestoreResult<List<SmsMessage>>> =
    JvmFirestoreFixtures.sms?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<SmsMessage>("sms_messages") }

internal actual fun platformEmailsStream(): Flow<FirestoreResult<List<EmailMessage>>> =
    JvmFirestoreFixtures.emails?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<EmailMessage>("emails") }

internal actual fun platformInvoicesStream(): Flow<FirestoreResult<List<Invoice>>> =
    JvmFirestoreFixtures.invoices?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<Invoice>("invoices") }

// #1567: a fixture run has no server to re-read, so it answers null and the
// screen says it cannot tell, which is the honest answer there too.
internal actual suspend fun platformInvoiceDocPlain(invoiceId: String): kotlinx.serialization.json.JsonObject? =
    if (JvmFirestoreFixtures.invoices != null) null else JvmFirestoreRest.getDocPlain("invoices", invoiceId)
// #1871: a fixture run reads its own fixture back, as the server would.
internal actual suspend fun platformInvoiceDoc(invoiceId: String): Invoice? =
    JvmFirestoreFixtures.invoices?.firstOrNull { it._id == invoiceId }
        ?: if (JvmFirestoreFixtures.invoices != null) null else JvmFirestoreRest.getDoc<Invoice>("invoices", invoiceId)
internal actual suspend fun platformVisitStepNoticeDoc(noticeId: String): kotlinx.serialization.json.JsonObject? =
    if (JvmFirestoreFixtures.sessions != null) null else JvmFirestoreRest.getDocPlain("visit_step_notices", noticeId)
internal actual fun platformActivityStream(): Flow<FirestoreResult<List<ActivityLogEntry>>> =
    JvmFirestoreFixtures.activity?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<ActivityLogEntry>("activity_log") }

internal actual fun platformNotificationsStream(): Flow<FirestoreResult<List<NotificationEntry>>> =
    JvmFirestoreFixtures.notifications?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream {
            ownNotifications(jvmFirebaseUid()) { uid ->
                JvmFirestoreRest.listWhereEq<NotificationEntry>("notifications", "recipientUid", uid)
            }
        }
/**
 * #1837: the signed-in staff member's own notifications, and nobody else's.
 *
 * The read used to list the whole `notifications` collection and filter it in
 * memory, and with no uid it kept every row. Two things were wrong with that.
 * The rules now deny an unfiltered list for every role, so the screen would
 * fail to load. And a missing uid must mean "nothing to show", never "show
 * everyone's". [listOwn] is the server-side `recipientUid == uid` query; it is
 * a parameter so the no-uid branch can be tested without a network.
 */
internal suspend fun ownNotifications(
    uid: String?,
    listOwn: suspend (String) -> List<NotificationEntry>,
): List<NotificationEntry> {
    val own = uid?.trim().orEmpty()
    if (own.isEmpty()) return emptyList()
    // The query already filters; this keeps a row that is not the caller's off
    // the screen even if a fixture or a future query change returns one.
    return listOwn(own).filter { it.recipientUid == own }
}

internal actual fun platformDossierStream(kinfolkId: String): Flow<FirestoreResult<Dossier?>> =
    JvmFirestoreRest.pollingScalar {
        JvmFirestoreRest.first<Dossier>("dossiers") { it["kinfolkId"]?.jsonPrimitive?.content == kinfolkId }
    }

internal actual fun platformKin411Stream(kinId: String): Flow<FirestoreResult<Kin411?>> =
    JvmFirestoreRest.pollingScalar {
        JvmFirestoreRest.first<Kin411>("the_411") { it["kinId"]?.jsonPrimitive?.content == kinId }
    }

internal actual fun platformPaymentsStream(): Flow<FirestoreResult<List<Payment>>> =
    JvmFirestoreFixtures.payments?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<Payment>("payments") }

internal actual fun platformBookingTimeSlotsStream(): Flow<FirestoreResult<List<BookingTimeSlot>>> =
    JvmFirestoreFixtures.bookingTimeSlots?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<BookingTimeSlot>("booking_time_slots") }

// Canonical settings doc: business_settings/business_settings (2026-06-05
// unification). Read the SPECIFIC doc id, not first() of the collection.
/**
 * ISSUE #519: the settings document exactly as this console last read it, and
 * the only thing a save is allowed to diff against.
 *
 * NULL UNTIL A READ LANDS, which is load-bearing rather than tidy: with no
 * baseline there is nothing to compare, and the save refuses (#1593) rather
 * than guessing that the shipped Kotlin defaults are what the server holds.
 *
 * It advances on every poll AND after every write this console makes, so a
 * second save does not re-send the first save's fields.
 */
@Volatile
private var lastLoadedBusinessSettings: BusinessSettings? = null

/** #1593: the settings save callable's name. */
internal const val SAVE_BUSINESS_SETTINGS_CALLABLE = "saveBusinessSettings"

/** #1593: what a save says before any settings read has landed. */
internal const val BUSINESS_SETTINGS_NOT_LOADED_MESSAGE = "Settings have not loaded yet. Reload and try again."

/** Test seam: forget the last settings read, so one test's baseline never leaks into the next. */
internal fun resetBusinessSettingsBaseline() {
    lastLoadedBusinessSettings = null
}

/**
 * #1155: the business's zone as a `java.time.ZoneId`, from the last
 * `business_settings` this console loaded (or the test fixture), else
 * America/Chicago, the server's own default (#1109). Never the machine's zone:
 * a zone-less date-time on this console's wire means the business's wall clock,
 * which is how the server reads it.
 */
internal fun businessZoneId(): java.time.ZoneId = java.time.ZoneId.of(
    com.tribetails.auntieos.web.screens.booking.NewBookingMath
        .businessTimeZone((JvmFirestoreFixtures.businessSettings ?: lastLoadedBusinessSettings)?.timeZone)
        .id,
)
internal actual fun platformBusinessSettingsStream(): Flow<FirestoreResult<BusinessSettings>> =
    // A test's fixture IS the last read, so a save from a rendered panel diffs
    // against it the way the live app diffs against the last poll.
    JvmFirestoreFixtures.businessSettingsError?.let { flowOf(FirestoreResult.Error(it)) }
        ?: JvmFirestoreFixtures.businessSettings?.let { lastLoadedBusinessSettings = it; flowOf(FirestoreResult.Data(it)) }
        ?: JvmFirestoreRest.pollingScalar {
            val loaded = JvmFirestoreRest.getDoc<BusinessSettings>("business_settings", BUSINESS_SETTINGS_DOC_ID)
                ?: BusinessSettings()
            lastLoadedBusinessSettings = loaded
            loaded
        }

// #1608: the raw switch, never the decoded model (whose default is `true`).
// Only an explicit boolean `true` turns the rule on, as in `arrivalVerification.ts`.
internal actual suspend fun platformArrivalRuleRequired(): WriteResult<Boolean> =
    if (JvmFirestoreFixtures.active || JvmFirestoreFixtures.arrivalRuleRaw != null) {
        WriteResult.Ok(JvmFirestoreFixtures.arrivalRuleRaw == true)
    } else {
        transportResult("settings read failed") {
            val raw = JvmFirestoreRest.getDocPlain("business_settings", BUSINESS_SETTINGS_DOC_ID)
                ?.get("requireArrivalDepartureVerification")
            WriteResult.Ok((raw as? JsonPrimitive)?.booleanOrNull == true)
        }
    }

internal actual fun platformBookingRequestsStream(): Flow<FirestoreResult<List<KinCareSession>>> =
    JvmFirestoreFixtures.bookingRequests?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream {
            JvmFirestoreRest.list<KinCareSession>("kin_care_sessions") { it["status"]?.jsonPrimitive?.content == "DRAFT" }
        }

internal actual fun platformTrainingDocsStream(): Flow<FirestoreResult<List<TrainingDocument>>> =
    JvmFirestoreFixtures.trainingDocs?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<TrainingDocument>("training_documents") }

internal actual fun platformUserProfileStream(uid: String): Flow<FirestoreResult<UserProfile?>> =
    if (JvmFirestoreFixtures.provideUserProfile) flowOf(FirestoreResult.Data(JvmFirestoreFixtures.userProfile))
    else JvmFirestoreRest.pollingScalar {
        JvmFirestoreRest.first<UserProfile>("users") { it["uid"]?.jsonPrimitive?.content == uid }
    }

internal actual fun platformVetClinicsStream(): Flow<FirestoreResult<List<VetClinic>>> =
    JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<VetClinic>("vet_clinics") }

internal actual fun platformDynamicFieldsStream(): Flow<FirestoreResult<List<DynamicField>>> =
    JvmFirestoreFixtures.dynamicFields?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<DynamicField>("dynamic_fields") }

internal actual fun platformMediaStream(entityId: String, entityType: String): Flow<FirestoreResult<List<MediaFile>>> =
    JvmFirestoreRest.pollingStream {
        JvmFirestoreRest.list<MediaFile>("media_files") { it["entityId"]?.jsonPrimitive?.content == entityId }
    }

internal actual fun platformMediaForSessionStream(sessionId: String): Flow<FirestoreResult<List<MediaFile>>> =
    JvmFirestoreRest.pollingStream {
        JvmFirestoreRest.list<MediaFile>("media_files") { it["entityId"]?.jsonPrimitive?.content == sessionId }
    }

// #13 Gallery: full-collection + per-kinfolk media streams + a taggedKinIds-only update.
internal actual fun platformAllMediaStream(): Flow<FirestoreResult<List<MediaFile>>> =
    JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<MediaFile>("media_files") }

internal actual fun platformMediaForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<MediaFile>>> =
    JvmFirestoreRest.pollingStream {
        JvmFirestoreRest.list<MediaFile>("media_files") { it["kinfolkId"]?.jsonPrimitive?.content == kinfolkId }
    }

internal actual suspend fun platformUpdateMediaTags(mediaId: String, taggedKinIds: List<String>): WriteResult<Unit> =
    transportWrite("tag update failed") { JvmFirestoreRest.patchFields("media_files", mediaId, mapOf("taggedKinIds" to JsonArray(taggedKinIds.map { JsonPrimitive(it) }))) }

// ── writes: live REST ───────────────────────────────────────────────────────

// #890: there is no direct kinfolk create here any more. FirestoreClient.createKinfolk
// goes through the createKinfolk callable, so the server can refuse a duplicate.
// #829: a MERGE write, not setDoc. setDoc replaced the whole document, which
// deleted every field the model does not send. The body is only the fields the
// caller changed (FirestoreClient.updateKinfolk diffs against its read), so the
// mask never names an untouched field or an Emergency Contact key. Every desktop
// kinfolk update (edit form, photo, tags) goes through here.
internal actual suspend fun platformUpdateKinfolkFields(kinfolkId: String, changes: List<KinfolkFieldChange>): WriteResult<Unit> =
    transportResult("update failed") {
        require(kinfolkId.isNotBlank()) { "updateKinfolk requires a kinfolk id" }
        require(changes.none { it.path.first() == "_id" || it.path.first() in KINFOLK_NEVER_WRITTEN_KEYS }) { "updateKinfolk: a reserved key reached the write" }
        if (changes.isNotEmpty()) JvmFirestoreRest.mergeFieldChanges("kinfolk", kinfolkId, changes)
        WriteResult.Ok(Unit)
    }
// #2161: no direct Kinfolk archive write. Archive / Restore go through the
// owner-only `setKinfolkArchived` callable (FirestoreClient.setKinfolkArchived).
internal actual suspend fun platformCreateKin(k: Kin): WriteResult<String> =
    transportResult("create failed") { WriteResult.Ok(JvmFirestoreRest.addDoc("kin", jsonOut.encodeToString(k))) }
// #895: a MERGE write, not setDoc. setDoc replaced the whole pet document, which
// deleted every field the model does not carry and put back the stale value of
// every field another client changed since the 8-second poll. The body is only the
// fields the caller changed (FirestoreClient.updateKin diffs against its read).
internal actual suspend fun platformUpdateKinFields(kinId: String, changes: List<FieldChange>): WriteResult<Unit> =
    transportResult("update failed") {
        require(kinId.isNotBlank()) { "updateKin requires a kin id" }
        require(changes.none { it.path.first() == "_id" }) { "updateKin: _id reached the write" }
        if (changes.isNotEmpty()) JvmFirestoreRest.mergeFieldChanges("kin", kinId, changes)
        WriteResult.Ok(Unit)
    }
// #994: a MERGE write, not setDoc, for kin_care_reports, kintale_templates,
// household_data and dynamic_fields. setDoc (a PATCH with no
// updateMask) replaced the whole document: fields the desktop model lacks were
// deleted and every field another client changed since load went back to its
// stale value. The body is only the fields the caller changed (FirestoreClient
// diffs against the record the screen loaded), and bodyFrom inside
// mergeFieldChanges keeps a field read as a Timestamp typed (#857). vet_clinics
// saves go through the updateVetClinic callable instead (rules refuse client
// writes there).
internal actual suspend fun platformUpdateFields(collection: String, id: String, changes: List<FieldChange>): WriteResult<Unit> =
    transportResult("update failed") {
        require(id.isNotBlank()) { "update of $collection requires a document id" }
        require(changes.none { it.path.first() == "_id" }) { "update of $collection: _id reached the write" }
        if (changes.isNotEmpty()) JvmFirestoreRest.mergeFieldChanges(collection, id, changes)
        WriteResult.Ok(Unit)
    }
internal actual suspend fun platformPatchKinCare(id: String, patch: Map<String, String>): WriteResult<Unit> =
    transportWrite("patch failed") { JvmFirestoreRest.patchFields("kin_care_sessions", id, patch.mapValues { JsonPrimitive(it.value) }) }

// ── voicemail reply state: `replyStatus`, and only `replyStatus` ────────────
//
// These three wrote `replied: true` and `read: true`, booleans on keys NOTHING
// reads. The state field is `replyStatus` — declared on this file's own
// `VoicemailLog`, mapped by this app's `InboxScreen.toEntry()`, written by the
// React admin (`api/inboxChannelsWrite.ts`) and by Android
// (`AuntieRepository.markVoicemailRead` / `markVoicemailReplied`), and seeded
// by `twilioInboundVoicemail`. So this client's Mark read was a write that
// changed nothing anyone could see, and its reply stamp lost the `replied`
// state entirely while still succeeding. Same three keys as the other two
// clients now, so a voicemail acted on anywhere reads the same everywhere.
//
// `repliedAt` is blank for read and for dismissed: neither is a reply, and a
// reply timestamp on either would make the field a lie.
internal actual suspend fun platformMarkVoicemailReplied(voicemailId: String, repliedAtIso: String, replyLogId: String): WriteResult<Unit> =
    transportWrite("update failed") { JvmFirestoreRest.patchFields("voicemails", voicemailId, mapOf("replyStatus" to JsonPrimitive("replied"), "repliedAt" to JsonPrimitive(repliedAtIso), "replyLogId" to JsonPrimitive(replyLogId))) }
internal actual suspend fun platformMarkVoicemailRead(voicemailId: String): WriteResult<Unit> =
    transportWrite("update failed") { JvmFirestoreRest.patchFields("voicemails", voicemailId, mapOf("replyStatus" to JsonPrimitive("read"), "repliedAt" to JsonPrimitive(""), "replyLogId" to JsonPrimitive(""))) }
internal actual suspend fun platformMarkVoicemailDismissed(voicemailId: String): WriteResult<Unit> =
    transportWrite("update failed") { JvmFirestoreRest.patchFields("voicemails", voicemailId, mapOf("replyStatus" to JsonPrimitive("dismissed"), "repliedAt" to JsonPrimitive(""), "replyLogId" to JsonPrimitive(""))) }

internal actual fun platformTemplatesStream(): Flow<FirestoreResult<List<KinTaleTemplate>>> =
    JvmFirestoreFixtures.kinTaleTemplatesFlow
        ?: JvmFirestoreFixtures.kinTaleTemplates?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream { JvmFirestoreRest.list<KinTaleTemplate>("kintale_templates") }
internal actual suspend fun platformCreateKinTaleReport(report: KinCareReport): WriteResult<String> =
    JvmFirestoreFixtures.createdKinTaleReports?.let { it.add(report); WriteResult.Ok("r-created-${it.size}") }
        ?: transportResult("create failed") { WriteResult.Ok(JvmFirestoreRest.addDoc("kin_care_reports", jsonOut.encodeToString(report))) }
internal actual suspend fun platformMarkKinTaleReportSent(reportId: String, sessionId: String, sentVia: String, deliveryReceiptId: String, sentAtIso: String): WriteResult<Unit> {
    // WARNING-15: one atomic Firestore :commit. The report side flips status to
    // "SENT" (uppercase to match the wasm bridge + the report screen's
    // status=="SENT" gate); the session side uses arrayUnion(reportId) +
    // increment(1) field-transforms so concurrent sends never clobber the
    // cumulative reportIds / sentReportCount (NOTE-52: the client no longer
    // computes these). Mirrors the wasm bridge's writeBatch exactly.
    return transportWrite("mark sent failed") {
        require(reportId.isNotBlank()) { "markKinTaleReportSent requires a non-blank reportId" }
        require(sessionId.isNotBlank()) { "markKinTaleReportSent requires a non-blank sessionId" }
        JvmFirestoreRest.markReportSentAtomic(
            reportId = reportId,
            sessionId = sessionId,
            sentVia = sentVia,
            deliveryReceiptId = deliveryReceiptId,
            sentAtIso = sentAtIso,
            updatedAtIso = com.tribetails.auntieos.web.util.nowIso(),
        )
    }
}
// Orphan-triage (M5): route through the `triageOrphanReport` callable, exactly
// like the wasm bridge. The server (functions/src/admin/triageOrphanReport.ts)
// writes the canonical lowercase triageStatus ('assigned'/'duplicate'/
// 'archived_bad_data'), the canonical field 'archiveReason' (NOT 'triageReason'),
// derives kinfolkName from the kinfolk/{id} doc, and emits a server-bound audit
// entry. The previous direct patchFields wrote UPPERCASE statuses + a wrong
// field name and bypassed the audit (WARNING-14).
internal actual suspend fun platformAssignKinfolkToOrphan(reportId: String, kinfolkId: String, kinfolkName: String): WriteResult<Unit> {
    val payload = buildJsonObject {
        put("action", JsonPrimitive("ASSIGN"))
        put("reportId", JsonPrimitive(reportId))
        put("kinfolkId", JsonPrimitive(kinfolkId))
        if (kinfolkName.isNotBlank()) put("suppliedName", JsonPrimitive(kinfolkName))
    }
    return when (val r = JvmFirestoreRest.callable("triageOrphanReport", jsonOut.encodeToString(JsonObject.serializer(), payload))) {
        is WriteResult.Ok  -> WriteResult.Ok(Unit)
        is WriteResult.Err -> r
    }
}
internal actual suspend fun platformMarkOrphanReportAsDuplicate(reportId: String, duplicateOfReportId: String): WriteResult<Unit> {
    val payload = buildJsonObject {
        put("action", JsonPrimitive("DUPLICATE"))
        put("reportId", JsonPrimitive(reportId))
        put("duplicateOfReportId", JsonPrimitive(duplicateOfReportId))
    }
    return when (val r = JvmFirestoreRest.callable("triageOrphanReport", jsonOut.encodeToString(JsonObject.serializer(), payload))) {
        is WriteResult.Ok  -> WriteResult.Ok(Unit)
        is WriteResult.Err -> r
    }
}
internal actual suspend fun platformArchiveOrphanReportAsBadData(reportId: String, reason: String): WriteResult<Unit> {
    val payload = buildJsonObject {
        put("action", JsonPrimitive("ARCHIVE"))
        put("reportId", JsonPrimitive(reportId))
        put("reason", JsonPrimitive(reason))
    }
    return when (val r = JvmFirestoreRest.callable("triageOrphanReport", jsonOut.encodeToString(JsonObject.serializer(), payload))) {
        is WriteResult.Ok  -> WriteResult.Ok(Unit)
        is WriteResult.Err -> r
    }
}
internal actual suspend fun platformApproveGeneratedDraft(draftId: String, editedCopy: String): WriteResult<Unit> =
    transportWrite("approve failed") { JvmFirestoreRest.patchFields("generated_drafts", draftId, mapOf("status" to JsonPrimitive("approved"), "generatedCopy" to JsonPrimitive(editedCopy))) }

// GPS / media byte pipelines: not part of the desktop admin surface, kept honest fail-loud.
internal actual suspend fun platformPickAndUploadKinTaleMedia(sessionId: String, remainingSlots: Int): WriteResult<List<MediaFile>> = stubWriteResult("Media upload is mobile-only")
// #577: both media deletes used to live here as
// patchFields("media_files", id, {"deleted": true}), a client UPDATE writing a
// soft-delete flag NOTHING in this repo reads, so the row and its tile both
// survived a "successful" delete. They are gone: FirestoreClient.deleteMedia now
// calls the `deleteMediaFile` callable (which also clears a profile photo still
// pointing at the file, and writes the audit entry), and firestore.rules denies
// client deletes on media_files outright.
internal actual suspend fun platformUploadMedia(entityId: String, entityType: String, bytes: ByteArray, mimeType: String): WriteResult<MediaFile> =
    JvmMediaUpload.upload(entityId, entityType, bytes, mimeType)
// Run-4 #4b: the multi-file picker is mobile-only on desktop, but the desktop
// console is the fallback for the web app, so the Gallery's Upload must work
// here. It picks ONE file through the Swing chooser (JvmMediaUpload), the same
// pipeline the single uploads use, instead of reporting "mobile-only" (#1588).
// An empty chooser result comes back as "No file selected", which the Gallery
// reads as a cancelled upload.
internal actual suspend fun platformPickAndUploadMedia(entityId: String, entityType: String, max: Int, kinfolkId: String): WriteResult<List<MediaFile>> =
    when (val r = JvmMediaUpload.upload(entityId, entityType, byteArrayOf(), "", kinfolkId)) {
        is WriteResult.Ok -> WriteResult.Ok(listOf(r.value))
        is WriteResult.Err -> r
    }
internal actual suspend fun platformCreateKinTaleTemplate(template: KinTaleTemplate): WriteResult<String> =
    transportResult("create failed") { WriteResult.Ok(JvmFirestoreRest.addDoc("kintale_templates", jsonOut.encodeToString(template))) }
// ISSUE #616. This was patchFields("kintale_templates", id, {"deleted": true}), a
// soft-delete flag NOTHING in this repo reads: not the React admin's
// `api/kinTaleTemplates.ts`, not `TemplateService.kt`, not Android's
// `TemplateRepository.kt`. So the press reported success, the row stayed, and the
// template kept showing up in every picker on every client. Same failure #577
// fixed for the two media deletes eleven lines above, missed on this one.
//
// A hard delete is the sanctioned shape here, not a shortcut around a callable:
// `kintale_templates` has no callable at all (`api/kinTaleTemplatesWrite.ts`
// spells that out), and `allow write: if isAuntie()` in firestore.rules covers
// delete. Android has always done exactly this (`AuntieRepository.kt`).
internal actual suspend fun platformDeleteKinTaleTemplate(templateId: String): WriteResult<Unit> =
    transportWrite("delete failed") { JvmFirestoreRest.deleteDoc("kintale_templates", templateId) }
// ISSUE #825. `addDoc` POSTs to the collection and lets Firestore mint the id,
// so the SAME payment submitted twice became two rows in `payments` -- two
// records of money that arrived once. With a key the write becomes a PATCH at
// `payments/{key}`, which is the id the `recordPayment` callable would have used
// for that key, so a second attempt overwrites the first attempt's row rather
// than adding to it.
//
// This is an upsert, not a create-once claim: the second write succeeds and
// replaces identical values. That is deliberate and it is enough here. The
// hazard #825 is about is two ROWS, and the operator whose first press reported
// an error this console cannot classify (see MoneyIdempotency.kt) needs the
// second press to land somewhere, not to be refused. "Refuse the replay and
// answer with what the first attempt did" lives in the server's transaction;
// this direct REST write has no server half to ask.
//
// The unkeyed branch is untouched. It is the path every caller took before #825
// and the one a caller with no key still takes.
internal actual suspend fun platformRecordPayment(payment: Payment, idempotencyKey: String?): WriteResult<String> =
    transportResult("record failed") {
        val json = jsonOut.encodeToString(payment)
        WriteResult.Ok(
            if (idempotencyKey.isNullOrBlank()) JvmFirestoreRest.addDoc("payments", json)
            else JvmFirestoreRest.setDoc("payments", idempotencyKey, json),
        )
    }
/**
 * #1593: every settings save goes through the `saveBusinessSettings` callable
 * (`mytribe/functions/src/admin/saveBusinessSettings.ts`). The rules deny
 * `business_settings/business_settings` to every client, so a direct REST write
 * from here would be refused.
 *
 * ONLY THE FIELDS THAT CHANGED since this console read the document go out
 * (ISSUE #519): a panel saving one toggle must not write every other field back
 * at whatever this console last polled. [businessSettingsSaveChanges] builds the
 * `changes` map, never naming a server-owned field; the callable stamps
 * `updatedAt`/`updatedBy` itself.
 *
 * NO BASELINE, NO SAVE. Before a read has landed there is nothing to diff
 * against, and writing the whole model would put the shipped Kotlin defaults
 * over the operator's document. It used to fall back to a whole-object merge;
 * now it says so and writes nothing.
 *
 * An empty diff makes no call and still answers Ok: "saved" and "nothing to
 * save" are the same outcome to an operator.
 *
 * The call goes through [platformInvokeCallable], the revocation-aware path, so
 * a refusal that means the session is over signs out here too. A refusal
 * (`invalid-argument`, `details.code = "settings_refused"`) comes back as the
 * Err carrying the server's sentence and that code. The baseline moves only on
 * Ok, so a refused save is re-sent whole on the next press.
 */
internal actual suspend fun platformSaveBusinessSettings(settings: BusinessSettings): WriteResult<Unit> {
    val baseline = lastLoadedBusinessSettings
        ?: return WriteResult.Err(BUSINESS_SETTINGS_NOT_LOADED_MESSAGE)
    val changes = businessSettingsSaveChanges(baseline, settings, jsonOut)
    if (changes.isEmpty()) return WriteResult.Ok(Unit)
    val payload = jsonOut.encodeToString(
        JsonObject.serializer(),
        buildJsonObject { put("changes", JsonObject(changes)) },
    )
    return when (val r = platformInvokeCallable(SAVE_BUSINESS_SETTINGS_CALLABLE, payload)) {
        is WriteResult.Ok -> {
            // The baseline moves to what the server now holds. Without this a
            // second save re-sends the first save's fields.
            lastLoadedBusinessSettings = settings
            WriteResult.Ok(Unit)
        }
        is WriteResult.Err -> r
    }
}
internal actual suspend fun platformCreateBookingRequest(booking: KinCareSession): WriteResult<String> =
    transportResult("create failed") { WriteResult.Ok(JvmFirestoreRest.addDoc("kin_care_sessions", jsonOut.encodeToString(booking))) }
/**
 * #897: a masked PATCH of `users/{uid}` carrying only the fields [edited] changes
 * relative to [loaded] (see [userProfileChangedFields]), plus an `updatedAt`
 * stamp. This replaced a whole-document PATCH with no updateMask, which deleted
 * every field the model lacks and, after a failed profile read, wrote blanks.
 *
 * `patchFields` builds the body through `bodyFrom(.., "users/$uid")`, so a field
 * this console read as a Timestamp goes back as one (#857); `updatedAt` included.
 * An empty diff writes nothing, stamp included, and still answers Ok.
 * On a document that does not exist yet the masked PATCH creates it.
 */
internal actual suspend fun platformUpdateUserProfile(uid: String, loaded: UserProfile?, edited: UserProfile): WriteResult<Unit> {
    if (uid.isBlank()) return WriteResult.Err("save failed: no user id")
    val changes = userProfileChangedFields(loaded, edited, jsonOut)
    if (changes.isEmpty()) return WriteResult.Ok(Unit)
    return transportWrite("save failed") {
        JvmFirestoreRest.patchFields(
            "users",
            uid,
            changes + mapOf("updatedAt" to JsonPrimitive(com.tribetails.auntieos.web.util.nowIso())),
        )
    }
}
// #998: vet_clinics create/archive route through FirestoreClient directly
// (submitVetClinic / archiveVetClinic via platformInvokeCallable); rules refuse
// a direct addDoc/deleteDoc here the same way they refuse the whole-doc PATCH
// updateVetClinic replaced in #994.
internal actual suspend fun platformLogActivity(entry: ActivityLogEntry): WriteResult<String> =
    // #1820: only the fields the callable takes, never the whole read model (which carries a role).
    JvmFirestoreRest.callable("logActivity", logActivityBody(entry)).let { if (it is WriteResult.Ok) WriteResult.Ok("ok") else WriteResult.Err((it as WriteResult.Err).message) }

internal actual suspend fun platformGetHouseholdData(kinfolkId: String): WriteResult<HouseholdData?> =
    transportResult("read failed") { WriteResult.Ok(JvmFirestoreRest.first<HouseholdData>("household_data") { it["kinfolkId"]?.jsonPrimitive?.content == kinfolkId }) }
internal actual suspend fun platformCreateDynamicField(field: DynamicField): WriteResult<String> =
    transportResult("create failed") { WriteResult.Ok(JvmFirestoreRest.addDoc("dynamic_fields", jsonOut.encodeToString(field))) }
internal actual suspend fun platformArchiveDynamicField(id: String): WriteResult<Unit> =
    transportWrite("archive failed") { JvmFirestoreRest.patchFields("dynamic_fields", id, mapOf("status" to JsonPrimitive("archived"))) }

// GPS breadcrumb subcollections: not part of the desktop admin surface.
internal actual fun platformBreadcrumbsStream(sessionId: String): Flow<FirestoreResult<List<Breadcrumb>>> = stubFlow("GPS breadcrumbs are captured on mobile")
/**
 * #2386: the newest ping, for the Arrived card's GPS line. A screen test that set
 * no fixture keeps the old answer (the stub) rather than reaching the network;
 * the app polls one document per [JvmFirestoreRest.pollingStream] tick.
 */
internal actual fun platformLastBreadcrumbStream(sessionId: String): Flow<FirestoreResult<List<Breadcrumb>>> {
    JvmFirestoreFixtures.lastBreadcrumbs?.let { return fixtureFlow(listOfNotNull(it[sessionId])) }
    if (JvmFirestoreFixtures.active && JvmFirestoreFixtures.restTransport == null) return stubFlow("GPS breadcrumbs are captured on mobile")
    return JvmFirestoreRest.pollingStream {
        listOfNotNull(
            JvmFirestoreRest.latestNumeric("kin_care_sessions/$sessionId", "breadcrumbs", "timestamp")?.let(::breadcrumbFromPlain),
        )
    }
}
/**
 * PURE. One breadcrumb document, flattened by the REST codec, as the console's
 * [Breadcrumb]. Both trackers (Android, admin web) write `latitude` /
 * `longitude` and `timestamp` as epoch millis; the older shape wrote `lat` /
 * `lng` and an ISO string. The clock is kept as whole millis in text, which
 * `parseBreadcrumbMillis` reads (#615): a double such as `1.7949459E12` would not
 * be.
 */
internal fun breadcrumbFromPlain(doc: JsonObject): Breadcrumb {
    fun num(key: String): Double? = (doc[key] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toDoubleOrNull()
    val raw = doc["timestamp"] as? JsonPrimitive
    val clock = when {
        raw == null -> ""
        raw.isString -> raw.content
        else -> raw.content.toDoubleOrNull()?.takeIf { it.isFinite() }?.toLong()?.toString() ?: ""
    }
    return Breadcrumb(
        _id = (doc["_id"] as? JsonPrimitive)?.content.orEmpty(),
        timestamp = clock,
        lat = num("lat") ?: num("latitude") ?: 0.0,
        lng = num("lng") ?: num("longitude") ?: 0.0,
    )
}
internal actual suspend fun platformAddBreadcrumb(sessionId: String, crumb: Breadcrumb): WriteResult<String> = stubWriteResult("GPS is mobile-only")
internal actual suspend fun platformGetBreadcrumbs(sessionId: String): WriteResult<List<Breadcrumb>> = WriteResult.Ok(emptyList())
internal actual suspend fun platformSaveSessionGpsSummary(sessionId: String, summary: GpsSummary): WriteResult<Unit> = stubWriteResult("GPS is mobile-only")
/**
 * #2227: a visit's kinfolk-facing notes, polled over REST: the shared thread at
 * `families/{k}/bookings/{batchId}/kinCares/{visitId}/notes` (where
 * `addBookingNote` writes the household's rows and the office's) plus the notes
 * the office wrote on Accept or Decline, which live on the visit document. The
 * same list admin web's Bookings sheet draws. [bookingId] is the batch id here,
 * as the expect declaration says for a non-blank [visitId].
 *
 * It used to be a stub that answered an error, so the console's list never
 * loaded. Internal notes are not read here: the visit's one internal list comes
 * from `listVisitInternalNotes` (#1580). A failed visit-document read only
 * leaves the two answer notes out; a failed thread read is an error, which the
 * sheet shows with Try again. The HTTP client's request timeout bounds a read
 * that never answers.
 */
internal actual fun platformBookingNotesStream(kinfolkId: String, bookingId: String, internal: Boolean, visitId: String): Flow<FirestoreResult<List<BookingNote>>> {
    if (internal) return stubFlow("Internal notes are read with listVisitInternalNotes")
    if (kinfolkId.isBlank() || bookingId.isBlank() || visitId.isBlank()) {
        return stubFlow("This visit is not part of a booking request")
    }
    JvmFirestoreFixtures.kinfolkFacingNotes?.let { fx -> return fixtureFlow(fx["$kinfolkId/$bookingId/$visitId"].orEmpty()) }
    if (JvmFirestoreFixtures.active && JvmFirestoreFixtures.restTransport == null) return stubFlow("Notes are read from Firestore")
    val visits = "families/$kinfolkId/bookings/$bookingId/kinCares"
    return JvmFirestoreRest.pollingStream {
        val thread = JvmFirestoreRest.rawCollectionSuspend("$visits/$visitId/notes")
        val visit = runCatchingCancellable { JvmFirestoreRest.getDocPlain(visits, visitId) }.getOrNull()
        kinfolkFacingNotesFromPlain(thread, visit)
    }
}
/**
 * PURE. #2227: the thread rows and the visit document, flattened by the REST
 * codec, as one oldest-first list. A row's `createdAt` arrives as ISO text (the
 * codec's reading of a Timestamp); one with no readable time sorts to the top.
 */
internal fun kinfolkFacingNotesFromPlain(thread: List<JsonObject>, visit: JsonObject?): List<BookingNote> {
    fun text(doc: JsonObject, key: String): String = (doc[key] as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()
    fun millis(doc: JsonObject, key: String): Long? {
        val raw = doc[key] as? JsonPrimitive ?: return null
        if (!raw.isString) return raw.content.toDoubleOrNull()?.takeIf { it.isFinite() }?.toLong()
        return runCatchingCancellable { java.time.OffsetDateTime.parse(raw.content).toInstant().toEpochMilli() }.getOrNull()
    }
    val rows = thread.map { d ->
        BookingNote(
            _id = text(d, "_id"),
            authorUid = text(d, "authorUid"),
            authorRole = text(d, "authorRole"),
            body = text(d, "body"),
            createdAtMs = millis(d, "createdAt"),
        )
    }
    val answers = if (visit == null) emptyList() else listOfNotNull(
        text(visit, "requestAcceptNote").trim().takeIf { it.isNotEmpty() }?.let {
            BookingNote(_id = "request-accepted", authorUid = text(visit, "requestAcceptedBy"), authorRole = "admin", body = it, createdAtMs = millis(visit, "requestAcceptedAt"))
        },
        text(visit, "requestDeclineNote").trim().takeIf { it.isNotEmpty() }?.let {
            BookingNote(_id = "request-declined", authorUid = text(visit, "requestDeclinedBy"), authorRole = "admin", body = it, createdAtMs = millis(visit, "requestDeclinedAt"))
        },
    )
    return (answers + rows).sortedBy { it.createdAtMs ?: 0L }
}
/**
 * #2030: a note the operator writes on the desktop console goes through the same
 * callables web and Android use, so it lands where the household reads it
 * (`addBookingNote` writes `.../kinCares/{visitId}/notes`, which the portal's
 * `getBookingNotes` returns). It used to be refused here, so a kinfolk-facing
 * note typed on desktop never reached anyone. [bookingId] is the visit's legacy
 * id, which the server resolves to the visit within [kinfolkId].
 */
/** What the operator reads when a save answered but its answer would not read; never a raw exception. */
private const val NOTE_ANSWER_UNREADABLE = "The note may not have saved. Reload the visit to check."
internal actual suspend fun platformAddBookingNote(kinfolkId: String, bookingId: String, body: String, internal: Boolean, visitId: String): WriteResult<String> {
    val payload = buildJsonObject {
        put("kinfolkId", JsonPrimitive(kinfolkId))
        put("bookingId", JsonPrimitive(visitId.ifBlank { bookingId }))
        put("body", JsonPrimitive(body.trim()))
    }
    val name = if (internal) "addInternalBookingNote" else "addBookingNote"
    return when (val r = platformInvokeCallable(name, Json.encodeToString(JsonObject.serializer(), payload))) {
        is WriteResult.Err -> WriteResult.Err(r.message)
        is WriteResult.Ok -> runCatchingCancellable {
            val id = Json.parseToJsonElement(r.value).jsonObject["noteId"]?.jsonPrimitive?.contentOrNull
            if (id.isNullOrBlank()) WriteResult.Err(NOTE_ANSWER_UNREADABLE) else WriteResult.Ok(id)
        }.getOrElse { WriteResult.Err(NOTE_ANSWER_UNREADABLE) }
    }
}
// 16.5: desktop incoming-requests queue. Honours a test fixture, else a real
// collectionGroup(kinCares) where status=='requested' poll via REST (with _path
// surfaced so KinCareVisit.pathParts can recover families/{fid}/bookings/{batchId}).
internal actual fun platformIncomingKinCaresStream(): Flow<FirestoreResult<List<KinCareVisit>>> =
    JvmFirestoreFixtures.incomingKinCares?.let { fixtureFlow(it) }
        ?: JvmFirestoreRest.pollingStream {
            JvmFirestoreRest.listCollectionGroupWhereEq<KinCareVisit>("kinCares", "status", KinCareStatus.REQUESTED)
        }
internal actual suspend fun platformPatchKinCareDoc(familyId: String, batchId: String, visitId: String, patch: Map<String, String>): WriteResult<Unit> = stubWriteResult("Not wired on desktop")
// One-shot kinCare assignment read. Honours a test fixture keyed by
// "familyId/batchId/visitId", else a real REST doc GET; Ok(null) when the visit
// doc is absent so the UI renders "Unassigned" rather than an error banner.
internal actual suspend fun platformGetKinCareAssignment(familyId: String, batchId: String, visitId: String): WriteResult<KinCareAssignment?> {
    JvmFirestoreFixtures.kinCareAssignments["$familyId/$batchId/$visitId"]?.let { return WriteResult.Ok(it) }
    return transportResult("read failed") {
        val doc = JvmFirestoreRest.getDocPlain("families/$familyId/bookings/$batchId/kinCares", visitId)
        WriteResult.Ok(doc?.let {
            KinCareAssignment(
                assignedAuntieUid = it["assignedAuntieUid"]?.jsonPrimitive?.contentOrNull,
                auntieDisplayName = it["auntieDisplayName"]?.jsonPrimitive?.contentOrNull,
            )
        })
    }
}

// KinTale comment thread. Desktop has no live Firestore listener, so it polls the
// getKinTaleComments callable (which requires kinfolkId, per admin rules) and parses
// the {comments:[...]} result. This is REAL, not stubbed: comments must work on desktop.
// Errors propagate through pollingStream's runCatchingCancellable -> FirestoreResult.Error (fail-loud).
internal actual fun platformKinTaleCommentsStream(
    taleId: String,
    kinfolkId: String,
): Flow<FirestoreResult<List<KinTaleComment>>> {
    require(taleId.isNotBlank() && kinfolkId.isNotBlank()) {
        "kinTaleCommentsStream requires non-blank taleId and kinfolkId"
    }
    return JvmFirestoreRest.pollingStream {
        val payload = buildJsonObject {
            put("taleId", JsonPrimitive(taleId))
            put("kinfolkId", JsonPrimitive(kinfolkId))
        }
        val payloadJson = jsonOut.encodeToString(JsonObject.serializer(), payload)
        when (val r = JvmFirestoreRest.callable("getKinTaleComments", payloadJson)) {
            is WriteResult.Ok -> parseCommentsResult(r.value)
            is WriteResult.Err -> throw IllegalStateException(r.message)
        }
    }
}

/** Parse a getKinTaleComments callable `result` string ({comments:[...]}) into models, ordered by createdAtMs. */
internal fun parseCommentsResult(resultJson: String): List<KinTaleComment> {
    val obj = jsonOut.parseToJsonElement(resultJson).jsonObject
    val arr = obj["comments"]?.jsonArray ?: return emptyList()
    return arr.map { el ->
        val o = el.jsonObject
        KinTaleComment(
            _id = o["id"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            authorDisplayName = o["authorDisplayName"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
            authorRole = o["authorRole"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            authorUid = o["authorUid"]?.jsonPrimitive?.contentOrNull,
            guestName = o["guestName"]?.jsonPrimitive?.contentOrNull,
            body = o["body"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            parentCommentId = o["parentCommentId"]?.jsonPrimitive?.contentOrNull,
            createdAtMs = o["createdAtMs"]?.jsonPrimitive?.contentOrNull?.toLongOrNull(),
        )
    }.sortedBy { it.createdAtMs ?: 0L }
}

internal actual suspend fun platformAddKinTaleComment(
    taleId: String,
    kinfolkId: String,
    body: String,
    parentCommentId: String?,
    trainsVoices: List<String>?,
): WriteResult<String> {
    require(taleId.isNotBlank() && kinfolkId.isNotBlank()) {
        "addKinTaleComment requires non-blank taleId and kinfolkId"
    }
    require(body.isNotBlank()) { "addKinTaleComment body cannot be blank" }
    val payload = buildJsonObject {
        put("kinfolkId", JsonPrimitive(kinfolkId))
        put("taleId", JsonPrimitive(taleId))
        put("body", JsonPrimitive(body))
        if (!parentCommentId.isNullOrBlank()) put("parentCommentId", JsonPrimitive(parentCommentId))
        if (trainsVoices != null) put("trainsVoices", JsonArray(trainsVoices.map { JsonPrimitive(it) }))
    }
    val payloadJson = jsonOut.encodeToString(JsonObject.serializer(), payload)
    return when (val r = platformInvokeCallable("addKinTaleComment", payloadJson)) {
        is WriteResult.Ok -> {
            val commentId = runCatchingCancellable {
                jsonOut.parseToJsonElement(r.value).jsonObject["commentId"]?.jsonPrimitive?.contentOrNull.orEmpty()
            }.getOrElse { "" }
            WriteResult.Ok(commentId)
        }
        is WriteResult.Err -> r
    }
}

/**
 * Issue #573: every desktop callable goes through here, so this is where the app
 * notices that the backend has ended this session.
 *
 * The decorator wraps the RAW invoke below rather than being folded into it, for
 * two reasons. The reaction needs state that outlives one call (the burst guard,
 * and the re-arm that keeps it from becoming a once-per-process latch), so it
 * has to be one object shared by every call site. And keeping the raw function
 * separate is what lets `commonTest` drive the same class with its own delegate
 * and its own sign-out, instead of asserting against real REST.
 */
private val revocationAwareCallables = RevocationAwareCallables(::rawInvokeCallable)

private suspend fun rawInvokeCallable(name: String, payloadJson: String): WriteResult<String> {
    // NOTE-53: capture for test assertions (no-op cost in prod since object fields
    // are cheap writes; the live path (else branch) still hits real REST).
    JvmFirestoreFixtures.lastCallableName = name
    JvmFirestoreFixtures.lastCallablePayloadJson = payloadJson
    JvmFirestoreFixtures.callablePayloads += name to payloadJson
    JvmFirestoreFixtures.callableErrors[name]?.let {
        return WriteResult.Err(it, JvmFirestoreFixtures.callableErrorCodes[name], JvmFirestoreFixtures.callableErrorDetails[name])
    }
    return JvmFirestoreFixtures.callableResponses[name]?.let { WriteResult.Ok(it) }
        ?: JvmFirestoreRest.callable(name, payloadJson)
}

// #867 re-review: the admin's own broadcast rows, through the guarded REST client.
// No sign-in means no request, the same as every other desktop read.
internal actual suspend fun platformBroadcastRowsForCurrentAdmin(): WriteResult<List<JsonObject>> {
    JvmFirestoreFixtures.broadcastRows?.let { return WriteResult.Ok(it) }
    val uid = jvmFirebaseUid() ?: return WriteResult.Ok(emptyList())
    return transportResult("read failed") { WriteResult.Ok(JvmFirestoreRest.runQueryWhereEq("broadcasts", "actorUid", uid)) }
}

internal actual suspend fun platformInvokeCallable(name: String, payloadJson: String): WriteResult<String> =
    revocationAwareCallables.invoke(name, payloadJson)

