import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CallableRequest } from 'firebase-functions/v2/https';

import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));

import { getInvoiceTotalsHandler, invoiceTotalsOf } from '../src/admin/getInvoiceTotals';

/** #2904, #2899: the totals cover every invoice they are labelled with. */

const TODAY = '2026-12-30';
const ALL = { startDay: null, today: TODAY, archived: 'exclude' } as const;
const WEEK = { startDay: '2026-12-23', today: TODAY, archived: 'exclude' } as const;

function req(
  data: unknown,
  token: Record<string, unknown> = { admin: true },
  uid: string | null = 'owner1',
): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? ({ uid, token: token as any } as any) : undefined,
    rawRequest: {} as any,
    instanceIdToken: undefined,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

const inv = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kinfolkId: 'fam1',
  kinfolkName: 'Wren',
  status: 'open',
  date: '2026-12-28',
  dueDate: '2027-01-10',
  total: 50,
  totalCents: 5000,
  amountDue: 50,
  amountDueCents: 5000,
  ...over,
});
const paid = (over: Record<string, unknown> = {}) =>
  inv({ status: 'paid', amountDue: 0, amountDueCents: 0, ...over });

beforeEach(() => mocks.dbFn.mockReset());

describe('invoiceTotalsOf', () => {
  it('adds up every invoice, far past one page of the list', () => {
    const t = invoiceTotalsOf(Array.from({ length: 260 }, () => paid()), ALL);
    expect(t.billedCents).toBe(260 * 5000);
    expect(t.invoiceCount).toBe(260);
  });

  it('counts as owed only an open invoice with a balance', () => {
    const t = invoiceTotalsOf(
      [inv(), inv({ amountDueCents: 0, amountDue: 0 }), inv({ status: 'draft' }), inv({ status: 'quote' }), paid()],
      ALL,
    );
    expect(t.outstandingCents).toBe(5000);
    expect(t.outstandingCount).toBe(1);
  });

  it('leaves drafts, quotes and cancelled invoices out of billed, and counts only the unsent ones', () => {
    const t = invoiceTotalsOf(
      [paid(), inv({ status: 'draft' }), inv({ status: 'quote' }), inv({ status: 'cancelled' })],
      ALL,
    );
    expect(t.billedCents).toBe(5000);
    expect(t.unbilledCount).toBe(2);
    expect(t.invoiceCount).toBe(4);
  });

  it('reads dollars when an older invoice has no cents, and its total when it states no balance', () => {
    const t = invoiceTotalsOf([{ status: 'open', date: '2026-12-28', dueDate: '', total: 40.1 }], ALL);
    expect(t.billedCents).toBe(4010);
    expect(t.outstandingCents).toBe(4010);
  });

  it('places an imported month-name date in the window by its day, and does not call it undated', () => {
    const t = invoiceTotalsOf(
      [paid({ date: 'December 28, 2026' }), paid({ date: 'July 14, 2026' }), paid({ date: '2026-12-22' })],
      WEEK,
    );
    expect(t.invoiceCount).toBe(1);
    expect(t.undatedCount).toBe(0);
  });

  it('counts the invoices a dated window cannot place, and none of them under every date', () => {
    const rows = [paid(), paid({ date: '' }), paid({ date: '07/14/2026' }), { ...paid(), date: undefined }];
    expect(invoiceTotalsOf(rows, WEEK)).toMatchObject({ invoiceCount: 1, undatedCount: 3 });
    expect(invoiceTotalsOf(rows, ALL)).toMatchObject({ invoiceCount: 4, undatedCount: 0 });
  });

  it('the first day of the window is in it', () => {
    expect(invoiceTotalsOf([paid({ date: '2026-12-23' })], WEEK).invoiceCount).toBe(1);
  });

  it('applies the archive choice by the presence of archivedAt, null included', () => {
    const rows = [paid(), paid({ archivedAt: null }), paid({ archivedAt: 1 })];
    expect(invoiceTotalsOf(rows, ALL)).toMatchObject({ invoiceCount: 2, archiveExcludedCount: 1 });
    expect(invoiceTotalsOf(rows, { ...ALL, archived: 'only' })).toMatchObject({ invoiceCount: 1, archiveExcludedCount: 2 });
    expect(invoiceTotalsOf(rows, { ...ALL, archived: 'include' })).toMatchObject({ invoiceCount: 3, archiveExcludedCount: 0 });
  });

  it('counts overdue from the day before today, names the longest, and skips unreadable due dates out loud', () => {
    const t = invoiceTotalsOf(
      [
        inv({ dueDate: TODAY }),
        inv({ dueDate: '2026-12-29' }),
        inv({ dueDate: 'December 20, 2026', kinfolkName: '', client: 'Devlin' }),
        inv({ dueDate: 'Net 14' }),
        inv({ dueDate: '' }),
        paid({ dueDate: '2026-01-01' }),
      ],
      ALL,
    );
    expect(t.overdueCount).toBe(2);
    expect(t.worstOverdue).toEqual({ household: 'Devlin', daysPastDue: 10 });
    expect(t.unreadableDueCount).toBe(1);
  });

  it('counts a past day that is on no calendar, and gives it no number of days', () => {
    const t = invoiceTotalsOf([inv({ dueDate: '2025-13-01' })], ALL);
    expect(t.overdueCount).toBe(1);
    expect(t.worstOverdue).toEqual({ household: 'Wren', daysPastDue: null });
  });

  it('is all zeros over nothing', () => {
    expect(invoiceTotalsOf([], ALL)).toMatchObject({ invoiceCount: 0, billedCents: 0, worstOverdue: null });
  });
});

