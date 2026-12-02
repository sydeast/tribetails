import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { call } from '../lib/fns';
import { COMPLETE_OWNER_ONLY } from '../lib/completeRule';
import { householdNoticeOf, type HouseholdNotice } from '../lib/householdNoticeWords';
import type {
  AddBookingNoteArgs,
  AddBookingNoteResult,
  AddInternalBookingNoteArgs,
  AddInternalBookingNoteResult,
  BatchUpdateBookingsArgs,
  BatchUpdateBookingsResult,
  CreateMultiDateBookingRequestArgs,
  CreateMultiDateBookingRequestResult,
  ListVisitInternalNotesArgs,
  ListVisitInternalNotesResult,
  RescheduleBookingArgs,
  RescheduleBookingResult,
} from '../contracts/bookingContracts.generated';

/**
 * `createMultiDateBookingRequest`, `batchUpdateBookings`, `rescheduleBooking`,
 * `addBookingNote` and `addInternalBookingNote` are typed against
 * `contracts/bookingContracts.generated.ts` (ADR-0001), not against a hand
 * transcription of their Zod schemas. `transitionBookingStatus` and
 * `assignAuntie` are not in that registry yet, so they keep their own local
 * types below.
 *
 * The write half of the `kin_care_sessions` surface Bookings.tsx / api/bookings.ts
 * only reads. Every write below is now a CALLABLE. The one direct client patch
 * this module used to make is gone (see 1), and `firestore.rules` no longer
 * permits it, so nothing here can drift back into an unaudited write by
 * accident. The three groups differ by what they act on, not by transport:
 *
 *   1. CALLABLE, STATUS TRANSITIONS (transitionBookingStatus, and the four
 *      named wrappers below). AS OF A3 THIS IS A CALLABLE AND NOT A DIRECT
 *      WRITE, and the change is the point of that PR.
 *
 *      It used to be `updateDoc(doc(db, 'kin_care_sessions', id), { status })`
 *      straight from the browser, authorized by nothing but
 *      `firestore.rules`'s `isAuntie()` grant on this collection, and ported
 *      that way because the wasm reference wrote it that way
 *      (`FirestoreInterop.wasmJs.kt:968/977`, `KinCareSessionsScreen.kt:716/724`).
 *      A faithful port of an unaudited write is still an unaudited write: any
 *      status could be set from any status, and `activity_log` recorded none
 *      of it, on the one surface that decides whether a visit happened and
 *      therefore whether it is billable.
 *
 *      `MyTribe/functions/src/admin/transitionBookingStatus.ts` now owns it:
 *      admin-claim gated, zod-validated, a real state machine over the allowed
 *      transitions (`functions/src/lib/bookingTransitions.ts`), and
 *      `writeAuditEntry` on every path INCLUDING the refusals. The server also
 *      stamps `updatedAt`/`updatedBy`, which the bare client patches never did.
 *
 *   2. CALLABLE, RESCHEDULE (rescheduleBooking below). Confirmed against
 *      MyTribe/functions/src/admin/rescheduleBooking.ts: a server-bound onCall
 *      that reads `kin_care_sessions/{sessionId}` first (404 if absent), writes
 *      `{startTime, endTime, updatedAt, updatedBy}`, and audits the before/after
 *      window (AUDIT_EVENTS.RESCHEDULE_BOOKING). Reschedule goes through the
 *      callable (not a direct client patch) because it is the one write on this
 *      doc the backend wraps with its own audited before/after read, shared by
 *      both Schedule's drag-to-reschedule and this screen's Reschedule action.
 *
 *   3. CALLABLE, ON THE ENVELOPE VISIT DOC (assignAuntie / addBookingNote /
 *      addInternalBookingNote at the foot of this file, added for the Schedule
 *      booking detail sheet). These act on
 *      `families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}`, NOT on the
 *      flat `kin_care_sessions` row, because that is where the assignment and
 *      both note subcollections actually live. A session only reaches them when
 *      it carries the `kinCareBatchId`/`kinCareVisitId` back-references
 *      `approveBookingSeriesCore.ts` stamps; see `getVisitAssignment`.
 *
 * STILL OUT OF SCOPE for the Bookings LIST: `manageBookingSeries`
 * (MyTribe/functions/src/admin/manageBookingSeries.ts). It acts on the SEPARATE
 * nested booking-envelope model (`families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}`),
 * the wasm's "Incoming requests" panel, not the flat `kin_care_sessions` rows this
 * screen lists, so it would not act on the row BookingActions.tsx is showing.
 *
 * `batchUpdateBookings` (added below) carried that same note until the
 * Notifications feed gained quick actions. It still targets the envelope model,
 * NOT `kin_care_sessions`, and it still must not be wired into this screen's row
 * actions for exactly the reason above. It lives here because this is the
 * bookings write module and a second copy elsewhere would be worse; its one
 * caller is the Notifications row's Approve/Deny, whose `targetId` comes from a
 * booking-request notification and IS an envelope visit id.
 */

