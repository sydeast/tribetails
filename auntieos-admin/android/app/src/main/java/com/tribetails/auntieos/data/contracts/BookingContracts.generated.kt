// GENERATED FILE. DO NOT EDIT.
//
// The Contracts module (CONTEXT.md), generated from the server zod schemas
// under ADR-0001 decision 2. The schema is the authority for both directions;
// this file is a projection of it and any hand edit is lost on the next run.
//
// Source:      mytribe/functions/src/{admin,portal}/*.ts (zod Args + Result)
// Regenerate:  npm --prefix mytribe/functions run contracts:generate
// Verify:      npm --prefix mytribe/functions run contracts:check
//
// CI runs the verify command and fails on any difference, so a schema change
// and its generated fallout land in one reviewable commit.

@file:Suppress("UNCHECKED_CAST")

package com.tribetails.auntieos.data.contracts

/**
 * A nested payload object, or null when the wire value is not a map.
 *
 * The cast is unchecked because a JSON map arrives as `Map<*, *>` with no element
 * types; every value read out of it is re-checked one field at a time below.
 */
private fun contractRawMap(value: Any?): Map<String, Any?>? = value as? Map<String, Any?>

// ---------- Types shared by more than one callable ----------

/** `RescheduleRequestDto`, shared across callables. */
data class RescheduleRequestDto(
    val kinfolkId: String,
    val batchId: String,
    val visitId: String,
    val kinfolkName: String?,
    val title: String?,
    val serviceType: String?,
    val kinNames: List<String>,
    val kinIds: List<String>,
    val status: String?,
    val currentStartTimeMs: Long?,
    val currentEndTimeMs: Long?,
    val proposedStartTimeMs: Long?,
    val proposedEndTimeMs: Long?,
    val currentWindow: String?,
    val proposedWindow: String?,
    val reason: String?,
    val requestedAtMs: Long?,
)

/**
 * Fail-soft decode of `RescheduleRequestDto` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRescheduleRequestDto(raw: Map<String, Any?>?): RescheduleRequestDto =
    RescheduleRequestDto(
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        kinfolkName = raw?.get("kinfolkName") as? String,
        title = raw?.get("title") as? String,
        serviceType = raw?.get("serviceType") as? String,
        kinNames = (raw?.get("kinNames") as? List<*>).orEmpty().mapNotNull { it as? String },
        kinIds = (raw?.get("kinIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        status = raw?.get("status") as? String,
        currentStartTimeMs = (raw?.get("currentStartTimeMs") as? Number)?.toLong(),
        currentEndTimeMs = (raw?.get("currentEndTimeMs") as? Number)?.toLong(),
        proposedStartTimeMs = (raw?.get("proposedStartTimeMs") as? Number)?.toLong(),
        proposedEndTimeMs = (raw?.get("proposedEndTimeMs") as? Number)?.toLong(),
        currentWindow = raw?.get("currentWindow") as? String,
        proposedWindow = raw?.get("proposedWindow") as? String,
        reason = raw?.get("reason") as? String,
        requestedAtMs = (raw?.get("requestedAtMs") as? Number)?.toLong(),
    )

/** `CancelRequestDto`, shared across callables. */
data class CancelRequestDto(
    val kinfolkId: String,
    val batchId: String,
    val visitId: String,
    val kinfolkName: String?,
    val title: String?,
    val serviceType: String?,
    val kinNames: List<String>,
    val kinIds: List<String>,
    val status: String?,
    val startTimeMs: Long?,
    val endTimeMs: Long?,
    val reason: String?,
    val requestedAtMs: Long?,
)

/**
 * Fail-soft decode of `CancelRequestDto` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeCancelRequestDto(raw: Map<String, Any?>?): CancelRequestDto =
    CancelRequestDto(
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        kinfolkName = raw?.get("kinfolkName") as? String,
        title = raw?.get("title") as? String,
        serviceType = raw?.get("serviceType") as? String,
        kinNames = (raw?.get("kinNames") as? List<*>).orEmpty().mapNotNull { it as? String },
        kinIds = (raw?.get("kinIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        status = raw?.get("status") as? String,
        startTimeMs = (raw?.get("startTimeMs") as? Number)?.toLong(),
        endTimeMs = (raw?.get("endTimeMs") as? Number)?.toLong(),
        reason = raw?.get("reason") as? String,
        requestedAtMs = (raw?.get("requestedAtMs") as? Number)?.toLong(),
    )

/** `HouseholdNoticeDto`, shared across callables. */
data class HouseholdNoticeDto(
    val told: Boolean,
    /** One of `not_a_household_notice`, `household_has_no_portal_account`, `household_prefs_suppressed`, `household_notices_off`, `already_notified`, `session_has_no_routing_ids`, `not_requested`, `dispatch_failed`, `no_recipient`, or null when the payload omits it. */
    val reason: String?,
    val name: String?,
    val channels: List<String>,
)

/**
 * Fail-soft decode of `HouseholdNoticeDto` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeHouseholdNoticeDto(raw: Map<String, Any?>?): HouseholdNoticeDto =
    HouseholdNoticeDto(
        told = raw?.get("told") as? Boolean ?: false,
        reason = raw?.get("reason") as? String,
        name = raw?.get("name") as? String,
        channels = (raw?.get("channels") as? List<*>).orEmpty().mapNotNull { it as? String },
    )

// ---------- addBookingNote ----------

/**
 * Request payload for the `addBookingNote` callable.
 * The server also enforces a cross-field rule this class cannot express (zod .refine);
 * a payload that satisfies these types can still be refused.
 */
data class AddBookingNoteArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    /** Optional: omitted from the payload when null. */
    val batchId: String? = null,
    /** Optional: omitted from the payload when null. */
    val visitId: String? = null,
    /** Optional: omitted from the payload when null. */
    val bookingId: String? = null,
    val body: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        if (batchId != null) put("batchId", batchId)
        if (visitId != null) put("visitId", visitId)
        if (bookingId != null) put("bookingId", bookingId)
        put("body", body)
    }
}

/** Response from the `addBookingNote` callable. */
data class AddBookingNoteResult(
    val noteId: String,
    /** Null when the payload omits the key. */
    val notice: HouseholdNoticeDto? = null,
)

