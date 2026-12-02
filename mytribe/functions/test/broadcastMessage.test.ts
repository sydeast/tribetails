import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildDbMock as buildBareDbMock } from './_helpers/mockDb';
import { withJoinedHouseholds } from './_helpers/joinedHouseholds';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  getAdmin: vi.fn(),
  sendTemplatedEmail: vi.fn(),
  twilioCreate: vi.fn(),
  getTwilio: vi.fn(),
  getTwilioFromNumber: vi.fn(),
  multicast: vi.fn(),
}));

vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: mocks.getAdmin }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
vi.mock('../src/lib/email', () => ({ sendTemplatedEmail: mocks.sendTemplatedEmail }));
vi.mock('../src/lib/twilio', () => ({ getTwilio: mocks.getTwilio, getTwilioFromNumber: mocks.getTwilioFromNumber }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<any>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => '__TS__' } };
});

import { broadcastMessageHandler, broadcastSender } from '../src/admin/broadcastMessage';
import { getNotificationDef } from '../src/notifications/catalog';
import { loadBusinessOverride, streamForRecipient } from '../src/notifications/prefs';
import { getBroadcastProgressHandler, stopBroadcastHandler } from '../src/admin/broadcastProgress';
import { outboundFanoutSweepCore } from '../src/scheduled/outboundFanoutSweep';
import { writeAuditEntry } from '../src/lib/writeAuditEntry';
import { logEvent } from '../src/lib/logger';

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.sendTemplatedEmail.mockReset().mockResolvedValue('sg-1');
  mocks.twilioCreate.mockReset().mockResolvedValue({ sid: 'SM1' });
  mocks.getTwilio.mockReset().mockReturnValue({ messages: { create: mocks.twilioCreate } });
  mocks.getTwilioFromNumber.mockReset().mockReturnValue('+15550000000');
  mocks.multicast.mockReset().mockResolvedValue({ successCount: 1, responses: [{ success: true, messageId: 'fcm-1' }] });
  mocks.getAdmin.mockReset().mockReturnValue({ messaging: () => ({ sendEachForMulticast: mocks.multicast }) });
  (writeAuditEntry as any).mockClear();
});

/**
 * #2482: every household fixture here with a stored login was joined by it
 * (see `withJoinedHouseholds`); the staff-login cases seed their own member
 * records to say otherwise.
 */
function buildDbMock(opts: Parameters<typeof buildBareDbMock>[0] = {}) {
  return buildBareDbMock(withJoinedHouseholds(opts));
}

function req(data: unknown, uid: string | null = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? ({ uid, token: { admin: true } } as any) : undefined,
  } as unknown as CallableRequest<unknown>;
}

/**
 * A `clients/{uid}` doc carrying nothing but this household's per-key choice
 * for the broadcast row.
 *
 * #386: broadcasts now resolve through `resolveChannels` like every other send,
 * and the platform-wide defaults are email ON, SMS and push OFF until the
 * household opts in. So a test that wants SMS or push to actually go out must
 * say so, exactly as a real household would have to.
 */
function prefsDoc(channels: { email?: boolean; sms?: boolean; push?: boolean }) {
  return { notificationPrefs: { byKey: { 'broadcast.message': channels } } };
}

/**
 * Writes to the broadcast ROW itself, excluding its subcollections (#823).
 *
 * `broadcasts/{id}` now has children, `fanoutChunks` holds the frozen roster
 * and `fanoutRecipients` holds one claim marker per household, so a bare
 * `path.startsWith('broadcasts/')` matches those too. Three digits of path is
 * the difference between "the handler wrote the row twice" and "the handler
 * wrote the row twice and a hundred markers".
 */
function rowWrites(ctx: { writes: Array<{ path: string; data: any; merge: boolean }> }) {
  return ctx.writes.filter((w) => w.path.split('/').length === 2 && w.path.startsWith('broadcasts/'));
}

/** Two active kinfolk: full contact, plus one missing email + uid. */
function kinfolkDb(extra: Record<string, any> = {}, docs: Record<string, any> = {}) {
  return buildDbMock({ writeThrough: true,
    // u1 opts into every channel, so this fixture exercises a full fan-out; the
    // uid-less k2 has no prefs document at all and rides the catalog defaults.
    docs: { 'clients/u1': prefsDoc({ email: true, sms: true, push: true }), ...docs },
    queryDocs: {
      kinfolk: [
        { id: 'k1', data: { status: 'active', tags: ['vip'], email: 'a@x.com', phoneNumber: '+14155552671', uid: 'u1' } },
        { id: 'k2', data: { status: 'active', tags: ['vip'], email: '', phoneNumber: '+14155559999', uid: '' } },
      ],
      fcm_tokens: [{ id: 'tok1', data: { uid: 'u1' } }],
      ...extra,
    },
  });
}

describe('broadcastMessage: the voice a broadcast teaches (#2725)', () => {
  it('teaches Auntie when no choice is sent', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['inapp'], subject: 'T', body: 'B' }));
    expect(rowWrites(ctx)[0]?.data).toMatchObject({ trainsVoices: ['auntie'] });
  });

  it("keeps the owner's choice of both voices", async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['inapp'], subject: 'T', body: 'B', trainsVoices: ['laina', 'auntie'] }),
    );
    expect(rowWrites(ctx)[0]?.data).toMatchObject({ trainsVoices: ['auntie', 'laina'] });
  });

  it('refuses a voice that does not exist, before anything is written', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['inapp'], subject: 'T', body: 'B', trainsVoices: [] })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(rowWrites(ctx)).toHaveLength(0);
  });
});
describe('broadcastMessage happy path', () => {
  it('fans out across all channels and tallies per-channel counts', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['inapp', 'email', 'sms', 'push'], subject: 'Hi', body: 'Body' }),
    );
    expect(res.ok).toBe(true);
    expect(res.recipientCount).toBe(2);
    // k1 has email; k2 has none -> 1 sent, 1 skipped
    expect(res.perChannel.email).toEqual({ sent: 1, skipped: 1, failed: 0 });
    // Both have phones, but only k1 opted into SMS. k2 has no linked account
    // and therefore no prefs, so it rides the catalog default of SMS off (#386,
    // this row used to read `{ sent: 2 }`, the bug).
    expect(res.perChannel.sms).toEqual({ sent: 1, skipped: 1, failed: 0 });
    // k1 has uid -> inapp + push sent; k2 no uid -> skipped
    expect(res.perChannel.inapp).toEqual({ sent: 1, skipped: 1, failed: 0 });
    expect(res.perChannel.push).toEqual({ sent: 1, skipped: 1, failed: 0 });
    // Reach is per HOUSEHOLD: both were targeted, k1 heard it, k2 heard nothing
    // (no email, no account) but was not silenced by preferences: email is on
    // for them, they simply have no address on file.
    expect(res.reach).toEqual({ targeted: 2, reached: 1, suppressedByPrefs: 0 });
    // records a broadcasts doc + audit. #814: the row is a doc().set() written
    // BEFORE the fan-out and merged with the counts afterwards, rather than the
    // single add() it used to be once the sending was over.
    // #823 made it four, and naming them is the point: the CLAIM, the roster
    // arming, the counts merged in when the fan-out's one chunk closed, and the
    // lease release that marks it complete. The claim is still first and still
    // happens before anything is sent, which is the property this asserts.
    expect(rowWrites(ctx)).toHaveLength(4);
    expect(writeAuditEntry).toHaveBeenCalledWith(expect.objectContaining({ event: 'BROADCAST_SENT' }));
  });

  it('appends the unsubscribe footer on broadcast email but not sms', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['email', 'sms'], subject: 'S', body: 'B' }));
    expect(mocks.sendTemplatedEmail.mock.calls[0][0].bodyTemplate).toContain('reply STOP' /* footer text */);
    // #2316: a text message carries a link into MyTribe, to the entry that
    // holds the message. In-app was not chosen, so the entry is written for
    // the link and not counted as a channel.
    const entry = ctx.writes.find((x) => x.path.startsWith('notifications/'));
    expect(entry?.data.description).toBe('B');
    expect(mocks.twilioCreate.mock.calls[0][0].body).toBe(
      `B More in MyTribe: https://kinfolk.tribetails.com/notifications?entry=${entry!.path.split('/')[1]}`,
    );
  });

  /**
   * R5: a broadcast writes an inbox document and NO work order.
   *
   * It used to write `channels: []` onto the notification so the fan-out trigger
   * would stamp it 'no-channels'. That was delivery state on a card, used to
   * express "do not deliver this". The ABSENCE of a `notificationDispatch` doc
   * now says the same thing, in the collection that owns the question, so this
   * asserts absence rather than an empty array.
   */
  it('writes an in-app notification doc with title + body and NO dispatch work order', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['inapp'], subject: 'T', body: 'B' }));
    const w = ctx.writes.find((x) => x.path.startsWith('notifications/'));
    expect(w?.data.title).toBe('T');
    expect(w?.data.body).toBe('B');
    // Mirrored onto `description`, the field every card renderer already reads.
    // `body` alone was written by this callable and read by nothing, so a
    // broadcast landed in the inbox as a bare subject line.
    expect(w?.data.description).toBe('B');
    expect(w?.data.channels).toBeUndefined();
    expect(w?.data.status).toBeUndefined();
    expect(w?.data.mode).toBeUndefined();
    expect(w?.data.recipientUid).toBe('u1');
    expect(w?.data.key).toBe('broadcast.message');
    // #386: the CATALOG row's category. It used to say 'broadcast', a bucket in
    // no catalog, so no catalog-driven screen could file the card.
    expect(w?.data.category).toBe('messages');
    expect(ctx.writes.some((x) => x.path.startsWith('notificationDispatch/'))).toBe(false);
  });
});

