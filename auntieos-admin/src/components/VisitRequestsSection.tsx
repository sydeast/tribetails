import { useEffect, useRef, useState } from 'react';
import {
  listRescheduleRequests,
  resolveBookingRescheduleRequest,
  type RescheduleRequestDto,
} from '../api/rescheduleRequests';
import {
  listCancelRequests,
  resolveBookingCancellationRequest,
  type CancelRequestDto,
} from '../api/cancelRequests';
import {
  listPendingBookingRequests,
  approveBookingRequest,
  declineBookingRequest,
  type ApproveOptions,
  type PendingBookingRequestDto,
} from '../api/bookingRequests';
import { getWorkSettings } from '../api/workSettings';
import { loadStaffRoster, staffName, type StaffMember } from '../api/staff';
import type { ListPendingBookingRequestsResultRequestVisit } from '../contracts/bookingContracts.generated';
import { requestWhenLabel } from '../lib/bookingDetailFormat';
import { requestKinLabel } from '../lib/visitFacts';
import { bookingServiceName, EMPTY_BOOKING_CATALOG, type BookingCatalog } from '../lib/bookingFormat';
import { useBookingCatalog } from '../lib/useBookingCatalog';
// #2777: the business clock every request time is read on; the local
// `useBusinessZone` below is the dialog's load state for setting a night's time.
import { useBusinessZone as useBusinessClockZone } from '../lib/useBusinessZone';
import { BOOKING_BUSY_CONFLICT_CODE, callableConflictCode } from '../lib/bookingWizard';
import { businessTodayIso, nightLabel, startTimeOnNight } from '../lib/businessZoneTime';
import {
  APPROVE_IN_PAST_CODE,
  RESCHEDULE_IN_PAST_CODE,
  countPassed,
  passedMoveAdvice,
  passedRequestAdvice,
  passedRequestMark,
  requestedVisitPassed,
  type PassedCount,
} from '../lib/pastVisit';
import {
  householdNoticeConfirmLine,
  householdNoticeOf,
  householdNoticeResultLine,
  withHouseholdLine,
  type HouseholdNotice,
  type HouseholdNoticeKey,
  type HouseholdNoticePreview,
} from '../lib/householdNoticeWords';
import { useHouseholdNoticePreview } from '../lib/useHouseholdNoticePreview';
import { warmCallable, type WarmableCallable } from '../lib/warmCallable';
import { DEFAULT_BUSINESS_TIME_ZONE, resolveBusinessTimeZone } from '../lib/businessOperations';
import { useRefreshingLoad } from '../lib/useOneShot';
import { usePollTick, VISIT_REQUESTS_REFRESH_MS } from '../lib/pendingBookingRequests';
import { useVisitRequestSignal, type RequestQueueKind } from '../lib/visitRequestSignal';
import { Dialog } from './Dialog';
import { Banner } from './Banner';
import { PrimaryButton, GhostButton } from './Buttons';
import './VisitRequestsSection.css';

/**
 * Incoming visit requests from households: the reschedule ask (#399 item 2)
 * and the cancellation ask (#438), in ONE queue.
 *
 * Both are the same job for an operator -- a household asked for something and
 * is waiting on an answer -- so they are one section rather than two stacked
 * banners competing for the same corner of the Bookings screen. The
 * cancellation half is the older of the two and was the worse gap: the flag has
 * been written to the visit since 2026-07-02 and, until #438, no admin screen
 * anywhere read it, while the portal told the household their request had been
 * sent.
 *
 * Self-contained and modelled on `NeedsTriageSection`: it fetches its own queue
 * through callables rather than a live listener, because the requests live in
 * the per-household `kinCares` subcollection and `useCollection` cannot express
 * a collection-group query. A resolved row is removed locally the moment the
 * server confirms the write, never re-fetched and never assumed.
 *
 * #698: the block reserves its own space from the first paint rather than
 * rendering nothing while the three callables are in flight. A cold start on
 * any one of them was taking up to ten seconds, so a silent load popped the
 * block in late and shoved the stat strip and the Bookings list down after
 * the screen had already settled. The loading panel is shape only, no counts
 * claimed, and a proven-empty result says so plainly instead of vanishing, so
 * the section that sits above the list never shifts once the read lands. A
 * FAILED read is still never silent: an operator who believes nothing is
 * waiting, when really the read never landed, leaves a household waiting on
 * an answer that is never coming. The three queues are read independently and
 * reported independently, so one broken read cannot hide the other queues'
 * rows.
 */

/** One row, whichever kind of ask it is. */
export type VisitRequest =
  | { kind: 'reschedule'; request: RescheduleRequestDto }
  | { kind: 'cancel'; request: CancelRequestDto }
  | { kind: 'newBooking'; request: PendingBookingRequestDto };

interface QueueLoad {
  requests: VisitRequest[];
  /** Human-readable reason per queue that failed. Empty when both landed. */
  failures: string[];
}

/**
 * `1756738800000` -> "Sep 1, 2025 15:00" (#2545: no weekday). "Not set" when the
 * request carries no time. #2777: always on the business clock (`zone`), never
 * the browser's, so every admin reads the time Android, desktop and the
 * household read. The zone is required so a caller cannot fall back to the
 * browser by leaving it out.
 */
export function whenLabel(ms: number | null, zone: string): string {
  if (ms === null) return 'Not set';
  return requestWhenLabel(new Date(ms).toISOString(), zone);
}

/**
 * #1920: a reschedule time carries the Time Block window it falls in beside the
 * clock the office books by ("Nov 12, 2026 11:00 · Midday (11 AM to 3 PM)"),
 * the way a booking row adds its block. `window` comes from
 * listRescheduleRequests and is null when the time is in no block (#2906).
 */
export function askWhenLabel(ms: number | null, window: string | null | undefined, zone: string): string {
  if (ms === null) return 'Not set';
  return window ? `${whenLabel(ms, zone)} · ${window}` : whenLabel(ms, zone);
}
/**
 * The row's stable identity: a visit id is only unique inside its household, and
 * two asks can sit on one visit.
 *
 * A `newBooking` row has NO visit id. It is a whole envelope, answered as one
 * (#532/#533), so its identity ends at the batch.
 */
export function requestKey(row: VisitRequest): string {
  if (row.kind === 'newBooking') {
    return `newBooking/${row.request.kinfolkId}/${row.request.batchId}`;
  }
  return `${row.kind}/${row.request.kinfolkId}/${row.request.batchId}/${row.request.visitId}`;
}

/**
 * NEWEST FIRST (#1607). The walk filed a request and watched it land at the
 * bottom of the queue, under five older ones, which reads as "nothing new
 * arrived". The newest ask is the one the office has not seen yet; the
 * oldest is still on the list, with its date.
 */
