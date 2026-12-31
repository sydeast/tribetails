import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { z, ZodError } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { TRIBETAILS_CORS } from '../lib/cors';
import { approveBookingSeriesCore, linkedSessionId } from './approveBookingSeriesCore';
import { validateResponse } from '../lib/callableResponse';
import { HouseholdNoticeSchema, type HouseholdNotice } from './dispatchVisitNotification';

/**
 * 1G (Decision 11): series-level approve/cancel on the parent booking envelope.
 *
 * A recurring/grouped request is stored as ONE parent doc
 * `families/{kinfolkId}/bookings/{batchId}` (written by requestBooking) owning N
 * `kinCares/{visitId}` children. This callable approves or cancels the WHOLE
 * series at once: it flips every child visit's status and rolls the envelope
 * status + counts in a single transaction, so an admin never has to act on each
 * visit individually. Audit-bound server-side (matches triageOrphanReport).
 */
export const Args = z.object({
  action: z.enum(['APPROVE', 'CANCEL']),
  kinfolkId: z.string().min(1).max(120),
  batchId: z.string().min(1).max(120),
  /**
   * The office's words to the household with its answer, shown to them on the
   * booking and in the answer's notice.
   *
   * CANCEL (#533): why the office could not take a request. Only reaches them
   * when CANCEL is DECLINING a request that was never confirmed; cancelling an
   * already-approved series is a different event and carries no note.
   *
   * APPROVE (#2030): what the office adds when it books the request. Stamped on
   * each visit this approval newly confirms (`requestAcceptNote`) and carried
   * on the one confirmation. Before #2030 the admin's "Note for the household"
   * box was dropped on the client and never sent.
   */
  note: z.string().trim().max(500).optional(),
  /**
   * #1098, APPROVE only: the start the operator chose for each visit that is
   * awaiting one (an Overnight requested as a night), keyed by kinCares visit
   * id, as epoch milliseconds. Every such visit needs one or the approval is
   * refused whole; a time for a visit that is not awaiting one is ignored.
   */
  startTimes: z.record(z.string().min(1), z.number().int().positive()).optional(),
  /** APPROVE only. Same flag and meaning as on `rescheduleBooking`, for the visits whose start is set here. */
  overrideBusyConflict: z.boolean().optional(),
  /** APPROVE only. Same flag and meaning as on `rescheduleBooking`. See `lib/visitOverlapConflict.ts`. */
  overrideVisitConflict: z.boolean().optional(),
});

export const Result = z
  .object({
    ok: z.literal(true),
    action: z.enum(['APPROVE', 'CANCEL']),
    batchId: z.string().min(1),
    affectedVisits: z.number().int().nonnegative(),
    /** Sessions created on APPROVE (idempotent: a re-approve creates 0). */
    sessionsCreated: z.number().int().nonnegative(),
    /** Visits whose write failed and were skipped (fail-loud; 0 = full success). */
    failedVisits: z.number().int().nonnegative(),
    /**
     * #536: whether the ONE envelope-level message to the household actually
     * went out. On APPROVE that is `kincare.booking.confirm`; on a CANCEL that
     * is DECLINING a request it is `kincare.request.declined`. False on a
     * cancellation of an already-booked series, which is answered per visit by
     * `onBookingsWrite` instead and has no envelope-level message at all.
     *
     * The admin surfaces used to assert this in their toast rather than read it,
     * and a request sitting on the schedule with the household not knowing is
     * exactly what an operator needs to be told, because the fix is to phone
     * them.
     */
    householdNotified: z.boolean(),
    /**
     * #2919: what happened to that message: who was told and how, or why
     * nobody was (notices to households off, turned off for them, no portal
     * account, the send failed). Absent when this call sent none: a partial
     * failure, a re-approve, or a cancel of an already-booked series.
     * `householdNotified` above is this field's `told`, kept for installed clients.
     */
    notice: HouseholdNoticeSchema.optional(),
    /**
     * #536: visits this call actually moved into `confirmed`. Zero on a
     * re-approve of something already booked, so the toast can say "nothing
     * changed" instead of claiming a fresh booking. Always 0 on CANCEL.
     */
    newlyConfirmed: z.number().int().nonnegative(),
  })
  .strict();

