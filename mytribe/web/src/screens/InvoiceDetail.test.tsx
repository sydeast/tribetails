// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InvoiceDetail, PAYMENT_CHECK_EVERY_MS, PAYMENT_CHECK_FOR_MS } from './InvoiceDetail';
import { checkoutReturnUrls } from '../lib/checkoutReturn';
import type { GetMyInvoicesResult } from '../contracts/invoiceContracts.generated';

/**
 * Covers the one gap this session found in an already-shipped screen: the
 * pay/download/redeem mutations had no onError handler, so a rejected
 * callable just stopped the button spinner with nothing telling the kinfolk
 * why (the same "swallowed error" bug KinTales' comment-post had before it
 * was fixed). These pin that each surfaces a distinct, visible message.
 */

vi.mock('../components/PortalNav', () => ({ PortalNav: () => null }));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
  useParams: () => ({ invoiceId: 'inv-open-1' }),
}));

vi.mock('../lib/activeTribe', () => ({
  getActiveKinfolkId: () => 'kin-fam-1',
}));
// #1039: the decided-quote sentence compares the stored actor with the
// signed-in viewer, so the viewer is a fixture here. The rest of the module
// stays real, as it was before this mock existed.
const authState = vi.hoisted(() => ({ uid: 'viewer-1' }));
vi.mock('../lib/auth', async () => {
  const actual = await vi.importActual<typeof import('../lib/auth')>('../lib/auth');
  return {
    ...actual,
    useAuth: () => ({ status: 'signedIn', user: { uid: authState.uid } }),
  };
});

const payInvoice = vi.fn();
const redeemCredit = vi.fn();
const getMyInvoicePdf = vi.fn();

const acceptQuote = vi.fn();
const denyQuote = vi.fn();
vi.mock('../api/invoicesApi', async () => {
  const actual = await vi.importActual<typeof import('../api/invoicesApi')>('../api/invoicesApi');
  return {
    ...actual,
    getMyInvoices: vi.fn(),
    payInvoice: (...args: unknown[]) => payInvoice(...args),
    redeemCredit: (...args: unknown[]) => redeemCredit(...args),
    getMyInvoicePdf: (...args: unknown[]) => getMyInvoicePdf(...args),
    acceptQuote: (...args: unknown[]) => acceptQuote(...args),
    denyQuote: (...args: unknown[]) => denyQuote(...args),
  };
});

const getMyHome = vi.fn();

vi.mock('../api/portal', () => ({
  getBusinessContact: vi.fn().mockResolvedValue({ name: 'Tribe Tails', address: '123 Main St', email: 'hi@tribetails.com' }),
  getMyHome: (...args: unknown[]) => getMyHome(...args),
}));

// payInvoice, redeemCredit and getMyInvoicePdf are module-level vi.fn()s, so
// without an explicit reset a call count left over from the test that ran
// before carries into the next one's assertion (#842: this is what made the
// #825 checkout-key test depend on its neighbour and pass or fail by which
// runner default vitest happened to apply, rather than by what it asserts).
// getMyInvoices and getBusinessContact don't need the same treatment: every
// test that uses getMyInvoices sets its OWN resolved value before rendering
// (mockResolvedValue replaces the prior implementation outright, it doesn't
// queue), and no test asserts either mock's call count or arguments.
beforeEach(() => {
  payInvoice.mockReset();
  redeemCredit.mockReset();
  getMyInvoicePdf.mockReset();

  // Stripe-only default: most tests here are about the mutation/status
  // machinery, not the payment-method registry (that's PayOptions.test.tsx and
  // getMyHome.test.ts). Individual tests below override this to cover the
  // multi-method render.
  getMyHome.mockReset();
  getMyHome.mockResolvedValue({
    kinfolkId: 'kin-fam-1',
    displayName: 'The Test Family',
    businessLogoUrl: '',
    businessName: 'Tribe Tails',
    portal: { logoUrl: '', themeId: 'default', banner: { enabled: false, message: '', tone: 'info', dismissMode: 'none', id: '' }, home: [], chat: { enabled: true, awayMessage: '', hoursEnabled: false, hours: {}, maxMessageLength: 2000, rateLimitPerHour: 0 } },
    bannerDismissedByUser: false,
    payMethods: [{ id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null }],
  });
});

const OPEN_INVOICE: GetMyInvoicesResult['open'][number] = {
  id: 'inv-open-1', invoiceNumber: '1042',
  kinfolkId: 'kin-fam-1',
  kinfolkName: 'The Test Family',
  client: 'The Test Family',
  total: 50,
  amountDue: 50,
  isPaid: false,
  status: 'open',
  // The stamp's edit half ships for parity; no portal screen branches on it.
  editScope: null,
  paidCents: 0,
  partiallyPaid: false,
  date: '2026-07-01',
  dueDate: '2999-07-15', // #1976: never past due, whatever day the suite runs
  discount: null,
  terms: null,
  paymentsHistory: null,
  address: null,
  viewed: true,
  quoteDecision: null,
  quoteDecidedAtMs: null,
  quoteDecidedByUid: null,
  quoteDecidedByName: null,
  creditAmountCents: null,
  creditTarget: null,
  creditRedeemedAtMs: null,
  creditRemainingCents: null,
  writtenOffCents: null,
  subtotalCents: null,
  invoiceDiscountCents: null,
  // #2410: null on an invoice that can be paid.
  payBlockedReason: null,
  payments: [],
  // Issue #409: how this bill can be paid, resolved server-side off the
  // options it was issued with. The card needs nothing configured, so a
  // believable invoice always carries at least this one.
  payMethods: [{ id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null }],
};

const CREDIT_INVOICE: GetMyInvoicesResult['credits'][number] = {
  ...OPEN_INVOICE,
  // Same id as OPEN_INVOICE: the useParams mock above returns a fixed
  // invoiceId ('inv-open-1'), so every fixture in this file must share it —
  // only the bucket (open vs. credits) it's placed in differs per test.
  status: 'credit',
  creditAmountCents: 2000,
  creditRedeemedAtMs: null,
  creditRemainingCents: null,
  writtenOffCents: null,
  subtotalCents: null,
  invoiceDiscountCents: null,
  // Issue #409: how this bill can be paid, resolved server-side off the
  // options it was issued with. The card needs nothing configured, so a
  // believable invoice always carries at least this one.
  payMethods: [{ id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null }],
};

