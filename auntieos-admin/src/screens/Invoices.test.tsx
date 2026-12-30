// @vitest-environment jsdom
import { type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Timestamp } from 'firebase/firestore';
import { type InvoiceEntry } from '../api/invoices';
import { type PagedCollection } from '../lib/usePagedCollection';

/**
 * The list is PAGED now, so this file mocks `usePagedCollection`.
 * `useCollection` stays mocked too: the household facet here, and the composer's
 * own household picker, both read the kinfolk directory through it.
 */
/**
 * The router's `Link`, rendered as the anchor it becomes. The composer's work
 * rows and the detail's linked-visits panel route to the visit's own route,
 * `/sessions/{id}` (#408, moved onto a path param by #753), and this screen is
 * unit-rendered without a router. Same stub as `Invites.test.tsx`.
 */
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    search,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    children: ReactNode;
  }) => (
    <a href={hrefOf(to, params, search)} {...rest}>
      {children}
    </a>
  ),
}));

/**
 * The href a router `Link` would produce, path params substituted first (a
 * visit's own route is `/sessions/$sessionId` since #753), then any search.
 */
function hrefOf(
  to: string,
  params?: Record<string, string>,
  search?: Record<string, string>,
): string {
  const path = Object.entries(params ?? {}).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to);
  const q = new URLSearchParams(search ?? {}).toString();
  return q === '' ? path : `${path}?${q}`;
}

const { usePagedCollection } = vi.hoisted(() => ({ usePagedCollection: vi.fn() }));
vi.mock('../lib/usePagedCollection', () => ({ usePagedCollection }));

const { useCollection, useDocById } = vi.hoisted(() => ({
  useCollection: vi.fn(),
  useDocById: vi.fn(),
}));
vi.mock('../lib/firestore', () => ({ useCollection, useDocById }));
// #1744: the detail sheet's visit rows name their KinCare off the catalog, a
// `business_settings` read; the empty catalog keeps it off the network.
// #1966: the business's Payment terms setting, unset (due on receipt).
vi.mock('../lib/useInvoiceTermsSetting', () => ({
  useInvoiceTermsSetting: () => ({ status: 'ready', paymentTerms: 'due_on_receipt', timeZone: 'America/Chicago', retry: () => {} }),
}));
vi.mock('../lib/useBookingCatalog', () => ({
  useBookingCatalog: () => ({ serviceRates: {}, serviceDurations: {}, timeBlocks: [] }),
}));

// InvoiceDetail / InvoiceCreate (now wired in, see the header comment on
// Invoices.tsx) both reach these callables. Mocked here so nothing under this
// suite ever attempts a real httpsCallable round-trip, matching the
// InvoiceCreate.test.tsx / InvoiceDetail.test.tsx convention.
const {
  createInvoice,
  createQuote,
  sendInvoiceReminder,
  markInvoicePaid,
  generateReceipt,
  recordPayment,
  getInvoiceLedger,
  listUninvoicedSessions,
  setSessionDoNotInvoice,
  previewInvoiceNotice,
  updateInvoice,
  readInvoiceFromServer,
} = vi.hoisted(() => ({
  updateInvoice: vi.fn(),
  // #1871: the server read after an edit. Never left to reach the network.
  readInvoiceFromServer: vi.fn(),
  createInvoice: vi.fn(),
  createQuote: vi.fn(),
  sendInvoiceReminder: vi.fn(),
  markInvoicePaid: vi.fn(),
  generateReceipt: vi.fn(),
  recordPayment: vi.fn(),
  // The open detail sheet reads its invoice's ledger on mount. Unmocked, every
  // row this file opened posted to production (#1138).
  getInvoiceLedger: vi.fn(),
  // The composer reads the household's un-invoiced work the moment one is
  // chosen (#408), so this screen's tests answer that read too.
  listUninvoicedSessions: vi.fn(),
  setSessionDoNotInvoice: vi.fn(),
  previewInvoiceNotice: vi.fn(),
}));
// #1872: an open invoice reads the household's account credit for its Apply
// credit box. Never left to reach the network. Refused here the way the server
// refuses someone who may not see money, so the box stays hidden and these
// tests see the detail exactly as before; InvoiceDetailApplyCredit.test.tsx and
// InvoiceApplyCredit.test.tsx cover the box itself.
vi.mock('../api/accountCredit', async () => {
  const { FirebaseError } = await import('firebase/app');
  return {
    getAccountCreditHistory: () =>
      Promise.reject(new FirebaseError('functions/permission-denied', 'Not shown in this file.')),
    applyAccountCredit: () => Promise.reject(new Error('applyAccountCredit is not expected in this file.')),
    giveAccountCredit: () => Promise.reject(new Error('giveAccountCredit is not expected in this file.')),
  };
});
vi.mock('../api/invoicesWrite', async (orig) => ({
  ...(await orig<typeof import('../api/invoicesWrite')>()),
  createInvoice,
  createQuote,
  sendInvoiceReminder,
  markInvoicePaid,
  generateReceipt,
  recordPayment,
  getInvoiceLedger,
  listUninvoicedSessions,
  setSessionDoNotInvoice,
  previewInvoiceNotice,
  updateInvoice,
}));
vi.mock('../api/invoiceServerRead', () => ({ readInvoiceFromServer }));
// #2904: the tiles read one server answer. What it counts is tested with the
// callable (functions/test/getInvoiceTotals.test.ts); here, that the screen asks
// for the right set and shows what came back.
const { getInvoiceTotals } = vi.hoisted(() => ({ getInvoiceTotals: vi.fn() }));
vi.mock('../api/invoiceTotals', () => ({ getInvoiceTotals }));

import { Invoices, fresherInvoice } from './Invoices';
import type { GetInvoiceTotalsArgs, GetInvoiceTotalsResult } from '../contracts/invoiceContracts.generated';

function fakeStamp(ms: number): Timestamp {
  return { toMillis: () => ms } as unknown as Timestamp;
}

// #1968: visit and payment days are read on the business clock.
vi.mock('../lib/useBusinessZone', () => ({ useBusinessZone: () => 'America/Chicago' }));

describe('#1871 fresherInvoice', () => {
  const at = (ms: number | null, total: number) =>
    ({ _id: 'inv1', total, ...(ms === null ? {} : { updatedAt: fakeStamp(ms) }) }) as unknown as InvoiceEntry;
  it('keeps the saved copy while the listener is older', () => {
    expect(fresherInvoice(at(1000, 25), at(2000, 1025))?.total).toBe(1025);
  });
  it('hands back to the listener once it has caught up, or moved past', () => {
    expect(fresherInvoice(at(2000, 1025), at(2000, 1025))?.total).toBe(1025);
    expect(fresherInvoice(at(3000, 1050), at(2000, 1025))?.total).toBe(1050);
  });
  it('uses whichever copy exists, and trusts the listener when the saved copy has no stamp', () => {
    expect(fresherInvoice(undefined, at(2000, 1025))?.total).toBe(1025);
    expect(fresherInvoice(at(1000, 25), undefined)?.total).toBe(25);
    expect(fresherInvoice(at(1000, 25), at(null, 1025))?.total).toBe(25);
    expect(fresherInvoice(at(null, 25), at(2000, 1025))?.total).toBe(1025);
  });
});

/** #1827: the scope and coverage sentences live in an info tip, not under a title. */
const inTip = (text: string) => (_: string, el: Element | null) =>
  el?.getAttribute('role') === 'tooltip' && (el.textContent ?? '').includes(text);

function fakeTs(iso: string): Timestamp {
  return { toDate: () => new Date(iso) } as unknown as Timestamp;
}

/**
 * Today as the screen's own `localDateIso` reads it. The screen windows on the
 * live clock, so a fixture pinned to a literal day would fall out of the default
 * "Last 7 days" the moment the calendar moved past it.
 */
function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * The default doc is a STAMPED open invoice (`status: 'open'`,
 * `editScope: 'all'`), which is what the server writes for an unpaid sent
 * bill. Per ADR-0002 the stamp arrives ON the doc; these tests hand the screen
 * stored fields and assert rendered chips/filters/totals, they never rely on
 * the screen deriving a state from the money.
 *
 * IT IS DATED TODAY, and that is not decoration. The screen windows on `date`,
 * and `invoiceWithinWindow` now re-tests every loaded row against the bound
 * because Firestore's string comparison lets free-text dates through. This mock
 * returns rows without consulting the query at all, so a fixture dated `''` was
 * being shown by a dated window that could never have returned it: real
 * Firestore drops a doc with no `date` from `orderBy('date')`, and `'' >= <day>`
 * is false. Dating the fixture makes the fixture match the query, rather than
 * making the screen accept a row it will not be handed. The blank case is
 * asserted where it belongs, under "All (archive)".
 */
function entry(over: Partial<InvoiceEntry>): InvoiceEntry {
  return {
    _id: 'inv1',
    kinfolkId: 'k1',
    kinfolkName: 'The Whitfields',
    client: '',
    invoiceNumber: '1042',
    date: todayIso(),
    dueDate: '',
    total: 40,
    amountDue: 40,
    status: 'open',
    editScope: 'all',
    sessionIds: [],
    createdAt: fakeTs('2026-07-16T09:00:00Z'),
    ...over,
  };
}

/** The server's answer for the tiles: nothing at all, unless a test says otherwise. */
function totals(over: Partial<GetInvoiceTotalsResult> = {}): GetInvoiceTotalsResult {
  return {
    ok: true,
    invoiceCount: 0,
    outstandingCents: 0,
    outstandingCount: 0,
    billedCents: 0,
    unbilledCount: 0,
    overdueCount: 0,
    worstOverdue: null,
    unreadableDueCount: 0,
    undatedCount: 0,
    archiveExcludedCount: 0,
    ...over,
  };
}

/** One stat card, by its label. */
function tile(label: string): HTMLElement {
  return screen.getByText(label, { selector: '.den-stat-label' }).closest('.den-stat') as HTMLElement;
}

