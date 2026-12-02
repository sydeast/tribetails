import { useCallback, useMemo, useState } from 'react';
import {
  createKinCareSession,
  overridableScheduleRefusal,
  overrideHint,
} from '../api/scheduleWrite';
import { buildRescheduleTimes } from '../lib/bookingDetailFormat';
import { RECORD_COMPLETED_HINT, VISIT_UNDERWAY_MESSAGE, timingOf } from '../lib/pastVisit';
import { serviceChipLabel, serviceOptionsFromRates, type ServiceOption } from '../lib/newBooking';
import { Dialog } from './Dialog';
import { Banner } from './Banner';
import { PrimaryButton, GhostButton } from './Buttons';
import { useIsAuntie } from '../lib/useIsAuntie';
import { useHouseholdNoticePreview } from '../lib/useHouseholdNoticePreview';
import {
  householdNoticeConfirmLine,
  householdNoticeOf,
  householdNoticeResultLine,
  withHouseholdLine,
} from '../lib/householdNoticeWords';
import './NewVisitDialog.css';
import { KinChoiceField } from './KinChoiceField';
import { kinIdsToSend, noKinChosen, useHouseholdKinRoster, type KinChoice } from '../lib/kinChoice';

export interface HouseholdOption {
  id: string;
  label: string;
}

interface NewVisitDialogProps {
  /** Every household this visit could be for. Passed in, not re-subscribed: the caller already streams `kinfolk`. */
  households: HouseholdOption[];
  /** `business_settings.serviceRates` — the operator's real catalog, keyed by service NAME. */
  serviceRates: Record<string, string>;
  /** `business_settings.serviceDurations`, the stated length per service name. Sparse; the name parse is the fallback. */
  serviceDurations: Record<string, string>;
  /** `YYYY-MM-DD` the Schedule screen currently has selected. */
  initialDate: string;
  /** `business_settings.timeZone`: the visit's date and time are typed on this clock (#1155). */
  businessZone: string;
  onClose: () => void;
  /** Fired once the visit is really written. `kin_care_sessions` is a live stream, so the caller only has to close. */
  /**
   * The visit was written. [summary] is the sentence to show the operator:
   * what was written and, from the server, who was told (#1841).
   */
  onCreated: (sessionId: string, summary: string) => void;
}

/** #2023: the longest visit the server takes (`createKinCareSession`: 24 hours). */
export const NEW_VISIT_MAX_MINUTES = 24 * 60;
export const NEW_VISIT_MINUTES_MESSAGE = `Enter a whole number of minutes from 1 to ${NEW_VISIT_MAX_MINUTES}.`;

