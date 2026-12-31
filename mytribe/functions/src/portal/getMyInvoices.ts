import { invoiceNumberText } from '../lib/invoiceNaming';
import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { resolveKinfolkAccess } from '../lib/resolveKinfolkAccess';
import { requireBillingAccess } from '../lib/memberGate';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapCallable } from '../lib/wrapCallable';
import { refuseAuntie } from '../lib/staffGate';
import { TRIBETAILS_CORS } from '../lib/cors';
import { INVOICE_STATES, type InvoiceState, type InvoiceEditScope } from '../lib/invoiceEditPolicy';
import { validateResponse } from '../lib/callableResponse';
import { hiddenFromHousehold, quoteDecisionOf } from '../lib/quoteDecision';
import { amountDueCentsOf } from '../lib/amountDueRule';
import {
  appliedCentsOf,
  broughtOverPaidCentsOf,
  centsToDollars,
  paidCentsFromPayments,
  type PaymentAmount,
} from '../lib/invoiceMath';
import { cardCheckoutRefusal, cardCheckoutRefusalSentence } from '../lib/cardPaymentApply';
import type { InvoiceDoc } from '../admin/markInvoicePaid';
import { payMethodSettingsFrom, resolvePayMethods, settingsForInvoice } from '../lib/paymentMethods';
import { invoiceIsPaid } from '../lib/invoicePaidGate';
import {
  householdMethodLabelOf,
  ONLINE_METHOD_FIELD,
  PAID_BEFORE_KEY,
  PAID_BEFORE_LABEL,
  paymentDayOf,
} from '../lib/onlinePaymentMethod';
import { businessTimeZone } from '../lib/bookingTimeBlocks';
import {
  EMPTY_SERVICE_NAME_CATALOG,
  looksLikeServiceCode,
  serviceDisplayName,
  serviceNameCatalogFrom,
  type ServiceNameCatalog,
} from '../lib/serviceDisplayName';
import {
  CentsSchema,
  DollarsSchema,
  InvoiceStateSchema,
  NullableInvoiceEditScopeSchema,
  SignedCentsSchema,
} from '../lib/invoiceResponseSchema';
import { invoiceDayOf } from '../lib/invoiceDay';
import { householdTermsWords } from '../lib/invoiceTerms';
import { ACCOUNT_BALANCE_FIELD, readAccountBalanceCents } from '../lib/accountCredit';
import {
  CREDIT_LEDGER_COLLECTION,
  MAX_CREDIT_LEDGER_EVENTS,
  creditHistoryOf,
  readCreditLedgerEvent,
  redeemedCreditRemainingCents,
  type CreditLedgerEvent,
} from '../lib/creditLedger';

interface GetMyInvoicesRequest {
  kinfolkId?: string;
}

/**
 * The stored Invoice State Stamp's vocabulary (ADR-0002), all eight states.
 * This callable used to keep its own 5-state `resolveStatus` with a money
 * fallback; that classifier is retired. The doc's stamped `status` is the
 * truth and this handler only READS it — see `statusFromStamp`.
 */
type Status = InvoiceState;

/**
 * ONE PAYMENT OPTION, RESOLVED FOR THIS BILL (issue #409).
 *
 * Resolved off the payment options this invoice was ISSUED with, falling
 * back to the operator's live settings for any invoice that predates the
 * snapshot (`lib/paymentMethods.ts` explains that fallback at length). That
 * is what makes turning a method off mean "stop offering it on new
 * invoices" rather than "break the bill somebody is already holding".
 *
 * `getMyHome` already ships a business-wide `payMethods`. This is the same
 * shape, one bill narrower, and it is the field a client should prefer:
 * only this one knows what THIS invoice was issued with, and only this one
 * carries the `instructions` kind.
 *
 * NEVER CARRIES A FEE. `feeBps`/`feeFixedCents` live on the registry's
 * `MethodSpec` and stop there; kinfolk never see processor fees (standing
 * ruling). `.strict()` is what keeps that true by construction rather than
 * by intention: a fee field added to the resolver would fail this schema
 * here instead of reaching a household's screen.
 */
export const PayMethodDtoSchema = z
  .object({
    id: z.enum(['stripe', 'venmo', 'paypal', 'cashapp', 'zelle', 'cash', 'check', 'banktransfer', 'klarna', 'affirm', 'other']),
    /** What the button, or the instructions heading, says. */
    label: z.string().min(1),
    /**
     * `checkout` opens the Stripe session (`payInvoice`); `link` is an
     * anchor to `url`; `instructions` renders `instructions` as text and has
     * no clickable target at all.
     */
    kind: z.enum(['checkout', 'link', 'instructions']),
    /** Set only on `link`. Null elsewhere, never an empty string a client might put in an href. */
    url: z.string().nullable(),
    /** Set only on `instructions`, and never blank: a blank one is omitted from the list entirely. */
    instructions: z.string().nullable(),
  })
  .strict();

export const InvoiceLineItemDtoSchema = z
  .object({
    /**
     * Stable key for one row, unique within an invoice. NOT the session id: a
     * stored line has no session behind it, so keying on `sessionId` would collapse
     * every stored row onto one empty key in the household's table.
     */
    lineId: z.string().min(1),
    /**
     * Where the row came from, so nothing downstream has to guess.
     *
     *   stored   the invoice's OWN `lineItems`, which is what the operator billed
     *   session  derived from `sessionIds`, for a legacy invoice carrying no lines
     */
    source: z.enum(['stored', 'session']),
    /** The session behind a derived row. EMPTY STRING on a stored line, never absent. */
    sessionId: z.string(),
    /** The billed description, or the visit's service type on a derived row. */
    label: z.string(),
    /** Visit date on a derived row. Null on a stored line, which carries no date. */
    dateIso: z.string().nullable(),
    /**
     * SIGNED cents. A stored line is `round(qty x unitCents) - discountCents`
     * read from a doc `firestore.rules` lets any admin write, so a line whose
     * discount exceeds it lands here negative. Describing that as non-negative
     * would make the schema a wish rather than a description.
     */
    amountCents: SignedCentsSchema.nullable(),
    /** Stored lines only, so a household sees 3 x $20 rather than an unexplained $60. */
    qty: z.number().positive().nullable(),
    unitCents: CentsSchema.nullable(),
    /**
     * #1974: what was taken off this line, already subtracted in `amountCents`,
     * so the household sees "includes $50.00 off" beside 2 x $600.00 at
     * $1,150.00. 0 on a stored line with none; null on a row rebuilt from a
     * visit, which carries no discount.
     */
    discountCents: CentsSchema.nullable(),
  })
  .strict();

export type InvoiceLineItemDto = z.infer<typeof InvoiceLineItemDtoSchema>;

/**
 * #2334: one line of an invoice's Payment History as the household sees it.
 *
 * `methodLabel` is plain words: a card payment's actual method (Card, Klarna,
 * Affirm, a wallet), "Online payment" for one taken before the method was
 * stored, "Account credit", or the method the office recorded. Never a stored
 * key such as `stripe`.
 *
 * `paidDay` is the business day it was paid, `YYYY-MM-DD`, or null when the
 * row carries no readable date.
 *
 * `paymentId` is the line's key (`p1`, `p2`, ... in the order shown, and
 * `paid-before` for the brought-over line), never a stored id.
 */
