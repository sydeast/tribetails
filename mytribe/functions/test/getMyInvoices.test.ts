import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
beforeEach(() => mocks.dbFn.mockReset());

describe('getMyInvoicesHandler', () => {
  it('rejects unauth', async () => {
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    await expect(getMyInvoicesHandler({ data: {}, auth: undefined } as any)).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('splits open / paid / credit by explicit invoiceStatus', async () => {
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'families/3': { accountBalanceCents: 500 },
      },
      queryDocs: {
        'invoices': [
          { id: 'inv-open', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 50, total: 100, dueDate: '2026-09-01' } },
          { id: 'inv-paid', data: { kinfolkId: '3', invoiceStatus: 'paid', amountDue: 0, total: 200, date: '2026-08-01' } },
          { id: 'inv-credit', data: { kinfolkId: '3', invoiceStatus: 'credit', amountDue: -25, total: 0 } },
          { id: 'inv-draft', data: { kinfolkId: '3', invoiceStatus: 'draft' } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    // #1906: the unsent draft is in no bucket at all.
    expect(res.open.map((i) => i.id).sort()).toEqual(['inv-open']);
    expect(res.paid.map((i) => i.id)).toEqual(['inv-paid']);
    expect(res.credits.map((i) => i.id)).toEqual(['inv-credit']);
    expect(res.accountBalanceCents).toBe(500);
  });

  // #2090: the business wrote off what was left. The household sees it with its
  // settled invoices, under its own state, with nothing owed and no way to pay.
  it('ships a written-off invoice in the paid bucket as written_off, owing nothing, with no pay methods', async () => {
    const written = {
      kinfolkId: '3',
      status: 'written_off',
      total: 40,
      amountDue: 0,
      amountDueCents: 0,
      paidCents: 1000,
      writtenOffCents: 3000,
      writtenOffAt: 'ts',
      date: '2026-11-01',
    };
    const open = { kinfolkId: '3', status: 'open', total: 9, amountDue: 9, amountDueCents: 900 };
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: { invoices: [{ id: 'inv-wo', data: written }, { id: 'inv-open', data: open }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler, openBalanceCentsOf } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.open.map((i) => i.id)).toEqual(['inv-open']);
    expect(res.paid.find((i) => i.id === 'inv-wo')).toMatchObject({
      status: 'written_off',
      amountDue: 0,
      isPaid: false,
      partiallyPaid: false,
      paidCents: 1000,
      writtenOffCents: 3000,
      payMethods: [],
    });
    expect(res.open.find((i) => i.id === 'inv-open')?.writtenOffCents).toBeNull();
    // Home's Balance due counts the open bill only.
    expect(openBalanceCentsOf([written, open])).toBe(900);
  });

  // #1039: who decided, carried straight from the doc so the screens can
  // tell the actor from a bystander.
  it('maps quoteDecidedByUid / quoteDecidedByName when the doc carries them', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        invoices: [
          {
            id: 'q1',
            data: {
              kinfolkId: '3',
              status: 'quote',
              invoiceStatus: 'quote',
              total: 240,
              amountDue: 240,
              quoteDecision: 'denied',
              quoteDecidedByUid: 'u9',
              quoteDecidedByName: 'Sam',
            },
          },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    const inv = res.open.find((i) => i.id === 'q1');
    expect(inv?.quoteDecidedByUid).toBe('u9');
    expect(inv?.quoteDecidedByName).toBe('Sam');
  });

  it('reads null, not undefined, when the doc carries neither field', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        invoices: [
          {
            id: 'q2',
            data: {
              kinfolkId: '3',
              status: 'quote',
              invoiceStatus: 'quote',
              total: 240,
              amountDue: 240,
              quoteDecision: 'accepted',
              // No quoteDecidedByUid/Name at all.
            },
          },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    const inv = res.open.find((i) => i.id === 'q2');
    expect(inv?.quoteDecidedByUid).toBeNull();
    expect(inv?.quoteDecidedByName).toBeNull();
  });

  // MIGRATED (was "NEW RULE: missing amountDue routes invoice to OPEN, not
  // paid"): same doc, same bucket, different reasoning. The money heuristic
  // that used to place this doc is retired (ADR-0002 W2-5); an unstamped doc
  // now fail-softs to `open` so it stays VISIBLE, and is reported below.
  it('FAIL-SOFT: a doc with no stamp routes to OPEN, not paid', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        invoices: [{ id: 'inv-noamt', data: { kinfolkId: '3', total: 100 } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.open).toHaveLength(1);
    expect(res.paid).toHaveLength(0);
  });

  // MIGRATED (was "NEW RULE: negative amountDue (refund) routes to credits
  // bucket", which pinned the retired money heuristic): a credit reaches the
  // credits bucket by its STAMP now. The unstamped half of the old test lives
  // on in the fail-soft describe below, where the same negative-money doc
  // routes to open — re-deriving credit from the sign of the balance is
  // exactly the read-side classification ADR-0002 W2-5 retired.
  it('a STAMPED credit routes to the credits bucket, with its cents derived', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        invoices: [{ id: 'inv-credit', data: { kinfolkId: '3', status: 'credit', total: -50, amountDue: -50 } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.credits).toHaveLength(1);
    expect(res.credits[0].creditAmountCents).toBe(5000);
    expect(res.open).toHaveLength(0);
  });

  // MIGRATED: the doc now carries the stamp its production twin would (the
  // old version relied on the retired money fallback to land in `paid`); the
  // string-numeric parsing this pins is unchanged.
  it('parses string-numeric amountDue / total', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        'invoices': [{ id: 'i1', data: { kinfolkId: '3', status: 'paid', amountDue: '0', total: '315.00' } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: {}, auth: { uid: 'u1' } } as any);
    expect(res.paid).toHaveLength(1);
    expect(res.paid[0].total).toBe(315);
    expect(res.paid[0].isPaid).toBe(true);
  });

  it('filters scope when caller does not own the invoice tribe', async () => {
    const ctx = buildDbMock({ docs: { 'clients/u1': { kinfolkIds: ['3'] } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    await expect(
      getMyInvoicesHandler({ data: { kinfolkId: '99' }, auth: { uid: 'u1' } } as any),
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('resolves lineItems from kin_care_sessions via sessionIds', async () => {
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'kin_care_sessions/vis_1': { serviceType: '30Minute', startTime: '2026-07-01T10:00:00', rate: '25' },
        'kin_care_sessions/vis_2': { type: '2Hrs', date: '2026-07-02', price: 80 },
      },
      queryDocs: {
        invoices: [
          { id: 'inv-1', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 105, total: 105, sessionIds: ['vis_1', 'vis_2', 'vis_missing'] } },
          { id: 'inv-2', data: { kinfolkId: '3', invoiceStatus: 'paid', amountDue: 0, total: 50 } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: {}, auth: { uid: 'u1' } } as any);
    expect(res.open[0].lineItems).toEqual([
      { lineId: 'session:vis_1', source: 'session', sessionId: 'vis_1', label: '30Minute', dateIso: '2026-07-01', amountCents: 2500, qty: null, unitCents: null, discountCents: null },
      { lineId: 'session:vis_2', source: 'session', sessionId: 'vis_2', label: '2Hrs', dateIso: '2026-07-02', amountCents: 8000, qty: null, unitCents: null, discountCents: null },
    ]);
    // Invoice without sessionIds carries no lineItems field at all.
    expect(res.paid[0].lineItems).toBeUndefined();
  });

  it('returns invoices WITHOUT lineItems when the session lookup fails', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        invoices: [{ id: 'inv-1', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 25, total: 25, sessionIds: ['vis_1'] } }],
      },
    });
    ctx.db.getAll = vi.fn(async () => {
      throw new Error('firestore unavailable');
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: {}, auth: { uid: 'u1' } } as any);
    expect(res.open).toHaveLength(1);
    expect(res.open[0].lineItems).toBeUndefined();
  });

  it('falls back to zero accountBalance when family doc absent', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: { invoices: [] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: {}, auth: { uid: 'u1' } } as any);
    expect(res.accountBalanceCents).toBe(0);
    expect(res.open).toEqual([]);
    expect(res.paid).toEqual([]);
    expect(res.credits).toEqual([]);
  });
});
describe('invoice lineItem pure mappers', () => {
  it('mapSessionToLineItem maps the modern session shape (serviceType/startTime/rate)', async () => {
    const { mapSessionToLineItem } = await import('../src/portal/getMyInvoices');
    expect(mapSessionToLineItem('vis_1', { serviceType: '30Minute', startTime: '2026-07-01T10:00:00', rate: '25' })).toEqual({
      lineId: 'session:vis_1',
      source: 'session',
      sessionId: 'vis_1',
      label: '30Minute',
      dateIso: '2026-07-01',
      amountCents: 2500,
      qty: null,
      unitCents: null,
      discountCents: null,
    });
  });
  it('#1968: a visit line is dated by the business day of its start, never the UTC day', async () => {
    const { mapSessionToLineItem, mapStoredLineItem, lineDayOf } = await import('../src/portal/getMyInvoices');
    // 7:30 PM on Nov 11 in Chicago is already Nov 12 in UTC.
    const evening = '2026-11-12T01:30:00.000Z';
    expect(mapSessionToLineItem('vis_e', { startTime: evening }, undefined, 'America/Chicago').dateIso).toBe('2026-11-11');
    expect(
      mapStoredLineItem({ description: 'Walk', qty: 1, unitCents: 2000, discountCents: 0, sessionId: 'vis_e' }, 0, evening, undefined, 'America/Chicago')
        .dateIso,
    ).toBe('2026-11-11');
    // The same instant in a zone east of UTC is the 12th.
    expect(lineDayOf(evening, 'Europe/Berlin')).toBe('2026-11-12');
    // A zone that cannot be read falls back to the server default, never UTC.
    expect(lineDayOf(evening, 'Not/AZone')).toBe('2026-11-11');
    // A bare day and a wall clock are already the business's; free text passes through.
    expect(lineDayOf('2026-07-02', 'America/Chicago')).toBe('2026-07-02');
    expect(lineDayOf('2026-07-01T22:00:00', 'America/Chicago')).toBe('2026-07-01');
    expect(lineDayOf('July 2', 'America/Chicago')).toBe('July 2');
    expect(lineDayOf(null, 'America/Chicago')).toBeNull();
  });
  it('mapSessionToLineItem accepts older type/date/price fields', async () => {
    const { mapSessionToLineItem } = await import('../src/portal/getMyInvoices');
    expect(mapSessionToLineItem('vis_2', { type: '2Hrs', date: '2026-07-02', price: 80 })).toEqual({
      lineId: 'session:vis_2',
      source: 'session',
      sessionId: 'vis_2',
      label: '2Hrs',
      dateIso: '2026-07-02',
      amountCents: 8000,
      qty: null,
      unitCents: null,
      discountCents: null,
    });
  });
  it('mapSessionToLineItem degrades gracefully on sparse docs', async () => {
    const { mapSessionToLineItem } = await import('../src/portal/getMyInvoices');
    expect(mapSessionToLineItem('vis_3', {})).toEqual({
      lineId: 'session:vis_3',
      source: 'session',
      sessionId: 'vis_3',
      label: 'Service',
      dateIso: null,
      amountCents: null,
      qty: null,
      unitCents: null,
      discountCents: null,
    });
    expect(mapSessionToLineItem('vis_4', { rate: 'not-a-number' }).amountCents).toBeNull();
  });
  it('sessionIdsFrom filters non-strings and caps at 50 sessions per invoice', async () => {
    const { sessionIdsFrom, MAX_LINE_ITEM_SESSIONS } = await import('../src/portal/getMyInvoices');
    expect(sessionIdsFrom({})).toEqual([]);
    expect(sessionIdsFrom({ sessionIds: 'vis_1' })).toEqual([]);
    expect(sessionIdsFrom({ sessionIds: ['vis_1', 42, '', null, 'vis_2'] })).toEqual(['vis_1', 'vis_2']);
    const many = Array.from({ length: 60 }, (_, i) => `vis_${i}`);
    expect(sessionIdsFrom({ sessionIds: many })).toHaveLength(MAX_LINE_ITEM_SESSIONS);
  });
});