/**
 * Fail-soft decode of `AddBookingNoteResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeAddBookingNoteResult(raw: Map<String, Any?>?): AddBookingNoteResult =
    AddBookingNoteResult(
        noteId = (raw?.get("noteId") as? String).orEmpty(),
        notice = contractRawMap(raw?.get("notice"))?.let { nested -> decodeHouseholdNoticeDto(nested) },
    )

// ---------- getBookingNotes ----------

/** Request payload for the `getBookingNotes` callable. */
data class GetBookingNotesArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    val batchId: String,
    val visitId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        put("batchId", batchId)
        put("visitId", visitId)
    }
}

/** Nested in the `getBookingNotes` contract. */
data class GetBookingNotesResultNote(
    val id: String,
    val body: String,
    val createdAtMs: Long?,
)

/**
 * Fail-soft decode of `GetBookingNotesResultNote` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetBookingNotesResultNote(raw: Map<String, Any?>?): GetBookingNotesResultNote =
    GetBookingNotesResultNote(
        id = (raw?.get("id") as? String).orEmpty(),
        body = (raw?.get("body") as? String).orEmpty(),
        createdAtMs = (raw?.get("createdAtMs") as? Number)?.toLong(),
    )

/** Nested in the `getBookingNotes` contract. */
data class GetBookingNotesResultFromBusiness(
    val id: String,
    /** One of `requestAccepted`, `requestDeclined`, `visitNote`. `""` when the payload omits it. */
    val kind: String,
    val body: String,
    val createdAtMs: Long?,
    val authorName: String?,
)

/**
 * Fail-soft decode of `GetBookingNotesResultFromBusiness` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetBookingNotesResultFromBusiness(raw: Map<String, Any?>?): GetBookingNotesResultFromBusiness =
    GetBookingNotesResultFromBusiness(
        id = (raw?.get("id") as? String).orEmpty(),
        kind = (raw?.get("kind") as? String).orEmpty(),
        body = (raw?.get("body") as? String).orEmpty(),
        createdAtMs = (raw?.get("createdAtMs") as? Number)?.toLong(),
        authorName = raw?.get("authorName") as? String,
    )

/** Response from the `getBookingNotes` callable. */
data class GetBookingNotesResult(
    val bookingNote: String?,
    val notes: List<GetBookingNotesResultNote>,
    val fromBusiness: List<GetBookingNotesResultFromBusiness>,
)

/**
 * Fail-soft decode of `GetBookingNotesResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetBookingNotesResult(raw: Map<String, Any?>?): GetBookingNotesResult =
    GetBookingNotesResult(
        bookingNote = raw?.get("bookingNote") as? String,
        notes = (raw?.get("notes") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetBookingNotesResultNote(nested) } },
        fromBusiness = (raw?.get("fromBusiness") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetBookingNotesResultFromBusiness(nested) } },
    )

// ---------- addInternalBookingNote ----------

/**
 * Request payload for the `addInternalBookingNote` callable.
 * The server also enforces a cross-field rule this class cannot express (zod .refine);
 * a payload that satisfies these types can still be refused.
 */
data class AddInternalBookingNoteArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    /** Optional: omitted from the payload when null. */
    val batchId: String? = null,
    /** Optional: omitted from the payload when null. */
    val visitId: String? = null,
    /** Optional: omitted from the payload when null. */
    val bookingId: String? = null,
    /** Optional: omitted from the payload when null. */
    val sessionId: String? = null,
    val body: String,
    /**
     * One of `shared`, `adminOnly`.
     * Optional: omitted from the payload when null.
     */
    val visibility: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        if (batchId != null) put("batchId", batchId)
        if (visitId != null) put("visitId", visitId)
        if (bookingId != null) put("bookingId", bookingId)
        if (sessionId != null) put("sessionId", sessionId)
        put("body", body)
        if (visibility != null) put("visibility", visibility)
    }
}

/** Response from the `addInternalBookingNote` callable. */
data class AddInternalBookingNoteResult(
    val noteId: String,
    /** One of `shared`, `adminOnly`. `""` when the payload omits it. */
    val visibility: String,
    /** One of `thread`, `visitRecord`. `""` when the payload omits it. */
    val storedOn: String,
)

/**
 * Fail-soft decode of `AddInternalBookingNoteResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeAddInternalBookingNoteResult(raw: Map<String, Any?>?): AddInternalBookingNoteResult =
    AddInternalBookingNoteResult(
        noteId = (raw?.get("noteId") as? String).orEmpty(),
        visibility = (raw?.get("visibility") as? String).orEmpty(),
        storedOn = (raw?.get("storedOn") as? String).orEmpty(),
    )

// ---------- listVisitInternalNotes ----------

/**
 * Request payload for the `listVisitInternalNotes` callable.
 * The server also enforces a cross-field rule this class cannot express (zod .refine);
 * a payload that satisfies these types can still be refused.
 */
data class ListVisitInternalNotesArgs(
    /** Optional: omitted from the payload when null. */
    val sessionId: String? = null,
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    /** Optional: omitted from the payload when null. */
    val batchId: String? = null,
    /** Optional: omitted from the payload when null. */
    val visitId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (sessionId != null) put("sessionId", sessionId)
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        if (batchId != null) put("batchId", batchId)
        if (visitId != null) put("visitId", visitId)
    }
}

/** Nested in the `listVisitInternalNotes` contract. */
data class ListVisitInternalNotesResultNote(
    val id: String,
    val body: String,
    /** One of `admin`, `auntie`, `unknown`. `""` when the payload omits it. */
    val authorRole: String,
    val authorName: String?,
    val createdAtMs: Double?,
    /** One of `shared`, `adminOnly`. `""` when the payload omits it. */
    val visibility: String,
    /** One of `thread`, `visitRecord`. `""` when the payload omits it. */
    val source: String,
)

