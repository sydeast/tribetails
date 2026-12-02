import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { callableRequest } from './_helpers/callableRequest';

/**
 * #905: the server sends password reset emails itself.
 *
 * The callable writes one `passwordResetRequests` doc and answers `{ ok: true }`
 * without looking the address up. The trigger body does the lookup, the budget,
 * the link and the send, straight to smtp2go with the `auth.password.reset`
 * template, never through the notifications pipeline.
 *
 * Real handler, real template loader and real `checkIpRateLimit` on one
 * write-through db mock. Only Firebase Auth, the transport, the logger and the
 * audit writer are faked.
 */
const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  getUserByEmail: vi.fn(),
  generatePasswordResetLink: vi.fn(),
  sendTemplatedEmail: vi.fn(),
  enqueueNotification: vi.fn(),
  writeAuditEntry: vi.fn(),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({
  db: mocks.dbFn,
  auth: () => ({
    getUserByEmail: mocks.getUserByEmail,
    generatePasswordResetLink: mocks.generatePasswordResetLink,
  }),
  getAdmin: vi.fn(),
}));
vi.mock('../src/lib/email', () => ({ sendTemplatedEmail: mocks.sendTemplatedEmail }));
vi.mock('../src/notifications', () => ({ enqueueNotification: mocks.enqueueNotification }));
vi.mock('../src/notifications/dispatcher', () => ({ enqueueNotification: mocks.enqueueNotification }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ captureFunctionError: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.writeAuditEntry }));

import {
  requestPasswordResetHandler,
  processPasswordResetRequest,
  handlePasswordResetRequestDoc,
  PASSWORD_RESET_REQUESTS,
} from '../src/auth/requestPasswordReset';

const KIN_EMAIL = 'pat@household.test';
const GHOST_EMAIL = 'nobody@household.test';
const LINK = 'https://kinfolk.tribetails.com/account/secure-reset?mode=resetPassword&oobCode=abc';
const NET = '203.0.113.9';

const users: Record<string, Record<string, unknown>> = {
  [KIN_EMAIL]: { uid: 'kin1', email: KIN_EMAIL, displayName: 'Pat Doe' },
  'owner@tribetails.test': { uid: 'op1', email: 'owner@tribetails.test', customClaims: { admin: true } },
  'auntie@tribetails.test': { uid: 'au1', email: 'auntie@tribetails.test', customClaims: { staffRole: 'auntie' } },
};

let ctx: ReturnType<typeof buildDbMock>;
function setup(docs: Record<string, Record<string, unknown>> = {}) {
  ctx = buildDbMock({ writeThrough: true, docs });
  mocks.dbFn.mockReturnValue(ctx.db);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('AUNTIE_OPERATOR_UIDS', '');
  mocks.getUserByEmail.mockImplementation(async (email: string) => {
    const u = users[email];
    if (!u) throw new Error('auth/user-not-found');
    return u;
  });
  mocks.generatePasswordResetLink.mockResolvedValue(LINK);
  mocks.sendTemplatedEmail.mockResolvedValue('email-1');
  mocks.writeAuditEntry.mockResolvedValue('audit-1');
  setup();
});
afterEach(() => vi.unstubAllEnvs());

function call(email: unknown) {
  return requestPasswordResetHandler(callableRequest({ email }, { headers: { 'x-forwarded-for': NET } }));
}

function requestDocs() {
  return ctx.adds.filter((a) => a.collection === PASSWORD_RESET_REQUESTS);
}

