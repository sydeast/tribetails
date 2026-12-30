import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  getAdmin: vi.fn(),
  multicast: vi.fn(),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: mocks.getAdmin }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<any>('firebase-admin/firestore');
  return { ...actual, FieldValue: { ...actual.FieldValue, serverTimestamp: () => '__TS__' } };
});

import { sendHouseholdPushHandler, householdPushNoticeId, PUSH_CLAIM_LEASE_MS } from '../src/admin/sendHouseholdPush';
import { toNotificationListItem } from '../src/portal/listMyNotifications';

/**
 * #2061: an approved Push draft for one household is sent, or the screen is
 * told exactly why not. The household's own settings and the operator's switch
 * for the notice apply; since #1834 "Send notices to households" does not,
 * because a push to one household is a single message.
 */

const ACTIVE_PRIMARY = { role: 'PRIMARY', status: 'ACTIVE' };
/** The approved Push draft the office is sending, written for fam1 (generate.js spelling). */
const DRAFT = { communication_type: 'push', kinfolk_id: 'fam1', status: 'approved', generated_copy: 'Biscuit had a great walk today.' };
const draftPath = 'generated_drafts/draft1';
const HOUSEHOLD = {
  [draftPath]: DRAFT,
  'kinfolk/fam1': { uid: 'uid_kin', firstName: 'Test', lastName: 'One' },
  'families/fam1/members/uid_kin': ACTIVE_PRIMARY,
};
/** The household opted in to pushes for messages from the business. */
const PUSH_ON = { 'clients/uid_kin': { notificationPrefs: { byKey: { 'message.reply': { push: true } } } } };
const TOKENS = { fcm_tokens: [{ id: 'tok-1', data: { uid: 'uid_kin' } }] };

function req(data: Record<string, unknown> = {}, uid: string | null = 'uid_admin'): CallableRequest<unknown> {
  return {
    data: { kinfolkId: 'fam1', draftId: 'draft1', body: 'Biscuit had a great walk today.', ...data },
    auth: uid ? { uid, token: { admin: true } as any } : undefined,
    rawRequest: {} as any,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

function seed(docs: Record<string, Record<string, unknown> | null>, queryDocs: Record<string, any[]> = TOKENS) {
  const store: Record<string, Record<string, unknown> | null> = { ...docs };
  const ctx = buildDbMock({ docs: store, queryDocs, writeThrough: true });
  mocks.dbFn.mockReturnValue(ctx.db);
  return { ...ctx, docs: store };
}

const noticePath = `notifications/${householdPushNoticeId('draft1')}`;
/** The approved draft holding these words: the send pushes the stored copy and nothing else (#2389). */
const draftSaying = (copy: string) => ({ [draftPath]: { ...DRAFT, generated_copy: copy } });

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.multicast.mockReset().mockResolvedValue({ successCount: 1, responses: [{ success: true, messageId: 'fcm-1' }] });
  mocks.getAdmin.mockReset().mockReturnValue({ messaging: () => ({ sendEachForMulticast: mocks.multicast }) });
});