export function mergeQueues(
  reschedule: RescheduleRequestDto[],
  cancel: CancelRequestDto[],
  newBookings: PendingBookingRequestDto[] = [],
): VisitRequest[] {
  const rows: VisitRequest[] = [
    ...reschedule.map((request): VisitRequest => ({ kind: 'reschedule', request })),
    ...cancel.map((request): VisitRequest => ({ kind: 'cancel', request })),
    ...newBookings.map((request): VisitRequest => ({ kind: 'newBooking', request })),
  ];
  // A row with no `requestedAtMs` sorts last: an unknown time is neither the
  // newest nor the oldest, and putting it on top would claim it just arrived.
  return rows.sort(
    (a, b) =>
      (b.request.requestedAtMs ?? Number.MIN_SAFE_INTEGER) -
      (a.request.requestedAtMs ?? Number.MIN_SAFE_INTEGER),
  );
}

/**
 * #2907: how much of an ask is already in the past, or null for a cancellation,
 * which can be answered whenever it is read.
 */
export function passedCount(row: VisitRequest, nowMs: number, zone: string): PassedCount | null {
  if (row.kind === 'cancel') return null;
  const today = businessTodayIso(zone, nowMs);
  if (row.kind === 'reschedule') return countPassed([{ startTimeMs: row.request.proposedStartTimeMs }], nowMs, today);
  // `visits` is absent from a server older than #1098; the start list stands in.
  const visits = row.request.visits ?? [];
  return countPassed(
    visits.length > 0 ? visits : row.request.startTimeMsList.map((startTimeMs) => ({ startTimeMs })),
    nowMs,
    today,
  );
}

/** #2907: why this ask can no longer be accepted, and what to do instead. Null when it can. */
export function passedAdvice(row: VisitRequest, nowMs: number, zone: string): string | null {
  const count = passedCount(row, nowMs, zone);
  if (count === null || count.passed === 0) return null;
  return row.kind === 'reschedule' ? passedMoveAdvice(onSchedule(row.request.status)) : passedRequestAdvice(count);
}

/** A visit that is booked, so the household hears about a change to it. */
function onSchedule(status: string | null): boolean {
  return status === 'confirmed' || status === 'approved';
}

/** The callable that answers each kind of ask. */
const ANSWERED_BY: Readonly<Record<VisitRequest['kind'], WarmableCallable>> = {
  newBooking: 'manageBookingSeries',
  reschedule: 'resolveBookingRescheduleRequest',
  cancel: 'resolveBookingCancellationRequest',
};
async function loadQueues(): Promise<QueueLoad> {
  // Three independent reads, reported independently: one broken queue must not
  // hide the other two, and a queue that failed must never read as empty.
  const [resched, cancel, newBookings] = await Promise.allSettled([
    listRescheduleRequests(),
    listCancelRequests(),
    listPendingBookingRequests(),
  ]);
  const failures: string[] = [];
  if (resched.status === 'rejected') {
    failures.push(`Reschedule requests: ${reasonOf(resched.reason)}`);
  }
  if (cancel.status === 'rejected') {
    failures.push(`Cancellation requests: ${reasonOf(cancel.reason)}`);
  }
  if (newBookings.status === 'rejected') {
    failures.push(`New booking requests: ${reasonOf(newBookings.reason)}`);
  }
  return {
    requests: mergeQueues(
      resched.status === 'fulfilled' ? resched.value.requests : [],
      cancel.status === 'fulfilled' ? cancel.value.requests : [],
      newBookings.status === 'fulfilled' ? newBookings.value.requests : [],
    ),
    failures,
  };
}

/**
 * An Auntie's queue (#2313). `listPendingBookingRequests` is on her list, so
 * she sees what households have asked for. The reschedule and cancellation
 * queues refuse her, so they are not asked for and never read as a failed
 * load.
 */
async function loadNewBookingQueue(): Promise<QueueLoad> {
  try {
    const res = await listPendingBookingRequests();
    return { requests: mergeQueues([], [], res.requests), failures: [] };
  } catch (err) {
    return { requests: [], failures: [`New booking requests: ${reasonOf(err)}`] };
  }
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : 'the read did not land';
}

export { VISIT_REQUESTS_REFRESH_MS };

/** #1864: every queue this section lists, watched live. */
const ALL_QUEUES: readonly RequestQueueKind[] = ['newBooking', 'reschedule', 'cancel'];

/**
 * #2028: a booking request a notification opened this screen for. The queue
 * arrives unfolded with that request's card open.
 */
export interface FocusRequest {
  kinfolkId: string;
  batchId: string;
}

