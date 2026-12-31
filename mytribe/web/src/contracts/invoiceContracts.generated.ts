// GENERATED FILE. DO NOT EDIT.
//
// The Contracts module (CONTEXT.md), generated from the server zod schemas
// under ADR-0001 decision 2. The schema is the authority for both directions;
// this file is a projection of it and any hand edit is lost on the next run.
//
// Source:      mytribe/functions/src/{admin,portal}/*.ts (zod Args + Result)
// Regenerate:  npm --prefix mytribe/functions run contracts:generate
// Verify:      npm --prefix mytribe/functions run contracts:check
//
// CI runs the verify command and fails on any difference, so a schema change
// and its generated fallout land in one reviewable commit.

// ---------- Types shared by more than one callable ----------

/**
 * `InvoiceLineItemDto`, shared across callables.
 */
export interface InvoiceLineItemDto {
  lineId: string;
  source: 'stored' | 'session';
  sessionId: string;
  label: string;
  dateIso: string | null;
  amountCents: number | null;
  qty: number | null;
  unitCents: number | null;
  discountCents: number | null;
}

/**
 * `InvoiceDtoPayMethod`, shared across callables.
 */
export interface InvoiceDtoPayMethod {
  id: 'stripe' | 'venmo' | 'paypal' | 'cashapp' | 'zelle' | 'cash' | 'check' | 'banktransfer' | 'klarna' | 'affirm' | 'other';
  label: string;
  kind: 'checkout' | 'link' | 'instructions';
  url: string | null;
  instructions: string | null;
}

/**
 * `InvoiceDtoPayment`, shared across callables.
 */
export interface InvoiceDtoPayment {
  paymentId: string;
  methodLabel: string;
  paidDay: string | null;
  amountCents: number;
}

/**
 * `InvoiceDto`, shared across callables.
 */
export interface InvoiceDto {
  id: string;
  invoiceNumber: string | null;
  kinfolkId: string;
  kinfolkName: string | null;
  client: string | null;
  total: number;
  amountDue: number;
  isPaid: boolean;
  status: 'quote' | 'draft' | 'cancelled' | 'credit' | 'redeemed' | 'paid' | 'zero' | 'open' | 'written_off';
  editScope: 'all' | 'metadataOnly' | 'none' | null;
  paidCents: number;
  partiallyPaid: boolean;
  date: string | null;
  dueDate: string | null;
  discount: string | null;
  terms: string | null;
  paymentsHistory: string | null;
  address: string | null;
  viewed: boolean;
  quoteDecision: 'accepted' | 'denied' | null;
  quoteDecidedAtMs: number | null;
  quoteDecidedByUid: string | null;
  quoteDecidedByName: string | null;
  creditAmountCents: number | null;
  creditTarget: 'accountBalance' | null;
  creditRedeemedAtMs: number | null;
  creditRemainingCents: number | null;
  writtenOffCents: number | null;
  lineItems?: InvoiceLineItemDto[];
  subtotalCents: number | null;
  invoiceDiscountCents: number | null;
  payMethods: InvoiceDtoPayMethod[];
  payBlockedReason: string | null;
  payments: InvoiceDtoPayment[];
}

// ---------- acceptQuote ----------

/**
 * Request payload for the `acceptQuote` callable.
 */
export interface AcceptQuoteArgs {
  invoiceId: string;
  kinfolkId?: string;
}

/**
 * Response from the `acceptQuote` callable.
 */
export interface AcceptQuoteResult {
  ok: true;
  invoiceId: string;
  status: 'quote' | 'draft' | 'cancelled' | 'credit' | 'redeemed' | 'paid' | 'zero' | 'open' | 'written_off';
}

// ---------- archiveInvoice ----------

/**
 * Request payload for the `archiveInvoice` callable.
 */
export interface ArchiveInvoiceArgs {
  invoiceId: string;
  force?: boolean;
}

/**
 * Response from the `archiveInvoice` callable.
 */
export interface ArchiveInvoiceResult {
  ok: true;
  invoiceId: string;
  releasedSessionIds: string[];
}

// ---------- createInvoice ----------

/**
 * Nested in the `createInvoice` contract.
 */
export interface CreateInvoiceArgsLineItem {
  description: string;
  qty: number;
  unitCents: number;
  discountCents?: number;
  sessionId?: string;
}

/**
 * Request payload for the `createInvoice` callable.
 */