export const HouseholdPaymentDtoSchema = z
  .object({
    paymentId: z.string().min(1),
    methodLabel: z.string().min(1),
    paidDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    amountCents: z.number().int().nonnegative(),
  })
  .strict();

export const InvoiceDtoSchema = z
  .object({
    id: z.string().min(1),
    /**
     * #1848: the number a Kinfolk can quote, as the office sees it, or null when
     * the invoice has none. The portals print this and never `id`, which is the
     * stored key and only opens the invoice.
     */
    invoiceNumber: z.string().nullable(),
    kinfolkId: z.string(),
    kinfolkName: z.string().nullable(),
    client: z.string().nullable(),
    /** DOLLARS as a float, the legacy shape of this collection. Not cents. */
    total: DollarsSchema,
    /** DOLLARS as a float, and MAY BE NEGATIVE: that is the credit signal. */
    amountDue: DollarsSchema,
    isPaid: z.boolean(),
    /**
     * The stored Invoice State Stamp (ADR-0002): one of the eight lowercase
     * `INVOICE_STATES`, persisted by every money-touching callable in the same
     * write that moves the money and backfilled across every pre-stamp doc.
     * READ off the doc, never re-derived here. See the bucket table on the
     * handler for how the eight states land in open/paid/credits.
     *
     * NEVER NULL and never a raw stored spelling: `statusFromStamp` fail-softs
     * an unreadable stamp to `open` (string-only, never money), so this field
     * is always one of the eight the clients branch on.
     */
    status: InvoiceStateSchema,
    /**
     * The stamp's second half: how much of this invoice may still change
     * (`all` | `metadataOnly` | `none`). Null when the doc carries no stored
     * scope (pre-backfill sandbox seeds); the portal offers no edit UI, so this
     * ships for parity with the stamp, not because a screen branches on it yet.
     *
     * `.nullable()`, never `.optional()`: the fail-soft absent case is a
     * present `null`, which every client already handles, and an absent KEY
     * would be a third state nobody wrote a branch for.
     */
    editScope: NullableInvoiceEditScopeSchema,
    /**
     * What has been collected against this invoice, in cents, read from the
     * `paidCents` field the payment path writes.
     *
     * NOT re-derived from `total - amountDue`. Those are float dollars, and on
     * every invoice touched by the pre-2026-07-25 partial-payment write
     * `amountDue` reads 0 while a real balance is owed, so that subtraction would
     * report the entire total as collected on exactly the invoices that are
     * wrong. 0 on an invoice that predates the field, which is honest rather than
     * flattering: the portal does not claim a payment it has no record of.
     *
     * #2470: plus what was paid before the invoice was brought over from the
     * old system (`broughtOverPaidCents` on the doc), which is a record of
     * payment with no row here.
     */
    paidCents: CentsSchema,
    /**
     * Money has come in and it does NOT cover this invoice.
     *
     * A part-paid invoice is neither paid nor untouched, and rendering it as
     * either is a lie to the household: "unpaid" hides the $20 they already sent,
     * "paid" hides the $20 they still owe. `status` stays `open` so the invoice
     * keeps its payable behaviour and its bucket; this is the flag that lets the
     * screen say what is actually true about it.
     */
    partiallyPaid: z.boolean(),
    // Free text on the doc, so free text here. `date`/`dueDate` are NOT parsed
    // dates and never have been (see the money/format note in
    // CALLABLE_CONTRACT.md); a `.regex()` here would refuse legacy invoices the
    // household can still see today.
    date: z.string().nullable(),
    dueDate: z.string().nullable(),
    discount: z.string().nullable(),
    terms: z.string().nullable(),
    paymentsHistory: z.string().nullable(),
    address: z.string().nullable(),
    /**
     * LEGACY. Carries the old system's Viewed flag on migrated invoices. Nothing
     * in this system writes it, so it reads false on every invoice created here
     * and is NOT a "viewed by the household" receipt. Whether it becomes one is
     * the vendor ballot row `list-viewed-receipt` (#1180). Migrated documents
     * may hold a string ("Yes") or a boolean; see `legacyFlagFrom`.
     */
    viewed: z.boolean(),
    /**
     * What the household said when they were shown this quote, or null when
     * they have not answered yet (and on every invoice that was never a quote).
     *
     * `.nullable()` rather than `.optional()`, same call as `editScope` above
     * and for the same reason: the absent case is a present null every client
     * already has a branch for, while an absent KEY would be a third state
     * nobody wrote one for.
     *
     * AN ACCEPTED QUOTE NO LONGER READS AS A QUOTE. `acceptQuote` re-stamps the
     * doc, so `status` comes back 'open' and this field is what still says the
     * household is the reason. A DECLINED quote keeps `status: 'quote'` on
     * purpose (`portal/quoteDecision.ts` says why at length), so this field is
     * the only thing that distinguishes it from one still waiting for an answer.
     */
    quoteDecision: z.enum(['accepted', 'denied']).nullable(),
    /** Epoch millis of the decision above, or null when there has not been one. */
    quoteDecidedAtMs: z.number().nullable(),
    /**
     * ISSUE #1039: who decided. A SECONDARY with billing access can answer a
     * quote as of D-2026-09-28-BILLING-ACCESS-PAYS, so "you accepted this
     * quote" is only true when the viewer IS this uid — the client compares
     * it against its own signed-in uid, never renders it directly.
     *
     * The uid has been stamped on every decision since #430, so an older
     * quote still lets its own actor read "You". Null only on an invoice that
     * has never been answered.
     */
    quoteDecidedByUid: z.string().nullable(),
    /**
     * The first name that goes with the uid above. New in #1039 and never
     * backfilled, so a quote answered before it reads null here. The screens
     * then say "You" when the uid is the viewer's and neutral wording
     * otherwise, rather than guessing a name.
     */
    quoteDecidedByName: z.string().nullable(),
    // Credit-specific (only meaningful when status is 'credit' or 'redeemed';
    // 'redeemed' is what the stamp writes once `creditRedeemedAt` is set).
    // Account balance is the only redemption target: credits are NOT refundable.
    /** ABSOLUTE value in cents: the handler takes `Math.abs` of a negative balance. */
    creditAmountCents: CentsSchema.nullable(),
    creditTarget: z.literal('accountBalance').nullable(),
    /**
     * Epoch millis. NOT `.int()`: it comes off a stored value that may be a
     * plain number rather than a Timestamp, and refusing a fractional legacy
     * millisecond would report a household's redeemed credit as a server bug.
     */
    creditRedeemedAtMs: z.number().nullable(),
    /**
     * #2922: what is left in the account balance of a credit that was saved to
     * it, in cents: 0 once it is all spent. The figure the account credit
     * history shows for the same credit. Null on a credit not saved yet, on
     * every other invoice, and when the log cannot say; a screen then claims
     * neither that it is still there nor that it is gone.
     */
    creditRemainingCents: CentsSchema.nullable(),
    /**
     * #2090: what the business wrote off, in cents, on a `written_off` invoice;
     * null on every other one. The household's screen says the invoice was
     * written off and there is nothing to pay. `paidCents` above stays what
     * actually came in, so nothing reads the write-off as a payment.
     */
    writtenOffCents: CentsSchema.nullable(),
    /**
     * Per-visit line items resolved from the invoice's `sessionIds` (AuntieOS
     * `kin_care_sessions` docs). OPTIONAL: absent when the invoice carries no
     * sessionIds or when the session lookups fail. Never fails the whole call.
     *
     * `.optional()` here and NOT `.nullable()`, the opposite call from
     * `editScope` above, because the handler spreads the key in only when it
     * has lines. The portal's mirror types it `lineItems?:` to match.
     */
    lineItems: z.array(InvoiceLineItemDtoSchema).optional(),
    /**
     * #1974: the sum of this invoice's own lines, in cents, before the invoice
     * discount. Null on an invoice with no stored lines, which has no subtotal
     * to state. Summed from the lines the household is shown, the rule the PDF
     * prints by (`lib/invoicePdf.ts`), so the table adds up to it.
     */
    subtotalCents: SignedCentsSchema.nullable(),
    /**
     * #1974: the invoice-level discount, in cents, taken off the subtotal. 0
     * when there is none; null on an invoice with no stored lines, whose only
     * discount is the free-text `discount` above. Subtotal less this is the
     * total on an invoice the office built from lines.
     */
    invoiceDiscountCents: CentsSchema.nullable(),
    /**
     * How this invoice can be paid, resolved for THIS bill (issue #409).
     * See `PayMethodDtoSchema`.
     *
     * Always present, often empty: a settled invoice, a credit, and an
     * invoice whose operator has turned everything off all resolve to `[]`.
     * Empty means "offer nothing", which every client already renders as no
     * payment row, and it is a different statement from the field being
     * ABSENT (an older server), which is why this is a plain array rather
     * than `.optional()`.
     *
     * The client still decides whether the invoice is PAYABLE at all: a
     * quote is not a bill, a draft was never sent. This field answers "with
     * what", not "may they".
     */
    payMethods: z.array(PayMethodDtoSchema),
    /**
     * #2410: why this invoice offers NO way to pay although it reads as an open
     * bill with a balance, as a plain sentence for the household; null on
     * every other invoice.
     *
     * It is `payInvoice`'s own refusal, asked ahead of the tap
     * (`lib/cardPaymentApply.ts#cardCheckoutRefusal`): the invoice states a
     * balance while nothing is owed on its total, because it has no total or
     * its payment rows already cover it. A card payment on it would be kept
     * off the invoice for the owner to decide on, so no Pay is offered.
     * `payMethods` is `[]` whenever this is set, and both portals hide every
     * pay option and print the sentence in its place.
     *
     * Asked only for an invoice the screens would otherwise offer Pay on
     * (`open`, a balance above zero, not paid). A quote, a credit and a
     * settled invoice already say what they are, so they carry null.
     *
     * `.nullable()`, never `.optional()`, the same call as `editScope`. A
     * server older than the field sends no key at all, and both portals read
     * that as null.
     */
    payBlockedReason: z.string().min(1).nullable(),
    /**
     * #2334: the invoice's Payment History, newest first. One entry per
     * payment row on the invoice (a card, a Venmo the office recorded, account
     * credit put against it), read off the same rows the balance is settled
     * from.
     *
     * The household's own view, so it carries only what they can see on their
     * bill: how it was paid, the day, the amount. Never the reference, the
     * fee, who recorded it or the office's notes.
     *
     * `[]` on an invoice with no rows, and when the rows could not be read: a
     * read that fails costs the list, never the invoice. The legacy free-text
     * `paymentsHistory` stays beside it for migrated bills.
     *
     * A bill brought over part paid (#2470, `broughtOverPaidCents`) ends with
     * one undated line, "Paid before", for that amount, so the lines add up to
     * `paidCents`. The admin ledger names the same money "Paid in the old
     * system".
     */
    payments: z.array(HouseholdPaymentDtoSchema),
  })
  .strict();

