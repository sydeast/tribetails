import { useState } from 'react';
import { useRecordTitle } from '../lib/pageTitle';
import { serviceLabelOf, visitTitleOf } from '../lib/serviceLabel';
import { Link, useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getMyVisits } from '../api/portal';
import { useMyBookings } from '../lib/useMyBookings';
import { RouteMap } from '../components/RouteMap';
import { addBookingNote, getBookingNotes, requestBookingCancellation, requestBookingReschedule } from '../api/bookingApi';
import { ReschedulePicker } from '../components/ReschedulePicker';
import type { RescheduleProposal } from '../lib/rescheduleTime';
import { useSignOut } from '../lib/auth';
import { useWarmOnOpen } from '../lib/useWarmOnOpen';
import { getActiveKinfolkId } from '../lib/activeTribe';
import { PortalNav } from '../components/PortalNav';
import { LaunchError } from './LaunchError';
import { OfflineNotice } from '../components/OfflineNotice';
import { LoadingLine } from '../components/Loading';
import { MutationLabel, OfflineMutationNotice } from '../components/OfflineMutationNotice';
import { isOfflineError, usePortalMutation } from '../lib/mutationState';
import { applyBookingWrite, visitAfterNoAnswer } from '../lib/bookingsCache';
import { CallableTimeoutError } from '../lib/fns';
import { viewOfQuery } from '../lib/queryState';
import {
  auntieName,
  BOOKING_TIMELINE_STEPS,
  bookingStatusChip,
  bookingStatusIcon,
  bookingTimelineIndex,
  bookingSubtitle,
  findBookingById,
  isStartTimePending,
  isTimelineStepDone,
  visitStageOf,
  isFinished,
  speciesEmoji,
  visitTile,
  visitWhenLine,
  rescheduleAskWhen,
  businessNoteWrittenAt,
  businessNoteHeading,
} from '../lib/portalFormat';
import '../styles/bookingdetail.css';
import { SettingsBusinessFootnote, useBusinessName } from '../components/BusinessFootnote';
import { businessLabel } from '../lib/businessLabel';

/**
 * Booking drill-in (B3, punchlist item): ported from
 * ui-ideas/mytribe-booking-detail-2026-05-31.html. There is no dedicated
 * getBookingById callable, same convention as KinDetail's getMyKin reuse, so
 * this reads the same ['myBookings', kinfolkId] cache Schedule.tsx already
 * populates and finds the visit by id (portalFormat.ts's findBookingById).
 *
 * Wires the two booking callables the portal allowlisted but never called:
 * addBookingNote (a note to the Auntie) and requestBookingCancellation. The
 * cancellation one is deliberately NOT called "Cancel booking" anywhere in
 * this screen: per the handler's own doc comment it stamps a request flag
 * for the business to act on, it does not cancel anything itself, so the
 * copy says "request" throughout.
 *
 * Both callables need a resolved `batchId`. A visit AuntieOS scheduled
 * directly (no booking envelope) surfaces here with `batchId: null` — see
 * getMyBookings.ts's session-without-envelope note — and shows an
 * explanatory line in place of the note box instead of a guaranteed-to-fail
 * call.
 */