export function VisitRequestsSection({
  refreshKey = 0,
  focusRequest,
  onFocusNotWaiting,
  isAuntie = false,
  onResolved: onAnswered,
}: {
  /** #2031: told after each answer, so the screen can re-read what it lists beside the queue. */
  onResolved?: () => void;
  /**
   * An Auntie is signed in (#2313). She reads the new booking requests and
   * answers none: Accept and Decline go through `manageBookingSeries`, which
   * refuses her, so neither is drawn, on the card or in its detail.
   */
  isAuntie?: boolean;
  refreshKey?: number;
  focusRequest?: FocusRequest;
  /**
   * #2367: the queue has read and does not hold `focusRequest`. When given, the
   * caller says what became of the booking (its visits, or that it is gone),
   * and this section draws no note of its own and folds back to its banner.
   */
  onFocusNotWaiting?: () => void;
} = {}) {
  // #1744: a request names its KinCare off the catalog, never a stored key.
  const catalog = useBookingCatalog();
  // #2777: request times on the business clock, never the browser's.
  const zone = useBusinessClockZone();
  // #1607: the waiting count stayed at 6 after a new request until a reload,
  // so it got a 60-second poll. #1864: the walk then watched 70 seconds with
  // the count standing still. The queue now also reads again the moment a
  // household's ask lands (`useVisitRequestSignal`), when the tab comes back
  // into view, and whenever this screen itself files a request (`refreshKey`).
  // The poll stays as the floor for a listener that could not attach.
  const tick = usePollTick(VISIT_REQUESTS_REFRESH_MS);
  const signal = useVisitRequestSignal(ALL_QUEUES);
  // #2590: a request that went through only in part is read again, so its card
  // comes back with what is still waiting.
  const [reread, setReread] = useState(0);
  const loaded = useRefreshingLoad(
    isAuntie ? loadNewBookingQueue : loadQueues,
    'visit requests',
    `${String(refreshKey)}:${String(tick)}:${String(signal)}:${String(reread)}`,
  );
  const [resolvedKeys, setResolvedKeys] = useState<ReadonlySet<string>>(new Set());
  const [activeSheet, setActiveSheet] = useState<
    { row: VisitRequest; decision: 'accept' | 'decline' } | null
  >(null);
  /** #1577: the request whose card body was pressed, open in its detail sheet. */
  const [detailRow, setDetailRow] = useState<VisitRequest | null>(null);
  /**
   * #2028: Open on a "Kinfolk requested a KinCare visit" notice used to land on
   * "Booking unavailable", because a request has no visit record until it is
   * booked. It now lands here, on the request's own card, once the queue has
   * read it. Consumed once, so closing the card does not reopen it.
   */
  const [focusPending, setFocusPending] = useState(focusRequest !== undefined);
  const focusKey =
    focusRequest !== undefined ? `newBooking/${focusRequest.kinfolkId}/${focusRequest.batchId}` : null;
  const focusedRow =
    focusPending && focusKey !== null && loaded.status === 'ready'
      ? (loaded.data.requests.find((r) => requestKey(r) === focusKey) ?? null)
      : null;
  useEffect(() => {
    if (focusedRow === null) return;
    setFocusPending(false);
    setOpen(true);
    setDetailRow(focusedRow);
  }, [focusedRow]);
  /** #2028: the notice named a request this queue no longer holds. */
  const focusMissing =
    focusPending && focusKey !== null && loaded.status === 'ready' && focusedRow === null;
  const onFocusNotWaitingRef = useRef(onFocusNotWaiting);
  onFocusNotWaitingRef.current = onFocusNotWaiting;
  const handsOffMissing = onFocusNotWaiting !== undefined;
  useEffect(() => {
    if (!focusMissing || !handsOffMissing) return;
    setFocusPending(false);
    setOpen(false);
    onFocusNotWaitingRef.current?.();
  }, [focusMissing, handsOffMissing]);
  /**
   * #704: the queue reads as ONE compact banner until asked to open.
   *
   * The mock goes from the page heading straight into Pending approval /
   * Scheduled / History. This block sits above them because it is work waiting
   * on a human, but drawn open it was three request cards tall and pushed the
   * first section to y=580 on a screen where the queue is usually empty. The
   * banner still states the count out loud, so nothing is hidden: "Review 3"
   * is one press away and the rows are unchanged underneath it.
   */
  const [open, setOpen] = useState(focusRequest !== undefined);
  /**
   * #1577: what the last answer did, and for whom, kept on the screen until the
   * operator dismisses it. It used to be a toast, and that was not enough: the QA walk pressed
   * Accept, watched "Working…" for 4 seconds, saw the sheet close and read no
   * result, because a 5-second toast is easy to miss while the list re-renders
   * and the answered card leaves it.
   */
  const [outcome, setOutcome] = useState<string | null>(null);
  // #2907: the answers' services wake as the queue opens, not on the press.
  const waitingKinds =
    open && !isAuntie && loaded.status === 'ready'
      ? [...new Set(loaded.data.requests.map((r) => r.kind))].sort().join(',')
      : '';
  useEffect(() => {
    if (waitingKinds === '') return;
    for (const kind of waitingKinds.split(',')) void warmCallable(ANSWERED_BY[kind as VisitRequest['kind']]);
  }, [waitingKinds]);
  const outcomeBanner =
    outcome === null ? null : (
      <Banner
        tone="success"
        title="Done"
        trailing={<GhostButton label="Dismiss" onClick={() => setOutcome(null)} />}
      >
        <span role="status">{outcome}</span>
      </Banner>
    );

  if (loaded.status === 'loading') {
    return (
      <section className="visit-requests" role="status" aria-live="polite">
        <div className="visit-requests__skeleton-panel">
          <p className="visit-requests__skeleton-label">Checking for requests…</p>
          <span className="visit-requests__skeleton-bar visit-requests__skeleton-bar--title" />
          <span className="visit-requests__skeleton-bar" />
        </div>
      </section>
    );
  }
  if (loaded.status === 'error') {
    return (
      <Banner
        tone="error"
        title="Couldn't load visit requests"
        trailing={loaded.retry && <GhostButton label="Retry" onClick={loaded.retry} />}
      >
        {loaded.message}
      </Banner>
    );
  }

  const rows = loaded.data.requests.filter((r) => !resolvedKeys.has(requestKey(r)));
  const { failures } = loaded.data;
  // Read once per render; the poll above draws this again every minute.
  const nowMs = Date.now();
  const missingNotice = focusMissing && !handsOffMissing ? (
    <Banner
      tone="info"
      title="That request is no longer waiting"
      trailing={<GhostButton label="Dismiss" onClick={() => setFocusPending(false)} />}
    >
      It was booked, turned down or withdrawn, so there is nothing left to answer.
    </Banner>
  ) : null;
  function onResolved(row: VisitRequest, message: string, stillWaiting = false) {
    onAnswered?.();
    // #1577: the answer names who it was for, and stays on the screen.
    const said = `${householdLabel(row)}: ${message}`;
    // #2590: a request that went through only in part is still waiting, and the
    // sentence tells the Admin to try again, so its card stays in the queue.
    if (stillWaiting) setReread((n) => n + 1);
    else setResolvedKeys((prev) => new Set(prev).add(requestKey(row)));
    setActiveSheet(null);
    setOutcome(said);
  }

  if (rows.length === 0 && failures.length === 0) {
    return (
      <section className="visit-requests">
        {outcomeBanner}
        {missingNotice}
        <p className="visit-requests__empty">No visit requests waiting.</p>
      </section>
    );
  }

  return (
    <section className="visit-requests">
      {outcomeBanner}
      {missingNotice}
      {failures.length > 0 && (
        <Banner tone="error" title="One of these queues didn't load">
          {`${failures.join(' ')} Anything waiting there is not on this list.`}
        </Banner>
      )}

      {rows.length > 0 && (
        <>
          <Banner
            tone="warning"
            title="Visit requests"
            pillLabel={`${String(rows.length)} waiting`}
            trailing={
              <GhostButton
                label={open ? 'Hide' : `Review ${String(rows.length)}`}
                pressed={open}
                onClick={() => setOpen((o) => !o)}
              />
            }
          >
            Households asked to move, cancel, or book a visit and are waiting on an answer.
          </Banner>

          {open && (
          <ul className="visit-requests__list">
            {rows.map((row) => {
              const count = passedCount(row, nowMs, zone);
              const mark = count === null ? null : passedRequestMark(count);
              return (
              <li key={requestKey(row)} className="visit-requests__row">
                {/* #1577: the card body opens the request. A button, so it is
                    reachable from the keyboard and reads as one control. */}
                <button
                  type="button"
                  className="visit-requests__row-open"
                  onClick={() => setDetailRow(row)}
                >
                  <span className="visit-requests__row-meta">
                    <span className="visit-requests__row-kind" data-kind={row.kind}>
                      {rowKindLabel(row.kind)}
                    </span>
                    {mark !== null && <span className="visit-requests__row-passed">{mark}</span>}
                    <span className="visit-requests__row-title">{householdLabel(row)}</span>
                  </span>
                  <span className="visit-requests__row-subject">{rowSubject(row, catalog)}</span>
                  <span className="visit-requests__row-when">{rowWhen(row, zone)}</span>
                  {reasonOfRow(row) !== null && (
                    <span className="visit-requests__row-reason">{reasonOfRow(row)}</span>
                  )}
                </button>
                {!isAuntie && (
                  <div className="visit-requests__row-actions">
                    {mark === null && (
                      <PrimaryButton
                        label="Accept"
                        onClick={() => setActiveSheet({ row, decision: 'accept' })}
                      />
                    )}
                    <GhostButton
                      label="Decline"
                      onClick={() => setActiveSheet({ row, decision: 'decline' })}
                    />
                  </div>
                )}
              </li>
              );
            })}
          </ul>
          )}
        </>
      )}

      {detailRow && (
        <RequestDetailDialog
          row={detailRow}
          onClose={() => setDetailRow(null)}
          onDecide={
            isAuntie
              ? null
              : (decision) => {
                  setDetailRow(null);
                  setActiveSheet({ row: detailRow, decision });
                }
          }
        />
      )}
      {activeSheet && (
        <DecisionDialog
          row={activeSheet.row}
          decision={activeSheet.decision}
          onClose={() => setActiveSheet(null)}
          onResolved={onResolved}
        />
      )}
    </section>
  );
}

