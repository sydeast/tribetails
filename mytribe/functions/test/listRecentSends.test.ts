import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));

import { listRecentSendsHandler, mergeRecentSends, replyRow } from '../src/admin/listRecentSends';

const req = { data: {}, auth: { uid: 'admin1', token: { admin: true } } } as unknown as CallableRequest<unknown>;

beforeEach(() => mocks.dbFn.mockReset());

/** #2066: the reply query refused, as it is while its index is still building. */
function withoutReplyIndex(db: any): any {
  db.collectionGroup = () => ({
    where: () => ({ orderBy: () => ({ limit: () => ({ get: () => Promise.reject(new Error('FAILED_PRECONDITION: index')) }) }) }),
  });
  return db;
}

describe('listRecentSends (#1610)', () => {
  it('lists Inbox replies and broadcasts, not only 1:1 external sends (thread summaries while the reply index builds)', async () => {
    mocks.dbFn.mockReturnValue(
      withoutReplyIndex(buildDbMock({
        queryDocs: {
          external_messages: [
            { id: 'e1', data: { channel: 'email', recipientRedacted: 'c***@hanasamku.com', subject: 'Hi', sentAtMs: 100, counts: { delivered: 1 }, wordsFrom: 'office', body: 'Kept for the voice only.', trainsVoices: ['laina'], nameWords: ['quillon'] } },
          ],
          broadcasts: [
            { id: 'b1', data: { channels: ['email', 'sms'], subject: 'Holiday hours', criteriaDescription: 'All active kinfolk', recipientCount: 12, sentAtMs: 300 } },
          ],
          conversations: [
            { id: 'kf1', data: { kinfolkName: 'Dre East', lastSenderRole: 'auntie', lastMessagePreview: 'See you Tuesday', lastMessageAtMs: 200 } },
            { id: 'kf2', data: { kinfolkName: 'Sam Rowan', lastSenderRole: 'kinfolk', lastMessagePreview: 'Thanks!', lastMessageAtMs: 400 } },
          ],
        },
      }).db),
    );
    const { sends } = await listRecentSendsHandler(req);
    expect(sends.map((s) => [s.kind, s.id])).toEqual([
      ['broadcast', 'broadcast_b1'],
      ['reply', 'reply_kf1'],
      ['external', 'e1'],
    ]);
    const reply = sends.find((s) => s.kind === 'reply');
    expect(reply).toMatchObject({ channel: 'message', recipientRedacted: 'Dre East', preview: 'See you Tuesday', sentAtMs: 200 });
    const bc = sends.find((s) => s.kind === 'broadcast');
    expect(bc).toMatchObject({ channel: 'broadcast', recipientCount: 12, channels: ['email', 'sms'], subject: 'Holiday hours' });
    expect(sends.find((s) => s.kind === 'external')?.counts.delivered).toBe(1);
    // #2489: the words a send row keeps are for the voice, never sent to a screen.
    expect(JSON.stringify(sends)).not.toContain('Kept for the voice only.');
    // #2725: nor the voice it teaches, nor the name words of its address.
    expect(JSON.stringify(sends)).not.toContain('laina');
    expect(JSON.stringify(sends)).not.toContain('quillon');
  });

  it('#2066: lists every Auntie reply, an earlier one in the same thread and one the household has answered since', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: { 'conversations/kf1': { kinfolkName: 'Dre East' }, 'conversations/kf2': { kinfolkName: 'Sam Rowan' } },
        queryDocs: { external_messages: [], broadcasts: [] },
        collectionGroupDocs: {
          messages: [
            { id: 'm3', path: 'conversations/kf1/messages/m3', data: { senderRole: 'auntie', body: '<p>Late reply</p>', createdAtMs: 2300 } },
            { id: 'm2', path: 'conversations/kf1/messages/m2', data: { senderRole: 'auntie', body: 'See you at 11:30', createdAtMs: 1130 } },
            { id: 'm1', path: 'conversations/kf1/messages/m1', data: { senderRole: 'auntie', body: 'Back in July', createdAtMs: 718 } },
            { id: 'x1', path: 'conversations/kf2/messages/x1', data: { senderRole: 'kinfolk', body: 'Thanks!', createdAtMs: 1500 } },
            { id: 'y1', path: 'conversations/kf2/messages/y1', data: { senderRole: 'auntie', body: 'Welcome', createdAtMs: 900 } },
          ],
        },
      }).db,
    );
    const { sends } = await listRecentSendsHandler(req);
    expect(sends.map((s) => [s.id, s.recipientRedacted, s.preview])).toEqual([
      ['reply_kf1_m3', 'Dre East', 'Late reply'],
      ['reply_kf1_m2', 'Dre East', 'See you at 11:30'],
      ['reply_kf2_y1', 'Sam Rowan', 'Welcome'],
      ['reply_kf1_m1', 'Dre East', 'Back in July'],
    ]);
    expect(sends.every((s) => s.kind === 'reply' && s.channel === 'message')).toBe(true);
  });

  it('#2068: a send to a household is titled by the household, an older row by its masked address', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: { 'kinfolk/kf1': { firstName: 'Dre', lastName: 'East' } },
        queryDocs: {
          external_messages: [
            { id: 'e1', data: { channel: 'email', recipientRedacted: 'c***@hanasamku.com', kinfolkId: 'kf1', sentAtMs: 200 } },
            { id: 'e2', data: { channel: 'email', recipientRedacted: 'p***@hanasamku.com', sentAtMs: 100 } },
            { id: 'e3', data: { channel: 'sms', recipientRedacted: '+1******0001', kinfolkId: 'gone', sentAtMs: 50 } },
          ],
          broadcasts: [],
          conversations: [],
        },
      }).db,
    );
    const { sends } = await listRecentSendsHandler(req);
    expect(sends.map((s) => s.recipientRedacted)).toEqual(['Dre East', 'p***@hanasamku.com', '+1******0001']);
  });

  it('is empty only when nothing at all was sent', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: {} }).db);
    expect((await listRecentSendsHandler(req)).sends).toEqual([]);
  });

  it('a thread the household answered last is not a send', () => {
    expect(replyRow('kf', { lastSenderRole: 'kinfolk', lastMessageAtMs: 1 })).toBeNull();
  });

  it('merges newest first and caps the list', () => {
    const rows = [5, 1, 9].map((t) => ({ ...replyRow(`k${t}`, { lastSenderRole: 'auntie', lastMessageAtMs: t })! }));
    expect(mergeRecentSends(rows, 2).map((r) => r.sentAtMs)).toEqual([9, 5]);
  });
});