type InvoiceDto = z.infer<typeof InvoiceDtoSchema>;

/**
 * The RESPONSE shape (ADR-0001 step W3-1), and the source of the TS types
 * above.
 *
 * NO `ok` FIELD: a pure read that answers with data or throws. Three buckets
 * plus the household's balance, exactly as `mytribe/web/src/api/invoicesApi.ts`
 * transcribes it: the 20-field DTO whose silent rename ADR-0001 names as the
 * defect this whole workstream exists to make impossible.
 *
 * `cancelled` invoices appear in NO bucket. That is not an omission the schema
 * can express, and it is the one contract here still carried by prose: see the
 * bucket table on the handler.
 */
export const Result = z
  .object({
    open: z.array(InvoiceDtoSchema),
    paid: z.array(InvoiceDtoSchema),
    credits: z.array(InvoiceDtoSchema),
    /**
     * The household's spendable balance, `families/{kinfolkId}.accountBalanceCents`.
     * NOT `.int()`: `numericFrom` will happily parse a stringly-typed legacy
     * field into a float, and the honest schema describes what ships rather
     * than what the field name promises.
     */
    accountBalanceCents: z.number(),
  })
  .strict();

/**
 * Returns the signed-in kinfolk's invoices, split into three buckets.
 *
 * STATUS IS THE STORED STAMP, NOT A CLASSIFICATION. Every server-side invoice
 * writer persists the Invoice State Classifier's output (`status` +
 * `editScope`, ADR-0002) in the same write that moves the money, and a
 * one-shot backfill stamped every doc that predated it. This handler READS
 * that field; the 5-state `resolveStatus` money heuristic that used to live
 * here is retired (per CONTEXT.md: clients render the persisted state and
 * never classify — and this response builder is the portal's classifier of
 * record, so the same rule lands here).
 *
 * How the eight stamped states land in the three buckets:
 *
 *   open      → open     a real balance is owed, payable
 *   draft     → (none)   never sent, so the household is not shown it at all
 *                        (#1906, operator ruling 2026-11-11). Dropped before
 *                        bucketing by `hiddenFromHousehold`, and left out of
 *                        the open bucket below as well.
 *   quote     → open     a PROPOSAL, not yet money owed. Previously the
 *                        5-state fallback misread quotes as `open`, which put
 *                        a Pay button on an unaccepted quote. It stays in the
 *                        open bucket so the household still sees it, but it
 *                        ships as `quote` so no client renders it payable
 *                        (the admin's rule: "a quote is not a bill").
 *   zero      → open     a genuinely $0 invoice. Nothing owed, but calling it
 *                        paid would claim a payment that never happened; it
 *                        keeps its previous open-bucket placement, non-payable
 *                        by money (amountDue is 0).
 *   paid      → paid     settled
 *   credit    → credits  owed TO the household, awaiting redemption
 *   redeemed  → credits  a SPENT credit. The stamp writes `redeemed` once
 *                        `creditRedeemedAt` is set (previously the money
 *                        fallback re-read these as `credit` and the clients
 *                        re-derived redemption from `creditRedeemedAtMs`).
 *                        Stays beside its unredeemed siblings, where every
 *                        client already renders it.
 *   written_off → paid   #2090: the business wrote off what was left, so it
 *                        is closed and nothing is asked for. It sits with the
 *                        settled invoices, ships as `written_off` (never
 *                        `paid`), and no client offers a way to pay it.
 *   cancelled → (none)   withdrawn; excluded from all three buckets, exactly
 *                        as the 5-state code excluded it. The household is
 *                        not shown a bill that no longer stands.
 *
 * An invoice with NO readable stamp (impossible post-backfill) fail-softs to
 * the raw stored status string lowercased — and to `open` when even that is
 * unreadable — NEVER to a money heuristic; see `statusFromStamp`. Such docs
 * are logged at warn so a stamping gap surfaces in monitoring instead of as a
 * silent re-classification.
 *
 * Account balance is a family-scoped flat field at `families/{kinfolkId}.accountBalanceCents`.
 */
