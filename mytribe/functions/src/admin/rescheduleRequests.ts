import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { z, ZodError } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { TRIBETAILS_CORS } from '../lib/cors';
import { guardCompanyHolidayConflict } from '../lib/companyHolidayConflict';
import { guardBookingBusyConflict } from '../lib/bookingBusyConflict';
import { guardVisitOverlapConflict } from '../lib/visitOverlapConflict';
import { serviceDurationsReader, storedVisitEndIso } from './approveBookingSeriesCore';
import { validateResponse } from '../lib/callableResponse';
import { householdNamesFor } from '../lib/householdNames';
import { HouseholdNoticeSchema, type HouseholdNotice } from './dispatchVisitNotification';
import {
  blockWindowText,
  CLOCK_ONLY_TIME_CONTEXT,
  officeBlockFor,
  householdTimeContextFrom,
  type HouseholdTimeContext,
} from '../lib/bookingTimeBlocks';

/**
 * The office's half of the kinfolk reschedule ask (issue #399, item 2).
 *
 * `portal/requestBookingReschedule` records a PROPOSAL on the kinCares doc and
 * changes nothing about the visit. These two callables are where a human turns
 * that proposal into a decision: `listRescheduleRequests` is the queue, and
 * `resolveBookingRescheduleRequest` accepts or declines one.
 *
 * ACCEPTING IS WHAT MOVES THE VISIT, and it moves BOTH records. The kinCares
 * doc under `families/{kinfolkId}/bookings/{batchId}` is what the portal reads;
 * the flat `kin_care_sessions/{sessionId}` row is what the admin's schedule
 * reads, and `admin/rescheduleBooking` only ever wrote the second. A visit
 * moved through that callable alone therefore still reads at its old time in
 * the portal. Accepting here writes the pair, so the household and the office
 * are looking at the same visit.
 *
 * The company-holiday guard runs on the NEW window before anything is written,
 * exactly as `admin/rescheduleBooking` guards its own. A proposal that lands on
 * a closure is refused with the guard's own message rather than accepted and
 * then discovered.
 *
 * #1100: ACCEPTING IS A FRESH SLOT REQUEST ON THE NEW WINDOW, so it runs the
 * other two guards `rescheduleBooking` runs as well, with the same override
 * flags and the same meaning: the Google busy-time guard and the visit-overlap
 * guard, each refusing by default and each overridable by the operator who has
 * been shown the clash. The visit being moved is excluded from its own overlap
 * check by its session id, as a move there is. A closure still has no override.
 */

const DECISION = z.enum(['accept', 'decline']);


/** #2422: the visit's stored Kin ids, strings only; empty when absent. */
function kinIdsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
}

export const Args = z.object({
  kinfolkId: z.string().min(1).max(200),
  batchId: z.string().min(1).max(200),
  visitId: z.string().min(1).max(200),
  decision: DECISION,
  /**
   * #700: optional on every decision, including a decline. The office does not
   * owe the household a reason; this is only the extra, custom text an
   * operator can choose to add on top of the decline the household already
   * sees.
   */
  note: z.string().trim().max(500).optional(),
  /** Admin-only escape hatch for a Google Calendar busy import. Same flag and meaning as on `rescheduleBooking`. Ignored on a decline. */
  overrideBusyConflict: z.boolean().optional(),
  /** Admin-only escape hatch for a visit already on the books. Same flag and meaning as on `rescheduleBooking`. Ignored on a decline. */
  overrideVisitConflict: z.boolean().optional(),
});

export const Result = z
  .object({
    ok: z.literal(true),
    visitId: z.string().min(1),
    decision: DECISION,
    /** The visit's start after the decision. Unchanged on a decline. */
    startTimeMs: z.number().int().nullable(),
    /** True when the flat kin_care_sessions row was moved alongside the visit. */
    sessionUpdated: z.boolean(),
    /**
     * #2919: what happened to the household's notice of this answer. An accept
     * that moves a confirmed visit sends `kincare.changed`. A decline sends
     * none: the household reads that answer on its booking.
     */
    notice: HouseholdNoticeSchema.optional(),
  })
  .strict();