/** What the screen most recently asked the totals for. */
function lastTotalsArgs(): GetInvoiceTotalsArgs {
  return getInvoiceTotals.mock.calls.at(-1)![0] as GetInvoiceTotalsArgs;
}

const loadMore = vi.fn();
const reload = vi.fn();

/** A settled first page. Overrides cover the in-flight, failed and more-to-come cases. */
function paged(
  rows: InvoiceEntry[],
  over: Partial<PagedCollection<InvoiceEntry>> = {},
): PagedCollection<InvoiceEntry> {
  return {
    state: { status: 'ready', data: rows },
    hasMore: false,
    more: { status: 'ready', data: null },
    loadMore,
    reload,
    ...over,
  };
}

/** The spec the screen most recently asked the hook for. */
function lastSpec(): { pageSize: number; order: [string, string]; filters?: [string, string, unknown][] } {
  return usePagedCollection.mock.calls.at(-1)![0] as {
    pageSize: number;
    order: [string, string];
    filters?: [string, string, unknown][];
  };
}

beforeEach(() => {
  getInvoiceTotals.mockReset().mockResolvedValue(totals());
  loadMore.mockReset();
  reload.mockReset();
  usePagedCollection.mockReset().mockReturnValue(paged([]));
  useCollection.mockReset().mockReturnValue({ status: 'ready', data: [] });
  // No deep-linked invoice unless a test says otherwise. `ready + null` is the
  // hook's settled "nothing to resolve" answer (see lib/firestore.ts), NOT a
  // miss: the screen only reads it when an id was actually passed.
  useDocById.mockReset().mockReturnValue({ status: 'ready', data: null });
  // Nothing recorded against the opened invoice: these cases are about the list
  // opening the detail, not about its money, so the ledger only has to settle.
  getInvoiceLedger.mockReset().mockImplementation(async (invoiceId: string) => ({
    invoiceId,
    payments: [],
    paidCents: 0,
    totalCents: 0,
    amountDueCents: 0,
    ledgerPayments: [],
    unlinkedKinfolkPayments: [],
    unresolvedAmountCount: 0,
    broughtOverPaidCents: 0,
    sessions: [],
    missingSessionIds: [],
    orphanSessionIds: [],
    truncated: false,
  }));
  createInvoice.mockReset();
  createQuote.mockReset();
  listUninvoicedSessions.mockReset().mockResolvedValue({
    sessions: [
      {
        sessionId: 's1',
        kinfolkId: 'kf1',
        serviceType: 'Dog walk',
        durationMinutes: 60,
        startTime: '2026-07-10T14:00:00.000Z',
        unitCents: 2500,
      },
    ],
    unpriceable: [],
    unplaceable: [],
    excluded: [],
    rateCardLoaded: true,
    scanned: 4,
    truncated: false,
  });
  setSessionDoNotInvoice.mockReset();
  previewInvoiceNotice.mockReset().mockResolvedValue({
    ok: true,
    key: 'invoice.reminder',
    hasRecipient: true,
    recipientName: 'Robin Wren',
    email: { on: true, address: 'catch@hanasamku.com' },
    sms: { on: false, address: '' },
    push: { on: false },
    disabled: null,
    householdGateLive: true,
  });
  sendInvoiceReminder.mockReset();
  markInvoicePaid.mockReset();
  generateReceipt.mockReset();
});

