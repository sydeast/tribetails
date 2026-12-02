import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CallableRequest } from 'firebase-functions/v2/https';
import { buildDbMock } from './_helpers/mockDb';

/**
 * `resendQuote` — the office's answer to a decline (issue #448).
 *
 * THE TESTS THAT WOULD HAVE CAUGHT THE BUG are the last two blocks: a declined
 * quote is answerable again after a resend, and the household is told. Before
 * this callable existed a decline was a dead end — `portal/quoteDecision.ts`
 * refused every further decision on the doc with `quote_already_decided`, and
 * the only documented way forward was minting a second quote, which leaves the
 * declined one sitting on the household's screen.
 */
const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  resolveUid: vi.fn(),
  enqueue: vi.fn(),
  lastDelivered: vi.fn(),
  preview: vi.fn(),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
vi.mock('../src/lib/resolveKinfolkUid', () => ({ resolveKinfolkUid: mocks.resolveUid }));
vi.mock('../src/notifications/dispatcher', () => ({
  // #2188: a failed notice reached nobody, unless a test says so.
  deliveredBeforeFailure: () => [],
  NOTIFICATION_DEDUPE_WINDOW_MS: 5 * 60 * 1000,
  enqueueNotificationDetailed: mocks.enqueue,
  lastDeliveredAtMs: mocks.lastDelivered,
  previewHouseholdCopy: mocks.preview,
}));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<any>('firebase-admin/firestore');
  return {
    ...actual,
    FieldValue: {
      serverTimestamp: () => '__TS__',
      delete: () => '__DELETE__',
      increment: (n: number) => ({ __increment: n }),
    },
  };
});

import { resendQuoteHandler, resendQuoteRefusal } from '../src/admin/resendQuote';
import { acceptQuoteHandler } from '../src/portal/quoteDecision';
import { writeAuditEntry } from '../src/lib/writeAuditEntry';

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.preview.mockReset().mockResolvedValue({ kind: 'send', channels: ['email'] });
  mocks.resolveUid.mockReset().mockResolvedValue('kin-uid-1');
  mocks.enqueue.mockReset().mockResolvedValue({ written: ['n1'], suppressed: [] });
  (writeAuditEntry as any).mockClear();
});

/** A quote the household declined, as `denyQuote` leaves it. */
function declinedQuote(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kinfolkId: 'fam1',
    invoiceNumber: 'Q-1001',
    status: 'quote',
    invoiceStatus: 'quote',
    editScope: 'all',
    quoteDecision: 'denied',
    quoteDecidedAt: '__OLD_TS__',
    quoteDecidedByUid: 'u1',
    quoteDecidedByName: 'Sam',
    total: 240,
    amountDue: 240,
    // Far in the future, from when quotes expired (#2088 ended that); kept so
    // the fixture is a quote with an ordinary due date.
    dueDate: '2999-12-31',
    ...over,
  };
}

function ctxFor(invoice: Record<string, unknown> | null, over: Record<string, unknown> = {}) {
  // Write-through (#2156 review): a resend now reopens the quote first and puts
  // it back when the notice fails, so a test reads the doc as it ends up.
  return buildDbMock({
    writeThrough: true,
    docs: {
      'business_settings/business_settings': { timeZone: 'America/Chicago' },
      ...(invoice ? { 'invoices/q1': invoice } : {}),
      ...over,
    },
  });
}

