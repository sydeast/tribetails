import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<any>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => '__TS__' } };
});

import { markInvoicePaidHandler, refusedLifecycle } from '../src/admin/markInvoicePaid';
import { writeAuditEntry } from '../src/lib/writeAuditEntry';

beforeEach(() => {
  mocks.dbFn.mockReset();
  (writeAuditEntry as any).mockClear();
});

function req(data: unknown, uid: string | null = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? ({ uid, token: { admin: true } as any } as any) : undefined,
    rawRequest: {} as any, instanceIdToken: undefined, acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

/**
 * @param payments the `invoices/inv1/payments` SUBCOLLECTION. The callable
 *   derives the invoice's whole state from the sum of these, so almost every
 *   test below is really a statement about this argument.
 */
function seed(
  invoice: Record<string, unknown> | null = {
    kinfolkId: 'fam1', invoiceNumber: 'INV-9', status: 'open', amountDue: 40, total: 40,
  },
  payments: Array<{ id: string; data: Record<string, unknown> }> = [],
) {
  return buildDbMock({
    docs: { 'invoices/inv1': invoice },
    queryDocs: { 'invoices/inv1/payments': payments },
  });
}

function invoiceWriteOf(ctx: ReturnType<typeof seed>) {
  return ctx.writes.find((w) => w.path === 'invoices/inv1');
}

function paymentWriteOf(ctx: ReturnType<typeof seed>) {
  return ctx.writes.find((w) => w.path.startsWith('invoices/inv1/payments/'));
}

describe('markInvoicePaid happy path', () => {
  it('flips the invoice to paid + zeroes amountDue and returns a paymentId', async () => {
    const ctx = seed();
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1' }));
    expect(res.ok).toBe(true);
    expect(res.invoiceId).toBe('inv1');
    expect(res.paymentId).toBeTruthy();
    expect(res.state).toBe('settled');
    const w = invoiceWriteOf(ctx);
    expect(w?.data.status).toBe('paid');
    expect(w?.data.amountDue).toBe(0);
    expect(w?.data.paidBy).toBe('admin1');
  });

  it('writes a payments subcollection entry with method/reference/paidAt/recordedBy', async () => {
    const ctx = seed();
    mocks.dbFn.mockReturnValue(ctx.db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', method: 'check', reference: 'CK-100', amount: 40 }));
    const p = paymentWriteOf(ctx);
    expect(p).toBeTruthy();
    expect(p!.data.amount).toBe(40);
    expect(p!.data.amountCents).toBe(4000);
    expect(p!.data.method).toBe('check');
    expect(p!.data.reference).toBe('CK-100');
    expect(p!.data.recordedBy).toBe('admin1');
    expect(p!.data.paidAt).toBeTypeOf('string');
  });

  it('defaults the payment amount to what the recorded payments leave outstanding', async () => {
    // NOT to the `amountDue` scalar. On an invoice the old write already zeroed,
    // that scalar reads 0 while a real balance is owed, so defaulting to it
    // would record a $0 payment and change nothing at all.
    const ctx = seed(
      { kinfolkId: 'fam1', invoiceNumber: 'INV-9', status: 'open', amountDue: 0, total: 40 },
      [{ id: 'p1', data: { amount: 15 } }],
    );
    mocks.dbFn.mockReturnValue(ctx.db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1' }));
    expect(paymentWriteOf(ctx)!.data.amount).toBe(25);
  });

  it('writes a BILLING_INVOICE_PAID audit entry', async () => {
    const ctx = seed();
    mocks.dbFn.mockReturnValue(ctx.db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', method: 'cash' }));
    expect(writeAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'BILLING_INVOICE_PAID', targetUid: 'inv1', familyId: 'fam1' }),
    );
  });
});

describe('markInvoicePaid validation + sad paths', () => {
  it('rejects blank invoiceId (invalid-argument)', async () => {
    const ctx = seed();
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: '' }))).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('rejects missing invoice (not-found)', async () => {
    const ctx = buildDbMock({ docs: {} });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'nope' }))).rejects.toMatchObject({ code: 'not-found' });
  });

  it('rejects an invoice marked paid with no recorded payments to reconcile against', async () => {
    // The Stripe path (`stripeWebhook.ts`) records into the ROOT `payments`
    // collection, so a genuinely card-paid invoice has an EMPTY subcollection.
    // With no evidence of a partial, the label is the only evidence there is and
    // it is believed, or an operator would be invited to double-collect.
    const ctx = seed({ kinfolkId: 'fam1', status: 'paid', amountDue: 0, total: 40 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it('rejects an invoice whose recorded payments already cover it', async () => {
    const ctx = seed(
      { kinfolkId: 'fam1', status: 'paid', amountDue: 0, total: 40 },
      [{ id: 'p1', data: { amount: 40 } }],
    );
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it('refuses a payment against a cancelled invoice', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'cancelled', amountDue: 40, total: 40 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it('#2358: refuses a cancelled invoice in plain words, and one cancelled only in the legacy field', async () => {
    for (const doc of [
      { kinfolkId: 'fam1', status: 'cancelled', amountDue: 40, total: 40 },
      { kinfolkId: 'fam1', invoiceStatus: 'cancelled', amountDue: 40, total: 40 },
    ]) {
      const ctx = seed(doc);
      mocks.dbFn.mockReturnValue(ctx.db);
      const err = await markInvoicePaidHandler(req({ invoiceId: 'inv1' })).catch((e) => e);
      expect(err, JSON.stringify(doc)).toMatchObject({ code: 'failed-precondition' });
      expect(err.message).toBe('This invoice is cancelled, so a payment cannot be recorded against it.');
    }
  });
  it('#2358: refusedLifecycle reads the legacy status only when no status is stored', () => {
    expect(refusedLifecycle({ invoiceStatus: 'cancelled' })).toBe(
      'This invoice is cancelled, so a payment cannot be recorded against it.',
    );
    expect(refusedLifecycle({ status: 'open', invoiceStatus: 'cancelled' })).toBeNull();
    expect(refusedLifecycle({ status: 'open' })).toBeNull();
  });
  it('refuses a payment against a credit, whose money points the other way', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'credit', amountDue: -25, total: -25 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it('rejects a draft invoice (failed-precondition)', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'draft', total: 40 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('rejects a quote invoice (failed-precondition)', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'QUOTE', total: 40 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('#2517: rejects a draft or a quote marked only in the older invoiceStatus field, and writes nothing', async () => {
    for (const invoiceStatus of ['draft', 'quote', ' Quote ']) {
      const ctx = seed({ kinfolkId: 'fam1', invoiceStatus, amountDue: 40, total: 40 });
      mocks.dbFn.mockReturnValue(ctx.db);
      const err = await markInvoicePaidHandler(req({ invoiceId: 'inv1' })).catch((e) => e);
      expect(err, invoiceStatus).toMatchObject({
        code: 'failed-precondition',
        message: 'Invoice is a draft or quote; send it first before recording a payment.',
      });
      expect(ctx.writes, invoiceStatus).toHaveLength(0);
    }
  });

  it('#2517: a stored status wins over the older field when the two disagree', async () => {
    const sent = seed({ kinfolkId: 'fam1', status: 'open', invoiceStatus: 'draft', amountDue: 40, total: 40 });
    mocks.dbFn.mockReturnValue(sent.db);
    expect((await markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).ok).toBe(true);
    expect(invoiceWriteOf(sent)?.data.status).toBe('paid');

    const draft = seed({ kinfolkId: 'fam1', status: 'draft', invoiceStatus: 'open', amountDue: 40, total: 40 });
    mocks.dbFn.mockReturnValue(draft.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(draft.writes).toHaveLength(0);
  });

  it('#2517: an invoice sent in the older field alone still takes the payment', async () => {
    const ctx = seed({ kinfolkId: 'fam1', invoiceStatus: 'open', amountDue: 40, total: 40 });
    mocks.dbFn.mockReturnValue(ctx.db);
    expect((await markInvoicePaidHandler(req({ invoiceId: 'inv1' }))).ok).toBe(true);
    expect(invoiceWriteOf(ctx)?.data.status).toBe('paid');
  });

  it('rejects unauthenticated caller', async () => {
    mocks.dbFn.mockReturnValue(seed().db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1' }, null))).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});
/**
 * THE DEFECT THIS FILE'S SUBCOLLECTION ARGUMENT EXISTS FOR.
 *
 * Before 2026-07-25 the callable wrote `status: 'paid', amountDue: 0` with no
 * reference to how much was collected, so $20 against a $40 invoice read PAID
 * with $0 due, dropped out of Outstanding, and could never receive the balance
 * because the next call was refused as already-paid.
 */
describe('markInvoicePaid: partial payments', () => {
  const FORTY = { kinfolkId: 'fam1', invoiceNumber: 'INV-9', status: 'open', amountDue: 40, total: 40 };
  it('leaves a part-paid invoice OPEN with the real remaining balance', async () => {
    const ctx = seed(FORTY);
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    expect(res.state).toBe('partial');
    expect(res.paidCents).toBe(2000);
    expect(res.amountDueCents).toBe(2000);
    expect(res.overpaidCents).toBe(0);
    const w = invoiceWriteOf(ctx)!;
    expect(w.data.status).toBe('open');
    expect(w.data.amountDue).toBe(20);
    expect(w.data.amountDueCents).toBe(2000);
    expect(w.data.paidCents).toBe(2000);
    expect(w.data.totalCents).toBe(4000);
    expect(w.data.paymentStatus).toBe('PARTIAL');
  });
  it('does NOT stamp paidAt/paidBy on a partial, because the invoice is not paid', async () => {
    const ctx = seed(FORTY);
    mocks.dbFn.mockReturnValue(ctx.db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    const w = invoiceWriteOf(ctx)!;
    expect(w.data).not.toHaveProperty('paidAt');
    expect(w.data).not.toHaveProperty('paidBy');
    // The payment itself is still stamped, under a name that claims only what happened.
    expect(w.data.lastPaymentBy).toBe('admin1');
  });
  it('ACCEPTS THE SECOND PAYMENT and settles the invoice with it', async () => {
    // The refusal this replaces is what made the balance unrecoverable.
    const ctx = seed(
      { ...FORTY, status: 'open', amountDue: 20 },
      [{ id: 'p1', data: { amount: 20, amountCents: 2000 } }],
    );
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    expect(res.state).toBe('settled');
    expect(res.paidCents).toBe(4000);
    expect(res.amountDueCents).toBe(0);
    const w = invoiceWriteOf(ctx)!;
    expect(w.data.status).toBe('paid');
    expect(w.data.amountDue).toBe(0);
    expect(w.data.paidBy).toBe('admin1');
  });
  it('collects the balance on an invoice ALREADY CORRUPTED by the old write', async () => {
    // status 'paid', amountDue 0, but only half the money on record. This is the
    // exact shape in production, and the callable must not refuse it.
    const ctx = seed(
      { kinfolkId: 'fam1', status: 'paid', paymentStatus: 'PAID', amountDue: 0, total: 40 },
      [{ id: 'p1', data: { amount: 20 } }],
    );
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    expect(res.state).toBe('settled');
    expect(res.amountDueCents).toBe(0);
    expect(invoiceWriteOf(ctx)!.data.amountDue).toBe(0);
  });
  it('settles in one payment when the amount matches the total exactly', async () => {
    const ctx = seed(FORTY);
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 40 }));
    expect(res.state).toBe('settled');
    expect(res.amountDueCents).toBe(0);
    expect(invoiceWriteOf(ctx)!.data.status).toBe('paid');
  });
  it('sums three partials rather than reading only the newest', async () => {
    const ctx = seed(
      { ...FORTY, amountDue: 25 },
      [
        { id: 'p1', data: { amount: 10 } },
        { id: 'p2', data: { amount: 5, amountCents: 500 } },
      ],
    );
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 5 }));
    expect(res.paidCents).toBe(2000);
    expect(res.amountDueCents).toBe(2000);
    expect(res.state).toBe('partial');
  });
  it('handles a fractional-dollar partial without float drift', async () => {
    const ctx = seed({ ...FORTY, total: 30.3 }, [{ id: 'p1', data: { amount: 10.1 } }]);
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 10.1 }));
    expect(res.paidCents).toBe(2020);
    expect(res.amountDueCents).toBe(1010);
    expect(invoiceWriteOf(ctx)!.data.amountDue).toBe(10.1);
  });
});
describe('markInvoicePaid: overpayment (#1566)', () => {
  // Operator ruling, 2026-09-27: an overpayment is all tip, and the fee comes
  // out of the tip. This callable has no tip, so an amount above what is still
  // owed is refused before anything is written; the clients put the excess in
  // the tip on the ledger row. Before #1566 it was accepted and the invoice
  // went `overpaid` with the excess on the bill.
  it('refuses an amount above the balance, and writes nothing', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'open', amountDue: 78.5, total: 78.5 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 100 }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message:
        '$100.00 is more than the $78.50 still owed on this invoice. Apply $78.50 and record the rest of the payment as tip.',
      details: { code: 'invoice_amount_exceeds_balance' },
    });
    expect(ctx.writes).toHaveLength(0);
    expect(writeAuditEntry).not.toHaveBeenCalled();
  });
  it('refuses one cent over', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'open', amountDue: 39.5, total: 39.5 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 39.51 }))).rejects.toMatchObject({
      details: { code: 'invoice_amount_exceeds_balance' },
    });
    expect(ctx.writes).toHaveLength(0);
  });
  it('measures the balance from the recorded payments, not the amountDue scalar', async () => {
    // The scalar reads 40 on this part-paid invoice; the payments leave $25.
    const ctx = seed(
      { kinfolkId: 'fam1', status: 'open', amountDue: 40, total: 40 },
      [{ id: 'p1', data: { amount: 15, amountCents: 1500 } }],
    );
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 30 }))).rejects.toMatchObject({
      details: { code: 'invoice_amount_exceeds_balance' },
    });
    expect(ctx.writes).toHaveLength(0);
  });
  it('exactly the balance still settles the invoice', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'open', amountDue: 78.5, total: 78.5 });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 78.5 }));
    expect(res.state).toBe('settled');
    expect(res.amountDueCents).toBe(0);
    expect(res.overpaidCents).toBe(0);
    expect(invoiceWriteOf(ctx)!.data.status).toBe('paid');
  });
  it('a partial under the balance is still accepted and leaves the invoice open', async () => {
    const ctx = seed({ kinfolkId: 'fam1', status: 'open', amountDue: 78.5, total: 78.5 });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 50 }));
    expect(res.state).toBe('partial');
    expect(res.amountDueCents).toBe(2850);
  });
});
describe('markInvoicePaid audit trail', () => {
  it('says "partial" rather than "paid" when the invoice is not paid', async () => {
    const ctx = seed({ kinfolkId: 'fam1', invoiceNumber: 'INV-9', status: 'open', amountDue: 40, total: 40 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    const entry = (writeAuditEntry as any).mock.calls[0][0];
    expect(entry.description).toContain('Partial payment');
    // #2076: a part payment is its own kind of line, never "invoice paid".
    expect(entry.event).toBe('BILLING_PAYMENT_PARTIAL');
    expect(entry.payload.state).toBe('partial');
    expect(entry.payload.amountDueCents).toBe(2000);
  });
});
describe('markInvoicePaid state stamp (ADR-0002)', () => {
  it('a PARTIAL payment stamps open/all in the same batch: outstanding and fully editable', async () => {
    const ctx = seed();
    mocks.dbFn.mockReturnValue(ctx.db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    const w = invoiceWriteOf(ctx)!;
    expect(w.data.status).toBe('open');
    expect(w.data.editScope).toBe('all');
  });
  it('a SETTLING payment stamps paid/none', async () => {
    const ctx = seed();
    mocks.dbFn.mockReturnValue(ctx.db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 40 }));
    const w = invoiceWriteOf(ctx)!;
    expect(w.data.status).toBe('paid');
    expect(w.data.editScope).toBe('none');
  });
  it('an over-balance amount is refused before any stamp is written (#1566)', async () => {
    // Before #1566 this payment landed and stamped paid/none off the clamped
    // balance. The overpaid state is still reachable (a total edited down after
    // payment) and still clamps at zero; settleInvoice's own tests cover that.
    const ctx = seed({ kinfolkId: 'fam1', status: 'open', amountDue: 39.5, total: 39.5 });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 40 }))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(invoiceWriteOf(ctx)).toBeUndefined();
  });
  it('settling the SECOND HALF of a part-paid invoice stamps paid/none from the summed evidence', async () => {
    const ctx = seed(
      { kinfolkId: 'fam1', invoiceNumber: 'INV-9', status: 'open', amountDue: 20, total: 40 },
      [{ id: 'p1', data: { amount: 20, amountCents: 2000 } }],
    );
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1' }));
    expect(res.state).toBe('settled');
    const w = invoiceWriteOf(ctx)!;
    expect(w.data.status).toBe('paid');
    expect(w.data.editScope).toBe('none');
  });
});