/**
 * Fail-soft decode of `ListVisitInternalNotesResultNote` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListVisitInternalNotesResultNote(raw: Map<String, Any?>?): ListVisitInternalNotesResultNote =
    ListVisitInternalNotesResultNote(
        id = (raw?.get("id") as? String).orEmpty(),
        body = (raw?.get("body") as? String).orEmpty(),
        authorRole = (raw?.get("authorRole") as? String).orEmpty(),
        authorName = raw?.get("authorName") as? String,
        createdAtMs = (raw?.get("createdAtMs") as? Number)?.toDouble(),
        visibility = (raw?.get("visibility") as? String).orEmpty(),
        source = (raw?.get("source") as? String).orEmpty(),
    )

/** Response from the `listVisitInternalNotes` callable. */
data class ListVisitInternalNotesResult(
    val notes: List<ListVisitInternalNotesResultNote>,
    val canMarkAdminOnly: Boolean,
    val hasBookingRecord: Boolean,
)

/**
 * Fail-soft decode of `ListVisitInternalNotesResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListVisitInternalNotesResult(raw: Map<String, Any?>?): ListVisitInternalNotesResult =
    ListVisitInternalNotesResult(
        notes = (raw?.get("notes") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListVisitInternalNotesResultNote(nested) } },
        canMarkAdminOnly = raw?.get("canMarkAdminOnly") as? Boolean ?: false,
        hasBookingRecord = raw?.get("hasBookingRecord") as? Boolean ?: false,
    )

// ---------- batchUpdateBookings ----------

/** Request payload for the `batchUpdateBookings` callable. */
data class BatchUpdateBookingsArgs(
    val ids: List<String>,
    /** One of `APPROVE`, `REJECT`, `CANCEL`. */
    val action: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("ids", ids)
        put("action", action)
    }
}

/** Nested in the `batchUpdateBookings` contract. */
data class BatchUpdateBookingsResultFailed(
    val id: String,
    val error: String,
)

/**
 * Fail-soft decode of `BatchUpdateBookingsResultFailed` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeBatchUpdateBookingsResultFailed(raw: Map<String, Any?>?): BatchUpdateBookingsResultFailed =
    BatchUpdateBookingsResultFailed(
        id = (raw?.get("id") as? String).orEmpty(),
        error = (raw?.get("error") as? String).orEmpty(),
    )

/** Nested in the `batchUpdateBookings` contract. */
data class BatchUpdateBookingsResultNotice(
    val id: String,
    val notice: HouseholdNoticeDto,
)

/**
 * Fail-soft decode of `BatchUpdateBookingsResultNotice` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeBatchUpdateBookingsResultNotice(raw: Map<String, Any?>?): BatchUpdateBookingsResultNotice =
    BatchUpdateBookingsResultNotice(
        id = (raw?.get("id") as? String).orEmpty(),
        notice = decodeHouseholdNoticeDto(contractRawMap(raw?.get("notice"))),
    )

/** Response from the `batchUpdateBookings` callable. */
data class BatchUpdateBookingsResult(
    val ok: Boolean,
    /** One of `APPROVE`, `REJECT`, `CANCEL`. `""` when the payload omits it. */
    val action: String,
    val updated: Long,
    val failed: List<BatchUpdateBookingsResultFailed>,
    /** Null when the payload omits the key. */
    val notices: List<BatchUpdateBookingsResultNotice>? = null,
)

/**
 * Fail-soft decode of `BatchUpdateBookingsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeBatchUpdateBookingsResult(raw: Map<String, Any?>?): BatchUpdateBookingsResult =
    BatchUpdateBookingsResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        action = (raw?.get("action") as? String).orEmpty(),
        updated = (raw?.get("updated") as? Number)?.toLong() ?: 0L,
        failed = (raw?.get("failed") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeBatchUpdateBookingsResultFailed(nested) } },
        notices = (raw?.get("notices") as? List<*>)?.mapNotNull { contractRawMap(it)?.let { nested -> decodeBatchUpdateBookingsResultNotice(nested) } },
    )

// ---------- createMultiDateBookingRequest ----------

/** Nested in the `createMultiDateBookingRequest` contract. */
data class CreateMultiDateBookingRequestArgsVisit(
    val startTimeMs: Long,
    val endTimeMs: Long?,
    val serviceId: String?,
    val serviceName: String,
    val priceCents: Long?,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("startTimeMs", startTimeMs)
        put("endTimeMs", endTimeMs)
        put("serviceId", serviceId)
        put("serviceName", serviceName)
        put("priceCents", priceCents)
    }
}

/** Nested in the `createMultiDateBookingRequest` contract. */
data class CreateMultiDateBookingRequestArgsBilling(
    /** One of `new-invoice`. */
    val mode: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("mode", mode)
    }
}

/** Nested in the `createMultiDateBookingRequest` contract. */
data class CreateMultiDateBookingRequestArgsCommunication(
    val emailConfirmation: Boolean,
    /** Optional: omitted from the payload when null. */
    val timeVisibility: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("emailConfirmation", emailConfirmation)
        if (timeVisibility != null) put("timeVisibility", timeVisibility)
    }
}

/** Request payload for the `createMultiDateBookingRequest` callable. */
data class CreateMultiDateBookingRequestArgs(
    val kinfolkId: String,
    /** Optional: omitted from the payload when null. */
    val idempotencyKey: String? = null,
    /** Optional: omitted from the payload when null. */
    val kinIds: List<String>? = null,
    /** Optional: omitted from the payload when null. */
    val notes: String? = null,
    /** Optional: omitted from the payload when null. */
    val staffNotes: String? = null,
    /**
     * One of `individual`, `weekly`.
     * Optional: omitted from the payload when null.
     */
    val pattern: String? = null,
    /** Optional: omitted from the payload when null. */
    val weeklyDays: List<Long>? = null,
    val visits: List<CreateMultiDateBookingRequestArgsVisit>,
    /** Optional: omitted from the payload when null. */
    val billing: CreateMultiDateBookingRequestArgsBilling? = null,
    /** Optional: omitted from the payload when null. */
    val communication: CreateMultiDateBookingRequestArgsCommunication? = null,
    /** Optional: omitted from the payload when null. */
    val overrideBusyConflict: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("kinfolkId", kinfolkId)
        if (idempotencyKey != null) put("idempotencyKey", idempotencyKey)
        if (kinIds != null) put("kinIds", kinIds)
        if (notes != null) put("notes", notes)
        if (staffNotes != null) put("staffNotes", staffNotes)
        if (pattern != null) put("pattern", pattern)
        if (weeklyDays != null) put("weeklyDays", weeklyDays)
        put("visits", visits.map { it.toPayload() })
        if (billing != null) put("billing", billing.toPayload())
        if (communication != null) put("communication", communication.toPayload())
        if (overrideBusyConflict != null) put("overrideBusyConflict", overrideBusyConflict)
    }
}