describe('Invoices screen', () => {
  it('renders a paged row with its invoice number, household, amount, and status chip', () => {
    usePagedCollection.mockReturnValue(paged([entry({})]));
    render(<Invoices />);
    // Scope by the row container: it's a more stable anchor than the button role
    // now that every row is one (see below).
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    expect(within(row).getByText('#1042')).toBeInTheDocument();
    expect(within(row).getByText('The Whitfields')).toBeInTheDocument();
    expect(within(row).getByText('$40.00')).toBeInTheDocument();
    expect(within(row).getByText('OPEN')).toBeInTheDocument();
  });

  it('AO-12 regression guard: a stored credit stamp renders CREDIT, never PAID', () => {
    // The precedence table that decides credit-vs-paid is asserted server-side
    // now (ADR-0002); what this list owes AO-12 is rendering the stored verdict
    // verbatim rather than second-guessing it from the money.
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'credit', editScope: 'none', amountDue: -20, total: -20 })]),
    );
    render(<Invoices />);
    expect(screen.getByText('CREDIT')).toBeInTheDocument();
    expect(screen.queryByText('PAID')).toBeNull();
  });

  it('a redeemed credit renders REDEEMED, distinctly from an unredeemed one', () => {
    // The server stamps `redeemed` itself once `creditRedeemedAt` lands; the
    // doc carries both, and the chip reads the stamp.
    usePagedCollection.mockReturnValue(
      paged([
        entry({
          status: 'redeemed',
          editScope: 'none',
          amountDue: -20,
          total: -20,
          creditRedeemedAt: fakeTs('2026-07-15T00:00:00Z'),
        }),
      ]),
    );
    render(<Invoices />);
    expect(screen.getByText('REDEEMED')).toBeInTheDocument();
  });

  it('a stamped paid invoice renders PAID', () => {
    // This used to hand the screen a blank status and assert the money-field
    // read (amountDue retired, real total) produced PAID. That derivation is
    // the server's now (ADR-0002): the doc arrives already stamped `paid`.
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'paid', editScope: 'none', amountDue: 0, total: 40 })]),
    );
    render(<Invoices />);
    expect(screen.getByText('PAID')).toBeInTheDocument();
  });

  it('a $0 invoice renders ZERO, not a fabricated PAID', () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'zero', amountDue: 0, total: 0 })]));
    render(<Invoices />);
    expect(screen.getByText('ZERO')).toBeInTheDocument();
    expect(screen.queryByText('PAID')).toBeNull();
  });

  it('#1976 a past-due open invoice shows PAST DUE and "Due <date>, now past due" instead of OPEN', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ amountDue: 40, total: 40, dueDate: '2020-01-01' })]),
    );
    render(<Invoices />);
    expect(screen.getByText('PAST DUE')).toBeInTheDocument();
    expect(screen.getByText('Due Jan 1, 2020, now past due')).toBeInTheDocument();
    expect(screen.queryByText('OPEN')).toBeNull();
    expect(screen.queryByText('OVERDUE')).toBeNull();
    expect(screen.queryByText(/days overdue/)).toBeNull();
  });

  it('#1570 an imported month-name due date in the past reads OVERDUE and counts', () => {
    // The walk's #1018: OPEN, "due July 14, 2026", and the Overdue tile read 0.
    usePagedCollection.mockReturnValue(
      paged([entry({ invoiceNumber: '1018', kinfolkName: 'Loretta', dueDate: 'July 14, 2020' })]),
    );
    render(<Invoices />);
    expect(screen.getByText('PAST DUE')).toBeInTheDocument();
    expect(screen.getByText('Due Jul 14, 2020, now past due')).toBeInTheDocument();
  });
  it('#1570 a due date that names no day is flagged on the row and counted on the Overdue card', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ unreadableDueCount: 2 }));
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'a', invoiceNumber: '1018', dueDate: '07/14/2026' }),
        entry({ _id: 'b', invoiceNumber: '1019', dueDate: 'Net 14' }),
      ]),
    );
    render(<Invoices />);
    expect(screen.getByText('due date cannot be read: "07/14/2026"')).toBeInTheDocument();
    expect(screen.getByText('due date cannot be read: "Net 14"')).toBeInTheDocument();
    expect(await screen.findByText('2 open invoices have due dates that cannot be read')).toBeInTheDocument();
    expect(screen.queryByText('all clear')).toBeNull();
  });
  it('a doc with no recognizable stamp gets the neutral chip, and matches only the All tab', async () => {
    // The deliberate fail-soft (ADR-0002 makes this doc impossible; this is
    // what renders if one appears anyway): the chip is the doc's own word,
    // claiming nothing — never an OPEN re-derived from amountDue — and the row
    // belongs to no status bucket.
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'sent' as unknown as InvoiceEntry['status'], amountDue: 40, total: 40 })]),
    );
    render(<Invoices />);
    expect(screen.getByText('SENT')).toBeInTheDocument();
    expect(screen.queryByText('OPEN')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Open' }));
    expect(screen.getByText('No open invoices in the last 7 days.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'All' }));
    expect(screen.getByText('SENT')).toBeInTheDocument();
  });

  it('a part-paid open invoice shows PART PAID rather than a bare OPEN', () => {
    // Neither paid nor untouched. "OPEN" alone hides the $20 already collected.
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'open', amountDue: 20, total: 40, paidCents: 2000 })]),
    );
    render(<Invoices />);
    expect(screen.getByText('PART PAID')).toBeInTheDocument();
    expect(screen.getByText('$20.00 of $40.00 paid, $20.00 still owed')).toBeInTheDocument();
    expect(screen.queryByText('OPEN')).toBeNull();
  });

  it('#1976 PAST DUE outranks PART PAID, and the row still says what was paid and when it was due', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'open', amountDue: 20, total: 40, paidCents: 2000, dueDate: '2020-01-01' })]),
    );
    render(<Invoices />);
    expect(screen.getByText('PAST DUE')).toBeInTheDocument();
    expect(screen.queryByText('PART PAID')).toBeNull();
    expect(screen.getByText('Due Jan 1, 2020, now past due')).toBeInTheDocument();
    expect(screen.getByText('$20.00 of $40.00 paid, $20.00 still owed')).toBeInTheDocument();
  });

  it('does NOT invent a part-paid chip from total minus amountDue', () => {
    // No paidCents on the doc means no record of a payment, so no claim of one.
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open', amountDue: 20, total: 40 })]));
    render(<Invoices />);
    expect(screen.queryByText('PART PAID')).toBeNull();
    expect(screen.getByText('OPEN')).toBeInTheDocument();
  });

  it('every row is a real interactive button (InvoiceDetail is wired in now, no more static placeholder)', () => {
    usePagedCollection.mockReturnValue(paged([entry({})]));
    render(<Invoices />);
    expect(screen.getByRole('button', { name: /1042/i })).toBeInTheDocument();
  });

  it('clicking a row opens InvoiceDetail for that invoice', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'inv-42' })]));
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /1042/i }));
    expect(await screen.findByRole('heading', { name: /invoice #1042/i })).toBeInTheDocument();
    // Scoped: "The Whitfields" also appears in the row underneath the dialog.
    expect(within(screen.getByRole('dialog')).getByText('The Whitfields')).toBeInTheDocument();
    // The sheet reads the ledger of THAT invoice, not another row's.
    expect(getInvoiceLedger).toHaveBeenCalledWith('inv-42');
  });

  /**
   * Mark 10 of the 2026-08-17 walk. The list normalizes its rows through
   * `normalizeInvoice` before rendering them; the detail sheet was handed the
   * RAW document out of the same page, so one screen's two halves disagreed
   * about the same invoice. On test-kinfolk-001-invoice-open, whose `client`
   * and `invoiceNumber` are simply absent, that reached the server as
   * `{"client":null,"invoiceNumber":null}` and `recordPayment` answered 400.
   * Both fields are optional on the contract. Neither may be null.
   */
  it('hands the detail sheet a normalized invoice, so an absent field never leaves as null', async () => {
    markInvoicePaid.mockResolvedValue({
      paymentId: 'pay1',
      state: 'settled' as const,
      totalCents: 4000,
      paidCents: 4000,
      amountDueCents: 0,
      overpaidCents: 0,
    });
    recordPayment.mockResolvedValue({ ok: true, confirmationEmailSent: false, creditedToAccountCents: 0 });
    // #1566: the record-payment dialog stops the applied part at the ledger's
    // balance, so the ledger has to agree this $40 invoice still owes $40.
    getInvoiceLedger.mockImplementation(async (invoiceId: string) => ({
      invoiceId,
      payments: [],
      paidCents: 0,
      totalCents: 4000,
      amountDueCents: 4000,
      ledgerPayments: [],
      unlinkedKinfolkPayments: [],
      unresolvedAmountCount: 0,
    broughtOverPaidCents: 0,
      sessions: [],
      missingSessionIds: [],
      orphanSessionIds: [],
      truncated: false,
    }));
    usePagedCollection.mockReturnValue(
      paged([
        entry({
          _id: 'inv-42',
          client: null as unknown as string,
          invoiceNumber: null as unknown as string,
        }),
      ]),
    );
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /the whitfields/i }));
    await screen.findByRole('dialog');
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(dialog.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalled());
    const [args] = recordPayment.mock.calls[0] as [Record<string, unknown>];
    expect(args['client']).toBe('');
    expect(args['invoiceNumber']).toBe('');
    expect(Object.entries(args).filter(([, v]) => v === null)).toEqual([]);
  });
  describe('#1569: the list follows what the sheet changes', () => {
    /** The open sheet's live document, answered only for the id it was opened on. */
    function liveDoc(doc: InvoiceEntry) {
      useDocById.mockImplementation((_col: string, id: string | null) =>
        id === doc._id ? { status: 'ready', data: doc } : { status: 'ready', data: null },
      );
    }
    it('an edit in the open sheet moves the row and the Billed total, and closing re-reads the page', async () => {
      getInvoiceTotals
        .mockResolvedValueOnce(totals({ billedCents: 4300 }))
        .mockResolvedValue(totals({ billedCents: 7850 }));
      usePagedCollection.mockReturnValue(paged([entry({ total: 43, amountDue: 43 })]));
      liveDoc(entry({ total: 78.5, amountDue: 78.5 }));
      render(<Invoices />);
      expect(await within(tile('Billed total')).findByText('$43.00')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /1042/i }));
      await screen.findByRole('dialog');
      // The walk: $43.00 edited to $78.50. The total behind the sheet moves now.
      expect(await within(tile('Billed total')).findByText('$78.50')).toBeInTheDocument();
      expect(reload).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: /close/i }));
      expect(reload).toHaveBeenCalledTimes(1);
    });
    it('#1871: after Save changes the sheet and the row show the saved figures with no listener update', async () => {
      // The walk: Qty 1 at $25.00 edited to Qty 41. The listener never delivers
      // the edit here, which is what 15 to 25 seconds of lag looks like to a test.
      getInvoiceTotals
        .mockResolvedValueOnce(totals({ billedCents: 2500 }))
        .mockResolvedValue(totals({ billedCents: 102500 }));
      const before = entry({ total: 25, amountDue: 25, updatedAt: fakeStamp(1000) } as Partial<InvoiceEntry>);
      usePagedCollection.mockReturnValue(paged([before]));
      liveDoc(before);
      updateInvoice.mockResolvedValue({ subtotalCents: 102500, totalCents: 102500, amountDueCents: 102500 });
      let answer: (doc: InvoiceEntry) => void = () => undefined;
      readInvoiceFromServer.mockImplementation(
        () =>
          new Promise<InvoiceEntry>((resolve) => {
            answer = resolve;
          }),
      );
      render(<Invoices />);
      await userEvent.click(screen.getByRole('button', { name: /1042/i }));
      const sheet = await screen.findByRole('dialog');
      await userEvent.click(within(sheet).getByRole('button', { name: /^edit$/i }));
      await userEvent.type(within(sheet).getByLabelText('Invoice address'), '12 Elm St');
      await userEvent.click(within(sheet).getByRole('button', { name: /save changes/i }));
      await waitFor(() => expect(readInvoiceFromServer).toHaveBeenCalledWith('inv1'));
      // Saved but not yet re-read: the sheet does not say "Done" over old figures.
      expect(within(sheet).queryByText('Invoice updated.')).toBeNull();
      answer(
        entry({ total: 1025, amountDue: 1025, address: '12 Elm St', updatedAt: fakeStamp(2000) } as Partial<InvoiceEntry>),
      );
      expect(await within(sheet).findByText('Invoice updated.')).toBeInTheDocument();
      expect(await within(tile('Billed total')).findByText('$1,025.00')).toBeInTheDocument();
    });
    it('#1871: a failed re-read says the save landed without calling the old figures updated', async () => {
      usePagedCollection.mockReturnValue(paged([entry({ total: 25, amountDue: 25 })]));
      liveDoc(entry({ total: 25, amountDue: 25 }));
      updateInvoice.mockResolvedValue({ subtotalCents: 2500, totalCents: 2500, amountDueCents: 2500 });
      readInvoiceFromServer.mockResolvedValue(null);
      render(<Invoices />);
      await userEvent.click(screen.getByRole('button', { name: /1042/i }));
      const sheet = await screen.findByRole('dialog');
      await userEvent.click(within(sheet).getByRole('button', { name: /^edit$/i }));
      await userEvent.type(within(sheet).getByLabelText('Invoice address'), '12 Elm St');
      await userEvent.click(within(sheet).getByRole('button', { name: /save changes/i }));
      expect(await within(sheet).findByText('Invoice saved. Close and reopen it to see the new figures.')).toBeInTheDocument();
      expect(within(sheet).queryByText('Invoice updated.')).toBeNull();
    });
    it('a send seen by the live copy re-reads the page on close', async () => {
      usePagedCollection.mockReturnValue(paged([entry({ status: 'draft', editScope: 'all' })]));
      liveDoc(entry({ status: 'open' }));
      render(<Invoices />);
      await userEvent.click(screen.getByRole('button', { name: /1042/i }));
      await screen.findByRole('dialog');
      await userEvent.click(screen.getByRole('button', { name: /close/i }));
      expect(reload).toHaveBeenCalledTimes(1);
    });
    it('an untouched sheet closes without a re-read, so the list keeps its place', async () => {
      usePagedCollection.mockReturnValue(paged([entry({})]));
      liveDoc(entry({}));
      render(<Invoices />);
      await userEvent.click(screen.getByRole('button', { name: /1042/i }));
      await screen.findByRole('dialog');
      await userEvent.click(screen.getByRole('button', { name: /close/i }));
      expect(reload).not.toHaveBeenCalled();
      expect(getInvoiceTotals).toHaveBeenCalledTimes(1);
    });
    it('a created invoice re-reads the page at once, so it joins the list and its totals', async () => {
      createInvoice.mockResolvedValue({ invoiceId: 'inv-new' });
      usePagedCollection.mockReturnValue(paged([entry({ _id: 'someone-else' })]));
      useDocById.mockReturnValue({
        status: 'ready',
        data: entry({ _id: 'inv-new', invoiceNumber: '1043', status: 'draft' }),
      });
      useCollection.mockReturnValue({
        status: 'ready',
        data: [{ _id: 'kf1', firstName: 'Pat', lastName: 'Whitfield' }],
      });
      render(<Invoices />);
      await userEvent.click(screen.getByRole('button', { name: /^new invoice$/i }));
      await screen.findByRole('heading', { name: 'New invoice' });
      const composer = screen.getByRole('dialog');
      await userEvent.selectOptions(within(composer).getByLabelText('Household'), 'kf1');
      await screen.findByRole('checkbox');
      await userEvent.click(screen.getByRole('button', { name: /create invoice for 1 visit/i }));
      await screen.findByRole('dialog');
      expect(reload).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(getInvoiceTotals).toHaveBeenCalledTimes(2));
    });
  });
  it('closing InvoiceDetail returns to the list', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'inv-42' })]));
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /1042/i }));
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('New invoice opens InvoiceCreate in invoice mode', async () => {
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /^new invoice$/i }));
    expect(await screen.findByRole('heading', { name: 'New invoice' })).toBeInTheDocument();
  });

  // #408: creating an invoice used to close the dialog and leave the operator
  // on a list that, in the default 7-day window, often does not contain what
  // they just made. The new invoice opens instead, which is where its assigned
  // number, its Draft status, the work it bills and the Send action all are.
  it('opens the invoice it just created, rather than dropping back on the list', async () => {
    createInvoice.mockResolvedValue({ invoiceId: 'inv-new' });
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'someone-else' })]));
    useDocById.mockReturnValue({
      status: 'ready',
      data: entry({ _id: 'inv-new', invoiceNumber: 'INV-2026-0001', status: 'draft' }),
    });
    useCollection.mockReturnValue({
      status: 'ready',
      data: [{ _id: 'kf1', firstName: 'Pat', lastName: 'Whitfield' }],
    });
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /^new invoice$/i }));
    await screen.findByRole('heading', { name: 'New invoice' });
    // Scoped to the composer: the list's own household facet carries the same
    // label, and picking THAT one would filter the list rather than answer the
    // composer's only question.
    const composer = screen.getByRole('dialog');
    await userEvent.selectOptions(within(composer).getByLabelText('Household'), 'kf1');
    await screen.findByRole('checkbox');
    await userEvent.click(screen.getByRole('button', { name: /create invoice for 1 visit/i }));
    const detail = await screen.findByRole('dialog');
    expect(within(detail).getByText(/INV-2026-0001/)).toBeInTheDocument();
    expect(useDocById).toHaveBeenCalledWith('invoices', 'inv-new');
    // #1511: a draft invoice claims no send, so there is no app-only line.
    expect(screen.queryByText(/in the app only/i)).toBeNull();
  });

  it('#1511: a quote the composer sent in the app only says so, in a warning, over the opened quote', async () => {
    createQuote.mockResolvedValue({ invoiceId: 'q-new', appOnly: true });
    usePagedCollection.mockReturnValue(paged([]));
    useDocById.mockReturnValue({
      status: 'ready',
      data: entry({ _id: 'q-new', invoiceNumber: 'Q-2026-0001', status: 'quote' }),
    });
    useCollection.mockReturnValue({
      status: 'ready',
      data: [{ _id: 'kf1', firstName: 'Pat', lastName: 'Whitfield' }],
    });
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /^new invoice$/i }));
    await screen.findByRole('heading', { name: 'New invoice' });
    const composer = screen.getByRole('dialog');
    await userEvent.selectOptions(within(composer).getByLabelText('What is this'), 'quote');
    await userEvent.selectOptions(within(composer).getByLabelText('Household'), 'kf1');
    await screen.findByRole('checkbox');
    await userEvent.click(within(composer).getByRole('switch', { name: /send to kinfolk now/i }));
    await userEvent.click(screen.getByRole('button', { name: /create quote for 1 visit/i }));
    expect(
      await screen.findByText('Quote created and sent in the app only. Email and text are off for this household.'),
    ).toBeInTheDocument();
    const banner = screen.getByText('Done, but not all of it').closest('[data-tone]');
    expect(banner).toHaveAttribute('data-tone', 'warning');
  });

  it('#1511: a quote sent by a channel, or from an older server, shows no app-only line', async () => {
    createQuote.mockResolvedValue({ invoiceId: 'q-new' });
    usePagedCollection.mockReturnValue(paged([]));
    useDocById.mockReturnValue({
      status: 'ready',
      data: entry({ _id: 'q-new', invoiceNumber: 'Q-2026-0001', status: 'quote' }),
    });
    useCollection.mockReturnValue({
      status: 'ready',
      data: [{ _id: 'kf1', firstName: 'Pat', lastName: 'Whitfield' }],
    });
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /^new invoice$/i }));
    await screen.findByRole('heading', { name: 'New invoice' });
    const composer = screen.getByRole('dialog');
    await userEvent.selectOptions(within(composer).getByLabelText('What is this'), 'quote');
    await userEvent.selectOptions(within(composer).getByLabelText('Household'), 'kf1');
    await screen.findByRole('checkbox');
    await userEvent.click(within(composer).getByRole('switch', { name: /send to kinfolk now/i }));
    await userEvent.click(screen.getByRole('button', { name: /create quote for 1 visit/i }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(createQuote).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/in the app only/i)).toBeNull();
  });
  // #408: there is no second button. A quote is an invoice in QUOTE status,
  // which is what the status filters above have always said, so the kind is
  // chosen inside the composer once a household is in front of the operator.
  it('offers ONE composer, and the quote kind is chosen inside it', async () => {
    render(<Invoices />);
    expect(screen.queryByRole('button', { name: /^new quote$/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^new invoice$/i }));
    await screen.findByRole('heading', { name: 'New invoice' });
    await userEvent.selectOptions(screen.getByLabelText('What is this'), 'quote');
    expect(await screen.findByRole('heading', { name: 'New quote' })).toBeInTheDocument();
  });

  // The landing half of the Notifications feed's "Create quote" (issue #20).
  // The feed navigates to /invoices?composeQuoteForKinfolkId=<id>; the router
  // turns that search param into this prop.
  it('composeQuoteForKinfolkId opens the quote composer seeded with that household', async () => {
    useCollection.mockReturnValue({
      status: 'ready',
      data: [{ _id: 'k9', firstName: 'Dana', lastName: 'Ruiz' }],
    });
    render(<Invoices composeQuoteForKinfolkId="k9" />);
    expect(await screen.findByRole('heading', { name: 'New quote' })).toBeInTheDocument();
    // Two "Household" comboboxes exist now (the list facet and the composer's
    // own picker), so this is scoped to the dialog.
    expect(
      within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Household' }),
    ).toHaveValue('k9');
  });

  it('opens no composer without the seed', () => {
    render(<Invoices />);
    expect(screen.queryByRole('heading', { name: 'New quote' })).toBeNull();
  });

  it('initialInvoiceId opens that invoice detail on mount', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'inv1' })]));
    render(<Invoices initialInvoiceId="inv1" />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // ISSUE #389, the invoice half. The walk's notification pointed at an invoice
  // 46 days old; the screen resolved deep links by find-in-loaded-page and the
  // window defaults to 7 days, so Open produced the LIST plus a red banner
  // rather than the record. The record is read BY ID now, so no filter of this
  // screen's can hide it.
  it('opens an invoice dated OUTSIDE the default window, which the loaded page never holds', async () => {
    // The page holds a different invoice entirely: what the toolbar is showing
    // has nothing to do with what the link resolves to.
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'someone-else' })]));
    useDocById.mockReturnValue({
      status: 'ready',
      data: entry({ _id: 'inv-from-2019', invoiceNumber: '0007', date: '2019-04-02' }),
    });
    render(<Invoices initialInvoiceId="inv-from-2019" />);
    const detail = await screen.findByRole('dialog');
    expect(within(detail).getByText(/0007/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    // And it asked for the right document, in the right collection.
    expect(useDocById).toHaveBeenCalledWith('invoices', 'inv-from-2019');
  });

  // #1113: the list rows are a one-shot read, so an open sheet built from one
  // never showed what the server wrote after it opened (the open payment links
  // line). The sheet follows the live by-id read once it has arrived.
  it('shows what the live read of the open invoice says over the stale list row', async () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ _id: 'inv1', status: 'paid', amountDue: 0 })]),
    );
    useDocById.mockReturnValue({
      status: 'ready',
      data: entry({
        _id: 'inv1',
        status: 'paid',
        amountDue: 0,
        checkoutSweep: { expiredIds: ['cs_a'], failed: [] },
      }),
    });
    render(<Invoices initialInvoiceId="inv1" />);
    const detail = await screen.findByRole('dialog');
    expect(within(detail).getByText('Open payment links closed (1)')).toBeInTheDocument();
  });
  it('says the invoice is gone when the by-id read finds nothing, instead of opening nothing', () => {
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'someone-else' })]));
    useDocById.mockReturnValue({ status: 'ready', data: null });
    render(<Invoices initialInvoiceId="inv-deleted" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The invoice this link points at is no longer available.',
    );
  });

  it('does not flash the miss banner while the by-id read is still in flight', () => {
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'someone-else' })]));
    useDocById.mockReturnValue({ status: 'loading' });
    render(<Invoices initialInvoiceId="inv-slow" />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Opening the invoice this link points at/)).toHaveAttribute('role', 'status');
  });

  it('surfaces a failed by-id read as an error with a retry, not as a missing invoice', async () => {
    const retry = vi.fn();
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'someone-else' })]));
    useDocById.mockReturnValue({ status: 'error', message: 'network down', retry });
    render(<Invoices initialInvoiceId="inv-unreadable" />);
    expect(screen.getByRole('alert')).toHaveTextContent('network down');
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(retry).toHaveBeenCalled();
  });

  it('drops that notice once the operator closes the link, rather than nagging', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'inv1' })]));
    render(<Invoices initialInvoiceId="inv1" />);
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Invoices screen: the date window', () => {
  it('defaults to the last 7 days and asks the server for exactly that', () => {
    render(<Invoices />);
    expect(screen.getByRole('tab', { name: 'Last 7 days' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(lastSpec().filters?.map((f) => [f[0], f[1]])).toEqual([['date', '>=']]);
  });

  it('windows on `date`, NOT on the Timestamp `createdAt`', () => {
    // The failure this pins: Firestore orders every timestamp before every
    // string, so a string bound on the Timestamp `createdAt` matches nothing and
    // empties the screen without erroring.
    render(<Invoices />);
    expect(lastSpec().order[0]).toBe('date');
    expect(lastSpec().filters?.[0]?.[0]).toBe('date');
  });

  it('bounds on a plain YYYY-MM-DD day, which is the shape the field holds', () => {
    render(<Invoices />);
    expect(String(lastSpec().filters?.[0]?.[2])).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('drops the predicate entirely for All (archive), never widening to an always-true one', async () => {
    render(<Invoices />);
    await userEvent.click(screen.getByRole('tab', { name: 'All (archive)' }));
    expect(lastSpec().filters).toBeUndefined();
  });

  it('#2005: opens on the window it is handed, and reports a window change so the address keeps it', async () => {
    const onRangeChange = vi.fn();
    render(<Invoices initialRange="all" onRangeChange={onRangeChange} />);
    expect(lastSpec().filters).toBeUndefined();
    expect(screen.getByRole('tab', { name: 'All (archive)' })).toHaveAttribute('aria-selected', 'true');

    await userEvent.click(screen.getByRole('tab', { name: 'Last 30 days' }));
    expect(onRangeChange).toHaveBeenLastCalledWith('30d');
  });

  it('names the WINDOW in the empty state, never the books', () => {
    render(<Invoices />);
    expect(screen.getByText('No invoices in the last 7 days.')).toBeInTheDocument();
    expect(screen.queryByText(/no invoices on the books/i)).toBeNull();
  });

  it('warns that an undated invoice is only reachable under All (archive)', () => {
    render(<Invoices />);
    expect(
      screen.getByText(/Invoices with no date appear only under All \(archive\)\./),
    ).toBeInTheDocument();
  });

  it('drops that warning once All (archive) is the window, where undated rows do appear', async () => {
    render(<Invoices />);
    await userEvent.click(screen.getByRole('tab', { name: 'All (archive)' }));
    expect(screen.queryByText(/Invoices with no date appear only/)).toBeNull();
  });

  // THE BUG THIS WINDOW HAD. `where('date','>=',<day>)` is a STRING comparison
  // in UTF-8 byte order, and every letter outranks every digit, so a stored
  // "Feb 12, 2026" satisfied every ISO cutoff and sorted above every real date.
  // Last 7 days was showing invoices from months ago, at the top of the list.
  it('does not show a row whose stored date is free text, whatever the server returned', () => {
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'good', invoiceNumber: 'GOOD' }),
        entry({ _id: 'legacy', invoiceNumber: 'LEGACY', date: 'Feb 12, 2026' }),
      ]),
    );
    render(<Invoices />);
    expect(screen.getByText('#GOOD')).toBeInTheDocument();
    expect(screen.queryByText('#LEGACY')).toBeNull();
  });

  it('says how many invoices no window can place, from the server and not from this page', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ undatedCount: 14 }));
    usePagedCollection.mockReturnValue(paged([entry({ _id: 'good' })], { hasMore: true }));
    render(<Invoices />);
    expect(await screen.findByText(/14 invoices with no real date were left out of this window/)).toBeInTheDocument();
    // #1827: and the count stays on screen as the panel's value.
    expect(screen.getByText('1 loaded so far · 14 with no real date left out')).toBeInTheDocument();
  });

  it('does not call an imported date outside the window "no real date"', async () => {
    // The walk's 14: "Feb 12, 2026" names a day, that day is outside the last 7
    // days, and the screen counted it as an invoice with no date.
    usePagedCollection.mockReturnValue(
      paged([entry({ _id: 'good' }), entry({ _id: 'legacy', date: 'Feb 12, 2026' })]),
    );
    render(<Invoices />);
    await screen.findByText(/No invoices in the last 7 days are counted|These totals cover/);
    expect(screen.queryByText(/no real date/)).toBeNull();
  });

  it('drops nothing under All (archive), where there is no window to fall outside of', async () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ _id: 'legacy', invoiceNumber: 'LEGACY', date: 'Feb 12, 2026' })]),
    );
    render(<Invoices />);
    await userEvent.click(screen.getByRole('tab', { name: 'All (archive)' }));
    expect(screen.getByText('#LEGACY')).toBeInTheDocument();
  });
});