export interface CreateInvoiceArgs {
  familyId: string;
  /** Optional in the request; the server defaults it to ''. */
  kinfolkName?: string;
  invoiceNumber?: string;
  /** Optional in the request; the server defaults it to ''. */
  client?: string;
  /** Optional in the request; the server defaults it to ''. */
  address?: string;
  /** Optional in the request; the server defaults it to ''. */
  date?: string;
  /** Optional in the request; the server defaults it to ''. */
  terms?: string;
  /** Optional in the request; the server defaults it to ''. */
  dueDate?: string;
  termsCode?: 'due_on_receipt' | 'due_on_first_visit' | 'due_on_last_visit' | 'net_1_after_last_visit' | 'net_2_after_last_visit' | 'net_3_after_last_visit' | 'net_4_after_last_visit' | 'net_5_after_last_visit' | 'net_6_after_last_visit' | 'net_7_after_last_visit' | 'net_14_after_last_visit' | 'net_30_after_last_visit' | 'net_1_before_first_visit' | 'net_2_before_first_visit' | 'net_3_before_first_visit' | 'net_4_before_first_visit' | 'net_5_before_first_visit' | 'net_6_before_first_visit' | 'net_7_before_first_visit' | 'net_14_before_first_visit' | 'net_30_before_first_visit' | 'net_7' | 'net_14' | 'net_30' | 'custom';
  /** Optional in the request; the server defaults it to ''. */
  discount?: string;
  total: number;
  amountDue: number;
  /** Optional in the request; the server defaults it to ''. */
  status?: string;
  /** Optional in the request; the server defaults it to []. */
  sessionIds?: string[];
  lineItems?: CreateInvoiceArgsLineItem[];
  invoiceDiscountCents?: number;
  idempotencyKey?: string;
}

/**
 * Response from the `createInvoice` callable.
 */
export interface CreateInvoiceResult {
  ok: true;
  invoiceId: string;
  appOnly?: boolean;
}

// ---------- createQuote ----------

/**
 * Nested in the `createQuote` contract.
 */
export interface CreateQuoteArgsLineItem {
  description: string;
  qty: number;
  unitCents: number;
  discountCents?: number;
  sessionId?: string;
}

/**
 * Request payload for the `createQuote` callable.
 */
export interface CreateQuoteArgs {
  familyId: string;
  /** Optional in the request; the server defaults it to ''. */
  kinfolkName?: string;
  invoiceNumber?: string;
  /** Optional in the request; the server defaults it to ''. */
  client?: string;
  /** Optional in the request; the server defaults it to ''. */
  address?: string;
  /** Optional in the request; the server defaults it to ''. */
  date?: string;
  /** Optional in the request; the server defaults it to ''. */
  terms?: string;
  /** Optional in the request; the server defaults it to ''. */
  dueDate?: string;
  termsCode?: 'due_on_receipt' | 'due_on_first_visit' | 'due_on_last_visit' | 'net_1_after_last_visit' | 'net_2_after_last_visit' | 'net_3_after_last_visit' | 'net_4_after_last_visit' | 'net_5_after_last_visit' | 'net_6_after_last_visit' | 'net_7_after_last_visit' | 'net_14_after_last_visit' | 'net_30_after_last_visit' | 'net_1_before_first_visit' | 'net_2_before_first_visit' | 'net_3_before_first_visit' | 'net_4_before_first_visit' | 'net_5_before_first_visit' | 'net_6_before_first_visit' | 'net_7_before_first_visit' | 'net_14_before_first_visit' | 'net_30_before_first_visit' | 'net_7' | 'net_14' | 'net_30' | 'custom';
  /** Optional in the request; the server defaults it to ''. */
  discount?: string;
  total: number;
  amountDue: number;
  /** Optional in the request; the server defaults it to ''. */
  status?: string;
  /** Optional in the request; the server defaults it to []. */
  sessionIds?: string[];
  lineItems?: CreateQuoteArgsLineItem[];
  invoiceDiscountCents?: number;
  /** Optional in the request; the server defaults it to false. */
  sendToKinfolk?: boolean;
  idempotencyKey?: string;
}

/**
 * Response from the `createQuote` callable.
 */
export interface CreateQuoteResult {
  ok: true;
  invoiceId: string;
  appOnly?: boolean;
}

// ---------- denyQuote ----------

/**
 * Request payload for the `denyQuote` callable.
 */
export interface DenyQuoteArgs {
  invoiceId: string;
  kinfolkId?: string;
}

/**
 * Response from the `denyQuote` callable.
 */
export interface DenyQuoteResult {
  ok: true;
  invoiceId: string;
  status: 'quote' | 'draft' | 'cancelled' | 'credit' | 'redeemed' | 'paid' | 'zero' | 'open' | 'written_off';
}

// ---------- generateInvoicePdf ----------

/**
 * Request payload for the `generateInvoicePdf` callable.
 */
export interface GenerateInvoicePdfArgs {
  invoiceId: string;
}

/**
 * Response from the `generateInvoicePdf` callable.
 */