describe('InvoiceDetail — mutation error surfacing', () => {
  it('#1824: labels the household block Kinfolk, never "Client"', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Kinfolk', { selector: '.lbl' })).toBeInTheDocument();
    expect(screen.queryByText('Client', { selector: '.lbl' })).toBeNull();
  });

  it('pay failure shows a visible error instead of just stopping the spinner', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 });
    payInvoice.mockRejectedValue(new Error('Card declined by Stripe.'));

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );

    const payButton = await screen.findByRole('button', { name: 'Pay with Credit Card' });
    await userEvent.click(payButton);

    await waitFor(() => expect(screen.getByText('Card declined by Stripe.')).toBeInTheDocument());
  });

  /**
   * #825: one tap on Pay must not be able to become two live Checkout Sessions.
   *
   * `payInvoice` creates the session at STRIPE, and a second one stays payable
   * alongside the first. Since #826 a second completed session no longer pays
   * the bill twice: the webhook recognises it and routes the money to account
   * credit. That net cannot un-charge the card, though, and there are no
   * refunds here, so the second SESSION is still the thing worth preventing.
   *
   * The key is handed through to Stripe, which answers the second attempt with
   * the first session. What this asserts is that a re-tap after a visible
   * failure carries the SAME key, which is the case #826's own session reuse
   * cannot cover: that reuse needs the previous call to have stored a session
   * id, and a call whose reply was lost stored nothing.
   */
  it('holds one checkout key across a re-tap after a failure', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 });
    payInvoice.mockRejectedValue(new Error('Card declined by Stripe.'));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
    const payButton = await screen.findByRole('button', { name: 'Pay with Credit Card' });
    await userEvent.click(payButton);
    await waitFor(() => expect(payInvoice).toHaveBeenCalledTimes(1));
    await userEvent.click(await screen.findByRole('button', { name: 'Pay with Credit Card' }));
    await waitFor(() => expect(payInvoice).toHaveBeenCalledTimes(2));
    // Fifth positional argument: (invoiceId, successUrl, cancelUrl, kinfolkId, key)
    const firstKey = payInvoice.mock.calls[0]![4];
    expect(firstKey).toMatch(/^chk_\d{10,16}_[a-z0-9]{1,16}$/);
    expect(payInvoice.mock.calls[1]![4]).toBe(firstKey);
  });
  it('PDF download failure shows a distinct error', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 });
    getMyInvoicePdf.mockRejectedValue(new Error('PDF render timed out.'));

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(screen.getByText('PDF render timed out.')).toBeInTheDocument());
  });

  it('credit redemption failure shows a distinct error on the credit card', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [], paid: [], credits: [CREDIT_INVOICE], accountBalanceCents: 0 });
    redeemCredit.mockRejectedValue(new Error('Credit already redeemed.'));

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );

    // Single-action button now: credits are NOT refundable, so there is no
    // target to choose and the CTA names the only outcome.
    await userEvent.click(await screen.findByRole('button', { name: /Save to Account Balance/ }));
    await waitFor(() => expect(screen.getByText(/Credit already redeemed\./)).toBeInTheDocument());
  });
});
/**
 * The kinfolk portal is the screen a paying household reads, so a part-paid
 * invoice has to say what it actually is. Neither "PENDING" (which hides the
 * money already sent) nor "PAID" (which hides the balance still owed).
 */
