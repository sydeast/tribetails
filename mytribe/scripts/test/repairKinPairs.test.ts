import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FieldValue } from 'firebase-admin/firestore';
import { buildDbMock } from '../../functions/test/_helpers/mockDb';
// #2900, #2918: a Kin one side shows and the other does not. Each `it` below
// starts from one stored state the walk's symptoms can come from, and asserts
// what each side lists after the repair, not which function ran.
const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../../functions/src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../../functions/src/lib/logger', () => ({ logEvent: vi.fn() }));
import { parseArgs, listHouseholds, run } from '../repairKinPairs';
import { buildPlan as crossedPlan } from '../repairCrossedKinLinks';
import { KIN_REMOVAL_REQUESTS, kinRemovalRequestId } from '../../functions/src/lib/kinRemovalRequest';
import { isPortalHiddenKinStatus } from '../../functions/src/lib/kinStatus';
import { FLAT_MIRROR_FIELDS, MIRROR_ORIGIN_FLAT, isMirrorEcho, projectChanged } from '../../functions/src/triggers/kinMirror';
type Docs = Record<string, Record<string, unknown>>;
const H = 'home1';
const card = (id: string) => `families/${H}/kin/${id}`;
const requestPath = `${KIN_REMOVAL_REQUESTS}/${kinRemovalRequestId(H, 'c1')}`;
const day = (n: number) => new Date(Date.UTC(2026, 9, n));
function world(docs: Docs) {
  const rows = Object.entries(docs)
    .filter(([p]) => /^(kin\/[^/]+|families\/[^/]+\/kin\/[^/]+)$/.test(p))
    .map(([p, data]) => ({ id: p.split('/').pop()!, path: p, data }));
  const ctx = buildDbMock({ writeThrough: true, docs, collectionGroupDocs: { kin: rows } });
  mocks.dbFn.mockReturnValue(ctx.db);
  return ctx;
}
/** What MyTribe lists: the household's cards, less the ones it hides. */
function inPortal(docs: Docs): string[] {
  return Object.entries(docs)
    .filter(([p, d]) => p.startsWith(`families/${H}/kin/`) && !isPortalHiddenKinStatus(d['status']))
    .map(([, d]) => String(d['name']))
    .sort();
}
/** What the admin's household profile lists: the records of the household that are not archived. */
function inAdmin(docs: Docs): string[] {
  return Object.entries(docs)
    .filter(([p, d]) => /^kin\/[^/]+$/.test(p) && d['kinfolkId'] === H && d['status'] !== 'archived')
    .map(([, d]) => String(d['name']))
    .sort();
}
const problems = (rows: Array<{ problem: string }>) => rows.map((r) => r.problem);
/** No write on a household card may read as a change the household is told about. */
function expectNoHouseholdNotice(before: Docs, docs: Docs) {
  for (const [path, after] of Object.entries(docs)) {
    if (!path.startsWith('families/')) continue;
    const was = before[path];
    const quiet = isMirrorEcho(was, after, MIRROR_ORIGIN_FLAT) || !projectChanged(was, after, FLAT_MIRROR_FIELDS);
    expect(quiet, path).toBe(true);
  }
}
/** Applies, then checks the pair agrees, nobody was told, and a second run has nothing to do. */
async function applyAndSettle(docs: Docs, opts: { unhide?: boolean } = {}) {
  const before = structuredClone(docs);
  world(docs);
  const res = await run([H], 'apply', opts);
  expectNoHouseholdNotice(before, docs);
  const again = world(docs);
  const second = await run([H], 'apply', opts);
  expect(second.planned.filter((i) => i.repairable)).toEqual([]);
  expect(again.writes).toEqual([]);
  return res;
}
beforeEach(() => mocks.dbFn.mockReset());
describe('repairKinPairs: arguments', () => {
  it('is a dry run unless --allow-prod is given, and --dry-run always wins', () => {
    expect(parseArgs([])).toEqual({ mode: 'dry-run', unhide: false, household: null, projectId: null });
    expect(parseArgs(['--allow-prod']).mode).toBe('apply');
    expect(parseArgs(['--allow-prod', '--dry-run']).mode).toBe('dry-run');
    expect(parseArgs(['--dry-run', '--allow-prod']).mode).toBe('dry-run');
    expect(parseArgs(['--unhide']).unhide).toBe(true);
  });
  it('refuses a flag as a value, a path as a household, and an unknown flag', () => {
    expect(() => parseArgs(['--household', '--dry-run'])).toThrow('--household requires a value');
    expect(() => parseArgs(['--household', 'a/b'])).toThrow('not a path');
    expect(() => parseArgs(['--apply'])).toThrow('unknown arg');
  });
});
describe('#2900: the admin lists the Kin and MyTribe says "No Kin yet"', () => {
  const record = { name: 'Scout', species: 'Dog', age: '3', kinfolkId: H, status: 'active', officeNotes: 'staff only', createdAt: day(1) };
  it('the record has no link: the household gets its card, with nothing staff-only on it', async () => {
    const docs: Docs = { 'kin/r1': { ...record } };
    const res = await applyAndSettle(docs);
    expect(problems(res.repaired)).toEqual(['record-without-card']);
    expect(inPortal(docs)).toEqual(['Scout']);
    expect(docs[card('r1')]).toMatchObject({ species: 'Dog', ageYears: 3, status: 'active', legacyKinId: 'r1' });
    expect(docs[card('r1')]).not.toHaveProperty('officeNotes');
  });
  it('the link names a card that is not there', async () => {
    const docs: Docs = { 'kin/r1': { ...record, familyKinPath: card('gone'), legacyKinId: 'r1' } };
    const res = await applyAndSettle(docs);
    expect(problems(res.repaired)).toEqual(['record-without-card']);
    expect(inPortal(docs)).toEqual(['Scout']);
  });
  it('a test household is repaired like any other: the walks use one', async () => {
    const docs: Docs = { 'kin/r1': { ...record, isTestData: true } };
    await applyAndSettle(docs);
    expect(inPortal(docs)).toEqual(['Scout']);
  });
  it('the card is hidden by an old archive: listed, and shown again only with --unhide', async () => {
    const start = (): Docs => ({
      'kin/r1': { ...record, familyKinPath: card('c1'), legacyKinId: 'r1' },
      [card('c1')]: { name: 'Scout', status: 'archived', legacyKinId: 'r1', removalRequestId: 'q', createdAt: day(1) },
    });
    const left = start();
    const res = await applyAndSettle(left);
    expect(problems(res.remaining)).toEqual(['card-hidden']);
    expect(inPortal(left)).toEqual([]);
    const shown = start();
    await applyAndSettle(shown, { unhide: true });
    expect(inPortal(shown)).toEqual(['Scout']);
    expect(shown[card('c1')]!['removalRequestId']).toEqual(FieldValue.delete());
  });
  it('a hidden card that was a memorial is never made active, --unhide or not', async () => {
    const docs: Docs = {
      'kin/r1': { ...record, familyKinPath: card('c1'), legacyKinId: 'r1' },
      [card('c1')]: { name: 'Scout', status: 'archived', statusBeforeArchive: 'noLongerWithUs', legacyKinId: 'r1', createdAt: day(1) },
    };
    const res = await applyAndSettle(docs, { unhide: true });
    expect(problems(res.remaining)).toEqual(['status-differs']);
    expect(docs[card('c1')]!['status']).toBe('archived');
  });
});
describe('#2918: the household added the Kin and no admin screen lists it', () => {
  const added = { name: 'Pip', species: 'Cat', status: 'active', createdByUid: 'u1', createdAt: day(10) };
  it('the card has no record: it gets one, and is tied to it', async () => {
    const docs: Docs = { [card('c1')]: { ...added } };
    const res = await applyAndSettle(docs);
    expect(problems(res.repaired)).toEqual(['card-without-record']);
    expect(inAdmin(docs)).toEqual(['Pip']);
    const id = String(docs[card('c1')]!['legacyKinId']);
    expect(docs[`kin/${id}`]).toMatchObject({ species: 'Cat', status: 'active', familyKinPath: card('c1'), legacyKinId: id });
  });
  it('the stamp names a record that was deleted, which the older script counts as fine', async () => {
    const docs: Docs = { [card('c1')]: { ...added, legacyKinId: 'gone', familyKinPath: card('c1') } };
    expect((await crossedPlan(world(docs).db as never)).crossed).toEqual([]);
    await applyAndSettle(docs);
    expect(inAdmin(docs)).toEqual(['Pip']);
  });
  it('it sits on an archived Kin\'s record: each gets its own, and the archived one keeps its notes', async () => {
    const docs: Docs = {
      [card('old')]: { name: 'Pip', species: 'Dog', status: 'archived', legacyKinId: 'r1', createdByUid: 'u1', createdAt: day(1) },
      [card('c1')]: { ...added, legacyKinId: 'r1', familyKinPath: card('c1') },
      'kin/r1': { name: 'Pip', species: 'Cat', kinfolkId: H, status: 'archived', familyKinPath: card('c1'), legacyKinId: 'r1', officeNotes: 'older', createdAt: day(1) },
    };
    const res = await applyAndSettle(docs);
    expect(problems(res.repaired)).toEqual(['shared-record']);
    expect(inAdmin(docs)).toEqual(['Pip']);
    expect(docs['kin/r1']).toMatchObject({ species: 'Dog', status: 'archived', officeNotes: 'older', familyKinPath: card('old') });
  });
  it('the stamp names another household\'s record: that record is not touched', async () => {
    const other = { name: 'Pip', kinfolkId: 'home2', status: 'active', createdAt: day(1) };
    const docs: Docs = { [card('c1')]: { ...added, legacyKinId: 'r9' }, 'kin/r9': { ...other } };
    await applyAndSettle(docs);
    expect(inAdmin(docs)).toEqual(['Pip']);
    expect(docs['kin/r9']).toEqual(other);
  });
  it('a waiting removal request on a Kin moved to its own record follows it', async () => {
    const docs: Docs = {
      [card('old')]: { name: 'Pip', status: 'archived', legacyKinId: 'r1', createdAt: day(1) },
      [card('c1')]: { ...added, legacyKinId: 'r1' },
      'kin/r1': { name: 'Pip', kinfolkId: H, status: 'archived', familyKinPath: card('c1'), legacyKinId: 'r1', createdAt: day(1) },
      [requestPath]: { status: 'pending', kinfolkId: H, kinId: 'c1', flatKinId: 'r1' },
    };
    await applyAndSettle(docs);
    expect(docs[requestPath]!['flatKinId']).toBe(docs[card('c1')]!['legacyKinId']);
    expect(docs[requestPath]!['flatKinId']).not.toBe('r1');
  });
  it('a waiting removal request filed with no record to name gets the new one; an answered one is left', async () => {
    const docs: Docs = { [card('c1')]: { ...added }, [requestPath]: { status: 'pending', flatKinId: null } };
    await applyAndSettle(docs);
    expect(docs[requestPath]!['flatKinId']).toBe(docs[card('c1')]!['legacyKinId']);
    const answered: Docs = { [card('c1')]: { ...added }, [requestPath]: { status: 'denied', flatKinId: null } };
    await applyAndSettle(answered);
    expect(answered[requestPath]!['flatKinId']).toBeNull();
  });
  it('the household has it active and the admin has it archived: listed for a person, nothing written', async () => {
    const docs: Docs = {
      [card('c1')]: { ...added, createdAt: day(1), legacyKinId: 'r1' },
      'kin/r1': { name: 'Pip', kinfolkId: H, status: 'archived', familyKinPath: card('c1'), legacyKinId: 'r1', createdAt: day(2) },
    };
    const ctx = world(docs);
    const res = await run([H], 'apply');
    expect(problems(res.remaining)).toEqual(['status-differs']);
    expect(ctx.writes).toEqual([]);
  });
});
describe('both sides hold the Kin and nothing ties them', () => {
  it('one name, one animal: they are tied, no second entry, and the office\'s facts are not written over', async () => {
    const docs: Docs = {
      [card('c1')]: { name: 'Scout', status: 'active', weight: null, legacyKinId: 'gone', createdAt: day(1) },
      'kin/r1': { name: 'Scout', kinfolkId: H, status: 'active', weight: '40 lbs', createdAt: day(2) },
    };
    await applyAndSettle(docs);
    expect(inPortal(docs)).toEqual(['Scout']);
    expect(inAdmin(docs)).toEqual(['Scout']);
    expect(docs[card('c1')]!['legacyKinId']).toBe('r1');
    expect(docs['kin/r1']!['weight']).toBe('40 lbs');
  });
  it('a memorial and a live record of its name are left for a person', async () => {
    const docs: Docs = {
      [card('c1')]: { name: 'Scout', status: 'noLongerWithUs', createdAt: day(1) },
      'kin/r1': { name: 'Scout', kinfolkId: H, status: 'active', createdAt: day(2) },
    };
    const res = await applyAndSettle(docs);
    expect(problems(res.remaining)).toEqual(['status-differs']);
    expect(docs['kin/r1']!['status']).toBe('active');
  });
  it('two live records on one card: the second is listed and left', async () => {
    const docs: Docs = {
      [card('c1')]: { name: 'Scout', status: 'active', legacyKinId: 'r1', familyKinPath: card('c1'), createdAt: day(1) },
      'kin/r1': { name: 'Scout', kinfolkId: H, status: 'active', familyKinPath: card('c1'), legacyKinId: 'r1', createdAt: day(1) },
      'kin/r2': { name: 'Scout', kinfolkId: H, status: 'active', familyKinPath: card('c1'), createdAt: day(2) },
    };
    const res = await applyAndSettle(docs);
    expect(res.remaining).toEqual([{ problem: 'record-on-another-card', kinfolkId: H, kinId: null, flatId: 'r2', repairable: false }]);
  });
  it('a record whose link names the wrong card, and one that names no household', async () => {
    const docs: Docs = {
      [card('a')]: { name: 'Ash', status: 'active', legacyKinId: 'ra', createdAt: day(1) },
      'kin/ra': { name: 'Ash', kinfolkId: H, status: 'active', familyKinPath: card('gone'), createdAt: day(1) },
      [card('b')]: { name: 'Bo', status: 'active', legacyKinId: 'rb', createdAt: day(1) },
      'kin/rb': { name: 'Bo', status: 'active', familyKinPath: card('b'), createdAt: day(1) },
    };
    const res = await applyAndSettle(docs);
    expect(problems(res.repaired).sort()).toEqual(['record-link-wrong', 'record-without-household']);
    expect(inAdmin(docs)).toEqual(['Ash', 'Bo']);
    expect(docs['kin/ra']!['familyKinPath']).toBe(card('a'));
  });
});
describe('repairKinPairs: what it leaves alone', () => {
  const healthy = (): Docs => ({
    [card('a')]: { name: 'Ash', status: 'active', legacyKinId: 'ra', familyKinPath: card('a'), createdAt: day(1) },
    'kin/ra': { name: 'Ash', kinfolkId: H, status: 'active', familyKinPath: card('a'), legacyKinId: 'ra', createdAt: day(1) },
    [card('m')]: { name: 'Moss', status: 'noLongerWithUs', legacyKinId: 'rm', familyKinPath: card('m'), createdAt: day(1) },
    'kin/rm': { name: 'Moss', kinfolkId: H, status: 'inactive', familyKinPath: card('m'), legacyKinId: 'rm', createdAt: day(1) },
    // Archived by the office with no card: a card would only be hidden.
    'kin/rx': { name: 'Rex', kinfolkId: H, status: 'archived', createdAt: day(1) },
  });
  it('a household whose Kin are in step plans nothing', async () => {
    const ctx = world(healthy());
    expect((await run([H], 'apply')).planned).toEqual([]);
    expect(ctx.writes).toEqual([]);
  });
  it('the dry run writes nothing', async () => {
    const ctx = world({ ...healthy(), 'kin/new': { name: 'New', kinfolkId: H, status: 'active' }, [card('c')]: { name: 'Cy', status: 'active' } });
    const res = await run([H], 'dry-run');
    expect(problems(res.planned).sort()).toEqual(['card-without-record', 'record-without-card']);
    expect([ctx.writes, ctx.adds, ctx.deletes]).toEqual([[], [], []]);
  });
  it('finds every household that has a Kin on either side', async () => {
    const ctx = world({ 'kin/r': { kinfolkId: 'b' }, 'families/a/kin/c': { name: 'x' }, 'kin/none': { name: 'no home' } });
    expect(await listHouseholds(ctx.db as never)).toEqual(['a', 'b']);
  });
});
