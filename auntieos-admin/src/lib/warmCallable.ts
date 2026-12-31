import { call } from './fns';

/**
 * #2907: wake the Cloud Run instance behind an answer before the Admin sends it.
 *
 * Every callable is its own service and sleeps when idle. On 2026-12-30 "Book
 * it" took about 8 seconds to come back, most of it the service starting. The
 * queue and the confirm step now send one warm call as they open, so the
 * service is up by the time the answer is sent. The portal does the same for
 * its saves (`mytribe/web/src/lib/warmSave.ts`, #1504).
 *
 * The payload is exactly `{ __warm: true }`, which `wrapCallable` answers
 * before the handler runs: nothing is read or written and nobody is told.
 * Never throws: a failed warm call only means the answer starts cold.
 */
export type WarmableCallable =
  | 'manageBookingSeries'
  | 'resolveBookingRescheduleRequest'
  | 'resolveBookingCancellationRequest';

/** Cloud Run keeps an idle instance for minutes, so asking again sooner is wasted. */
export const WARM_AGAIN_AFTER_MS = 5 * 60_000;
const warmedAt = new Map<WarmableCallable, number>();

export async function warmCallable(name: WarmableCallable): Promise<void> {
  const last = warmedAt.get(name);
  const now = Date.now();
  if (last !== undefined && now - last < WARM_AGAIN_AFTER_MS) return;
  warmedAt.set(name, now);
  try {
    await call<{ __warm: true }, unknown>(name, { __warm: true });
  } catch (err) {
    warmedAt.delete(name);
    console.warn(`[warmCallable] ${name} did not warm up`, err);
  }
}

/** For tests: forget what has been warmed. */
export function forgetWarmed(): void {
  warmedAt.clear();
}