/**
 * The four transitions `transitionBookingStatus` accepts. Mirrors the server's
 * `BOOKING_ACTIONS` (`functions/src/lib/bookingTransitions.ts`), frozen against
 * drift by `functions/test/callableContract.test.ts`.
 */
export type BookingTransitionAction = 'APPROVE' | 'REJECT' | 'CANCEL' | 'COMPLETE';

export interface TransitionBookingStatusResult {
  ok: true;
  sessionId: string;
  action: BookingTransitionAction;
  /** The status the row held before the call. Equal to `status` on a no-op. */
  from: string;
  /** The status the row holds now. */
  status: string;
  /** False when the row was already in the target status and nothing was written. */
  changed: boolean;
  /** #1838: on a CANCEL that changed something, what the household was told. */
  notice?: HouseholdNotice;
}

interface TransitionBookingStatusArgs {
  sessionId: string;
  action: BookingTransitionAction;
  completedAt?: string;
  reason?: string;
  /** APPROVE only (#1145): go past a Google busy block / another visit. */
  overrideBusyConflict?: boolean;
  overrideVisitConflict?: boolean;
}

/**
 * The shared primitive every named action below is built from: one call to the
 * `transitionBookingStatus` admin callable.
 *
 * THE STATE MACHINE IS SERVER-SIDE AND THIS FUNCTION DOES NOT SECOND-GUESS IT.
 * `BookingActions.tsx` only OFFERS the actions that apply to the state it is
 * rendering (its `actionsFor` map), which is a courtesy so the operator is not
 * shown a button that will fail; it is not the enforcement. A stale row, a
 * second operator, or a direct invocation all reach the server, which refuses
 * with `failed-precondition` and a `details.code` of `booking_transition_illegal`
 * (or `booking_status_unknown` for a row whose status it cannot read) and audits
 * the attempt either way.
 *
 * Throws (never swallows) on any callable failure, permission-denied and the
 * refusals included: per the fail-loud policy, the caller surfaces
 * `err.message` rather than this module deciding what the operator gets to see.
 *
 * ONE REFUSAL IS REWORDED (#2199, operator ruling 2026-11-14). Completing a
 * visit is the owner's: this callable is not on an Auntie's list, so the staff
 * gate refuses her with `permission-denied`. Her screens hold Complete back
 * before it gets here; if one ever gets through (a role not read yet, a stale
 * tab), she reads `COMPLETE_OWNER_ONLY`, the same sentence the held button
 * carries. The error keeps its `code`. The other three actions are untouched.
 */
export async function transitionBookingStatus(
  args: TransitionBookingStatusArgs,
): Promise<TransitionBookingStatusResult> {
  try {
    return await call<TransitionBookingStatusArgs, TransitionBookingStatusResult>('transitionBookingStatus', args);
  } catch (err) {
    if (args.action === 'COMPLETE' && isPermissionDenied(err)) {
      throw Object.assign(new Error(COMPLETE_OWNER_ONLY, { cause: err }), { code: (err as { code: string }).code });
    }
    throw err;
  }
}

function isPermissionDenied(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (code === 'permission-denied' || code.endsWith('/permission-denied'));
}

/**
 * Approves a DRAFT/PENDING request: the server moves it to SCHEDULED.
 *
 * #1145: the server checks the visit's window first, like `rescheduleBooking`.
 * A busy block or another visit refuses (`failed-precondition` with a
 * `details.code`) and can be approved over by an operator who has seen it, via
 * `overrides`, omitted on a first attempt. A closed day cannot be overridden.
 */
export async function approveBooking(
  bookingId: string,
  overrides: { visit?: boolean; busy?: boolean } = {},
): Promise<void> {
  await transitionBookingStatus({
    sessionId: bookingId,
    action: 'APPROVE',
    ...(overrides.visit === true && { overrideVisitConflict: true }),
    ...(overrides.busy === true && { overrideBusyConflict: true }),
  });
}

/**
 * Rejects a DRAFT/PENDING request: one that was NEVER approved, so no visit was
 * ever promised to the household and nothing is billable.
 *
 * Lands on the same stored `CANCELLED` as `cancelBooking` because this
 * collection has no distinct "rejected" value (the same asymmetry
 * `batchUpdateBookings.ts`'s own comment documents for its sibling model). The
 * two stay separate exports, and separate server ACTIONS, because the audit
 * entry records which one the operator chose and which status it came from, so
 * "declined a request" and "called off a promised visit" remain two different
 * events after the fact.
 */