export async function manageBookingSeriesHandler(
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
      throw new HttpsError('invalid-argument', 'manageBookingSeries validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  // APPROVE: delegate to the shared core (also used by requestBooking's
  // auto-confirm path). It creates sessions, rolls the envelope, and audits.
  if (args.action === 'APPROVE') {
    const r = await approveBookingSeriesCore({
      kinfolkId: args.kinfolkId,
      batchId: args.batchId,
      actorUid: uid,
      actorRole: 'AUNTIE',
      startTimes: args.startTimes,
      overrideBusyConflict: args.overrideBusyConflict,
      overrideVisitConflict: args.overrideVisitConflict,
      householdNote: args.note,
    });
    if (!r.found) {
      throw new HttpsError('not-found', `Booking series '${args.batchId}' not found.`);
    }
    return validateResponse('manageBookingSeries', Result, {
      ok: true,
      action: 'APPROVE',
      batchId: args.batchId,
      affectedVisits: r.affectedVisits,
      sessionsCreated: r.sessionsCreated,
      failedVisits: r.failedVisits,
      householdNotified: r.householdNotified,
      newlyConfirmed: r.newlyConfirmed,
      ...(r.notice !== null ? { notice: r.notice } : {}),
    });
  }

  // CANCEL path: flip every child to 'cancelled' and cancel its linked session.
  const parentRef = db().doc(`families/${args.kinfolkId}/bookings/${args.batchId}`);
  const parentSnap = await parentRef.get();
  if (!parentSnap.exists) {
    throw new HttpsError('not-found', `Booking series '${args.batchId}' not found.`);
  }

  // CANCEL is dual-use, and the two uses owe the household DIFFERENT news.
  // Declining a request that was never confirmed is not "your visits were
  // cancelled" -- those visits were never on their schedule. Cancelling an
  // already-approved series is. Read the envelope's status BEFORE the loop
  // flips it, because afterwards both cases look identical.
  const envelope = parentSnap.data() as Record<string, unknown> | undefined;
  const isDecliningRequest = envelope?.['envelopeStatus'] === 'requested';

  const childSnap = await parentRef.collection('kinCares').get();
  const childIds = childSnap.docs.map((d) => d.id);
  const declinedStartMs = childSnap.docs
    .map((d) => (d.data() as Record<string, unknown>)['startTime'] as { toMillis?: () => number } | undefined)
    .map((t) => t?.toMillis?.())
    .filter((ms): ms is number => typeof ms === 'number')
    .sort((a, b) => a - b);
  // #1098: a night the operator never set a time for has no start instant, so
  // the list above drops it. Its requested date is what the household asked
  // for, and the decline names it.
  const declinedPendingDates = childSnap.docs
    .map((d) => d.data() as Record<string, unknown>)
    .filter((d) => d['startTimePending'] === true && typeof d['requestedDate'] === 'string')
    .map((d) => d['requestedDate'] as string)
    .sort();

  let failedVisits = 0;
  // Each visit is isolated in try/catch so one bad visit can't abort the series
  // (we still roll the envelope + audit with the actual cancelled count).
  for (const doc of childSnap.docs) {
    const id = doc.id;
    const childRef = parentRef.collection('kinCares').doc(id);
    const sessionRef = db()
      .collection('kin_care_sessions')
      .doc(linkedSessionId(id, (doc.data() as Record<string, unknown>)['sessionId']));
    try {
      await childRef.set(
        {
          status: 'cancelled',
          updatedAt: FieldValue.serverTimestamp(),
          // #533: mark WHY this visit was cancelled, so onBookingsWrite can tell
          // a declined request apart from a genuine cancellation. Inferring it
          // from `requested -> cancelled` is not enough: a household may ask to
          // cancel a still-requested visit (portal CANCELABLE admits
          // `requested`), and ACCEPTING that ask makes the same transition while
          // owing them the opposite message.
          ...(isDecliningRequest
            ? {
                requestDeclinedAt: FieldValue.serverTimestamp(),
                requestDeclineNote: args.note ?? null,
                // #2030: who answered, so the household's booking page can
                // say who the note is from (by staff display name, never an email).
                requestDeclinedBy: uid,
              }
            : {}),
        },
        { merge: true },
      );
      const linked = await sessionRef.get();
      if (linked.exists) {
        await sessionRef.set({ status: 'CANCELLED', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
    } catch (err) {
      failedVisits += 1;
      logEvent({
        severity: 'error', function: 'manageBookingSeries', event: 'visit.failed',
        uid, extra: { batchId: args.batchId, visitId: id, action: 'CANCEL', err: (err as Error)?.message },
      });
    }
  }

  const succeeded = childIds.length - failedVisits;
  await parentRef.set(
    {
      // Only mark the whole envelope cancelled when every visit succeeded; a partial
      // failure leaves it 'requested' so the admin retries (no false 'done').
      envelopeStatus: failedVisits === 0 ? 'cancelled' : 'requested',
      cancelledCount: succeeded,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: uid,
      // #536: release the confirmation claim. `approveBookingSeriesCore` sets
      // `confirmNotifiedAtMs` so a retried or double-clicked approval cannot
      // send twice, and that claim has to end when the series stops being
      // confirmed. Approving a cancelled series again IS a new answer and the
      // household is owed it; leaving the claim in place would swallow it.
      confirmNotifiedAtMs: FieldValue.delete(),
    },
    { merge: true },
  );

  await writeAuditEntry({
    // Same shape as batchUpdateBookings (A4 audit follow-up): a series with
    // any failed visit did not fully do what it was asked, so it's audited
    // as FAILURE, not SUCCESS, even though counts also live in the payload.
    status: failedVisits === 0 ? 'SUCCESS' : 'FAILURE',
    event: AUDIT_EVENTS.CANCEL_BOOKING_SERIES,
    severity: failedVisits > 0 ? 'warn' : 'info',
    actorRole: 'AUNTIE',
    actorUid: uid,
    // #1818: words. With none the line read "CANCEL_BOOKING_SERIES uid=<id>".
    description: (await import('../lib/activityWords.js')).bookingSeriesCancelledWords(succeeded, failedVisits),
    payload: { kinfolkId: args.kinfolkId, batchId: args.batchId, affectedVisits: succeeded, failedVisits, sessionsCreated: 0 },
  });

  logEvent({
    severity: failedVisits > 0 ? 'warn' : 'info',
    function: 'manageBookingSeries',
    event: 'admin.bookingSeries.cancelled',
    uid,
    extra: { batchId: args.batchId, affectedVisits: succeeded, failedVisits },
  });

  // #533: the household hears the answer to their request. ONE dispatch for the
  // whole envelope, on the #532 grain, and only when this CANCEL was a decline.
  // Dispatched here rather than from a trigger because envelope-status writes
  // come from this callable AND from onKinCareRollup, so a trigger would either
  // double-fire or need a flag to tell the two apart. Both admin clients call
  // this callable, so Android's deny path is covered by the same line.
  //
  // `failedVisits === 0` is what keeps this ONE notification rather than one per
  // attempt. A partial failure deliberately leaves the envelope `requested` so
  // the admin can retry (see the parent write above), which means the retry
  // would read `isDecliningRequest` as true a second time and send a second
  // decline. That is #532's defect on the deny path. It also stops us telling a
  // household their request was declined while it is still sitting there
  // retryable: the decision has not actually been carried out yet.
  // #536: reported back to the operator, not merely logged. Their toast used to
  // assert the household had been told; a decline that never reached anybody is
  // the same silence #533 exists to end, one step later.
  //
  // #2919: and read off the send, not assumed from it. A copy held by the
  // household-notices switch returns normally, so "it did not throw" reported
  // a household as told when nothing had been written. `sendHouseholdNotice`
  // never throws: the decision already succeeded and is audited, so a failed
  // notice is logged and named in the result, never rolled back into it.
  let notice: HouseholdNotice | null = null;
  if (isDecliningRequest && failedVisits === 0) {
    const { sendHouseholdNotice } = await import('../notifications/householdNotice.js');
    notice = await sendHouseholdNotice(
      args.kinfolkId,
      {
        key: 'kincare.request.declined',
        data: {
          kinfolkId: args.kinfolkId,
          batchId: args.batchId,
          bookingId: args.batchId,
          serviceName: envelope?.['serviceName'] ?? null,
          startTimeMs: declinedStartMs[0] ?? null,
          startTimeMsList: declinedStartMs,
          requestedDateList: declinedPendingDates,
          visitCount: declinedStartMs.length + declinedPendingDates.length,
          note: args.note ?? null,
        },
        targetType: 'booking',
        targetId: args.batchId,
      },
      'manageBookingSeries',
    );
  }

  return validateResponse('manageBookingSeries', Result, {
    ok: true,
    action: args.action,
    batchId: args.batchId,
    affectedVisits: succeeded,
    sessionsCreated: 0,
    failedVisits,
    householdNotified: notice?.told === true,
    ...(notice !== null ? { notice } : {}),
    // A cancel confirms nothing, ever.
    newlyConfirmed: 0,
  });
}

export const manageBookingSeries = onCall(
  {
    region: 'us-central1',
    cors: TRIBETAILS_CORS,
    // AUNTIE_OPERATOR_UIDS arrived with #536. The APPROVE path now dispatches
    // `kincare.booking.confirm`, whose `secondaryResolver` is `businessAdmins`,
    // and `lib/businessAdmins` can only self-heal an empty
    // `businessSettings/admins` roster from this secret inside a function that
    // BINDS it -- a function without the binding sees `undefined` and no error.
    // It was bound on `onBookingsWrite`, which is exactly where that dispatch
    // used to live, so moving the dispatch has to move the binding with it.
    secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'],
  },
  wrapAdminCallable('manageBookingSeries', manageBookingSeriesHandler),
);
