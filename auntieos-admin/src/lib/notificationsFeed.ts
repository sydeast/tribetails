import { dayKey, isRead, type NotificationEntry } from '../api/notifications';
import { applicableNotificationActions, pendingRequestKey, type PendingRequestSet } from './notificationActions';
import { notificationKinfolkId } from './notificationContext';
import { dayKeyLabel } from './time';

/**
 * Pure `notifications` feed selectors, shared by the Notifications SCREEN and
 * the Inbox's Notifications digest strip.
 *
 * These used to live as a private helper inside `screens/Notifications.tsx`.
 * They moved here when the Inbox grew its own notifications section (Task 2.2,
 * restoring the archive's stacked Notifications + Messages layout): two
 * surfaces reading the same collection must agree on what "active" and
 * "unread" mean, and the way to guarantee that is one definition, not two
 * that happen to match today.
 *
 * Both surfaces subscribe through the SAME bounded listener
 * (`notificationsQueryFor` in `api/notifications.ts`, createdAt desc, capped
 * 200); nothing here re-queries Firestore.
 */

/**
 * Is this row filed away?
 *
 * ONE predicate, and it must stay one, because there are now TWO ways a doc can
 * be un-archived on the wire and only one of them is "the field is absent":
 *
 *   - a notification nobody ever archived has no `archivedAt` key at all
 *     (dispatcher.ts does not write one), and
 *   - a notification that was archived and then RESTORED carries
 *     `archivedAt: null`, because `unarchiveNotification` merge-writes null
 *     rather than deleting the field (see CALLABLE_CONTRACT.md: an absent field
 *     is unreachable by any future Firestore predicate, an explicit null is not).
 *
 * The old test was `r.archivedAt === undefined`, which would have read a
 * restored row as still archived and hidden it forever, with no error anywhere.
 * An undo that silently does nothing is worse than no undo at all, so the
 * null case is handled here, in the one place both the feed filter and the
 * facet read.
 */
export function isNotificationArchived(entry: NotificationEntry): boolean {
  return entry.archivedAt !== undefined && entry.archivedAt !== null;
}

/**
 * Archived notifications never reappear in the DEFAULT feed (the wasm
 * `activeNotifications` rule). Input order is preserved, so the server's
 * newest-first ordering survives.
 *
 * Still the default, but no longer the only view: `notificationsForArchived`
 * below is what lets the operator go and look at what they filed away, which is
 * the other half of making Archive reversible.
 */
export function activeNotifications(rows: readonly NotificationEntry[]): NotificationEntry[] {
  return rows.filter((r) => !isNotificationArchived(r));
}

/**
 * The three-state archive facet, mirroring the Invoices screen's exactly:
 * hide archived (the default), show them alongside the active feed, or show only
 * them. Kept as a shared selector rather than an inline filter so the screen and
 * its tests agree on what each mode means.
 *
 * Deliberately NOT a fourth filter chip. The chips answer "which category", and
 * archived-ness is orthogonal to that: an archived booking notification is still
 * a booking notification. Folding them together would make "Booking" and
 * "Archived" mutually exclusive, which is false.
 */
export type NotificationArchivedMode = 'hide' | 'include' | 'only';

export function notificationsForArchived(
  rows: readonly NotificationEntry[],
  mode: NotificationArchivedMode,
): NotificationEntry[] {
  if (mode === 'hide') return rows.filter((r) => !isNotificationArchived(r));
  if (mode === 'only') return rows.filter((r) => isNotificationArchived(r));
  return [...rows];
}

/**
 * The rows a digest strip should show: unread AND unarchived. Archiving is a
 * stronger signal than reading, so an archived-but-unread row is out; showing
 * it would resurrect something the operator deliberately filed away.
 */
export function unreadNotifications(rows: readonly NotificationEntry[]): NotificationEntry[] {
  return activeNotifications(rows).filter((r) => !isRead(r));
}

/**
 * Unread count for a badge. Only ever called on a RESOLVED stream: a count is
 * a claim, and `lib/async.ts` exists so nobody derives one from a failed read.
 */
export function unreadNotificationCount(rows: readonly NotificationEntry[]): number {
  return unreadNotifications(rows).length;
}

/**
 * How many of these rows are waiting on a DECISION from the operator.
 *
 * REPLACES `dispatchedNotificationCount`, which counted rows whose `status` the
 * dispatcher had stamped 'dispatched'. That figure fed the stat strip's third
 * tile, and it was the clearest expression of the problem operator ruling R5
 * named: it described the delivery pipeline's own health on a screen that is
 * supposed to describe the operator's workload. "Dispatched" is now recorded in
 * the hash-chained `activity_log` (NOTIFICATION_DISPATCHED) and the state itself
 * lives on `notificationDispatch/{id}`; neither belongs on a card or in a count
 * beside "Unread".
 *
 * What replaces it answers the question the screen should have been answering:
 * how many of these need you to do something. That is exactly the set whose
 * quick-action bar offers Approve / Deny, i.e. booking notifications carrying a
 * real target, so the number and the buttons can never disagree: both come from
 * the same `applicableNotificationActions` decision.
 *
 * Counted over the ACTIVE feed, like every other figure on the strip, so
 * archiving a row takes it out of all three counts together rather than out of
 * some of them.
 */
