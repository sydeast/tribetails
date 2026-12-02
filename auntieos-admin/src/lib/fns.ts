import { FirebaseError } from 'firebase/app';
import { httpsCallable } from 'firebase/functions';
import { E2E_EMULATOR_HOST, E2E_FUNCTIONS_PORT, E2E_FUNCTIONS_SERVED, functions } from './firebase';
import { OfflineSessionError, isReadOnlySession } from './readOnlySession';
import { LostSignalError, OfflineCallError, isConnected } from './offlineWrite';
import { noteSessionAlive, reactToCallableError } from './revokedSession';
import { plainCallableMessage } from './callableErrorText';
import { noteCallableFailure } from './sentry';

/**
 * #1592: the operator's copy of a callable's refusal, made plain in place.
 * The error stays the SDK's own `FirebaseError` with its `code` and `details`,
 * so every `err.code === 'functions/...'` branch and every machine-token match
 * still works; only `message` changes, and only when it was written for a
 * developer. The raw text goes to the console and a Sentry breadcrumb first.
 */
function plainForOperator(name: string, err: FirebaseError): void {
  const raw = err.message;
  const plain = plainCallableMessage(err.code, raw);
  if (plain === raw) return;
  console.warn(`[callable] ${name} ${err.code}: ${raw}`);
  noteCallableFailure(name, err.code, raw, (err as { details?: unknown }).details);
  err.message = plain;
}

/**
 * Typed callables client, lifted from MyTribe/web/src/lib/fns.ts (the plan's
 * A1 ruling: share this seam, do not re-derive it). Every AuntieOS admin
 * callable this app will reach is a Firebase onCall in us-central1 (defined and
 * tested in MyTribe/functions); this is the single choke point the api/ layer
 * goes through, so the timeout + error mapping live in exactly one place.
 *
 * O-20: a callable that never responds (cold start, a dropped POST after a
 * successful CORS preflight, a wedged revision) must not read as an infinite
 * spinner. The SDK default is 70s, long enough that the operator gives up
 * before any error surfaces. 20s is generous for a Firestore-backed callable
 * and short enough that a hang becomes a visible, retryable error.
 */
export const CALLABLE_TIMEOUT_MS = 20_000;

/**
 * #1567: the budget for a callable that does slow work while the operator
 * waits, or that sends something to a household. 70s is the Functions SDK's
 * own default, which is what the Android admin has always run with.
 *
 * WHY 20s WAS WRONG FOR THESE. On 2026-11-05 a `reviewAndSendDraftInvoice`
 * cold start took 20.8s from "Starting new instance" to the container's
 * startup probe, before the handler ran at all. The web cut the call off at
 * 20s and printed "Action failed" while the server went on to email the
 * invoice. A cold start costs the same on every callable; what differs is
 * what a false "failed" costs. On a read it costs a retry. On a send it tells
 * the operator a household was not billed when it was.
 *
 * 70s is also longer than the server's own 60s function timeout, so when this
 * budget runs out the server has finished or been stopped: a re-read of what
 * it writes is then the true answer, which `InvoiceDetail` relies on.
 */
export const LONG_CALLABLE_TIMEOUT_MS = 70_000;
/**
 * #1567: the callables that get [LONG_CALLABLE_TIMEOUT_MS]. Each one either
 * sends to a household or to the outside world (email, text, payment
 * processor, calendar), or does slow work inline (a PDF, an AI call, a batch
 * over many records). `fns.test.ts` checks every name is a real server export,
 * so a rename cannot quietly drop one back to 20s.
 */
export const LONG_RUNNING_CALLABLES: ReadonlySet<string> = new Set([
  // Invoices and quotes: each one sends to the household. The notice itself
  // is queued, so these are fast once warm; a cold start is what runs long,
  // and a false "failed" on a send is the costly kind.
  'reviewAndSendDraftInvoice',
  'sendInvoiceReminder',
  'generateReceipt',
  'resendQuote',
  'createQuote',
  // A PDF rendered and uploaded inline.
  'generateInvoicePdf',
  // Stripe, inline.
  'retryInvoiceCheckoutClose',
  // Up to 500 invoices read one after another.
  'repairInvoicePayments',
  // Email or text sent inline, or a fan-out over many households.
  'broadcastMessage',
  'scheduleMarketingBlast',
  'cancelMarketingBlast',
  'sendExternalMessage',
  'sendGeneratedDraft',
  // #2434: the rest of the sends to one household. Each was cut off at 20s
  // on a cold start and read as not sent while it went out.
  'sendHouseholdPush',
  'replyToConversation',
  'sendKinTaleReport',
  'publishGeneratedDraft',
  'mintInvite',
  'inviteKinfolkToPortal',
  'executePrimaryRecovery',
  'requestPasswordReset',
  // Google Calendar, inline.
  'pushVisitsToGoogleCalendar',
  'syncVisitToGoogleCalendar',
  'syncGoogleCalendarBusyEvents',
  'listGoogleCalendars',
  'disconnectGoogleCalendar',
  // Reads and hashes thousands of activity-log entries.
  'verifyActivityLogChain',
]);
/** The client budget for [name], in milliseconds. */
export function callableTimeoutMs(name: string): number {
  return LONG_RUNNING_CALLABLES.has(name) ? LONG_CALLABLE_TIMEOUT_MS : CALLABLE_TIMEOUT_MS;
}
/**
 * The call got no answer inside its budget.
 *
 * #1567: THIS IS NOT A FAILURE, and the sentence must not say it is. The
 * request left the device; the server may have finished it after the client
 * stopped listening. So the message says what is known (no answer) and what
 * to do (check before trying again), never "failed" or a bare "try again".
 * `offlineWrite.phaseOfError` reads this class as `unknown` for the same
 * reason it reads `LostSignalError` that way.
 */
