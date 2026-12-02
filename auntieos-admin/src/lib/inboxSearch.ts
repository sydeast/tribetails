import type { ConversationSummary } from '../api/inbox';
import { displayContact, type InboxEntry } from './inboxChannels';

/**
 * #2008: the Inbox search, over the Messages threads and the Channels rows the
 * screen already holds. Android (`ui/inbox/InboxSearch.kt`) and the desktop
 * console (`screens/inbox/InboxSearch.kt`) match by the same rules.
 *
 * Text matches ignore case. A query that is a phone number ("555-0148",
 * "(512) 555 0148") matches on its digits, so the operator can type a number
 * the way it is printed on the row, while the row stores `+15125550148`.
 */

/** Digits of a query that reads as a phone number, or null when it does not. */
function phoneDigits(query: string): string | null {
  if (!/^[\d\s().+-]+$/.test(query)) return null;
  const digits = query.replace(/\D/g, '');
  return digits.length >= 3 ? digits : null;
}

export function inboxSearchMatches(query: string, fields: readonly string[]): boolean {
  const q = query.trim();
  if (q === '') return true;
  const needle = q.toLowerCase();
  if (fields.some((f) => f.toLowerCase().includes(needle))) return true;
  const digits = phoneDigits(q);
  return digits !== null && fields.some((f) => f.replace(/\D/g, '').includes(digits));
}

/** A Messages thread: the household and the last message's text. */
export function threadMatchesSearch(row: ConversationSummary, query: string): boolean {
  return inboxSearchMatches(query, [row.kinfolkName, row.lastMessagePreview]);
}

/** A Channels row: the household, the number or address, and the message text. */
export function channelEntryMatchesSearch(entry: InboxEntry, query: string): boolean {
  return inboxSearchMatches(query, [
    entry.kinfolkName,
    entry.counterpart,
    displayContact(entry.counterpart),
    entry.preview,
  ]);
}

/**
 * What an emptied list says, in the Directory's form ('No matches for "x".').
 * A narrowing tab other than All is named, because the search alone did not
 * empty the list.
 */
export function inboxNoMatchSentence(query: string, filterLabel: string | null): string {
  const q = query.trim();
  return filterLabel === null ? `No matches for "${q}".` : `No matches for "${q}" in ${filterLabel}.`;
}
