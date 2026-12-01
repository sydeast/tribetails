import type { CollectionSpec } from './firestore';
import type { KinTaleEntry } from '../api/kinTales';
import { kinTaleState } from './kinTaleFormat';

/**
 * #2257: which visits on the Auntie Time board already have a saved KinTale
 * draft, so the card's button can say "Finish the KinTale" instead of looking
 * like a visit with nothing written.
 *
 * One equality read over the unsent drafts (no composite index, the shape the
 * composer's per-visit read already uses), filtered in memory by visit. Drafts
 * are few: a draft is either sent or deleted once its visit is written up.
 */
export const KINTALE_DRAFTS_QUERY: CollectionSpec = {
  path: 'kin_care_reports',
  order: ['createdAt', 'desc'],
  max: 200,
  filters: [['status', '==', 'DRAFT']],
  unordered: true,
};

/**
 * A row the composer's "Send the KinTale" would reopen (#2040): positively a
 * DRAFT, never sent, and tied to a visit. Shared with
 * `screens/KinTaleCompose.tsx#savedDraftForVisit`, so the mark on the card is
 * true exactly when the button reopens a draft.
 */
export function isSavedVisitDraft(r: KinTaleEntry): boolean {
  return (
    (r.sessionId ?? '').trim() !== '' && kinTaleState(r.status ?? '') === 'draft' && (r.sentAt ?? '').trim() === ''
  );
}

/** The visit ids that have at least one saved, unsent KinTale draft. */
export function visitsWithSavedDraft(reports: readonly KinTaleEntry[]): Set<string> {
  const out = new Set<string>();
  for (const r of reports) if (isSavedVisitDraft(r)) out.add((r.sessionId ?? '').trim());
  return out;
}
