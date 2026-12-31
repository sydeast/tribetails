import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { buildDbMock } from './_helpers/mockDb';

/**
 * #1885: the "Verify your email address" row of Manage assignments says "sends a
 * template not in the bank ... The repo has a copy. Load it from Template
 * Import." That is the only step left, so this pins the whole path it names:
 *
 *  1. the repo has the copy,
 *  2. Template Import on a bank without it creates `emailTemplates/invite.verify-email`
 *     without any `overwriteIds`,
 *  3. the document it writes is what `acceptInvite` then sends, and renders with
 *     the sender's own fields,
 *  4. until then the send fails loudly (it never falls back to the repo copy).
 */
const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), sendFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/email', async (orig) => ({
  ...(await orig<typeof import('../src/lib/email')>()),
  sendTemplatedEmail: mocks.sendFn,
}));

import { importSeedTemplatesHandler } from '../src/admin/importSeedTemplates';
import { SEED_CORPUS } from '../src/notifications/seedCorpus.generated';
import { sendFromTemplate } from '../src/lib/sendFromTemplate';

const KEY = 'invite.verify-email';
const PATH = `emailTemplates/${KEY}`;

function req(data: unknown): CallableRequest<unknown> {
  return {
    data,
    auth: { uid: 'admin1', token: { admin: true } as never },
    rawRequest: {} as never,
    instanceIdToken: undefined,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

/** A db whose only document is `docs`: enough for the send's template, frame and suppression reads. */
function dbWith(docs: Record<string, Record<string, unknown>>) {
  return {
    doc: (p: string) => ({
      get: async () => (p in docs ? { exists: true, data: () => docs[p] } : { exists: false, data: () => undefined }),
    }),
    collection: () => ({ get: async () => ({ empty: true, docs: [] }), doc: () => ({ get: async () => ({ exists: false }) }) }),
  };
}

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.sendFn.mockReset().mockResolvedValue('sent-1');
});

describe('#1885 the verify-email template, from the repo to the send', () => {
  it('the repo carries the copy (catalogKeys.test.ts pins what Manage assignments says about it)', () => {
    const seed = SEED_CORPUS.find((e) => e.key === KEY);
    expect(seed).toBeDefined();
    expect(seed!.emailContent).toContain('{{verifyUrl}}');
  });

  it('an import with no overwriteIds creates the email, text and push documents', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await importSeedTemplatesHandler(req({ dryRun: false, onlyIds: [KEY] }));

    expect(res.rows[0]!.channels.map((c) => [c.channel, c.outcome])).toEqual([
      ['email', 'create'],
      ['sms', 'create'],
      ['push', 'create'],
    ]);
    expect(res.needsOverwriteChoice).toEqual([]);
    const email = ctx.writes.find((w) => w.path === PATH);
    expect(email).toBeDefined();
    expect(email!.data).toMatchObject({ format: 'visual' });
    expect(String(email!.data.subject)).not.toBe('');
  });

  it('SAD: a bank that already holds an edited copy is not overwritten without the id', async () => {
    const ctx = buildDbMock({ docs: { [PATH]: { subject: 'Operator subject', body: 'Theirs', html: null } } });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await importSeedTemplatesHandler(req({ dryRun: false, onlyIds: [KEY] }));

    expect(res.needsOverwriteChoice).toEqual([KEY]);
    expect(ctx.writes.map((w) => w.path)).not.toContain(PATH);
  });

  it('the imported document is what the send uses, with the sender\'s own fields filled in', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await importSeedTemplatesHandler(req({ dryRun: false, onlyIds: [KEY] }));
    const stored = ctx.writes.find((w) => w.path === PATH)!.data;

    mocks.dbFn.mockReturnValue(dbWith({ [PATH]: stored }));
    await sendFromTemplate(
      KEY,
      'catch@hanasamku.com',
      { invitedEmail: 'catch@hanasamku.com', verifyUrl: 'https://kinfolk.tribetails.com/account/action?oobCode=abc', claimUrl: 'https://kinfolk.tribetails.com/claim/i1' },
      undefined,
      { personRequested: true },
    );

    expect(mocks.sendFn).toHaveBeenCalledTimes(1);
    const sent = mocks.sendFn.mock.calls[0]![0] as { to: string; templateKey: string; subjectTemplate: string };
    expect(sent.to).toBe('catch@hanasamku.com');
    expect(sent.templateKey).toBe(KEY);
    expect(sent.subjectTemplate).toBe(String(stored.subject));
  });

  it('NEGATIVE: with no document the send throws and nothing goes out', async () => {
    mocks.dbFn.mockReturnValue(dbWith({}));
    await expect(
      sendFromTemplate(KEY, 'catch@hanasamku.com', { verifyUrl: 'https://x.test' }, undefined, { personRequested: true }),
    ).rejects.toThrow(/email template missing/);
    expect(mocks.sendFn).not.toHaveBeenCalled();
  });
});