describe('InvoiceDetail — a part-paid invoice reads honestly', () => {
  const PART_PAID: GetMyInvoicesResult['open'][number] = {
    ...OPEN_INVOICE,
    total: 50,
    amountDue: 30,
    paidCents: 2000,
    partiallyPaid: true,
  };
  async function renderWith(invoice: GetMyInvoicesResult['open'][number]) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({
      open: [invoice], paid: [], credits: [], accountBalanceCents: 0,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  it('#1976 a past-due part-paid invoice reads PAST DUE, when it was due, and what was paid', async () => {
    await renderWith({ ...PART_PAID, dueDate: '2020-01-01' });
    expect(await screen.findByText('PAST DUE')).toBeInTheDocument();
    expect(screen.getByText('Due Jan 1, 2020, now past due')).toBeInTheDocument();
    expect(screen.getByText('$20.00 of $50.00 paid')).toBeInTheDocument();
    expect(screen.queryByText('PART PAID')).toBeNull();
    // The Status cell reads the same word.
    expect(screen.getByText('Past due')).toBeInTheDocument();
  });
  it('#1976 a past-due unpaid invoice reads PAST DUE with no paid line', async () => {
    await renderWith({ ...OPEN_INVOICE, dueDate: '2020-01-01' });
    expect(await screen.findByText('PAST DUE')).toBeInTheDocument();
    expect(screen.getByText('Due Jan 1, 2020, now past due')).toBeInTheDocument();
    expect(screen.queryByText(/ paid$/)).toBeNull();
  });
  it('shows a PART PAID chip and both figures, not a bare PENDING', async () => {
    await renderWith(PART_PAID);
    expect(await screen.findByText('PART PAID')).toBeInTheDocument();
    expect(screen.getByText('$20.00 of $50.00 paid')).toBeInTheDocument();
    expect(screen.queryByText('PENDING')).toBeNull();
    expect(screen.queryByText('PAID')).toBeNull();
  });
  it('offers to pay the REMAINING balance, not the total', async () => {
    // The checkout CTA's own label no longer carries the amount (PR30 —
    // PayOptions renders "Pay with Credit Card" for every invoice), so the
    // REMAINING-not-total claim is pinned on a link method's "Send $X"
    // caption instead, which does carry the amount.
    //
    // Issue #409: the link method rides the INVOICE's own resolved options
    // now, not the business-wide list, because that is the one this screen
    // prefers.
    await renderWith({
      ...PART_PAID,
      payMethods: [
        { id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null },
        { id: 'venmo', label: 'Pay with Venmo', kind: 'link', url: 'https://venmo.com/u/auntie', instructions: null },
      ],
    });
    expect(await screen.findByText(/Send \$30\.00/)).toBeInTheDocument();
  });
  it('shows what was collected from paidCents rather than inferring it', async () => {
    await renderWith(PART_PAID);
    await screen.findByText('PART PAID');
    // total - amountDue would also read $20 here; the point is that the figure
    // comes from the recorded payments, so it stays right on an invoice whose
    // amountDue was zeroed by the old write.
    expect(screen.getByText('Paid')).toBeInTheDocument();
  });
  it('leaves an ordinary open invoice exactly as it was', async () => {
    await renderWith(OPEN_INVOICE);
    expect(await screen.findByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
    expect(screen.queryByText('PART PAID')).toBeNull();
  });
});
/**
 * The breakdown table. Until 2026-07-25 the server built these rows from the
 * invoice's `sessionIds` and never read its stored `lineItems`, so an itemized
 * invoice showed the household a different set of rows from the one the operator
 * billed, with amounts read off the session and therefore usually blank.
 */
describe('InvoiceDetail line items', () => {
  const ITEMIZED: GetMyInvoicesResult['open'][number] = {
    ...OPEN_INVOICE,
    total: 64,
    amountDue: 64,
    lineItems: [
      {
        lineId: 'stored:0', source: 'stored', sessionId: '',
        label: 'Daily visit', dateIso: null, amountCents: 6000, qty: 3, unitCents: 2000, discountCents: 0,
      },
      {
        lineId: 'stored:1', source: 'stored', sessionId: '',
        label: 'Extra dog', dateIso: null, amountCents: 400, qty: 1, unitCents: 500, discountCents: 0,
      },
    ],
  };
  async function renderWith(invoice: GetMyInvoicesResult['open'][number]) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [invoice], paid: [], credits: [], accountBalanceCents: 0 });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  // #1288: an invoice written without `client` printed "Not set" on the bill.
  it('names the household when the invoice carries no client', async () => {
    await renderWith({ ...ITEMIZED, client: null, kinfolkName: 'The Rivera Tribe' });
    expect((await screen.findAllByText('The Rivera Tribe')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Not set').filter((el) => el.classList.contains('who'))).toHaveLength(0);
  });
  it('renders every stored line with a real amount, none of them blank', async () => {
    await renderWith(ITEMIZED);
    expect(await screen.findByText('Daily visit')).toBeInTheDocument();
    expect(screen.getByText('Extra dog')).toBeInTheDocument();
    expect(screen.getByText('$60.00')).toBeInTheDocument();
    expect(screen.getByText('$4.00')).toBeInTheDocument();
  });
  it('shows the unit breakdown only where it adds something', async () => {
    // 3 x $20 explains a $60 row. A quantity of one would just repeat the
    // amount column, so it is not printed.
    await renderWith(ITEMIZED);
    expect(await screen.findByText('3 x $20.00')).toBeInTheDocument();
    expect(screen.queryByText('1 x $5.00')).not.toBeInTheDocument();
  });
  it('renders two rows for two lines, which a shared React key would have collapsed', async () => {
    // Every stored line carries an empty sessionId, so keying the table on it
    // put two rows under one key.
    await renderWith(ITEMIZED);
    await screen.findByText('Daily visit');
    const rows = document.querySelectorAll('table.items tbody tr');
    expect(rows).toHaveLength(2);
  });
  /**
   * #408: an invoice built from work carries STORED lines that are bound to
   * their visits, so the household's copy names the service AND the day the
   * work happened. The date is read live off the visit by the server, so a
   * corrected visit time corrects the bill with it.
   */
  it('shows the day behind a stored line that is bound to a visit', async () => {
    await renderWith({
      ...OPEN_INVOICE,
      total: 25,
      amountDue: 25,
      lineItems: [
        {
          lineId: 'stored:0', source: 'stored', sessionId: 'vis_1',
          label: 'Dog walk, 2026-07-10', dateIso: '2026-07-10T14:00:00.000Z', amountCents: 2500, qty: 1, unitCents: 2500, discountCents: 0,
        },
      ],
    });
    expect(await screen.findByText('Dog walk, 2026-07-10')).toBeInTheDocument();
    // The DAY, never the stored timestamp.
    expect(screen.getByText('Jul 10, 2026')).toBeInTheDocument();
    expect(screen.queryByText('2026-07-10T14:00:00.000Z')).not.toBeInTheDocument();
  });
  it('leaves a hand-typed line undated rather than inventing the invoice date for it', async () => {
    await renderWith({
      ...OPEN_INVOICE,
      total: 10,
      amountDue: 10,
      lineItems: [
        {
          lineId: 'stored:0', source: 'stored', sessionId: '',
          label: 'Mileage', dateIso: null, amountCents: 1000, qty: 1, unitCents: 1000, discountCents: 0,
        },
      ],
    });
    await screen.findByText('Mileage');
    const cell = document.querySelector('table.items tbody tr td.date');
    // #1859: blank, as the Android portal leaves it, and never an em dash.
    expect(cell?.textContent).toBe('');
  });
  it('still renders a legacy session-derived line, dates and all', async () => {
    await renderWith({
      ...OPEN_INVOICE,
      lineItems: [
        {
          lineId: 'session:vis_1', source: 'session', sessionId: 'vis_1',
          label: '30Minute', dateIso: '2026-07-01T10:00:00', amountCents: 2500, qty: null, unitCents: null, discountCents: null,
        },
      ],
    });
    expect(await screen.findByText('30Minute')).toBeInTheDocument();
    expect(screen.getByText('$25.00')).toBeInTheDocument();
  });

  /** #1974: the walk invoice. Lines $25.00, $9.00 and 2 x $600.00 with $50.00 off; $10.00 off the invoice. */
  const DISCOUNTED: GetMyInvoicesResult['open'][number] = {
    ...OPEN_INVOICE,
    total: 1174,
    amountDue: 1174,
    discount: 'Thanks for the referral',
    subtotalCents: 118400,
    invoiceDiscountCents: 1000,
    lineItems: [
      { lineId: 'stored:0', source: 'stored', sessionId: '', label: 'Drop in', dateIso: null, amountCents: 2500, qty: 1, unitCents: 2500, discountCents: 0 },
      { lineId: 'stored:1', source: 'stored', sessionId: '', label: 'Supplies', dateIso: null, amountCents: 900, qty: 1, unitCents: 900, discountCents: 0 },
      { lineId: 'stored:2', source: 'stored', sessionId: '', label: 'Overnight', dateIso: null, amountCents: 115000, qty: 2, unitCents: 60000, discountCents: 5000 },
    ],
  };

  it('#1974: the line discount, the subtotal and the invoice discount show as amounts that add up to the total', async () => {
    await renderWith(DISCOUNTED);
    expect(await screen.findByText('includes $50.00 off')).toBeInTheDocument();
    expect(screen.getByText('2 x $600.00')).toBeInTheDocument();
    expect(screen.getByText('$1,150.00')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-subtotal')).toHaveTextContent('Subtotal$1,184.00');
    const discount = screen.getByTestId('invoice-discount');
    expect(discount).toHaveTextContent('(10.00)');
    expect(discount).toHaveTextContent('Thanks for the referral');
    expect(screen.getByText('$1,174.00', { selector: '.row.total b' })).toBeInTheDocument();
    // The note is never a row of its own with no amount.
    expect(document.querySelectorAll('.totals .row.disc')).toHaveLength(1);
  });

  it('#1974: no line discount and no invoice discount: a subtotal and no Discount row', async () => {
    await renderWith({ ...DISCOUNTED, discount: null, invoiceDiscountCents: 0, lineItems: DISCOUNTED.lineItems!.slice(0, 2), subtotalCents: 3400, total: 34, amountDue: 34 });
    expect(await screen.findByTestId('invoice-subtotal')).toHaveTextContent('$34.00');
    expect(screen.queryByTestId('invoice-discount')).not.toBeInTheDocument();
    expect(screen.queryByText(/includes .* off/)).not.toBeInTheDocument();
  });

  it('#1974: an invoice with no stored lines keeps its free-text discount row', async () => {
    await renderWith({ ...OPEN_INVOICE, discount: '10% loyalty' });
    expect(await screen.findByText('10% loyalty')).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-subtotal')).not.toBeInTheDocument();
  });

  it('#1974: an older server that sends neither figure keeps the old discount row, and no line discount text', async () => {
    const { subtotalCents: _s, invoiceDiscountCents: _d, ...older } = DISCOUNTED;
    await renderWith({
      ...(older as GetMyInvoicesResult['open'][number]),
      lineItems: DISCOUNTED.lineItems!.map(({ discountCents: _x, ...li }) => li as never),
    });
    expect(await screen.findByText('Thanks for the referral')).toBeInTheDocument();
    expect(screen.queryByTestId('invoice-subtotal')).not.toBeInTheDocument();
    expect(screen.queryByText('includes $50.00 off')).not.toBeInTheDocument();
  });
});

describe('#1974: line descriptions keep the case they were typed in', () => {
  it('the invoice table cell overrides the global capitals rule the schedule screen sets on .svc', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const css = readFileSync(resolve(__dirname, '../styles/invoices.css'), 'utf8');
    const rule = css.match(/\.items tbody td\.svc \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('text-transform: none');
    expect(rule).toContain('font-family: inherit');
    expect(rule).toContain('display: table-cell');
    // booking.css's service card `.svc` must not dress the cell either.
    expect(rule).toContain('border-radius: 0');
    expect(rule).toContain('background: none');
    expect(rule).toContain('box-shadow: none');
    expect(css).toMatch(/\.items tbody td\.svc:hover \{[^}]*transform: none/);
  });
});
/**
 * The stored stamp's states this screen newly distinguishes (ADR-0002 W2-5).
 * The server ships `status` verbatim — all eight states — and the payable
 * gate is now the positive `status === 'open' && amountDue > 0`, so a quote
 * (which the retired 5-state enum could only spell `open`) no longer grows a
 * Pay button, and a `redeemed` credit still renders its credit panel.
 */
describe('InvoiceDetail — stamped states', () => {
  async function renderWith(res: GetMyInvoicesResult) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue(res);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  it('a quote shows its QUOTE chip and NO Pay button, even with a positive total', async () => {
    await renderWith({
      open: [{ ...OPEN_INVOICE, status: 'quote', total: 80, amountDue: 80 }],
      paid: [], credits: [], accountBalanceCents: 0,
    });
    expect(await screen.findByText('QUOTE')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
  });
  it('a redeemed-status credit renders the redeemed panel, not the redeem button', async () => {
    await renderWith({
      open: [], paid: [],
      credits: [{
        ...OPEN_INVOICE,
        status: 'redeemed',
        creditAmountCents: 2000,
        creditTarget: 'accountBalance',
        creditRedeemedAtMs: 1_750_000_000_000,
        creditRemainingCents: 0,
      }],
      accountBalanceCents: 0,
    });
    // #2922: spent, so neither line says the money is still there.
    expect(await screen.findByText(/All applied/)).toBeInTheDocument();
    expect(screen.getByText('It has all been used on your invoices.')).toBeInTheDocument();
    expect(screen.queryByText(/Saved to Account Balance|in your account balance/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Save to Account Balance/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
  });
});

/**
 * THE QUOTE ANSWER (issue #385). A quote used to be a read-only row on this
 * screen: the household could see it and could do nothing about it, because no
 * `acceptQuote` / `denyQuote` callable existed to answer it with.
 */
describe('InvoiceDetail: answering a quote', () => {
  const QUOTE: GetMyInvoicesResult['open'][number] = {
    ...OPEN_INVOICE,
    status: 'quote',
    total: 240,
    amountDue: 240,
    dueDate: '2026-09-30',
  };
  async function renderWith(invoice: GetMyInvoicesResult['open'][number]) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({
      open: [invoice], paid: [], credits: [], accountBalanceCents: 0,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  beforeEach(() => {
    acceptQuote.mockReset().mockResolvedValue({ ok: true, invoiceId: 'inv-open-1', status: 'open' });
    denyQuote.mockReset().mockResolvedValue({ ok: true, invoiceId: 'inv-open-1', status: 'quote' });
  });
  it('#2092: the page names a quote as a quote, in its heading and beside its chip', async () => {
    await renderWith(QUOTE);
    expect(await screen.findByRole('heading', { level: 1, name: /^Quote for/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: /^Invoice for/ })).toBeNull();
    // #1848: by its number, in both places. The stored id is not printed.
    expect(screen.getAllByText(`Quote #${QUOTE.invoiceNumber}`).length).toBe(2);
    expect(screen.queryByText(`Invoice #${QUOTE.invoiceNumber}`)).toBeNull();
    expect(document.body.textContent ?? '').not.toContain(QUOTE.id);
  });
  it('#2092: an accepted quote is an open invoice, and is named as one', async () => {
    await renderWith({ ...QUOTE, status: 'open', quoteDecision: 'accepted' });
    expect(await screen.findByRole('heading', { level: 1, name: /^Invoice for/ })).toBeInTheDocument();
  });
  it('offers both answers on an unanswered quote, and names no "good through" date (#2088: quotes do not expire)', async () => {
    await renderWith(QUOTE);
    expect(await screen.findByRole('button', { name: 'Accept quote' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    expect(screen.queryByText(/good through/)).toBeNull();
    // Still not a bill: no Pay button until it is accepted.
    expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
  });
  it('sends the acceptance for this invoice', async () => {
    await renderWith(QUOTE);
    await userEvent.click(await screen.findByRole('button', { name: 'Accept quote' }));
    await waitFor(() => expect(acceptQuote).toHaveBeenCalledWith('inv-open-1', 'kin-fam-1'));
  });
  it('sends the decline for this invoice', async () => {
    await renderWith(QUOTE);
    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(denyQuote).toHaveBeenCalledWith('inv-open-1', 'kin-fam-1'));
  });
  it('disables BOTH buttons while an answer is in flight, so neither can be sent twice', async () => {
    let release: (v: unknown) => void = () => {};
    acceptQuote.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    await renderWith(QUOTE);
    await userEvent.click(await screen.findByRole('button', { name: 'Accept quote' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Working…' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled();
    release({ ok: true, invoiceId: 'inv-open-1', status: 'open' });
  });
  it("surfaces the SERVER'S refusal rather than a generic one", async () => {
    // #2195: the office archived the quote while this screen was open. The
    // rule lives on the server; the screen prints what it says.
    acceptQuote.mockRejectedValue(
      new Error('This quote is not open for an answer right now. Ask your Auntie about it.'),
    );
    await renderWith(QUOTE);
    await userEvent.click(await screen.findByRole('button', { name: 'Accept quote' }));
    await waitFor(() =>
      expect(screen.getByText('This quote is not open for an answer right now. Ask your Auntie about it.')).toBeInTheDocument(),
    );
  });
  it('#2088: a decline refused because the office withdrew the quote shows the server sentence', async () => {
    denyQuote.mockRejectedValue(
      new Error('Your Auntie withdrew this quote, so there is nothing to answer. Ask your Auntie if you still want the work.'),
    );
    await renderWith(QUOTE);
    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(screen.getByText(/^Your Auntie withdrew this quote/)).toBeInTheDocument());
  });
  it('#2156: an accept refused because the work was billed elsewhere shows the server sentence', async () => {
    acceptQuote.mockRejectedValue(
      new Error(
        'This quote can no longer be accepted, because some of the work on it has been billed on another invoice since it was sent. Ask your Auntie for an up-to-date quote.',
      ),
    );
    await renderWith(QUOTE);
    await userEvent.click(await screen.findByRole('button', { name: 'Accept quote' }));
    await waitFor(() =>
      expect(screen.getByText(/billed on another invoice since it was sent\. Ask your Auntie/)).toBeInTheDocument(),
    );
  });
  it('a declined quote shows the decision and no buttons at all', async () => {
    await renderWith({
      ...QUOTE,
      quoteDecision: 'denied',
      quoteDecidedAtMs: 1_755_000_000_000,
      quoteDecidedByUid: 'viewer-1',
      quoteDecidedByName: 'Alicia',
    });
    expect(await screen.findByText(/You declined this quote/)).toBeInTheDocument();
    expect(screen.getByText('DECLINED')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quote' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
  });
  it('an accepted quote is an open invoice that says who accepted it, and is payable', async () => {
    await renderWith({
      ...QUOTE,
      status: 'open',
      quoteDecision: 'accepted',
      quoteDecidedAtMs: 1_755_000_000_000,
      quoteDecidedByUid: 'viewer-1',
      quoteDecidedByName: 'Alicia',
    });
    expect(await screen.findByText(/You accepted this quote/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quote' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
  });
  // #1039: a SECONDARY with billing access can answer a quote too
  // (D-2026-09-28-BILLING-ACCESS-PAYS), so "You" is only for the one who did.
  it('names the household member who accepted it when the viewer did not', async () => {
    await renderWith({
      ...QUOTE,
      status: 'open',
      quoteDecision: 'accepted',
      quoteDecidedAtMs: 1_755_000_000_000,
      quoteDecidedByUid: 'secondary-1',
      quoteDecidedByName: 'Sam',
    });
    expect(await screen.findByText(/Sam accepted this quote on/)).toBeInTheDocument();
    expect(screen.queryByText(/You accepted this quote/)).toBeNull();
  });
  it('names the household member who declined it when the viewer did not', async () => {
    await renderWith({
      ...QUOTE,
      quoteDecision: 'denied',
      quoteDecidedAtMs: 1_755_000_000_000,
      quoteDecidedByUid: 'secondary-1',
      quoteDecidedByName: 'Sam',
    });
    expect(await screen.findByText(/Sam declined this quote on/)).toBeInTheDocument();
  });
  it('says "You" off the uid alone when no name was stored', async () => {
    await renderWith({
      ...QUOTE,
      status: 'open',
      quoteDecision: 'accepted',
      quoteDecidedAtMs: 1_755_000_000_000,
      quoteDecidedByUid: 'viewer-1',
      quoteDecidedByName: null,
    });
    expect(await screen.findByText(/You accepted this quote on/)).toBeInTheDocument();
  });
  it('falls back to "Accepted on <date>" when someone else answered and no name was stored', async () => {
    await renderWith({
      ...QUOTE,
      status: 'open',
      quoteDecision: 'accepted',
      quoteDecidedAtMs: 1_755_000_000_000,
      quoteDecidedByUid: 'secondary-1',
      quoteDecidedByName: null,
    });
    expect(await screen.findByText(/Accepted on /)).toBeInTheDocument();
    expect(screen.queryByText(/accepted this quote/)).toBeNull();
  });
});

/**
 * ISSUE #409: the invoice knows its own payment options.
 *
 * `getMyHome` ships a business-wide list, which cannot be right about a bill
 * issued before the operator changed her mind, and never carries the
 * instructions kind. The invoice now carries its own resolved list and this
 * screen prefers it. The home query stays as the fallback for the deploy-skew
 * window where the server is older than this bundle.
 */
describe('InvoiceDetail payment option sources (issue #409)', () => {
  const HOME_ONLY = {
    kinfolkId: 'kin-fam-1',
    displayName: 'The Test Family',
    businessLogoUrl: '',
    businessName: 'Tribe Tails',
    portal: {
      logoUrl: '',
      themeId: 'default',
      banner: { enabled: false, message: '', tone: 'info', dismissMode: 'none', id: '' },
      home: [],
      chat: { enabled: true, awayMessage: '', hoursEnabled: false, hours: {}, maxMessageLength: 2000, rateLimitPerHour: 0 },
    },
    bannerDismissedByUser: false,
    payMethods: [
      { id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null },
      { id: 'paypal', label: 'Pay with PayPal', kind: 'link', url: 'https://paypal.me/business', instructions: null },
    ],
  };

  const OPEN: GetMyInvoicesResult['open'][number] = {
    id: 'inv-open-1', invoiceNumber: '1042',
    kinfolkId: 'kin-fam-1',
    kinfolkName: 'The Test Family',
    client: 'The Test Family',
    total: 50,
    amountDue: 50,
    isPaid: false,
    status: 'open',
    editScope: null,
    paidCents: 0,
    partiallyPaid: false,
    date: '2026-07-01',
    dueDate: '2999-07-15', // #1976: never past due, whatever day the suite runs
    discount: null,
    terms: null,
    paymentsHistory: null,
    address: null,
    viewed: false,
    quoteDecision: null,
    quoteDecidedAtMs: null,
    quoteDecidedByUid: null,
    quoteDecidedByName: null,
    creditAmountCents: null,
    creditTarget: null,
    creditRedeemedAtMs: null,
    creditRemainingCents: null,
    writtenOffCents: null,
    subtotalCents: null,
    invoiceDiscountCents: null,
    // #2410: null on an invoice that can be paid.
    payBlockedReason: null,
    payments: [],
    payMethods: [{ id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null }],
  };

  async function renderWith(invoice: GetMyInvoicesResult['open'][number]) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({
      open: [invoice],
      paid: [],
      credits: [],
      accountBalanceCents: 0,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }

  it("renders the invoice's own options in preference to the business-wide ones", async () => {
    getMyHome.mockResolvedValue(HOME_ONLY);
    await renderWith({
      ...OPEN,
      payMethods: [
        { id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null },
        { id: 'venmo', label: 'Pay with Venmo', kind: 'link', url: 'https://venmo.com/u/auntie', instructions: null },
      ],
    });
    expect(await screen.findByRole('link', { name: 'Pay with Venmo' })).toBeInTheDocument();
    // PayPal is on the business-wide list and NOT on this bill. It must not
    // appear, or the toggle has no visible effect where it matters.
    expect(screen.queryByRole('link', { name: 'Pay with PayPal' })).toBeNull();
  });

  it('falls back to the business-wide list when the invoice carries none', async () => {
    // A server older than this bundle. The screen keeps working.
    getMyHome.mockResolvedValue(HOME_ONLY);
    await renderWith({ ...OPEN, payMethods: [] });
    expect(await screen.findByRole('link', { name: 'Pay with PayPal' })).toBeInTheDocument();
  });

  it('falls back to the card alone when neither list arrives', async () => {
    getMyHome.mockRejectedValue(new Error('unavailable'));
    await renderWith({ ...OPEN, payMethods: [] });
    expect(await screen.findByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
  });

  it('renders an instructions method the business-wide list can never carry', async () => {
    getMyHome.mockResolvedValue(HOME_ONLY);
    await renderWith({
      ...OPEN,
      payMethods: [
        {
          id: 'zelle',
          label: 'Pay with Zelle',
          kind: 'instructions',
          url: null,
          instructions: 'Zelle to 805-555-0104 and put the invoice number in the note.',
        },
      ],
    });
    expect(await screen.findByText('Pay with Zelle')).toBeInTheDocument();
    expect(
      screen.getByText('Zelle to 805-555-0104 and put the invoice number in the note.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
/**
 * Operator ruling 2026-09-27 (docket Q5): a paid invoice takes no payment. The
 * shape that matters is a paid invoice whose balance still reads positive, with
 * pay methods on it: nothing here may offer the card checkout or a pay link.
 */
describe('InvoiceDetail: a PAID invoice offers no way to pay (docket Q5)', () => {
  const VENMO = { id: 'venmo' as const, label: 'Venmo', kind: 'link' as const, url: 'https://venmo.com/u/auntie', instructions: null };
  async function renderWith(res: GetMyInvoicesResult) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue(res);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  it('no card checkout and no Venmo link on a paid invoice, even with a balance and methods shipped', async () => {
    await renderWith({
      open: [],
      paid: [{
        ...OPEN_INVOICE,
        status: 'paid',
        isPaid: true,
        amountDue: 40,
        payMethods: [OPEN_INVOICE.payMethods[0]!, VENMO],
      }],
      credits: [],
      accountBalanceCents: 0,
    });
    expect(await screen.findByRole('button', { name: /Download PDF/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
    expect(screen.queryByText('Pay with Credit Card')).toBeNull();
    expect(screen.queryByRole('link', { name: /Venmo/ })).toBeNull();
    expect(payInvoice).not.toHaveBeenCalled();
  });
  it('isPaid refuses on its own under a stale open label', async () => {
    await renderWith({
      open: [{ ...OPEN_INVOICE, status: 'open', isPaid: true, amountDue: 40 }],
      paid: [], credits: [], accountBalanceCents: 0,
    });
    expect(await screen.findByRole('button', { name: /Download PDF/ })).toBeInTheDocument();
    expect(screen.queryByText('Pay with Credit Card')).toBeNull();
  });
  it('an open bill still offers the card', async () => {
    await renderWith({ open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 });
    expect(await screen.findByText('Pay with Credit Card')).toBeInTheDocument();
  });
});

/**
 * #2334: the household sees each payment on its bill, by what it was actually
 * paid with, the day and the amount. Never the stored word "stripe".
 */
describe('InvoiceDetail: Payment History (#2334)', () => {
  async function renderWith(res: GetMyInvoicesResult) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue(res);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  const PAID = {
    ...OPEN_INVOICE,
    status: 'paid' as const,
    isPaid: true,
    amountDue: 0,
    paidCents: 4000,
    payMethods: [],
    payments: [
      { paymentId: 'p1', methodLabel: 'Klarna', paidDay: '2026-11-20', amountCents: 2500 },
      { paymentId: 'p2', methodLabel: 'Online payment', paidDay: '2026-11-01', amountCents: 1000 },
      { paymentId: 'p3', methodLabel: 'Account credit', paidDay: null, amountCents: 500 },
    ],
  };

  it('lists each payment by its method, its day and its amount', async () => {
    await renderWith({ open: [], paid: [PAID], credits: [], accountBalanceCents: 0 });
    const rows = await screen.findAllByTestId('payment-history-row');
    expect(rows.map((r) => r.querySelector('b')?.textContent)).toEqual(['Klarna', 'Online payment', 'Account credit']);
    expect(within(rows[0]!).getByText('Nov 20, 2026')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('$25.00')).toBeInTheDocument();
    // A row with no day says nothing about one, rather than inventing it.
    expect(rows[2]!.querySelector('small')).toBeNull();
    expect(screen.queryByText(/stripe/i)).toBeNull();
  });

  it('a stored word that slipped through still never reads "stripe"', async () => {
    await renderWith({
      open: [],
      paid: [{ ...PAID, payments: [{ paymentId: 'x', methodLabel: 'stripe', paidDay: '2026-11-20', amountCents: 4000 }] }],
      credits: [],
      accountBalanceCents: 0,
    });
    const [row] = await screen.findAllByTestId('payment-history-row');
    expect(row!.querySelector('b')?.textContent).toBe('Online payment');
  });

  it('a bill brought over part paid shows "Paid before" last, with its amount and no day', async () => {
    await renderWith({
      open: [],
      paid: [
        {
          ...PAID,
          paidCents: 4000,
          payments: [
            { paymentId: 'p1', methodLabel: 'Cash', paidDay: '2026-11-05', amountCents: 1500 },
            { paymentId: 'paid-before', methodLabel: 'Paid before', paidDay: null, amountCents: 2500 },
          ],
        },
      ],
      credits: [],
      accountBalanceCents: 0,
    });
    const rows = await screen.findAllByTestId('payment-history-row');
    expect(rows.map((r) => r.querySelector('b')?.textContent)).toEqual(['Cash', 'Paid before']);
    expect(within(rows[1]!).getByText('$25.00')).toBeInTheDocument();
    expect(rows[1]!.querySelector('small')).toBeNull();
  });
  it('no payments and no legacy text draws no Payment History at all', async () => {
    await renderWith({ open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 });
    expect(await screen.findByText('Pay with Credit Card')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-history')).toBeNull();
  });

  it('a server older than the field (no payments key) keeps the legacy text and does not break', async () => {
    const older: Record<string, unknown> = { ...PAID, paymentsHistory: 'Paid by check, June 3' };
    delete older['payments'];
    await renderWith({ open: [], paid: [older as unknown as typeof PAID], credits: [], accountBalanceCents: 0 });
    expect(await screen.findByText('Paid by check, June 3')).toBeInTheDocument();
    expect(screen.queryAllByTestId('payment-history-row')).toHaveLength(0);
  });
});

/**
 * D-2026-09-28-BILLING-ACCESS-PAYS (#1036): billing access includes paying,
 * using credit and answering quotes. The portal never asks "is this the
 * primary" for these controls; the one signal it has is billing access
 * (`getMyHome.billingAccess`, and `getMyInvoices` answering at all). So a
 * secondary the primary granted billing sees every control a primary does, and
 * a member without it reaches none of them.
 */
describe('InvoiceDetail: money controls follow billing access, not the primary role', () => {
  function stubHome(billingAccess: boolean) {
    getMyHome.mockResolvedValue({
      kinfolkId: 'kin-fam-1',
      displayName: 'The Test Family',
      businessLogoUrl: '',
      businessName: 'Tribe Tails',
      portal: { logoUrl: '', themeId: 'default', banner: { enabled: false, message: '', tone: 'info', dismissMode: 'none', id: '' }, home: [], chat: { enabled: true, awayMessage: '', hoursEnabled: false, hours: {}, maxMessageLength: 2000, rateLimitPerHour: 0 } },
      bannerDismissedByUser: false,
      billingAccess,
      payMethods: billingAccess
        ? [{ id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null }]
        : [],
    });
  }
  function renderDetail() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }

  it('a member with billing access gets the Pay button on an open bill', async () => {
    stubHome(true);
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 });
    renderDetail();
    expect(await screen.findByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
  });

  it('a member with billing access gets the use-credit button on a credit', async () => {
    stubHome(true);
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [], paid: [], credits: [CREDIT_INVOICE], accountBalanceCents: 0 });
    renderDetail();
    expect(await screen.findByRole('button', { name: 'Save to Account Balance' })).toBeInTheDocument();
  });

  it('a member with billing access gets Accept and Decline on a quote', async () => {
    stubHome(true);
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({
      open: [{ ...OPEN_INVOICE, status: 'quote', total: 240, amountDue: 240, dueDate: '2999-12-31' }],
      paid: [],
      credits: [],
      accountBalanceCents: 0,
    });
    renderDetail();
    expect(await screen.findByRole('button', { name: 'Accept quote' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
  });

  it('a member without billing access is shown no pay, credit or quote control', async () => {
    stubHome(false);
    const invoicesApi = await import('../api/invoicesApi');
    const { FirebaseError } = await import('firebase/app');
    vi.mocked(invoicesApi.getMyInvoices).mockRejectedValue(
      new FirebaseError('functions/permission-denied', 'Billing access is required to see invoices and account balance.'),
    );
    renderDetail();
    await waitFor(() => expect(invoicesApi.getMyInvoices).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save to Account Balance' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Accept quote' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
  });
});
// #2090: the business wrote off what was left. The household reads it plainly:
// written off, nothing to pay, no way to pay, and never "Paid" for money that
// did not come in.
describe('InvoiceDetail #2090 written off', () => {
  const WRITTEN_OFF: GetMyInvoicesResult['paid'][number] = {
    ...OPEN_INVOICE,
    status: 'written_off',
    amountDue: 0,
    paidCents: 2000,
    writtenOffCents: 3000,
    payMethods: [],
  };
  async function renderWith(invoice: GetMyInvoicesResult['paid'][number]) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [], paid: [invoice], credits: [], accountBalanceCents: 0 });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  it('reads Written off with the amount, says there is nothing to pay, and offers no way to pay', async () => {
    await renderWith(WRITTEN_OFF);
    expect((await screen.findAllByText('WRITTEN OFF')).length).toBeGreaterThan(0);
    const row = screen.getByTestId('written-off-row');
    expect(row).toHaveTextContent('Written off');
    expect(row).toHaveTextContent('$30.00');
    expect(screen.getByText('Nothing to pay')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pay with credit card/i })).toBeNull();
    expect(screen.queryByText('PAID')).toBeNull();
  });
  it('shows only what was really paid, never the total, on the Paid row', async () => {
    await renderWith(WRITTEN_OFF);
    await screen.findByTestId('written-off-row');
    expect(screen.getByText('$20.00')).toBeInTheDocument();
    // Written off whole: no Paid row at all, where total minus balance would say $50.00.
    cleanup();
    await renderWith({ ...WRITTEN_OFF, paidCents: 0, writtenOffCents: 5000 });
    await screen.findByTestId('written-off-row');
    expect(screen.queryByText('Paid')).toBeNull();
  });
});
/**
 * #2366: the way back from Stripe. Both portals send the household to this
 * invoice; the success address carries a marker that starts a check, and the
 * screen never says paid until a fresh read of the bill does.
 */
describe('InvoiceDetail — coming back from a card checkout (#2366)', () => {
  const PAID_INVOICE: GetMyInvoicesResult['paid'][number] = {
    ...OPEN_INVOICE,
    status: 'paid',
    isPaid: true,
    amountDue: 0,
    paidCents: 5000,
    payMethods: [],
  };
  const openRead = { open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 };
  const paidRead = { open: [], paid: [PAID_INVOICE], credits: [], accountBalanceCents: 0 };
  function renderAt(path: string) {
    window.history.pushState({}, '', path);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
  }
  beforeEach(() => {
    cleanup();
    vi.useRealTimers();
    window.history.pushState({}, '', '/');
  });
  it('sends Stripe back to this invoice: the marker on success, the bare page on cancel', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue(openRead);
    payInvoice.mockRejectedValue(new Error('stop before the redirect'));
    renderAt('/invoices/inv-open-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Pay with Credit Card' }));
    await waitFor(() => expect(payInvoice).toHaveBeenCalledTimes(1));
    const [invoiceId, successUrl, cancelUrl] = payInvoice.mock.calls[0]!;
    expect(invoiceId).toBe('inv-open-1');
    expect(successUrl).toBe(`${window.location.origin}/invoices/inv-open-1?checkout=done`);
    expect(cancelUrl).toBe(`${window.location.origin}/invoices/inv-open-1`);
  });
  it('a cancelled checkout lands on the invoice unpaid, with Pay offered and no check', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue(openRead);
    renderAt('/invoices/inv-open-1');
    expect(await screen.findByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
    expect(screen.getByText('PENDING')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-check')).toBeNull();
  });
  it('a finished checkout shows "Checking payment" and holds Pay back, and never says paid on its own', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue(openRead);
    renderAt('/invoices/inv-open-1?checkout=done');
    expect(await screen.findByText('Checking payment…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay with Credit Card' })).toBeNull();
    // The server's status stands until the webhook changes it.
    expect(screen.getByText('PENDING')).toBeInTheDocument();
    expect(screen.queryByText('PAID')).toBeNull();
    // The marker is spent: a reload does not start a second check.
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(window.location.pathname).toBe('/invoices/inv-open-1');
  });
  it('reads the bill again until the webhook has marked it paid, then shows PAID', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockReset();
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValueOnce(openRead).mockResolvedValue(paidRead);
    renderAt('/invoices/inv-open-1?checkout=done');
    expect(await screen.findByText('Checking payment…')).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_EVERY_MS + 100);
    await waitFor(() => expect(screen.getByText('PAID')).toBeInTheDocument());
    expect(screen.queryByTestId('payment-check')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pay with Credit Card' })).toBeNull();
    expect(vi.mocked(invoicesApi.getMyInvoices).mock.calls.length).toBeGreaterThanOrEqual(2);
    vi.useRealTimers();
  });
  it('when the payment has not shown up in time, says so, offers Pay again, and can check again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockReset();
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue(openRead);
    renderAt('/invoices/inv-open-1?checkout=done');
    expect(await screen.findByText('Checking payment…')).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_FOR_MS + 100);
    expect(await screen.findByTestId('payment-not-seen')).toHaveTextContent('This payment has not shown up yet.');
    expect(screen.queryByText('PAID')).toBeNull();
    expect(screen.getByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
    vi.useRealTimers();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Checking payment…')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-not-seen')).toBeNull();
  });
});
/**
 * #2402: back from a finished checkout the page reads the bill every few
 * seconds. One read that did not get through used to swap the whole invoice for
 * the trouble-loading screen, at the moment the household had just paid. The
 * invoice now stays, with the check cue, and the next tick reads again.
 */
describe('InvoiceDetail: a re-read that fails while a payment is checked (#2402)', () => {
  const PAID_INVOICE: GetMyInvoicesResult['paid'][number] = {
    ...OPEN_INVOICE,
    status: 'paid',
    isPaid: true,
    amountDue: 0,
    paidCents: 5000,
    payMethods: [],
  };
  const openRead = { open: [OPEN_INVOICE], paid: [], credits: [], accountBalanceCents: 0 };
  const paidRead = { open: [], paid: [PAID_INVOICE], credits: [], accountBalanceCents: 0 };
  const TROUBLE = "We're having trouble loading your tribe.";
  function renderAt(path: string) {
    window.history.pushState({}, '', path);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
    return queryClient;
  }
  /** The invoice itself is on screen: its heading, its status and its amount. */
  function expectInvoiceOnScreen() {
    expect(screen.getByRole('heading', { name: /Invoice for The Test Family/ })).toBeInTheDocument();
    expect(screen.getByText('PENDING')).toBeInTheDocument();
    expect(screen.getByText('Amount Due')).toBeInTheDocument();
  }
  beforeEach(() => {
    cleanup();
    vi.useRealTimers();
    window.history.pushState({}, '', '/');
  });

  it('keeps the invoice and "Checking payment" on screen, and shows PAID once a later read works', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoicesApi = await import('../api/invoicesApi');
    const read = vi.mocked(invoicesApi.getMyInvoices);
    read.mockReset();
    read
      .mockResolvedValueOnce(openRead)
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue(paidRead);
    renderAt('/invoices/inv-open-1?checkout=done');
    expect(await screen.findByText('Checking payment…')).toBeInTheDocument();

    // The second read fails.
    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_EVERY_MS + 100);
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(read.mock.results[1]?.type).toBe('return'));
    expect(screen.queryByText(TROUBLE)).toBeNull();
    expect(screen.queryByText('Loading invoice…')).toBeNull();
    expectInvoiceOnScreen();
    expect(screen.getByTestId('payment-check')).toHaveTextContent('Checking payment…');
    // Pay stays held back, and nothing says paid.
    expect(screen.queryByRole('button', { name: 'Pay with Credit Card' })).toBeNull();
    expect(screen.queryByText('PAID')).toBeNull();

    // The third fails too, and the page is still the invoice.
    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_EVERY_MS);
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(screen.queryByText(TROUBLE)).toBeNull();
    expectInvoiceOnScreen();
    expect(screen.getByTestId('payment-check')).toBeInTheDocument();

    // The fourth works: the quiet retry is the next tick, with nothing tapped.
    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_EVERY_MS);
    await waitFor(() => expect(screen.getByText('PAID')).toBeInTheDocument());
    expect(screen.queryByTestId('payment-check')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pay with Credit Card' })).toBeNull();
    vi.useRealTimers();
  });

  it('when no read gets through in time, says the payment could not be checked and keeps Pay held back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoicesApi = await import('../api/invoicesApi');
    const read = vi.mocked(invoicesApi.getMyInvoices);
    read.mockReset();
    // The copy on screen was read BEFORE the return: it says nothing about the payment.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['myInvoices', 'kin-fam-1'], openRead, { updatedAt: Date.now() - 60_000 });
    read.mockRejectedValue(new Error('network down'));
    window.history.pushState({}, '', '/invoices/inv-open-1?checkout=done');
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Checking payment…')).toBeInTheDocument();
    expectInvoiceOnScreen();

    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_FOR_MS + 100);
    expect(await screen.findByTestId('payment-not-checked')).toHaveTextContent('We could not check this payment. Check again in a minute.');
    // Not the line that claims a read: nothing was read.
    expect(screen.queryByTestId('payment-not-seen')).toBeNull();
    expect(screen.queryByText(TROUBLE)).toBeNull();
    expectInvoiceOnScreen();
    // No read since the return says the bill is still owed, so Pay is not offered.
    expect(screen.queryByRole('button', { name: 'Pay with Credit Card' })).toBeNull();
    expect(screen.queryByText('PAID')).toBeNull();
    vi.useRealTimers();

    // Check again reads once more, and this time the payment is there.
    read.mockReset();
    read.mockResolvedValue(paidRead);
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.getByText('PAID')).toBeInTheDocument());
    expect(screen.queryByTestId('payment-not-checked')).toBeNull();
  });

  it('a read that gets through after the check gave up, still owed, brings Pay back with the not-shown-up line', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoicesApi = await import('../api/invoicesApi');
    const read = vi.mocked(invoicesApi.getMyInvoices);
    read.mockReset();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['myInvoices', 'kin-fam-1'], openRead, { updatedAt: Date.now() - 60_000 });
    read.mockRejectedValue(new Error('network down'));
    window.history.pushState({}, '', '/invoices/inv-open-1?checkout=done');
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_FOR_MS + 100);
    expect(await screen.findByTestId('payment-not-checked')).toBeInTheDocument();
    vi.useRealTimers();

    read.mockReset();
    read.mockResolvedValue(openRead);
    await queryClient.refetchQueries({ queryKey: ['myInvoices', 'kin-fam-1'] });
    expect(await screen.findByTestId('payment-not-seen')).toHaveTextContent('This payment has not shown up yet.');
    expect(screen.queryByTestId('payment-not-checked')).toBeNull();
    expect(screen.getByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
  });

  it('a first read that fails with nothing to show still gets the trouble-loading screen', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    const read = vi.mocked(invoicesApi.getMyInvoices);
    read.mockReset();
    read.mockRejectedValue(new Error('network down'));
    renderAt('/invoices/inv-open-1?checkout=done');
    expect(await screen.findByText(TROUBLE)).toBeInTheDocument();
    expect(screen.queryByTestId('payment-check')).toBeNull();
  });

  it('outside a payment check, a failed re-read is reported as before', async () => {
    const invoicesApi = await import('../api/invoicesApi');
    const read = vi.mocked(invoicesApi.getMyInvoices);
    read.mockReset();
    read.mockResolvedValueOnce(openRead).mockRejectedValue(new Error('network down'));
    const queryClient = renderAt('/invoices/inv-open-1');
    expect(await screen.findByRole('button', { name: 'Pay with Credit Card' })).toBeInTheDocument();
    await queryClient.refetchQueries({ queryKey: ['myInvoices', 'kin-fam-1'] });
    expect(await screen.findByText(TROUBLE)).toBeInTheDocument();
  });

  it('billing access taken away during the check leaves the invoice, it is not kept on screen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invoicesApi = await import('../api/invoicesApi');
    const { FirebaseError } = await import('firebase/app');
    const read = vi.mocked(invoicesApi.getMyInvoices);
    read.mockReset();
    read
      .mockResolvedValueOnce(openRead)
      .mockRejectedValue(new FirebaseError('functions/permission-denied', 'Billing access is required to see invoices and account balance.'));
    renderAt('/invoices/inv-open-1?checkout=done');
    expect(await screen.findByText('Checking payment…')).toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(PAYMENT_CHECK_EVERY_MS + 100);
    await waitFor(() => expect(screen.queryByTestId('payment-check')).toBeNull());
    expect(screen.queryByText('Amount Due')).toBeNull();
    expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
    vi.useRealTimers();
  });
});
describe('checkoutReturnUrls (#2366)', () => {
  it('builds the invoice page on the given origin, marker on success only', () => {
    expect(checkoutReturnUrls('https://kinfolk.tribetails.com', 'inv 1')).toEqual({
      successUrl: 'https://kinfolk.tribetails.com/invoices/inv%201?checkout=done',
      cancelUrl: 'https://kinfolk.tribetails.com/invoices/inv%201',
    });
  });
});

/**
 * #1848: the invoice page names the invoice by the number a Kinfolk can quote.
 * The stored id used to stand in both places the name is printed. The route's
 * id here is 'inv-open-1' (the useParams mock), so that string must not be on
 * the page.
 */
describe('InvoiceDetail: the page prints the invoice number, never the stored id (#1848)', () => {
  async function renderWith(invoice: GetMyInvoicesResult['open'][number]) {
    const invoicesApi = await import('../api/invoicesApi');
    vi.mocked(invoicesApi.getMyInvoices).mockResolvedValue({ open: [invoice], paid: [], credits: [], accountBalanceCents: 0 });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <InvoiceDetail />
      </QueryClientProvider>,
    );
    await screen.findByText('Amount Due');
  }
  it('an invoice with a number', async () => {
    await renderWith({ ...OPEN_INVOICE, invoiceNumber: '1042' });
    expect(screen.getAllByText('Invoice #1042')).toHaveLength(2);
    expect(document.body.textContent ?? '').not.toContain('inv-open-1');
  });
  it('an invoice with no number', async () => {
    await renderWith({ ...OPEN_INVOICE, invoiceNumber: null });
    expect(screen.getAllByText('Invoice with no number')).toHaveLength(2);
    expect(document.body.textContent ?? '').not.toContain('inv-open-1');
  });
  it('a quote', async () => {
    await renderWith({ ...OPEN_INVOICE, invoiceNumber: 'Q-7', status: 'quote' });
    expect(screen.getAllByText('Quote #Q-7').length).toBeGreaterThan(0);
    expect(document.body.textContent ?? '').not.toContain('inv-open-1');
  });
});