export class CallableTimeoutError extends Error {
  readonly callableName: string;
  readonly seconds: number;
  constructor(name: string, timeoutMs: number = callableTimeoutMs(name)) {
    const seconds = Math.round(timeoutMs / 1000);
    // #1919: plain words. The call's name stays on `callableName` for logs and
    // never reaches the screen, and no business name is guessed at here.
    super(`No answer came back within ${seconds} seconds, so it may still have gone through. Check before trying again.`);
    this.name = 'CallableTimeoutError';
    this.callableName = name;
    this.seconds = seconds;
  }
}

/**
 * Thrown in e2e emulator mode, and only there, when a callable was invoked that
 * the spec did not stub.
 *
 * `lib/firebase.ts` pins the Functions SDK at `127.0.0.1:5399` during an e2e
 * run, and nothing listens there. That is what makes reaching production
 * impossible; this class is what makes the resulting failure legible. Without it
 * the operator sees `FirebaseError: internal`, which is exactly what a genuine
 * production outage looks like, and the harness would be lying about which side
 * of the wire broke.
 *
 * If you hit this, the spec is driving a screen whose first paint calls a
 * callable. Stub it before navigating:
 *
 *   await page.route('**\/127.0.0.1:5399/**', (route) =>
 *     route.fulfill({ json: { result: { supplies: [] } } }));
 *
 * `page.route` works precisely BECAUSE the SDK now dials localhost: Playwright
 * intercepts the request the SDK actually makes. A stub is a decision recorded
 * in the spec. Silently reaching a real backend was not.
 */
export class CallableNotStubbedError extends Error {
  constructor(name: string) {
    super(
      `${name} was called in e2e emulator mode, but no functions emulator or route stub is serving ` +
        `127.0.0.1:${E2E_FUNCTIONS_PORT}. e2e runs never reach production callables; stub this one ` +
        `in the spec with page.route, or drive a screen that does not need it. See docs/runbooks/e2e.md.`,
    );
    this.name = 'CallableNotStubbedError';
  }
}

/**
 * #644 / #630: what a caller has to prove before `call` may retry it.
 *
 * `functions/internal` is reported for ANY transport failure (see the comment
 * in the catch below), which means the client cannot tell "the request never
 * arrived" from "the write committed and the reply was lost". Retrying repairs
 * the first and duplicates the second. So the retry is OPT-IN, per call site,
 * and the opt-in is a claim about the SERVER: this callable either changes
 * nothing, or dedupes the second attempt itself.
 *
 * `createMultiDateBookingRequest` and `requestBooking` earn it by carrying an
 * `idempotencyKey` (see `functions/src/lib/bookingIdempotency.ts`). #825 added
 * four more — `recordPayment`, `markInvoicePaid`, `createInvoice` and
 * `createQuote` — and they earn it CONDITIONALLY: `api/invoicesWrite.ts` passes
 * `idempotent` only when the caller actually supplied a key, because without
 * one those callables still dedupe nothing and the claim would be false. The
 * remaining ~170 do not opt in, and must not be swept in as a batch: each one
 * is its own claim, and a wrong one double-writes silently.
 */
export interface CallOptions {
  /**
   * Retry ONCE on `functions/internal`, and only that code. A deadline is left
   * alone deliberately: the timeout exists so a hang becomes a visible,
   * operator-driven decision, and quietly doubling the wait would undo it.
   */
  idempotent?: boolean;
}

/**
 * #2320: what the offline sentences call the action. The operator pressed one
 * button, so "this" is the button they pressed; the callable's own name
 * ("saveMyStaffProfile") is developer wording and never goes on screen.
 */
