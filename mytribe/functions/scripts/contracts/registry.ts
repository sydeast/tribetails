/**
 * What gets generated: the invoice surface, both directions (ADR-0001
 * decision 2, step W3-2).
 *
 * THIS LIST IS THE SCOPE, and it is hand-written on purpose. Discovering
 * callables by globbing `src/**` would silently start generating a client type
 * the moment someone exported a `Result`, which is how a half-designed
 * response shape ends up shipped to three apps. Adding a line here is the
 * decision to publish that contract.
 *
 * The 19 callables below are exactly the ones PR #112 gave response schemas
 * and outbound validation. The remaining ~150 callables have no response
 * schema yet, so there is nothing to generate from; they arrive as their
 * schemas do.
 *
 * `getMyInvoices` is the one entry with no request schema. Its handler reads a
 * hand-written `interface GetMyInvoicesRequest`, not zod, so there is no
 * authority to generate a request type from. The generated files say so at
 * that callable rather than leaving a reader to wonder.
 */
import type { z } from 'zod';

import { Args as AddInternalBookingNoteArgs, Result as AddInternalBookingNoteResult } from '../../src/admin/addInternalBookingNote';
import {
  Args as ListVisitInternalNotesArgs,
  Result as ListVisitInternalNotesResult,
} from '../../src/admin/listVisitInternalNotes';
import {
  Args as ArchiveInvoiceArgs,
  Result as ArchiveInvoiceResult,
  WriteOffArgs as WriteOffInvoiceArgs,
  WriteOffResult as WriteOffInvoiceResult,
} from '../../src/admin/archiveInvoice';
import { Args as BatchUpdateBookingsArgs, Result as BatchUpdateBookingsResult } from '../../src/admin/batchUpdateBookings';
import { Args as CreateMultiDateBookingRequestArgs, Result as CreateMultiDateBookingRequestResult } from '../../src/admin/createMultiDateBookingRequest';
import { Args as ManageBookingSeriesArgs, Result as ManageBookingSeriesResult } from '../../src/admin/manageBookingSeries';
import { Args as RescheduleBookingArgs, Result as RescheduleBookingResult } from '../../src/admin/rescheduleBooking';
import { HouseholdNoticeSchema } from '../../src/admin/dispatchVisitNotification';
import { Args as CreateInvoiceArgs, Result as CreateInvoiceResult } from '../../src/admin/createInvoice';
import { Args as CreateQuoteArgs, Result as CreateQuoteResult } from '../../src/admin/createQuote';
// The office's answer to a decline (issue #448): revise the quote and send it
// back out, which clears the household's answer so they can give a new one.
import { Args as ResendQuoteArgs, Result as ResendQuoteResult } from '../../src/admin/resendQuote';
import {
  ConvertQuoteToInvoiceArgs,
  ConvertQuoteToInvoiceResult,
  WithdrawQuoteArgs,
  WithdrawQuoteResult,
} from '../../src/admin/quoteActions';
import { Args as GenerateInvoicePdfArgs, Result as GenerateInvoicePdfResult } from '../../src/admin/generateInvoicePdf';
import { Args as GenerateReceiptArgs, Result as GenerateReceiptResult } from '../../src/admin/generateReceipt';
import { Args as GetInvoiceTotalsArgs, Result as GetInvoiceTotalsResult } from '../../src/admin/getInvoiceTotals';
import { Args as GetInvoiceLedgerArgs, Result as GetInvoiceLedgerResult } from '../../src/admin/getInvoiceLedger';
import { Args as LinkInvoiceSessionsArgs, Result as LinkInvoiceSessionsResult } from '../../src/admin/linkInvoiceSessions';
import { Args as ListPaymentsArgs, Result as ListPaymentsResult } from '../../src/admin/listPayments';
import { Args as ListUninvoicedSessionsArgs, Result as ListUninvoicedSessionsResult } from '../../src/admin/listUninvoicedSessions';
// #408: the write half of the un-invoiced queue. Registered from birth, for the
// same reason linkInvoiceSessions was: the clients that call it are generated
// from this shape rather than transcribing it.
import { Args as SetSessionDoNotInvoiceArgs, Result as SetSessionDoNotInvoiceResult } from '../../src/admin/setSessionDoNotInvoice';
import { Args as MarkInvoicePaidArgs, Result as MarkInvoicePaidResult } from '../../src/admin/markInvoicePaid';
import { Args as PostInvoiceEventArgs, Result as PostInvoiceEventResult } from '../../src/admin/postInvoiceEvent';
import { Args as RecordPaymentArgs, Result as RecordPaymentResult } from '../../src/admin/recordPayment';
import { Args as RepairInvoicePaymentsArgs, Result as RepairInvoicePaymentsResult } from '../../src/admin/repairInvoicePayments';
import { Args as RunAutoApplyArgs, Result as RunAutoApplyResult } from '../../src/admin/runAutoApply';
// Q6 (operator ruling 2026-09-27): the owner gives a household credit, and the
// household's billing people and the owner read its history.
import { Args as ApplyAccountCreditArgs, Result as ApplyAccountCreditResult } from '../../src/admin/applyAccountCredit';
import { Args as GiveAccountCreditArgs, Result as GiveAccountCreditResult } from '../../src/admin/giveAccountCredit';
import {
  Args as ListUnappliedPaymentsArgs,
  Result as ListUnappliedPaymentsResult,
} from '../../src/admin/listUnappliedPayments';
import {
  Args as ResolveUnappliedPaymentArgs,
  Result as ResolveUnappliedPaymentResult,
} from '../../src/admin/resolveUnappliedPayment';
import {
  Args as GetAccountCreditHistoryArgs,
  Result as GetAccountCreditHistoryResult,
} from '../../src/portal/getAccountCreditHistory';
import { Args as ReviewAndSendDraftInvoiceArgs, Result as ReviewAndSendDraftInvoiceResult } from '../../src/admin/reviewAndSendDraftInvoice';
import { Args as SendInvoiceReminderArgs, Result as SendInvoiceReminderResult } from '../../src/admin/sendInvoiceReminder';
import { Args as PreviewInvoiceNoticeArgs, Result as PreviewInvoiceNoticeResult } from '../../src/admin/previewInvoiceNotice';
import { Args as RetryInvoiceCheckoutCloseArgs, Result as RetryInvoiceCheckoutCloseResult } from '../../src/admin/retryInvoiceCheckoutClose';
import { Args as UnarchiveInvoiceArgs, Result as UnarchiveInvoiceResult } from '../../src/admin/unarchiveInvoice';
import { Args as UpdateInvoiceArgs, Result as UpdateInvoiceResult } from '../../src/admin/updateInvoice';
import { Args as GetMyInvoicePdfArgs, Result as GetMyInvoicePdfResult } from '../../src/portal/getMyInvoicePdf';
import {
  InvoiceDtoSchema,
  InvoiceLineItemDtoSchema,
  Result as GetMyInvoicesResult,
} from '../../src/portal/getMyInvoices';
// The household's answer to a quote (issue #385). Two callables, one module:
// they share every guard and differ only in the decision they record.
import {
  AcceptQuoteArgs,
  AcceptQuoteResult,
  DenyQuoteArgs,
  DenyQuoteResult,
} from '../../src/portal/quoteDecision';
import { Args as PayInvoiceArgs, Result as PayInvoiceResult } from '../../src/portal/payInvoice';
import { Args as RedeemCreditArgs, Result as RedeemCreditResult } from '../../src/portal/redeemCredit';
import { Args as AddBookingNoteArgs, Result as AddBookingNoteResult } from '../../src/portal/addBookingNote';
import { Result as GetMyBookingsResult } from '../../src/portal/getMyBookings';
import { Args as GetBookingNotesArgs, Result as GetBookingNotesResult } from '../../src/portal/getBookingNotes';
import { Args as RequestBookingArgs, Result as RequestBookingResult } from '../../src/portal/requestBooking';
import {
  Args as RequestBookingCancellationArgs,
  Result as RequestBookingCancellationResult,
} from '../../src/portal/requestBookingCancellation';
import {
  Args as RequestBookingRescheduleArgs,
  Result as RequestBookingRescheduleResult,
} from '../../src/portal/requestBookingReschedule';
import {
  Args as ResolveBookingRescheduleRequestArgs,
  Result as ResolveBookingRescheduleRequestResult,
  ListArgs as ListRescheduleRequestsArgs,
  ListResult as ListRescheduleRequestsResult,
  RescheduleRequestDto as RescheduleRequestDtoSchema,
} from '../../src/admin/rescheduleRequests';
import {
  Args as ResolveBookingCancellationRequestArgs,
  Result as ResolveBookingCancellationRequestResult,
  ListArgs as ListCancelRequestsArgs,
  ListResult as ListCancelRequestsResult,
  CancelRequestDto as CancelRequestDtoSchema,
} from '../../src/admin/cancelRequests';
import {
  ListArgs as ListPendingBookingRequestsArgs,
  ListResult as ListPendingBookingRequestsResult,
} from '../../src/admin/pendingBookingRequests';
import {
  ListArgs as ListDeclinedBookingRequestsArgs,
  ListResult as ListDeclinedBookingRequestsResult,
} from '../../src/admin/declinedBookingRequests';

