import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { z, ZodError } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { TRIBETAILS_CORS } from '../lib/cors';

/**
 * #2555: the owner's first Staffing or notes use of an older visit that has no
 * booking record gives it one, with the owner as its Auntie.
 *
 * Operator ruling 2026-12-01: "Assign all old visits to me the Admin Auntie."
 * The plan is `lib/staffingRecord.ts`, shared with the backfill
 * (`mytribe/scripts/backfillVisitStaffingRecords.ts`). The record, the visit
 * and the session's link are written in one transaction, read first, so two
 * opens of the same visit write one record. A visit that already has one
 * answers with its ids and writes nothing.
 *
 * Owner only (`wrapAdminCallable`; not on the Auntie list): the owner is the
 * one assigned, and an Auntie neither assigns nor makes bookings.
 *
 * Refusals, in words the visit sheet shows:
 *   - cancelled: a cancelled visit takes no Auntie;
 *   - a draft or request: it gets its record when it is approved;
 *   - no household, or no start time.
 */
const Args = z.object({ sessionId: z.string().min(1).max(200) });

export interface EnsureVisitStaffingRecordResult {
  ok: true;
  kinfolkId: string;
  batchId: string;
  visitId: string;
  /** True when this call wrote the record; false when the visit already had one. */
  created: boolean;
  /** The Auntie on the visit when this call made the record (the owner), else null. */
  assignedAuntieUid: string | null;
  auntieDisplayName: string | null;
}

const SKIP_WORDS: Record<string, string> = {
  cancelled: 'This visit is cancelled, so it cannot be given an Auntie.',
  not_on_calendar: 'This visit is not on the calendar yet. It can be given an Auntie once it is approved.',
  no_household: 'This visit has no household, so it cannot be given an Auntie.',
  no_start: 'This visit has no start time, so it cannot be given an Auntie.',
};

export async function ensureVisitStaffingRecordHandler(
  req: CallableRequest<unknown>,
): Promise<EnsureVisitStaffingRecordResult> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  let args: z.infer<typeof Args>;
  try {
    args = Args.parse(req.data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'ensureVisitStaffingRecord validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }
  const sessionId = args.sessionId.trim();
  const firestore = db();
  const sessionRef = firestore.collection('kin_care_sessions').doc(sessionId);

  // Loaded here, not at file scope: only an older visit needs them (see
  // coldStartImportGraph.test.ts).
  const [{ staffingRecordPlan, staffingRecordSkip }, { materializeKinRoster }, { staffNameFor }] =
    await Promise.all([
      import('../lib/staffingRecord.js'),
      import('../lib/kinRoster.js'),
      import('../lib/assigneeName.js'),
    ]);

  // The household's Kin and the owner's name are read before the
  // transaction, whose callback Firestore may run again.
  const first = await sessionRef.get();
  if (!first.exists) throw new HttpsError('not-found', 'That visit could not be found.');
  const firstData = (first.data() ?? {}) as Record<string, unknown>;
  const linked = linkOf(firstData);
  if (linked) return { ok: true, ...linked, created: false, assignedAuntieUid: null, auntieDisplayName: null };
  const early = staffingRecordSkip(firstData);
  if (early !== null) {
    throw new HttpsError('failed-precondition', SKIP_WORDS[early] ?? 'This visit cannot be given an Auntie.', {
      code: `staffing_record_${early}`,
    });
  }
  const kinfolkId = String(firstData['kinfolkId']).trim();
  const stated = Array.isArray(firstData['kinIds'])
    ? (firstData['kinIds'] as unknown[]).filter((k): k is string => typeof k === 'string')
    : [];
  const kin = await materializeKinRoster(kinfolkId, stated);
  const staffSnap = await firestore.collection('staff').doc(uid).get();
  const ownerName = await staffNameFor(
    uid,
    staffSnap.exists ? (staffSnap.data() as { displayName?: unknown }) : undefined,
    'ensureVisitStaffingRecord',
  );

  const outcome = await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(sessionRef);
    if (!snap.exists) throw new HttpsError('not-found', 'That visit could not be found.');
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    const already = linkOf(data);
    if (already) return { ...already, created: false };
    const planned = staffingRecordPlan(sessionId, data, { uid, name: ownerName }, kin);
    if (!planned.ok) {
      throw new HttpsError('failed-precondition', SKIP_WORDS[planned.skip] ?? 'This visit cannot be given an Auntie.', {
        code: `staffing_record_${planned.skip}`,
      });
    }
    const { plan } = planned;
    const envelopeRef = firestore.doc(plan.envelopePath);
    const visitRef = firestore.doc(plan.visitPath);
    // A record left by an earlier half-finished run is linked, not rewritten.
    const existing = await tx.get(visitRef);
    if (!existing.exists) {
      tx.set(envelopeRef, plan.envelope, { merge: true });
      tx.set(visitRef, plan.visit);
    }
    tx.set(sessionRef, plan.sessionLink, { merge: true });
    return { kinfolkId: plan.kinfolkId, batchId: plan.batchId, visitId: plan.visitId, created: !existing.exists };
  });

  logEvent({
    severity: 'info',
    function: 'ensureVisitStaffingRecord',
    event: outcome.created ? 'visit.staffing_record.created' : 'visit.staffing_record.present',
    uid,
    extra: { sessionId, batchId: outcome.batchId },
  });
  return {
    ok: true,
    kinfolkId: outcome.kinfolkId,
    batchId: outcome.batchId,
    visitId: outcome.visitId,
    created: outcome.created,
    assignedAuntieUid: outcome.created ? uid : null,
    auntieDisplayName: outcome.created ? ownerName : null,
  };
}

function linkOf(data: Record<string, unknown>): { kinfolkId: string; batchId: string; visitId: string } | null {
  const kinfolkId = typeof data['kinfolkId'] === 'string' ? data['kinfolkId'].trim() : '';
  const batchId = typeof data['kinCareBatchId'] === 'string' ? data['kinCareBatchId'].trim() : '';
  const visitId = typeof data['kinCareVisitId'] === 'string' ? data['kinCareVisitId'].trim() : '';
  return kinfolkId !== '' && batchId !== '' && visitId !== '' ? { kinfolkId, batchId, visitId } : null;
}

export const ensureVisitStaffingRecord = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('ensureVisitStaffingRecord', ensureVisitStaffingRecordHandler),
);
