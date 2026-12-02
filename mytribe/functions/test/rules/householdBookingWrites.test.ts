import { afterAll, afterEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { getEnv, cleanup, shutdown, seedFamily, asUser } from './setup';

/**
 * #2602: the rules on a household's booking and visit documents match the
 * writes the apps make. Every MyTribe install in use is a current build
 * (operator, 2026-12-02), and both MyTribe apps make, change and cancel
 * bookings and visits through the callables (`requestBooking`,
 * `requestBookingReschedule`, `requestBookingCancellation`, `addBookingNote`),
 * which run on the Admin SDK. So no household member creates or updates
 * `families/{fid}/bookings/{batchId}` or its `kinCares/{visitId}` directly.
 *
 * The reads stay exactly as they were: every active member reads the booking
 * envelope and the visit's household notes; the visit document itself is the
 * office's (#1906). The office's own write-backs still land.
 */

type Env = Awaited<ReturnType<typeof getEnv>>;

const ENVELOPE = 'families/f1/bookings/b1';
const VISIT = 'families/f1/bookings/b1/kinCares/v1';
const NOTE = 'families/f1/bookings/b1/kinCares/v1/notes/n1';

const asOwner = (env: Env) => env.authenticatedContext('owner-1', { admin: true });
const asAuntie = (env: Env) => env.authenticatedContext('auntie-1', { staffRole: 'auntie' });

/** The PRIMARY, a SECONDARY with billing access, a SECONDARY without. */
const HOUSEHOLD = ['u-prim', 'u-sk-bill', 'u-sk'];

const envelopeDoc = { familyId: 'f1', targetType: 'KIN', requestBatchId: 'b1', envelopeStatus: 'requested', notes: '' };
const visitDoc = { familyId: 'f1', targetType: 'KIN', status: 'requested', title: 'Walk', notes: '', priceCents: 4000 };

async function seed(): Promise<void> {
  const env = await getEnv();
  await seedFamily({
    fid: 'f1',
    primaryUid: 'u-prim',
    secondaries: [
      { uid: 'u-sk-bill', perms: { billing_full: true } },
      { uid: 'u-sk', perms: {} },
    ],
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc(ENVELOPE).set(envelopeDoc);
    await ctx.firestore().doc(VISIT).set(visitDoc);
    await ctx.firestore().doc(NOTE).set({ body: 'Back gate sticks', authorRole: 'kinfolk' });
  });
}

describe('rules: #2602 a household writes no booking or visit directly', () => {
  afterEach(async () => cleanup());
  afterAll(async () => shutdown());

  for (const uid of HOUSEHOLD) {
    describe(uid, () => {
      it('creates no booking envelope', async () => {
        const env = await getEnv();
        await seed();
        const db = asUser(env, uid).firestore();
        await assertFails(db.doc('families/f1/bookings/b2').set({ ...envelopeDoc, requestBatchId: 'b2' }));
      });

      it('creates no visit, on a new booking or an existing one', async () => {
        const env = await getEnv();
        await seed();
        const db = asUser(env, uid).firestore();
        await assertFails(db.doc('families/f1/bookings/b1/kinCares/v2').set(visitDoc));
        await assertFails(db.doc('families/f1/bookings/b2/kinCares/v1').set(visitDoc));
      });

      it('updates no booking envelope, not even its notes', async () => {
        const env = await getEnv();
        await seed();
        const envelope = asUser(env, uid).firestore().doc(ENVELOPE);
        await assertFails(envelope.update({ notes: 'Side gate is open', updatedAt: new Date() }));
        await assertFails(envelope.update({ updatedAt: new Date() }));
        await assertFails(envelope.set({ notes: 'Side gate is open' }, { merge: true }));
        await assertFails(envelope.update({ amountMinor: 100 }));
      });

      it('updates no visit, not its notes, title or window, nor a price or invoice key', async () => {
        const env = await getEnv();
        await seed();
        const visit = asUser(env, uid).firestore().doc(VISIT);
        await assertFails(visit.update({ notes: 'Side gate is open', updatedAt: new Date() }));
        await assertFails(visit.update({ title: 'Evening walk' }));
        await assertFails(visit.update({ window: '17:00-18:00' }));
        await assertFails(visit.set({ notes: 'Side gate is open' }, { merge: true }));
        await assertFails(visit.update({ amountMinor: 100, currency: 'USD' }));
        await assertFails(visit.update({ priceCents: 1 }));
      });

      it('writes no visit note directly (addBookingNote does)', async () => {
        const env = await getEnv();
        await seed();
        await assertFails(asUser(env, uid).firestore().doc(`${VISIT}/notes/n2`).set({ body: 'hi', authorRole: 'kinfolk' }));
      });

      it('still reads the booking envelope, the booking list and the visit notes', async () => {
        const env = await getEnv();
        await seed();
        const db = asUser(env, uid).firestore();
        await assertSucceeds(db.doc(ENVELOPE).get());
        await assertSucceeds(db.collection('families/f1/bookings').get());
        await assertSucceeds(db.doc(NOTE).get());
        await assertSucceeds(db.collection(`${VISIT}/notes`).get());
      });

      it('still does not read the visit document itself (#1906, unchanged)', async () => {
        const env = await getEnv();
        await seed();
        await assertFails(asUser(env, uid).firestore().doc(VISIT).get());
      });
    });
  }

  it('the household claim without a member record writes nothing either', async () => {
    const env = await getEnv();
    await seed();
    const db = env.authenticatedContext('u-claim', { role: 'kinfolk', kinfolkId: 'f1' }).firestore();
    await assertFails(db.doc('families/f1/bookings/b2').set({ ...envelopeDoc, requestBatchId: 'b2' }));
    await assertFails(db.doc(ENVELOPE).update({ notes: 'x' }));
    await assertFails(db.doc(VISIT).update({ notes: 'x' }));
  });

  it('a signed-in stranger writes and reads nothing', async () => {
    const env = await getEnv();
    await seed();
    const db = asUser(env, 'u-stranger').firestore();
    await assertFails(db.doc(ENVELOPE).get());
    await assertFails(db.doc(ENVELOPE).update({ notes: 'x' }));
    await assertFails(db.doc(VISIT).update({ notes: 'x' }));
  });
});

describe('rules: #2602 the office keeps its reads and write-backs', () => {
  afterEach(async () => cleanup());
  afterAll(async () => shutdown());

  for (const [name, who] of [['the owner', asOwner], ['an Auntie', asAuntie]] as const) {
    it(`${name} reads the envelope, the visit and the visit queue`, async () => {
      const env = await getEnv();
      await seed();
      const db = who(env).firestore();
      await assertSucceeds(db.doc(ENVELOPE).get());
      await assertSucceeds(db.doc(VISIT).get());
      await assertSucceeds(db.collectionGroup('kinCares').where('status', '==', 'requested').get());
    });

    it(`${name} still writes the visit back and moves the booking on`, async () => {
      const env = await getEnv();
      await seed();
      const db = who(env).firestore();
      await assertSucceeds(
        db.doc(VISIT).update({
          status: 'confirmed',
          auntieDisplayName: 'Auntie Rae',
          auntieAvatarUrl: '',
          sourceBookingId: 'eb-1',
          sessionId: 'sess-1',
          updatedAt: new Date().toISOString(),
        }),
      );
      await assertSucceeds(db.doc(ENVELOPE).update({ envelopeStatus: 'confirmed', updatedAt: new Date() }));
    });

    it(`${name} creates neither document from a client, as before`, async () => {
      const env = await getEnv();
      await seed();
      const db = who(env).firestore();
      await assertFails(db.doc('families/f1/bookings/b2').set({ ...envelopeDoc, requestBatchId: 'b2' }));
      await assertFails(db.doc('families/f1/bookings/b1/kinCares/v2').set(visitDoc));
    });
  }

  it('an Auntie still cannot move the envelope billing key', async () => {
    const env = await getEnv();
    await seed();
    await assertFails(asAuntie(env).firestore().doc(ENVELOPE).update({ billing: { mode: 'invoice' } }));
  });
});