export async function resolveBookingRescheduleRequestHandler(
  req: CallableRequest<unknown>,
): Promise<z.infer<typeof Result>> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  let args: z.infer<typeof Args>;
  try {
    args = Args.parse(req.data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'resolveBookingRescheduleRequest validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  const visitRef = db().doc(
    `families/${args.kinfolkId}/bookings/${args.batchId}/kinCares/${args.visitId}`,
  );
  const snap = await visitRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Visit not found.');
  const data = snap.data() as {
    status?: string;
    rescheduleRequestStatus?: string;
    rescheduleRequestedStartTime?: Timestamp | null;
    rescheduleRequestedTimeBlockId?: string | null;
    rescheduleRequestedTimeBlockLabel?: string | null;
    rescheduleRequestedEndTime?: Timestamp | null;
    startTime?: Timestamp | null;
    endTime?: Timestamp | null;
    serviceId?: string | null;
    sessionId?: string | null;
    startTimePending?: unknown;
  };

  if (data.rescheduleRequestStatus !== 'pending') {
    throw new HttpsError(
      'failed-precondition',
      'There is no reschedule request waiting on this visit.',
    );
  }

  const resolution: Record<string, unknown> = {
    rescheduleRequestStatus: args.decision === 'accept' ? 'accepted' : 'declined',
    rescheduleResolvedAt: FieldValue.serverTimestamp(),
    rescheduleResolvedByUid: uid,
    rescheduleResponseNote: args.note ?? null,
    updatedAt: FieldValue.serverTimestamp(),
  };

  const householdNotices = await import('../notifications/householdNotice.js');
  if (args.decision === 'decline') {
    await visitRef.set(resolution, { merge: true });
    await recordDecision(uid, args, null, false);
    return validateResponse('resolveBookingRescheduleRequest', Result, {
      ok: true,
      visitId: args.visitId,
      decision: args.decision,
      startTimeMs: millisOf(data.startTime),
      sessionUpdated: false,
      notice: await householdNotices.householdNoticeNotSent(args.kinfolkId, 'not_a_household_notice'),
    });
  }

  // #1098 backstop: the portal now refuses this ask on a night awaiting its
  // start time, but one written before that can still be in the queue.
  // Accepting it would give the visit a time while it still says it is
  // awaiting one. The start is set by approving the request instead.
  if (data.startTimePending === true) {
    throw new HttpsError(
      'failed-precondition',
      "This overnight's start time has not been set yet. Set it by approving the request, or decline this ask.",
    );
  }

  const newStart = data.rescheduleRequestedStartTime ?? null;
  if (!newStart) {
    throw new HttpsError(
      'failed-precondition',
      'This request carries no proposed start time, so there is nothing to move the visit to.',
    );
  }
  // #1574: the household's time was ahead when they asked (the portal refuses a
  // past proposal), but it may have passed while the ask waited. Accepting it
  // now would move the visit into the past, which stays blocked.
  if (newStart.toMillis() < Date.now()) {
    // Loaded on the refusal path only, not at file scope (#1714): see
    // coldStartImportGraph.test.ts.
    const { RESCHEDULE_ASK_PASSED_MESSAGE, RESCHEDULE_IN_PAST_CODE } = await import('../lib/pastVisit.js');
    throw new HttpsError('failed-precondition', RESCHEDULE_ASK_PASSED_MESSAGE, {
      code: RESCHEDULE_IN_PAST_CODE,
    });
  }
  // #1118: a household that sent no end still gets the visit's real length,
  // so the guards below check the whole window and the stored visit has an end.
  // The KinCare's length from the new start (the #1093 rule, shared with
  // approval) wins; failing that, the visit's current duration; failing that,
  // nothing, and the guards see the start alone as they always did.
  const newEnd = data.rescheduleRequestedEndTime ?? (await derivedEnd(data, newStart));
  const candidate = [
    { startTimeMs: newStart.toMillis(), endTimeMs: newEnd ? newEnd.toMillis() : newStart.toMillis() },
  ];
  // The flat session row this visit mirrors, by the id the mirror write below
  // uses. Resolved here as well so the overlap guard never finds the visit
  // conflicting with the window it is being moved out of.
  const sessionId =
    typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : `vis_${args.visitId}`;
  const auditContext = { kinfolkId: args.kinfolkId, visitId: args.visitId, attempt: 'reschedule_request' };
  await guardCompanyHolidayConflict({ firestore: db(), visits: candidate });
  await guardBookingBusyConflict({
    firestore: db(),
    visits: candidate,
    actorUid: uid,
    actorRole: 'AUNTIE',
    override: args.overrideBusyConflict,
    auditContext: { ...auditContext, sessionId },
  });
  await guardVisitOverlapConflict({
    firestore: db(),
    visits: candidate,
    actorUid: uid,
    actorRole: 'AUNTIE',
    excludeSessionId: sessionId,
    override: args.overrideVisitConflict,
    attempt: 'reschedule_request',
    auditContext: { ...auditContext, sessionId },
  });
  // #2919: the household is told of the move from here, so the office learns who
  // heard, on the same two conditions `onBookingsWrite` sends `kincare.changed`
  // on (a confirmed visit, a window that really changes). The stamp keeps that
  // trigger from sending it again. The same shape as `rescheduleBooking`.
  const changedFields = [
    ...(millisOf(data.startTime) !== newStart.toMillis() ? ['startTime'] : []),
    ...(newEnd && millisOf(data.endTime) !== newEnd.toMillis() ? ['endTime'] : []),
  ];
  const officeNoticeStamp =
    householdNotices.visitTellsHouseholdOfChanges(data as Record<string, unknown>) && changedFields.length > 0
      ? householdNotices.freshOfficeNoticeStamp()
      : null;
  await visitRef.set(
    {
      ...resolution,
      ...(officeNoticeStamp !== null ? { officeNoticeStamp } : {}),
      startTime: newStart,
      ...(newEnd ? { endTime: newEnd } : {}),
      // #1284: a request that carries the window the household picked moves
      // the visit's window with it, so the block it is labelled with never
      // disagrees with its new time. A request written before the field existed
      // has `undefined` here and leaves the visit's block alone.
      ...(data.rescheduleRequestedTimeBlockId !== undefined
        ? {
            timeBlockId: data.rescheduleRequestedTimeBlockId,
            timeBlockLabel: data.rescheduleRequestedTimeBlockLabel ?? null,
          }
        : {}),
    },
    { merge: true },
  );
  // Before the session write: a failure there must not leave a moved, stamped
  // visit whose notice nobody sent.
  const notice: HouseholdNotice =
    officeNoticeStamp === null
      ? await householdNotices.householdNoticeNotSent(args.kinfolkId, 'not_a_household_notice')
      : await householdNotices.sendVisitHouseholdNotice({
          key: 'kincare.changed',
          kinfolkId: args.kinfolkId,
          batchId: args.batchId,
          visitId: args.visitId,
          visit: { ...(data as Record<string, unknown>), startTime: newStart },
          officeNoticeStamp,
          extra: { changedFields },
          actorUid: uid,
          caller: 'resolveBookingRescheduleRequest',
        });

  // The flat session row the admin schedule renders, mirrored the same way
  // batchUpdateBookings and manageBookingSeries mirror status: ONLY when the
  // paired doc exists. A still-pending request that was never approved has no
  // session at all, and the id is deterministic, `vis_{visitId}`, minted by
  // approveBookingSeriesCore. The doc's own `sessionId` is preferred when it
  // carries one, because a visit created the other way round has a session id
  // that is not derived from the visit id.
  //
  // ISO strings here, Timestamps above. That is not an inconsistency to tidy:
  // `kin_care_sessions` stores ISO (see getMyBookings's isoMillis path and
  // admin/rescheduleBooking's own write) and the kinCares subcollection stores
  // Timestamps (tsMillis). Writing either shape into the other silently breaks
  // both readers.
  let sessionUpdated = false;
  const sessionRef = db().doc(`kin_care_sessions/${sessionId}`);
  const sessionSnap = await sessionRef.get();
  if (sessionSnap.exists) {
    await sessionRef.set(
      {
        startTime: newStart.toDate().toISOString(),
        ...(newEnd ? { endTime: newEnd.toDate().toISOString() } : {}),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: uid,
      },
      { merge: true },
    );
    sessionUpdated = true;
  } else {
    // Expected for a visit still in the request stage, and reported anyway:
    // the visit HAS moved for the household, so an operator whose schedule
    // still shows the old slot needs the reason findable rather than
    // mysterious. `sessionUpdated: false` says the same thing on the wire.
    logEvent({
      severity: 'info',
      function: 'resolveBookingRescheduleRequest',
      event: 'admin.reschedule.noMirrorSession',
      uid,
      extra: { kinfolkId: args.kinfolkId, visitId: args.visitId, sessionId },
    });
  }

  await recordDecision(uid, args, newStart.toMillis(), sessionUpdated);
  return validateResponse('resolveBookingRescheduleRequest', Result, {
    ok: true,
    visitId: args.visitId,
    decision: args.decision,
    startTimeMs: newStart.toMillis(),
    sessionUpdated,
    notice,
  });
}