export async function getMyInvoicesHandler(
  req: CallableRequest<GetMyInvoicesRequest>,
): Promise<z.infer<typeof Result>> {
  initSentry();

  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  // #984: money. An Auntie is refused here by role, not by her tribe count.
  refuseAuntie(req.auth, 'getMyInvoices');

  const firestore = db();
  const hasAdminClaim = req.auth?.token?.admin === true;
  const { kinfolkId } = await resolveKinfolkAccess(uid, req.data?.kinfolkId, hasAdminClaim, 'getMyInvoices');
  // #1005: the household's bills and balance are for those with billing
  // access (owner, PRIMARY, a SECONDARY granted `billing_full`). Asked after
  // the household is resolved, which the helper requires.
  await requireBillingAccess(uid, kinfolkId, hasAdminClaim, 'getMyInvoices');

  // The settings read joins the existing parallel batch rather than adding a
  // round trip: it is one document, it is needed for every invoice in the
  // answer, and it must not serialize behind the invoice query. Fail-soft on
  // its own, below, because a settings doc that will not load is a reason to
  // show a bill with no payment buttons, never a reason to hide the bill.
  const [invoiceSnap, familySnap, settingsSnap] = await Promise.all([
    firestore.collection('invoices').where('kinfolkId', '==', kinfolkId).get(),
    firestore.collection('families').doc(kinfolkId).get(),
    firestore
      .collection('business_settings')
      .doc('business_settings')
      .get()
      .catch(() => null),
  ]);

  // Issue #409. The LIVE payment options, used for any invoice carrying no
  // snapshot of its own: everything issued before the snapshot existed, which
  // is every invoice on the day this deploys. That fallback is why this ships
  // with no backfill and nothing changing under a household.
  const liveSettings = payMethodSettingsFrom(settingsSnap?.data() ?? {});
  // #2334: the business's clock, for the day each payment is shown on.
  const businessZone = businessTimeZone(settingsSnap?.data());

  const accountBalanceCents = numericFrom(familySnap.data()?.accountBalanceCents);
  // #1297: the operator's KinCare list, so a line drawn from a visit is named
  // the way the business names the service, never by its stored code.
  const serviceCatalog = settingsSnap ? serviceNameCatalogFrom(settingsSnap.data()) : EMPTY_SERVICE_NAME_CATALOG;
  // #1288: who the bill is for. An invoice written without `client` (the
  // migrated and seeded ones) printed "Not set" on the household's own bill.
  // The invoice's own name first, then the household name it was issued
  // under, then the household's display name off the family doc already read.
  const householdName = stringOrNull(familySnap.data()?.['displayName']);

  const sessionIdsByInvoice = new Map<string, string[]>();
  // Invoices whose OWN lines are bound to visits (#408). A different question
  // from the map above: those invoices have no lines and are having a list
  // rebuilt for them, these have lines already and need the bound visit's day
  // filled in on each one.
  const boundLinesByInvoice = new Map<string, StoredLineItem[]>();
  const unstampedIds: string[] = [];

  // #1906 / #2087 / #2195: every unsent draft (quote drafts and converted
  // quotes among them) and an archived quote are the office's alone. Left out
  // here, before anything else, so they are not listed, not counted in any
  // bucket or total, and not openable (both portals open an invoice, and any
  // deep link to one, from this list).
  const visible = invoiceSnap.docs.filter((d) => !hiddenFromHousehold(d.data() as Record<string, unknown>));
  // #2410: the payment rows of each invoice the screens would offer Pay on,
  // read here so `payBlockedReason` is `payInvoice`'s answer and not a guess
  // from the invoice's own fields. The stored `paidCents` cannot stand in:
  // the invoices this exists for are the ones whose fields and rows disagree.
  // A handful of small reads at most (open bills only), in parallel. One that
  // fails leaves that invoice with no reason, and `payInvoice` still refuses.
  //
  // #2334: every visible invoice's rows are read now, for its Payment
  // History. `payRowsByInvoice` still holds only the open bills' rows, so
  // `payBlockedReason` and `paidCents` read exactly what they read before.
  const payRowsByInvoice = new Map<string, PaymentAmount[]>();
  const historyRowsByInvoice = new Map<string, Array<{ id: string; data: Record<string, unknown> }>>();
  await Promise.all(
    visible
      .map(async (d) => {
        try {
          const rows = await d.ref.collection('payments').get();
          historyRowsByInvoice.set(
            d.id,
            rows.docs.map((r) => ({ id: r.id, data: (r.data() ?? {}) as Record<string, unknown> })),
          );
          if (offeredForPayment(d.data() as Record<string, unknown>)) {
            payRowsByInvoice.set(
              d.id,
              rows.docs.map((r) => r.data() as PaymentAmount),
            );
          }
        } catch (err) {
          logEvent({
            severity: 'warn',
            function: 'getMyInvoices',
            event: 'portal.invoices.payRows.failed',
            uid,
            errorMessage: (err as Error)?.message,
            extra: { kinfolkId, invoiceId: d.id },
          });
        }
      }),
  );
  const all: InvoiceDto[] = visible.map((d) => {
    const data = d.data() as Record<string, unknown>;
    // THE INVOICE'S OWN LINES WIN. Until 2026-07-25 this callable ignored the
    // stored `lineItems` entirely and rebuilt a list from `sessionIds`, so an
    // itemized invoice showed the household a DIFFERENT set of rows from the one
    // the operator billed, with amounts read off the session (usually absent, so
    // usually blank). A bill that disagrees with itself is worse than a bill with
    // no breakdown at all, and the household is the party least able to tell
    // which figure to believe.
    const storedLines = storedLineItemsFrom(data['lineItems']);
    const sessionIds = sessionIdsFrom(data);
    // The session lookup is a FALLBACK, not a supplement. It runs only for an
    // invoice with no stored lines (every invoice predating the line-item
    // editor), and the two lists are never mixed: they answer different
    // questions and their amounts come from different places.
    if (storedLines.length === 0 && sessionIds.length > 0) sessionIdsByInvoice.set(d.id, sessionIds);
    if (storedLines.some((l) => l.sessionId !== '')) boundLinesByInvoice.set(d.id, storedLines);
    const total = numericFrom(data['total']);
    const stamped = statusFromStamp(data);
    if (!stamped.stamped) unstampedIds.push(d.id);
    const status = stamped.status;
    const isPaid = status === 'paid';
    // The whole credit family: `redeemed` is what the stamp writes once
    // `creditRedeemedAt` is set, and a redeemed credit still carries every
    // credit field a client renders (amount, target, redemption time).
    const isCredit = status === 'credit' || status === 'redeemed';
    // Integer cents off the doc, never a subtraction of two floats. See the
    // InvoiceDto field note for why that subtraction is specifically unsafe on
    // the invoices this exists to describe.
    // #2410: null for every invoice whose rows were not read above.
    const payRows = payRowsByInvoice.get(d.id);
    // #2435: WHAT HAS BEEN APPLIED. Every applied payment and applied credit
    // writes a row, and every writer stores their sum as `paidCents`; the
    // larger of the two is read, the same as `payInvoice` charges by. A
    // stated balance above the total less this is stale, and the rule reads
    // it as the payments leave it.
    const paidCents = recordedPaidCentsOf(data, payRows ?? null);
    // THE CENTS SEAM, deliberately (issue #409). `resolvePayMethods` reads
    // CENTS; this collection's `amountDue` is a legacy DOLLARS float. The rule
    // reads the integer field the settlement pass writes first and falls back to
    // rounding the float, the same order and the same reason as `payInvoice.ts`:
    // a real charge should never be a re-rounding of a re-rounding. Rounded
    // rather than truncated so $127.505 does not clip.
    //
    // #902: AND IT IS THE SHARED RULE THAT READS THEM, not this handler. A
    // migrated invoice carries a `total` and no balance at all, and this builder
    // used to ship that as `amountDue: 0`. The household saw a bill they owed
    // rendered $0.00 with no way to pay it, the web detail screen read
    // `total - amountDue` and announced it PAID IN FULL, and the auto-apply
    // trigger meanwhile drew their account credit against the same document.
    // `lib/amountDueRule.ts` derives what such a document owes, from its own
    // `paidCents` where the settlement pass wrote one and from its status label
    // otherwise, and every other reader of this collection asks the same
    // function. #2435: a stated balance stands unless it asks for more than
    // the total less what has been applied, which is then the balance.
    //
    // THE CLIENTS STILL DO NOT CLASSIFY. This is the portal's classifier of
    // record (see `statusFromStamp`), and the rule runs HERE, once, on the raw
    // document, where a missing field can still be told from a zero one. The
    // web and Android screens keep reading the number they are handed.
    const amountDueCents = amountDueCentsOf(data, paidCents);
    const amountDue = centsToDollars(amountDueCents);
    // #2470: what the household is shown as paid counts what was paid before
    // the invoice was brought over, so $40 brought over at $25 reads $15 of $40
    // paid. The rule above reads that amount off the doc itself.
    const appliedCents = appliedCentsOf(data, paidCents);
    const partiallyPaid = !isCredit && !isPaid && appliedCents > 0 && amountDue > 0;
    const payRefusal =
      payRows === undefined
        ? null
        : cardCheckoutRefusal({ invoiceId: d.id, doc: data as InvoiceDoc, existingPayments: payRows, kinfolkId });
    const payBlockedReason = payRefusal === null ? null : cardCheckoutRefusalSentence(payRefusal);
    return {
      id: d.id,
      invoiceNumber: invoiceNumberText(data['invoiceNumber']) || null,
      kinfolkId,
      kinfolkName: stringOrNull(data['kinfolkName']),
      client: stringOrNull(data['client']) ?? stringOrNull(data['kinfolkName']) ?? householdName,
      total,
      amountDue,
      isPaid,
      status,
      editScope: editScopeFrom(data['editScope']),
      paidCents: appliedCents,
      partiallyPaid,
      date: stringOrNull(data['date']),
      dueDate: stringOrNull(data['dueDate']),
      discount: stringOrNull(data['discount']),
      terms: householdTermsWords(stringOrNull(data['terms'])),
      paymentsHistory: stringOrNull(data['paymentsHistory']),
      address: stringOrNull(data['address']),
      // Legacy migrated flag, never written here (#1180). Not a receipt.
      viewed: legacyFlagFrom(data['viewed']),
      quoteDecision: quoteDecisionOf(data['quoteDecision']),
      quoteDecidedAtMs: tsMillis(data['quoteDecidedAt']),
      quoteDecidedByUid: stringOrNull(data['quoteDecidedByUid']),
      quoteDecidedByName: stringOrNull(data['quoteDecidedByName']),
      creditAmountCents: isCredit ? Math.round(Math.abs(amountDue !== 0 ? amountDue : total) * 100) : null,
      creditTarget: isCredit && data['creditTarget'] === 'accountBalance' ? 'accountBalance' : null,
      creditRedeemedAtMs: isCredit ? tsMillis(data['creditRedeemedAt']) : null,
      // Filled in below, for a credit already saved to the balance.
      creditRemainingCents: null,
      writtenOffCents: status === 'written_off' ? integerCentsFrom(data['writtenOffCents']) : null,
      // Resolved against the options this invoice was ISSUED with when it
      // carries a snapshot, and against live settings when it does not.
      // A PAID INVOICE OFFERS NO WAY TO PAY (operator ruling 2026-09-27,
      // docket Q5), even when its stated balance is positive: that shape is
      // the partial-payment corruption the admin repairs. `[]` is the answer
      // `resolvePayMethods` already gives a zero balance.
      // #2410: and so does an invoice that cannot take a payment.
      payMethods:
        invoiceIsPaid(data, paidCents > 0 ? paidCents : null) || payBlockedReason !== null
          ? []
          : resolvePayMethods(settingsForInvoice(data, liveSettings), {
              amountDue: amountDueCents,
            }),
      payBlockedReason,
      payments: householdPaymentsOf(historyRowsByInvoice.get(d.id) ?? [], businessZone, broughtOverPaidCentsOf(data)),
      // Set here when the invoice has its own lines. The session pass below then
      // skips this invoice entirely and cannot overwrite them.
      // Bound lines get their visit day filled in by the lookup pass below; a
      // lookup that fails leaves them dated null, which is what a line with no
      // reachable visit honestly is.
      ...(storedLines.length > 0
        ? { lineItems: storedLines.map((li, index) => mapStoredLineItem(li, index, null, serviceCatalog)) }
        : {}),
      // #1974: the figures that make the lines add up to the total.
      ...invoiceDiscountFigures(storedLines, data['invoiceDiscountCents']),
    };
  });

  // #2922: what is left of each saved credit. Read only when there is one, and
  // best-effort: without it the screens still say the credit was saved.
  const saved = all.filter((i) => i.creditRedeemedAtMs !== null && i.creditTarget === 'accountBalance');
  if (saved.length > 0) {
    try {
      const snap = await firestore
        .collection('families')
        .doc(kinfolkId)
        .collection(CREDIT_LEDGER_COLLECTION)
        .orderBy('atMs')
        .limit(MAX_CREDIT_LEDGER_EVENTS)
        .get();
      // A log cut at its limit is missing the latest uses, so it cannot answer.
      if (snap.docs.length < MAX_CREDIT_LEDGER_EVENTS) {
        const history = creditHistoryOf(
          snap.docs
            .map((d) => readCreditLedgerEvent(d.id, (d.data() ?? {}) as Record<string, unknown>))
            .filter((e): e is CreditLedgerEvent => e !== null),
        );
        const balanceCents = readAccountBalanceCents((familySnap.data() ?? {})[ACCOUNT_BALANCE_FIELD]);
        for (const invoice of saved) {
          invoice.creditRemainingCents = redeemedCreditRemainingCents(
            history,
            balanceCents,
            invoice.id,
            invoice.creditAmountCents ?? 0,
          );
        }
      }
    } catch (err) {
      logEvent({
        severity: 'warn',
        function: 'getMyInvoices',
        event: 'portal.invoices.creditUse.failed',
        uid,
        errorMessage: (err as Error)?.message,
        extra: { kinfolkId, creditCount: saved.length },
      });
    }
  }

  // FALLBACK ONLY, for invoices with no stored lines. Best-effort: a lookup
  // failure returns those invoices WITHOUT lineItems rather than failing the call.
  if (sessionIdsByInvoice.size > 0 || boundLinesByInvoice.size > 0) {
    try {
      const uniqueIds = [
        ...new Set([
          ...[...sessionIdsByInvoice.values()].flat(),
          ...[...boundLinesByInvoice.values()].flat().map((l) => l.sessionId).filter((id) => id !== ''),
        ]),
      ];
      const refs = uniqueIds.map((id) => firestore.collection('kin_care_sessions').doc(id));
      const snaps = await firestore.getAll(...refs);
      const sessionDataById = new Map<string, Record<string, unknown>>();
      snaps.forEach((s, i) => {
        const data = s.exists ? (s.data() as Record<string, unknown>) : null;
        if (data) sessionDataById.set(uniqueIds[i], data);
      });
      const invoiceById = new Map(all.map((i) => [i.id, i]));
      for (const [invoiceId, sessionIds] of sessionIdsByInvoice) {
        const invoice = invoiceById.get(invoiceId);
        if (!invoice) continue;
        const lineItems = sessionIds
          .filter((id) => sessionDataById.has(id))
          .map((id) => mapSessionToLineItem(id, sessionDataById.get(id)!, serviceCatalog, businessZone));
        // #1288: ONE VISIT, ONE BILL. A legacy session carries no price, so its
        // derived line had no amount and the table showed a dash beside the
        // total. When the invoice bills exactly one visit and that line has no
        // figure of its own, the invoice total IS what that visit cost; nothing
        // else could be. Two or more unpriced lines stay blank: splitting a
        // total across them would invent a breakdown nobody billed.
        if (lineItems.length === 1 && sessionIds.length === 1 && lineItems[0].amountCents === null) {
          lineItems[0].amountCents = Math.round(invoice.total * 100);
        }
        if (lineItems.length > 0) invoice.lineItems = lineItems;
      }
      // The bound half: same lookup, opposite direction. These invoices keep
      // the lines the operator billed, and each bound one gains the day its
      // visit happened.
      for (const [invoiceId, storedLines] of boundLinesByInvoice) {
        const invoice = invoiceById.get(invoiceId);
        if (!invoice) continue;
        invoice.lineItems = storedLines.map((li, index) => {
          const start = li.sessionId === '' ? undefined : sessionDataById.get(li.sessionId)?.['startTime'];
          return mapStoredLineItem(
            li,
            index,
            typeof start === 'string' && start !== '' ? start : null,
            serviceCatalog,
            businessZone,
          );
        });
      }
    } catch (err) {
      logEvent({
        severity: 'warn',
        function: 'getMyInvoices',
        event: 'portal.invoices.lineItems.failed',
        uid,
        errorMessage: (err as Error)?.message,
        extra: {
          kinfolkId,
          invoiceCount: sessionIdsByInvoice.size + boundLinesByInvoice.size,
        },
      });
    }
  }

  // The 8→3 bucket map, decided FROM the stored status alone. See the handler
  // doc comment for the per-state reasoning; `cancelled` and `draft` land in
  // no bucket.
  const open = all
    .filter((i) => i.status === 'open' || i.status === 'quote' || i.status === 'zero')
    .sort((a, b) => sortDay(a.dueDate).localeCompare(sortDay(b.dueDate)));
  const paid = all
    .filter((i) => i.status === 'paid' || i.status === 'written_off')
    .sort((a, b) => sortDay(b.date).localeCompare(sortDay(a.date)));
  const credits = all
    .filter((i) => i.status === 'credit' || i.status === 'redeemed')
    .sort((a, b) => (b.creditRedeemedAtMs ?? 0) - (a.creditRedeemedAtMs ?? 0));

  // Post-backfill this should never fire: every server writer stamps and the
  // backfill covered the rest. One aggregated warning per call, not one per
  // doc, so a legacy seed with many rows is one alert rather than a flood.
  if (unstampedIds.length > 0) {
    logEvent({
      severity: 'warn',
      function: 'getMyInvoices',
      event: 'portal.invoices.stampMissing',
      uid,
      extra: { kinfolkId, count: unstampedIds.length, invoiceIds: unstampedIds.slice(0, 20) },
    });
  }

  logEvent({
    severity: 'info',
    function: 'getMyInvoices',
    event: 'portal.invoices.resolved',
    uid,
    extra: { kinfolkId, openCount: open.length, paidCount: paid.length, creditCount: credits.length },
  });

  return validateResponse('getMyInvoices', Result, { open, paid, credits, accountBalanceCents });
}

