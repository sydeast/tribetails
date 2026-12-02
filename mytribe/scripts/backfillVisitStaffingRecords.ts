/**
 * backfillVisitStaffingRecords.ts
 *
 * #2555, operator ruling 2026-12-01: "Assign all old visits to me the Admin
 * Auntie."
 *
 * Staffing (the assigned Auntie) and the kinfolk-facing notes live on a
 * visit's booking record, reached from `kin_care_sessions/{id}` through
 * `kinCareBatchId` / `kinCareVisitId`. Visits made before #1633 (2026-11-06),
 * and visits loaded by an import that writes bare sessions, have no record, so
 * Staffing reads "Unavailable" on them. This gives every such visit the record
 * New visit writes, with the owner as its Auntie, and links the session to it.
 * `admin/ensureVisitStaffingRecord.ts` does the same for one visit on the
 * owner's first Staffing or notes use; both use `lib/staffingRecord.ts`, so
 * the two cannot write different records.
 *
 * WHICH VISITS. A session on the calendar (scheduled, under way, departed or
 * completed) with no record. Already linked, cancelled, a draft or a pending
 * request (those get a record when approved), no household, or no readable
 * start: each is counted in the report and left alone.
 *
 * NOBODY IS TOLD. Each visit carries `staffingRecordRepairedAt`, and
 * `onBookingsWrite` sends nothing for a record created with it.
 *
 * THE OWNER. `--owner-uid <uid>`, or else the one uid on the
 * `businessSettings/admins` list. More than one admin and no flag refuses:
 * the script will not guess whose name goes on every older visit.
 *
 * IDEMPOTENT. The ids derive from the session id (`ses_{sessionId}`), a linked
 * session is skipped, and a record already there is linked rather than
 * rewritten, so a second run plans nothing.
 *
 * Modes:
 *   default        DRY RUN. Prints the plan and writes nothing.
 *   --allow-prod   applies.
 *   --dry-run      forces the dry run, and BEATS --allow-prod in either order.
 *
 *   npm --prefix mytribe/functions run backfill:visit-staffing-records
 *   npm --prefix mytribe/functions run backfill:visit-staffing-records -- --allow-prod
 */
import { getApps, initializeApp, getFirestore, type Firestore } from './lib/firebaseAdmin';
import { staffingRecordPlan, type StaffingRecordPlan, type StaffingRecordSkip } from '../functions/src/lib/staffingRecord';
import { materializeKinRoster } from '../functions/src/lib/kinRoster';

export const SESSIONS_COLLECTION = 'kin_care_sessions';
export const ADMINS_DOC = 'businessSettings/admins';

type Mode = 'dry-run' | 'apply';

