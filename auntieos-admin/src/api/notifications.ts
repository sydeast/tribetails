import { call } from '../lib/fns';
import { type CollectionSpec } from '../lib/firestore';
import type { FsTimeLike } from '../lib/time';

/**
 * One `notifications` row (mirrors the wasm `NotificationEntry` in
 * FirestoreClient.kt). Catalog-dispatched notifications written by MyTribe
 * Cloud Functions' notification subsystem (dispatcher.ts); clients never write
 * this collection directly.
 *
 * `createdAt` / `readAt` / `archivedAt` are written server-side as
 * `FieldValue.serverTimestamp()` (confirmed against dispatcher.ts,
 * markNotificationRead.ts, archiveNotification.ts), NOT ISO strings. The
 * Kotlin client normalizes them to ISO via a custom serializer at decode time;
 * the plain Firebase JS SDK used here hands back a real Firestore `Timestamp`
 * (or `null` while a serverTimestamp() write is still pending locally), so
 * this type says so rather than pretending it is already a string. Format via
 * `formatWhen` below, never `String(ts)`. The type is the wider `FsTimeLike`
 * because a stored row is not bound by what the writer intends: a hand-seeded
 * or imported row can hold an ISO string or epoch millis, and the formatters
 * read all of them (#1065).
 *
 * `readAt` is cleared with `FieldValue.delete()` on unread (not blanked to
 * `''` as the wasm model's string field is), so on the wire it is simply
 * ABSENT, hence optional here rather than a blank-string sentinel.
 *
 * EVERY document-sourced field below is optional, including ones dispatcher.ts
 * always writes today. This interface is a CAST over raw Firestore data, not a
 * validation of it: nothing checks a document actually has the field before
 * TypeScript promises its type, and a `.length` or `.slice()` on an absent one
 * throws, which React's error boundary turns into a blank Notifications page
 * over a single legacy or hand-seeded row. Read them through `str`/`rec`
 * (lib/coerce) or a `??`/`||` fallback at the point of use. `_id` stays
 * required, `useCollection` sets it from the document id, so it is never absent.
 *
 * NO DELIVERY STATE (operator ruling R5, 2026-08-03). `status`, `mode` and
 * `channels` used to sit here and were rendered as primary card content: the
 * row printed "bookings · trigger", "channels: email, sms" and a "dispatched"
 * pill, and the stat strip carried a "Dispatched" tile. That is the delivery
 * pipeline's state, not the notification's, and the operator's ruling was
 * blunt: "Channels, trigger, and dispatched are activity log not notification."
 * It now lives on `notificationDispatch/{id}` (id-matched to the notification),
 * and the record of what the pipeline DID is written to the hash-chained
 * `activity_log` as NOTIFICATION_DISPATCHED / NOTIFICATION_RECEIVED, which is
 * where the Activity Log screen shows it.
 *
 * Legacy documents still carry those three fields on the wire. They are simply
 * not read, which is what makes `mytribe/scripts/backfillNotificationDeliverySplit.ts`
 * a convergence step rather than a prerequisite: an unmigrated row renders
 * identically to a new one.
 */
/**
 * The resolved entity detail on a notification (`detail` below). Mirrors
 * `NotificationDetail` in mytribe/functions/src/notifications/types.ts.
 *
 * Every field optional, and an absent field is a real signal: the server could
 * not resolve it. `lib/notificationDetail.ts` turns this into labelled display
 * rows and drops the absent ones, which is the only place a renderer should
 * read it.
 */
export interface NotificationDetail {
  kinfolkName?: string;
  kinName?: string;
  serviceType?: string;
  bookingDate?: string;
  bookingTime?: string;
  notes?: string;
  invoiceNumber?: string;
  amount?: string;
  dueDate?: string;
  requestedBy?: string;
}