export async function rejectBooking(bookingId: string): Promise<void> {
  await transitionBookingStatus({ sessionId: bookingId, action: 'REJECT' });
}

/**
 * Cancels an already-approved visit: SCHEDULED, or one already in flight
 * (ON_MY_WAY / ARRIVED / DEPARTED). The household was told this was happening,
 * and a partly-performed visit may still be billable. See `rejectBooking` for
 * why both land on `CANCELLED` and are still different actions.
 *
 * `reason` is optional free text; the server appends it to the session's own
 * notes as `[Booking cancelled] <reason>` and records only that one was given,
 * never the text, in the audit payload.
 */
export async function cancelBooking(bookingId: string, reason?: string): Promise<HouseholdNotice | null> {
  const res = await transitionBookingStatus({
    sessionId: bookingId,
    action: 'CANCEL',
    ...(reason !== undefined && reason.trim() !== '' ? { reason: reason.trim() } : {}),
  });
  // #1838: what the household was told, from the cancel itself. Null from a
  // server older than the field: the toast then claims nothing about them.
  return householdNoticeOf(res?.notice);
}

/**
 * Marks a visit COMPLETED. `completedAtIso` is still the CALLER's "now", not a
 * server timestamp, because every reader of this collection already parses that
 * (`lib/bookingDetailFormat.ts`, Android's `DashboardInsights.kt`) and a
 * server-stamped value would be a second, differently-skewed kind of instant on
 * one field. The server stamps its own ISO string when the caller omits it, so
 * a completed visit is never missing the field.
 */
export async function markBookingCompleted(bookingId: string, completedAtIso: string): Promise<void> {
  await transitionBookingStatus({
    sessionId: bookingId,
    action: 'COMPLETE',
    completedAt: completedAtIso,
  });
}

/**
 * createMultiDateBookingRequest (admin callable, AO-25): create a booking
 * request of one or more visits (non-consecutive dates, or a weekly recurrence
 * the caller expands into concrete visits) for a chosen household.
 *
 * IMPORTANT (disclosed, not silent): this writes the ENVELOPE model
 * (`families/{kinfolkId}/bookings/{batchId}`), the wasm "Incoming requests"
 * queue, as `envelopeStatus:'requested'`. It is a DIFFERENT collection from the
 * flat `kin_care_sessions` the Bookings LIST streams, so a created request does
 * NOT appear in that list until it is approved (approveBookingSeriesCore turns
 * an approved envelope into scheduled sessions). The create UI's success copy
 * says so. Throws (via lib/fns.call) on `not-found` (bad household) /
 * `invalid-argument` (past time, bad window) / auth errors; the caller surfaces
 * the message fail-loud.
 */
export async function createMultiDateBookingRequest(
  args: CreateMultiDateBookingRequestArgs,
): Promise<CreateMultiDateBookingRequestResult> {
  if (!args.idempotencyKey) {
    // #644: refused rather than silently sent unkeyed. The call below opts into
    // a retry on `functions/internal`, and the ONE thing that makes that safe is
    // the server deduping on this key. A caller that forgot it would get a
    // silent double booking -- the exact outcome #630 refused to risk. The key
    // is optional on `bookingSubmission` so the wizard's unit tests need not
    // invent one, which is precisely why the guard belongs HERE, on the seam
    // that turns the retry on. Same refusal as the portal's `requestBooking`.
    throw new Error(
      'createMultiDateBookingRequest needs an idempotencyKey. See lib/bookingIdempotency.ts.',
    );
  }
  return call<CreateMultiDateBookingRequestArgs, CreateMultiDateBookingRequestResult>(
    'createMultiDateBookingRequest',
    args,
    { idempotent: true },
  );
}

/**
 * The three transitions `batchUpdateBookings` accepts, aliased off the
 * generated `BatchUpdateBookingsArgs` rather than re-declared (the
 * `InvoiceState` convention in `api/invoices.ts`).
 */
export type BatchBookingAction = BatchUpdateBookingsArgs['action'];