describe('getInvoiceTotals', () => {
  const seed = () =>
    buildDbMock({
      queryDocs: {
        invoices: [
          { id: 'a', data: inv() },
          { id: 'b', data: inv({ kinfolkId: 'fam2', amountDueCents: 700, amountDue: 7 }) },
        ],
      },
    });

  it('covers every household, or the one asked for', async () => {
    mocks.dbFn.mockReturnValue(seed().db);
    expect(await getInvoiceTotalsHandler(req({ startDay: null, today: TODAY }))).toMatchObject({
      ok: true,
      outstandingCents: 5700,
      outstandingCount: 2,
    });
    expect(
      await getInvoiceTotalsHandler(req({ startDay: null, today: TODAY, kinfolkId: 'fam2' })),
    ).toMatchObject({ outstandingCents: 700, outstandingCount: 1 });
  });

  it('keeps a sandbox admin inside their own household', async () => {
    mocks.dbFn.mockReturnValue(seed().db);
    const sandbox = { testTribeId: 'fam2' };
    expect(
      await getInvoiceTotalsHandler(req({ startDay: null, today: TODAY }, sandbox)),
    ).toMatchObject({ outstandingCents: 700 });
    await expect(
      getInvoiceTotalsHandler(req({ startDay: null, today: TODAY, kinfolkId: 'fam1' }, sandbox)),
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('refuses an Auntie, a Kinfolk and nobody', async () => {
    mocks.dbFn.mockReturnValue(seed().db);
    const args = { startDay: null, today: TODAY };
    await expect(getInvoiceTotalsHandler(req(args, { role: 'auntie', auntie: true }))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(getInvoiceTotalsHandler(req(args, {}))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getInvoiceTotalsHandler(req(args, {}, null))).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('refuses a day that is not a day, and a missing window', async () => {
    mocks.dbFn.mockReturnValue(seed().db);
    for (const bad of [{ startDay: 'July 14', today: TODAY }, { startDay: null }, { today: TODAY }]) {
      await expect(getInvoiceTotalsHandler(req(bad))).rejects.toMatchObject({ code: 'invalid-argument' });
    }
  });
});