/**
 * A reschedule row shows both windows; a cancellation row shows the visit it
 * would take off the books; a new request shows the span it covers.
 *
 * A multi-visit request reads as a count and a range rather than a list of
 * dates, matching the wording the household's own confirmation uses (#532), so
 * the operator and the household are looking at the same phrase.
 */
export function rowWhen(row: VisitRequest, zone: string, nightsAwaitTime = true): string {
  if (row.kind === 'newBooking') {
    const { visitCount, firstStartTimeMs, lastStartTimeMs } = row.request;
    // #1098: a night awaiting its start time has no instant, and the first and
    // last times leave it out, so it is named by its date on its own.
    const waiting = pendingVisits(row.request);
    const nights = nightsLabel(waiting, nightsAwaitTime);
    const timedCount = visitCount - waiting.length;
    if (nights !== null && timedCount <= 0) return nights;
    const timed =
      timedCount <= 1
        ? whenLabel(firstStartTimeMs, zone)
        : `${String(timedCount)} visits, ${whenLabel(firstStartTimeMs, zone)} to ${whenLabel(lastStartTimeMs, zone)}`;
    return nights === null ? timed : `${timed}. ${nights}`;
  }
  if (row.kind === 'cancel') return whenLabel(row.request.startTimeMs, zone);
  return `${askWhenLabel(row.request.currentStartTimeMs, row.request.currentWindow, zone)} → ${askWhenLabel(row.request.proposedStartTimeMs, row.request.proposedWindow, zone)}`;
}

/**
 * #1098: the visits of a request still waiting for the operator to set their
 * start time. `visits` is absent on a payload from a server older than #1098,
 * so it is read defensively.
 */
export function pendingVisits(
  request: PendingBookingRequestDto,
): ListPendingBookingRequestsResultRequestVisit[] {
  return (request.visits ?? []).filter((v) => v.startTimePending);
}

/**
 * "Night of Fri, Oct 9, start time not set", or null when no night is waiting.
 * The dates are joined with "and" because each one already has a comma in it.
 * The dialog where the time is being set drops the "not set" part.
 */
function nightsLabel(
  visits: ListPendingBookingRequestsResultRequestVisit[],
  awaitingTime: boolean,
): string | null {
  if (visits.length === 0) return null;
  const dates = visits.map((v) => (v.requestedDate ? nightLabel(v.requestedDate) : 'a night'));
  if (visits.length === 1) {
    return awaitingTime ? `Night of ${dates[0]!}, start time not set` : `The night of ${dates[0]!}`;
  }
  const list = `${dates.slice(0, -1).join(', ')} and ${dates[dates.length - 1]!}`;
  return awaitingTime ? `Nights of ${list}, start times not set` : `The nights of ${list}`;
}

/**
 * #1744: a stored service as the operator's KinCare name, or null when the
 * request carries none (so each caller keeps its own stand-in).
 */
function serviceNameOrNull(raw: string | null | undefined, catalog: BookingCatalog): string | null {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  return bookingServiceName(raw, catalog);
}

/** What the time field calls one night: its KinCare and its date. */
function nightFieldName(
  visit: ListPendingBookingRequestsResultRequestVisit,
  request: PendingBookingRequestDto,
  catalog: BookingCatalog,
): string {
  const kinCare =
    serviceNameOrNull(visit.serviceType, catalog) ?? serviceNameOrNull(request.serviceType, catalog) ?? 'KinCare';
  return visit.requestedDate ? `${kinCare} on ${nightLabel(visit.requestedDate)}` : kinCare;
}

/**
 * The `details.code` of the visit-overlap refusal. Mirrors
 * `VISIT_OVERLAP_CONFLICT_CODE` in `api/scheduleWrite.ts`, kept here so this
 * component does not pull another callables module in for one string.
 */
const VISIT_OVERLAP_CODE = 'visit_overlap_conflict';

/**
 * Which override this refusal can be retried with, or null. A busy block and a
 * visit already on the books are overridable (the same two `rescheduleBooking`
 * offers); a closed day, a missing time and a time off the night are not. A
 * kind already overridden is never offered twice.
 */
function overridableApproveRefusal(err: unknown, granted: ApproveOptions): 'busy' | 'visit' | null {
  const code = callableConflictCode(err);
  if (code === BOOKING_BUSY_CONFLICT_CODE && granted.overrideBusyConflict !== true) return 'busy';
  if (code === VISIT_OVERLAP_CODE && granted.overrideVisitConflict !== true) return 'visit';
  return null;
}

function reasonOfRow(row: VisitRequest): string | null {
  // A new request has no "reason" field. What it has is the household's own
  // notes for the whole request, which is the thing an operator needs to read
  // before answering it.
  if (row.kind === 'newBooking') return row.request.notes;
  return row.request.reason;
}

/** What the row calls itself in the queue. */
function rowKindLabel(kind: VisitRequest['kind']): string {
  if (kind === 'newBooking') return 'New request';
  return kind === 'cancel' ? 'Cancel' : 'Reschedule';
}

/**
 * #1577: WHO is asking, the first thing an operator needs before answering.
 * All three queues carry `kinfolkName` (the household's `displayName`), null
 * only when the household record would not read.
 */
