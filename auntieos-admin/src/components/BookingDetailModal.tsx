import { useCallback, useEffect, useRef, useState } from 'react';
import { useRecordTitle } from '../lib/pageTitle';
import { type ScheduleSessionEntry } from '../api/schedule';
import {
  type BookingNoteEntry,
  type VisitAnswerFields,
  answerNoteEntries,
  bookingNotesQuery,
  noteAuthorLabel,
  noteBody,
  noteCreatedMs,
  sortNotes,
} from '../api/bookingNotes';
import {
  addBookingNote,
  assignAuntie,
  ensureVisitStaffingRecord,
  getVisitAssignment,
  rescheduleBooking,
} from '../api/bookingsWrite';
import { assignedAuntieLabel, listStaff, loadStaffRoster, staffPersonLabel, type StaffMember } from '../api/staff';
import { getKinfolkProfile } from '../api/kinfolkProfile';
import { useCollection, useDocById } from '../lib/firestore';
import { arr, str } from '../lib/coerce';
import {
  bookingWhenLabel,
  buildRescheduleTimes,
  durationLabel,
  businessDateInput,
  businessTimeInput,
  noteLockReason,
  notesLocked,
  visitDurationMinutes,
} from '../lib/bookingDetailFormat';
import { rescheduleIntoPastRefusal } from '../lib/pastVisit';
import { bookingServiceName, EMPTY_BOOKING_CATALOG, type BookingCatalog } from '../lib/bookingFormat';
import { sessionHousehold, sessionState, sessionStateInfo } from '../lib/sessionFormat';
import { visitKinLine } from '../lib/visitFacts';
import { Dialog } from './Dialog';
import { Banner } from './Banner';
import { AsyncLoading } from './AsyncRegion';
import { PrimaryButton, GhostButton } from './Buttons';
import { DenPanel, EmptyHint, ServicePill } from './DenScreenKit';
import { useToast } from './Toast';
import { VisitInternalNotes, noteWhen } from './VisitInternalNotes';
import { useStaffNames, useStaffRoles } from '../lib/useStaffNames';
import { useIsAuntie } from '../lib/useIsAuntie';
import { currentSessionSeat } from '../lib/sessionSeat';
import { useHouseholdNoticePreview } from '../lib/useHouseholdNoticePreview';
import {
  householdNoticeConfirmLine,
  householdNoticeOf,
  householdNoticeResultLine,
  withHouseholdLine,
  type HouseholdNotice,
} from '../lib/householdNoticeWords';
import './BookingDetailModal.css';

/** Whatever a rejected callable or Firestore read gave us, as operator copy. */
function failure(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong.';
}

/**
 * Why an assignment or a note thread is unavailable on a legacy flat session.
 * Shown, never implied by an absent control: an operator who cannot see the
 * Assigned Auntie row has no way to tell "nobody is assigned" from "this visit
 * cannot be assigned", and the archive (and android) both left them guessing.
 */
const NO_ENVELOPE_ASSIGN =
  'Only a visit that came from a booking request can have an Auntie assigned here. This visit was added to the calendar directly.';
const NO_ENVELOPE_NOTES =
  'Only a visit that came from a booking request can carry notes here. This visit was added to the calendar directly.';

/**
 * #2555 (operator ruling 2026-12-01): an older visit with no booking record
 * gets one when the owner opens it, with the owner as its Auntie
 * (`ensureVisitStaffingRecord`). Answers the record's ids, from the session
 * when it already has them, else from the server once it has made them. An
 * Auntie, a cancelled visit and a session with no id never ask.
 */