describe('getMyInvoices renders a part-paid invoice honestly', () => {
  async function load(invoice: Record<string, unknown>) {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: { invoices: [{ id: 'inv1', data: { kinfolkId: '3', ...invoice } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    return getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
  }
  it('flags a part-paid invoice as NEITHER paid NOR untouched', async () => {
    // $20 collected against $40. Rendering this as "unpaid" hides the $20 the
    // household already sent; rendering it "paid" hides the $20 they still owe.
    const res = await load({ status: 'open', total: 40, amountDue: 20, paidCents: 2000 });
    const inv = res.open[0];
    expect(inv.partiallyPaid).toBe(true);
    expect(inv.isPaid).toBe(false);
    expect(inv.paidCents).toBe(2000);
    expect(inv.amountDue).toBe(20);
    // It stays in the open bucket, so it is still payable and still chased.
    expect(res.open).toHaveLength(1);
    expect(res.paid).toHaveLength(0);
  });
  it('does NOT flag an untouched open invoice', async () => {
    const res = await load({ status: 'open', total: 40, amountDue: 40 });
    expect(res.open[0].partiallyPaid).toBe(false);
    expect(res.open[0].paidCents).toBe(0);
  });
  it('does NOT flag a settled invoice', async () => {
    const res = await load({ status: 'paid', total: 40, amountDue: 0, paidCents: 4000 });
    expect(res.paid[0].partiallyPaid).toBe(false);
    expect(res.paid[0].isPaid).toBe(true);
  });
  it('reports 0 collected on an invoice predating the field, rather than inferring one', () => {
    // total - amountDue would report the WHOLE total as collected on exactly the
    // invoices the pre-fix write zeroed, which is the opposite of the truth.
    return load({ status: 'paid', total: 40, amountDue: 0 }).then((res) => {
      expect(res.paid[0].paidCents).toBe(0);
      expect(res.paid[0].partiallyPaid).toBe(false);
    });
  });
  it('never flags a credit as part-paid', async () => {
    const res = await load({ status: 'credit', total: -25, amountDue: -25, paidCents: 500 });
    expect(res.credits[0].partiallyPaid).toBe(false);
  });
  it('ignores a non-integer paidCents rather than laundering it onto the household screen', async () => {
    const res = await load({ status: 'open', total: 40, amountDue: 20, paidCents: 20.5 });
    expect(res.open[0].paidCents).toBe(0);
    expect(res.open[0].partiallyPaid).toBe(false);
  });
});
/**
 * THE INVOICE'S OWN LINES WIN.
 *
 * Until 2026-07-25 this callable ignored the stored `lineItems` and rebuilt a
 * list from `sessionIds`, so an itemized invoice showed the household a
 * different set of rows from the one the operator billed, priced off the session
 * (usually absent, so usually blank). These tests pin that the stored lines are
 * used, that the session path is a FALLBACK and not a supplement, and that a
 * malformed stored line is dropped rather than shown as a $0.00 charge.
 */
describe('getMyInvoices prefers the stored line items', () => {
  const LINES = [
    { description: 'Daily visit', qty: 3, unitCents: 2000 },
    { description: 'Extra dog', qty: 1, unitCents: 500, discountCents: 100 },
  ];
  async function load(invoice: Record<string, unknown>, sessions: Record<string, unknown> = {}) {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] }, ...sessions },
      queryDocs: { invoices: [{ id: 'inv1', data: { kinfolkId: '3', ...invoice } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    return res;
  }
  it('renders the stored lines, with the same arithmetic the server totals with', async () => {
    const res = await load({ invoiceStatus: 'open', amountDue: 64, total: 64, lineItems: LINES });
    expect(res.open[0].lineItems).toEqual([
      { lineId: 'stored:0', source: 'stored', sessionId: '', label: 'Daily visit', dateIso: null, amountCents: 6000, qty: 3, unitCents: 2000, discountCents: 0 },
      // 500 gross minus a 100 line discount. Rounded once at the line, exactly as
      // invoiceMath.ts#lineAmountCents does, or the breakdown would not add up to
      // the total printed under it.
      { lineId: 'stored:1', source: 'stored', sessionId: '', label: 'Extra dog', dateIso: null, amountCents: 400, qty: 1, unitCents: 500, discountCents: 100 },
    ]);
  });
  it('IGNORES sessionIds entirely when the invoice has its own lines', async () => {
    // The bug in one assertion: this invoice has both, and the household must
    // see what was billed, not a second list rebuilt from the visits.
    const res = await load(
      { invoiceStatus: 'open', amountDue: 64, total: 64, lineItems: LINES, sessionIds: ['vis_1'] },
      { 'kin_care_sessions/vis_1': { serviceType: '30Minute', startTime: '2026-07-01T10:00:00', rate: '25' } },
    );
    expect(res.open[0].lineItems?.every((l) => l.source === 'stored')).toBe(true);
    expect(res.open[0].lineItems).toHaveLength(2);
  });
  it('still falls back to sessions for a legacy invoice with no stored lines', async () => {
    // Every invoice predating the line-item editor. The fallback is the only
    // breakdown those will ever have, so it stays.
    const res = await load(
      { invoiceStatus: 'open', amountDue: 25, total: 25, sessionIds: ['vis_1'] },
      { 'kin_care_sessions/vis_1': { serviceType: '30Minute', startTime: '2026-07-01T10:00:00', rate: '25' } },
    );
    expect(res.open[0].lineItems).toEqual([
      { lineId: 'session:vis_1', source: 'session', sessionId: 'vis_1', label: '30Minute', dateIso: '2026-07-01', amountCents: 2500, qty: null, unitCents: null, discountCents: null },
    ]);
  });
  // #408: a line drawn from a visit stays bound to it, and the household's copy
  // says WHEN the work happened. The day is looked up on the visit rather than
  // copied onto the invoice, so a corrected visit time corrects the bill too.
  it('carries the bound visit and its day onto a stored line', async () => {
    const res = await load(
      {
        invoiceStatus: 'open',
        amountDue: 25,
        total: 25,
        lineItems: [{ description: 'Dog walking', qty: 1, unitCents: 2500, sessionId: 'vis_1' }],
      },
      { 'kin_care_sessions/vis_1': { serviceType: '30Minute', startTime: '2026-07-01T10:00:00' } },
    );
    expect(res.open[0].lineItems).toEqual([
      {
        lineId: 'stored:0',
        source: 'stored',
        sessionId: 'vis_1',
        label: 'Dog walking',
        dateIso: '2026-07-01',
        amountCents: 2500,
        qty: 1,
        unitCents: 2500,
        discountCents: 0,
      },
    ]);
  });
  it('leaves a bound line undated when its visit can no longer be read, rather than inventing a day', async () => {
    const res = await load({
      invoiceStatus: 'open',
      amountDue: 25,
      total: 25,
      lineItems: [{ description: 'Dog walking', qty: 1, unitCents: 2500, sessionId: 'vis_gone' }],
    });
    expect(res.open[0].lineItems?.[0]).toMatchObject({ sessionId: 'vis_gone', dateIso: null });
  });
  it('leaves a hand-typed line unbound and undated even beside bound ones', async () => {
    const res = await load(
      {
        invoiceStatus: 'open',
        amountDue: 50,
        total: 50,
        lineItems: [
          { description: 'Dog walking', qty: 1, unitCents: 2500, sessionId: 'vis_1' },
          { description: 'Key cutting', qty: 1, unitCents: 2500 },
        ],
      },
      { 'kin_care_sessions/vis_1': { serviceType: '30Minute', startTime: '2026-07-01T10:00:00' } },
    );
    expect(res.open[0].lineItems?.[1]).toMatchObject({ sessionId: '', dateIso: null });
    expect(res.open[0].lineItems?.[0]).toMatchObject({ sessionId: 'vis_1', dateIso: '2026-07-01' });
  });
  it('#1974: ships the line discount, the subtotal and the invoice discount, so the lines add up to the total', async () => {
    // The walk invoice: $25.00, $9.00, 2 x $600.00 with $50.00 off, then $10.00 off the invoice.
    const res = await load({
      invoiceStatus: 'open',
      amountDue: 1174,
      total: 1174,
      discount: 'Thanks for the referral',
      invoiceDiscountCents: 1000,
      lineItems: [
        { description: 'Drop in', qty: 1, unitCents: 2500 },
        { description: 'Supplies', qty: 1, unitCents: 900 },
        { description: 'Overnight', qty: 2, unitCents: 60000, discountCents: 5000 },
      ],
    });
    const inv = res.open[0];
    expect(inv.lineItems?.map((l) => [l.amountCents, l.discountCents])).toEqual([
      [2500, 0],
      [900, 0],
      [115000, 5000],
    ]);
    expect(inv.subtotalCents).toBe(118400);
    expect(inv.invoiceDiscountCents).toBe(1000);
    const lineSum = (inv.lineItems ?? []).reduce((s, l) => s + (l.amountCents ?? 0), 0);
    expect(lineSum).toBe(inv.subtotalCents);
    expect(inv.subtotalCents! - inv.invoiceDiscountCents!).toBe(Math.round(inv.total * 100));
    // The note still ships; the clients print it beside the amount.
    expect(inv.discount).toBe('Thanks for the referral');
  });

  it('#1974: an invoice with lines and no invoice discount ships 0, not null', async () => {
    const res = await load({ invoiceStatus: 'open', amountDue: 64, total: 64, lineItems: LINES });
    expect(res.open[0].subtotalCents).toBe(6400);
    expect(res.open[0].invoiceDiscountCents).toBe(0);
  });

  it('#1974: an unreadable invoice discount reads as none, never a guess', async () => {
    for (const bad of [-5, 10.5, 'ten', null]) {
      const res = await load({ invoiceStatus: 'open', amountDue: 64, total: 64, lineItems: LINES, invoiceDiscountCents: bad });
      expect(res.open[0].invoiceDiscountCents).toBe(0);
    }
  });

  it('#1974: a legacy invoice with no stored lines has no subtotal and no invoice discount figure', async () => {
    const res = await load(
      { invoiceStatus: 'open', amountDue: 25, total: 25, discount: '10%', sessionIds: ['vis_1'] },
      { 'kin_care_sessions/vis_1': { serviceType: '30Minute', startTime: '2026-07-01T10:00:00', rate: '25' } },
    );
    expect(res.open[0].subtotalCents).toBeNull();
    expect(res.open[0].invoiceDiscountCents).toBeNull();
    expect(res.open[0].lineItems?.[0].discountCents).toBeNull();
    expect(res.open[0].discount).toBe('10%');
  });

  it('#1974: the household figures match the PDF to the cent, odd quantities and cents included', async () => {
    const doc = {
      invoiceStatus: 'open',
      kinfolkId: '3',
      invoiceDiscountCents: 333,
      lineItems: [
        { description: 'Half day', qty: 1.5, unitCents: 3333, discountCents: 17 },
        { description: 'Walk', qty: 3, unitCents: 1999 },
        { description: 'Overnight', qty: 2.25, unitCents: 4567, discountCents: 1001 },
      ],
    };
    const { invoiceForPdf } = await import('../src/lib/invoicePdf');
    const { computeInvoiceTotals } = await import('../src/lib/invoiceMath');
    const pdf = invoiceForPdf('inv1', doc);
    // The total the office's save writes (`updateInvoice` via invoiceMath), so
    // the household, the PDF and the admin all close on the same figure.
    const totalCents = computeInvoiceTotals(doc.lineItems, doc.invoiceDiscountCents, 0).totalCents;
    expect(totalCents).toBe(pdf.subtotalCents - pdf.invoiceDiscountCents);
    const res = await load({ ...doc, total: totalCents / 100, amountDue: totalCents / 100 });
    const inv = res.open[0];
    expect(inv.lineItems?.map((l) => l.amountCents)).toEqual(pdf.lineItems.map((l) => l.amountCents));
    expect(inv.lineItems?.map((l) => l.discountCents)).toEqual(pdf.lineItems.map((l) => l.discountCents));
    expect(inv.subtotalCents).toBe(pdf.subtotalCents);
    expect(inv.invoiceDiscountCents).toBe(pdf.invoiceDiscountCents);
    expect(Math.round(inv.total * 100)).toBe(inv.subtotalCents! - inv.invoiceDiscountCents!);
  });

  it('gives every row a key that is unique within the invoice', async () => {
    // Keying on sessionId collapsed every stored row onto one empty key, which
    // is a rendering bug the server can prevent rather than hope about.
    const res = await load({ invoiceStatus: 'open', amountDue: 64, total: 64, lineItems: LINES });
    const ids = (res.open[0].lineItems ?? []).map((l) => l.lineId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
describe('storedLineItemsFrom', () => {
  it('drops a malformed line rather than billing the household $0.00 for it', async () => {
    // `firestore.rules` grants `allow update: if isAuntie()` over the whole
    // collection and postInvoiceEvent merges an arbitrary payload, so neither
    // the presence nor the shape of this array is guaranteed.
    const { storedLineItemsFrom } = await import('../src/portal/getMyInvoices');
    expect(
      storedLineItemsFrom([
        { description: 'Good', qty: 1, unitCents: 100 },
        { description: '', qty: 1, unitCents: 100 },
        { description: 'No qty', qty: 0, unitCents: 100 },
        { description: 'Float cents', qty: 1, unitCents: 10.5 },
        { description: 'Negative discount', qty: 1, unitCents: 100, discountCents: -5 },
        null,
        'not an object',
      ]),
    ).toEqual([{ description: 'Good', qty: 1, unitCents: 100, discountCents: 0, sessionId: '' }]);
  });
  it('reads a missing or non-array field as no lines', async () => {
    const { storedLineItemsFrom } = await import('../src/portal/getMyInvoices');
    expect(storedLineItemsFrom(undefined)).toEqual([]);
    expect(storedLineItemsFrom({})).toEqual([]);
    expect(storedLineItemsFrom('lineItems')).toEqual([]);
  });
  it('caps the list so one bad doc cannot build an unbounded response', async () => {
    const { storedLineItemsFrom, MAX_LINE_ITEM_SESSIONS } = await import('../src/portal/getMyInvoices');
    const many = Array.from({ length: 60 }, (_, i) => ({ description: `L${i}`, qty: 1, unitCents: 100 }));
    expect(storedLineItemsFrom(many)).toHaveLength(MAX_LINE_ITEM_SESSIONS);
  });
});

/**
 * THE STORED STAMP IS THE STATUS (ADR-0002 W2-5).
 *
 * The 5-state `resolveStatus` money heuristic is retired: this handler ships
 * the doc's stamped `status` (all eight states) plus `editScope` verbatim, and
 * buckets by a table over that stored string. These pin the 8→3 table, the
 * stamp passthrough, and the fail-soft — which is string-only and NEVER a
 * re-derivation from amountDue/total.
 */
describe('getMyInvoices ships the stored state stamp', () => {
  async function load(invoices: Array<{ id: string; data: Record<string, unknown> }>) {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: { invoices: invoices.map((i) => ({ id: i.id, data: { kinfolkId: '3', ...i.data } })) },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    return getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
  }

  it('#1570 sorts an imported month-name date by the day it names, not as text', async () => {
    const res = await load([
      { id: 'o-sep', data: { status: 'open', amountDue: 5, total: 5, dueDate: '2026-09-01' } },
      { id: 'o-jul', data: { status: 'open', amountDue: 5, total: 5, dueDate: 'July 14, 2026' } },
      { id: 'p-aug', data: { status: 'paid', amountDue: 0, total: 5, date: '2026-08-01' } },
      { id: 'p-jan', data: { status: 'paid', amountDue: 0, total: 5, date: 'January 2, 2026' } },
    ]);
    // Soonest due first; as text "July..." sorted after every ISO day.
    expect(res.open.map((i) => i.id)).toEqual(['o-jul', 'o-sep']);
    // Newest paid first; as text "January..." outranked every ISO day.
    expect(res.paid.map((i) => i.id)).toEqual(['p-aug', 'p-jan']);
  });
  it('buckets all eight stamped states by the table: 3 open, 1 paid, 2 credits, draft and cancelled nowhere', async () => {
    const res = await load([
      { id: 'i-open', data: { status: 'open', amountDue: 50, total: 50 } },
      { id: 'i-draft', data: { status: 'draft', total: 20 } },
      { id: 'i-quote', data: { status: 'quote', total: 80 } },
      { id: 'i-zero', data: { status: 'zero', amountDue: 0, total: 0 } },
      { id: 'i-paid', data: { status: 'paid', amountDue: 0, total: 40 } },
      { id: 'i-credit', data: { status: 'credit', amountDue: -25, total: -25 } },
      { id: 'i-redeemed', data: { status: 'redeemed', amountDue: -10, total: -10, creditRedeemedAt: 1_750_000_000_000 } },
      { id: 'i-cancelled', data: { status: 'cancelled', amountDue: 30, total: 30 } },
    ]);
    expect(res.open.map((i) => i.id).sort()).toEqual(['i-open', 'i-quote', 'i-zero']);
    expect(res.paid.map((i) => i.id)).toEqual(['i-paid']);
    expect(res.credits.map((i) => i.id).sort()).toEqual(['i-credit', 'i-redeemed']);
    // Cancelled is EXCLUDED, not re-bucketed: the household is not shown a
    // bill that no longer stands. #1906: neither is a draft nobody has sent.
    const everywhere = [...res.open, ...res.paid, ...res.credits].map((i) => i.id);
    expect(everywhere).not.toContain('i-cancelled');
    expect(everywhere).not.toContain('i-draft');
  });

  it('ships `quote` verbatim, so no client can render it payable as `open`', async () => {
    // The retired fallback had no quote state, so a quote doc leaked out as
    // `open` and grew a Pay button. A quote is not a bill.
    const res = await load([{ id: 'q1', data: { status: 'quote', total: 80 } }]);
    expect(res.open[0].status).toBe('quote');
    expect(res.open[0].isPaid).toBe(false);
  });

  describe('#2922: what is left of a saved credit', () => {
    const AT = 1_750_000_000_000;
    const saved = (id: string) => ({
      id,
      data: {
        kinfolkId: '3',
        status: 'redeemed',
        amountDue: -20,
        total: -20,
        creditTarget: 'accountBalance',
        creditRedeemedAt: AT,
      },
    });
    const redeem = (id: string, amountCents = 2000, atMs = AT) => ({
      id: `redeem_${id}`,
      data: { kind: 'given', amountCents, atMs, reason: 'From a credit' },
    });
    const draw = (id: string, amountCents: number, heldBeforeCents: number, atMs = AT + 1000) => ({
      id: `draw_${id}`,
      data: { kind: 'draw', amountCents, heldBeforeCents, atMs, invoiceId: 'i9' },
    });
    async function remaining(
      balance: number,
      ledger: Array<{ id: string; data: Record<string, unknown> }>,
      invoice: { id: string; data: Record<string, unknown> } = saved('c1'),
    ) {
      const ctx = buildDbMock({
        docs: { 'clients/u1': { kinfolkIds: ['3'] }, 'families/3': { accountBalanceCents: balance } },
        queryDocs: { invoices: [invoice], 'families/3/creditLedger': ledger },
      });
      mocks.dbFn.mockReturnValue(ctx.db);
      const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
      const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
      return res.credits[0].creditRemainingCents;
    }

    it('is 0 once the credit has all been spent', async () => {
      expect(await remaining(0, [redeem('c1'), draw('a', 2000, 2000)])).toBe(0);
    });
    it('is the whole credit while none of it is spent, and the rest once some is', async () => {
      expect(await remaining(2000, [redeem('c1')])).toBe(2000);
      expect(await remaining(1250, [redeem('c1'), draw('a', 750, 2000)])).toBe(1250);
    });
    it('is about this credit, not the balance: a later credit does not refill it', async () => {
      const ledger = [redeem('c1'), draw('a', 2000, 2000), redeem('c2', 500, AT + 2000)];
      expect(await remaining(500, ledger)).toBe(0);
    });
    it('answers for a credit saved before the log listed them only when the money decides it', async () => {
      expect(await remaining(0, [])).toBe(0);
      expect(await remaining(0, [draw('a', 2000, 2000)])).toBe(0);
      expect(await remaining(2000, [])).toBe(2000);
      // $20.00 came in, $5.00 of it was used, and no record says from which.
      expect(await remaining(1500, [draw('a', 500, 2000)])).toBeNull();
    });
    it('is null for a credit not saved yet', async () => {
      const unsaved = { id: 'c1', data: { kinfolkId: '3', status: 'credit', amountDue: -20, total: -20 } };
      expect(await remaining(0, [], unsaved)).toBeNull();
    });
    it('a log that will not load leaves it null and still returns the invoices', async () => {
      const ctx = buildDbMock({
        docs: { 'clients/u1': { kinfolkIds: ['3'] }, 'families/3': { accountBalanceCents: 0 } },
        queryDocs: { invoices: [saved('c1')] },
      });
      const collection = ctx.db.collection.bind(ctx.db);
      ctx.db.collection = ((name: string) => {
        const col = collection(name);
        if (name !== 'families') return col;
        const doc = col.doc.bind(col);
        col.doc = ((id: string) => {
          const ref = doc(id);
          ref.collection = (() => {
            throw new Error('unavailable');
          }) as any;
          return ref;
        }) as any;
        return col;
      }) as any;
      mocks.dbFn.mockReturnValue(ctx.db);
      const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
      const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
      expect(res.credits[0]).toMatchObject({ id: 'c1', creditRemainingCents: null });
    });
  });

  it('a redeemed credit keeps its credit fields (amount, redemption time)', async () => {
    const res = await load([
      { id: 'r1', data: { status: 'redeemed', amountDue: -10, total: -10, creditTarget: 'accountBalance', creditRedeemedAt: 1_750_000_000_000 } },
    ]);
    expect(res.credits[0].status).toBe('redeemed');
    expect(res.credits[0].creditAmountCents).toBe(1000);
    expect(res.credits[0].creditTarget).toBe('accountBalance');
    expect(res.credits[0].creditRedeemedAtMs).toBe(1_750_000_000_000);
  });

  it('ships the stored editScope, and null when the doc carries none', async () => {
    const res = await load([
      { id: 'e1', data: { status: 'open', amountDue: 50, total: 50, editScope: 'metadataOnly' } },
      { id: 'e2', data: { status: 'open', amountDue: 50, total: 50 } },
      { id: 'e3', data: { status: 'open', amountDue: 50, total: 50, editScope: 'EVERYTHING' } },
    ]);
    const byId = new Map(res.open.map((i) => [i.id, i]));
    expect(byId.get('e1')?.editScope).toBe('metadataOnly');
    // Absent and unrecognized both read null: the portal reports "no stored
    // scope" rather than inventing one.
    expect(byId.get('e2')?.editScope).toBeNull();
    expect(byId.get('e3')?.editScope).toBeNull();
  });

  it('FAIL-SOFT: an unstamped doc routes to open even when its money says credit', async () => {
    // The old heuristic read `amountDue < 0` as credit. Re-deriving state from
    // money on the read side is exactly the divergence ADR-0002 retired: an
    // unstamped doc stays VISIBLE (open bucket) and gets REPORTED, and the
    // write-side classifier is the only thing that may call it a credit.
    const res = await load([{ id: 'u1', data: { total: -50, amountDue: -50 } }]);
    expect(res.open.map((i) => i.id)).toEqual(['u1']);
    expect(res.credits).toHaveLength(0);
    expect(res.open[0].status).toBe('open');
  });

  it('reports unstamped docs once per call, aggregated, and stays silent when all are stamped', async () => {
    const { logEvent } = await import('../src/lib/logger');
    vi.mocked(logEvent).mockClear();
    await load([
      { id: 'ok', data: { status: 'paid', amountDue: 0, total: 40 } },
      { id: 'bad-1', data: { total: 10 } },
      { id: 'bad-2', data: { status: 'sent', total: 10 } },
    ]);
    const warns = vi.mocked(logEvent).mock.calls.filter((c) => c[0]?.event === 'portal.invoices.stampMissing');
    expect(warns).toHaveLength(1);
    expect(warns[0][0]).toMatchObject({ severity: 'warn', extra: expect.objectContaining({ count: 2, invoiceIds: ['bad-1', 'bad-2'] }) });

    vi.mocked(logEvent).mockClear();
    await load([{ id: 'ok', data: { status: 'paid', amountDue: 0, total: 40 } }]);
    expect(vi.mocked(logEvent).mock.calls.some((c) => c[0]?.event === 'portal.invoices.stampMissing')).toBe(false);
  });
});

describe('statusFromStamp', () => {
  it('reads each of the eight stamped states as itself', async () => {
    const { statusFromStamp } = await import('../src/portal/getMyInvoices');
    for (const s of ['quote', 'draft', 'cancelled', 'credit', 'redeemed', 'paid', 'zero', 'open']) {
      expect(statusFromStamp({ status: s })).toEqual({ status: s, stamped: true });
    }
  });
  it('normalizes case and whitespace, as every classifier in this codebase does', async () => {
    const { statusFromStamp } = await import('../src/portal/getMyInvoices');
    expect(statusFromStamp({ status: ' PAID ' })).toEqual({ status: 'paid', stamped: true });
  });
  it('falls back to the legacy `invoiceStatus` spelling the sandbox seeds still write', async () => {
    const { statusFromStamp } = await import('../src/portal/getMyInvoices');
    expect(statusFromStamp({ invoiceStatus: 'credit' })).toEqual({ status: 'credit', stamped: true });
    // The canonical field wins when both are present.
    expect(statusFromStamp({ status: 'paid', invoiceStatus: 'open' })).toEqual({ status: 'paid', stamped: true });
  });
  it('routes an absent or unrecognized string to open, unstamped — money is never consulted', async () => {
    const { statusFromStamp } = await import('../src/portal/getMyInvoices');
    expect(statusFromStamp({})).toEqual({ status: 'open', stamped: false });
    expect(statusFromStamp({ status: 'sent' })).toEqual({ status: 'open', stamped: false });
    expect(statusFromStamp({ status: 42 })).toEqual({ status: 'open', stamped: false });
    // A doc screaming "credit" through its money still reads open when the
    // string is unreadable: fail-soft is string-only by design (ADR-0002).
    expect(statusFromStamp({ status: '', amountDue: -50, total: -50 })).toEqual({ status: 'open', stamped: false });
  });
});

/**
 * ISSUE #409: payment options resolved PER INVOICE.
 *
 * `getMyHome` already carried a business-wide list. It cannot answer the
 * question this field answers, which is "what was THIS bill issued with",
 * and that question is the whole of what makes turning a method off safe.
 */
describe('getMyInvoices per-invoice payMethods (issue #409)', () => {
  it('resolves live settings for an invoice carrying no snapshot', async () => {
    // Every invoice issued before this shipped. Nothing is backfilled, and
    // this fallback is why nothing needs to be.
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'business_settings/business_settings': { venmoHandle: '@auntie' },
      },
      queryDocs: {
        invoices: [
          { id: 'inv-old', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 50, total: 50 } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.open[0].payMethods.map((m) => m.id)).toEqual(['stripe', 'venmo']);
  });

  it("prefers the invoice's own snapshot over settings that have since changed", async () => {
    // The operator turned Venmo off this morning. Last week's bill still
    // offers it; a bill issued today would not.
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'business_settings/business_settings': {
          venmoHandle: '@auntie',
          paymentOptions: { venmo: { enabled: false } },
        },
      },
      queryDocs: {
        invoices: [
          {
            id: 'inv-issued',
            data: {
              kinfolkId: '3',
              invoiceStatus: 'open',
              amountDue: 50,
              total: 50,
              payMethodSettingsSnapshot: {
                capturedAt: '2026-08-12T00:00:00.000Z',
                venmoHandle: '@auntie',
                paymentOptions: { venmo: { enabled: true } },
              },
            },
          },
          {
            id: 'inv-today',
            data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 50, total: 50 },
          },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    const byId = Object.fromEntries(res.open.map((i) => [i.id, i.payMethods.map((m) => m.id)]));
    expect(byId['inv-issued']).toEqual(['stripe', 'venmo']);
    expect(byId['inv-today']).toEqual(['stripe']);
  });

  it('carries the instructions kind, which the business-wide list withholds', async () => {
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'business_settings/business_settings': {
          paymentOptions: { cash: { enabled: true, instructions: 'Leave it with Auntie at pickup.' } },
        },
      },
      queryDocs: {
        invoices: [{ id: 'inv-1', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 50, total: 50 } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.open[0].payMethods.find((m) => m.id === 'cash')).toEqual({
      id: 'cash',
      label: 'Pay in cash',
      kind: 'instructions',
      url: null,
      instructions: 'Leave it with Auntie at pickup.',
    });
  });

  it('offers nothing on a settled invoice or a credit', async () => {
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'business_settings/business_settings': { venmoHandle: '@auntie' },
      },
      queryDocs: {
        invoices: [
          { id: 'inv-paid', data: { kinfolkId: '3', invoiceStatus: 'paid', amountDue: 0, total: 200 } },
          { id: 'inv-credit', data: { kinfolkId: '3', invoiceStatus: 'credit', amountDue: -25, total: 0 } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.paid[0].payMethods).toEqual([]);
    expect(res.credits[0].payMethods).toEqual([]);
  });

  it('offers NOTHING on an invoice marked paid whose stated balance still reads positive (docket Q5)', async () => {
    // The partial-payment corruption shape: labelled paid, balance positive.
    // `resolvePayMethods` alone would offer Stripe and a Venmo link on it.
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'business_settings/business_settings': { venmoHandle: '@auntie' },
      },
      queryDocs: {
        invoices: [
          { id: 'inv-p', data: { kinfolkId: '3', status: 'paid', amountDue: 40, amountDueCents: 4000, total: 137.5 } },
          { id: 'inv-q', data: { kinfolkId: '3', paymentStatus: 'PAID', invoiceStatus: 'open', amountDue: 40, total: 137.5 } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    const all = [...res.open, ...res.paid, ...res.credits];
    expect(all.find((i) => i.id === 'inv-p')!.payMethods).toEqual([]);
    expect(all.find((i) => i.id === 'inv-q')!.payMethods).toEqual([]);
  });
  it('reads the integer cents field in preference to the dollars float', async () => {
    // The cents seam is real: this collection's `amountDue` is a legacy
    // dollars float while the resolver reads cents. An invoice whose float
    // was left at 0 by the pre-2026-07-25 partial-payment write still owes
    // money, and `amountDueCents` is the field that knows it.
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'business_settings/business_settings': { venmoHandle: '@auntie' },
      },
      queryDocs: {
        invoices: [
          {
            id: 'inv-centsonly',
            data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 0, amountDueCents: 2000, total: 50 },
          },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.open[0].payMethods.map((m) => m.id)).toEqual(['stripe', 'venmo']);
  });

  it('shows the bill without payment buttons when settings will not load', async () => {
    // A settings doc that fails to read is a reason to offer no buttons,
    // never a reason to hide a household's invoices.
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        invoices: [{ id: 'inv-1', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 50, total: 50 } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(res.open).toHaveLength(1);
    expect(res.open[0].payMethods.map((m) => m.id)).toEqual(['stripe']);
  });

  it('never ships a processor fee to a household', async () => {
    // Standing ruling, asserted on the payload a kinfolk actually receives.
    const ctx = buildDbMock({
      docs: {
        'clients/u1': { kinfolkIds: ['3'] },
        'business_settings/business_settings': {
          venmoHandle: '@auntie',
          paymentOptions: { klarna: { enabled: true } },
        },
      },
      queryDocs: {
        invoices: [{ id: 'inv-1', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 50, total: 50 } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    expect(JSON.stringify(res)).not.toMatch(/feeBps|feeFixedCents/);
  });
});
describe('legacy viewed flag (#1180)', () => {
  it('normalises string, boolean and absent to a boolean', async () => {
    const { legacyFlagFrom } = await import('../src/portal/getMyInvoices');
    for (const yes of ['Yes', 'yes', ' YES ', 'true', 'True', '1', true]) {
      expect(legacyFlagFrom(yes)).toBe(true);
    }
    for (const no of ['No', 'false', '0', '', false, undefined, null, 0, 1, {}]) {
      expect(legacyFlagFrom(no)).toBe(false);
    }
  });
  it('returns a boolean on the wire whatever the document holds', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] } },
      queryDocs: {
        invoices: [
          { id: 'a', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 5, total: 5, viewed: 'Yes' } },
          { id: 'b', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 5, total: 5, viewed: true } },
          { id: 'c', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 5, total: 5, viewed: false } },
          { id: 'd', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 5, total: 5 } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res: any = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    const byId = Object.fromEntries(res.open.map((i: any) => [i.id, i.viewed]));
    expect(byId).toEqual({ a: true, b: true, c: false, d: false });
  });
});

/** #1848: the portals print the invoice's number, so the callable ships it; the id only opens the invoice. */
describe('#1848 getMyInvoices ships the invoice number', () => {
  it('the stored number trimmed, and null when the invoice has none', async () => {
    const ctx = buildDbMock({
      docs: { 'clients/u1': { kinfolkIds: ['3'] }, 'families/3': {} },
      queryDocs: {
        invoices: [
          { id: 'inv_1731000000000_ab12cd', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 50, total: 50, invoiceNumber: ' 1042 ' } },
          { id: 'inv_1731000000001_ef34gh', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 20, total: 20 } },
          { id: 'inv_1731000000002_ij56kl', data: { kinfolkId: '3', invoiceStatus: 'open', amountDue: 10, total: 10, invoiceNumber: '  ' } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    const byId = Object.fromEntries(res.open.map((i) => [i.id, i.invoiceNumber]));
    expect(byId).toEqual({
      inv_1731000000000_ab12cd: '1042',
      inv_1731000000001_ef34gh: null,
      inv_1731000000002_ij56kl: null,
    });
  });
});

describe('#2334: an invoice carries its Payment History for the household', () => {
  function seedPaid(settings: Record<string, unknown> | null = { timeZone: 'America/Chicago' }) {
    const docs: Record<string, Record<string, unknown> | null> = {
      'clients/u1': { kinfolkIds: ['3'] },
      'families/3': { accountBalanceCents: 0 },
      ...(settings ? { 'business_settings/business_settings': settings } : {}),
      'invoices/inv-paid': {
        kinfolkId: '3',
        status: 'paid',
        invoiceStatus: 'paid',
        total: 60,
        totalCents: 6000,
        amountDue: 0,
        amountDueCents: 0,
        paidCents: 6000,
      },
      // 8:30 PM on Nov 20 in Chicago.
      'invoices/inv-paid/payments/stripe_pi_1': {
        amountCents: 2500,
        method: 'stripe',
        onlineMethod: 'klarna',
        reference: 'pi_1',
        paidAt: '2026-11-21T02:30:00.000Z',
        recordedBy: 'system:stripe',
      },
      'invoices/inv-paid/payments/stripe_pi_0': {
        amountCents: 1500,
        method: 'stripe',
        reference: 'pi_0',
        paidAt: '2026-11-01T15:00:00.000Z',
        recordedBy: 'system:stripe',
      },
      'invoices/inv-paid/payments/hand': {
        amount: 20,
        method: 'venmo',
        reference: '@riveras',
        paidAt: '2026-10-30T15:00:00.000Z',
        recordedBy: 'admin1',
      },
      'invoices/inv-open': { kinfolkId: '3', status: 'open', total: 9, amountDue: 9, amountDueCents: 900 },
      // #2470: brought over with $25 already paid in the old system, then $10
      // by hand here, $5 still owed.
      'invoices/inv-brought': {
        kinfolkId: '3',
        status: 'open',
        invoiceStatus: 'open',
        total: 40,
        totalCents: 4000,
        amountDue: 5,
        amountDueCents: 500,
        paidCents: 1000,
        broughtOverPaidCents: 2500,
      },
      'invoices/inv-brought/payments/auto1': {
        amountCents: 1000,
        method: 'CASH',
        reference: 'receipt 88',
        paidAt: '2026-11-05T15:00:00.000Z',
        recordedBy: 'admin1',
        notes: 'left on the counter',
      },
      // Paid in full in the old system, with no row here at all.
      'invoices/inv-old': {
        kinfolkId: '3',
        status: 'paid',
        invoiceStatus: 'paid',
        total: 30,
        totalCents: 3000,
        amountDue: 0,
        amountDueCents: 0,
        broughtOverPaidCents: 3000,
      },
      // A draft and its rows stay the office's own.
      'invoices/inv-draft': { kinfolkId: '3', invoiceStatus: 'draft', status: 'draft', total: 5 },
      'invoices/inv-draft/payments/x': { amountCents: 500, method: 'cash', paidAt: '2026-11-02T15:00:00.000Z' },
    };
    mocks.dbFn.mockReturnValue(buildDbMock({ docs, writeThrough: true }).db);
  }

  async function listedAll() {
    const { getMyInvoicesHandler } = await import('../src/portal/getMyInvoices');
    const res = await getMyInvoicesHandler({ data: { kinfolkId: '3' }, auth: { uid: 'u1' } } as any);
    return [...res.open, ...res.paid, ...res.credits];
  }

  it('lists each payment newest first, by its method in plain words, its business day and its amount', async () => {
    seedPaid();
    const inv = (await listedAll()).find((i) => i.id === 'inv-paid');
    expect(inv?.payments).toEqual([
      { paymentId: 'p1', methodLabel: 'Klarna', paidDay: '2026-11-20', amountCents: 2500 },
      { paymentId: 'p2', methodLabel: 'Online payment', paidDay: '2026-11-01', amountCents: 1500 },
      { paymentId: 'p3', methodLabel: 'Venmo', paidDay: '2026-10-30', amountCents: 2000 },
    ]);
  });
  it('carries nothing of the stored rows but the words, the day and the amount: no row id, reference, recorder or note', async () => {
    seedPaid();
    const all = await listedAll();
    const shipped = JSON.stringify(all.map((i) => i.payments));
    // A card row is stored under the Stripe payment's own reference.
    for (const secret of ['pi_0', 'pi_1', 'stripe', '@riveras', 'admin1', 'system:', 'receipt 88', 'counter', 'auto1', 'hand']) {
      expect(shipped).not.toContain(secret);
    }
  });
  it('a bill brought over part paid ends with one undated "Paid before" line, and the lines add up to what it shows as paid', async () => {
    seedPaid();
    const inv = (await listedAll()).find((i) => i.id === 'inv-brought');
    expect(inv?.payments).toEqual([
      { paymentId: 'p1', methodLabel: 'Cash', paidDay: '2026-11-05', amountCents: 1000 },
      { paymentId: 'paid-before', methodLabel: 'Paid before', paidDay: null, amountCents: 2500 },
    ]);
    expect(inv?.paidCents).toBe(3500);
    expect((inv?.payments ?? []).reduce((sum, p) => sum + p.amountCents, 0)).toBe(inv?.paidCents);
  });
  it('a bill paid in full before it was brought over shows that one line', async () => {
    seedPaid();
    const inv = (await listedAll()).find((i) => i.id === 'inv-old');
    expect(inv?.payments).toEqual([{ paymentId: 'paid-before', methodLabel: 'Paid before', paidDay: null, amountCents: 3000 }]);
    expect(inv?.paidCents).toBe(3000);
  });

  it('never says stripe, and never carries the reference, who recorded it, or a fee', async () => {
    seedPaid();
    const inv = (await listedAll()).find((i) => i.id === 'inv-paid');
    for (const p of inv?.payments ?? []) {
      expect(p.methodLabel.toLowerCase()).not.toContain('stripe');
      expect(Object.keys(p).sort()).toEqual(['amountCents', 'methodLabel', 'paidDay', 'paymentId']);
    }
  });

  it('an invoice with no rows has an empty history, and a hidden draft is not listed at all', async () => {
    seedPaid();
    const all = await listedAll();
    expect(all.find((i) => i.id === 'inv-open')?.payments).toEqual([]);
    expect(all.find((i) => i.id === 'inv-draft')).toBeUndefined();
  });

  it('no business zone set reads the day on the shared default, Chicago', async () => {
    seedPaid(null);
    const inv = (await listedAll()).find((i) => i.id === 'inv-paid');
    expect(inv?.payments[0]).toMatchObject({ methodLabel: 'Klarna', paidDay: '2026-11-20' });
  });
});

describe('#2334: householdPaymentsOf', () => {
  it('a row with no date sorts last with a null day, and an empty row is left out', async () => {
    const { householdPaymentsOf } = await import('../src/portal/getMyInvoices');
    expect(
      householdPaymentsOf(
        [
          { id: 'a', data: { amountCents: 100, method: 'account credit' } },
          { id: 'b', data: { amountCents: 200, method: 'stripe', onlineMethod: 'card', paidAt: '2026-11-03T12:00:00.000Z' } },
          { id: 'c', data: { amountCents: 0, method: 'cash', paidAt: '2026-11-04T12:00:00.000Z' } },
        ],
        'America/Chicago',
      ),
    ).toEqual([
      { paymentId: 'p1', methodLabel: 'Card', paidDay: '2026-11-03', amountCents: 200 },
      { paymentId: 'p2', methodLabel: 'Account credit', paidDay: null, amountCents: 100 },
    ]);
  });
  it('what was paid before the bill was brought over is the last line, and it stands with no rows read', async () => {
    const { householdPaymentsOf } = await import('../src/portal/getMyInvoices');
    expect(householdPaymentsOf([], 'America/Chicago', 2500)).toEqual([
      { paymentId: 'paid-before', methodLabel: 'Paid before', paidDay: null, amountCents: 2500 },
    ]);
    expect(
      householdPaymentsOf([{ id: 'x', data: { amountCents: 700, method: 'venmo', paidAt: '2026-11-03T12:00:00.000Z' } }], 'America/Chicago', 300),
    ).toEqual([
      { paymentId: 'p1', methodLabel: 'Venmo', paidDay: '2026-11-03', amountCents: 700 },
      { paymentId: 'paid-before', methodLabel: 'Paid before', paidDay: null, amountCents: 300 },
    ]);
  });
  it('nothing brought over, or a broken figure, adds no line', async () => {
    const { householdPaymentsOf } = await import('../src/portal/getMyInvoices');
    expect(householdPaymentsOf([], 'America/Chicago')).toEqual([]);
    expect(householdPaymentsOf([], 'America/Chicago', 0)).toEqual([]);
    expect(householdPaymentsOf([], 'America/Chicago', -500)).toEqual([]);
    expect(householdPaymentsOf([], 'America/Chicago', 12.5)).toEqual([]);
  });
});