describe('broadcastMessage suppression', () => {
  it('skips an opted-out email recipient', async () => {
    const id = encodeURIComponent('a@x.com');
    const ctx = buildDbMock({ writeThrough: true,
      docs: { [`message_suppressions/${id}`]: { channel: 'email' } },
      queryDocs: {
        kinfolk: [{ id: 'k1', data: { status: 'active', email: 'a@x.com', phoneNumber: '', uid: '' } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }));
    expect(res.perChannel.email).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
  });

  // #1077: the smtp2go webhook writes hard bounces into the same collection,
  // so a broadcast skips a hard-bounced address exactly like an opt-out.
  it('skips a hard-bounced email recipient', async () => {
    const id = encodeURIComponent('a@x.com');
    const ctx = buildDbMock({ writeThrough: true,
      docs: { [`message_suppressions/${id}`]: { channel: 'email', reason: 'hard_bounce', source: 'smtp2go' } },
      queryDocs: {
        kinfolk: [{ id: 'k1', data: { status: 'active', email: 'A@X.com', phoneNumber: '', uid: '' } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }));
    expect(res.perChannel.email).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
  });
});

/**
 * #386: a broadcast is a notification, and it now passes through the same
 * preference resolution as every other send: the operator's gate row for
 * `broadcast.message`, then the household's own choice within it. Before this,
 * `broadcastMessage` consulted `message_suppressions` and nothing else, so a
 * household that had switched off email, SMS, push AND in-app still got all
 * four.
 */
describe('broadcastMessage names the business from settings (#1381)', () => {
  it('titles a subject-less push with the business name, and the email footer names it too', async () => {
    const ctx = kinfolkDb({}, { 'business_settings/business_settings': { businessName: 'Test Business', householdNotificationsLive: true } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['push'], body: 'Body' }),
    );
    expect(mocks.multicast).toHaveBeenCalledTimes(1);
    expect(mocks.multicast.mock.calls[0]![0].notification.title).toBe('Test Business');
    mocks.multicast.mockClear();
    await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'Hi', body: 'Body' }),
    );
    const email = mocks.sendTemplatedEmail.mock.calls[0]![0];
    expect(email.bodyTemplate).toContain('contact Test Business to be removed');
    expect(email.bodyTemplate).not.toContain('Tribe Tails');
  });
  it('sends no push title at all, and "your Auntie" in the footer, when no name is set', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['push'], body: 'Body' }));
    expect(mocks.multicast.mock.calls[0]![0].notification.title).toBeUndefined();
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'Hi', body: 'Body' }));
    expect(mocks.sendTemplatedEmail.mock.calls[0]![0].bodyTemplate).toContain('contact your Auntie to be removed');
  });
});
describe('broadcastMessage notification preferences', () => {
  /** One kinfolk with every contact detail and a linked account. */
  function oneKinfolkDb(docs: Record<string, any>) {
    return buildDbMock({ writeThrough: true,
      docs,
      queryDocs: {
        kinfolk: [
          { id: 'k1', data: { status: 'active', email: 'a@x.com', phoneNumber: '+14155552671', uid: 'u1' } },
        ],
        fcm_tokens: [{ id: 'tok1', data: { uid: 'u1' } }],
      },
    });
  }

  it('sends NOTHING to a household that switched every channel off', async () => {
    const ctx = oneKinfolkDb({ 'clients/u1': prefsDoc({ email: false, sms: false, push: false }) });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['inapp', 'email', 'sms', 'push'], subject: 'Hi', body: 'B' }),
    );
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
    expect(mocks.twilioCreate).not.toHaveBeenCalled();
    expect(mocks.multicast).not.toHaveBeenCalled();
    // In-app rides the same gate: no channels means no inbox card either, the
    // same call `enqueueNotification` makes.
    expect(ctx.writes.some((w) => w.path.startsWith('notifications/'))).toBe(false);
    for (const ch of ['inapp', 'email', 'sms', 'push'] as const) {
      expect(res.perChannel[ch], ch).toEqual({ sent: 0, skipped: 1, failed: 0 });
    }
    expect(res.reach).toEqual({ targeted: 1, reached: 0, suppressedByPrefs: 1 });
  });

  it('sends on exactly the one channel the household left on', async () => {
    const ctx = oneKinfolkDb({ 'clients/u1': prefsDoc({ email: false, sms: true, push: false }) });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['email', 'sms', 'push'], subject: 'Hi', body: 'B' }),
    );
    expect(mocks.twilioCreate).toHaveBeenCalledTimes(1);
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
    expect(mocks.multicast).not.toHaveBeenCalled();
    expect(res.perChannel.sms).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(res.perChannel.email).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(res.perChannel.push).toEqual({ sent: 0, skipped: 1, failed: 0 });
    // Reached on one channel is still reached, and nobody was fully silenced.
    expect(res.reach).toEqual({ targeted: 1, reached: 1, suppressedByPrefs: 0 });
  });

  it('honors the operator gate: the kinfolk stream disabled holds the whole broadcast (#1834)', async () => {
    const ctx = oneKinfolkDb({
      'businessSettings/notifications': {
        byKey: { 'broadcast.message': { enabled: true, channels: {}, streams: { kinfolk: { enabled: false } } } },
      },
      'clients/u1': prefsDoc({ email: true, sms: true, push: true }),
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    // It used to walk every household and count each one as silenced by its
    // preferences, which blamed the households for the operator's own switch.
    await expect(
      broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['email', 'sms', 'push'], subject: 'Hi', body: 'B' }),
      ),
    ).rejects.toMatchObject({ code: 'failed-precondition', message: 'held_notice_turned_off' });
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
    expect(mocks.twilioCreate).not.toHaveBeenCalled();
    expect(rowWrites(ctx)).toEqual([]);
  });

  it('lets the operator force SMS on for a household that never opted in', async () => {
    // The gate's LOCK is the operator's remedy for the SMS/push default being
    // off: locking the channel with an explicit true pins it on for everyone.
    const ctx = oneKinfolkDb({
      'businessSettings/notifications': {
        byKey: { 'broadcast.message': { enabled: true, channels: { sms: true }, locked: { sms: true } } },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'B' }));
    expect(mocks.twilioCreate).toHaveBeenCalledTimes(1);
    expect(res.perChannel.sms).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(res.reach).toEqual({ targeted: 1, reached: 1, suppressedByPrefs: 0 });
  });

  it('checks message_suppressions ON TOP of preferences, not instead of them', async () => {
    const ctx = buildDbMock({ writeThrough: true,
      docs: {
        'clients/u1': prefsDoc({ email: true }),
        [`message_suppressions/${encodeURIComponent('a@x.com')}`]: { channel: 'email' },
      },
      queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', email: 'a@x.com', uid: 'u1' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }));
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
    // Preferences said yes, the unsubscribe list said no. Nobody was silenced by
    // PREFERENCES, so the reach breakdown must not claim they were.
    expect(res.perChannel.email).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(res.reach).toEqual({ targeted: 1, reached: 0, suppressedByPrefs: 0 });
  });

  it('records reach in the broadcasts doc and the audit entry', async () => {
    const ctx = oneKinfolkDb({ 'clients/u1': prefsDoc({ email: false, sms: false, push: false }) });
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }));
    // The counts land on the row the handler claimed before sending (#814), so
    // the reach is in a MERGE write rather than in a single add().
    const stored = rowWrites(ctx)
      .filter((w) => w.data.reach !== undefined)
      .at(-1);
    expect(stored?.merge).toBe(true);
    expect(stored?.data.reach).toEqual({ targeted: 1, reached: 0, suppressedByPrefs: 1 });
    const audit = (writeAuditEntry as any).mock.calls[0][0];
    expect(audit.payload.reach).toEqual({ targeted: 1, reached: 0, suppressedByPrefs: 1 });
    expect(audit.description).toContain('1 silenced by notification preferences');
  });
});