async function derivedEnd(
  data: { startTime?: Timestamp | null; endTime?: Timestamp | null; serviceId?: string | null },
  newStart: Timestamp,
): Promise<Timestamp | null> {
  // storedVisitEndIso returns the visit's own end when it has one, which is the
  // OLD end here, so hand it the service id alone to get the length from the new start.
  const iso = await storedVisitEndIso(
    newStart.toDate().toISOString(),
    { serviceId: data.serviceId },
    serviceDurationsReader(),
  );
  if (iso) return Timestamp.fromMillis(Date.parse(iso));
  const oldStart = millisOf(data.startTime);
  const oldEnd = millisOf(data.endTime);
  if (oldStart != null && oldEnd != null && oldEnd > oldStart) {
    return Timestamp.fromMillis(newStart.toMillis() + (oldEnd - oldStart));
  }
  return null;
}
async function recordDecision(
  uid: string,
  args: z.infer<typeof Args>,
  startTimeMs: number | null,
  sessionUpdated: boolean,
): Promise<void> {
  await writeAuditEntry({
    status: 'SUCCESS',
    event: AUDIT_EVENTS.RESCHEDULE_BOOKING,
    severity: 'info',
    actorRole: 'AUNTIE',
    actorUid: uid,
    targetCollection: `families/${args.kinfolkId}/bookings/${args.batchId}/kinCares`,
    description: `Operator ${args.decision === 'accept' ? 'accepted' : 'declined'} a kinfolk reschedule request`,
    payload: {
      kinfolkId: args.kinfolkId,
      batchId: args.batchId,
      visitId: args.visitId,
      decision: args.decision,
      note: args.note ?? null,
      startTimeMs,
      sessionUpdated,
    },
  }).catch((err) => {
    logEvent({
      severity: 'warn',
      function: 'resolveBookingRescheduleRequest',
      event: 'audit.write.failed',
      uid,
      errorMessage: (err as Error)?.message,
    });
  });

  logEvent({
    severity: 'info',
    function: 'resolveBookingRescheduleRequest',
    event: 'admin.booking.reschedule_resolved',
    uid,
    extra: { kinfolkId: args.kinfolkId, visitId: args.visitId, decision: args.decision },
  });
}

