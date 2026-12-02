import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { z, ZodError } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { TRIBETAILS_CORS } from '../lib/cors';
import { guardVisitOverlapConflict } from '../lib/visitOverlapConflict';
import { BlockTimeArgs } from './createBlockedTimeSlot';
import { IMPORTED_BUSY_SLOT_CODE } from './deleteBlockedTimeSlot';

/**
 * The slot to change plus the same window fields `createBlockedTimeSlot` takes,
 * checked by the same schema, so an edit can never store a window a create
 * would have refused.
 */
export const UpdateBlockedTimeSlotArgs = z
  .object({ slotId: z.string().min(1).max(120) })
  .and(BlockTimeArgs);

export interface UpdateBlockedTimeSlotResult {
  ok: true;
  slotId: string;
}

/**
 * #2025: the third half of block time. A block could be made and removed, but
 * its time or its reason could not be changed: the only way was Unblock and
 * Block time again, which loses the original author and stamp.
 *
 * Same guards as its two siblings, in the same order:
 *  - the shape is `BlockTimeArgs` (start before end, `HH:mm`, reason <= 500);
 *  - a Google Calendar mirror is refused with `imported_busy_slot`, exactly as
 *    `deleteBlockedTimeSlot` refuses it, because the next sync writes the
 *    Google event back over any edit made here;
 *  - when the client sends the epoch-ms twin, the new window is checked against
 *    the visits already booked, with the same `overrideVisitConflict` escape.
 *
 * Only the window and the reason move. `createdBy`, `createdAt`, `source` and
 * the rest of the row stay as written; `updatedAt` is stamped.
 */
export async function updateBlockedTimeSlotHandler(
  req: CallableRequest<unknown>,
): Promise<UpdateBlockedTimeSlotResult> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  let args: z.infer<typeof UpdateBlockedTimeSlotArgs>;
  try {
    args = UpdateBlockedTimeSlotArgs.parse(req.data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'updateBlockedTimeSlot validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  const ref = db().doc(`booking_time_slots/${args.slotId}`);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'That blocked time is no longer on the schedule.');
  }
  const prev = snap.data() as
    | { source?: string; date?: string; startTime?: string; endTime?: string; notes?: string }
    | undefined;

  const source = typeof prev?.source === 'string' ? prev.source : '';
  if (source !== '' && source !== 'INTERNAL_MANUAL') {
    throw new HttpsError(
      'failed-precondition',
      source === 'GOOGLE_BUSY_IMPORT'
        ? 'That busy block is a mirror of an event on the connected Google Calendar, ' +
          'so a change made here would not last: the next sync writes it back. ' +
          'Change the event in Google Calendar instead.'
        : 'That busy block was not made by hand, so it cannot be changed here.',
      { code: IMPORTED_BUSY_SLOT_CODE, source },
    );
  }

  if (args.startTimeMs !== undefined && args.endTimeMs !== undefined) {
    await guardVisitOverlapConflict({
      firestore: db(),
      visits: [{ startTimeMs: args.startTimeMs, endTimeMs: args.endTimeMs }],
      actorUid: uid,
      actorRole: 'AUNTIE',
      override: args.overrideVisitConflict,
      attempt: 'block_time_edit',
      auditContext: { slotId: args.slotId, date: args.date, startTime: args.startTime, endTime: args.endTime },
    });
  }

  await ref.update({
    date: args.date,
    startTime: args.startTime,
    endTime: args.endTime,
    notes: args.notes,
    updatedAt: new Date().toISOString(),
  });

  await writeAuditEntry({
    status: 'SUCCESS',
    event: AUDIT_EVENTS.UPDATE_BLOCKED_TIME_SLOT,
    severity: 'info',
    actorRole: 'AUNTIE',
    actorUid: uid,
    payload: {
      docId: args.slotId,
      before: {
        date: prev?.date ?? null,
        startTime: prev?.startTime ?? null,
        endTime: prev?.endTime ?? null,
        notes: prev?.notes ?? null,
      },
      date: args.date,
      startTime: args.startTime,
      endTime: args.endTime,
    },
  });

  logEvent({
    severity: 'info',
    function: 'updateBlockedTimeSlot',
    event: 'admin.timeSlot.blockEdited',
    uid,
    extra: { docId: args.slotId, date: args.date },
  });

  return { ok: true, slotId: args.slotId };
}

export const updateBlockedTimeSlot = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('updateBlockedTimeSlot', updateBlockedTimeSlotHandler),
);
