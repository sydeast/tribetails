// @vitest-environment jsdom
import { type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Timestamp } from 'firebase/firestore';
import { type InvoiceEntry } from '../api/invoices';
import type { GetInvoiceLedgerResult } from '../contracts/invoiceContracts.generated';

/**
 * The router's `Link`, rendered as the anchor it becomes. The linked-visits
 * panel routes to the visit's own route, `/sessions/{id}` (#408, moved onto a
 * path param by #753), and this sheet is unit-rendered without a router. Same
 * stub as `Invites.test.tsx`.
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

const {
  sendInvoiceReminder,
  markInvoicePaid,
  generateReceipt,
  generateInvoicePdf,
  getInvoiceLedger,
  recordPayment,
  resendQuote,
  reviewAndSendDraftInvoice,
  updateInvoice,
  archiveInvoice,
  unarchiveInvoice,
  writeOffInvoice,
  retryInvoiceCheckoutClose,
  linkInvoiceSessions,
  previewInvoiceNotice,
  convertQuoteToInvoice,
  withdrawQuote,
  useCollection,
} = vi.hoisted(() => ({
  sendInvoiceReminder: vi.fn(),
  markInvoicePaid: vi.fn(),
  generateReceipt: vi.fn(),
  generateInvoicePdf: vi.fn(),
  getInvoiceLedger: vi.fn(),
  recordPayment: vi.fn(),
  resendQuote: vi.fn(),
  reviewAndSendDraftInvoice: vi.fn(),
  updateInvoice: vi.fn(),
  archiveInvoice: vi.fn(),
  unarchiveInvoice: vi.fn(),
  writeOffInvoice: vi.fn(),
  retryInvoiceCheckoutClose: vi.fn(),
  linkInvoiceSessions: vi.fn(),
  previewInvoiceNotice: vi.fn(),
  convertQuoteToInvoice: vi.fn(),
  withdrawQuote: vi.fn(),
  useCollection: vi.fn(),
}));
// The Link visits editor (#1245) streams the household's visits.
vi.mock('../lib/firestore', async (orig) => ({
  ...(await orig<typeof import('../lib/firestore')>()),
  useCollection: (spec: unknown) => useCollection(spec),
}));
vi.mock('../api/invoicesWrite', async (orig) => ({
  ...(await orig<typeof import('../api/invoicesWrite')>()),
  sendInvoiceReminder,
  markInvoicePaid,
  generateReceipt,
  generateInvoicePdf,
  getInvoiceLedger,
  recordPayment,
  resendQuote,
  reviewAndSendDraftInvoice,
  updateInvoice,
  archiveInvoice,
  unarchiveInvoice,
  writeOffInvoice,
  retryInvoiceCheckoutClose,
  linkInvoiceSessions,
  previewInvoiceNotice,
  convertQuoteToInvoice,
  withdrawQuote,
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
// #1567: the server re-read after a send got no answer.
const { readInvoiceSendMarks } = vi.hoisted(() => ({ readInvoiceSendMarks: vi.fn() }));
vi.mock('../api/invoiceSendCheck', () => ({ readInvoiceSendMarks }));
// #1744: services are named from the KinCare catalog. "Long walk" runs 45
// minutes, so a stored `visit_45` reads as "Long walk".
vi.mock('../lib/useBookingCatalog', () => ({
  useBookingCatalog: () => ({ serviceRates: { 'Long walk': '45' }, serviceDurations: { 'Long walk': '45' }, timeBlocks: [] }),
}));
import {
  BLANK_AMOUNT_BALANCE_UNKNOWN,
  InvoiceDetail,
  archiveNoticeText,
  convertQuoteTermsLine,
  paymentSplit,
  paymentBoxProblems,
  paymentNotYetSentence,
  archivedQuoteBannerText,
  parseOptionalMoney,
  quoteRestoreConfirmText,
  quoteWithdrawHeldReason,
  WITHDRAW_PAID_REASON,
  restoreNoticeText,
} from './InvoiceDetail';
import { CallableTimeoutError } from '../lib/fns';
import { sendMarksOf } from '../lib/invoiceSendCheck';
import { formatUsd } from '../lib/invoiceFormat';
import { formatReminderTime, type ReminderOutcome } from '../lib/invoiceReminder';

/** What `sendInvoiceReminder` resolves to when THIS press sent the reminder (#832). */
function reminderSent(appOnly = false): ReminderOutcome {
  const at = Date.UTC(2026, 8, 14, 15, 0, 0);
  return { sent: true, reason: 'sent', lastReminderAtMs: at, nextReminderAllowedAtMs: at + 24 * 60 * 60 * 1000, appOnly };
}