/** #2023: "Pick a household and a service to schedule." */
export function missingLine(missing: readonly string[]): string {
  const list =
    missing.length <= 1
      ? (missing[0] ?? '')
      : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}`;
  return `Pick ${list} to schedule.`;
}

/**
 * "New visit" on the admin Schedule (#397 M12): put a one-off visit straight on
 * the calendar.
 *
 * IT IS NOT THE BOOKING WIZARD, and an operator can tell the difference.
 * `NewBookingDialog` mints a REQUEST that has to be approved before it becomes
 * anything; this writes a `SCHEDULED` visit through `createKinCareSession`,
 * which is what "add something to today" means when the office is the one
 * saying it. Both surfaces stay, because both are real jobs.
 *
 * SERVICE IS A PICKER OVER `serviceRates`, NEVER A TEXT BOX, and that is a
 * billing decision rather than a convenience. A session document carries no
 * price at all: `listUninvoicedSessions` prices a completed visit by looking its
 * `serviceType` string up in `business_settings.serviceRates`, and a string the
 * card does not carry comes back `unpriceable` — real work that has to be
 * priced by hand later, or missed. Typing "dog walk" where the card says
 * "30Minute" is exactly how that happens, so the control does not allow it.
 * This is the same `serviceRates`-first catalog PR #569 taught the server's
 * `resolveService` to read for the booking-request path; the flat session model
 * has no `serviceId` to resolve, so the canonical NAME is what carries it.
 *
 * DURATION FOLLOWS THE SERVICE and stays editable. Picking a type prefills the
 * minutes from `serviceOptionsFromRates` (the operator's stated
 * `serviceDurations` value first, the length parsed out of the name as
 * fallback); a type that states no length leaves the field at its default rather
 * than inventing one. The end time is always start + duration, computed by
 * `buildRescheduleTimes`, the same function the detail sheet's Reschedule and
 * the grid drag use, so all three write the same shape.
 *
 * A PAST WINDOW IS RECORDED AS COMPLETED, NEVER SCHEDULED (#1574, operator
 * ruling 2026-11-05). The form reads the clock as the date and time change: a
 * window that has ended turns the button into "Record completed visit" and
 * sends `recordAsCompleted`, so the visit is written Completed with no notice to
 * the household; one already under way can be neither and says so. The server
 * (`lib/pastVisit.ts`) makes the same call and refuses anything else.
 *
 * EVERY VISIT COVERS EVERY KIN (operator ruling 2026-11-12, #1822). The form
 * names the household's Kin, from the server's own roster, and offers nothing
 * to tick: `kinIds: []` tells the server to store the whole roster. With the
 * "Choose Kin for a visit" feature flag on, each Kin is a tick box, all ticked
 * to begin with, and the ticked ids are what is sent. The desktop
 * `NewVisitDialog.kt` and the Android New visit form do the same.
 */
export function NewVisitDialog({
  households,
  serviceRates,
  serviceDurations,
  initialDate,
  businessZone,
  onClose,
  onCreated,
}: NewVisitDialogProps) {
  const options = useMemo(
    () => serviceOptionsFromRates(serviceRates, serviceDurations),
    [serviceRates, serviceDurations],
  );
  // #2185: an Auntie never sees Settings, so her empty line names the owner.
  const auntie = useIsAuntie();

  const [kinfolkId, setKinfolkId] = useState('');
  // #1822: `null` is every Kin, the only choice unless choosing Kin is switched on.
  const [kinChoice, setKinChoice] = useState<KinChoice>(null);
  const kinRoster = useHouseholdKinRoster(kinfolkId);
  const [serviceType, setServiceType] = useState('');
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState('09:00');
  const [durationText, setDurationText] = useState('30');
  const [notes, setNotes] = useState('');
  // #1841 (operator ruling 2026-11-12): the admin chooses whether the household
  // hears "KinCare booking confirmed". On by default; never offered for a past
  // visit recorded as completed, which is never announced.
  const [sendConfirmation, setSendConfirmation] = useState(true);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overridable, setOverridable] = useState<'visit' | 'busy' | null>(null);
  const [overrode, setOverrode] = useState(false);

  const durationMinutes = Number.parseInt(durationText, 10);
  // #2023: the server takes 1 to 1440 minutes (`createKinCareSession`), so the
  // form refuses the same range and says why, instead of a bare red outline.
  const durationOk =
    /^\s*\d+\s*$/.test(durationText) && durationMinutes >= 1 && durationMinutes <= NEW_VISIT_MAX_MINUTES;
  // #2023: a dim Schedule visit button names what it is waiting for.
  const missing = [
    kinfolkId === '' ? 'a household' : null,
    serviceType === '' ? 'a service' : null,
    date.trim() === '' ? 'a date' : null,
    time.trim() === '' ? 'a start time' : null,
  ].filter((m): m is string => m !== null);
  // #1574: read on every render, so the button changes the moment the typed
  // window crosses into the past. `null` while the date or time is incomplete.
  const draftTimes = durationOk ? buildRescheduleTimes(date.trim(), time.trim(), durationMinutes, businessZone) : null;
  const timing = draftTimes === null ? null : timingOf(draftTimes, Date.now());
  const confirmationOffered = timing !== 'ended';
  // #1841: the form says what will happen, from the server's dry run.
  const confirmPreview = useHouseholdNoticePreview(
    confirmationOffered && sendConfirmation && kinfolkId !== '' ? kinfolkId : null,
    'kincare.booking.confirm',
  );
  const householdLabel = households.find((h) => h.id === kinfolkId)?.label ?? '';
  const confirmationLine =
    kinfolkId === '' || !confirmationOffered
      ? null
      : sendConfirmation
        ? householdNoticeConfirmLine(confirmPreview, householdLabel, auntie)
        : 'Nobody will be told about this visit.';
  const canSave =
    kinfolkId !== '' &&
    serviceType !== '' &&
    date.trim() !== '' &&
    time.trim() !== '' &&
    durationOk &&
    timing !== 'underway' &&
    !noKinChosen(kinChoice, kinRoster) &&
    !saving;

  function pickService(option: ServiceOption) {
    setServiceType(option.name);
    // A type that states no length leaves whatever is in the box: an invented
    // duration would silently decide how long a real visit is.
    if (option.durationMinutes !== null) setDurationText(String(option.durationMinutes));
  }

  const closeUnlessSaving = useCallback(() => {
    if (!saving) onClose();
  }, [saving, onClose]);

  async function submit(override: 'visit' | 'busy' | null) {
    if (!canSave) return;
    const times = buildRescheduleTimes(date.trim(), time.trim(), durationMinutes, businessZone);
    if (times === null) {
      setError('Enter a real date and a time of day before scheduling.');
      return;
    }
    const sendTiming = timingOf(times, Date.now());
    if (sendTiming === 'underway') {
      setError(VISIT_UNDERWAY_MESSAGE);
      return;
    }
    setSaving(true);
    setError(null);
    setOverridable(null);
    try {
      const res = await createKinCareSession({
        kinfolkId,
        kinIds: kinIdsToSend(kinChoice, kinRoster),
        serviceType,
        startTime: times.startTime,
        endTime: times.endTime,
        serviceDurationMinutes: durationMinutes,
        ...(notes.trim() !== '' && { notes: notes.trim() }),
        ...(override === 'visit' && { overrideVisitConflict: true }),
        ...(override === 'busy' && { overrideBusyConflict: true }),
        ...(sendTiming === 'ended' && { recordAsCompleted: true }),
        // #1841: the household's confirmation, only for a visit still ahead.
        notifyHousehold: sendTiming !== 'ended' && sendConfirmation,
      });
      setSaving(false);
      const done = sendTiming === 'ended' ? 'Visit recorded as completed.' : 'Visit scheduled.';
      // A recorded visit is never announced, so its summary claims nothing about the household.
      const line =
        sendTiming === 'ended' ? '' : householdNoticeResultLine(householdNoticeOf(res.notice), householdLabel, auntie);
      onCreated(res.sessionId, withHouseholdLine(done, line));
    } catch (err) {
      setSaving(false);
      if (override !== null) setOverrode(true);
      setOverridable(overridableScheduleRefusal(err, override !== null || overrode));
      setError(err instanceof Error ? err.message : 'Could not schedule that visit.');
    }
  }

  // #1994: anything chosen or typed that the dialog did not open with.
  const unsaved =
    !saving &&
    (kinfolkId !== '' ||
      kinChoice !== null ||
      serviceType !== '' ||
      notes.trim() !== '' ||
      date !== initialDate ||
      time !== '09:00' ||
      durationText !== '30');
  return (
    <Dialog
      title="New visit"
      titleTip="Puts a confirmed visit on the calendar now. To send a household a request they approve, use New booking on Bookings."
      onClose={closeUnlessSaving}
      // #1993: Enter in a field does what the lit button does, and nothing while it is not lit.
      onSubmit={() => {
        if (canSave) void submit(null);
      }}
      confirmDiscard={unsaved}
      footer={
        <>
          <GhostButton label="Cancel" onClick={onClose} disabled={saving} />
          <PrimaryButton
            label={
              timing === 'ended'
                ? saving
                  ? 'Recording…'
                  : 'Record completed visit'
                : saving
                  ? 'Scheduling…'
                  : 'Schedule visit'
            }
            onClick={() => void submit(null)}
            disabled={!canSave}
            busy={saving}
          />
        </>
      }
    >

      <fieldset className="new-visit__fields" disabled={saving}>
        <legend className="new-visit__legend">Visit details</legend>

        <div className="new-visit__field">
          <label className="new-visit__label" htmlFor="new-visit-household">
            Household
          </label>
          <select
            id="new-visit-household"
            className="new-visit__select"
            value={kinfolkId}
            onChange={(e) => {
              setKinfolkId(e.target.value);
              // Another household's Kin are not this one's.
              setKinChoice(null);
            }}
          >
            <option value="">Pick a household…</option>
            {households.map((h) => (
              <option key={h.id} value={h.id}>
                {h.label}
              </option>
            ))}
          </select>
          {households.length === 0 && (
            <p className="new-visit__error" role="alert">
              No households on file to schedule for.
            </p>
          )}
        </div>

        <KinChoiceField
          idPrefix="new-visit"
          labelClassName="new-visit__label"
          roster={kinRoster}
          choice={kinChoice}
          onChange={setKinChoice}
        />

        <div className="new-visit__field">
          <label className="new-visit__label" htmlFor="new-visit-service">
            Service
          </label>
          <select
            id="new-visit-service"
            className="new-visit__select"
            value={serviceType}
            onChange={(e) => {
              const picked = options.find((o) => o.name === e.target.value);
              if (picked) pickService(picked);
              else setServiceType('');
            }}
          >
            <option value="">Pick a service…</option>
            {options.map((o) => (
              <option key={o.name} value={o.name}>
                {serviceChipLabel(o)}
              </option>
            ))}
          </select>
          {options.length === 0 && (
            <p className="new-visit__error" role="alert">
              {auntie
                ? 'No KinCare types are set up yet. Ask the owner to add them.'
                : 'No KinCare types are configured yet. Add them in Settings, so the visit can be priced.'}
            </p>
          )}
        </div>

        <div className="new-visit__row">
          <div className="new-visit__field">
            <label className="new-visit__label" htmlFor="new-visit-date">
              Date
            </label>
            <input
              id="new-visit-date"
              className="new-visit__input"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="new-visit__field">
            <label className="new-visit__label" htmlFor="new-visit-time">
              Start
            </label>
            <input
              id="new-visit-time"
              className="new-visit__input"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </div>
          <div className="new-visit__field">
            <label className="new-visit__label" htmlFor="new-visit-duration">
              Minutes
            </label>
            <input
              id="new-visit-duration"
              className="new-visit__input"
              type="number"
              min={1}
              max={NEW_VISIT_MAX_MINUTES}
              value={durationText}
              onChange={(e) => setDurationText(e.target.value)}
              aria-invalid={!durationOk}
              aria-describedby={durationOk ? undefined : 'new-visit-duration-error'}
            />
            {!durationOk && (
              <p className="new-visit__error" id="new-visit-duration-error" role="alert">
                {NEW_VISIT_MINUTES_MESSAGE}
              </p>
            )}
          </div>
        </div>

        <div className="new-visit__field">
          <label className="new-visit__label" htmlFor="new-visit-notes">
            Notes (optional)
          </label>
          <textarea
            id="new-visit-notes"
            className="new-visit__textarea"
            rows={2}
            maxLength={4000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        {confirmationOffered && (
          <div className="new-visit__field">
            <label className="new-visit__check">
              <input
                type="checkbox"
                checked={sendConfirmation}
                onChange={(e) => setSendConfirmation(e.target.checked)}
              />
              <span>Send the household a confirmation</span>
            </label>
            {confirmationLine !== null && (
              <p className="new-visit__notice" data-testid="new-visit-notice-line">
                {confirmationLine}
              </p>
            )}
          </div>
        )}
      </fieldset>

      {missing.length > 0 && (
        <p className="new-visit__notice" data-testid="new-visit-missing">
          {missingLine(missing)}
        </p>
      )}

      {timing === 'ended' && (
        <Banner tone="info" title="Already happened">
          <p>{RECORD_COMPLETED_HINT}</p>
        </Banner>
      )}
      {timing === 'underway' && (
        <p className="new-visit__error" role="alert">
          {VISIT_UNDERWAY_MESSAGE}
        </p>
      )}

      {error !== null && (
        <Banner tone="error" title="Couldn’t schedule the visit">
          <p>{error}</p>
          {overridable !== null && (
            <>
              <p>{overrideHint(overridable)}</p>
              <GhostButton
                label="Schedule anyway"
                onClick={() => void submit(overridable)}
                disabled={saving}
              />
            </>
          )}
        </Banner>
      )}
    </Dialog>
  );
}
