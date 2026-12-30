/**
 * Pure display-formatting helpers for the Invoices/InvoiceDetail screens.
 * Kept separate from portalFormat.ts (not touched by this session — see
 * DEVELOPMENT_PLAN_2026-07-10.md S3 file-scope rules) so the mapping logic
 * has direct vitest coverage, same pattern as portalFormat.test.ts.
 */
import type { InvoiceDto } from '../contracts/invoiceContracts.generated';
import { calTile } from './portalFormat';

/**
 * The stored Invoice State Stamp's vocabulary (ADR-0002), read off the
 * generated DTO instead of spelled out again. An alias for readability, not a
 * declaration: writing the eight states out here would be one more copy to
 * keep in step, which is the drift ADR-0001 ends. A state renamed server-side
 * now lands as a compile error on the switch below.
 */
type InvoiceStatus = InvoiceDto['status'];

/**
 * Whether this invoice offers any way to pay: the list's Pay now button, the
 * detail screen's pay options and pay links. One rule for both screens.
 *
 * Only an `open` invoice with a balance, and NEVER a paid one (operator ruling
 * 2026-09-27, docket Q5): `isPaid` refuses on its own, whatever the label or
 * the balance says. The server refuses too (`payInvoice`, and `getMyInvoices`
 * ships no pay methods for a paid invoice); this keeps the button from being
 * offered at all.
 *
 * #2410: AND NEVER ONE THE SERVER SAYS CANNOT TAKE A PAYMENT. `getMyInvoices`
 * asks `payInvoice`'s own rule for each invoice it would otherwise offer Pay
 * on and ships the answer as `payBlockedReason`. This screen does not work
 * the rule out again, so the two cannot disagree. A server older than the
 * field sends no key, which reads as not blocked.
 */
export function offersPayment(inv: PayRuleInvoice): boolean {
  return inv.status === 'open' && inv.amountDue > 0 && !inv.isPaid && !inv.payBlockedReason;
}

/** What the pay rule reads. `payBlockedReason` is optional: an older server sends no key. */
type PayRuleInvoice = Pick<InvoiceDto, 'status' | 'amountDue' | 'isPaid'> & {
  payBlockedReason?: string | null;
};

/**
 * #2410: the server's sentence for an open bill with a balance that offers no
 * way to pay, or null. Printed where the pay options would be. Null on every
 * invoice that is not a bill waiting to be paid: a quote, a credit and a paid
 * invoice already say what they are.
 */
export function payBlockedReason(inv: PayRuleInvoice): string | null {
  if (inv.status !== 'open' || inv.amountDue <= 0 || inv.isPaid) return null;
  return inv.payBlockedReason ? inv.payBlockedReason : null;
}
const USD_DIGITS = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
/**
 * "$36.00" / "-$12.50" / "$1,234.50" from a dollars-denominated amount.
 * Groups thousands, matching the Android portal's `formatUsd` (#1484).
 */
export function formatUsd(dollars: number): string {
  const sign = dollars < 0 ? '-' : '';
  return `${sign}$${USD_DIGITS.format(Math.abs(dollars))}`;
}

/** "$36.00" from a cents-denominated amount (creditAmountCents, accountBalanceCents). */
export function formatCentsUsd(cents: number): string {
  return formatUsd(cents / 100);
}