describe('sendHouseholdPush (#2061)', () => {
  it('HAPPY: pushes the approved line to the household and puts it on their notifications list', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, 'business_settings/business_settings': { householdNotificationsLive: true, businessName: 'The Office' } });

    const res = await sendHouseholdPushHandler(req());

    expect(res).toEqual({ ok: true, outcome: 'sent', reason: null });
    expect(mocks.multicast).toHaveBeenCalledWith({
      tokens: ['tok-1'],
      notification: { title: 'The Office', body: 'Biscuit had a great walk today.' },
      data: { notificationKey: 'message.reply', route: '/notifications' },
    });
    const notice = ctx.writes.find((w) => w.path === noticePath);
    expect(notice?.data).toMatchObject({
      key: 'message.reply',
      recipientUid: 'uid_kin',
      description: 'Biscuit had a great walk today.',
      householdLine: 'Biscuit had a great walk today.',
      targetType: 'kinfolk',
      targetId: 'fam1',
    });
  });

  it('#2911 SAD: a stored draft with a note to the office is not pushed, and opens for approval again', async () => {
    const copy = 'The notes don\'t mention a time.\nBiscuit had a great walk today.';
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...draftSaying(copy) });
    await expect(sendHouseholdPushHandler(req({ body: copy }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringContaining('The notes don\'t mention a time.'),
      details: { code: 'push_words_changed' },
    });
    expect(mocks.multicast).not.toHaveBeenCalled();
    expect(ctx.writes.find((w) => w.path === noticePath)).toBeUndefined();
    expect(ctx.docs[draftPath]?.['pushClaimedAt']).toBeUndefined();
  });
  it('#1834 HAPPY: notices to households switched off, the push still goes (a single message passes)', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, 'business_settings/business_settings': { householdNotificationsLive: false } });

    const res = await sendHouseholdPushHandler(req());

    expect(res).toEqual({ ok: true, outcome: 'sent', reason: null });
    expect(mocks.multicast).toHaveBeenCalledTimes(1);
    expect(ctx.writes.find((w) => w.path === noticePath)?.data).toMatchObject({ key: 'message.reply', recipientUid: 'uid_kin' });
  });

  it('#1834 HAPPY: the switch absent (the pre-launch default) does not hold the push either', async () => {
    seed({ ...HOUSEHOLD, ...PUSH_ON, 'business_settings/business_settings': { businessName: 'The Office' } });
    const res = await sendHouseholdPushHandler(req());
    expect(res.outcome).toBe('sent');
    expect(res.reason).not.toBe('household_notices_off');
  });

  it('SAD: a household nobody has signed in to is held, whatever the switch says', async () => {
    const ctx = seed({ [draftPath]: DRAFT, 'kinfolk/fam1': { firstName: 'Test' }, 'business_settings/business_settings': { householdNotificationsLive: false } });
    const res = await sendHouseholdPushHandler(req());
    expect(res).toEqual({ ok: true, outcome: 'held', reason: 'household_has_no_portal_account' });
    expect([...new Set(ctx.writes.map((w) => w.path))]).toEqual([draftPath]);
  });

  it('SAD: the operator turned household message notices off, so nothing is written', async () => {
    const ctx = seed({
      ...HOUSEHOLD,
      ...PUSH_ON,
      'businessSettings/notifications': { byKey: { 'message.reply': { enabled: false } } },
    });
    const res = await sendHouseholdPushHandler(req());
    expect(res).toEqual({ ok: true, outcome: 'held', reason: 'notice_turned_off' });
    expect([...new Set(ctx.writes.map((w) => w.path))]).toEqual([draftPath]);
    expect(mocks.multicast).not.toHaveBeenCalled();
  });

  it('SAD: the household keeps push off (the default), so it is listed and not pushed', async () => {
    const ctx = seed({ ...HOUSEHOLD });
    const res = await sendHouseholdPushHandler(req());
    expect(res).toEqual({ ok: true, outcome: 'listed', reason: 'household_push_off' });
    expect(mocks.multicast).not.toHaveBeenCalled();
    // The notice, its pushOutcome stamp, and the draft's: nothing else is written.
    expect([...new Set(ctx.writes.map((w) => w.path))].sort()).toEqual([draftPath, noticePath].sort());
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'listed', pushReason: 'household_push_off' });
  });

  it('SAD: no device signed in for push, so it is listed and not pushed', async () => {
    seed({ ...HOUSEHOLD, ...PUSH_ON }, {});
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'listed', reason: 'no_device' });
    expect(mocks.multicast).not.toHaveBeenCalled();
  });

  it('ERROR: every device refuses, so it says the push did not go through and prunes the dead token', async () => {
    mocks.multicast.mockResolvedValue({
      successCount: 0,
      responses: [{ success: false, error: { code: 'messaging/registration-token-not-registered' } }],
    });
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON });
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'listed', reason: 'push_failed' });
    expect(ctx.deletes).toContain('fcm_tokens/tok-1');
  });

  it('ERROR: the push service throwing is reported, never a crash', async () => {
    mocks.multicast.mockRejectedValue(new Error('fcm down'));
    seed({ ...HOUSEHOLD, ...PUSH_ON });
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'listed', reason: 'push_failed' });
  });

  it('NEGATIVE: a second attempt at the same draft pushes nothing new', async () => {
    seed({ ...HOUSEHOLD, ...PUSH_ON });
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('sent');
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'already_sent', reason: null });
    expect(mocks.multicast).toHaveBeenCalledTimes(1);
  });

  it('NEGATIVE: a push that did not go out is tried again on the next attempt, with no second notice', async () => {
    const ctx = seed({ ...HOUSEHOLD });
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'listed', reason: 'household_push_off' });
    expect(ctx.docs[noticePath]).toMatchObject({ pushOutcome: 'listed', pushReason: 'household_push_off' });
    // The household turns pushes on; the operator tries again.
    ctx.docs['clients/uid_kin'] = PUSH_ON['clients/uid_kin'];
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'sent', reason: null });
    expect(mocks.multicast).toHaveBeenCalledTimes(1);
    expect(ctx.writes.filter((w) => w.path === noticePath && w.merge === false)).toHaveLength(1);
    // And a third attempt, after it went out, sends nothing new.
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('already_sent');
    expect(mocks.multicast).toHaveBeenCalledTimes(1);
  });
  it('HAPPY: the household reads the words on their notifications list, push on or off', async () => {
    // The list draws a household row through `toNotificationListItem`. A
    // `message.reply` row with no line of its own showed the title alone.
    const ctx = seed({ ...HOUSEHOLD, 'business_settings/business_settings': { householdNotificationsLive: true, businessName: 'The Office' } });
    const res = await sendHouseholdPushHandler(req());
    expect(res).toEqual({ ok: true, outcome: 'listed', reason: 'household_push_off' });
    const notice = ctx.writes.find((w) => w.path === noticePath);
    const row = toNotificationListItem(householdPushNoticeId('draft1'), notice!.data as Record<string, unknown>, 'The Office');
    expect(row.title).toBe('New message from The Office');
    expect(row.description).toBe('Biscuit had a great walk today.');
  });
  it('HAPPY: a long message is pushed short, opens the notifications list, and is whole on that list', async () => {
    const long = `${'Biscuit had a great walk today. '.repeat(20)}See you Friday.`;
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...draftSaying(long), 'business_settings/business_settings': { householdNotificationsLive: true } });
    const res = await sendHouseholdPushHandler(req({ body: long }));
    expect(res.outcome).toBe('sent');
    const sent = mocks.multicast.mock.calls[0]![0];
    expect(sent.notification.body.length).toBe(200);
    expect(sent.notification.body.endsWith('…')).toBe(true);
    expect(long.startsWith(sent.notification.body.slice(0, -1))).toBe(true);
    expect(sent.data.route).toBe('/notifications');
    const notice = ctx.writes.find((w) => w.path === noticePath);
    expect((notice!.data as Record<string, unknown>)['householdLine']).toBe(long);
  });
  it('NEGATIVE: markup never reaches the lock screen', async () => {
    seed({ ...HOUSEHOLD, ...PUSH_ON, ...draftSaying('<b>Hi</b> there') });
    await sendHouseholdPushHandler(req({ body: '<b>Hi</b> there' }));
    expect(mocks.multicast.mock.calls[0]![0].notification.body).toBe('Hi there');
  });

  it("#2321: an apostrophe, an ampersand and a quote mark reach the phone and the list as typed", async () => {
    const typed = `O'Malley & Sue said "see you Friday"`;
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...draftSaying(typed), 'business_settings/business_settings': { householdNotificationsLive: true } });
    const res = await sendHouseholdPushHandler(req({ body: typed, title: "Bob & Sue's Auntie" }));
    expect(res.outcome).toBe('sent');
    expect(mocks.multicast.mock.calls[0]![0].notification).toEqual({ title: "Bob & Sue's Auntie", body: typed });
    const notice = ctx.writes.find((w) => w.path === noticePath);
    expect((notice!.data as Record<string, unknown>)['householdLine']).toBe(typed);
  });
  it('NEGATIVE: refuses an unsigned caller, an empty line and a malformed draft id', async () => {
    seed({ ...HOUSEHOLD, ...PUSH_ON });
    await expect(sendHouseholdPushHandler(req({}, null))).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(sendHouseholdPushHandler(req({ body: '' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(sendHouseholdPushHandler(req({ body: '<p></p>' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(sendHouseholdPushHandler(req({ draftId: '../x' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mocks.multicast).not.toHaveBeenCalled();
  });
});
describe('sendHouseholdPush checks its draft (#2295)', () => {
  const LIVE = { 'business_settings/business_settings': { householdNotificationsLive: true } };
  async function refused(draft: Record<string, unknown> | null, code: string, data: Record<string, unknown> = {}) {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: draft });
    await expect(sendHouseholdPushHandler(req(data))).rejects.toMatchObject({ code });
    // A refusal leaves nothing behind: no notice, no push, no write of any kind.
    expect(ctx.writes).toEqual([]);
    expect(ctx.docs[noticePath]).toBeUndefined();
    expect(mocks.multicast).not.toHaveBeenCalled();
  }
  it('NEGATIVE: refuses a draft written for another household', async () => {
    await refused({ ...DRAFT, kinfolk_id: 'fam2' }, 'permission-denied');
  });
  it('NEGATIVE: refuses a draft written for another household in the older spelling', async () => {
    await refused({ communication_type: 'push', kinfolkId: 'fam2', status: 'approved' }, 'permission-denied');
  });
  it('NEGATIVE: refuses a draft whose two household fields disagree', async () => {
    await refused({ ...DRAFT, kinfolkId: 'fam2' }, 'permission-denied');
  });
  it('NEGATIVE: refuses a draft with no household on it', async () => {
    await refused({ ...DRAFT, kinfolk_id: '' }, 'permission-denied');
  });
  it('NEGATIVE: refuses a draft that is not there', async () => {
    await refused(null, 'not-found');
  });
  it('NEGATIVE: refuses a draft that is not a push', async () => {
    await refused({ ...DRAFT, communication_type: 'visit_report' }, 'failed-precondition');
  });
  /** Types that are not exactly `push`. */
  const NOT_EXACTLY_PUSH: unknown[] = [
    'Push', 'PUSH', ' push', 'push ', 'push\t', '\u00a0push', 'push\u2028', '\u3000push', '\ufeffpush', '', 7, null,
  ];
  it('NEGATIVE: refuses a draft whose type is not exactly push, in either spelling', async () => {
    const { communication_type: _dropped, ...rest } = DRAFT;
    for (const type of NOT_EXACTLY_PUSH) {
      await refused({ ...DRAFT, communication_type: type }, 'failed-precondition');
      await refused({ ...rest, communicationType: type }, 'failed-precondition');
    }
  });
  it('NEGATIVE: refuses a draft with no type on it', async () => {
    const { communication_type: _dropped, ...rest } = DRAFT;
    await refused(rest, 'failed-precondition');
  });
  it('NEGATIVE: refuses a draft whose two type fields disagree, whichever says push', async () => {
    await refused({ ...DRAFT, communicationType: 'visit_report' }, 'failed-precondition');
    await refused({ ...DRAFT, communication_type: 'visit_report', communicationType: 'push' }, 'failed-precondition');
    await refused({ ...DRAFT, communicationType: ' push' }, 'failed-precondition');
    await refused({ ...DRAFT, communicationType: '' }, 'failed-precondition');
  });
  it('HAPPY: both type fields saying push sends', async () => {
    seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: { ...DRAFT, communicationType: 'push' } });
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('sent');
  });
  it('NEGATIVE: refuses a push draft nobody approved', async () => {
    await refused({ ...DRAFT, status: 'generated' }, 'failed-precondition');
  });
  it('NEGATIVE: refuses a push draft whose status is not exactly approved', async () => {
    const { status: _dropped, ...rest } = DRAFT;
    await refused(rest, 'failed-precondition');
    for (const status of ['Approved', ' approved', 'approved\u00a0', true, null]) {
      await refused({ ...rest, status }, 'failed-precondition');
    }
  });
  it('HAPPY: the older camelCase spelling of the same household sends', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: { communicationType: 'push', kinfolkId: 'fam1', status: 'approved', generatedCopy: DRAFT.generated_copy } });
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('sent');
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'sent', pushReason: '' });
  });
  it('HAPPY: the notice names the draft it was sent from', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE });
    await sendHouseholdPushHandler(req());
    expect(ctx.docs[noticePath]).toMatchObject({ data: { kinfolkId: 'fam1', draftId: 'draft1' } });
  });
  it('HAPPY (#2293): a held push is stamped held on its draft, then sent on a later try', async () => {
    // #1834: the send switch no longer holds a push to one household, so the
    // hold here is the operator's own switch for the notice.
    const ctx = seed({
      ...HOUSEHOLD,
      ...PUSH_ON,
      ...LIVE,
      'businessSettings/notifications': { byKey: { 'message.reply': { enabled: false } } },
    });
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('held');
    expect(ctx.docs[draftPath]).toMatchObject({ status: 'approved', pushOutcome: 'held', pushReason: 'notice_turned_off' });
    expect(typeof ctx.docs[draftPath]!['pushAttemptedAt']).toBe('string');
    ctx.docs['businessSettings/notifications'] = { byKey: { 'message.reply': { enabled: true } } };
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('sent');
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'sent', pushReason: '' });
    // A third try finds it sent and the draft still reads sent, never null.
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('already_sent');
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'sent', pushReason: '' });
  });
  it('ERROR: a draft stamp that fails never changes the answer', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE });
    const collection = ctx.db.collection.bind(ctx.db);
    const realUpdate = collection('generated_drafts').doc('draft1').update;
    // The claim's write lands; the stamp after the send is refused.
    const update = vi
      .fn()
      .mockImplementationOnce((data: Record<string, unknown>) => realUpdate(data))
      .mockRejectedValue(new Error('write refused'));
    vi.spyOn(ctx.db, 'collection').mockImplementation(((name: string) => {
      const col = collection(name);
      if (name !== 'generated_drafts') return col;
      return { ...col, doc: (id: string) => ({ ...col.doc(id), update }) };
    }) as any);
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'sent', reason: null });
    expect(update).toHaveBeenCalledTimes(2);
    expect(ctx.docs[draftPath]!['pushOutcome']).toBeUndefined();
  });
});
describe('sendHouseholdPush: the approved words, once, and a deleted draft stays deleted (#2389)', () => {
  const LIVE = { 'business_settings/business_settings': { householdNotificationsLive: true } };
  const APPROVED = { ...DRAFT, generatedCopy: 'See you Friday at ten.' };
  it('HAPPY: the words pushed are the ones approve stored, not the copy first generated', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: APPROVED });
    expect((await sendHouseholdPushHandler(req({ body: ' See you Friday at ten. ' }))).outcome).toBe('sent');
    expect(mocks.multicast.mock.calls[0]![0].notification.body).toBe('See you Friday at ten.');
    expect(ctx.docs[noticePath]).toMatchObject({ householdLine: 'See you Friday at ten.' });
  });
  it('NEGATIVE: words edited after approval are refused, and nothing is written or pushed', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: APPROVED });
    await expect(sendHouseholdPushHandler(req({ body: 'See you Saturday at ten.' }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'The words changed after this draft was approved. Approve it again to send them.',
      details: { code: 'push_words_changed' },
    });
    // The first generated copy is not the approved one either.
    await expect(sendHouseholdPushHandler(req({ body: DRAFT.generated_copy }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(ctx.writes).toEqual([]);
    expect(ctx.docs[noticePath]).toBeUndefined();
    expect(mocks.multicast).not.toHaveBeenCalled();
  });
  it('HAPPY: a push that only reached their list, then edited and approved again, shows the new words on the list and pushes them', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...LIVE, [draftPath]: APPROVED });
    expect((await sendHouseholdPushHandler(req({ body: 'See you Friday at ten.' }))).outcome).toBe('listed');
    expect(ctx.docs[noticePath]).toMatchObject({ householdLine: 'See you Friday at ten.' });
    // The owner edits the words and approves again; the household turns pushes on.
    ctx.docs[draftPath] = { ...ctx.docs[draftPath], generatedCopy: 'See you Saturday at ten.' };
    ctx.docs['clients/uid_kin'] = PUSH_ON['clients/uid_kin'];
    expect((await sendHouseholdPushHandler(req({ body: 'See you Saturday at ten.' }))).outcome).toBe('sent');
    expect(mocks.multicast.mock.calls[0]![0].notification.body).toBe('See you Saturday at ten.');
    expect(ctx.docs[noticePath]).toMatchObject({
      householdLine: 'See you Saturday at ten.',
      description: 'See you Saturday at ten.',
      body: 'See you Saturday at ten.',
      pushOutcome: 'sent',
    });
    // Still one notice: it was created once and its words were updated.
    expect(ctx.writes.filter((w) => w.path === noticePath && w.merge === false)).toHaveLength(1);
  });
  it('NEGATIVE: an approved draft with no words stored is refused', async () => {
    const { generated_copy: _dropped, ...noWords } = DRAFT;
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: { ...noWords, generatedCopy: '  ' } });
    await expect(sendHouseholdPushHandler(req())).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(ctx.writes).toEqual([]);
    expect(mocks.multicast).not.toHaveBeenCalled();
  });
  it('NEGATIVE: a second tap while the first is still sending is refused, and one push goes out', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE });
    let finishPush: (v: unknown) => void = () => undefined;
    mocks.multicast.mockReturnValue(new Promise((resolve) => (finishPush = resolve)));
    const first = sendHouseholdPushHandler(req());
    await vi.waitFor(() => expect(mocks.multicast).toHaveBeenCalledTimes(1));
    await expect(sendHouseholdPushHandler(req())).rejects.toMatchObject({
      // A user-fault code: `wrapCallable` sends `aborted` to Sentry as a server fault.
      code: 'failed-precondition',
      message: 'This push is being sent right now. Wait a moment, then try again.',
      details: { code: 'push_in_flight' },
    });
    finishPush({ successCount: 1, responses: [{ success: true, messageId: 'fcm-1' }] });
    expect(await first).toEqual({ ok: true, outcome: 'sent', reason: null });
    expect(mocks.multicast).toHaveBeenCalledTimes(1);
    // The claim is let go with the answer, and a later tap finds the push sent.
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'sent', pushClaimedAt: '' });
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('already_sent');
    expect(mocks.multicast).toHaveBeenCalledTimes(1);
  });
  it('NEGATIVE: a claim another screen holds refuses the send and writes nothing', async () => {
    const claimedAt = new Date(Date.now() - 5_000).toISOString();
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: { ...DRAFT, pushClaimedAt: claimedAt } });
    await expect(sendHouseholdPushHandler(req())).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { code: 'push_in_flight' },
    });
    expect(ctx.writes).toEqual([]);
    expect(mocks.multicast).not.toHaveBeenCalled();
  });
  it('HAPPY: a claim left by an attempt that never finished stops holding after its lease', async () => {
    const claimedAt = new Date(Date.now() - PUSH_CLAIM_LEASE_MS - 1_000).toISOString();
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE, [draftPath]: { ...DRAFT, pushClaimedAt: claimedAt } });
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('sent');
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'sent', pushClaimedAt: '' });
  });
  it('ERROR (#2381): a send that fails partway lets go of its claim, leaves the draft approved and unstamped, and can be tried again', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE });
    const collection = ctx.db.collection.bind(ctx.db);
    const spy = vi.spyOn(ctx.db, 'collection').mockImplementation(((name: string) => {
      const col = collection(name);
      if (name !== 'notifications') return col;
      return {
        ...col,
        doc: (id: string) => ({
          ...col.doc(id),
          create: async () => {
            throw new Error('the list is unavailable');
          },
        }),
      };
    }) as any);
    await expect(sendHouseholdPushHandler(req())).rejects.toThrow('the list is unavailable');
    expect(mocks.multicast).not.toHaveBeenCalled();
    expect(ctx.docs[draftPath]).toMatchObject({ status: 'approved', pushClaimedAt: '' });
    expect(ctx.docs[draftPath]!['pushOutcome']).toBeUndefined();
    spy.mockRestore();
    expect((await sendHouseholdPushHandler(req())).outcome).toBe('sent');
  });
  it('NEGATIVE: a draft deleted while its push is in flight stays deleted', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE });
    mocks.multicast.mockImplementation(async () => {
      delete ctx.docs[draftPath];
      return { successCount: 1, responses: [{ success: true, messageId: 'fcm-1' }] };
    });
    expect(await sendHouseholdPushHandler(req())).toEqual({ ok: true, outcome: 'sent', reason: null });
    expect(ctx.docs[draftPath]).toBeUndefined();
  });
  it('NEGATIVE: a draft deleted while a failing send is in flight is not brought back by the claim being let go', async () => {
    const ctx = seed({ ...HOUSEHOLD, ...PUSH_ON, ...LIVE });
    const collection = ctx.db.collection.bind(ctx.db);
    vi.spyOn(ctx.db, 'collection').mockImplementation(((name: string) => {
      const col = collection(name);
      if (name !== 'notifications') return col;
      return {
        ...col,
        doc: (id: string) => ({
          ...col.doc(id),
          create: async () => {
            delete ctx.docs[draftPath];
            throw new Error('the list is unavailable');
          },
        }),
      };
    }) as any);
    await expect(sendHouseholdPushHandler(req())).rejects.toThrow('the list is unavailable');
    expect(ctx.docs[draftPath]).toBeUndefined();
  });
});