export interface GenerateInvoicePdfResult {
  ok: true;
  invoiceId: string;
  pdfUrl: string;
}

// ---------- generateReceipt ----------

/**
 * Request payload for the `generateReceipt` callable.
 */
export interface GenerateReceiptArgs {
  invoiceId: string;
}

/**
 * Response from the `generateReceipt` callable.
 */
export interface GenerateReceiptResult {
  ok: true;
  appOnly?: boolean;
}

// ---------- getInvoiceLedger ----------

/**
 * Request payload for the `getInvoiceLedger` callable.
 */
export interface GetInvoiceLedgerArgs {
  invoiceId: string;
}

/**
 * Nested in the `getInvoiceLedger` contract.
 */
export interface GetInvoiceLedgerResultPayment {
  paymentId: string;
  amountCents: number;
  method: string | null;
  reference: string | null;
  paidAt: string | null;
  recordedBy: string | null;
  sourcePaymentId: string | null;
  methodLabel: string;
}

/**
 * Nested in the `getInvoiceLedger` contract.
 */
export interface GetInvoiceLedgerResultWriteOff {
  writeOffId: string;
  amountCents: number;
  writtenOffAtMs: number | null;
  writtenOffBy: string | null;
}

/**
 * Nested in the `getInvoiceLedger` contract.
 */
export interface GetInvoiceLedgerResultLedgerPayment {
  paymentId: string;
  amountCents: number;
  amountResolved: boolean;
  tipCents: number;
  feeCents: number;
  tipBasis: 'gross' | 'net' | 'unknown';
  reconciles: boolean;
  appliedCents: number;
  unappliedCents: number;
  proceedsCents: number;
  autoApply: boolean;
  appliedInvoiceId: string;
  appliedInvoiceNumber: string;
  method: string;
  methodLabel: string;
  reference: string;
  date: string;
  notes: string;
  recordedBy: string | null;
}

/**
 * Nested in the `getInvoiceLedger` contract.
 */
export interface GetInvoiceLedgerResultSession {
  sessionId: string;
  serviceType: string;
  status: string;
  startTime: string;
  completedAt: string | null;
  durationMinutes: number | null;
  linkedBack: boolean;
}

/**
 * Response from the `getInvoiceLedger` callable.
 */
export interface GetInvoiceLedgerResult {
  invoiceId: string;
  payments: GetInvoiceLedgerResultPayment[];
  paidCents: number;
  broughtOverPaidCents: number;
  totalCents: number;
  amountDueCents: number;
  writeOffs: GetInvoiceLedgerResultWriteOff[];
  writtenOffCents: number;
  ledgerPayments: GetInvoiceLedgerResultLedgerPayment[];
  unlinkedKinfolkPayments: GetInvoiceLedgerResultLedgerPayment[];
  unresolvedAmountCount: number;
  sessions: GetInvoiceLedgerResultSession[];
  missingSessionIds: string[];
  orphanSessionIds: string[];
  truncated: boolean;
}

// ---------- getInvoiceTotals ----------

/**
 * Request payload for the `getInvoiceTotals` callable.
 */
export interface GetInvoiceTotalsArgs {
  startDay: string | null;
  today: string;
  kinfolkId?: string;
  /** Optional in the request; the server defaults it to 'exclude'. */
  archived?: 'exclude' | 'include' | 'only';
}

/**
 * Nested in the `getInvoiceTotals` contract.
 */
export interface GetInvoiceTotalsResultWorstOverdue {
  household: string;
  daysPastDue: number | null;
}

/**
 * Response from the `getInvoiceTotals` callable.
 */
export interface GetInvoiceTotalsResult {
  ok: true;
  invoiceCount: number;
  outstandingCents: number;
  outstandingCount: number;
  billedCents: number;
  unbilledCount: number;
  overdueCount: number;
  worstOverdue: GetInvoiceTotalsResultWorstOverdue | null;
  unreadableDueCount: number;
  undatedCount: number;
  archiveExcludedCount: number;
}

// ---------- getMyInvoicePdf ----------

/**
 * Request payload for the `getMyInvoicePdf` callable.
 */
export interface GetMyInvoicePdfArgs {
  invoiceId: string;
  kinfolkId?: string;
}

/**
 * Response from the `getMyInvoicePdf` callable.
 */
export interface GetMyInvoicePdfResult {
  ok: true;
  invoiceId: string;
  pdfUrl: string;
}

// ---------- getMyInvoices ----------

// No request type: `getMyInvoices` has no zod request schema on the server,
// so there is no authority to generate one from.

/**
 * Response from the `getMyInvoices` callable.
 */
export interface GetMyInvoicesResult {
  open: InvoiceDto[];
  paid: InvoiceDto[];
  credits: InvoiceDto[];
  accountBalanceCents: number;
}