export function actionableNotificationCount(
  rows: readonly NotificationEntry[],
  pendingRequests: PendingRequestSet = null,
): number {
  // #2069: one per waiting REQUEST, not per row. Two notices about one request
  // are one decision. These are the new requests Bookings lists as waiting
  // (its count also holds move and cancellation asks, which are answered there).
  const waiting = new Set<string>();
  for (const r of activeNotifications(rows)) {
    const { bookingId } = applicableNotificationActions(r, { pendingRequests });
    if (bookingId !== '') waiting.add(pendingRequestKey(notificationKinfolkId(r), bookingId));
  }
  return waiting.size;
}

/**
 * #2910: the waiting requests no notice on this list speaks for, oldest ask
 * first, as the queue gives them.
 *
 * A notice is addressed to one account, and a request waits on the office
 * whoever was told. An owner account that is not on the business admin list
 * gets no notices, so counting its notices read 0 while Bookings had requests
 * waiting. The tile counts the queue; these are the ones the list draws from
 * the request itself.
 */
export function requestsWithoutNotice<R>(
  rows: readonly NotificationEntry[],
  queue: ReadonlyMap<string, R>,
): R[] {
  const told = new Set(
    notificationsNeedingDecision(rows, queue).map((r) =>
      pendingRequestKey(
        notificationKinfolkId(r),
        applicableNotificationActions(r, { pendingRequests: queue }).bookingId,
      ),
    ),
  );
  return [...queue].filter(([key]) => !told.has(key)).map(([, request]) => request);
}

/**
 * The rows the "mark read" bulk action should actually be sent.
 *
 * NOT simply "the selection". `bulkMarkNotificationsRead` returns how many it
 * really marked and skips rows already read, so sending a selection of five that
 * contains three read rows comes back as `marked: 2` and the screen reported
 * "Marked 2 of 5, the rest were already read or not yours to mark." That is a
 * partial-failure sentence for a batch in which nothing failed, on the most
 * ordinary action the screen has (select a day, mark it read).
 *
 * Narrowing to the unread subset here makes the count on the button, the count
 * sent to the server, and the count in any partial report all the same number,
 * so the warning fires only when something genuinely went wrong. Android
 * narrows the same way (`unreadSelected`).
 */
export function unreadAmong(
  rows: readonly NotificationEntry[],
  selectedIds: ReadonlySet<string>,
): string[] {
  return rows.filter((r) => selectedIds.has(r._id) && !isRead(r)).map((r) => r._id);
}

/** The bucket a row with a blank or absent `category` falls into. */
const UNCATEGORIZED = 'uncategorized';

/** #1887: words a stored key spells in lower case, as the app spells them. */
const KEY_WORDS: Readonly<Record<string, string>> = {
  pet: 'Kin',
  pets: 'Kin',
  kin: 'Kin',
  kinfolk: 'Kinfolk',
  kintale: 'KinTale',
  kintales: 'KinTales',
  kincare: 'KinCare',
  auntie: 'Auntie',
  aunties: 'Aunties',
  tribe: 'Tribe',
  sms: 'SMS',
  api: 'API',
};
/**
 * A dotted or underscored key as words: `account.welcome.kinfolk` becomes
 * "Account welcome Kinfolk". The last resort for a value with no label of its
 * own, so the operator reads words instead of a key (#1592).
 */