/** The `<dd>` paired with a `<dt>` in the facts list. */
function factValue(label: string): string | null {
  const dt = screen.getByText(label, { selector: 'dt' });
  return dt.parentElement?.querySelector('dd')?.textContent ?? null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fakeTs(iso: string): Timestamp {
  return { toDate: () => new Date(iso) } as unknown as Timestamp;
}

/**
 * #2269: what `recordPayment`'s `application` says about the invoice after a
 * settling apply, the common case. The panel's one call answers with it.
 */
function settledResult() {
  return {
    invoiceId: 'inv1',
    invoiceNumber: '',
    paymentId: 'sub1',
    appliedCents: 4000,
    state: 'settled' as const,
    totalCents: 4000,
    paidCents: 4000,
    amountDueCents: 0,
    overpaidCents: 0,
  };
}
type Application = ReturnType<typeof settledResult>;
/** A whole `recordPayment` answer carrying [application], or none. */
function paymentResult(
  application: (Partial<Omit<Application, 'state'>> & { state?: string }) | null = settledResult(),
  over: Record<string, unknown> = {},
) {
  return {
    ok: true,
    paymentId: 'led1',
    kinfolkId: 'kf1',
    amountCents: 4000,
    tipCents: 0,
    feeCents: 0,
    tipBasis: 'gross',
    appliedCents: application === null ? 0 : (application.appliedCents ?? 4000),
    unappliedCents: 0,
    proceedsCents: 4000,
    tipNetCents: 0,
    autoApply: false,
    application: application === null ? null : { ...settledResult(), ...application },
    creditedToAccountCents: 0,
    confirmationEmailSent: false,
    householdNoPortalAccount: false,
    officeNoticePending: false,
    ...over,
  };
}

/**
 * A `getInvoiceLedger` answer. The default is an invoice with nothing recorded
 * against it and no visit linked, which is what most of the cases below want:
 * they are asserting the ACTION matrix, and the ledger only has to resolve so
 * the panel leaves its loading state.
 */
function ledgerResult(over: Partial<GetInvoiceLedgerResult> = {}): GetInvoiceLedgerResult {
  return {
    invoiceId: 'inv1',
    payments: [],
    paidCents: 0,
    broughtOverPaidCents: 0,
    totalCents: 4000,
    amountDueCents: 4000,
    writeOffs: [],
    writtenOffCents: 0,
    ledgerPayments: [],
    // Same-household money naming no invoice. The callable carries it so the
    // staff Android invoice screen can stop reading the root `payments`
    // collection directly and inherit the server's units resolution; this
    // React panel does not render it.
    unlinkedKinfolkPayments: [],
    unresolvedAmountCount: 0,
    sessions: [],
    missingSessionIds: [],
    orphanSessionIds: [],
    truncated: false,
    ...over,
  };
}

/**
 * One row of the settlement authority, complete. Cases override the one field
 * they are about.
 */
function subPayment(
  over: Partial<GetInvoiceLedgerResult['payments'][number]> = {},
): GetInvoiceLedgerResult['payments'][number] {
  return {
    paymentId: 'p1',
    amountCents: 2000,
    method: 'check',
    reference: '#881',
    paidAt: '2026-07-20T10:00:00Z',
    recordedBy: 'admin1',
    sourcePaymentId: null,
    methodLabel: 'check',
    ...over,
  };
}
/**
 * One Payment History row, complete.
 *
 * The DEFAULT IS A LEGACY ROW: `tipBasis: 'unknown'`, no fee. That is what the
 * database is mostly full of, and it is the shape the migration left
 * unreconcilable, so it is the shape most cases should be written against.
 */
function ledgerPayment(
  over: Partial<GetInvoiceLedgerResult['ledgerPayments'][number]> = {},
): GetInvoiceLedgerResult['ledgerPayments'][number] {
  return {
    paymentId: 'r1',
    amountCents: 4000,
    amountResolved: true,
    tipCents: 0,
    feeCents: 0,
    tipBasis: 'unknown',
    reconciles: true,
    appliedCents: 0,
    unappliedCents: 4000,
    proceedsCents: 4000,
    autoApply: false,
    appliedInvoiceId: '',
    appliedInvoiceNumber: '',
    method: 'card',
    methodLabel: 'card',
    reference: 'ch_1',
    date: '2026-07-20',
    notes: '',
    recordedBy: 'a1',
    ...over,
  };
}
function ledgerSession(
  over: Partial<GetInvoiceLedgerResult['sessions'][number]> = {},
): GetInvoiceLedgerResult['sessions'][number] {
  return {
    sessionId: 's1',
    serviceType: 'Dog walking',
    status: 'COMPLETED',
    startTime: '2026-07-10T14:00:00Z',
    completedAt: '2026-07-10T14:30:00Z',
    durationMinutes: 30,
    linkedBack: true,
    ...over,
  };
}

/**
 * The default doc is a STAMPED open invoice (`status: 'open'`,
 * `editScope: 'all'`), which is what the server writes for an unpaid sent
 * bill. Per ADR-0002 the stamp arrives ON the doc; these tests hand the panel
 * stored fields and assert rendered affordances, they never rely on the panel
 * deriving a state from the money.
 */
function entry(over: Partial<InvoiceEntry> = {}): InvoiceEntry {
  return {
    _id: 'inv1',
    kinfolkId: 'kf1',
    kinfolkName: 'The Whitfields',
    client: '',
    invoiceNumber: '1042',
    date: '',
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

/** A settled invoice: nothing owed, so archiving is plain tidying (#2090). */
const PAID_STAMP: Partial<InvoiceEntry> = { status: 'paid', editScope: 'none', amountDue: 0 };
/** #2090: $30 of a $40 invoice written off after $10 came in. */
const WRITTEN_OFF_STAMP: Partial<InvoiceEntry> = {
  status: 'written_off',
  editScope: 'none',
  amountDue: 0,
  amountDueCents: 0,
  writtenOffCents: 3000,
};
beforeEach(() => {
  // #2516: an unanswered Record payment key waits in the browser's store; no test inherits one.
  localStorage.clear();
  readInvoiceSendMarks.mockReset();
  sendInvoiceReminder.mockReset();
  // #1609: the confirm's who-and-how line. Never left to reach the network.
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
  markInvoicePaid.mockReset();
  // #1511: both answer whether the household's copy reached them in the app only.
  generateReceipt.mockReset().mockResolvedValue({ appOnly: false });
  generateInvoicePdf.mockReset();
  reviewAndSendDraftInvoice.mockReset().mockResolvedValue({ appOnly: false });
  resendQuote.mockReset().mockResolvedValue({ status: 'quote', appOnly: false });
  updateInvoice.mockReset().mockResolvedValue({
    subtotalCents: 0, totalCents: 0, paidCents: 0, amountDueCents: 0,
  });
  archiveInvoice.mockReset().mockResolvedValue({ releasedSessionIds: [] });
  unarchiveInvoice.mockReset().mockResolvedValue({ notice: '' });
  writeOffInvoice.mockReset().mockResolvedValue({ ok: true, invoiceId: 'inv1', writeOffId: 'wo1', writtenOffCents: 4000 });
  retryInvoiceCheckoutClose.mockReset().mockResolvedValue({ ok: true, invoiceId: 'inv1', closedCount: 1, failedCount: 0 });
  getInvoiceLedger.mockReset().mockResolvedValue(ledgerResult());
  linkInvoiceSessions.mockReset();
  useCollection.mockReset().mockReturnValue({ status: 'ready', data: [] });
  // #2269: the panel's one call. Its answer carries the settlement.
  recordPayment.mockReset().mockResolvedValue(paymentResult());
});

/**
 * Every action label the panel can ever render. The per-state cases below
 * assert the EXACT set: each expected label present, every other label
 * absent, so a future action leaking into the wrong state fails here rather
 * than reaching an operator (the AO-19 report: a PAID invoice still offering
 * "Mark paid").
 */
const ALL_ACTION_LABELS = ['Send reminder', 'Record payment', 'Generate receipt', 'Review and send'] as const;

function expectExactActions(expected: readonly string[]) {
  for (const label of ALL_ACTION_LABELS) {
    const button = screen.queryByRole('button', { name: new RegExp(`^${label}$`, 'i') });
    if (expected.includes(label)) expect(button, `expected "${label}" to render`).not.toBeNull();
    else expect(button, `expected "${label}" NOT to render`).toBeNull();
  }
}

// #1968: visit and payment days are read on the business clock.
vi.mock('../lib/useBusinessZone', () => ({ useBusinessZone: () => 'America/Chicago' }));

describe('InvoiceDetail', () => {
  it('#2007: names the open invoice in the browser tab by its number, never its id', () => {
    document.title = '';
    const view = render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(document.title).toBe('Invoice #1042 · AuntieOS');
    expect(document.title).not.toContain('inv1');
    view.unmount();
    expect(document.title).toBe('AuntieOS');
  });
  it('renders the household, invoice number, chip, and money facts', () => {
    // total and amountDue deliberately differ so the two $ facts aren't the
    // same text twice, each assertion below is scoped to its own <dd>.
    render(<InvoiceDetail invoice={entry({ total: 40, amountDue: 25 })} onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: /invoice #1042/i })).toBeInTheDocument();
    expect(screen.getByText('The Whitfields')).toBeInTheDocument();
    expect(screen.getByText('OPEN')).toBeInTheDocument();
    expect(screen.getByText('Total').nextElementSibling).toHaveTextContent('$40.00');
    expect(screen.getByText('Amount due').nextElementSibling).toHaveTextContent('$25.00');
  });

  it('#1955 the household name opens its Kinfolk profile', () => {
    render(<InvoiceDetail invoice={entry({ kinfolkId: 'kf7' })} onClose={vi.fn()} />);
    const link = screen.getByRole('link', { name: 'The Whitfields' });
    expect(link).toHaveAttribute('href', '/directory/kf7');
  });

  it('#1955 an invoice with no household on file keeps the plain name', () => {
    render(<InvoiceDetail invoice={entry({ kinfolkId: '' })} onClose={vi.fn()} />);
    expect(screen.getByText('The Whitfields')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'The Whitfields' })).toBeNull();
  });

  describe('actions gated by invoice state', () => {
    it('PAID: Generate receipt only, no Record payment and no Send reminder', () => {
      render(
        <InvoiceDetail
          invoice={entry({ status: 'paid', editScope: 'none', amountDue: 0, total: 40 })}
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByText('PAID')).toBeInTheDocument();
      expectExactActions(['Generate receipt']);
    });

    it('UNSTAMPED: a doc with no recognizable stamp gets the neutral chip and NO actions', () => {
      // This slot used to assert the money-field read of paid (blank status,
      // retired balance) gated identically to the label. That derivation moved
      // to the server (ADR-0002), which stamps its verdict onto the doc, so a
      // legacy free-text status now means the doc was NEVER stamped — and the
      // panel's answer is the deliberate fail-soft, not a guess: render the
      // doc's own word as a neutral chip, offer nothing, and ignore even a
      // valid-looking stored editScope (left at the fixture's 'all' here on
      // purpose: no readable state, no money controls).
      render(
        <InvoiceDetail
          invoice={entry({ status: 'sent' as unknown as InvoiceEntry['status'], amountDue: 0, total: 40 })}
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByText('SENT')).toBeInTheDocument();
      expectExactActions([]);
      expect(screen.getByText(/carries no recognized state/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
    });

    it('OUTSTANDING: Record payment and Send reminder, no receipt, no draft send', () => {
      render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
      expect(screen.getByText('OPEN')).toBeInTheDocument();
      expectExactActions(['Send reminder', 'Record payment']);
    });

    it('PAST DUE: the same set as outstanding (overdue refines open, it is not its own state)', () => {
      render(
        <InvoiceDetail
          invoice={entry({ amountDue: 40, total: 40, dueDate: '2000-01-01' })}
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByText('PAST DUE')).toBeInTheDocument();
      expect(screen.getByText('Due Jan 1, 2000, now past due')).toBeInTheDocument();
      expectExactActions(['Send reminder', 'Record payment']);
    });

    it('DRAFT: Review and send only', () => {
      render(<InvoiceDetail invoice={entry({ status: 'draft', amountDue: 40, total: 40 })} onClose={vi.fn()} />);
      expect(screen.getByText('DRAFT')).toBeInTheDocument();
      expectExactActions(['Review and send']);
    });

    it('DRAFT past its due date is still a draft, never overdue: no payment actions', () => {
      // The overlap ruling: `dueDate` is ignored on anything that is not open,
      // so a stale-dated draft can never pick up Record payment / Send reminder.
      render(
        <InvoiceDetail
          invoice={entry({ status: 'draft', amountDue: 40, total: 40, dueDate: '2000-01-01' })}
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByText('DRAFT')).toBeInTheDocument();
      expectExactActions(['Review and send']);
    });

    it('QUOTE: no payment actions at all', () => {
      render(<InvoiceDetail invoice={entry({ status: 'quote', amountDue: 40, total: 40 })} onClose={vi.fn()} />);
      expect(screen.getByText('QUOTE')).toBeInTheDocument();
      expectExactActions([]);
      // #2088: a quote has its own actions (send, turn into an invoice,
      // withdraw), so the "no collection actions" line is not printed beside them.
      expect(screen.queryByText(/no collection actions/i)).toBeNull();
      expect(screen.getByRole('button', { name: 'Turn into invoice' })).toBeInTheDocument();
    });

    it('QUOTE past its due date is still a quote: no payment actions', () => {
      render(
        <InvoiceDetail
          invoice={entry({ status: 'quote', amountDue: 40, total: 40, dueDate: '2000-01-01' })}
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByText('QUOTE')).toBeInTheDocument();
      expectExactActions([]);
    });

    it('CREDIT: no payment actions (money is owed TO the household, not by them)', () => {
      render(
        <InvoiceDetail
          invoice={entry({ status: 'credit', editScope: 'none', amountDue: -20, total: -20 })}
          onClose={vi.fn()}
        />,
      );
      expectExactActions([]);
    });

    it('CANCELLED: no actions', () => {
      render(
        <InvoiceDetail
          invoice={entry({ status: 'cancelled', editScope: 'none', amountDue: 40, total: 40 })}
          onClose={vi.fn()}
        />,
      );
      expectExactActions([]);
    });

    it('ZERO: nothing was billed, so nothing to collect or receipt', () => {
      render(<InvoiceDetail invoice={entry({ status: 'zero', amountDue: 0, total: 0 })} onClose={vi.fn()} />);
      expect(screen.getByText('ZERO')).toBeInTheDocument();
      expectExactActions([]);
    });
  });

  it('#1570 flags a stored due date that names no day, and reads an imported month-name one as a date', () => {
    const { unmount } = render(<InvoiceDetail invoice={entry({ dueDate: '07/14/2026' })} onClose={vi.fn()} />);
    expect(screen.getByText(/not a date this app can read, so it is never counted overdue/)).toBeInTheDocument();
    unmount();
    render(<InvoiceDetail invoice={entry({ dueDate: 'July 14, 2020' })} onClose={vi.fn()} />);
    expect(screen.queryByText(/not a date this app can read/)).toBeNull();
    expect(screen.getByText('PAST DUE')).toBeInTheDocument();
  });
  it('sends a draft through reviewAndSendDraftInvoice, behind the same confirm step', async () => {
    reviewAndSendDraftInvoice.mockResolvedValue({ appOnly: false });
    render(
      <InvoiceDetail invoice={entry({ _id: 'inv4', status: 'draft', total: 40, amountDue: 40 })} onClose={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    expect(reviewAndSendDraftInvoice).not.toHaveBeenCalled();
    expect(screen.getByText(/sends the draft/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    await waitFor(() => expect(reviewAndSendDraftInvoice).toHaveBeenCalledWith('inv4'));
    expect(await screen.findByText('Draft sent.')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
  });

  it('#1511: a draft that reached the household in the app only says so, in a warning', async () => {
    reviewAndSendDraftInvoice.mockResolvedValue({ appOnly: true });
    render(
      <InvoiceDetail invoice={entry({ _id: 'inv4', status: 'draft', total: 40, amountDue: 40 })} onClose={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    expect(
      await screen.findByText('Draft sent in the app only. Email and text are off for this household.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Done, but not all of it')).toBeInTheDocument();
    expect(screen.queryByText('Draft sent.')).toBeNull();
  });

  it('fails loud, naming the callable, when reviewAndSendDraftInvoice rejects', async () => {
    reviewAndSendDraftInvoice.mockRejectedValue(
      new Error('Draft invoice is missing: total. Complete it before sending.'),
    );
    render(
      <InvoiceDetail invoice={entry({ _id: 'inv5', status: 'draft', total: 40, amountDue: 40 })} onClose={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    expect(
      await screen.findByText(/Could not send:.*missing: total/i),
    ).toBeInTheDocument();
  });

  it('#2246: the send confirm says the bill is due by the Business Settings terms, and a passed due date is refused in words', async () => {
    reviewAndSendDraftInvoice.mockRejectedValue(
      new Error(
        'The due date picked for this invoice is before today, and the invoice goes out dated today. Change the due date in Edit, then send it.',
      ),
    );
    render(
      <InvoiceDetail invoice={entry({ _id: 'inv6', status: 'draft', total: 40, amountDue: 40 })} onClose={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    expect(
      screen.getByText(/It goes out dated today and is due by the terms in Business Settings\. A due date picked by hand stays as it is\./),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    expect(await screen.findByText(/Could not send:.*Change the due date in Edit, then send it\./)).toBeInTheDocument();
  });

  it('#1609: the reminder confirm names the person and the channel before the press', async () => {
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    expect(
      await screen.findByText(
        'Goes to Robin Wren by email to catch@hanasamku.com, and in their notifications list.',
      ),
    ).toBeInTheDocument();
    expect(previewInvoiceNotice).toHaveBeenCalledWith('inv1', 'reminder');
    expect(sendInvoiceReminder).not.toHaveBeenCalled();
  });

  it('#2919: the receipt confirm says who it reaches, and says so when notices are off', async () => {
    previewInvoiceNotice.mockResolvedValueOnce({ ...(await previewInvoiceNotice()), householdGateLive: false });
    render(<InvoiceDetail invoice={entry({ status: 'paid', amountDue: 0 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Generate receipt' }));
    expect(await screen.findByText(/Robin Wren will not hear about this yet\./)).toBeInTheDocument();
    expect(previewInvoiceNotice).toHaveBeenCalledWith('inv1', 'receipt');
    expect(screen.queryByText(/notifies the household/)).toBeNull();
  });
  it('#1609: the confirm says so when household notices are paused, and when the check fails', async () => {
    previewInvoiceNotice.mockResolvedValueOnce({ ...(await previewInvoiceNotice()), householdGateLive: false });
    const { unmount } = render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    expect(
      await screen.findByText('Household notices are paused before launch, so Robin Wren will not hear about this yet.'),
    ).toBeInTheDocument();
    unmount();
    previewInvoiceNotice.mockRejectedValueOnce(new Error('Admin claim required.'));
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    expect(await screen.findByText("Couldn't check who this reaches: Admin claim required.")).toBeInTheDocument();
  });

  /**
   * #1567: the walk's send. The call got no answer, the server sent the invoice
   * anyway, and the panel said "Action failed". Now it re-reads the invoice and
   * reports what the server did.
   */
  describe('a send that got no answer (#1567)', () => {
    async function pressSend(id: string) {
      render(<InvoiceDetail invoice={entry({ _id: id, status: 'draft', total: 40, amountDue: 40 })} onClose={vi.fn()} />);
      await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
      await userEvent.click(screen.getByRole('button', { name: /^review and send$/i }));
    }
    it('reports the draft as sent when the re-read shows it open', async () => {
      reviewAndSendDraftInvoice.mockRejectedValue(new CallableTimeoutError('reviewAndSendDraftInvoice'));
      readInvoiceSendMarks.mockResolvedValue(sendMarksOf({ status: 'open' }));
      await pressSend('inv-late');
      expect(
        await screen.findByText('Draft sent. The answer came late, so this was confirmed by re-reading the invoice.'),
      ).toBeInTheDocument();
      expect(readInvoiceSendMarks).toHaveBeenCalledWith('inv-late');
      expect(screen.queryByText('Action failed')).toBeNull();
    });
    it('says not sent, and why, when the re-read still shows a draft', async () => {
      reviewAndSendDraftInvoice.mockRejectedValue(new CallableTimeoutError('reviewAndSendDraftInvoice'));
      readInvoiceSendMarks.mockResolvedValue(sendMarksOf({ status: 'draft' }));
      await pressSend('inv-lost');
      expect(await screen.findByText(/did not answer within 70 seconds\. The invoice is still a draft/)).toBeInTheDocument();
      expect(screen.getByText('Not sent')).toBeInTheDocument();
      expect(screen.queryByText('Action failed')).toBeNull();
    });
    it('says it cannot tell when the re-read fails too', async () => {
      reviewAndSendDraftInvoice.mockRejectedValue(new CallableTimeoutError('reviewAndSendDraftInvoice'));
      readInvoiceSendMarks.mockResolvedValue(null);
      await pressSend('inv-dark');
      expect(await screen.findByText(/no way to tell from here whether the draft went/)).toBeInTheDocument();
      expect(screen.getByText('No answer')).toBeInTheDocument();
    });
    it('confirms a reminder by its stamp moving', async () => {
      sendInvoiceReminder.mockRejectedValue(new CallableTimeoutError('sendInvoiceReminder'));
      readInvoiceSendMarks.mockResolvedValue(sendMarksOf({ status: 'open', reminderNotifiedAtMs: 5 }));
      render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
      await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
      await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
      expect(
        await screen.findByText('Reminder sent. The answer came late, so this was confirmed by re-reading the invoice.'),
      ).toBeInTheDocument();
    });
    it('leaves a real refusal alone: no re-read, the server sentence stands', async () => {
      reviewAndSendDraftInvoice.mockRejectedValue(new Error('Invoice is not a draft; nothing to send.'));
      await pressSend('inv-refused');
      expect(await screen.findByText(/Could not send:.*not a draft/)).toBeInTheDocument();
      expect(readInvoiceSendMarks).not.toHaveBeenCalled();
    });
  });
  it('gates Send reminder behind an inline confirm before calling the callable', async () => {
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    expect(sendInvoiceReminder).not.toHaveBeenCalled();
    expect(screen.getByText(/real payment-reminder notification/i)).toBeInTheDocument();

    sendInvoiceReminder.mockResolvedValue(reminderSent());
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await waitFor(() => expect(sendInvoiceReminder).toHaveBeenCalledWith('inv1'));
    expect(await screen.findByText(/reminder sent/i)).toBeInTheDocument();
  });

  it('#1507: an app-only send says so, in a warning, and the fact says app only', async () => {
    sendInvoiceReminder.mockResolvedValue(reminderSent(true));
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));

    expect(
      await screen.findByText('Reminder sent in the app only. Email and text are off for this household.'),
    ).toBeInTheDocument();
    // Not the green "Done": no email or text went out, and the tone says so.
    expect(screen.getByText('Done, but not all of it')).toBeInTheDocument();
    expect(screen.queryByText('Reminder sent.')).toBeNull();
    expect(factValue('Last reminder')).toBe(`${formatReminderTime(reminderSent().lastReminderAtMs!)}, app only`);
  });

  it('#1507: a stored app-only stamp reads "app only" on open, and a later channel send clears it', async () => {
    const at = Date.UTC(2026, 8, 13, 14, 0, 0);
    render(<InvoiceDetail invoice={entry({ reminderNotifiedAtMs: at, reminderNotifiedAppOnly: true })} onClose={vi.fn()} />);
    expect(factValue('Last reminder')).toBe(`${formatReminderTime(at)}, app only`);

    sendInvoiceReminder.mockResolvedValue(reminderSent(false));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    expect(await screen.findByText('Reminder sent.')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(factValue('Last reminder')).toBe(formatReminderTime(reminderSent().lastReminderAtMs!));
  });

  it('#2515: a reminder held at its send time reads "held, not sent" on open, and a later send reads as sent', async () => {
    const at = Date.UTC(2026, 8, 13, 14, 0, 0);
    render(
      <InvoiceDetail
        invoice={entry({ reminderNotifiedAtMs: at, reminderNotifiedAppOnly: false, reminderHeldAtMs: at + 5 * 60 * 1000 })}
        onClose={vi.fn()}
      />,
    );
    expect(factValue('Last reminder')).toBe(`${formatReminderTime(at)}, held, not sent`);
    sendInvoiceReminder.mockResolvedValue(reminderSent(false));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    expect(await screen.findByText('Reminder sent.')).toBeInTheDocument();
    expect(factValue('Last reminder')).toBe(formatReminderTime(reminderSent().lastReminderAtMs!));
  });
  it('#832: shows when the last reminder went out, and "none sent" when there is none', () => {
    const { unmount } = render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    expect(factValue('Last reminder')).toBe('none sent');
    unmount();
    const at = Date.UTC(2026, 8, 13, 14, 0, 0);
    render(<InvoiceDetail invoice={entry({ reminderNotifiedAtMs: at })} onClose={vi.fn()} />);
    expect(factValue('Last reminder')).toBe(formatReminderTime(at));
  });

  it('#832: an already-sent answer says so, in a warning, and moves the last-reminder fact', async () => {
    const earlier = Date.UTC(2026, 8, 14, 9, 0, 0);
    sendInvoiceReminder.mockResolvedValue({
      sent: false,
      reason: 'recent',
      lastReminderAtMs: earlier,
      nextReminderAllowedAtMs: earlier + 24 * 60 * 60 * 1000,
    });
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));

    expect(
      await screen.findByText(new RegExp(`Not sent: a reminder already went out ${escapeRe(formatReminderTime(earlier))}`)),
    ).toBeInTheDocument();
    // Not the green "Done": this press sent nothing.
    expect(screen.getByText('Done, but not all of it')).toBeInTheDocument();
    expect(screen.queryByText('Reminder sent.')).toBeNull();
    expect(factValue('Last reminder')).toBe(formatReminderTime(earlier));
  });

  it('#832: a reminder blocked by the household settings says nothing went out, and the fact stays as it was', async () => {
    const earlier = Date.UTC(2026, 7, 1, 9, 0, 0);
    sendInvoiceReminder.mockResolvedValue({
      sent: false,
      reason: 'suppressed',
      lastReminderAtMs: null,
      nextReminderAllowedAtMs: null,
    });
    render(<InvoiceDetail invoice={entry({ reminderNotifiedAtMs: earlier })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));

    expect(await screen.findByText(/notification settings block payment reminders/i)).toBeInTheDocument();
    expect(screen.getByText('Done, but not all of it')).toBeInTheDocument();
    expect(screen.queryByText('Reminder sent.')).toBeNull();
    expect(factValue('Last reminder')).toBe(formatReminderTime(earlier));
  });

  it('#832: "Last reminder" follows the live invoice while the panel is open', () => {
    const first = Date.UTC(2026, 8, 13, 14, 0, 0);
    const later = Date.UTC(2026, 8, 14, 9, 0, 0);
    const { rerender } = render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    expect(factValue('Last reminder')).toBe('none sent');
    rerender(<InvoiceDetail invoice={entry({ reminderNotifiedAtMs: first })} onClose={vi.fn()} />);
    expect(factValue('Last reminder')).toBe(formatReminderTime(first));
    rerender(<InvoiceDetail invoice={entry({ reminderNotifiedAtMs: later })} onClose={vi.fn()} />);
    expect(factValue('Last reminder')).toBe(formatReminderTime(later));
  });

  it('#832: the confirm is pessimistic: busy and disabled until the server answers, so a second tap cannot fire', async () => {
    let answer: (v: unknown) => void = () => undefined;
    sendInvoiceReminder.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));

    const busyButton = await screen.findByRole('button', { name: /sending/i });
    expect(busyButton).toBeDisabled();
    await userEvent.click(busyButton);
    expect(sendInvoiceReminder).toHaveBeenCalledTimes(1);

    answer(reminderSent());
    expect(await screen.findByText(/reminder sent/i)).toBeInTheDocument();
  });

  it('Cancel on the confirm step returns to the action list without calling the callable', async () => {
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(sendInvoiceReminder).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^send reminder$/i })).toBeInTheDocument();
  });

  it('sends the full outstanding balance when the prefilled amount is left as-is', async () => {
    render(<InvoiceDetail invoice={entry({ _id: 'inv7', kinfolkId: 'kf7' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    // #2269: ONE call. The apply puts the money on the invoice; the old first
    // step is never made.
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        invoiceId: 'inv7',
        amount: 40,
        apply: expect.objectContaining({ invoiceId: 'inv7', amount: 40 }),
        // #825: the panel mints one key per submission and holds it across a
        // re-press, so a retry lands on the row the first press wrote.
        idempotencyKey: expect.stringMatching(/^pay_\d{10,16}_[a-z0-9]{1,16}$/),
      }),
    );
    expect(recordPayment.mock.calls[0]![0]).not.toHaveProperty('settledByInvoicePaymentId');
    expect(markInvoicePaid).not.toHaveBeenCalled();
    expect(await screen.findByText(/paid in full/i)).toBeInTheDocument();
  });

  /**
   * Mark 10 of the 2026-08-17 walk: "why green box when there was a failure".
   * Since #2269 a refused call records nothing at all, so it is an error, never
   * a "Done" banner in any colour.
   */
  it('a refused call records nothing and shows an error, not a success', async () => {
    recordPayment.mockRejectedValue(new Error('recordPayment validation failed'));
    render(<InvoiceDetail invoice={entry({ _id: 'inv7', kinfolkId: 'kf7' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/could not save: recordPayment validation failed/i)).toBeInTheDocument();
    expect(screen.queryByText(/payment recorded/i)).toBeNull();
    expect(screen.queryByText(/^Done$/)).toBeNull();
    expect(markInvoicePaid).not.toHaveBeenCalled();
  });
  it('turns the banner to a warning when the server does not say where the invoice stands', async () => {
    recordPayment.mockResolvedValue(paymentResult(null));
    render(<InvoiceDetail invoice={entry({ _id: 'inv7', kinfolkId: 'kf7' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const text = await screen.findByText(/open the invoice again to check what is still owed/i);
    expect(text.closest('[data-tone]')).toHaveAttribute('data-tone', 'warning');
    expect(screen.queryByText(/paid in full/i)).toBeNull();
  });
  it('stays green when everything landed, so the warning tone keeps meaning something', async () => {
    render(<InvoiceDetail invoice={entry({ _id: 'inv7', kinfolkId: 'kf7' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const banner = (await screen.findByText(/paid in full/i)).closest('[data-tone]');
    expect(banner).toHaveAttribute('data-tone', 'success');
  });
  it('records a PARTIAL amount and reports the balance still owed rather than claiming paid', async () => {
    // The defect this whole change exists to fix: the panel used to report
    // "Invoice marked paid." for a payment that covered half the invoice.
    recordPayment.mockResolvedValue(
      paymentResult({ appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 }),
    );
    render(<InvoiceDetail invoice={entry({ _id: 'inv7' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByRole('textbox', { name: /amount collected/i });
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));

    await waitFor(() =>
      expect(recordPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          invoiceId: 'inv7',
          amount: 20,
          apply: expect.objectContaining({ invoiceId: 'inv7', amount: 20 }),
          idempotencyKey: expect.stringMatching(/^pay_\d{10,16}_[a-z0-9]{1,16}$/),
        }),
      ),
    );
    expect(await screen.findByText(/\$20\.00 is still owed/i)).toBeInTheDocument();
    expect(screen.queryByText(/paid in full/i)).toBeNull();
  });

  it('reports an overpayment as one, and says it was not turned into a credit', async () => {
    recordPayment.mockResolvedValue(
      paymentResult({ state: 'overpaid', totalCents: 3950, paidCents: 4000, amountDueCents: 0, overpaidCents: 50 }),
    );
    render(<InvoiceDetail invoice={entry({ _id: 'inv7' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/overpaid by \$0\.50/i)).toBeInTheDocument();
    expect(screen.getByText(/not been turned into a credit/i)).toBeInTheDocument();
  });

  it('refuses an unparseable amount with a sentence, and never calls the callable', async () => {
    render(<InvoiceDetail invoice={entry({ _id: 'inv7' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByRole('textbox', { name: /amount collected/i });
    await userEvent.clear(amount);
    await userEvent.type(amount, 'twenty');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/is not an amount/i)).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
    expect(markInvoicePaid).not.toHaveBeenCalled();
  });

  it('passes the entered method and reference alongside the amount', async () => {
    render(<InvoiceDetail invoice={entry({ _id: 'inv8', kinfolkId: 'kf8' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.type(screen.getByRole('textbox', { name: /payment method/i }), 'check');
    await userEvent.type(screen.getByRole('textbox', { name: /payment reference/i }), 'CK-100');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() =>
      expect(recordPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          invoiceId: 'inv8',
          kinfolkId: 'kf8',
          amount: 40,
          paymentMethod: 'check',
          referenceNumber: 'CK-100',
          apply: expect.objectContaining({ invoiceId: 'inv8', amount: 40 }),
          idempotencyKey: expect.stringMatching(/^pay_\d{10,16}_[a-z0-9]{1,16}$/),
        }),
      ),
    );
    expect(await screen.findByText(/paid in full/i)).toBeInTheDocument();
  });

  it('the confirm copy names the optional fields and warns that a partial stays open', async () => {
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(screen.queryByText(/does not record a payment method/i)).toBeNull();
    expect(screen.getByText(/method and reference are optional/i)).toBeInTheDocument();
    expect(screen.getByText(/leaves the invoice open for the rest/i)).toBeInTheDocument();
  });

  it('shows what has been collected and what is still owed on a PART-PAID invoice', async () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'open', total: 40, amountDue: 20, paidCents: 2000 })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('PART PAID')).toBeInTheDocument();
    // #1976: the portal's words for the same invoice.
    expect(screen.getByText('$20.00 of $40.00 paid')).toBeInTheDocument();
    expect(screen.queryByText(/now past due/)).toBeNull();
    expect(screen.getByText('Paid so far')).toBeInTheDocument();
    expect(screen.getByText('Still owed')).toBeInTheDocument();
    // And it keeps the whole outstanding action set, which is what makes
    // collecting the balance possible at all.
    expect(screen.getByRole('button', { name: /^record payment$/i })).toBeInTheDocument();
  });

  it('#1976 a past-due part-paid invoice reads PAST DUE with both lines', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'open', total: 40, amountDue: 20, paidCents: 2000, dueDate: '2020-01-01' })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('PAST DUE')).toBeInTheDocument();
    expect(screen.queryByText('PART PAID')).toBeNull();
    const standing = screen.getByTestId('invoice-standing');
    expect(standing).toHaveTextContent('Due Jan 1, 2020, now past due');
    expect(standing).toHaveTextContent('$20.00 of $40.00 paid');
  });

  it('#1976 a paid invoice with an old due date is never past due', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'paid', total: 40, amountDue: 0, paidCents: 4000, dueDate: '2020-01-01' })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText('PAST DUE')).toBeNull();
    expect(screen.queryByTestId('invoice-standing')).toBeNull();
  });

  it('issues a receipt through generateReceipt', async () => {
    generateReceipt.mockResolvedValue({ appOnly: false });
    // Receipt is a PAID-only action now, so this exercises it on a paid invoice.
    render(
      <InvoiceDetail
        invoice={entry({ _id: 'inv9', status: 'paid', editScope: 'none', amountDue: 0 })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /generate receipt/i }));
    await userEvent.click(screen.getByRole('button', { name: /^generate receipt$/i }));
    await waitFor(() => expect(generateReceipt).toHaveBeenCalledWith('inv9'));
    expect(await screen.findByText('Receipt issued.')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
  });

  it('#1511: a receipt notice that reached the household in the app only says so, in a warning', async () => {
    generateReceipt.mockResolvedValue({ appOnly: true });
    render(
      <InvoiceDetail
        invoice={entry({ _id: 'inv9', status: 'paid', editScope: 'none', amountDue: 0 })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /generate receipt/i }));
    await userEvent.click(screen.getByRole('button', { name: /^generate receipt$/i }));
    expect(
      await screen.findByText('Receipt issued in the app only. Email and text are off for this household.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Done, but not all of it')).toBeInTheDocument();
    expect(screen.queryByText('Receipt issued.')).toBeNull();
  });

  it('fails loud, naming the callable, when sendInvoiceReminder rejects', async () => {
    sendInvoiceReminder.mockRejectedValue(new Error('Invoice is already paid; nothing to remind.'));
    render(<InvoiceDetail invoice={entry({})} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^send reminder$/i }));
    expect(await screen.findByText(/Could not send:.*already paid/i)).toBeInTheDocument();
  });

  it('AO-12 regression guard: a stored credit stamp renders CREDIT, never PAID', () => {
    // The precedence table that decides credit-vs-paid is asserted server-side
    // now (ADR-0002); what this panel owes AO-12 is rendering the stored
    // verdict verbatim rather than second-guessing it from the money.
    render(
      <InvoiceDetail
        invoice={entry({ status: 'credit', editScope: 'none', amountDue: -20, total: -20 })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('CREDIT')).toBeInTheDocument();
  });
});
/**
 * Task 5.1: the itemization, the disagreement banner, editing and archiving.
 */
describe('InvoiceDetail line items', () => {
  const lines = [
    { description: 'Dog walk', qty: 3, unitCents: 2500 },
    { description: 'Overnight stay', qty: 1, unitCents: 8000, discountCents: 500 },
  ];
  it('says an un-itemized invoice has no breakdown, rather than rendering an empty table', () => {
    // The common case: every invoice created before 5.1 is un-itemized. A table
    // with a heading and no rows would read as "nothing was billed", which is a
    // different and much worse claim than "nobody broke this down".
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(screen.getByText(/has no itemized breakdown/i)).toBeInTheDocument();
    expect(screen.queryByText('What was billed')).toBeNull();
  });
  it('distinguishes an EMPTY itemization from an absent one', () => {
    render(<InvoiceDetail invoice={entry({ lineItems: [], total: 0, amountDue: 0 })} onClose={vi.fn()} />);
    expect(screen.getByText(/itemized as billing nothing/i)).toBeInTheDocument();
  });
  it('renders the lines with derived per-line amounts', () => {
    render(<InvoiceDetail invoice={entry({ lineItems: lines, totalCents: 15000, total: 150 })} onClose={vi.fn()} />);
    expect(screen.getByText('What was billed')).toBeInTheDocument();
    expect(screen.getByText('Dog walk')).toBeInTheDocument();
    // 3 x $25.00 = $75.00, derived here rather than read off the doc.
    expect(screen.getAllByText('$75.00').length).toBeGreaterThan(0);
    expect(screen.getByText(/includes \$5\.00 off/i)).toBeInTheDocument();
  });
  it('shows the invoice-level discount as its own row', () => {
    render(
      <InvoiceDetail
        invoice={entry({ lineItems: lines, invoiceDiscountCents: 2000, totalCents: 13000, total: 130 })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Invoice discount')).toBeInTheDocument();
    expect(screen.getByText('-$20.00')).toBeInTheDocument();
  });
  it('drops a malformed line rather than blanking the whole panel', () => {
    render(
      <InvoiceDetail
        invoice={entry({
          lineItems: [{ description: 'Good', qty: 1, unitCents: 100 }, null, { description: 'no qty' }] as never,
          totalCents: 100,
        })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Good')).toBeInTheDocument();
  });
});
describe('InvoiceDetail lines-versus-total disagreement banner', () => {
  const lines = [{ description: 'Dog walk', qty: 3, unitCents: 2500 }];
  it('NAMES BOTH FIGURES when the stored total disagrees with the lines', () => {
    // Reachable, not hypothetical: firestore.rules grants `allow update: if
    // isAuntie()` over the whole collection and postInvoiceEvent merges an
    // arbitrary payload, so both bypass every callable.
    render(<InvoiceDetail invoice={entry({ lineItems: lines, totalCents: 4000, total: 40 })} onClose={vi.fn()} />);
    const banner = screen.getByText('The line items do not add up to the total').closest('.banner') as HTMLElement;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('$75.00'); // the lines
    expect(banner.textContent).toContain('$40.00'); // the stored total
  });
  it('RECONCILES NEITHER: it says so, and changes nothing', () => {
    render(<InvoiceDetail invoice={entry({ lineItems: lines, totalCents: 4000, total: 40 })} onClose={vi.fn()} />);
    expect(screen.getByText(/nothing was changed to make them match/i)).toBeInTheDocument();
    // The stored figure still drives the money facts. The banner does not
    // quietly swap in the derived one, which would hide the drift from the only
    // person who can resolve it.
    expect(screen.getByText('Total').nextElementSibling).toHaveTextContent('$40.00');
  });

  it('#1860: names no storage detail, and says what Edit does on an editable invoice', () => {
    render(<InvoiceDetail invoice={entry({ lineItems: lines, total: 40 })} onClose={vi.fn()} />);
    expect(screen.queryByText(/legacy dollar field|normal edit path/i)).toBeNull();
    expect(screen.getByText(/press Edit and save them, and the total will follow/)).toBeInTheDocument();
  });

  it('#1860: on a paid invoice, says the lines are locked rather than asking for a re-save', () => {
    render(
      <InvoiceDetail invoice={entry({ ...PAID_STAMP, lineItems: [], totalCents: 6000, total: 60 })} onClose={vi.fn()} />,
    );
    expect(screen.getByText(/The line items on this invoice are locked, so they cannot be edited\./)).toBeInTheDocument();
    expect(screen.queryByText(/press Edit/)).toBeNull();
  });
  it('shows NO banner when the two agree', () => {
    render(<InvoiceDetail invoice={entry({ lineItems: lines, totalCents: 7500, total: 75 })} onClose={vi.fn()} />);
    expect(screen.queryByText('The line items do not add up to the total')).toBeNull();
  });
  it('shows NO banner on an un-itemized invoice, which has nothing to disagree with', () => {
    render(<InvoiceDetail invoice={entry({ total: 40, amountDue: 40 })} onClose={vi.fn()} />);
    expect(screen.queryByText('The line items do not add up to the total')).toBeNull();
  });
});
describe('InvoiceDetail editing', () => {
  it('offers Edit per the STORED editScope: on an open/all invoice, not on a paid/none one', () => {
    const { unmount } = render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^edit$/i })).toBeInTheDocument();
    unmount();
    render(
      <InvoiceDetail
        invoice={entry({ status: 'paid', editScope: 'none', amountDue: 0, total: 40 })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
  });
  it('sends ONLY the changed metadata field, and NO lineItems key, on an un-itemized invoice', async () => {
    // THE GUARD THAT MATTERS MOST on today's data. Every invoice in the
    // collection is un-itemized, and `updateInvoice` refuses to recompute one.
    // Sending `lineItems: []` here would arm that recompute and rewrite a real
    // $40 invoice to $0 because somebody corrected its due date.
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    // #1609: terms are the picker now.
    await userEvent.selectOptions(screen.getByLabelText('Invoice terms'), 'net_30');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    expect(updateInvoice).toHaveBeenCalledWith('inv1', { termsCode: 'net_30' });
  });
  it('#1970: removing a visit line sends the lines without it, then re-reads Linked visits', async () => {
    const user = userEvent.setup();
    render(
      <InvoiceDetail
        invoice={entry({
          amountDue: 90,
          total: 90,
          sessionIds: ['s1', 's2'],
          lineItems: [
            { description: 'Walk one', qty: 1, unitCents: 4500, sessionId: 's1' },
            { description: 'Walk two', qty: 1, unitCents: 4500, sessionId: 's2' },
          ],
        })}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: /^edit$/i }));
    await user.click(screen.getByRole('button', { name: 'Remove line 2' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    const patch = updateInvoice.mock.calls[0]![1] as { lineItems: Array<{ sessionId?: string }> };
    expect(patch.lineItems.map((l) => l.sessionId)).toEqual(['s1']);
    // The server unlinks s2 with its line; the panel reads the ledger again.
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(2));
  });
  it('#2592: a stored line whose price cannot be read is kept in Edit, and Save names it instead of dropping it', async () => {
    const user = userEvent.setup();
    render(
      <InvoiceDetail
        invoice={entry({
          amountDue: 70,
          total: 70,
          lineItems: [
            { description: 'Dog walk', qty: 2, unitCents: 2500 },
            { description: 'Old charge', qty: 1, unitCents: 'twenty' },
          ] as never,
        })}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: /^edit$/i }));
    // The line is on the form, with its unreadable price left empty.
    expect(screen.getByLabelText('Line 2 description')).toHaveValue('Old charge');
    expect(screen.getByLabelText('Line 2 unit price in dollars')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Unit price for "Old charge" needs a dollar amount, for example 25.00.')).toBeInTheDocument();
    expect(updateInvoice).not.toHaveBeenCalled();
    // Fixed on purpose, it saves with both lines.
    await user.type(screen.getByLabelText('Line 2 unit price in dollars'), '20');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    const patch = updateInvoice.mock.calls[0]![1] as { lineItems: Array<{ description: string; unitCents: number }> };
    expect(patch.lineItems.map((l) => [l.description, l.unitCents])).toEqual([
      ['Dog walk', 2500],
      ['Old charge', 2000],
    ]);
  });
  it('refuses an empty patch instead of writing an audit entry for nothing', async () => {
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/nothing has changed yet/i)).toBeInTheDocument();
    expect(updateInvoice).not.toHaveBeenCalled();
  });
  it('sends line items once the invoice is itemized', async () => {
    render(
      <InvoiceDetail
        invoice={entry({ lineItems: [{ description: 'Walk', qty: 1, unitCents: 2500 }], totalCents: 2500, total: 25 })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.clear(screen.getByLabelText('Line 1 quantity'));
    await userEvent.type(screen.getByLabelText('Line 1 quantity'), '2');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    expect(updateInvoice).toHaveBeenCalledWith('inv1', {
      lineItems: [{ description: 'Walk', qty: 2, unitCents: 2500 }],
      invoiceDiscountCents: 0,
    });
  });
  it('refuses to save a line whose unit price cannot be read, rather than billing zero', async () => {
    render(
      <InvoiceDetail
        invoice={entry({ lineItems: [{ description: 'Walk', qty: 1, unitCents: 2500 }], totalCents: 2500, total: 25 })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.clear(screen.getByLabelText('Line 1 unit price in dollars'));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/needs a dollar amount/i)).toBeInTheDocument();
    expect(updateInvoice).not.toHaveBeenCalled();
  });
  it('surfaces a server refusal verbatim rather than rewording it', async () => {
    updateInvoice.mockRejectedValueOnce(
      new Error('A payment has already been recorded against this invoice, so its line items and discounts are locked.'),
    );
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    // #1609: terms are the picker now.
    await userEvent.selectOptions(screen.getByLabelText('Invoice terms'), 'net_30');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/line items and discounts are locked/i)).toBeInTheDocument();
  });
});
describe('InvoiceDetail editing the household, client, address and discount note (#1198)', () => {
  it('opens the four fields seeded from the stored invoice', async () => {
    render(
      <InvoiceDetail
        invoice={entry({ client: 'Ana Rivera', address: '12 Elm St', discount: '10% loyalty' })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    expect(screen.getByLabelText('Invoice household name')).toHaveValue('The Whitfields');
    expect(screen.getByLabelText('Invoice Kinfolk')).toHaveValue('Ana Rivera');
    expect(screen.getByLabelText('Invoice address')).toHaveValue('12 Elm St');
    expect(screen.getByLabelText('Invoice discount note')).toHaveValue('10% loyalty');
  });
  it('sends all four when all four change, and nothing else', async () => {
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.clear(screen.getByLabelText('Invoice household name'));
    await userEvent.type(screen.getByLabelText('Invoice household name'), 'The Riveras');
    await userEvent.type(screen.getByLabelText('Invoice Kinfolk'), 'Ana Rivera');
    await userEvent.type(screen.getByLabelText('Invoice address'), '12 Elm St');
    await userEvent.type(screen.getByLabelText('Invoice discount note'), '10% loyalty');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    expect(updateInvoice).toHaveBeenCalledWith('inv1', {
      kinfolkName: 'The Riveras',
      client: 'Ana Rivera',
      address: '12 Elm St',
      discount: '10% loyalty',
    });
  });
  it('sends ONLY the address when only the address changed, even on a doc with no address or discount at all', async () => {
    // `entry()` has no `address` and no `discount` keys. An untouched empty
    // field must compare equal to an ABSENT stored one, or every save would
    // carry `discount: ''` and stamp an edit nobody made.
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.type(screen.getByLabelText('Invoice address'), '12 Elm St');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    expect(updateInvoice).toHaveBeenCalledWith('inv1', { address: '12 Elm St' });
  });
  it('#1609: terms are the New invoice picker, sent as a code, and its due date is left to the server', async () => {
    render(<InvoiceDetail invoice={entry({ terms: 'Net 14 (typed)', amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    const terms = screen.getByLabelText('Invoice terms');
    expect(terms.tagName).toBe('SELECT');
    expect(terms).toHaveValue('kept');
    expect(screen.getByRole('option', { name: 'As stored: Net 14 (typed)' })).toBeInTheDocument();
    await userEvent.selectOptions(terms, 'net_30');
    expect(screen.getByLabelText('Invoice due date')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    expect(updateInvoice).toHaveBeenCalledWith('inv1', { termsCode: 'net_30' });
  });
  it('#1609: a cleared number is refused beside Save, before any round trip', async () => {
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.clear(screen.getByLabelText('Invoice number'));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const banner = await screen.findByText('An invoice needs a number. Type one, or put the old one back.');
    expect(updateInvoice).not.toHaveBeenCalled();
    // Placed after the fields, directly above Save, not at the top of the form.
    const save = screen.getByRole('button', { name: /save changes/i });
    expect(banner.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      screen.getByLabelText('Invoice address').compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
  it('sends an emptied field as an empty string: clearing a wrong address is an edit', async () => {
    render(<InvoiceDetail invoice={entry({ address: '12 Elm St' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.clear(screen.getByLabelText('Invoice address'));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    expect(updateInvoice).toHaveBeenCalledWith('inv1', { address: '' });
  });
  it('keeps the four editable when the money is locked, and sends no money keys', async () => {
    render(
      <InvoiceDetail
        invoice={entry({ editScope: 'metadataOnly', client: 'Ana', paidCents: 1000 })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    expect(screen.getByText(/Kinfolk, address and\s+discount note can still be corrected/i)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Invoice Kinfolk'));
    await userEvent.type(screen.getByLabelText('Invoice Kinfolk'), 'Ana Rivera');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateInvoice).toHaveBeenCalled());
    expect(updateInvoice).toHaveBeenCalledWith('inv1', { client: 'Ana Rivera' });
  });
  it("refuses an address longer than the server's 500 characters before the round trip", async () => {
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await userEvent.click(screen.getByLabelText('Invoice address'));
    await userEvent.paste('x'.repeat(501));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Address cannot be more than 500 characters.')).toBeInTheDocument();
    expect(updateInvoice).not.toHaveBeenCalled();
  });
});
describe('InvoiceDetail archive and restore', () => {
  it('offers Archive in every state, because archiving is orthogonal to the money', () => {
    // Each stamp pairs the state with the editScope the server actually writes
    // for it (mytribe/functions/src/lib/invoiceEditPolicy.ts#invoiceEditScope).
    const stamps: readonly [InvoiceEntry['status'], InvoiceEntry['editScope']][] = [
      ['draft', 'all'],
      ['quote', 'all'],
      ['paid', 'none'],
      ['cancelled', 'none'],
      ['credit', 'none'],
    ];
    for (const [status, editScope] of stamps) {
      const { unmount } = render(<InvoiceDetail invoice={entry({ status, editScope })} onClose={vi.fn()} />);
      expect(screen.getByRole('button', { name: /^archive$/i })).toBeInTheDocument();
      unmount();
    }
    // Even an UNSTAMPED doc can be archived: the fail-soft withholds the money
    // affordances, not the filing ones.
    render(
      <InvoiceDetail invoice={entry({ status: 'sent' as unknown as InvoiceEntry['status'] })} onClose={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: /^archive$/i })).toBeInTheDocument();
  });
  it('confirms first, and says archiving is only tidying', async () => {
    render(<InvoiceDetail invoice={entry(PAID_STAMP)} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    expect(screen.getByText(/It is not deleted or cancelled, and Restore brings it back/i)).toBeInTheDocument();
    expect(screen.queryByText(/forgive what is owed/i)).toBeNull();
    expect(archiveInvoice).not.toHaveBeenCalled();
  });
  it('archives a settled invoice on confirm, sending no force flag', async () => {
    render(<InvoiceDetail invoice={entry(PAID_STAMP)} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(screen.getByRole('button', { name: /archive invoice/i }));
    await waitFor(() => expect(archiveInvoice).toHaveBeenCalledWith('inv1'));
    expect(archiveInvoice.mock.calls[0]).toHaveLength(1);
  });
  // #2090: archive is only tidying. Money owed is never archived, and the
  // prompt is the reason and the way forward, never an "Action failed".
  it('#2090: on an owed invoice, Archive says why it cannot and offers the write-off, never "Archive anyway"', async () => {
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    expect(
      screen.getByText(
        'This invoice still has $40.00 owing, so it cannot be archived. Record the payment, or write off the balance first.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /archive anyway/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /archive invoice/i })).toBeNull();
    expect(screen.queryByText(/action failed/i)).toBeNull();
    expect(archiveInvoice).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByTestId('archive-owed')).getByRole('button', { name: /write off balance/i }));
    expect(screen.getByTestId('write-off-confirm')).toBeInTheDocument();
  });
  it('#2090: a list that was behind the server gets the same prompt from the refusal code, not from the sentence', async () => {
    archiveInvoice.mockRejectedValueOnce(
      Object.assign(new Error('anything at all'), { details: { code: 'invoice_still_owing', owedCents: 1250 } }),
    );
    render(<InvoiceDetail invoice={entry(PAID_STAMP)} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(screen.getByRole('button', { name: /archive invoice/i }));
    expect(await screen.findByText(/still has \$12\.50 owing, so it cannot be archived/)).toBeInTheDocument();
    expect(archiveInvoice).toHaveBeenCalledTimes(1);
  });
  it('#2090: the write-off confirm names the household, the invoice number and the amount, then writes off exactly that', async () => {
    render(<InvoiceDetail invoice={entry({ amountDueCents: 4000 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^write off balance$/i }));
    expect(
      screen.getByText(
        'Write off $40.00 on invoice 1042 for The Whitfields? The household will no longer be asked to pay it, and it stops counting as outstanding. It is not recorded as a payment or as account credit, and it cannot be undone.',
      ),
    ).toBeInTheDocument();
    expect(writeOffInvoice).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Write off $40.00' }));
    await waitFor(() => expect(writeOffInvoice).toHaveBeenCalledWith('inv1', 4000));
    expect(
      await screen.findByText(
        'Balance of $40.00 written off. The household is no longer asked to pay it, and the invoice can be archived now.',
      ),
    ).toBeInTheDocument();
  });
  it('#2090: Cancel on the write-off confirm writes nothing off', async () => {
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^write off balance$/i }));
    await userEvent.click(within(screen.getByTestId('write-off-confirm')).getByRole('button', { name: /^cancel$/i }));
    expect(screen.queryByTestId('write-off-confirm')).toBeNull();
    expect(writeOffInvoice).not.toHaveBeenCalled();
  });
  it('#2090: a balance that moved since is shown at its new figure, and nothing is written off', async () => {
    writeOffInvoice.mockRejectedValueOnce(
      Object.assign(new Error('The balance on this invoice is now $15.00, not $40.00. Check it and try again.'), {
        details: { code: 'write_off_amount_changed', owedCents: 1500 },
      }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^write off balance$/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Write off $40.00' }));
    expect(await screen.findByText('The balance on this invoice is now $15.00, not $40.00. Check it and try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Write off $15.00' })).toBeInTheDocument();
  });
  it('#2090: any other refusal is shown in its own words and closes the confirm', async () => {
    writeOffInvoice.mockRejectedValueOnce(
      Object.assign(new Error('The balance on this invoice was already written off.'), { details: { code: 'write_off_already' } }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^write off balance$/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Write off $40.00' }));
    expect(await screen.findByText(/already written off/)).toBeInTheDocument();
    expect(screen.queryByTestId('write-off-confirm')).toBeNull();
  });
  it('#2090: Write off balance is offered only on an open invoice with money owed that is not archived', () => {
    const none: Partial<InvoiceEntry>[] = [
      { status: 'draft', editScope: 'all' },
      { status: 'quote', editScope: 'all' },
      PAID_STAMP,
      { ...WRITTEN_OFF_STAMP },
      { archivedAt: fakeTs('2026-07-20T00:00:00Z') },
    ];
    for (const over of none) {
      const { unmount } = render(<InvoiceDetail invoice={entry(over)} onClose={vi.fn()} />);
      expect(screen.queryByRole('button', { name: /^write off balance$/i })).toBeNull();
      unmount();
    }
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^write off balance$/i })).toBeInTheDocument();
  });
  it('#2090: a written-off invoice reads Written off, offers no collection action, and archives', async () => {
    render(<InvoiceDetail invoice={entry({ ...WRITTEN_OFF_STAMP, paidCents: 1000 })} onClose={vi.fn()} />);
    expect(screen.getByText('WRITTEN OFF')).toBeInTheDocument();
    expect(within(screen.getByTestId('written-off-fact')).getByText('$30.00')).toBeInTheDocument();
    expect(screen.queryByText('PAID')).toBeNull();
    expect(screen.queryByRole('button', { name: /send reminder/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /record payment|mark paid/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(screen.getByRole('button', { name: /archive invoice/i }));
    await waitFor(() => expect(archiveInvoice).toHaveBeenCalledWith('inv1'));
  });
  it('shows Restore, and an explanatory banner, on an already-archived invoice', async () => {
    render(<InvoiceDetail invoice={entry({ archivedAt: fakeTs('2026-07-20T00:00:00Z') })} onClose={vi.fn()} />);
    expect(screen.getByText(/has not been deleted or cancelled/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^restore$/i }));
    await userEvent.click(screen.getByRole('button', { name: /restore invoice/i }));
    await waitFor(() => expect(unarchiveInvoice).toHaveBeenCalledWith('inv1'));
  });
  // #2184: a failed restore or archive says so in plain words, never the
  // callable's name.
  it('#2184: a failed restore shows a plain sentence, never unarchiveInvoice', async () => {
    unarchiveInvoice.mockRejectedValueOnce(new Error('The invoice could not be restored. Try again.'));
    render(<InvoiceDetail invoice={entry({ archivedAt: fakeTs('2026-07-20T00:00:00Z') })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^restore$/i }));
    await userEvent.click(screen.getByRole('button', { name: /restore invoice/i }));
    expect(await screen.findByText('Could not restore: The invoice could not be restored. Try again.')).toBeInTheDocument();
    expect(screen.queryByText(/unarchiveInvoice/)).toBeNull();
  });
  it('#2184: a failed archive leads with Could not archive', async () => {
    archiveInvoice.mockRejectedValueOnce(Object.assign(new Error('internal'), { code: 'functions/internal' }));
    render(<InvoiceDetail invoice={entry({ ...WRITTEN_OFF_STAMP, paidCents: 1000 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(screen.getByRole('button', { name: /archive invoice/i }));
    expect(await screen.findByText(/^Could not archive: /)).toBeInTheDocument();
    expect(screen.queryByText(/archiveInvoice/)).toBeNull();
  });

  // #2168 review: an archived invoice is read-only until restored, and the
  // server refuses a send, an edit and a link on it, so none is offered.
  it('#2168: an archived draft offers Restore, and no Review and send, Edit or Link visits', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'draft', editScope: 'all', archivedAt: fakeTs('2026-07-20T00:00:00Z') })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /^restore$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /review and send/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /link visits/i })).toBeNull();
  });
  it('#2168: the same draft, not archived, offers all three (the control)', () => {
    render(<InvoiceDetail invoice={entry({ status: 'draft', editScope: 'all' })} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: /review and send/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^edit$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /link visits/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^archive$/i })).toBeInTheDocument();
  });
  it('#2168: a list row armed on Review and send does not open the send confirm on an archived draft', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'draft', editScope: 'all', archivedAt: fakeTs('2026-07-20T00:00:00Z') })}
        initialAction="reviewSend"
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /review and send/i })).toBeNull();
    expect(screen.getByRole('button', { name: /^restore$/i })).toBeInTheDocument();
  });
  it('#2168: an archived sent invoice offers no Edit or Link visits either', () => {
    render(<InvoiceDetail invoice={entry({ archivedAt: fakeTs('2026-07-20T00:00:00Z') })} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /link visits/i })).toBeNull();
    expect(screen.getByRole('button', { name: /^restore$/i })).toBeInTheDocument();
  });

  it('#2168: archiving a draft says its visits are back on the un-invoiced list', async () => {
    archiveInvoice.mockResolvedValueOnce({ releasedSessionIds: ['s1', 's2'] });
    render(<InvoiceDetail invoice={entry({ status: 'draft', editScope: 'all' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(screen.getByRole('button', { name: /archive invoice/i }));
    expect(await screen.findByText('Invoice archived. Its 2 visits are back on the un-invoiced list.')).toBeInTheDocument();
  });
  it('#2168: a restore that could not take a visit back says which, as a warning', async () => {
    const notice =
      '1 visit could not be taken back: the visit on 2026-06-02 is now on invoice 1042. Its line is still on this draft, so remove it in Edit before sending the draft.';
    unarchiveInvoice.mockResolvedValueOnce({ notice });
    render(<InvoiceDetail invoice={entry({ archivedAt: fakeTs('2026-07-20T00:00:00Z') })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^restore$/i }));
    await userEvent.click(screen.getByRole('button', { name: /restore invoice/i }));
    expect(await screen.findByText(`Invoice restored to the working list. ${notice}`)).toBeInTheDocument();
  });
  it('#2168: the archive and restore messages, in the same words as Android', () => {
    expect(archiveNoticeText(0)).toBe('Invoice archived.');
    expect(archiveNoticeText(1)).toBe('Invoice archived. Its visit is back on the un-invoiced list.');
    expect(restoreNoticeText('')).toBe('Invoice restored to the working list.');
  });

  // #406: this Archived notice used to have no close button at all — the
  // literal walk complaint, captured with this overlay open.
  it('the Archived notice can be dismissed without touching the archive state', async () => {
    render(<InvoiceDetail invoice={entry({ archivedAt: fakeTs('2026-07-20T00:00:00Z') })} onClose={vi.fn()} />);
    expect(screen.getByText(/has not been deleted or cancelled/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(screen.queryByText(/has not been deleted or cancelled/i)).toBeNull();
    // Restore is still offered: dismissing the notice is not the same as
    // restoring the invoice, and the archived state itself did not change.
    expect(screen.getByRole('button', { name: /^restore$/i })).toBeInTheDocument();
    expect(unarchiveInvoice).not.toHaveBeenCalled();
  });
});
/**
 * A1: the two panels this overlay went without. Before this change
 * `InvoiceDetail.tsx` contained no reference to `sessionIds` and none to the
 * payments subcollection, so an operator opening an invoice could see what it
 * was worth and nothing about which visits it billed or what had come in
 * against it.
 */
describe('the payments panel', () => {
  it('renders the subcollection rows, the collected total, and what is still owed', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        payments: [subPayment()],
        paidCents: 2000,
        amountDueCents: 2000,
      }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByText('check')).toBeInTheDocument();
    expect(screen.getByText('Jul 20, 2026')).toBeInTheDocument();
    expect(screen.getByText('#881')).toBeInTheDocument();
    expect(screen.getByText('Collected').closest('tr')).toHaveTextContent('$20.00');
    expect(screen.getByText('Still owed').closest('tr')).toHaveTextContent('$20.00');
  });
  it('#2470 an invoice brought over part paid shows what was paid before the move, counted in Collected', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({ payments: [subPayment({ amountCents: 1000 })], paidCents: 2500, broughtOverPaidCents: 1500, amountDueCents: 1500 }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    const line = await screen.findByTestId('invoice-ledger-brought-over');
    expect(line).toHaveTextContent('Paid in the old system');
    expect(line).toHaveTextContent('$15.00');
    expect(screen.getByText('Collected').closest('tr')).toHaveTextContent('$25.00');
    expect(screen.getByText('Still owed').closest('tr')).toHaveTextContent('$15.00');
  });
  it('#2470 with no rows at all, the brought-over line is the table, not the empty sentence', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ paidCents: 1500, broughtOverPaidCents: 1500, amountDueCents: 2500 }));
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByTestId('invoice-ledger-brought-over')).toHaveTextContent('$15.00');
    expect(screen.queryByText(/No payment has been recorded against this invoice/i)).toBeNull();
    expect(screen.getByText('Collected').closest('tr')).toHaveTextContent('$15.00');
  });
  it('says nothing has been recorded rather than rendering an empty table', async () => {
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(
      await screen.findByText(/No payment has been recorded against this invoice/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('Collected')).toBeNull();
  });
  it('points at Record payment only when the invoice is actually offering it', async () => {
    // A cancelled invoice has no Record payment button, so telling an operator
    // to use one is telling them to look for a control that is not there.
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByText(/Use Record payment below to log one/i)).toBeInTheDocument();
    render(
      <InvoiceDetail
        invoice={entry({ status: 'cancelled', editScope: 'none' })}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getAllByText(/No payment has been recorded against this invoice/i)).toHaveLength(2),
    );
    expect(screen.getAllByText(/Use Record payment below to log one/i)).toHaveLength(1);
  });
  it('reports a blank method as unrecorded, never as an empty cell', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        payments: [
          subPayment({ amountCents: 500, method: null, methodLabel: '', reference: null, paidAt: null, recordedBy: null }),
        ],
        paidCents: 500,
      }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByText('no method recorded')).toBeInTheDocument();
    expect(screen.getByText('no date recorded')).toBeInTheDocument();
  });
  it('keeps the root ledger in its OWN table, stated as not counted', async () => {
    // Two collections, two jobs. Folding them together would either double a
    // payment recorded through both paths or claim a balance had moved when it
    // had not.
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        payments: [subPayment({ amountCents: 4000, method: 'cash', reference: null, recordedBy: 'a1' })],
        paidCents: 4000,
        amountDueCents: 0,
        ledgerPayments: [
          ledgerPayment({ tipCents: 500, tipBasis: 'gross', feeCents: 271, reconciles: true }),
        ],
      }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    // #1595: what the history covers is the caption's info tip, not a
    // paragraph standing above the table.
    const explain = await screen.findByText(/NOT counted in the figures above/i);
    expect(explain.closest('[role="tooltip"]')).not.toBeNull();
    expect(explain.closest('caption')).toHaveTextContent(/^Payment history/);
    expect(document.querySelector('.invoice-ledger__explain')).toBeNull();
    // #1758: the table is named by the caption's words alone, never "Payment
    // history About this section", and described by the tip.
    const history = screen.getByRole('table', { name: 'Payment history' });
    expect(history).toHaveAccessibleDescription(/NOT counted in the figures above/i);
    // #1972: eight columns need the wide panel. In the standard 30rem one the
    // table overflowed on a desktop and Method was cut after its first letter.
    expect(history.closest('[role="dialog"]')).toHaveClass('dialog--wide');
    // The tip is its OWN column now, and the fee beside it. Neither goes
    // anywhere near the balance.
    expect(screen.getByText('Payment history', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('$5.00')).toBeInTheDocument();
    expect(screen.getByText('$2.71')).toBeInTheDocument();
    expect(screen.getByText('Collected').closest('tr')).toHaveTextContent('$40.00');
  });
  it('names the Stripe case: a ledger that covers a balance nothing settled', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        amountDueCents: 4000,
        ledgerPayments: [ledgerPayment({ recordedBy: null })],
      }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(
      await screen.findByText(/The ledger shows money this balance does not/i),
    ).toBeInTheDocument();
  });
  it('#2467: a part payment recorded properly raises no ledger warning', async () => {
    // $100.00 invoice, $60.00 recorded and applied: $40.00 owed beside a $60.00 row.
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        totalCents: 10000,
        paidCents: 6000,
        amountDueCents: 4000,
        payments: [subPayment({ amountCents: 6000 })],
        ledgerPayments: [
          ledgerPayment({
            amountCents: 6000,
            appliedCents: 6000,
            unappliedCents: 0,
            appliedInvoiceId: 'inv1',
            appliedInvoiceNumber: '1042',
          }),
        ],
      }),
    );
    render(<InvoiceDetail invoice={entry({ total: 100, amountDue: 40 })} onClose={vi.fn()} />);
    expect(await screen.findByRole('table', { name: 'Payment history' })).toBeInTheDocument();
    expect(screen.queryByText(/The ledger shows money this balance does not/i)).not.toBeInTheDocument();
  });
  it('#2467: a row with account credit beside what it applied raises no ledger warning', async () => {
    // $100.00 applied and $500.00 left as credit; $117.00 still owed.
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        totalCents: 21700,
        paidCents: 10000,
        amountDueCents: 11700,
        payments: [subPayment({ amountCents: 10000 })],
        ledgerPayments: [
          ledgerPayment({ amountCents: 60000, appliedCents: 10000, unappliedCents: 50000, appliedInvoiceId: 'inv1' }),
        ],
      }),
    );
    render(<InvoiceDetail invoice={entry({ total: 217, amountDue: 117 })} onClose={vi.fn()} />);
    expect(await screen.findByRole('table', { name: 'Payment history' })).toBeInTheDocument();
    expect(screen.queryByText(/The ledger shows money this balance does not/i)).not.toBeInTheDocument();
  });
  it('#1568: says nothing about "no payment" when the payment exists only in history (invoice #1018)', async () => {
    // $10.29 card payment in the root ledger, nothing in the settlement rows.
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        totalCents: 12750,
        amountDueCents: 11750,
        ledgerPayments: [ledgerPayment({ amountCents: 1029, tipCents: 0, recordedBy: null })],
      }),
    );
    render(<InvoiceDetail invoice={entry({ total: 127.5, amountDue: 117.5 })} onClose={vi.fn()} />);
    expect(await screen.findByText(/Payment history/i)).toBeInTheDocument();
    expect(screen.queryByText(/No payment has been recorded/i)).toBeNull();
    expect(screen.queryByText(/Use Record payment below to log one/i)).toBeNull();
    // No settlement table either: there is nothing in it to total.
    expect(screen.queryByText('Collected')).toBeNull();
  });
  it('#1568: a PAID invoice with only migrated history shows its caveat and no empty sentence (invoice #1010)', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        totalCents: 4000,
        amountDueCents: 0,
        ledgerPayments: [ledgerPayment({ tipCents: 500, reconciles: false, tipBasis: 'unknown' })],
      }),
    );
    render(
      <InvoiceDetail invoice={entry({ status: 'paid', amountDue: 0, editScope: 'none' })} onClose={vi.fn()} />,
    );
    expect(await screen.findByText(/Some of these rows cannot be reconciled/i)).toBeInTheDocument();
    expect(screen.queryByText(/No payment has been recorded/i)).toBeNull();
  });
  it('#1568: with no rows anywhere and nothing owed, drops the "nothing has come off" clause', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ totalCents: 4000, amountDueCents: 0 }));
    render(
      <InvoiceDetail invoice={entry({ status: 'paid', amountDue: 0, editScope: 'none' })} onClose={vi.fn()} />,
    );
    expect(await screen.findByText(/No payment has been recorded against this invoice\./i)).toBeInTheDocument();
    expect(screen.queryByText(/nothing has come off its balance/i)).toBeNull();
  });
  it('fails loud on a refused read, verbatim, and offers a retry', async () => {
    getInvoiceLedger.mockRejectedValueOnce(new Error('Invoice not found.'));
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByText(/Could not load: Invoice not found\./i)).toBeInTheDocument();
    // Not "there are no payments". The distinction is the whole point.
    expect(screen.queryByText(/No payment has been recorded/i)).toBeNull();
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/No payment has been recorded/i)).toBeInTheDocument();
  });
});
describe('the linked visits panel', () => {
  it('#1744: names each visit by its KinCare, never the stored key', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ sessions: [ledgerSession({ serviceType: 'visit_45' })] }));
    render(<InvoiceDetail invoice={entry({ sessionIds: ['s1'] })} onClose={vi.fn()} />);
    expect(await screen.findByRole('link', { name: 'Long walk' })).toBeInTheDocument();
    expect(screen.queryByText('visit_45')).toBeNull();
  });
  it('renders the visits the invoice bills', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({ sessions: [ledgerSession()] }),
    );
    render(<InvoiceDetail invoice={entry({ sessionIds: ['s1'] })} onClose={vi.fn()} />);
    expect(await screen.findByText('Dog walking')).toBeInTheDocument();
    expect(screen.getByText('Jul 10, 2026')).toBeInTheDocument();
    expect(screen.getByText('30 min')).toBeInTheDocument();
    expect(screen.getByText('completed')).toBeInTheDocument();
  });
  it('explains the panel in the heading\'s info tip, not a line under it (#1595)', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({ sessions: [ledgerSession()] }),
    );
    render(<InvoiceDetail invoice={entry({ sessionIds: ['s1'] })} onClose={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Linked visits' })).toBeInTheDocument();
    const explain = screen.getByText('The visits this invoice bills.');
    expect(explain.closest('[role="tooltip"]')).not.toBeNull();
    expect(document.querySelector('.invoice-ledger__subtitle')).toBeNull();
  });
  it('shows a visit with no recorded length as unrecorded, never as 0 min', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({ sessions: [ledgerSession({ durationMinutes: null })] }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByText('not recorded')).toBeInTheDocument();
    expect(screen.queryByText('0 min')).toBeNull();
  });
  it('says no visit is linked, and that the total is unattributed', async () => {
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByText(/No visit is linked to this invoice/i)).toBeInTheDocument();
  });
  it('names a claimed visit with no record behind it', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ missingSessionIds: ['ghost'] }));
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(
      await screen.findByText(/This invoice claims a visit that does not exist/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/ghost/)).toBeInTheDocument();
  });
  it('warns when a linked visit does not point back, because it can be billed twice', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({ sessions: [ledgerSession({ linkedBack: false })] }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(await screen.findByText(/does not point back/i)).toBeInTheDocument();
    expect(screen.getByText(/billed a second time/i)).toBeInTheDocument();
  });
  it('warns when a visit points at this invoice and the invoice does not claim it', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ orphanSessionIds: ['s-orphan'] }));
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(
      await screen.findByText(/points at this invoice, which does not claim it/i),
    ).toBeInTheDocument();
  });
});
/**
 * A1, second half: this app called ONLY `markInvoicePaid`, so a payment taken
 * through the web admin never reached the root `payments` ledger the Payments
 * screens read. #2269/#2230: the panel now makes ONE `recordPayment` call with
 * an `apply`, which pays the invoice and writes the ledger row together on the
 * server, so a reload can no longer leave one without the other.
 */
