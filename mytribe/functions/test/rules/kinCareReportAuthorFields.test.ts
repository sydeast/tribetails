import { afterAll, afterEach, describe, it } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { getEnv, cleanup, shutdown } from './setup';

/**
 * `kin_care_reports`: who wrote and who sent a KinTale are recorded by the
 * server, and a client does not change them (#2867 reads both).
 *
 *   sentByUid  never in a client create or update.
 *   authorId   on create: the caller's own uid, blank, or absent. On update:
 *              as stored.
 *   status     a client creates a draft, never a SENT row, and an update
 *              leaves it as stored. The send is `sendKinTaleReport`'s.
 *   sentVia    blank or absent on create; as stored on update.
 *   sourceDraftId  absent on create; as stored on update.
 *   DRAFT text open to staff: a visit's one draft is reopened by whoever
 *              writes that visit's KinTale (#2040).
 *   SENT text  changed by the owner, or by the uid stamped as `authorId`.
 *   textEditorUids  who else wrote the text, added by `onKinTaleTextEdit` on the
 *              Admin SDK: absent on create, as stored on update.
 *
 * The payloads below are the shapes the three admin clients write today:
 *   admin web  `api/kinTalesWrite.ts#saveKinTaleDraft`: `addDoc` with
 *              `authorId` = signed-in uid, then `setDoc(..., { merge: true })`
 *              of the changed fields only.
 *   Android    `KinCareRepository.createKinCareReport`: the whole model,
 *              `authorId` = current uid; `updateKinCareReportFields`: a merge of
 *              the changed fields.
 *   desktop    `FirestoreInterop.jvm.kt#platformCreateKinTaleReport`: the whole
 *              model with defaults encoded, `authorId` the signed-in uid ("" from
 *              builds before it stamped one); updates are a masked merge of the changed fields.
 */

type Env = Awaited<ReturnType<typeof getEnv>>;

const OWNER = 'owner-1';
const AUNTIE = 'auntie-1';
const OTHER_AUNTIE = 'auntie-2';
const TEST_TRIBE = 'test-kinfolk-001';
const REPORT = 'kin_care_reports/r1';

function asOwner(env: Env) {
  return env.authenticatedContext(OWNER, { admin: true });
}
function asAuntie(env: Env, uid = AUNTIE) {
  return env.authenticatedContext(uid, { staffRole: 'auntie' });
}
function asTestAdmin(env: Env) {
  return env.authenticatedContext('test-admin-uid', { testTribeId: TEST_TRIBE });
}

async function seed(path: string, data: Record<string, unknown>) {
  const env = await getEnv();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc(path).set(data);
  });
}

/** What admin web's `addDoc` sends for a new draft. */
function webCreate(authorId: string) {
  return {
    sessionId: 's1', kinfolkId: 'k1', kinfolkName: 'The Wrens', kinIds: ['kin1'],
    serviceType: 'drop_in', visitDate: '2026-12-01T15:00:00Z', arrivedAt: '',
    title: 'A good afternoon', titleGeneratedByAi: false, bodyCopy: 'He ate well.',
    mediaFileIds: [], templateId: '', fieldResponses: {}, keptNotes: '', keptNotesDraft: '',
    status: 'DRAFT', sentAt: '', sentVia: '', authorId, authorDisplayName: 'Auntie',
    createdAt: '2026-12-01T16:00:00Z', updatedAt: '2026-12-01T16:00:00Z',
  };
}

/** What Android's whole-model `set` sends for a new draft (no `sentByUid` on the model). */
function androidCreate(authorId: string) {
  return {
    sessionId: 's1', kinfolkId: 'k1', kinfolkName: 'The Wrens', authorId, authorDisplayName: 'Auntie',
    kinIds: ['kin1'], serviceType: 'drop_in', visitDate: '2026-12-01T15:00:00Z', arrivedAt: '',
    departedAt: '', visitRouteId: '', templateId: '', title: '', bodyCopy: 'He ate well.',
    keptNotes: '', keptNotesDraft: '', fieldResponses: {}, petMoodSelections: {}, mediaFileIds: [],
    status: 'DRAFT', sentAt: '', sentVia: '', deliveryReceiptId: '', triageStatus: '', triagedAt: '',
    triagedBy: '', duplicateOfReportId: '', archiveReason: '',
    createdAt: '2026-12-01T16:00:00Z', updatedAt: '2026-12-01T16:00:00Z', formValues: {}, careTasks: null,
  };
}