describe('broadcastMessage segment load', () => {
  it('resolves criteria from a saved segment doc', async () => {
    const ctx = buildDbMock({ writeThrough: true,
      docs: { 'audience_segments/seg1': { criteria: { kind: 'status', statuses: ['active'] } } },
      queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', phoneNumber: '+14155552671' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(req({ segmentId: 'seg1', channels: ['sms'], body: 'B' }));
    expect(res.recipientCount).toBe(1);
  });

  it('throws not-found for a missing segment', async () => {
    const ctx = buildDbMock({ writeThrough: true, docs: {}, queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      broadcastMessageHandler(req({ segmentId: 'missing', channels: ['sms'], body: 'B' })),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('broadcastMessage guards', () => {
  it('throws failed-precondition no_recipients when the segment is empty', async () => {
    const ctx = buildDbMock({ writeThrough: true, queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'B' })),
    ).rejects.toMatchObject({ code: 'failed-precondition', message: 'no_recipients' });
  });

  it('throws unavailable when every send failed and nothing skipped', async () => {
    // The recipient must have SMS switched ON, or the send is never attempted
    // and the failure this asserts cannot happen (#386).
    const ctx = buildDbMock({ writeThrough: true,
      docs: { 'clients/u1': prefsDoc({ sms: true }) },
      queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', phoneNumber: '+14155552671', uid: 'u1' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.twilioCreate.mockRejectedValue(new Error('Twilio down'));
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'B' })),
    ).rejects.toMatchObject({ code: 'unavailable', message: 'broadcast_all_failed' });
  });

  it('rejects unauthenticated', async () => {
    mocks.dbFn.mockReturnValue(kinfolkDb().db);
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'B' }, null)),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('rejects email channel without a subject (invalid-argument)', async () => {
    mocks.dbFn.mockReturnValue(kinfolkDb().db);
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['email'], body: 'B' })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('rejects when neither segmentId nor criteria is given', async () => {
    mocks.dbFn.mockReturnValue(kinfolkDb().db);
    await expect(
      broadcastMessageHandler(req({ channels: ['sms'], body: 'B' })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('rejects an empty channel list', async () => {
    mocks.dbFn.mockReturnValue(kinfolkDb().db);
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: [], body: 'B' })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});
/**
 * #814: two attempts at one broadcast must send ONE copy.
 *
 * `broadcastMessage` had the same shape the marketing blast did, and is already
 * reachable from the Communicate screen: it minted its `broadcasts/{id}`
 * server-side AFTER the fan-out, so while a send was running there was nothing
 * for a second attempt to collide with, the exact window in which a duplicate
 * arrives, because it is when the client's 20-second budget expires and the
 * operator presses Send again. Here it sends real email and SMS, so the
 * duplicate is unrecallable.
 *
 * `writeThrough` is what makes these assertions mean anything: the claim is that
 * the SECOND attempt sees what the first one wrote.
 */
describe('broadcastMessage idempotency (#814)', () => {
  const KEY_A = 'bcast_1757700000000_ab12cd';
  const KEY_B = 'bcast_1757700000001_ef34gh';
  /** One household with an email and every channel opted in. */
  function liveDb(docs: Record<string, any> = {}) {
    return buildDbMock({
      writeThrough: true,
      docs: { 'clients/u1': prefsDoc({ email: true, sms: true, push: true }), ...docs },
      queryDocs: {
        kinfolk: [
          { id: 'k1', data: { status: 'active', email: 'a@x.com', phoneNumber: '+14155552671', uid: 'u1' } },
        ],
      },
    });
  }
  const send = (over: Record<string, unknown> = {}) => ({
    criteria: { kind: 'all' },
    channels: ['email'],
    subject: 'Hi',
    body: 'Body',
    ...over,
  });
  function broadcastRowIds(ctx: ReturnType<typeof liveDb>): string[] {
    return Array.from(
      new Set(ctx.writes.filter((w) => w.path.startsWith('broadcasts/')).map((w) => w.path.split('/')[1])),
    );
  }
  it('sends once for two calls with the same key', async () => {
    const ctx = liveDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const first = await broadcastMessageHandler(req(send({ idempotencyKey: KEY_A })));
    const second = await broadcastMessageHandler(req(send({ idempotencyKey: KEY_A })));
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(1);
    expect(broadcastRowIds(ctx)).toEqual([KEY_A]);
    expect(first.deduped).toBe(false);
    expect(second.deduped).toBe(true);
    expect(second.broadcastId).toBe(KEY_A);
    // The stored counts, so the reply still describes what went out.
    expect(second.perChannel.email).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(second.reach).toEqual({ targeted: 1, reached: 1, suppressedByPrefs: 0 });
    // One audit row: the second call sent nothing to audit.
    expect((writeAuditEntry as any).mock.calls).toHaveLength(1);
  });
  it('sends twice for two different keys', async () => {
    const ctx = liveDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req(send({ idempotencyKey: KEY_A })));
    await broadcastMessageHandler(req(send({ idempotencyKey: KEY_B })));
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(2);
    expect(broadcastRowIds(ctx)).toEqual([KEY_A, KEY_B]);
  });
  it('lets only one of two simultaneous attempts send', async () => {
    const ctx = liveDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const [a, b] = await Promise.all([
      broadcastMessageHandler(req(send({ idempotencyKey: KEY_A }))),
      broadcastMessageHandler(req(send({ idempotencyKey: KEY_A }))),
    ]);
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(1);
    expect(broadcastRowIds(ctx)).toEqual([KEY_A]);
    expect([a.deduped, b.deduped].sort()).toEqual([false, true]);
  });
  it('refuses a key that belongs to a different operator', async () => {
    const ctx = liveDb({ 'broadcasts/bcast_1757700000000_ab12cd': { actorUid: 'someone-else', fanoutState: 'complete' } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      broadcastMessageHandler(req(send({ idempotencyKey: KEY_A }))),
    ).rejects.toMatchObject({ code: 'already-exists' });
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
  });
  it('re-runs a same-key attempt whose every send failed, because nobody heard anything', async () => {
    const ctx = liveDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.sendTemplatedEmail.mockRejectedValueOnce(new Error('smtp down'));
    await expect(
      broadcastMessageHandler(req(send({ idempotencyKey: KEY_A }))),
    ).rejects.toMatchObject({ code: 'unavailable' });
    // The row is kept, stamped failed, rather than left at 'running' where a
    // retry would be refused for a send that reached no one.
    const afterFailure = ctx.writes.filter((w) => w.path === `broadcasts/${KEY_A}`).at(-1);
    expect(afterFailure?.data.fanoutState).toBe('failed');
    const retry = await broadcastMessageHandler(req(send({ idempotencyKey: KEY_A })));
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(2);
    expect(retry.deduped).toBe(false);
    expect(retry.perChannel.email.sent).toBe(1);
    expect(broadcastRowIds(ctx)).toEqual([KEY_A]);
  });
  it('keeps the old behaviour exactly when no key is sent', async () => {
    const ctx = liveDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const first = await broadcastMessageHandler(req(send()));
    const second = await broadcastMessageHandler(req(send()));
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(2);
    expect(broadcastRowIds(ctx)).toHaveLength(2);
    expect(first.deduped).toBe(false);
    expect(second.deduped).toBe(false);
  });
  it('refuses a key that is not the shape the server mints', async () => {
    mocks.dbFn.mockReturnValue(liveDb().db);
    await expect(
      broadcastMessageHandler(req(send({ idempotencyKey: 'blast_1757700000000_ab12cd' }))),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
  });
});
/**
 * #823: a broadcast too large to finish in one invocation.
 *
 * `broadcastMessage` carries the same 540-second ceiling and the same
 * per-recipient cost as a marketing blast, so the same wall applies, and here
 * the fan-out is real email and SMS rather than queued copies, which makes
 * "reached exactly once" the load-bearing property rather than a nicety.
 *
 * The clock is stubbed and each send advances it, so "the budget ran out
 * half-way through the roster" is stated rather than approximated.
 */
describe('broadcastMessage fan-out that outlives its invocation (#823)', () => {
  const START = 1_760_000_000_000;
  let clock = START;
  beforeEach(() => {
    clock = START;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    // 400ms a household: the email send plus the prefs and suppression reads.
    mocks.sendTemplatedEmail.mockImplementation(async () => {
      clock += 400;
      return 'sg-1';
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  /**
   * `n` active households, each with an email on file.
   *
   * The households are in BOTH `queryDocs` (so the audience resolver's
   * collection scan finds them) and `docs` (so the resumed leg can read one back
   * by id). That is not fixture duplication, it is the resume path: the roster
   * holds kinfolk IDS and never their contact details, because this callable's
   * contract is that no plaintext recipient is stored. A sweep tick has to go
   * and fetch the address, and a fixture that only answered the scan would make
   * the resumed leg silently reach nobody.
   */
  function bigDb(n: number) {
    const docs: Record<string, any> = {};
    for (let i = 0; i < n; i += 1) {
      docs[`clients/u${i}`] = prefsDoc({ email: true, sms: false, push: false });
      docs[`kinfolk/k${i}`] = {
        status: 'active',
        tags: [],
        email: `k${i}@x.com`,
        phoneNumber: '',
        uid: `u${i}`,
      };
    }
    return buildDbMock({
      writeThrough: true,
      docs,
      queryDocs: {
        kinfolk: Array.from({ length: n }, (_, i) => ({
          id: `k${i}`,
          data: { status: 'active', tags: [], email: `k${i}@x.com`, phoneNumber: '', uid: `u${i}` },
        })),
      },
    });
  }
  function addressed(): string[] {
    return mocks.sendTemplatedEmail.mock.calls.map((c: any[]) => c[0].to);
  }
  it('hands off part-way and the sweep emails every household exactly once', async () => {
    const ctx = bigDb(120);
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }),
    );
    // 15 seconds of budget at 400ms a household is ~37, well short of 120.
    expect(res.pending).toBe(true);
    expect(res.audienceSize).toBe(120);
    expect(res.sent).toBeLessThan(120);
    expect(addressed().length).toBeLessThan(120);
    for (let i = 0; i < 20; i += 1) {
      const row = await ctx.db.collection('broadcasts').doc(res.broadcastId).get();
      if (row.data()?.fanoutState === 'complete') break;
      clock += 1_000;
      await outboundFanoutSweepCore({ nowMs: clock, budgetMs: 30_000 });
    }
    const finished = (await ctx.db.collection('broadcasts').doc(res.broadcastId).get()).data();
    expect(finished.fanoutState).toBe('complete');
    expect(finished.fanoutProcessed).toBe(120);
    // THE PROPERTY: 120 households, 120 emails, no address twice, across a
    // callable and several sweep ticks.
    const to = addressed();
    expect(to).toHaveLength(120);
    expect(new Set(to).size).toBe(120);
    // And the per-channel tally survived the hand-off, because it is derived
    // from the markers at each chunk close rather than kept in a worker's
    // memory. A resumed leg has no memory of the one before it.
    expect(finished.perChannel.email).toEqual({ sent: 120, skipped: 0, failed: 0 });
    expect(finished.reach).toEqual({ targeted: 120, reached: 120, suppressedByPrefs: 0 });
  });
  it('stops the remainder when the operator asks, and says what already went', async () => {
    const ctx = bigDb(120);
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }),
    );
    expect(res.pending).toBe(true);
    const sentBefore = addressed().length;
    const stop = await stopBroadcastHandler(req({ broadcastId: res.broadcastId }));
    expect(stop.sent + stop.neverSent).toBe(120);
    expect(stop.neverSent).toBeGreaterThan(0);
    // The sweep refuses to resume a send the operator stopped, however many
    // ticks go by.
    for (let i = 0; i < 5; i += 1) {
      clock += 1_000;
      await outboundFanoutSweepCore({ nowMs: clock, budgetMs: 30_000 });
    }
    expect(addressed().length).toBe(sentBefore);
    // Asked twice is refused rather than answered with a second cheerful count.
    await expect(stopBroadcastHandler(req({ broadcastId: res.broadcastId }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });
  it('reports progress for a send that is still going', async () => {
    const ctx = bigDb(120);
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'Spring', body: 'B' }),
    );
    const progress = await getBroadcastProgressHandler(req({ broadcastId: res.broadcastId }));
    expect(progress.fanoutState).toBe('running');
    expect(progress.audienceSize).toBe(120);
    expect(progress.subject).toBe('Spring');
    expect(progress.stopRequested).toBe(false);
    expect(progress.sent).toBeLessThan(120);
  });
});
describe('broadcastMessage fills merge fields per household (#1610)', () => {
  function namedDb() {
    return buildDbMock({ writeThrough: true,
      docs: { 'clients/u1': prefsDoc({ email: true, sms: true, push: true }) },
      queryDocs: {
        kinfolk: [
          { id: 'k1', data: { status: 'active', firstName: '', lastName: '', email: 'catch@hanasamku.com', phoneNumber: '+14155552671', uid: 'u1' } },
        ],
        fcm_tokens: [{ id: 'tok1', data: { uid: 'u1' } }],
      },
    });
  }
  it('a household with no first name reads "Hi Kinfolk," on every channel (operator ruling)', async () => {
    const ctx = namedDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['inapp', 'email', 'sms', 'push'], subject: 'For {{firstName}}', body: 'Hi {{firstName}},' }),
    );
    const inapp = ctx.writes.find((x) => x.path.startsWith('notifications/'));
    expect(inapp?.data.title).toBe('For Kinfolk');
    expect(inapp?.data.description).toBe('Hi Kinfolk,');
    const entry = `/notifications?entry=${inapp!.path.split('/')[1]}`;
    expect(mocks.twilioCreate).toHaveBeenCalledWith(
      expect.objectContaining({ body: `Hi Kinfolk, More in MyTribe: https://kinfolk.tribetails.com${entry}` }),
    );
    expect(mocks.multicast).toHaveBeenCalledWith(
      expect.objectContaining({
        notification: expect.objectContaining({ title: 'For Kinfolk', body: 'Hi Kinfolk,' }),
        data: expect.objectContaining({ route: entry }),
      }),
    );
    const email = mocks.sendTemplatedEmail.mock.calls[0]?.[0];
    expect(email.data.firstName).toBe('Kinfolk');
    expect(email.subjectTemplate).toBe('For {{firstName}}');
  });
  it('a household with a first name reads its own name', async () => {
    const ctx = buildDbMock({ writeThrough: true,
      docs: { 'clients/u1': prefsDoc({ sms: true }) },
      queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', firstName: 'Dana', phoneNumber: '+14155552671', uid: 'u1' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'Hi {{firstName}},' }));
    const entry = ctx.writes.find((x) => x.path.startsWith('notifications/'));
    expect(entry?.data.description).toBe('Hi Dana,');
    expect(mocks.twilioCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        body: `Hi Dana, More in MyTribe: https://kinfolk.tribetails.com/notifications?entry=${entry!.path.split('/')[1]}`,
      }),
    );
  });
  describe('#2316: a long blast is short on a text and a push, and links to its entry', () => {
    const LONG = `${'Spring hours change on Monday. '.repeat(12)}Thank you!`;
    it('cuts the text and the push, links both to the entry, and keeps the whole message on the entry', async () => {
      const ctx = namedDb();
      mocks.dbFn.mockReturnValue(ctx.db);
      await broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['inapp', 'email', 'sms', 'push'], subject: 'Hours', body: LONG }),
      );
      const inapp = ctx.writes.find((x) => x.path.startsWith('notifications/'));
      expect(inapp?.data.description).toBe(LONG);
      const entry = `/notifications?entry=${inapp!.path.split('/')[1]}`;
      const sms: string = mocks.twilioCreate.mock.calls[0][0].body;
      expect(sms.endsWith(`... More in MyTribe: https://kinfolk.tribetails.com${entry}`)).toBe(true);
      expect(sms.indexOf('...')).toBeLessThanOrEqual(197);
      const push = mocks.multicast.mock.calls[0][0];
      expect(push.notification.body.length).toBeLessThanOrEqual(200);
      expect(push.notification.body.endsWith('\u2026')).toBe(true);
      expect(push.data).toEqual({ notificationKey: 'broadcast.message', route: entry });
      // The email is the whole message.
      expect(mocks.sendTemplatedEmail.mock.calls[0][0].bodyTemplate).toContain('Thank you!');
    });
    /** The broadcast's own entries on a household's list. */
    const entries = (ctx: { writes: Array<{ path: string; data: any }> }) =>
      ctx.writes.filter((x) => x.path.startsWith('notifications/'));
    it('with In-app not chosen, the whole message is still on the list and both links open it', async () => {
      const ctx = namedDb();
      mocks.dbFn.mockReturnValue(ctx.db);
      const res = await broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['sms', 'push'], subject: 'Hours', body: LONG }),
      );
      // One entry, with the message whole, written before either send.
      expect(entries(ctx)).toHaveLength(1);
      expect(entries(ctx)[0]!.data).toMatchObject({ recipientUid: 'u1', title: 'Hours', description: LONG, key: 'broadcast.message' });
      const entry = `/notifications?entry=${entries(ctx)[0]!.path.split('/')[1]}`;
      expect(mocks.twilioCreate.mock.calls[0][0].body.endsWith(`... More in MyTribe: https://kinfolk.tribetails.com${entry}`)).toBe(true);
      expect(mocks.multicast.mock.calls[0][0].data.route).toBe(entry);
      // In-app was not chosen, so it is not counted as sent.
      expect(res.perChannel.inapp).toEqual({ sent: 0, skipped: 0, failed: 0 });
      expect(res.perChannel.sms).toEqual({ sent: 1, skipped: 0, failed: 0 });
      expect(res.perChannel.push).toEqual({ sent: 1, skipped: 0, failed: 0 });
    });
    it('a short text gets the entry too, so its link opens the message', async () => {
      const ctx = namedDb();
      mocks.dbFn.mockReturnValue(ctx.db);
      await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'Closed Monday.' }));
      expect(entries(ctx)).toHaveLength(1);
      expect(mocks.twilioCreate.mock.calls[0][0].body).toBe(
        `Closed Monday. More in MyTribe: https://kinfolk.tribetails.com/notifications?entry=${entries(ctx)[0]!.path.split('/')[1]}`,
      );
    });
    it('a household that gets neither the text nor the push is given no entry', async () => {
      // The household keeps texts and push off, and email is the one channel that goes.
      const ctx = buildDbMock({ writeThrough: true,
        docs: { 'clients/u1': prefsDoc({ email: true, sms: false, push: false }) },
        queryDocs: {
          kinfolk: [{ id: 'k1', data: { status: 'active', email: 'catch@hanasamku.com', phoneNumber: '+14155552671', uid: 'u1' } }],
          fcm_tokens: [{ id: 'tok1', data: { uid: 'u1' } }],
        },
      });
      mocks.dbFn.mockReturnValue(ctx.db);
      const res = await broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['email', 'sms', 'push'], subject: 'Hours', body: LONG }),
      );
      expect(entries(ctx)).toHaveLength(0);
      expect(mocks.twilioCreate).not.toHaveBeenCalled();
      expect(mocks.multicast).not.toHaveBeenCalled();
      expect(res.perChannel.sms).toEqual({ sent: 0, skipped: 1, failed: 0 });
      expect(res.perChannel.push).toEqual({ sent: 0, skipped: 1, failed: 0 });
    });
    it('a push with no device signed in writes no entry and is skipped', async () => {
      const ctx = buildDbMock({ writeThrough: true,
        docs: { 'clients/u1': prefsDoc({ push: true }) },
        queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', uid: 'u1' } }] },
      });
      mocks.dbFn.mockReturnValue(ctx.db);
      await expect(
        broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['push'], subject: 'Hours', body: LONG })),
      ).resolves.toMatchObject({ perChannel: { push: { sent: 0, skipped: 1, failed: 0 } } });
      expect(entries(ctx)).toHaveLength(0);
    });
    it('#2316: a household with no MyTribe account gets the whole text, with no cut and no link', async () => {
      const ctx = buildDbMock({ writeThrough: true,
        // No account, so no settings of their own: the operator set texts on
        // for this notice and locked it, the one way such a household is texted.
        docs: {
          'businessSettings/notifications': {
            byKey: { 'broadcast.message': { channels: { sms: true }, locked: { sms: true } } },
          },
        },
        queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', phoneNumber: '+14155552671', uid: '' } }] },
      });
      mocks.dbFn.mockReturnValue(ctx.db);
      await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: LONG }));
      expect(entries(ctx)).toHaveLength(0);
      expect(mocks.twilioCreate).toHaveBeenCalledTimes(1);
      expect(mocks.twilioCreate.mock.calls[0][0].body).toBe(LONG.trim());
    });
    it('#2316: a whole text too long for one goes as several in order; a later one failing counts as failed', async () => {
      const huge = `${'The new spring hours start on Monday morning. '.repeat(60)}Thank you!`;
      const noAccountDb = () =>
        buildDbMock({ writeThrough: true,
          docs: {
            'businessSettings/notifications': {
              byKey: { 'broadcast.message': { channels: { sms: true }, locked: { sms: true } } },
            },
          },
          queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', phoneNumber: '+14155552671', uid: '' } }] },
        });
      mocks.dbFn.mockReturnValue(noAccountDb().db);
      const ok = await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: huge }));
      const bodies = mocks.twilioCreate.mock.calls.map((c: any[]) => String(c[0].body));
      expect(bodies).toHaveLength(2);
      for (const b of bodies) expect(b.length).toBeLessThanOrEqual(1600);
      expect(bodies.join(' ')).toBe(huge.trim());
      expect(ok.perChannel.sms).toEqual({ sent: 1, skipped: 0, failed: 0 });

      mocks.twilioCreate.mockReset().mockResolvedValueOnce({ sid: 'SM1' }).mockRejectedValueOnce(new Error('Twilio down'));
      mocks.dbFn.mockReturnValue(noAccountDb().db);
      await expect(
        broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: huge })),
      ).rejects.toMatchObject({ message: 'broadcast_all_failed' });
      expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ event: 'sms.parts.partial' }));
    });
    it('a refused entry write is logged, and the text and push still go with a link to the list', async () => {
      const ctx = namedDb();
      const collection = ctx.db.collection;
      ctx.db.collection = (path: string) => {
        const real = collection(path);
        if (path !== 'notifications') return real;
        return { ...real, doc: () => ({ id: 'refused', set: async () => { throw new Error('14 UNAVAILABLE'); } }) };
      };
      mocks.dbFn.mockReturnValue(ctx.db);
      const res = await broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['sms', 'push'], subject: 'Hours', body: LONG }),
      );
      expect(mocks.twilioCreate.mock.calls[0][0].body).toMatch(/\.\.\. More in MyTribe: https:\/\/kinfolk\.tribetails\.com\/notifications$/);
      expect(mocks.multicast.mock.calls[0][0].data.route).toBe('/notifications');
      expect(res.perChannel.sms.sent).toBe(1);
      expect(res.perChannel.push.sent).toBe(1);
      expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ event: 'inapp.write.failed', severity: 'warn' }));
    });
    it('with In-app chosen and its write refused, In-app counts as failed and the links open the list', async () => {
      const ctx = namedDb();
      const collection = ctx.db.collection;
      ctx.db.collection = (path: string) => {
        const real = collection(path);
        if (path !== 'notifications') return real;
        return { ...real, doc: () => ({ id: 'refused', set: async () => { throw new Error('14 UNAVAILABLE'); } }) };
      };
      mocks.dbFn.mockReturnValue(ctx.db);
      const res = await broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['inapp', 'sms'], subject: 'Hours', body: LONG }),
      );
      expect(res.perChannel.inapp).toEqual({ sent: 0, skipped: 0, failed: 1 });
      expect(mocks.twilioCreate.mock.calls[0][0].body).toMatch(/More in MyTribe: https:\/\/kinfolk\.tribetails\.com\/notifications$/);
    });
    it('never ends the push on half of an emoji joined with others', async () => {
      const ctx = namedDb();
      mocks.dbFn.mockReturnValue(ctx.db);
      const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
      const body = `${'a'.repeat(196)}${family} and more words after it`;
      await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['push'], subject: 'Hours', body }));
      expect(mocks.multicast.mock.calls[0][0].notification.body).toBe(`${'a'.repeat(196)}\u2026`);
    });
    /** The entries still on the household's list once the send is over. */
    const kept = (ctx: { writes: Array<{ path: string; data: any }>; deletes: string[] }) =>
      entries(ctx).filter((x) => !ctx.deletes.includes(x.path));
    const removed = (ctx: { deletes: string[] }) => ctx.deletes.filter((p) => p.startsWith('notifications/'));
    describe('an entry written only for the link is taken back when nothing that links to it went', () => {
      it('a text the provider refused leaves no entry, so "every send failed" still means nobody has it', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        mocks.twilioCreate.mockRejectedValue(new Error('Twilio 20003'));
        await expect(
          broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: LONG })),
        ).rejects.toMatchObject({ code: 'unavailable', message: 'broadcast_all_failed' });
        expect(entries(ctx)).toHaveLength(1);
        expect(kept(ctx)).toHaveLength(0);
      });
      it('a push no device took leaves no entry', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        mocks.multicast.mockResolvedValue({ successCount: 0, responses: [{ success: false }] });
        await expect(
          broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['push'], subject: 'Hours', body: LONG })),
        ).rejects.toMatchObject({ message: 'broadcast_all_failed' });
        expect(kept(ctx)).toHaveLength(0);
      });
      it('a push that threw leaves no entry', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        mocks.multicast.mockRejectedValue(new Error('fcm down'));
        await expect(
          broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['push'], subject: 'Hours', body: LONG })),
        ).rejects.toMatchObject({ message: 'broadcast_all_failed' });
        expect(kept(ctx)).toHaveLength(0);
      });
      it('an email that went does not keep it: the household was sent no link to it', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        mocks.twilioCreate.mockRejectedValue(new Error('Twilio 20003'));
        const res = await broadcastMessageHandler(
          req({ criteria: { kind: 'all' }, channels: ['email', 'sms'], subject: 'Hours', body: LONG }),
        );
        expect(res.perChannel.email.sent).toBe(1);
        expect(res.perChannel.sms.failed).toBe(1);
        expect(kept(ctx)).toHaveLength(0);
      });
      it('one of the two going keeps it', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        mocks.twilioCreate.mockRejectedValue(new Error('Twilio 20003'));
        const res = await broadcastMessageHandler(
          req({ criteria: { kind: 'all' }, channels: ['sms', 'push'], subject: 'Hours', body: LONG }),
        );
        expect(res.perChannel.push.sent).toBe(1);
        expect(kept(ctx)).toHaveLength(1);
        expect(removed(ctx)).toHaveLength(0);
      });
      it('with In-app chosen the entry stays whatever the text did', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        mocks.twilioCreate.mockRejectedValue(new Error('Twilio 20003'));
        const res = await broadcastMessageHandler(
          req({ criteria: { kind: 'all' }, channels: ['inapp', 'sms'], subject: 'Hours', body: LONG }),
        );
        expect(res.perChannel.inapp.sent).toBe(1);
        expect(kept(ctx)).toHaveLength(1);
        expect(removed(ctx)).toHaveLength(0);
      });
      it('sending again after every text failed leaves one entry, not two', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        const send = { criteria: { kind: 'all' }, channels: ['sms'], body: LONG, idempotencyKey: 'bcast_1757700000002_cd56ef' };
        mocks.twilioCreate.mockRejectedValueOnce(new Error('Twilio 20003'));
        await expect(broadcastMessageHandler(req(send))).rejects.toMatchObject({ message: 'broadcast_all_failed' });
        const retry = await broadcastMessageHandler(req(send));
        expect(retry.perChannel.sms.sent).toBe(1);
        expect(kept(ctx)).toHaveLength(1);
        // The text that went links to the entry that is still there.
        const body: string = mocks.twilioCreate.mock.calls[1][0].body;
        expect(body.endsWith(`/notifications?entry=${kept(ctx)[0]!.path.split('/')[1]}`)).toBe(true);
      });
      it('a take-back the database refused is logged', async () => {
        const ctx = namedDb();
        const collection = ctx.db.collection;
        ctx.db.collection = (path: string) => {
          const real = collection(path);
          if (path !== 'notifications') return real;
          return {
            ...real,
            doc: () => ({ id: 'stuck', set: async () => undefined, delete: async () => { throw new Error('14 UNAVAILABLE'); } }),
          };
        };
        mocks.dbFn.mockReturnValue(ctx.db);
        mocks.twilioCreate.mockRejectedValue(new Error('Twilio 20003'));
        await expect(
          broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: LONG })),
        ).rejects.toMatchObject({ message: 'broadcast_all_failed' });
        expect(logEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'inapp.remove.failed',
            severity: 'error',
            extra: expect.objectContaining({ kinfolkId: 'k1', entryId: 'stuck' }),
          }),
        );
      });
    });
    describe('an entry written for a text or a push with no subject still has a title a household can read', () => {
      it('is the notice title with the business name, never blank', async () => {
        const ctx = buildDbMock({ writeThrough: true,
          docs: {
            'clients/u1': prefsDoc({ sms: true }),
            'business_settings/business_settings': { businessName: 'Test Business', householdNotificationsLive: true },
          },
          queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', phoneNumber: '+14155552671', uid: 'u1' } }] },
        });
        mocks.dbFn.mockReturnValue(ctx.db);
        await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'Closed Monday.' }));
        expect(entries(ctx)[0]!.data.title).toBe('Announcements from Test Business');
      });
      it('says "your Auntie" when the business has no name set', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'Closed Monday.' }));
        expect(entries(ctx)[0]!.data.title).toBe('Announcements from your Auntie');
      });
      it('a subject, when one was written, is the title as before', async () => {
        const ctx = namedDb();
        mocks.dbFn.mockReturnValue(ctx.db);
        await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], subject: 'Hours', body: 'Closed Monday.' }));
        expect(entries(ctx)[0]!.data.title).toBe('Hours');
      });
    });
  });
  it('refuses a field it cannot fill before reading the audience or writing anything', async () => {
    const ctx = namedDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'Hi {{firstname}}, {{kinName}} says hi' })),
    ).rejects.toMatchObject({ code: 'invalid-argument', message: 'unsupported_merge_fields: firstname, kinName' });
    expect(ctx.writes).toHaveLength(0);
    expect(mocks.twilioCreate).not.toHaveBeenCalled();
  });
});

