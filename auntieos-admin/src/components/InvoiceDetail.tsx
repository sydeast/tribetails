import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useRecordTitle } from '../lib/pageTitle';
import {
  invoiceCheckoutClosure,
  invoiceDispute,
  invoiceDisputeDeadline,
  invoiceDisputeReasonGloss,
  invoiceDisputeTimeLeft,
  invoiceLineItems,
  invoiceQuoteDecision,
  invoiceStamp,
  isArchivedInvoice,
  isQuoteDraft,
  quoteIsChangeable,
  type InvoiceDispute,
  type InvoiceEntry,
  type InvoiceState,
} from '../api/invoices';
import {
  formatUsd,
  invoiceActionsOffered,
  invoiceAppliedCents,
  invoicePartialPayment,
  invoiceStateInfo,
  isInvoiceOverdue,
  PAST_DUE_STATE_INFO,
  partPaidLine,
  pastDueLine,
  isUnreadableDueDate,
  localDateIso,
  unstampedStateInfo,
  type InvoiceAction,
} from '../lib/invoiceFormat';
import {
  INVOICE_TOTAL_MISMATCH_TITLE,
  checkInvoiceTotal,
  formatCentsUsd,
  invoiceTotalMismatchText,
} from '../lib/invoiceReconcile';
import { APP_ONLY_NOTE, lastReminderLabel, reminderOutcomeMessage } from '../lib/invoiceReminder';
import {
  sendInvoiceReminder,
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
  refusalCodeOf,
  refusalOwedCentsOf,
  retryInvoiceCheckoutClose,
  previewInvoiceNotice,
  convertQuoteToInvoice,
  withdrawQuote,
} from '../api/invoicesWrite';
import type {
  GetInvoiceLedgerResult,
  PreviewInvoiceNoticeResult,
  UpdateInvoiceArgsPatch,
} from '../contracts/invoiceContracts.generated';
import { InvoiceLedgerPanels } from './InvoiceLedger';
import { InvoiceApplyCredit } from './InvoiceApplyCredit';
import { InvoiceLinkVisitsEditor, linkVisitsSavedText } from './InvoiceLinkVisitsEditor';
import {
  InvoiceLineItemsTable,
  InvoiceLineItemsEditor,
  draftsFromStoredLines,
  parseDraftLines,
  type DraftLine,
} from './InvoiceLineItems';
import { centsToInputDollars, normalizeMoneyText } from '../lib/invoiceMoneyInput';
import { Dialog } from './Dialog';
import { PrimaryButton, GhostButton } from './Buttons';
import { HeldButton } from './HeldButton';
import { Banner } from './Banner';
import {
  invoiceTermsDefs,
  invoiceTermsWords,
  parseInvoiceTermsCode,
  type InvoiceTermsCode,
} from '../lib/invoiceTerms';
import { InvoiceBillingFacts } from './InvoiceBillingFacts';
import { dueDateOrderProblem } from '../lib/invoiceDueOrder';
import { noticePreviewSentence } from '../lib/invoiceNoticePreview';
import { failedToLead, plainFailureText } from '../lib/callableErrorText';
import { phaseOfError } from '../lib/offlineWrite';
import { readInvoiceSendMarks } from '../api/invoiceSendCheck';
import { sendMarksOf, sendOutcomeAfterSilence, type SendCheckAction } from '../lib/invoiceSendCheck';
import { CallableTimeoutError, LONG_CALLABLE_TIMEOUT_MS } from '../lib/fns';
import { mintPaymentIdempotencyKey } from '../lib/moneyIdempotency';
import {
  PAYMENT_EARLIER_ON_RECORD,
  PAYMENT_LANDED_NO_ANSWER,
  PaymentSubmissionKey,
  answerIsThisEntry,
  browserHeldKeyStore,
  paymentFigures,
  paymentLandedCheck,
  paymentKeyInUse,
  paymentMayHaveLanded,
} from '../lib/paymentSubmissionKey';
import {
  BIG_TIP_UNCONFIRMED,
  bigTipConfirmLabel,
  creditOnTopNote,
  feeClause,
  feeOverPaymentError,
  tipNeedsConfirming,
} from '../lib/recordPaymentChecks';
import './InvoiceDetail.css';

/**
 * What this panel says when a money action fails (#807).
 *
 * THE SENTENCE THAT MATTERS IS WHICH OF THREE THINGS HAPPENED, and until now
 * all three read the same: "Could not save: internal". The SDK reports
 * `functions/internal` for every transport failure, so that one string covered
 * "never left the device", "we cannot tell", and a genuine server refusal —
 * and on this panel those call for different actions:
 *
 *   blocked  nothing was sent. Re-enter it when there is a signal. Safe.
 *   unknown  it was away when the signal went. SINCE #825 THIS IS SAFE TO
 *            RE-SUBMIT, and the sentence below says so rather than sending the
 *            operator off to check by hand. The money callable in this
 *            panel's flow carries a caller-minted `idempotencyKey` (the id of
 *            the row it will write), and the panel holds it for as long as the
 *            form is unchanged, so pressing again lands on the row the first
 *            press may already have written.
 *
 *            What that fixed: `recordPayment` wrote an auto-id row into the
 *            root `payments` collection with no dedupe of any kind and, with
 *            `autoApply`, also incremented `families/{id}.accountBalanceCents`
 *            — so a second one was a double-counted payment AND spendable
 *            credit made from nothing. `markInvoicePaid` refused a replay only
 *            when the first call SETTLED the invoice; on an explicit partial
 *            it wrote a second subcollection row and dropped the balance twice.
 *
 *            EDITING THE FORM MINTS NEW KEYS for the other money actions,
 *            because an edited entry is a different one. So the safe advice
 *            there still depends on leaving the form alone, and the sentence
 *            says that. #2297: Record payment holds its key until an answer
 *            whatever is edited, and its sentence leaves that part out.
 *   failed   the server answered. Its own sentence is the useful one.
 *
 * The offline classes carry their whole sentence, so the callable-name prefix
 * is dropped for them: "Could not save: This device is offline…" reads
 * as a bug in the app rather than a fact about the phone.
 */
export function invoiceActionError(caught: unknown, callableName: string): string {
  const phase = phaseOfError(caught);
  const message = caught instanceof Error && caught.message ? caught.message : 'Action failed';
  if (phase === 'blocked') return message;
  if (phase === 'unknown') {
    // #2297: Record payment holds its key until an answer whatever is edited,
    // so for it a changed figure is not a different payment. The panel says
    // which payment is on record when the answer comes.
    if (callableName === 'recordPayment') {
      return `${message} Press the same button again: this payment carries a key that makes a second attempt land on the same record, so it is not recorded twice.`;
    }
    return `${message} Press the same button again WITHOUT changing anything: this payment carries a key that makes a second attempt land on the same record. Changing a figure first would make it a different payment.`;
  }
  return `${failedToLead(callableName)}: ${message}`;
}

/**
 * THE CHARGEBACK PANEL: the only thing on this screen that can contradict the
 * PAID chip six lines above it.
 *
 * A dispute deliberately does not un-pay the invoice — flipping it back to
 * outstanding would restart the reminder cron against a household over their own
 * bank's action, and writing a reversing payment row would invent a repayment
 * nobody made (functions/src/billing/stripeDispute.ts). The cost of that correct
 * decision is that a clawed-back invoice looks settled everywhere. This panel is
 * where that debt is paid back to the operator.
 *
 * TONE IS DECIDED BY ONE FLAG AND ONE ONLY, `dispute.open`. Nothing clears
 * `disputeStatus`, so an invoice disputed once carries it forever; keying the
 * alarm off "there is a status" would light up every invoice that was ever
 * contested and won, permanently. A won dispute is history and reads as history.
 *
 * NO FIGURE APPEARS HERE THAT STRIPE DID NOT SEND. The disputed amount is
 * printed when the event carried one and named in words when it did not, never
 * as $0.00. The actual debit — disputed amount plus Stripe's dispute fee — is
 * described but never computed, because the fee is not on the object and a
 * subtraction we cannot source is a lie with a dollar sign on it.
 *
 * There is no dismiss, no clear, no "resolve" button, by design.
 */
/**
 * The deadline as a date the operator can read, in THEIR timezone.
 *
 * No `timeZone` option, deliberately. The webhook stores epoch milliseconds and
 * formats nothing, "because a date rendered in the backend is a date rendered in
 * the SERVER'S locale and timezone, and the operator reading it is not there"
 * (stripeDispute.ts). `timeZoneName` is spelled out because a deadline whose
 * zone is ambiguous is a deadline with a several-hour error bar on it.
 *
 * Explicit component options rather than `dateStyle`/`timeStyle`: `timeZoneName`
 * cannot legally be combined with those, and the zone is not optional here.
 */
function formatDisputeDeadline(ms: number): string {
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(ms));
}

/**
 * WHY THE CARDHOLDER IS DISPUTING.
 *
 * The raw Stripe token is always shown, and plain English joins it when this
 * build has a gloss for that category. A token with no gloss renders alone: it
 * is not relabelled `general`, not called "Unknown", and it certainly does not
 * take the banner down with it. `reason` is a plain `string` in the pinned SDK
 * and Stripe ships new categories on its own schedule, so an unfamiliar one is
 * the expected case rather than the broken one.
 *
 * Renders on the closed-history banner too. The reason a dispute happened is
 * worth keeping once it is over; the clock is not.
 */
