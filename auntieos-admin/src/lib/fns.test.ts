import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FirebaseError } from 'firebase/app';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The callable choke point's error mapping.
 *
 * The `functions/internal` branch is the half that matters and the half that is
 * easiest to lose in a refactor. `internal` is what the SDK reports for ANY
 * transport failure (`postJSON` swallows the fetch rejection and returns
 * `status: 0`), so it means two completely different things depending on where
 * the SDK is pointed. In production it is a real backend fault and must reach
 * the operator as one. In an e2e run the SDK is pinned at `127.0.0.1:5399` with
 * nothing listening, so it can only be an unstubbed callable, and reporting that
 * as a backend fault is how the harness came to report green while its callables
 * were being answered by production.
 *
 * Both directions are asserted, because a mapping that fires everywhere is as
 * wrong as one that fires nowhere: it would relabel genuine production outages
 * as a test-harness problem.
 */

const { httpsCallable } = vi.hoisted(() => ({ httpsCallable: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable }));

/** `emulatorHost` is reassigned per test; the mock reads it at call time. */
let emulatorHost = '';
/** True for the real-services run (#1089), where a functions emulator answers. */
let functionsServed = false;
vi.mock('./firebase', () => ({
  functions: {},
  get E2E_EMULATOR_HOST() {
    return emulatorHost;
  },
  E2E_FUNCTIONS_PORT: 5399,
  get E2E_FUNCTIONS_SERVED() {
    return functionsServed;
  },
}));

/**
 * #573: the revocation reaction is mocked rather than exercised end-to-end here.
 * `revokedSession.test.ts` owns what it DOES; this file owns whether `call()`
 * routes to it at all, which is the wiring a refactor can silently drop.
 */
