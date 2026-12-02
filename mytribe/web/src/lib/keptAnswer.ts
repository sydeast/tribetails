import { useRef } from 'react';
import type { QuerySnapshot } from './queryState';

/**
 * #1909: once Home has drawn a household's answer, a later read never takes it
 * off the screen.
 *
 * THE DEFECT. The 2026-11-10 walk saw Home drawn, then a few seconds later the
 * greeting went back to "Fetching your tribe…", both panels to their loading
 * lines with "Tap to sync", and the bell badge vanished, all at once, for more
 * than ten seconds. `viewOfQuery` draws data whenever a query has it, so a
 * plain background refetch cannot do that. Every section losing its answer at
 * the same moment means every query became a new one: the keys carry
 * `getActiveKinfolkId()`, and that id moves when the tribe resolves late. The
 * route guard lets Home through on a failed `getMyAccess` (#812), Home's reads
 * then answer for the household server-side with no id, and when access later
 * resolves (a reconnect, or the error screen's Retry) the keys move from
 * `undefined` to the household's id, which the cache has never seen. A failed
 * background refetch is the other way to lose a drawn screen: React Query keeps
 * the data but reports `error`, and Home then painted its failure screen over
 * a page that was fine.
 *
 * THE RULE. The last answer drawn is kept, bound to the household it was read
 * for, while the query underneath is waiting, refetching or has failed a
 * re-read. It is shown only while it is still the same household:
 *   - the same id, or
 *   - a household account (never an operator) crossing between "no id" and its
 *     id. Such an account has exactly one tribe (two or more is routed to
 *     /error), and a read with no id answers for that one, so it is the same
 *     household under two keys.
 * An operator steps between households, and a read with no id answers for her
 * FIRST household, which may not be the one she picked. For her a change of
 * key drops what was drawn, so one household's page never sits under another's
 * name. Sign-out clears the cache and leaves the screen, so nothing survives
 * that either.
 */
export interface KeptAnswer<T> {
  kinfolkId: string | undefined;
  data: T;
}

/** Whether an answer drawn for [drawnFor] may stand in for one wanted for [wanted]. */
export function sameHousehold(drawnFor: string | undefined, wanted: string | undefined, isOperator: boolean): boolean {
  if (drawnFor === wanted) return true;
  if (isOperator) return false;
  return drawnFor === undefined || wanted === undefined;
}

/**
 * The snapshot to draw: [q] itself while it has data (a failed re-read keeps
 * drawing it as data), else the kept answer for the same household, else [q]
 * as it is (loading, offline or failed with nothing drawn yet).
 */
export function keptSnapshot<T>(
  q: QuerySnapshot<T>,
  kinfolkId: string | undefined,
  kept: KeptAnswer<T> | null,
  isOperator: boolean,
): QuerySnapshot<T> {
  if (q.data !== undefined) return q.status === 'success' ? q : { ...q, status: 'success' };
  if (kept !== null && sameHousehold(kept.kinfolkId, kinfolkId, isOperator)) {
    return { status: 'success', fetchStatus: q.fetchStatus, data: kept.data };
  }
  return q;
}

/** [keptSnapshot] with the kept answer remembered across renders of one screen. */
export function useKeptAnswer<T>(q: QuerySnapshot<T>, kinfolkId: string | undefined, isOperator: boolean): QuerySnapshot<T> {
  const kept = useRef<KeptAnswer<T> | null>(null);
  if (q.data !== undefined) {
    kept.current = { kinfolkId, data: q.data };
  } else if (kept.current !== null && !sameHousehold(kept.current.kinfolkId, kinfolkId, isOperator)) {
    kept.current = null;
  }
  return keptSnapshot(q, kinfolkId, kept.current, isOperator);
}