function InvoiceDisputeReason({ reason }: { reason: string }) {
  const gloss = invoiceDisputeReasonGloss(reason);
  return (
    <p className="invoice-detail__dispute-reason" data-dispute-reason={reason}>
      The bank filed it as <strong>{reason}</strong>
      {gloss !== null ? <>: {gloss}.</> : <>. This build has no plain-English description for that
        category, which means Stripe has added one since it shipped; the Stripe dashboard has
        Stripe's own wording for it.</>}
    </p>
  );
}

/**
 * BY WHEN THE OPERATOR MUST ACT — or an honest account of why there is no clock.
 *
 * Renders nothing at all unless the dispute is answerable (see
 * `invoiceDisputeDeadline`), so a settled dispute cannot show a countdown to a
 * date that has stopped meaning anything. The three states it does render are
 * three different sentences, and two of them are refusals:
 *
 *  - `due`: the date and how long is left. The one place urgency is earned.
 *  - `unstated`: Stripe stated no deadline. That covers a `due_by` of 0, which
 *    Stripe sends to mean the issuing bank allows NO response at all, and a
 *    dispute record that carried no deadline. Neither is a date; neither gets a
 *    countdown; both get pointed at the Stripe dashboard.
 *  - `passed`: the window shut. NOT a verdict — `disputeStatus` here is a
 *    webhook mirror and can still read `needs_response` after Stripe has closed
 *    the dispute, so the screen states the clock, admits the status can lag, and
 *    leaves the outcome to Stripe. A negative countdown would be arithmetic that
 *    is right attached to a sentence that is nonsense.
 */
function InvoiceDisputeDeadlineLine({ dispute, nowMs }: { dispute: InvoiceDispute; nowMs: number }) {
  const deadline = invoiceDisputeDeadline(dispute, nowMs);
  if (deadline.state === 'none') return null;

  if (deadline.state === 'unstated') {
    return (
      <p className="invoice-detail__dispute-deadline" data-deadline-state="unstated">
        Stripe has stated no response deadline for this dispute. That can mean the issuing bank
        allows no response to it at all, so there is no countdown to show and none is being guessed
        at. Open the dispute in the Stripe dashboard to see what it will accept.
      </p>
    );
  }

  if (deadline.state === 'passed') {
    return (
      <p className="invoice-detail__dispute-deadline" data-deadline-state="passed">
        The window to respond closed on <strong>{formatDisputeDeadline(deadline.dueByMs)}</strong>.
        This screen still shows the dispute as awaiting a response, and that reading comes from
        Stripe by webhook and can lag behind Stripe itself, so what happened after the window shut
        is not something this screen knows. Open the dispute in the Stripe dashboard before
        assuming it is either still answerable or already settled.
      </p>
    );
  }

  return (
    <p className="invoice-detail__dispute-deadline" data-deadline-state="due">
      Respond by <strong>{formatDisputeDeadline(deadline.dueByMs)}</strong>:{' '}
      <strong>{invoiceDisputeTimeLeft(deadline.msRemaining)}</strong>. A chargeback nobody answers
      in time is lost by default, so this date decides the money on its own.
    </p>
  );
}

function InvoiceDisputeBanner({ dispute, nowMs }: { dispute: InvoiceDispute; nowMs: number }) {
  const amount =
    dispute.amountCents !== null ? (
      <>
        The bank is disputing <strong>{formatCentsUsd(dispute.amountCents)}</strong>.
      </>
    ) : (
      <>The dispute event did not carry an amount, so how much is contested is not stated here.</>
    );

  if (!dispute.open) {
    return (
      <Banner tone="info" title="Dispute won" dismissible className="invoice-detail__dispute">
        <p>
          This payment was disputed and the dispute was resolved in your favor. Nothing was
          undone, because nothing needed undoing: the invoice was never un-paid while the contest
          ran. {amount}
        </p>
        {dispute.reason !== null && <InvoiceDisputeReason reason={dispute.reason} />}
        <p>
          {dispute.fundsState === 'withdrawn'
            ? 'The money has not been reported back in the Stripe balance yet. Stripe reinstates funds after the ruling rather than at the moment of it, so a gap here is ordinary.'
            : dispute.fundsState === 'reinstated'
              ? 'Stripe has reported the money back in the balance.'
              : 'Stripe has reported no movement of the balance either way.'}{' '}
          This stays on record because the dispute genuinely happened; it is not something to
          clear.
          {dispute.disputeId !== null ? ` Stripe dispute ${dispute.disputeId}.` : ''}
        </p>
      </Banner>
    );
  }

  return (
    <Banner tone="error" title="This payment is being taken back" className="invoice-detail__dispute">
      <p>
        {dispute.status !== null ? (
          <>
            The cardholder's bank has raised a chargeback and Stripe puts it at{' '}
            <strong>{dispute.status}</strong>.
          </>
        ) : (
          <>
            The cardholder's bank has raised a chargeback. Stripe has not said where the dispute
            stands, only that the money moved.
          </>
        )}{' '}
        {amount}
        {dispute.disputeId !== null ? ` Stripe dispute ${dispute.disputeId}.` : ''}
      </p>
      {dispute.reason !== null && <InvoiceDisputeReason reason={dispute.reason} />}
      <InvoiceDisputeDeadlineLine dispute={dispute} nowMs={nowMs} />
      <p>
        {dispute.fundsState === 'withdrawn'
          ? "The money has already been pulled out of the Stripe balance. What actually left is the disputed amount plus Stripe's dispute fee, and the fee is not on the record here, so read the real debit in the Stripe balance report rather than from this screen."
          : dispute.fundsState === 'reinstated'
            ? 'Stripe has reported the money back in the balance, while the contest itself is still open.'
            : 'Stripe has not yet reported the balance moving. It usually moves before the dispute closes, so treat this as not-yet-seen rather than as money that is safe.'}
      </p>
      <p>
        This invoice still reads paid and still shows nothing due, on purpose. Un-paying it would
        start sending the household overdue reminders over something their bank did, and recording
        a reversal would invent a repayment that never happened. Where contested money ends up is
        your call to make, not this screen's.
      </p>
    </Banner>
  );
}

/**
 * A money box that may be left empty. Dollars.
 *
 * THREE ANSWERS, and the third is the one that matters: a number, `0` for a
 * blank box, and `null` for something typed that is not money. A blank box is
 * genuinely zero (no tip was entered), but "abc" in the tip box is a keystroke
 * the operator meant, and reading it as zero would silently drop a tip she
 * believes she recorded. `null` is what makes the panel able to say so.
 *
 * Negative is refused for the same reason: a negative fee is not a fee.
 */
/**
 * " on May 21, 2026", or an empty string when the doc carries no decision time.
 * A sentence that reads correctly either way, rather than a fabricated date.
 */
function quoteDecidedLabel(invoice: InvoiceEntry): string {
  // `.toDate()`, the accessor every other timestamp on this screen reads
  // through (`bookingFormat.ts`, `kinTaleList.ts`), rather than `.toMillis()`.
  const at = invoice.quoteDecidedAt?.toDate?.();
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return '';
  return ` on ${at.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })}`;
}
export function parseOptionalMoney(raw: string): number | null {
  const trimmed = normalizeMoneyText(raw);
  if (trimmed === null) return null;
  if (trimmed === '') return 0;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}
/** #1967: the Record payment boxes, by the names their labels carry. */
export type PaymentBox = 'amount' | 'tip' | 'fee' | 'total' | 'credit';
const PAYMENT_BOX_NAMES: Record<PaymentBox, string> = {
  amount: 'Amount collected',
  tip: 'Tip',
  fee: 'Fees',
  total: 'Payment amount',
  credit: 'Account credit',
};
/**
 * #1967: the sentence beside each Record payment box whose text cannot be read
 * as dollars (-5, abc), keyed by box. A blank box is never refused here: blank
 * has its own meaning in every one of them (settle the rest, the rest as tip,
 * no fee, no credit). Pure; the parse is `parseOptionalMoney`, the one the
 * split and Save already use, so this never disagrees with them.
 */
export function paymentBoxProblems(boxes: Record<PaymentBox, string>): Partial<Record<PaymentBox, string>> {
  const out: Partial<Record<PaymentBox, string>> = {};
  for (const key of Object.keys(PAYMENT_BOX_NAMES) as PaymentBox[]) {
    if (parseOptionalMoney(boxes[key]) === null) {
      out[key] = `${PAYMENT_BOX_NAMES[key]} needs a dollar amount, or leave it empty.`;
    }
  }
  return out;
}
/**
 * #1967: what the live split line says while a box cannot be read, naming the
 * box: "Not yet: Amount collected cannot be read." The old line said only "one
 * of the amounts above".
 */
export function paymentNotYetSentence(problems: Partial<Record<PaymentBox, string>>): string {
  const names = (Object.keys(PAYMENT_BOX_NAMES) as PaymentBox[])
    .filter((key) => problems[key] !== undefined)
    .map((key) => PAYMENT_BOX_NAMES[key]);
  if (names.length === 0) return 'Not yet: one of the amounts above cannot be read.';
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`;
  return `Not yet: ${list} cannot be read.`;
}
/**
 * The UNAPPLIED BALANCE, live, as she types. Dollars.
 *
 * `payment - applied - tipGross`. It is shown BEFORE Save because that is what
 * it is for: it is how a mis-keyed amount is caught while it is still a typo
 * rather than a payment. The fee is deliberately absent from it: the fee is a
 * deduction from what the business receives, not from what the client paid, so
 * it does not move this number.
 *
 * `null` means one of the boxes cannot be read yet, and the panel shows nothing
 * rather than a figure derived from a half-typed number.
 */
export function unappliedPreview(input: {
  paymentTotal: string;
  applied: string;
  tip: string;
  /** Used when the applied box is blank, which means "settle the rest". */
  fallbackApplied: number;
}): number | null {
  const tip = parseOptionalMoney(input.tip);
  const total = parseOptionalMoney(input.paymentTotal);
  if (tip === null || total === null) return null;
  const typedApplied = input.applied.trim();
  const applied =
    typedApplied === '' ? input.fallbackApplied : parseOptionalMoney(typedApplied);
  if (applied === null) return null;
  // A blank payment box means "exactly what was applied, plus the tip", which
  // leaves nothing over. That is the ordinary case and it reads as $0.00.
  const payment = total > 0 ? total : applied + tip;
  return Math.round((payment - applied - tip) * 100) / 100;
}
/**
 * #988: WHERE ONE PAYMENT GOES, before Save. Integer cents.
 *
 * Operator ruling, 2026-09-27: an overpayment is all tip, the processor fee
 * comes out of the tip, and account credit happens only when she enters an
 * amount. So the money splits three ways and adds up exactly:
 *
 *   paid = applied + tip + credit
 *
 * - The TIP box left blank means "the rest": paid minus applied minus credit.
 *   Typed, it has to make the three add up to the payment amount.
 * - The CREDIT box defaults to nothing. It comes out of what would otherwise be
 *   tip, and it cannot be more than what is left after the applied part.
 * - The PAYMENT AMOUNT box left blank means "exactly applied + tip + credit".
 *
 * `null` means a box cannot be read yet (half-typed); the panel then shows no
 * figures rather than ones derived from a number it cannot read. `error` is a
 * sentence for the operator; Save refuses with it.
 */
export type PaymentSplit =
  | {
      ok: true;
      paidCents: number;
      appliedCents: number;
      tipCents: number;
      creditCents: number;
      /**
       * #1566: how much of the typed amount was over the balance and moved to
       * the tip. Zero in the ordinary case. Already inside `tipCents`.
       */
      overCents: number;
    }
  | { ok: false; error: string };
/**
 * #1566: THE APPLIED PART STOPS AT THE BALANCE. Operator ruling, 2026-09-27:
 * an overpayment is all tip, and the fee comes out of the tip. So when the
 * amount typed is more than the invoice still owes, the invoice takes what it
 * owes and the rest joins the tip: $100 against $78.50 is $78.50 to the
 * invoice and $21.50 tip. Credit is still only what she types in its box.
 *
 * `amountDueCents` is the balance from the recorded payments (the ledger's
 * figure, which is what the server refuses against). `null` means the screen
 * has no trustworthy balance, and then nothing is capped here: the server's
 * own refusal says what is owed. Capping against a stale zero would put the
 * whole payment in the tip.
 */
export function paymentSplit(input: {
  paymentTotal: string;
  applied: string;
  tip: string;
  credit: string;
  /** Used when the applied box is blank, which means "settle the rest". */
  fallbackApplied: number;
  /** #1566: what the invoice still owes, integer cents, or null when unknown. */
  amountDueCents: number | null;
}): PaymentSplit | null {
  const cents = (d: number) => Math.round(d * 100);
  const total = parseOptionalMoney(input.paymentTotal);
  const credit = parseOptionalMoney(input.credit);
  const typedApplied = input.applied.trim();
  // Blank settles the rest: the known balance when there is one.
  const fallback = input.amountDueCents !== null ? input.amountDueCents / 100 : input.fallbackApplied;
  const applied = typedApplied === '' ? fallback : parseOptionalMoney(typedApplied);
  const tipBlank = input.tip.trim() === '';
  const tip = tipBlank ? 0 : parseOptionalMoney(input.tip);
  if (total === null || credit === null || applied === null || tip === null) return null;
  const usd = (c: number) => formatUsd(c / 100);
  const typedAppliedCents = cents(applied);
  const dueCents = input.amountDueCents;
  const overCents = dueCents !== null && typedAppliedCents > dueCents ? typedAppliedCents - dueCents : 0;
  const appliedCents = typedAppliedCents - overCents;
  if (overCents > 0 && appliedCents <= 0) {
    return { ok: false, error: 'This invoice owes nothing, so no payment can be recorded against it.' };
  }
  const creditCents = cents(credit);
  // The part over the balance is tip, added to any tip she typed.
  const typedTipCents = cents(tip) + overCents;
  if (total <= 0) {
    return {
      ok: true,
      paidCents: appliedCents + typedTipCents + creditCents,
      appliedCents,
      tipCents: typedTipCents,
      creditCents,
      overCents,
    };
  }
  const paidCents = cents(total);
  const leftoverCents = paidCents - appliedCents;
  if (leftoverCents < 0) {
    return {
      ok: false,
      error: `A payment of ${usd(paidCents)} does not cover the ${usd(appliedCents)} applied to this invoice. Raise the payment amount, or lower the amount collected.`,
    };
  }
  if (creditCents > leftoverCents) {
    return {
      ok: false,
      error: `Account credit of ${usd(creditCents)} is more than the ${usd(leftoverCents)} left after the ${usd(appliedCents)} applied to this invoice.`,
    };
  }
  const tipCents = tipBlank ? leftoverCents - creditCents : typedTipCents;
  if (appliedCents + tipCents + creditCents !== paidCents) {
    const overNote =
      overCents > 0
        ? ` The invoice owes ${usd(appliedCents)}, so ${usd(overCents)} of the amount collected counts as tip.`
        : '';
    return {
      ok: false,
      error: `${usd(appliedCents)} applied, a ${usd(tipCents)} tip and ${usd(creditCents)} account credit add up to ${usd(appliedCents + tipCents + creditCents)}, not the ${usd(paidCents)} paid.${overNote} Change the tip or the credit, or leave the tip blank to take the rest.`,
    };
  }
  return { ok: true, paidCents, appliedCents, tipCents, creditCents, overCents };
}
/**
 * #2299: the balance a refused payment ran into, in integer cents, when the
 * server sent one (`details.amountDueCents`). Null for every other failure.
 */
export function refusalAmountDueCents(caught: unknown): number | null {
  const details = (caught as { details?: unknown } | null)?.details;
  if (details === null || typeof details !== 'object') return null;
  const cents = (details as { amountDueCents?: unknown }).amountDueCents;
  return typeof cents === 'number' && Number.isInteger(cents) && cents >= 0 ? cents : null;
}
/** The server's own code for a refusal (`details.code`), or null. */
function refusalCode(caught: unknown): string | null {
  const details = (caught as { details?: unknown } | null)?.details;
  if (details === null || typeof details !== 'object') return null;
  const code = (details as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}
/**
 * #2299: a blank Amount reached a server from before `apply.settleBalance`,
 * which reads it as nothing applied and refuses, recording nothing. Its own
 * sentence talks about leaving the invoice off the payment, which this form
 * cannot do, so the panel says what to do here.
 */
export function blankAmountRefusedByOlderServer(caught: unknown, amountBox: string, paymentTotalBox: string): boolean {
  if (amountBox.trim() !== '') return false;
  const code = refusalCode(caught);
  // That server checks a typed tip against the payment amount first, and with
  // both amounts blank the payment amount went as 0.
  return code === 'apply_zero_amount' || (code === 'tip_exceeds_amount' && paymentTotalBox.trim() === '');
}
export const BLANK_AMOUNT_NOT_TAKEN =
  'This payment was not recorded. Enter the amount collected, then record it again.';
/**
 * #2299: shown where the split would be, when Amount is blank and the panel
 * holds no balance it can trust (the payments have not loaded, or failed to).
 * The server applies what is owed when the payment is recorded.
 */
export const BLANK_AMOUNT_BALANCE_UNKNOWN =
  'The balance has not loaded. A blank amount pays what this invoice owes when you record it.';
type PendingAction = InvoiceAction;

interface ActionMeta {
  key: PendingAction;
  label: string;
  /** What the confirm step tells the operator this action does to a REAL client. */
  confirmCopy: string;
  confirmLabel: string;
  busyLabel: string;
  successMessage: string;
  /** The callable name surfaced in a fail-loud error, per this action. */
  callableName: string;
}

/**
 * #866: the household's payment confirmation is sent by the `recordPayment`
 * step and by nothing else, so when that step fails or cannot run, the operator
 * has to hear that the confirmation did not go out either.
 *
 * #2269: the invoice panel no longer has a separate ledger step that can fail
 * on its own (one call records the payment and sends the confirmation), so it
 * no longer shows this. Kept exported for the sentence's other readers.
 */
export const CONFIRMATION_NOT_SENT_WITH_LEDGER =
  ' The confirmation email did not go out either, because it is sent with the ledger row. Let the household know another way.';

const ACTIONS: readonly ActionMeta[] = [
  {
    key: 'reminder',
    label: 'Send reminder',
    confirmCopy: 'This sends a real payment-reminder notification to the household on file. Send it now?',
    confirmLabel: 'Send reminder',
    busyLabel: 'Sending…',
    successMessage: 'Reminder sent.',
    callableName: 'sendInvoiceReminder',
  },
  {
    key: 'markPaid',
    label: 'Record payment',
    confirmCopy:
      'Enter the amount actually collected. A payment smaller than the balance leaves the invoice open for the rest, and the household is only notified once it is paid off. Method and reference are optional.',
    confirmLabel: 'Record payment',
    busyLabel: 'Recording…',
    // Replaced at confirm time by what the server says actually happened, so the
    // panel never claims an invoice was paid off when it was not.
    successMessage: 'Payment recorded.',
    callableName: 'recordPayment',
  },
  {
    key: 'receipt',
    label: 'Generate receipt',
    confirmCopy: 'This issues a receipt and notifies the household that it is available. Continue?',
    confirmLabel: 'Generate receipt',
    busyLabel: 'Issuing…',
    successMessage: 'Receipt issued.',
    callableName: 'generateReceipt',
  },
  {
    key: 'reviewSend',
    label: 'Review and send',
    confirmCopy:
      'This sends the draft to the household on file and marks the invoice open. A draft missing its total, household, or invoice number is rejected rather than sent. It goes out dated today and is due by the terms in Business Settings. A due date picked by hand stays as it is. Continue?',
    confirmLabel: 'Review and send',
    busyLabel: 'Sending…',
    successMessage: 'Draft sent.',
    callableName: 'reviewAndSendDraftInvoice',
  },
];

interface InvoiceDetailProps {
  invoice: InvoiceEntry;
  /**
   * Open ALREADY ON this action's confirm step, set by the Invoices list's
   * per-row quick action (Send reminder / Review and send / Receipt).
   *
   * It arms the confirm panel; it does not perform anything. The step, the copy
   * describing what the action does to a real household, and the callable are
   * all the ones this panel already had, so a row button and the detail button
   * cannot come to mean different things.
   *
   * VALIDATED AGAINST THE STORED STATE below rather than trusted. The list
   * derives it from the same `invoiceActionsFor(state)` this panel uses, but the
   * live listener can deliver a newer doc between the click and this render, and
   * arming an action the invoice no longer permits would present a confirm step
   * for something the server is about to refuse. A stale one falls back to the
   * plain action list.
   */
  initialAction?: InvoiceAction;
  /**
   * #1871: awaited after a saved edit and before the notice shows, so the
   * parent can put the saved figures in `invoice` first. True when it did;
   * false when they could not be read, and the sheet must not say "updated"
   * above the old figures.
   */
  onEdited?: () => Promise<boolean>;
  onClose: () => void;
}

/**
 * The four descriptive fields' labels and `updateInvoice`'s zod `.max()` for
 * each (#1198). Checked before the round trip so an over-long address gets a
 * sentence naming the field instead of the server's generic validation error.
 */
const INVOICE_HEADER_TEXT_LIMITS = {
  kinfolkName: { label: 'Household', max: 200 },
  client: { label: 'Kinfolk', max: 200 },
  address: { label: 'Address', max: 500 },
  discount: { label: 'Discount note', max: 200 },
} as const;

/** #1609: the edit picker's option for terms that carry no code. */
const KEPT_TERMS = 'kept';
/** #1609: true when the picked terms will set the due date on save, so the field is not typed. */
function termsSetDueDate(editing: { termsChoice: string }, invoice: { termsCode?: string }): boolean {
  const initial = parseInvoiceTermsCode(invoice.termsCode) ?? KEPT_TERMS;
  return editing.termsChoice !== initial && editing.termsChoice !== KEPT_TERMS && editing.termsChoice !== 'custom';
}
/**
 * #1593: a typed due date before the invoice date, as the edit would leave it.
 * Same scope as `updateInvoice`: only an edit that moves a date or the terms is
 * judged, so an old invoice already in that state can still take a new address;
 * and only a typed due date (no code, or custom), never one the terms set.
 */
export function editDueOrderProblem(
  editing: { date: string; dueDate: string; termsChoice: string },
  invoice: { date: string; dueDate: string; termsCode?: string },
): string | null {
  if (termsSetDueDate(editing, invoice)) return null;
  const initialChoice = parseInvoiceTermsCode(invoice.termsCode) ?? KEPT_TERMS;
  const termsChanged = editing.termsChoice !== initialChoice && editing.termsChoice !== KEPT_TERMS;
  const touched = termsChanged || editing.date !== invoice.date || editing.dueDate !== invoice.dueDate;
  if (!touched) return null;
  return dueDateOrderProblem(editing.date, editing.dueDate, termsChanged ? editing.termsChoice : invoice.termsCode);
}
/**
 * #2509: a due date typed beside rule terms is a date picked by hand, so the
 * picker moves to "A date I pick myself", which is what `updateInvoice` stores.
 * Typed back to the stored date, the picker returns to the invoice's own rule.
 * Terms with no code keep their words: their due date is already typed.
 */
export function withTypedDueDate<T extends { dueDate: string; termsChoice: string }>(
  editing: T,
  dueDate: string,
  invoice: { dueDate: string; termsCode?: string },
): T {
  const stored = parseInvoiceTermsCode(invoice.termsCode);
  if (stored === null || stored === 'custom') return { ...editing, dueDate };
  if (dueDate.trim() === invoice.dueDate.trim()) {
    return { ...editing, dueDate, termsChoice: editing.termsChoice === 'custom' ? stored : editing.termsChoice };
  }
  return { ...editing, dueDate, termsChoice: editing.termsChoice === stored ? 'custom' : editing.termsChoice };
}
/**
 * #2509: picking rule terms hands the due date back to the rule, so a date
 * typed a moment ago is dropped rather than left to switch the terms on save.
 */
export function withPickedTerms<T extends { dueDate: string; termsChoice: string }>(
  editing: T,
  termsChoice: T['termsChoice'],
  invoice: { dueDate: string },
): T {
  const rule = termsChoice !== KEPT_TERMS && termsChoice !== 'custom';
  return { ...editing, termsChoice, dueDate: rule ? invoice.dueDate : editing.dueDate };
}
/** The metadata and money fields, mid-edit. Text, because a half-typed field is not a number. */
interface EditDraft {
  invoiceNumber: string;
  date: string;
  dueDate: string;
  terms: string;
  /**
   * #1609: the terms as the SAME picker New invoice uses. A code, or
   * `KEPT_TERMS` for an invoice whose terms have no code (typed by hand, or
   * imported), which stays exactly as stored until a code is picked.
   */
  termsChoice: InvoiceTermsCode | typeof KEPT_TERMS;
  /** The household name, the client, the billing address and the legacy discount text (#1198). */
  kinfolkName: string;
  client: string;
  address: string;
  discount: string;
  lines: DraftLine[];
  invoiceDiscountText: string;
  /**
   * Whether this invoice HAD line items when editing began.
   *
   * Load-bearing, not bookkeeping. `updateInvoice` refuses to recompute an
   * un-itemized invoice, and every invoice in the collection today is
   * un-itemized. If a metadata-only edit sent `lineItems: []` it would tip the
   * server into recomputing, and a real $40 invoice would become $0 because
   * somebody fixed its due date. So the patch below only carries `lineItems`
   * when the operator actually touched the money.
   */
  wasItemized: boolean;
  /** Whether the money fields are editable at all, per the stored editScope. */
  moneyEditable: boolean;
}

/**
 * The confirmation once an invoice is archived. #2168: an archived draft lets
 * go of its visits, and the message says they are back on the un-invoiced list.
 * Same words as Android.
 */
export function archiveNoticeText(released: number, kind: 'invoice' | 'quote' = 'invoice'): string {
  // #2195: a quote is archived like a draft, and named as what it is.
  const base = kind === 'quote' ? 'Quote archived. The household no longer sees it.' : 'Invoice archived.';
  if (released === 0) return base;
  return released === 1
    ? `${base} Its visit is back on the un-invoiced list.`
    : `${base} Its ${String(released)} visits are back on the un-invoiced list.`;
}

/** The confirmation once an invoice is restored, with the server's #2168 sentence when a visit could not come back. */
export function restoreNoticeText(notice: string): string {
  return notice === '' ? 'Invoice restored to the working list.' : `Invoice restored to the working list. ${notice}`;
}

/**
 * #2087: the draft send, for a quote saved unsent. Same callable, same confirm
 * step and same notice preview; the words say it goes out as a quote.
 */
export const SEND_QUOTE_ACTION = {
  label: 'Send quote',
  confirmCopy:
    'This sends the quote to the household, who can then accept or decline it. It is not a bill until they accept. Continue?',
  confirmLabel: 'Send quote',
  busyLabel: 'Sending…',
  successMessage: 'Quote sent. The household can accept or decline it now.',
} as const;

/** #2088: what turning a quote into an invoice, or withdrawing it, says before and after. */
export const QUOTE_ACTION_COPY = {
  convert: {
    label: 'Turn into invoice',
    confirm:
      'This turns the quote into a draft invoice. It keeps its number, its lines and its visits, and any answer from the household is cleared. The household sees nothing until you send the invoice with Review and send. Continue?',
    busy: 'Working…',
  },
  withdraw: {
    label: 'Withdraw quote',
    confirm:
      'This withdraws the quote. The household no longer sees it, and the visits it holds go back on the not yet invoiced list. It is kept as cancelled, not deleted. Continue?',
    busy: 'Withdrawing…',
  },
} as const;

/**
 * #2195: the Restore confirm for an archived quote, or null when it is not one.
 * Only a SENT quote nobody has answered goes back in front of the household to
 * be answered. A quote saved unsent comes back as the hidden draft it was, and
 * a declined one comes back declined, holding no visits.
 */
export function quoteRestoreConfirmText(invoice: InvoiceEntry): string | null {
  const { archivedAt: _archived, ...live } = invoice;
  if (!quoteIsChangeable(live)) return null;
  if (isQuoteDraft(live)) {
    return 'This puts the quote back into the working list as a draft. The household still cannot see it until you send it. It takes back the visits no other invoice has billed since. Continue?';
  }
  if (invoiceQuoteDecision(live) === 'denied') {
    return 'This puts the quote back into the working list. The household sees it again, as declined. Continue?';
  }
  return 'This puts the quote back into the working list, and back in front of the household, who can answer it again. It takes back the visits no other invoice has billed since. Continue?';
}

/**
 * #2195: the Archived banner on a quote, or null when it is not one. An
 * archived quote is the office's alone, so the invoice banner's "the household
 * can still see it and still pay it" would be false. Same words as Android and
 * the desktop console.
 */
export function archivedQuoteBannerText(invoice: InvoiceEntry): string | null {
  const { archivedAt: _archived, ...live } = invoice;
  if (!quoteIsChangeable(live)) return null;
  if (isQuoteDraft(live)) {
    return 'This quote is out of the working list. It was never sent, so the household cannot see it, and the visits it held are back on the not yet invoiced list.';
  }
  if (invoiceQuoteDecision(live) === 'denied') {
    return 'This quote is out of the working list. The household cannot see it until it is restored.';
  }
  return 'This quote is out of the working list. The household cannot see it or answer it until it is restored, and the visits it held are back on the not yet invoiced list.';
}
/**
 * #2358 (operator ruling 2026-11-20): an invoice with any applied payment is
 * never cancelled, and withdrawing a quote is how one is cancelled. The same
 * sentence the server refuses with, on Android and the desktop console too.
 */
export const WITHDRAW_PAID_REASON = 'A payment is recorded on this quote, so it cannot be withdrawn.';
/**
 * #2358: why Withdraw quote is held, or null when it is not. Reads the ledger's
 * figure when it has loaded (the payment rows), else the stored `paidCents`.
 * The server decides again on its own read; this keeps the button from
 * offering what it would refuse.
 */
export function quoteWithdrawHeldReason(invoice: InvoiceEntry, ledgerPaidCents: number | null): string | null {
  // #2470: the stored figure counts what was paid before it was brought over;
  // the ledger's `paidCents` already does.
  const stored = invoiceAppliedCents(invoice);
  const paid = ledgerPaidCents !== null && Number.isFinite(ledgerPaidCents) ? Math.max(ledgerPaidCents, stored) : stored;
  return paid > 0 ? WITHDRAW_PAID_REASON : null;
}
/**
 * #2258: which payment terms the invoice a quote turns into will carry, for the
 * Turn into invoice confirm. The server's `convertedQuoteTermsSource`
 * (functions `admin/quoteActions.ts`) decides; this repeats its rule: custom
 * terms or a due date typed with no code are kept, the quote's own code is
 * kept, and a quote with no terms takes the business's Payment terms setting.
 */
export function convertQuoteTermsLine(invoice: { termsCode?: unknown; dueDate?: unknown }): string {
  const code = parseInvoiceTermsCode(invoice.termsCode);
  const typedDue = typeof invoice.dueDate === 'string' ? invoice.dueDate.trim() : '';
  if (code === 'custom' || (code === null && typedDue !== '')) return 'It keeps the due date picked on the quote.';
  if (code !== null) return `It keeps the quote's payment terms: ${invoiceTermsWords(code)}.`;
  return 'The quote has no payment terms, so it takes your Payment terms setting.';
}

/** The confirmation once a quote is withdrawn, naming how many visits went back on the list. */
export function withdrawNoticeText(released: number): string {
  if (released === 0) return 'Quote withdrawn. The household no longer sees it.';
  return released === 1
    ? 'Quote withdrawn. The household no longer sees it, and its visit is back on the not yet invoiced list.'
    : `Quote withdrawn. The household no longer sees it, and its ${String(released)} visits are back on the not yet invoiced list.`;
}

/**
 * Which way the archive confirm is pointing. #2090: `owedCents` is set when the
 * invoice still has money owed, which archiving never touches: the prompt then
 * says why it cannot be archived and offers the write-off instead.
 */
interface ArchivePrompt {
  direction: 'archive' | 'restore';
  owedCents: number | null;
}
/**
 * #2090: the cents an invoice still owes that the owner could write off, or
 * null when there is nothing to write off: anything but a stamped `open`
 * invoice with a balance (a draft, a quote, a paid or written-off one), or an
 * archived one, which is restored first. The server decides again on its own
 * read; this only keeps a button off an invoice the server would refuse.
 */
export function writeOffOwedCents(
  invoice: Pick<InvoiceEntry, 'amountDue' | 'amountDueCents' | 'archivedAt'>,
  state: InvoiceState | null,
): number | null {
  if (state !== 'open' || isArchivedInvoice(invoice as InvoiceEntry)) return null;
  const cents =
    typeof invoice.amountDueCents === 'number' && Number.isInteger(invoice.amountDueCents)
      ? invoice.amountDueCents
      : Number.isFinite(invoice.amountDue)
        ? Math.round(invoice.amountDue * 100)
        : 0;
  return cents > 0 ? cents : null;
}
/** #2090: the archive prompt on an invoice with money owed. Same words as the server, Android and the desktop console. */
export function cannotArchiveOwedText(owedCents: number): string {
  return `This invoice still has ${formatCentsUsd(owedCents)} owing, so it cannot be archived. Record the payment, or write off the balance first.`;
}
/** #2090: the write-off confirm, naming the household, the invoice and the amount. Same words on every admin client. */
export function writeOffConfirmText(household: string, invoiceNumber: string, owedCents: number): string {
  const which = invoiceNumber.trim() === '' ? 'this invoice' : `invoice ${invoiceNumber.trim()}`;
  return `Write off ${formatCentsUsd(owedCents)} on ${which} for ${household}? The household will no longer be asked to pay it, and it stops counting as outstanding. It is not recorded as a payment or as account credit, and it cannot be undone.`;
}
/** #2090: the notice once the balance is written off. */
/** #1871: the save landed but the new figures could not be read back, so the sheet still holds the old ones. */
export const INVOICE_SAVED_FIGURES_PENDING = 'Invoice saved. Close and reopen it to see the new figures.';

export function writeOffNoticeText(writtenOffCents: number): string {
  return `Balance of ${formatCentsUsd(writtenOffCents)} written off. The household is no longer asked to pay it, and the invoice can be archived now.`;
}

/**
 * The invoice detail overlay: the row's ACTIONS the list only linked to via a
 * placeholder (`onSelect`). Every action here reaches a real household, so
 * each one is gated behind an inline confirm step before the callable fires,
 * per the fail-loud / confirm-before-consequential convention (mirrors the
 * FormSchemas delete-confirm flow, but as an inline panel swap rather than a
 * second nested Dialog, two Dialog instances would both attach a
 * document-level Escape/focus-trap listener and fight over which one an
 * Escape or Tab press resolves against).
 *
 * `invoice` is passed in BY VALUE from the live `INVOICES_QUERY` stream the
 * Invoices screen already holds (see Invoices.tsx's wiring), so a successful
 * action's Firestore write flows back through that same listener and this
 * component re-renders with the fresh doc automatically. No manual reload,
 * unlike FormSchemas' one-shot load(): the invoices collection is already a
 * live subscription, not a one-shot fetch.
 */
export function InvoiceDetail({ invoice, initialAction, onEdited, onClose }: InvoiceDetailProps) {
  // #1997: a confirm question (Archive, Send, Write off...) opens at the foot of
  // a tall invoice. Scrolled into view as it appears, so the press visibly did
  // something and its buttons are where the Admin is looking.
  const revealConfirm = useCallback((el: HTMLDivElement | null) => {
    el?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  // Seeded ONCE, from the mount. A row's quick action opens this panel, so the
  // arming happens at open; re-deriving it from the prop on every render would
  // re-open the confirm step the moment the operator cancelled out of it.
  const [pending, setPending] = useState<PendingAction | null>(initialAction ?? null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  /** Download link shown when the browser would not open the PDF tab itself. */
  const [pdfLink, setPdfLink] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // #1567: the banner title for an error raised after a send got no answer.
  // Keyed to its own message, so any later error falls back to "Action failed".
  const [silenceTitle, setSilenceTitle] = useState<{ message: string; title: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * Whether the notice above is wholly good news.
   *
   * An action can land AND leave something undone: a payment is recorded and
   * its confirmation does not go out, and that is appended to the outcome
   * sentence rather than thrown. Mark 10 of
   * the 2026-08-17 walk is what that looked like when the whole sentence
   * rendered green: "why green box when there was a failure". A banner may not
   * be the last thing to know the action was partly refused.
   */
  const [noticeIncomplete, setNoticeIncomplete] = useState(false);
  /**
   * When the household was last reminded about this invoice (#832). Seeded
   * from the stored stamp (the cron and this button both write it) and moved
   * to whatever the server answers, so the fact below is right the moment a
   * press lands, sent or refused, without waiting for the list to reload.
   */
  const [lastReminderAt, setLastReminderAt] = useState<unknown>(invoice.reminderNotifiedAtMs);
  // #1507: the stamp's companion. True when that reminder reached the household
  // in the app only, so the fact can say so beside the time.
  const [lastReminderAppOnly, setLastReminderAppOnly] = useState<boolean>(
    invoice.reminderNotifiedAppOnly === true,
  );
  // The invoice prop is the live row, so a stamp written while the panel is open
  // (the cron, another operator's press, another tab) arrives here and must
  // replace what the panel showed.
  useEffect(() => {
    setLastReminderAt(invoice.reminderNotifiedAtMs);
    setLastReminderAppOnly(invoice.reminderNotifiedAppOnly === true);
  }, [invoice.reminderNotifiedAtMs, invoice.reminderNotifiedAppOnly]);
  const [paidMethod, setPaidMethod] = useState('');
  const [paidReference, setPaidReference] = useState('');
  // Free text, not a number input, so a half-typed "2" is never read as $2.
  // Parsed and validated at submit, where the operator can be told what is wrong.
  const [paidAmount, setPaidAmount] = useState('');
  // ── THE FEE TRANCHE, 2026-08-04 ──────────────────────────────────────────
  // Her legacy Add New Transaction screen carried all of these beside the
  // amount, and none of them existed here. Free text for the same reason
  // `paidAmount` is: a half-typed "2" must not be read as $2.
  //
  // `paidTip` is the GROSS tip, what the client actually tipped. `paidFee` is
  // the processor's cut, which she takes out of that tip. Both are stored, and
  // the gross is what is displayed. Operator ruling: "store both, and display
  // the latter. itll help with taxes."
  const [paidTip, setPaidTip] = useState('');
  const [paidFee, setPaidFee] = useState('');
  // THE WHOLE SUM THE CLIENT HANDED OVER, which is not always what this invoice
  // takes. Blank means "exactly the applied amount plus the tip", the ordinary
  // case, so the common flow is still one field. Filling it in is how a $300
  // transfer against a $180 bill gets recorded as what it was.
  const [paidTotal, setPaidTotal] = useState('');
  // "Notes (staff only)" on her screen, and staff-only here: nothing
  // kinfolk-facing reads the root `payments` collection.
  const [paidNotes, setPaidNotes] = useState('');
  // #988: "Leave as account credit", an AMOUNT, blank for none. It replaced the
  // "automatically apply any unapplied amount" tick: under the 2026-09-27 ruling
  // a leftover is tip, and credit is only ever what she enters here.
  const [paidCredit, setPaidCredit] = useState('');
  const [paidSendConfirmation, setPaidSendConfirmation] = useState(false);
  // #1975: the tip she ticked as right when it is larger than the invoice's
  // total, in cents. A different tip asks again.
  const [bigTipConfirmedCents, setBigTipConfirmedCents] = useState<number | null>(null);
  /**
   * #825: ONE KEY PER SUBMISSION, held across a re-press.
   *
   * Since #2269 the payment is one `recordPayment` call, so it holds one key:
   * the id of the ledger row that call writes. It is minted lazily on the
   * first press and kept while the form is unchanged, which is exactly the
   * case that used to double-collect: the operator sees `functions/internal`,
   * which the SDK reports whether the request never arrived or the write
   * committed and the reply was lost, and presses again. The server then
   * answers from the row the first press wrote, rather than collecting a
   * second time.
   *
   * #2297: the rules live in `lib/paymentSubmissionKey.ts`. In short: a key is
   * held from its first press until the server answers one, whatever is edited
   * and across Cancel, because a different key while an earlier press is
   * unresolved is how a payment gets recorded twice. An answer lets it go, so
   * the next payment gets a new key. A replayed answer to an entry whose
   * figures changed under the key is said to be the earlier payment's.
   */
  const ledgerKey = useRef<PaymentSubmissionKey | null>(null);
  ledgerKey.current ??= new PaymentSubmissionKey(mintPaymentIdempotencyKey, browserHeldKeyStore());

  // Edit mode. Seeded from the invoice the moment Edit is pressed rather than
  // held in sync with it: the live listener would otherwise overwrite what the
  // operator is typing every time the doc changed underneath them.
  const [editing, setEditing] = useState<EditDraft | null>(null);
  /**
   * #1245: the Link visits editor is open. Inline, in the same slot as the
   * edit form, so the overlay never stacks a second Dialog.
   */
  const [linking, setLinking] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  /** #1593: the due date field's refusal, beside the field, and the Save it holds back. */
  const dueOrderErrorId = useId();
  const paymentBoxErrorId = useId();
  const editDueProblem = editing === null ? null : editDueOrderProblem(editing, invoice);
  // Archive/restore confirm. Separate from `pending` because the ACTIONS array
  // is the state-driven action matrix and archiving is orthogonal to state: an
  // invoice in any state can be archived.
  const [archivePrompt, setArchivePrompt] = useState<ArchivePrompt | null>(null);
  /**
   * The revise-and-resend confirm for a DECLINED quote (issue #448).
   *
   * Separate from `pending` for the same reason `archivePrompt` is: the ACTIONS
   * array is the state-driven matrix, and this action does not turn on the
   * state. A declined quote and one still waiting for an answer are BOTH in
   * state 'quote'; the household's answer is the only thing that tells them
   * apart, so it cannot be derived from `invoiceActionsFor`.
   */
  const [resendPrompt, setResendPrompt] = useState(false);
  /** #2088: the confirm for turning a quote into an invoice, or withdrawing it. */
  const [quotePrompt, setQuotePrompt] = useState<'convert' | 'withdraw' | null>(null);
  /** #2090: the write-off confirm, holding the balance it names. Separate from `pending` like the others. */
  const [writeOffPrompt, setWriteOffPrompt] = useState<number | null>(null);

  // THE LEDGER: what was paid against this invoice, and which visits it bills.
  //
  // FETCHED, not streamed, unlike the invoice doc itself. The invoice arrives by
  // value from the Invoices screen's live `INVOICES_QUERY` listener, but neither
  // of these two can be listened to from a client at all:
  // `invoices/{id}/payments` has no rule in `firestore.rules` and is therefore
  // denied to every client, and the visits are a fan-out read over ids this doc
  // names. `getInvoiceLedger` is the only path to both, so this is a one-shot
  // load with an explicit reload after any action that could change either.
  const [ledger, setLedger] = useState<GetInvoiceLedgerResult | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  // Bumped to re-run the load. A counter rather than a boolean so two reloads in
  // a row (record a payment, then record another) both actually fire.
  // #2299: what a refused payment said is owed now. Used as the balance until
  // the reload that refusal started comes back with the ledger's own figure.
  const [refusedDueCents, setRefusedDueCents] = useState<number | null>(null);
  const [ledgerNonce, setLedgerNonce] = useState(0);
  const reloadLedger = useCallback(() => setLedgerNonce((n) => n + 1), []);

  const todayIso = localDateIso(new Date());
  // The STORED stamp (ADR-0002): the server classified this doc in the same
  // write that last touched its money, so this panel reads the verdict and
  // never re-derives it. `state` is null only for a doc with no recognizable
  // stamp, which ADR-0002 makes impossible; the branches below keep that
  // fail-soft visible — neutral chip, no actions, no editing — rather than
  // silently re-classifying from the money fields.
  const { state, editScope } = invoiceStamp(invoice);
  const overdue = isInvoiceOverdue(state, invoice.dueDate, todayIso);
  // Part-paid is a display refinement of `open`, like overdue, never its own
  // state: it changes the chip and the copy and leaves the action set alone,
  // which is what keeps collecting the rest possible. See invoiceFormat.ts.
  const partial = invoicePartialPayment(state, invoice);
  // #1976 (ruling 2026-12-01): PAST DUE, with the two lines the portal shows the
  // household: "Due <date>, now past due" and "$X of $Y paid".
  const info = overdue
    ? PAST_DUE_STATE_INFO
    : partial
      ? { label: 'Part paid', chipLabel: 'PART PAID', cssClass: 'partpaid' }
      : state === null
        ? unstampedStateInfo(invoice.status)
        : invoiceStateInfo(state);
  const pastDue = pastDueLine(state, invoice.dueDate, todayIso);
  const household = invoice.kinfolkName || invoice.client || 'Unknown';
  const householdId = invoice.kinfolkId.trim();

  // AO-19: the actions offered are decided by the SAME stored state the
  // Invoices list chips and filters off, so the list and this panel can never
  // disagree about what an invoice is. A PAID invoice no longer offers "Mark
  // paid" (which the server rejects) or "Send reminder" (which would nag a
  // household that already paid). `overdue` is deliberately NOT passed: it is
  // a display refinement of `open`, never its own state, so an overdue invoice
  // already resolves to the outstanding set. An unstamped doc is offered
  // nothing: no state, no claim about what acting on it would do.
  // #2168: an archived invoice is read-only until restored, so Review and send
  // is not offered, nor armed from the list row.
  const archived = isArchivedInvoice(invoice);
  const allowed = state === null ? [] : invoiceActionsOffered(state, archived);
  // #2087: a quote saved unsent is a draft whose send makes it a Quote, so its
  // draft send is named for what it does.
  const quoteDraft = isQuoteDraft(invoice);
  const asOffered = (a: ActionMeta): ActionMeta =>
    quoteDraft && a.key === 'reviewSend' ? { ...a, ...SEND_QUOTE_ACTION } : a;
  const available = ACTIONS.filter((a) => allowed.includes(a.key)).map(asOffered);
  // #2088: send it, turn it into an invoice, or withdraw it, while it is still
  // a quote the household has not accepted and it is not archived.
  const changeableQuote = quoteIsChangeable(invoice);
  const withdrawHeld = changeableQuote ? quoteWithdrawHeldReason(invoice, ledger?.paidCents ?? null) : null;
  // #2092: a quote is named as one, sent or saved unsent. An accepted quote is
  // an open invoice now and is named as an invoice.
  const isQuote = state === 'quote' || quoteDraft;
  const docNoun = isQuote ? 'Quote' : 'Invoice';
  // #2090: what is left to write off, and what was written off already.
  const owedCents = writeOffOwedCents(invoice, state);
  const writtenOffCents =
    state === 'written_off' && typeof invoice.writtenOffCents === 'number' && invoice.writtenOffCents > 0
      ? invoice.writtenOffCents
      : null;

  // `allowed.includes` is the guard on an ARMED action (see `initialAction`).
  // The list derives its row button from this same function, but the live
  // listener can deliver a newer doc between the click and this render: someone
  // else marks the invoice paid, and a "Send reminder" confirm would then be
  // offered for an invoice the server will refuse to remind about. A stale arm
  // silently falls back to the plain action list, which is what the operator
  // would have seen had they clicked the row instead.
  const pendingMeta =
    pending && allowed.includes(pending) ? ACTIONS.find((a) => a.key === pending) : undefined;
  const meta = pendingMeta === undefined ? undefined : asOffered(pendingMeta);

  // #1609: the confirm for a household send names who it reaches and how,
  // from the same recipient, prefs and gate the send itself uses.
  const previewAction = meta?.key === 'reminder' || meta?.key === 'reviewSend' ? meta.key : null;
  const [noticePreview, setNoticePreview] = useState<
    | { action: string; kind: 'ready'; result: PreviewInvoiceNoticeResult }
    | { action: string; kind: 'error'; message: string }
    | null
  >(null);
  useEffect(() => {
    if (previewAction === null) {
      setNoticePreview(null);
      return;
    }
    let live = true;
    setNoticePreview(null);
    previewInvoiceNotice(invoice._id, previewAction).then(
      (result) => live && setNoticePreview({ action: previewAction, kind: 'ready', result }),
      (err: unknown) =>
        live &&
        setNoticePreview({
          action: previewAction,
          kind: 'error',
          message: err instanceof Error ? err.message : 'the check failed',
        }),
    );
    return () => {
      live = false;
    };
  }, [previewAction, invoice._id]);

  // The stored itemization. NULL means never itemized, which is not the same as
  // an empty list and must not be rendered as an empty items table: a heading
  // over no rows reads as "nothing was billed".
  const storedLines = invoiceLineItems(invoice);
  const dispute = invoiceDispute(invoice);
  const checkoutClosure = invoiceCheckoutClosure(invoice);
  // The household's answer to a quote (issue #385). Read through the accessor
  // rather than off the cast, same rule as the stamp and the dispute.
  const quoteDecision = invoiceQuoteDecision(invoice);
  // The clock, read once per render and passed down rather than reached for
  // inside the banner. The countdown does NOT tick: a self-updating clock on a
  // panel measured in days would re-render the whole detail view every second to
  // move a figure nobody is watching, and a stale "3 days left" is off by at
  // most a day on a deadline weeks away. Reopening the invoice re-reads it.
  const nowMs = Date.now();

  // THE DISAGREEMENT CHECK. See lib/invoiceReconcile.ts for why this is a real
  // reachable state and not defensive theatre: firestore.rules grants
  // `allow update: if isAuntie()` over the whole collection and postInvoiceEvent
  // merges an arbitrary payload, so both bypass every callable that would have
  // kept the total and the lines in step.
  const totalCheck = checkInvoiceTotal(invoice);
  // Recomputed every render from the boxes themselves, so it can never lag the
  // number she is looking at. Null while something is half-typed.
  // #1566: the balance the applied part stops at. The ledger's figure first
  // (summed from the recorded payments, the one the server refuses against),
  // then the cents the server stamped on the invoice. Never the dollar
  // `amountDue` alone: on an invoice the old partial write touched it reads 0
  // while money is owed, and capping at that would make the whole payment tip.
  // #2299: after a refusal, the balance the server refused against comes first.
  const balanceDueCents: number | null =
    refusedDueCents ?? ledger?.amountDueCents ?? invoice.amountDueCents ?? null;
  // #2299: Amount left blank means "pay what is owed", and the server works
  // that out. With no balance here to show, the split line says so instead of
  // adding up a figure from the invoice's older dollar balance.
  const blankAmountNoBalance = paidAmount.trim() === '' && balanceDueCents === null;
  const split = paymentSplit({
    paymentTotal: paidTotal,
    applied: paidAmount,
    tip: paidTip,
    credit: paidCredit,
    fallbackApplied: invoice.amountDue,
    amountDueCents: balanceDueCents,
  });
  // #1967: each box that cannot be read says so beside itself.
  const boxProblems = paymentBoxProblems({
    amount: paidAmount,
    tip: paidTip,
    fee: paidFee,
    total: paidTotal,
    credit: paidCredit,
  });
  // The fee, for the "comes out of the tip" clause. Null while half-typed.
  const splitFee = parseOptionalMoney(paidFee);
  // #1975: a fee larger than the payment is refused, and a tip larger than the
  // invoice's total is asked about. See lib/recordPaymentChecks.ts.
  const splitFeeCents = splitFee !== null ? Math.round(splitFee * 100) : 0;
  const invoiceTotalCents = Number.isFinite(invoice.total)
    ? Math.round(invoice.total * 100)
    : (ledger?.totalCents ?? null);
  const splitFeeError = split !== null && split.ok ? feeOverPaymentError(splitFeeCents, split.paidCents) : null;
  const bigTip = split !== null && split.ok && tipNeedsConfirming(split.tipCents, invoiceTotalCents);

  // The STORED editScope decides only whether to OFFER the control; the server
  // still enforces on the write, and a refusal comes back with a code and is
  // surfaced verbatim. This used to be a 191-line mirrored policy computing the
  // scope from `paidCents`; the server now persists its own answer next to the
  // state (ADR-0002), so offering is reading. `invoiceStamp` answered 'none'
  // for an unstamped doc — the safe affordance — so no extra null-check here.
  // #2168: an archived invoice offers neither Edit nor Link visits; Restore is
  // the way back, and the server refuses both until then.
  const canEdit = editScope !== 'none' && !archived;
  const moneyEditable = editScope === 'all';

  const invoiceId = invoice._id;
  useEffect(() => {
    // `stale` guards the resolve, not the request: the panel can be closed, or
    // reloaded again, while a call is in flight, and a late answer must not
    // overwrite a newer one or set state on an unmounted component.
    let stale = false;
    setLedgerLoading(true);
    setLedgerError(null);
    getInvoiceLedger(invoiceId)
      .then((res) => {
        if (stale) return;
        setLedger(res);
        setRefusedDueCents(null);
        setLedgerLoading(false);
      })
      .catch((caught: unknown) => {
        if (stale) return;
        // Verbatim, same rule as every other refusal on this panel. The server's
        // messages name the invoice and the reason, and rewording one here would
        // lose the part that says what to do next.
        setLedgerError(
          `Could not load: ${caught instanceof Error ? caught.message : 'Load failed'}`,
        );
        setLedgerLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [invoiceId, ledgerNonce]);

  function startAction(key: PendingAction) {
    setActionError(null);
    setNoticeIncomplete(false);
    setNotice(null);
    setPaidMethod('');
    setPaidReference('');
    // Blank, not zero. An empty tip box is "no tip entered"; a prefilled $0.00
    // is a claim that there was none, and she would have to clear it to type one.
    setPaidTip('');
    setPaidFee('');
    setPaidTotal('');
    setPaidNotes('');
    setPaidCredit('');
    // OFF by default. A confirmation is a message to a real household, so it
    // goes out because she ticked the box, never because the panel assumed.
    setPaidSendConfirmation(false);
    setBigTipConfirmedCents(null);
    // Prefilled with the outstanding balance so the common case is one click,
    // and editable so a partial is one field away rather than impossible.
    setPaidAmount(key === 'markPaid' && invoice.amountDue > 0 ? String(invoice.amountDue) : '');
    // #825, #2297: a payment that got its answer already let its key go, so a
    // new dialog is a new payment. A key from a press that failed is still
    // held: the next press carries it, and a replayed answer to it is said to
    // be the earlier payment's, not this one's.
    ledgerKey.current?.open();
    setPending(key);
  }

  function cancelPending() {
    if (busy) return;
    // #2297: Cancel keeps a key whose press failed. See `ledgerKey`.
    setPending(null);
  }

  function startLinking() {
    setActionError(null);
    setNoticeIncomplete(false);
    setNotice(null);
    setLinking(true);
  }
  function startEditing() {
    setActionError(null);
    setNoticeIncomplete(false);
    setNotice(null);
    setEditError(null);
    setEditing({
      invoiceNumber: invoice.invoiceNumber,
      date: invoice.date,
      dueDate: invoice.dueDate,
      terms: invoice.terms ?? '',
      termsChoice: parseInvoiceTermsCode(invoice.termsCode) ?? KEPT_TERMS,
      kinfolkName: invoice.kinfolkName ?? '',
      client: invoice.client ?? '',
      address: invoice.address ?? '',
      discount: invoice.discount ?? '',
      // #2592: every stored line, the unreadable ones included, so a save
      // never deletes one the owner did not remove.
      lines: draftsFromStoredLines(invoice.lineItems) ?? [],
      invoiceDiscountText:
        typeof invoice.invoiceDiscountCents === 'number' && invoice.invoiceDiscountCents > 0
          ? centsToInputDollars(invoice.invoiceDiscountCents)
          : '',
      wasItemized: storedLines !== null,
      moneyEditable,
    });
  }

  async function saveEdit() {
    if (!editing || busy) return;

    const patch: UpdateInvoiceArgsPatch = {};
    // Only CHANGED fields go in the patch. Echoing an unchanged value back would
    // still stamp `updatedAt` and write an audit entry describing an edit that
    // did not happen.
    // #1609: a cleared number is caught here, beside Save, before the server's
    // refusal could surface as a raw banner at the top of the form.
    if (editing.invoiceNumber.trim() === '') {
      setEditError('An invoice needs a number. Type one, or put the old one back.');
      return;
    }
    if (editing.invoiceNumber !== invoice.invoiceNumber) patch.invoiceNumber = editing.invoiceNumber.trim();
    if (editing.date !== invoice.date) patch.date = editing.date.trim();
    // #1609: terms are a code from the picker. A non-custom code works out its
    // own due date on the server, so the due date is sent only for custom
    // terms or when the terms were left alone.
    const initialChoice = parseInvoiceTermsCode(invoice.termsCode) ?? KEPT_TERMS;
    const termsChanged = editing.termsChoice !== initialChoice && editing.termsChoice !== KEPT_TERMS;
    if (termsChanged) patch.termsCode = editing.termsChoice as InvoiceTermsCode;
    const dueDateFromTerms = termsChanged && editing.termsChoice !== 'custom';
    if (!dueDateFromTerms && editing.dueDate !== invoice.dueDate) patch.dueDate = editing.dueDate.trim();
    // #1593: the Enter path. Save is disabled while this holds, beside the field.
    const dueProblem = editDueOrderProblem(editing, invoice);
    if (dueProblem !== null) {
      setEditError(dueProblem);
      return;
    }
    // #1198: the four descriptive fields, compared against the SAME `?? ''`
    // baseline the form was seeded from, so a field the doc never had does not
    // read as changed when the operator left it empty. Sent as typed, like
    // `terms`; an emptied field is a real edit and is sent as ''.
    for (const key of ['kinfolkName', 'client', 'address', 'discount'] as const) {
      if (editing[key] === (invoice[key] ?? '')) continue;
      const limit = INVOICE_HEADER_TEXT_LIMITS[key];
      if (editing[key].length > limit.max) {
        setEditError(`${limit.label} cannot be more than ${limit.max} characters.`);
        return;
      }
      patch[key] = editing[key];
    }

    if (editing.moneyEditable) {
      const parsed = parseDraftLines(editing.lines, editing.invoiceDiscountText);
      if (parsed.error !== null) {
        setEditError(parsed.error);
        return;
      }
      // THE UN-ITEMIZED GUARD, mirrored on the client so a metadata-only edit
      // never becomes a money edit by accident. An invoice that was never
      // itemized and still has no lines sends NO `lineItems` key at all: sending
      // an empty array would tip `updateInvoice` into recomputing, and a real
      // $40 invoice would be rewritten to $0 because its due date was corrected.
      const touchedMoney = editing.wasItemized || parsed.lines!.length > 0;
      if (touchedMoney) {
        patch.lineItems = parsed.lines!;
        patch.invoiceDiscountCents = parsed.invoiceDiscountCents!;
      }
    }

    if (Object.keys(patch).length === 0) {
      setEditError('Nothing has changed yet.');
      return;
    }

    setBusy(true);
    setEditError(null);
    try {
      await updateInvoice(invoice._id, patch);
      // #1871: the new figures first, then the word that the save is done.
      const figuresShown = onEdited === undefined ? true : await onEdited().catch(() => false);
      setBusy(false);
      setEditing(null);
      setNoticeIncomplete(!figuresShown);
      setNotice(figuresShown ? 'Invoice updated.' : INVOICE_SAVED_FIGURES_PENDING);
      // A line-item edit recomputes the balance server-side, so the "Still owed"
      // figure in the payments panel is now describing the invoice as it was.
      reloadLedger();
    } catch (caught) {
      setBusy(false);
      // Surfaced verbatim. The server's refusals carry a `details.code` and a
      // sentence written for the operator (money locked by a recorded payment,
      // a discount larger than its line), and rewording them here would lose
      // exactly the part that says what to do next.
      setEditError(`Could not save: ${caught instanceof Error ? caught.message : 'Save failed'}`);
    }
  }

  async function confirmArchive() {
    if (!archivePrompt || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      if (archivePrompt.direction === 'restore') {
        const { notice } = await unarchiveInvoice(invoice._id);
        // #2168: a visit another invoice billed while this draft was archived
        // stays there, and the server's sentence says which.
        setNoticeIncomplete(notice !== '');
        setNotice(restoreNoticeText(notice));
      } else {
        const { releasedSessionIds } = await archiveInvoice(invoice._id);
        setNoticeIncomplete(false);
        setNotice(archiveNoticeText(releasedSessionIds.length, changeableQuote ? 'quote' : 'invoice'));
      }
      setBusy(false);
      setArchivePrompt(null);
    } catch (caught) {
      setBusy(false);
      const message = caught instanceof Error ? caught.message : 'Action failed';
      // #2090: money is still owed (the list was behind the server). Not a
      // failure: the prompt says why it cannot be archived and offers the
      // write-off. Decided on the refusal's code, never on its sentence.
      const owed = refusalOwedCentsOf(caught);
      if (refusalCodeOf(caught) === 'invoice_still_owing' && archivePrompt.direction === 'archive' && owed !== null) {
        setArchivePrompt({ direction: 'archive', owedCents: owed });
      } else {
        setArchivePrompt(null);
        // #2184: "Could not archive" / "Could not restore", never the
        // callable's name, and the server's own plain words after it.
        setActionError(
          `${failedToLead(archivePrompt.direction === 'archive' ? 'archiveInvoice' : 'unarchiveInvoice')}: ${plainFailureText(caught, message)}`,
        );
      }
    }
  }

  /**
   * #2090: write off what is left. The confirm named the household, the
   * invoice and this amount, and the server refuses if the balance has moved
   * since, naming the new figure, which the confirm then shows instead.
   */
  async function confirmWriteOff() {
    if (writeOffPrompt === null || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await writeOffInvoice(invoice._id, writeOffPrompt);
      setBusy(false);
      setWriteOffPrompt(null);
      setArchivePrompt(null);
      setNoticeIncomplete(false);
      setNotice(writeOffNoticeText(res.writtenOffCents));
      reloadLedger();
    } catch (caught) {
      setBusy(false);
      const message = caught instanceof Error ? caught.message : 'Write off failed';
      const owed = refusalOwedCentsOf(caught);
      if (refusalCodeOf(caught) === 'write_off_amount_changed' && owed !== null && owed > 0) {
        setWriteOffPrompt(owed);
        setActionError(message);
      } else {
        setWriteOffPrompt(null);
        setActionError(message);
      }
    }
  }
  /**
   * "Try again" on the open-payment-links line (#1113). Moves no money: it asks
   * Stripe to expire the sessions it refused to expire the first time. The
   * invoice is the live row, so the line rewrites itself when the server records
   * the new outcome; a failure that persists is said here as well, because the
   * reason on the line may not have changed.
   */
  async function retryCheckoutClose() {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = await retryInvoiceCheckoutClose(invoice._id);
      setBusy(false);
      if (result.failedCount > 0) {
        setNoticeIncomplete(true);
        setNotice('The open payment links still could not be closed. The reason is on the line above.');
      } else {
        setNoticeIncomplete(false);
        setNotice('Open payment links closed.');
      }
    } catch (caught) {
      setBusy(false);
      setActionError(
        `Could not retry: ${caught instanceof Error ? caught.message : 'Retry failed'}`,
      );
    }
  }
  async function downloadPdf() {
    if (busy || pdfBusy) return;
    setPdfBusy(true);
    setActionError(null);
    setPdfLink(null);
    // Open the tab NOW, inside the tap. Safari drops the click's user
    // activation at the first await and Chrome keeps it about 5 s, and a cold
    // render plus Storage upload can outlast both, so a tab opened after the
    // await is silently blocked. A null handle means the browser blocked even
    // this; the visible link below is then the way in.
    const win = window.open('', '_blank');
    if (win) {
      try {
        win.opener = null;
      } catch {
        // Cross-origin hardening is best effort.
      }
    }
    try {
      const pdfUrl = await generateInvoicePdf(invoice._id);
      setPdfBusy(false);
      setNoticeIncomplete(false);
      if (win && !win.closed) {
        win.location.href = pdfUrl;
        setPdfLink(null);
        setNotice('Invoice PDF opened in a new tab.');
      } else {
        // Blocked, or the operator closed the tab: never claim it opened.
        setPdfLink(pdfUrl);
        setNotice('Invoice PDF is ready. Your browser did not open it, so use the link below.');
      }
    } catch (caught) {
      if (win && !win.closed) win.close();
      setPdfBusy(false);
      setActionError(
        `Could not create: ${caught instanceof Error ? caught.message : 'PDF failed'}`,
      );
    }
  }
  /** #2088: turn the quote into a draft invoice, or withdraw it. Refusals are shown verbatim. */
  async function confirmQuoteAction() {
    if (quotePrompt === null || busy) return;
    const action = quotePrompt;
    setBusy(true);
    setActionError(null);
    try {
      if (action === 'convert') {
        await convertQuoteToInvoice(invoice._id);
        setNotice('Quote turned into a draft invoice. Send it with Review and send when it is ready.');
      } else {
        const { releasedSessionIds } = await withdrawQuote(invoice._id);
        setNotice(withdrawNoticeText(releasedSessionIds.length));
      }
      setNoticeIncomplete(false);
      setBusy(false);
      setQuotePrompt(null);
      reloadLedger();
    } catch (caught) {
      setBusy(false);
      setQuotePrompt(null);
      setActionError(
        `${action === 'convert' ? 'Could not turn it into an invoice' : 'Could not withdraw it'}: ${
          caught instanceof Error ? caught.message : 'Action failed'
        }`,
      );
    }
  }

  async function confirmResend() {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    const before = sendMarksOf(invoice as unknown as Record<string, unknown>);
    try {
      const resent = await resendQuote(invoice._id);
      setBusy(false);
      setResendPrompt(false);
      // #1507: an app-only send is not the green "Done". The quote is in the
      // household's notifications list, and nothing was emailed or texted, so
      // the words say so and the tone agrees with them.
      setNoticeIncomplete(resent.appOnly);
      setNotice(
        resent.appOnly
          ? `Quote sent again, in the app only. ${APP_ONLY_NOTE} The household can accept or decline it now.`
          : 'Quote sent again. The household can accept or decline it now.',
      );
    } catch (caught) {
      // #1567: no answer is not a refusal. Re-read the quote and say what
      // really happened before offering anything.
      if (phaseOfError(caught) === 'unknown') {
        await reportAfterSilence('resendQuote', caught, before);
        setResendPrompt(false);
        return;
      }
      setBusy(false);
      setResendPrompt(false);
      // Fail loud and verbatim: every refusal this callable makes names what to
      // do next (give it a new due date, send a reminder instead), and
      // paraphrasing it here would throw that away.
      setActionError(
        `Could not send: ${caught instanceof Error ? caught.message : 'Resend failed'}`,
      );
    }
  }

  /**
   * #1567: a send got no answer. The server may have finished it after the
   * client stopped listening, so the invoice is re-read from the server and the
   * panel reports what it shows (`lib/invoiceSendCheck.ts`), never "failed".
   * Leaves `busy` on through the re-read, so the button keeps its spinner.
   */
  async function reportAfterSilence(action: SendCheckAction, caught: unknown, before: ReturnType<typeof sendMarksOf>) {
    const seconds =
      caught instanceof CallableTimeoutError ? caught.seconds : Math.round(LONG_CALLABLE_TIMEOUT_MS / 1000);
    const after = await readInvoiceSendMarks(invoice._id);
    const outcome = sendOutcomeAfterSilence(action, seconds, before, after);
    setBusy(false);
    if (outcome.kind === 'sent') {
      setNoticeIncomplete(false);
      setNotice(outcome.message);
      setPending(null);
      return;
    }
    setSilenceTitle({ message: outcome.message, title: outcome.kind === 'not-sent' ? 'Not sent' : 'No answer' });
    setActionError(outcome.message);
  }
  async function confirmPending() {
    if (!meta || busy) return;
    setBusy(true);
    setActionError(null);
    // #1567: the marks each send leaves, as they stood when the button was
    // pressed, so a re-read after a silent send can tell whether it landed.
    const before = sendMarksOf(invoice as unknown as Record<string, unknown>);
    // #2297: the payments read after a failed Record, when one was made, so the
    // panel shows it rather than reading them a second time.
    let readAfterFailure: GetInvoiceLedgerResult | null = null;
    try {
      let outcome = meta.successMessage;
      // Set wherever an outcome sentence gets a clause saying part of this did
      // not happen. It drives the banner's tone below, so the colour and the
      // words can never disagree.
      let incomplete = false;

      if (meta.key === 'reminder') {
        const reminder = await sendInvoiceReminder(invoice._id);
        // Only a real time moves the fact. `null` means no reminder is on record,
        // which is what the panel already shows; it never blanks a stamp.
        if (reminder.lastReminderAtMs !== null) setLastReminderAt(reminder.lastReminderAtMs);
        // #1507: the flag moves only with a send this press made. A refusal
        // carries the earlier reminder's time and says nothing about its channels.
        if (reminder.sent) setLastReminderAppOnly(reminder.appOnly);
        outcome = reminderOutcomeMessage(reminder);
        // A refusal is not a failure (the household HAS been reminded), but it
        // is not "Done" either: nothing was sent by this press. Nor is an
        // app-only send (#1507): the sentence says no email or text went out,
        // and the banner's tone has to agree with it.
        if (!reminder.sent || reminder.appOnly) incomplete = true;
      } else if (meta.key === 'reviewSend') {
        const sent = await reviewAndSendDraftInvoice(invoice._id);
        // #1511: the invoice is in the household's notifications list and
        // nothing was emailed or texted, so "Draft sent." alone would read as
        // an email that does not exist.
        if (sent.appOnly) {
          outcome = quoteDraft
            ? `Quote sent in the app only. ${APP_ONLY_NOTE} The household can accept or decline it now.`
            : `Draft sent in the app only. ${APP_ONLY_NOTE}`;
          incomplete = true;
        }
      } else if (meta.key === 'markPaid') {
        const method = paidMethod.trim();
        const reference = paidReference.trim();
        const typed = paidAmount.trim();

        // Validated here rather than by the input's type, so the operator gets a
        // sentence instead of a silently-ignored keystroke. An unparseable
        // amount is refused outright: guessing at it would record real money
        // against a household.
        if (typed !== '') {
          const normalized = normalizeMoneyText(typed);
          const parsed = normalized === null || normalized === '' ? NaN : Number(normalized);
          if (!Number.isFinite(parsed) || parsed <= 0) {
            setBusy(false);
            setActionError(`"${typed}" is not an amount. Enter dollars, for example 20 or 20.50.`);
            return;
          }
        }
        // The tip and the fee, same rule and same reason. A blank box is zero;
        // a box with something unparseable in it is a refusal, because that is
        // a keystroke she meant and the panel would otherwise drop it silently.
        const tip = parseOptionalMoney(paidTip);
        if (tip === null) {
          setBusy(false);
          setActionError(`"${paidTip.trim()}" is not a tip. Enter dollars, for example 10 or 10.50.`);
          return;
        }
        const fee = parseOptionalMoney(paidFee);
        if (fee === null) {
          setBusy(false);
          setActionError(`"${paidFee.trim()}" is not a fee. Enter dollars, for example 2.71.`);
          return;
        }
        const typedTotal = parseOptionalMoney(paidTotal);
        if (typedTotal === null) {
          setBusy(false);
          setActionError(
            `"${paidTotal.trim()}" is not a payment amount. Enter dollars, for example 300 or 300.50.`,
          );
          return;
        }
        const credit = parseOptionalMoney(paidCredit);
        if (credit === null) {
          setBusy(false);
          setActionError(
            `"${paidCredit.trim()}" is not an amount of account credit. Enter dollars, for example 20 or 20.50, or leave it blank for none.`,
          );
          return;
        }
        // #988: WHERE THE MONEY GOES, checked before anything is written, so the
        // panel refuses a split that does not add up before sending it.
        // #2299: AMOUNT LEFT BLANK MEANS "PAY WHAT IS OWED", AND THE SERVER
        // DECIDES WHAT THAT IS. The panel sends the intent and only what she
        // typed; the server applies the balance its own transaction reads and
        // finishes the sum (a blank payment amount is applied + tip + credit,
        // a blank tip is the rest). Until #2281 a blank Amount meant this, and
        // the one-call panel then sent its own figure, which was $0 or an old
        // smaller sum when the payments had not loaded.
        const settleBalance = typed === '';
        // The split is checked against the balance on screen when there is
        // one, so a sum that does not add up is refused before it is sent.
        // With no balance here there is nothing to check a blank Amount
        // against, and the server's refusal says what is owed.
        const checked =
          settleBalance && balanceDueCents === null
            ? null
            : paymentSplit({
                paymentTotal: paidTotal,
                applied: typed,
                tip: paidTip,
                credit: paidCredit,
                fallbackApplied: invoice.amountDue,
                amountDueCents: balanceDueCents,
              });
        if (checked !== null && !checked.ok) {
          setBusy(false);
          setActionError(checked.error);
          // A blank Amount was checked against the balance on screen, which
          // the server would not use. Read the payments again, so an old
          // figure does not keep refusing a payment the server would take.
          if (settleBalance) reloadLedger();
          return;
        }
        if (checked !== null) {
          // #1975: refused or asked about before anything is sent.
          const feeError = feeOverPaymentError(Math.round(fee * 100), checked.paidCents);
          if (feeError !== null) {
            setBusy(false);
            setActionError(feeError);
            return;
          }
          if (tipNeedsConfirming(checked.tipCents, invoiceTotalCents) && bigTipConfirmedCents !== checked.tipCents) {
            setBusy(false);
            setActionError(BIG_TIP_UNCONFIRMED);
            return;
          }
        }
        if (checked === null && !settleBalance) {
          setBusy(false);
          setActionError('One of the amounts cannot be read.');
          return;
        }
        const creditCents = checked !== null ? checked.creditCents : Math.round(credit * 100);
        if (creditCents > 0 && !invoice.kinfolkId) {
          setBusy(false);
          setActionError('Account credit needs a household, and this invoice is not linked to one.');
          return;
        }
        // The tip that is sent. Amount typed: the split's tip, which is what
        // she typed, or the rest of the payment when blank, plus (#1566)
        // whatever of the amount collected was over the balance. Amount
        // blank: only the tip she typed, and 0 lets the server take the rest.
        const tipToSend = settleBalance ? tip : (checked?.tipCents ?? 0) / 100;
        // #1566: the invoice takes what it owes and no more. A typed amount over
        // the balance is applied at the balance; the rest went to the tip above.

        // #2269/#2230: ONE CALL, THE WHOLE PAYMENT. `recordPayment` with an
        // `apply` puts the applied part on the invoice, writes the invoice's
        // own payment row and the ledger row, gives any account credit and
        // sends the confirmation, in one server transaction that reads the
        // invoice and its payments itself. The desktop console records a
        // payment the same way. It replaced two calls, `markInvoicePaid` then
        // `recordPayment`: a reload between them left a paid invoice with no
        // ledger row and nobody told, and a refusal or failure now means
        // nothing at all was recorded.
        //
        // The applied part is what she typed, capped at the balance by
        // `paymentSplit`, or (#2299) "what is owed" when she left it blank. If
        // the balance moved since the panel loaded, a typed amount over it is
        // refused with what is owed now, and the panel shows that figure.
        const keys = ledgerKey.current!;
        const idempotencyKey = keys.keyFor(
          invoice._id,
          paymentFigures({
            amount: paidAmount,
            tip: paidTip,
            fee: paidFee,
            total: paidTotal,
            credit: paidCredit,
          }),
        );
        const appliedCents = checked?.appliedCents ?? 0;
        const request: Parameters<typeof recordPayment>[0] = {
          kinfolkId: invoice.kinfolkId,
          kinfolkName: invoice.kinfolkName,
          client: invoice.client,
          date: localDateIso(new Date()),
          paymentMethod: method,
          referenceNumber: reference,
          // THE WHOLE SUM THE CLIENT PAID, tip and any leftover included. The
          // invoice takes the applied part; this row is the transaction.
          // #2299: with Amount blank the panel does not know the applied part,
          // so a blank payment amount goes as 0 and the server adds it up.
          amount: typedTotal > 0 ? typedTotal : settleBalance ? 0 : (checked?.paidCents ?? 0) / 100,
          tip: tipToSend,
          fee,
          notes: paidNotes.trim(),
          // #988: the credit is the amount she entered, and nothing else.
          // `autoApply` only says whether there is one.
          autoApply: creditCents > 0,
          creditToAccountCents: creditCents,
          sendConfirmationEmail: paidSendConfirmation,
          invoiceId: invoice._id,
          invoiceNumber: invoice.invoiceNumber,
          apply: settleBalance
            ? { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, amount: 0, settleBalance: true }
            : { invoiceId: invoice._id, invoiceNumber: invoice.invoiceNumber, amount: appliedCents / 100 },
          idempotencyKey,
        };
        let ledgerRow: Awaited<ReturnType<typeof recordPayment>>;
        try {
          ledgerRow = await recordPayment(request);
        } catch (caught) {
          // #2297: A FAILED PRESS MAY HAVE LANDED. The SDK reports the same
          // error for a request that never arrived and for one whose write
          // committed and whose answer was lost. So before the button is
          // pressable again, the invoice's payments are read, and the row this
          // key writes is looked for. The button stays busy meanwhile.
          // A refusal from the server recorded nothing, so it is not checked.
          // Whatever the check finds, the key stays held: "not found" can be a
          // payment still committing, and only the same key keeps the next
          // press from recording it a second time.
          // #2516: the key's row exists and another sign-in recorded it (a key
          // kept on this device from that sign-in's press). That payment is
          // the one on record under the key: said so, and the key is let go.
          if (paymentKeyInUse(caught)) {
            keys.release();
            reloadLedger();
            setBusy(false);
            setNoticeIncomplete(true);
            setNotice(PAYMENT_EARLIER_ON_RECORD);
            setPending(null);
            return;
          }
          if (!paymentMayHaveLanded(caught)) throw caught;
          const check = await paymentLandedCheck(() => getInvoiceLedger(invoice._id), idempotencyKey);
          readAfterFailure = check.ledger;
          if (check.landed !== 'yes') throw caught;
          // It landed. The same key again is answered from the stored row, so
          // this asks for the first press's answer, and finishes any notice it
          // still owes, without recording anything a second time.
          try {
            ledgerRow = await recordPayment(request);
          } catch {
            keys.release();
            reloadLedger();
            setBusy(false);
            setNoticeIncomplete(true);
            setNotice(PAYMENT_LANDED_NO_ANSWER);
            setPending(null);
            return;
          }
        }
        // The server answered, so the key is let go: the next press of Record
        // is a new payment. A replay of a press made with other money, or in
        // an earlier opening, is that earlier payment's answer, not this
        // entry's, and the panel says so instead of reporting it as this one.
        // A replay carrying this press's own money is this press's row: an
        // earlier press under the key was refused or never arrived.
        const sameMoney = answerIsThisEntry(ledgerRow, {
          amountCents: request.amount > 0 || !settleBalance ? Math.round(request.amount * 100) : null,
          tipCents: settleBalance && tipToSend === 0 ? null : Math.round(tipToSend * 100),
          feeCents: Math.round(fee * 100),
          appliedCents: settleBalance ? null : appliedCents,
          creditCents,
        });
        if (keys.settle(ledgerRow.replayed === true, sameMoney) === 'earlier') {
          reloadLedger();
          setBusy(false);
          setNoticeIncomplete(true);
          setNotice(PAYMENT_EARLIER_ON_RECORD);
          setPending(null);
          return;
        }
        const res = ledgerRow.application;

        let ledgerNote = '';
        // #866: the server says WHY, so the note does not have to guess.
        // #1511: an app-only confirmation is in the household's notifications
        // list with nothing emailed or texted; it is neither "sent" nor "did
        // not go out", and it is read first so the next branch cannot call it
        // the latter.
        if (paidSendConfirmation && ledgerRow.confirmationAppOnly === true) {
          incomplete = true;
          ledgerNote += ` The confirmation reached the household in the app only. ${APP_ONLY_NOTE}`;
        } else if (paidSendConfirmation && !ledgerRow.confirmationEmailSent) {
          incomplete = true;
          ledgerNote += ledgerRow.householdNoPortalAccount
            ? ' The confirmation email did not go out: the household has no portal account. The payment itself is recorded.'
            : ' The confirmation email did not go out. The payment itself is recorded; let the household know another way.';
        }
        if (ledgerRow.officeNoticePending) {
          incomplete = true;
          ledgerNote +=
            ' The office copy of the payment notice did not go out, because the admin roster could not be read. The household copy is not affected.';
        }
        if (ledgerRow.creditedToAccountCents > 0) {
          ledgerNote += ` ${formatUsd(ledgerRow.creditedToAccountCents / 100)} has been added to the household's account credit. It stays there until you apply an amount to an invoice.`;
        }

        // WHAT THE SERVER SAYS HAPPENED, not what the button was called. The
        // whole defect this change fixes was a UI that reported "paid" for a
        // payment that paid off half the invoice.
        if (res === null) incomplete = true;
        // #2299: a blank Amount paid what the server found owing. When that is
        // not the figure this panel was showing, the sentence says how much
        // was recorded, so a different sum is never booked without a word.
        if (settleBalance && res !== null && balanceDueCents !== null && res.appliedCents !== balanceDueCents) {
          incomplete = true;
          ledgerNote += ` This invoice owed ${formatUsd(res.appliedCents / 100)}, not the ${formatUsd(balanceDueCents / 100)} shown here, so ${formatUsd(res.appliedCents / 100)} was applied to it.`;
        }
        outcome =
          (res === null
            ? 'Payment recorded. Open the invoice again to check what is still owed.'
            : res.state === 'partial'
              ? `Partial payment recorded. ${formatUsd(res.amountDueCents / 100)} is still owed, and the invoice stays open.`
              : res.state === 'overpaid'
                ? `Payment recorded and the invoice is settled. It was overpaid by ${formatUsd(res.overpaidCents / 100)}, which has not been turned into a credit; issue one if that is what the household is owed.`
                : 'Payment recorded. The invoice is paid in full.') + ledgerNote;

        // Both halves of the panel below now describe a stale invoice: the
        // payment just written is in neither list.
        reloadLedger();
      } else {
        const issued = await generateReceipt(invoice._id);
        // #1511: as for the draft send above.
        if (issued.appOnly) {
          outcome = `Receipt issued in the app only. ${APP_ONLY_NOTE}`;
          incomplete = true;
        }
      }

      setBusy(false);
      setNoticeIncomplete(incomplete);
      setNotice(outcome);
      setPending(null);
    } catch (caught) {
      const silentSend: SendCheckAction | null =
        meta.key === 'reviewSend' || meta.key === 'reminder' || meta.key === 'receipt' ? meta.key : null;
      if (silentSend !== null && phaseOfError(caught) === 'unknown') {
        await reportAfterSilence(silentSend, caught, before);
        return;
      }
      setBusy(false);
      setActionError(
        meta.key === 'markPaid' && blankAmountRefusedByOlderServer(caught, paidAmount, paidTotal)
          ? BLANK_AMOUNT_NOT_TAKEN
          : invoiceActionError(caught, meta.callableName),
      );
      if (meta.key === 'markPaid') {
        // #2299: a refused or failed payment may mean the balance moved since
        // the panel loaded. The server's figure is shown straight away when it
        // sent one, and the payments are read again either way, so the same
        // entry is not refused twice against an old figure.
        // #2297: when the failure was checked against the payments, that read
        // came after the failure and is what the panel shows.
        if (readAfterFailure !== null) {
          setLedger(readAfterFailure);
          setLedgerError(null);
          setLedgerLoading(false);
          setRefusedDueCents(null);
        } else {
          setRefusedDueCents(refusalAmountDueCents(caught));
          reloadLedger();
        }
      }
    }
  }

  // Stable across re-renders, see InvoiceCreate.tsx's identical note: Dialog's
  // focus-management effect keys off `onClose`'s identity, so a fresh inline
  // arrow here would re-grab focus onto the panel after every action's
  // re-render (each button click, each busy/notice/error state change).
  const handleDialogClose = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  // #2007: the tab names the open invoice by its number, over the list's
  // "Invoices". An invoice with no number leaves the tab on the screen name.
  const tabNumber = invoice.invoiceNumber.trim();
  useRecordTitle(tabNumber === '' ? null : `${docNoun} #${tabNumber}`);

  return (
    <Dialog
      title={invoice.invoiceNumber.trim() === '' ? `${docNoun} with no number` : `${docNoun} #${invoice.invoiceNumber}`}
      onClose={handleDialogClose}
      // #1972: Payment history is eight columns. In the standard 30rem panel
      // it overflowed on a desktop and Method was cut after one letter. The
      // wide panel holds every column; a phone is unchanged (`min(100%, ...)`)
      // and still scrolls the table inside its own box.
      size="wide"
    >
      <div className="invoice-detail">
        <div className="invoice-detail__summary">
          {/* #1955: the household name opens its kinfolk profile, as the
              KINFOLK link in a Schedule visit drawer does. An invoice with no
              household on file keeps the plain name. */}
          {householdId !== '' ? (
            <Link
              to="/directory/$kinfolkId"
              params={{ kinfolkId: householdId }}
              className="invoice-detail__household invoice-detail__household--link"
            >
              {household}
            </Link>
          ) : (
            <span className="invoice-detail__household">{household}</span>
          )}
          <span className={`invoices__chip invoices__chip--${info.cssClass}`}>{info.chipLabel}</span>
        </div>
        {(pastDue !== null || partial) && (
          <div className="invoice-detail__standing" data-testid="invoice-standing">
            {pastDue !== null && <p className="invoice-detail__standing-line">{pastDue}</p>}
            {partial && <p className="invoice-detail__standing-line">{partPaidLine(partial.paidCents, invoice.total)}</p>}
          </div>
        )}
        <dl className="invoice-detail__facts">
          <div className="invoice-detail__fact">
            <dt>Total</dt>
            <dd>{formatUsd(invoice.total)}</dd>
          </div>
          {partial && (
            <div className="invoice-detail__fact">
              <dt>Paid so far</dt>
              <dd>{formatUsd(partial.paidCents / 100)}</dd>
            </div>
          )}
          {writtenOffCents !== null && invoiceAppliedCents(invoice) > 0 && (
            <div className="invoice-detail__fact">
              <dt>Paid</dt>
              <dd>{formatCentsUsd(invoiceAppliedCents(invoice))}</dd>
            </div>
          )}
          {writtenOffCents !== null && (
            <div className="invoice-detail__fact" data-testid="written-off-fact">
              <dt>Written off</dt>
              <dd>{formatCentsUsd(writtenOffCents)}</dd>
            </div>
          )}
          <div className="invoice-detail__fact">
            <dt>{partial ? 'Still owed' : 'Amount due'}</dt>
            <dd>{formatUsd(invoice.amountDue)}</dd>
          </div>
          <div className="invoice-detail__fact">
            <dt>Due date</dt>
            <dd>
              {invoice.dueDate.trim() === '' ? 'not set' : invoice.dueDate}
              {/* #1570: a due date that names no day can never be overdue, so
                  the sheet says so beside it rather than letting it pass. */}
              {isUnreadableDueDate(invoice.dueDate) && (
                <span className="invoice-detail__due-unreadable"> (not a date this app can read, so it is never counted overdue)</span>
              )}
            </dd>
          </div>
          <div className="invoice-detail__fact">
            <dt>Last reminder</dt>
            <dd>{lastReminderLabel(lastReminderAt, undefined, lastReminderAppOnly, invoice.reminderHeldAtMs)}</dd>
          </div>
          <InvoiceBillingFacts invoice={invoice} />
        </dl>

        {/* FIRST OF THE BANNERS, above the disagreement one, because money that
            has left the balance outranks two figures that disagree on screen. */}
        {dispute !== null && <InvoiceDisputeBanner dispute={dispute} nowMs={nowMs} />}
        {/* WHETHER THE OPEN STRIPE PAYMENT LINKS WERE CLOSED (#1113). One line,
            and nothing at all when the invoice had no open link. The reason is
            Stripe's own sentence, kept verbatim. */}
        {checkoutClosure !== null &&
          (checkoutClosure.failed.length > 0 ? (
            <p className="invoice-detail__checkout" data-checkout-links="failed" role="alert">
              <span>
                {checkoutClosure.failed.length === 1
                  ? 'Could not close an open payment link'
                  : `Could not close ${checkoutClosure.failed.length} open payment links`}
                {`: ${checkoutClosure.failed[0]!.reason}`}
              </span>
              <GhostButton label="Try again" onClick={() => void retryCheckoutClose()} disabled={busy} />
            </p>
          ) : (
            <p
              className="invoice-detail__checkout"
              data-checkout-links="closed"
              title={
                state === 'written_off'
                  ? 'Stripe payment links that were still open when the balance was written off'
                  : state === 'cancelled'
                    ? 'Stripe payment links that were still open when this invoice was cancelled'
                    : 'Stripe payment links that were still open when this invoice was paid'
              }
            >
              {`Open payment links closed (${checkoutClosure.closedCount})`}
            </p>
          ))}
        {/* WHAT THE HOUSEHOLD SAID ABOUT THIS QUOTE. Before issue #385 they had
            no way to say anything: `quote.accepted` and `quote.denied` were two
            switches on the notification gate with nothing behind them, and a
            quote sat in this panel until an operator asked in person.
            The declined case is the one that needs saying out loud. A declined
            quote keeps `status: 'quote'` (cancelling it would be the operator
            withdrawing it, which is a different fact and not what happened), so
            without this banner the panel reads as a quote still out for an
            answer that has already come back. */}
        {quoteDecision !== null && (
          <Banner
            tone={quoteDecision === 'accepted' ? 'success' : 'info'}
            title={quoteDecision === 'accepted' ? 'Quote accepted' : 'Quote declined'}
          >
            {quoteDecision === 'accepted' ? (
              <p>
                {`The household accepted this quote${quoteDecidedLabel(invoice)}, so it is an invoice now and the balance above is owed. The figures are locked from here: they are what the household agreed to. Issue a new quote if the work has changed.`}
              </p>
            ) : (
              <p>
                {`The household declined this quote${quoteDecidedLabel(invoice)}. Nothing is owed and nothing has been cancelled. Edit it and send it back out, and they can answer the revised one; the quote number and everything on it stay as they are.`}
              </p>
            )}
          </Banner>
        )}

        {/* THE LINES-VERSUS-TOTAL DISAGREEMENT BANNER.
            It names BOTH figures and reconciles NEITHER. It does not pick a
            winner, does not re-derive the total for display, and does not write
            a correction: a silent repair to a money field is how this drift
            arises in the first place. The operator is the only one who knows
            which number is the true one, so the banner's whole job is to make
            sure they are looking at both. See lib/invoiceReconcile.ts. */}
        {totalCheck.disagrees && totalCheck.storedTotalCents !== null && (
          <Banner tone="error" title={INVOICE_TOTAL_MISMATCH_TITLE}>
            <p>
              {invoiceTotalMismatchText(
                totalCheck.derivedTotalCents,
                totalCheck.storedTotalCents,
                canEdit && moneyEditable,
              )}
            </p>
          </Banner>
        )}

        {archived && !notice && (
          <Banner tone="info" title="Archived" dismissible>
            {archivedQuoteBannerText(invoice) ??
              'This invoice is out of the working list and out of the outstanding and billed totals. It has not been deleted or cancelled, and the household can still see it.'}
          </Banner>
        )}

        {notice && (
          /* Tone follows the sentence. An action that settled the invoice but
             could not write the ledger row is not a green "Done", and the walk
             that produced mark 10 read the green before it read the words. */
          <Banner
            tone={noticeIncomplete ? 'warning' : 'success'}
            title={notice === INVOICE_SAVED_FIGURES_PENDING ? 'Saved' : noticeIncomplete ? 'Done, but not all of it' : 'Done'}
          >
            {notice}
            {pdfLink && (
              <>
                {' '}
                <a
                  href={pdfLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  download={invoice.invoiceNumber.trim() === '' ? 'invoice.pdf' : `invoice-${invoice.invoiceNumber.trim()}.pdf`}
                >
                  Open PDF
                </a>
              </>
            )}
          </Banner>
        )}
        {actionError && (
          <Banner
            tone="error"
            title={silenceTitle !== null && silenceTitle.message === actionError ? silenceTitle.title : 'Action failed'}
          >
            {actionError}
          </Banner>
        )}

        {/* THE ITEMIZATION, or an explicit statement that there isn't one.
            An invoice that was never itemized renders a SENTENCE, not an empty
            table: a table with a heading and no rows reads as "nothing was
            billed", which is a different and much worse claim than "nobody has
            broken this invoice down". Every invoice created before Task 5.1 is
            in that state, so this is the common branch, not the edge case. */}
        {editing === null && !linking && (
          storedLines === null ? (
            <p className="invoice-detail__no-lines">
              This invoice has no itemized breakdown. Its total was entered directly. Edit it to add
              line items.
            </p>
          ) : storedLines.length === 0 ? (
            <p className="invoice-detail__no-lines">
              This invoice is itemized as billing nothing: it has a breakdown, and the breakdown is
              empty.
            </p>
          ) : (
            <InvoiceLineItemsTable
              {...(isQuote ? { caption: 'What is quoted' } : {})}
              lines={storedLines}
              invoiceDiscountCents={invoice.invoiceDiscountCents ?? 0}
            />
          )
        )}

        {/* THE TWO PANELS THIS OVERLAY WENT WITHOUT: what has been paid against
            this invoice, and which visits it bills. Both come from
            `getInvoiceLedger`, and both follow the itemization for the same
            reason Android orders them that way: what was billed, then what came
            in, then the work behind it. Hidden mid-edit, like the itemization
            directly above, so the edit form is the only thing on screen. */}
        {editing === null && !linking && (
          <InvoiceLedgerPanels
            ledger={ledger}
            loading={ledgerLoading}
            error={ledgerError}
            onRetry={reloadLedger}
            // The SAME stored-state answer the action buttons below are built
            // from, so the empty payments state can never point an operator at
            // a control this invoice is not offering.
            canRecordPayment={allowed.includes('markPaid')}
          />
        )}

        {/* #1872: ACCOUNT CREDIT IS NEVER SPENT AUTOMATICALLY. It goes onto this
            invoice only here, as an amount she types and confirms. Offered where
            Record payment is offered (the same stored-state answer), so a draft,
            a quote, a paid invoice and an archived one never show it. Hidden
            while another confirm step is open, so one question is asked at a
            time. */}
        {editing === null && !linking && pending === null && !archived && allowed.includes('markPaid') && (
          <InvoiceApplyCredit
            invoiceId={invoice._id}
            invoiceNumber={invoice.invoiceNumber}
            kinfolkId={invoice.kinfolkId ?? ''}
            dueCents={balanceDueCents}
            onApplied={(_res, sentence) => {
              setActionError(null);
              setNoticeIncomplete(false);
              setNotice(sentence);
              reloadLedger();
            }}
          />
        )}

        {editing !== null ? (
          <div className="invoice-detail__edit">
            {!editing.moneyEditable && (
              <Banner tone="warning" title="Money is locked">
                A payment has already been recorded against this invoice, so its line items and
                discounts cannot change. The number, dates, terms, household, client, address and
                discount note can still be corrected.
              </Banner>
            )}

            <div className="invoice-detail__edit-fields">
              <label className="invoice-detail__field">
                <span className="invoice-detail__field-label">Invoice number</span>
                <input
                  className="invoice-detail__field-input"
                  value={editing.invoiceNumber}
                  onChange={(e) => setEditing({ ...editing, invoiceNumber: e.target.value })}
                  disabled={busy}
                  aria-label="Invoice number"
                />
              </label>
              <label className="invoice-detail__field">
                <span className="invoice-detail__field-label">Date</span>
                {/* A real date input, per the plan: the free-text field it
                    replaces let "Net 14" into a field the server parses as
                    YYYY-MM-DD and the list sorts on. */}
                <input
                  type="date"
                  className="invoice-detail__field-input"
                  value={editing.date}
                  onChange={(e) => setEditing({ ...editing, date: e.target.value })}
                  disabled={busy}
                  aria-label="Invoice date"
                />
              </label>
              <label className="invoice-detail__field">
                <span className="invoice-detail__field-label">Due date</span>
                <input
                  type="date"
                  className="invoice-detail__field-input"
                  value={editing.dueDate}
                  // #2509: typed beside rule terms, the terms become "A date I pick myself".
                  onChange={(e) => setEditing(withTypedDueDate(editing, e.target.value, invoice))}
                  // #1609: picked terms other than custom set the due date.
                  disabled={busy || termsSetDueDate(editing, invoice)}
                  aria-label="Invoice due date"
                  title={termsSetDueDate(editing, invoice) ? 'Worked out from the terms when you save' : undefined}
                  aria-invalid={editDueProblem !== null}
                  aria-describedby={editDueProblem !== null ? dueOrderErrorId : undefined}
                />
                {editDueProblem !== null && (
                  <span id={dueOrderErrorId} className="invoice-detail__field-error">
                    {editDueProblem}
                  </span>
                )}
              </label>
              <label className="invoice-detail__field">
                <span className="invoice-detail__field-label">Terms</span>
                {/* #1609: the same choices as New invoice, not free text. */}
                <select
                  className="invoice-detail__field-input"
                  value={editing.termsChoice}
                  onChange={(e) =>
                    setEditing(withPickedTerms(editing, e.target.value as EditDraft['termsChoice'], invoice))
                  }
                  disabled={busy}
                  aria-label="Invoice terms"
                >
                  {parseInvoiceTermsCode(invoice.termsCode) === null && (
                    <option value={KEPT_TERMS}>
                      {(invoice.terms ?? '').trim() === '' ? 'Not set' : `As stored: ${(invoice.terms ?? '').trim()}`}
                    </option>
                  )}
                  {invoiceTermsDefs().map((def) => (
                    <option key={def.code} value={def.code}>
                      {def.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="invoice-detail__field">
                <span className="invoice-detail__field-label">Household</span>
                <input
                  className="invoice-detail__field-input"
                  value={editing.kinfolkName}
                  onChange={(e) => setEditing({ ...editing, kinfolkName: e.target.value })}
                  disabled={busy}
                  aria-label="Invoice household name"
                />
              </label>
              <label className="invoice-detail__field">
                <span className="invoice-detail__field-label">Kinfolk</span>
                <input
                  className="invoice-detail__field-input"
                  value={editing.client}
                  onChange={(e) => setEditing({ ...editing, client: e.target.value })}
                  disabled={busy}
                  aria-label="Invoice Kinfolk"
                />
              </label>
              <label className="invoice-detail__field">
                <span className="invoice-detail__field-label">Address</span>
                <input
                  className="invoice-detail__field-input"
                  value={editing.address}
                  onChange={(e) => setEditing({ ...editing, address: e.target.value })}
                  disabled={busy}
                  aria-label="Invoice address"
                />
              </label>
              <label className="invoice-detail__field">
                {/* The LEGACY free-text discount, display-only. The money
                    discount is the "Invoice discount" field in the line-items
                    editor, so this one is named a note, never an amount. */}
                <span
                  className="invoice-detail__field-label"
                  title="Printed on the invoice as typed. It does not change the total."
                >
                  Discount note
                </span>
                <input
                  className="invoice-detail__field-input"
                  value={editing.discount}
                  onChange={(e) => setEditing({ ...editing, discount: e.target.value })}
                  disabled={busy}
                  aria-label="Invoice discount note"
                />
              </label>
            </div>

            {editing.moneyEditable && (
              <InvoiceLineItemsEditor
                drafts={editing.lines}
                onChange={(lines) => setEditing({ ...editing, lines })}
                invoiceDiscountText={editing.invoiceDiscountText}
                onInvoiceDiscountChange={(invoiceDiscountText) =>
                  setEditing({ ...editing, invoiceDiscountText })
                }
                disabled={busy}
              />
            )}

            {/* #1609: beside Save, where the eye is when it is pressed. At the
                top of the form it sat out of view of the button. */}
            {editError && (
              <Banner tone="error" title="Can't save">
                {editError}
              </Banner>
            )}
            <div className="invoice-detail__confirm-actions">
              <GhostButton label="Cancel" onClick={() => !busy && setEditing(null)} disabled={busy} />
              <PrimaryButton
                label={busy ? 'Saving…' : 'Save changes'}
                onClick={() => void saveEdit()}
                disabled={busy || editDueProblem !== null}
                busy={busy}
              />
            </div>
          </div>
        ) : linking ? (
          <InvoiceLinkVisitsEditor
            invoiceId={invoice._id}
            kinfolkId={invoice.kinfolkId}
            linkedIds={invoice.sessionIds}
            // #2091: a visit a line bills stays linked; Edit is where its line goes.
            billedIds={(invoice.lineItems ?? []).flatMap((l) => (l.sessionId ? [l.sessionId] : []))}
            linesEditable={moneyEditable}
            // Held in the overlay's own busy flag, so the overlay cannot be
            // closed while the save is in flight.
            onBusyChange={setBusy}
            onCancel={() => setLinking(false)}
            onSaved={(result) => {
              setLinking(false);
              setNotice(linkVisitsSavedText(result));
              // The visits panel is a one-shot fetch; the list's linked count
              // refreshes itself through the live invoices listener.
              reloadLedger();
            }}
          />
        ) : quotePrompt !== null ? (
          <div ref={revealConfirm} className="invoice-detail__confirm">
            <p className="invoice-detail__confirm-copy">{QUOTE_ACTION_COPY[quotePrompt].confirm}</p>
            {quotePrompt === 'convert' ? (
              <p className="invoice-detail__confirm-copy" data-testid="convert-quote-terms">
                {convertQuoteTermsLine(invoice)}
              </p>
            ) : null}
            <div className="invoice-detail__confirm-actions">
              <GhostButton label="Cancel" onClick={() => !busy && setQuotePrompt(null)} disabled={busy} />
              <PrimaryButton
                label={busy ? QUOTE_ACTION_COPY[quotePrompt].busy : QUOTE_ACTION_COPY[quotePrompt].label}
                onClick={() => void confirmQuoteAction()}
                disabled={busy}
                busy={busy}
              />
            </div>
          </div>
        ) : resendPrompt ? (
          <div ref={revealConfirm} className="invoice-detail__confirm">
            <p className="invoice-detail__confirm-copy">
              This sends the quote to the household again and clears the decline, so they can
              accept or decline the revised one. It is the SAME quote, keeping its number and its
              lines; nothing new is created. Send it now?
            </p>
            <div className="invoice-detail__confirm-actions">
              <GhostButton
                label="Cancel"
                onClick={() => !busy && setResendPrompt(false)}
                disabled={busy}
              />
              <PrimaryButton
                label={busy ? 'Sending…' : 'Send quote again'}
                onClick={() => void confirmResend()}
                disabled={busy}
                busy={busy}
              />
            </div>
          </div>
        ) : writeOffPrompt !== null ? (
          <div ref={revealConfirm} className="invoice-detail__confirm" data-testid="write-off-confirm">
            <p className="invoice-detail__confirm-copy">
              {writeOffConfirmText(household, invoice.invoiceNumber, writeOffPrompt)}
            </p>
            <div className="invoice-detail__confirm-actions">
              <GhostButton label="Cancel" onClick={() => !busy && setWriteOffPrompt(null)} disabled={busy} />
              <PrimaryButton
                label={busy ? 'Writing off…' : `Write off ${formatCentsUsd(writeOffPrompt)}`}
                onClick={() => void confirmWriteOff()}
                disabled={busy}
                busy={busy}
              />
            </div>
          </div>
        ) : archivePrompt && archivePrompt.direction === 'archive' && archivePrompt.owedCents !== null ? (
          /* #2090: archiving is tidying, and this invoice still has money owed.
             Not a failure: the reason, and the two ways forward. */
          <div ref={revealConfirm} className="invoice-detail__confirm" data-testid="archive-owed">
            <p className="invoice-detail__confirm-copy">{cannotArchiveOwedText(archivePrompt.owedCents)}</p>
            <div className="invoice-detail__confirm-actions">
              <GhostButton label="Close" onClick={() => setArchivePrompt(null)} disabled={busy} />
              <PrimaryButton
                label="Write off balance"
                onClick={() => {
                  setWriteOffPrompt(archivePrompt.owedCents);
                  setArchivePrompt(null);
                }}
                disabled={busy}
              />
            </div>
          </div>
        ) : archivePrompt ? (
          <div ref={revealConfirm} className="invoice-detail__confirm">
            <p className="invoice-detail__confirm-copy">
              {archivePrompt.direction === 'restore'
                ? (quoteRestoreConfirmText(invoice) ??
                  'This puts the invoice back into the working list and back into the outstanding and billed totals. Continue?')
                : changeableQuote
                  ? 'This takes the quote out of the working list. The household no longer sees it and cannot answer it, and the visits it holds go back on the not yet invoiced list. It is not deleted, and Restore brings it back. Continue?'
                  : 'This takes the invoice out of the working list and out of the billed totals. It is not deleted or cancelled, and Restore brings it back. Continue?'}
            </p>
            <div className="invoice-detail__confirm-actions">
              <GhostButton
                label="Cancel"
                onClick={() => !busy && setArchivePrompt(null)}
                disabled={busy}
              />
              <PrimaryButton
                label={
                  busy ? 'Working…' : archivePrompt.direction === 'restore' ? 'Restore invoice' : 'Archive invoice'
                }
                onClick={() => void confirmArchive()}
                disabled={busy}
                busy={busy}
              />
            </div>
          </div>
        ) : meta ? (
          <div ref={revealConfirm} className="invoice-detail__confirm">
            <p className="invoice-detail__confirm-copy">{meta.confirmCopy}</p>
            {/* #1609: which person, and which channel, before the press. */}
            {(meta.key === 'reminder' || meta.key === 'reviewSend') && (
              <p className="invoice-detail__confirm-copy" role="status" data-testid="notice-preview">
                {noticePreview === null
                  ? 'Checking who this reaches…'
                  : noticePreview.kind === 'error'
                    ? `Couldn't check who this reaches: ${noticePreview.message}`
                    : noticePreviewSentence(noticePreview.result)}
              </p>
            )}
            {meta.key === 'markPaid' && (
              <div className="invoice-detail__confirm-fields">
                {/* UNCHANGED, and still the first field. It is what comes off
                    this invoice's balance, and leaving it blank still means
                    "settle the rest". Everything added beside it is optional. */}
                <label className="invoice-detail__field">
                  <span className="invoice-detail__field-label">Amount collected</span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    placeholder={
                      balanceDueCents !== null ? (balanceDueCents / 100).toFixed(2) : 'what this invoice owes'
                    }
                    inputMode="decimal"
                    disabled={busy}
                    aria-label="Amount collected in dollars"
                    aria-invalid={boxProblems.amount !== undefined}
                    aria-describedby={boxProblems.amount !== undefined ? `${paymentBoxErrorId}-amount` : undefined}
                  />
                  {boxProblems.amount !== undefined && (
                    <span id={`${paymentBoxErrorId}-amount`} className="invoice-detail__field-error">
                      {boxProblems.amount}
                    </span>
                  )}
                </label>
                <label className="invoice-detail__field">
                  <span className="invoice-detail__field-label">Tip</span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidTip}
                    onChange={(e) => setPaidTip(e.target.value)}
                    placeholder="the rest of the payment"
                    inputMode="decimal"
                    disabled={busy}
                    aria-label="Tip in dollars, before any processor fee"
                    aria-invalid={boxProblems.tip !== undefined}
                    aria-describedby={boxProblems.tip !== undefined ? `${paymentBoxErrorId}-tip` : undefined}
                  />
                  {boxProblems.tip !== undefined && (
                    <span id={`${paymentBoxErrorId}-tip`} className="invoice-detail__field-error">
                      {boxProblems.tip}
                    </span>
                  )}
                </label>
                <label className="invoice-detail__field">
                  <span className="invoice-detail__field-label">Fees, optional</span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidFee}
                    onChange={(e) => setPaidFee(e.target.value)}
                    placeholder="0.00"
                    inputMode="decimal"
                    disabled={busy}
                    aria-label="Processor fee in dollars"
                    aria-invalid={boxProblems.fee !== undefined}
                    aria-describedby={boxProblems.fee !== undefined ? `${paymentBoxErrorId}-fee` : undefined}
                  />
                  {boxProblems.fee !== undefined && (
                    <span id={`${paymentBoxErrorId}-fee`} className="invoice-detail__field-error">
                      {boxProblems.fee}
                    </span>
                  )}
                </label>
                <label className="invoice-detail__field">
                  <span className="invoice-detail__field-label">
                    Payment amount, if more than the above
                  </span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidTotal}
                    onChange={(e) => setPaidTotal(e.target.value)}
                    placeholder="collected plus tip and credit"
                    inputMode="decimal"
                    disabled={busy}
                    aria-label="Total payment amount in dollars"
                    aria-invalid={boxProblems.total !== undefined}
                    aria-describedby={boxProblems.total !== undefined ? `${paymentBoxErrorId}-total` : undefined}
                  />
                  {boxProblems.total !== undefined && (
                    <span id={`${paymentBoxErrorId}-total`} className="invoice-detail__field-error">
                      {boxProblems.total}
                    </span>
                  )}
                </label>
                <label className="invoice-detail__field">
                  <span className="invoice-detail__field-label">Leave as account credit</span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidCredit}
                    onChange={(e) => setPaidCredit(e.target.value)}
                    placeholder="0.00"
                    inputMode="decimal"
                    disabled={busy}
                    aria-label="Leave as account credit in dollars"
                    aria-invalid={boxProblems.credit !== undefined}
                    aria-describedby={boxProblems.credit !== undefined ? `${paymentBoxErrorId}-credit` : undefined}
                  />
                  {boxProblems.credit !== undefined && (
                    <span id={`${paymentBoxErrorId}-credit`} className="invoice-detail__field-error">
                      {boxProblems.credit}
                    </span>
                  )}
                </label>
                <label className="invoice-detail__field">
                  <span className="invoice-detail__field-label">Method, optional</span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidMethod}
                    onChange={(e) => setPaidMethod(e.target.value)}
                    placeholder="check, cash, venmo…"
                    disabled={busy}
                    aria-label="Payment method"
                  />
                </label>
                <label className="invoice-detail__field">
                  <span className="invoice-detail__field-label">Reference, optional</span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidReference}
                    onChange={(e) => setPaidReference(e.target.value)}
                    placeholder="confirmation / check number"
                    disabled={busy}
                    aria-label="Payment reference"
                  />
                </label>
                <label className="invoice-detail__field invoice-detail__field--wide">
                  <span className="invoice-detail__field-label">Notes, staff only</span>
                  <input
                    className="invoice-detail__field-input"
                    value={paidNotes}
                    onChange={(e) => setPaidNotes(e.target.value)}
                    placeholder="not shown to the household"
                    disabled={busy}
                    aria-label="Staff-only notes on this payment"
                  />
                </label>
                {/* #988: WHERE THE MONEY GOES, live, before Save. The tip is
                    what is left after the applied part and any credit she
                    chose; the fee comes out of the tip, not out of the bill. */}
                <p className="invoice-detail__unapplied" role="status" aria-label="Where this payment goes">
                  {blankAmountNoBalance ? (
                    <span className="invoice-detail__unapplied-unknown">{BLANK_AMOUNT_BALANCE_UNKNOWN}</span>
                  ) : split === null ? (
                    <span className="invoice-detail__unapplied-unknown">{paymentNotYetSentence(boxProblems)}</span>
                  ) : !split.ok ? (
                    <span className="invoice-detail__unapplied-unknown">{split.error}</span>
                  ) : splitFeeError !== null ? (
                    <span className="invoice-detail__unapplied-unknown">{splitFeeError}</span>
                  ) : (
                    <>
                      <span className="invoice-detail__unapplied-label">
                        {formatUsd(split.paidCents / 100)} paid
                      </span>
                      <span className="invoice-detail__unapplied-note">
                        {formatUsd(split.appliedCents / 100)} to this invoice,{' '}
                        {formatUsd(split.tipCents / 100)} tip
                        {feeClause(splitFeeCents, split.tipCents)}
                        , {formatUsd(split.creditCents / 100)} account credit.
                        {creditOnTopNote(split.creditCents, split.appliedCents + split.overCents, paidTotal.trim() !== '')}
                        {/* #1566: said out loud when the amount typed was over
                            the balance, so the cap is never a surprise. */}
                        {split.overCents > 0
                          ? ` The invoice owes ${formatUsd(split.appliedCents / 100)}, so the ${formatUsd(split.overCents / 100)} over it is tip.`
                          : ''}
                      </span>
                    </>
                  )}
                </p>
                {bigTip && split !== null && split.ok && invoiceTotalCents !== null && (
                  <label className="invoice-detail__check">
                    <input
                      type="checkbox"
                      checked={bigTipConfirmedCents === split.tipCents}
                      onChange={(e) => setBigTipConfirmedCents(e.target.checked ? split.tipCents : null)}
                      disabled={busy}
                    />
                    <span>{bigTipConfirmLabel(split.tipCents, invoiceTotalCents)}</span>
                  </label>
                )}
                <label className="invoice-detail__check">
                  <input
                    type="checkbox"
                    checked={paidSendConfirmation}
                    onChange={(e) => setPaidSendConfirmation(e.target.checked)}
                    disabled={busy}
                  />
                  <span>Send a confirmation email to the household</span>
                </label>
              </div>
            )}
            <div className="invoice-detail__confirm-actions">
              <GhostButton label="Cancel" onClick={cancelPending} disabled={busy} />
              <PrimaryButton
                label={busy ? meta.busyLabel : meta.confirmLabel}
                onClick={() => void confirmPending()}
                disabled={busy}
                busy={busy}
              />
            </div>
          </div>
        ) : (
          <div className="invoice-detail__actions">
            {available.length === 0 && changeableQuote ? null : available.length === 0 ? (
              <p className="invoice-detail__no-actions">
                {state === null
                  ? // The deliberate fail-soft for a doc with no recognizable
                    // state stamp (impossible per ADR-0002): say so, offer
                    // nothing, and never guess a state from the money fields.
                    'This invoice carries no recognized state, so no collection actions are offered.'
                  : isQuote
                    ? 'A quote has no collection actions: nothing is owed on it.'
                    : `No collection actions for a ${info.label.toLowerCase()} invoice.`}
              </p>
            ) : (
              available.map((a) => (
                <GhostButton key={a.key} label={a.label} onClick={() => startAction(a.key)} />
              ))
            )}
            {/* Edit is offered per the STORED editScope, purely so the operator
                is not handed a control the server will reject. The server is the
                enforcement; a refusal that gets through comes back with a code
                and a sentence, and is shown verbatim above. */}
            {canEdit && <GhostButton label="Edit" onClick={startEditing} />}
            {/* Offered in every state, as on Android and desktop: the callable
                does not gate linking on editScope, since attributing work to a
                bill moves no money. Not on an archived invoice (#2168). */}
            {!archived && <GhostButton label="Link visits" onClick={startLinking} />}
            <GhostButton
              label={pdfBusy ? 'Making PDF…' : 'Download PDF'}
              onClick={() => void downloadPdf()}
              disabled={busy || pdfBusy}
            />
            {/* THE WAY OUT OF A DECLINE (issue #448). Offered only when the
                household has actually said no: one still waiting for an answer
                has nothing to revive (and no reminder: a quote is not a bill), and an
                accepted one is agreed and frozen. Like Edit, this is an
                affordance, not the enforcement — the server refuses the other
                two by name and the refusal is shown verbatim above. */}
            {quoteDecision === 'denied' && (
              <GhostButton label="Revise and resend" onClick={() => setResendPrompt(true)} />
            )}
            {/* #2088: once a quote exists the office can turn it into an
                invoice or withdraw it. The server refuses an accepted or an
                archived quote by name either way. */}
            {changeableQuote && (
              <GhostButton label={QUOTE_ACTION_COPY.convert.label} onClick={() => setQuotePrompt('convert')} />
            )}
            {/* #2358: a quote with a payment on it is never withdrawn. Shown,
                held, and saying why. */}
            {changeableQuote && withdrawHeld !== null && (
              <HeldButton label={QUOTE_ACTION_COPY.withdraw.label} reason={withdrawHeld} />
            )}
            {changeableQuote && withdrawHeld === null && (
              <GhostButton label={QUOTE_ACTION_COPY.withdraw.label} onClick={() => setQuotePrompt('withdraw')} />
            )}
            {/* Archive is deliberately NOT part of the state-driven action
                matrix. That matrix answers "what can be done about the money",
                and archiving is orthogonal to it: an invoice in any state can be
                taken out of the working list. */}
            {/* #2090: the owner gives up what is left, behind its own confirm. */}
            {owedCents !== null && (
              <GhostButton label="Write off balance" onClick={() => setWriteOffPrompt(owedCents)} />
            )}
            <GhostButton
              label={archived ? 'Restore' : 'Archive'}
              onClick={() =>
                setArchivePrompt({
                  direction: archived ? 'restore' : 'archive',
                  owedCents: archived ? null : owedCents,
                })
              }
            />
          </div>
        )}
      </div>
    </Dialog>
  );
}
