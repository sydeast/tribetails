import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapCallable } from '../lib/wrapCallable';
import { refuseAuntie } from '../lib/staffGate';
import { requireBillingActor } from '../lib/memberGate';
import { TRIBETAILS_CORS } from '../lib/cors';
import { invoiceStateStampOf } from '../lib/invoiceStateStamp';
import { validateResponse } from '../lib/callableResponse';
import { InvoiceStateSchema, OkSchema } from '../lib/invoiceResponseSchema';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
// #1005: money notices go to a member with billing access, not the last-synced account.
import { resolveBillingRecipientUid } from '../lib/resolveBillingRecipientUid';
import { enqueueNotification } from '../notifications/dispatcher';
import { readAcceptClaims, readDeclineRelease, stageSessionLinks } from '../lib/invoiceSessionLinks';
import { isArchived } from '../lib/invoiceArchive';
import { quoteDecisionOf, type QuoteDecision } from '../lib/quoteDecision';
import {
  billIssueFields,
  businessToday,
  readInvoiceTermsSettings,
  readVisitStartTimes,
} from '../lib/invoiceCreateFields';

/**
 * THE TWO ENDS OF A QUOTE'S LIFE. `admin/createQuote.ts` mints one; these two
 * callables are how the household answers it.
 *
 * Until now they did not exist. The catalog carried `quote.accepted` and
 * `quote.denied` as two switches on the notification gate, `createQuote`'s
 * header asserted that "accept/deny are already handled elsewhere", and
 * `docs/notification_audit.md` named `onInvoicesWrite.ts` as the emitter. All
 * three were wrong in the same direction: no code anywhere emitted either key,
 * and a household had no way to answer a quote at all. Issue #385.
 *
 * WHAT A DECISION DOES TO THE DOC. A quote is not a separate model, it is an
 * invoice in QUOTE status, so the decision is recorded on the invoice:
 *
 *   quoteDecision      'accepted' | 'denied'  — what the household said
 *   quoteDecidedAt     server timestamp       — when they said it
 *   quoteDecidedByUid  the deciding member    — who said it
 *
 * ACCEPT ALSO RE-STAMPS THE STATE. An accepted quote stops being a proposal and
 * becomes a bill, so `status`/`invoiceStatus` move off 'quote' and the Invoice
 * State Classifier (ADR-0002) re-reads the doc: an ordinary quote with a
 * balance lands on 'open', which is precisely what makes the portal's Pay
 * button appear (`payable = status === 'open' && amountDue > 0`) with no client
 * change at all. A quote billed at nothing lands on 'zero'. The classifier
 * decides; this file does not hand-pick the resulting state.
 *
 * #2156: THE VISITS. A quote holds its visits from the day it is made, so a
 * DECLINE puts them back on the un-invoiced list in the same transaction, and
 * an ACCEPT keeps them: the quote is now the invoice that bills them.
 *
 * DENY DOES NOT RE-STAMP. A declined quote keeps `status: 'quote'`, and that is a
 * deliberate call rather than an omission. `cancelled` in this codebase means
 * the OPERATOR withdrew a bill; the household saying no is a different fact and
 * the office needs to tell the two apart. It also matters to the household:
 * `getMyInvoices` puts a cancelled invoice in no bucket at all, so cancelling
 * here would delete the quote off their screen the instant they pressed
 * Decline, and the detail route they are standing on would answer "we couldn't
 * find that invoice" as the result of their own action. The quote stays where
 * it is, marked with what they decided.
 *
 * A DECISION IS TERMINAL. Neither callable will overwrite the other's, and
 * neither will repeat its own — the guards below refuse with
 * `failed-precondition`. Reviving a declined quote is not an edit, it is a new
 * quote through `createQuote`, which is the path that notifies the household
 * that something new is waiting for them.
 *
 * CONCURRENCY. Guard and write run inside ONE transaction that re-reads
 * `quoteDecision`, exactly as `redeemCredit` claims a credit: two Accept taps
 * racing each other cannot both pass, because the second re-reads the committed
 * decision and fails.
 */