export function householdLabel(row: VisitRequest): string {
  const name = row.request.kinfolkName?.trim() ?? '';
  return name === '' ? 'Household name not on file' : name;
}
/** What the request is about: the service, then the Kin it covers. */
export function rowSubject(row: VisitRequest, catalog: BookingCatalog = EMPTY_BOOKING_CATALOG): string {
  const service =
    row.kind === 'newBooking'
      ? (serviceNameOrNull(row.request.serviceType, catalog) ?? 'Care request')
      : (row.request.title ?? serviceNameOrNull(row.request.serviceType, catalog) ?? 'Visit');
  const kin = row.request.kinNames.filter((n) => n.trim() !== '').join(', ');
  return kin === '' ? service : `${service} · ${kin}`;
}
/** " for The Wrens", or nothing when the household name did not read. */
function forHousehold(row: VisitRequest, preposition: 'for' | 'from'): string {
  const name = row.request.kinfolkName?.trim() ?? '';
  return name === '' ? '' : ` ${preposition} ${name}`;
}
/** "30 min", "1 hr 30 min". Null when the length is not known. */
function lengthLabel(minutes: number | null): string | null {
  if (minutes === null || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${String(m)} min`;
  return m === 0 ? `${String(h)} hr` : `${String(h)} hr ${String(m)} min`;
}
/**
 * One line per visit a request covers, so the detail sheet lists the days
 * rather than a span. A night awaiting its start time (#1098) is named by its
 * date. `visits` is absent on a payload from a server older than #1098, so
 * the start list stands in for it.
 */
export function requestVisitLines(
  request: PendingBookingRequestDto,
  catalog: BookingCatalog,
  zone: string,
  nowMs: number = Date.now(),
): string[] {
  const visits = request.visits ?? [];
  // #2907: each day that has gone by says so, so the ones still ahead stand out.
  const today = businessTodayIso(zone, nowMs);
  const passedPart = (v: { startTimeMs: number | null; requestedDate?: string | null }) =>
    requestedVisitPassed(v, nowMs, today) ? 'Passed' : null;
  if (visits.length === 0) {
    return request.startTimeMsList.map((ms) =>
      [whenLabel(ms, zone), passedPart({ startTimeMs: ms })].filter((p) => p !== null).join(' · '),
    );
  }
  return visits.map((v) => {
    const when =
      v.startTimeMs !== null
        ? whenLabel(v.startTimeMs, zone)
        : `Night of ${v.requestedDate ? nightLabel(v.requestedDate) : 'a date not on file'}, start time not set`;
    const parts = [when, serviceNameOrNull(v.serviceType, catalog), v.timeBlockLabel, lengthLabel(v.lengthMinutes), passedPart(v)].filter(
      (p): p is string => p !== null && p !== undefined && p !== '',
    );
    return parts.join(' · ');
  });
}
interface RequestDetailDialogProps {
  row: VisitRequest;
  onClose: () => void;
  /** Null for an Auntie (#2313): the request is read, with no Accept or Decline. */
  onDecide: ((decision: 'accept' | 'decline') => void) | null;
}
/**
 * #1577: the request opened from its card. Everything the office needs to
 * answer it, household first, with the same Accept and Decline the card
 * carries. Answering still goes through `DecisionDialog`, so the confirm step
 * and its copy are one path whichever way the operator got there.
 */
export function RequestDetailDialog({ row, onClose, onDecide }: RequestDetailDialogProps) {
  const catalog = useBookingCatalog();
  const zone = useBusinessClockZone();
  const reason = reasonOfRow(row);
  const passed = passedAdvice(row, Date.now(), zone);
  return (
    <Dialog
      title={`${rowKindLabel(row.kind)}${forHousehold(row, 'from')}`}
      onClose={onClose}
      footer={
        <>
          <GhostButton label="Close" onClick={onClose} />
          {onDecide !== null && (
            <>
              <GhostButton label="Decline" onClick={() => onDecide('decline')} />
              {passed === null && <PrimaryButton label="Accept" onClick={() => onDecide('accept')} />}
            </>
          )}
        </>
      }
    >
      {passed !== null && onDecide !== null && (
        <Banner tone="warning" title="This can no longer be accepted">
          {passed}
        </Banner>
      )}
      <dl className="visit-requests__facts">
        <div className="visit-requests__fact">
          <dt>Household</dt>
          <dd>{householdLabel(row)}</dd>
        </div>
        <div className="visit-requests__fact">
          <dt>Service</dt>
          <dd>
            {row.kind === 'newBooking'
              ? (serviceNameOrNull(row.request.serviceType, catalog) ?? 'Not on the request')
              : (row.request.title ?? serviceNameOrNull(row.request.serviceType, catalog) ?? 'Not on the visit')}
          </dd>
        </div>
        <div className="visit-requests__fact">
          <dt>Kin</dt>
          <dd>{requestKinLabel(row.request.kinIds, row.request.kinNames)}</dd>
        </div>
        {row.kind === 'newBooking' ? (
          <div className="visit-requests__fact">
            <dt>{row.request.visitCount === 1 ? 'Visit' : `${String(row.request.visitCount)} visits`}</dt>
            <dd>
              <ul className="visit-requests__fact-list">
                {requestVisitLines(row.request, catalog, zone).map((line, i) => (
                  <li key={`${String(i)}-${line}`}>{line}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : row.kind === 'cancel' ? (
          <div className="visit-requests__fact">
            <dt>Visit</dt>
            <dd>{whenLabel(row.request.startTimeMs, zone)}</dd>
          </div>
        ) : (
          <>
            <div className="visit-requests__fact">
              <dt>Booked for</dt>
              <dd>{askWhenLabel(row.request.currentStartTimeMs, row.request.currentWindow, zone)}</dd>
            </div>
            <div className="visit-requests__fact">
              <dt>Asked to move to</dt>
              <dd>{askWhenLabel(row.request.proposedStartTimeMs, row.request.proposedWindow, zone)}</dd>
            </div>
          </>
        )}
        <div className="visit-requests__fact">
          <dt>{row.kind === 'newBooking' ? 'Notes on the request' : 'Reason given'}</dt>
          <dd>{reason ?? 'None given'}</dd>
        </div>
        <div className="visit-requests__fact">
          <dt>Asked</dt>
          <dd>{whenLabel(row.request.requestedAtMs, zone)}</dd>
        </div>
      </dl>
    </Dialog>
  );
}

interface DecisionDialogProps {
  row: VisitRequest;
  decision: 'accept' | 'decline';
  onClose: () => void;
  /**
   * [stillWaiting] (#1877): true when the server answered but part of the
   * request is still waiting (an approval where some visits did not go
   * through), so a caller keeps counting it.
   */
  onResolved: (row: VisitRequest, message: string, stillWaiting?: boolean) => void;
}

/**
 * Confirm copy is written in the future tense and the confirm button never
 * repeats the trigger's label, per the convention `screens/BookingActions.tsx`
 * sets for every other booking decision in this app.
 */
export function DecisionDialog({ row, decision: asked, onClose, onResolved }: DecisionDialogProps) {
  const catalog = useBookingCatalog();
  const clockZone = useBusinessClockZone();
  // An ask that turns out to have passed is declined from this same step.
  const [decision, setDecision] = useState(asked);
  /** #2907: the server said the time has passed, whatever this device's clock says. */
  const [refusedAsPast, setRefusedAsPast] = useState(false);
  const passed =
    decision === 'accept' ? (passedAdvice(row, Date.now(), clockZone) ?? (refusedAsPast ? refusedPastAdvice(row) : null)) : null;
  // #2919: who will be told, asked of the server before anything is sent.
  const noticeKey = answerNoticeKey(row, decision);
  const asking = passed === null && noticeKey !== null;
  const noticeAnswer = useHouseholdNoticePreview(asking ? row.request.kinfolkId : null, noticeKey ?? 'kincare.changed');
  const preview: HouseholdNoticePreview = noticeKey === null ? NO_NOTICE : noticeAnswer;
  const noticeLine = householdNoticeConfirmLine(preview, row.request.kinfolkName ?? '');
  useEffect(() => {
    void warmCallable(ANSWERED_BY[row.kind]);
  }, [row.kind]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const declining = decision === 'decline';
  const cancelling = row.kind === 'cancel';
  const isNewRequest = row.kind === 'newBooking';
  // #1100: accepting a reschedule is guarded like a move, so a clash on the new
  // time is overridable here exactly as it is on an Overnight's start time.
  const acceptingReschedule = row.kind === 'reschedule' && !declining;

  // #1098: the nights in this request waiting for the operator's start time.
  // Only an approval sets them; a decline books nothing and needs none.
  const nights = row.kind === 'newBooking' && !declining ? pendingVisits(row.request) : [];
  const [times, setTimes] = useState<Record<string, string>>({});
  const zone = useBusinessZone(nights.length > 0);
  // The overrides already granted with "Approve anyway", carried into every
  // retry so a busy override is not lost when the next attempt meets a visit
  // clash.
  const [granted, setGranted] = useState<ApproveOptions>({});
  const [retryKind, setRetryKind] = useState<'busy' | 'visit' | null>(null);
  const unset = nights.filter((v) => (times[v.visitId] ?? '') === '').length;
  const waitingOnZone = nights.length > 0 && zone.status === 'loading';

  function startTimesFor(): Record<string, number> | null {
    const out: Record<string, number> = {};
    // A failed read still resolves to the default, the zone the server uses
    // for a business with none saved, rather than to this device's clock.
    const businessZone = zone.status === 'ready' ? zone.zone : DEFAULT_BUSINESS_TIME_ZONE;
    for (const v of nights) {
      const ms = startTimeOnNight(v.requestedDate ?? '', times[v.visitId] ?? '', businessZone);
      if (ms === null) return null;
      out[v.visitId] = ms;
    }
    return out;
  }

  async function submit(overrides: ApproveOptions = granted) {
    // #2907: the time can go by while this step is open.
    if (decision === 'accept' && passedAdvice(row, Date.now(), clockZone) !== null) {
      setRefusedAsPast(true);
      return;
    }
    setBusy(true);
    setError(null);
    setRetryKind(null);
    let options: ApproveOptions | undefined;
    if (nights.length > 0) {
      const startTimes = startTimesFor();
      if (startTimes === null) {
        setBusy(false);
        setError('One of those start times could not be read. Set it again.');
        return;
      }
      if (Object.values(startTimes).some((ms) => ms < Date.now())) {
        setBusy(false);
        setError(START_TIME_PASSED);
        return;
      }
      options = { startTimes, ...overrides };
    }
    try {
      const answer = isNewRequest
        ? await submitNewRequest(row.request, decision, note, options)
        : {
            message: cancelling
              ? await submitCancel(row.request, decision, note)
              : await submitReschedule(row.request as RescheduleRequestDto, decision, note, overrides),
            stillWaiting: false,
          };
      setBusy(false);
      onResolved(row, answer.message, answer.stillWaiting);
    } catch (err) {
      setBusy(false);
      const code = callableConflictCode(err);
      if (nights.length === 0 && (code === APPROVE_IN_PAST_CODE || code === RESCHEDULE_IN_PAST_CODE)) {
        setRefusedAsPast(true);
        return;
      }
      setError(err instanceof Error ? err.message : 'That did not go through. Try again.');
      if (nights.length > 0 || acceptingReschedule) {
        setGranted(overrides);
        setRetryKind(overridableApproveRefusal(err, overrides));
      }
    }
  }

  function approveAnyway() {
    if (retryKind === null) return;
    const next: ApproveOptions =
      retryKind === 'busy'
        ? { ...granted, overrideBusyConflict: true }
        : { ...granted, overrideVisitConflict: true };
    void submit(next);
  }

  function confirmText(): string {
    if (busy) return 'Working…';
    if (unset > 0) return nights.length === 1 ? 'Set the start time first' : 'Set the start times first';
    return confirmLabel(row.kind, decision);
  }

  if (passed !== null) {
    return (
      <Dialog
        title={dialogTitle(row, decision)}
        onClose={onClose}
        footer={
          <>
            <GhostButton label="Close" onClick={onClose} />
            <PrimaryButton label="Decline it" onClick={() => setDecision('decline')} />
          </>
        }
      >
        <p className="visit-requests__dialog-household">
          {householdLabel(row)}
          <span className="visit-requests__dialog-subject">{rowSubject(row, catalog)}</span>
        </p>
        <Banner tone="warning" title="This can no longer be accepted">
          {passed}
        </Banner>
      </Dialog>
    );
  }
  return (
    <Dialog
      title={dialogTitle(row, decision)}
      onClose={onClose}
      footer={
        <>
          <GhostButton label="Cancel" onClick={onClose} disabled={busy} />
          <PrimaryButton
            label={confirmText()}
            onClick={() => void submit()}
            disabled={busy || unset > 0 || waitingOnZone}
          />
        </>
      }
    >
      <p className="visit-requests__dialog-household">
        {householdLabel(row)}
        <span className="visit-requests__dialog-subject">{rowSubject(row, catalog)}</span>
      </p>
      <p className="visit-requests__dialog-line">{dialogLine(row, decision, clockZone)}</p>
      {noticeLine !== null && <p className="visit-requests__dialog-line">{noticeLine}</p>}
      {row.kind === 'newBooking' && !declining && <AcceptAssigneeLine request={row.request} />}
      {nights.length > 0 && row.kind === 'newBooking' && (
        <ul className="visit-requests__nights">
          {nights.map((v) => {
            const name = nightFieldName(v, row.request, catalog);
            const id = `visit-request-start-${v.visitId}`;
            return (
              <li key={v.visitId} className="visit-requests__night">
                <span className="visit-requests__night-name">{name}</span>
                <label className="visit-requests__dialog-label" htmlFor={id}>
                  Start time
                </label>
                <input
                  id={id}
                  type="time"
                  className="visit-requests__night-time"
                  aria-label={`Start time for ${name}`}
                  value={times[v.visitId] ?? ''}
                  onChange={(e) => {
                    const value = e.target.value;
                    setTimes((t) => ({ ...t, [v.visitId]: value }));
                    // A new time is a new question for the server: an override
                    // granted for the old one must not ride along with it.
                    setRetryKind(null);
                    setGranted({});
                  }}
                  disabled={busy}
                />
              </li>
            );
          })}
        </ul>
      )}
      {nights.length > 0 && zone.status === 'error' && (
        <Banner tone="warning" title={`Using ${DEFAULT_BUSINESS_TIME_ZONE}`}>
          {`Your business time zone did not load (${zone.message}), so these times are read in ${DEFAULT_BUSINESS_TIME_ZONE}. If your business is set to another zone, reload before approving.`}
        </Banner>
      )}
      <label className="visit-requests__dialog-label" htmlFor="visit-request-note">
        {declining ? 'Anything to add for the household (optional)' : 'Note for the household (optional)'}
      </label>
      <textarea
        id="visit-request-note"
        className="visit-requests__dialog-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        // #2030: every answer this box goes with takes at most 500 characters
        // of note on the server, as the Android and desktop boxes cap it.
        maxLength={500}
        disabled={busy}
      />
      {error !== null && (
        <Banner
          tone="error"
          title="Not done"
          trailing={
            retryKind !== null && (
              <GhostButton
                label={acceptingReschedule ? 'Accept anyway' : 'Approve anyway'}
                onClick={approveAnyway}
                disabled={busy}
              />
            )
          }
        >
          {error}
        </Banner>
      )}
    </Dialog>
  );
}

type ZoneLoad =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; zone: string }
  | { status: 'error'; message: string };

/**
 * #1098: `business_settings.timeZone`, read once and only when the dialog has
 * a night to set, so an ordinary approval makes no extra read. The server
 * checks the chosen time against the night in this zone, so it is the zone the
 * wall clock is read in.
 */
function useBusinessZone(needed: boolean): ZoneLoad {
  const [load, setLoad] = useState<ZoneLoad>({ status: needed ? 'loading' : 'idle' });
  useEffect(() => {
    if (!needed) return undefined;
    let live = true;
    // #2164: the work-settings read, which an Auntie's session can make.
    getWorkSettings()
      .then((s) => {
        if (live) setLoad({ status: 'ready', zone: resolveBusinessTimeZone(s.timeZone) });
      })
      .catch((err: unknown) => {
        if (live) setLoad({ status: 'error', message: err instanceof Error ? err.message : 'read failed' });
      });
    return () => {
      live = false;
    };
  }, [needed]);
  return load;
}

/**
 * Approves or declines a whole booking request (#533).
 *
 * Both actions go through `manageBookingSeries`, which rules on the ENVELOPE in
 * one transaction, so a four-day request is answered once rather than four
 * times. Approving creates the `kin_care_sessions` rows, which is what makes the
 * visits appear on the Bookings list and the schedule; declining books nothing
 * and tells the household once, with the operator's optional note if they left
 * one (#700: the office does not owe a reason).
 *
 * #536: THE COPY REPORTS THE SERVER'S ANSWER RATHER THAN ASSUMING IT. Every
 * clean approve used to end with "the household has been told", which
 * undercounted: one approval sent one message PER VISIT, so a four-day request
 * told them four times. It really is once now, and the same sentence has to stop
 * claiming it in the three cases where nothing went out at all -- a partial
 * failure (the request stays retryable and the household is still waiting), a
 * re-approve of something already booked, and a dispatch that did not land.
 * `newlyConfirmed` says which of these it was.
 *
 * #2919: and `householdNotified` was not enough either. It was true whenever the
 * send did not throw, and a send held back by the notices switch or by the
 * household's own settings does not throw. `notice` is what became of it.
 */
async function submitNewRequest(
  request: PendingBookingRequestDto,
  decision: 'accept' | 'decline',
  note: string,
  options?: ApproveOptions,
): Promise<{ message: string; stillWaiting: boolean }> {
  const { kinfolkId, batchId } = request;
  if (decision === 'decline') {
    // READ what the server did rather than asserting it, the way the approve
    // branch below already does. `manageBookingSeries` has returned
    // `householdNotified` on the CANCEL path since #536, and Android has read it
    // since (`EnhancedSchedulingViewModel.householdLine`, its `action ==
    // "CANCEL"` arm). This client was the one still promising the household
    // "gets your reason" on the back of a dispatch that may have thrown. A
    // request turned down in silence is what #533 exists to end, and an operator
    // who is not told about the silence cannot phone them instead.
    const declined = await declineBookingRequest(kinfolkId, batchId, note);
    // #1877: a decline can stop partway. The server keeps that request waiting
    // and sends the household nothing, so it stays counted and the line says so.
    if (declined.failedVisits > 0) {
      return {
        message: `Declined ${String(declined.affectedVisits)} of ${String(declined.affectedVisits + declined.failedVisits)} visits. The rest did not go through and the household has not been told, so try again.`,
        stillWaiting: true,
      };
    }
    return {
      message: withHouseholdLine('Declined. Nothing was booked.', toldLine(seriesNotice(declined), request)),
      stillWaiting: false,
    };
  }
  // `options` only when a night needed its start time (#1098) or the operator
  // wrote the household a note (#2030), so every other request is approved
  // with exactly the call it always made.
  const withNote: ApproveOptions | undefined =
    note.trim() !== '' ? { ...(options ?? {}), note: note.trim() } : options;
  const res =
    withNote === undefined
      ? await approveBookingRequest(kinfolkId, batchId)
      : await approveBookingRequest(kinfolkId, batchId, withNote);
  if (res.failedVisits > 0) {
    return {
      message: `Approved ${String(res.affectedVisits)} of ${String(res.affectedVisits + res.failedVisits)} visits. The rest did not go through and the household has not been told, so try again.`,
      stillWaiting: true,
    };
  }
  if (res.newlyConfirmed === 0) {
    return { message: 'This was already booked. Nothing changed and the household was not told again.', stillWaiting: false };
  }
  const visits =
    res.affectedVisits === 1 ? 'The visit is' : `All ${String(res.affectedVisits)} visits are`;
  return {
    message: withHouseholdLine(`Approved. ${visits} on the schedule.`, toldLine(seriesNotice(res), request)),
    stillWaiting: false,
  };
}