export function useStaffingRecordIds(
  entry: { _id?: unknown; kinfolkId?: unknown; kinCareBatchId?: unknown; kinCareVisitId?: unknown },
  mayCreate: boolean,
): { kinfolkId: string; batchId: string; visitId: string; pending: boolean; error: string | null } {
  const sessionId = str(entry._id);
  const own = { kinfolkId: str(entry.kinfolkId), batchId: str(entry.kinCareBatchId), visitId: str(entry.kinCareVisitId) };
  const linked = own.kinfolkId !== '' && own.batchId !== '' && own.visitId !== '';
  const [made, setMade] = useState<{ sessionId: string; kinfolkId: string; batchId: string; visitId: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  // The role is read from the sign-in before anything is asked: `useIsAuntie`
  // starts as the owner's wording, and an Auntie must never ask.
  const [caretaker, setCaretaker] = useState<boolean | null>(null);
  const ask = !linked && mayCreate && sessionId !== '';
  useEffect(() => {
    if (!ask) return;
    let alive = true;
    setError(null);
    void currentSessionSeat()
      .then((seat) => {
        if (!alive) return null;
        setCaretaker(seat.caretaker);
        return seat.caretaker ? null : ensureVisitStaffingRecord(sessionId);
      })
      .then((r) => {
        if (alive && r) setMade({ sessionId, kinfolkId: r.kinfolkId, batchId: r.batchId, visitId: r.visitId });
      })
      .catch((err: unknown) => {
        if (alive) setError(failure(err));
      });
    return () => {
      alive = false;
    };
  }, [ask, sessionId]);
  if (linked) return { ...own, pending: false, error: null };
  if (made !== null && made.sessionId === sessionId) {
    return { kinfolkId: made.kinfolkId, batchId: made.batchId, visitId: made.visitId, pending: false, error: null };
  }
  const asking = ask && caretaker !== true;
  return {
    kinfolkId: own.kinfolkId,
    batchId: '',
    visitId: '',
    pending: asking && error === null,
    error: asking ? error : null,
  };
}

export interface BookingDetailModalProps {
  /**
   * The session row, BY VALUE from the live `SCHEDULE_SESSIONS_QUERY` stream
   * the Schedule screen already holds (the `InvoiceDetail.tsx` convention), so
   * a successful reschedule flows back through that listener rather than
   * needing a manual refetch here.
   */
  entry: ScheduleSessionEntry;
  /** `business_settings.timeZone`: the clock the visit is shown and rescheduled on (#1155). */
  businessZone: string;
  /**
   * The operator's KinCare catalog, so "Requested services" names the service
   * (`bookingServiceName`) instead of printing the stored key (#1592). Omitted,
   * the stored text shows, as it always did.
   */
  catalog?: BookingCatalog;
  onClose: () => void;
  /**
   * Route to the household record. Omit and the kinfolk name renders as static
   * text rather than a link that goes nowhere (the `Buttons.tsx` rule: no live
   * no-op controls).
   */
  onOpenKinfolk?: (kinfolkId: string) => void;
  /** Route to a sent KinTale. Same omit-means-static rule. */
  onOpenKinTale?: (kinTaleId: string) => void;
  /**
   * A caller-owned panel of status transitions, rendered directly under the
   * booking facts. Bookings.tsx passes `BookingStatusActions` (Approve /
   * Reject / Cancel / Mark Completed on the flat `kin_care_sessions` row);
   * Schedule.tsx passes the same panel (#1576). A caller that omits it gets
   * nothing in that slot.
   *
   * A SLOT rather than a `showActions` flag, and rather than importing the
   * write surface here, because this component deliberately knows nothing
   * about which status transitions its caller is allowed to offer. The
   * lifecycle rules live in one place (`BookingActions.tsx`'s `actionsFor`),
   * not half here and half there, and this sheet stays usable from a screen
   * that has no business approving anything.
   */
  actions?: React.ReactNode;
  /**
   * An Auntie is signed in, from the access the admin layout resolved before
   * the screen drew. Moving a visit (`rescheduleBooking`) and choosing who
   * runs it (`assignAuntie`) are the owner's and refuse her, so the Reschedule
   * panel and the Staffing buttons are not drawn. She still reads who is
   * assigned, and writes notes. Left out, the sheet reads the token itself.
   */
  isAuntie?: boolean;
  /** Injected clock for the note cutoff, so the lock is testable. */
  nowMs?: () => number;
}

/**
 * The Schedule agenda's per-visit detail sheet: the React port of the archive's
 * `BookingDetailModal.kt` (556 lines), which the wasm-to-React port dropped
 * entirely. Closes operator issue 16 ("restore opening info cards and hyperlink
 * from calendar entries to KinTale/Kinfolk details").
 *
 * WHAT IT SHOWS: the facts the operator named, kinfolk (linked), service
 * address, requested services, duration, date and time, plus status, the
 * booking's own request notes, the assigned Auntie, and a link to the visit's
 * KinTale.
 *
 * WHAT IT WRITES, all through callables that were already deployed:
 *   rescheduleBooking        the flat `kin_care_sessions` row (any session)
 *   assignAuntie             the envelope visit doc (envelope sessions only)
 *   addBookingNote           kinfolk-facing thread   (envelope sessions only)
 *   addInternalBookingNote   internal notes, through `VisitInternalNotes` (#1580): one list
 *                            per visit, shared or admin-only, keyed by the session so a
 *                            visit with no booking record still has its notes
 *
 * THE ENVELOPE SPLIT is the one thing to understand before changing anything
 * here. A session created by approving a booking request carries
 * `kinCareBatchId`/`kinCareVisitId`, which address
 * `families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}`. That doc, not
 * the flat session row, is where the assignment and both note subcollections
 * live. A session created ad hoc has neither id and therefore has no such doc,
 * so those three surfaces are genuinely unavailable, and this sheet SAYS SO
 * instead of quietly rendering them missing or empty.
 *
 * ARCHIVE FIXES, deliberate divergences rather than porting slips:
 *  - Times are read and written as real instants in the operator's LOCAL zone.
 *    The archive prefilled its reschedule fields by slicing the stored UTC
 *    string, so an evening visit prefilled as the next morning (AO-18).
 *  - The note threads read the nested `kinCares/{visitId}` path the server
 *    actually writes to; the archive read the flat parent path and so never
 *    displayed a note back. See `api/bookingNotes.ts`.
 *  - The kinfolk-facing composer locks at the 3-hour cutoff, which
 *    `addBookingNote` enforces server-side (`functions/src/lib/bookingNoteCutoff.ts`).
 *    The lock here is a courtesy; it is not the guard. Internal notes have no
 *    cutoff since #1580: staff write them during and after a visit.
 */
export function BookingDetailModal({
  entry,
  businessZone,
  catalog = EMPTY_BOOKING_CATALOG,
  onClose,
  onOpenKinfolk,
  onOpenKinTale,
  actions,
  isAuntie = false,
  nowMs = Date.now,
}: BookingDetailModalProps) {
  const { showToast } = useToast();
  const auntieRead = useIsAuntie();
  const auntie = isAuntie || auntieRead;
  // #2555: an older visit with no record is given one on the owner's open.
  const staffing = useStaffingRecordIds(entry, !auntie && sessionState(str(entry.status)) !== 'cancelled');
  const kinfolkId = staffing.kinfolkId;
  const batchId = staffing.batchId;
  const visitId = staffing.visitId;
  // All three, not two: the notes path and the assign payload each need every
  // segment, so a session with a batch id and no visit id is just as unusable.
  const isEnvelopeVisit = kinfolkId !== '' && batchId !== '' && visitId !== '';

  const startTime = str(entry.startTime);
  const household = sessionHousehold(str(entry.kinfolkName));
  // #2007: the tab names whose visit is open.
  useRecordTitle(str(entry.kinfolkName).trim() === '' ? null : household);
  const stateInfo = sessionStateInfo(sessionState(str(entry.status)));
  const durationMinutes = visitDurationMinutes(entry);
  const locked = notesLocked(startTime, nowMs(), businessZone);
  const reportIds = arr<string>(entry.reportIds).filter((id) => typeof id === 'string' && id !== '');

  // The sheet closes the instant a reschedule lands (see ReschedulePanel's own
  // doc: the live listener carries the new window back on its own), which is
  // exactly the shape that used to leave nothing confirming the move. Owned
  // here, not inside ReschedulePanel, so the confirmation names the same
  // `household` the rest of this sheet already reads.
  // #2027: the toast says who the move told, from the move's own answer.
  const handleRescheduled = useCallback(
    (notice: HouseholdNotice | null) => {
      showToast(
        withHouseholdLine(`${household}'s visit is rescheduled.`, householdNoticeResultLine(notice, household, auntie)),
      );
      onClose();
    },
    [household, onClose, showToast, auntie],
  );

  return (
    <Dialog title="Visit detail" onClose={onClose} variant="sheet">
      <div className="bdm">
        <DenPanel title="Booking" subtitle="What was asked for, and when." headingLevel={3}>
          <dl className="bdm__facts">
            <Fact label="Kinfolk">
              {onOpenKinfolk && kinfolkId !== '' ? (
                <button
                  type="button"
                  className="bdm__link"
                  onClick={() => onOpenKinfolk(kinfolkId)}
                >
                  {household}
                </button>
              ) : (
                household
              )}
            </Fact>
            {/* #2032: which Kin the visit is for, as the visit stores them. The
                request card and the notice named them; this drawer did not. */}
            <Fact label="Kin">{visitKinLine(arr<string>(entry.kinIds), arr<string>(entry.kinNames))}</Fact>
            <Fact label="Address">
              <AddressValue kinfolkId={kinfolkId} />
            </Fact>
            <Fact label="Requested services">
              <ServicePill
                serviceType={str(entry.serviceType)}
                label={bookingServiceName(str(entry.serviceType), catalog)}
              />
            </Fact>
            <Fact label="Duration">{durationLabel(durationMinutes)}</Fact>
            <Fact label="When">{bookingWhenLabel(startTime, businessZone)}</Fact>
            <Fact label="Status">
              <span className={`schedule__chip schedule__chip--${stateInfo.cssClass}`}>
                {stateInfo.chipLabel}
              </span>
            </Fact>
            {/* #1579: the household's note on the request, which approval now
                carries onto the visit as `kinfolkNotes`. It used to read the
                session's `notes`, which is the office's note, so a booked
                request always said "None on the request". */}
            <Fact label="From the household">
              {str(entry.kinfolkNotes).trim() === '' ? 'None on the request' : str(entry.kinfolkNotes)}
            </Fact>
          </dl>
        </DenPanel>

        {/* Directly under the facts: the operator reads what was asked for,
            then decides on it, before the staffing/KinTale/reschedule detail. */}
        {actions}

        <AssignedAuntiePanel
          kinfolkId={kinfolkId}
          batchId={batchId}
          visitId={visitId}
          enabled={isEnvelopeVisit}
          setupPending={staffing.pending}
          setupError={staffing.error}
          canAssign={!auntie}
          cancelled={sessionState(str(entry.status)) === 'cancelled'}
        />

        <DenPanel title="KinTale" subtitle="The recap this visit sent home." headingLevel={3}>
          {reportIds.length === 0 ? (
            <EmptyHint>
              No KinTale for this visit yet. One appears here once a recap has been sent.
            </EmptyHint>
          ) : (
            <div className="bdm__kintales">
              {reportIds.map((id, index) => (
                <GhostButton
                  key={id}
                  label={reportIds.length === 1 ? 'Open the KinTale' : `Open KinTale ${index + 1}`}
                  {...(onOpenKinTale ? { onClick: () => onOpenKinTale(id) } : {})}
                />
              ))}
            </div>
          )}
        </DenPanel>

        {!auntie && (
          <ReschedulePanel
            entry={entry}
            durationMinutes={durationMinutes}
            businessZone={businessZone}
            household={household}
            auntie={auntie}
            onDone={handleRescheduled}
          />
        )}

        {isEnvelopeVisit ? (
          <>
            <NotesPanel
              kinfolkId={kinfolkId}
              batchId={batchId}
              visitId={visitId}
              locked={locked}
              household={household}
              auntie={auntie}
              businessZone={businessZone}
            />
          </>
        ) : (
          <DenPanel title="Kinfolk-facing notes" subtitle="The household sees these on the booking." headingLevel={3}>
            {staffing.pending ? (
              <AsyncLoading what="the notes" />
            ) : (
              <EmptyHint>{staffing.error ?? NO_ENVELOPE_NOTES}</EmptyHint>
            )}
          </DenPanel>
        )}
        {/* #1580: the visit's one internal-notes list, the same panel Auntie
            Time shows. Read by session id, so an older visit with no booking
            record still lists the notes on its visit record. */}
        <VisitInternalNotes target={{ sessionId: entry._id }} businessZone={businessZone} />
      </div>
    </Dialog>
  );
}

// ── facts ────────────────────────────────────────────────────────────────────

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bdm__fact">
      <dt className="bdm__fact-label">{label}</dt>
      <dd className="bdm__fact-value">{children}</dd>
    </div>
  );
}