/** One callable's request and response authority. */
export interface CallableContract {
  /** The deployed callable name, as the clients call it. */
  name: string;
  /** The exported zod `Args`, or null when the callable has no zod request schema. */
  args: z.ZodType | null;
  /** The exported zod `Result`. Required: a callable with no response schema is out of scope. */
  result: z.ZodType;
}

/**
 * A schema reached from more than one place, named once.
 *
 * Without this, `getMyInvoices`'s three buckets would generate three identical
 * copies of the 20-field invoice DTO named after whichever bucket happened to
 * be walked first. The name is pinned by SCHEMA IDENTITY, not by shape, so two
 * types that merely look alike today stay two types.
 */
export interface SharedContractSchema {
  name: string;
  schema: z.ZodType;
  /** Whether the shared type needs an encoder, a decoder, or (via a callable) both. */
  direction: 'request' | 'response';
}

export interface ContractRegistry {
  shared: SharedContractSchema[];
  callables: CallableContract[];
}

export const INVOICE_CONTRACT_REGISTRY: ContractRegistry = {
  shared: [
    { name: 'InvoiceLineItemDto', schema: InvoiceLineItemDtoSchema, direction: 'response' },
    { name: 'InvoiceDto', schema: InvoiceDtoSchema, direction: 'response' },
  ],
  callables: [
    { name: 'acceptQuote', args: AcceptQuoteArgs, result: AcceptQuoteResult },
    { name: 'archiveInvoice', args: ArchiveInvoiceArgs, result: ArchiveInvoiceResult },
    { name: 'createInvoice', args: CreateInvoiceArgs, result: CreateInvoiceResult },
    { name: 'createQuote', args: CreateQuoteArgs, result: CreateQuoteResult },
    { name: 'denyQuote', args: DenyQuoteArgs, result: DenyQuoteResult },
    { name: 'generateInvoicePdf', args: GenerateInvoicePdfArgs, result: GenerateInvoicePdfResult },
    { name: 'generateReceipt', args: GenerateReceiptArgs, result: GenerateReceiptResult },
    { name: 'getInvoiceLedger', args: GetInvoiceLedgerArgs, result: GetInvoiceLedgerResult },
    { name: 'getInvoiceTotals', args: GetInvoiceTotalsArgs, result: GetInvoiceTotalsResult },
    { name: 'getMyInvoicePdf', args: GetMyInvoicePdfArgs, result: GetMyInvoicePdfResult },
    // No zod request schema; see the module header.
    { name: 'getMyInvoices', args: null, result: GetMyInvoicesResult },
    { name: 'linkInvoiceSessions', args: LinkInvoiceSessionsArgs, result: LinkInvoiceSessionsResult },
    { name: 'listPayments', args: ListPaymentsArgs, result: ListPaymentsResult },
    { name: 'listUninvoicedSessions', args: ListUninvoicedSessionsArgs, result: ListUninvoicedSessionsResult },
    { name: 'setSessionDoNotInvoice', args: SetSessionDoNotInvoiceArgs, result: SetSessionDoNotInvoiceResult },
    { name: 'markInvoicePaid', args: MarkInvoicePaidArgs, result: MarkInvoicePaidResult },
    { name: 'payInvoice', args: PayInvoiceArgs, result: PayInvoiceResult },
    { name: 'postInvoiceEvent', args: PostInvoiceEventArgs, result: PostInvoiceEventResult },
    { name: 'recordPayment', args: RecordPaymentArgs, result: RecordPaymentResult },
    { name: 'redeemCredit', args: RedeemCreditArgs, result: RedeemCreditResult },
    { name: 'repairInvoicePayments', args: RepairInvoicePaymentsArgs, result: RepairInvoicePaymentsResult },
    { name: 'runAutoApply', args: RunAutoApplyArgs, result: RunAutoApplyResult },
    { name: 'giveAccountCredit', args: GiveAccountCreditArgs, result: GiveAccountCreditResult },
    // #1872: the admin applies an entered amount of account credit to one invoice.
    { name: 'applyAccountCredit', args: ApplyAccountCreditArgs, result: ApplyAccountCreditResult },
    { name: 'getAccountCreditHistory', args: GetAccountCreditHistoryArgs, result: GetAccountCreditHistoryResult },
    // #1003: the admin's decision about an unapplied card payment.
    { name: 'listUnappliedPayments', args: ListUnappliedPaymentsArgs, result: ListUnappliedPaymentsResult },
    { name: 'resolveUnappliedPayment', args: ResolveUnappliedPaymentArgs, result: ResolveUnappliedPaymentResult },
    { name: 'resendQuote', args: ResendQuoteArgs, result: ResendQuoteResult },
    // #2088: the office turns a quote into a draft invoice, or withdraws it.
    { name: 'convertQuoteToInvoice', args: ConvertQuoteToInvoiceArgs, result: ConvertQuoteToInvoiceResult },
    { name: 'withdrawQuote', args: WithdrawQuoteArgs, result: WithdrawQuoteResult },
    { name: 'reviewAndSendDraftInvoice', args: ReviewAndSendDraftInvoiceArgs, result: ReviewAndSendDraftInvoiceResult },
    { name: 'previewInvoiceNotice', args: PreviewInvoiceNoticeArgs, result: PreviewInvoiceNoticeResult },
    { name: 'sendInvoiceReminder', args: SendInvoiceReminderArgs, result: SendInvoiceReminderResult },
    { name: 'retryInvoiceCheckoutClose', args: RetryInvoiceCheckoutCloseArgs, result: RetryInvoiceCheckoutCloseResult },
    { name: 'unarchiveInvoice', args: UnarchiveInvoiceArgs, result: UnarchiveInvoiceResult },
    { name: 'writeOffInvoice', args: WriteOffInvoiceArgs, result: WriteOffInvoiceResult },
    { name: 'updateInvoice', args: UpdateInvoiceArgs, result: UpdateInvoiceResult },
  ],
};

