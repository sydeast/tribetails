import { afterAll, afterEach, beforeEach, describe, it } from 'vitest';
import { assertFails } from '@firebase/rules-unit-testing';
import { getEnv, cleanup, shutdown, asUser } from './setup';

/**
 * rules: /voice_choices/{id} (#2950)
 *
 * Which writing voice a send teaches, and the owner's own sentences from a sent
 * draft, are kept here by the server (`lib/voiceChoices.ts`). A household reads
 * its messages and comments, and an Auntie reads every KinTale and the drafts
 * she made, so neither may read this, and no client writes it. That includes
 * the owner's own client: the Admin SDK in the callables bypasses rules.
 *
 * Until #2950 the collection was closed only because no rule named it. These
 * tests hold it closed through the rule that names it now.
 */
describe('rules: /voice_choices/{id}', () => {
  const IDS = ['generated_draft__d1', 'kintale__r1', 'kintale_comment__c1', 'inbox_reply__m1'];

  beforeEach(async () => {
    const env = await getEnv();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const id of IDS) {
        await db.doc(`voice_choices/${id}`).set({
          kind: id.split('__')[0],
          trainsVoices: ['laina'],
          ownWords: 'A sentence the owner wrote.',
          actorUid: 'u-owner',
          atMs: 1,
        });
      }
    });
  });
  afterEach(async () => cleanup());
  afterAll(async () => shutdown());

  const clients: Array<[string, Record<string, unknown>]> = [
    ['an owner client', { admin: true }],
    ['an Auntie', { staffRole: 'auntie' }],
    ['a Kinfolk', { role: 'kinfolk', kinfolkId: 'k1' }],
  ];

  for (const [who, claims] of clients) {
    describe(who, () => {
      it('cannot get a record', async () => {
        const env = await getEnv();
        const db = asUser(env, 'u-client', claims).firestore();
        for (const id of IDS) await assertFails(db.doc(`voice_choices/${id}`).get());
      });

      it('cannot list the collection', async () => {
        const env = await getEnv();
        const db = asUser(env, 'u-client', claims).firestore();
        await assertFails(db.collection('voice_choices').get());
      });

      it('cannot create, change or delete a record', async () => {
        const env = await getEnv();
        const db = asUser(env, 'u-client', claims).firestore();
        await assertFails(db.doc('voice_choices/generated_draft__new').set({ trainsVoices: ['laina'] }));
        await assertFails(db.doc('voice_choices/generated_draft__d1').update({ trainsVoices: ['auntie'] }));
        await assertFails(db.doc('voice_choices/generated_draft__d1').delete());
      });
    });
  }

  it('a signed-out caller cannot read or write either', async () => {
    const env = await getEnv();
    const db = env.unauthenticatedContext().firestore();
    await assertFails(db.doc('voice_choices/generated_draft__d1').get());
    await assertFails(db.collection('voice_choices').get());
    await assertFails(db.doc('voice_choices/generated_draft__new').set({ trainsVoices: ['laina'] }));
  });
});