function req(data: unknown, uid: string | null = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? ({ uid, token: { admin: true } as any } as any) : undefined,
    rawRequest: {} as any,
    instanceIdToken: undefined,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

function quoteWrite(ctx: ReturnType<typeof buildDbMock>): Record<string, unknown> | undefined {
  return ctx.writes.find((w) => w.path === 'invoices/q1')?.data;
}

/** The quote as the call left it: after a failed notice, declined again exactly as it was. */
async function expectStillDeclined(ctx: ReturnType<typeof buildDbMock>, before: Record<string, unknown>) {
  const now = ((await ctx.db.doc('invoices/q1').get()).data() ?? {}) as Record<string, unknown>;
  expect(now.quoteDecision).toBe('denied');
  expect(now.quoteResendCount).toBe(before.quoteResendCount);
  expect(now.quoteResentAt).toBe(before.quoteResentAt);
}

describe('resendQuote happy path', () => {
  it('CLEARS the household answer, so the quote is waiting on them again', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await resendQuoteHandler(req({ invoiceId: 'q1' }));

    // #1507: `appOnly: false`, a channel carried the household's copy.
    expect(res).toEqual({ ok: true, invoiceId: 'q1', status: 'quote', appOnly: false });
    const data = quoteWrite(ctx)!;
    // The four decision fields are DELETED, not overwritten with a value: an
    // answer that is not there is what every client's `quoteDecision == null`
    // gate reads as "still waiting".
    expect(data.quoteDecision).toBe('__DELETE__');
    expect(data.quoteDecidedAt).toBe('__DELETE__');
    expect(data.quoteDecidedByUid).toBe('__DELETE__');
    // #1039: the name goes with the decision it named.
    expect(data.quoteDecidedByName).toBe('__DELETE__');
    // Still a quote on both spellings, so neither side re-buckets it.
    expect(data.status).toBe('quote');
    expect(data.invoiceStatus).toBe('quote');
    // The ADR-0002 stamp rides the same write, and it says the quote is fully
    // editable again rather than carrying a stale scope from the decline.
    expect(data.editScope).toBe('all');
  });

  it('records who sent it back, when, and how many times round it has been', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);

    await resendQuoteHandler(req({ invoiceId: 'q1' }));

    const data = quoteWrite(ctx)!;
    expect(data.quoteResentByUid).toBe('admin1');
    expect(data.quoteResentAt).toBe('__TS__');
    // The decline is gone off the doc, so the count is the only thing left
    // saying this quote has been round before.
    expect(data.quoteResendCount).toBe(1);
  });

  it('TELLS THE HOUSEHOLD, on the same catalog key that issued the quote', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);

    await resendQuoteHandler(req({ invoiceId: 'q1' }));

    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'invoice.new',
        recipientUid: 'kin-uid-1',
        targetType: 'invoice',
        targetId: 'q1',
        data: expect.objectContaining({ kinfolkId: 'fam1', invoiceId: 'q1', isQuote: true, resent: true }),
        // #832: its own identity, distinct from createQuote's invoice:q1.
        dedupeKey: 'quote:q1:resend:1',
      }),
    );
  });

  it('#832: the resend ordinal follows the stored count, so the next real resend is a new identity', async () => {
    const ctx = ctxFor(declinedQuote({ quoteResendCount: 2 }));
    mocks.dbFn.mockReturnValue(ctx.db);

    await resendQuoteHandler(req({ invoiceId: 'q1' }));

    expect(mocks.enqueue).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: 'quote:q1:resend:3' }));
  });

  it('#832: when an earlier attempt already reached the household, reopens the quote and answers ok', async () => {
    // A household `duplicate` is this same resend delivered by an attempt whose
    // reopening transaction never landed. They have the quote, so finish.
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockResolvedValue({
      written: [],
      suppressed: [{ recipientUid: 'kin-uid-1', reason: 'duplicate', existingId: 'n0', lastAtMs: 1 }],
    });

    // #1507: the earlier attempt did the delivering; this one answers for it as
    // sent through a channel rather than guessing app-only.
    await expect(resendQuoteHandler(req({ invoiceId: 'q1' }))).resolves.toMatchObject({ ok: true, appOnly: false });

    const data = quoteWrite(ctx)!;
    expect(data).toBeDefined();
    expect(data.quoteDecision).toBe('__DELETE__');
    expect(data.quoteResendCount).toBe(1);
  });

  it('#1507: when the household has every channel off, the answer says the quote reached them in the app only', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    // Both copies written; only the household's had no channel behind it.
    mocks.enqueue.mockResolvedValue({ written: ['kin-copy', 'admin-copy'], suppressed: [], appOnly: ['kin-uid-1'] });

    const res = await resendQuoteHandler(req({ invoiceId: 'q1' }));

    expect(res).toEqual({ ok: true, invoiceId: 'q1', status: 'quote', appOnly: true });
    // Still a resend: the quote reopens exactly as it would with an email.
    expect(quoteWrite(ctx)!.quoteDecision).toBe('__DELETE__');
  });

  it('#1507: the office copy being app-only does not make the household answer app-only', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockResolvedValue({ written: ['kin-copy', 'admin-copy'], suppressed: [], appOnly: ['admin-uid'] });

    const res = await resendQuoteHandler(req({ invoiceId: 'q1' }));

    expect(res).toMatchObject({ ok: true, appOnly: false });
  });

  it('#832: a household with no portal account is unreachable, refused before anything is sent', async () => {
    // The office copy alone would otherwise count as "written" and reopen the
    // quote with no household told.
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.resolveUid.mockResolvedValue(null);

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.code).toBe('failed-precondition');
    expect(err.details).toMatchObject({ code: 'quote_resend_unreachable' });
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(quoteWrite(ctx)).toBeUndefined();
  });

  it('#832: still unreachable when the dispatcher wrote nothing and did not name the household', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockResolvedValue({ written: [], suppressed: [] });

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.details).toMatchObject({ code: 'quote_resend_unreachable' });
    await expectStillDeclined(ctx, declinedQuote());
  });

  it('#832: FAILS LOUD when the household copy was suppressed by prefs, even though the office copy went', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockResolvedValue({
      written: ['admin-copy'],
      suppressed: [{ recipientUid: 'kin-uid-1', reason: 'prefs' }],
    });

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.code).toBe('failed-precondition');
    expect(err.details).toMatchObject({ code: 'quote_resend_suppressed' });
    await expectStillDeclined(ctx, declinedQuote());
  });

  it('#2203: with household notices switched off, refuses before the reopen and writes nothing', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.preview.mockResolvedValue({ kind: 'gate' });

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.code).toBe('failed-precondition');
    expect(err.details).toMatchObject({ code: 'quote_resend_gated' });
    expect(err.message).toContain('Household notifications are switched off');
    expect(mocks.preview).toHaveBeenCalledWith('invoice.new', 'kin-uid-1');
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(ctx.writes).toHaveLength(0);
  });

  it('#2203: when the household settings block quote messages, refuses before the reopen and writes nothing', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.preview.mockResolvedValue({ kind: 'prefs' });

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.details).toMatchObject({ code: 'quote_resend_suppressed' });
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(ctx.writes).toHaveLength(0);
  });

  it('#2203: with notices on, a notice that throws after the reopen still puts the quote back', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockRejectedValueOnce(new Error('dispatcher down'));

    await expect(resendQuoteHandler(req({ invoiceId: 'q1' }))).rejects.toThrow('dispatcher down');
    await expectStillDeclined(ctx, declinedQuote());
  });

  it('writes a BILLING_QUOTE_RESENT audit entry, the only lasting record of the decline', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);

    await resendQuoteHandler(req({ invoiceId: 'q1' }));

    expect(writeAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'BILLING_QUOTE_RESENT',
        actorUid: 'admin1',
        familyId: 'fam1',
        payload: expect.objectContaining({ invoiceId: 'q1', invoiceNumber: 'Q-1001' }),
      }),
    );
  });
});