describe('Invoices screen: the household facet composes with the window', () => {
  it('offers the whole household directory rather than only the loaded invoices', () => {
    useCollection.mockReturnValue({
      status: 'ready',
      data: [{ _id: 'k9', firstName: 'Dana', lastName: 'Ruiz' }],
    });
    render(<Invoices />);
    const select = screen.getByLabelText('Household');
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'All households',
      'Dana Ruiz',
    ]);
  });

  it('sends the facet and the window together, in the deployed index order', async () => {
    useCollection.mockReturnValue({
      status: 'ready',
      data: [{ _id: 'k9', firstName: 'Dana', lastName: 'Ruiz' }],
    });
    render(<Invoices />);
    await userEvent.selectOptions(screen.getByLabelText('Household'), 'k9');

    const filters = lastSpec().filters ?? [];
    expect(filters.map((f) => [f[0], f[1]])).toEqual([
      ['kinfolkId', '=='],
      ['date', '>='],
    ]);
    expect(filters[0]?.[2]).toBe('k9');
  });

  it('says so when the household list itself failed, rather than offering an empty dropdown', () => {
    useCollection.mockReturnValue({ status: 'error', message: 'permission-denied' });
    render(<Invoices />);
    expect(screen.getByText(/Household list unavailable: permission-denied/)).toBeInTheDocument();
  });
});