/**
 * #2482: a broadcast decides who in a household has a MyTribe account with the
 * member check every other household send makes (`resolveKinfolkUid`, #1840),
 * not the stored `kinfolk.uid` alone, which can hold a staff login on a
 * household nobody has joined.
 */
describe('broadcastMessage uses the member check for the household account (#2482)', () => {
  const LONG = `${'Spring hours change on Monday. '.repeat(12)}Thank you!`;
  /** Texts locked on by the operator, so a household with no account is texted. */
  const TEXTS_LOCKED_ON = {
    'businessSettings/notifications': {
      byKey: { 'broadcast.message': { channels: { sms: true, push: true }, locked: { sms: true, push: true } } },
    },
  };
  /**
   * A household whose record carries a staff login. The login has a device and
   * its own settings, so anything routed by the stored login alone would reach
   * it. `null` member record: nobody joined (see `withJoinedHouseholds`).
   */
  function staffLoginDb(opts: { primary?: string } = {}) {
    const members = opts.primary ? [{ id: opts.primary, data: { role: 'PRIMARY', status: 'ACTIVE' } }] : [];
    return buildDbMock({
      writeThrough: true,
      docs: {
        ...TEXTS_LOCKED_ON,
        'staff/staff1': { role: 'admin' },
        'clients/staff1': prefsDoc({ email: true, sms: true, push: true }),
        'families/k1/members/staff1': null,
        'kinfolk/k1': { status: 'active', email: '', phoneNumber: '+14155552671', uid: 'staff1' },
        ...(opts.primary
          ? {
              [`families/k1/members/${opts.primary}`]: { role: 'PRIMARY', status: 'ACTIVE' },
              [`clients/${opts.primary}`]: prefsDoc({ email: true, sms: true, push: true }),
            }
          : {}),
      },
      queryDocs: {
        kinfolk: [{ id: 'k1', data: { status: 'active', email: '', phoneNumber: '+14155552671', uid: 'staff1' } }],
        'families/k1/members': members,
        fcm_tokens: [
          { id: 'staff-tok', data: { uid: 'staff1' } },
          ...(opts.primary ? [{ id: 'primary-tok', data: { uid: opts.primary } }] : []),
        ],
      },
    });
  }
  const entries = (ctx: { writes: Array<{ path: string; data: any }> }) =>
    ctx.writes.filter((x) => x.path.startsWith('notifications/'));

  it('HAPPY: a household nobody joined, with a staff login stored, gets the whole text and no entry', async () => {
    const ctx = staffLoginDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['inapp', 'sms', 'push'], subject: 'Hours', body: LONG }),
    );
    expect(mocks.twilioCreate).toHaveBeenCalledTimes(1);
    expect(mocks.twilioCreate.mock.calls[0][0].body).toBe(LONG.trim());
    // Nothing on the staff login's notifications list, and no push to its device.
    expect(entries(ctx)).toHaveLength(0);
    expect(mocks.multicast).not.toHaveBeenCalled();
    expect(res.perChannel.sms).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(res.perChannel.inapp).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(res.perChannel.push).toEqual({ sent: 0, skipped: 1, failed: 0 });
  });

  it('HAPPY: a claimed household with a staff login stored is reached through its PRIMARY', async () => {
    const ctx = staffLoginDb({ primary: 'p1' });
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(
      req({ criteria: { kind: 'all' }, channels: ['inapp', 'sms', 'push'], subject: 'Hours', body: LONG }),
    );
    const list = entries(ctx);
    expect(list).toHaveLength(1);
    expect(list[0].data.recipientUid).toBe('p1');
    // The PRIMARY has an account, so the text is the short line and its link.
    const text = String(mocks.twilioCreate.mock.calls[0][0].body);
    expect(text.endsWith(`... More in MyTribe: https://kinfolk.tribetails.com/notifications?entry=${list[0].path.split('/')[1]}`)).toBe(true);
    expect(text.length).toBeLessThan(LONG.length);
    expect(mocks.multicast.mock.calls[0][0].tokens).toEqual(['primary-tok']);
  });

  it('HAPPY: a household its own login joined is unchanged: entry on its list, short text with the link', async () => {
    const ctx = buildDbMock({
      writeThrough: true,
      docs: { 'clients/u1': prefsDoc({ sms: true }) },
      queryDocs: { kinfolk: [{ id: 'k1', data: { status: 'active', phoneNumber: '+14155552671', uid: 'u1' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['sms'], body: 'Closed Monday' }));
    const list = entries(ctx);
    expect(list.map((e) => e.data.recipientUid)).toEqual(['u1']);
    expect(mocks.twilioCreate.mock.calls[0][0].body).toBe(
      `Closed Monday More in MyTribe: https://kinfolk.tribetails.com/notifications?entry=${list[0].path.split('/')[1]}`,
    );
  });

  it('a resumed send, which reads the household back by id, makes the same check', async () => {
    const ctx = staffLoginDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const def = getNotificationDef('broadcast.message');
    const sendOne = broadcastSender({
      actorUid: 'admin1',
      channels: ['inapp', 'sms', 'push'],
      subject: 'Hours',
      body: LONG,
      def,
      businessOverride: await loadBusinessOverride('broadcast.message'),
      stream: streamForRecipient(def, 'clients'),
    });
    const said = await sendOne('k1');
    expect(said.outcome).toBe('sent');
    expect(mocks.twilioCreate.mock.calls[0][0].body).toBe(LONG.trim());
    expect(entries(ctx)).toHaveLength(0);
    expect(mocks.multicast).not.toHaveBeenCalled();
  });

  it('ERROR: a member check that cannot be read sends nothing, and nothing to the stored login', async () => {
    const ctx = staffLoginDb();
    const doc = ctx.db.doc;
    ctx.db.doc = (path: string) => {
      if (path.startsWith('families/k1/members/')) {
        return { get: async () => { throw new Error('14 UNAVAILABLE'); } };
      }
      return doc(path);
    };
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      broadcastMessageHandler(req({ criteria: { kind: 'all' }, channels: ['inapp', 'sms', 'push'], subject: 'Hours', body: LONG })),
    ).rejects.toMatchObject({ message: 'broadcast_all_failed' });
    expect(mocks.twilioCreate).not.toHaveBeenCalled();
    expect(mocks.multicast).not.toHaveBeenCalled();
    expect(entries(ctx)).toHaveLength(0);
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ event: 'recipient.resolve.failed', severity: 'warn' }));
  });
});