/**
 * The service address, read from `kinfolk/{id}` on open.
 *
 * It is NOT on the session doc: `approveBookingSeriesCore.ts` copies the
 * household name onto a session but never the address, so the only honest
 * source is the household record itself. One `getDoc`, not a listener: an
 * address does not change while a detail sheet is open.
 */
function AddressValue({ kinfolkId }: { kinfolkId: string }) {
  const [state, setState] = useState<
    { kind: 'loading' } | { kind: 'ready'; value: string } | { kind: 'error'; message: string }
  >({ kind: 'loading' });

  useEffect(() => {
    if (kinfolkId === '') {
      setState({ kind: 'ready', value: '' });
      return;
    }
    let alive = true;
    setState({ kind: 'loading' });
    void getKinfolkProfile(kinfolkId)
      .then((profile) => {
        if (alive) setState({ kind: 'ready', value: str(profile.serviceAddress).trim() });
      })
      .catch((err: unknown) => {
        if (alive) setState({ kind: 'error', message: failure(err) });
      });
    return () => {
      alive = false;
    };
  }, [kinfolkId]);

  if (state.kind === 'loading') return <>Loading the address…</>;
  // Fail loud: a read failure is not "no address on file", and treating it as
  // one would send an Auntie to a visit with no destination and no warning.
  if (state.kind === 'error') return <>Could not load the address: {state.message}</>;
  return <>{state.value === '' ? 'Not on file' : state.value}</>;
}