describe('recording a payment is one call that writes the settlement and the ledger row', () => {
  async function recordTwenty(invoice = entry({ amountDue: 40, total: 40 })) {
    render(<InvoiceDetail invoice={invoice} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await userEvent.type(screen.getByLabelText(/payment method/i), 'check');
    await userEvent.type(screen.getByLabelText(/payment reference/i), '#881');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
  }
  /**
   * #825: the client half of the fix, and the case that used to collect twice.
   *
   * The operator presses Record Payment, the call fails with something that
   * does not say whether it landed, and she presses again. What decides whether
   * that is one payment or two is whether the SECOND press carries the SAME
   * key: the server dedupes on it, so a held key makes the retry land on the
   * row the first press may already have written, and a fresh key per press
   * puts the duplicate straight back in the one case an operator produces one.
   */
  it('holds ONE key across a re-press, and keeps it when a figure changes before any answer (#2297)', async () => {
    // Two failures, so the dialog is still open for the third press. That is
    // the real shape of this defect: the operator only presses again because
    // the first press reported something.
    recordPayment.mockRejectedValueOnce(new Error('internal'));
    recordPayment.mockRejectedValueOnce(new Error('internal'));
    recordPayment.mockResolvedValue(
      paymentResult({ appliedCents: 2500, state: 'partial', paidCents: 2500, amountDueCents: 1500 }),
    );
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    // First press: fails in a way that cannot say whether the money moved.
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    // Second press, NOTHING TOUCHED in between. Same submission, same key.
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(2));
    const firstKey = recordPayment.mock.calls[0]![0].idempotencyKey;
    const secondKey = recordPayment.mock.calls[1]![0].idempotencyKey;
    expect(firstKey).toMatch(/^pay_\d{10,16}_[a-z0-9]{1,16}$/);
    expect(secondKey).toBe(firstKey);
    // #2297: A CHANGED FIGURE KEEPS THE KEY while no press has been answered.
    // Either earlier press may still commit, and a new key would let it land
    // beside this one. The server's answer says which payment is on record.
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '25');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(3));
    const thirdKey = recordPayment.mock.calls[2]![0].idempotencyKey;
    expect(thirdKey).toBe(firstKey);
    expect(recordPayment.mock.calls[2]![0].apply).toMatchObject({ amount: 25 });
    expect(markInvoicePaid).not.toHaveBeenCalled();
  });
  it('sends the applied part on the apply and the whole sum as the payment, in one call', async () => {
    recordPayment.mockResolvedValue(
      paymentResult({ appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 }),
    );
    await recordTwenty();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 20,
        invoiceId: 'inv1',
        invoiceNumber: '1042',
        kinfolkId: 'kf1',
        paymentMethod: 'check',
        referenceNumber: '#881',
        apply: { invoiceId: 'inv1', invoiceNumber: '1042', amount: 20 },
        idempotencyKey: expect.stringMatching(/^pay_\d{10,16}_[a-z0-9]{1,16}$/),
      }),
    );
    expect(recordPayment.mock.calls[0]![0]).not.toHaveProperty('settledByInvoicePaymentId');
    expect(markInvoicePaid).not.toHaveBeenCalled();
    expect(await screen.findByText(/\$20\.00 is still owed/i)).toBeInTheDocument();
  });
  it('applies THIS payment, not everything ever collected on the invoice', async () => {
    // The answer's `paidCents` is cumulative: a second $20 against a part-paid
    // invoice settles it at 4000. What is sent is still the $20 she typed.
    getInvoiceLedger.mockResolvedValue(ledgerResult({ paidCents: 2000, amountDueCents: 2000 }));
    recordPayment.mockResolvedValue(paymentResult({ appliedCents: 2000 }));
    await recordTwenty();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 20, apply: expect.objectContaining({ amount: 20 }) }),
    );
    expect(await screen.findByText(/paid in full/i)).toBeInTheDocument();
  });
  // #2299: A BLANK AMOUNT IS "PAY WHAT IS OWED", AND THE SERVER DECIDES WHAT
  // THAT IS. The panel sends the intent and only what was typed, never a
  // balance it worked out itself.
  const blankApply = { invoiceId: 'inv1', invoiceNumber: '1042', amount: 0, settleBalance: true };
  async function openBlankForm(invoice = entry({ amountDue: 40, total: 40 })) {
    render(<InvoiceDetail invoice={invoice} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
  }
  const pressRecord = () => userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
  it('a blank amount sends the intent to pay what is owed, not a figure from the panel', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ paidCents: 1500, amountDueCents: 2500 }));
    recordPayment.mockResolvedValue(paymentResult({ appliedCents: 2500, paidCents: 4000 }));
    await openBlankForm();
    await screen.findByText(/\$25\.00 to this invoice/i);
    await pressRecord();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    const sent = recordPayment.mock.calls[0]![0];
    expect(sent).toMatchObject({ amount: 0, tip: 0, creditToAccountCents: 0, apply: blankApply });
    expect(await screen.findByText(/paid in full/i)).toBeInTheDocument();
  });
  it('the payments never loaded and the invoice has only the old dollar balance: still the intent, never $0', async () => {
    // The #2299 case. The ledger read fails, and the doc carries no cents.
    getInvoiceLedger.mockRejectedValue(new Error('unavailable'));
    recordPayment.mockResolvedValue(paymentResult({ appliedCents: 2500, paidCents: 4000 }));
    await openBlankForm(entry({ amountDue: 0, total: 40 }));
    // No figure is made up from the old balance while it waits.
    expect(await screen.findByText(BLANK_AMOUNT_BALANCE_UNKNOWN)).toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00 to this invoice/i)).toBeNull();
    await pressRecord();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment.mock.calls[0]![0]).toMatchObject({ amount: 0, tip: 0, apply: blankApply });
    expect(await screen.findByText(/paid in full/i)).toBeInTheDocument();
  });
  it('a blank amount with a typed tip, payment amount and credit sends those as typed and nothing derived', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ amountDueCents: 4000 }));
    recordPayment.mockResolvedValue(paymentResult({ appliedCents: 4000 }, { creditedToAccountCents: 300 }));
    await openBlankForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '50');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '3');
    await pressRecord();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    // The tip box is blank, so 0 goes and the server takes the rest as tip.
    expect(recordPayment.mock.calls[0]![0]).toMatchObject({
      amount: 50,
      tip: 0,
      autoApply: true,
      creditToAccountCents: 300,
      apply: blankApply,
    });
  });
  it('a blank amount that the balance on screen cannot support is refused before it is sent', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ amountDueCents: 4000 }));
    await openBlankForm();
    await screen.findByText(/\$40\.00 to this invoice/i);
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '30');
    await pressRecord();
    // Said in the split line as she types, and again as the refusal.
    await waitFor(() =>
      expect(screen.getAllByText(/A payment of \$30\.00 does not cover the \$40\.00 applied/i)).toHaveLength(2),
    );
    expect(recordPayment).not.toHaveBeenCalled();
    // The figure it was refused against is the panel's own, so it is read again.
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(2));
  });
  it('says so when the server found a different balance than the one shown', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ amountDueCents: 4000 }));
    recordPayment.mockResolvedValue(paymentResult({ appliedCents: 2500, paidCents: 4000 }));
    await openBlankForm();
    await screen.findByText(/\$40\.00 to this invoice/i);
    await pressRecord();
    expect(
      await screen.findByText(/This invoice owed \$25\.00, not the \$40\.00 shown here, so \$25\.00 was applied to it\./i),
    ).toBeInTheDocument();
  });
  it('a refusal that names the balance shows it straight away and reads the payments again', async () => {
    // The panel loaded $40 owed. Another payment landed; $25 is owed now.
    getInvoiceLedger.mockResolvedValueOnce(ledgerResult({ amountDueCents: 4000 }));
    let releaseReload: (v: unknown) => void = () => {};
    getInvoiceLedger.mockImplementationOnce(() => new Promise((resolve) => { releaseReload = resolve; }));
    recordPayment.mockRejectedValueOnce(
      Object.assign(
        new Error('$40.00 is more than the $25.00 still owed on this invoice. Apply $25.00 and record the rest of the payment as tip.'),
        { code: 'functions/failed-precondition', details: { code: 'invoice_amount_exceeds_balance', amountDueCents: 2500 } },
      ),
    );
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await screen.findByText(/\$40\.00 to this invoice/i);
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '40');
    await pressRecord();
    // The server's sentence says what is owed now.
    expect(await screen.findByText(/\$25\.00 still owed on this invoice/i)).toBeInTheDocument();
    // Before the reload answers, the form already works from the $25.00.
    expect(screen.getByRole('status', { name: /where this payment goes/i })).toHaveTextContent(
      /\$25\.00 to this invoice, \$15\.00 tip/i,
    );
    expect(screen.getByLabelText(/amount collected/i)).toHaveAttribute('placeholder', '25.00');
    expect(getInvoiceLedger).toHaveBeenCalledTimes(2);
    // The reload's own figure then takes over.
    await act(async () => {
      releaseReload(ledgerResult({ paidCents: 2000, amountDueCents: 2000 }));
    });
    await waitFor(() =>
      expect(screen.getByRole('status', { name: /where this payment goes/i })).toHaveTextContent(
        /\$20\.00 to this invoice/i,
      ),
    );
  });
  it('a server from before this change refuses a blank Amount: nothing is recorded and the form says to enter the amount', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ amountDueCents: 4000 }));
    recordPayment.mockRejectedValueOnce(
      Object.assign(
        new Error('Nothing was entered against invoice 1029. Enter an amount to apply, or leave the invoice off the payment.'),
        { code: 'functions/failed-precondition', details: { code: 'apply_zero_amount' } },
      ),
    );
    await openBlankForm();
    await screen.findByText(/\$40\.00 to this invoice/i);
    await pressRecord();
    expect(
      await screen.findByText('This payment was not recorded. Enter the amount collected, then record it again.'),
    ).toBeInTheDocument();
    // Not the older server's sentence about a choice this form does not have.
    expect(screen.queryByText(/leave the invoice off the payment/i)).not.toBeInTheDocument();
    // One call, refused: no second attempt with a figure of the panel's own.
    expect(recordPayment).toHaveBeenCalledTimes(1);
    expect(recordPayment.mock.calls[0]![0].apply).toEqual(expect.objectContaining({ amount: 0, settleBalance: true }));
    // The form is still open to take the amount.
    expect(screen.getByLabelText(/amount collected/i)).toBeInTheDocument();
  });
  it('and with a tip typed, that server refuses on the tip first: the form still says to enter the amount', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ amountDueCents: 4000 }));
    recordPayment.mockRejectedValueOnce(
      Object.assign(
        new Error('A tip of $5.00 does not fit inside a payment of $0.00. The tip is part of what the client paid, not an addition to it.'),
        { code: 'functions/invalid-argument', details: { code: 'tip_exceeds_amount' } },
      ),
    );
    await openBlankForm();
    await userEvent.type(screen.getByLabelText(/^tip/i), '5');
    await pressRecord();
    expect(
      await screen.findByText('This payment was not recorded. Enter the amount collected, then record it again.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/does not fit inside a payment of \$0\.00/i)).not.toBeInTheDocument();
    expect(recordPayment).toHaveBeenCalledTimes(1);
  });
  it('a refusal with no balance in it still reads the payments again', async () => {
    recordPayment.mockRejectedValueOnce(new Error('Invoice is already settled.'));
    getInvoiceLedger.mockResolvedValueOnce(ledgerResult({ amountDueCents: 4000 }));
    getInvoiceLedger.mockResolvedValue(ledgerResult({ paidCents: 4000, amountDueCents: 0 }));
    await recordTwenty();
    expect(await screen.findByText(/Could not save: Invoice is already settled\./i)).toBeInTheDocument();
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/This invoice owes nothing/i)).toBeInTheDocument();
  });
  it('a refusal records nothing and says why: no payment happened', async () => {
    recordPayment.mockRejectedValueOnce(new Error('Invoice is already settled.'));
    await recordTwenty();
    expect(await screen.findByText(/Could not save: Invoice is already settled\./i)).toBeInTheDocument();
    expect(recordPayment).toHaveBeenCalledTimes(1);
    expect(markInvoicePaid).not.toHaveBeenCalled();
    expect(screen.queryByText(/payment recorded/i)).toBeNull();
  });
  it('reloads the ledger after a payment, so the panel is not describing the invoice as it was', async () => {
    await recordTwenty();
    // Once on mount, once after the write.
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(2));
  });
});
/**
 * `initialAction`: the panel opened ALREADY ON a confirm step, which is how the
 * Invoices list's per-row quick action reaches an action without a second click
 * and without a second confirm flow whose wording could drift from this one.
 *
 * It ARMS; it never performs. And it is validated against the stored state
 * rather than trusted, because the live listener can deliver a newer doc between
 * the row click and this render.
 */
