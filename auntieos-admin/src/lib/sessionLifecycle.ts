import { type SessionState } from './sessionFormat';
import { type VisitLifecycleAction } from '../api/sessionsWrite';
import { formatWhenInZone } from './time';

/**
 * WHAT THE AUNTIE TIME DETAIL OFFERS, and the one text transform it applies.
 *
 * Pure functions with their own tests, deliberately separate from the screen,
 * the same way `lib/sessionFormat.ts` owns the read-side classification the
 * screen renders. Two things live here:
 *
 *   `lifecycleActionsFor`  which clock buttons a given state shows
 *   `appendOfficeNote`     the timestamped note format
 *
 * THE BUTTON LIST IS A COURTESY, NOT THE ENFORCEMENT, and that distinction is
 * load-bearing enough to repeat wherever it applies. This map exists so the
 * operator is not shown a control that will fail -- exactly what Android's
 * `LifecycleButton` `enabled = ... && status == ...` gates are, and it is
 * transcribed from them rather than re-derived.
 *
 * WHERE THE REAL GUARD IS DEPENDS ON THE ACTION, and this used to be one
 * sentence pointing at `functions/src/lib/visitLifecycle.ts`. Since the field
 * tap stopped paying a Cloud Run cold start it is two:
 *
 *   the four in-visit actions   `mytribe/firestore.rules:487`. The web clock
 *                               writes them straight to the document now
 *                               (`api/sessionsWrite.ts#patchVisitLifecycle`),
 *                               so the rules are what refuse a client anything
 *                               terminal. `lib/visitLifecyclePatch.ts` runs the
 *                               state machine before the write, which catches a
 *                               stale row this browser can see but not one it
 *                               cannot -- that is the accepted cost, and it is
 *                               Android's cost too.
 *   COMPLETE / CANCEL           `transitionBookingStatus`, server-side and
 *                               audited inside the write, unchanged.
 *
 * `functions/src/lib/visitLifecycle.ts` is still the authority behind the
 * `setVisitLifecycle` callable, which is still deployed and still correct. It
 * is simply no longer what a button press goes through.
 */

export interface LifecycleActionDef {
  action: VisitLifecycleAction;
  /** The label on the SessionDetail sheet, where the framing is the office clock. */
  label: string;
  /**
   * The same action's label on an Auntie Time CARD. The board is the day-of run
   * sheet, and the mock spells the clock in the words the operator uses at the
   * door: OMW, Arrived, Departed, Undo arrived. Transcribed from
   * `ui-ideas/auntieos-auntie-time-2026-05-27.html`.
   *
   * A second field rather than a rename: "Clock in" / "Clock out" is what the
   * detail sheet has said since #397 L19, and it is the right phrasing beside a
   * lifecycle stepper of stamped clock times. One action, two surfaces, two
   * vocabularies, one definition.
   */
  cardLabel: string;
  /**
   * #2042: the card's confirm dialog title and confirm button. They name the
   * step the way the card button and the status chip do (On the way, Arrived,
   * Departed, Undo arrived), so one step never reads as two. The detail sheet
   * keeps `label` / `confirmLabel`, whose button says Clock in.
   */
  cardTitle: string;
  cardConfirmLabel: string;
  tone: 'primary' | 'ghost';
  /**
   * Future tense, per the BookingActions confirm-copy rule. What happens to the
   * VISIT only: whether the household is told is a separate line the dialog
   * takes from `lib/visitNotice.ts#visitNoticeConfirmLine` (#1794), because it
   * depends on the household-notices switch and the household's portal account.
   */
  confirmBody: (household: string) => string;
  confirmLabel: string;
}

const ON_MY_WAY: LifecycleActionDef = {
  action: 'ON_MY_WAY',
  label: 'On the way',
  cardLabel: 'OMW',
  cardTitle: 'On the way',
  cardConfirmLabel: 'Yes, mark it on the way',
  tone: 'primary',
  // #1794: the household half of this confirm is `lib/visitNotice.ts`'s, and
  // only promises a notice that can actually be sent.
  confirmBody: () => 'The visit moves to On the way.',
  confirmLabel: 'Yes, mark it on the way',
};

const ARRIVED: LifecycleActionDef = {
  action: 'ARRIVED',
  label: 'Clock in',
  cardLabel: 'Arrived',
  cardTitle: 'Arrived',
  cardConfirmLabel: 'Yes, mark it arrived',
  tone: 'primary',
  confirmBody: () => 'The arrival time is stamped now.',
  confirmLabel: 'Yes, clock in',
};