/**
 * THE REQUEST AND RESPONSE SHAPES (ADR-0001 step W3-1). The two callables take
 * and return the same fields, and they still get FOUR schemas rather than two
 * shared ones: the codegen keys its generated types on schema IDENTITY, so a
 * shared object would emit `AcceptQuoteArgs` and then leave `denyQuote` with no
 * type at all for its clients to import. Built by a factory so the two copies
 * cannot drift into disagreeing about what a decision is.
 *
 * `status` on the result is the STAMPED state the decision left behind, read
 * back out of the transaction that wrote it, so a client can render the outcome
 * without a second round trip. After an accept it is normally 'open'; after a
 * decline it is 'quote', which is not a no-op — the doc now carries the
 * decision beside it.
 */
function decisionArgs() {
  return z.object({
    invoiceId: z.string().min(1),
    /** The household, when the caller belongs to more than one. */
    kinfolkId: z.string().optional(),
  });
}

function decisionResult() {
  return z
    .object({
      ok: OkSchema,
      /** Echoed so a caller can pair the answer with the row it came from. */
      invoiceId: z.string().min(1),
      /** The Invoice State Stamp this decision wrote. */
      status: InvoiceStateSchema,
    })
    .strict();
}

export const AcceptQuoteArgs = decisionArgs();
export const AcceptQuoteResult = decisionResult();
export const DenyQuoteArgs = decisionArgs();
export const DenyQuoteResult = decisionResult();

type DecisionResultShape = z.infer<ReturnType<typeof decisionResult>>;

/** Refusal codes clients branch on. The message is what a person reads. */
export type QuoteDecisionCode =
  | 'quote_not_a_quote'
  | 'quote_already_decided'
  | 'quote_not_found'
  | 'quote_withdrawn'
  | 'quote_archived';

/** The words for a quote the household may not see (#2087), the same as for one that does not exist. */
export const QUOTE_NOT_FOUND_MESSAGE = 'Quote not found.';

/**
 * Why a quote cannot be decided, or null when it can.
 *
 * PURE, and separately tested: every branch here is a sentence a household
 * reads on their own screen, and an older installed app shows it as it comes.
 *
 * In this order, because each earlier one is the truer sentence:
 *
 *   - #2087 / #1906: any unsent draft (a quote saved unsent, one turned into
 *     an invoice not sent yet, or an ordinary draft invoice) is the office's
 *     alone, and is answered exactly as a quote that does not exist
 *     (`quote_not_found`, which the caller raises as `not-found`), so a guessed
 *     id learns nothing;
 *   - #2195: an archived quote cannot be answered until it is restored;
 *   - #2088: a withdrawn quote is cancelled, with nothing left to answer;
 *   - an answered quote keeps its answer; anything else is not a quote.
 *
 * #2088 (operator ruling 2026-11-12): a quote does not expire, so there is no
 * date check here any more.
 */
export function quoteDecisionRefusal(doc: Record<string, unknown>): { code: QuoteDecisionCode; message: string } | null {
  const rawStatus = doc['status'] ?? doc['invoiceStatus'];
  const status = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : '';
  const existing = quoteDecisionOf(doc['quoteDecision']);

  if (status === 'draft') {
    return { code: 'quote_not_found', message: QUOTE_NOT_FOUND_MESSAGE };
  }
  if (isArchived(doc) && status === 'quote') {
    return {
      code: 'quote_archived',
      message: 'This quote is not open for an answer right now. Ask your Auntie about it.',
    };
  }
  if (status === 'cancelled' && doc['quoteWithdrawnAt'] != null) {
    return {
      code: 'quote_withdrawn',
      message: 'Your Auntie withdrew this quote, so there is nothing to answer. Ask your Auntie if you still want the work.',
    };
  }
  if (existing !== null) {
    return {
      code: 'quote_already_decided',
      message:
        existing === 'accepted'
          ? 'This quote has already been accepted. Your Auntie has it and will be in touch.'
          : 'This quote has already been declined. Ask your Auntie for a fresh one if you have changed your mind.',
    };
  }
  if (status !== 'quote') {
    return {
      code: 'quote_not_a_quote',
      message: 'This is an invoice, not a quote, so there is nothing here to accept or decline.',
    };
  }
  return null;
}

