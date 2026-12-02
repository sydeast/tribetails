import { captureFunctionError, initSentry } from './sentry';
import { logEvent } from './logger';
import { randomUUID } from 'node:crypto';
import { importerWriteScope, importRunOfEvent } from './importerWrite';

export type TriggerHandler<E> = (event: E) => Promise<void> | void;

/**
 * Wraps a Firestore / Auth / Pub/Sub trigger handler so faults are routed to
 * Sentry instead of being swallowed by the v2 framework. Re-throws the error
 * so Cloud Functions retry semantics are preserved.
 *
 * #2340: a Firestore write made by the importer or a bulk load (see
 * `importerWrite.ts`) runs its handler in the importer scope, so no household
 * notice goes out because of it.
 */
export function wrapTrigger<E>(name: string, handler: TriggerHandler<E>): TriggerHandler<E> {
  return async (event: E): Promise<void> => {
    initSentry();
    const start = Date.now();
    const requestId = randomUUID();
    try {
      // #2340: a write made by the importer or a bulk load is handled inside
      // the importer scope, where the dispatcher holds every household copy.
      const importRun = importRunOfEvent(event);
      if (importRun === null) {
        await handler(event);
      } else {
        logEvent({
          severity: 'info',
          function: name,
          event: 'trigger.importer-write',
          requestId,
          extra: { importRunId: importRun },
        });
        await importerWriteScope(importRun, async () => handler(event));
      }
      logEvent({
        severity: 'info',
        function: name,
        event: `${name}.success`,
        requestId,
        durationMs: Date.now() - start,
      });
    } catch (err) {
      const sentryId = captureFunctionError(err, { function: name, requestId, kind: 'trigger' });
      logEvent({
        severity: 'error',
        function: name,
        event: `${name}.failure`,
        requestId,
        errorMessage: (err as Error)?.message,
        durationMs: Date.now() - start,
        extra: { sentryId },
      });
      throw err;
    }
  };
}