describe('resendQuote refusals', () => {
  it('REFUSES a quote the household accepted, and says why in the operator words', async () => {
    const ctx = ctxFor(
      declinedQuote({ status: 'open', invoiceStatus: 'open', quoteDecision: 'accepted', editScope: 'none' }),
    );
    mocks.dbFn.mockReturnValue(ctx.db);

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.code).toBe('failed-precondition');
    expect(err.details).toMatchObject({ code: 'quote_accepted_locked' });
    expect(err.message).toContain('accepted this quote');
    expect(quoteWrite(ctx)).toBeUndefined();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('#2220: refuses a quote still waiting for an answer, and names no reminder a quote cannot get', async () => {
    const ctx = ctxFor(declinedQuote({ quoteDecision: undefined, quoteDecidedAt: undefined }));
    mocks.dbFn.mockReturnValue(ctx.db);

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.details).toMatchObject({ code: 'quote_not_declined' });
    expect(err.message).toBe("This quote is still waiting for the household's answer, so there is nothing to send again yet.");
    expect(err.message).not.toMatch(/reminder/i);
    expect(quoteWrite(ctx)).toBeUndefined();
  });

  it('#832: a client retry of a resend that completed a minute ago answers ok, and sends and writes nothing', async () => {
    // Already reopened by the resend it is retrying: no decision, count 1.
    const ctx = ctxFor(declinedQuote({ quoteDecision: undefined, quoteDecidedAt: undefined, quoteResendCount: 1 }));
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.lastDelivered.mockResolvedValue(Date.now() - 60_000);

    const res = await resendQuoteHandler(req({ invoiceId: 'q1' }));

    expect(res).toMatchObject({ ok: true, invoiceId: 'q1' });
    // #1507: nothing was sent by this call, so it has no delivery to describe.
    expect(res).not.toHaveProperty('appOnly');
    expect(mocks.lastDelivered).toHaveBeenCalledWith('invoice.new', 'quote:q1:resend:1', 'kin-uid-1');
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(quoteWrite(ctx)).toBeUndefined();
  });

  it('#832: a quote whose last resend reached the household longer ago than the window gets the ordinary refusal', async () => {
    const ctx = ctxFor(declinedQuote({ quoteDecision: undefined, quoteDecidedAt: undefined, quoteResendCount: 1 }));
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.lastDelivered.mockResolvedValue(Date.now() - 6 * 60_000);

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.details).toMatchObject({ code: 'quote_not_declined' });
  });

  it('refuses an ordinary invoice', async () => {
    const ctx = ctxFor({ kinfolkId: 'fam1', status: 'open', total: 40, amountDue: 40 });
    mocks.dbFn.mockReturnValue(ctx.db);

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.details).toMatchObject({ code: 'quote_not_a_quote' });
  });

  it('#2088 sends a declined quote back out whatever its due date: a quote does not expire', async () => {
    const ctx = ctxFor(declinedQuote({ dueDate: '2020-01-01' }));
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await resendQuoteHandler(req({ invoiceId: 'q1' }));

    expect(res).toMatchObject({ ok: true, status: 'quote' });
  });

  it('#2195 refuses an archived quote, which is read-only until it is restored, and writes nothing', async () => {
    const ctx = ctxFor(declinedQuote({ archivedAt: '__TS__' }));
    mocks.dbFn.mockReturnValue(ctx.db);

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err).toMatchObject({ code: 'failed-precondition', details: { code: 'invoice_archived' } });
    expect(quoteWrite(ctx)).toBeUndefined();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('refuses a quote with no household to send it to', async () => {
    const ctx = ctxFor(declinedQuote({ kinfolkId: undefined }));
    mocks.dbFn.mockReturnValue(ctx.db);

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);

    expect(err.code).toBe('failed-precondition');
    expect(err.message).toContain('household');
  });

  it('answers not-found for a quote that is not there', async () => {
    const ctx = ctxFor(null);
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(resendQuoteHandler(req({ invoiceId: 'q1' }))).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('requires a signed-in caller', async () => {
    await expect(resendQuoteHandler(req({ invoiceId: 'q1' }, null))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });

  it('LEAVES THE QUOTE DECLINED when the notification could not be sent', async () => {
    // Fail loud. The reopen commits first (#2156 review) and a failed notice
    // puts the quote back, so the error still means "not sent" and the retry
    // finds a declined quote to resend rather than refusing as "not declined".
    const before = declinedQuote({ quoteResendCount: 2, quoteResentAt: '__OLD_RESENT__' });
    const ctx = ctxFor(before);
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockRejectedValue(new Error('dispatcher down'));

    await expect(resendQuoteHandler(req({ invoiceId: 'q1' }))).rejects.toThrow('dispatcher down');
    await expectStillDeclined(ctx, before);
  });

  it('a first resend whose notice failed carries no resend stamp afterwards', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockRejectedValue(new Error('dispatcher down'));

    await expect(resendQuoteHandler(req({ invoiceId: 'q1' }))).rejects.toThrow('dispatcher down');
    const now = ((await ctx.db.doc('invoices/q1').get()).data() ?? {}) as Record<string, unknown>;
    expect(now.quoteDecision).toBe('denied');
    expect('quoteResentAt' in now).toBe(false);
    expect('quoteResendCount' in now).toBe(false);
  });

  it('says the quote went out unannounced when the household answered before it could be put back', async () => {
    const ctx = ctxFor(declinedQuote());
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.enqueue.mockImplementation(async () => {
      // Something lands on the reopened quote while the notice is failing.
      await ctx.db.doc('invoices/q1').set({ quoteDecision: 'accepted', status: 'open' }, { merge: true });
      throw new Error('dispatcher down');
    });

    const err = await resendQuoteHandler(req({ invoiceId: 'q1' })).catch((e) => e);
    expect(err.code).toBe('internal');
    expect(err.details).toMatchObject({ code: 'quote_resent_not_announced' });
    expect(err.message).toBe('The quote was sent back out and the household can see it in MyTribe, but they could not be told about it. Let them know it is there.');
  });
});

