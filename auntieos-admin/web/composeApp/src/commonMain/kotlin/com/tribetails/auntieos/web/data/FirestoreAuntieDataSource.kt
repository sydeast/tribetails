package com.tribetails.auntieos.web.data

import kotlinx.coroutines.flow.Flow

class FirestoreAuntieDataSource(
    private val client: FirestoreClient,
) : AuntieDataSource {
    override fun invoicesStream(): Flow<FirestoreResult<List<Invoice>>> = client.invoicesStream()
    override fun kinfolkStream(): Flow<FirestoreResult<List<Kinfolk>>> = client.kinfolkStream()
    override fun allKinStream(): Flow<FirestoreResult<List<Kin>>> = client.allKinStream()
    override fun vetClinicsStream(): Flow<FirestoreResult<List<VetClinic>>> = client.vetClinicsStream()
    override suspend fun createVetClinic(clinic: VetClinic): WriteResult<String> = client.createVetClinic(clinic)
    override suspend fun updateVetClinic(loaded: VetClinic, edited: VetClinic): WriteResult<Unit> = client.updateVetClinic(loaded, edited).let { r -> if (r is WriteResult.Err) WriteResult.Err(r.message) else WriteResult.Ok(Unit) }
    override suspend fun archiveVetClinic(id: String, archived: Boolean): WriteResult<Unit> = client.archiveVetClinic(id, archived)
    override fun sessionsStream(): Flow<FirestoreResult<List<KinCareSession>>> = client.sessionsStream()
    override fun sessionsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<KinCareSession>>> = client.sessionsForKinfolkStream(kinfolkId)
    override fun sessionForIdStream(sessionId: String): Flow<FirestoreResult<KinCareSession?>> = client.sessionForIdStream(sessionId)
    override fun paymentsStream(): Flow<FirestoreResult<List<Payment>>> = client.paymentsStream()
    // #825: UNKEYED on purpose, and worth knowing before wiring a screen through
    // here. `AuntieDataSource.recordPayment` takes no idempotency key, because no
    // screen records a payment through this interface -- the one live caller,
    // `InvoiceDetailScreen`, holds a `FirestoreClient` directly and passes its own
    // key. Widening the interface for callers that do not exist would mean
    // touching its five screen-local implementations for nothing. A screen that
    // later DOES record a payment through this interface must widen it then
    // rather than settle for the unkeyed write; MoneyIdempotency.kt says what the
    // key is protecting.
    override suspend fun recordPayment(payment: Payment): WriteResult<String> = client.recordPayment(payment)
    override fun businessSettingsStream(): Flow<FirestoreResult<BusinessSettings>> = client.businessSettingsStream()
    override suspend fun saveBusinessSettings(settings: BusinessSettings): WriteResult<Unit> = client.saveBusinessSettings(settings)
    override suspend fun approveBooking(bookingId: String, visitId: String?): WriteResult<Unit> = client.approveBooking(bookingId, visitId)
    override suspend fun approveBookingOverriding(bookingId: String, visitId: String?, override: ScheduleOverride): WriteResult<Unit> =
        client.approveBooking(bookingId, visitId, override)
    override suspend fun rejectBooking(bookingId: String, visitId: String?): WriteResult<Unit> = client.rejectBooking(bookingId, visitId)
    override suspend fun cancelBooking(bookingId: String, visitId: String?): WriteResult<Unit> = client.cancelBooking(bookingId, visitId)
    override suspend fun cancelBookingNotice(bookingId: String, visitId: String?) = client.cancelBookingNotice(bookingId, visitId)
    override suspend fun createBooking(booking: KinCareSession): WriteResult<String> = client.createBookingRequest(booking)

    override suspend fun createMultiDateBookingRequest(
        kinfolkId: String,
        visits: List<NewBookingVisitInput>,
        notes: String?,
        pattern: String,
        weeklyDays: List<Int>?,
        idempotencyKey: String?,
        staffNotes: String?,
        kinIds: List<String>?,
    ): WriteResult<MultiDateBookingResult> =
        // Named, not positional: `FirestoreClient` takes `kinIds` between
        // `weeklyDays` and the key, so a positional call would file the booking
        // id as a list of Kin.
        client.createMultiDateBookingRequest(
            kinfolkId, visits, notes, pattern, weeklyDays,
            staffNotes = staffNotes,
            idempotencyKey = idempotencyKey,
            kinIds = kinIds,
        )
    override fun incomingKinCaresStream(): Flow<FirestoreResult<List<KinCareVisit>>> = client.incomingKinCaresStream()
    override suspend fun manageBookingSeries(action: String, kinfolkId: String, batchId: String, note: String?, approval: SeriesApproval?): WriteResult<ManageSeriesResult> =
        client.manageBookingSeries(action, kinfolkId, batchId, note, approval)
    override fun mediaStream(entityId: String, entityType: String): Flow<FirestoreResult<List<MediaFile>>> = client.mediaStream(entityId, entityType)
    override suspend fun uploadMedia(entityId: String, entityType: String, bytes: ByteArray, mimeType: String): WriteResult<MediaFile> = client.uploadMedia(entityId, entityType, bytes, mimeType)
    override suspend fun deleteMedia(mediaId: String, entityId: String): WriteResult<Unit> = client.deleteMedia(mediaId, entityId)
    override fun reportForSessionStream(sessionId: String): Flow<FirestoreResult<KinCareReport?>> = client.reportForSessionStream(sessionId)
    override fun reportsForSessionStream(sessionId: String): Flow<FirestoreResult<List<KinCareReport>>> = client.reportsForSessionStream(sessionId)
    override suspend fun saveReport(loaded: KinCareReport, edited: KinCareReport): WriteResult<String> = client.saveReport(loaded, edited)
    override suspend fun sendReport(report: KinCareReport, session: KinCareSession, trainsVoices: List<String>?) = client.sendReport(report, session, trainsVoices)
    override suspend fun previewHouseholdNotice(familyId: String, key: String, sessionId: String?) = client.previewHouseholdNotice(familyId, key, sessionId)
    override suspend fun deleteReportDraft(reportId: String): WriteResult<Unit> = client.deleteKinTaleReportDraft(reportId)
    override fun trainingDocsStream(): Flow<FirestoreResult<List<TrainingDocument>>> = client.trainingDocsStream()
    override fun bookingNotesStream(kinfolkId: String, bookingId: String): Flow<FirestoreResult<List<BookingNote>>> =
        client.bookingNotesStream(kinfolkId, bookingId, internal = false)
    override fun bookingInternalNotesStream(kinfolkId: String, bookingId: String): Flow<FirestoreResult<List<BookingNote>>> =
        client.bookingNotesStream(kinfolkId, bookingId, internal = true)
    override suspend fun addBookingNote(kinfolkId: String, bookingId: String, body: String): WriteResult<String> =
        client.addBookingNote(kinfolkId, bookingId, body, internal = false)
    override suspend fun addInternalBookingNote(kinfolkId: String, bookingId: String, body: String): WriteResult<String> =
        client.addBookingNote(kinfolkId, bookingId, body, internal = true)
    override fun kinTaleCommentsStream(taleId: String, kinfolkId: String): Flow<FirestoreResult<List<KinTaleComment>>> =
        client.kinTaleCommentsStream(taleId, kinfolkId)
    override suspend fun addKinTaleComment(taleId: String, kinfolkId: String, body: String, parentCommentId: String?, trainsVoices: List<String>?): WriteResult<String> =
        client.addKinTaleComment(taleId, kinfolkId, body, parentCommentId, trainsVoices)
    override suspend fun createShareLink(familyId: String, kinTaleId: String, includePhotos: Boolean): WriteResult<String> =
        client.createShareLink(familyId, kinTaleId, includePhotos)
}