/**
 * The booking family (ADR-0003's follow-up, precondition met 2026-08-01: PR
 * #197 gave the status-transition handlers audited return values and PR #195
 * fixed `batchUpdateBookings`'s id resolution, so the handler bodies ADR-0003
 * named as "mid-edit" are settled). Every one of these 9 callables now
 * exports a `Result` and validates outbound through it, exactly as the 19
 * invoice callables do.
 *
 * `getMyBookings` has no zod request schema (`args: null`), same situation
 * and same precedent as `getMyInvoices` above: it reads one optional string
 * off `req.data` with no zod authority to generate a request type from.
 *
 * `requestBooking`'s `Args` is a COLLAPSE, not the union ADR-0003 also named
 * as an option: see the long comment beside `export const Args` in
 * `src/portal/requestBooking.ts` for the decision and why it is safe. The
 * same "readModel refuses `.nullable().optional()` together" constraint
 * shows up in `createMultiDateBookingRequest`'s visit fields too; its
 * `Args` narrows the same way, for the same reason, documented at its own
 * `export const Args`.
 */
export const BOOKING_CONTRACT_REGISTRY: ContractRegistry = {
  shared: [
    // Named once: the queue response and, later, any per-visit lookup of the
    // same row would otherwise generate two identical DTOs under different
    // names on three clients.
    { name: 'RescheduleRequestDto', schema: RescheduleRequestDtoSchema, direction: 'response' },
    // #438's half of the same queue. Named for the same reason as its
    // reschedule twin above: the admin surface renders both request types in
    // one list, so both rows need one name per client, not two.
    { name: 'CancelRequestDto', schema: CancelRequestDtoSchema, direction: 'response' },
    // #1838/#2027: what a household was told about an admin action. One name
    // for the move, the cancel and the note, instead of a DTO per callable.
    { name: 'HouseholdNoticeDto', schema: HouseholdNoticeSchema, direction: 'response' },
  ],
  callables: [
    { name: 'addBookingNote', args: AddBookingNoteArgs, result: AddBookingNoteResult },
    { name: 'getBookingNotes', args: GetBookingNotesArgs, result: GetBookingNotesResult },
    { name: 'addInternalBookingNote', args: AddInternalBookingNoteArgs, result: AddInternalBookingNoteResult },
    { name: 'listVisitInternalNotes', args: ListVisitInternalNotesArgs, result: ListVisitInternalNotesResult },
    { name: 'batchUpdateBookings', args: BatchUpdateBookingsArgs, result: BatchUpdateBookingsResult },
    {
      name: 'createMultiDateBookingRequest',
      args: CreateMultiDateBookingRequestArgs,
      result: CreateMultiDateBookingRequestResult,
    },
    // No zod request schema; see the module header.
    { name: 'getMyBookings', args: null, result: GetMyBookingsResult },
    { name: 'manageBookingSeries', args: ManageBookingSeriesArgs, result: ManageBookingSeriesResult },
    { name: 'requestBooking', args: RequestBookingArgs, result: RequestBookingResult },
    {
      name: 'requestBookingCancellation',
      args: RequestBookingCancellationArgs,
      result: RequestBookingCancellationResult,
    },
    {
      name: 'requestBookingReschedule',
      args: RequestBookingRescheduleArgs,
      result: RequestBookingRescheduleResult,
    },
    { name: 'rescheduleBooking', args: RescheduleBookingArgs, result: RescheduleBookingResult },
    {
      name: 'resolveBookingRescheduleRequest',
      args: ResolveBookingRescheduleRequestArgs,
      result: ResolveBookingRescheduleRequestResult,
    },
    { name: 'listRescheduleRequests', args: ListRescheduleRequestsArgs, result: ListRescheduleRequestsResult },
    {
      name: 'resolveBookingCancellationRequest',
      args: ResolveBookingCancellationRequestArgs,
      result: ResolveBookingCancellationRequestResult,
    },
    { name: 'listCancelRequests', args: ListCancelRequestsArgs, result: ListCancelRequestsResult },
    {
      name: 'listPendingBookingRequests',
      args: ListPendingBookingRequestsArgs,
      result: ListPendingBookingRequestsResult,
    },
    {
      name: 'listDeclinedBookingRequests',
      args: ListDeclinedBookingRequestsArgs,
      result: ListDeclinedBookingRequestsResult,
    },
  ],
};