export interface Args {
  mode: Mode;
  allowProd: boolean;
  projectId: string | null;
  ownerUid: string | null;
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { mode: 'dry-run', allowProd: false, projectId: null, ownerUid: null };
  let explicitDryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--allow-prod') args.allowProd = true;
    else if (a === '--dry-run') explicitDryRun = true;
    else if (a === '--project' || a === '--owner-uid') {
      const v = argv[i + 1];
      // A flag as the value would swallow it, and the flag most likely to
      // follow is --dry-run.
      if (!v || v.startsWith('--')) throw new Error(`${a} requires a value`);
      if (a === '--project') args.projectId = v;
      else args.ownerUid = v;
      i += 1;
    } else if (a === '--help' || a === '-h') {
      console.log(
        [
          'backfillVisitStaffingRecords.ts: give older visits their staffing record, with the owner as Auntie (#2555)',
          '',
          '  npm run backfill:visit-staffing-records                      # DRY RUN (default)',
          '  npm run backfill:visit-staffing-records -- --allow-prod      # apply',
          '  npm run backfill:visit-staffing-records -- --dry-run         # force dry-run, ALWAYS wins',
          '  npm run backfill:visit-staffing-records -- --owner-uid <uid> # whose name goes on them',
          '  npm run backfill:visit-staffing-records -- --project <id>    # override project',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      throw new Error(`unknown arg: ${a}`);
    }
  }
  if (args.allowProd && !explicitDryRun) args.mode = 'apply';
  return args;
}

/**
 * The owner whose name goes on every older visit: the flag, else the one uid
 * on the admins list. Null with a reason when it cannot be told.
 */
export function resolveOwnerUid(
  flag: string | null,
  adminsDoc: Record<string, unknown> | undefined,
): { uid: string } | { uid: null; reason: string } {
  if (flag !== null && flag.trim() !== '') return { uid: flag.trim() };
  const uids = Array.isArray(adminsDoc?.['uids'])
    ? (adminsDoc!['uids'] as unknown[]).filter((u): u is string => typeof u === 'string' && u.trim() !== '')
    : [];
  if (uids.length === 1) return { uid: uids[0] };
  if (uids.length === 0) return { uid: null, reason: `${ADMINS_DOC} lists no admin; pass --owner-uid <uid>` };
  return { uid: null, reason: `${ADMINS_DOC} lists ${uids.length} admins; pass --owner-uid <uid> to say which` };
}

export interface SessionRow {
  id: string;
  data: Record<string, unknown>;
}

export interface PlanSummary {
  scanned: number;
  planned: number;
  skipped: Record<StaffingRecordSkip, number>;
}

export type RosterFn = (kinfolkId: string, kinIds: string[]) => Promise<{ kinIds: string[]; kinNames: string[] }>;

/** Pure apart from the roster read: what each session needs. */
export async function planSessions(
  rows: readonly SessionRow[],
  owner: { uid: string; name: string | null },
  roster: RosterFn,
): Promise<{ summary: PlanSummary; plans: Array<{ sessionId: string; plan: StaffingRecordPlan }> }> {
  const summary: PlanSummary = {
    scanned: rows.length,
    planned: 0,
    skipped: { linked: 0, cancelled: 0, not_on_calendar: 0, no_household: 0, no_start: 0 },
  };
  const plans: Array<{ sessionId: string; plan: StaffingRecordPlan }> = [];
  for (const row of rows) {
    const stated = Array.isArray(row.data['kinIds'])
      ? (row.data['kinIds'] as unknown[]).filter((k): k is string => typeof k === 'string')
      : [];
    // The roster is read only for a session that needs a record.
    const first = staffingRecordPlan(row.id, row.data, owner, { kinIds: stated, kinNames: [] });
    if (!first.ok) {
      summary.skipped[first.skip] += 1;
      continue;
    }
    const kin = await roster(first.plan.kinfolkId, stated);
    const out = staffingRecordPlan(row.id, row.data, owner, kin);
    if (!out.ok) continue;
    plans.push({ sessionId: row.id, plan: out.plan });
    summary.planned += 1;
  }
  return { summary, plans };
}

async function readSessions(db: Firestore): Promise<SessionRow[]> {
  const rows: SessionRow[] = [];
  let last: string | null = null;
  for (;;) {
    let q = db.collection(SESSIONS_COLLECTION).orderBy('__name__').limit(500);
    if (last !== null) q = q.startAfter(last);
    const snap = await q.get();
    for (const d of snap.docs) rows.push({ id: d.id, data: (d.data() ?? {}) as Record<string, unknown> });
    if (snap.docs.length < 500) break;
    last = snap.docs[snap.docs.length - 1].id;
  }
  return rows;
}

/** One transaction per visit, read first, so a session linked meanwhile is left alone. */
export async function applyPlans(db: Firestore, plans: ReadonlyArray<{ sessionId: string; plan: StaffingRecordPlan }>): Promise<number> {
  let written = 0;
  for (const { sessionId, plan } of plans) {
    const did = await db.runTransaction(async (tx) => {
      const sessionRef = db.collection(SESSIONS_COLLECTION).doc(sessionId);
      const visitRef = db.doc(plan.visitPath);
      const [session, visit] = await Promise.all([tx.get(sessionRef), tx.get(visitRef)]);
      const data = (session.data() ?? {}) as Record<string, unknown>;
      const linked =
        (typeof data['kinCareBatchId'] === 'string' && data['kinCareBatchId'].trim() !== '') ||
        (typeof data['kinCareVisitId'] === 'string' && data['kinCareVisitId'].trim() !== '');
      if (!session.exists || linked) return false;
      if (!visit.exists) {
        tx.set(db.doc(plan.envelopePath), plan.envelope, { merge: true });
        tx.set(visitRef, plan.visit);
      }
      tx.set(sessionRef, plan.sessionLink, { merge: true });
      return true;
    });
    if (did) written += 1;
  }
  return written;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const emulator = process.env['FIRESTORE_EMULATOR_HOST'];
  if (args.mode === 'apply' && !emulator && !process.env['GOOGLE_APPLICATION_CREDENTIALS']) {
    throw new Error('a real write needs GOOGLE_APPLICATION_CREDENTIALS (fail loud, not a silent no-op)');
  }
  const projectId =
    args.projectId ?? process.env['GCLOUD_PROJECT'] ?? process.env['GOOGLE_CLOUD_PROJECT'] ?? null;
  if (getApps().length === 0) initializeApp(projectId ? { projectId } : {});
  const db = getFirestore();

  const owner = resolveOwnerUid(args.ownerUid, (await db.doc(ADMINS_DOC).get()).data());
  if (owner.uid === null) throw new Error(`refusing to guess the owner: ${owner.reason}`);
  const staff = (await db.collection('staff').doc(owner.uid).get()).data();
  const name =
    typeof staff?.['displayName'] === 'string' && staff['displayName'].trim() !== '' ? staff['displayName'].trim() : null;

  const rows = await readSessions(db);
  const { summary, plans } = await planSessions(rows, { uid: owner.uid, name }, materializeKinRoster);
  console.log(`Owner: ${owner.uid}${name ? ` (${name})` : ''}`);
  console.log(`Sessions scanned: ${summary.scanned}`);
  console.log(`Visits to give a staffing record: ${summary.planned}`);
  for (const [reason, n] of Object.entries(summary.skipped)) console.log(`  left alone, ${reason}: ${n}`);
  for (const { sessionId, plan } of plans.slice(0, 50)) console.log(`  ${sessionId} -> ${plan.visitPath}`);
  if (plans.length > 50) console.log(`  ... and ${plans.length - 50} more`);
  if (args.mode === 'dry-run') {
    console.log('DRY RUN: nothing was written. Re-run with --allow-prod to apply.');
    return;
  }
  const written = await applyPlans(db, plans);
  console.log(`APPLIED: ${written} visit(s) given a staffing record.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
