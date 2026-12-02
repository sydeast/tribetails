package com.tribetails.auntieos.ui.admin.scheduling

// ─────────────────────────────────────────────────────────────────────────────
// Pure-helper layer for the Assigned Auntie gate. Mirrors web
// BookingDetailModal's isEnvelopeVisit + NO_ENVELOPE_ASSIGN.
//
// Assignment is written to the MyTribe kinCare visit doc at
// families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}, and is never
// mirrored onto the flat kin_care_sessions row. A session created ad hoc rather
// than by approving a booking request carries none of those ids, so there is no
// doc to assign against.
//
// The screen used to respond to that by rendering nothing at all. An operator
// then had no way to tell "nobody is assigned yet" from "this visit can never be
// assigned", which is the same class of silent-omission defect the web port
// exists to close. The control now renders disabled, with the reason.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * #2555: true when the owner opening this visit should ask the server for its
 * staffing record: it has none yet, is not cancelled, and has an id. An Auntie
 * never asks.
 */
internal fun shouldEnsureStaffingRecord(
    sessionId: String?,
    kinfolkId: String?,
    batchId: String?,
    visitId: String?,
    status: String?,
    isAuntie: Boolean,
): Boolean =
    !isAuntie && !sessionId.isNullOrBlank() && !isCancelledVisitStatus(status) &&
        !canAssignAuntie(kinfolkId, batchId, visitId)

/** #2555: shown while an older visit's staffing record is being made. */
internal const val STAFFING_RECORD_PENDING_LINE = "Setting up staffing for this visit..."

/** True when the session carries every id the assignAuntie callable needs. */
internal fun canAssignAuntie(kinfolkId: String?, batchId: String?, visitId: String?): Boolean =
    !kinfolkId.isNullOrBlank() && !batchId.isNullOrBlank() && !visitId.isNullOrBlank()

/**
 * #1941: a cancelled visit is off the books, so its Staffing is read-only, like
 * its actions and its reschedule. Both spellings, and the server's REJECTED
 * alias (`normalizeBookingStatus`). The assignAuntie callable refuses it too.
 */
internal fun isCancelledVisitStatus(status: String?): Boolean =
    status?.trim()?.uppercase() in setOf("CANCELLED", "CANCELED", "REJECTED")

/** Said in place of the controls on a cancelled visit. */
internal const val CANCELLED_VISIT_ASSIGN_LINE = "This visit is cancelled, so its Auntie can no longer change."

/** Shown beside the disabled control. Says why, not just that it is off. */
internal fun assignUnavailableReason(): String =
    "Only a visit that came from a booking request can have an Auntie assigned here. " +
        "This visit was added to the calendar directly."