/** Response from the `createMultiDateBookingRequest` callable. */
data class CreateMultiDateBookingRequestResult(
    val batchId: String,
    val visitIds: List<String>,
    val visitCount: Long,
)

/**
 * Fail-soft decode of `CreateMultiDateBookingRequestResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeCreateMultiDateBookingRequestResult(raw: Map<String, Any?>?): CreateMultiDateBookingRequestResult =
    CreateMultiDateBookingRequestResult(
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        visitIds = (raw?.get("visitIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        visitCount = (raw?.get("visitCount") as? Number)?.toLong() ?: 0L,
    )

// ---------- getMyBookings ----------

// No request class: `getMyBookings` has no zod request schema on the server,
// so there is no authority to generate one from.

/** Nested in the `getMyBookings` contract. */
data class GetMyBookingsResultLiveVisit(
    val id: String,
    val batchId: String?,
    val kinfolkId: String,
    /** One of `requested`, `confirmed`, `enRoute`, `active`, `completed`, `cancelled`. `""` when the payload omits it. */
    val status: String,
    val serviceType: String?,
    val serviceLabel: String?,
    val serviceId: String?,
    val title: String?,
    val startTimeMs: Long?,
    val endTimeMs: Long?,
    val startTimePending: Boolean,
    val requestedDate: String?,
    val timeBlockLabel: String?,
    val timeBlockStartTime: String?,
    val timeBlockEndTime: String?,
    val kinIds: List<String>,
    val kinNames: List<String>,
    val auntieDisplayName: String?,
    val auntieAvatarUrl: String?,
    val notes: String?,
    /** Null when the payload omits the key. */
    val auntieAssigned: Boolean? = null,
    val requestedByUid: String?,
    val createdAtMs: Long?,
    val updatedAtMs: Long?,
    /** One of `confirmed`, `enRoute`, `active`, `ended`, or null when the payload omits it. */
    val visitProgress: String?,
    val sourceBookingId: String?,
    val sessionId: String?,
    val cancelRequested: Boolean,
    /** One of `pending`, `accepted`, `declined`, or null when the payload omits it. */
    val cancelRequestStatus: String?,
    val cancelRequestReason: String?,
    val cancelResponseNote: String?,
    val requestDeclinedAtMs: Long?,
    val arrivedAtMs: Long?,
    /** One of `pending`, `accepted`, `declined`, or null when the payload omits it. */
    val rescheduleRequestStatus: String?,
    val rescheduleRequestedStartTimeMs: Long?,
    val rescheduleRequestedEndTimeMs: Long?,
    val rescheduleRequestedTimeBlockLabel: String?,
    val rescheduleRequestedTimeBlockStartTime: String?,
    val rescheduleRequestedTimeBlockEndTime: String?,
    val rescheduleRequestReason: String?,
    val rescheduleResponseNote: String?,
    val address: String?,
    val kinTaleId: String?,
    val invoiceId: String?,
)

/**
 * Fail-soft decode of `GetMyBookingsResultLiveVisit` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetMyBookingsResultLiveVisit(raw: Map<String, Any?>?): GetMyBookingsResultLiveVisit =
    GetMyBookingsResultLiveVisit(
        id = (raw?.get("id") as? String).orEmpty(),
        batchId = raw?.get("batchId") as? String,
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        status = (raw?.get("status") as? String).orEmpty(),
        serviceType = raw?.get("serviceType") as? String,
        serviceLabel = raw?.get("serviceLabel") as? String,
        serviceId = raw?.get("serviceId") as? String,
        title = raw?.get("title") as? String,
        startTimeMs = (raw?.get("startTimeMs") as? Number)?.toLong(),
        endTimeMs = (raw?.get("endTimeMs") as? Number)?.toLong(),
        startTimePending = raw?.get("startTimePending") as? Boolean ?: false,
        requestedDate = raw?.get("requestedDate") as? String,
        timeBlockLabel = raw?.get("timeBlockLabel") as? String,
        timeBlockStartTime = raw?.get("timeBlockStartTime") as? String,
        timeBlockEndTime = raw?.get("timeBlockEndTime") as? String,
        kinIds = (raw?.get("kinIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        kinNames = (raw?.get("kinNames") as? List<*>).orEmpty().mapNotNull { it as? String },
        auntieDisplayName = raw?.get("auntieDisplayName") as? String,
        auntieAvatarUrl = raw?.get("auntieAvatarUrl") as? String,
        notes = raw?.get("notes") as? String,
        auntieAssigned = raw?.get("auntieAssigned") as? Boolean,
        requestedByUid = raw?.get("requestedByUid") as? String,
        createdAtMs = (raw?.get("createdAtMs") as? Number)?.toLong(),
        updatedAtMs = (raw?.get("updatedAtMs") as? Number)?.toLong(),
        visitProgress = raw?.get("visitProgress") as? String,
        sourceBookingId = raw?.get("sourceBookingId") as? String,
        sessionId = raw?.get("sessionId") as? String,
        cancelRequested = raw?.get("cancelRequested") as? Boolean ?: false,
        cancelRequestStatus = raw?.get("cancelRequestStatus") as? String,
        cancelRequestReason = raw?.get("cancelRequestReason") as? String,
        cancelResponseNote = raw?.get("cancelResponseNote") as? String,
        requestDeclinedAtMs = (raw?.get("requestDeclinedAtMs") as? Number)?.toLong(),
        arrivedAtMs = (raw?.get("arrivedAtMs") as? Number)?.toLong(),
        rescheduleRequestStatus = raw?.get("rescheduleRequestStatus") as? String,
        rescheduleRequestedStartTimeMs = (raw?.get("rescheduleRequestedStartTimeMs") as? Number)?.toLong(),
        rescheduleRequestedEndTimeMs = (raw?.get("rescheduleRequestedEndTimeMs") as? Number)?.toLong(),
        rescheduleRequestedTimeBlockLabel = raw?.get("rescheduleRequestedTimeBlockLabel") as? String,
        rescheduleRequestedTimeBlockStartTime = raw?.get("rescheduleRequestedTimeBlockStartTime") as? String,
        rescheduleRequestedTimeBlockEndTime = raw?.get("rescheduleRequestedTimeBlockEndTime") as? String,
        rescheduleRequestReason = raw?.get("rescheduleRequestReason") as? String,
        rescheduleResponseNote = raw?.get("rescheduleResponseNote") as? String,
        address = raw?.get("address") as? String,
        kinTaleId = raw?.get("kinTaleId") as? String,
        invoiceId = raw?.get("invoiceId") as? String,
    )

/** Nested in the `getMyBookings` contract. */
data class GetMyBookingsResultEnvelope(
    val batchId: String,
    /** One of `requested`, `partiallyConfirmed`, `confirmed`, `inProgress`, `completed`, `cancelled`. `""` when the payload omits it. */
    val envelopeStatus: String,
    /** One of `individual`, `weekly`. `""` when the payload omits it. */
    val pattern: String,
    val serviceName: String?,
    val kinIds: List<String>,
    val kinNames: List<String>,
    val notes: String?,
    val visitCount: Long,
    val confirmedCount: Long,
    val completedCount: Long,
    val firstStartTimeMs: Long?,
    val lastStartTimeMs: Long?,
    val kinCares: List<GetMyBookingsResultLiveVisit>,
)