// ---------- linkInvoiceSessions ----------

/**
 * Request payload for the `linkInvoiceSessions` callable.
 */
export interface LinkInvoiceSessionsArgs {
  invoiceId: string;
  sessionIds: string[];
}

/**
 * Response from the `linkInvoiceSessions` callable.
 */
export interface LinkInvoiceSessionsResult {
  ok: true;
  invoiceId: string;
  sessionIds: string[];
  added: string[];
  removed: string[];
  linkedWithoutLine: string[];
  status: 'quote' | 'draft' | 'cancelled' | 'credit' | 'redeemed' | 'paid' | 'zero' | 'open' | 'written_off';
  editScope: 'all' | 'metadataOnly' | 'none';
}

// ---------- listPayments ----------

/**
 * Request payload for the `listPayments` callable.
 */
export interface ListPaymentsArgs {
  limit?: number;
  startAfterId?: string;
}

/**
 * Nested in the `listPayments` contract.
 */
export interface ListPaymentsResultPayment {
  paymentId: string;
  kinfolkId: string;
  kinfolkName: string;
  amountCents: number;
  amountResolved: boolean;
  tipCents: number;
  feeCents: number;
  tipBasis: 'gross' | 'net' | 'unknown';
  reconciles: boolean;
  appliedCents: number;
  unappliedCents: number;
  proceedsCents: number;
  autoApply: boolean;
  invoiceId: string;
  invoiceNumber: string;
  appliedInvoiceId: string;
  appliedInvoiceNumber: string;
  method: string;
  methodLabel: string;
  reference: string;
  date: string;
  notes: string;
  recordedBy: string | null;
}

/**
 * Response from the `listPayments` callable.
 */
export interface ListPaymentsResult {
  payments: ListPaymentsResultPayment[];
  truncated: boolean;
  nextCursor: string | null;
  unresolvedAmountCount: number;
}

// ---------- listUninvoicedSessions ----------

/**
 * Request payload for the `listUninvoicedSessions` callable.
 * The server also enforces a cross-field rule this type cannot express (zod .refine);
 * a payload that satisfies the type can still be refused.
 */
export interface ListUninvoicedSessionsArgs {
  kinfolkId?: string;
  from?: string;
  to?: string;
}

/**
 * Nested in the `listUninvoicedSessions` contract.
 */
export interface ListUninvoicedSessionsResultSession {
  sessionId: string;
  kinfolkId: string;
  serviceType: string;
  durationMinutes: number;
  startTime: string;
  unitCents: number | null;
  pricedAs: string | null;
}

/**
 * Nested in the `listUninvoicedSessions` contract.
 */
export interface ListUninvoicedSessionsResultUnpriceable {
  sessionId: string;
  serviceType: string;
}

/**
 * Nested in the `listUninvoicedSessions` contract.
 */
export interface ListUninvoicedSessionsResultUnplaceable {
  sessionId: string;
  kinfolkId: string;
  serviceType: string;
  completedAt: string;
}

/**
 * Nested in the `listUninvoicedSessions` contract.
 */
export interface ListUninvoicedSessionsResultExcluded {
  sessionId: string;
  kinfolkId: string;
  serviceType: string;
  startTime: string;
  reason: string;
}

/**
 * Response from the `listUninvoicedSessions` callable.
 */
export interface ListUninvoicedSessionsResult {
  sessions: ListUninvoicedSessionsResultSession[];
  unpriceable: ListUninvoicedSessionsResultUnpriceable[];
  unplaceable: ListUninvoicedSessionsResultUnplaceable[];
  excluded: ListUninvoicedSessionsResultExcluded[];
  rateCardLoaded: boolean;
  scanned: number;
  truncated: boolean;
}

// ---------- setSessionDoNotInvoice ----------

/**
 * Request payload for the `setSessionDoNotInvoice` callable.
 */
export interface SetSessionDoNotInvoiceArgs {
  sessionIds: string[];
  doNotInvoice: boolean;
  /** Optional in the request; the server defaults it to ''. */
  reason?: string;
}

/**
 * Response from the `setSessionDoNotInvoice` callable.
 */
export interface SetSessionDoNotInvoiceResult {
  ok: true;
  doNotInvoice: boolean;
  changed: string[];
  unchanged: string[];
}

// ---------- markInvoicePaid ----------

/**
 * Request payload for the `markInvoicePaid` callable.
 */
export interface MarkInvoicePaidArgs {
  invoiceId: string;
  amount?: number;
  method?: string;
  reference?: string;
  paidAt?: string;
  idempotencyKey?: string;
}

/**
 * Response from the `markInvoicePaid` callable.
 */