// ── The queue ────────────────────────────────────────────────────────────────

export const ListArgs = z.object({
  /** Cap on rows returned. The queue is a to-do list, not a report. */
  limit: z.number().int().min(1).max(100).optional(),
});

export const RescheduleRequestDto = z
  .object({
    kinfolkId: z.string().min(1),
    batchId: z.string().min(1),
    visitId: z.string().min(1),
    /** #1577: the household asking, from `families/{kinfolkId}.displayName`. Null when unreadable. */
    kinfolkName: z.string().nullable(),
    title: z.string().nullable(),
    serviceType: z.string().nullable(),
    kinNames: z.array(z.string()),
    /**
     * #2422: the visit's Kin ids. A Kin with no name on file adds an id and no
     * name, so a client counts the ids it has no name for from these.
     */
    kinIds: z.array(z.string()),
    status: z.string().nullable(),
    currentStartTimeMs: z.number().int().nullable(),
    currentEndTimeMs: z.number().int().nullable(),
    proposedStartTimeMs: z.number().int().nullable(),
    proposedEndTimeMs: z.number().int().nullable(),
    /**
     * #1920: the Time Block window each time falls in, as `blockWindowText`
     * words it ("Midday (11 AM to 3 PM)"). #2906: the office reads it beside
     * the clock, so it is null when the time is outside every block
     * (`officeBlockFor`), and in Exact times mode or for a start-time KinCare.
     */
    currentWindow: z.string().nullable(),
    proposedWindow: z.string().nullable(),
    reason: z.string().nullable(),
    requestedAtMs: z.number().int().nullable(),
  })
  .strict();

export const ListResult = z
  .object({
    requests: z.array(RescheduleRequestDto),
  })
  .strict();

