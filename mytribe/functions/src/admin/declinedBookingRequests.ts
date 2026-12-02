import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { z, ZodError } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { TRIBETAILS_CORS } from '../lib/cors';
import { validateResponse } from '../lib/callableResponse';
import { householdNamesFor } from '../lib/householdNames';

/**
 * #2031: the requests the office declined, newest decline first, for the
 * History on Bookings (admin web, admin Android, desktop console).
 *
 * A request that was never approved has no `kin_care_sessions` record, because
 * approval is what makes one, so the History those screens read from that
 * collection could never list a decline. The household's copy of each visit
 * (`families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}`) keeps it:
 * `manageBookingSeries` sets `status: 'cancelled'` with `requestDeclinedAt`
 * and the note it sent (`requestDeclineNote`). Ordering on `requestDeclinedAt`
 * reads exactly those visits (a document without the field is not in the
 * index), through the collection-group override in firestore.indexes.json.
 */

export const ListArgs = z.object({
  limit: z.number().int().min(1).max(100).optional(),
});

export const DeclinedBookingVisitDto = z
  .object({
    kinfolkId: z.string().min(1),
    batchId: z.string().min(1),
    visitId: z.string().min(1),
    kinfolkName: z.string().nullable(),
    serviceType: z.string().nullable(),
    /** The time asked for; null for a visit asked by day only. */
    startTimeMs: z.number().int().nullable(),
    /** "2026-11-19" when the visit was asked for a day with no time yet. */
    requestedDate: z.string().nullable(),
    /** The Time Block asked for ("Midday (11 AM to 3 PM)"), when there was one. */
    timeBlockLabel: z.string().nullable(),
    declinedAtMs: z.number().int().nullable(),
    /** The words sent to the household with the decline; null when none were. */
    declineNote: z.string().nullable(),
  })
  .strict();

export const ListResult = z
  .object({
    visits: z.array(DeclinedBookingVisitDto),
  })
  .strict();

function millisOf(v: unknown): number | null {
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') {
    const ms = (v as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) ? Math.trunc(ms) : null;
  }
  return null;
}

function textOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

/** `families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}`, or null for any other path. */
function pathParts(path: string): { kinfolkId: string; batchId: string; visitId: string } | null {
  const p = path.split('/');
  if (p.length !== 6 || p[0] !== 'families' || p[2] !== 'bookings' || p[4] !== 'kinCares') return null;
  return { kinfolkId: p[1]!, batchId: p[3]!, visitId: p[5]! };
}

export async function listDeclinedBookingRequestsHandler(
  req: CallableRequest<unknown>,
): Promise<z.infer<typeof ListResult>> {
  initSentry();
  if (!req.auth?.uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  let args: z.infer<typeof ListArgs>;
  try {
    args = ListArgs.parse(req.data ?? {});
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'listDeclinedBookingRequests validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  const snap = await db()
    .collectionGroup('kinCares')
    .orderBy('requestDeclinedAt', 'desc')
    .limit(args.limit ?? 50)
    .get();

  const rows = snap.docs.flatMap((doc) => {
    const parts = pathParts(doc.ref.path);
    if (parts === null) return [];
    const data = (doc.data() ?? {}) as Record<string, unknown>;
    // Approved again after a decline is not a decline any more.
    if (typeof data['status'] === 'string' && data['status'] !== 'cancelled') return [];
    const startTimePending = data['startTimePending'] === true;
    return [
      {
        ...parts,
        serviceType:
          textOrNull(data['serviceType']) ?? textOrNull(data['serviceName']) ?? textOrNull(data['title']),
        startTimeMs: startTimePending ? null : millisOf(data['startTime']),
        requestedDate: startTimePending ? textOrNull(data['requestedDate']) : null,
        timeBlockLabel: textOrNull(data['timeBlockLabel']),
        declinedAtMs: millisOf(data['requestDeclinedAt']),
        declineNote: textOrNull(data['requestDeclineNote']),
      },
    ];
  });

  const names = await householdNamesFor(rows.map((r) => r.kinfolkId));
  const visits = rows.map((r) => ({ ...r, kinfolkName: names.get(r.kinfolkId) ?? null }));
  return validateResponse('listDeclinedBookingRequests', ListResult, { visits });
}

export const listDeclinedBookingRequests = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('listDeclinedBookingRequests', listDeclinedBookingRequestsHandler),
);
