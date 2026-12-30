/**
 * repairKinPairs.ts (#2900, #2918)
 *
 * Finds every Kin that MyTribe shows and the admin does not, or the other way
 * round, and gives each one the copy it is missing.
 *
 * WHY. A Kin has a household card (`families/{id}/kin/{kinId}`, what MyTribe
 * lists) and an admin record (`kin/{id}`, what the admin lists). The triggers
 * that keep the two in step run when one of them is saved. A Kin that was out
 * of step before those triggers were fixed stays so until somebody saves it,
 * and nobody can save a Kin they cannot see. What it looks for, and why the two
 * older scripts did not find all of it, is in `functions/src/lib/kinPairs.ts`.
 *
 * It reads every household, the sandbox and test households included: those are
 * the ones the walks use, and the older adoption script passes over them.
 *
 * WHAT IT WRITES. `families/{id}/kin/*` and `kin/*`, and `flatKinId` on a
 * waiting removal request whose Kin gets a record of its own. It never deletes
 * a document and never changes a visit. No household or office notice goes out.
 *
 * WHAT IT LEAVES, and lists at the end:
 *   card-hidden             the admin has the Kin as active and MyTribe hides it:
 *                           an old Restore that reached the admin record only.
 *                           `--unhide` shows it to the household again. Read the
 *                           list first; one could be an animal that has died.
 *   status-differs          the household has the Kin as active, the admin has it
 *                           archived or inactive. Open the Kin in the admin and
 *                           press Restore, or Restore then Archive: both write
 *                           both copies.
 *   record-on-another-card  two admin records for one card.
 *
 * AFTER AN APPLY run `backfill:visit-kin-ids`: a Kin that just got its record
 * is still named by its card id on the visits booked before.
 *
 * Modes:
 *   default          DRY RUN. Prints the plan and writes nothing.
 *   --allow-prod     applies.
 *   --dry-run        forces the dry run and beats --allow-prod in either order.
 *   --unhide         also repairs `card-hidden` (above).
 *   --household <id> one household only.
 *   --project <id>   overrides the project id.
 */
import { getApps, initializeApp, getFirestore, type Firestore } from './lib/firebaseAdmin';
import { isFamilyKinPath } from '../functions/src/lib/kinArchive';
import { planHouseholdKinPairs, repairHouseholdKinPairs, type KinPairIssue, type KinPairOptions } from '../functions/src/lib/kinPairs';
type Mode = 'dry-run' | 'apply';
export interface Args {
  mode: Mode;
  unhide: boolean;
  household: string | null;
  projectId: string | null;
}
export function parseArgs(argv: string[]): Args {
  const args: Args = { mode: 'dry-run', unhide: false, household: null, projectId: null };
  let allowProd = false;
  let explicitDryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--allow-prod') allowProd = true;
    else if (a === '--dry-run') explicitDryRun = true;
    else if (a === '--unhide') args.unhide = true;
    else if (a === '--project' || a === '--household') {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) throw new Error(`${a} requires a value`);
      if (a === '--project') args.projectId = v;
      else if (v.includes('/')) throw new Error('--household takes a household id, not a path');
      else args.household = v;
      i += 1;
    } else if (a === '--help' || a === '-h') {
      console.log(
        [
          'repairKinPairs.ts: give each Kin the household card or admin record it is missing (#2900, #2918)',
          '',
          '  npm run repair:kin-pairs                       # DRY RUN (default)',
          '  npm run repair:kin-pairs -- --household <id>   # one household',
          '  npm run repair:kin-pairs -- --allow-prod       # apply',
          '  npm run repair:kin-pairs -- --unhide           # also show Kin the admin has as active',
          '  npm run repair:kin-pairs -- --dry-run          # force dry run, always wins',
          '  npm run repair:kin-pairs -- --project <id>     # override project',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      throw new Error(`unknown arg: ${a}`);
    }
  }
  if (allowProd && !explicitDryRun) args.mode = 'apply';
  return args;
}
/** Every household that has a Kin on either side, sorted. */
export async function listHouseholds(db: Firestore): Promise<string[]> {
  const snap = await db.collectionGroup('kin').get();
  const out = new Set<string>();
  for (const d of snap.docs) {
    const path = d.ref.path;
    if (isFamilyKinPath(path)) {
      out.add(path.split('/')[1]);
      continue;
    }
    const stated = (d.data() as Record<string, unknown> | undefined)?.['kinfolkId'];
    if (/^kin\/[^/]+$/.test(path) && typeof stated === 'string' && stated !== '' && !stated.includes('/')) out.add(stated);
  }
  return [...out].sort();
}
export interface RunResult {
  households: number;
  planned: KinPairIssue[];
  repaired: KinPairIssue[];
  /** Out of step after the run (on a dry run, the same as `planned`). */
  remaining: KinPairIssue[];
}
export async function run(households: string[], mode: Mode, opts: KinPairOptions = {}): Promise<RunResult> {
  const result: RunResult = { households: households.length, planned: [], repaired: [], remaining: [] };
  for (const id of households) {
    const plan = await planHouseholdKinPairs(id, opts);
    result.planned.push(...plan);
    if (mode === 'apply' && plan.some((i) => i.repairable)) {
      const done = await repairHouseholdKinPairs(id, opts);
      result.repaired.push(...done.repaired);
      result.remaining.push(...done.remaining);
    } else {
      result.remaining.push(...plan);
    }
  }
  return result;
}
function line(i: KinPairIssue): string {
  return `  ${i.problem.padEnd(24)} household ${i.kinfolkId}  card ${i.kinId ?? '(none)'}  record ${i.flatId ?? '(none)'}`;
}
function report(result: RunResult, mode: Mode): void {
  const list = (title: string, rows: KinPairIssue[]): void => {
    console.log(`${title}: ${rows.length}`);
    for (const r of rows) console.log(line(r));
  };
  console.log('');
  console.log(`=== Kin with one copy missing or wrong (#2900, #2918, ${mode.toUpperCase()}) ===`);
  console.log(`households read: ${result.households}`);
  if (mode === 'dry-run') {
    list('to repair', result.planned.filter((i) => i.repairable));
  } else {
    list('repaired', result.repaired);
    list('NOT repaired (read the function logs)', result.remaining.filter((i) => i.repairable));
  }
  list('left for a person', result.remaining.filter((i) => !i.repairable));
  console.log('');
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
  const households = args.household ? [args.household] : await listHouseholds(db);
  const result = await run(households, args.mode, { unhide: args.unhide });
  report(result, args.mode);
  if (args.mode === 'dry-run') {
    console.log('DRY RUN: nothing was written. Re-run with --allow-prod to apply.');
    return;
  }
  console.log('APPLIED. Next: npm --prefix mytribe/functions run backfill:visit-kin-ids (dry run first).');
  if (result.remaining.some((i) => i.repairable)) process.exitCode = 1;
}
if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