const DEPARTED: LifecycleActionDef = {
  action: 'DEPARTED',
  label: 'Clock out',
  cardLabel: 'Departed',
  cardTitle: 'Departed',
  cardConfirmLabel: 'Yes, mark it departed',
  tone: 'primary',
  // #2123 (operator ruling 2026-11-12): departure is completion. The server
  // completes the visit on this write (`functions/src/triggers/
  // onKinCareSessionDeparted.ts`); a KinTale never decides it.
  confirmBody: () => 'The departure time is stamped now and the visit is marked Completed.',
  confirmLabel: 'Yes, clock out',
};

/** #2038: what the office reads before undoing an arrival. */
export const UNDO_ARRIVAL_CONFIRM =
  'The arrival and departure times are cleared and the visit goes back to where it was. ' +
  'The household is sent nothing about the undo. If they were told about the arrival, that notice comes off their notifications list. ' +
  'An email, text or push already sent stays sent.';
/** #2038: the undo is quiet. True of every undo, whatever was on the household's list. */
export const UNDO_ARRIVAL_SENT_NOTHING = 'No message was sent about the undo.';

/** #2357: shown while the server's record of what the undo took off the list is on its way. */
export const UNDO_ARRIVAL_CHECKING = `${UNDO_ARRIVAL_SENT_NOTHING} Checking the household's notifications list.`;

/** #2357: the notices one Undo arrival took off the household's notifications list, as the server recorded them. */
export interface UndoneArrivalNotices {
  arrived: boolean;
  departed: boolean;
}

/**
 * #2357: what the office reads once the arrival is undone. It used to say
 * "The arrival notice is off the household's notifications list" after every
 * undo, including one for a household that was never told. It now says an
 * entry came off only when the server recorded that one did
 * (`visit_step_notices/{visit}__undo_arrival__{arrival}`), and says plainly
 * when the household was not told about the step.
 *
 * @param off the server's record, or null when none arrived in time: the
 *        sentence then claims nothing about their list.
 * @param fromDeparted the visit read Departed when it was undone, so there
 *        was a departure the household could have been told about too.
 */
export function undoArrivalDoneSentence(off: UndoneArrivalNotices | null, fromDeparted: boolean): string {
  if (off === null) return UNDO_ARRIVAL_SENT_NOTHING;
  if (off.arrived && off.departed) {
    return `${UNDO_ARRIVAL_SENT_NOTHING} The arrival and departure notices are off the household's notifications list.`;
  }
  if (off.arrived) return `${UNDO_ARRIVAL_SENT_NOTHING} The arrival notice is off the household's notifications list.`;
  if (off.departed) {
    return `${UNDO_ARRIVAL_SENT_NOTHING} The household was not told about the arrival. The departure notice is off their notifications list.`;
  }
  return fromDeparted
    ? `${UNDO_ARRIVAL_SENT_NOTHING} The household was not told about the arrival or the departure, so nothing was on their notifications list.`
    : `${UNDO_ARRIVAL_SENT_NOTHING} The household was not told about the arrival, so nothing was on their notifications list.`;
}

const UNDO_ARRIVAL: LifecycleActionDef = {
  action: 'UNDO_ARRIVAL',
  label: 'Undo arrival',
  cardLabel: 'Undo arrived',
  cardTitle: 'Undo arrived',
  cardConfirmLabel: 'Yes, undo arrived',
  tone: 'ghost',
  // #2038: the undo is quiet. The household is sent nothing; the arrival's
  // entry comes off their notifications list, and what already went out stays.
  confirmBody: () => UNDO_ARRIVAL_CONFIRM,
  confirmLabel: 'Yes, undo the arrival',
};

/**
 * The clock actions offered from one state.
 *
 * TRANSCRIBED FROM `HomeScreen.kt#TodayVisitCardView` plus Auntie Time's
 * "Undo Arrival" (`ui/admin/KinCareSessionsScreen.kt#ActionRow`):
 *
 *   scheduled  On the way (Android: enabled at SCHEDULED)
 *              Clock in   (Android: enabled at SCHEDULED **or** ON_MY_WAY --
 *                          an Auntie already at the door has no on-my-way to
 *                          declare, and Android does not make her fake one)
 *   onMyWay    Clock in
 *   arrived    Clock out, Undo arrival
 *   departed   Undo arrival  (Android offers undo from DEPARTED too; it does
 *                          NOT offer a re-clock-in, which is why ARRIVED is
 *                          absent here -- undo first, then clock in again)
 *
 * NOTHING for completed / cancelled / unknown. A terminal visit's clock is
 * closed, and an unrecognized status is classified UNKNOWN rather than guessed
 * into a bucket (the AO-12 discipline), so it gets no controls at all rather
 * than the controls of whichever state it might have been.
 */