/**
 * Fail-soft decode of `GetMyBookingsResultEnvelope` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetMyBookingsResultEnvelope(raw: Map<String, Any?>?): GetMyBookingsResultEnvelope =
    GetMyBookingsResultEnvelope(
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        envelopeStatus = (raw?.get("envelopeStatus") as? String).orEmpty(),
        pattern = (raw?.get("pattern") as? String).orEmpty(),
        serviceName = raw?.get("serviceName") as? String,
        kinIds = (raw?.get("kinIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        kinNames = (raw?.get("kinNames") as? List<*>).orEmpty().mapNotNull { it as? String },
        notes = raw?.get("notes") as? String,
        visitCount = (raw?.get("visitCount") as? Number)?.toLong() ?: 0L,
        confirmedCount = (raw?.get("confirmedCount") as? Number)?.toLong() ?: 0L,
        completedCount = (raw?.get("completedCount") as? Number)?.toLong() ?: 0L,
        firstStartTimeMs = (raw?.get("firstStartTimeMs") as? Number)?.toLong(),
        lastStartTimeMs = (raw?.get("lastStartTimeMs") as? Number)?.toLong(),
        kinCares = (raw?.get("kinCares") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetMyBookingsResultLiveVisit(nested) } },
    )

/** Response from the `getMyBookings` callable. */
data class GetMyBookingsResult(
    val liveVisit: GetMyBookingsResultLiveVisit?,
    val upcoming: List<GetMyBookingsResultLiveVisit>,
    val recent: List<GetMyBookingsResultLiveVisit>,
    val envelopes: List<GetMyBookingsResultEnvelope>,
)

/**
 * Fail-soft decode of `GetMyBookingsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetMyBookingsResult(raw: Map<String, Any?>?): GetMyBookingsResult =
    GetMyBookingsResult(
        liveVisit = contractRawMap(raw?.get("liveVisit"))?.let { nested -> decodeGetMyBookingsResultLiveVisit(nested) },
        upcoming = (raw?.get("upcoming") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetMyBookingsResultLiveVisit(nested) } },
        recent = (raw?.get("recent") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetMyBookingsResultLiveVisit(nested) } },
        envelopes = (raw?.get("envelopes") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetMyBookingsResultEnvelope(nested) } },
    )

// ---------- manageBookingSeries ----------

/** Request payload for the `manageBookingSeries` callable. */
data class ManageBookingSeriesArgs(
    /** One of `APPROVE`, `CANCEL`. */
    val action: String,
    val kinfolkId: String,
    val batchId: String,
    /** Optional: omitted from the payload when null. */
    val note: String? = null,
    /** Optional: omitted from the payload when null. */
    val startTimes: Map<String, Long>? = null,
    /** Optional: omitted from the payload when null. */
    val overrideBusyConflict: Boolean? = null,
    /** Optional: omitted from the payload when null. */
    val overrideVisitConflict: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("action", action)
        put("kinfolkId", kinfolkId)
        put("batchId", batchId)
        if (note != null) put("note", note)
        if (startTimes != null) put("startTimes", startTimes)
        if (overrideBusyConflict != null) put("overrideBusyConflict", overrideBusyConflict)
        if (overrideVisitConflict != null) put("overrideVisitConflict", overrideVisitConflict)
    }
}

/** Response from the `manageBookingSeries` callable. */
data class ManageBookingSeriesResult(
    val ok: Boolean,
    /** One of `APPROVE`, `CANCEL`. `""` when the payload omits it. */
    val action: String,
    val batchId: String,
    val affectedVisits: Long,
    val sessionsCreated: Long,
    val failedVisits: Long,
    val householdNotified: Boolean,
    /** Null when the payload omits the key. */
    val notice: HouseholdNoticeDto? = null,
    val newlyConfirmed: Long,
)

/**
 * Fail-soft decode of `ManageBookingSeriesResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeManageBookingSeriesResult(raw: Map<String, Any?>?): ManageBookingSeriesResult =
    ManageBookingSeriesResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        action = (raw?.get("action") as? String).orEmpty(),
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        affectedVisits = (raw?.get("affectedVisits") as? Number)?.toLong() ?: 0L,
        sessionsCreated = (raw?.get("sessionsCreated") as? Number)?.toLong() ?: 0L,
        failedVisits = (raw?.get("failedVisits") as? Number)?.toLong() ?: 0L,
        householdNotified = raw?.get("householdNotified") as? Boolean ?: false,
        notice = contractRawMap(raw?.get("notice"))?.let { nested -> decodeHouseholdNoticeDto(nested) },
        newlyConfirmed = (raw?.get("newlyConfirmed") as? Number)?.toLong() ?: 0L,
    )

// ---------- requestBooking ----------

/** Nested in the `requestBooking` contract. */
data class RequestBookingArgsVisit(
    /** Optional: omitted from the payload when null. */
    val startTimeMs: Long? = null,
    /** Optional: omitted from the payload when null. */
    val date: String? = null,
    val endTimeMs: Long?,
    val serviceId: String,
    val serviceName: String,
    val priceCents: Long?,
    val timeBlockId: String?,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (startTimeMs != null) put("startTimeMs", startTimeMs)
        if (date != null) put("date", date)
        put("endTimeMs", endTimeMs)
        put("serviceId", serviceId)
        put("serviceName", serviceName)
        put("priceCents", priceCents)
        put("timeBlockId", timeBlockId)
    }
}