export function BookingDetail() {
  const { visitId } = useParams({ from: '/schedule/$visitId' });
  const queryClient = useQueryClient();
  const businessName = useBusinessName();
  const kinfolkId = getActiveKinfolkId();

  // #1823: the shared read keeps itself current while this visit is under way
  // or about due, so the chip, the timeline and the status tile follow the
  // Auntie's taps without a reload.
  const bookings = useMyBookings(kinfolkId);
  const { signOut, signingOut, error: signOutError } = useSignOut();

  const [noteBody, setNoteBody] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [proposingReschedule, setProposingReschedule] = useState(false);
  const [proposal, setProposal] = useState<RescheduleProposal | null>(null);
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [rescheduleProblem, setRescheduleProblem] = useState<string | null>(null);

  const found = findBookingById(bookings.data, visitId);
  // #2007: the tab names the visit the way its heading does, once loaded.
  useRecordTitle(visitTitleOf(found));
  // #1283: what this household already told its Auntie about the visit. The
  // server returns the household's own notes only.
  const notesQueryKey = ['bookingNotes', kinfolkId, found?.batchId ?? null, found?.id ?? null] as const;
  const savedNotes = useQuery({
    queryKey: notesQueryKey,
    queryFn: () => getBookingNotes(found!.kinfolkId, found!.batchId!, found!.id),
    enabled: !!found?.batchId,
  });
  // #2123: through the stage, so a departed visit from an older answer is finished too.
  const finished = found ? isFinished(found) : false;
  const completed = found ? visitStageOf(found) === 'completed' : false;
  // #1303: the replay of a completed visit comes from the same getMyVisits row
  // the Schedule list's Past Visits replay reads (GPS lives on the AuntieOS
  // session, not the booking). Best effort, like there: a failure only drops
  // the replay, never the page. Asked only when there is a session to look up.
  const sessionId = completed ? (found?.sessionId ?? null) : null;
  const visits = useQuery({
    queryKey: ['myVisits', kinfolkId],
    queryFn: () => getMyVisits(kinfolkId, 20),
    retry: false,
    enabled: sessionId !== null,
  });
  const replay = sessionId !== null ? visits.data?.visits.find((v) => v.id === sessionId) : undefined;
  const replayRoute = replay?.gpsSummary?.route ?? [];

  // ABANDON. `addBookingNote` is a bare `.add()` on the visit's notes
  // subcollection with no dedupe key, and its only precondition (a 3-hour
  // window) passes again on a replay, so a second attempt is a second note.
  const addNote = usePortalMutation({
    mutationFn: (body: string) => {
      if (!found?.batchId) throw new Error('This KinCare session is not linked to a booking yet, so notes are not available.');
      return addBookingNote(found.kinfolkId, found.batchId, found.id, body);
    },
    onSuccess: async () => {
      setNoteSaved(true);
      setNoteBody('');
      // The saved note joins the list the household reads above the box.
      await queryClient.invalidateQueries({ queryKey: ['bookingNotes', kinfolkId] });
    },
  }, { policy: 'abandon', what: 'your note' });
  // #1504: the note box is open whenever this visit can still take a note (a
  // booked, unfinished visit; see the "Add a note" card below), so the save's
  // instance is woken once the visit has loaded.
  useWarmOnOpen('addBookingNote', !!found?.batchId && !finished);

  // HOLD. `requestBookingCancellation` returns `alreadyPending: true` without
  // writing when a request is already open on the visit, and the write itself
  // is a set/merge of fixed fields, so a replay cannot stack requests.
  const cancelVisit = usePortalMutation({
    mutationFn: async (reason: string) => {
      if (!found?.batchId) throw new Error('This KinCare session is not linked to a booking yet, so it cannot be cancelled here.');
      try {
        return await requestBookingCancellation(found.kinfolkId, found.batchId, found.id, reason);
      } catch (err) {
        // #1919: no answer is not a failure. When the visit now shows the ask,
        // it went through, and the panel closes as if the reply had arrived.
        if (!(err instanceof CallableTimeoutError)) throw err;
        const landed = await visitAfterNoAnswer(queryClient, kinfolkId, found.id, (v) => v.cancelRequestStatus === 'pending');
        if (landed === null) throw err;
        return { ok: true as const, visitId: found.id, alreadyPending: false, visit: landed };
      }
    },
    // #1281: the panel used to close here while the visit underneath still
    // showed its pre-ask state for 10s+. The server's copy of the visit goes
    // into the cache first (or, without one, a fresh list is awaited), so
    // "Cancellation requested" is on screen when the panel closes and the
    // button stays on its busy label until then.
    onSuccess: async (res) => {
      await applyBookingWrite(queryClient, kinfolkId, { visit: res.visit ?? null });
      setConfirmingCancel(false);
      setCancelReason('');
    },
  }, { policy: 'hold', what: 'your cancellation request' });

  // HOLD. `requestBookingReschedule` refuses a second pending request with
  // `already-exists` rather than overwriting the first, so the worst a replay
  // can do is surface that refusal — which is the right answer, and is already
  // the sentence `onError` shows. It cannot stack two proposed times.
  const reschedule = usePortalMutation({
    mutationFn: async (p: RescheduleProposal) => {
      if (!found?.batchId) throw new Error('This KinCare session is not linked to a booking yet, so it cannot be moved here.');
      try {
        return await requestBookingReschedule(found.kinfolkId, found.batchId, found.id, p.startMs, rescheduleReason, p.timeBlockId);
      } catch (err) {
        // #1919: the walk's send took over 20 seconds, the page said it may
        // not have gone through, and a reload showed the new time on file. So
        // before saying anything, look: the same time waiting on this visit
        // means it went through.
        if (!(err instanceof CallableTimeoutError)) throw err;
        const landed = await visitAfterNoAnswer(
          queryClient,
          kinfolkId,
          found.id,
          (v) => v.rescheduleRequestStatus === 'pending' && v.rescheduleRequestedStartTimeMs === p.startMs,
        );
        if (landed === null) throw err;
        return {
          ok: true as const,
          visitId: found.id,
          proposedStartTimeMs: p.startMs,
          proposedEndTimeMs: landed.rescheduleRequestedEndTimeMs,
          visit: landed,
        };
      }
    },
    // #1281: same as the cancellation ask above. "New time requested for …"
    // is drawn from the cached visit, so it shows the moment the panel closes.
    onSuccess: async (res) => {
      await applyBookingWrite(queryClient, kinfolkId, { visit: res.visit ?? null });
      setProposingReschedule(false);
      setProposal(null);
      setRescheduleReason('');
      setRescheduleProblem(null);
    },
    onError: (err: unknown) => {
      // The server writes these messages for a household to read
      // (invalid-argument on a past time, already-exists on a second ask), so
      // they are shown as they arrive rather than flattened to "try again".
      // #807: not for an offline failure. The request never reached a server
      // that could have an opinion, and `OfflineMutationNotice` says what did
      // happen. Overwriting that with a server sentence nobody wrote is the
      // same lie in a different place.
      if (isOfflineError(err)) return;
      setRescheduleProblem(err instanceof Error ? err.message : 'Could not send the request. Try again.');
    },
  }, { policy: 'hold', what: 'your new time' });
  if (bookings.isError) {
    return (
      <LaunchError
        onRetry={() => void bookings.refetch()}
        retrying={bookings.isRefetching}
        onSignOut={signOut}
        signingOut={signingOut}
        signOutError={signOutError}
      />
    );
  }

  // Paused, this gate used to be false and the screen fell through to the
  // "not on your schedule" card below, about a schedule it never read.
  const bookingsView = viewOfQuery(bookings);
  if (bookingsView.kind === 'offline') {
    return (
      <>
        <PortalNav active="schedule" />
        <div className="wrap">
          <section className="glass card">
            <OfflineNotice what="this booking" />
          </section>
        </div>
      </>
    );
  }
  if (bookingsView.kind !== 'data') {
    return (
      <>
        <PortalNav active="schedule" />
        <div className="wrap">
          <LoadingLine variant="block" what="this booking" retry={() => void bookings.refetch()}>
          Loading this booking…
        </LoadingLine>
        </div>
      </>
    );
  }

  if (!found) {
    return (
      <>
        <PortalNav active="schedule" />
        <div className="wrap">
          <div className="crumbrow">
            <Link className="backlink" to="/schedule">
              {'←'} Back to Schedule
            </Link>
          </div>
          <section className="glass card">
            <h3 className="title">We couldn&rsquo;t find that booking.</h3>
            <p className="sub">It may have been removed. Head back to your schedule to see what&rsquo;s current.</p>
          </section>
        </div>
      </>
    );
  }

  // #1823: the stage, not `status` alone. #2123: a departed visit is
  // Completed, and an older answer's active + ended pair reads that way too.
  const stage = visitStageOf(found);
  const chip = bookingStatusChip(stage);
  const timelineIndex = bookingTimelineIndex(stage);
  // #1303: Completed is the last step and nothing comes after it, so on a
  // completed visit it is done too. It used to stay "current" and draw a 5.
  const stepDone = (i: number) => isTimelineStepDone(stage, i);
  const canAct = found.batchId !== null;
  // `cancelRequested` means an ask is PENDING, not "was ever asked". A declined
  // ask therefore reopens the button, which is the point: the household can ask
  // again with new information rather than being stuck behind a banner.
  const canRequestCancel =
    canAct &&
    !found.cancelRequested &&
    // #1299: the server refuses a cancellation while a new time is waiting
    // (and the reverse), so the control is not offered to fail.
    found.rescheduleRequestStatus !== 'pending' &&
    (found.status === 'requested' || found.status === 'confirmed');
  // Same window as a cancellation ask, and for the same reason: a visit that is
  // under way or finished is not moved by asking. A pending ask is handled
  // above this flag, by the branch that renders the waiting state instead.
  //
  // #1098: a night still waiting for its start time cannot be moved yet: the
  // Auntie sets that time, and `requestBookingReschedule` refuses until she
  // has. The control is held back with the reason rather than offered to fail.
  const awaitingStartTime = isStartTimePending(found) && (found.status === 'requested' || found.status === 'confirmed');
  const canRequestReschedule =
    canAct &&
    !awaitingStartTime &&
    found.rescheduleRequestStatus !== 'pending' &&
    found.cancelRequestStatus !== 'pending' &&
    (found.status === 'requested' || found.status === 'confirmed');
  // #1863: the asked-for time in the business's mode, a window in Time Blocks.
  const proposedLabel = rescheduleAskWhen(found);
  const auntieLabel = auntieName(found.auntieDisplayName) ?? 'your Auntie';
  const submitReschedule = () => {
    if (proposal === null) {
      setRescheduleProblem('Pick a day and a time first.');
      return;
    }
    if (proposal.startMs <= Date.now()) {
      setRescheduleProblem('Pick a time in the future.');
      return;
    }
    setRescheduleProblem(null);
    reschedule.mutate(proposal);
  };

  const submitNote = () => {
    const body = noteBody.trim();
    if (!body) return;
    addNote.mutate(body);
  };

  return (
    <>
      <PortalNav active="schedule" />

      <div className="wrap">
        <div className="crumbrow">
          {/* #1304: back lands on the tab this visit lives in, so a past visit
              returns to Past Visits and not to the default tab. */}
          <Link className="backlink" to="/schedule" search={finished ? { tab: 'past' } : {}}>
            {'←'} Back to Schedule
          </Link>
        </div>

        <header className="hero-greet" style={{ marginBottom: 22 }}>
          <div className="kick">Schedule</div>
          <div className="bk-head">
            <h1>{visitTitleOf(found) ?? 'Booking Details'}</h1>
            <span className={`chip lg ${chip.tone}`}>
              <span className="dot" />
              {chip.label}
            </span>
          </div>
        </header>

        {timelineIndex !== null && (
          <section className="glass timeline card d1">
            <div className="sectlabel">Status timeline</div>
            <div className="tl-track">
              <span className="tl-line">
                <i style={{ width: `${(timelineIndex / (BOOKING_TIMELINE_STEPS.length - 1)) * 100}%` }} />
              </span>
              {BOOKING_TIMELINE_STEPS.map((step, i) => (
                <div key={step.id} className={`tl-step ${stepDone(i) ? 'done' : i === timelineIndex ? 'now' : ''}`}>
                  <div className="tl-dot">{stepDone(i) ? '✓' : i + 1}</div>
                  <div className="lbl">{step.label}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="cols">
          <div className="stack">
            <section className="glass card d2">
              <div className="sectlabel">This booking</div>
              <div className="bk-fields">
                <div className="bk-field f1">
                  <div className="ic">{'\u{1F4CD}'}</div>
                  <div>
                    {/* #542: same kinfolk-facing concept as the wizard's step 2 — this
                        business sells by length of visit, so the word is a duration. */}
                    <div className="lab">KinCare Duration</div>
                    <div className="val">
                      {serviceLabelOf(found) ?? 'KinCare'}
                      <small>{visitWhenLine(found)}</small>
                    </div>
                  </div>
                </div>
                <div className="bk-field f2">
                  <div className="ic">{speciesEmoji(null)}</div>
                  <div>
                    <div className="lab">Kin</div>
                    <div className="val">{found.kinNames.length > 0 ? found.kinNames.join(', ') : 'Not set'}</div>
                  </div>
                </div>
                <div className="bk-field f3">
                  <div className="ic">{'\u{1F469}'}</div>
                  <div>
                    <div className="lab">Auntie</div>
                    <div className="val">{auntieTileLabel(found.auntieDisplayName, stage, found.auntieAssigned === true)}</div>
                  </div>
                </div>
                <div className="bk-field f4">
                  <div className="ic">{bookingStatusIcon(stage)}</div>
                  <div>
                    <div className="lab">Status</div>
                    <div className="val">{chip.label.charAt(0) + chip.label.slice(1).toLowerCase()}</div>
                  </div>
                </div>
              </div>
            </section>

            {found.notes && (
              <section className="glass card d3">
                <div className="sectlabel">Additional Information</div>
                <p className="info-line">{found.notes}</p>
              </section>
            )}

            {/* #2030: what the office told the household about this visit: the note
                with its Accept, the note with its Decline, and a kinfolk-facing visit
                note. Not behind `canAct`, because a declined request is exactly the
                page that needs its answer, and its notes are read all the same. */}
            {(savedNotes.data?.fromBusiness ?? []).length > 0 && (
              <section className="glass card d3" data-testid="business-notes">
                <div className="sectlabel">From {businessLabel(businessName)}</div>
                {(savedNotes.data?.fromBusiness ?? []).map((n) => (
                  <p className="info-line" style={{ whiteSpace: 'pre-wrap' }} key={n.id} data-testid="business-note">
                    <b>{businessNoteHeading(n, businessName)}</b>
                    <br />
                    {n.body}
                  </p>
                ))}
              </section>
            )}
            {canAct && (
              <section className="glass card d3" data-testid="saved-notes">
                <div className="sectlabel">Your notes to {auntieLabel}</div>
                {savedNotes.isPending && savedNotes.fetchStatus === 'fetching' ? (
                  <LoadingLine what="your notes" retry={() => void savedNotes.refetch()}>
                    Loading your notes…
                  </LoadingLine>
                ) : savedNotes.isError ? (
                  <p className="sub">
                    We couldn&rsquo;t load your notes.{' '}
                    <button type="button" className="btn ghost" onClick={() => void savedNotes.refetch()}>
                      Try again
                    </button>
                  </p>
                ) : savedNotes.data && (savedNotes.data.bookingNote || savedNotes.data.notes.length > 0) ? (
                  <>
                    {savedNotes.data.bookingNote && (
                      <p className="info-line" style={{ whiteSpace: 'pre-wrap' }} data-testid="booking-note">
                        <b>When you booked</b>
                        <br />
                        {savedNotes.data.bookingNote}
                      </p>
                    )}
                    {savedNotes.data.notes.map((n) => (
                      <p className="info-line" style={{ whiteSpace: 'pre-wrap' }} key={n.id} data-testid="saved-note">
                        {n.createdAtMs !== null && (
                          <>
                            <b>{businessNoteWrittenAt(n.createdAtMs)}</b>
                            <br />
                          </>
                        )}
                        {n.body}
                      </p>
                    ))}
                  </>
                ) : (
                  <p className="sub">Nothing yet.</p>
                )}
              </section>
            )}
            {/* #1285: a note is for the Auntie to read before the visit. Once the visit is
                completed or cancelled there is nobody to read it, so the box is gone. */}
            {!finished && (
              <section className="glass card d4">
                <div className="sectlabel">Add a note</div>
                {canAct ? (
                  <>
                    <h3 className="title">Leave a note for {auntieLabel}</h3>
                    <p className="sub" style={{ marginBottom: 14 }}>
                      Anything you want them to know before this KinCare session.
                    </p>
                    <textarea
                      className={`note-ta${addNote.isError ? ' err' : ''}`}
                      placeholder="For example, a vet check this week, please keep an eye on their appetite."
                      value={noteBody}
                      onChange={(e) => {
                        setNoteBody(e.target.value);
                        setNoteSaved(false);
                      }}
                      disabled={addNote.isPending}
                    />
                    <OfflineMutationNotice phase={addNote.phase} what="your note" check="the notes above" />
                    {addNote.phase === 'failed' && (
                      <div className="note-err">
                        {`⚠ ${addNote.error instanceof Error ? addNote.error.message : 'Could not save your note. Try again.'}`}
                      </div>
                    )}
                    <div className="note-foot">
                      <button
                        className="btn grad"
                        type="button"
                        onClick={submitNote}
                        disabled={addNote.isPending || noteBody.trim().length === 0}
                      >
                        {'\u{1F4DD}'}{' '}
                        <MutationLabel mutation={addNote} busy="Saving…">
                          Save Note
                        </MutationLabel>
                      </button>
                      {noteSaved && !addNote.isError ? (
                        <span className="note-ok">{'✓'} Note saved</span>
                      ) : (
                        <span className="sub" style={{ margin: 0 }}>
                          Saved notes go straight to {auntieLabel}.
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="sub">This KinCare session isn&rsquo;t linked to a booking yet, so notes aren&rsquo;t available here.</p>
                )}
              </section>
            )}
            {completed && (
              <section className="glass card d4" aria-label="After the KinCare session" data-testid="after-visit">
                <div className="sectlabel">After the KinCare session</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                  {found.kinTaleId && (
                    <Link className="btn ghost block" to="/kintales" search={{ tale: found.kinTaleId }}>
                      {'\u{1F4DD}'} Read the KinTale
                    </Link>
                  )}
                  {found.invoiceId && (
                    <Link className="btn ghost block" to="/invoices/$invoiceId" params={{ invoiceId: found.invoiceId }}>
                      {'\u{1F9FE}'} See the invoice
                    </Link>
                  )}
                  {!found.kinTaleId && !found.invoiceId && replayRoute.length === 0 && visits.isLoading === false && (
                    <p className="sub" style={{ margin: 0 }}>
                      Nothing has been sent for this KinCare session yet.
                    </p>
                  )}
                  {sessionId !== null && visits.isLoading && (
                    <LoadingLine what="the KinCare replay" retry={() => void visits.refetch()}>
                      Looking for the KinCare replay&hellip;
                    </LoadingLine>
                  )}
                </div>
                {replayRoute.length > 0 && (
                  <div className="visit-replay-panel" data-testid="visit-replay">
                    <div className="sectlabel">KinCare Replay</div>
                    <RouteMap
                      route={replayRoute}
                      distanceMeters={replay?.gpsSummary?.distanceMeters}
                      durationSeconds={replay?.gpsSummary?.durationSeconds}
                    />
                  </div>
                )}
              </section>
            )}
          </div>

          <div className="stack">
            <section className="glass card d2">
              <div className="sectlabel">When and where</div>
              <div className="visit v1" style={{ cursor: 'default' }}>
                <div className="cal">
                  <div className="m">{visitTile(found).month}</div>
                  <div className="d">{visitTile(found).day}</div>
                </div>
                <div className="info">
                  <b>{visitTitleOf(found) ?? 'KinCare'}</b>
                  <small>{bookingSubtitle(found)}</small>
                  {found.address && (
                    <small className="bk-address" data-testid="visit-address">
                      {'\u{1F4CD}'} {found.address}
                    </small>
                  )}
                </div>
                <div className="pet">{speciesEmoji(null)}</div>
              </div>
            </section>

            <section className="glass card d3">
              <div className="sectlabel">Need a change</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                <Link className="btn ghost block" to="/messages">
                  {'\u{1F4AC}'} Message {auntieLabel}
                </Link>

                {found.rescheduleRequestStatus === 'pending' ? (
                  <div className="cancel-pending" data-testid="reschedule-pending">
                    <span className="dot" />
                    New time requested{proposedLabel ? ` for ${proposedLabel}` : ''}. We&rsquo;ll confirm shortly.
                  </div>
                ) : (
                  <>
                    {/* #1920: the office's answer to a new-time ask belongs to a booking
                        that is still on. Once it is cancelled the line is stale. */}
                    {found.rescheduleRequestStatus === 'accepted' && found.status !== 'cancelled' && (
                      <div className="note" role="status" data-testid="reschedule-accepted">
                        <span className="dot" />
                        Your new time was accepted. This KinCare session now shows the time you asked for.
                        {found.rescheduleResponseNote ? ` ${found.rescheduleResponseNote}` : ''}
                      </div>
                    )}
                    {found.rescheduleRequestStatus === 'declined' && found.status !== 'cancelled' && (
                      <div className="note err" role="status" data-testid="reschedule-declined">
                        <span className="dot" />
                        {`${businessLabel(businessName, { capital: true })} could not take ${proposedLabel || 'that time'}. ${found.rescheduleResponseNote ?? ''}`.trim()}
                      </div>
                    )}
                    {awaitingStartTime && (
                      <p className="sub" style={{ margin: 0 }} data-testid="reschedule-awaiting-start">
                        Your Auntie has not set the start time yet.
                      </p>
                    )}
                    {canRequestReschedule &&
                      (proposingReschedule ? (
                        <div className="cancel-confirm" data-testid="reschedule-form">
                          <p className="sub">
                            This proposes a new time to {businessLabel(businessName)}. The KinCare session stays where it is until they accept.
                          </p>
                          <ReschedulePicker
                            serviceId={found.serviceId}
                            disabled={reschedule.isPending}
                            onChange={(p) => {
                              setProposal(p);
                              setRescheduleProblem(null);
                            }}
                          />
                          <textarea
                            className="note-ta"
                            placeholder="Why the change? (optional)"
                            value={rescheduleReason}
                            onChange={(e) => setRescheduleReason(e.target.value)}
                            disabled={reschedule.isPending}
                          />
                          <OfflineMutationNotice phase={reschedule.phase} what="your new time" check="this KinCare session" />
                          {rescheduleProblem && <div className="note-err">{`\u26A0 ${rescheduleProblem}`}</div>}
                          <button
                            className="btn purple block"
                            type="button"
                            onClick={() => submitReschedule()}
                            disabled={reschedule.isPending || proposal === null}
                          >
                            <MutationLabel mutation={reschedule} busy="Sending…">
                              Send this time to {businessLabel(businessName)}
                            </MutationLabel>
                          </button>
                          <button
                            className="btn ghost block"
                            type="button"
                            onClick={() => setProposingReschedule(false)}
                            disabled={reschedule.isPending}
                          >
                            Never mind
                          </button>
                        </div>
                      ) : (
                        <button
                          className="btn ghost block"
                          type="button"
                          onClick={() => setProposingReschedule(true)}
                        >
                          {'\u{1F4C5}'} Reschedule KinCare
                        </button>
                      ))}
                  </>
                )}

                {found.cancelRequestStatus === 'pending' ? (
                  <div className="cancel-pending" data-testid="cancel-pending">
                    <span className="dot" />
                    Cancellation requested. {businessLabel(businessName, { capital: true })} has it in their queue and will answer soon.
                  </div>
                ) : (
                  <>
                    {found.cancelRequestStatus === 'accepted' && (
                      <div className="note" role="status" data-testid="cancel-accepted">
                        <span className="dot" />
                        {`This KinCare session is cancelled. ${found.cancelResponseNote ?? ''}`.trim()}
                      </div>
                    )}
                    {found.cancelRequestStatus === 'declined' && (
                      <div className="note err" role="status" data-testid="cancel-declined">
                        <span className="dot" />
                        {`${businessLabel(businessName, { capital: true })} is keeping this KinCare session on the books. ${found.cancelResponseNote ?? ''}`.trim()}
                      </div>
                    )}
                    {canRequestCancel ? (
                  confirmingCancel ? (
                    <div className="cancel-confirm">
                      <p className="sub">
                        This asks {businessLabel(businessName)} to cancel the KinCare session, it is not instant. It goes to their
                        requests queue and they will accept or decline it. Add a reason if you&rsquo;d like.
                      </p>
                      <textarea
                        className="note-ta"
                        placeholder="Optional reason"
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        disabled={cancelVisit.isPending}
                      />
                      <OfflineMutationNotice
                        phase={cancelVisit.phase}
                        what="your cancellation request"
                        check="this KinCare session"
                      />
                      {cancelVisit.phase === 'failed' && (
                        <div className="note-err">
                          {`⚠ ${cancelVisit.error instanceof Error ? cancelVisit.error.message : 'Could not send the request. Try again.'}`}
                        </div>
                      )}
                      <button
                        className="btn purple block"
                        type="button"
                        onClick={() => cancelVisit.mutate(cancelReason)}
                        disabled={cancelVisit.isPending}
                      >
                        <MutationLabel mutation={cancelVisit} busy="Sending…">
                          Yes, request cancellation
                        </MutationLabel>
                      </button>
                      <button
                        className="btn ghost block"
                        type="button"
                        onClick={() => setConfirmingCancel(false)}
                        disabled={cancelVisit.isPending}
                      >
                        Never mind
                      </button>
                    </div>
                  ) : (
                      <button
                        className="btn ghost block"
                        type="button"
                        style={{ color: 'var(--coral)', borderColor: 'rgba(213,83,90,.3)' }}
                        onClick={() => setConfirmingCancel(true)}
                      >
                        {'✕'} {found.cancelRequestStatus === 'declined' ? 'Ask again' : 'Request cancellation'}
                      </button>
                    )
                  ) : found.rescheduleRequestStatus === 'pending' && canAct ? (
                    <p className="sub" style={{ margin: 0 }} data-testid="cancel-held">
                      You can ask to cancel once {businessLabel(businessName)} answers your new time.
                    </p>
                  ) : null}
                  </>
                )}
              </div>
            </section>
          </div>
        </div>

        <SettingsBusinessFootnote />
      </div>
    </>
  );
}

/**
 * The AUNTIE tile. #2029: a declined request will never get an Auntie, so not
 * "yet". #1836: a completed visit was made by someone, so never "Not yet
 * assigned" either, when the record names nobody. #1870: neither is a visit
 * with a staff member assigned who has no name to show. KinCareDetailScreen.kt's
 * `auntieTileLabel` is the Android half.
 */
export function auntieTileLabel(
  name: string | null,
  stage: ReturnType<typeof visitStageOf>,
  assigned = false,
): string {
  if (name !== null && name.trim() !== '') return name;
  if (stage === 'declined') return 'Not assigned';
  if (stage === 'completed' || (assigned && stage !== 'cancelled')) return 'Your Auntie';
  return 'Not yet assigned';
}