function isInvoiceState(s: string): s is Status {
  return (INVOICE_STATES as readonly string[]).includes(s);
}

/**
 * Reads the stored state stamp off a raw invoice doc. `stamped: false` means
 * the doc carried no readable stamp, which the caller reports to monitoring.
 *
 * `status` is the canonical field (every server writer stamps it, ADR-0002,
 * and the backfill covered every doc that predated the stamp); `invoiceStatus`
 * is the legacy spelling the sandbox seeds still write, kept as a read
 * fallback so a seeded sandbox renders rather than warns on every row.
 *
 * FAIL-SOFT IS STRING-ONLY, NEVER MONEY. A doc whose stored string is not one
 * of the eight states (or is absent entirely) routes to `open` — the same
 * terminal default the retired 5-state classifier used for a doc it could not
 * place, chosen because it keeps the invoice VISIBLE (a dropped invoice is
 * money a household cannot pay) while every payment affordance stays gated on
 * `amountDue` client-side and re-validated by `payInvoice` server-side. What
 * this deliberately does NOT do is re-derive a state from amountDue/total:
 * the classifier lives in `lib/invoiceEditPolicy.ts` and runs at write time;
 * a read-side re-derivation is exactly the divergence ADR-0002 retired.
 */
export function statusFromStamp(data: Record<string, unknown>): { status: Status; stamped: boolean } {
  const raw = data['status'] ?? data['invoiceStatus'];
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (isInvoiceState(s)) return { status: s, stamped: true };
  return { status: 'open', stamped: false };
}