/**
 * ISSUE #448: locking an accepted quote must not stop it being PAID.
 *
 * The lock is on editing what was agreed. The bill the household agreed to is
 * exactly the bill they are about to settle, and a quote that could be accepted
 * and then never collected would be a worse defect than the one #448 reports.
 */
describe('markInvoicePaid on a quote the household accepted', () => {
  it('collects it, and leaves the doc locked afterwards', async () => {
    const ctx = seed({
      kinfolkId: 'fam1',
      invoiceNumber: 'Q-1001',
      // What acceptQuote leaves: an open bill carrying the household answer.
      status: 'open',
      invoiceStatus: 'open',
      editScope: 'none',
      quoteDecision: 'accepted',
      amountDue: 240,
      total: 240,
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await markInvoicePaidHandler(req({ invoiceId: 'inv1' }));
    expect(res.ok).toBe(true);
    expect(res.state).toBe('settled');
    const w = invoiceWriteOf(ctx)!;
    expect(w.data.status).toBe('paid');
    expect(w.data.amountDue).toBe(0);
    // Still locked, now by the payment as well as by the agreement.
    expect(w.data.editScope).toBe('none');
  });
});

/** #2453: the Activity Log line and the refusal name the invoice by its number or in words, never by its id. */
describe('#2453 markInvoicePaid: no stored id in a sentence', () => {
  const BARE = { kinfolkId: 'fam1', status: 'open', amountDue: 40, total: 40 };

  it('a partial payment on a numbered invoice, and on one with no number', async () => {
    mocks.dbFn.mockReturnValue(seed().db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    expect((writeAuditEntry as any).mock.calls[0][0].description).toBe(
      'Partial payment recorded against invoice INV-9; a balance is still owed',
    );
    (writeAuditEntry as any).mockClear();
    mocks.dbFn.mockReturnValue(seed(BARE).db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 20 }));
    const entry = (writeAuditEntry as any).mock.calls[0][0];
    expect(entry.description).toBe(
      'Partial payment recorded against an invoice with no number; a balance is still owed',
    );
    expect(entry.description).not.toContain('inv1');
    expect(entry.payload.invoiceId).toBe('inv1');
  });

  it('a payment that settles a numbered invoice, and one with no number', async () => {
    mocks.dbFn.mockReturnValue(seed().db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 40 }));
    expect((writeAuditEntry as any).mock.calls[0][0].description).toBe(
      'Invoice INV-9 settled by a manually-recorded payment',
    );
    (writeAuditEntry as any).mockClear();
    mocks.dbFn.mockReturnValue(seed(BARE).db);
    await markInvoicePaidHandler(req({ invoiceId: 'inv1', amount: 40 }));
    const entry = (writeAuditEntry as any).mock.calls[0][0];
    expect(entry.description).toBe('Invoice with no number settled by a manually-recorded payment');
    expect(entry.description).not.toContain('inv1');
  });

  it('an invoice that is not there', async () => {
    mocks.dbFn.mockReturnValue(seed(null).db);
    await expect(markInvoicePaidHandler(req({ invoiceId: 'inv_1731000000000_ab12cd', amount: 20 }))).rejects.toMatchObject({
      code: 'not-found',
      message: 'Invoice not found.',
    });
  });
});
