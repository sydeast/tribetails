import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * #2340 (operator ruling 2026-12-01, option none): records written by the
 * importer or any bulk load never set off household notices.
 *
 * ── THE MARKER THE IMPORTER WRITES ───────────────────────────────────────────
 *
 * Every document a load writes carries `importRunId`: a non-empty string that
 * is NEW FOR EVERY RUN of the load (a timestamp plus a random suffix is
 * enough). It goes on every document of every collection the load writes,
 * merge re-runs included, so a re-run's write reads as a load and not as a
 * person's edit.
 *
 * ── A WRITE, NOT A RECORD ────────────────────────────────────────────────────
 *
 * The marker stays on the record afterwards, so "the record has a marker" would
 * silence that record for good: an imported draft invoice sent months later
 * would never reach the household. A write is the load's only when the marker
 * on the record AFTER the write is set and differs from the one BEFORE it (a
 * create counts). A person's later edit leaves the marker as it was, or drops
 * it (an Android save that rebuilds the document), and is a person's write.
 *
 * A trigger that writes back to the same document it fired on sees the same
 * marker before and after, so its second run is not the load's. The triggers
 * that do that write no household notice on such a write (see the PR for
 * #2340).
 *
 * ── HOW A TRIGGER KNOWS ──────────────────────────────────────────────────────
 *
 * `wrapTrigger` reads the event once (`importRunOfEvent`) and runs the handler
 * inside `importerWriteScope`. The dispatcher asks `currentImporterRun()` for
 * every household copy and holds it back, with no Activity Log line, while the
 * office and Auntie copies of the same notice still go. Nothing about the run
 * is stored on the notice.
 */
export const IMPORT_RUN_FIELD = 'importRunId';

type DocData = Record<string, unknown> | undefined | null;

function runIdOf(data: DocData): string | null {
  const raw = data?.[IMPORT_RUN_FIELD];
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
}

/**
 * True when a load brought this record over: it carries the marker, whatever
 * happened to it since. #2340 follow-up (operator ruling 2026-12-02, option
 * skip): the timed overdue notice and payment reminder never go out for such a
 * bill; the office sends those by hand. A RECORD test, unlike the write test
 * below, so it is only for the timed jobs, never for a trigger. PURE.
 */
export function broughtOverByLoad(data: DocData): boolean {
  return runIdOf(data) !== null;
}

/** The load's run id when this write was made by a load, else null. PURE. */
export function importRunOfWrite(before: DocData, after: DocData): string | null {
  const now = runIdOf(after);
  if (now === null) return null;
  return runIdOf(before) === now ? null : now;
}

interface SnapshotLike {
  exists?: boolean;
  data?: () => DocData;
}

function dataOf(snap: unknown): DocData {
  if (snap === null || typeof snap !== 'object') return undefined;
  const s = snap as SnapshotLike;
  if (s.exists === false || typeof s.data !== 'function') return undefined;
  try {
    return s.data();
  } catch {
    return undefined;
  }
}

/**
 * The load's run id for a Firestore trigger event, else null. Reads a created
 * document (`event.data` is the snapshot) and a written or updated one
 * (`event.data` is `{ before, after }`). Any other event (auth, schedule,
 * Pub/Sub) is not a load's. PURE.
 */
export function importRunOfEvent(event: unknown): string | null {
  if (event === null || typeof event !== 'object') return null;
  const data = (event as { data?: unknown }).data;
  if (data === null || typeof data !== 'object') return null;
  if ('after' in data) {
    const change = data as { before?: unknown; after?: unknown };
    return importRunOfWrite(dataOf(change.before), dataOf(change.after));
  }
  return importRunOfWrite(undefined, dataOf(data));
}

const scope = new AsyncLocalStorage<{ runId: string }>();

/** Runs `fn` as the handling of a load's write: household copies are held back inside it. */
export function importerWriteScope<T>(runId: string, fn: () => T): T {
  return scope.run({ runId }, fn);
}

/** The run id of the load whose write is being handled, or null for every other write. */
export function currentImporterRun(): string | null {
  return scope.getStore()?.runId ?? null;
}