describe('InvoiceDetail initialAction', () => {
  it('opens on the reminder confirm step without calling anything', () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    render(<InvoiceDetail invoice={entry()} initialAction="reminder" onClose={vi.fn()} />);
    expect(screen.getByText(/sends a real payment-reminder notification/i)).toBeInTheDocument();
    expect(sendInvoiceReminder).not.toHaveBeenCalled();
  });
  it('opens on the review-and-send confirm step for a draft', () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    render(
      <InvoiceDetail
        invoice={entry({ status: 'draft' })}
        initialAction="reviewSend"
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/sends the draft to the household on file/i)).toBeInTheDocument();
  });
  it('opens on the receipt confirm step for a paid invoice', () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    render(
      <InvoiceDetail
        invoice={entry({ status: 'paid', amountDue: 0, editScope: 'none' })}
        initialAction="receipt"
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('This issues a receipt for this invoice. Continue?')).toBeInTheDocument();
  });
  it('performs the armed action on confirm, exactly as the in-panel button does', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    sendInvoiceReminder.mockResolvedValue(reminderSent());
    render(<InvoiceDetail invoice={entry()} initialAction="reminder" onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    await waitFor(() => expect(sendInvoiceReminder).toHaveBeenCalledWith('inv1'));
  });
  it('fails loud on the armed action, naming the callable', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    sendInvoiceReminder.mockRejectedValue(new Error('permission-denied'));
    render(<InvoiceDetail invoice={entry()} initialAction="reminder" onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    expect(await screen.findByText(/Could not send: permission-denied/i)).toBeInTheDocument();
  });
  it('IGNORES an action the stored state does not permit, falling back to the action list', () => {
    // The list armed "reminder" off an open invoice; by the time this renders,
    // the live listener has delivered the PAID doc. A reminder confirm here
    // would offer to nag a household that has already paid.
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    render(
      <InvoiceDetail
        invoice={entry({ status: 'paid', amountDue: 0, editScope: 'none' })}
        initialAction="reminder"
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(/sends a real payment-reminder notification/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Generate receipt' })).toBeInTheDocument();
  });
  it('IGNORES an armed action on a doc with no recognizable state stamp', () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    render(
      <InvoiceDetail
        invoice={entry({ status: 'weird' as InvoiceEntry['status'] })}
        initialAction="reminder"
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(/sends a real payment-reminder notification/i)).toBeNull();
    expect(screen.getByText(/carries no recognized state/i)).toBeInTheDocument();
  });
  it('cancelling the armed step lands on the action list and does not re-arm', async () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    render(<InvoiceDetail invoice={entry()} initialAction="reminder" onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/sends a real payment-reminder notification/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
  it('opens on the plain action list when nothing is armed', () => {
    getInvoiceLedger.mockResolvedValue(ledgerResult());
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    expect(screen.queryByText(/sends a real payment-reminder notification/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeInTheDocument();
  });
});
/**
 * ── THE FEE / TIP / AUTO-APPLY FORM, 2026-08-04 ───────────────────────────
 *
 * The operator's legacy Add New Transaction screen carried Fees, Tip, an
 * Unapplied Balance, an Auto-apply toggle, staff Notes and a Send Confirmation
 * Email switch alongside the amount. None of them existed here. Invoice #1029
 * is what their absence cost: Amount $137.50, Applied $127.50, Tip $7.29, and
 * $2.71 that nothing on the record could account for.
 */
describe('the record-payment form: fee, gross tip, notes and the two switches', () => {
  // #1566: the ledger agrees with the $127.50 invoice these cases open, since
  // the applied part now stops at the ledger's balance.
  beforeEach(() => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ totalCents: 12750, amountDueCents: 12750 }));
  });
  async function openForm(invoice = entry({ amountDue: 127.5, total: 127.5 })) {
    render(<InvoiceDetail invoice={invoice} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
  }
  async function submit() {
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
  }
  it('offers every field her legacy screen had, beside the one that was already here', async () => {
    await openForm();
    expect(screen.getByLabelText(/amount collected/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/tip in dollars/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/processor fee in dollars/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/staff-only notes/i)).toBeInTheDocument();
    // #988: the auto-apply tick is gone; credit is an amount she enters.
    expect(screen.getByLabelText(/leave as account credit/i)).toHaveValue('');
    expect(screen.queryByLabelText(/automatically apply any unapplied amount/i)).toBeNull();
    expect(screen.getByLabelText(/send a confirmation email/i)).toBeInTheDocument();
  });
  it('records invoice #1029: the gross tip and the fee, on top of what settled the bill', async () => {
    recordPayment.mockResolvedValue(
      paymentResult({ appliedCents: 12750, totalCents: 12750, paidCents: 12750 }),
    );
    await openForm();
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '127.50');
    await userEvent.type(screen.getByLabelText(/tip in dollars/i), '10');
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), '2.71');
    await submit();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    // ONE call: the invoice takes the APPLIED part alone, and the row is the
    // whole TRANSACTION, $137.50 with the tip.
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 137.5,
        tip: 10,
        fee: 2.71,
        apply: expect.objectContaining({ invoiceId: 'inv1', amount: 127.5 }),
      }),
    );
    expect(markInvoicePaid).not.toHaveBeenCalled();
  });
  it('sends ONE apply for the applied part, and no settlement id from an earlier step', async () => {
    // #2269: the server applies it in the same transaction that writes the
    // row. There is no earlier `markInvoicePaid` step whose settlement this
    // call would have to name, so it names none.
    await openForm();
    await submit();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    const sent = recordPayment.mock.calls[0]![0];
    expect(sent.apply).toEqual({ invoiceId: 'inv1', invoiceNumber: '1042', amount: 127.5 });
    expect(sent).not.toHaveProperty('settledByInvoicePaymentId');
    expect(markInvoicePaid).not.toHaveBeenCalled();
  });
  it('sends zero for an untouched tip and fee, which is what a blank box means', async () => {
    await openForm();
    await submit();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment).toHaveBeenCalledWith(expect.objectContaining({ tip: 0, fee: 0 }));
  });
  it('sends the switches OFF unless she turned them on', async () => {
    // A confirmation is a message to a real household. It goes out because she
    // ticked the box, never because the panel assumed she meant to.
    await openForm();
    await submit();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({ autoApply: false, creditToAccountCents: 0, sendConfirmationEmail: false }),
    );
  });
  it('#988: sends the credit she entered, in cents, and the rest of the leftover as tip', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '20');
    await userEvent.click(screen.getByLabelText(/send a confirmation email/i));
    await submit();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 200,
        tip: 52.5,
        autoApply: true,
        creditToAccountCents: 2000,
        sendConfirmationEmail: true,
      }),
    );
  });
  it('sends the staff notes, trimmed', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/staff-only notes/i), '  took the fee out of the tip  ');
    await submit();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({ notes: 'took the fee out of the tip' }),
    );
  });
  it('clears every new field between one payment and the next', async () => {
    // A tip left in the box from the last household is a tip recorded against
    // the wrong one.
    await openForm();
    await userEvent.type(screen.getByLabelText(/tip in dollars/i), '10');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '5');
    await userEvent.click(screen.getByLabelText(/send a confirmation email/i));
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(screen.getByLabelText(/tip in dollars/i)).toHaveValue('');
    expect(screen.getByLabelText(/leave as account credit/i)).toHaveValue('');
    expect(screen.getByLabelText(/send a confirmation email/i)).not.toBeChecked();
  });
});
describe('the record-payment form: refusals it makes before any money moves', () => {
  // #1566: the ledger agrees with the $127.50 invoice these cases open, since
  // the applied part now stops at the ledger's balance.
  beforeEach(() => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ totalCents: 12750, amountDueCents: 12750 }));
  });
  async function openForm() {
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
  }
  it('refuses an unreadable tip instead of silently recording none', async () => {
    // Reading "abc" as $0 would drop a tip she believes she entered.
    await openForm();
    await userEvent.type(screen.getByLabelText(/tip in dollars/i), 'abc');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/"abc" is not a tip/i)).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('refuses an unreadable fee the same way', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), 'lots');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/"lots" is not a fee/i)).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('refuses a negative fee, which is not a fee', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), '-2.71');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/is not a fee/i)).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('refuses a payment that does not cover what is applied plus the tip', async () => {
    // The mis-key the Unapplied Balance exists to catch, refused BEFORE
    // the payment is sent, so nothing is recorded.
    await openForm();
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '127.50');
    await userEvent.type(screen.getByLabelText(/tip in dollars/i), '10');
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '100');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect((await screen.findAllByText(/does not cover/i)).length).toBeGreaterThan(0);
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('#988: refuses a credit larger than what is left after the applied part', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '72.51');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect((await screen.findAllByText(/more than the \$72\.50 left/i)).length).toBeGreaterThan(0);
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('#988: refuses a typed tip and credit that do not add up to the payment', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/tip in dollars/i), '10');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '20');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect((await screen.findAllByText(/add up to \$157\.50, not the \$200\.00 paid/i)).length).toBeGreaterThan(0);
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('#988: refuses an unreadable credit instead of recording none', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), 'some');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/"some" is not an amount of account credit/i)).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('#988: refuses credit on an invoice with no household', async () => {
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5, kinfolkId: '' })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '20');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/account credit needs a household/i)).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
  });
});
describe('#988 where the payment goes, shown before Save', () => {
  // #1566: the ledger agrees with the $127.50 invoice these cases open, since
  // the applied part now stops at the ledger's balance.
  beforeEach(() => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ totalCents: 12750, amountDueCents: 12750 }));
  });
  async function openForm(amountDue = 127.5) {
    render(<InvoiceDetail invoice={entry({ amountDue, total: amountDue })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
  }
  const line = () => screen.getByRole('status', { name: /where this payment goes/i });
  it('the ordinary payment: all of it to the invoice, no tip, no credit', async () => {
    await openForm();
    expect(line()).toHaveTextContent('$127.50 paid');
    expect(line()).toHaveTextContent('$127.50 to this invoice, $0.00 tip, $0.00 account credit.');
  });
  it('a bigger payment: the tip defaults to paid minus applied', async () => {
    // $200 against a $127.50 bill: $72.50 is tip unless she leaves some as credit.
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await waitFor(() => expect(line()).toHaveTextContent('$200.00 paid'));
    expect(line()).toHaveTextContent('$127.50 to this invoice, $72.50 tip, $0.00 account credit.');
  });
  it('credit she enters comes out of the tip, not out of the bill', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '20');
    await waitFor(() =>
      expect(line()).toHaveTextContent('$127.50 to this invoice, $52.50 tip, $20.00 account credit.'),
    );
  });
  it('says the fee comes out of the tip, and the fee moves nothing else', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), '2.71');
    await waitFor(() => expect(line()).toHaveTextContent('$72.50 tip (the $2.71 fee comes out of it)'));
  });
  it('#1975 says a credit typed with Payment amount blank is on top of the amount collected', async () => {
    await openForm();
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '100');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '500');
    await waitFor(() => expect(line()).toHaveTextContent('$600.00 paid'));
    expect(line()).toHaveTextContent(
      'The $500.00 credit is on top of the $100.00 collected. If the household paid less, enter what they paid under Payment amount.',
    );
  });
  it('#1975 says nothing about on top when the payment amount is typed', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '20');
    await waitFor(() => expect(line()).toHaveTextContent('$20.00 account credit.'));
    expect(line()).not.toHaveTextContent(/on top/);
  });
  it('#1975 refuses a fee larger than the payment, on the line and on Record', async () => {
    await openForm();
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '100');
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), '500');
    await waitFor(() =>
      expect(line()).toHaveTextContent('A fee of $500.00 is more than the $100.00 payment it came out of. Check the fee.'),
    );
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/Action failed/i)).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
  });
  it('#1975 a fee larger than the tip comes out of the payment, and is recorded', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), '3');
    await waitFor(() => expect(line()).toHaveTextContent('$0.00 tip (the $3.00 fee comes out of the payment)'));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment.mock.calls[0]![0]).toMatchObject({ fee: 3 });
  });
  it('#1975 asks about a tip larger than the invoice, and records only once it is ticked', async () => {
    await openForm();
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '9999999');
    await waitFor(() => expect(line()).toHaveTextContent('$9,999,871.50 tip'));
    const tick = screen.getByRole('checkbox', { name: /the \$9,999,871\.50 tip is right/i });
    expect(tick).toHaveAccessibleName(
      "The $9,999,871.50 tip is right. It is more than this invoice's $127.50 total.",
    );
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(
      await screen.findByText("The tip is more than this invoice's total. Check the amounts, or tick the box to say the tip is right."),
    ).toBeInTheDocument();
    expect(recordPayment).not.toHaveBeenCalled();
    await userEvent.click(tick);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment.mock.calls[0]![0]).toMatchObject({ amount: 9999999, tip: 9999871.5 });
  });
  it('#1975 a tick for one tip does not carry to a different one', async () => {
    await openForm();
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '1000');
    await userEvent.click(await screen.findByRole('checkbox', { name: /tip is right/i }));
    await userEvent.clear(amount);
    await userEvent.type(amount, '2000');
    expect(await screen.findByRole('checkbox', { name: /\$1,872\.50 tip is right/i })).not.toBeChecked();
    // A tip no larger than the invoice asks nothing.
    await userEvent.clear(amount);
    await userEvent.type(amount, '200');
    expect(screen.queryByRole('checkbox', { name: /tip is right/i })).not.toBeInTheDocument();
  });
  it('shows the refusal while the figures do not add up', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.type(screen.getByLabelText(/leave as account credit/i), '80');
    await waitFor(() => expect(line()).toHaveTextContent(/more than the \$72\.50 left/));
  });
  it('shows NOTHING rather than a figure derived from a half-typed number', async () => {
    await openForm();
    await userEvent.type(screen.getByLabelText(/tip in dollars/i), 'abc');
    expect(await screen.findByText(/cannot be read/i)).toBeInTheDocument();
  });
});
describe('#988 paymentSplit, the arithmetic behind that line', () => {
  const base = {
    paymentTotal: '',
    applied: '127.50',
    tip: '',
    credit: '',
    fallbackApplied: 127.5,
    amountDueCents: 12750 as number | null,
  };
  it('blank payment amount: paid is applied + tip + credit', () => {
    expect(paymentSplit({ ...base, tip: '10' })).toEqual({
      ok: true,
      paidCents: 13750,
      appliedCents: 12750,
      tipCents: 1000,
      creditCents: 0,
      overCents: 0,
    });
  });
  it('blank tip takes the rest after applied and credit', () => {
    expect(paymentSplit({ ...base, paymentTotal: '200', credit: '20' })).toEqual({
      ok: true,
      paidCents: 20000,
      appliedCents: 12750,
      tipCents: 5250,
      creditCents: 2000,
      overCents: 0,
    });
  });
  it('the whole leftover can be credit, leaving no tip', () => {
    expect(paymentSplit({ ...base, paymentTotal: '200', credit: '72.50' })).toMatchObject({
      ok: true,
      tipCents: 0,
      creditCents: 7250,
    });
  });
  it('a blank applied box means the amount due', () => {
    expect(paymentSplit({ ...base, applied: '', paymentTotal: '130' })).toMatchObject({
      ok: true,
      appliedCents: 12750,
      tipCents: 250,
    });
  });
  it('refuses a credit one cent over the leftover', () => {
    expect(paymentSplit({ ...base, paymentTotal: '200', credit: '72.51' })).toMatchObject({ ok: false });
  });
  it('refuses a payment smaller than the applied part', () => {
    expect(paymentSplit({ ...base, paymentTotal: '100' })).toMatchObject({ ok: false });
  });
  it('null for anything half-typed', () => {
    expect(paymentSplit({ ...base, credit: 'x' })).toBeNull();
    expect(paymentSplit({ ...base, tip: '-1' })).toBeNull();
  });
});
describe('#1566 an amount over the balance is tip, never applied to the invoice', () => {
  // The walk: INV-2026-0001, $78.50 owed, Amount collected 100, Fees 2.
  const due = {
    paymentTotal: '',
    applied: '100',
    tip: '',
    credit: '',
    fallbackApplied: 78.5,
    amountDueCents: 7850 as number | null,
  };
  it('blank payment amount: the invoice takes $78.50 and the $21.50 over is tip', () => {
    expect(paymentSplit(due)).toEqual({
      ok: true,
      paidCents: 10000,
      appliedCents: 7850,
      tipCents: 2150,
      creditCents: 0,
      overCents: 2150,
    });
  });
  it('a typed tip is added to the part over the balance', () => {
    expect(paymentSplit({ ...due, tip: '5' })).toMatchObject({
      ok: true,
      paidCents: 10500,
      appliedCents: 7850,
      tipCents: 2650,
    });
  });
  it('typed payment amount, blank tip: the tip is everything past the balance', () => {
    expect(paymentSplit({ ...due, paymentTotal: '100' })).toMatchObject({
      ok: true,
      paidCents: 10000,
      appliedCents: 7850,
      tipCents: 2150,
      creditCents: 0,
    });
  });
  it('credit she types comes out of the part over the balance', () => {
    expect(paymentSplit({ ...due, paymentTotal: '100', credit: '10' })).toMatchObject({
      ok: true,
      appliedCents: 7850,
      tipCents: 1150,
      creditCents: 1000,
    });
  });
  it('a typed tip that no longer adds up is refused, and says why', () => {
    const split = paymentSplit({ ...due, paymentTotal: '100', tip: '21.50' });
    expect(split).toMatchObject({ ok: false });
    if (split === null || split.ok) return;
    expect(split.error).toContain('add up to $121.50, not the $100.00 paid');
    expect(split.error).toContain('The invoice owes $78.50, so $21.50 of the amount collected counts as tip.');
  });
  it('exactly the balance is unchanged', () => {
    expect(paymentSplit({ ...due, applied: '78.50' })).toEqual({
      ok: true,
      paidCents: 7850,
      appliedCents: 7850,
      tipCents: 0,
      creditCents: 0,
      overCents: 0,
    });
  });
  it('a blank amount settles the known balance, not the dollar scalar', () => {
    expect(paymentSplit({ ...due, applied: '', fallbackApplied: 0 })).toMatchObject({
      ok: true,
      appliedCents: 7850,
      tipCents: 0,
    });
  });
  it('an unknown balance caps nothing; the server refusal then says what is owed', () => {
    // A stale $0 scalar must never turn the whole payment into tip.
    expect(paymentSplit({ ...due, amountDueCents: null })).toMatchObject({
      ok: true,
      appliedCents: 10000,
      tipCents: 0,
      overCents: 0,
    });
  });
  it('an invoice that owes nothing takes no payment', () => {
    expect(paymentSplit({ ...due, amountDueCents: 0 })).toEqual({
      ok: false,
      error: 'This invoice owes nothing, so no payment can be recorded against it.',
    });
  });
});
describe('#1566 the record-payment dialog on a $78.50 balance', () => {
  beforeEach(() => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ totalCents: 7850, amountDueCents: 7850 }));
  });
  const line = () => screen.getByRole('status', { name: /where this payment goes/i });
  async function openAndType() {
    render(<InvoiceDetail invoice={entry({ amountDue: 78.5, total: 78.5 })} onClose={vi.fn()} />);
    await screen.findByText(/Collected|No payment has been recorded/i);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '100');
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), '2');
  }
  it('the summary line says the invoice takes $78.50 and the rest is tip, fee out of it', async () => {
    await openAndType();
    await waitFor(() => expect(line()).toHaveTextContent('$100.00 paid'));
    expect(line()).toHaveTextContent(
      '$78.50 to this invoice, $21.50 tip (the $2.00 fee comes out of it), $0.00 account credit.',
    );
    expect(line()).toHaveTextContent('The invoice owes $78.50, so the $21.50 over it is tip.');
  });
  it('settles with $78.50 and books the $21.50 as gross tip with the $2 fee', async () => {
    recordPayment.mockResolvedValue(
      paymentResult({ appliedCents: 7850, totalCents: 7850, paidCents: 7850 }),
    );
    await openAndType();
    await userEvent.type(screen.getByLabelText(/payment method/i), 'venmo');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 100,
        tip: 21.5,
        fee: 2,
        creditToAccountCents: 0,
        autoApply: false,
        apply: expect.objectContaining({ amount: 78.5 }),
      }),
    );
    expect(markInvoicePaid).not.toHaveBeenCalled();
  });
});
describe('what the operator is told after the payment lands', () => {
  // #1975: the ledger agrees with the $127.50 invoice these cases open, so a
  // payment over the balance is not read as a tip larger than the invoice.
  beforeEach(() => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ totalCents: 12750, amountDueCents: 12750 }));
  });
  it('says where the leftover went when it became account credit', async () => {
    recordPayment.mockResolvedValue({
      ok: true,
      paymentId: 'led1',
      kinfolkId: 'kf1',
      amountCents: 30000,
      tipCents: 0,
      feeCents: 0,
      tipBasis: 'gross',
      appliedCents: 0,
      unappliedCents: 17250,
      proceedsCents: 30000,
      tipNetCents: 0,
      autoApply: true,
      application: settledResult(),
      creditedToAccountCents: 17250,
      confirmationEmailSent: false,
    });
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/added to the household's account credit/i)).toBeInTheDocument();
  });
  it('#988: says nothing about account credit when the server credited none', async () => {
    recordPayment.mockResolvedValue({
      ok: true,
      paymentId: 'led1',
      kinfolkId: 'kf1',
      amountCents: 20000,
      tipCents: 7250,
      feeCents: 0,
      tipBasis: 'gross',
      appliedCents: 12750,
      unappliedCents: 0,
      proceedsCents: 20000,
      tipNetCents: 7250,
      autoApply: false,
      application: settledResult(),
      creditedToAccountCents: 0,
      confirmationEmailSent: false,
    });
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.type(screen.getByLabelText(/total payment amount/i), '200');
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/invoice is paid in full/i)).toBeInTheDocument();
    expect(screen.queryByText(/added to the household's account credit/i)).toBeNull();
  });
  it('says the confirmation did NOT go out rather than letting her assume it did', async () => {
    recordPayment.mockResolvedValue({
      ok: true,
      paymentId: 'led1',
      kinfolkId: 'kf1',
      amountCents: 12750,
      tipCents: 0,
      feeCents: 0,
      tipBasis: 'gross',
      appliedCents: 0,
      unappliedCents: 12750,
      proceedsCents: 12750,
      tipNetCents: 0,
      autoApply: false,
      application: settledResult(),
      creditedToAccountCents: 0,
      confirmationEmailSent: false,
      householdNoPortalAccount: true,
      officeNoticePending: false,
    });
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByLabelText(/send a confirmation email/i));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(
      await screen.findByText(/confirmation email did not go out: the household has no portal account/i),
    ).toBeInTheDocument();
    // Nothing was pending for the office, so nothing is said about it.
    expect(screen.queryByText(/office copy of the payment notice/i)).not.toBeInTheDocument();
  });
  it('#1511: a confirmation that reached the household in the app only is said so, in a warning, never as "did not go out"', async () => {
    recordPayment.mockResolvedValue({
      ok: true,
      paymentId: 'led1',
      kinfolkId: 'kf1',
      amountCents: 12750,
      tipCents: 0,
      feeCents: 0,
      tipBasis: 'gross',
      appliedCents: 0,
      unappliedCents: 12750,
      proceedsCents: 12750,
      tipNetCents: 0,
      autoApply: false,
      application: settledResult(),
      creditedToAccountCents: 0,
      // The server's word: the record exists, no channel carried it.
      confirmationEmailSent: false,
      confirmationAppOnly: true,
      householdNoPortalAccount: false,
      officeNoticePending: false,
    });
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByLabelText(/send a confirmation email/i));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(
      await screen.findByText(
        /The confirmation reached the household in the app only\. Email and text are off for this household\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/confirmation email did not go out/i)).toBeNull();
    expect(screen.getByText('Done, but not all of it')).toBeInTheDocument();
  });
  it('#1511: an app-only flag is only read when a confirmation was asked for', async () => {
    recordPayment.mockResolvedValue({
      ok: true,
      paymentId: 'led1',
      kinfolkId: 'kf1',
      amountCents: 12750,
      tipCents: 0,
      feeCents: 0,
      tipBasis: 'gross',
      appliedCents: 0,
      unappliedCents: 12750,
      proceedsCents: 12750,
      tipNetCents: 0,
      autoApply: false,
      application: settledResult(),
      creditedToAccountCents: 0,
      confirmationEmailSent: false,
      confirmationAppOnly: true,
      householdNoPortalAccount: false,
      officeNoticePending: false,
    });
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/paid in full/i)).toBeInTheDocument();
    expect(screen.queryByText(/in the app only/i)).toBeNull();
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
  // #866 fourth review: the two reasons are not the same, and the note used to
  // blame a missing portal account for both.
  it('says the OFFICE copy did not go out when the roster could not be read, without blaming the household', async () => {
    recordPayment.mockResolvedValue({
      ok: true,
      paymentId: 'led1',
      kinfolkId: 'kf1',
      amountCents: 12750,
      tipCents: 0,
      feeCents: 0,
      tipBasis: 'gross',
      appliedCents: 0,
      unappliedCents: 12750,
      proceedsCents: 12750,
      tipNetCents: 0,
      autoApply: false,
      application: settledResult(),
      creditedToAccountCents: 0,
      confirmationEmailSent: true,
      householdNoPortalAccount: false,
      officeNoticePending: true,
    });
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByLabelText(/send a confirmation email/i));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(
      await screen.findByText(/office copy of the payment notice did not go out, because the admin roster could not be read/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/portal account/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/confirmation email did not go out/i)).not.toBeInTheDocument();
  });
  // #2269: one call records the payment and sends the confirmation, so a
  // failed call means neither happened, and the panel says the call failed
  // rather than claiming any part of it landed.
  it('a failed call with the confirmation ticked shows an error, and claims nothing was recorded or sent', async () => {
    recordPayment.mockRejectedValue(new Error('internal'));
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.click(screen.getByLabelText(/send a confirmation email/i));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    expect(await screen.findByText(/internal/i)).toBeInTheDocument();
    expect(screen.queryByText(/payment recorded/i)).toBeNull();
    expect(screen.queryByText(/confirmation email did not go out/i)).toBeNull();
    expect(screen.queryByText(/payment ledger row did not save/i)).toBeNull();
    expect(markInvoicePaid).not.toHaveBeenCalled();
  });
});
/**
 * ── PAYMENT HISTORY, THE COLUMN SET ───────────────────────────────────────
 *
 * Measured against the operator's production screen, three columns were
 * missing from this table: Applied to #n, Tip and Balance. Tip was not even a
 * server gap: `getInvoiceLedger` has returned `tipCents` since this panel
 * shipped and the panel simply never rendered it. Fee is the fourth, and the
 * only one that needed a new field.
 */
