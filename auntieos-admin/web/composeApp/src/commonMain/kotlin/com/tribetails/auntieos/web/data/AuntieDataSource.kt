package com.tribetails.auntieos.web.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf

interface AuntieDataSource {
    fun invoicesStream(): Flow<FirestoreResult<List<Invoice>>>
    fun kinfolkStream(): Flow<FirestoreResult<List<Kinfolk>>>
    /**
     * All kin (pets) across households, used to join real name/species onto a
     * report's per-kin checklist (spec 11 item 4.1) so headings read
     * "Biscuit · Dog · Labrador" instead of a raw kinId. Default emits an empty
     * set so existing test fakes keep working: callers fall back to the raw id,
     * never invent a name.
     */
    fun allKinStream(): Flow<FirestoreResult<List<Kin>>> =
        flowOf(FirestoreResult.Data(emptyList()))

    /**
     * Shared vet-clinic catalog (vet_clinics) for the Settings "Vet clinics"
     * manager (spec 29 item 8). Defaults emit empty / fail-loud so existing test
     * fakes keep compiling; the real settings data source overrides these.
     * `firestore.rules` refuses every client write to `vet_clinics`; create
     * goes through `submitVetClinic` and retire/restore through
     * `archiveVetClinic` (#998). There is no delete callable and none planned.
     */
    fun vetClinicsStream(): Flow<FirestoreResult<List<VetClinic>>> =
        flowOf(FirestoreResult.Data(emptyList()))
    suspend fun createVetClinic(clinic: VetClinic): WriteResult<String> =
        WriteResult.Err("createVetClinic not supported by this data source")
    /** #994: writes only the fields [edited] changed relative to [loaded], the clinic the caller read. */
    suspend fun updateVetClinic(loaded: VetClinic, edited: VetClinic): WriteResult<Unit> =
        WriteResult.Err("updateVetClinic not supported by this data source")
    /** #998: `archived = true` retires (or rejects a pending submission); `false` restores. */
    suspend fun archiveVetClinic(id: String, archived: Boolean): WriteResult<Unit> =
        WriteResult.Err("archiveVetClinic not supported by this data source")

    /**
     * Server-bound "Set as profile photo" for a media gallery cell. Defaults to a
     * fail-loud Err so existing test fakes keep compiling; the FirestoreClient
     * media data source overrides this to call the setMediaProfilePhoto callable.
     */
    suspend fun setMediaProfilePhoto(mediaFileId: String, entityType: String, entityId: String): WriteResult<Unit> =
        WriteResult.Err("setMediaProfilePhoto not supported by this data source")

    fun sessionsStream(): Flow<FirestoreResult<List<KinCareSession>>>

    /**
     * #2367: one household's `kin_care_sessions`, the per-household read Bookings
     * looks a whole booking up in once its request has left the queue. Default
     * filters [sessionsStream] so existing test fakes keep working; the
     * FirestoreClient-backed sources override it with the household read.
     */
    fun sessionsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<KinCareSession>>> =
        kotlinx.coroutines.flow.flow {
            sessionsStream().collect { res ->
                when (res) {
                    is FirestoreResult.Data -> emit(FirestoreResult.Data(res.value.filter { it.kinfolkId == kinfolkId }))
                    is FirestoreResult.Error -> emit(FirestoreResult.Error(res.message))
                    FirestoreResult.Loading -> emit(FirestoreResult.Loading)
                }
            }
        }

    /**
     * Live single session for [sessionId] (carries the persisted [GpsSummary]).
     * Default derives off [sessionsStream] so existing test fakes that only
     * provide a sessions list keep working; the production data source can
     * override for a narrower query.
     */
    fun sessionForIdStream(sessionId: String): Flow<FirestoreResult<KinCareSession?>> =
        kotlinx.coroutines.flow.flow {
            sessionsStream().collect { res ->
                when (res) {
                    is FirestoreResult.Data -> emit(FirestoreResult.Data(res.value.firstOrNull { it._id == sessionId }))
                    is FirestoreResult.Error -> emit(FirestoreResult.Error(res.message))
                    FirestoreResult.Loading -> emit(FirestoreResult.Loading)
                }
            }
        }

    fun paymentsStream(): Flow<FirestoreResult<List<Payment>>>
    suspend fun recordPayment(payment: Payment): WriteResult<String>

