import { describe, it, expect, beforeAll, afterAll } from 'vitest';
// Through the shared module, never 'firebase-admin/*' directly (#870).
import { getApps, initializeApp, deleteApp, getFirestore, type Firestore } from '../lib/firebaseAdmin';
import { listHouseholds, run } from '../repairKinPairs';
/**
 * What a fixture cannot establish about the #2900 / #2918 repair:
 *
 *  1. The queries, the transactions and `FieldValue.delete()` do what the
 *     in-memory double says they do.
 *  2. `createTime`, which the double does not carry, picks the same owner of a
 *     shared record.
 *  3. A second run over the repaired data writes nothing.
 *
 * Runs only with an emulator: `npm run test:scripts:emulator`.
 */
const EMULATOR = process.env['FIRESTORE_EMULATOR_HOST'];
describe.runIf(EMULATOR)('repair:kin-pairs gives every Kin both of its copies', () => {
  let db: Firestore;
  beforeAll(() => {
    if (getApps().length === 0) initializeApp({ projectId: 'repair-kin-pairs-test' });
    db = getFirestore();
  });
  afterAll(async () => {
    await Promise.all(getApps().map((a) => deleteApp(a)));
  });
  it('repairs both directions, leaves a person\'s calls alone, and is idempotent', async () => {
    // #2900: in the admin, on a link to a card that is not there.
    await db.doc('kin/r1').set({ name: 'Scout', species: 'Dog', kinfolkId: 'h1', status: 'active', familyKinPath: 'families/h1/kin/gone', officeNotes: 'staff' });
    // #2900: hidden by an old archive.
    await db.doc('families/h1/kin/hid').set({ name: 'Bo', status: 'archived', legacyKinId: 'r2', removalRequestId: 'q' });
    await db.doc('kin/r2').set({ name: 'Bo', kinfolkId: 'h1', status: 'active', familyKinPath: 'families/h1/kin/hid', legacyKinId: 'r2' });
    // #2918: added in MyTribe onto an archived Kin's record.
    await db.doc('families/h2/kin/old').set({ name: 'Pip', species: 'Dog', status: 'archived', legacyKinId: 'r3' });
    await db.doc('kin/r3').set({ name: 'Pip', species: 'Cat', kinfolkId: 'h2', status: 'archived', familyKinPath: 'families/h2/kin/new', legacyKinId: 'r3' });
    await db.doc('families/h2/kin/new').set({ name: 'Pip', species: 'Cat', status: 'active', legacyKinId: 'r3', createdByUid: 'u' });
    // #2918: added in MyTribe, never mirrored.
    await db.doc('families/h2/kin/lone').set({ name: 'Moss', species: 'Dog', status: 'active' });
    const households = await listHouseholds(db);
    expect(households).toEqual(['h1', 'h2']);
    const dry = await run(households, 'dry-run');
    expect(dry.planned.map((i) => i.problem).sort()).toEqual(['card-hidden', 'card-without-record', 'record-without-card', 'shared-record']);
    expect((await db.collection('kin').get()).size).toBe(3);
    const first = await run(households, 'apply');
    expect(first.remaining.map((i) => i.problem)).toEqual(['card-hidden']);
    const scout = (await db.doc('families/h1/kin/gone').get()).data() ?? {};
    expect(scout).toMatchObject({ name: 'Scout', status: 'active', legacyKinId: 'r1' });
    expect(scout).not.toHaveProperty('officeNotes');
    const active = await db.collection('kin').where('kinfolkId', '==', 'h2').where('status', '==', 'active').get();
    expect(active.docs.map((d) => d.get('name')).sort()).toEqual(['Moss', 'Pip']);
    expect((await db.doc('kin/r3').get()).data()).toMatchObject({ species: 'Dog', status: 'archived', familyKinPath: 'families/h2/kin/old' });
    await run(households, 'apply', { unhide: true });
    const bo = (await db.doc('families/h1/kin/hid').get()).data() ?? {};
    expect(bo['status']).toBe('active');
    expect(bo).not.toHaveProperty('removalRequestId');
    const settled = await run(households, 'apply', { unhide: true });
    expect(settled.planned).toEqual([]);
  });
});