describe('Invoices screen: archived invoices are excluded by default', () => {
  const mixed = [
    entry({ _id: 'live', invoiceNumber: 'LIVE' }),
    entry({ _id: 'gone', invoiceNumber: 'GONE', archivedAt: fakeTs('2026-07-20T00:00:00Z') }),
  ];

  it('sends NO archivedAt predicate to the server, which would return zero rows', () => {
    // STILL TRUE NOW THAT 5.1 ACTUALLY WRITES THE FIELD, which is the whole
    // reason to keep this test rather than retire it. `archiveInvoice` stamping
    // new archives does not retroactively give `archivedAt` to the invoices
    // already in the collection, and Firestore `== null` matches only documents
    // that HAVE the field, so a server-side exclusion would silently empty the
    // screen across essentially the whole collection. It needs a backfill first.
    render(<Invoices />);
    expect((lastSpec().filters ?? []).map((f) => f[0])).not.toContain('archivedAt');
  });

  it('hides an archived invoice from the list without hiding that it did so', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ invoiceCount: 1, archiveExcludedCount: 1 }));
    usePagedCollection.mockReturnValue(paged(mixed));
    render(<Invoices />);
    expect(screen.getByText('#LIVE')).toBeInTheDocument();
    expect(screen.queryByText('#GONE')).toBeNull();
    expect(
      await screen.findByText(
        inTip('These totals cover the 1 invoice in the last 7 days. 1 archived invoice excluded.'),
      ),
    ).toBeInTheDocument();
  });

  it('asks for the totals with the same archive choice as the list', async () => {
    render(<Invoices />);
    expect(lastTotalsArgs().archived).toBe('exclude');
    await userEvent.selectOptions(screen.getByLabelText('Archived'), '');
    expect(lastTotalsArgs().archived).toBe('include');
    await userEvent.selectOptions(screen.getByLabelText('Archived'), 'only');
    expect(lastTotalsArgs().archived).toBe('only');
  });

  it('includes them on request', async () => {
    usePagedCollection.mockReturnValue(paged(mixed));
    render(<Invoices />);
    await userEvent.selectOptions(screen.getByLabelText('Archived'), '');
    expect(screen.getByText('#LIVE')).toBeInTheDocument();
    expect(screen.getByText('#GONE')).toBeInTheDocument();
  });

  it('isolates them on request, so an archived invoice is never unreachable', async () => {
    usePagedCollection.mockReturnValue(paged(mixed));
    render(<Invoices />);
    await userEvent.selectOptions(screen.getByLabelText('Archived'), 'only');
    expect(screen.getByText('#GONE')).toBeInTheDocument();
    expect(screen.queryByText('#LIVE')).toBeNull();
  });

  it('says nothing about exclusions when there were none', () => {
    usePagedCollection.mockReturnValue(paged([entry({})]));
    render(<Invoices />);
    expect(screen.queryByText(/archived invoice/)).toBeNull();
  });
});

describe('Invoices screen: status tabs, search and the window all compose', () => {
  const three = [
    entry({ _id: 'a', invoiceNumber: 'A', status: 'draft', kinfolkName: 'The Bakers' }),
    entry({ _id: 'b', invoiceNumber: 'B', status: 'open', amountDue: 40, total: 40, kinfolkName: 'The Bakers' }),
    entry({ _id: 'c', invoiceNumber: 'C', status: 'draft', kinfolkName: 'The Chens' }),
  ];

  it('filter tabs narrow the visible rows without hiding the others behind a false empty', async () => {
    usePagedCollection.mockReturnValue(paged(three));
    render(<Invoices />);
    expect(screen.getByText('#A')).toBeInTheDocument();
    expect(screen.getByText('#B')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Draft' }));
    expect(screen.getByText('#A')).toBeInTheDocument();
    expect(screen.queryByText('#B')).toBeNull();
  });

  it('search narrows by number, household and client over the LOADED rows', async () => {
    usePagedCollection.mockReturnValue(paged(three));
    render(<Invoices />);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search invoices' }), 'chens');
    expect(screen.getByText('#C')).toBeInTheDocument();
    expect(screen.queryByText('#A')).toBeNull();
  });

  it('a tab and a search apply together rather than one replacing the other', async () => {
    usePagedCollection.mockReturnValue(paged(three));
    render(<Invoices />);
    await userEvent.click(screen.getByRole('tab', { name: 'Draft' }));
    await userEvent.type(screen.getByRole('searchbox'), 'bakers');
    expect(document.querySelectorAll('.invoices__row')).toHaveLength(1);
    expect(screen.getByText('#A')).toBeInTheDocument();
  });

  it('shows a "nothing matches" hint (not the window empty state) when a filter excludes every row', async () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'open', amountDue: 40, total: 40 })]),
    );
    render(<Invoices />);
    await userEvent.click(screen.getByRole('tab', { name: 'Draft' }));
    expect(screen.getByText('No draft invoices in the last 7 days.')).toBeInTheDocument();
    expect(screen.queryByText('No invoices in the last 7 days.')).toBeNull();
    // #2008: the next step is offered where the list was.
    await userEvent.click(screen.getByRole('button', { name: 'Search all dates' }));
    expect(screen.getByText('No draft invoices in the full date range.')).toBeInTheDocument();
  });
  it('#2008: a search that matches nothing names the search and offers to clear it', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open', amountDue: 40, total: 40 })]));
    render(<Invoices />);
    await userEvent.type(screen.getByRole('searchbox'), 'nobody');
    expect(screen.getByText('No invoices match "nobody" in the last 7 days.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.queryByText(/No invoices match/)).toBeNull();
  });
});

