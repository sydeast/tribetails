import { useKinfolkRoster } from '../lib/useKinfolkRoster';
import { householdsWithUnknownIds, kinByEitherId, kinForDocument } from '../lib/kinCardId';
import { useCardLinks } from '../api/kinCardLinks';
import { useWorkSettings } from '../lib/useWorkSettings';
import { WorkSettingsNotice } from '../components/WorkSettingsNotice';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  KINTALES_DUE_QUERY,
  overdueBeforeWindowQuery,
  sessionsArchivePageQuery,
  sessionsWindowPageQuery,
  type SessionEntry,
} from '../api/sessions';
import { KIN_QUERY, type Kin } from '../api/directory';
import { transitionBookingStatus } from '../api/bookingsWrite';
import {
  sessionState,
  sessionStateInfo,
  sessionHousehold,
  sessionWindow,
  sessionDayKey,
  sessionDayLabel,
  groupSessionsByPhase,
  UPCOMING_WINDOW_DAYS,
  SESSION_STATE_TONE,
  clockStampsLine,
  type SessionDayGroup,
  type SessionPhase,
  type SessionState,
} from '../lib/sessionFormat';
import { cardLifecycleActionsFor, lifecycleNowIso } from '../lib/sessionLifecycle';
import { kinTaleSent, splitOwedKinTales } from '../lib/kinTaleTask';
import { useVisitLifecycle } from '../lib/useVisitLifecycle';
import { archiveDefaultRange, archiveFetchBounds, archiveRows, groupArchiveByBusinessDay } from '../lib/sessionArchive';
import { businessTodayIso } from '../lib/businessZoneTime';
import { useBusinessZone } from '../lib/useBusinessZone';
import { ClockStepWarningLine } from '../components/ClockStepWarningLine';
import { UndoDepartedAction } from '../components/UndoDepartedAction';
import { useVisitNoticeReach } from '../lib/useVisitNoticeReach';
import { actionNotifiesHousehold, noticeAbout, visitNoticeConfirmFor, visitRoutingSkip } from '../lib/visitNotice';
import { COMPLETE_OWNER_ONLY, completeRefusal } from '../lib/completeRule';
import { useArrivalRule } from '../lib/useArrivalRule';
import { useIsAuntie } from '../lib/useIsAuntie';
import { usePagedCollection } from '../lib/usePagedCollection';
import { useCollection, useDocById } from '../lib/firestore';
import { KINTALE_DRAFTS_QUERY, visitsWithSavedDraft } from '../lib/kinTaleDraftVisits';
import type { KinTaleEntry } from '../api/kinTales';
import { str, arr } from '../lib/coerce';
import { cutWhole } from '../lib/cutText';
import { bookingServiceName, type BookingCatalog } from '../lib/bookingFormat';
import { useBookingCatalog } from '../lib/useBookingCatalog';
import { directionsHref } from '../lib/directions';
import { addressLooksIncomplete, INCOMPLETE_ADDRESS_HINT } from '../lib/addressCompleteness';
import { DenScreenHeading, StatusPill, EmptyHint, ErrorHint } from '../components/DenScreenKit';
import { AsyncLoading } from '../components/AsyncRegion';
import { LoadingRow } from '../components/LoadingRow';
import { GhostButton, PrimaryButton } from '../components/Buttons';
import { HeldButton } from '../components/HeldButton';
import { Avatar } from '../components/Avatar';
import { Dialog } from '../components/Dialog';
import { AsyncRegion } from '../components/AsyncRegion';
import { VisitRouteIndicator } from '../components/VisitTrackingIndicator';
import { navKicker } from '../lib/nav';
import { useToast } from '../components/Toast';
import { useVisitClockAnnouncements } from '../lib/visitClockOutcome';
import './Sessions.css';

/** Which body of data the screen is showing: the day-of board, or older history. */
type ViewMode = 'window' | 'archive';

/**
 * What an EMPTY phase group says, per phase.
 *
 * The count chip beside the heading already reads 0, so repeating "nothing here"
 * would be a line that is true of any empty list on any screen. What the chip
 * CANNOT say is what the group covers, and that is the question an operator
 * looking at four zeroes actually has: is Overdue empty because no visit has
 * slipped, or because the board is not looking that far back? Each line answers
 * that by naming the phase's own rule.
 */
const PHASE_EMPTY: Record<SessionPhase, string> = {
  active: 'No visit is in flight.',
  overdue: 'No scheduled visit has slipped past its slot.',
  upcoming: `Nothing booked in the next ${String(UPCOMING_WINDOW_DAYS)} days.`,
  recent: 'Nothing wrapped today or yesterday.',
};

interface SessionsProps {
  /**
   * Open one visit. REQUIRED, and the only way a card head opens anything since
   * #753: selecting a card navigates to `/sessions/{id}`, which
   * `routes/SessionsView.tsx` supplies. This screen no longer holds a detail of
   * its own, so a mount without this prop would draw 30 card heads that do
   * nothing (the `ControlShell` dead-control rule).
   */
  onSelect: (sessionId: string) => void;
  /**
   * Open the KinTale composer on this visit ("Send the KinTale" on a departed
   * or completed card with no KinTale sent, #2123). Supplied by
   * `routes/SessionsView.tsx`, which owns the navigation.
   * ABSENT means the button is not rendered at all, rather than rendered as a
   * control that does nothing (the `ControlShell` dead-control rule).
   */
  onComposeKinTale?: (sessionId: string) => void;
  /**
   * Open one SENT KinTale ("View KinTale" on a departed or completed card whose
   * KinTale is sent). Same absent-means-hidden rule.
   */
  onViewKinTale?: (kinTaleId: string) => void;
  /**
   * #2199: whether an Auntie is signed in, from the access the admin layout
   * resolved before the screen drew, so Complete is held from the first paint.
   * Left out, the screen reads the token itself, a moment later.
   */
  isAuntie?: boolean;
}