describe('payment history columns', () => {
  function renderWithRow(over: Partial<GetInvoiceLedgerResult['ledgerPayments'][number]> = {}) {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({ amountDueCents: 0, ledgerPayments: [ledgerPayment(over)] }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
  }
  /**
   * The AMOUNT cell of the single ledger row, by position.
   *
   * Named by column index rather than by its text because the two cases below
   * turn on telling `$0.00` apart from the honest absence of a figure, and Tip,
   * Fee and Balance on the same row are legitimately `$0.00` too. A
   * document-wide search for that string cannot distinguish them.
   */
  async function amountCellText(): Promise<string> {
    return ledgerCellText(1);
  }
  /**
   * The BALANCE cell, located the same way and for the same reason: a real
   * $0.00 balance and a balance nobody can vouch for are different facts that
   * a document-wide text search cannot tell apart.
   */
  async function balanceCellText(): Promise<string> {
    return ledgerCellText(5);
  }
  /** One cell of the single ledger row, by column index. */
  async function ledgerCellText(column: number): Promise<string> {
    const table = await screen.findByRole('table', { name: /Payment history/i });
    const bodyRow = within(table).getAllByRole('row')[1]!;
    return within(bodyRow).getAllByRole('cell')[column]!.textContent ?? '';
  }
  it('renders every column her production screen has, plus the fee', async () => {
    renderWithRow();
    expect(await screen.findByRole('columnheader', { name: /transaction date/i })).toBeInTheDocument();
    for (const name of [/^method$/i, /reference #/i, /^amount$/i, /applied to/i, /^tip$/i, /^fee$/i, /^balance$/i]) {
      expect(screen.getByRole('columnheader', { name })).toBeInTheDocument();
    }
  });
  // #2334: a checkout payment's row reads as what it was paid with, and has its day.
  it('a checkout payment says Klarna and its day, never "stripe" or "no date recorded"', async () => {
    renderWithRow({ method: 'stripe', methodLabel: 'Klarna', date: '2026-11-20', reference: 'pi_1' });
    expect(await ledgerCellText(6)).toBe('Klarna');
    expect(await ledgerCellText(0)).toBe('Nov 20, 2026');
    expect(screen.queryByText('stripe')).toBeNull();
    expect(screen.queryByText('no date recorded')).toBeNull();
  });
  it('an old checkout payment reads "Online payment", even from a server older than the label', async () => {
    renderWithRow({ method: 'stripe', methodLabel: '' });
    expect(await ledgerCellText(6)).toBe('Online payment');
  });
  it('the settlement table says the method in the same words', async () => {
    getInvoiceLedger.mockResolvedValue(
      ledgerResult({
        amountDueCents: 0,
        paidCents: 4000,
        payments: [subPayment({ paymentId: 'stripe_pi_1', method: 'stripe', methodLabel: 'Card', amountCents: 4000 })],
      }),
    );
    render(<InvoiceDetail invoice={entry()} onClose={vi.fn()} />);
    const table = await screen.findByRole('table', { name: /What settled this invoice/i });
    const bodyRow = within(table).getAllByRole('row')[1]!;
    expect(within(bodyRow).getAllByRole('cell')[0]!.textContent).toBe('Card');
  });
  it('reads invoice #1029 across, and the row adds up', async () => {
    // amount(137.50) = applied(127.50) + tipGross(10.00) + balance(0.00)
    renderWithRow({
      amountCents: 13750,
      tipCents: 1000,
      feeCents: 271,
      tipBasis: 'gross',
      reconciles: true,
      appliedCents: 12750,
      unappliedCents: 0,
      appliedInvoiceId: 'inv1029',
      appliedInvoiceNumber: '1029',
      date: 'February 17, 2026',
    });
    expect(await screen.findByText('Feb 17, 2026')).toBeInTheDocument();
    expect(screen.getByText('$137.50')).toBeInTheDocument();
    expect(screen.getByText('#1029')).toBeInTheDocument();
    expect(screen.getByText('$127.50')).toBeInTheDocument();
    expect(screen.getByText('$10.00')).toBeInTheDocument();
    expect(screen.getByText('$2.71')).toBeInTheDocument();
  });
  it('does NOT add the tip onto the amount, which would count the gratuity twice', async () => {
    // The amount on the operator's data already contains the tip.
    renderWithRow({ amountCents: 13750, tipCents: 1000, tipBasis: 'gross', reconciles: true });
    expect(await screen.findByText('$137.50')).toBeInTheDocument();
    expect(screen.queryByText('$147.50')).toBeNull();
  });
  it('marks a gross tip as gross, because that is the tax-relevant fact', async () => {
    renderWithRow({ tipCents: 1000, tipBasis: 'gross', reconciles: true });
    expect(await screen.findByText('gross')).toBeInTheDocument();
  });
  it('does NOT print $0.00 for an amount the server could not read', async () => {
    // THE DEFECT. `resolveLedgerAmountCents` returns `{ amountCents: 0,
    // resolved: false }` for a Stripe event the webhook gave up on, and the 0
    // is the floor `CentsSchema` allows, not a figure. This cell used to render
    // it as "$0.00" with nothing beside it, so a payment nobody could read was
    // indistinguishable from a payment of nothing.
    //
    // Every other money cell on this row is a REAL zero and still renders as
    // $0.00, which is why the assertion below names the Amount cell instead of
    // sweeping the document for the string.
    renderWithRow({
      amountCents: 0,
      amountResolved: false,
      tipCents: 0,
      feeCents: 0,
      reconciles: true,
      appliedCents: 0,
      unappliedCents: 0,
      appliedInvoiceId: 'inv1',
      appliedInvoiceNumber: '1042',
    });
    expect(await amountCellText()).toMatch(/could not be read/i);
    expect(await amountCellText()).not.toContain('$0.00');
    // And the panel says why, rather than leaving a cell that reads as a
    // rendering bug.
    expect(screen.getByText(/Some of these rows cannot be reconciled/i)).toBeInTheDocument();
    expect(screen.getByText(/never a reading/i)).toBeInTheDocument();
  });
  it('still prints a REAL $0.00 amount, which is a reading and not an absence', async () => {
    // The negative case has a twin: a row whose amount genuinely resolved to
    // zero must keep showing the figure. Suppressing both would trade one lie
    // for another.
    renderWithRow({ amountCents: 0, amountResolved: true, tipCents: 0, feeCents: 0, reconciles: true });
    expect(await amountCellText()).toBe('$0.00');
    expect(screen.queryByText(/could not be read/i)).toBeNull();
  });
  /**
   * ── THE BALANCE ON A ROW WHOSE AMOUNT COULD NOT BE READ ────────────────
   *
   * The server derives the balance as amount - applied - tip. On an unresolved
   * row the amount it subtracted from was `CentsSchema`'s floor of 0 rather
   * than a reading, so the figure that falls out is arithmetic over a
   * non-number. Printing it renders "-$127.50", which reads as a real
   * over-application against a real payment, and it is neither. Android's
   * Balance slot has said "could not be read" here since PR #319; this is the
   * web half of the same promise.
   */
  it('does NOT print a dollar figure for the balance of a row whose amount could not be read', async () => {
    renderWithRow({
      amountCents: 0,
      amountResolved: false,
      appliedCents: 12750,
      tipCents: 0,
      feeCents: 0,
      reconciles: true,
      unappliedCents: -12750,
      appliedInvoiceId: 'inv1',
      appliedInvoiceNumber: '1042',
    });
    expect(await balanceCellText()).toMatch(/could not be read/i);
    // The fake over-application, named exactly. This is the string the operator
    // would otherwise read as money applied past what the payment covers.
    expect(await balanceCellText()).not.toContain('$127.50');
    expect(await balanceCellText()).not.toContain('$0.00');
  });
  it('does not claim the leftover on such a row is held as credit either', async () => {
    // `unappliedCents` is positive here, but it came out of the same arithmetic
    // over a non-number. Saying where a leftover went re-asserts the figure the
    // cell beside it has just declined to vouch for.
    renderWithRow({
      amountCents: 0,
      amountResolved: false,
      appliedCents: 0,
      tipCents: 0,
      feeCents: 0,
      reconciles: true,
      unappliedCents: 12000,
      autoApply: true,
    });
    expect(await balanceCellText()).toMatch(/could not be read/i);
    expect(screen.queryByText('held as credit')).toBeNull();
  });
  it('still shows a REAL over-application as a negative figure, which is not hidden or clamped', async () => {
    // The honest case the suppression above must not swallow. More was applied
    // than this payment covers, the amount behind it WAS read, and the operator
    // has to see it.
    renderWithRow({
      amountCents: 12250,
      amountResolved: true,
      appliedCents: 12750,
      tipCents: 0,
      feeCents: 0,
      reconciles: true,
      unappliedCents: -500,
    });
    expect(await balanceCellText()).toBe('-$5.00');
    expect(screen.getByText(/does not balance/i)).toBeInTheDocument();
  });
  it('still prints a REAL $0.00 balance, which is a reading and not an absence', async () => {
    // Invoice #1029 itself: amount(137.50) = applied(127.50) + tip(10.00) + 0.
    renderWithRow({
      amountCents: 13750,
      amountResolved: true,
      appliedCents: 12750,
      tipCents: 1000,
      feeCents: 271,
      tipBasis: 'gross',
      reconciles: true,
      unappliedCents: 0,
    });
    expect(await balanceCellText()).toBe('$0.00');
    expect(screen.queryByText(/could not be read/i)).toBeNull();
  });
  it('says a migrated fee is NOT RECORDED, never $0.00, because zero would be a claim', async () => {
    renderWithRow({ tipCents: 729, tipBasis: 'unknown', reconciles: false, feeCents: 0 });
    expect(await screen.findByText('not recorded')).toBeInTheDocument();
  });
  it('names the rows that cannot be reconciled, and guesses nothing to make them balance', async () => {
    renderWithRow({ tipCents: 729, tipBasis: 'unknown', reconciles: false });
    expect(await screen.findByText(/Some of these rows cannot be reconciled/i)).toBeInTheDocument();
    expect(screen.getByText(/migrated without its processor fee/i)).toBeInTheDocument();
    // NO BACK-COMPUTED GROSS. The gross cannot be recovered from a net tip
    // whose deduction is unknown, and a guess would put a number that was never
    // collected onto a tax return.
    expect(screen.getByText(/no gross tip has been guessed/i)).toBeInTheDocument();
    expect(screen.getByText(/Nothing has been guessed to make them balance/i)).toBeInTheDocument();
  });
  it('stays quiet on a row that reconciles on its own', async () => {
    renderWithRow({ tipCents: 1000, feeCents: 271, tipBasis: 'gross', reconciles: true });
    await screen.findByText('$10.00');
    expect(screen.queryByText(/Some of these rows cannot be reconciled/i)).toBeNull();
  });
  it('says NOT APPLIED rather than $0.00 when the payment touched no balance', async () => {
    // A payment that applied to nothing is a different fact from one that
    // applied zero dollars.
    renderWithRow({ appliedInvoiceId: '', appliedInvoiceNumber: '' });
    expect(await screen.findByText('not applied')).toBeInTheDocument();
  });
  it('says a leftover is held as credit when auto-apply is on', async () => {
    renderWithRow({
      amountCents: 30000,
      appliedCents: 18000,
      unappliedCents: 12000,
      autoApply: true,
      tipBasis: 'gross',
      reconciles: true,
      appliedInvoiceId: 'inv1',
      appliedInvoiceNumber: '1042',
    });
    expect(await screen.findByText('held as credit')).toBeInTheDocument();
    expect(screen.getByText('$120.00')).toBeInTheDocument();
  });
  it('does not claim a leftover is held when auto-apply is off', async () => {
    renderWithRow({
      amountCents: 30000,
      appliedCents: 18000,
      unappliedCents: 12000,
      autoApply: false,
      tipBasis: 'gross',
      reconciles: true,
    });
    await screen.findByText('$120.00');
    expect(screen.queryByText('held as credit')).toBeNull();
  });
});
/**
 * THE CHARGEBACK PANEL.
 *
 * A dispute does not un-pay the invoice (see functions/src/billing/stripeDispute.ts:
 * flipping it back to outstanding would restart dunning at a household over
 * their own bank's action). So the invoice keeps reading PAID with money that
 * may already be gone, and this panel is the only thing on the screen that says
 * so. Both facts are separate on the doc on purpose: `disputeStatus` is where
 * the CONTEST stands, `disputeFundsState` is whether the BALANCE moved.
 */
describe('InvoiceDetail dispute panel', () => {
  const paidDisputed = (over: Partial<InvoiceEntry> = {}) =>
    entry({ status: 'paid', editScope: 'none', amountDue: 0, paidCents: 4000, ...over });
  /**
   * By class, the way the Invoices row cases locate a row. `Banner` is the
   * shared fail-loud primitive and carries no test id, and the two attributes
   * these cases turn on (`role`, `data-tone`) sit on its root element.
   */
  function disputePanel(): HTMLElement {
    const el = document.querySelector('.invoice-detail__dispute');
    expect(el, 'expected the dispute panel to render').not.toBeNull();
    return el as HTMLElement;
  }
  it('says a paid invoice is disputed, and that the paid state was left alone', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'needs_response', disputeId: 'dp_1', disputeAmountCents: 4000 })}
        onClose={vi.fn()}
      />,
    );
    const panel = disputePanel();
    expect(panel).toHaveAttribute('data-tone', 'error');
    expect(panel).toHaveAttribute('role', 'alert');
    expect(within(panel).getByText(/needs_response/)).toBeInTheDocument();
    expect(within(panel).getByText(/\$40\.00/)).toBeInTheDocument();
    expect(panel).toHaveTextContent(/still reads paid/i);
  });
  /**
   * THE ONE THE OPERATOR ASKED FOR. `disputeStatus` is never cleared, so every
   * invoice that was ever disputed keeps the flag for good. Rendering any
   * non-empty status as an alarm would leave every previously-disputed invoice
   * permanently on fire. `won` is a past event.
   */
  it('renders a WON dispute as history, not as an open problem', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'won', disputeId: 'dp_1', disputeAmountCents: 4000, disputeFundsState: 'reinstated' })}
        onClose={vi.fn()}
      />,
    );
    const panel = disputePanel();
    // Not an alarm: no alert role, no error tone, and nothing telling the
    // operator to act.
    expect(panel).not.toHaveAttribute('role', 'alert');
    expect(panel.getAttribute('data-tone')).not.toBe('error');
    expect(panel.getAttribute('data-tone')).not.toBe('warning');
    expect(panel).toHaveTextContent(/was disputed/i);
    expect(panel).toHaveTextContent(/resolved in your favor/i);
    expect(panel).not.toHaveTextContent(/respond|deadline|evidence/i);
  });
  // #406: the walk complaint. "Dispute won" is history the operator already
  // knows once read; it had no way to get it out of the way.
  it('the WON dispute notice has a close button and can be dismissed', async () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'won', disputeId: 'dp_1', disputeAmountCents: 4000, disputeFundsState: 'reinstated' })}
        onClose={vi.fn()}
      />,
    );
    const panel = disputePanel();
    const closeButton = within(panel).getByRole('button', { name: 'Dismiss' });

    await userEvent.click(closeButton);

    expect(document.querySelector('.invoice-detail__dispute')).toBeNull();
  });
  it('still says the money is out on a won dispute Stripe has not reinstated yet', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'won', disputeFundsState: 'withdrawn' })}
        onClose={vi.fn()}
      />,
    );
    const panel = disputePanel();
    expect(panel.getAttribute('data-tone')).not.toBe('error');
    expect(panel).toHaveTextContent(/not been reported back/i);
  });
  /**
   * The funds lane writes `disputeFundsState` with NO `disputeStatus`, and the
   * two Stripe lanes have no ordering guarantee, so this doc shape is real.
   */
  it('renders a withdrawal that arrived before any status, and says the status is unknown', () => {
    render(
      <InvoiceDetail invoice={paidDisputed({ disputeFundsState: 'withdrawn', disputeId: 'dp_1' })} onClose={vi.fn()} />,
    );
    const panel = disputePanel();
    expect(panel).toHaveAttribute('data-tone', 'error');
    expect(panel).toHaveTextContent(/not said where the dispute stands/i);
    expect(panel).toHaveTextContent(/pulled/i);
  });
  /**
   * NEVER A FIGURE WE CANNOT SOURCE. Two separate rules meet here: an absent
   * `disputeAmountCents` must not print as $0.00, and no debit total may be
   * printed at all, because what leaves the balance is the disputed amount
   * PLUS Stripe's dispute fee and only the first is on the object.
   */
  it('names an unknown disputed amount in words rather than printing $0.00', () => {
    render(<InvoiceDetail invoice={paidDisputed({ disputeStatus: 'lost' })} onClose={vi.fn()} />);
    const panel = disputePanel();
    expect(panel).not.toHaveTextContent(/\$0\.00/);
    expect(panel).toHaveTextContent(/did not carry|not stated/i);
  });
  it('says the withdrawal is larger than the disputed amount without inventing the figure', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'lost', disputeAmountCents: 4000, disputeFundsState: 'withdrawn' })}
        onClose={vi.fn()}
      />,
    );
    expect(disputePanel()).toHaveTextContent(/dispute fee/i);
  });
  /** Nothing may clear the flag: the contest happened, and it stays on record. */
  it('offers no way to dismiss or clear the dispute', () => {
    render(<InvoiceDetail invoice={paidDisputed({ disputeStatus: 'lost' })} onClose={vi.fn()} />);
    const panel = disputePanel();
    expect(within(panel).queryAllByRole('button')).toHaveLength(0);
  });
  it('renders nothing at all on an invoice that was never disputed', () => {
    render(<InvoiceDetail invoice={paidDisputed()} onClose={vi.fn()} />);
    expect(document.querySelector('.invoice-detail__dispute')).toBeNull();
  });
});
/**
 * THE DEADLINE AND THE REASON.
 *
 * A chargeback you fail to answer in time is lost by default, so the date is the
 * time-critical half of the panel above. Everything here turns on the panel
 * refusing to state a time it cannot source.
 *
 * These cases assert STATE CARRIERS — `data-deadline-state` on the deadline
 * line — rather than visibility. jsdom ships no user-agent stylesheet, so
 * `toBeVisible()` returns true for content a real browser would hide, and a
 * countdown that "passes" while invisible is exactly the failure mode a
 * countdown cannot afford.
 *
 * Deadlines are expressed relative to `Date.now()` on purpose. The component
 * reads the clock once at render; pinning fake timers inside this 1600-line file
 * would reach into cases these have nothing to do with.
 */
