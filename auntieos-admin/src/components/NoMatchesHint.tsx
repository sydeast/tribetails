import { EmptyHint } from './DenScreenKit';
import { GhostButton } from './Buttons';
import './NoMatchesHint.css';

/**
 * #2008: what a paged, searchable list says when nothing it holds matches.
 *
 * It names what was searched and over what window, in the Directory's form
 * ('No matches for "x".'), and offers the next step instead of leaving the
 * operator at a dead end: search every date or clear the search. Reaching
 * further back is the list's own "Load more" button, drawn just below. It
 * used to read "Nothing in the loaded KinTales matches this search", which
 * spoke about pages ("loaded") and offered nothing.
 */
export interface NoMatchesHintProps {
  /** What the list holds, plural and lower case where it reads mid-sentence: "KinTales", "invoices". */
  noun: string;
  /** The search box's text. Blank when only a filter emptied the list. */
  query: string;
  /** The filter that emptied the list when the search is blank, e.g. "Paid". Omit for none. */
  filterLabel?: string | undefined;
  /** The window, as `rangeLabel` names it: "the last 7 days", "the archive". */
  windowLabel: string;
  /** Widens the window to every date. Null when it already covers every date. */
  onSearchAllDates: (() => void) | null;
  /** Empties the search box. Null when the box is already empty. */
  onClearSearch: (() => void) | null;
}

export function noMatchesSentence({
  noun,
  query,
  filterLabel,
  windowLabel,
}: Pick<NoMatchesHintProps, 'noun' | 'query' | 'filterLabel' | 'windowLabel'>): string {
  const q = query.trim();
  if (q !== '') return `No ${noun} match "${q}" in ${windowLabel}.`;
  const label = (filterLabel ?? '').trim();
  if (label !== '') return `No ${label.toLowerCase()} ${noun} in ${windowLabel}.`;
  return `No ${noun} in ${windowLabel}.`;
}

export function NoMatchesHint(props: NoMatchesHintProps) {
  const { onSearchAllDates, onClearSearch } = props;
  return (
    <div className="no-matches">
      <EmptyHint>{noMatchesSentence(props)}</EmptyHint>
      {(onSearchAllDates !== null || onClearSearch !== null) && (
        <div className="no-matches__actions">
          {onSearchAllDates !== null && <GhostButton label="Search all dates" onClick={onSearchAllDates} />}
          {onClearSearch !== null && <GhostButton label="Clear search" onClick={onClearSearch} />}
        </div>
      )}
    </div>
  );
}
