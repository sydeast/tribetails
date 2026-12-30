import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { callableRequest } from './_helpers/callableRequest';

/**
 * #1563: a generated KinTale draft could be counted on Home and listed under
 * KinTales > Drafts, but nothing could send it to its household or delete it.
 * These handlers are that path; every client calls them.
 */

const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  enqueue: vi.fn().mockResolvedValue(undefined),
  resolveUid: vi.fn().mockResolvedValue('uid_robyn'),
  claim: vi.fn().mockResolvedValue(true),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
// For the last publish test, which hands the written report to the real
// onKinTaleCreate handler. Only its outbound seams are doubled.
vi.mock('../src/lib/reconcileStatus', () => ({ seedReconcileStatus: vi.fn().mockResolvedValue('seeded') }));
vi.mock('../src/lib/wrapTrigger', () => ({ wrapTrigger: (_n: string, fn: (...a: unknown[]) => unknown) => fn }));
vi.mock('../src/notifications/dispatcher', () => ({ enqueueNotification: mocks.enqueue }));
vi.mock('../src/lib/resolveKinfolkUid', () => ({ resolveKinfolkUid: mocks.resolveUid }));
vi.mock('../src/lib/kinTalePublishClaim', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/kinTalePublishClaim')>()),
  claimKinTalePublish: mocks.claim,
}));

import {
  publishGeneratedDraftHandler,
  deleteGeneratedDraftHandler,
  DRAFT_STATUS_PUBLISHED,
} from '../src/admin/kinTaleDrafts';
import { writeAuditEntry } from '../src/lib/writeAuditEntry';
import { onKinTaleCreateHandler } from '../src/triggers/onKinTaleCreate';

const auditMock = writeAuditEntry as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.enqueue.mockClear();
  auditMock.mockClear();
});

const admin = (data: unknown) => callableRequest(data, { uid: 'admin1', token: { admin: true, name: 'Syd' } });

/** A May-era n8n draft: camelCase, `pending`, the shape the walk's five drafts carry. */
const MIGRATED_DRAFT = {
  status: 'pending',
  communicationType: 'visit_report',
  kinfolkId: 'kf-robyn',
  kinfolkName: 'Robyn',
  generatedCopy: 'Biscuit had a great walk.',
  createdOn: '2026-05-23T22:23:00.000Z',
};

/** A generate.js draft: snake_case, `generated`. */
const GENERATE_JS_DRAFT = {
  status: 'generated',
  communication_type: 'visit_report',
  kinfolk_id: 'kf-olivia',
  kinfolk_name: 'Olivia',
  generated_copy: 'Mochi napped in the sun.',
  generated_title: 'A sunny nap',
  generated_at: '2026-05-23T22:47:00.000Z',
};

function db(docs: Record<string, Record<string, unknown> | null>) {
  const ctx = buildDbMock({ docs, writeThrough: true });
  mocks.dbFn.mockReturnValue(ctx.db);
  return { ctx, docs };
}

function reportWrites(ctx: ReturnType<typeof buildDbMock>) {
  return ctx.writes.filter((w: { path: string }) => w.path.startsWith('kin_care_reports/'));
}