describe('InvoiceDetail dispute deadline and reason', () => {
  const DAY = 86_400_000;
  const HOUR = 3_600_000;
  const paidDisputed = (over: Partial<InvoiceEntry> = {}) =>
    entry({ status: 'paid', editScope: 'none', amountDue: 0, paidCents: 4000, ...over });
  function disputePanel(): HTMLElement {
    const el = document.querySelector('.invoice-detail__dispute');
    expect(el, 'expected the dispute panel to render').not.toBeNull();
    return el as HTMLElement;
  }
  /** The one element that carries which of the four deadline states was chosen. */
  function deadlineLine(): HTMLElement | null {
    return document.querySelector('.invoice-detail__dispute-deadline');
  }

  it('counts down an open chargeback the operator can still answer', () => {
    // Comfortably inside the third day, so the case cannot straddle a boundary
    // however long the suite takes to reach it.
    const dueByMs = Date.now() + 3 * DAY + HOUR;
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'needs_response', disputeId: 'dp_1', disputeEvidenceDueByMs: dueByMs })}
        onClose={vi.fn()}
      />,
    );
    const line = deadlineLine();
    expect(line).not.toBeNull();
    expect(line).toHaveAttribute('data-deadline-state', 'due');
    expect(line).toHaveTextContent(/3 days left/);
    // MILLISECONDS, NOT SECONDS. Dividing by 1000 would date this to 1970, and
    // the year is the cheapest possible proof it did not happen.
    expect(line).toHaveTextContent(String(new Date(dueByMs).getFullYear()));
    expect(line).not.toHaveTextContent(/1970/);
    expect(line).not.toHaveTextContent(/-\d/);
  });

  it('writes the deadline the admin way: month as a word, 24-hour, on the business clock (#1828)', () => {
    // 2027-03-04 03:30 UTC is Mar 3 21:30 in Chicago (CST, UTC-6).
    const dueByMs = Date.UTC(2027, 2, 4, 3, 30);
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'needs_response', disputeId: 'dp_1', disputeEvidenceDueByMs: dueByMs })}
        onClose={vi.fn()}
      />,
    );
    const line = deadlineLine();
    expect(line).toHaveTextContent('Respond by Mar 3, 2027 21:30');
    expect(line).not.toHaveTextContent(/PM|AM|March/);
  });
  /**
   * NULL IS NEITHER ZERO NOR AN ERROR. Stripe sends `due_by: 0` on purpose,
   * meaning the issuing bank allows no response at all, and the webhook maps it
   * and a genuinely absent value both to null. The banner still renders, the
   * countdown is suppressed, and the operator is sent to Stripe.
   */
  it('says plainly that no deadline is stated rather than counting down to nothing', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'needs_response', disputeId: 'dp_1' })}
        onClose={vi.fn()}
      />,
    );
    const panel = disputePanel();
    expect(panel).toHaveAttribute('data-tone', 'error');
    const line = deadlineLine();
    expect(line).toHaveAttribute('data-deadline-state', 'unstated');
    expect(line).toHaveTextContent(/no response deadline/i);
    expect(line).toHaveTextContent(/Stripe dashboard/i);
    expect(line).not.toHaveTextContent(/1970|1 January|Jan 1/i);
    expect(line).not.toHaveTextContent(/left/);
  });
  /** A stored 0 is the same statement as an absent one, and never a date. */
  it('treats a stored deadline of 0 as no deadline, not as the epoch', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'needs_response', disputeEvidenceDueByMs: 0 })}
        onClose={vi.fn()}
      />,
    );
    expect(deadlineLine()).toHaveAttribute('data-deadline-state', 'unstated');
    expect(disputePanel()).not.toHaveTextContent(/1970/);
  });
  /**
   * A DEADLINE THAT HAS PASSED IS ITS OWN STATE. `disputeStatus` is a mirror of
   * Stripe's, updated by webhook, so it can still read `needs_response` after
   * the window shut. The panel says the window closed, says the status can lag,
   * and sends the operator to Stripe — it does not declare the dispute lost,
   * and it does not print a negative countdown.
   */
  it('says the response window closed, without claiming the dispute is lost', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({
          disputeStatus: 'needs_response',
          disputeId: 'dp_1',
          disputeEvidenceDueByMs: Date.now() - 2 * DAY,
        })}
        onClose={vi.fn()}
      />,
    );
    const line = deadlineLine();
    expect(line).toHaveAttribute('data-deadline-state', 'passed');
    expect(line).toHaveTextContent(/closed/i);
    expect(line).toHaveTextContent(/Stripe dashboard/i);
    expect(line).not.toHaveTextContent(/left/);
    expect(line).not.toHaveTextContent(/-\d/);
    // Not a verdict. The screen knows the clock, not the outcome.
    expect(line).not.toHaveTextContent(/you lost|has been lost|is lost/i);
  });
  /**
   * THE ONE THE OPERATOR ASKED FOR, EXTENDED TO THE CLOCK. A won dispute keeps
   * its deadline on the document forever — nothing ever clears any of these
   * fields — and counting down to it would send the operator to fight a contest
   * that is already over.
   */
  it('shows a WON dispute no countdown, deadline on the document or not', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({
          disputeStatus: 'won',
          disputeId: 'dp_1',
          disputeEvidenceDueByMs: Date.now() + 5 * DAY,
          disputeReason: 'fraudulent',
        })}
        onClose={vi.fn()}
      />,
    );
    const panel = disputePanel();
    expect(panel.getAttribute('data-tone')).not.toBe('error');
    expect(deadlineLine()).toBeNull();
    expect(panel).not.toHaveTextContent(/left\b/);
    expect(panel).not.toHaveTextContent(/deadline/i);
  });
  /**
   * `lost` stays an alarm per #309 — where contested money ends up is the
   * operator's call — but there is nothing left to answer, so no clock.
   */
  it('shows a lost or in-review dispute the alarm and no countdown', () => {
    for (const disputeStatus of ['lost', 'under_review']) {
      const { unmount } = render(
        <InvoiceDetail
          invoice={paidDisputed({ disputeStatus, disputeEvidenceDueByMs: Date.now() + 5 * DAY })}
          onClose={vi.fn()}
        />,
      );
      expect(disputePanel(), disputeStatus).toHaveAttribute('data-tone', 'error');
      expect(deadlineLine(), disputeStatus).toBeNull();
      unmount();
    }
  });
  /** A reason this build knows gets the token AND plain English beside it. */
  it('renders a known reason as the raw Stripe token plus plain English', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'needs_response', disputeReason: 'product_not_received' })}
        onClose={vi.fn()}
      />,
    );
    const reason = document.querySelector('.invoice-detail__dispute-reason');
    expect(reason).not.toBeNull();
    expect(reason).toHaveAttribute('data-dispute-reason', 'product_not_received');
    expect(reason).toHaveTextContent('product_not_received');
    expect(reason).toHaveTextContent(/never delivered/i);
  });
  /**
   * FALL THROUGH TO THE RAW TOKEN. `reason` is a plain `string` in the pinned
   * SDK and Stripe adds categories without asking. A category this build has
   * never seen is shown as sent; it is not relabelled, not called "Unknown",
   * and it does not take the banner down with it.
   */
  it('shows a reason it has never seen as the raw token, never as "Unknown"', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'needs_response', disputeReason: 'a_category_from_2027' })}
        onClose={vi.fn()}
      />,
    );
    const reason = document.querySelector('.invoice-detail__dispute-reason');
    expect(reason).not.toBeNull();
    expect(reason).toHaveTextContent('a_category_from_2027');
    expect(reason).not.toHaveTextContent(/unknown/i);
    expect(disputePanel()).toHaveAttribute('data-tone', 'error');
  });
  /** No reason on the document is no reason line. Nothing is guessed into it. */
  it('renders no reason line when the dispute event carried no reason', () => {
    render(
      <InvoiceDetail invoice={paidDisputed({ disputeStatus: 'needs_response' })} onClose={vi.fn()} />,
    );
    expect(document.querySelector('.invoice-detail__dispute-reason')).toBeNull();
  });
  /** The reason is history worth keeping on a settled dispute; the clock is not. */
  it('keeps the reason on a won dispute while keeping the countdown off it', () => {
    render(
      <InvoiceDetail
        invoice={paidDisputed({ disputeStatus: 'won', disputeReason: 'duplicate' })}
        onClose={vi.fn()}
      />,
    );
    expect(document.querySelector('.invoice-detail__dispute-reason')).toHaveTextContent('duplicate');
    expect(deadlineLine()).toBeNull();
  });
});
/**
 * The household's answer to a quote (issue #385). Until `acceptQuote` /
 * `denyQuote` existed there was no answer to show: the two catalog keys had no
 * emitter, and a quote sat in this panel until somebody asked in person.
 */