/** What the desktop console's create sends: defaults encoded, `authorId` blank. */
function desktopCreate() {
  return { ...androidCreate(''), authorDisplayName: '' };
}

/** A tale the owner wrote and sent, as `sendKinTaleReport` leaves it. */
function sentByOwner() {
  return {
    kinfolkId: 'k1', sessionId: 's1', title: 'A good afternoon', bodyCopy: 'He ate well.',
    status: 'SENT', sentAt: '2026-12-01T17:00:00Z', sentVia: 'pending',
    authorId: OWNER, sentByUid: OWNER,
  };
}

/** A tale an Auntie wrote and sent. */
function sentByAuntie() {
  return { ...sentByOwner(), authorId: AUNTIE, sentByUid: AUNTIE };
}

describe('rules: kin_care_reports, who wrote and who sent a KinTale', () => {
  afterEach(async () => cleanup());
  afterAll(async () => shutdown());

  // ── Creates the clients make today ─────────────────────────────────────────

  it('admin web: an Auntie creates a draft stamped with her own uid', async () => {
    const env = await getEnv();
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(webCreate(AUNTIE)));
  });

  it('admin web: the owner creates a draft stamped with her own uid', async () => {
    const env = await getEnv();
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set(webCreate(OWNER)));
  });

  it('Android: the whole-model create with her own uid', async () => {
    const env = await getEnv();
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(androidCreate(AUNTIE)));
  });

  it('desktop: the whole-model create with a blank authorId', async () => {
    const env = await getEnv();
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set(desktopCreate()));
  });

  it('a create with no authorId at all', async () => {
    const env = await getEnv();
    const { authorId: _omit, ...rest } = webCreate(AUNTIE);
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(rest));
  });

  it('the test admin creates a draft in its own household', async () => {
    const env = await getEnv();
    await assertSucceeds(
      asTestAdmin(env).firestore().doc(`kin_care_reports/${TEST_TRIBE}-r1`)
        .set({ ...webCreate('test-admin-uid'), kinfolkId: TEST_TRIBE }),
    );
  });

  // ── Creates that carry the server's fields ─────────────────────────────────

  it("an Auntie cannot create a draft stamped with the owner's uid", async () => {
    const env = await getEnv();
    await assertFails(asAuntie(env).firestore().doc(REPORT).set(webCreate(OWNER)));
  });

  it("an Auntie cannot create a draft stamped with another Auntie's uid", async () => {
    const env = await getEnv();
    await assertFails(asAuntie(env).firestore().doc(REPORT).set(webCreate(OTHER_AUNTIE)));
  });

  it('no client create carries sentByUid, her own uid included', async () => {
    const env = await getEnv();
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ ...webCreate(AUNTIE), sentByUid: AUNTIE }));
    await assertFails(asOwner(env).firestore().doc(REPORT).set({ ...webCreate(OWNER), sentByUid: OWNER }));
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ ...webCreate(AUNTIE), sentByUid: '' }));
  });

  it('no client creates a SENT row, in any letter case', async () => {
    const env = await getEnv();
    await assertFails(asOwner(env).firestore().doc(REPORT).set({ ...webCreate(OWNER), status: 'SENT' }));
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ ...webCreate(AUNTIE), status: 'sent' }));
  });

  it('the test admin is held to the same stamps', async () => {
    const env = await getEnv();
    const fs = asTestAdmin(env).firestore();
    const doc = fs.doc(`kin_care_reports/${TEST_TRIBE}-r1`);
    await assertFails(doc.set({ ...webCreate(OWNER), kinfolkId: TEST_TRIBE }));
    await assertFails(doc.set({ ...webCreate('test-admin-uid'), kinfolkId: TEST_TRIBE, sentByUid: 'test-admin-uid' }));
    await assertFails(doc.set({ ...webCreate('test-admin-uid'), kinfolkId: TEST_TRIBE, status: 'SENT' }));
  });

  // ── Draft saves the clients make today ─────────────────────────────────────

  it('a draft save of the changed fields still lands, for an Auntie and the owner', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(AUNTIE) });
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(
      { bodyCopy: 'He ate well and napped.', updatedAt: '2026-12-01T16:05:00Z' }, { merge: true },
    ));
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set(
      { title: 'Nap time', fieldResponses: { 'kin1|fed': { boolValue: true } }, updatedAt: '2026-12-01T16:06:00Z' },
      { merge: true },
    ));
  });

  it('a save that writes authorId back with its stored value still lands', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(AUNTIE) });
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set(
      { authorId: AUNTIE, status: 'DRAFT', bodyCopy: 'Edited.' }, { merge: true },
    ));
  });

  // ── Updates that change the server's fields ────────────────────────────────

  it('authorId does not change on an update, from any client', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(AUNTIE) });
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ authorId: OWNER }, { merge: true }));
    await assertFails(asOwner(env).firestore().doc(REPORT).set({ authorId: OWNER }, { merge: true }));
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ authorId: '' }, { merge: true }));
  });

  it('authorId is not added to a draft that has none', async () => {
    const env = await getEnv();
    const { authorId: _omit, ...rest } = webCreate(AUNTIE);
    await seed(REPORT, rest);
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ authorId: AUNTIE }, { merge: true }));
  });

  it('sentByUid is not set, changed or removed by a client', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(AUNTIE) });
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ sentByUid: AUNTIE }, { merge: true }));
    await assertFails(asOwner(env).firestore().doc(REPORT).set({ sentByUid: OWNER }, { merge: true }));

    await seed(REPORT, sentByAuntie());
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ sentByUid: OWNER }, { merge: true }));
    await assertFails(asOwner(env).firestore().doc(REPORT).update({ sentByUid: OWNER }));
    const { sentByUid: _drop, ...withoutSender } = sentByAuntie();
    await assertFails(asOwner(env).firestore().doc(REPORT).set(withoutSender));
  });

  it('a client does not send a draft by setting its status', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(OWNER) });
    await assertFails(asOwner(env).firestore().doc(REPORT).update({ status: 'SENT', sentVia: 'catalog' }));
    await assertFails(asAuntie(env).firestore().doc(REPORT).update({ status: 'SENT' }));
  });

  it('a sent tale is not moved back to a draft', async () => {
    const env = await getEnv();
    await seed(REPORT, sentByOwner());
    await assertFails(asOwner(env).firestore().doc(REPORT).update({ status: 'DRAFT' }));
    await assertFails(asAuntie(env).firestore().doc(REPORT).update({ status: 'DRAFT', bodyCopy: 'Rewritten.' }));
  });

  // ── How a tale went out, and where it came from ──────────────────────────
  it('a create carries no sourceDraftId and no sentVia but a blank one', async () => {
    const env = await getEnv();
    const fs = asAuntie(env).firestore();
    await assertFails(fs.doc(REPORT).set({ ...webCreate(AUNTIE), sourceDraftId: 'gd1' }));
    await assertFails(fs.doc(REPORT).set({ ...webCreate(AUNTIE), sourceDraftId: '' }));
    await assertFails(fs.doc(REPORT).set({ ...webCreate(AUNTIE), sentVia: 'legacy_visit_logs' }));
    await assertFails(asOwner(env).firestore().doc(REPORT).set({ ...webCreate(OWNER), sentVia: 'catalog' }));
    const { sentVia: _v, ...noSentVia } = webCreate(AUNTIE);
    await assertSucceeds(fs.doc(REPORT).set(noSentVia));
  });
  it('sentVia and sourceDraftId stay as stored on an update', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...sentByOwner(), sourceDraftId: 'gd1' });
    const owner = asOwner(env).firestore();
    await assertFails(owner.doc(REPORT).set({ sourceDraftId: '' }, { merge: true }));
    await assertFails(owner.doc(REPORT).set({ sentVia: 'catalog' }, { merge: true }));
    await seed('kin_care_reports/legacy_79', { ...sentByOwner(), sentVia: 'legacy_visit_logs' });
    await assertFails(owner.doc('kin_care_reports/legacy_79').set({ sentVia: 'pending' }, { merge: true }));
    await seed('kin_care_reports/r3', { ...webCreate(AUNTIE) });
    await assertFails(asAuntie(env).firestore().doc('kin_care_reports/r3').set({ sourceDraftId: 'gd1' }, { merge: true }));
  });
  it("desktop: a field-diff save carrying the server's fields at their stored values still lands", async () => {
    const env = await getEnv();
    await seed(REPORT, sentByOwner());
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set({
      status: 'SENT', authorId: OWNER, sentVia: 'pending', sentAt: '2026-12-01T17:00:00Z', bodyCopy: 'Corrected.',
    }, { merge: true }));
  });
  // ── A visit's draft (#2040, reopened by whoever writes the visit's KinTale) ─
  it("an Auntie finishes a visit draft the owner started", async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(OWNER) });
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(
      { bodyCopy: 'Finished at the visit.', mediaFileIds: ['m1'] }, { merge: true },
    ));
  });
  it("an Auntie finishes a visit draft another Auntie, or the desktop console, started", async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(OTHER_AUNTIE) });
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set({ title: 'Picked up' }, { merge: true }));
    await seed('kin_care_reports/r2', desktopCreate());
    await assertSucceeds(asAuntie(env).firestore().doc('kin_care_reports/r2').set({ bodyCopy: 'Picked up.' }, { merge: true }));
  });
  // ── Changing a sent tale (#1940, "Save changes" on admin web and Android) ──

  it("the owner saves changes to her own sent tale and to an Auntie's", async () => {
    const env = await getEnv();
    await seed(REPORT, sentByOwner());
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set(
      { bodyCopy: 'He ate well. Corrected.', updatedAt: '2026-12-01T18:00:00Z' }, { merge: true },
    ));
    await seed('kin_care_reports/r2', sentByAuntie());
    await assertSucceeds(asOwner(env).firestore().doc('kin_care_reports/r2').set(
      { title: 'Retitled', mediaFileIds: ['m1'] }, { merge: true },
    ));
  });

  it('an Auntie saves changes to a sent tale she made', async () => {
    const env = await getEnv();
    await seed(REPORT, sentByAuntie());
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(
      { bodyCopy: 'He ate well. Added a line.', keptNotes: '', keptNotesDraft: '', updatedAt: '2026-12-01T18:00:00Z' },
      { merge: true },
    ));
  });

  it("an Auntie does not change the text of a sent tale the owner made", async () => {
    const env = await getEnv();
    await seed(REPORT, sentByOwner());
    const fs = asAuntie(env).firestore();
    await assertFails(fs.doc(REPORT).set({ bodyCopy: 'Rewritten.' }, { merge: true }));
    await assertFails(fs.doc(REPORT).set({ title: 'Retitled' }, { merge: true }));
    await assertFails(fs.doc(REPORT).set({ mediaFileIds: ['m1'] }, { merge: true }));
    await assertFails(fs.doc(REPORT).set({ fieldResponses: { 'kin1|fed': { boolValue: true } } }, { merge: true }));
  });

  it("an Auntie does not change the text of a sent tale another Auntie made", async () => {
    const env = await getEnv();
    await seed(REPORT, sentByAuntie());
    await assertFails(asAuntie(env, OTHER_AUNTIE).firestore().doc(REPORT).set({ bodyCopy: 'Rewritten.' }, { merge: true }));
  });

  it('a sent tale with no authorId is changed by the owner only', async () => {
    const env = await getEnv();
    const { authorId: _a, sentByUid: _s, ...legacy } = sentByOwner();
    await seed(REPORT, legacy);
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ bodyCopy: 'Rewritten.' }, { merge: true }));
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set({ bodyCopy: 'Corrected.' }, { merge: true }));
  });

  it('the test admin saves changes to a sent tale in its own household, and nowhere else', async () => {
    const env = await getEnv();
    await seed(`kin_care_reports/${TEST_TRIBE}-r1`, { ...sentByOwner(), kinfolkId: TEST_TRIBE });
    await seed(REPORT, sentByOwner());
    const fs = asTestAdmin(env).firestore();
    await assertSucceeds(fs.doc(`kin_care_reports/${TEST_TRIBE}-r1`).set({ bodyCopy: 'Walk edit.' }, { merge: true }));
    await assertFails(fs.doc(REPORT).set({ bodyCopy: 'Walk edit.' }, { merge: true }));
    await assertFails(fs.doc(`kin_care_reports/${TEST_TRIBE}-r1`).set({ sentByUid: 'test-admin-uid' }, { merge: true }));
  });

  // ── Who else wrote a tale's text (`textEditorUids`, onKinTaleTextEdit) ────

  it('no client create carries textEditorUids, empty or not', async () => {
    const env = await getEnv();
    await assertFails(asAuntie(env).firestore().doc(REPORT).set({ ...webCreate(AUNTIE), textEditorUids: [] }));
    await assertFails(asOwner(env).firestore().doc(REPORT).set({ ...webCreate(OWNER), textEditorUids: [OWNER] }));
    await assertFails(asOwner(env).firestore().doc(REPORT).set({ ...androidCreate(OWNER), textEditorUids: [] }));
  });

  it('textEditorUids is not added, changed or removed by a client', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(OWNER) });
    const auntie = asAuntie(env).firestore();
    const owner = asOwner(env).firestore();
    await assertFails(auntie.doc(REPORT).set({ textEditorUids: [] }, { merge: true }));
    await assertFails(owner.doc(REPORT).set({ textEditorUids: [OWNER] }, { merge: true }));

    await seed(REPORT, { ...webCreate(OWNER), textEditorUids: [AUNTIE] });
    await assertFails(auntie.doc(REPORT).set({ textEditorUids: [] }, { merge: true }));
    await assertFails(auntie.doc(REPORT).update({ textEditorUids: [OWNER] }));
    await assertFails(owner.doc(REPORT).set({ textEditorUids: [AUNTIE, OTHER_AUNTIE] }, { merge: true }));
    await assertFails(owner.doc(REPORT).set({ ...webCreate(OWNER), bodyCopy: 'Whole document, list dropped.' }));

    await seed('kin_care_reports/r2', { ...sentByOwner(), textEditorUids: [AUNTIE] });
    await assertFails(owner.doc('kin_care_reports/r2').set({ textEditorUids: [] }, { merge: true }));
  });

  it('a visit draft that already lists an editor is still finished and saved by staff', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...webCreate(OWNER), textEditorUids: [OTHER_AUNTIE] });
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(
      { bodyCopy: 'Finished at the visit.', mediaFileIds: ['m1'], updatedAt: '2026-12-01T16:05:00Z' }, { merge: true },
    ));
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).update({ title: 'Nap time' }));
  });

  it('a sent tale that lists an editor is still changed by the owner', async () => {
    const env = await getEnv();
    await seed(REPORT, { ...sentByOwner(), textEditorUids: [AUNTIE] });
    await assertSucceeds(asOwner(env).firestore().doc(REPORT).set({ bodyCopy: 'Corrected.' }, { merge: true }));
  });

  it('a write to a sent tale that changes none of its text is not held to who made it', async () => {
    const env = await getEnv();
    await seed(REPORT, sentByOwner());
    await assertSucceeds(asAuntie(env).firestore().doc(REPORT).set(
      { status: 'SENT', updatedAt: '2026-12-01T18:00:00Z' }, { merge: true },
    ));
  });
});
