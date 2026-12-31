import {
  applicableNotificationActions,
  type NotificationRoute,
  type PendingRequestSet,
} from '../lib/notificationActions';
import { type NotificationEntry } from '../api/notifications';
import { GhostButton, PrimaryButton } from './Buttons';
import type { BatchBookingAction } from '../api/bookingsWrite';

/**
 * The per-row quick-action bar, ported from the archive's
 * `NotificationsScreen.kt` QuickActionBar.
 *
 * The archive rendered these as icon-only buttons. They are labelled here
 * instead: an operator triaging a feed should not have to learn seven glyphs to
 * tell "archive" from "deny", and the labels are what make the row screen-
 * readable without a tooltip.
 *
 * WHICH BUTTONS APPEAR is decided entirely by the pure
 * `applicableNotificationActions`, never by this component. That is the point of
 * the split: the "unknown targetType renders no Open button" rule is a decision
 * with a test, not a `&&` buried in JSX. A notification whose target this build
 * does not understand gets read/unread and Archive and nothing else, which is
 * strictly better than an Open button that navigates nowhere.
 */
/**
 * One kind of write this row can have in flight. Issue #707: a single `busy`
 * boolean disabled all six buttons for the ~10s a Mark read round trip took,
 * which read as the whole row hanging. Narrowed to the writes that are
 * actually running, so only the buttons that write the same thing show as
 * pending; the other CTAs stay live.
 */
export type NotificationPendingKind = 'read' | 'archive' | 'booking';

export interface NotificationQuickActionsProps {
  entry: NotificationEntry;
  /** Current read state, read off `readAt` by the parent. */
  read: boolean;
  /**
   * Current archive state. Decides which DIRECTION the file-away control points,
   * so an archived row offers Restore and never a second Archive that the server
   * would accept as a no-op restamp.
   */
  archived: boolean;
  /**
   * The kinds of write in flight for THIS row. A set, not a single value: the
   * read write and the archive write touch different fields on the same doc
   * and can genuinely run at once (an operator can mark read and archive in
   * the same click-through before either resolves), so a single "the" pending
   * kind would drop one of them and let its button fire a second call while
   * the first is still running.
   */
  pending: ReadonlySet<NotificationPendingKind>;
  onToggleRead: () => void;
  onArchive: () => void;
  onRestore: () => void;
  /** Handed a route from the pure table; the router performs the navigation. */
  onNavigate: (route: NotificationRoute) => void;
  /**
   * #1829: called as Open is pressed, before the navigation. The screen marks
   * an unread notice read here. Absent means Open only navigates.
   */
  onOpen?: () => void;
  /**
   * #1875: asks for the decision. The screen opens the confirm step that names
   * the household and the dates and says who will be told; nothing is sent
   * from this press alone.
   */
  onBookingAction: (bookingId: string, action: BatchBookingAction) => void;
  /**
   * #2069: the booking requests still waiting, or null while that read is in
   * flight or failed. Approve and Deny appear only on a request it holds.
   */
  pendingRequests?: PendingRequestSet;
  /** #2069: the waiting-requests read is in flight, so a request row says it is checking. */
  pendingRequestsLoading?: boolean;
  /**
   * #2200 / #2201: the signed-in account is an Auntie, so no Open or Create
   * quote into an owner-only screen is drawn. Absent means the owner.
   *
   * #2313: nor Approve and Deny on a booking request. Both answer through
   * `manageBookingSeries`, which refuses her, so the pair ended in a refusal.
   * The row still opens the request on Bookings, where she can read it.
   */
  isAuntie?: boolean;
  /**
   * #2907: how the waiting request's time has passed ("Time passed", "1 of 3
   * visits passed"), or null. It can no longer be booked, so Approve is not
   * drawn; Deny still answers it.
   */
  passedMark?: string | null;
}

export function NotificationQuickActions({
  entry,
  read,
  archived,
  pending,
  onToggleRead,
  onArchive,
  onRestore,
  onNavigate,
  onOpen,
  onBookingAction,
  isAuntie = false,
  pendingRequests = null,
  pendingRequestsLoading = false,
  passedMark = null,
}: NotificationQuickActionsProps) {
  const actions = applicableNotificationActions(entry, { isAuntie, pendingRequests });
  const bookingPending = pending.has('booking');
  const readPending = pending.has('read');
  const archivePending = pending.has('archive');

  return (
    // The card body toggles its detail on any click (issue #705). This bar
    // sits inside that body, so a click on any of its buttons must not also
    // bubble up and toggle the card.
    <div className="notif-row__actions" onClick={(e) => e.stopPropagation()}>
      {actions.bookingId !== '' && !isAuntie ? (
        <>
          {/* PrimaryButton's own `busy` prop ports Compose's `loading` and
              already draws a spinner in place of its leading slot, so Approve
              gets that for free. */}
          {passedMark === null ? (
            <PrimaryButton
              label="Approve"
              onClick={() => onBookingAction(actions.bookingId, 'APPROVE')}
              busy={bookingPending}
            />
          ) : (
            <span className="notif-row__outcome">{passedMark}</span>
          )}
          <GhostButton
            label="Deny"
            onClick={() => onBookingAction(actions.bookingId, 'REJECT')}
            disabled={bookingPending}
            leading={bookingPending ? <span className="notif-row__pending" aria-hidden="true" /> : undefined}
          />
        </>
      ) : null}

      {/* #2069: while the waiting queue reads, a request row says so rather
          than offering a decision it cannot vouch for. */}
      {actions.awaitingQueue && pendingRequestsLoading ? (
        <span className="notif-row__outcome" role="status">
          <span className="notif-row__pending" aria-hidden="true" /> Checking
        </span>
      ) : null}

      {/* #1647: an answered request says how it ended instead of offering a
          decision nobody can make any more. */}
      {actions.outcome !== null ? (
        <span
          className={
            actions.outcome === 'Booked'
              ? 'notif-row__outcome notif-row__outcome--booked'
              : 'notif-row__outcome'
          }
        >
          {actions.outcome}
        </span>
      ) : null}

      {/* Navigation is never disabled by a pending write: leaving the screen
          never races it, and a stuck call should not trap the operator on this
          row. */}
      {actions.open ? (
        <GhostButton
          label="Open"
          onClick={() => {
            onOpen?.();
            onNavigate(actions.open!);
          }}
        />
      ) : null}

      {actions.quote ? (
        <GhostButton label="Create quote" onClick={() => onNavigate(actions.quote!)} />
      ) : null}

      {/* GhostButton has no busy/loading state of its own (it ports
          GhostButton.kt, which has none either), so the pending indicator
          rides in the existing `leading` slot rather than adding one. */}
      <GhostButton
        label={read ? 'Mark unread' : 'Mark read'}
        onClick={onToggleRead}
        disabled={readPending}
        leading={readPending ? <span className="notif-row__pending" aria-hidden="true" /> : undefined}
      />
      {/* One control, two directions, chosen by the row's own state. Archiving
          used to have no inverse anywhere in the product, which made this button
          a one-way door; `unarchiveNotification` is the way back. */}
      <GhostButton
        label={archived ? 'Restore' : 'Archive'}
        onClick={archived ? onRestore : onArchive}
        disabled={archivePending}
        leading={archivePending ? <span className="notif-row__pending" aria-hidden="true" /> : undefined}
      />
    </div>
  );
}