/**
 * Every visit with a reschedule ask still waiting on a decision.
 *
 * A collection-group query, because the requests live one per household under
 * `families/{kinfolkId}/bookings/{batchId}/kinCares` and the office needs them
 * in one list. Ordered oldest first: the household that has been waiting
 * longest is the one to answer.
 */
export async function listRescheduleRequestsHandler(
  req: CallableRequest<unknown>,
): Promise<z.infer<typeof ListResult>> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  let args: z.infer<typeof ListArgs>;
  try {
    args = ListArgs.parse(req.data ?? {});
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'listRescheduleRequests validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  const [snap, settingsSnap] = await Promise.all([
    db()
      .collectionGroup('kinCares')
      .where('rescheduleRequestStatus', '==', 'pending')
      .orderBy('rescheduleRequestedAt', 'asc')
      .limit(args.limit ?? 50)
      .get(),
    db()
      .collection('business_settings')
      .doc('business_settings')
      .get()
      .catch(() => null),
  ]);
  // #1920: an unreadable settings doc shows every time by the clock, as the portal does.
  const time: HouseholdTimeContext = settingsSnap ? householdTimeContextFrom(settingsSnap.data() ?? {}) : CLOCK_ONLY_TIME_CONTEXT;

  const rows = snap.docs
    .map((doc) => {
      const path = doc.ref.path.split('/');
      // families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}
      const kinfolkId = path[1] ?? '';
      const batchId = path[3] ?? '';
      if (!kinfolkId || !batchId) return null;
      const d = doc.data() as Record<string, unknown>;
      return {
        kinfolkId,
        batchId,
        visitId: doc.id,
        title: stringOrNull(d['title']),
        serviceType: stringOrNull(d['serviceType']),
        kinNames: Array.isArray(d['kinNames']) ? (d['kinNames'] as string[]) : [],
        kinIds: kinIdsOf(d['kinIds']),
        status: stringOrNull(d['status']),
        currentStartTimeMs: millisOf(d['startTime'] as Timestamp | null | undefined),
        currentEndTimeMs: millisOf(d['endTime'] as Timestamp | null | undefined),
        proposedStartTimeMs: millisOf(d['rescheduleRequestedStartTime'] as Timestamp | null | undefined),
        proposedEndTimeMs: millisOf(d['rescheduleRequestedEndTime'] as Timestamp | null | undefined),
        currentWindow: windowOf(time, millisOf(d['startTime'] as Timestamp | null | undefined), d['timeBlockId'], d['serviceId']),
        proposedWindow: windowOf(
          time,
          millisOf(d['rescheduleRequestedStartTime'] as Timestamp | null | undefined),
          d['rescheduleRequestedTimeBlockId'],
          d['serviceId'],
        ),
        reason: stringOrNull(d['rescheduleRequestReason']),
        requestedAtMs: millisOf(d['rescheduleRequestedAt'] as Timestamp | null | undefined),
      };
    })
    .filter((r): r is Omit<z.infer<typeof RescheduleRequestDto>, 'kinfolkName'> => r !== null);
  // #1577: name the household on every row, one family read per household.
  const names = await householdNamesFor(rows.map((r) => r.kinfolkId));
  const requests = rows.map((r) => ({ ...r, kinfolkName: names.get(r.kinfolkId) ?? null }));

  logEvent({
    severity: 'info',
    function: 'listRescheduleRequests',
    event: 'admin.reschedule.queue.read',
    uid,
    extra: { count: requests.length },
  });
  return validateResponse('listRescheduleRequests', ListResult, { requests });
}

/** The block window one time falls in, or null when the office reads the clock alone (#2906). */
function windowOf(time: HouseholdTimeContext, startTimeMs: number | null, timeBlockId: unknown, serviceId: unknown): string | null {
  const block = officeBlockFor({ startTimeMs, timeBlockId, serviceId }, time.policy, time.timeZone);
  return block ? blockWindowText(block) : null;
}
function millisOf(v: { toMillis?: () => number } | null | undefined): number | null {
  const ms = v?.toMillis?.();
  return typeof ms === 'number' ? ms : null;
}

function stringOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

export const resolveBookingRescheduleRequest = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('resolveBookingRescheduleRequest', resolveBookingRescheduleRequestHandler),
);

export const listRescheduleRequests = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('listRescheduleRequests', listRescheduleRequestsHandler),
);