/**
 * batchUpdateBookings (admin callable): apply ONE transition to many envelope
 * visits at once. APPROVE confirms; REJECT and CANCEL both terminate (the
 * backend has no distinct 'rejected' status, as batchUpdateBookings.ts's own
 * comment documents), and REJECT is still audited as a REJECT so the intent
 * survives in the trail.
 *
 * PARTIAL SUCCESS IS NORMAL, and the caller must read it. The handler resolves
 * each id through `collectionGroup('kinCares')` and pushes unresolvable ones
 * into `failed` rather than throwing, so a resolved promise with
 * `updated: 0, failed: [...]` is a FAILURE the operator has to see. Idempotent
 * per id: a visit already in the target status counts as updated with no write.
 */
export async function batchUpdateBookings(
  ids: string[],
  action: BatchBookingAction,
): Promise<BatchUpdateBookingsResult> {
  return call<BatchUpdateBookingsArgs, BatchUpdateBookingsResult>('batchUpdateBookings', {
    ids,
    action,
  });
}

/**
 * rescheduleBooking (admin callable): server-bound reschedule of a
 * `kin_care_sessions` doc. Matches the backend's Zod contract exactly,
 * `{ sessionId, startTime, endTime }`, both times free-text (min 1 / max 40
 * chars server-side, the same opaque-string convention `BookingEntry.startTime`
 * already documents), not a Timestamp. Throws (via lib/fns.call) on `not-found`
 * / `invalid-argument` / auth errors; the caller surfaces the message fail-loud.
 *
 * IT NOW REFUSES TWO THINGS IT USED TO ALLOW (#397 M13). The server checks the
 * NEW window against Google Calendar busy imports and against the visits already
 * on the books before it writes — two gaps that only became reachable by a
 * gesture when the Schedule grid gained drag-to-reschedule. Both refuse with
 * `failed-precondition` and a machine `details.code`, and both are overridable
 * by an operator who has been shown the clash; the company-closure refusal
 * beside them is not. `overrides` is omitted entirely on a first attempt, so the
 * wire shape is unchanged for every existing caller.
 */
export async function rescheduleBooking(
  sessionId: string,
  startTime: string,
  endTime: string,
  overrides: { visit?: boolean; busy?: boolean } = {},
): Promise<RescheduleBookingResult> {
  return call<RescheduleBookingArgs, RescheduleBookingResult>('rescheduleBooking', {
    sessionId,
    startTime,
    endTime,
    ...(overrides.visit === true && { overrideVisitConflict: true }),
    ...(overrides.busy === true && { overrideBusyConflict: true }),
  });
}

// ── Envelope visit doc: assignment + notes ───────────────────────────────────

export interface VisitAssignment {
  assignedAuntieUid: string | null;
  auntieDisplayName: string | null;
}

/**
 * Read the CANONICAL assignment straight off
 * `families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}`.
 *
 * A direct client read, not a callable, and deliberately: `firestore.rules`
 * grants `allow read: if activeMember(fid) || isAuntie()` on that doc, and no
 * `getKinCareAssignment` callable exists. Android does the same thing
 * (`AuntieRepository#getKinCareAssignment`).
 *
 * It lives next to `assignAuntie` below on purpose. The write is optimistic in
 * the UI, so this read is what the optimistic value SETTLES against; splitting
 * them across modules is how the two drift into disagreeing about which field
 * carries the name.
 *
 * NOT read off the `kin_care_sessions` row: assignment is never mirrored onto
 * that collection, so the session doc the Schedule agenda already holds cannot
 * answer this question.
 */
export async function getVisitAssignment(
  kinfolkId: string,
  batchId: string,
  visitId: string,
): Promise<VisitAssignment> {
  const snap = await getDoc(
    doc(db, 'families', kinfolkId, 'bookings', batchId, 'kinCares', visitId),
  );
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  return {
    assignedAuntieUid: typeof data.assignedAuntieUid === 'string' ? data.assignedAuntieUid : null,
    auntieDisplayName: typeof data.auntieDisplayName === 'string' ? data.auntieDisplayName : null,
  };
}

export interface AssignAuntieResult {
  ok: true;
  visitId: string;
  auntieUid: string | null;
}

/**
 * assignAuntie (admin callable): set or clear the Auntie on one KinCare visit.
 *
 * Matches the backend's Zod contract exactly:
 * `{ kinfolkId, batchId, visitId, auntieUid }` where `auntieUid` is NULLABLE,
 * not optional, so unassigning sends an explicit `null` (the server turns that
 * into a `FieldValue.delete()` on `assignedAuntieUid`). Omitting the key would
 * fail validation rather than unassign.
 *
 * The server resolves the display name from `staff/{uid}` itself and rejects an
 * unknown uid with `failed-precondition`, which is why the UI treats its own
 * optimistic name as provisional until `getVisitAssignment` confirms it.
 *
 * Throws (via lib/fns.call) on `not-found` / `failed-precondition` /
 * `invalid-argument` / auth errors; the caller reverts and surfaces the message.
 */