export interface MarkInvoicePaidResult {
  ok: true;
  invoiceId: string;
  paymentId: string;
  state: 'unpaid' | 'partial' | 'settled' | 'overpaid';
  totalCents: number;
  paidCents: number;
  amountDueCents: number;
  overpaidCents: number;
}

// ---------- payInvoice ----------

/**
 * Request payload for the `payInvoice` callable.
 */
export interface PayInvoiceArgs {
  invoiceId: string;
  kinfolkId?: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey?: string;
}

/**
 * Response from the `payInvoice` callable.
 */
export interface PayInvoiceResult {
  checkoutUrl: string;
  sessionId: string;
  amountCents: number;
  currency: string;
}

// ---------- postInvoiceEvent ----------

/**
 * Nested in the `postInvoiceEvent` contract.
 */
export interface PostInvoiceEventArgsPayload {
  status: 'sent';
}

/**
 * Request payload for the `postInvoiceEvent` callable.
 */
export interface PostInvoiceEventArgs {
  familyId: string;
  invoiceId: string;
  payload: PostInvoiceEventArgsPayload;
}

/**
 * Response from the `postInvoiceEvent` callable.
 */
export interface PostInvoiceEventResult {
  ok: true;
  appOnly?: boolean;
}

// ---------- recordPayment ----------

/**
 * Nested in the `recordPayment` contract.
 */
export interface RecordPaymentArgsApply {
  invoiceId: string;
  /** Optional in the request; the server defaults it to ''. */
  invoiceNumber?: string;
  amount: number;
  settleBalance?: boolean;
}

/**
 * Request payload for the `recordPayment` callable.
 */
export interface RecordPaymentArgs {
  /** Optional in the request; the server defaults it to ''. */
  kinfolkId?: string;
  /** Optional in the request; the server defaults it to ''. */
  kinfolkName?: string;
  /** Optional in the request; the server defaults it to ''. */
  client?: string;
  /** Optional in the request; the server defaults it to ''. */
  address?: string;
  /** Optional in the request; the server defaults it to ''. */
  date?: string;
  /** Optional in the request; the server defaults it to ''. */
  paymentMethod?: string;
  /** Optional in the request; the server defaults it to ''. */
  referenceNumber?: string;
  /** Optional in the request; the server defaults it to ''. */
  email?: string;
  amount: number;
  /** Optional in the request; the server defaults it to 0. */
  tip?: number;
  /** Optional in the request; the server defaults it to 0. */
  fee?: number;
  /** Optional in the request; the server defaults it to ''. */
  notes?: string;
  /** Optional in the request; the server defaults it to ''. */
  invoiceId?: string;
  /** Optional in the request; the server defaults it to ''. */
  invoiceNumber?: string;
  apply?: RecordPaymentArgsApply;
  /** Optional in the request; the server defaults it to false. */
  autoApply?: boolean;
  creditToAccountCents?: number;
  /** Optional in the request; the server defaults it to false. */
  sendConfirmationEmail?: boolean;
  idempotencyKey?: string;
  settledByInvoicePaymentId?: string;
}

/**
 * Nested in the `recordPayment` contract.
 */
export interface RecordPaymentResultApplication {
  invoiceId: string;
  invoiceNumber: string;
  paymentId: string;
  appliedCents: number;
  state: 'unpaid' | 'partial' | 'settled' | 'overpaid';
  totalCents: number;
  paidCents: number;
  amountDueCents: number;
  overpaidCents: number;
}

/**
 * Response from the `recordPayment` callable.
 */
export interface RecordPaymentResult {
  ok: true;
  paymentId: string;
  kinfolkId: string;
  amountCents: number;
  tipCents: number;
  feeCents: number;
  tipBasis: 'gross' | 'net' | 'unknown';
  appliedCents: number;
  unappliedCents: number;
  proceedsCents: number;
  tipNetCents: number;
  autoApply: boolean;
  application: RecordPaymentResultApplication | null;
  creditedToAccountCents: number;
  confirmationEmailSent: boolean;
  confirmationAppOnly?: boolean;
  householdNoPortalAccount: boolean;
  officeNoticePending: boolean;
  replayed?: boolean;
}

// ---------- redeemCredit ----------

/**
 * Request payload for the `redeemCredit` callable.
 */
export interface RedeemCreditArgs {
  invoiceId: string;
  kinfolkId?: string;
  /** Optional in the request; the server defaults it to 'accountBalance'. */
  target?: 'accountBalance';
}

/**
 * Response from the `redeemCredit` callable.
 */
export interface RedeemCreditResult {
  ok: true;
  redeemedAmountCents: number;
  target: 'accountBalance';
  newAccountBalanceCents: number | null;
}