describe('publishGeneratedDraft', () => {
  it('writes a SENT kin_care_reports doc for the household and stamps the draft, in one go', async () => {
    const { ctx, docs } = db({
      'generated_drafts/d1': { ...MIGRATED_DRAFT },
      'kinfolk/kf-robyn': { firstName: 'Robyn', lastName: 'Hale' },
    });

    const res = await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: '  Edited: Biscuit had a great walk.  ' }));

    expect(res.ok).toBe(true);
    expect(res.alreadyPublished).toBe(false);
    const writes = reportWrites(ctx);
    expect(writes).toHaveLength(1);
    const report = writes[0]!.data as Record<string, unknown>;
    expect(writes[0]!.path).toBe(`kin_care_reports/${res.reportId}`);
    expect(report).toMatchObject({
      kinfolkId: 'kf-robyn',
      kinfolkName: 'Robyn Hale',
      bodyCopy: 'Edited: Biscuit had a great walk.',
      status: 'SENT',
      sentVia: 'pending',
      sessionId: '',
      sourceDraftId: 'd1',
      authorId: 'admin1',
      authorDisplayName: 'Syd',
    });
    // getMyKinTales lists a tale only when `sentAt > ''`.
    expect(typeof report['sentAt']).toBe('string');
    expect((report['sentAt'] as string) > '').toBe(true);

    expect(docs['generated_drafts/d1']).toMatchObject({
      status: DRAFT_STATUS_PUBLISHED,
      publishedReportId: res.reportId,
      generatedCopy: 'Edited: Biscuit had a great walk.',
      approvedBy: 'admin1',
    });
    const audit = auditMock.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(audit.find((a) => a['event'] === 'KINTALE_DRAFT_PUBLISHED')).toBeDefined();
  });

  it('#2911: a stored draft with a note to the office in it is not sent until that part is gone', async () => {
    const copy = "Here's the KinTale for Biscuit:\nBiscuit had a great walk.";
    const { ctx, docs } = db({
      'generated_drafts/d1': { ...MIGRATED_DRAFT, generatedCopy: copy },
      'kinfolk/kf-robyn': { firstName: 'Robyn', lastName: 'Hale' },
    });
    await expect(publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: copy }))).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { code: 'draft_has_office_notes' },
    });
    expect(reportWrites(ctx)).toHaveLength(0);
    expect(docs['generated_drafts/d1']).toMatchObject({ status: 'pending' });
    const res = await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'Biscuit had a great walk.' }));
    expect(res.alreadyPublished).toBe(false);
  });
  it('#1747: the published entry says what happened in words, the ids stay in the payload', async () => {
    db({ 'generated_drafts/d1': { ...MIGRATED_DRAFT }, 'kinfolk/kf-robyn': { firstName: 'Robyn', lastName: 'Hale' } });
    const res = await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'Biscuit had a great walk.' }));
    const audit = auditMock.mock.calls.map((c) => c[0] as Record<string, unknown>);
    const entry = audit.find((a) => a['event'] === 'KINTALE_DRAFT_PUBLISHED');
    expect(entry?.['description']).toBe('Sent a KinTale draft');
    expect(entry?.['payload']).toMatchObject({ draftId: 'd1', reportId: res.reportId });
  });

  it('reads the snake_case spelling generate.js writes, title included', async () => {
    const { ctx } = db({
      'generated_drafts/d2': { ...GENERATE_JS_DRAFT },
      'kinfolk/kf-olivia': { firstName: 'Olivia' },
    });

    const res = await publishGeneratedDraftHandler(admin({ draftId: 'd2', bodyCopy: 'Mochi napped in the sun.' }));

    const report = reportWrites(ctx)[0]!.data as Record<string, unknown>;
    expect(res.alreadyPublished).toBe(false);
    expect(report['kinfolkId']).toBe('kf-olivia');
    expect(report['title']).toBe('A sunny nap');
    expect(report['titleGeneratedByAi']).toBe(true);
  });

  it('a typed headline wins over the generated one and is not labelled as the machine\'s', async () => {
    const { ctx } = db({
      'generated_drafts/d2': { ...GENERATE_JS_DRAFT },
      'kinfolk/kf-olivia': { firstName: 'Olivia' },
    });
    await publishGeneratedDraftHandler(admin({ draftId: 'd2', bodyCopy: 'x', title: 'Nap report' }));
    const report = reportWrites(ctx)[0]!.data as Record<string, unknown>;
    expect(report['title']).toBe('Nap report');
    expect(report['titleGeneratedByAi']).toBe(false);
  });

  it('a second call for the same draft returns the first report and writes nothing new', async () => {
    const { ctx } = db({
      'generated_drafts/d1': { ...MIGRATED_DRAFT },
      'kinfolk/kf-robyn': { firstName: 'Robyn' },
    });
    const first = await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'one' }));
    auditMock.mockClear();
    const second = await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'two' }));

    expect(second).toEqual({ ok: true, reportId: first.reportId, alreadyPublished: true });
    expect(reportWrites(ctx)).toHaveLength(1);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it('publishes a draft that an earlier approve left at `approved` (it reached nobody)', async () => {
    const { ctx } = db({
      'generated_drafts/d1': { ...MIGRATED_DRAFT, status: 'approved' },
      'kinfolk/kf-robyn': { firstName: 'Robyn' },
    });
    const res = await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'x' }));
    expect(res.alreadyPublished).toBe(false);
    expect(reportWrites(ctx)).toHaveLength(1);
  });

  it('refuses a draft with no household', async () => {
    const { ctx } = db({ 'generated_drafts/d3': { ...MIGRATED_DRAFT, kinfolkId: '' } });
    await expect(publishGeneratedDraftHandler(admin({ draftId: 'd3', bodyCopy: 'x' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(reportWrites(ctx)).toHaveLength(0);
  });

  it('refuses a draft whose household no longer exists', async () => {
    const { ctx } = db({ 'generated_drafts/d1': { ...MIGRATED_DRAFT }, 'kinfolk/kf-robyn': null });
    await expect(publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'x' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(reportWrites(ctx)).toHaveLength(0);
  });

  it('refuses an empty body', async () => {
    db({ 'generated_drafts/d1': { ...MIGRATED_DRAFT }, 'kinfolk/kf-robyn': { firstName: 'Robyn' } });
    await expect(publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: '   ' }))).rejects.toMatchObject({
      code: 'invalid-argument',
    });
  });

  it('a missing draft is not-found', async () => {
    db({ 'generated_drafts/gone': null });
    await expect(publishGeneratedDraftHandler(admin({ draftId: 'gone', bodyCopy: 'x' }))).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('refuses a namespaced list-row id: the client must send the bare doc id', async () => {
    db({});
    await expect(
      publishGeneratedDraftHandler(admin({ draftId: 'generated_drafts/d1', bodyCopy: 'x' })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('refuses an unauthenticated caller', async () => {
    db({});
    await expect(publishGeneratedDraftHandler(callableRequest({ draftId: 'd1', bodyCopy: 'x' }))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });

  it('the report it writes is one onKinTaleCreate announces to the household', async () => {
    const { ctx } = db({
      'generated_drafts/d1': { ...MIGRATED_DRAFT },
      'kinfolk/kf-robyn': { firstName: 'Robyn' },
    });
    const res = await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'x' }));
    const report = reportWrites(ctx)[0]!.data as Record<string, unknown>;
    mocks.dbFn.mockReturnValue(buildDbMock({}).db);
    await onKinTaleCreateHandler({ params: { reportId: res.reportId }, data: { data: () => report } });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'kintale.published',
        recipientUid: 'uid_robyn',
        data: expect.objectContaining({ kinfolkId: 'kf-robyn', taleId: res.reportId }),
      }),
    );
  });
});

describe('publishGeneratedDraft: an Auntie sends KinTale drafts only', () => {
  /** #2443: a KinTale draft she made, stamped with her uid by the generator. */
  const HERS = { ...GENERATE_JS_DRAFT, createdBy: 'auntie1' };
  const auntie = (data: unknown) =>
    callableRequest(data, { uid: 'auntie1', token: { staffRole: 'auntie', name: 'Tia' } });
  const HOUSEHOLDS = {
    'kinfolk/kf-olivia': { firstName: 'Olivia' },
    'kinfolk/kf-robyn': { firstName: 'Robyn' },
  };

  async function notThereForHer(draft: Record<string, unknown>) {
    const before = { ...draft };
    const { ctx, docs } = db({ 'generated_drafts/d1': draft, ...HOUSEHOLDS });
    await expect(publishGeneratedDraftHandler(auntie({ draftId: 'd1', bodyCopy: 'Her words' }))).rejects.toMatchObject({
      code: 'not-found',
      message: 'This draft no longer exists. It may have been deleted.',
    });
    // Nothing was sent and the draft is as it was.
    expect(ctx.writes).toEqual([]);
    expect(docs['generated_drafts/d1']).toEqual(before);
    expect(auditMock).not.toHaveBeenCalled();
  }

  it('HAPPY: an Auntie sends a KinTale draft', async () => {
    const { ctx, docs } = db({ 'generated_drafts/d1': { ...HERS }, ...HOUSEHOLDS });
    const res = await publishGeneratedDraftHandler(auntie({ draftId: 'd1', bodyCopy: 'Mochi napped in the sun.' }));
    expect(res.alreadyPublished).toBe(false);
    expect(reportWrites(ctx)).toHaveLength(1);
    expect(reportWrites(ctx)[0]!.data).toMatchObject({ kinfolkId: 'kf-olivia', status: 'SENT', authorId: 'auntie1' });
    expect(docs['generated_drafts/d1']).toMatchObject({ status: DRAFT_STATUS_PUBLISHED, publishedReportId: res.reportId });
  });

  it('HAPPY: both spellings saying visit_report is still a KinTale draft', async () => {
    const { ctx } = db({
      'generated_drafts/d1': { ...HERS, communicationType: 'visit_report' },
      ...HOUSEHOLDS,
    });
    await publishGeneratedDraftHandler(auntie({ draftId: 'd1', bodyCopy: 'x' }));
    expect(reportWrites(ctx)).toHaveLength(1);
  });

  it.each([
    ['a Push draft', 'push'],
    ['an Email draft', 'email'],
    ['a Text draft', 'sms'],
  ])('NEGATIVE: %s is not there for an Auntie', async (_label, type) => {
    await notThereForHer({ ...HERS, communication_type: type });
  });

  it('NEGATIVE: a draft whose type is not exactly visit_report is not there for an Auntie', async () => {
    for (const type of ['Visit_Report', ' visit_report', 'visit_report ', 'visit_report\u00a0', 7, null]) {
      auditMock.mockClear();
      await notThereForHer({ ...HERS, communication_type: type });
    }
  });

  it('NEGATIVE: a draft whose two type fields disagree is not there for an Auntie', async () => {
    await notThereForHer({ ...HERS, communicationType: 'push' });
    await notThereForHer({ ...HERS, communicationType: '' });
  });

  it('NEGATIVE: a draft with no type is not there for an Auntie', async () => {
    const { communication_type: _dropped, ...untyped } = HERS;
    await notThereForHer(untyped);
  });

  it('NEGATIVE: a draft carrying only the older spelling is not there for an Auntie', async () => {
    await notThereForHer({ ...MIGRATED_DRAFT, createdBy: 'auntie1' });
  });

  it('NEGATIVE: a sent draft of another type does not answer her with its KinTale', async () => {
    await notThereForHer({ ...HERS, communication_type: 'email', publishedReportId: 'r9' });
  });

  it('NEGATIVE: an account carrying both roles is held to KinTale drafts too', async () => {
    const { ctx } = db({
      'generated_drafts/d1': { ...HERS, communication_type: 'push', createdBy: 'confused1' },
      ...HOUSEHOLDS,
    });
    const both = callableRequest(
      { draftId: 'd1', bodyCopy: 'x' },
      { uid: 'confused1', token: { admin: true, staffRole: 'auntie' } },
    );
    await expect(publishGeneratedDraftHandler(both)).rejects.toMatchObject({ code: 'not-found' });
    expect(ctx.writes).toEqual([]);
  });

  // ── #2443 ruling: she sends only the KinTale drafts she made ─────────────
  it('NEGATIVE: #2443 a KinTale draft another Auntie made is not there for her', async () => {
    await notThereForHer({ ...HERS, createdBy: 'auntie2' });
  });

  it('NEGATIVE: #2443 a KinTale draft the owner made is not there for her', async () => {
    await notThereForHer({ ...HERS, createdBy: 'admin1' });
  });

  it('NEGATIVE: #2443 a KinTale draft with no maker on it is the owner\'s, and not there for her', async () => {
    const { createdBy: _dropped, ...unstamped } = HERS;
    await notThereForHer(unstamped);
    await notThereForHer({ ...MIGRATED_DRAFT });
  });

  it('NEGATIVE: #2443 a maker stamp that only looks like hers is not hers', async () => {
    for (const stamp of ['', ' auntie1', 'auntie1 ', 'AUNTIE1', 7, null, ['auntie1'], { uid: 'auntie1' }]) {
      await notThereForHer({ ...HERS, createdBy: stamp });
    }
  });

  it('NEGATIVE: #2443 another Auntie\'s sent draft does not answer her with its KinTale', async () => {
    // The replay answer (the report id) is not hers to have.
    await notThereForHer({ ...HERS, createdBy: 'auntie2', status: DRAFT_STATUS_PUBLISHED, publishedReportId: 'r9' });
  });

  it('HAPPY: #2443 a second tap on her own sent draft answers with the same KinTale and writes nothing', async () => {
    const { ctx } = db({
      'generated_drafts/d1': { ...HERS, status: DRAFT_STATUS_PUBLISHED, publishedReportId: 'r7' },
      ...HOUSEHOLDS,
    });
    const res = await publishGeneratedDraftHandler(auntie({ draftId: 'd1', bodyCopy: 'x' }));
    expect(res).toEqual({ ok: true, reportId: 'r7', alreadyPublished: true });
    expect(ctx.writes).toEqual([]);
  });

  it('#2443 the owner sends a KinTale draft whoever made it, an Auntie\'s included', async () => {
    for (const stamp of ['auntie1', 'auntie2', 'admin1', undefined]) {
      const draft: Record<string, unknown> = { ...HERS, createdBy: stamp };
      if (stamp === undefined) delete draft['createdBy'];
      const { ctx } = db({ 'generated_drafts/d1': draft, ...HOUSEHOLDS });
      await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'x' }));
      expect(reportWrites(ctx)).toHaveLength(1);
    }
  });

  it('the owner still sends a draft of any type, and one with only the older spelling', async () => {
    const typed = db({ 'generated_drafts/d1': { ...HERS, communication_type: 'general' }, ...HOUSEHOLDS });
    await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'x' }));
    expect(reportWrites(typed.ctx)).toHaveLength(1);

    const older = db({ 'generated_drafts/d1': { ...MIGRATED_DRAFT }, ...HOUSEHOLDS });
    await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy: 'x' }));
    expect(reportWrites(older.ctx)).toHaveLength(1);
  });
});