describe('#2913 which voice a sent push teaches', () => {
  const HERS = 'He looked up at me like he had just won the county fair.';
  const words = `Biscuit had a great walk today. ${HERS}`;
  /** The approve wrote the edited words beside the generated ones. */
  const EDITED = { ...HOUSEHOLD, [draftPath]: { ...DRAFT, generatedCopy: words } };
  it('HAPPY: a push that went out keeps her choice and her sentence', async () => {
    const ctx = seed({ ...EDITED, ...PUSH_ON });
    expect((await sendHouseholdPushHandler(req({ body: words, trainsVoices: ['auntie', 'laina'] }))).outcome).toBe('sent');
    expect(ctx.docs['voice_choices/generated_draft__draft1']).toMatchObject({ trainsVoices: ['auntie', 'laina'], ownWords: HERS, actorUid: 'uid_admin' });
    for (const field of ['trainsVoices', 'ownWords', 'ownWordsBy', 'ownWordsAtMs']) expect(ctx.docs[draftPath]).not.toHaveProperty(field);
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'sent' });
  });
  it('starts on Auntie when the caller sends no choice', async () => {
    const ctx = seed({ ...EDITED, ...PUSH_ON });
    await sendHouseholdPushHandler(req({ body: words }));
    expect(ctx.docs['voice_choices/generated_draft__draft1']).toMatchObject({ trainsVoices: ['auntie'] });
  });
  it('NEGATIVE: a held push reached nobody and teaches nothing', async () => {
    const ctx = seed({ [draftPath]: { ...DRAFT, generatedCopy: words }, 'kinfolk/fam1': { firstName: 'Test' } });
    expect((await sendHouseholdPushHandler(req({ body: words }))).outcome).toBe('held');
    expect(ctx.docs[draftPath]).toMatchObject({ pushOutcome: 'held' });
    expect(ctx.docs).not.toHaveProperty(['voice_choices/generated_draft__draft1']);
  });
});
