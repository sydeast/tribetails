import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

/**
 * #2340 follow-up (operator ruling 2026-12-02, option skip): the timed overdue
 * notice and the timed payment reminder never go out for a bill the importer
 * brought over (`importRunId` on the invoice). The office can still send a
 * reminder for it by hand. Runs over the real dispatcher on one write-through
 * mock, so "nothing sent" means nothing reached the ledger or the queue.
 */
const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
vi.mock('../src/lib/resolveKinfolkUid', () => ({ resolveKinfolkUid: vi.fn().mockResolvedValue('kin-uid-1') }));

import { processOverdueInvoice, processReminderInvoice } from '../src/scheduled/invoiceRemindersCron';
import { sendInvoiceReminderHandler } from '../src/admin/sendInvoiceReminder';
import { broughtOverByLoad } from '../src/lib/importerWrite';

const NOW = Date.UTC(2026, 8, 14, 15, 0, 0);
const TODAY = '2026-09-14';
const BILL = { kinfolkId: 'fam1', invoiceNumber: 'INV-9', status: 'open', amountDue: 40, total: 40 };
const OVERDUE = { ...BILL, dueDate: '2026-09-01' };
const DUE_SOON = { ...BILL, dueDate: '2026-09-15' };
const IMPORTED = { importRunId: 'run-2026-12-02T10:00:00Z-ab12' };

type Write = { path: string; data: Record<string, unknown> };

function notices(writes: Write[], key: string): Write[] {
  return writes.filter(
    (w) =>
      (w.path.startsWith('scheduledNotifications/') || w.path.startsWith('notifications/')) && w.data.key === key,
  );
}

function adminReq(): CallableRequest<unknown> {
  return {
    data: { invoiceId: 'inv1' },
    auth: { uid: 'admin1', token: { admin: true } },
    rawRequest: {},
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

function seed(doc: Record<string, unknown>) {
  const ctx = buildDbMock({ writeThrough: true, docs: { 'invoices/inv1': doc } });
  mocks.dbFn.mockReturnValue(ctx.db);
  return ctx;
}

async function snap(ctx: ReturnType<typeof buildDbMock>) {
  return (await ctx.db.collection('invoices').doc('inv1').get()) as never;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('broughtOverByLoad', () => {
  it('reads the marker on the record', () => {
    expect(broughtOverByLoad({ importRunId: 'run-1' })).toBe(true);
    expect(broughtOverByLoad({ importRunId: '  run-1 ' })).toBe(true);
  });
  it('a missing, blank or non-string marker is not a load', () => {
    expect(broughtOverByLoad({})).toBe(false);
    expect(broughtOverByLoad({ importRunId: '' })).toBe(false);
    expect(broughtOverByLoad({ importRunId: '   ' })).toBe(false);
    expect(broughtOverByLoad({ importRunId: 42 })).toBe(false);
    expect(broughtOverByLoad(undefined)).toBe(false);
    expect(broughtOverByLoad(null)).toBe(false);
  });
});

describe('timed overdue notice', () => {
  it('an imported overdue bill gets no notice and is not stamped', async () => {
    const ctx = seed({ ...OVERDUE, ...IMPORTED });
    expect(await processOverdueInvoice(await snap(ctx), NOW, TODAY)).toBe(false);
    expect(notices(ctx.writes, 'invoice.overdue')).toHaveLength(0);
    expect(ctx.writes).toHaveLength(0);
  });

  it('a later run still sends nothing for it', async () => {
    const ctx = seed({ ...OVERDUE, ...IMPORTED });
    expect(await processOverdueInvoice(await snap(ctx), NOW, TODAY)).toBe(false);
    expect(await processOverdueInvoice(await snap(ctx), NOW + 30 * 86_400_000, '2026-10-14')).toBe(false);
    expect(ctx.writes).toHaveLength(0);
  });

  it('the same bill made in the app is still chased', async () => {
    const ctx = seed({ ...OVERDUE });
    expect(await processOverdueInvoice(await snap(ctx), NOW, TODAY)).toBe(true);
    expect(notices(ctx.writes, 'invoice.overdue')).toHaveLength(1);
  });

  it('a blank marker does not count as imported', async () => {
    const ctx = seed({ ...OVERDUE, importRunId: '' });
    expect(await processOverdueInvoice(await snap(ctx), NOW, TODAY)).toBe(true);
    expect(notices(ctx.writes, 'invoice.overdue')).toHaveLength(1);
  });
});

describe('timed payment reminder', () => {
  it('an imported bill due soon gets no reminder and is not stamped', async () => {
    const ctx = seed({ ...DUE_SOON, ...IMPORTED });
    expect(await processReminderInvoice(await snap(ctx), NOW, TODAY)).toBe(false);
    expect(notices(ctx.writes, 'invoice.reminder')).toHaveLength(0);
    expect(ctx.writes).toHaveLength(0);
  });

  it('the same bill made in the app is still reminded', async () => {
    const ctx = seed({ ...DUE_SOON });
    expect(await processReminderInvoice(await snap(ctx), NOW, TODAY)).toBe(true);
    expect(notices(ctx.writes, 'invoice.reminder')).toHaveLength(1);
  });
});

describe('the office sends by hand', () => {
  it('the reminder button still reminds about an imported bill', async () => {
    const ctx = seed({ ...OVERDUE, ...IMPORTED });
    const out = await sendInvoiceReminderHandler(adminReq());
    expect(out.sent).toBe(true);
    expect(notices(ctx.writes, 'invoice.reminder')).toHaveLength(1);
  });
});