describe('deleteGeneratedDraft', () => {
  it('deletes an unsent draft and audits it', async () => {
    const { ctx, docs } = db({ 'generated_drafts/d1': { ...MIGRATED_DRAFT } });
    const res = await deleteGeneratedDraftHandler(admin({ draftId: 'd1' }));
    expect(res).toEqual({ ok: true, draftId: 'd1' });
    expect(ctx.deletes).toContain('generated_drafts/d1');
    expect(docs['generated_drafts/d1']).toBeUndefined();
    const audit = auditMock.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(audit.find((a) => a['event'] === 'KINTALE_DRAFT_DELETED')).toMatchObject({
      severity: 'warn',
      targetCollection: 'generated_drafts',
      // #1747: words, never the `generated_drafts/<id>` path.
      description: 'Deleted a KinTale draft',
      payload: { draftId: 'd1' },
    });
  });

  it.each([
    ['email', 'Deleted an email draft'],
    ['sms', 'Deleted a text draft'],
    ['push', 'Deleted a push draft'],
    ['social_post', 'Deleted a social post draft'],
    ['blog_post', 'Deleted a blog post draft'],
    ['general', 'Deleted a general message draft'],
    ['something_new', 'Deleted a message draft'],
  ])('#2921: deleting a %s draft is not logged as a KinTale', async (type, description) => {
    for (const draft of [{ ...GENERATE_JS_DRAFT, communication_type: type }, { ...MIGRATED_DRAFT, communicationType: type }]) {
      auditMock.mockClear();
      db({ 'generated_drafts/d1': draft });
      await deleteGeneratedDraftHandler(admin({ draftId: 'd1' }));
      expect(auditMock.mock.calls).toHaveLength(1);
      expect(auditMock.mock.calls[0]![0]).toMatchObject({ event: 'MESSAGE_DRAFT_DELETED', description, targetUid: 'd1' });
    }
  });
  it('#2921: a KinTale, and a draft with no type, still read as a KinTale draft', async () => {
    const { communicationType: _type, ...untyped } = MIGRATED_DRAFT;
    for (const draft of [{ ...GENERATE_JS_DRAFT }, untyped, { ...untyped, communicationType: '' }]) {
      auditMock.mockClear();
      db({ 'generated_drafts/d1': draft });
      await deleteGeneratedDraftHandler(admin({ draftId: 'd1' }));
      expect(auditMock.mock.calls[0]![0]).toMatchObject({ event: 'KINTALE_DRAFT_DELETED', description: 'Deleted a KinTale draft' });
    }
  });
  it('#2921: two spellings that disagree name no kind', async () => {
    db({ 'generated_drafts/d1': { ...GENERATE_JS_DRAFT, communication_type: 'email', communicationType: 'visit_report' } });
    await deleteGeneratedDraftHandler(admin({ draftId: 'd1' }));
    expect(auditMock.mock.calls[0]![0]).toMatchObject({ event: 'MESSAGE_DRAFT_DELETED', description: 'Deleted a message draft' });
  });
  it('keeps a draft that has already been sent as a KinTale', async () => {
    const { ctx } = db({ 'generated_drafts/d1': { ...MIGRATED_DRAFT, publishedReportId: 'r9' } });
    await expect(deleteGeneratedDraftHandler(admin({ draftId: 'd1' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(ctx.deletes).toHaveLength(0);
  });

  it('a missing draft is not-found', async () => {
    db({ 'generated_drafts/gone': null });
    await expect(deleteGeneratedDraftHandler(admin({ draftId: 'gone' }))).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('#2913 which voice a sent KinTale draft teaches', () => {
  const HERS = 'She looked up at me like she had just won the county fair.';
  const bodyCopy = `Mochi napped in the sun. ${HERS}`;
  const HOUSEHOLD = { 'kinfolk/kf-olivia': { firstName: 'Olivia' } };
  it('HAPPY: the owner\'s edits and her choice are kept in voice_choices, not on the draft or the KinTale (#2950)', async () => {
    const { ctx, docs } = db({ 'generated_drafts/d1': { ...GENERATE_JS_DRAFT }, ...HOUSEHOLD });
    await publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy, trainsVoices: ['laina'] }));
    expect(docs['voice_choices/generated_draft__d1']).toMatchObject({ kind: 'generated_draft', trainsVoices: ['laina'], ownWords: HERS, actorUid: 'admin1' });
    // An Auntie who made the draft can read it.
    for (const field of ['trainsVoices', 'ownWords', 'ownWordsBy', 'ownWordsAtMs']) expect(docs['generated_drafts/d1']).not.toHaveProperty(field);
    // The household reads the KinTale.
    expect(reportWrites(ctx)[0]!.data).not.toHaveProperty('ownWords');
    expect(reportWrites(ctx)[0]!.data).not.toHaveProperty('trainsVoices');
  });
  it('NEGATIVE: an Auntie\'s own edits teach no voice, whatever her call asks for', async () => {
    const { docs } = db({ 'generated_drafts/d1': { ...GENERATE_JS_DRAFT, createdBy: 'auntie1' }, ...HOUSEHOLD });
    await publishGeneratedDraftHandler(
      callableRequest({ draftId: 'd1', bodyCopy, trainsVoices: ['auntie', 'laina'] }, { uid: 'auntie1', token: { staffRole: 'auntie', name: 'Tia' } }),
    );
    expect(docs['generated_drafts/d1']).toMatchObject({ status: DRAFT_STATUS_PUBLISHED });
    expect(docs).not.toHaveProperty(['voice_choices/generated_draft__d1']);
  });
  it('NEGATIVE: an empty choice is refused before anything is written', async () => {
    const { ctx } = db({ 'generated_drafts/d1': { ...GENERATE_JS_DRAFT }, ...HOUSEHOLD });
    await expect(publishGeneratedDraftHandler(admin({ draftId: 'd1', bodyCopy, trainsVoices: [] }))).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(ctx.writes).toEqual([]);
  });
});