// ---------- repairInvoicePayments ----------

/**
 * Request payload for the `repairInvoicePayments` callable.
 */
export interface RepairInvoicePaymentsArgs {
  /** Optional in the request; the server defaults it to 'detect'. */
  mode?: 'detect' | 'repair';
  /** Optional in the request; the server defaults it to 200. */
  limit?: number;
  startAfterId?: string;
}

/**
 * Nested in the `repairInvoicePayments` contract.
 */
export interface RepairInvoicePaymentsResultFinding {
  invoiceId: string;
  invoiceNumber: string | null;
  kinfolkId: string | null;
  totalCents: number;
  paidCents: number;
  claimedAmountDueCents: number;
  correctAmountDueCents: number;
  understatedCents: number;
  status: string;
}

/**
 * Response from the `repairInvoicePayments` callable.
 */
export interface RepairInvoicePaymentsResult {
  ok: true;
  mode: 'detect' | 'repair';
  scanned: number;
  findings: RepairInvoicePaymentsResultFinding[];
  repaired: number;
  skipped: Record<'no_payments' | 'payments_cover_total' | 'no_total' | 'balance_already_correct' | 'would_lower_balance' | 'written_off', number>;
  nextCursor: string | null;
}

// ---------- runAutoApply ----------

/**
 * Request payload for the `runAutoApply` callable.
 */
export interface RunAutoApplyArgs {
  invoiceId: string;
}

/**
 * Response from the `runAutoApply` callable.
 */
export interface RunAutoApplyResult {
  ok: true;
  invoiceId: string;
  skipped: '' | 'invoice_missing' | 'invoice_not_collectable' | 'no_household' | 'no_credit';
  appliedCents: number;
  amountDueCents: number;
  accountBalanceCents: number;
}

// ---------- giveAccountCredit ----------

/**
 * Request payload for the `giveAccountCredit` callable.
 */
export interface GiveAccountCreditArgs {
  kinfolkId: string;
  amountCents: number;
  reason: string;
  idempotencyKey: string;
}

/**
 * Response from the `giveAccountCredit` callable.
 */
export interface GiveAccountCreditResult {
  ok: true;
  creditId: string;
  amountCents: number;
  newAccountBalanceCents: number;
  replayed: boolean;
}

// ---------- applyAccountCredit ----------

/**
 * Request payload for the `applyAccountCredit` callable.
 */
export interface ApplyAccountCreditArgs {
  invoiceId: string;
  amountCents: number;
  idempotencyKey: string;
}

/**
 * Response from the `applyAccountCredit` callable.
 */
export interface ApplyAccountCreditResult {
  ok: true;
  invoiceId: string;
  paymentId: string;
  appliedCents: number;
  amountDueCents: number;
  accountBalanceCents: number;
  replayed: boolean;
}

// ---------- getAccountCreditHistory ----------

/**
 * Request payload for the `getAccountCreditHistory` callable.
 */
export interface GetAccountCreditHistoryArgs {
  kinfolkId?: string;
}

/**
 * Nested in the `getAccountCreditHistory` contract.
 */
export interface GetAccountCreditHistoryResultCreditApplication {
  appliedAtMs: number;
  amountCents: number;
  invoiceId: string;
  invoiceNumber: string | null;
}

/**
 * Nested in the `getAccountCreditHistory` contract.
 */
export interface GetAccountCreditHistoryResultCredit {
  creditId: string;
  amountCents: number;
  reason: string;
  givenAtMs: number;
  remainingCents: number;
  fullyAppliedAtMs: number | null;
  applications: GetAccountCreditHistoryResultCreditApplication[];
}

/**
 * Nested in the `getAccountCreditHistory` contract.
 */
export interface GetAccountCreditHistoryResultUse {
  useId: string;
  usedAtMs: number;
  amountCents: number;
  invoiceId: string;
  invoiceNumber: string | null;
}

/**
 * Nested in the `getAccountCreditHistory` contract.
 */
export interface GetAccountCreditHistoryResultEarlierCredit {
  amountCents: number;
  remainingCents: number;
}

/**
 * Response from the `getAccountCreditHistory` callable.
 */
export interface GetAccountCreditHistoryResult {
  ok: true;
  kinfolkId: string;
  accountBalanceCents: number;
  credits: GetAccountCreditHistoryResultCredit[];
  uses: GetAccountCreditHistoryResultUse[];
  earlierCredit: GetAccountCreditHistoryResultEarlierCredit | null;
}

// ---------- listUnappliedPayments ----------

/**
 * Request payload for the `listUnappliedPayments` callable.
 */
export interface ListUnappliedPaymentsArgs {
  kinfolkId: string;
}

/**
 * Nested in the `listUnappliedPayments` contract.
 */