export interface NotificationEntry {
  _id: string;
  key?: string | undefined; // catalog key, e.g. 'kincare.booking.confirm'
  category?: string | undefined;
  recipientUid?: string | undefined;
  actorUid?: string | null;
  // AO-28: human-renderable content written by dispatcher.ts (title = catalog
  // `label`, description = catalog `description`) + the resolved actor identity.
  // Optional: notifications dispatched BEFORE this landed have neither, so the
  // UI falls back to `key` for the title and hides an absent actor.
  title?: string;
  description?: string;
  /**
   * #1943: the line under the title, built by the dispatcher from this copy's
   * own facts (the message, the reason, the score), or '' when the card's
   * detail already says it all. The list draws this and never `description`,
   * which on a staff copy is the catalog sentence describing the KIND of
   * notice for Notification settings. Absent on rows written before #1943.
   */
  staffLine?: string;
  actorName?: string | null;
  actorPhotoUrl?: string | null;
  /**
   * The entity this notification is ABOUT, resolved server-side at dispatch and
   * stamped on the doc (operator ruling R5, 2026-08-03).
   *
   * Every value here was already being computed by `enrichTemplateData` to fill
   * merge fields in the outbound email, and then discarded, so the card said "A
   * KinCare visit was assigned" and nothing more. The operator's list, verbatim:
   * "Who requested, For which kinfolk, what date, what time, wheres the notes."
   * That list is this interface.
   *
   * NEVER RECOMPUTED HERE. Resolving a booking client-side would need read
   * access to `families/{id}/bookings/**`, which an admin has and a recipient
   * kinfolk does not, so the two surfaces would disagree about the same
   * notification. An absent field means "not resolvable", never "empty": render
   * no line rather than a blank one.
   */
  detail?: NotificationDetail;
  createdAt?: FsTimeLike;
  readAt?: FsTimeLike;
  targetType?: string | undefined; // '' | 'booking' | 'invoice' | 'kintale' | 'kinfolk'
  targetId?: string | undefined;
  /**
   * #1647: how a `kincare.requested` request ended, stamped onto its rows by
   * the server (`onBookingEnvelopeResolve`) once the request leaves
   * `requested`: 'booked' | 'declined' | 'cancelled'. Absent while the request
   * is still waiting, and on every other key. A plain string because a stored
   * row is not bound by what the writer intends; read it through
   * `requestOutcomeLabel` in lib/notificationActions.ts.
   */
  requestResolution?: string | undefined;
  requestResolvedAt?: FsTimeLike;
  /**
   * The emitter's free-form merge bag, written verbatim by dispatcher.ts as
   * `data: args.data`. Typed `unknown` on purpose: it is whatever the calling
   * function passed to `enqueueNotification`, with no schema, so declaring
   * `Record<string, string>` here would be a promise nothing keeps. Read it
   * through `lib/coerce`'s `rec`/`str`, which `lib/notificationContext.ts`
   * does to pull the household reference out of it.
   */
  data?: unknown;
  /**
   * Set by `archiveNotification`, CLEARED TO NULL (not deleted) by
   * `unarchiveNotification`. So three shapes reach a client and only the first
   * means archived:
   *
   *   a real Timestamp   filed away
   *   null               archived once, then restored
   *   absent             never archived
   *
   * Which is why nothing reads this field directly: `isNotificationArchived` in
   * lib/notificationsFeed.ts is the single predicate, and it folds the last two
   * together. A `=== undefined` test would hide every restored row forever with
   * no error to notice.
   */
  archivedAt?: FsTimeLike;
}

/** True once the recipient has marked this notification read. */
export function isRead(entry: NotificationEntry): boolean {
  return entry.readAt !== undefined;
}

/**
 * The signed-in staff member's own notifications, newest first, capped at 200
 * (the same cap ActivityLog uses for its stream).
 *
 * ALWAYS FILTERED TO `recipientUid == uid` (#1837). This used to be an
 * unfiltered listen on the whole collection, which the rules allowed for the
 * owner, so every notice addressed to a household was listed here as a card,
 * and its Mark read, Mark unread and Archive buttons changed that household's
 * own list. A staff member's notices carry their own uid as `recipientUid` (the
 * dispatcher writes one doc per business admin), so this filter is the whole of
 * what the Notifications screen is for. What a household was sent is on the
 * Activity Log and on the household's own screens.
 *
 * `firestore.rules` now denies an unfiltered list for every role, so a caller
 * cannot get this wrong quietly: without the filter the listener errors.
 *
 * Needs the composite index `notifications: recipientUid ASC, createdAt DESC`
 * (mytribe/firestore.indexes.json), the same one the portal's list uses.
 *
 * `uid` is a parameter rather than read from `auth.currentUser` here so the
 * spec changes, and the listener re-subscribes, when the signed-in account
 * does. An empty uid still carries the filter: it matches no document and can
 * never widen to the collection.
 */
export function notificationsQueryFor(uid: string): CollectionSpec {
  return {
    path: 'notifications',
    order: ['createdAt', 'desc'],
    max: 200,
    filters: [['recipientUid', '==', uid]],
    // #1876: opened from the sidebar, the screen used to paint the browser's
    // Firestore cache first, which can be missing every notice written since
    // this browser last listened (a walk saw 108 where the server had 118, and
    // only a reload brought the rest). Wait for the server's answer instead,
    // the same rule the KinTale composer uses (#2267).
    serverAnswer: true,
  };
}
/**
 * markNotificationRead (recipient-only server-side: the caller must be the
 * notification's `recipientUid`, whatever their role). Stamps `readAt`
 * server-side. Server arg key is `notificationId`.
 */
export async function markNotificationRead(notificationId: string): Promise<void> {
  await call<{ notificationId: string }, { ok: true }>('markNotificationRead', { notificationId });
}

/** markNotificationUnread (inverse of markNotificationRead; clears `readAt`). */
export async function markNotificationUnread(notificationId: string): Promise<void> {
  await call<{ notificationId: string }, { ok: true }>('markNotificationUnread', { notificationId });
}

/**
 * bulkMarkNotificationsRead. Returns the number ACTUALLY marked, ids that are
 * missing, not addressed to the caller, or lack a `recipientUid` are
 * silently skipped server-side rather than erroring the whole batch, so this
 * count can be smaller than `ids.length` even on success.
 */
export async function bulkMarkNotificationsRead(ids: string[]): Promise<number> {
  const res = await call<{ ids: string[] }, { ok: true; marked: number }>('bulkMarkNotificationsRead', {
    ids,
  });
  return res.marked;
}

// Timestamp formatting is centralized + LOCAL (AO-18) in lib/time, re-exported
// so `import { formatWhen, dayKey } from '../api/notifications'` keeps working.
export { formatWhen, dayKey, machineWhen } from '../lib/time';