/** Nested in the `requestBooking` contract. */
data class RequestBookingArgsBilling(
    /** One of `new-invoice`. */
    val mode: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("mode", mode)
    }
}

/** Nested in the `requestBooking` contract. */
data class RequestBookingArgsCommunication(
    val emailConfirmation: Boolean,
    /** Optional: omitted from the payload when null. */
    val timeVisibility: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("emailConfirmation", emailConfirmation)
        if (timeVisibility != null) put("timeVisibility", timeVisibility)
    }
}

/** Request payload for the `requestBooking` callable. */
data class RequestBookingArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    /** Optional: omitted from the payload when null. */
    val idempotencyKey: String? = null,
    /** Optional: omitted from the payload when null. */
    val kinIds: List<String>? = null,
    /** Optional: omitted from the payload when null. */
    val notes: String? = null,
    /**
     * One of `individual`, `weekly`.
     * Optional: omitted from the payload when null.
     */
    val pattern: String? = null,
    /** Optional: omitted from the payload when null. */
    val weeklyDays: List<Long>? = null,
    /** Optional: omitted from the payload when null. */
    val visits: List<RequestBookingArgsVisit>? = null,
    /** Optional: omitted from the payload when null. */
    val billing: RequestBookingArgsBilling? = null,
    /** Optional: omitted from the payload when null. */
    val communication: RequestBookingArgsCommunication? = null,
    /** Optional: omitted from the payload when null. */
    val serviceType: String? = null,
    /** Optional: omitted from the payload when null. */
    val title: String? = null,
    /** Optional: omitted from the payload when null. */
    val startTimeMs: Long? = null,
    /** Optional: omitted from the payload when null. */
    val endTimeMs: Long? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        if (idempotencyKey != null) put("idempotencyKey", idempotencyKey)
        if (kinIds != null) put("kinIds", kinIds)
        if (notes != null) put("notes", notes)
        if (pattern != null) put("pattern", pattern)
        if (weeklyDays != null) put("weeklyDays", weeklyDays)
        if (visits != null) put("visits", visits.map { it.toPayload() })
        if (billing != null) put("billing", billing.toPayload())
        if (communication != null) put("communication", communication.toPayload())
        if (serviceType != null) put("serviceType", serviceType)
        if (title != null) put("title", title)
        if (startTimeMs != null) put("startTimeMs", startTimeMs)
        if (endTimeMs != null) put("endTimeMs", endTimeMs)
    }
}

/** Response from the `requestBooking` callable. */
data class RequestBookingResult(
    val batchId: String,
    val bookingIds: List<String>,
    val bookingId: String,
    val envelope: GetMyBookingsResultEnvelope?,
)

/**
 * Fail-soft decode of `RequestBookingResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRequestBookingResult(raw: Map<String, Any?>?): RequestBookingResult =
    RequestBookingResult(
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        bookingIds = (raw?.get("bookingIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        bookingId = (raw?.get("bookingId") as? String).orEmpty(),
        envelope = contractRawMap(raw?.get("envelope"))?.let { nested -> decodeGetMyBookingsResultEnvelope(nested) },
    )

// ---------- requestBookingCancellation ----------

/** Request payload for the `requestBookingCancellation` callable. */
data class RequestBookingCancellationArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    val batchId: String,
    val visitId: String,
    /** Optional: omitted from the payload when null. */
    val reason: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        put("batchId", batchId)
        put("visitId", visitId)
        if (reason != null) put("reason", reason)
    }
}

/** Response from the `requestBookingCancellation` callable. */
data class RequestBookingCancellationResult(
    val ok: Boolean,
    val visitId: String,
    val alreadyPending: Boolean,
    val visit: GetMyBookingsResultLiveVisit?,
)

/**
 * Fail-soft decode of `RequestBookingCancellationResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRequestBookingCancellationResult(raw: Map<String, Any?>?): RequestBookingCancellationResult =
    RequestBookingCancellationResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        alreadyPending = raw?.get("alreadyPending") as? Boolean ?: false,
        visit = contractRawMap(raw?.get("visit"))?.let { nested -> decodeGetMyBookingsResultLiveVisit(nested) },
    )

// ---------- requestBookingReschedule ----------

/** Request payload for the `requestBookingReschedule` callable. */
data class RequestBookingRescheduleArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    val batchId: String,
    val visitId: String,
    val proposedStartTimeMs: Long,
    /** Optional: omitted from the payload when null. */
    val proposedEndTimeMs: Long? = null,
    /** Optional: omitted from the payload when null. */
    val timeBlockId: String? = null,
    /** Optional: omitted from the payload when null. */
    val reason: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        put("batchId", batchId)
        put("visitId", visitId)
        put("proposedStartTimeMs", proposedStartTimeMs)
        if (proposedEndTimeMs != null) put("proposedEndTimeMs", proposedEndTimeMs)
        if (timeBlockId != null) put("timeBlockId", timeBlockId)
        if (reason != null) put("reason", reason)
    }
}

/** Response from the `requestBookingReschedule` callable. */
data class RequestBookingRescheduleResult(
    val ok: Boolean,
    val visitId: String,
    val proposedStartTimeMs: Long,
    val proposedEndTimeMs: Long?,
    val visit: GetMyBookingsResultLiveVisit?,
)