const { noteSessionAlive, reactToCallableError } = vi.hoisted(() => ({
  noteSessionAlive: vi.fn(),
  reactToCallableError: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./revokedSession', () => ({ noteSessionAlive, reactToCallableError }));

const {
  call,
  CallableNotStubbedError,
  CallableTimeoutError,
  CALLABLE_TIMEOUT_MS,
  LONG_CALLABLE_TIMEOUT_MS,
  LONG_RUNNING_CALLABLES,
  callableTimeoutMs,
} = await import('./fns');
const { phaseOfError } = await import('./offlineWrite');
const { LostSignalError, OfflineCallError } = await import('./offlineWrite');

/** Makes the next `call()` reject with [code], as the SDK would. */
function rejectWith(code: string): void {
  httpsCallable.mockReturnValue(() =>
    Promise.reject(new FirebaseError(code, code.replace('functions/', ''))),
  );
}

beforeEach(() => {
  emulatorHost = '';
  functionsServed = false;
  httpsCallable.mockReset();
  noteSessionAlive.mockClear();
  reactToCallableError.mockClear();
});

describe('call', () => {
  it('returns the callable payload unwrapped from the SDK envelope', async () => {
    httpsCallable.mockReturnValue(() => Promise.resolve({ data: { lowCount: 2 } }));
    await expect(call('listSupplies', {})).resolves.toEqual({ lowCount: 2 });
  });

  it('maps a deadline to CallableTimeoutError, in production and in the harness alike', async () => {
    rejectWith('functions/deadline-exceeded');
    await expect(call('listSupplies', {})).rejects.toBeInstanceOf(CallableTimeoutError);

    emulatorHost = '127.0.0.1';
    rejectWith('functions/deadline-exceeded');
    await expect(call('listSupplies', {})).rejects.toBeInstanceOf(CallableTimeoutError);
  });

  it('leaves functions/internal alone outside emulator mode, because there it is a real outage', async () => {
    rejectWith('functions/internal');
    const err = await call('listSupplies', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FirebaseError);
    expect(err).not.toBeInstanceOf(CallableNotStubbedError);
  });

  it('maps functions/internal to a named, actionable error in emulator mode', async () => {
    emulatorHost = '127.0.0.1';
    rejectWith('functions/internal');
    const err = await call('listSupplies', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CallableNotStubbedError);
    // The message has to carry all three, or it sends the reader to the wrong
    // layer: WHICH callable, WHERE it was dialling, and that this is the harness
    // refusing rather than a backend failing.
    expect((err as Error).message).toContain('listSupplies');
    expect((err as Error).message).toContain('127.0.0.1:5399');
    expect((err as Error).message).toContain('never reach production callables');
  });

  it('#1089 leaves functions/internal alone when a functions emulator really answers', async () => {
    // The real-services run serves mytribe/functions, so `internal` there is a
    // function that failed, and calling it "not stubbed" would send the reader
    // to the harness instead of to the bug.
    emulatorHost = '127.0.0.1';
    functionsServed = true;
    rejectWith('functions/internal');
    const err = await call('listSupplies', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FirebaseError);
    expect(err).not.toBeInstanceOf(CallableNotStubbedError);
  });

  it('does not swallow other callable errors in emulator mode', async () => {
    emulatorHost = '127.0.0.1';
    rejectWith('functions/permission-denied');
    const err = await call('listSupplies', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FirebaseError);
    expect((err as FirebaseError).code).toBe('functions/permission-denied');
  });
});

/**
 * #573. `call()` is the one place every admin callable passes through, which is
 * why the revocation reaction is installed here and not in the ~200 api/ call
 * sites. These assert the two halves of that seam: every failure is offered to
 * the classifier, and every success re-arms it.
 */
describe('call, the operator copy of a refusal (#1592)', () => {
  it('shows a plain sentence, not "updateInvoice validation failed [400]", and keeps code and details', async () => {
    const details = { validationErrors: [{ path: 'lineItems.0.unitPrice', message: 'Expected number' }] };
    httpsCallable.mockReturnValue(() =>
      Promise.reject(
        Object.assign(new FirebaseError('functions/invalid-argument', 'updateInvoice validation failed [400]'), {
          details,
        }),
      ),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const err = (await call('updateInvoice', {}).catch((e: unknown) => e)) as FirebaseError & { details?: unknown };
    expect(err).toBeInstanceOf(FirebaseError);
    expect(err.code).toBe('functions/invalid-argument');
    expect(err.details).toBe(details);
    expect(err.message).toBe('Something in this form was not accepted. Check what you entered and try again.');
    expect(err.message).not.toMatch(/updateInvoice|\[400\]/);
    // The raw text is kept for triage.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('updateInvoice validation failed [400]'));
    warn.mockRestore();
  });

  it('keeps a server sentence written for the operator, minus the status', async () => {
    httpsCallable.mockReturnValue(() =>
      Promise.reject(new FirebaseError('functions/invalid-argument', 'Pick a join date from 2025 on. [400]')),
    );
    const err = (await call('updateKinfolk', {}).catch((e: unknown) => e)) as FirebaseError;
    expect(err.message).toBe('Pick a join date from 2025 on.');
  });

  // #2199: what an Auntie was shown when the staff gate refused her a callable.
  it('#2199: shows a plain sentence, not "Admin claim required.", and keeps the code', async () => {
    httpsCallable.mockReturnValue(() =>
      Promise.reject(new FirebaseError('functions/permission-denied', 'Admin claim required. [403]')),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const err = (await call('transitionBookingStatus', {}).catch((e: unknown) => e)) as FirebaseError;
    expect(err).toBeInstanceOf(FirebaseError);
    expect(err.code).toBe('functions/permission-denied');
    expect(err.message).toBe('Your account is not allowed to do this.');
    // The raw text is kept for triage.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Admin claim required.'));
    warn.mockRestore();
  });
});

describe('call, revoked-session reaction', () => {
  it('offers a failed callable to the classifier, then rethrows unchanged', async () => {
    rejectWith('functions/unauthenticated');
    const err = await call('listSupplies', {}).catch((e: unknown) => e);
    expect(reactToCallableError).toHaveBeenCalledTimes(1);
    // Rethrown, not consumed: a screen that was going to show a banner still does.
    expect(err).toBeInstanceOf(FirebaseError);
    expect((err as FirebaseError).code).toBe('functions/unauthenticated');
  });

  it('awaits the reaction before the caller sees the rejection', async () => {
    // The sign-out has to be under way before a screen paints its own error, or
    // the operator gets a red banner on a screen that is about to disappear.
    let reacted = false;
    reactToCallableError.mockImplementationOnce(async () => {
      await Promise.resolve();
      reacted = true;
    });
    rejectWith('functions/unauthenticated');
    await call('listSupplies', {}).catch(() => undefined);
    expect(reacted).toBe(true);
  });

  it('re-arms the teardown guard on every success', async () => {
    httpsCallable.mockReturnValue(() => Promise.resolve({ data: {} }));
    await call('listSupplies', {});
    expect(noteSessionAlive).toHaveBeenCalledTimes(1);
    expect(reactToCallableError).not.toHaveBeenCalled();
  });

  it('does not offer a deadline to the classifier — a timeout says nothing about the session', async () => {
    rejectWith('functions/deadline-exceeded');
    await expect(call('listSupplies', {})).rejects.toBeInstanceOf(CallableTimeoutError);
    expect(reactToCallableError).not.toHaveBeenCalled();
  });

  it('does not offer an unstubbed-callable harness error to the classifier either', async () => {
    emulatorHost = '127.0.0.1';
    rejectWith('functions/internal');
    await expect(call('listSupplies', {})).rejects.toBeInstanceOf(CallableNotStubbedError);
    expect(reactToCallableError).not.toHaveBeenCalled();
  });
});

/**
 * #644 / #630. The retry is the whole point of the idempotency key, and it is
 * opt-in per call site because `functions/internal` cannot distinguish "never
 * arrived" from "committed, reply lost". These assert the opt-in actually gates
 * it: a callable that did not ask must never be retried, or #630's cheap fix
 * silently double-writes across the ~174 callables that never claimed to dedupe.
 */
describe('call, the opt-in retry', () => {
  /** Rejects [failures] times with [code], then resolves with [data]. */
  function failThenSucceed(failures: number, code: string, data: unknown) {
    let seen = 0;
    const fn = vi.fn((_payload: unknown) => {
      seen += 1;
      return seen <= failures
        ? Promise.reject(new FirebaseError(code, code.replace('functions/', '')))
        : Promise.resolve({ data });
    });
    httpsCallable.mockReturnValue(fn);
    return fn;
  }

  it('retries once on functions/internal when the caller opted in', async () => {
    const fn = failThenSucceed(1, 'functions/internal', { batchId: 'req_1_abcdef' });
    await expect(
      call('createMultiDateBookingRequest', {}, { idempotent: true }),
    ).resolves.toEqual({ batchId: 'req_1_abcdef' });
    expect(fn).toHaveBeenCalledTimes(2);
    // The dropped attempt is not a session event, so the revocation classifier
    // never sees it. It only hears about failures the caller is actually given.
    expect(reactToCallableError).not.toHaveBeenCalled();
  });

  it('retries ONCE, not until it works', async () => {
    const fn = failThenSucceed(5, 'functions/internal', {});
    await expect(
      call('createMultiDateBookingRequest', {}, { idempotent: true }),
    ).rejects.toBeInstanceOf(FirebaseError);
    expect(fn).toHaveBeenCalledTimes(2);
    // The second failure IS reported, through the unchanged error path.
    expect(reactToCallableError).toHaveBeenCalledTimes(1);
  });

  it('never retries a callable that did not opt in', async () => {
    const fn = failThenSucceed(1, 'functions/internal', {});
    await expect(call('listSupplies', {})).rejects.toBeInstanceOf(FirebaseError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('never retries a deadline, even for an opted-in callable', async () => {
    // The 20s timeout exists so a hang becomes a visible, operator-driven
    // retry. Doubling the wait silently would undo exactly that.
    const fn = failThenSucceed(1, 'functions/deadline-exceeded', {});
    await expect(
      call('createMultiDateBookingRequest', {}, { idempotent: true }),
    ).rejects.toBeInstanceOf(CallableTimeoutError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('never retries in emulator mode: an unstubbed callable stays unstubbed', async () => {
    emulatorHost = '127.0.0.1';
    const fn = failThenSucceed(1, 'functions/internal', {});
    await expect(
      call('createMultiDateBookingRequest', {}, { idempotent: true }),
    ).rejects.toBeInstanceOf(CallableNotStubbedError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not retry other codes for an opted-in callable', async () => {
    const fn = failThenSucceed(1, 'functions/already-exists', {});
    await expect(
      call('createMultiDateBookingRequest', {}, { idempotent: true }),
    ).rejects.toBeInstanceOf(FirebaseError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('sends the identical payload on the retry, key included', async () => {
    const fn = failThenSucceed(1, 'functions/internal', {});
    const payload = { kinfolkId: 'kf1', idempotencyKey: 'req_1756400000000_a1b2c3' };
    await call('createMultiDateBookingRequest', payload, { idempotent: true });
    // A retry that re-minted the key would be a fresh booking to the server.
    expect(fn.mock.calls[0]?.[0]).toEqual(payload);
    expect(fn.mock.calls[1]?.[0]).toEqual(payload);
  });
});
/**
 * #807: what `call` does when the DEVICE, not the backend, is the problem.
 *
 * `readOnlySession`'s flag does not cover this. It is set only by
 * `requireAdmin`, which runs on a NAVIGATION, so an operator who was already on
 * a screen when the signal went has `degraded === false` and dials — landing on
 * `functions/internal`, the code that cannot distinguish "never arrived" from
 * "committed, reply lost". On `recordPayment` that ambiguity is a
 * double-counted payment and, with `autoApply`, spendable account credit made
 * from nothing.
 */
describe('call, with no connection (#807)', () => {
  // See offlineWrite.test.ts: node's `navigator` has no `onLine` to spy on.
  function goOffline(): void {
    vi.stubGlobal('navigator', { onLine: false });
  }
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('refuses before dialling, so "nothing was sent" is sayable', async () => {
    goOffline();
    const fn = vi.fn();
    httpsCallable.mockReturnValue(fn);
    const err = await call('recordPayment', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OfflineCallError);
    // The whole point: the request never happened, and only a refusal on this
    // side of the wire can prove it.
    expect(fn).not.toHaveBeenCalled();
    expect((err as Error).message).toMatch(/was not sent/i);
    expect((err as Error).message).toMatch(/Nothing has changed/i);
    // #2320: plain words, never the callable's name.
    expect((err as Error).message).toBe(
      'This device is offline, so this was not sent. Nothing has changed. Try it again once there is a signal.',
    );
    expect((err as Error).message).not.toMatch(/recordPayment/);
  });
  it('says the outcome is UNKNOWN when the signal went mid-flight', async () => {
    // Online at the preflight, offline by the time the rejection lands: the
    // request WAS away, and its fate is not knowable from here.
    httpsCallable.mockReturnValue(() => {
      goOffline();
      return Promise.reject(new FirebaseError('functions/internal', 'internal'));
    });
    const err = await call('recordPayment', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LostSignalError);
    expect(err).not.toBeInstanceOf(OfflineCallError);
    expect((err as Error).message).toMatch(/no way to tell/i);
    expect((err as Error).message).not.toMatch(/recordPayment/);
    expect((err as Error).message).toMatch(/^The signal went while this was sending/);
  });
  it('leaves a genuine backend failure alone while the device is online', async () => {
    rejectWith('functions/internal');
    const err = await call('recordPayment', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FirebaseError);
    expect(err).not.toBeInstanceOf(LostSignalError);
  });
});

/**
 * #1567. A cold start of `reviewAndSendDraftInvoice` took 20.8s before the
 * handler ran, the 20s cutoff fired, and the screen said "Action failed" while
 * the invoice was emailed. These pin the two halves of the fix: the long
 * callables get the SDK's 70s, and a timeout never reads as a failure.
 */
describe('call, the per-callable budget (#1567)', () => {
  it('gives a send the 70s budget Android runs with, and a read the 20s one', async () => {
    httpsCallable.mockReturnValue(() => Promise.resolve({ data: { ok: true } }));
    await call('reviewAndSendDraftInvoice', { invoiceId: 'i1' });
    expect(httpsCallable).toHaveBeenLastCalledWith({}, 'reviewAndSendDraftInvoice', { timeout: 70_000 });
    await call('listSupplies', {});
    expect(httpsCallable).toHaveBeenLastCalledWith({}, 'listSupplies', { timeout: 20_000 });
  });
  it('is longer than the server\'s own 60s function timeout, so a re-read after it is the true answer', () => {
    expect(LONG_CALLABLE_TIMEOUT_MS).toBeGreaterThan(60_000);
    expect(CALLABLE_TIMEOUT_MS).toBe(20_000);
    expect(callableTimeoutMs('sendInvoiceReminder')).toBe(LONG_CALLABLE_TIMEOUT_MS);
    expect(callableTimeoutMs('listSupplies')).toBe(CALLABLE_TIMEOUT_MS);
  });
  it('names the real budget on a timeout and never says failed', async () => {
    rejectWith('functions/deadline-exceeded');
    const err = (await call('reviewAndSendDraftInvoice', {}).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(CallableTimeoutError);
    // #1919: the name is kept for logs, never put in the sentence on screen.
    expect((err as InstanceType<typeof CallableTimeoutError>).callableName).toBe('reviewAndSendDraftInvoice');
    expect(err.message).not.toContain('reviewAndSendDraftInvoice');
    expect(err.message).not.toContain('Tribe Tails');
    expect(err.message).toContain('70 seconds');
    expect(err.message).toMatch(/may still have gone through/);
    expect(err.message).not.toMatch(/fail/i);
    expect(phaseOfError(err)).toBe('unknown');
  });
  it.each([
    'sendHouseholdPush',
    'sendGeneratedDraft',
    'sendExternalMessage',
    'broadcastMessage',
    'replyToConversation',
    'sendKinTaleReport',
    'publishGeneratedDraft',
    'reviewAndSendDraftInvoice',
    'sendInvoiceReminder',
    'resendQuote',
    'createQuote',
  ])('#2434: %s reaches a household, so it waits the full 70s', async (name) => {
    expect(callableTimeoutMs(name)).toBe(LONG_CALLABLE_TIMEOUT_MS);
    httpsCallable.mockReturnValue(() => Promise.resolve({ data: { ok: true } }));
    await call(name, {});
    expect(httpsCallable).toHaveBeenLastCalledWith({}, name, { timeout: 70_000 });
  });
  it('#2434: a Push cut off on a cold server names 70 seconds, not 20', async () => {
    rejectWith('functions/deadline-exceeded');
    const err = (await call('sendHouseholdPush', {}).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(CallableTimeoutError);
    expect(err.message).toContain('70 seconds');
  });
  it('lists only callables the server really exports', () => {
    // A rename on the server would otherwise drop a send back to 20s silently.
    const index = readFileSync(
      resolve(__dirname, '../../../mytribe/functions/src/index.ts'),
      'utf8',
    );
    for (const name of LONG_RUNNING_CALLABLES) {
      expect(index, `${name} is not exported by mytribe/functions`).toMatch(new RegExp(`\\b${name}\\b`));
    }
  });
});