/**
 * #2334: an invoice's payment rows as its Payment History, newest first.
 * PURE. Rows are sorted by their stored `paidAt` (every writer stores an ISO
 * string), and one with none sorts last rather than being dropped.
 *
 * `paymentId` is a key for the line, `p1`, `p2` in the order shown, and NOT
 * the row's stored id: a card row is stored under the Stripe payment's own
 * reference, which the household's view never carries.
 *
 * `broughtOverPaidCents` (#2470), what was paid before the bill was brought
 * over from the old system, is one more line, last and undated: "Paid before".
 * With it the lines add up to what the bill shows as paid. It is passed in from
 * the invoice itself, so it stands even when the rows could not be read.
 */
export function householdPaymentsOf(
  rows: ReadonlyArray<{ id: string; data: Record<string, unknown> }>,
  timeZone: string,
  broughtOverPaidCents = 0,
): Array<z.infer<typeof HouseholdPaymentDtoSchema>> {
  const lines = rows
    .map(({ data }) => ({
      sortKey: typeof data['paidAt'] === 'string' ? (data['paidAt'] as string) : '',
      dto: {
        methodLabel: householdMethodLabelOf(data['method'], data[ONLINE_METHOD_FIELD]),
        paidDay: paymentDayOf(data['paidAt'], timeZone),
        amountCents: paidCentsFromPayments([data as PaymentAmount]),
      },
    }))
    .filter((r) => r.dto.amountCents > 0)
    .sort((a, b) => b.sortKey.localeCompare(a.sortKey))
    .map((r, i) => ({ paymentId: `p${i + 1}`, ...r.dto }));
  if (Number.isInteger(broughtOverPaidCents) && broughtOverPaidCents > 0) {
    lines.push({ paymentId: PAID_BEFORE_KEY, methodLabel: PAID_BEFORE_LABEL, paidDay: null, amountCents: broughtOverPaidCents });
  }
  return lines;
}