/**
 * Fail-soft decode of `RequestBookingRescheduleResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRequestBookingRescheduleResult(raw: Map<String, Any?>?): RequestBookingRescheduleResult =
    RequestBookingRescheduleResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        proposedStartTimeMs = (raw?.get("proposedStartTimeMs") as? Number)?.toLong() ?: 0L,
        proposedEndTimeMs = (raw?.get("proposedEndTimeMs") as? Number)?.toLong(),
        visit = contractRawMap(raw?.get("visit"))?.let { nested -> decodeGetMyBookingsResultLiveVisit(nested) },
    )

// ---------- rescheduleBooking ----------

/** Request payload for the `rescheduleBooking` callable. */
data class RescheduleBookingArgs(
    val sessionId: String,
    val startTime: String,
    val endTime: String,
    /** Optional: omitted from the payload when null. */
    val overrideBusyConflict: Boolean? = null,
    /** Optional: omitted from the payload when null. */
    val overrideVisitConflict: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("sessionId", sessionId)
        put("startTime", startTime)
        put("endTime", endTime)
        if (overrideBusyConflict != null) put("overrideBusyConflict", overrideBusyConflict)
        if (overrideVisitConflict != null) put("overrideVisitConflict", overrideVisitConflict)
    }
}

/** Response from the `rescheduleBooking` callable. */
data class RescheduleBookingResult(
    val ok: Boolean,
    val sessionId: String,
    /** Null when the payload omits the key. */
    val notice: HouseholdNoticeDto? = null,
)

/**
 * Fail-soft decode of `RescheduleBookingResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRescheduleBookingResult(raw: Map<String, Any?>?): RescheduleBookingResult =
    RescheduleBookingResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        notice = contractRawMap(raw?.get("notice"))?.let { nested -> decodeHouseholdNoticeDto(nested) },
    )

// ---------- resolveBookingRescheduleRequest ----------

/** Request payload for the `resolveBookingRescheduleRequest` callable. */
data class ResolveBookingRescheduleRequestArgs(
    val kinfolkId: String,
    val batchId: String,
    val visitId: String,
    /** One of `accept`, `decline`. */
    val decision: String,
    /** Optional: omitted from the payload when null. */
    val note: String? = null,
    /** Optional: omitted from the payload when null. */
    val overrideBusyConflict: Boolean? = null,
    /** Optional: omitted from the payload when null. */
    val overrideVisitConflict: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("kinfolkId", kinfolkId)
        put("batchId", batchId)
        put("visitId", visitId)
        put("decision", decision)
        if (note != null) put("note", note)
        if (overrideBusyConflict != null) put("overrideBusyConflict", overrideBusyConflict)
        if (overrideVisitConflict != null) put("overrideVisitConflict", overrideVisitConflict)
    }
}

/** Response from the `resolveBookingRescheduleRequest` callable. */
data class ResolveBookingRescheduleRequestResult(
    val ok: Boolean,
    val visitId: String,
    /** One of `accept`, `decline`. `""` when the payload omits it. */
    val decision: String,
    val startTimeMs: Long?,
    val sessionUpdated: Boolean,
    /** Null when the payload omits the key. */
    val notice: HouseholdNoticeDto? = null,
)

/**
 * Fail-soft decode of `ResolveBookingRescheduleRequestResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeResolveBookingRescheduleRequestResult(raw: Map<String, Any?>?): ResolveBookingRescheduleRequestResult =
    ResolveBookingRescheduleRequestResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        decision = (raw?.get("decision") as? String).orEmpty(),
        startTimeMs = (raw?.get("startTimeMs") as? Number)?.toLong(),
        sessionUpdated = raw?.get("sessionUpdated") as? Boolean ?: false,
        notice = contractRawMap(raw?.get("notice"))?.let { nested -> decodeHouseholdNoticeDto(nested) },
    )

// ---------- listRescheduleRequests ----------

/** Request payload for the `listRescheduleRequests` callable. */
data class ListRescheduleRequestsArgs(
    /** Optional: omitted from the payload when null. */
    val limit: Long? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (limit != null) put("limit", limit)
    }
}

/** Response from the `listRescheduleRequests` callable. */
data class ListRescheduleRequestsResult(
    val requests: List<RescheduleRequestDto>,
)

/**
 * Fail-soft decode of `ListRescheduleRequestsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListRescheduleRequestsResult(raw: Map<String, Any?>?): ListRescheduleRequestsResult =
    ListRescheduleRequestsResult(
        requests = (raw?.get("requests") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeRescheduleRequestDto(nested) } },
    )

// ---------- resolveBookingCancellationRequest ----------

/** Request payload for the `resolveBookingCancellationRequest` callable. */
data class ResolveBookingCancellationRequestArgs(
    val kinfolkId: String,
    val batchId: String,
    val visitId: String,
    /** One of `accept`, `decline`. */
    val decision: String,
    /** Optional: omitted from the payload when null. */
    val note: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("kinfolkId", kinfolkId)
        put("batchId", batchId)
        put("visitId", visitId)
        put("decision", decision)
        if (note != null) put("note", note)
    }
}

/** Response from the `resolveBookingCancellationRequest` callable. */
data class ResolveBookingCancellationRequestResult(
    val ok: Boolean,
    val visitId: String,
    /** One of `accept`, `decline`. `""` when the payload omits it. */
    val decision: String,
    val status: String?,
    val sessionUpdated: Boolean,
    val rescheduleRequestClosed: Boolean,
    /** Null when the payload omits the key. */
    val notice: HouseholdNoticeDto? = null,
)

/**
 * Fail-soft decode of `ResolveBookingCancellationRequestResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeResolveBookingCancellationRequestResult(raw: Map<String, Any?>?): ResolveBookingCancellationRequestResult =
    ResolveBookingCancellationRequestResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        decision = (raw?.get("decision") as? String).orEmpty(),
        status = raw?.get("status") as? String,
        sessionUpdated = raw?.get("sessionUpdated") as? Boolean ?: false,
        rescheduleRequestClosed = raw?.get("rescheduleRequestClosed") as? Boolean ?: false,
        notice = contractRawMap(raw?.get("notice"))?.let { nested -> decodeHouseholdNoticeDto(nested) },
    )

// ---------- listCancelRequests ----------

/** Request payload for the `listCancelRequests` callable. */
data class ListCancelRequestsArgs(
    /** Optional: omitted from the payload when null. */
    val limit: Long? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (limit != null) put("limit", limit)
    }
}

/** Response from the `listCancelRequests` callable. */
data class ListCancelRequestsResult(
    val requests: List<CancelRequestDto>,
)