describe('InvoiceDetail quote decision', () => {
  it('says a declined quote was declined, beside its unchanged QUOTE chip', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'quote', quoteDecision: 'denied', quoteDecidedAt: fakeTs('2026-08-18T15:00:00Z') })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Quote declined')).toBeInTheDocument();
    expect(screen.getByText(/declined this quote on/)).toBeInTheDocument();
    expect(screen.getByText('QUOTE')).toBeInTheDocument();
  });
  it('says an accepted quote was accepted, on what is now an open invoice', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'open', quoteDecision: 'accepted', quoteDecidedAt: fakeTs('2026-08-18T15:00:00Z') })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText('Quote accepted')).toBeInTheDocument();
    expect(screen.getByText(/accepted this quote on Aug 18, 2026/)).toBeInTheDocument();
  });
  it('reads a quote nobody has answered as exactly that: no banner at all', () => {
    render(<InvoiceDetail invoice={entry({ status: 'quote' })} onClose={vi.fn()} />);
    expect(screen.queryByText('Quote declined')).toBeNull();
    expect(screen.queryByText('Quote accepted')).toBeNull();
  });
  it('ignores a decision value the server would never write', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'quote', quoteDecision: 'maybe' as unknown as 'denied' })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText('Quote declined')).toBeNull();
  });
});
/**
 * ISSUE #448. A quote is editable until the household ACCEPTS it, and a
 * DECLINE is a step in a conversation rather than a dead end.
 *
 * THE TESTS THAT WOULD HAVE CAUGHT THE BUG are the first two: the panel offered
 * Edit on an accepted quote (the server stamped `editScope: 'all'` on it, so
 * there was nothing here to read otherwise), and a declined quote had no way
 * forward at all.
 */