/** Parses an opaque backend date string to epoch ms, or null if unparseable/absent. */
export function parseDateMs(raw: string | null): number | null {
  if (!raw) return null;
  // #1330: a bare `YYYY-MM-DD` names a DAY, taken as written, the same rule as
  // the Android portal's `invoiceDayLabel`. `Date.parse` reads it as UTC
  // midnight, so every reader west of Greenwich was shown the day before:
  // an invoice dated Dec 17 printed "Dec 16".
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (bare) return new Date(Number(bare[1]), Number(bare[2]) - 1, Number(bare[3])).getTime();
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * "Jun 2" (no zero-pad) for the invoice-row `.amt .due` line ("Due Jun 14" /
 * "Paid Jun 2"). Falls back to the raw string as-is when it can't be parsed
 * as a date, rather than hiding backend-provided text.
 */
export function shortDateLabel(raw: string | null): string | null {
  if (!raw) return null;
  const ms = parseDateMs(raw);
  if (ms === null) return raw;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "Jun 01, 2026" (zero-padded day) for the detail page's meta-strip Date/Due Date cells. */
export function longDateLabel(raw: string | null): string | null {
  if (!raw) return null;
  const ms = parseDateMs(raw);
  if (ms === null) return raw;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
}

/**
 * "Aug 18, 2026" from epoch millis, or null when there is no moment to name.
 * Separate from `longDateLabel` because the decision timestamp is a real
 * Firestore time rather than one of this collection's free-text date strings.
 */
export function longDateLabelFromMs(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
}
/** The `.cal` tile (month + zero-padded day). Falls back to a `--` tile when unparseable (#1859: no em dash). */
export function calTileFor(raw: string | null): { month: string; day: string } {
  const ms = parseDateMs(raw);
  if (ms === null) return { month: '--', day: '--' };
  return calTile(ms);
}

export interface InvoiceStatusInfo {
  /** Friendly label, e.g. for the detail page's meta-strip Status cell. */
  label: string;
  /** Uppercased chip text, matching the list's chip styling. */
  chipLabel: string;
  /** CSS class for `.chip.<cssClass>` (draft/pending/paid/cancelled/creditc/redeemed). */
  cssClass: string;
  /** CSS class for the `.inv.<invClass>` row wrapper (`''` = no modifier). */
  invClass: string;
}

/**
 * Friendly status label + chip/row CSS classes, shared by the list and
 * detail screens. Covers all eight states of the stored Invoice State Stamp
 * (ADR-0002) — LABELS ONLY, no classification: the server decides what an
 * invoice IS, this decides only what each state is called on screen. Open ->
 * "Pending" mirrors InvoicesScreen.kt's `invoiceStatusLabel` (the
 * already-implemented Kotlin reference); quote/zero/redeemed mirror the
 * admin's `invoiceStateInfo` labels (auntieos-admin/src/lib/invoiceFormat.ts).
 */
export function invoiceStatusInfo(status: InvoiceStatus, creditRedeemedAtMs: number | null): InvoiceStatusInfo {
  switch (status) {
    case 'quote':
      // A proposal, not a bill: no "due" row treatment and (via the screens'
      // status === 'open' gate) no Pay button.
      return { label: 'Quote', chipLabel: 'QUOTE', cssClass: 'quote', invClass: 'draft' };
    case 'draft':
      return { label: 'Draft', chipLabel: 'DRAFT', cssClass: 'draft', invClass: 'draft' };
    case 'open':
      return { label: 'Pending', chipLabel: 'PENDING', cssClass: 'pending', invClass: 'due' };
    case 'zero':
      // A genuinely $0 invoice. Not "Paid": nothing was collected.
      return { label: 'Zero balance', chipLabel: 'ZERO', cssClass: 'zero', invClass: '' };
    case 'paid':
      return { label: 'Paid', chipLabel: 'PAID', cssClass: 'paid', invClass: '' };
    case 'cancelled':
      return { label: 'Cancelled', chipLabel: 'CANCELLED', cssClass: 'cancelled', invClass: '' };
    case 'written_off':
      // #2090: the business wrote off what was left. Nothing to pay, and not
      // "Paid": the household did not pay the part that was written off.
      return { label: 'Written off', chipLabel: 'WRITTEN OFF', cssClass: 'writtenoff', invClass: '' };
    case 'redeemed':
      return { label: 'Redeemed', chipLabel: 'REDEEMED', cssClass: 'redeemed', invClass: 'credit' };
    case 'credit':
      // The stamp writes `redeemed` once `creditRedeemedAt` is set, so a
      // stamped doc reaches the case above. This refinement stays for the
      // fail-soft path (an unstamped doc can still say `credit` while
      // carrying a redemption time) so a spent credit is never re-offered.
      return creditRedeemedAtMs !== null
        ? { label: 'Redeemed', chipLabel: 'REDEEMED', cssClass: 'redeemed', invClass: 'credit' }
        : { label: 'Credit', chipLabel: 'CREDIT', cssClass: 'creditc', invClass: 'credit' };
  }
}

/** #2090: the row's money line on a written-off invoice. Same words as the Android portal. */
export const WRITTEN_OFF_ROW_LABEL = 'Written off, nothing to pay';
/** #2090: the Amount Due cell on a written-off invoice. */
export const NOTHING_TO_PAY = 'Nothing to pay';
/**
 * #2090: what the household actually paid, in dollars, for the Paid row and
 * Paid this month. On a written-off invoice it is the recorded payments and
 * nothing else: total minus balance would count the written-off part as paid.
 * Every other invoice keeps the legacy fallback the detail screen documents.
 */
export function paidDollarsOf(inv: Pick<InvoiceDto, 'status' | 'paidCents' | 'total' | 'amountDue'>): number {
  if (inv.status === 'written_off') return inv.paidCents > 0 ? inv.paidCents / 100 : 0;
  return inv.paidCents > 0 ? inv.paidCents / 100 : Math.max(0, inv.total - inv.amountDue);
}
/** #2334: one line of an invoice's Payment History. */
export type HouseholdPayment = InvoiceDto['payments'][number];

/**
 * #2334: an invoice's Payment History, newest first as the server sends it.
 * A server older than the field sends no key, which reads as no rows.
 */
export function paymentHistoryOf(inv: { payments?: HouseholdPayment[] | null }): HouseholdPayment[] {
  return Array.isArray(inv.payments) ? inv.payments : [];
}

/** #2334: the words for a row whose method was never stored. Never a stored key. */
export const ONLINE_PAYMENT_LABEL = 'Online payment';

/**
 * #2334: how a Payment History row names its method. The server's plain words
 * (Card, Klarna, Affirm, Account credit, the method the office recorded); a
 * stored "stripe" that slipped through reads "Online payment", and a blank
 * reads "Payment".
 */
export function paymentRowMethodLabel(p: Pick<HouseholdPayment, 'methodLabel'>): string {
  const label = (p.methodLabel ?? '').trim();
  if (label.toLowerCase() === 'stripe') return ONLINE_PAYMENT_LABEL;
  return label === '' ? 'Payment' : label;
}

/** #2334: the day under a Payment History row, "Nov 20, 2026", or null when the row has none. */
export function paymentRowDayLabel(p: Pick<HouseholdPayment, 'paidDay'>): string | null {
  return p.paidDay ? longDateLabel(p.paidDay) : null;
}

/** #2334: account credit put against the bill gets the gift tile, as in the mock; every payment the card tile. */
export function paymentRowIsCredit(p: Pick<HouseholdPayment, 'methodLabel'>): boolean {
  return (p.methodLabel ?? '').trim().toLowerCase() === 'account credit';
}
/** What the portal says about a credit the household saved to its balance. */
export interface SavedCreditWords {
  /** The ticked line. */
  status: string;
  /** Where the money is now, or null when the record does not say it went to the balance. */
  detail: string | null;
}
/**
 * #2922: a saved credit is spent like any other balance, and the card went on
 * saying it was there. The server says what is left of it
 * (`creditRemainingCents`), the same figure the account credit history shows,
 * whose word for a spent one is "All applied". A server that does not say gets
 * a sentence about the past, which stays true. Mirrors the Android portal's
 * `savedCreditWords`.
 */
export function savedCreditWords(
  inv: Pick<InvoiceDto, 'creditAmountCents' | 'creditTarget'> & { creditRemainingCents?: number | null },
): SavedCreditWords {
  if (inv.creditTarget !== 'accountBalance') return { status: 'Redeemed', detail: null };
  const status = 'Saved to Account Balance';
  const left = inv.creditRemainingCents ?? null;
  const total = inv.creditAmountCents ?? 0;
  if (left === null) return { status, detail: 'It was saved to your account balance.' };
  if (left <= 0) return { status: 'All applied', detail: 'It has all been used on your invoices.' };
  if (left >= total) return { status, detail: 'It is in your account balance.' };
  return { status, detail: `${formatCentsUsd(left)} of it is left in your account balance.` };
}
/**
 * The chip and label for a PART-PAID invoice: money has come in and it does not
 * cover the bill.
 *
 * A DISPLAY REFINEMENT OF `open`, NOT A NINTH STATUS. `InvoiceStatus` is the
 * backend's own enum and a part-paid invoice is genuinely open, so it keeps its
 * bucket, its Pay button and its due-date treatment. What changes is only what
 * the household is TOLD, and that matters here more than anywhere else in this
 * codebase: this is the screen a paying customer looks at. "PENDING" alone hides
 * the $20 they already sent, and "PAID" hides the $20 they still owe. Neither is
 * a small inaccuracy when it is about someone's money.
 */
export function partPaidStatusInfo(): InvoiceStatusInfo {
  return { label: 'Part paid', chipLabel: 'PART PAID', cssClass: 'partpaid', invClass: 'due' };
}
/**
 * The chip and label for a quote the household TURNED DOWN.
 *
 * Another display refinement rather than a ninth status, and for the same
 * reason as the part-paid one above: `denyQuote` deliberately leaves the doc in
 * `quote` status (see `functions/src/portal/quoteDecision.ts`), because
 * `cancelled` means the office withdrew the offer and would also drop the row
 * off this screen entirely. So the state is still `quote` and the only thing
 * that changes is what it is called. "QUOTE" on a quote nobody can answer any
 * more would leave the household waiting for a decision they already made.
 */
export function declinedQuoteStatusInfo(): InvoiceStatusInfo {
  return { label: 'Declined', chipLabel: 'DECLINED', cssClass: 'cancelled', invClass: '' };
}
/**
 * #2092: what the document is called on screen. A quote (answered or not) is a
 * "Quote"; an accepted one is an open invoice now and is an "Invoice".
 */
export function documentNoun(invoice: Pick<InvoiceDto, 'status'>): 'Quote' | 'Invoice' {
  return invoice.status === 'quote' ? 'Quote' : 'Invoice';
}
/** What `invoiceName` reads. `invoiceNumber` is optional: a server older than the field sends no key. */
type NamedInvoice = Pick<InvoiceDto, 'status'> & { invoiceNumber?: string | null };
/**
 * #1848: how the portal names one invoice, "Invoice #1042" or "Quote #1042".
 * The stored id used to stand after the "#", a string nobody can quote. An
 * invoice with no number reads "Invoice with no number" (or "Quote with no
 * number"), the words the office's apps and the server use.
 *
 * A server older than the field sends no key. That is "not told", not "has no
 * number", so the name is the bare noun: "Invoice". The portal's main channel
 * runs against the released server, which may be older than this page.
 */
export function invoiceName(invoice: NamedInvoice): string {
  const noun = documentNoun(invoice);
  if (invoice.invoiceNumber === undefined) return noun;
  const number = (invoice.invoiceNumber ?? '').trim();
  return number === '' ? `${noun} with no number` : `${noun} #${number}`;
}
/**
 * The invoice a credit was spent on, inside a sentence: its number as stored
 * ("INV-1009"), or "an invoice with no number". Never an id.
 */
export function invoiceNumberOrWords(invoiceNumber: string | null | undefined): string {
  const number = (invoiceNumber ?? '').trim();
  return number === '' ? 'an invoice with no number' : number;
}
/**
 * #1976 (ruling 2026-12-01): an open invoice whose due day has passed wears
 * PAST DUE, the word the business reads in auntieOS for the same invoice. It
 * outranks PART PAID: a late invoice is, first, late. Display only: the stored
 * status, the bucket and the Pay button are unchanged.
 */
export function pastDueStatusInfo(): InvoiceStatusInfo {
  return { label: 'Past due', chipLabel: 'PAST DUE', cssClass: 'pastdue', invClass: 'due' };
}

/** Today's LOCAL calendar day as `YYYY-MM-DD`, the day a household reads its bills on. */
export function localTodayIso(now: Date = new Date()): string {
  return `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** The calendar day a stored date names, as `YYYY-MM-DD`, or null when it names none. */
function invoiceDayIso(raw: string | null | undefined): string | null {
  const ms = parseDateMs(raw ?? null);
  if (ms === null) return null;
  return localTodayIso(new Date(ms));
}

/**
 * #1976: true for an OPEN invoice whose due day is before [todayIso]. Due today
 * is not past due, and an unreadable or missing due date never is.
 */
export function isInvoicePastDue(
  invoice: { status: InvoiceStatus; dueDate?: string | null },
  todayIso: string = localTodayIso(),
): boolean {
  if (invoice.status !== 'open') return false;
  const due = invoiceDayIso(invoice.dueDate);
  return due !== null && due < todayIso;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** #1976: "Due Nov 1, 2026, now past due", or null when the invoice is not past due. */
export function pastDueLine(
  invoice: { status: InvoiceStatus; dueDate?: string | null },
  todayIso: string = localTodayIso(),
): string | null {
  if (!isInvoicePastDue(invoice, todayIso)) return null;
  const iso = invoiceDayIso(invoice.dueDate);
  if (iso === null) return null;
  const name = MONTH_SHORT[Number(iso.slice(5, 7)) - 1];
  if (name === undefined) return null;
  return `Due ${name} ${String(Number(iso.slice(8, 10)))}, ${iso.slice(0, 4)}, now past due`;
}

/**
 * The status info for one invoice, decision included: the single place the two
 * screens agree on what a quote with an answer on it is called.
 */
export function invoiceRowStatusInfo(
  invoice: Pick<InvoiceDto, 'status' | 'creditRedeemedAtMs' | 'partiallyPaid' | 'quoteDecision'> & {
    dueDate?: string | null;
  },
  todayIso: string = localTodayIso(),
): InvoiceStatusInfo {
  if (invoice.status === 'quote' && invoice.quoteDecision === 'denied') return declinedQuoteStatusInfo();
  if (isInvoicePastDue(invoice, todayIso)) return pastDueStatusInfo();
  if (invoice.partiallyPaid) return partPaidStatusInfo();
  return invoiceStatusInfo(invoice.status, invoice.creditRedeemedAtMs);
}
/**
 * "$20.00 of $40.00 paid" for a part-paid invoice, or null when it is not one.
 * Spelled out rather than left to a bare chip: the two numbers together are the
 * whole point, and a chip alone would still leave the household adding up.
 */
export function partPaidSummary(
  invoice: { partiallyPaid: boolean; paidCents: number; total: number },
): string | null {
  if (!invoice.partiallyPaid) return null;
  return `${formatCentsUsd(invoice.paidCents)} of ${formatUsd(invoice.total)} paid`;
}

/**
 * ISSUE #1039: who to name in "___ accepted/declined this quote".
 *
 * A SECONDARY with billing access can answer a quote as of
 * D-2026-09-28-BILLING-ACCESS-PAYS, so the reader is not always the actor —
 * this used to be hardcoded "You" no matter who was signed in, which told the
 * PRIMARY they had accepted a quote another household member answered.
 *
 *   - `viewerUid` matches the stored actor    -> "You"
 *   - it does not, but a name was stored      -> that name
 *   - no name stored                          -> null
 *
 * The last case is not a bug: `quoteDecidedByName` is new in #1039 and was
 * never backfilled, so a quote answered by someone else before it shipped has
 * a uid but no name. The caller drops the subject ("Accepted on ...") rather
 * than guess.
 */
export function quoteActorLabel(
  invoice: Pick<InvoiceDto, 'quoteDecidedByUid' | 'quoteDecidedByName'>,
  viewerUid: string | null,
): string | null {
  if (invoice.quoteDecidedByUid && viewerUid && invoice.quoteDecidedByUid === viewerUid) return 'You';
  if (invoice.quoteDecidedByName) return invoice.quoteDecidedByName;
  return null;
}

/**
 * The invoice list's meta line for a quote already declined: "You declined
 * this" / "Sam declined this" / bare "Declined" when the actor is unknown
 * (see `quoteActorLabel`). The list row has no room for a date, so unlike
 * the detail screen's sentence this never grows one.
 */
export function declinedRowLabel(
  invoice: Pick<InvoiceDto, 'quoteDecidedByUid' | 'quoteDecidedByName'>,
  viewerUid: string | null,
): string {
  const actor = quoteActorLabel(invoice, viewerUid);
  return actor ? `${actor} declined this` : 'Declined';
}

/**
 * #1974: "includes $50.00 off" under a line whose amount already has a
 * discount taken out, the wording the admin and the PDF use. Null when there
 * is none, and on a row rebuilt from a visit (no figure) or from an older
 * server (no key).
 */
export function lineDiscountLine(discountCents: number | null | undefined): string | null {
  return typeof discountCents === 'number' && discountCents > 0 ? `includes ${formatCentsUsd(discountCents)} off` : null;
}

/**
 * #1974: the subtotal and invoice discount an invoice built from lines shows
 * under them. Null for an invoice with no stored lines, and for an older
 * server that sends neither key: that invoice keeps the free-text discount row.
 */
export function invoiceDiscountFigures(
  inv: Partial<Pick<InvoiceDto, 'subtotalCents' | 'invoiceDiscountCents'>>,
): { subtotalCents: number; invoiceDiscountCents: number } | null {
  const subtotal = inv.subtotalCents;
  if (typeof subtotal !== 'number') return null;
  const discount = inv.invoiceDiscountCents;
  return { subtotalCents: subtotal, invoiceDiscountCents: typeof discount === 'number' && discount > 0 ? discount : 0 };
}

/** "(10.00)", the invoice mock's notation for an amount taken off. */
export function discountAmountText(cents: number): string {
  return `(${formatCentsUsd(cents).replace('$', '')})`;
}

/** The office's note on the invoice discount, or null when it says nothing. */
export function discountNoteOf(discount: string | null | undefined): string | null {
  const note = (discount ?? '').trim();
  return note === '' ? null : note;
}