export interface ListUnappliedPaymentsResultPayment {
  paymentId: string;
  kinfolkId: string;
  invoiceId: string;
  invoiceNumber: string;
  amountCents: number;
  amountResolved: boolean;
  feeCents: number;
  reason: string;
  receivedAtMs: number;
  referenceNumber: string;
}

/**
 * Nested in the `listUnappliedPayments` contract.
 */
export interface ListUnappliedPaymentsResultOpenInvoice {
  invoiceId: string;
  invoiceNumber: string;
  amountDueCents: number;
}

/**
 * Response from the `listUnappliedPayments` callable.
 */
export interface ListUnappliedPaymentsResult {
  ok: true;
  kinfolkId: string;
  payments: ListUnappliedPaymentsResultPayment[];
  openInvoices: ListUnappliedPaymentsResultOpenInvoice[];
}

// ---------- resolveUnappliedPayment ----------

/**
 * Request payload for the `resolveUnappliedPayment` callable.
 */
export interface ResolveUnappliedPaymentArgs {
  paymentId: string;
  creditCents: number;
  creditReason: string;
  applyInvoiceId: string;
  applyCents: number;
  idempotencyKey: string;
}

/**
 * Response from the `resolveUnappliedPayment` callable.
 */
export interface ResolveUnappliedPaymentResult {
  ok: true;
  paymentId: string;
  kinfolkId: string;
  paymentCents: number;
  creditedCents: number;
  creditId: string;
  appliedCents: number;
  appliedInvoiceId: string;
  appliedInvoiceNumber: string;
  appliedInvoiceState: string;
  appliedInvoiceAmountDueCents: number;
  keptCents: number;
  newAccountBalanceCents: number;
  replayed: boolean;
}

// ---------- resendQuote ----------

/**
 * Request payload for the `resendQuote` callable.
 */
export interface ResendQuoteArgs {
  invoiceId: string;
}

/**
 * Response from the `resendQuote` callable.
 */
export interface ResendQuoteResult {
  ok: true;
  invoiceId: string;
  status: 'quote' | 'draft' | 'cancelled' | 'credit' | 'redeemed' | 'paid' | 'zero' | 'open' | 'written_off';
  appOnly?: boolean;
}

// ---------- convertQuoteToInvoice ----------

/**
 * Request payload for the `convertQuoteToInvoice` callable.
 */
export interface ConvertQuoteToInvoiceArgs {
  invoiceId: string;
}

/**
 * Response from the `convertQuoteToInvoice` callable.
 */
export interface ConvertQuoteToInvoiceResult {
  ok: true;
  invoiceId: string;
  status: 'quote' | 'draft' | 'cancelled' | 'credit' | 'redeemed' | 'paid' | 'zero' | 'open' | 'written_off';
}

// ---------- withdrawQuote ----------

/**
 * Request payload for the `withdrawQuote` callable.
 */
export interface WithdrawQuoteArgs {
  invoiceId: string;
}

/**
 * Response from the `withdrawQuote` callable.
 */
export interface WithdrawQuoteResult {
  ok: true;
  invoiceId: string;
  status: 'quote' | 'draft' | 'cancelled' | 'credit' | 'redeemed' | 'paid' | 'zero' | 'open' | 'written_off';
  releasedSessionIds: string[];
}

// ---------- reviewAndSendDraftInvoice ----------

/**
 * Request payload for the `reviewAndSendDraftInvoice` callable.
 */
export interface ReviewAndSendDraftInvoiceArgs {
  invoiceId: string;
}

/**
 * Response from the `reviewAndSendDraftInvoice` callable.
 */
export interface ReviewAndSendDraftInvoiceResult {
  ok: true;
  invoiceId: string;
  appOnly?: boolean;
}

// ---------- previewInvoiceNotice ----------

/**
 * Request payload for the `previewInvoiceNotice` callable.
 */
export interface PreviewInvoiceNoticeArgs {
  invoiceId: string;
  action: 'reminder' | 'reviewSend' | 'receipt';
}

/**
 * Nested in the `previewInvoiceNotice` contract.
 */
export interface PreviewInvoiceNoticeResultEmail {
  on: boolean;
  address: string;
}

/**
 * Nested in the `previewInvoiceNotice` contract.
 */
export interface PreviewInvoiceNoticeResultSms {
  on: boolean;
  address: string;
}

/**
 * Nested in the `previewInvoiceNotice` contract.
 */
export interface PreviewInvoiceNoticeResultPush {
  on: boolean;
}

/**
 * Response from the `previewInvoiceNotice` callable.
 */