export async function assignAuntie(
  kinfolkId: string,
  batchId: string,
  visitId: string,
  auntieUid: string | null,
): Promise<AssignAuntieResult> {
  return call<
    { kinfolkId: string; batchId: string; visitId: string; auntieUid: string | null },
    AssignAuntieResult
  >('assignAuntie', { kinfolkId, batchId, visitId, auntieUid });
}

/** #2555: what `ensureVisitStaffingRecord` answers. */
export interface EnsureVisitStaffingRecordResult {
  ok: true;
  kinfolkId: string;
  batchId: string;
  visitId: string;
  created: boolean;
  assignedAuntieUid: string | null;
  auntieDisplayName: string | null;
}
/**
 * #2555 (operator ruling 2026-12-01): an older visit with no booking record
 * gets one on the owner's first Staffing or notes use, with the owner as its
 * Auntie. Answers with the record's ids; a visit that already has one writes
 * nothing. Refuses a cancelled visit or one not yet approved, in words.
 */
export async function ensureVisitStaffingRecord(sessionId: string): Promise<EnsureVisitStaffingRecordResult> {
  return call<{ sessionId: string }, EnsureVisitStaffingRecordResult>('ensureVisitStaffingRecord', { sessionId });
}
/**
 * addBookingNote (portal callable, staff-or-member gated): append a
 * KINFOLK-FACING note to `.../kinCares/{visitId}/notes`.
 *
 * NOTE the codebase this lives in: it is the one note verb that is NOT under
 * `functions/src/admin/`, because the household writes it too
 * (`functions/src/portal/addBookingNote.ts`). Consequences that matter here:
 *  - the SERVER enforces the 3-hour cutoff (`lib/bookingNoteCutoff.ts`),
 *    rejecting with `failed-precondition` + `{ code: 'booking_note_cutoff' }`.
 *    The client lock in `lib/bookingDetailFormat.ts` is a courtesy so the
 *    operator is not surprised; this rejection is the real gate and is
 *    surfaced verbatim.
 *  - `authorRole` is stamped from the CALLER, never sent, so an admin's note
 *    lands as `'admin'` and a household's as `'kinfolk'`.
 *
 * `batchId`+`visitId` are sent (not the legacy flat `bookingId`) so the server
 * writes under the nested visit, which is the only path the client can read
 * back; see `api/bookingNotes.ts` for the archive bug this avoids.
 */
export async function addBookingNote(
  kinfolkId: string,
  batchId: string,
  visitId: string,
  body: string,
): Promise<AddBookingNoteResult> {
  return call<AddBookingNoteArgs, AddBookingNoteResult>('addBookingNote', {
    kinfolkId,
    batchId,
    visitId,
    body: body.trim(),
  });
}

/**
 * addInternalBookingNote (admin callable): add an internal note to a visit.
 *
 * #1580: one store, two kinds. A `shared` note (the default) goes to
 * `.../kinCares/{visitId}/internalNotes`, which every staff member reads; an
 * `adminOnly` note goes to `.../adminNotes`, which rules give the owner alone.
 * Operator ruling, 2026-11-05 docket: the writer marks each note, and Aunties
 * see only shared ones. The server refuses an Auntie an admin-only note on her
 * claim.
 *
 * The visit is named either by its booking record (Bookings) or by its
 * session (Auntie Time), and both land in the same thread. The internal thread
 * has no 3-hour cutoff any more: staff notes are written during and after a
 * visit. The household thread (`addBookingNote`) keeps its cutoff.
 */
export type VisitNoteTarget =
  | { sessionId: string }
  | { kinfolkId: string; batchId: string; visitId: string };
export async function addInternalBookingNote(
  target: VisitNoteTarget,
  body: string,
  visibility: 'shared' | 'adminOnly' = 'shared',
): Promise<AddInternalBookingNoteResult> {
  return call<AddInternalBookingNoteArgs, AddInternalBookingNoteResult>('addInternalBookingNote', {
    ...target,
    body: body.trim(),
    visibility,
  });
}
/**
 * listVisitInternalNotes (admin callable, #1580): the visit's one list of
 * internal notes as the signed-in staff member may see it. The server filters
 * on the caller's claim, so an Auntie's list never carries an admin-only note,
 * and `canMarkAdminOnly` says whether to offer the mark.
 */
export async function listVisitInternalNotes(target: VisitNoteTarget): Promise<ListVisitInternalNotesResult> {
  return call<ListVisitInternalNotesArgs, ListVisitInternalNotesResult>('listVisitInternalNotes', target);
}