    // Booking write operations - sessions in DRAFT status are the "pending bookings" concept
    // #1129: visitId is the kinCares visit id the row was booked from (see bulkVisitId), null for a
    // direct session. Real clients send it to the server; the status flip happens there, not here.
    suspend fun approveBooking(bookingId: String, visitId: String? = null): WriteResult<Unit>
    suspend fun rejectBooking(bookingId: String, visitId: String? = null): WriteResult<Unit>
    /**
     * #1145: approve a direct session over a refusal the operator has seen (a Google busy block or another
     * visit). Real clients send the matching override flag; the default is for fakes that never refuse.
     */
    suspend fun approveBookingOverriding(bookingId: String, visitId: String?, override: ScheduleOverride): WriteResult<Unit> =
        approveBooking(bookingId, visitId)
    /** Calls off an approved visit. Same server path as [rejectBooking] with the CANCEL action. */
    suspend fun cancelBooking(bookingId: String, visitId: String? = null): WriteResult<Unit> =
        rejectBooking(bookingId, visitId)
    /**
     * #1838: [cancelBooking], answering with what the household was told, from
     * the cancel itself. A source that cannot say answers null, and the toast
     * then claims nothing about the household.
     */
    suspend fun cancelBookingNotice(
        bookingId: String,
        visitId: String? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.HouseholdNotice?> =
        when (val r = cancelBooking(bookingId, visitId)) {
            is WriteResult.Ok -> WriteResult.Ok(null)
            is WriteResult.Err -> r
        }
    suspend fun createBooking(booking: KinCareSession): WriteResult<String>

    /**
     * AO-25: admin multi-date / recurring booking request (envelope model). Inert
     * default so the many screen-local fakes that never create bookings need no
     * change; the real FirestoreAuntieDataSource overrides it.
     */
    suspend fun createMultiDateBookingRequest(
        kinfolkId: String,
        visits: List<NewBookingVisitInput>,
        notes: String? = null,
        pattern: String = "individual",
        weeklyDays: List<Int>? = null,
        /** #644: see FirestoreClient.createMultiDateBookingRequest. */
        idempotencyKey: String? = null,
        /** #1626: the office's private note; see FirestoreClient.createMultiDateBookingRequest. */
        staffNotes: String? = null,
        /** #1822: the Kin chosen on the form. Null is every Kin, which is all the server stores unless choosing is on. */
        kinIds: List<String>? = null,
    ): WriteResult<MultiDateBookingResult> = WriteResult.Err("Multi-date booking is not available here.")

    // 16.5: incoming MyTribe booking-envelope requests (collectionGroup kinCares,
    // status=='requested') + series approve/cancel. Defaults are inert so the many
    // screen-local fakes that never touch the queue need no change; the real
    // FirestoreClient-backed sources override both.
    fun incomingKinCaresStream(): Flow<FirestoreResult<List<KinCareVisit>>> =
        kotlinx.coroutines.flow.flowOf(FirestoreResult.Data(emptyList()))
    /** #2030: [note] is the operator's note for the household on the answer; null or blank sends none. */
    suspend fun manageBookingSeries(
        action: String,
        kinfolkId: String,
        batchId: String,
        note: String? = null,
        /** #2946: the nights' start times. Null for a request with no night in it, and for a decline. */
        approval: SeriesApproval? = null,
    ): WriteResult<ManageSeriesResult> =
        WriteResult.Err("manageBookingSeries not supported by this data source")

    fun businessSettingsStream(): Flow<FirestoreResult<BusinessSettings>>
    suspend fun saveBusinessSettings(settings: BusinessSettings): WriteResult<Unit>

    fun mediaStream(entityId: String, entityType: String): Flow<FirestoreResult<List<MediaFile>>>
    suspend fun uploadMedia(entityId: String, entityType: String, bytes: ByteArray, mimeType: String): WriteResult<MediaFile>
    // Run-4 #4b: multi-file upload. Default delegates to the single [uploadMedia] so
    // existing data sources keep working; the gallery overrides it with the real
    // multi-pick path. An empty Ok list = the picker was cancelled.
    suspend fun pickAndUploadMedia(entityId: String, entityType: String, max: Int = 10): WriteResult<List<MediaFile>> =
        when (val r = uploadMedia(entityId, entityType, byteArrayOf(), "")) {
            is WriteResult.Ok  -> WriteResult.Ok(listOf(r.value))
            is WriteResult.Err -> r
        }
    /**
     * #577: routed through the `deleteMediaFile` callable, never a client write.
     *
     * [entityId] is the OPTIONAL scope cross-check and must come off the media
     * ROW, not the route: the server refuses a doc belonging to a different
     * entity, so a stale row id from one household can never delete another
     * household's media. Blank means "unscoped" and is omitted from the payload.
     */
    suspend fun deleteMedia(mediaId: String, entityId: String = ""): WriteResult<Unit>

    // KinTale report authoring
    fun reportForSessionStream(sessionId: String): Flow<FirestoreResult<KinCareReport?>>
    /**
     * #1804: every report for the visit, newest sent first, then drafts newest
     * first (see [orderVisitReports]). The default wraps the single report so
     * delegating data sources that never open the report screen need no change.
     */
    fun reportsForSessionStream(sessionId: String): Flow<FirestoreResult<List<KinCareReport>>> =
        kotlinx.coroutines.flow.flow {
            reportForSessionStream(sessionId).collect { res ->
                when (res) {
                    is FirestoreResult.Data -> emit(FirestoreResult.Data(listOfNotNull(res.value)))
                    is FirestoreResult.Error -> emit(FirestoreResult.Error(res.message))
                    FirestoreResult.Loading -> emit(FirestoreResult.Loading)
                }
            }
        }
    /**
     * Create [edited] when it has no id, else write only the fields it changed
     * relative to [loaded], the report the caller read (#994).
     */
    suspend fun saveReport(loaded: KinCareReport, edited: KinCareReport): WriteResult<String>
    /**
     * Send the report: dispatch the catalog `report_sent` notification and stamp
     * the report SENT with the first dispatchId as the delivery receipt. Needs
     * the live [session] for its kinfolkId + sourceBookingId routing keys and to
     * write the session-side reportIds/sentReportCount. Fail-loud: a dispatch
     * error returns [WriteResult.Err] and the report is NOT flipped to SENT.
     */
    // [trainsVoices] (#2932): the writing voices the KinTale teaches; null leaves it to the server (Auntie).
    suspend fun sendReport(report: KinCareReport, session: KinCareSession, trainsVoices: List<String>? = null): WriteResult<com.tribetails.auntieos.web.screens.HouseholdNotice?>

    /**
     * #1816: who a household notice for [key] would reach, from the server's dry
     * run. A source that cannot ask answers Err, and the confirm says nothing
     * about the household.
     */
    suspend fun previewHouseholdNotice(
        familyId: String,
        key: String,
        sessionId: String? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Ready> =
        WriteResult.Err("No answer for this notice.")
    /** #1631: delete an unsent report draft (`deleteKinTaleReportDraft`). The server refuses a sent one. */
    // Defaulted so the screen-scoped data sources that never show a KinTale need not implement it.
    suspend fun deleteReportDraft(reportId: String): WriteResult<Unit> =
        WriteResult.Err("Deleting a KinTale draft is not available here.")

    fun trainingDocsStream(): Flow<FirestoreResult<List<TrainingDocument>>>

    // Booking notes - read both subcollections, write via Functions callables.
    // Kinfolk-facing subcollection (kinfolk + admin write; kinfolk read allowed).
    // Internal subcollection (admin-only read/write; PATH-level boundary).
    fun bookingNotesStream(kinfolkId: String, bookingId: String): Flow<FirestoreResult<List<BookingNote>>>
    fun bookingInternalNotesStream(kinfolkId: String, bookingId: String): Flow<FirestoreResult<List<BookingNote>>>
    /** Calls addBookingNote callable (admin-on-behalf path). Server enforces 3hr cutoff. */
    suspend fun addBookingNote(kinfolkId: String, bookingId: String, body: String): WriteResult<String>
    /** Calls addInternalBookingNote callable (admin-only). No 3hr cutoff. */
    suspend fun addInternalBookingNote(kinfolkId: String, bookingId: String, body: String): WriteResult<String>

    // KinTale comment thread on a SENT report. Live read + admin compose via callable.
    fun kinTaleCommentsStream(taleId: String, kinfolkId: String): Flow<FirestoreResult<List<KinTaleComment>>>
    /** Calls addKinTaleComment callable; server forces authorRole='admin'. parentCommentId for a 1-level reply. */
    suspend fun addKinTaleComment(taleId: String, kinfolkId: String, body: String, parentCommentId: String?, trainsVoices: List<String>? = null): WriteResult<String>

    /**
     * Mints a read-only public share link for a SENT KinTale via the createShareLink
     * callable, returning the kinfolk-facing shareUrl. [familyId] is the report's
     * kinfolkId, [kinTaleId] is the report's _id. Defaults to a fail-loud Err so
     * existing test fakes keep compiling; the FirestoreClient-backed data source
     * overrides this to call the real callable.
     */
    suspend fun createShareLink(familyId: String, kinTaleId: String, includePhotos: Boolean = true): WriteResult<String> =
        WriteResult.Err("createShareLink not supported by this data source")

    /**
     * Audit-log write. Default implementation is a no-op so existing test
     * fakes don't have to provide one - production [FirestoreClient]-backed
     * data sources override this to write to the `activity_log` collection.
     */
    suspend fun logActivity(entry: ActivityLogEntry): WriteResult<String> = WriteResult.Ok("noop")
}