export function lifecycleActionsFor(state: SessionState): readonly LifecycleActionDef[] {
  switch (state) {
    case 'scheduled':
      return [ON_MY_WAY, ARRIVED];
    case 'onMyWay':
      return [ARRIVED];
    case 'arrived':
      return [DEPARTED, UNDO_ARRIVAL];
    case 'departed':
      return [UNDO_ARRIVAL];
    case 'completed':
    case 'cancelled':
    case 'unknown':
      return [];
  }
}

/**
 * The clock actions an Auntie Time CARD offers, which is the same map as
 * `lifecycleActionsFor` in every state but one.
 *
 * DEPARTED shows no clock action on the board. The mock's departed card carries
 * the write-up alone, and that is the right reading of what the board is for: a
 * visit that is already clocked out is finished (since #2123 the server marks
 * it Completed on that write), and the run sheet's next move on it is the
 * KinTale. Undoing
 * an arrival at that point is a correction, not a step, and corrections belong
 * on the detail sheet, which still offers it (a card is one click from there).
 *
 * `Complete`, `Send the KinTale` and `View KinTale` are NOT in this list and
 * never will be: they are not in-visit clock actions at all. Complete goes
 * through `transitionBookingStatus` (terminal and billable, the server owns
 * it) and the two KinTale buttons are navigation. `Sessions.tsx` owns those
 * three.
 */
export function cardLifecycleActionsFor(state: SessionState): readonly LifecycleActionDef[] {
  if (state === 'departed') return [];
  return lifecycleActionsFor(state);
}

/**
 * Appends a timestamped office note to a session's existing `notes`.
 *
 * PORTS `ui/admin/KinCareSessionsScreen.kt#appendOfficeNote`, format included:
 *
 *     [2026-05-19T14:23:00Z] (office) {body}
 *
 * Newest FIRST -- the new line is prepended -- because every notes preview in
 * both apps shows the head of the string, so appending would bury the note the
 * office needs to see behind however many came before it.
 *
 * `nowIso` is a parameter rather than a `new Date()` inside, so the format is
 * testable without freezing the clock, and it is stamped to whole seconds with
 * a `Z` suffix exactly as Android's `nowIso()` does
 * (`Instant.now().toString().substringBefore('.') + "Z"`) -- a millisecond
 * precision that differed between the two clients would make the same note look
 * like two different formats depending on which app wrote it.
 *
 * A blank addition is a no-op that returns the existing notes untouched. The
 * caller gates on non-blank already; this is the defensive half, matching
 * Android's `if (trimmedAdd.isBlank()) return existing`.
 */
export function appendOfficeNote(existing: string, addition: string, nowIso: string): string {
  const trimmed = addition.trim();
  if (trimmed === '') return existing;
  const stamped = `[${nowIso}] (office) ${trimmed}`;
  return existing.trim() === '' ? stamped : `${stamped}\n${existing}`;
}

/**
 * Android's `nowIso()`: a UTC instant truncated to whole seconds. Kept here
 * beside `appendOfficeNote`, which is the only thing whose STORED format
 * depends on it.
 */
export function lifecycleNowIso(now: Date = new Date()): string {
  return `${now.toISOString().split('.')[0]}Z`;
}

/** The `[2026-11-05T21:32:52Z]` stamp `appendOfficeNote` (and Android) writes. */
const NOTE_STAMP = /\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\]/g;

/**
 * The visit notes as the operator reads them (#1592): each stored
 * `[2026-11-05T21:32:52Z]` stamp shows as `[Nov 5, 2026 15:32]` in `timeZone`
 * (the business zone; #1828 admin shape). The STORED
 * text is untouched: both clients write and parse that format.
 */
export function readableVisitNotes(notes: string, timeZone: string, now: Date = new Date()): string {
  // #1828: "[Nov 5, 2026 15:32]", the admin day and 24-hour clock, always with
  // the year. `now` no longer changes the result.
  void now;
  return notes.replace(NOTE_STAMP, (whole, iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return whole;
    return `[${formatWhenInZone(d, timeZone)}]`;
  });
}

/** Field keys `updateKinCareSession` reports back, as the operator names them. */
const SESSION_FIELD_LABELS: Readonly<Record<string, string>> = {
  serviceType: 'service',
  serviceDurationMinutes: 'visit length',
  kinIds: 'kin on this visit',
};

/**
 * "Saved: visit length." for a save of the visit's details (#1592). It used
 * to print the server's field keys ("Saved: serviceDurationMinutes."). A key
 * with no label is left out rather than shown raw.
 */
export function savedVisitFieldsMessage(updated: readonly string[]): string {
  const labels = updated.map((k) => SESSION_FIELD_LABELS[k]).filter((l): l is string => l !== undefined);
  return labels.length === 0 ? 'Saved.' : `Saved: ${labels.join(', ')}.`;
}