// ── assigned Auntie ──────────────────────────────────────────────────────────

interface AssignedAuntiePanelProps {
  kinfolkId: string;
  batchId: string;
  visitId: string;
  /** False on a legacy flat session: the control renders DISABLED with the reason. */
  enabled: boolean;
  /** False for an Auntie: she reads who is assigned and is drawn no button to change it. */
  canAssign: boolean;
  /**
   * #1941: the visit is cancelled, so Staffing is read-only like Actions and
   * Reschedule beside it. The server refuses the write too.
   */
  cancelled?: boolean;
  /** #2555: the older visit's record is being made; the wait is shown. */
  setupPending?: boolean;
  /** #2555: why the older visit's record could not be made, in words. */
  setupError?: string | null;
}

function AssignedAuntiePanel({
  kinfolkId,
  batchId,
  visitId,
  enabled,
  setupPending = false,
  setupError = null,
  canAssign: mayAssign,
  cancelled = false,
}: AssignedAuntiePanelProps) {
  const canAssign = mayAssign && !cancelled;
  const [assignedUid, setAssignedUid] = useState<string | null>(null);
  const [assignedName, setAssignedName] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffLoading, setStaffLoading] = useState(false);
  const staffInFlight = useRef(false);

  // The canonical read on open. Assignment is never mirrored onto
  // `kin_care_sessions`, so the row the agenda already holds cannot answer it.
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void getVisitAssignment(kinfolkId, batchId, visitId)
      .then((assignment) => {
        if (!alive) return;
        setAssignedUid(assignment.assignedAuntieUid);
        setAssignedName(assignment.auntieDisplayName);
      })
      .catch((err: unknown) => {
        if (alive) setError({ title: 'Could not read the assigned Auntie', message: failure(err) });
      });
    return () => {
      alive = false;
    };
  }, [enabled, kinfolkId, batchId, visitId]);
  // #1857: a visit assigned before the server stored a name holds only the
  // uid, and the row read "Assigned". The roster (one shared read per page
  // load) names that person. It never fails the panel: an empty answer leaves
  // the row as it was.
  const [roster, setRoster] = useState<readonly StaffMember[] | null>(null);
  const needsRosterName = assignedUid !== null && assignedAuntieLabel(assignedUid, assignedName, null) === 'Assigned';
  useEffect(() => {
    if (!needsRosterName || roster !== null) return;
    let alive = true;
    void loadStaffRoster().then((r) => {
      if (alive) setRoster(r);
    });
    return () => {
      alive = false;
    };
  }, [needsRosterName, roster]);

  // Loaded from the click, not from an effect keyed on `pickerOpen`: an effect
  // whose own loading flag is in its dependency list tears itself down mid
  // request and drops the result.
  const ensureRoster = useCallback(async () => {
    if (staff !== null || staffInFlight.current) return;
    staffInFlight.current = true;
    setStaffLoading(true);
    setStaffError(null);
    try {
      setStaff(await listStaff());
    } catch (err) {
      setStaffError(failure(err));
    } finally {
      staffInFlight.current = false;
      setStaffLoading(false);
    }
  }, [staff]);

  /**
   * Optimistic swap with revert. The row flips immediately so the operator sees
   * their choice land, the callable runs, and a rejection puts the previous
   * Auntie back AND says why, rather than leaving a name on screen that the
   * server never accepted.
   */
  async function changeAssignee(uid: string | null, optimisticName: string | null) {
    if (!enabled || assigning) return;
    const prevUid = assignedUid;
    const prevName = assignedName;
    setAssignedUid(uid);
    setAssignedName(optimisticName);
    setPickerOpen(false);
    setAssigning(true);
    setError(null);
    try {
      await assignAuntie(kinfolkId, batchId, visitId, uid);
    } catch (err) {
      setAssignedUid(prevUid);
      setAssignedName(prevName);
      setError({ title: 'Could not change the assigned Auntie', message: failure(err) });
      setAssigning(false);
      return;
    }
    // The write landed, so a failed re-read must NOT revert: the optimistic
    // name is now correct-but-unconfirmed, and the server owns the canonical
    // display name (it resolves it from `staff/{uid}`, we only guessed).
    try {
      const canonical = await getVisitAssignment(kinfolkId, batchId, visitId);
      setAssignedUid(canonical.assignedAuntieUid);
      setAssignedName(canonical.auntieDisplayName);
    } catch (err) {
      setError({ title: 'Assigned, but could not confirm the saved name', message: failure(err) });
    } finally {
      setAssigning(false);
    }
  }

  const displayed = assignedAuntieLabel(assignedUid, assignedName, staff ?? roster);

  return (
    <DenPanel title="Staffing" subtitle="Who is running this visit." headingLevel={3}>
      <dl className="bdm__facts">
        <Fact label="Assigned Auntie">{enabled ? displayed : 'Unavailable'}</Fact>
      </dl>

      {canAssign && (
        <div className="bdm__row">
          <GhostButton
            label={assigning ? 'Saving…' : pickerOpen ? 'Hide the list' : 'Choose an Auntie'}
            disabled={!enabled || assigning}
            onClick={() => {
              const next = !pickerOpen;
              setPickerOpen(next);
              if (next) void ensureRoster();
            }}
          />
          <GhostButton
            label="Unassign"
            disabled={!enabled || assigning || assignedUid === null}
            onClick={() => void changeAssignee(null, null)}
          />
        </div>
      )}

      {!enabled && canAssign && setupPending && <AsyncLoading what="the assigned Auntie" />}
      {!enabled && canAssign && !setupPending && <EmptyHint>{setupError ?? NO_ENVELOPE_ASSIGN}</EmptyHint>}
      {cancelled && mayAssign && <EmptyHint>This visit is cancelled, so its Auntie can no longer change.</EmptyHint>}

      {pickerOpen && enabled && (
        <div className="bdm__picker">
          {staffError !== null ? (
            <Banner tone="error" title="Could not load the roster">
              {staffError}
              <div className="bdm__row">
                <GhostButton
                  label="Try again"
                  onClick={() => {
                    setStaffError(null);
                    void ensureRoster();
                  }}
                />
              </div>
            </Banner>
          ) : staffLoading || staff === null ? (
            <EmptyHint>Loading the roster…</EmptyHint>
          ) : staff.length === 0 ? (
            <EmptyHint>No staff on the roster yet.</EmptyHint>
          ) : (
            staff.map((member) => (
              <GhostButton
                key={member.uid}
                label={staffPersonLabel(member)}
                disabled={assigning || member.uid === assignedUid}
                onClick={() => void changeAssignee(member.uid, staffPersonLabel(member))}
              />
            ))
          )}
        </div>
      )}

      {error !== null && (
        <Banner tone="error" title={error.title}>
          {error.message}
        </Banner>
      )}
    </DenPanel>
  );
}