describe('resendQuoteRefusal (pure)', () => {
  it('#2088 has no date check: a declined quote past its due date passes', () => {
    expect(resendQuoteRefusal({ status: 'quote', quoteDecision: 'denied', dueDate: '2020-01-01' })).toBeNull();
  });

  it('#2195 refuses an archived quote before anything else', () => {
    expect(resendQuoteRefusal({ status: 'quote', quoteDecision: 'denied', archivedAt: '__TS__' })!.code).toBe(
      'invoice_archived',
    );
  });

  it('names the acceptance before the status, because an accepted quote is not a quote any more', () => {
    // status 'open' would otherwise answer "this is an invoice, not a quote",
    // which is true and tells the operator nothing about why.
    const doc = { status: 'open', quoteDecision: 'accepted' };
    expect(resendQuoteRefusal(doc)!.code).toBe('quote_accepted_locked');
  });
});

describe('a resent quote is answerable again (issue #448, end to end)', () => {
  /** Applies a merge write the way Firestore would, deletes and all. */
  function applyMerge(
    base: Record<string, unknown>,
    write: Record<string, unknown>,
  ): Record<string, unknown> {
    const out = { ...base };
    for (const [k, v] of Object.entries(write)) {
      if (v === '__DELETE__') delete out[k];
      else out[k] = v;
    }
    return out;
  }

  it('lets the household accept the revision, where the decline used to be final', async () => {
    const before = declinedQuote();
    const ctx = ctxFor(before);
    mocks.dbFn.mockReturnValue(ctx.db);
    await resendQuoteHandler(req({ invoiceId: 'q1' }));
    const after = applyMerge(before, quoteWrite(ctx)!);

    // The doc as the resend leaves it, handed to the household's own callable.
    const portal = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['fam1'] },
        'families/fam1/members/u1': { role: 'PRIMARY', status: 'ACTIVE', permissions: {} },
        'business_settings/business_settings': { timeZone: 'America/Chicago' },
        'invoices/q1': after,
      },
    });
    mocks.dbFn.mockReturnValue(portal.db);

    const res = await acceptQuoteHandler({
      data: { invoiceId: 'q1' },
      auth: { uid: 'u1', token: {} as any } as any,
      rawRequest: {} as any,
    } as unknown as CallableRequest<unknown>);

    // Accepted, not `quote_already_decided`: the resend really did put the
    // quote back into a state the household can answer.
    expect(res).toEqual({ ok: true, invoiceId: 'q1', status: 'open' });
    const accepted = portal.writes.find((w) => w.path === 'invoices/q1')!.data;
    expect(accepted.quoteDecision).toBe('accepted');
    // And the acceptance locks it, which is the other half of issue #448.
    expect(accepted.editScope).toBe('none');
  });
});