async function submitReschedule(
  request: RescheduleRequestDto,
  decision: 'accept' | 'decline',
  note: string,
  overrides: ApproveOptions = {},
): Promise<string> {
  const { kinfolkId, batchId, visitId } = request;
  // Overrides only once the operator has asked for one, so a first attempt is
  // exactly the call it always was.
  const res =
    overrides.overrideBusyConflict === true || overrides.overrideVisitConflict === true
      ? await resolveBookingRescheduleRequest(kinfolkId, batchId, visitId, decision, note, {
          ...(overrides.overrideBusyConflict === true && { overrideBusyConflict: true }),
          ...(overrides.overrideVisitConflict === true && { overrideVisitConflict: true }),
        })
      : await resolveBookingRescheduleRequest(kinfolkId, batchId, visitId, decision, note);
  const told = toldLine(householdNoticeOf(res.notice), request);
  if (decision === 'decline') {
    return withHouseholdLine('Declined. The household will see your answer on their booking.', told);
  }
  return withHouseholdLine(
    res.sessionUpdated
      ? 'Moved. The schedule and the household’s portal now show the new time.'
      : 'Moved. This visit is still a request, so it has no schedule row to move yet.',
    told,
  );
}

async function submitCancel(
  request: Pick<CancelRequestDto, 'kinfolkId' | 'batchId' | 'visitId' | 'kinfolkName'>,
  decision: 'accept' | 'decline',
  note: string,
): Promise<string> {
  const { kinfolkId, batchId, visitId } = request;
  const res = await resolveBookingCancellationRequest(kinfolkId, batchId, visitId, decision, note);
  const told = toldLine(householdNoticeOf(res.notice), request);
  if (decision === 'decline') return withHouseholdLine('Declined. The visit stays on the schedule.', told);
  return withHouseholdLine(
    res.sessionUpdated
      ? 'Cancelled. It is off the schedule and off the household’s portal.'
      : 'Cancelled. This visit was still a request, so it had no schedule row to take off.',
    told,
  );
}