/**
 * #2410: whether the screens would offer Pay on this invoice from its own
 * fields: stamped `open`, a balance above zero, not paid. The portals'
 * `offersPayment` asks the same three things of the response. Only these
 * invoices have their payment rows read for `payBlockedReason`.
 */
function offeredForPayment(data: Record<string, unknown>): boolean {
  if (statusFromStamp(data).status !== 'open') return false;
  const paidCents = integerCentsFrom(data['paidCents']);
  if (amountDueCentsOf(data, paidCents) <= 0) return false;
  return !invoiceIsPaid(data, paidCents > 0 ? paidCents : null);
}

/**
 * #1462: what the household owes right now, in CENTS, for Home's Balance due
 * line. Each invoice is read exactly the way this callable reads it for the
 * Invoices screen (`statusFromStamp`, then `amountDueCentsOf` on the doc's own
 * `paidCents`), and an invoice counts under the rule the portals use to offer
 * payment (`offersPayment` in mytribe/web/src/lib/invoiceFormat.ts): status
 * `open` and a balance above zero. Paid, cancelled, credit, draft and quote
 * invoices add nothing. This is NOT the account credit (`accountBalanceCents`),
 * which is money the office holds for the household.
 */
export function openBalanceCentsOf(
  docs: ReadonlyArray<Record<string, unknown>>,
  /**
   * #2435: the applied cents from each invoice's payment rows, by position, or
   * null where they were not read. The larger of this and the stored
   * `paidCents` is read, as `recordedPaidCentsOf` does.
   */
  rowsPaidCents: ReadonlyArray<number | null> = [],
): number {
  let sum = 0;
  docs.forEach((data, i) => {
    if (statusFromStamp(data).status !== 'open') return;
    const fromRows = rowsPaidCents[i];
    const paid = Math.max(integerCentsFrom(data['paidCents']), typeof fromRows === 'number' ? fromRows : 0);
    const due = amountDueCentsOf(data, paid);
    if (due > 0) sum += due;
  });
  return sum;
}
/**
 * #2435: what has been recorded against an invoice, in cents, for the portal's
 * balance: the larger of its stored `paidCents` and its payment rows' sum
 * (when the caller read them). `payInvoice` charges by the same figure.
 *
 * #2470: ROWS ONLY, which is what `amountDueCentsOf` takes. What was brought
 * over paid is added by the shared `invoiceMath.ts#appliedCentsOf`, which the
 * rule calls itself.
 */
export function recordedPaidCentsOf(data: Record<string, unknown>, rows: readonly PaymentAmount[] | null): number {
  return Math.max(integerCentsFrom(data['paidCents']), rows === null ? 0 : paidCentsFromPayments(rows));
}
/**
 * #2435: whether Home's Balance due needs this invoice's payment rows: an
 * open one, the only kind it counts. Exported for `getMyHome`.
 */
export function countsTowardOpenBalance(data: Record<string, unknown>): boolean {
  return statusFromStamp(data).status === 'open';
}

/** The stamp's stored edit scope, or null when the doc carries none. */
function editScopeFrom(raw: unknown): InvoiceEditScope | null {
  return raw === 'all' || raw === 'metadataOnly' || raw === 'none' ? raw : null;
}

/** Max sessions resolved per invoice; anything past the cap is dropped. */
export const MAX_LINE_ITEM_SESSIONS = 50;

/**
 * Extracts a capped, string-only `sessionIds` list from a flat invoice doc.
 *
 * #2156: a declined quote holds no visits, so its `sessionIds` is empty and the
 * visits it was for are kept in `releasedSessionIds`. Those are still what the
 * quote was for, so a quote with no lines of its own still shows them. Only a
 * declined quote: an archived draft keeps the same field for visits it let go
 * of and no longer bills, and those are not shown as its own.
 */
export function sessionIdsFrom(data: Record<string, unknown>): string[] {
  const stored = data['sessionIds'];
  const declined = quoteDecisionOf(data['quoteDecision']) === 'denied';
  const raw = Array.isArray(stored) && stored.length > 0 ? stored : declined ? data['releasedSessionIds'] : stored;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .slice(0, MAX_LINE_ITEM_SESSIONS);
}

/** The zone a line's day is read in when the caller has none: the server's own default. */
const FALLBACK_LINE_DAY_ZONE = 'America/Chicago';
/**
 * #1968: the BUSINESS day a visit line is dated, as a bare `YYYY-MM-DD`.
 *
 * The visit's `startTime` is an instant. Sent raw, each client read it in its
 * own way: the web portal in the browser's zone, the Android app as the UTC
 * day, so an evening visit was dated a day apart from the line text the admin
 * wrote ("Nov 11" against "Nov 10"). Read here on the business's clock, the
 * same day the admin's invoice line names, and sent as a bare day, which both
 * portal clients print as written. Free text that is no day at all (a legacy
 * `date` such as "July 2") is passed through unchanged rather than dropped.
 */
export function lineDayOf(raw: string | null, timeZone: string): string | null {
  if (raw === null) return null;
  return paymentDayOf(raw, timeZone) ?? raw;
}
/**
 * Maps a kin_care_sessions doc to an invoice line item. AuntieOS session shape:
 * `serviceType` (older docs: `type`), `startTime` as ISO string (older: `date`),
 * and a dollars-denominated `rate` (older: `price`/`amount`).
 */
export function mapSessionToLineItem(
  sessionId: string,
  data: Record<string, unknown>,
  catalog: ServiceNameCatalog = EMPTY_SERVICE_NAME_CATALOG,
  timeZone: string = FALLBACK_LINE_DAY_ZONE,
): InvoiceLineItemDto {
  // #1297: named off the operator's KinCare list, never the stored code.
  const label =
    serviceDisplayName(stringOrNull(data['serviceType']) ?? stringOrNull(data['type']), catalog, data['serviceName']) ??
    'Service';
  const dateIso = lineDayOf(stringOrNull(data['startTime']) ?? stringOrNull(data['date']), timeZone);
  const dollars = numericOrNull(data['rate']) ?? numericOrNull(data['price']) ?? numericOrNull(data['amount']);
  const amountCents = dollars != null ? Math.round(dollars * 100) : null;
  // Keyed by the session, which is unique within an invoice by construction:
  // `sessionIdsFrom` reads one array and the caller filters it to found docs.
  return {
    lineId: `session:${sessionId}`,
    source: 'session',
    sessionId,
    label,
    dateIso,
    amountCents,
    qty: null,
    unitCents: null,
    discountCents: null,
  };
}

/** One stored line as it sits on the invoice doc, after validation. */
export interface StoredLineItem {
  description: string;
  qty: number;
  unitCents: number;
  discountCents: number;
  /**
   * The visit this line bills for, or '' on a line typed by hand (#408).
   *
   * '' rather than an absent key, for the same reason the DTO's `sessionId` is:
   * one shape for every row means no reader has to branch on presence before it
   * can branch on emptiness.
   */
  sessionId: string;
}