export function humanizeKey(raw: string): string {
  const words = raw
    .trim()
    .split(/[._\-\s]+/)
    .filter((w) => w !== '')
    .map((w) => KEY_WORDS[w.toLowerCase()] ?? w.toLowerCase())
    .join(' ');
  return words === '' ? '' : words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The card's headline (#1592). The dispatcher writes the catalog label as
 * `title`; a row without one, or whose title is only its key, reads the key as
 * words rather than printing `account.welcome.kinfolk`.
 */
export function notificationTitle(entry: Pick<NotificationEntry, 'title' | 'key'>): string {
  const key = (entry.key ?? '').trim();
  const title = (entry.title ?? '').trim();
  if (title !== '' && title !== key) return title;
  return humanizeKey(key) || 'Notification';
}

/**
 * Category words, in the vocabulary the notification settings already use for
 * their sections (`notifSections` in myNotificationsFormat.ts). The filter VALUE
 * stays the stored category; only the chip and the card say these.
 */
const CATEGORY_LABELS: Record<string, string> = {
  account: 'Account',
  home: 'Home and Kin',
  invoice: 'Billing',
  kintale: 'KinTales',
  marketing: 'Newsletters',
  messages: 'Messages',
  ratings: 'Ratings',
  schedule: 'Schedule',
  security: 'Security',
  visit: 'Visits',
  [UNCATEGORIZED]: 'Other',
};

/** A stored notification category as the operator reads it (#1592). */
export function notificationCategoryLabel(category: string | undefined): string {
  const key = (category ?? '').trim() || UNCATEGORIZED;
  return CATEGORY_LABELS[key.toLowerCase()] ?? humanizeKey(key);
}

/** Sentinel filter value for the "Unread" chip. Never a real category name. */
export const NOTIF_UNREAD_FILTER = ' unread';
/**
 * #1945: sentinel filter value for the "Needs a decision" chip, which the tile
 * of the same name also selects. Never a real category name.
 */
export const NOTIF_DECISION_FILTER = ' decision';
/**
 * #1945: the rows behind the "Needs a decision" tile. One row per waiting
 * request, the newest notice about it (the feed is newest first), because the
 * tile counts requests and two notices about one request are one decision.
 * The same `applicableNotificationActions` decision as the tile and the
 * Approve / Deny buttons, so the list, the count and the buttons agree.
 */
export function notificationsNeedingDecision(
  rows: readonly NotificationEntry[],
  pendingRequests: PendingRequestSet = null,
): NotificationEntry[] {
  const seen = new Set<string>();
  const out: NotificationEntry[] = [];
  for (const r of activeNotifications(rows)) {
    const { bookingId } = applicableNotificationActions(r, { pendingRequests });
    if (bookingId === '') continue;
    const key = pendingRequestKey(notificationKinfolkId(r), bookingId);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/**
 * The categories actually present in the feed, sorted. Ports the archive's
 * `NotificationsScreen.kt` FilterRow rule verbatim: the chips reflect what the
 * dispatcher really emitted, never an invented taxonomy that would leave the
 * operator clicking chips that match nothing.
 */
export function notificationCategories(rows: readonly NotificationEntry[]): string[] {
  const seen = new Set<string>();
  for (const r of rows) seen.add((r.category ?? '').trim() || UNCATEGORIZED);
  return [...seen].sort();
}

/**
 * #2070: the category chips to draw. The categories present, plus the active
 * filter when it is a category no longer present (its last row was archived,
 * restored or deleted under it). Dropping its chip left the filter on with
 * nothing highlighted, and the list read empty for a reason the screen no
 * longer showed. The chip stays until the operator picks another.
 */
export function notificationFilterCategories(rows: readonly NotificationEntry[], filter: string | null): string[] {
  const present = notificationCategories(rows);
  if (filter === null || filter === NOTIF_UNREAD_FILTER || filter === NOTIF_DECISION_FILTER) return present;
  return present.includes(filter) ? present : [...present, filter].sort();
}

/**
 * The rows visible under the active filter chip: `null` = All,
 * [NOTIF_UNREAD_FILTER] = unread (by the real `readAt` field),
 * [NOTIF_DECISION_FILTER] = the requests waiting on a decision (read against
 * `pendingRequests`, the live queue), anything else a category match. A category nothing matches yields an EMPTY list, not a silent
 * fallback to everything: the operator asked to narrow, so an empty result is
 * the honest answer and the screen says so.
 */
export function notificationsForFilter(
  rows: readonly NotificationEntry[],
  filter: string | null,
  pendingRequests: PendingRequestSet = null,
): NotificationEntry[] {
  if (filter === null) return [...rows];
  if (filter === NOTIF_UNREAD_FILTER) return rows.filter((r) => !isRead(r));
  if (filter === NOTIF_DECISION_FILTER) return notificationsNeedingDecision(rows, pendingRequests);
  return rows.filter((r) => ((r.category ?? '').trim() || UNCATEGORIZED) === filter);
}

/**
 * Day separators. Groups by LOCAL day (`dayKey`, see lib/time for why local and
 * not UTC), preserving the stream's own newest-first order both between groups
 * and within one. Rows whose `createdAt` has not round-tripped yet collect under
 * a single "Undated" separator rather than being dropped. The first element
 * is the header as read, "Nov 10, 2026" (#1828), never the `YYYY-MM-DD` key.
 */
export function notificationsByDay(
  rows: readonly NotificationEntry[],
): [string, NotificationEntry[]][] {
  const groups = new Map<string, NotificationEntry[]>();
  for (const r of rows) {
    const day = dayKey(r.createdAt);
    const bucket = groups.get(day);
    if (bucket) bucket.push(r);
    else groups.set(day, [r]);
  }
  return [...groups.entries()].map(([day, group]): [string, NotificationEntry[]] => [dayKeyLabel(day), group]);
}