describe('Invoices screen: the seven status tabs (same fixture and expectations as Android and desktop)', () => {
  const fixture = [
    entry({ _id: 'q', invoiceNumber: 'Q', status: 'quote', dueDate: '2000-01-01' }),
    entry({ _id: 'd', invoiceNumber: 'D', status: 'draft', dueDate: '2000-01-01' }),
    entry({ _id: 'x', invoiceNumber: 'X', status: 'cancelled', dueDate: '2000-01-01' }),
    entry({ _id: 'cr', invoiceNumber: 'CR', status: 'credit' }),
    entry({ _id: 'rd', invoiceNumber: 'RD', status: 'redeemed' }),
    entry({ _id: 'p', invoiceNumber: 'P', status: 'paid', dueDate: '2000-01-01' }),
    entry({ _id: 'z', invoiceNumber: 'Z', status: 'zero' }),
    entry({ _id: 'o', invoiceNumber: 'O', status: 'open', dueDate: '2999-01-01' }),
    entry({ _id: 'od', invoiceNumber: 'OD', status: 'open', dueDate: '2000-01-01' }),
    entry({ _id: 'u', invoiceNumber: 'U', status: 'sent' as unknown as InvoiceEntry['status'] }),
  ];
  const expected: Record<string, string[]> = {
    All: ['Q', 'D', 'X', 'CR', 'RD', 'P', 'Z', 'O', 'OD', 'U'],
    Open: ['O', 'OD'],
    Overdue: ['OD'],
    Paid: ['P'],
    Draft: ['D'],
    Quote: ['Q'],
    Credit: ['CR', 'RD'],
  };
  it('offers exactly All, Open, Overdue, Paid, Draft, Quote, Credit in that order', () => {
    usePagedCollection.mockReturnValue(paged(fixture));
    render(<Invoices />);
    const names = screen
      .getAllByRole('tab')
      .map((t) => t.textContent ?? '')
      .filter((n) => Object.keys(expected).includes(n));
    expect(names).toEqual(Object.keys(expected));
  });
  it.each(Object.entries(expected))('the %s tab shows exactly its members', async (tab, members) => {
    usePagedCollection.mockReturnValue(paged(fixture));
    render(<Invoices />);
    await userEvent.click(screen.getByRole('tab', { name: tab }));
    const shown = fixture
      .map((e) => e.invoiceNumber)
      .filter((n) => screen.queryByText(`#${n}`) !== null);
    expect(shown).toEqual(members);
  });
});
describe('Invoices screen: a status tab asks the server for its own invoices (#2899)', () => {
  it.each([
    ['Open', ['status', '==', 'open']],
    ['Overdue', ['status', '==', 'open']],
    ['Paid', ['status', '==', 'paid']],
    ['Draft', ['status', '==', 'draft']],
    ['Quote', ['status', '==', 'quote']],
    ['Credit', ['status', 'in', ['credit', 'redeemed']]],
  ])('%s', async (tab, predicate) => {
    const onFilterChange = vi.fn();
    render(<Invoices initialRange="all" onFilterChange={onFilterChange} />);
    expect(lastSpec().filters).toBeUndefined();
    await userEvent.click(screen.getByRole('tab', { name: tab }));
    expect(lastSpec().filters).toEqual([predicate]);
    expect(onFilterChange).toHaveBeenLastCalledWith(tab.toLowerCase());
  });

  it('opens on the tab it is handed, and keeps the tabs while that tab loads', () => {
    usePagedCollection.mockReturnValue(paged([], { state: { status: 'loading' } }));
    render(<Invoices initialRange="all" initialFilter="open" />);
    expect(lastSpec().filters).toEqual([['status', '==', 'open']]);
    expect(screen.getByRole('tab', { name: 'Open' })).toHaveAttribute('aria-selected', 'true');
  });

  it('a tab with nothing in it says so by name, not as an empty window', () => {
    render(<Invoices initialRange="all" initialFilter="open" />);
    expect(screen.getByText('No open invoices in the full date range.')).toBeInTheDocument();
  });

  it('changing tab does not change what the totals are about', async () => {
    render(<Invoices />);
    await userEvent.click(screen.getByRole('tab', { name: 'Paid' }));
    expect(getInvoiceTotals).toHaveBeenCalledTimes(1);
  });
});
describe('Invoices screen: the totals say what they cover', () => {
  it('#2904 shows the same totals before and after Load more', async () => {
    // The walk: $6,495.75 billed under All (archive), $12,555.75 after Load more.
    getInvoiceTotals.mockResolvedValue(
      totals({ invoiceCount: 60, billedCents: 1255575, outstandingCents: 19600, outstandingCount: 2 }),
    );
    usePagedCollection.mockReturnValue(paged([entry({ total: 6495.75 })], { hasMore: true }));
    const { rerender } = render(<Invoices initialRange="all" />);
    expect(await within(tile('Billed total')).findByText('$12,555.75')).toBeInTheDocument();
    expect(within(tile('Outstanding')).getByText('$196.00')).toBeInTheDocument();
    expect(screen.getByText('1 loaded so far')).toBeInTheDocument();

    usePagedCollection.mockReturnValue(paged([entry({ total: 6495.75 }), entry({ _id: 'b', total: 6060 })]));
    rerender(<Invoices initialRange="all" />);
    expect(within(tile('Billed total')).getByText('$12,555.75')).toBeInTheDocument();
    expect(getInvoiceTotals).toHaveBeenCalledTimes(1);
  });

  it('asks for the window and the household on screen, by day', async () => {
    useCollection.mockReturnValue({ status: 'ready', data: [{ _id: 'k9', firstName: 'Dana', lastName: 'Ruiz' }] });
    render(<Invoices />);
    expect(lastTotalsArgs().startDay).toBe(lastSpec().filters?.[0]?.[2]);
    expect(lastTotalsArgs().today).toBe(todayIso());
    expect(lastTotalsArgs()).not.toHaveProperty('kinfolkId');
    await userEvent.selectOptions(screen.getByLabelText('Household'), 'k9');
    await userEvent.click(screen.getByRole('tab', { name: 'All (archive)' }));
    expect(lastTotalsArgs()).toMatchObject({ startDay: null, kinfolkId: 'k9' });
  });

  it('never shows one window the total of another while the new one loads', async () => {
    getInvoiceTotals
      .mockResolvedValueOnce(totals({ billedCents: 4000 }))
      .mockReturnValue(new Promise(() => undefined));
    render(<Invoices />);
    expect(await within(tile('Billed total')).findByText('$40.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Last 30 days' }));
    expect(within(tile('Billed total')).queryByText('$40.00')).toBeNull();
    expect(within(tile('Billed total')).getByRole('status')).toBeInTheDocument();
  });

  it('a failed totals read shows no figure, leaves the list alone, and can be retried', async () => {
    getInvoiceTotals
      .mockRejectedValueOnce(new Error('deadline-exceeded'))
      .mockResolvedValue(totals({ outstandingCents: 4000, outstandingCount: 1 }));
    usePagedCollection.mockReturnValue(paged([entry({ total: 15, amountDue: 15 })]));
    render(<Invoices />);
    const retry = await screen.findByRole('button', { name: 'Retry totals' });
    expect(screen.queryByText('$0.00')).toBeNull();
    expect(screen.getByText('#1042')).toBeInTheDocument();
    await userEvent.click(retry);
    expect(await within(tile('Outstanding')).findByText('$40.00')).toBeInTheDocument();
  });

  it('says how many invoices the totals cover', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ invoiceCount: 60 }));
    usePagedCollection.mockReturnValue(paged([entry({}), entry({ _id: 'b' })], { hasMore: true }));
    render(<Invoices />);
    expect(
      await screen.findByText(inTip('These totals cover all 60 invoices in the last 7 days.')),
    ).toBeInTheDocument();
  });
  // #1827: the walk read the totals and search sentences as grey paragraphs
  // under the stat cards and the range chips.
  it('keeps the totals and search sentences out of any paragraph on the page', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ invoiceCount: 1 }));
    usePagedCollection.mockReturnValue(paged([entry({})]));
    render(<Invoices />);
    await screen.findByText(inTip('These totals cover the 1 invoice'));
    expect(screen.queryByText(/These totals cover|Searching the/, { selector: 'p' })).toBeNull();
    expect(screen.getByText(inTip('Searching the 1 invoice loaded'))).toBeInTheDocument();
  });
});

describe('Invoices screen: paging', () => {
  it('offers Load more only while the cursor says there may be another page', () => {
    usePagedCollection.mockReturnValue(paged([entry({})]));
    const { unmount } = render(<Invoices />);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    unmount();

    usePagedCollection.mockReturnValue(paged([entry({})], { hasMore: true }));
    render(<Invoices />);
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });

  it('asks the hook for the next page, and never re-implements the cursor itself', async () => {
    usePagedCollection.mockReturnValue(paged([entry({})], { hasMore: true }));
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(loadMore).toHaveBeenCalledOnce();
  });

  it('blocks a second request while one is in flight, and says it is working', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({})], { hasMore: true, more: { status: 'loading' } }),
    );
    render(<Invoices />);
    expect(screen.getByRole('button', { name: 'Loading more…' })).toBeDisabled();
  });

  it('renders every row of a large accumulated page, with no 200-row cap left anywhere', () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      entry({ _id: `i${String(i)}`, invoiceNumber: `N${String(i)}` }),
    );
    usePagedCollection.mockReturnValue(paged(many));
    render(<Invoices />);
    expect(document.querySelectorAll('.invoices__row')).toHaveLength(250);
    expect(screen.getByText('#N249')).toBeInTheDocument();
  });
});