/** The refusal as the callable raises it: a hidden quote is `not-found`, the rest `failed-precondition`. */
function refusalError(refusal: { code: QuoteDecisionCode; message: string }): HttpsError {
  return new HttpsError(refusal.code === 'quote_not_found' ? 'not-found' : 'failed-precondition', refusal.message, {
    code: refusal.code,
  });
}

interface DecisionOutcome {
  invoiceId: string;
  kinfolkId: string;
  status: z.infer<typeof InvoiceStateSchema>;
  invoiceNumber: string;
  /**
   * Which round of the quote this decision answers: how many times the office
   * had resent it. A decline, a resend and a second decline are two different
   * answers, and this is what keeps their notifications apart (#832).
   */
  round: number;
  /** #2156: the visits accepting claimed (a quote made before quotes held their visits). */
  sessionsLinked: string[];
  /** #2156: the visits declining put back on the un-invoiced list. */
  sessionsReleased: string[];
}

/**
 * The shared body of both callables. `decision` is the only thing that differs
 * before the write; after it, the audit event and the notification key differ
 * too, and both are named here rather than in two near-identical files.
 */
async function decideQuote(
  req: CallableRequest<unknown>,
  decision: QuoteDecision,
  functionName: 'acceptQuote' | 'denyQuote',
): Promise<DecisionResultShape> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  // #984: money. An Auntie is refused here by role, not by her tribe count.
  refuseAuntie(req.auth, functionName);
  const args = (decision === 'accepted' ? AcceptQuoteArgs : DenyQuoteArgs).parse(req.data);

  const firestore = db();
  const clientSnap = await firestore.collection('clients').doc(uid).get();
  const allowed: string[] = (clientSnap.data()?.kinfolkIds ?? []) as string[];
  if (allowed.length === 0) throw new HttpsError('failed-precondition', 'No tribes linked.');

  const invoiceRef = firestore.collection('invoices').doc(args.invoiceId);
  const invoiceSnap = await invoiceRef.get();
  if (!invoiceSnap.exists) throw new HttpsError('not-found', QUOTE_NOT_FOUND_MESSAGE);
  const inv = invoiceSnap.data() as Record<string, unknown>;

  const invKinfolkId = typeof inv['kinfolkId'] === 'string' ? (inv['kinfolkId'] as string) : null;
  if (!invKinfolkId) throw new HttpsError('failed-precondition', 'Quote not linked to a tribe.');
  if (!allowed.includes(invKinfolkId)) {
    throw new HttpsError('permission-denied', 'This quote belongs to another household.');
  }
  // #2087: a quote the household may not see is answered as a missing one
  // before anything else is read about the caller.
  const hidden = quoteDecisionRefusal(inv);
  if (hidden?.code === 'quote_not_found') throw refusalError(hidden);
  // Same gate the money paths use. D-2026-09-28-BILLING-ACCESS-PAYS: answering
  // a quote commits the household to a bill, so it takes billing access: the
  // PRIMARY, or a SECONDARY the PRIMARY granted `billing_full`.
  const member = await requireBillingActor(uid, invKinfolkId, req.auth?.token?.admin === true, functionName);

  // #1039: WHO GETS NAMED. `member.displayName` is the member-model record
  // (present for every account created since the member model, PRIMARY or
  // SECONDARY alike). `requireBillingActor` returns null for the two cases
  // that predate it — a legacy single-primary account with no member doc, and
  // the operator bypass — so `clientSnap` (already fetched above) is the
  // fallback for the first of those. Neither is guaranteed a name; `null`
  // here is a real, expected outcome, not a bug, and every reader of
  // `quoteDecidedByName` (the screens, the notification) already has to
  // handle a missing name, because quotes answered before #1039 never got
  // one and nothing backfills them.
  const actorDisplayName = (
    member?.displayName ||
    (clientSnap.data() as { displayName?: string } | undefined)?.displayName ||
    ''
  ).trim();
  // First name only: the wording this whole feature exists for is "Sam
  // accepted the quote", not "Sam Alicia Rivera-Torres accepted the quote".
  const actorFirstName = actorDisplayName ? actorDisplayName.split(/\s+/)[0] : null;

  // #2246: an accepted quote is a bill from today, due by the Business
  // Settings Payment terms; the settings are read once, outside the transaction.
  const termsSettings = decision === 'accepted' ? await readInvoiceTermsSettings(firestore) : null;
  const outcome = await firestore.runTransaction(async (tx): Promise<DecisionOutcome> => {
    const snap = await tx.get(invoiceRef);
    if (!snap.exists) throw new HttpsError('not-found', QUOTE_NOT_FOUND_MESSAGE);
    const txInv = snap.data() as Record<string, unknown>;

    // ATOMIC guard: re-read inside the transaction, written inside the same
    // transaction, so a concurrent second decision re-reads this one and fails.
    // #2088 / #2195: the same holds for the office. A withdraw, an archive or a
    // turn into an invoice racing this answer either commits first, and this
    // re-run reads it and refuses, or commits second and re-reads the answer.
    const refusal = quoteDecisionRefusal(txInv);
    if (refusal) throw refusalError(refusal);

    // #2156: THE VISITS MOVE WITH THE ANSWER, in this same transaction and
    // read before the write. A quote holds its visits from the day it is made:
    // declining puts every one back on the un-invoiced list, and accepting
    // keeps them, because the quote is now the invoice that bills them (see
    // lib/invoiceSessionLinks.ts). An accept that would bill a visit twice is
    // refused here, with nothing written.
    const visits =
      decision === 'accepted'
        ? await readAcceptClaims(tx, firestore, args.invoiceId, txInv)
        : await readDeclineRelease(tx, firestore, args.invoiceId, txInv);

    // #2246: the bill an accept makes is dated today and due by the Business
    // Settings terms counted from today (`billIssueFields`). The household
    // cannot send it back, so a hand-picked due date already passed is brought
    // up to today rather than refusing the accept.
    let issued: Record<string, unknown> = {};
    if (termsSettings !== null) {
      const accepted = { ...txInv, ...visits.fields };
      const issue = billIssueFields({
        doc: accepted,
        issueDay: businessToday(termsSettings.timeZone),
        serviceDates: await readVisitStartTimes(tx, firestore, accepted),
        settings: termsSettings,
        mode: 'accept',
      });
      if (issue.ok) issued = issue.fields;
    }
    const update: Record<string, unknown> = {
      ...visits.fields,
      ...issued,
      quoteDecision: decision,
      quoteDecidedAt: FieldValue.serverTimestamp(),
      quoteDecidedByUid: uid,
      // #1039: null rather than omitted, same call as every other nullable
      // decision field on this doc — an absent name on a quote decided before
      // this field existed is a real "unknown", and the screens branch on a
      // present null exactly as they already do for `quoteDecision` itself.
      quoteDecidedByName: actorFirstName,
      updatedAt: FieldValue.serverTimestamp(),
      // An accepted quote is a bill. Both spellings move together, exactly as
      // createQuote writes both: `status` is the admin/classifier field and
      // `invoiceStatus` is the legacy one the sandbox seeds still write.
      ...(decision === 'accepted' ? { status: 'open', invoiceStatus: 'open' } : {}),
    };
    // The state stamp (ADR-0002) in the SAME write, over the merged doc. On a
    // decline the merged doc still says 'quote', so the stamp re-affirms it
    // rather than inventing a state. paidCents is 0 without reading the
    // payments subcollection: a quote cannot have been paid, and after an
    // accept the doc is a brand-new bill with nothing collected against it.
    const stamp = invoiceStateStampOf({ ...txInv, ...update }, 0);
    tx.set(invoiceRef, { ...update, ...stamp }, { merge: true });
    stageSessionLinks(tx, firestore, visits.plan, new Date().toISOString());

    return {
      invoiceId: args.invoiceId,
      kinfolkId: invKinfolkId,
      status: stamp.status,
      invoiceNumber: typeof txInv['invoiceNumber'] === 'string' ? txInv['invoiceNumber'] : '',
      round: typeof txInv['quoteResendCount'] === 'number' ? txInv['quoteResendCount'] : 0,
      sessionsLinked: visits.plan.claim,
      sessionsReleased: visits.plan.release,
    };
  });

  await writeAuditEntry({
    status: 'SUCCESS',
    event: decision === 'accepted' ? AUDIT_EVENTS.BILLING_QUOTE_ACCEPTED : AUDIT_EVENTS.BILLING_QUOTE_DENIED,
    severity: 'info',
    // Who actually answered. A SECONDARY with billing access is named as one;
    // no member doc (legacy primary, or the operator bypass) keeps PRIMARY.
    actorRole: member?.role ?? 'PRIMARY',
    actorUid: uid,
    familyId: outcome.kinfolkId,
    description: decision === 'accepted' ? 'Kinfolk accepted a quote' : 'Kinfolk declined a quote',
    payload: {
      invoiceId: outcome.invoiceId,
      invoiceNumber: outcome.invoiceNumber,
      status: outcome.status,
      sessionsLinked: outcome.sessionsLinked,
      sessionsReleased: outcome.sessionsReleased,
    },
  }).catch((err) => {
    logEvent({
      severity: 'warn',
      function: functionName,
      event: 'audit.write.failed',
      uid,
      errorMessage: (err as Error)?.message,
    });
  });

  // THE TWO KEYS THIS ISSUE IS ABOUT. Emitted after the transaction commits and
  // wrapped, same as createQuote's: the decision is recorded either way, and a
  // notification that could not be built must not undo it.
  //
  // `quote.accepted` is audience 'both' (kinfolkAcct primary + businessAdmins
  // secondary), so it needs the household's uid; `quote.denied` is business
  // only and resolves its own recipients, but the household id still rides in
  // `data` because the template enricher hydrates {{kinName}} from it.
  const key = decision === 'accepted' ? 'quote.accepted' : 'quote.denied';
  try {
    const recipientUid = decision === 'accepted' ? await resolveBillingRecipientUid(outcome.kinfolkId) : null;
    await enqueueNotification({
      key,
      recipientUid: recipientUid ?? '',
      data: {
        kinfolkId: outcome.kinfolkId,
        invoiceId: outcome.invoiceId,
        invoiceNumber: outcome.invoiceNumber,
        // #1039: {{actorName}} in quote.accepted/quote.denied. The actor is
        // always THIS caller. 'Someone' covers an account with no display
        // name on either its member doc or its client doc.
        actorName: actorFirstName ?? 'Someone',
        // Rides in `data` so the per-copy enricher can tell the actor's own
        // copy from everyone else's and say "You" there instead of a name
        // (enrichTemplateData.ts, RECIPIENT IS THE ACTOR). The work order the
        // channel senders read carries `data` and nothing else about the actor.
        actorUid: uid,
      },
      actorUid: uid,
      targetType: 'invoice',
      targetId: outcome.invoiceId,
      // #832: one answer per round (see DecisionOutcome.round). The transaction
      // above already refuses a second answer to the same round.
      dedupeKey: `quote:${outcome.invoiceId}:${key}:round:${outcome.round}`,
    });
  } catch (err) {
    logEvent({
      severity: 'warn',
      function: functionName,
      event: 'notification.dispatch.failed',
      uid,
      extra: {
        kinfolkId: outcome.kinfolkId,
        invoiceId: outcome.invoiceId,
        key,
        err: (err as Error)?.message,
      },
    });
  }

  logEvent({
    severity: 'info',
    function: functionName,
    event: decision === 'accepted' ? 'portal.quote.accepted' : 'portal.quote.denied',
    uid,
    extra: { invoiceId: outcome.invoiceId, kinfolkId: outcome.kinfolkId, status: outcome.status },
  });

  return validateResponse(functionName, decision === 'accepted' ? AcceptQuoteResult : DenyQuoteResult, {
    ok: true,
    invoiceId: outcome.invoiceId,
    status: outcome.status,
  });
}

export async function acceptQuoteHandler(
  req: CallableRequest<unknown>,
): Promise<DecisionResultShape> {
  return decideQuote(req, 'accepted', 'acceptQuote');
}

export async function denyQuoteHandler(
  req: CallableRequest<unknown>,
): Promise<DecisionResultShape> {
  return decideQuote(req, 'denied', 'denyQuote');
}

export const acceptQuote = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('acceptQuote', acceptQuoteHandler),
);

export const denyQuote = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('denyQuote', denyQuoteHandler),
);