const CALL_SUBJECT = 'this';
export async function call<TReq, TRes>(
  name: string,
  payload: TReq,
  options: CallOptions = {},
): Promise<TRes> {
  // #812: the first of the two seams that make the degraded entry read-only.
  // While the gate is running on a token it could not refresh, a callable is
  // refused here rather than dialled. Otherwise every screen spends the
  // twenty seconds above discovering the same thing, and reports it as a
  // deadline rather than as the offline session it is.
  // #2320: plain words, never the callable's name, which is what reaches the screen.
  if (isReadOnlySession()) throw new OfflineSessionError(CALL_SUBJECT);
  // #807: the same refusal, for the far commoner case the #812 flag does not
  // cover. `enterReadOnlySession` is set only by `requireAdmin`, which runs on
  // a NAVIGATION — so an operator who was already on a screen when the signal
  // went has `degraded === false`, dials, and gets `functions/internal`.
  //
  // That code is the problem, and `CallOptions`' header above already says
  // why: it is what the SDK reports for ANY transport failure, so it cannot
  // tell "the request never arrived" from "the write committed and the reply
  // was lost". On `recordPayment` that used to be the difference between
  // re-entering a payment and double-counting one: it wrote an auto-id row with
  // no dedupe key and, with `autoApply`, incremented the household's account
  // balance, so a second one was spendable money made from nothing. #825 gave
  // it a key, so a retried submission is now answered from the row the first
  // attempt wrote — but ONLY when the caller sent one, and a refusal raised
  // before the request is dialled is still the better answer than a retry,
  // because it needs nothing from the server to be true.
  //
  // A refusal raised on THIS side of the wire is the only thing in the app
  // that can honestly say nothing was sent, so it is raised here, for reads
  // as well as writes — `readOnlySession.ts` gives the reasoning for refusing
  // reads too, and it is unchanged.
  if (!isConnected()) throw new OfflineCallError(CALL_SUBJECT);
  const timeoutMs = callableTimeoutMs(name);
  const fn = httpsCallable<TReq, TRes>(functions, name, { timeout: timeoutMs });
  let retriedInternal = false;
  for (;;) {
    try {
      const result = await fn(payload);
      // #573: a call that succeeded proves the current session works, which
      // re-arms the teardown guard. See noteSessionAlive's header for why a guard
      // that never re-arms goes deaf to the SECOND revocation.
      noteSessionAlive();
      return result.data;
    } catch (err) {
      if (err instanceof FirebaseError && err.code === 'functions/deadline-exceeded') {
        // Deliberately BEFORE the revocation check and returning early: a
        // deadline is a network fact, never a statement about the session, and
        // the relabelled error carries none of the server's tags anyway.
        throw new CallableTimeoutError(name, timeoutMs);
      }
      // `functions/internal` is what the SDK reports for ANY transport failure:
      // `postJSON` swallows the fetch rejection and returns `status: 0`, which
      // `_errorForResponse` maps to `internal` (@firebase/functions
      // index.esm.js:546-577). In production that is ambiguous. In emulator mode
      // it is not: the URL is localhost, so a transport failure can only be the
      // refused connection to the unserved functions port. Except in the
      // real-services run (#1089), where a functions emulator does answer and
      // `internal` is a real function failing, which must read as one.
      if (
        E2E_EMULATOR_HOST !== '' &&
        !E2E_FUNCTIONS_SERVED &&
        err instanceof FirebaseError &&
        err.code === 'functions/internal'
      ) {
        throw new CallableNotStubbedError(name);
      }
      // #644: the retry, and it sits HERE on purpose -- after the emulator branch
      // above, which must keep reporting an unstubbed callable rather than
      // dialling a dead port twice, and before `reactToCallableError` below,
      // because a session that is merely being retried has not been revoked.
      if (options.idempotent && !retriedInternal && err instanceof FirebaseError && err.code === 'functions/internal') {
        retriedInternal = true;
        continue;
      }
      // #573: the backend refuses any call made with a revoked session's ID token
      // (`functions/src/lib/sessionRevocation.ts`). This is the one place every
      // admin callable passes through, so it is the one place that has to notice
      // — otherwise the screen retries into a refusal that can never succeed, and
      // the operator just sees the app stop working. Awaited so the sign-out is
      // under way before the caller's own error handling paints anything, and it
      // rethrows regardless: this reacts to the error, it does not consume it.
      await reactToCallableError(err);
      // #1592: after the revocation check, which reads the server's own text.
      if (err instanceof FirebaseError) plainForOperator(name, err);
      // #807: the signal went between the preflight above and this answer, so
      // the request WAS away and its fate is not knowable from here. Relabel
      // at the one moment that is true, rather than leaving a screen to ask a
      // question whose answer changes the instant the connection returns.
      // `recordPayment` is why the distinction is drawn rather than collapsed:
      // "nothing was sent" and "we cannot tell" call for different actions,
      // and only one of them is safe to answer with a re-send.
      if (!isConnected()) throw new LostSignalError(CALL_SUBJECT, { cause: err });
      throw err;
    }
  }
}