/**
 * The invoice's OWN line items, read defensively.
 *
 * `firestore.rules` grants `allow update: if isAuntie()` over the whole invoice
 * collection and `postInvoiceEvent` merges an arbitrary payload, so neither the
 * presence nor the shape of this array is guaranteed by the callables that
 * normally write it. A malformed entry is DROPPED rather than rendered as a
 * zero-priced row: telling a household it was billed $0.00 for something is a
 * different lie from showing them one fewer row, and the invoice total shown
 * beside the table comes from the doc, not from this sum, so a dropped row is
 * visible as a table that does not add up rather than as a silently wrong bill.
 *
 * Bounded by the same cap the session path uses, so one bad doc cannot build an
 * unbounded response.
 */
export function storedLineItemsFrom(raw: unknown): StoredLineItem[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredLineItem[] = [];
  for (const entry of raw.slice(0, MAX_LINE_ITEM_SESSIONS)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const description = stringOrNull(e['description']);
    const qty = numericOrNull(e['qty']);
    const unitCents = numericOrNull(e['unitCents']);
    const discountCents = numericOrNull(e['discountCents']) ?? 0;
    if (description === null || description.trim() === '') continue;
    if (qty === null || !Number.isFinite(qty) || qty <= 0) continue;
    if (unitCents === null || !Number.isInteger(unitCents)) continue;
    if (!Number.isInteger(discountCents) || discountCents < 0) continue;
    // A binding that is not a string is not a binding. Dropped to '' rather
    // than rejecting the line: the money on it is still what the operator
    // billed, and losing the row would be the worse of the two lies.
    const sessionId = typeof e['sessionId'] === 'string' ? e['sessionId'].trim() : '';
    out.push({ description: description.trim(), qty, unitCents, discountCents, sessionId });
  }
  return out;
}

/**
 * A stored line, as the household sees it.
 *
 * The amount is computed the SAME WAY the server totals an invoice
 * (`invoiceMath.ts#lineAmountCents`): round `qty x unitCents` once, half-up, then
 * subtract the line discount. Any other arithmetic here would put a breakdown on
 * the household's screen that does not add up to the total printed under it.
 *
 * `dateIso` IS THE BOUND VISIT'S DAY, READ LIVE FROM THE VISIT (#408), and null
 * on a line typed by hand. A line drawn from a visit is bound to it, so the
 * household's copy can say when the work happened; a line with no visit behind
 * it has no date, and inventing the invoice date for it would assert something
 * nobody recorded. The date is looked up rather than copied onto the invoice at
 * creation, so a visit whose time is later corrected corrects the bill too
 * instead of leaving the two disagreeing.
 */
export function mapStoredLineItem(
  li: StoredLineItem,
  index: number,
  sessionStartIso: string | null = null,
  catalog: ServiceNameCatalog = EMPTY_SERVICE_NAME_CATALOG,
  timeZone: string = FALLBACK_LINE_DAY_ZONE,
): InvoiceLineItemDto {
  return {
    lineId: `stored:${index}`,
    source: 'stored',
    sessionId: li.sessionId,
    // #1297: a description the operator typed is shown as typed. One that is a
    // service CODE (a line drawn from a visit whose type was `visit_60`) is
    // named off the KinCare list instead, and kept as written when the list has
    // no match: the row stays, it is money.
    label: looksLikeServiceCode(li.description)
      ? (serviceDisplayName(li.description, catalog) ?? li.description)
      : li.description,
    dateIso: li.sessionId === '' ? null : lineDayOf(sessionStartIso, timeZone),
    amountCents: Math.round(li.qty * li.unitCents) - li.discountCents,
    qty: li.qty,
    unitCents: li.unitCents,
    discountCents: li.discountCents,
  };
}

/**
 * #1974: the subtotal and invoice discount the household is shown under the
 * invoice's own lines, so lines, subtotal, discount and total add up on screen
 * as they do on the PDF. Both null for an invoice with no stored lines.
 *
 * The subtotal is summed from the lines exactly as `mapStoredLineItem` prices
 * them, never read from the stored `subtotalCents`, which can disagree with the
 * lines (see `lib/invoicePdf.ts`). The discount is the stored integer cents,
 * and anything else on the doc reads as none rather than a guess.
 */
export function invoiceDiscountFigures(
  storedLines: readonly StoredLineItem[],
  rawInvoiceDiscountCents: unknown,
): { subtotalCents: number | null; invoiceDiscountCents: number | null } {
  if (storedLines.length === 0) return { subtotalCents: null, invoiceDiscountCents: null };
  const subtotalCents = storedLines.reduce(
    (sum, li) => sum + Math.round(li.qty * li.unitCents) - li.discountCents,
    0,
  );
  const raw = numericOrNull(rawInvoiceDiscountCents);
  const invoiceDiscountCents = raw !== null && Number.isInteger(raw) && raw > 0 ? raw : 0;
  return { subtotalCents, invoiceDiscountCents };
}

function numericOrNull(v: unknown): number | null {
  if (typeof v === 'number' && !isNaN(v) && isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    return isNaN(n) ? null : n;
  }
  return null;
}

/**
 * An integer count of cents, or 0. Strict about the integer part: `paidCents` is
 * written only by the server's own settlement pass, so a float or a string in
 * that field means something wrote it that should not have, and reading it as
 * money would launder that mistake into the household's screen.
 */
function integerCentsFrom(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
}

/**
 * An integer count of cents, or null when the field is absent or is not one.
 * Null rather than 0, so a caller falls back to the dollars float instead of
 * reading a real balance as nothing owed. Same helper, same name, and the
 * same reasoning as `payInvoice.ts`'s: the two are the payable-amount reads
 * on the two sides of one payment.
 *
 * #902 MOVED THIS READ, it did not retire it. `lib/amountDueRule.ts` performs
 * exactly this check as `statedAmountDueCents`, on the same two fields in the
 * same order, for every reader of the collection at once. This copy is left in
 * place and unused rather than deleted: it is half of a payment path whose other
 * half is `payInvoice.ts`, and payment code is reported here, never removed.
 * Named in #902's PR as orphaned, for whoever retires the pair together.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function integerCentsOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}

function numericFrom(v: unknown): number {
  if (typeof v === 'number' && !isNaN(v) && isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    return isNaN(n) ? 0 : n;
  }
  return 0;
}

function stringOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * Normalises a flag imported from the old system, which may be a boolean or
 * text ("Yes", "true", "1"), to a boolean. Anything else, including absent,
 * is false. Used for `viewed` (#1180).
 */
export function legacyFlagFrom(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const t = v.trim().toLowerCase();
    return t === 'yes' || t === 'true' || t === '1';
  }
  return false;
}

function tsMillis(v: unknown): number | null {
  if (v && typeof (v as { toMillis?: () => number }).toMillis === 'function') {
    return (v as { toMillis(): number }).toMillis();
  }
  if (typeof v === 'number') return v;
  return null;
}

export const getMyInvoices = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('getMyInvoices', getMyInvoicesHandler),
);
/**
 * #1570: the day a stored `date`/`dueDate` names, for sorting. The imported
 * "July 14, 2026" form compared as text put it after every ISO day; read as
 * its day, it sorts where it belongs. Text no reader can date sorts by itself.
 */
function sortDay(raw: string | null): string {
  return invoiceDayOf(raw) ?? raw ?? '';
}