export interface PreviewInvoiceNoticeResult {
  ok: true;
  key: string;
  hasRecipient: boolean;
  recipientName: string;
  email: PreviewInvoiceNoticeResultEmail;
  sms: PreviewInvoiceNoticeResultSms;
  push: PreviewInvoiceNoticeResultPush;
  disabled: 'operator' | 'marketing' | null;
  householdGateLive: boolean;
}

// ---------- sendInvoiceReminder ----------

/**
 * Request payload for the `sendInvoiceReminder` callable.
 */
export interface SendInvoiceReminderArgs {
  invoiceId: string;
}

/**
 * Response from the `sendInvoiceReminder` callable.
 */
export interface SendInvoiceReminderResult {
  ok: true;
  invoiceId: string;
  sent: boolean;
  reason: 'sent' | 'recent' | 'in-progress' | 'suppressed';
  lastReminderAtMs: number | null;
  nextReminderAllowedAtMs: number | null;
  appOnly?: boolean;
}

// ---------- retryInvoiceCheckoutClose ----------

/**
 * Request payload for the `retryInvoiceCheckoutClose` callable.
 */
export interface RetryInvoiceCheckoutCloseArgs {
  invoiceId: string;
}

/**
 * Response from the `retryInvoiceCheckoutClose` callable.
 */
export interface RetryInvoiceCheckoutCloseResult {
  ok: true;
  invoiceId: string;
  closedCount: number;
  failedCount: number;
}

// ---------- unarchiveInvoice ----------

/**
 * Request payload for the `unarchiveInvoice` callable.
 */
export interface UnarchiveInvoiceArgs {
  invoiceId: string;
}

/**
 * Nested in the `unarchiveInvoice` contract.
 */
export interface UnarchiveInvoiceResultNotReclaimed {
  sessionId: string;
  reason: 'on_other_invoice' | 'cancelled' | 'not_found';
  invoiceNumber: string;
}

/**
 * Response from the `unarchiveInvoice` callable.
 */
export interface UnarchiveInvoiceResult {
  ok: true;
  invoiceId: string;
  reclaimedSessionIds: string[];
  notReclaimed: UnarchiveInvoiceResultNotReclaimed[];
  notice: string;
}

// ---------- writeOffInvoice ----------

/**
 * Request payload for the `writeOffInvoice` callable.
 */
export interface WriteOffInvoiceArgs {
  invoiceId: string;
  amountCents: number;
}

/**
 * Response from the `writeOffInvoice` callable.
 */
export interface WriteOffInvoiceResult {
  ok: true;
  invoiceId: string;
  writeOffId: string;
  writtenOffCents: number;
}

// ---------- updateInvoice ----------

/**
 * Nested in the `updateInvoice` contract.
 */
export interface UpdateInvoiceArgsPatchLineItem {
  description: string;
  qty: number;
  unitCents: number;
  discountCents?: number;
  sessionId?: string;
}

/**
 * Nested in the `updateInvoice` contract.
 * The server also enforces a cross-field rule this type cannot express (zod .refine);
 * a payload that satisfies the type can still be refused.
 */
export interface UpdateInvoiceArgsPatch {
  invoiceNumber?: string;
  date?: string;
  dueDate?: string;
  terms?: string;
  termsCode?: 'due_on_receipt' | 'due_on_first_visit' | 'due_on_last_visit' | 'net_1_after_last_visit' | 'net_2_after_last_visit' | 'net_3_after_last_visit' | 'net_4_after_last_visit' | 'net_5_after_last_visit' | 'net_6_after_last_visit' | 'net_7_after_last_visit' | 'net_14_after_last_visit' | 'net_30_after_last_visit' | 'net_1_before_first_visit' | 'net_2_before_first_visit' | 'net_3_before_first_visit' | 'net_4_before_first_visit' | 'net_5_before_first_visit' | 'net_6_before_first_visit' | 'net_7_before_first_visit' | 'net_14_before_first_visit' | 'net_30_before_first_visit' | 'net_7' | 'net_14' | 'net_30' | 'custom';
  kinfolkName?: string;
  client?: string;
  address?: string;
  discount?: string;
  lineItems?: UpdateInvoiceArgsPatchLineItem[];
  invoiceDiscountCents?: number;
}

/**
 * Request payload for the `updateInvoice` callable.
 */
export interface UpdateInvoiceArgs {
  invoiceId: string;
  patch: UpdateInvoiceArgsPatch;
}

/**
 * Nested in the `updateInvoice` contract.
 */
export interface UpdateInvoiceResultTotals {
  subtotalCents: number;
  totalCents: number;
  paidCents: number;
  amountDueCents: number;
}

/**
 * Response from the `updateInvoice` callable.
 */
export interface UpdateInvoiceResult {
  ok: true;
  invoiceId: string;
  totals: UpdateInvoiceResultTotals;
}