describe('InvoiceDetail and a quote the household has answered (issue #448)', () => {
  /** What acceptQuote leaves behind: an open bill, locked, carrying the answer. */
  function acceptedQuote() {
    return entry({
      status: 'open',
      editScope: 'none',
      quoteDecision: 'accepted',
      quoteDecidedAt: fakeTs('2026-08-18T15:00:00Z'),
    });
  }

  function declinedQuote() {
    return entry({
      status: 'quote',
      editScope: 'all',
      quoteDecision: 'denied',
      quoteDecidedAt: fakeTs('2026-08-18T15:00:00Z'),
    });
  }

  it('OFFERS NO EDIT on an accepted quote, so nobody types into a form the server will refuse', () => {
    render(<InvoiceDetail invoice={acceptedQuote()} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
  it('says the figures are locked and why, on the accepted banner', () => {
    render(<InvoiceDetail invoice={acceptedQuote()} onClose={vi.fn()} />);
    expect(screen.getByText(/figures are locked/)).toBeInTheDocument();
  });
  it('OFFERS REVISE AND RESEND on a declined quote, and keeps Edit alongside it', () => {
    render(<InvoiceDetail invoice={declinedQuote()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Revise and resend' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
  it('offers the resend on NOTHING else: not an accepted quote, not an unanswered one', () => {
    const { unmount } = render(<InvoiceDetail invoice={acceptedQuote()} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Revise and resend' })).toBeNull();
    unmount();
    render(<InvoiceDetail invoice={entry({ status: 'quote' })} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Revise and resend' })).toBeNull();
  });
  it('confirms before it sends, then calls resendQuote and says the household can answer', async () => {
    const user = userEvent.setup();
    render(<InvoiceDetail invoice={declinedQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Revise and resend' }));
    // The confirm step says what reaches a real household before anything does.
    expect(screen.getByText(/clears the decline/)).toBeInTheDocument();
    expect(resendQuote).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send quote again' }));
    await waitFor(() => expect(resendQuote).toHaveBeenCalledWith('inv1'));
    expect(await screen.findByText('Quote sent again. The household can accept or decline it now.')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
  it('#1507: a quote that reached the household in the app only says so, in a warning', async () => {
    const user = userEvent.setup();
    resendQuote.mockResolvedValue({ status: 'quote', appOnly: true });
    render(<InvoiceDetail invoice={declinedQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Revise and resend' }));
    await user.click(screen.getByRole('button', { name: 'Send quote again' }));
    expect(
      await screen.findByText(
        'Quote sent again, in the app only. Email and text are off for this household. The household can accept or decline it now.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Done, but not all of it')).toBeInTheDocument();
  });
  it('surfaces a refusal verbatim, because every one of them names what to do next', async () => {
    const user = userEvent.setup();
    resendQuote.mockRejectedValue(
      new Error('This invoice is archived. Restore it before sending or changing it.'),
    );
    render(<InvoiceDetail invoice={declinedQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Revise and resend' }));
    await user.click(screen.getByRole('button', { name: 'Send quote again' }));
    expect(await screen.findByText(/Restore it before sending or changing it/)).toBeInTheDocument();
  });
  it('#2156: a resend refused because a visit was billed since says which visit and what to do', async () => {
    const user = userEvent.setup();
    resendQuote.mockRejectedValue(
      new Error('This quote cannot be sent back out: the visit on 2026-06-02 is billed on invoice 1041. Remove its line in Edit, then send it again.'),
    );
    render(<InvoiceDetail invoice={declinedQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Revise and resend' }));
    await user.click(screen.getByRole('button', { name: 'Send quote again' }));
    expect(
      await screen.findByText(/Could not send: This quote cannot be sent back out: the visit on 2026-06-02 is billed on invoice 1041\./),
    ).toBeInTheDocument();
  });
});

/**
 * #977: RECORD PAYMENT WITH A CREDIT.
 *
 * Since #2269 the payment is one call: the WHOLE transaction as `amount`, the
 * applied part as `apply`, and no settlement id from an earlier step. The
 * server checks the credit against `amount - applied - tip` from that same
 * request. The note after the payment repeats only the credit the server says
 * it gave.
 */
describe('#977 and #988 Record payment, one call, with and without a chosen credit', () => {
  // #1566: the ledger agrees with the $127.50 invoice these cases open, since
  // the applied part now stops at the ledger's balance.
  beforeEach(() => {
    getInvoiceLedger.mockResolvedValue(ledgerResult({ totalCents: 12750, amountDueCents: 12750 }));
  });
  const ledgerAnswer = (creditedToAccountCents: number, amountCents: number) => ({
    ok: true,
    paymentId: 'led1',
    kinfolkId: 'kf1',
    amountCents,
    tipCents: 1000,
    feeCents: 271,
    tipBasis: 'gross',
    appliedCents: 12750,
    unappliedCents: amountCents - 12750 - 1000,
    proceedsCents: amountCents - 271,
    tipNetCents: 729,
    autoApply: true,
    application: { ...settledResult(), appliedCents: 12750, totalCents: 12750, paidCents: 12750 },
    creditedToAccountCents,
    confirmationEmailSent: false,
  });

  async function payWithAutoApply(total?: string, credit?: string) {
    render(<InvoiceDetail invoice={entry({ amountDue: 127.5, total: 127.5 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '127.50');
    await userEvent.type(screen.getByLabelText(/tip in dollars/i), '10');
    await userEvent.type(screen.getByLabelText(/processor fee in dollars/i), '2.71');
    if (total) await userEvent.type(screen.getByLabelText(/total payment amount/i), total);
    if (credit) await userEvent.type(screen.getByLabelText(/leave as account credit/i), credit);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
  }

  it('sends the exact one-call payload: the whole sum, and the applied part as the apply', async () => {
    recordPayment.mockResolvedValue(ledgerAnswer(0, 13750));
    await payWithAutoApply();
    expect(markInvoicePaid).not.toHaveBeenCalled();
    const sent = recordPayment.mock.calls[0]![0];
    const { idempotencyKey, date, paymentMethod, referenceNumber, ...rest } = sent;
    expect(idempotencyKey).toMatch(/^pay_\d+_[a-z0-9]+$/);
    expect(typeof date).toBe('string');
    expect(typeof paymentMethod).toBe('string');
    expect(typeof referenceNumber).toBe('string');
    expect(rest).toEqual({
      kinfolkId: 'kf1',
      kinfolkName: 'The Whitfields',
      client: '',
      amount: 137.5,
      tip: 10,
      fee: 2.71,
      notes: '',
      // #988: no credit entered, so none is asked for.
      autoApply: false,
      creditToAccountCents: 0,
      sendConfirmationEmail: false,
      invoiceId: 'inv1',
      invoiceNumber: '1042',
      apply: { invoiceId: 'inv1', invoiceNumber: '1042', amount: 127.5 },
    });
  });

  it('claims no account credit when the server credited none', async () => {
    recordPayment.mockResolvedValue(ledgerAnswer(0, 13750));
    await payWithAutoApply();
    expect(await screen.findByText(/invoice is paid in full/i)).toBeInTheDocument();
    expect(screen.queryByText(/account credit/i)).toBeNull();
  });

  it("#988: sends the credit she chose, then repeats the server's credit, and only that", async () => {
    // $200 in: $127.50 applied, $10 tip, and she leaves the other $62.50 as credit.
    recordPayment.mockResolvedValue(ledgerAnswer(6250, 20000));
    await payWithAutoApply('200', '62.50');
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 200, tip: 10, autoApply: true, creditToAccountCents: 6250 }),
    );
    expect(
      await screen.findByText(/\$62\.50 has been added to the household's account credit/i),
    ).toBeInTheDocument();
  });
});

/**
 * #1113: whether the open Stripe payment links were closed when the invoice was
 * paid. The server writes `checkoutSweep`; before this the operator could not
 * see whether a link was actually closed.
 */
describe('InvoiceDetail open payment links (#1113)', () => {
  const paid = (over: Partial<InvoiceEntry> = {}) =>
    entry({ status: 'paid', amountDue: 0, ...over });
  const line = () => document.querySelector('[data-checkout-links]');
  it('says the links were closed, with the count', () => {
    render(
      <InvoiceDetail
        invoice={paid({ checkoutSweep: { expiredIds: ['cs_a', 'cs_b'], failed: [] } })}
        onClose={vi.fn()}
      />,
    );
    expect(line()).toHaveTextContent('Open payment links closed (2)');
    expect(line()?.getAttribute('data-checkout-links')).toBe('closed');
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });
  it('shows nothing when the invoice never had an open link', () => {
    render(<InvoiceDetail invoice={paid()} onClose={vi.fn()} />);
    expect(line()).toBeNull();
    expect(screen.queryByText(/payment links/i)).toBeNull();
  });
  it('shows nothing when every link had already finished before the invoice was paid', () => {
    render(
      <InvoiceDetail invoice={paid({ checkoutSweep: { expiredIds: [], failed: [] } })} onClose={vi.fn()} />,
    );
    expect(line()).toBeNull();
  });
  it("states Stripe's reason in plain words, with a Try again action", () => {
    render(
      <InvoiceDetail
        invoice={paid({
          checkoutSweep: {
            expiredIds: [],
            failed: [{ sessionId: 'cs_b', reason: 'You cannot expire this Checkout Session.' }],
          },
        })}
        onClose={vi.fn()}
      />,
    );
    expect(line()?.getAttribute('data-checkout-links')).toBe('failed');
    expect(line()).toHaveTextContent('Could not close an open payment link: You cannot expire this Checkout Session.');
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
  it('#2362: a cancelled invoice shows the same line, and its tooltip says cancelled', () => {
    render(
      <InvoiceDetail
        invoice={entry({
          status: 'cancelled',
          editScope: 'none',
          amountDue: 40,
          total: 40,
          checkoutSweep: { expiredIds: ['cs_a'], failed: [] },
        })}
        onClose={vi.fn()}
      />,
    );
    expect(line()).toHaveTextContent('Open payment links closed (1)');
    expect(line()?.getAttribute('title')).toBe(
      'Stripe payment links that were still open when this invoice was cancelled',
    );
  });
  it('#2362: a link still open on a cancelled invoice offers Try again', () => {
    render(
      <InvoiceDetail
        invoice={entry({
          status: 'cancelled',
          editScope: 'none',
          checkoutSweep: {
            expiredIds: [],
            failed: [{ sessionId: 'cs_b', reason: 'Stripe could not be reached from the server.' }],
          },
        })}
        onClose={vi.fn()}
      />,
    );
    expect(line()?.getAttribute('data-checkout-links')).toBe('failed');
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
  it('Try again calls the callable and reports a failure it returns', async () => {
    retryInvoiceCheckoutClose.mockResolvedValue({ ok: true, invoiceId: 'inv1', closedCount: 0, failedCount: 1 });
    render(
      <InvoiceDetail
        invoice={paid({ checkoutSweep: { failed: [{ sessionId: 'cs_b', reason: 'Stripe is down.' }] } })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(retryInvoiceCheckoutClose).toHaveBeenCalledWith('inv1');
    expect(await screen.findByText(/still could not be closed/i)).toBeInTheDocument();
  });
  it('Try again surfaces a refused call verbatim', async () => {
    retryInvoiceCheckoutClose.mockRejectedValue(new Error('Admin claim required.'));
    render(
      <InvoiceDetail
        invoice={paid({ checkoutSweep: { failed: [{ sessionId: 'cs_b', reason: 'Stripe is down.' }] } })}
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/Admin claim required/)).toBeInTheDocument();
  });
});

describe('InvoiceDetail Download PDF', () => {
  const PDF_URL = 'https://firebasestorage.googleapis.com/v0/b/bucket/o/invoice_pdfs%2Finv1.pdf?alt=media&token=t';
  function fakeWindow() {
    return { location: { href: '' }, closed: false, close: vi.fn(), opener: {} } as unknown as Window & {
      location: { href: string };
      close: ReturnType<typeof vi.fn>;
    };
  }
  afterEach(() => vi.restoreAllMocks());
  it('opens the tab inside the tap, then points it at the returned file', async () => {
    const user = userEvent.setup();
    let resolve!: (url: string) => void;
    generateInvoicePdf.mockReturnValue(new Promise<string>((r) => { resolve = r; }));
    const win = fakeWindow();
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(win);
    render(<InvoiceDetail invoice={entry({ status: 'open' })} onClose={vi.fn()} />);
    expect(generateInvoicePdf).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    // The window exists before the callable has answered.
    expect(openSpy).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(generateInvoicePdf).toHaveBeenCalledWith('inv1'));
    expect(win.location.href).toBe('');
    resolve(PDF_URL);
    expect(await screen.findByText(/Invoice PDF opened in a new tab/)).toBeInTheDocument();
    expect(win.location.href).toBe(PDF_URL);
    expect(win.close).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Open PDF' })).not.toBeInTheDocument();
  });
  it('disables the button and says it is working while the callable runs', async () => {
    const user = userEvent.setup();
    let resolve!: (url: string) => void;
    generateInvoicePdf.mockReturnValue(new Promise<string>((r) => { resolve = r; }));
    vi.spyOn(window, 'open').mockReturnValue(fakeWindow());
    render(<InvoiceDetail invoice={entry({ status: 'open' })} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    const working = await screen.findByRole('button', { name: 'Making PDF…' });
    expect(working).toBeDisabled();
    resolve(PDF_URL);
    expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeEnabled();
    expect(generateInvoicePdf).toHaveBeenCalledTimes(1);
  });
  it('shows the failure inline and closes the pre-opened tab', async () => {
    const user = userEvent.setup();
    generateInvoicePdf.mockRejectedValue(new Error('invoice_pdf_render_failed'));
    const win = fakeWindow();
    vi.spyOn(window, 'open').mockReturnValue(win);
    render(<InvoiceDetail invoice={entry({ status: 'open' })} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByText(/Could not create: invoice_pdf_render_failed/)).toBeInTheDocument();
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(win.location.href).toBe('');
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
  });
  it('never claims the PDF opened when the browser blocks the tab, and offers a real link', async () => {
    const user = userEvent.setup();
    generateInvoicePdf.mockResolvedValue(PDF_URL);
    vi.spyOn(window, 'open').mockReturnValue(null);
    const inv = entry({ status: 'open' });
    render(<InvoiceDetail invoice={inv} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByText(/did not open it/)).toBeInTheDocument();
    expect(screen.queryByText(/Invoice PDF opened/)).not.toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open PDF' });
    expect(link).toHaveAttribute('href', PDF_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('download', `invoice-${inv.invoiceNumber}.pdf`);
  });
  it('#2417: the PDF link of an invoice with no number never carries the stored id in its file name', async () => {
    const user = userEvent.setup();
    generateInvoicePdf.mockResolvedValue(PDF_URL);
    vi.spyOn(window, 'open').mockReturnValue(null);
    const inv = entry({ status: 'open', invoiceNumber: '' });
    render(<InvoiceDetail invoice={inv} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    const link = await screen.findByRole('link', { name: 'Open PDF' });
    expect(link).toHaveAttribute('download', 'invoice.pdf');
    expect(link.getAttribute('download')).not.toContain(inv._id);
  });
});
describe('Link visits (#1245)', () => {
  const visits = [
    { _id: 's1', kinfolkId: 'kf1', serviceType: 'Walk one', startTime: '2026-07-10T15:00:00Z', status: 'COMPLETED', invoiceId: 'inv1' },
    { _id: 's2', kinfolkId: 'kf1', serviceType: 'Walk two', startTime: '2026-07-11T15:00:00Z', status: 'COMPLETED' },
  ];
  it('is offered in every state, including a paid invoice with nothing editable', () => {
    render(
      <InvoiceDetail
        invoice={entry({ status: 'paid', editScope: 'none', amountDue: 0 })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Link visits' })).toBeInTheDocument();
  });
  it('opens inline in place of the ledger, saves the set, reports the delta and reloads the ledger', async () => {
    const user = userEvent.setup();
    useCollection.mockReturnValue({ status: 'ready', data: visits });
    linkInvoiceSessions.mockResolvedValue({
      ok: true, invoiceId: 'inv1', sessionIds: ['s1', 's2'], added: ['s2'], removed: [], status: 'open', editScope: 'all',
    });
    render(<InvoiceDetail invoice={entry({ sessionIds: ['s1'] })} onClose={vi.fn()} />);
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Link visits' }));
    const editor = screen.getByRole('region', { name: 'Link visits' });
    // The ledger panels are swapped out, not stacked under a second dialog.
    expect(screen.queryByRole('heading', { name: 'Linked visits' })).toBeNull();
    expect((within(editor).getByRole('checkbox', { name: /Walk one/ }) as HTMLInputElement).checked).toBe(true);
    await user.click(within(editor).getByRole('checkbox', { name: /Walk two/ }));
    await user.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Visits saved: 1 linked.')).toBeInTheDocument();
    expect(linkInvoiceSessions).toHaveBeenCalledWith('inv1', ['s1', 's2']);
    expect(screen.queryByRole('region', { name: 'Link visits' })).toBeNull();
    await waitFor(() => expect(getInvoiceLedger).toHaveBeenCalledTimes(2));
  });
  it('#2091: the saved notice says the linked visit\u2019s price was not added', async () => {
    const user = userEvent.setup();
    useCollection.mockReturnValue({ status: 'ready', data: visits });
    linkInvoiceSessions.mockResolvedValue({
      ok: true, invoiceId: 'inv1', sessionIds: ['s1', 's2'], added: ['s2'], removed: [], linkedWithoutLine: ['s2'], status: 'open', editScope: 'all',
    });
    render(<InvoiceDetail invoice={entry({ sessionIds: ['s1'] })} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Link visits' }));
    const editor = screen.getByRole('region', { name: 'Link visits' });
    await user.click(within(editor).getByRole('checkbox', { name: /Walk two/ }));
    expect(within(editor).getByText('Linking does not change the total')).toBeInTheDocument();
    await user.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        'Visits saved: 1 linked. The linked visit no longer shows as un-invoiced, and its price was not added to this invoice.',
      ),
    ).toBeInTheDocument();
  });
  it('#2091: a visit a line of this invoice bills cannot be unticked in Link visits', async () => {
    const user = userEvent.setup();
    useCollection.mockReturnValue({ status: 'ready', data: visits });
    render(
      <InvoiceDetail
        invoice={entry({
          sessionIds: ['s1'],
          lineItems: [{ description: 'Walk one', qty: 1, unitCents: 4500, sessionId: 's1' }],
        })}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Link visits' }));
    const editor = screen.getByRole('region', { name: 'Link visits' });
    const one = within(editor).getByRole('checkbox', { name: /Walk one/ }) as HTMLInputElement;
    expect(one.checked).toBe(true);
    expect(one.disabled).toBe(true);
  });
  it('keeps the editor open with the refusal inside it', async () => {
    const user = userEvent.setup();
    useCollection.mockReturnValue({ status: 'ready', data: visits });
    linkInvoiceSessions.mockRejectedValue(new Error('This invoice is outside your test sandbox.'));
    render(<InvoiceDetail invoice={entry({ sessionIds: ['s1'] })} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Link visits' }));
    const editor = screen.getByRole('region', { name: 'Link visits' });
    await user.click(within(editor).getByRole('checkbox', { name: /Walk two/ }));
    await user.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(
      await within(editor).findByText('Could not save: This invoice is outside your test sandbox.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Link visits' })).toBeInTheDocument();
    expect(getInvoiceLedger).toHaveBeenCalledTimes(1);
  });
  it('cannot be closed while the save is in flight', async () => {
    const user = userEvent.setup();
    useCollection.mockReturnValue({ status: 'ready', data: visits });
    linkInvoiceSessions.mockReturnValue(new Promise(() => {}));
    const onClose = vi.fn();
    render(<InvoiceDetail invoice={entry({ sessionIds: ['s1'] })} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Link visits' }));
    const editor = screen.getByRole('region', { name: 'Link visits' });
    await user.click(within(editor).getByRole('checkbox', { name: /Walk two/ }));
    await user.click(within(editor).getByRole('button', { name: /Saving…|Save/ }));
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('record-payment amount boxes read a typed thousands comma (#1495)', () => {
  it('reads plain, grouped and dollar-prefixed figures to the same dollars', () => {
    expect(parseOptionalMoney('1234.50')).toBe(1234.5);
    expect(parseOptionalMoney('1,234.50')).toBe(1234.5);
    expect(parseOptionalMoney('$1,234.50')).toBe(1234.5);
  });
  it('refuses commas that are not thousands grouping, and junk', () => {
    expect(parseOptionalMoney('1,2,3')).toBeNull();
    expect(parseOptionalMoney('12,34')).toBeNull();
    expect(parseOptionalMoney('abc')).toBeNull();
    expect(parseOptionalMoney('-5')).toBeNull();
  });
  it('keeps a blank box as zero, the documented "none entered"', () => {
    expect(parseOptionalMoney('')).toBe(0);
    expect(parseOptionalMoney('   ')).toBe(0);
  });
  it('reads back the grouped figure the screen displays', () => {
    expect(parseOptionalMoney(formatUsd(1234.5))).toBe(1234.5);
  });
  it('splits a payment typed with commas', () => {
    const split = paymentSplit({
      paymentTotal: '$1,500.00',
      applied: '1,234.50',
      tip: '',
      credit: '',
      fallbackApplied: 0,
      amountDueCents: null,
    });
    expect(split).toEqual({
      ok: true,
      paidCents: 150000,
      appliedCents: 123450,
      tipCents: 26550,
      creditCents: 0,
      overCents: 0,
    });
  });
});

// ── #2087 / #2088 / #2195: what the office can do with a quote ─────────────

describe('#2087 #2088 the quote actions on the detail sheet', () => {
  const quoteDraft = () => entry({ status: 'draft', editScope: 'all', quoteDraft: true });
  const sentQuote = () => entry({ status: 'quote', editScope: 'all' });

  beforeEach(() => {
    getInvoiceLedger.mockReset().mockResolvedValue(ledgerResult());
    reviewAndSendDraftInvoice.mockReset().mockResolvedValue({ ok: true, invoiceId: 'inv1' });
    convertQuoteToInvoice.mockReset().mockResolvedValue({ ok: true, invoiceId: 'inv1', status: 'draft' });
    withdrawQuote
      .mockReset()
      .mockResolvedValue({ ok: true, invoiceId: 'inv1', status: 'cancelled', releasedSessionIds: ['s1', 's2'] });
  });

  it('#2087 a quote saved unsent offers Send quote, not Review and send, and sends it through the draft send', async () => {
    const user = userEvent.setup();
    render(<InvoiceDetail invoice={quoteDraft()} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Review and send' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send quote' }));
    expect(screen.getByText(/It is not a bill until they accept/)).toBeInTheDocument();
    expect(reviewAndSendDraftInvoice).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send quote' }));
    await waitFor(() => expect(reviewAndSendDraftInvoice).toHaveBeenCalledWith('inv1'));
    expect(await screen.findByText('Quote sent. The household can accept or decline it now.')).toBeInTheDocument();
  });

  it('#2087 an ordinary draft keeps Review and send, and offers no quote actions', () => {
    render(<InvoiceDetail invoice={entry({ status: 'draft' })} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Review and send' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send quote' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Turn into invoice' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Withdraw quote' })).toBeNull();
  });

  it('#2088 a sent quote offers Turn into invoice and Withdraw quote, not the "no collection actions" line', () => {
    render(<InvoiceDetail invoice={sentQuote()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Turn into invoice' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw quote' })).toBeInTheDocument();
    expect(screen.queryByText(/No collection actions/)).toBeNull();
  });

  it('#2092 a quote is titled as a quote, its lines read "What is quoted", and the tab says Quote', () => {
    const lines = [{ description: 'Dog walk', qty: 1, unitCents: 1200 }];
    for (const quote of [sentQuote(), quoteDraft()]) {
      const { unmount } = render(
        <InvoiceDetail invoice={{ ...quote, invoiceNumber: '1026', lineItems: lines, total: 12 }} onClose={vi.fn()} />,
      );
      expect(screen.getByRole('heading', { name: 'Quote #1026' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /Invoice #/ })).toBeNull();
      expect(screen.getByText('What is quoted')).toBeInTheDocument();
      expect(screen.queryByText('What was billed')).toBeNull();
      expect(document.title).toBe('Quote #1026 · AuntieOS');
      unmount();
    }
  });

  it('#2092 an archived quote says it has nothing owed, not "a quote invoice"', () => {
    render(<InvoiceDetail invoice={{ ...sentQuote(), archivedAt: fakeTs('2026-11-01T12:00:00Z') }} onClose={vi.fn()} />);
    expect(screen.getByText('A quote has no collection actions: nothing is owed on it.')).toBeInTheDocument();
    expect(screen.queryByText(/quote invoice/i)).toBeNull();
  });

  it('#2092 an ordinary invoice keeps "Invoice #" and "What was billed"', () => {
    render(
      <InvoiceDetail
        invoice={entry({ invoiceNumber: '1042', lineItems: [{ description: 'Dog walk', qty: 1, unitCents: 1200 }] })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Invoice #1042' })).toBeInTheDocument();
    expect(screen.getByText('What was billed')).toBeInTheDocument();
  });

  it('#2358 a quote with a payment recorded on it holds Withdraw quote and says why; Turn into invoice stays', async () => {
    const user = userEvent.setup();
    getInvoiceLedger.mockReset().mockResolvedValue(ledgerResult({ paidCents: 1500, amountDueCents: 2500 }));
    render(<InvoiceDetail invoice={sentQuote()} onClose={vi.fn()} />);
    const held = await screen.findByRole('button', { name: 'Withdraw quote', description: WITHDRAW_PAID_REASON });
    expect(held).toHaveAttribute('aria-disabled', 'true');
    await user.click(held);
    // No confirm opens, and nothing is sent.
    expect(screen.queryByText(/This withdraws the quote/)).toBeNull();
    expect(withdrawQuote).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Turn into invoice' })).not.toHaveAttribute('aria-disabled');
  });
  it('#2358 the stored paid figure holds it too, before the ledger has loaded', () => {
    getInvoiceLedger.mockReset().mockReturnValue(new Promise(() => undefined));
    render(<InvoiceDetail invoice={{ ...sentQuote(), paidCents: 900 }} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Withdraw quote' })).toHaveAttribute('aria-disabled', 'true');
  });
  it('#2470 what was paid before a quote was brought over holds Withdraw quote too', () => {
    expect(quoteWithdrawHeldReason({ ...sentQuote(), broughtOverPaidCents: 1500 }, null)).toBe(WITHDRAW_PAID_REASON);
    expect(quoteWithdrawHeldReason({ ...sentQuote(), broughtOverPaidCents: 0 }, null)).toBeNull();
  });
  it('#2358 quoteWithdrawHeldReason: a payment from either source holds it, none does not', () => {
    expect(quoteWithdrawHeldReason(sentQuote(), null)).toBeNull();
    expect(quoteWithdrawHeldReason(sentQuote(), 0)).toBeNull();
    expect(quoteWithdrawHeldReason(sentQuote(), 1)).toBe(WITHDRAW_PAID_REASON);
    expect(quoteWithdrawHeldReason({ ...sentQuote(), paidCents: 500 }, 0)).toBe(WITHDRAW_PAID_REASON);
    expect(quoteWithdrawHeldReason({ ...sentQuote(), paidCents: Number.NaN }, null)).toBeNull();
    expect(WITHDRAW_PAID_REASON).toBe('A payment is recorded on this quote, so it cannot be withdrawn.');
  });
  it('#2088 the quote saved unsent can be turned or withdrawn too', () => {
    render(<InvoiceDetail invoice={quoteDraft()} onClose={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Turn into invoice' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw quote' })).toBeInTheDocument();
  });

  it('#2088 neither is offered on an accepted quote (an invoice now) or an archived one', () => {
    const { unmount } = render(
      <InvoiceDetail invoice={entry({ status: 'open', quoteDecision: 'accepted' })} onClose={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: 'Turn into invoice' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Withdraw quote' })).toBeNull();
    unmount();
    render(<InvoiceDetail invoice={entry({ status: 'quote', archivedAt: fakeTs('2026-11-12T10:00:00Z') })} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Turn into invoice' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Withdraw quote' })).toBeNull();
  });

  it('#2088 Turn into invoice confirms first, then says the household sees nothing until it is sent', async () => {
    const user = userEvent.setup();
    render(<InvoiceDetail invoice={sentQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Turn into invoice' }));
    expect(screen.getByText(/keeps its number, its lines and its visits/)).toBeInTheDocument();
    expect(convertQuoteToInvoice).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Turn into invoice' }));
    await waitFor(() => expect(convertQuoteToInvoice).toHaveBeenCalledWith('inv1'));
    expect(
      await screen.findByText('Quote turned into a draft invoice. Send it with Review and send when it is ready.'),
    ).toBeInTheDocument();
  });

  it('#2258 the Turn into invoice confirm names the payment terms the invoice will carry', async () => {
    const user = userEvent.setup();
    render(<InvoiceDetail invoice={entry({ status: 'quote', editScope: 'all', termsCode: 'net_30' })} onClose={vi.fn()} />);
    expect(screen.queryByTestId('convert-quote-terms')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Turn into invoice' }));
    expect(screen.getByTestId('convert-quote-terms')).toHaveTextContent(
      "It keeps the quote's payment terms: Due 30 days after the invoice date.",
    );
    // Withdraw has no terms line.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Withdraw quote' }));
    expect(screen.queryByTestId('convert-quote-terms')).toBeNull();
  });
  it('#2258 convertQuoteTermsLine follows the server rule', () => {
    expect(convertQuoteTermsLine({ termsCode: 'net_7_after_last_visit', dueDate: '2026-06-10' })).toBe(
      "It keeps the quote's payment terms: Due 7 days after the last KinCare session.",
    );
    expect(convertQuoteTermsLine({ termsCode: 'custom', dueDate: '2026-07-04' })).toBe(
      'It keeps the due date picked on the quote.',
    );
    expect(convertQuoteTermsLine({ termsCode: '', dueDate: '2026-07-04' })).toBe(
      'It keeps the due date picked on the quote.',
    );
    expect(convertQuoteTermsLine({ dueDate: '' })).toBe(
      'The quote has no payment terms, so it takes your Payment terms setting.',
    );
    expect(convertQuoteTermsLine({ termsCode: 'Net 9', dueDate: '' })).toBe(
      'The quote has no payment terms, so it takes your Payment terms setting.',
    );
  });
  it('#2088 Withdraw quote confirms first, then names how many visits went back on the list', async () => {
    const user = userEvent.setup();
    render(<InvoiceDetail invoice={sentQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Withdraw quote' }));
    expect(screen.getByText(/go back on the not yet invoiced list/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Withdraw quote' }));
    await waitFor(() => expect(withdrawQuote).toHaveBeenCalledWith('inv1'));
    expect(
      await screen.findByText(
        'Quote withdrawn. The household no longer sees it, and its 2 visits are back on the not yet invoiced list.',
      ),
    ).toBeInTheDocument();
  });

  it('#2088 a refusal is shown verbatim, naming the visit by its day', async () => {
    const user = userEvent.setup();
    convertQuoteToInvoice.mockRejectedValue(
      new Error('This quote cannot be turned into an invoice: the visit on 2026-06-02 is billed on invoice 1041. Remove its line in Edit, then try again.'),
    );
    render(<InvoiceDetail invoice={sentQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Turn into invoice' }));
    await user.click(screen.getByRole('button', { name: 'Turn into invoice' }));
    expect(
      await screen.findByText(/Could not turn it into an invoice: This quote cannot be turned into an invoice: the visit on 2026-06-02/),
    ).toBeInTheDocument();
  });

  it('#2195 the archive confirm on a quote says the household stops seeing it and its visits go back', async () => {
    const user = userEvent.setup();
    render(<InvoiceDetail invoice={sentQuote()} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    expect(screen.getByText(/The household no longer sees it and cannot answer it/)).toBeInTheDocument();
    expect(screen.queryByText(/still see it and still pay it/)).toBeNull();
  });

  it('#2195 the restore confirm promises an answer only for a sent quote nobody has answered', () => {
    const archived = { archivedAt: fakeTs('2026-07-20T00:00:00Z') };
    expect(quoteRestoreConfirmText(entry({ status: 'quote', editScope: 'all', ...archived }))).toMatch(
      /back in front of the household, who can answer it again/,
    );
    // Saved unsent: it stays the office's alone after a restore.
    const draftText = quoteRestoreConfirmText(entry({ status: 'draft', editScope: 'all', quoteDraft: true, ...archived }));
    expect(draftText).toMatch(/as a draft\. The household still cannot see it until you send it/);
    expect(draftText).not.toMatch(/answer it again/);
    // Declined: back in view, still declined, holding no visits.
    const declinedText = quoteRestoreConfirmText(
      entry({ status: 'quote', editScope: 'all', quoteDecision: 'denied', ...archived }),
    );
    expect(declinedText).toMatch(/as declined/);
    expect(declinedText).not.toMatch(/answer it again|takes back the visits/);
    expect(quoteRestoreConfirmText(entry({ ...archived }))).toBeNull();
  });

  it('#2195 the Archived banner on a quote never says the household can still see it', () => {
    const archived = { archivedAt: fakeTs('2026-07-20T00:00:00Z') };
    for (const quote of [
      entry({ status: 'quote', editScope: 'all', ...archived }),
      entry({ status: 'draft', editScope: 'all', quoteDraft: true, ...archived }),
      entry({ status: 'quote', editScope: 'all', quoteDecision: 'denied', ...archived }),
    ]) {
      const text = archivedQuoteBannerText(quote);
      expect(text).toMatch(/^This quote is out of the working list\./);
      expect(text).not.toMatch(/still see it/);
    }
    expect(archivedQuoteBannerText(entry({ status: 'draft', editScope: 'all', quoteDraft: true, ...archived }))).toMatch(
      /never sent/,
    );
    expect(archivedQuoteBannerText(entry({ ...archived }))).toBeNull();
  });

  it('#2195 an archived quote saved unsent: the banner and the restore confirm keep it the office\'s alone', async () => {
    const user = userEvent.setup();
    render(
      <InvoiceDetail
        invoice={entry({ status: 'draft', editScope: 'all', quoteDraft: true, archivedAt: fakeTs('2026-07-20T00:00:00Z') })}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/It was never sent, so the household cannot see it/)).toBeInTheDocument();
    expect(screen.queryByText(/still see it and still pay it/)).toBeNull();
    await user.click(screen.getByRole('button', { name: /^restore$/i }));
    expect(screen.getByText(/The household still cannot see it until you send it/)).toBeInTheDocument();
    expect(screen.queryByText(/answer it again/)).toBeNull();
  });

  it('#2195 the archive notice names a quote as a quote', () => {
    expect(archiveNoticeText(1, 'quote')).toBe(
      'Quote archived. The household no longer sees it. Its visit is back on the un-invoiced list.',
    );
    expect(archiveNoticeText(0)).toBe('Invoice archived.');
  });
});

/**
 * #2297: after a lost reply, the next press must neither record the payment a
 * second time nor swallow a real second payment.
 */
describe('Record payment after a lost reply (#2297)', () => {
  const lost = () => new Error('internal');
  const keyOf = (call: number): string => recordPayment.mock.calls[call]![0].idempotencyKey as string;
  async function openAndType(amountText = '20') {
    render(<InvoiceDetail invoice={entry({ amountDue: 40, total: 40 })} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, amountText);
  }
  const press = () => userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));

  it('finds a payment that landed, asks again with the same key, and closes the form', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockResolvedValueOnce(
      paymentResult({ appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 }),
    );
    await openAndType();
    // The ledger read after the failure lists the row the first press wrote.
    getInvoiceLedger.mockImplementation(() =>
      Promise.resolve(
        ledgerResult({
          ledgerPayments: [ledgerPayment({ paymentId: keyOf(0), amountCents: 2000, appliedCents: 2000 })],
        }),
      ),
    );
    await press();
    expect(await screen.findByText(/\$20\.00 is still owed/i)).toBeInTheDocument();
    expect(recordPayment).toHaveBeenCalledTimes(2);
    expect(keyOf(1)).toBe(keyOf(0));
    // The form is closed, so nothing is left to press a third time.
    expect(screen.queryByLabelText(/amount collected/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/action failed/i)).not.toBeInTheDocument();
  });

  it('keeps the form and the key when the payment did not land, and a fixed note is still the same payment', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    await openAndType();
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    expect(recordPayment).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/amount collected/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/staff-only notes/i), 'paid at the door');
    await userEvent.click(screen.getByRole('checkbox', { name: /send a confirmation email/i }));
    await userEvent.type(screen.getByLabelText(/payment method/i), 'cash');
    await press();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).toBe(keyOf(0));
    expect(recordPayment.mock.calls[1]![0]).toMatchObject({ notes: 'paid at the door', sendConfirmationEmail: true });
  });

  it('holds the key when the payments cannot be read, even when a figure changes', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    await openAndType();
    getInvoiceLedger.mockRejectedValue(new Error('offline'));
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '25');
    await press();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(2));
    // Nobody knows whether the first press landed, so the same key goes:
    // if it did, the server answers with it instead of recording a second one.
    expect(keyOf(1)).toBe(keyOf(0));
  });

  it('holds the key after the check finds nothing, even when a figure changes: the first press may still be committing', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockResolvedValueOnce(
      paymentResult({ appliedCents: 2500, state: 'partial', paidCents: 2500, amountDueCents: 1500 }),
    );
    await openAndType();
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '25');
    await press();
    // A new key here would let a late first press and this one both write.
    // Under the same key the server's create lets only one of them.
    expect(await screen.findByText(/\$15\.00 is still owed/i)).toBeInTheDocument();
    expect(keyOf(1)).toBe(keyOf(0));
    expect(recordPayment.mock.calls[1]![0]).toMatchObject({ amount: 25 });
  });

  it('says the earlier payment is on record when a changed figure is answered from the first press', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockResolvedValueOnce(
      paymentResult(
        { appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 },
        { amountCents: 2000, replayed: true },
      ),
    );
    await openAndType();
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '25');
    await press();
    expect(
      await screen.findByText(/an earlier press of record went through, and that payment is the one on record/i),
    ).toBeInTheDocument();
    // Not the ordinary outcome, which would read as the $25.00 just typed.
    expect(screen.queryByText(/is still owed/i)).not.toBeInTheDocument();
    expect(keyOf(1)).toBe(keyOf(0));
    expect(screen.queryByLabelText(/amount collected/i)).not.toBeInTheDocument();
  });

  it('keeps an unanswered key after the invoice is closed and opened again, so the re-entered payment is not recorded twice (#2516)', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    await openAndType();
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    // She leaves the invoice (or reloads) before pressing again.
    cleanup();
    recordPayment.mockResolvedValueOnce(
      paymentResult(
        { appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 },
        { amountCents: 2000, replayed: true },
      ),
    );
    await openAndType();
    await press();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).toBe(keyOf(0));
    // The first press had landed: the answer is that payment's, said as such.
    expect(
      await screen.findByText(/an earlier press of record went through, and that payment is the one on record/i),
    ).toBeInTheDocument();
  });

  it('a kept key another sign-in recorded is that payment, said so, and let go (#2516)', async () => {
    recordPayment.mockRejectedValueOnce(
      Object.assign(new Error('That send id is already in use. Start this send again.'), { code: 'functions/already-exists' }),
    );
    await openAndType();
    await press();
    expect(
      await screen.findByText(/an earlier press of record went through, and that payment is the one on record/i),
    ).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });

  it('lets the kept key go once the server answers, so the next payment on the invoice gets a new one (#2516)', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    await openAndType();
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    cleanup();
    recordPayment.mockResolvedValue(
      paymentResult({ appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 }),
    );
    await openAndType();
    await press();
    expect(await screen.findByText(/\$20\.00 is still owed/i)).toBeInTheDocument();
    expect(keyOf(1)).toBe(keyOf(0));
    cleanup();
    await openAndType();
    await press();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(3));
    expect(keyOf(2)).not.toBe(keyOf(0));
  });

  it('a refused press, then a corrected one that landed with its answer lost, reports the corrected payment', async () => {
    // The first press is refused (nothing recorded). The corrected $25.00
    // press lands and its answer is lost; the row under the key is the $25.00
    // one, so the replayed answer is this entry's, not an earlier press's.
    recordPayment.mockRejectedValueOnce(
      Object.assign(new Error('The invoice balance changed.'), { code: 'functions/failed-precondition' }),
    );
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockResolvedValueOnce(
      paymentResult(
        { appliedCents: 2500, state: 'partial', paidCents: 2500, amountDueCents: 1500 },
        { amountCents: 2500, replayed: true },
      ),
    );
    await openAndType();
    await press();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '25');
    getInvoiceLedger.mockImplementation(() =>
      Promise.resolve(
        ledgerResult({
          ledgerPayments: [ledgerPayment({ paymentId: keyOf(0), amountCents: 2500, appliedCents: 2500 })],
        }),
      ),
    );
    await press();
    expect(await screen.findByText(/\$15\.00 is still owed/i)).toBeInTheDocument();
    expect(screen.queryByText(/an earlier press of record went through/i)).not.toBeInTheDocument();
    expect(recordPayment).toHaveBeenCalledTimes(3);
    expect(keyOf(2)).toBe(keyOf(0));
  });

  it('the same money typed two ways is the same entry: a replayed answer to it is this payment', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockResolvedValueOnce(
      paymentResult(
        { appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 },
        { amountCents: 2000, replayed: true },
      ),
    );
    await openAndType('20');
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(/amount collected/i));
    await userEvent.type(screen.getByLabelText(/amount collected/i), '20.00');
    await press();
    expect(await screen.findByText(/\$20\.00 is still owed/i)).toBeInTheDocument();
    expect(screen.queryByText(/an earlier press of record went through/i)).not.toBeInTheDocument();
  });

  it('keeps a failed press\'s key across Cancel, and a replay in the next opening is said to be the earlier payment', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockResolvedValueOnce(
      paymentResult(
        { appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 },
        { amountCents: 2000, replayed: true },
      ),
    );
    await openAndType();
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await press();
    expect(
      await screen.findByText(/an earlier press of record went through, and that payment is the one on record/i),
    ).toBeInTheDocument();
    expect(keyOf(1)).toBe(keyOf(0));
  });

  it('after Cancel, a held key the server had never seen records the new entry as usual', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockResolvedValueOnce(
      paymentResult({ appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 }),
    );
    await openAndType();
    await press();
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await press();
    expect(await screen.findByText(/\$20\.00 is still owed/i)).toBeInTheDocument();
    expect(keyOf(1)).toBe(keyOf(0));
  });

  it('starts a new key for the next payment after one went through', async () => {
    recordPayment.mockResolvedValue(
      paymentResult({ appliedCents: 2000, state: 'partial', paidCents: 2000, amountDueCents: 2000 }),
    );
    await openAndType();
    await press();
    await screen.findByText(/\$20\.00 is still owed/i);
    await userEvent.click(screen.getByRole('button', { name: /^record payment$/i }));
    const amount = screen.getByLabelText(/amount collected/i);
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await press();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it('says the payment was recorded when it landed and its answer still does not come back', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    recordPayment.mockRejectedValueOnce(lost());
    await openAndType();
    getInvoiceLedger.mockImplementation(() =>
      Promise.resolve(ledgerResult({ ledgerPayments: [ledgerPayment({ paymentId: keyOf(0) })] })),
    );
    await press();
    expect(
      await screen.findByText(/the payment was recorded, but this screen did not get its details back/i),
    ).toBeInTheDocument();
    expect(recordPayment).toHaveBeenCalledTimes(2);
    expect(keyOf(1)).toBe(keyOf(0));
    expect(screen.queryByLabelText(/amount collected/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/action failed/i)).not.toBeInTheDocument();
  });

  it('keeps the button busy until the payments have been read', async () => {
    recordPayment.mockRejectedValueOnce(lost());
    await openAndType();
    let finishRead: (r: GetInvoiceLedgerResult) => void = () => {};
    getInvoiceLedger.mockImplementation(
      () => new Promise<GetInvoiceLedgerResult>((resolve) => (finishRead = resolve)),
    );
    await press();
    await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(1));
    // Still checking: no error yet, and the button cannot be pressed.
    expect(screen.queryByText(/action failed/i)).not.toBeInTheDocument();
    const busyButton = screen.getAllByRole('button').find((b) => /recording/i.test(b.textContent ?? ''));
    expect(busyButton).toBeDefined();
    expect(busyButton).toBeDisabled();
    await act(async () => finishRead(ledgerResult()));
    expect(await screen.findByText(/action failed/i)).toBeInTheDocument();
  });
});

describe('#1967 Record payment names the box it cannot read', () => {
  const blank = { amount: '', tip: '', fee: '', total: '', credit: '' };
  it('refuses nothing while every box is blank, since blank has its own meaning', () => {
    expect(paymentBoxProblems(blank)).toEqual({});
  });
  it('names Amount collected for a negative figure and for letters', () => {
    expect(paymentBoxProblems({ ...blank, amount: '-5' }).amount).toBe(
      'Amount collected needs a dollar amount, or leave it empty.',
    );
    expect(paymentBoxProblems({ ...blank, amount: 'abc' }).amount).toBe(
      'Amount collected needs a dollar amount, or leave it empty.',
    );
  });
  it('takes readable figures, $ and thousands commas included', () => {
    expect(paymentBoxProblems({ amount: '$1,250.00', tip: '5', fee: '0.30', total: '1300', credit: '0' })).toEqual({});
  });
  it('the live line names each box that cannot be read', () => {
    expect(paymentNotYetSentence(paymentBoxProblems({ ...blank, amount: 'abc' }))).toBe(
      'Not yet: Amount collected cannot be read.',
    );
    expect(paymentNotYetSentence(paymentBoxProblems({ ...blank, tip: 'x', credit: '-1', fee: 'y' }))).toBe(
      'Not yet: Tip, Fees and Account credit cannot be read.',
    );
  });
  it('keeps the general sentence when no box is named', () => {
    expect(paymentNotYetSentence({})).toBe('Not yet: one of the amounts above cannot be read.');
  });
});