/** #2919: what became of the household's copy, from the server's own answer. */
function toldLine(notice: HouseholdNotice | null, request: { kinfolkName: string | null }): string {
  return householdNoticeResultLine(notice, request.kinfolkName ?? '');
}

/**
 * The household's copy of a whole-request answer. A server from before #2919
 * sends no `notice`, and its `householdNotified: true` only meant the send did
 * not throw, so nothing is claimed from it. Its `false` was a failed send.
 */
function seriesNotice(res: { notice?: unknown; householdNotified: boolean }): HouseholdNotice | null {
  const notice = householdNoticeOf(res.notice);
  if (notice !== null || res.householdNotified) return notice;
  return { told: false, reason: 'dispatch_failed', name: null, channels: [] };
}

/**
 * #2919: the notice this answer sends, or null when it sends none. The server
 * tells a household about a move only when the visit was already booked, and
 * leaves a declined move for them to read on the booking.
 */
export function answerNoticeKey(row: VisitRequest, decision: 'accept' | 'decline'): HouseholdNoticeKey | null {
  if (row.kind === 'newBooking') return decision === 'accept' ? 'kincare.booking.confirm' : 'kincare.request.declined';
  if (row.kind === 'cancel') return decision === 'accept' ? 'kincare.booking.cancel' : 'kincare.cancel.declined';
  return decision === 'accept' && onSchedule(row.request.status) ? 'kincare.changed' : null;
}