/**
 * Admin Auntie Time (nav slug `sessions`; `lib/nav.ts` is explicit that the rail
 * label and the slug are not the same word).
 *
 * WHAT THIS SCREEN IS, per `ui-ideas/auntieos-auntie-time-2026-05-27.html` and
 * the operator's ruling on it in #703 ("we are not following the correct ui for
 * this screen period"). It is a DAY-OF BOARD: four always-present phase groups
 * (Active / Overdue / Upcoming / Recent), each wearing a count chip, holding
 * ACTION CARDS the operator can run a visit from without leaving the page.
 *
 * WHAT IT IS NO LONGER, and why each piece went. It had grown into a filtered,
 * sortable, paged list, and every one of those controls is absent from the mock:
 *   stat strip        three cards plus a "these counts cover N visits" line. A
 *                     board whose four groups are counted has already said this,
 *                     and said it about the rows on screen rather than about the
 *                     size of the fetch.
 *   filter tabs       All / Active / Scheduled / Completed / Cancelled. The
 *                     phase groups ARE the split, and a tab that hides three of
 *                     them hides the board.
 *   Sort select       soonest / latest. A run sheet reads forwards.
 *   DenPanel wrapper  a "Kin Care sessions" panel around everything. The screen
 *                     heading already names the screen.
 * The Archive survives as a single ghost link in the heading, because older
 * history has to stay reachable and it is not day-of work.
 *
 * EMPTY PHASES NOW RENDER. `groupSessionsByPhase` used to drop them, which is
 * how the walk reached a frame reading "9 visits fetched" above one empty hint
 * and nothing else. Four headings with count chips, some of them 0, is an
 * answer; a blank page is not.
 *
 * THE CARDS HOST WRITES, which is the part that makes this more than a layout
 * change. The clock buttons go through `lib/useVisitLifecycle.ts`, the same hook
 * `SessionDetail` drives, so there is one implementation of the four in-visit
 * writes rather than two that can disagree. "Complete" goes through
 * `transitionBookingStatus` instead, because completing a visit is terminal and
 * billable and the server owns that state machine (the split
 * `api/sessionsWrite.ts` documents). Both refresh the page after a write that
 * changed something: `usePagedCollection` is a one-shot `getDocs`, so without
 * that a card would keep painting the status it was fetched with while offering
 * the transitions of that old state.
 *
 * SessionDetail is still one click away, from the card's own header, and it
 * remains the home of the details editor, the note to office, the full route map
 * and the lifecycle stepper with its stamps. The board is the run sheet; the sheet is the record.
 *
 * THE DETAIL IS A ROUTE NOW, NOT A VIEW OF THIS SCREEN (#753). "KinCares should
 * have their own id numbers in the params. I don't want to refresh the KinCare."
 * It used to open in local state here, so the URL never changed and a refresh, a
 * shared link or the browser Back button lost the open visit. A card head
 * navigates to `/sessions/{id}` instead, and `routes/SessionDetailView.tsx`
 * mounts SessionDetail over the same by-id subscription this screen used to run.
 * That is why nothing below reads `kin_care_sessions` by id any more.
 */