describe('the callable', () => {
  it('writes one request doc and answers { ok: true }, without looking the address up', async () => {
    await expect(call('Pat@Household.test')).resolves.toEqual({ ok: true });
    expect(requestDocs()).toHaveLength(1);
    expect(requestDocs()[0]!.data).toMatchObject({ email: KIN_EMAIL, networkKey: NET, ip: NET });
    expect(mocks.getUserByEmail).not.toHaveBeenCalled();
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
  });

  it('does the same work for an address that is not an account', async () => {
    await call(KIN_EMAIL);
    await call(GHOST_EMAIL);
    const [a, b] = requestDocs().map((x) => Object.keys(x.data).sort());
    expect(a).toEqual(b);
  });

  it('trims the address before checking it', async () => {
    await expect(call('  pat@household.test  ')).resolves.toEqual({ ok: true });
    expect(requestDocs()[0]!.data['email']).toBe(KIN_EMAIL);
  });
  it('refuses a missing or malformed email', async () => {
    await expect(call('not-an-email')).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(call(undefined)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(requestDocs()).toHaveLength(0);
  });
});

describe('sending', () => {
  it('sends the reset to the account address, with the link, outside the notifications pipeline', async () => {
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(1);
    const args = mocks.sendTemplatedEmail.mock.calls[0]![0];
    expect(args.to).toBe(KIN_EMAIL);
    // #1381: the business merge fields ride along; unset reads "your Auntie".
    expect(args.data).toEqual({
      link: LINK,
      email: KIN_EMAIL,
      displayName: 'Pat Doe',
      business: 'your Auntie',
      Business: 'Your Auntie',
    });
    expect(mocks.enqueueNotification).not.toHaveBeenCalled();
    // No notification doc is written, so the link is stored nowhere.
    expect(ctx.writes.some((w: { path: string }) => w.path.startsWith('notification'))).toBe(false);
  });

  // #1077 decision: a reset the person asked for is sent even to an address
  // the smtp2go webhook suppressed as a hard bounce. Refusing it would lock
  // them out with no way back (there is no admin surface to clear a
  // suppression yet), and the request is already rate-limited, so at worst one
  // more bounce.
  it('sends a requested reset even when the address is suppressed as a hard bounce', async () => {
    setup({
      [`message_suppressions/${encodeURIComponent(KIN_EMAIL)}`]: { channel: 'email', reason: 'hard_bounce' },
    });
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    expect(mocks.sendTemplatedEmail).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for an address that is not an account', async () => {
    await processPasswordResetRequest({ email: GHOST_EMAIL, networkKey: NET });
    expect(mocks.generatePasswordResetLink).not.toHaveBeenCalled();
    expect(mocks.sendTemplatedEmail).not.toHaveBeenCalled();
  });

  it('points a household at the portal sign-in and staff at the admin sign-in', async () => {
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    await processPasswordResetRequest({ email: 'owner@tribetails.test', networkKey: NET });
    await processPasswordResetRequest({ email: 'auntie@tribetails.test', networkKey: NET });
    expect(mocks.generatePasswordResetLink.mock.calls.map(([, s]) => s.url)).toEqual([
      'https://kinfolk.tribetails.com/signin',
      'https://auntie.tribetails.com/signin',
      'https://auntie.tribetails.com/signin',
    ]);
  });

  it("uses the operator's stored template when there is one", async () => {
    setup({
      'emailTemplates/auth.password.reset': { subject: 'Mine', body: 'Go: {{link}}', html: '<a href="{{link}}">Go</a>' },
    });
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    expect(mocks.sendTemplatedEmail.mock.calls[0]![0]).toMatchObject({
      subjectTemplate: 'Mine',
      bodyTemplate: 'Go: {{link}}',
      htmlTemplate: '<a href="{{link}}">Go</a>',
    });
  });

  it('falls back to the repo copy, link included, when none is stored', async () => {
    // #953: the seed fallback is a visual document now, sent through
    // sendPartsFor like any other. Its button ("Reset Password") becomes this
    // exact text line, and the html frame carries the same href.
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    const args = mocks.sendTemplatedEmail.mock.calls[0]![0];
    expect(args.subjectTemplate).toBe('Reset your password');
    expect(args.bodyTemplate).toContain('Reset Password: {{link}}');
    expect(args.htmlTemplate).toContain('{{link}}');
  });

  it('sends a visual stored template framed, with its generated text', async () => {
    setup({ 'emailTemplates/auth.password.reset': { subject: 'S', format: 'visual', headline: 'H', content: '<p><a href="{{link}}" class="button">Go</a></p>' } });
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    const args = mocks.sendTemplatedEmail.mock.calls[0]![0];
    expect(args.bodyTemplate).toBe('H\n\nGo: {{link}}');
    expect(args.htmlTemplate).toContain('<div class="header"><h2>H</h2></div>');
  });

  it("#957: sends a visual template in the operator's stored frame", async () => {
    setup({
      'emailTemplates/auth.password.reset': { subject: 'S', format: 'visual', headline: 'H', content: '<p>Hi</p>' },
      'business_settings/email_frame': { accentColor: '#123456', footerText: 'Stored footer line' },
    });
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    const args = mocks.sendTemplatedEmail.mock.calls[0]![0];
    expect(args.htmlTemplate).toContain('border-top: 8px solid #123456');
    expect(args.htmlTemplate).toContain('<div style="margin: 0 0 4px 0;">Stored footer line</div></div>');
  });

  it('#1381: carries the business name from settings into the merge fields', async () => {
    setup({ 'business_settings/business_settings': { businessName: 'Test Business' } });
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    const args = mocks.sendTemplatedEmail.mock.calls[0]![0];
    expect(args.data).toMatchObject({ business: 'Test Business', Business: 'Test Business' });
  });
  it('a failed send is rethrown, so the trigger reports it, and writes no audit row', async () => {
    mocks.sendTemplatedEmail.mockRejectedValueOnce(new Error('smtp2go down'));
    await expect(processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET })).rejects.toThrow('smtp2go down');
    expect(mocks.writeAuditEntry).not.toHaveBeenCalled();
  });
  it('writes an audit row for a sent reset', async () => {
    await processPasswordResetRequest({ email: KIN_EMAIL, networkKey: NET });
    expect(mocks.writeAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'AUTH_PASSWORD_RESET_REQUESTED', actorUid: 'kin1', actorRole: 'PRIMARY' }),
    );
    const payload = mocks.writeAuditEntry.mock.calls[0]![0].payload as Record<string, unknown>;
    expect(payload).not.toHaveProperty('admin');
  });
  it('#2120: a reset for the owner is stored as staff, with admin: true', async () => {
    await processPasswordResetRequest({ email: 'owner@tribetails.test', networkKey: NET });
    expect(mocks.writeAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: 'op1',
        actorRole: 'AUNTIE',
        payload: expect.objectContaining({ admin: true, staffRole: null }),
      }),
    );
  });
  it('#2120: a reset for an Auntie is stored as staff, with staffRole auntie', async () => {
    await processPasswordResetRequest({ email: 'auntie@tribetails.test', networkKey: NET });
    expect(mocks.writeAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: 'au1',
        actorRole: 'AUNTIE',
        payload: expect.objectContaining({ admin: false, staffRole: 'auntie' }),
      }),
    );
  });
});

describe('the trigger body', () => {
  it('deletes the request doc before doing anything else, even for an unknown address', async () => {
    const order: string[] = [];
    mocks.getUserByEmail.mockImplementationOnce(async () => {
      order.push('lookup');
      throw new Error('auth/user-not-found');
    });
    await handlePasswordResetRequestDoc({
      data: () => ({ email: GHOST_EMAIL, networkKey: NET }),
      ref: { delete: async () => void order.push('delete') },
    });
    expect(order).toEqual(['delete', 'lookup']);
  });

  it('ignores a malformed doc after deleting it', async () => {
    const del = vi.fn(async () => undefined);
    await handlePasswordResetRequestDoc({ data: () => ({ email: 42 }), ref: { delete: del } });
    expect(del).toHaveBeenCalled();
    expect(mocks.getUserByEmail).not.toHaveBeenCalled();
  });
});