const NO_NOTICE: HouseholdNoticePreview = {
  status: 'ready',
  willNotify: false,
  reason: 'not_a_household_notice',
  name: null,
  channels: [],
};

const START_TIME_PASSED = 'That start time has already passed. Pick a time still ahead.';

/** #2907: the server refused as past while this device's clock had the time ahead. */
function refusedPastAdvice(row: VisitRequest): string | null {
  if (row.kind === 'cancel') return null;
  if (row.kind === 'reschedule') return passedMoveAdvice(onSchedule(row.request.status));
  // Which of several visits passed is the server's to know, so none is counted here.
  return row.request.visitCount === 1
    ? passedRequestAdvice({ passed: 1, total: 1 })
    : 'A visit in this request has passed, so it cannot be booked. Decline it, then use New booking for any dates still ahead.';
}

/** #1577: the title names the household, so nobody answers the wrong one. */
export function dialogTitle(row: VisitRequest, decision: 'accept' | 'decline'): string {
  if (row.kind === 'newBooking') {
    return decision === 'decline'
      ? `Turn down this request${forHousehold(row, 'from')}`
      : `Book this request${forHousehold(row, 'for')}`;
  }
  if (row.kind === 'cancel') {
    return decision === 'decline'
      ? `Keep this visit${forHousehold(row, 'for')}`
      : `Cancel this visit${forHousehold(row, 'for')}`;
  }
  return decision === 'decline'
    ? `Decline this new time${forHousehold(row, 'from')}`
    : `Move this visit${forHousehold(row, 'for')}`;
}

function confirmLabel(kind: VisitRequest['kind'], decision: 'accept' | 'decline'): string {
  if (decision === 'decline') return 'Send the decline';
  if (kind === 'newBooking') return 'Book it';
  return kind === 'cancel' ? 'Cancel it' : 'Move it';
}

/**
 * #1870: who the visits go to once accepted. A request is assigned when the
 * household makes it, so Accept confirms that assignment, and the dialog says
 * so instead of leaving the office to find out from a notification.
 */
export function acceptAssigneeLine(
  request: Pick<PendingBookingRequestDto, 'assignedAuntieUid' | 'auntieDisplayName'>,
  roster: readonly StaffMember[] | null,
): string | null {
  // A server from before #1870 sends no assignee at all. That is not "nobody":
  // the request may well be assigned, so the dialog says nothing about it.
  if (request.assignedAuntieUid === undefined) return null;
  const uid = request.assignedAuntieUid;
  if (uid === null) return 'No Auntie is assigned yet. Choose one on the visit once it is booked.';
  const stored = (request.auntieDisplayName ?? '').trim();
  if (stored !== '' && !stored.includes('@')) return `Assigned to ${stored}.`;
  if (roster === null) return null;
  const member = roster.find((m) => m.uid === uid);
  const name = member === undefined ? null : staffName(member);
  if (name !== null) return `Assigned to ${name}.`;
  if (member?.role === 'owner') return 'Assigned to the Office.';
  if (member?.role === 'auntie') return 'Assigned to an Auntie.';
  return 'Assigned to a staff member.';
}

function AcceptAssigneeLine({ request }: { request: PendingBookingRequestDto }) {
  const needsRoster = request.assignedAuntieUid !== undefined && acceptAssigneeLine(request, null) === null;
  const [roster, setRoster] = useState<readonly StaffMember[] | null>(null);
  useEffect(() => {
    if (!needsRoster) return undefined;
    let live = true;
    void loadStaffRoster().then((r) => {
      if (live) setRoster(r);
    });
    return () => {
      live = false;
    };
  }, [needsRoster]);
  const line = acceptAssigneeLine(request, roster);
  if (line === null) return null;
  return <p className="visit-requests__dialog-line">{line}</p>;
}

function dialogLine(row: VisitRequest, decision: 'accept' | 'decline', zone: string): string {
  if (row.kind === 'newBooking') {
    // The dialog is where a night's time is set, so it names the night bare.
    const when = rowWhen(row, zone, false);
    return decision === 'decline'
      ? `${when} will not be booked.`
      : `${when} will go on the schedule and on the household's portal.`;
  }
  if (row.kind === 'cancel') {
    const when = whenLabel(row.request.startTimeMs, zone);
    return decision === 'decline'
      ? `${when} stays on the schedule.`
      : `${when} will be taken off the schedule and off the household's portal.`;
  }
  const current = askWhenLabel(row.request.currentStartTimeMs, row.request.currentWindow, zone);
  const proposed = askWhenLabel(row.request.proposedStartTimeMs, row.request.proposedWindow, zone);
  return decision === 'decline'
    ? `${proposed} will not be booked. The visit stays at ${current}.`
    : `This visit will move from ${current} to ${proposed}.`;
}