export function Sessions({ onSelect, onComposeKinTale, onViewKinTale, isAuntie = false }: SessionsProps) {
  const [mode, setMode] = useState<ViewMode>('window');
  // #2041: Overdue sits between Active and Upcoming (the #702 ruling), and with
  // sixteen stale cards today's next visit was 28 wheel ticks down. The group
  // folds to its heading and count; the choice is remembered in this browser.
  const [overdueOpen, setOverdueOpenState] = useState<boolean>(readOverdueOpen);
  const setOverdueOpen = (open: boolean) => {
    setOverdueOpenState(open);
    writeOverdueOpen(open);
  };

  // #2185: asked once for the board, so no card points an Auntie to Settings.
  // #2199: the route already knows who is signed in (`isAuntie`), so her
  // Complete is held from the first paint; the token read stays as the answer
  // for a caller that passes nothing.
  const auntieRead = useIsAuntie();
  const auntie = isAuntie || auntieRead;

  // #1815: a tap on an Upcoming card moves the card to Active, often far above
  // the operator's place on the board, so what the household was told is said
  // again in a toast.
  const { showToast } = useToast();
  useVisitClockAnnouncements((_sessionId, message) => showToast(message, { tone: 'info', durationMs: 8000 }));

  // #2036: the Archive's FROM and TO are days on the BUSINESS's calendar. It
  // opens on the 30 days that end where Recent stops, so no wrapped visit sits
  // between the two lists; a box the operator has set is left alone.
  const businessZone = useBusinessZone();
  // #2105: the board's "today", and the day each visit belongs to, are on the
  // BUSINESS calendar, as the Archive's are and as Android and the desktop
  // console count them, wherever the browser is. Computed once per zone, not
  // per tick: "today" does not change mid-session.
  const todayIso = useMemo(() => businessTodayIso(businessZone), [businessZone]);
  // #2164: the clock and the arrival rule come off the shared work-settings
  // read (an Auntie's session reads it through the narrow staff read). This is
  // what the board says while it loads, and if it fails.
  const workSettings = useWorkSettings();
  const archiveToday = useMemo(() => businessTodayIso(businessZone), [businessZone]);
  const [pickedFrom, setArchiveFrom] = useState<string | null>(null);
  const [pickedTo, setArchiveTo] = useState<string | null>(null);
  const archiveRange = useMemo(() => {
    const opening = archiveDefaultRange(archiveToday);
    return { from: pickedFrom ?? opening.from, to: pickedTo ?? opening.to };
  }, [archiveToday, pickedFrom, pickedTo]);
  const archiveFrom = archiveRange.from;
  const archiveTo = archiveRange.to;
  /** The fetch reaches a day past each box; this keeps the picked business days. */
  const inArchiveRange = useCallback(
    (data: SessionEntry[]) => archiveRows(data, archiveRange, businessZone),
    [archiveRange, businessZone],
  );

  // One bounded, PAGED read either way. The spec is memoized on its inputs so a
  // re-render cannot churn the read (see CollectionSpec's own note, which the
  // paged hook inherits). Switching mode, or moving either archive bound, resets
  // the cursor and the page error, which is the hook's own contract: page two of
  // the day-of window must never append itself under the Archive's rows.
  const spec = useMemo(
    () => {
      if (mode !== 'archive') return sessionsWindowPageQuery(todayIso);
      const { fromDay, beforeDay } = archiveFetchBounds(archiveRange);
      return sessionsArchivePageQuery(fromDay, beforeDay);
    },
    [mode, archiveRange, todayIso],
  );
  const { state: rows, hasMore, more, loadMore, reload } = usePagedCollection<SessionEntry>(spec);
  // #1607: the overdue visits older than the window, so Overdue here counts the
  // same visits the Bookings list marks OVERDUE. Board mode only.
  const olderOverdueSpec = useMemo(() => overdueBeforeWindowQuery(todayIso), [todayIso]);
  const olderOverdue = useCollection<SessionEntry>(olderOverdueSpec);
  const withOlderOverdue = useCallback(
    (data: SessionEntry[]): SessionEntry[] => {
      if (olderOverdue.status !== 'ready') return data;
      const seen = new Set(data.map((r) => r._id));
      return [...data, ...olderOverdue.data.filter((r) => !seen.has(r._id))];
    },
    [olderOverdue],
  );
  // #2123: "KinTales to send". The visits the server left owing a KinTale
  // (completed with "KinTale required" on and nothing sent), at any age, live:
  // the task stays until the KinTale is sent. Read from the `kinTaleDue` stamp
  // alone, never from the settings document, which an Auntie cannot read: the
  // server clears every stamp when the switch goes off. The group shows while
  // something is owed (or the read failed); an owed visit is listed here and
  // not again in Recent.
  const kinTalesDue = useCollection<SessionEntry>(KINTALES_DUE_QUERY);
  const boardGroups = useCallback(
    (data: SessionEntry[]) =>
      splitOwedKinTales(withOlderOverdue(data), kinTalesDue.status === 'ready' ? kinTalesDue.data : []),
    [withOlderOverdue, kinTalesDue],
  );

  /**
   * THE TWO JOINS THE CARD NEEDS, both of them household-directory streams this
   * app already runs elsewhere (Directory, Gallery and Invoices read the same
   * two specs), not new queries invented here.
   *
   * `kinfolk` carries the SERVICE ADDRESS: the session document does not, and a
   * card whose whole job is getting an Auntie to a door has to show the door.
   * `kin` carries the PROFILE PHOTOS the mock stacks on a card.
   *
   * A read that has not landed, or a household with nothing on file, degrades to
   * the honest thing: no address line at all, and the status glyph in place of
   * the photo circles. Never a placeholder address and never a stock face, which
   * is the same rule `Avatar` already applies to a broken photo url.
   */
  const kinfolkState = useKinfolkRoster();
  const kinState = useCollection<Kin>(KIN_QUERY);
  // #2257: the visits with a saved KinTale draft, for the card's button.
  const draftRows = useCollection<KinTaleEntry>(KINTALE_DRAFTS_QUERY);
  const draftVisits = useMemo(
    () => visitsWithSavedDraft(draftRows.status === 'ready' ? draftRows.data : []),
    [draftRows],
  );
  const addressById = useMemo(() => {
    const map = new Map<string, string>();
    if (kinfolkState.status !== 'ready') return map;
    for (const kf of kinfolkState.data) map.set(kf._id, str(kf.serviceAddress).trim());
    return map;
  }, [kinfolkState]);
  // #2538: keyed by each Kin's card id too, so a visit stored under it still names its Kin.
  const cardHouseholds = useMemo(() => {
    if (kinState.status !== 'ready') return [];
    const docs = [
      ...(rows.status === 'ready' ? rows.data : []),
      ...(olderOverdue.status === 'ready' ? olderOverdue.data : []),
      ...(kinTalesDue.status === 'ready' ? kinTalesDue.data : []),
    ];
    return householdsWithUnknownIds(docs, new Set(kinState.data.map((k) => k._id)));
  }, [kinState, rows, olderOverdue, kinTalesDue]);
  const cardLinks = useCardLinks(cardHouseholds);
  const kinById = useMemo(() => {
    if (kinState.status !== 'ready') return new Map<string, Kin>();
    return kinByEitherId(kinState.data, (k) => k._id, cardLinks);
  }, [kinState, cardLinks]);
  const catalog = useBookingCatalog();

  const cardContext: CardContext = {
    auntie,
    todayIso,
    addressById,
    kinById,
    catalog,
    onSelect,
    onWritten: reload,
    draftVisits,
    ...(onComposeKinTale ? { onComposeKinTale } : {}),
    ...(onViewKinTale ? { onViewKinTale } : {}),
  };

  return (
    <div className="screen">
      {/* The mock's own heading, paw and all, and with no italic accent tail:
          the Directory mock marks its last word up as `<b>`, this one does not,
          so the kit's optional accent stays off here. */}
      <DenScreenHeading
        kicker={navKicker('sessions')}
        title="🐾 Auntie Time"
        subtitle={
          mode === 'archive'
            ? 'Older history, by day. Pick a range; the year shows on any day outside this one.'
            : 'Day-of view. Clock in, clock out, every KinCare in flight.'
        }
        trailing={
          <GhostButton
            label={mode === 'archive' ? 'Back to Auntie Time' : 'Archive'}
            onClick={() => setMode(mode === 'archive' ? 'window' : 'archive')}
          />
        }
      />

      <WorkSettingsNotice state={workSettings} />

      {mode === 'archive' && (
        <div className="sessions__range">
          <label className="sessions__range-field">
            <span className="sessions__control-label">From</span>
            <input
              type="date"
              className="sessions__range-input"
              value={archiveFrom}
              max={archiveTo}
              onChange={(e) => setArchiveFrom(e.target.value === '' ? null : e.target.value)}
            />
          </label>
          <label className="sessions__range-field">
            <span className="sessions__control-label">To</span>
            <input
              type="date"
              className="sessions__range-input"
              value={archiveTo}
              min={archiveFrom}
              onChange={(e) => setArchiveTo(e.target.value === '' ? null : e.target.value)}
            />
          </label>
        </div>
      )}

      <AsyncRegion
        state={rows}
        what="KinCare sessions"
        // The BOARD is never empty: four phase groups render whatever the data
        // says, so `isEmpty` is false there by construction and the "nothing on
        // the books" line rides UNDER the groups instead of replacing them. The
        // Archive is a plain list and keeps the ordinary empty state.
        isEmpty={(data) => mode === 'archive' && inArchiveRange(data).length === 0}
        loading={<LoadingRow label="Loading KinCare sessions…" className="sessions__hint" />}
        empty={<EmptyHint>No KinCares in this range.</EmptyHint>}
      >
        {(data) => (
          <>
            {mode === 'archive' ? (
              <DayList
                days={groupArchiveByBusinessDay(inArchiveRange(data), businessZone)}
                businessToday={archiveToday}
                ctx={cardContext}
              />
            ) : (
              <>
                {/* NO `d1`..`d4` entrance on the groups, though the mock staggers
                    them: base.css fills those with `both`, which pins a transform on
                    the group forever, and a transformed ancestor becomes the
                    containing block of every `position: fixed` descendant. The
                    lifecycle confirms are `Dialog`s rendered inside the card, so the
                    stagger would clamp them inside the group instead of centring
                    them on the viewport. */}
                <ul className="sessions__phases">
                  {(boardGroups(data).owed.length > 0 || kinTalesDue.status === 'error') && (
                    <OwedKinTalesGroup
                      rows={boardGroups(data).owed}
                      ctx={cardContext}
                      readError={
                        kinTalesDue.status === 'error'
                          ? { message: kinTalesDue.message, retry: kinTalesDue.retry }
                          : null
                      }
                    />
                  )}
                  {groupSessionsByPhase([...boardGroups(data).rest], todayIso, 'soonest', businessZone).map((p) => (
                    <li key={p.phase} className={`sessions__phase sessions__phase--${p.phase}`}>
                      <h3 className="sessions__phase-header">
                        {p.label}
                        <span className="sessions__phase-count">{p.count}</span>
                        {p.phase === 'overdue' && p.count > 0 && (
                          <button
                            type="button"
                            className="sessions__phase-toggle"
                            aria-expanded={overdueOpen}
                            aria-controls="sessions-overdue-cards"
                            onClick={() => setOverdueOpen(!overdueOpen)}
                          >
                            {overdueOpen ? 'Hide' : 'Show'}
                          </button>
                        )}
                      </h3>
                      {p.phase === 'overdue' && p.count > 0 && !overdueOpen ? null : p.count === 0 ? (
                        <p className="sessions__phase-empty">{PHASE_EMPTY[p.phase]}</p>
                      ) : (
                        <ul className="sessions__cards" id={p.phase === 'overdue' ? 'sessions-overdue-cards' : undefined}>
                          {p.days.flatMap((d) =>
                            d.rows.map((entry) => (
                              <SessionCard key={entry._id} entry={entry} ctx={cardContext} />
                            )),
                          )}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>

                {/* Says where the rest of the book is, under a board that is
                    genuinely holding nothing. The four groups above have already
                    said each phase is empty; this says that is not a fault. */}
                {data.length === 0 && (
                  <p className="sessions__hint">
                    Nothing on the books in this window. Older visits are in the Archive.
                  </p>
                )}
              </>
            )}

            {/* A FAILED PAGE IS NOT A FAILED LIST. The visits above are still
                true, the cursor has not advanced, and the failure is reported
                beside them rather than replacing them. That is why this is an
                inline alert and not the AsyncRegion banner. */}
            {hasMore && (
              <div className="sessions__more">
                <GhostButton
                  label={more.status === 'loading' ? 'Loading more…' : 'Load more'}
                  onClick={loadMore}
                  disabled={more.status === 'loading'}
                />
                {more.status === 'error' && (
                  <p className="sessions__more-error" role="alert">
                    Couldn&rsquo;t load more KinCare sessions. {more.message} The{' '}
                    {String(data.length)} already loaded are unaffected.
                    {more.retry && (
                      <button type="button" className="async-retry" onClick={more.retry}>
                        Retry
                      </button>
                    )}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </AsyncRegion>
    </div>
  );
}

/**
 * #2123: the Auntie's required "Send the KinTale" tasks, one card per visit,
 * newest first. Each card is the ordinary completed card, whose "Send the
 * KinTale" opens the composer; the visit leaves this group when the send lands.
 */
function OwedKinTalesGroup({
  rows,
  ctx,
  readError,
}: {
  rows: readonly SessionEntry[];
  ctx: CardContext;
  /** The older-visits read failed: the group holds only the board's own rows, and says so. */
  readError: { message: string; retry?: (() => void) | undefined } | null;
}) {
  return (
    <li className="sessions__phase sessions__phase--kintales">
      <h3 className="sessions__phase-header">
        KinTales to send
        <span className="sessions__phase-count">{rows.length}</span>
      </h3>
      {readError !== null && (
        <ErrorHint>
          Couldn&rsquo;t load older KinTales to send. {readError.message}
          {readError.retry && (
            <button type="button" className="async-retry" onClick={readError.retry}>
              Retry
            </button>
          )}
        </ErrorHint>
      )}
      {rows.length > 0 && (
        <ul className="sessions__cards">
          {rows.map((entry) => (
            <SessionCard key={entry._id} entry={entry} ctx={ctx} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** #2041: where this browser remembers whether the Overdue group is folded. */
export const OVERDUE_OPEN_KEY = 'auntieos.auntieTime.overdueOpen';

/** Open unless this browser folded it; unreadable storage reads as open. */
function readOverdueOpen(): boolean {
  try {
    return window.localStorage.getItem(OVERDUE_OPEN_KEY) !== 'false';
  } catch {
    return true;
  }
}

function writeOverdueOpen(open: boolean) {
  try {
    window.localStorage.setItem(OVERDUE_OPEN_KEY, open ? 'true' : 'false');
  } catch {
    // Storage blocked: the fold still holds until the page reloads.
  }
}

/** Everything a card needs beyond its own row, passed down whole rather than one prop at a time. */
interface CardContext {
  /** An Auntie is signed in (#2185): lines that send the owner to Settings name the owner instead. */
  auntie: boolean;
  todayIso: string;
  addressById: Map<string, string>;
  kinById: Map<string, Kin>;
  /** #1744: what a card's service is named against, never the stored `visit_60`. */
  catalog: BookingCatalog;
  onSelect: (sessionId: string) => void;
  /** Re-runs the paged read after a write that changed the document. */
  onWritten: () => void;
  onComposeKinTale?: (sessionId: string) => void;
  onViewKinTale?: (kinTaleId: string) => void;
  /** #2257: visits with a saved KinTale draft; their button reads "Finish the KinTale". */
  draftVisits: ReadonlySet<string>;
}

/** The Archive's day-grouped list, the one place a day header still earns its line. */
function DayList({
  days,
  businessToday,
  ctx,
}: {
  days: SessionDayGroup<SessionEntry>[];
  /** Today on the business's calendar, the one the day headers are counted from (#2036). */
  businessToday: string;
  ctx: CardContext;
}) {
  return (
    <ul className="sessions__list">
      {days.map((g) => (
        <li key={g.dayKeyValue} className="sessions__day-group">
          <h4 className="sessions__day-header">{sessionDayLabel(g.dayKeyValue, businessToday)}</h4>
          <ul className="sessions__cards">
            {g.rows.map((entry) => (
              <SessionCard key={entry._id} entry={entry} ctx={ctx} />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/**
 * The glyph standing in for a visit with no kin photos to show, transcribed from
 * the mock's own `.sicon` tiles: an arrow for a visit under way, a clock face
 * for one still ahead, a tick for a wrap, a cross for a cancellation. The tile
 * takes the state's tone as well (`data-tone`, resolved by the kit's CSS), which
 * is how the mock tints an on-my-way tile orange and a completed one teal.
 *
 * Decorative: every card names its state in the status chip beside this, so the
 * tile is `aria-hidden` at the render site rather than given a second accessible
 * name that a screen reader would read out twice.
 */
const STATE_GLYPH: Record<SessionState, string> = {
  scheduled: '◷',
  onMyWay: '↗',
  arrived: '◉',
  departed: '↘',
  completed: '✓',
  cancelled: '✕',
  unknown: '?',
};

/** `err.message` when there is one, else a plain sentence. Never an empty string. */
function messageOf(err: unknown): string {
  return err instanceof Error && err.message !== '' ? err.message : 'Unknown error.';
}

/**
 * One visit as the mock's action card.
 *
 * THE HEADER IS ONE BUTTON AND THE ACTION ROW SITS OUTSIDE IT, deliberately: a
 * button inside a button is invalid HTML and browsers resolve it by dropping one
 * of them, which would make the inline lifecycle controls unclickable on exactly
 * the cards that need them most. The header opens the detail; the action row
 * acts.
 */
function SessionCard({ entry, ctx }: { entry: SessionEntry; ctx: CardContext }) {
  const { auntie, todayIso, addressById, kinById, catalog, onSelect, onWritten, onComposeKinTale, onViewKinTale } =
    ctx;
  const state = sessionState(str(entry.status));
  const info = sessionStateInfo(state);
  const household = sessionHousehold(str(entry.kinfolkName));
  // The whole ENTRY, not its id: the clock writes the status straight to
  // Firestore now, and it decides legality, no-op and notification routing from
  // this row rather than reading the document back first.
  const clock = useVisitLifecycle(entry, household, onWritten, auntie);
  // #2039: a tap that does not fit the booking says so in the confirm.
  const businessZone = useBusinessZone();
  // #1840: the confirm's household line, from the server's answer (a member
  // login to send to, and the switch), asked when the confirm opens.
  const reach = useVisitNoticeReach(
    clock.pending !== null && actionNotifiesHousehold(clock.pending.action) && visitRoutingSkip(entry) === null
      ? str(entry.kinfolkId).trim()
      : null,
    // #2339: an Arrived or Departed after an undo the household already heard about.
    clock.pending !== null ? noticeAbout(entry._id, clock.pending.action) : null,
  );
  const noticeLine =
    clock.pending === null
      ? null
      : visitNoticeConfirmFor({ action: clock.pending.action, session: entry, reach, household, auntie });

  // "Complete" is NOT an in-visit clock action and so does not go through the
  // hook: completing a visit is terminal and billable, so it goes through
  // `transitionBookingStatus` like every other booking-status change, and the
  // server's refusal is what the operator reads. It is also the one button on
  // this card that still pays a cold start, deliberately -- the clock actions
  // beside it write straight to Firestore now, terminal ones never will.
  const [completing, setCompleting] = useState(false);
  const [completeAsked, setCompleteAsked] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  // #1608: the operator's arrival-and-departure rule, checked BEFORE the
  // confirm. The server still enforces it; this saves asking a question whose
  // answer is already known to be no, and then making the operator wait for it.
  const arrivalRule = useArrivalRule();

  // #2123: the server completes a visit on the write that departs it
  // (`functions/src/triggers/onKinCareSessionDeparted.ts`). The board's read is
  // one-shot, so a DEPARTED card watches its own document and re-reads the
  // board once it has moved on. A visit the arrival rule holds stays Departed,
  // and this read simply stays open on it.
  const departedLive = useDocById<SessionEntry>('kin_care_sessions', state === 'departed' ? entry._id : null);
  const settledStatus =
    departedLive.status === 'ready' && departedLive.data !== null ? str(departedLive.data.status) : '';
  useEffect(() => {
    if (state === 'departed' && settledStatus !== '' && sessionState(settledStatus) !== 'departed') onWritten();
  }, [state, settledStatus, onWritten]);

  function askComplete() {
    // #2199: completing a visit is the owner's. The card draws her a held
    // button with no way to get here; this is the same answer for a tap that
    // beat the read of who is signed in.
    if (auntie) {
      setCompleteError(COMPLETE_OWNER_ONLY);
      return;
    }
    const refusal = completeRefusal(arrivalRule, entry, auntie);
    if (refusal !== null) {
      setCompleteError(refusal);
      return;
    }
    setCompleteError(null);
    setCompleteAsked(true);
  }

  async function runComplete() {
    setCompleteAsked(false);
    // #2199: a confirm opened before her role was read asks the server nothing.
    if (auntie) {
      setCompleteError(COMPLETE_OWNER_ONLY);
      return;
    }
    setCompleting(true);
    setCompleteError(null);
    try {
      await transitionBookingStatus({
        sessionId: entry._id,
        action: 'COMPLETE',
        completedAt: lifecycleNowIso(),
      });
      onWritten();
    } catch (err) {
      setCompleteError(messageOf(err));
    } finally {
      setCompleting(false);
    }
  }

  // The mock's identity line: the service, the kin this visit covers, then when
  // it happens, as ONE line of dim text ("30 min · Biscuit & Gravy · 9:00 to
  // 9:30a"). It used to open with the kit's service pill; the mock draws no
  // pill on this line, so the service is a word in the sentence here. Blank
  // parts drop out rather than leaving a stranded separator, so a session with
  // no kin names reads "Dog Walk · Today · 09:00 to 10:00" instead of
  // "Dog Walk ·  · Today · ...".
  const kinNames = arr<string>(entry.kinNames)
    .map((n) => n.trim())
    .filter((n) => n !== '');
  // #1744: the KinCare's name. Blank still drops out of the line.
  const storedService = str(entry.serviceType).trim();
  const service = storedService === '' ? '' : bookingServiceName(storedService, catalog);
  // #2105: the card's day and clock are the business's, as its group's are.
  const dayKeyValue = sessionDayKey(str(entry.startTime), businessZone);
  const when = sessionWindow(str(entry.startTime), str(entry.endTime), businessZone);
  const day = dayKeyValue === 'Undated' ? '' : sessionDayLabel(dayKeyValue, todayIso);
  // The board carries no day headers (the mock has none), so the day rides on
  // the card's own line. That is also what keeps the AO-18 local-day fix visible
  // here: the same `sessionDayKey` / `sessionDayLabel` pair the day headers used,
  // rendered per card instead.
  const whenLine = day === '' ? when : `${day} · ${when}`;
  const metaLine = [service, kinNames.join(' & '), whenLine].filter((p) => p !== '').join(' · ');
  // #2043: only a visit that has been clocked in carries stamps worth reading.
  const stamps =
    state === 'arrived' || state === 'departed' || state === 'completed'
      ? clockStampsLine(str(entry.arrivedAt), str(entry.departedAt))
      : '';

  const address = addressById.get(str(entry.kinfolkId)) ?? '';
  // What the FAMILY wrote about their own house first, the office's internal
  // note second. Truncated the way Android's card truncates it: a run sheet
  // shows enough to recognize the instruction, and the detail sheet has the rest.
  const rawNote = str(entry.kinfolkNotes).trim() || str(entry.notes).trim();
  const note = rawNote.length > 120 ? `${cutWhole(rawNote, 120)}…` : rawNote;

  const kin = kinForDocument(arr<string>(entry.kinIds), kinById, (k) => k._id).filter(
    (k): k is Kin => k !== undefined,
  );
  const reportIds = arr<string>(entry.reportIds).filter((id) => id.trim() !== '');
  const firstReportId = reportIds[0];

  const clockActions = cardLifecycleActionsFor(state);
  // Transcribed from the mock card by card: Complete sits on the two states
  // BEFORE the Auntie has clocked in (its scheduled and on-my-way cards carry
  // it) and the write-up buttons take over from there. The server accepts
  // COMPLETE from all four pre-terminal states (`bookingTransitions.ts`), so
  // this is the mock narrowing an allowed set, never a guess at what will work.
  //
  // #2123 (operator ruling 2026-11-12): a visit is Completed at departure and a
  // KinTale never decides it. A DEPARTED card is a visit the server has not
  // completed yet (a moment after the tap, or held by the arrival rule), so it
  // keeps Complete, which re-asks `transitionBookingStatus` and shows the
  // reason. "Send the KinTale" is on every departed or completed card with no
  // KinTale sent (`sentReportCount`, never `reportIds`: Android lists a draft's
  // id there), whether or not "KinTale required" is on; once one is sent the
  // card offers View KinTale instead.
  const sent = kinTaleSent(entry);
  const visited = state === 'departed' || state === 'completed';
  const offersComplete = state === 'scheduled' || state === 'onMyWay' || state === 'departed';
  const offersCompose = visited && !sent && onComposeKinTale !== undefined;
  const offersView = visited && sent && firstReportId !== undefined && onViewKinTale !== undefined;
  const hasActions = clockActions.length > 0 || offersComplete || offersCompose || offersView;

  return (
    <li className={`sessions__card sessions__card--${info.cssClass}`}>
      <button type="button" className="sessions__card-head lift" onClick={() => onSelect(entry._id)}>
        {kin.length > 0 ? (
          <span className="sessions__photos">
            {kin.slice(0, 3).map((k) => (
              <Avatar
                key={k._id}
                className="sessions__photo"
                label={str(k.name) === '' ? 'Kin' : str(k.name)}
                imageUrl={k.profilePictureUrl}
                initials={str(k.name).slice(0, 2)}
                size={34}
              />
            ))}
          </span>
        ) : (
          <span className="sessions__glyph" data-tone={SESSION_STATE_TONE[state]} aria-hidden="true">
            {STATE_GLYPH[state]}
          </span>
        )}

        <span className="sessions__card-id">
          <span className="sessions__card-name">{household}</span>
          {metaLine !== '' && <span className="sessions__card-svc">{metaLine}</span>}
        </span>

        {/* The kit's capsule, in the state's tone, at the compact size the
            mock's `.pill` draws on a card row (9.5px, #780). Not struck through
            when cancelled: this mock draws its cancelled pill as the plain dim
            capsule, the same one the scheduled card wears. The wrapper span is
            the phone-width layout hook (Sessions.css moves it above the name). */}
        <span className="sessions__chip">
          <StatusPill label={info.chipLabel} tone={SESSION_STATE_TONE[state]} size="compact" />
        </span>
      </button>

      {/* Live only while the Auntie is inside the house. A DEPARTED visit has a
          finished route on the detail sheet, and claiming a live one here would
          be a claim about a phone that has stopped pinging. When THIS browser
          clocked the visit in (#772) the line says so, and says when it could
          not track. Otherwise (#2338, #2386) it reads the visit's route: the
          mock's live line while a phone is pinging, else when it last pinged. */}
      {state === 'arrived' && (
        <VisitRouteIndicator sessionId={entry._id} />
      )}

      {/* #2043: the arrival and departure the clock stamped, once there are any. */}
      {stamps !== '' && (
        <p className="sessions__stamps" data-testid="session-clock-stamps">
          {stamps}
        </p>
      )}

      {/* The mock's address chip is a control (pointer cursor, orange rim on
          hover), and on Android the same chip opens the maps app. Here it is
          the directions link the kinfolk profile already uses. */}
      {address !== '' && (
        <a className="sessions__addr" href={directionsHref(address)} target="_blank" rel="noopener">
          📍 {address}
        </a>
      )}
      {/* #1602: "18605" was all the walk's chip said, with no hint. */}
      {addressLooksIncomplete(address) && (
        <p className="sessions__addr-hint" role="note">
          {INCOMPLETE_ADDRESS_HINT}
        </p>
      )}
      {note !== '' && <p className="sessions__note">{note}</p>}
      {str(entry.invoiceId).trim() !== '' && <p className="sessions__invoice">Invoice linked</p>}

      {hasActions && (
        <div className="sessions__acts">
          {clockActions.map((a) =>
            a.tone === 'primary' ? (
              <PrimaryButton
                key={a.action}
                label={a.cardLabel}
                onClick={() => clock.ask(a)}
                disabled={clock.saving || completing}
              />
            ) : (
              <GhostButton
                key={a.action}
                label={a.cardLabel}
                // The mock's "↶ Undo arrived". Decorative: the button's
                // `leading` slot is aria-hidden, so the name stays the label.
                leading={a.action === 'UNDO_ARRIVAL' ? <span>↶</span> : undefined}
                onClick={() => clock.ask(a)}
                disabled={clock.saving || completing}
              />
            ),
          )}
          {/* #2199, operator ruling 2026-11-14: for an Auntie Complete "is
              disabled but visible". It keeps its place on the card and says
              why on hover, focus or a press; nothing behind it can run. */}
          {offersComplete &&
            (auntie ? (
              <HeldButton label="Complete" reason={COMPLETE_OWNER_ONLY} />
            ) : (
              <GhostButton label="Complete" onClick={askComplete} disabled={clock.saving || completing} />
            ))}
          {/* The mock's one teal button (`.btn.teal`): the write-up is a different
              kind of step from the clock, and it wears the KinTale hue rather
              than brand orange. `sessions__btn--teal` recolours the kit button;
              Buttons has no tone prop and this is its only caller. */}
          {offersCompose && onComposeKinTale !== undefined && (
            <PrimaryButton
              label={ctx.draftVisits.has(entry._id) ? 'Finish the KinTale' : 'Send the KinTale'}
              leading={<span>✈</span>}
              className="sessions__btn--teal"
              onClick={() => onComposeKinTale(entry._id)}
            />
          )}
          {offersView && onViewKinTale !== undefined && firstReportId !== undefined && (
            <GhostButton label="View KinTale" onClick={() => onViewKinTale(firstReportId)} />
          )}
        </div>
      )}

      {/* #2250: for a few minutes after Departed. Draws nothing otherwise. */}
      <UndoDepartedAction session={entry} household={household} onUndone={onWritten} className="sessions__acts" />

      {/* THE STATUS TAP STAYS PESSIMISTIC AND NOW SAYS SO (ruling, 2026-09-12).
          The buttons above already disable while the write is away, which was
          the whole of the feedback: a greyed GhostButton and nothing else, so a
          wedged `updateDoc` left the operator looking at a dead row with no way
          forward. This adds the moving cue, and at 10s the "Sync now" offer.
          It does NOT paint the new status; that still arrives from the server,
          as `clock.write` below. `clock.retry` re-sends the same transition,
          which is safe because `patchVisitLifecycle` answers `changed: false`
          rather than writing twice. */}
      {clock.saving && (
        <AsyncLoading what="the visit clock" retry={clock.retry ?? undefined}>
          <LoadingRow label="Updating the visit clock…" className="sessions__hint" />
        </AsyncLoading>
      )}
      {clock.write.status === 'error' && (
        <ErrorHint>Couldn&rsquo;t update the visit clock. {clock.write.message}</ErrorHint>
      )}
      {clock.write.status === 'done' && (
        <p className="sessions__ok" role="status">
          {clock.write.message}
        </p>
      )}
      {completeError !== null && (
        <ErrorHint>Couldn&rsquo;t complete this visit. {completeError}</ErrorHint>
      )}

      {clock.pending !== null && (
        <Dialog
          title={clock.pending.cardTitle}
          onClose={clock.dismiss}
          footer={
            <>
              <GhostButton label="Not yet" onClick={clock.dismiss} />
              <PrimaryButton label={clock.pending.cardConfirmLabel} onClick={clock.confirm} />
            </>
          }
        >
          {/* Future tense, and a confirm label the operator has not already
              pressed once: the BookingActions confirm-copy rule. The gate is
              here and not only on the detail sheet because these writes notify a
              household, and a mis-tap on a dense board is easier than one on a
              sheet with a single action row. */}
          <p>{clock.pending.confirmBody(household)}</p>
          <ClockStepWarningLine action={clock.pending.action} session={entry} businessZone={businessZone} />
          {/* #1794, #1840: promises a notice only when the server says one can
              be sent, and otherwise says why not. Says it is checking while
              that answer is on its way. */}
          {noticeLine !== null && <p role="status">{noticeLine}</p>}
        </Dialog>
      )}

      {completeAsked && !auntie && (
        <Dialog
          title="Mark this visit completed?"
          onClose={() => setCompleteAsked(false)}
          footer={
            <>
              <GhostButton label="Not yet" onClick={() => setCompleteAsked(false)} />
              <PrimaryButton label="Yes, mark it completed" onClick={() => void runComplete()} />
            </>
          }
        >
          {/* #2263: Complete ends the visit, so it says when the time does not fit, as Departed does. */}
          <ClockStepWarningLine action="COMPLETE" session={entry} businessZone={businessZone} />
          {/* Where the card GOES is stated, because it moves: a visit completed
              today is a wrap from today, so it lands in Recent rather than
              leaving the board. */}
          <p>
            {household}&rsquo;s visit will be marked Completed and move to Recent. It is billable
            from that point.
          </p>
        </Dialog>
      )}
    </li>
  );
}