// ── reschedule ───────────────────────────────────────────────────────────────

interface ReschedulePanelProps {
  entry: ScheduleSessionEntry;
  durationMinutes: number;
  businessZone: string;
  /** #2027: whose visit, for the line about telling them. */
  household: string;
  auntie: boolean;
  onDone: (notice: HouseholdNotice | null) => void;
}

function ReschedulePanel({ entry, durationMinutes, businessZone, household, auntie, onDone }: ReschedulePanelProps) {
  const startTime = str(entry.startTime);
  const [date, setDate] = useState(() => businessDateInput(startTime, businessZone));
  const [time, setTime] = useState(() => businessTimeInput(startTime, businessZone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ported from the archive: a visit that already ran (or was cancelled) is not
  // rescheduled, it is a different action. A blank status counts as scheduled,
  // matching `sessionState`'s own default.
  const status = str(entry.status).trim().toUpperCase();
  const canReschedule = status === '' || status === 'SCHEDULED';
  // #2027: before the move, the form says who the household notice reaches.
  const familyId = str(entry.kinfolkId).trim();
  const movePreview = useHouseholdNoticePreview(
    canReschedule ? familyId : null,
    'kincare.changed',
    entry._id,
  );
  const moveLine = householdNoticeConfirmLine(movePreview, household, auntie);

  if (!canReschedule) {
    return (
      <DenPanel title="Reschedule" subtitle="Move this visit to a new date and time." headingLevel={3}>
        <EmptyHint>
          This visit is {stateWord(status)}, so it is no longer on the books to move.
        </EmptyHint>
      </DenPanel>
    );
  }

  async function submit() {
    if (busy) return;
    const times = buildRescheduleTimes(date, time, durationMinutes, businessZone);
    if (times === null) {
      setError('Enter a real date and a time of day before rescheduling.');
      return;
    }
    // #1574: a visit is never moved into the past; say so before sending.
    const pastRefusal = rescheduleIntoPastRefusal(times.startTime, Date.now());
    if (pastRefusal !== null) {
      setError(pastRefusal);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await rescheduleBooking(entry._id, times.startTime, times.endTime);
      setBusy(false);
      // The live `kin_care_sessions` listener carries the new window back to
      // the agenda on its own, so the sheet closes rather than showing a stale
      // copy of the visit it just moved.
      onDone(householdNoticeOf(res?.notice));
    } catch (err) {
      setBusy(false);
      setError(failure(err));
    }
  }

  return (
    <DenPanel
      title="Reschedule"
      subtitle={`Moving this visit keeps its length: ${durationLabel(durationMinutes)}.`}
      headingLevel={3}
    >
      <div className="bdm__row">
        <label className="bdm__field">
          <span className="bdm__field-label">New date</span>
          <input
            className="bdm__field-input"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            disabled={busy}
            aria-label="New date"
          />
        </label>
        <label className="bdm__field">
          <span className="bdm__field-label">New time</span>
          <input
            className="bdm__field-input"
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            disabled={busy}
            aria-label="New time"
          />
        </label>
      </div>
      {moveLine !== null && (
        <p className="bdm__hint" data-testid="move-notice-line">
          {moveLine}
        </p>
      )}
      <PrimaryButton
        label={busy ? 'Rescheduling…' : 'Reschedule visit'}
        onClick={() => void submit()}
        disabled={busy}
        busy={busy}
      />
      {error !== null && (
        <Banner tone="error" title="Could not reschedule">
          {error}
        </Banner>
      )}
    </DenPanel>
  );
}

/** Lower-case status word for the "no longer on the books" copy. */
function stateWord(status: string): string {
  return sessionStateInfo(sessionState(status)).chipLabel.toLowerCase();
}

// ── note threads ─────────────────────────────────────────────────────────────

interface NotesPanelProps {
  kinfolkId: string;
  batchId: string;
  visitId: string;
  locked: boolean;
  /** #2027: whose visit, for the line about telling them. */
  household: string;
  auntie: boolean;
  /** #2024: each note's time reads on the business clock. */
  businessZone: string;
}

/**
 * One note thread plus its composer. A CHILD component, not an inline block,
 * so its `useCollection` subscription only exists when there is a real path to
 * subscribe to: a legacy flat session has no `kinCares/{visitId}` doc, and a
 * conditional hook in the parent would be illegal.
 */
function NotesPanel({ kinfolkId, batchId, visitId, locked, household, auntie, businessZone }: NotesPanelProps) {
  const { showToast } = useToast();
  // #2027: before a note is saved, say whether the household is sent a notice.
  const notePreview = useHouseholdNoticePreview(kinfolkId, 'kincare.note.auntie');
  const noteLine = householdNoticeConfirmLine(notePreview, household, auntie);
  // #1607: a staff note names its writer, not a role.
  const staffNames = useStaffNames();
  const staffRoles = useStaffRoles();
  const thread = useCollection<BookingNoteEntry>(
    bookingNotesQuery(kinfolkId, batchId, visitId, false),
  );
  // #2030: the notes the operator wrote on Accept or Decline live on the visit
  // doc, not in the thread. A failed read of it leaves the thread as it is.
  const visitDoc = useDocById<VisitAnswerFields>(`families/${kinfolkId}/bookings/${batchId}/kinCares`, visitId);
  const answers = visitDoc.status === 'ready' ? answerNoteEntries(visitDoc.data) : [];
  const state = thread.status === 'ready' ? { ...thread, data: [...answers, ...thread.data] } : thread;
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // #1580: the household's thread only. Internal notes are `VisitInternalNotes`.
  const noun = 'Kinfolk-facing note';
  const composerLabel = 'Add a Kinfolk-facing note';
  const listLabel = 'Kinfolk-facing notes';

  async function save() {
    const body = draft.trim();
    if (body === '' || saving || locked) return;
    setSaving(true);
    setError(null);
    try {
      const res = await addBookingNote(kinfolkId, batchId, visitId, body);
      setDraft('');
      // #2027: the note's own answer about the household.
      showToast(withHouseholdLine('Note saved.', householdNoticeResultLine(householdNoticeOf(res?.notice), household, auntie)));
    } catch (err) {
      // Fail loud. The kinfolk-facing callable rejects late notes server-side
      // with its own message; showing it verbatim is how an operator learns
      // the difference between "blocked by the cutoff" and "the write broke".
      setError(failure(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <DenPanel
      title={listLabel}
      subtitle="The household sees these on the booking."
      headingLevel={3}
    >
      {/* #2227: a wait that runs long offers a way forward, and a failed read
          says so in plain words with Try again, which re-subscribes (Firestore
          drops a listener after its error). */}
      {state.status === 'loading' && <AsyncLoading what="the notes" />}
      {state.status === 'error' && (
        <Banner tone="error" title="Could not load the notes">
          Check the connection and try again.
          {state.retry !== undefined && (
            <div className="bdm__row">
              <GhostButton label="Try again" onClick={state.retry} />
            </div>
          )}
        </Banner>
      )}
      {state.status === 'ready' &&
        (state.data.length === 0 ? (
          <EmptyHint>No {noun}s yet.</EmptyHint>
        ) : (
          <ul className="bdm__notes" aria-label={listLabel}>
            {sortNotes(state.data).map((note) => (
              <li key={note._id} className="bdm__note">
                <span className="bdm__note-body">{noteBody(note)}</span>
                <span className="bdm__note-author">
                  {/* #2024: signed the way the internal notes are, a name or role and a time. */}
                  <span>{noteAuthorLabel(note, staffNames, staffRoles)}</span>
                  {noteCreatedMs(note) > 0 && <span>{noteWhen(noteCreatedMs(note), businessZone)}</span>}
                </span>
              </li>
            ))}
          </ul>
        ))}

      {locked && (
        <Banner tone="warning" title="Notes are closed">
          {noteLockReason()}
        </Banner>
      )}

      <label className="bdm__field bdm__field--wide">
        <span className="bdm__field-label">{composerLabel}</span>
        <textarea
          className="bdm__composer"
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={locked || saving}
          aria-label={composerLabel}
        />
      </label>
      {noteLine !== null && (
        <p className="bdm__hint" data-testid="note-notice-line">
          {noteLine}
        </p>
      )}
      <PrimaryButton
        label={saving ? 'Saving…' : `Save ${noun}`}
        onClick={() => void save()}
        disabled={locked || saving || draft.trim() === ''}
        busy={saving}
      />
      {error !== null && (
        <Banner tone="error" title={`Could not save the ${noun}`}>
          {error}
        </Banner>
      )}
    </DenPanel>
  );
}
