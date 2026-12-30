import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { callableRequest } from './_helpers/callableRequest';

/**
 * #2932: a portal reply, a KinTale and a KinTale comment each keep the voice
 * the owner chose, in `voice_choices`, and never on the row a household or an
 * Auntie reads.
 */
const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));

import { replyToConversationHandler } from '../src/admin/conversations';
import { sendKinTaleReportHandler } from '../src/admin/kinTaleDrafts';
import { addKinTaleCommentHandler } from '../src/portal/kinTaleEngagement';

const owner = (data: unknown) => callableRequest(data, { uid: 'owner1', token: { admin: true } });
const auntie = (data: unknown) => callableRequest(data, { uid: 'auntie1', token: { staffRole: 'auntie' } });
const household = (data: unknown) => callableRequest(data, { uid: 'kf-user', token: {} });

let ctx: ReturnType<typeof buildDbMock>;
beforeEach(() => {
  ctx = buildDbMock({
    writeThrough: true,
    docs: {
      'kinfolk/kf1': { firstName: 'Ottoline', lastName: 'Vashti' },
      'clients/kf-user': { kinfolkIds: ['kf1'] },
      'kin_care_reports/r1': { kinfolkId: 'kf1', sessionId: 's1', templateId: '', status: 'DRAFT', bodyCopy: 'A slow loop today.' },
      'kin_care_sessions/s1': { kinfolkId: 'kf1', sentReportCount: 0 },
    },
  });
  mocks.dbFn.mockReset().mockReturnValue(ctx.db);
});

const choices = () => ctx.writes.filter((w) => w.path.startsWith('voice_choices/'));
const elsewhere = () => [...ctx.writes.filter((w) => !w.path.startsWith('voice_choices/')), ...ctx.adds];

const sends = [
  {
    kind: 'inbox_reply',
    send: async (req: typeof owner, extra: object) =>
      (await replyToConversationHandler(req({ kinfolkId: 'kf1', body: 'See you Tuesday.', ...extra }))).messageId,
  },
  {
    kind: 'kintale',
    send: async (req: typeof owner, extra: object) =>
      (await sendKinTaleReportHandler(req({ reportId: 'r1', ...extra }))).reportId,
  },
  {
    kind: 'kintale_comment',
    send: async (req: typeof owner, extra: object) =>
      (await addKinTaleCommentHandler(req({ taleId: 'r1', body: 'So glad you liked it.', ...extra }))).commentId,
  },
];

describe.each(sends)('#2932 voice choice on $kind', ({ kind, send }) => {
  it('keeps the voices the owner chose, by the id of the row they belong to', async () => {
    const id = await send(owner, { trainsVoices: ['laina', 'auntie'] });
    expect(choices()).toHaveLength(1);
    expect(choices()[0]!.path).toBe(`voice_choices/${kind}__${id}`);
    expect(choices()[0]!.data).toMatchObject({ kind, trainsVoices: ['auntie', 'laina'], actorUid: 'owner1' });
  });

  it('puts nothing about a voice on the row itself', async () => {
    await send(owner, { trainsVoices: ['laina'] });
    expect(elsewhere().length).toBeGreaterThan(0);
    for (const w of elsewhere()) expect(JSON.stringify(w.data)).not.toMatch(/trainsVoices|laina/i);
  });

  it('keeps no record when the choice is Auntie, or when there is none', async () => {
    await send(owner, { trainsVoices: ['auntie'] });
    expect(choices()).toEqual([]);
  });

  it('sends with no choice at all, as an older client does', async () => {
    await expect(send(owner, {})).resolves.toBeTruthy();
    expect(choices()).toEqual([]);
  });

  it('an Auntie asking for LAINA still sends, and no choice is kept', async () => {
    await expect(send(auntie, { trainsVoices: ['laina'] })).resolves.toBeTruthy();
    expect(choices()).toEqual([]);
  });

  it('refuses a voice it does not know, and an empty list, and sends nothing', async () => {
    await expect(send(owner, { trainsVoices: ['someone'] })).rejects.toThrow();
    await expect(send(owner, { trainsVoices: [] })).rejects.toThrow();
    expect(ctx.writes).toEqual([]);
    expect(ctx.adds).toEqual([]);
  });
});

describe('#2932 callers and retries', () => {
  it('a household naming a voice on its own comment keeps no choice', async () => {
    await addKinTaleCommentHandler(household({ taleId: 'r1', body: 'Thank you!', trainsVoices: ['laina'] }));
    expect(choices()).toEqual([]);
  });

  it('a second send of a KinTale already sent does not change its voice', async () => {
    await sendKinTaleReportHandler(owner({ reportId: 'r1', trainsVoices: ['laina'] }));
    const again = await sendKinTaleReportHandler(owner({ reportId: 'r1', trainsVoices: ['auntie', 'laina'] }));
    expect(again.alreadySent).toBe(true);
    expect(choices()).toHaveLength(1);
    expect(choices()[0]!.data.trainsVoices).toEqual(['laina']);
  });
});