describe('Invoices screen: a failed FIRST page is not a failed LATER page', () => {
  it('replaces the list when the first page fails, and offers a retry', () => {
    usePagedCollection.mockReturnValue(
      paged([], { state: { status: 'error', message: 'permission-denied', retry: reload } }),
    );
    render(<Invoices />);
    expect(
      screen.getByText('permission-denied', { selector: '.async-error-detail' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText(/No invoices in/)).toBeNull();
    expect(document.querySelectorAll('.invoices__row')).toHaveLength(0);
  });

  it('KEEPS the rows when a later page fails, and reports the failure beside them', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ invoiceNumber: 'STILL' })], {
        hasMore: true,
        more: { status: 'error', message: 'deadline-exceeded', retry: loadMore },
      }),
    );
    render(<Invoices />);

    expect(screen.getByText('#STILL')).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load more invoices. deadline-exceeded');
    expect(alert).toHaveTextContent('The 1 already listed are unaffected');
    expect(screen.queryByText('This fills in once the load succeeds.')).toBeNull();
  });

  it('retries the failed page from where it stopped, not from the top', async () => {
    usePagedCollection.mockReturnValue(
      paged([entry({})], {
        hasMore: true,
        more: { status: 'error', message: 'deadline-exceeded', retry: loadMore },
      }),
    );
    render(<Invoices />);
    await userEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: /retry/i }));
    expect(loadMore).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
  });
});
/**
 * THE ROW'S QUICK ACTION, the parity gap that mattered most against Android.
 *
 * Android's `RowAction` puts one state-appropriate action on every row, drawn
 * from the shared `invoiceActionsFor`, so a list of overdue invoices can be
 * worked without opening each one. The web list had none.
 *
 * The button OPENS THE DETAIL ARMED ON THAT ACTION rather than firing the
 * callable from the row: every one of these reaches a real household, and the
 * confirm step that spells out what it does already exists. These tests pin both
 * halves: that the right action appears per stored state, and that pressing it
 * lands on that confirm step and nothing else.
 */