/**
 * #1834 (operator ruling, 2026-11-20): with notices to households switched off,
 * a broadcast is held as a whole. Nothing is sent, nothing is stored to go
 * later, the owner is told, and the Activity Log gets one line.
 */
describe('broadcastMessage is held while notices to households are off (#1834)', () => {
  const KEY = 'bcast_1757700000000_ab12cd';
  const OFF = { 'business_settings/business_settings': { householdNotificationsLive: false } };
  const send = (over: Record<string, unknown> = {}) => ({
    criteria: { kind: 'all' },
    channels: ['inapp', 'email', 'sms', 'push'],
    subject: 'Hi',
    body: 'Body',
    ...over,
  });
  const auditCalls = () => (writeAuditEntry as any).mock.calls.map((c: any[]) => c[0]);
  function expectNothingSent(ctx: ReturnType<typeof kinfolkDb>) {
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
    expect(mocks.twilioCreate).not.toHaveBeenCalled();
    expect(mocks.multicast).not.toHaveBeenCalled();
    // No row, no roster, no notifications entry: nothing for a sweep to finish.
    expect(ctx.writes.filter((w) => w.path.startsWith('broadcasts/'))).toEqual([]);
    expect(ctx.writes.filter((w) => w.path.startsWith('notifications/'))).toEqual([]);
  }

  it('SAD: switched off, it is refused with the held token and nothing goes', async () => {
    const ctx = kinfolkDb({}, OFF);
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(broadcastMessageHandler(req(send()))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'held_household_notices_off',
      details: { held: 'off' },
    });
    expectNothingSent(ctx);
  });

  it('SAD: the switch absent (the pre-launch default) holds it too', async () => {
    const ctx = kinfolkDb({}, { 'business_settings/business_settings': { businessName: 'The Office' } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(broadcastMessageHandler(req(send()))).rejects.toMatchObject({ message: 'held_household_notices_off' });
    expectNothingSent(ctx);
  });

  it('writes ONE Activity Log line saying it was held and will not go later', async () => {
    const ctx = kinfolkDb({}, OFF);
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(broadcastMessageHandler(req(send()))).rejects.toBeTruthy();
    const lines = auditCalls();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      status: 'NOT_SENT',
      event: 'NOTIFICATION_NOT_SENT',
      actorUid: 'admin1',
      description: 'Held back a broadcast to 2 households: notices to households are turned off. It will not be sent later',
      payload: { key: 'broadcast.message', outcome: 'held', households: 2 },
    });
  });

  it('SAD: broadcasts turned off in Settings are held with their own token and line', async () => {
    const ctx = kinfolkDb({}, { 'businessSettings/notifications': { byKey: { 'broadcast.message': { enabled: false } } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(broadcastMessageHandler(req(send()))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'held_notice_turned_off',
    });
    expectNothingSent(ctx);
    expect(auditCalls()[0]?.description).toBe(
      'Did not send a broadcast to 2 households: this notification is turned off in Settings. It will not be sent later',
    );
  });

  it('NEGATIVE: no recipients is still "no recipients", not held', async () => {
    const ctx = buildDbMock({ writeThrough: true, docs: { ...OFF }, queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(broadcastMessageHandler(req(send()))).rejects.toMatchObject({ message: 'no_recipients' });
    expect(auditCalls()).toEqual([]);
  });

  it('a key whose broadcast already went is answered from its row, not held', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const first = await broadcastMessageHandler(req(send({ idempotencyKey: KEY, channels: ['email'] })));
    const emails = mocks.sendTemplatedEmail.mock.calls.length;
    await ctx.db.doc('business_settings/business_settings').set({ householdNotificationsLive: false });
    const again = await broadcastMessageHandler(req(send({ idempotencyKey: KEY, channels: ['email'] })));
    expect(again.deduped).toBe(true);
    expect(again.broadcastId).toBe(first.broadcastId);
    expect(mocks.sendTemplatedEmail.mock.calls.length).toBe(emails);
  });

  it('a key left at failed reached nobody, so it is held like a new one and not re-run', async () => {
    const ctx = kinfolkDb({}, { ...OFF, [`broadcasts/${KEY}`]: { actorUid: 'admin1', fanoutState: 'failed' } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(broadcastMessageHandler(req(send({ idempotencyKey: KEY })))).rejects.toMatchObject({
      message: 'held_household_notices_off',
    });
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
    expect(ctx.writes.filter((w) => w.path.startsWith('broadcasts/'))).toEqual([]);
  });

  it('HAPPY: switched on, the same broadcast goes as before', async () => {
    const ctx = kinfolkDb();
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await broadcastMessageHandler(req(send()));
    expect(res.ok).toBe(true);
    expect(res.reach.reached).toBe(1);
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(1);
  });

  describe('a broadcast still sending when notices are turned off', () => {
    const START = 1_760_000_000_000;
    let clock = START;
    beforeEach(() => {
      clock = START;
      vi.spyOn(Date, 'now').mockImplementation(() => clock);
      mocks.sendTemplatedEmail.mockImplementation(async () => {
        clock += 400;
        return 'sg-1';
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    function bigDb(n: number) {
      const docs: Record<string, any> = {};
      const rows = Array.from({ length: n }, (_, i) => ({
        id: `k${i}`,
        data: { status: 'active', tags: [], email: `k${i}@x.com`, phoneNumber: '', uid: `u${i}` },
      }));
      for (const r of rows) {
        docs[`clients/${r.data.uid}`] = prefsDoc({ email: true, sms: false, push: false });
        docs[`kinfolk/${r.id}`] = r.data;
      }
      return buildDbMock({ writeThrough: true, docs, queryDocs: { kinfolk: rows } });
    }

    it('ERROR: a settings read that fails does not stop it; the next readable tick finishes it', async () => {
      const ctx = bigDb(120);
      mocks.dbFn.mockReturnValue(ctx.db);
      const res = await broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }),
      );
      expect(res.pending).toBe(true);
      const sentBefore = mocks.sendTemplatedEmail.mock.calls.length;
      (writeAuditEntry as any).mockClear();
      const realDoc = ctx.db.doc.bind(ctx.db);
      const spy = vi.spyOn(ctx.db, 'doc').mockImplementation(((path: string) =>
        path.startsWith('business_settings/')
          ? { get: () => Promise.reject(new Error('unavailable')) }
          : realDoc(path)) as any);
      clock += 1_000;
      await outboundFanoutSweepCore({ nowMs: clock, budgetMs: 30_000 });
      expect(mocks.sendTemplatedEmail.mock.calls.length).toBe(sentBefore);
      const row = (await ctx.db.collection('broadcasts').doc(res.broadcastId).get()).data();
      expect(row.cancelRequestedAtMs).toBeNull();
      expect(auditCalls().filter((l: any) => l.event === 'NOTIFICATION_NOT_SENT')).toEqual([]);

      spy.mockRestore();
      for (let i = 0; i < 20; i += 1) {
        const r = await ctx.db.collection('broadcasts').doc(res.broadcastId).get();
        if (r.data()?.fanoutState === 'complete') break;
        clock += 1_000;
        await outboundFanoutSweepCore({ nowMs: clock, budgetMs: 30_000 });
      }
      expect(new Set(mocks.sendTemplatedEmail.mock.calls.map((c: any[]) => c[0].to)).size).toBe(120);
    });

    it('the sweep stops the rest, never sends it later, and writes one line', async () => {
      const ctx = bigDb(120);
      mocks.dbFn.mockReturnValue(ctx.db);
      const res = await broadcastMessageHandler(
        req({ criteria: { kind: 'all' }, channels: ['email'], subject: 'S', body: 'B' }),
      );
      expect(res.pending).toBe(true);
      const sentBefore = mocks.sendTemplatedEmail.mock.calls.length;
      (writeAuditEntry as any).mockClear();
      await ctx.db.doc('business_settings/business_settings').set({ householdNotificationsLive: false });

      for (let i = 0; i < 5; i += 1) {
        clock += 1_000;
        await outboundFanoutSweepCore({ nowMs: clock, budgetMs: 30_000 });
      }

      expect(mocks.sendTemplatedEmail.mock.calls.length).toBe(sentBefore);
      const row = (await ctx.db.collection('broadcasts').doc(res.broadcastId).get()).data();
      expect(typeof row.cancelRequestedAtMs).toBe('number');
      expect(row.heldReason).toBe('off');
      const lines = auditCalls().filter((l: any) => l.event === 'NOTIFICATION_NOT_SENT');
      expect(lines).toHaveLength(1);
      expect(lines[0].description).toBe(
        'Stopped a broadcast part-way: notices to households were turned off. What already went cannot be recalled, and the rest will not be sent',
      );

      // Switching notices back on does not finish it: held means never sent later.
      await ctx.db.doc('business_settings/business_settings').set({ householdNotificationsLive: true });
      for (let i = 0; i < 3; i += 1) {
        clock += 1_000;
        await outboundFanoutSweepCore({ nowMs: clock, budgetMs: 30_000 });
      }
      expect(mocks.sendTemplatedEmail.mock.calls.length).toBe(sentBefore);
    });
  });
});