/**
 * Fail-soft decode of `ListCancelRequestsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListCancelRequestsResult(raw: Map<String, Any?>?): ListCancelRequestsResult =
    ListCancelRequestsResult(
        requests = (raw?.get("requests") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeCancelRequestDto(nested) } },
    )

// ---------- listPendingBookingRequests ----------

/** Request payload for the `listPendingBookingRequests` callable. */
data class ListPendingBookingRequestsArgs(
    /** Optional: omitted from the payload when null. */
    val limit: Long? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (limit != null) put("limit", limit)
    }
}

/** Nested in the `listPendingBookingRequests` contract. */
data class ListPendingBookingRequestsResultRequestVisit(
    val visitId: String,
    val serviceId: String?,
    val serviceType: String?,
    val startTimeMs: Long?,
    val startTimePending: Boolean,
    val requestedDate: String?,
    val timeBlockLabel: String?,
    val lengthMinutes: Long?,
)

/**
 * Fail-soft decode of `ListPendingBookingRequestsResultRequestVisit` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListPendingBookingRequestsResultRequestVisit(raw: Map<String, Any?>?): ListPendingBookingRequestsResultRequestVisit =
    ListPendingBookingRequestsResultRequestVisit(
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        serviceId = raw?.get("serviceId") as? String,
        serviceType = raw?.get("serviceType") as? String,
        startTimeMs = (raw?.get("startTimeMs") as? Number)?.toLong(),
        startTimePending = raw?.get("startTimePending") as? Boolean ?: false,
        requestedDate = raw?.get("requestedDate") as? String,
        timeBlockLabel = raw?.get("timeBlockLabel") as? String,
        lengthMinutes = (raw?.get("lengthMinutes") as? Number)?.toLong(),
    )

/** Nested in the `listPendingBookingRequests` contract. */
data class ListPendingBookingRequestsResultRequest(
    val kinfolkId: String,
    val batchId: String,
    val kinfolkName: String?,
    val serviceType: String?,
    val kinNames: List<String>,
    val kinIds: List<String>,
    val notes: String?,
    val visitCount: Long,
    val firstStartTimeMs: Long?,
    val lastStartTimeMs: Long?,
    val startTimeMsList: List<Long>,
    val visits: List<ListPendingBookingRequestsResultRequestVisit>,
    val requestedAtMs: Long?,
    val assignedAuntieUid: String?,
    val auntieDisplayName: String?,
)

/**
 * Fail-soft decode of `ListPendingBookingRequestsResultRequest` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListPendingBookingRequestsResultRequest(raw: Map<String, Any?>?): ListPendingBookingRequestsResultRequest =
    ListPendingBookingRequestsResultRequest(
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        kinfolkName = raw?.get("kinfolkName") as? String,
        serviceType = raw?.get("serviceType") as? String,
        kinNames = (raw?.get("kinNames") as? List<*>).orEmpty().mapNotNull { it as? String },
        kinIds = (raw?.get("kinIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        notes = raw?.get("notes") as? String,
        visitCount = (raw?.get("visitCount") as? Number)?.toLong() ?: 0L,
        firstStartTimeMs = (raw?.get("firstStartTimeMs") as? Number)?.toLong(),
        lastStartTimeMs = (raw?.get("lastStartTimeMs") as? Number)?.toLong(),
        startTimeMsList = (raw?.get("startTimeMsList") as? List<*>).orEmpty().mapNotNull { (it as? Number)?.toLong() },
        visits = (raw?.get("visits") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListPendingBookingRequestsResultRequestVisit(nested) } },
        requestedAtMs = (raw?.get("requestedAtMs") as? Number)?.toLong(),
        assignedAuntieUid = raw?.get("assignedAuntieUid") as? String,
        auntieDisplayName = raw?.get("auntieDisplayName") as? String,
    )

/** Response from the `listPendingBookingRequests` callable. */
data class ListPendingBookingRequestsResult(
    val requests: List<ListPendingBookingRequestsResultRequest>,
)

/**
 * Fail-soft decode of `ListPendingBookingRequestsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListPendingBookingRequestsResult(raw: Map<String, Any?>?): ListPendingBookingRequestsResult =
    ListPendingBookingRequestsResult(
        requests = (raw?.get("requests") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListPendingBookingRequestsResultRequest(nested) } },
    )

// ---------- listDeclinedBookingRequests ----------

/** Request payload for the `listDeclinedBookingRequests` callable. */
data class ListDeclinedBookingRequestsArgs(
    /** Optional: omitted from the payload when null. */
    val limit: Long? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (limit != null) put("limit", limit)
    }
}

/** Nested in the `listDeclinedBookingRequests` contract. */
data class ListDeclinedBookingRequestsResultVisit(
    val kinfolkId: String,
    val batchId: String,
    val visitId: String,
    val kinfolkName: String?,
    val serviceType: String?,
    val startTimeMs: Long?,
    val requestedDate: String?,
    val timeBlockLabel: String?,
    val declinedAtMs: Long?,
    val declineNote: String?,
)

/**
 * Fail-soft decode of `ListDeclinedBookingRequestsResultVisit` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListDeclinedBookingRequestsResultVisit(raw: Map<String, Any?>?): ListDeclinedBookingRequestsResultVisit =
    ListDeclinedBookingRequestsResultVisit(
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        batchId = (raw?.get("batchId") as? String).orEmpty(),
        visitId = (raw?.get("visitId") as? String).orEmpty(),
        kinfolkName = raw?.get("kinfolkName") as? String,
        serviceType = raw?.get("serviceType") as? String,
        startTimeMs = (raw?.get("startTimeMs") as? Number)?.toLong(),
        requestedDate = raw?.get("requestedDate") as? String,
        timeBlockLabel = raw?.get("timeBlockLabel") as? String,
        declinedAtMs = (raw?.get("declinedAtMs") as? Number)?.toLong(),
        declineNote = raw?.get("declineNote") as? String,
    )

/** Response from the `listDeclinedBookingRequests` callable. */
data class ListDeclinedBookingRequestsResult(
    val visits: List<ListDeclinedBookingRequestsResultVisit>,
)

/**
 * Fail-soft decode of `ListDeclinedBookingRequestsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListDeclinedBookingRequestsResult(raw: Map<String, Any?>?): ListDeclinedBookingRequestsResult =
    ListDeclinedBookingRequestsResult(
        visits = (raw?.get("visits") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListDeclinedBookingRequestsResultVisit(nested) } },
    )