describe('Invoices row quick action', () => {
  function rowOf(number: string): HTMLElement {
    return screen.getByText(`#${number}`).closest('.invoices__row') as HTMLElement;
  }
  it('offers Send reminder on an open invoice', () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open' })]));
    render(<Invoices />);
    expect(within(rowOf('1042')).getByRole('button', { name: 'Send reminder' })).toBeInTheDocument();
  });
  it('offers Review and send on a draft', () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'draft', editScope: 'all' })]));
    render(<Invoices />);
    expect(
      within(rowOf('1042')).getByRole('button', { name: 'Review and send' }),
    ).toBeInTheDocument();
  });
  it('#2087: a quote saved unsent is marked QUOTE beside DRAFT and offers Send quote', () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'draft', editScope: 'all', quoteDraft: true })]));
    render(<Invoices />);
    const row = rowOf('1042');
    expect(within(row).getByText('DRAFT')).toBeInTheDocument();
    expect(within(row).getByText('QUOTE')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Send quote' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Review and send' })).toBeNull();
  });
  it('#2168: offers no Review and send on an ARCHIVED draft, which is read-only until restored', async () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'draft', editScope: 'all', archivedAt: fakeTs('2026-07-16T10:00:00Z') })]),
    );
    render(<Invoices />);
    await userEvent.selectOptions(screen.getByLabelText('Archived'), 'only');
    const row = rowOf('1042');
    expect(within(row).getByText('ARCHIVED')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Review and send' })).toBeNull();
  });
  it('offers Receipt on a paid invoice, and never Send reminder', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'paid', amountDue: 0, editScope: 'none' })]),
    );
    render(<Invoices />);
    const row = rowOf('1042');
    expect(within(row).getByRole('button', { name: 'Receipt' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Send reminder' })).toBeNull();
  });
  it.each(['quote', 'cancelled', 'credit', 'redeemed', 'zero'] as const)(
    'offers NO row action on a %s invoice, matching the detail panel',
    (status) => {
      usePagedCollection.mockReturnValue(paged([entry({ status, editScope: 'none' })]));
      render(<Invoices />);
      const row = rowOf('1042');
      expect(within(row).queryByRole('button', { name: 'Send reminder' })).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Receipt' })).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Review and send' })).toBeNull();
    },
  );
  it('offers NO row action on a doc with no recognizable state stamp', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'weird' as InvoiceEntry['status'] })]),
    );
    render(<Invoices />);
    const row = rowOf('1042');
    expect(within(row).getByText('WEIRD')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Send reminder' })).toBeNull();
  });
  it('never offers Record payment from the row: it needs fields the row has no space for', () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open' })]));
    render(<Invoices />);
    expect(
      within(rowOf('1042')).queryByRole('button', { name: 'Record payment' }),
    ).toBeNull();
  });
  it('opens the detail already on the reminder confirm step, and sends nothing yet', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open' })]));
    render(<Invoices />);
    await userEvent.click(within(rowOf('1042')).getByRole('button', { name: 'Send reminder' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/sends a real payment-reminder notification/i)).toBeInTheDocument();
    // Armed, not fired. The confirm step is the thing that fires it.
    expect(sendInvoiceReminder).not.toHaveBeenCalled();
  });
  it('fires the callable only once the confirm step is confirmed', async () => {
    sendInvoiceReminder.mockResolvedValue({ sent: true, reason: 'sent', lastReminderAtMs: 1, nextReminderAllowedAtMs: 2 });
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open' })]));
    render(<Invoices />);
    await userEvent.click(within(rowOf('1042')).getByRole('button', { name: 'Send reminder' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send reminder' }));
    expect(sendInvoiceReminder).toHaveBeenCalledWith('inv1');
  });
  it('clicking the ROW itself still opens the plain detail, with nothing armed', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open' })]));
    render(<Invoices />);
    await userEvent.click(screen.getByRole('button', { name: /#1042/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(/sends a real payment-reminder notification/i)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Send reminder' })).toBeInTheDocument();
  });
  it('cancelling the armed confirm leaves the operator on the action list, not back on it', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open' })]));
    render(<Invoices />);
    await userEvent.click(within(rowOf('1042')).getByRole('button', { name: 'Send reminder' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByText(/sends a real payment-reminder notification/i)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
});
/**
 * MONEY THE ROW WAS COMPUTING AND THROWING AWAY. The screen already worked out
 * that an invoice was part paid, in order to pick the PART PAID chip, and then
 * printed only the total beside it.
 */
describe('Invoices row, part-paid amounts', () => {
  it('names what came in and what is still owed, beside the total', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'open', total: 40, amountDue: 20, paidCents: 2000 })]),
    );
    render(<Invoices />);
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    expect(within(row).getByText('PART PAID')).toBeInTheDocument();
    expect(within(row).getByText(/\$20\.00 of \$40\.00 paid, \$20\.00 still owed/)).toBeInTheDocument();
    // The big figure is still the TOTAL: these two are the correction to it.
    expect(within(row).getByText('$40.00')).toBeInTheDocument();
  });
  it('says nothing about payments on an invoice with no record of one', () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open', total: 40, amountDue: 40 })]));
    render(<Invoices />);
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    expect(within(row).queryByText(/still owed/)).toBeNull();
  });
  it('claims no partial payment on a PAID invoice, whatever paidCents says', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'paid', total: 40, amountDue: 0, paidCents: 4000 })]),
    );
    render(<Invoices />);
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    expect(within(row).queryByText(/still owed/)).toBeNull();
    expect(within(row).getByText('PAID')).toBeInTheDocument();
  });
});
/** #1976: the past-due line on the meta line, in the portal's words. */
describe('Invoices row, past due', () => {
  it('says when a past-due invoice was due and that it is now past due', () => {
    // localDateIso reads the LOCAL calendar date, so the due date is derived
    // from the same clock the screen uses rather than hardcoded.
    const today = new Date();
    const past = new Date(today);
    past.setDate(past.getDate() - 12);
    const iso = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, '0')}-${String(past.getDate()).padStart(2, '0')}`;
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open', dueDate: iso })]));
    render(<Invoices />);
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][past.getMonth()];
    expect(
      within(row).getByText(`Due ${month} ${String(past.getDate())}, ${String(past.getFullYear())}, now past due`),
    ).toBeInTheDocument();
    expect(within(row).getByText('PAST DUE')).toBeInTheDocument();
  });
  it('keeps the plain due date on an invoice that is not yet late', () => {
    const soon = new Date();
    soon.setDate(soon.getDate() + 5);
    const iso = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open', dueDate: iso })]));
    render(<Invoices />);
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    expect(within(row).getByText(/^due /)).toBeInTheDocument();
    expect(within(row).queryByText(/past due/)).toBeNull();
  });
  it('#1570 says, quoted, when the stored due date is not a date, rather than printing it as one', () => {
    usePagedCollection.mockReturnValue(paged([entry({ status: 'open', dueDate: 'Net 14' })]));
    render(<Invoices />);
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    expect(within(row).getByText('due date cannot be read: "Net 14"')).toBeInTheDocument();
  });
});
/**
 * THE ARCHIVE MARKER. Archived invoices are out of the Outstanding and Billed
 * totals at the top of this screen. Under the Included / Only archived facet
 * they sit among active rows, and without a marker those totals cannot be
 * checked by eye against the list that is supposed to explain them.
 */
describe('Invoices row, archived marker', () => {
  it('marks an archived row once the facet lets it through', async () => {
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'a', invoiceNumber: 'ACTIVE' }),
        entry({ _id: 'b', invoiceNumber: 'FILED', archivedAt: fakeTs('2026-07-16T10:00:00Z') }),
      ]),
    );
    render(<Invoices />);
    await userEvent.selectOptions(screen.getByLabelText('Archived'), '');
    const filed = screen.getByText('#FILED').closest('.invoices__row') as HTMLElement;
    const active = screen.getByText('#ACTIVE').closest('.invoices__row') as HTMLElement;
    expect(within(filed).getByText('ARCHIVED')).toBeInTheDocument();
    expect(within(active).queryByText('ARCHIVED')).toBeNull();
  });
  it('keeps the state chip beside the marker: archiving is not a state', async () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'open', archivedAt: fakeTs('2026-07-16T10:00:00Z') })]),
    );
    render(<Invoices />);
    await userEvent.selectOptions(screen.getByLabelText('Archived'), 'only');
    const row = screen.getByText('#1042').closest('.invoices__row') as HTMLElement;
    expect(within(row).getByText('OPEN')).toBeInTheDocument();
    expect(within(row).getByText('ARCHIVED')).toBeInTheDocument();
  });
  it('shows no marker at all under the default facet, which hides them anyway', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ archivedAt: fakeTs('2026-07-16T10:00:00Z') })]),
    );
    render(<Invoices />);
    expect(screen.queryByText('ARCHIVED')).toBeNull();
  });
});
/** The Overdue card's subline: who is worst and by how long, matching Android. */
describe('Invoices Overdue stat subline', () => {
  it('names the household furthest past due, and how far', async () => {
    getInvoiceTotals.mockResolvedValue(
      totals({ overdueCount: 2, worstOverdue: { household: 'The Thornes', daysPastDue: 21 } }),
    );
    render(<Invoices />);
    expect(await screen.findByText('The Thornes, 21 days past')).toBeInTheDocument();
    expect(within(tile('Overdue')).getByText('2')).toBeInTheDocument();
  });
  it('says "all clear" rather than nothing when there are no overdue invoices', async () => {
    render(<Invoices />);
    expect(await screen.findByText('all clear')).toBeInTheDocument();
  });
  it('#1570 says it cannot read a due date instead of all clear', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ unreadableDueCount: 1 }));
    render(<Invoices />);
    expect(await screen.findByText('1 open invoice has a due date that cannot be read')).toBeInTheDocument();
    expect(screen.queryByText('all clear')).toBeNull();
  });
  it('names the household with NO number when the age cannot be worked out', async () => {
    getInvoiceTotals.mockResolvedValue(
      totals({ overdueCount: 1, worstOverdue: { household: 'The Seeds', daysPastDue: null } }),
    );
    render(<Invoices />);
    expect(await screen.findByText('The Seeds', { selector: '.den-stat-trend' })).toBeInTheDocument();
    expect(screen.queryByText(/days past|NaN/)).toBeNull();
  });
});
/** The Outstanding card's subline now carries the count, like Android's. */
describe('Invoices Outstanding stat subline', () => {
  it.each([
    [2, 'across 2 open invoices'],
    [1, 'across 1 open invoice'],
    [0, 'across 0 open invoices'],
  ])('says how many open invoices the total is spread across: %i', async (outstandingCount, line) => {
    getInvoiceTotals.mockResolvedValue(totals({ outstandingCount }));
    render(<Invoices />);
    expect(await screen.findByText(line)).toBeInTheDocument();
  });
});
/** Searching by the amount as the row prints it, matching Android. */
describe('Invoices search by amount', () => {
  it('finds an invoice by the figure written on its row', async () => {
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'a', invoiceNumber: 'FORTY', total: 40 }),
        entry({ _id: 'b', invoiceNumber: 'NINETY', total: 90 }),
      ]),
    );
    render(<Invoices />);
    await userEvent.type(screen.getByLabelText('Search invoices'), '$40');
    expect(screen.getByText('#FORTY')).toBeInTheDocument();
    expect(screen.queryByText('#NINETY')).toBeNull();
  });
  it('says so when the amount matches nothing loaded, rather than silently emptying', async () => {
    usePagedCollection.mockReturnValue(paged([entry({ total: 40 })]));
    render(<Invoices />);
    await userEvent.type(screen.getByLabelText('Search invoices'), '$999');
    expect(screen.getByText('No invoices match "$999" in the last 7 days.')).toBeInTheDocument();
  });
});
/**
 * THE LIST MARKER.
 *
 * The list is where "paid" lies loudest: a disputed invoice sits in the PAID
 * chip, inside the Billed total, looking exactly like one whose money is still
 * there. stripeDispute.ts's stated purpose is that "no screen can render 'paid'
 * without also being able to render 'disputed'", and this is a screen.
 *
 * It marks OPEN disputes only. `disputeStatus` is never cleared, so a marker on
 * every once-disputed invoice would be permanent, and a permanent marker on a
 * won dispute is the "everything is on fire" failure the operator ruled out.
 * The won history stays on the detail panel, where it is read on purpose.
 */
describe('Invoices row, dispute marker', () => {
  it('marks a paid row whose money is being clawed back', () => {
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'a', invoiceNumber: 'CLEAN', status: 'paid', amountDue: 0 }),
        entry({ _id: 'b', invoiceNumber: 'FIGHT', status: 'paid', amountDue: 0, disputeStatus: 'needs_response' }),
      ]),
    );
    render(<Invoices />);
    const fight = screen.getByText('#FIGHT').closest('.invoices__row') as HTMLElement;
    const clean = screen.getByText('#CLEAN').closest('.invoices__row') as HTMLElement;
    expect(within(fight).getByText('DISPUTED')).toBeInTheDocument();
    // The state chip stays: a dispute is not an invoice state, it sits beside one.
    expect(within(fight).getByText('PAID')).toBeInTheDocument();
    expect(within(clean).queryByText('DISPUTED')).toBeNull();
  });
  it('marks a row whose funds were withdrawn before any status arrived', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'paid', amountDue: 0, disputeFundsState: 'withdrawn' })]),
    );
    render(<Invoices />);
    expect(screen.getByText('DISPUTED')).toBeInTheDocument();
  });
  it('leaves a WON dispute unmarked: it is history, and the flag is never cleared', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'paid', amountDue: 0, disputeStatus: 'won', disputeId: 'dp_1' })]),
    );
    render(<Invoices />);
    expect(screen.queryByText('DISPUTED')).toBeNull();
  });
});
/**
 * A quote the household turned down (issue #385). It keeps `status: 'quote'`
 * server-side, so without a marker it is indistinguishable in the Quote filter
 * from one still waiting for an answer.
 */
describe('Invoices row, declined-quote marker', () => {
  it('marks a declined quote while leaving its QUOTE chip alone', () => {
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'q1', invoiceNumber: 'DEAD', status: 'quote', quoteDecision: 'denied' }),
        entry({ _id: 'q2', invoiceNumber: 'LIVE', status: 'quote' }),
      ]),
    );
    render(<Invoices />);
    const dead = screen.getByText('#DEAD').closest('.invoices__row') as HTMLElement;
    const live = screen.getByText('#LIVE').closest('.invoices__row') as HTMLElement;
    expect(within(dead).getByText('DECLINED')).toBeInTheDocument();
    // The doc really is still a quote; the marker sits beside the state chip.
    expect(within(dead).getByText('QUOTE')).toBeInTheDocument();
    expect(within(live).queryByText('DECLINED')).toBeNull();
  });
  it('does not mark an accepted quote, which is an ordinary open invoice by then', () => {
    usePagedCollection.mockReturnValue(
      paged([entry({ status: 'open', quoteDecision: 'accepted' })]),
    );
    render(<Invoices />);
    expect(screen.queryByText('DECLINED')).toBeNull();
    expect(screen.getByText('OPEN')).toBeInTheDocument();
  });
});

/** #1609: the walk's list minors. */
describe('#1609 invoices list', () => {
  function dayAgo(days: number): string {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  it('places an imported month-name date by the day it names (#1570 reader)', () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const yesterdayNamed = `${months[d.getMonth()]!} ${String(d.getDate())}, ${String(d.getFullYear())}`;
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'named', invoiceNumber: 'NAMED', date: yesterdayNamed }),
        entry({ _id: 'today', invoiceNumber: 'TODAY', date: dayAgo(0) }),
        entry({ _id: 'old', invoiceNumber: 'OLD', date: dayAgo(4) }),
      ]),
    );
    render(<Invoices />);
    const numbers = Array.from(document.querySelectorAll('.invoices__row-number')).map((n) => n.textContent);
    expect(numbers).toEqual(['#TODAY', '#NAMED', '#OLD']);
  });
  it('lists the loaded rows newest first, whatever order the page arrived in', () => {
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'old', invoiceNumber: 'OLD', date: dayAgo(5) }),
        entry({ _id: 'new', invoiceNumber: 'NEW', date: dayAgo(0) }),
        entry({ _id: 'mid', invoiceNumber: 'MID', date: dayAgo(2) }),
      ]),
    );
    render(<Invoices />);
    const numbers = Array.from(document.querySelectorAll('.invoices__row-number')).map((n) => n.textContent);
    expect(numbers).toEqual(['#NEW', '#MID', '#OLD']);
  });
  it('says how many unsent drafts and quotes the Billed total leaves out', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ invoiceCount: 4, billedCents: 4000, unbilledCount: 2 }));
    render(<Invoices />);
    expect(await within(tile('Billed total')).findByText('$40.00')).toBeInTheDocument();
    expect(screen.getByText(/Billed total leaves out 2 unsent drafts or quotes\./)).toBeInTheDocument();
  });
  it('under Only archived, calls the rows left out not archived, and never "the archive"', async () => {
    getInvoiceTotals.mockResolvedValue(totals({ invoiceCount: 1, archiveExcludedCount: 1 }));
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'live', invoiceNumber: 'LIVE' }),
        entry({ _id: 'gone', invoiceNumber: 'GONE', archivedAt: fakeTs('2026-07-20T00:00:00Z') }),
      ]),
    );
    render(<Invoices />);
    await userEvent.selectOptions(screen.getByLabelText('Archived'), 'only');
    expect(await screen.findByText(/1 invoice not archived excluded/)).toBeInTheDocument();
    expect(screen.queryByText(/archived invoice excluded/)).toBeNull();
    expect(screen.queryByText(/in the archive/)).toBeNull();
  });
  it('shows "No number" in words for an invoice without one, and the full year-style number', () => {
    usePagedCollection.mockReturnValue(
      paged([
        entry({ _id: 'a', invoiceNumber: '' }),
        entry({ _id: 'b', invoiceNumber: 'INV-2027-0001' }),
        // #2917: a '#' typed into the number is not drawn twice.
        entry({ _id: 'c', invoiceNumber: ' #1026 ' }),
      ]),
    );
    render(<Invoices />);
    expect(screen.getByText('#1026')).toBeInTheDocument();
    expect(screen.getByText('No number')).toBeInTheDocument();
    expect(screen.queryByText('#(none)')).toBeNull();
    expect(screen.getByText('#INV-2027-0001')).toBeInTheDocument();
  });
});
