import { useMemo, useState } from 'react';
import type { BusinessSettings } from '../../api/settings';
import { US_HOLIDAYS, companyHolidayRows, parseDatedEntry } from '../../lib/settingsFormat';
import {
  US_HOLIDAY_PRESETS,
  parseClosureEntry,
  formatClosureEntry,
  describeClosureRecurrence,
  closureEntryFromPreset,
  type ClosureRecurrenceKind,
} from '../../lib/closureRecurrence';
import { closureImpactHits, type ClosureImpactHit } from '../../lib/bookingAvailability';
import { AVAILABILITY_SESSIONS_QUERY, type AvailabilitySession } from '../../api/availability';
import { useCollection } from '../../lib/firestore';
import { addCalendarDays, localDateIso, sessionsByLocalDay } from '../../lib/scheduleFormat';
import { DenPanel } from '../../components/DenScreenKit';
import { Banner } from '../../components/Banner';
import { PrimaryButton, GhostButton } from '../../components/Buttons';
import { Toggle } from '../../components/Toggle';
import { DEFAULT_BUSINESS_TIME_ZONE } from '../../lib/businessOperations';
import { closureNameError, hoursRangeError, todayInZone, upcomingDateError } from '../../lib/settingsChecks';
import { dayKeyLabel } from '../../lib/time';
import { FieldError, fieldErrorAttrs } from './sections';
import '../SettingsEdit.css';
import './TimeOffEditor.css';
import { useReportUnsaved } from './unsavedSections';

/**
 * The Time Off sub-editor, one of the three DEFERRED editors this port fills
 * in (see `Settings.tsx`'s header). Edits three doc fields as one saveable
 * unit, exactly the grouping the wasm `TimeOffPanel` uses (`SettingsScreen.kt`):
 *   - `observedUsHolidays: string[]` -- ids from the fixed `US_HOLIDAYS` catalog
 *     (`lib/settingsFormat.ts`, whose names come from the one-click presets
 *     below so a holiday reads the same on its switch and its chip, #1947;
 *     the checklist shows the SAME eleven holidays, in the SAME order, as the
 *     read-only overview's `observedHolidayLabels`).
 *   - `companyHolidays: string[]` -- closure entries, decoded/encoded through
 *     `lib/closureRecurrence.ts` (`parseClosureEntry` / `formatClosureEntry`).
 *     PER THE 2026-07-31 OPERATOR RULING, an entry is no longer always a bare
 *     `"YYYY-MM-DD|Name"`: it carries a RECURRENCE, and a yearly one (a real US
 *     holiday, an owner's recurring closure) is entered ONCE with no year at
 *     all -- see `closureRecurrence.ts`'s header for the full wire grammar and
 *     why `once` (the pre-existing shape) decodes completely unchanged.
 *   - `specialHours: string[]` -- `"YYYY-MM-DD|hours"` entries, read by
 *     `specialHourRows`/`parseDatedEntry` exactly as before. Distinct from a
 *     full closure: a special-hours day is still open, just on modified hours
 *     (a short day, late open). The operator ruling this recurrence support
 *     answers was specifically about CLOSURES; special hours stays dated-only
 *     on purpose (a "short day" tied to a recurring holiday would still need
 *     recurrence, but nothing has asked for that yet, and inventing it here
 *     would be answering a question nobody raised).
 *
 * Add-row validation (#1593) is the server's (`saveBusinessSettings`): a
 * special-hours entry needs a real date, today or later in the business zone,
 * and hours that read as `HH:MM-HH:MM` closing after opening
 * (`specialAddEnabled`). A company holiday's gate branches on recurrence (see
 * `holidayAddEnabled` below); a `once` entry needs the same real, upcoming
 * date and a non-blank name with no `|`. Each refusal shows under the add row
 * with the field it names marked invalid. Entries already in the lists are not
 * re-checked: the server passes a stored entry through unchanged too.
 * Both lists are append/remove-by-index locally, same as the wasm panel's
 * local `companyHolidays`/`specialHours` state, and only reach Firestore on
 * this panel's own Save. The company holiday list is SHOWN next closure first
 * (`companyHolidayRows`, #1979) while the stored array keeps its order; each
 * row's Remove uses its stored index.
 *
 * One combined Save/Cancel bar for the whole panel, matching the wasm
 * `TimeOffPanel`'s single "Save Time Off Settings" button, which bundles the
 * SAME three fields (there it also re-sends the business-profile fields and
 * `businessHours`, because its local state holds those too; here each of
 * those already has its OWN section with its OWN save, so this Save sends only
 * the three Time Off fields -- safe under `saveBusinessSettings`'s
 * `merge: true`, which never touches a sibling section's fields).
 *
 * ── C1: WHAT HAPPENS TO A VISIT ALREADY SCHEDULED ON A DAY THIS MARKS CLOSED ──
 *
 * Nothing, automatically. Adding (or already having) a `companyHolidays`
 * entry NEVER cancels, reschedules, or otherwise touches an existing
 * `kin_care_sessions` doc that lands on that date -- see the C1 PR body for
 * the full reasoning; in short, a closure is a NEW-BOOKING gate
 * (`guardCompanyHolidayConflict`, `mytribe/functions`), not a retroactive
 * cancellation policy, and silently cancelling a scheduled visit is exactly
 * the kind of surprise this codebase's own rules say never to do quietly.
 * What this panel DOES do is surface the collision: `closureImpactHits`
 * cross-references the staged `companyHolidays` list (including an unsaved
 * edit, so the operator sees the effect before committing to it) against
 * `AVAILABILITY_SESSIONS_QUERY` -- the same `kin_care_sessions` read the
 * booking picker already uses -- for the next two years, and the banner
 * below the Company holidays list names every date that already has visits
 * on it so the operator can act deliberately (cancel, reschedule, or leave
 * it) rather than the closure and the booking silently coexisting.
 */

const RECURRENCE_OPTIONS: ReadonlyArray<readonly [ClosureRecurrenceKind, string]> = [
  ['once', 'One time (pick a date)'],
  ['yearly-fixed', 'Every year, same date'],
  ['yearly-nth-weekday', 'Every year, same week and day (e.g. 4th Thursday)'],
  ['yearly-last-weekday', 'Every year, last weekday of the month (e.g. last Monday)'],
];

const MONTH_OPTIONS: ReadonlyArray<readonly [number, string]> = [
  [1, 'January'],
  [2, 'February'],
  [3, 'March'],
  [4, 'April'],
  [5, 'May'],
  [6, 'June'],
  [7, 'July'],
  [8, 'August'],
  [9, 'September'],
  [10, 'October'],
  [11, 'November'],
  [12, 'December'],
];

const WEEKDAY_OPTIONS: ReadonlyArray<readonly [number, string]> = [
  [1, 'Monday'],
  [2, 'Tuesday'],
  [3, 'Wednesday'],
  [4, 'Thursday'],
  [5, 'Friday'],
  [6, 'Saturday'],
  [7, 'Sunday'],
];

const NTH_OPTIONS: ReadonlyArray<readonly [number, string]> = [
  [1, '1st'],
  [2, '2nd'],
  [3, '3rd'],
  [4, '4th'],
];

const DAY_OPTIONS: readonly number[] = Array.from({ length: 31 }, (_, i) => i + 1);

interface TimeOffEditorProps {
  // `timeZone` optional: it is only read to know what "today" is for the
  // business, and a blank or absent zone reads as the server's default.
  data: Pick<BusinessSettings, 'observedUsHolidays' | 'companyHolidays' | 'specialHours'> &
    Partial<Pick<BusinessSettings, 'timeZone'>>;
  onSave: (patch: Partial<BusinessSettings>) => Promise<void>;
}

/**
 * #1593: what is wrong with each field of the closure add row, by field, or
 * an empty object when Add may run. The date and the special hours are the
 * server's checks and sentences; the month/day/weekday pickers only say which
 * one still needs a pick.
 */
interface HolidayAddFields {
  recurrence: ClosureRecurrenceKind;
  date: string;
  name: string;
  month: number;
  day: number;
  weekday: number;
  nth: number;
}
type HolidayAddErrors = Partial<Record<'date' | 'name' | 'month' | 'day' | 'weekday' | 'nth', string>>;

function holidayAddErrors(f: HolidayAddFields, todayIso: string): HolidayAddErrors {
  const out: HolidayAddErrors = {};
  const name = closureNameError(f.name);
  if (name !== null) out.name = name;
  if (f.recurrence === 'once') {
    const date = upcomingDateError(f.date, todayIso);
    if (date !== null) out.date = date;
    return out;
  }
  if (f.month < 1 || f.month > 12) out.month = 'Pick a month.';
  if (f.recurrence === 'yearly-fixed') {
    if (f.day < 1 || f.day > 31) out.day = 'Pick a day.';
    return out;
  }
  if (f.weekday < 1 || f.weekday > 7) out.weekday = 'Pick a weekday.';
  if (f.recurrence === 'yearly-nth-weekday' && (f.nth < 1 || f.nth > 4)) out.nth = 'Pick which week.';
  return out;
}

/** The add row as it opens: nothing typed or picked yet, so nothing to refuse. */
function holidayAddPristine(f: HolidayAddFields): boolean {
  return (
    f.recurrence === 'once' &&
    f.date === '' &&
    f.name === '' &&
    f.month === 0 &&
    f.day === 0 &&
    f.weekday === 0 &&
    f.nth === 0
  );
}

/** "3 visits" / "1 visit", summed across every closure-impact hit. */
function closureImpactTotalVisits(hits: readonly ClosureImpactHit[]): string {
  const total = hits.reduce((sum, hit) => sum + hit.sessionCount, 0);
  return `${total} visit${total === 1 ? '' : 's'}`;
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((id) => s.has(id));
}

export function TimeOffEditor({ data, onSave }: TimeOffEditorProps) {
  const [observed, setObserved] = useState<Set<string>>(() => new Set(data.observedUsHolidays));
  const [companyHolidays, setCompanyHolidays] = useState<string[]>(() => [...data.companyHolidays]);
  const [specialHours, setSpecialHours] = useState<string[]>(() => [...data.specialHours]);

  // The company-holiday add-row. `newHolidayRecurrence` gates which of the
  // fields below are shown/required: `once` uses `newHolidayDate` (a full
  // YYYY-MM-DD, unchanged); every `yearly-*` kind uses `newHolidayMonth` plus
  // whichever of day/weekday/nth its shape needs, and NEVER a year -- that is
  // the entire point of the 2026-07-31 ruling this UI answers. `0` means
  // "not yet picked" for every numeric field, matching the placeholder "Pick a
  // ..." option's value.
  const [newHolidayRecurrence, setNewHolidayRecurrence] = useState<ClosureRecurrenceKind>('once');
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');
  const [newHolidayMonth, setNewHolidayMonth] = useState(0);
  const [newHolidayDay, setNewHolidayDay] = useState(0);
  const [newHolidayWeekday, setNewHolidayWeekday] = useState(0);
  const [newHolidayNth, setNewHolidayNth] = useState(0);

  const [newSpecialDate, setNewSpecialDate] = useState('');
  const [newSpecialHours, setNewSpecialHours] = useState('');
  // #1593: today in the BUSINESS zone, the day the server holds a new date to.
  // Not `todayIso` below, which is this computer's day for the visit lookahead.
  const businessToday = todayInZone(data.timeZone?.trim() ? data.timeZone : DEFAULT_BUSINESS_TIME_ZONE);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  // C1: existing visits that already fall on a (staged, possibly unsaved)
  // closure date. See the header doc above for why this surfaces rather than
  // acts. Read failures degrade to "nothing to show" rather than a banner of
  // their own -- this is a secondary, advisory cross-check on top of the
  // primary editor, not a hard dependency of saving a closure.
  const sessions = useCollection<AvailabilitySession>(AVAILABILITY_SESSIONS_QUERY);
  const sessionsByDay = useMemo(
    () => (sessions.status === 'ready' ? sessionsByLocalDay(sessions.data) : new Map<string, AvailabilitySession[]>()),
    [sessions],
  );
  const todayIso = useMemo(() => localDateIso(new Date()), []);
  // Two years out: long enough to catch a yearly-recurring closure's next
  // occurrence and any already-booked visit far in advance, short enough that
  // `closureOccurrencesInRange`'s per-year expansion stays cheap for a client
  // render.
  const lookaheadToIso = useMemo(() => addCalendarDays(todayIso, 730), [todayIso]);
  const closureImpact = useMemo(
    () => closureImpactHits(companyHolidays.map(parseClosureEntry), sessionsByDay, todayIso, lookaheadToIso),
    [companyHolidays, sessionsByDay, todayIso, lookaheadToIso],
  );

  // Catalog order, not insertion order, so the saved list is stable across
  // reloads (a `Set` has no guaranteed iteration order tied to the catalog).
  // Plus any stored id NOT in the fixed catalog, carried forward verbatim: a
  // legacy or hand-edited observed-holiday id must never be silently dropped on
  // save (this also keeps the panel from mounting spuriously dirty).
  const observedList = [
    ...US_HOLIDAYS.filter(([id]) => observed.has(id)).map(([id]) => id),
    ...data.observedUsHolidays.filter((id) => !US_HOLIDAYS.some(([h]) => h === id)),
  ];

  const dirty =
    !sameIdSet(observedList, data.observedUsHolidays) ||
    JSON.stringify(companyHolidays) !== JSON.stringify(data.companyHolidays) ||
    JSON.stringify(specialHours) !== JSON.stringify(data.specialHours);
  useReportUnsaved(dirty);

  /**
   * The Add-company-holiday gate, branched on the selected recurrence. `once`
   * needs a real date, today or later in the business zone (#1593: the shape
   * alone used to pass 2026-13-45), plus a clean name. Every `yearly-*` kind
   * needs its date-defining fields ACTUALLY picked (not left at the `0` "Pick
   * a ..." placeholder) instead of a date string, because there is no date to
   * type: that is what "no year input" means.
   *
   * #1593: Add is never off without a reason on screen. Each field that stops
   * it says why beside itself as soon as anything in the row is touched; only
   * the untouched row, with nothing to refuse, keeps Add off quietly.
   */
  const holidayFields: HolidayAddFields = {
    recurrence: newHolidayRecurrence,
    date: newHolidayDate,
    name: newHolidayName,
    month: newHolidayMonth,
    day: newHolidayDay,
    weekday: newHolidayWeekday,
    nth: newHolidayNth,
  };
  const holidayErrors = holidayAddErrors(holidayFields, businessToday);
  const holidayAddEnabled = Object.keys(holidayErrors).length === 0;
  const shownHolidayErrors: HolidayAddErrors = holidayAddPristine(holidayFields) ? {} : holidayErrors;

  // The special-hours add row, on the same terms: a real upcoming date, and
  // hours that read as HH:MM-HH:MM with the close after the open.
  const specialDateError = upcomingDateError(newSpecialDate, businessToday);
  const specialHoursError = hoursRangeError(newSpecialHours);
  const specialAddEnabled = specialDateError === null && specialHoursError === null;
  const specialTouched = newSpecialDate !== '' || newSpecialHours !== '';
  const shownSpecialDateError = specialTouched ? specialDateError : null;
  const shownSpecialHoursError = specialTouched ? specialHoursError : null;

  // Every preset's wire string, computed once per render so the "already
  // added" check below and the click handler encode the identical value --
  // never two independent calls to `formatClosureEntry` that could drift.
  const presetEntries = US_HOLIDAY_PRESETS.map((preset) => ({
    preset,
    wire: formatClosureEntry(closureEntryFromPreset(preset)),
  }));

  function markDirtyEdit() {
    setJustSaved(false);
  }

  function toggleHoliday(id: string, on: boolean) {
    setObserved((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    markDirtyEdit();
  }

  function resetHolidayAddRow() {
    setNewHolidayRecurrence('once');
    setNewHolidayDate('');
    setNewHolidayName('');
    setNewHolidayMonth(0);
    setNewHolidayDay(0);
    setNewHolidayWeekday(0);
    setNewHolidayNth(0);
  }

  function addCompanyHoliday() {
    if (!holidayAddEnabled) return;
    const wire = formatClosureEntry({
      recurrence: newHolidayRecurrence,
      name: newHolidayName,
      date: newHolidayDate.trim(),
      month: newHolidayMonth,
      day: newHolidayDay,
      weekday: newHolidayWeekday,
      nth: newHolidayNth,
    });
    setCompanyHolidays((prev) => [...prev, wire]);
    resetHolidayAddRow();
    markDirtyEdit();
  }

  /** One-click preset add: no intermediate form fill, matches the "one-click list" the ruling asked for. */
  function addPresetHoliday(wire: string) {
    setCompanyHolidays((prev) => [...prev, wire]);
    markDirtyEdit();
  }

  function removeCompanyHoliday(index: number) {
    setCompanyHolidays((prev) => prev.filter((_, i) => i !== index));
    markDirtyEdit();
  }

  function addSpecialHours() {
    if (!specialAddEnabled) return;
    setSpecialHours((prev) => [...prev, `${newSpecialDate.trim()}|${newSpecialHours.trim()}`]);
    setNewSpecialDate('');
    setNewSpecialHours('');
    markDirtyEdit();
  }

  function removeSpecialHours(index: number) {
    setSpecialHours((prev) => prev.filter((_, i) => i !== index));
    markDirtyEdit();
  }

  async function handleSave() {
    if (!dirty || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({ observedUsHolidays: observedList, companyHolidays, specialHours });
      setJustSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  }

  function handleCancel() {
    setObserved(new Set(data.observedUsHolidays));
    setCompanyHolidays([...data.companyHolidays]);
    setSpecialHours([...data.specialHours]);
    resetHolidayAddRow();
    setNewSpecialDate('');
    setNewSpecialHours('');
    setError(null);
    setJustSaved(false);
  }

  return (
    <DenPanel title="Time off" subtitle="Holidays the Den observes and your own closures.">
      {error ? (
        <Banner tone="error" title="Save failed" className="settingsEdit__sectionBanner">
          {error}
        </Banner>
      ) : null}

      <div className="settingsEdit__subsection timeOff__subsection--first">
        <span className="timeOff__groupLabel">US holidays observed</span>
        <ul className="timeOff__holidayList">
          {US_HOLIDAYS.map(([id, name]) => (
            <li key={id} className="timeOff__holidayRow">
              <span className="timeOff__holidayName">{name}</span>
              <Toggle
                label={`Toggle ${name} observed`}
                checked={observed.has(id)}
                disabled={busy}
                onChange={(next) => toggleHoliday(id, next)}
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="settingsEdit__subsection">
        <span className="timeOff__groupLabel">Company holidays</span>
        {companyHolidays.length === 0 ? (
          <p className="settingsEdit__hint">No company holidays added yet.</p>
        ) : (
          <ul className="timeOff__datedList">
            {companyHolidayRows(companyHolidays, businessToday).map(({ entry, index, closure }) => (
              <li key={`${entry}-${index}`} className="timeOff__datedRow">
                <span className="timeOff__datedText">
                  <span className="timeOff__datedName">{closure.name || 'Holiday'}</span>
                  <span className="timeOff__datedDate">{describeClosureRecurrence(closure)}</span>
                </span>
                <GhostButton label="Remove" onClick={() => removeCompanyHoliday(index)} disabled={busy} />
              </li>
            ))}
          </ul>
        )}

        {closureImpact.length > 0 ? (
          <Banner tone="warning" title="Visits already scheduled on a closure date" className="settingsEdit__sectionBanner">
            <p>
              {closureImpactTotalVisits(closureImpact)} on {closureImpact.length === 1 ? 'a date' : `${closureImpact.length} dates`}{' '}
              marked closed below. Closing a date never cancels or moves a visit on its own -- cancel or reschedule
              these from Bookings or Schedule if you don&rsquo;t want them to happen.
            </p>
            <ul className="timeOff__impactList">
              {closureImpact.map((hit) => (
                <li key={hit.date}>
                  {dayKeyLabel(hit.date)}: {hit.sessionCount} visit{hit.sessionCount === 1 ? '' : 's'} ({hit.holidayName})
                </li>
              ))}
            </ul>
          </Banner>
        ) : null}

        <div className="timeOff__presetRow">
          <span className="settingsEdit__hint">Add a US holiday with one click. It already repeats every year.</span>
          <div className="timeOff__presetButtons">
            {presetEntries.map(({ preset, wire }) => (
              <GhostButton
                key={preset.id}
                label={preset.name}
                onClick={() => addPresetHoliday(wire)}
                disabled={busy || companyHolidays.includes(wire)}
              />
            ))}
          </div>
        </div>

        <div className="timeOff__addRow">
          <label className="settingsEdit__field">
            <span className="settingsEdit__fieldLabel">Recurrence</span>
            <select
              className="settingsEdit__input"
              value={newHolidayRecurrence}
              disabled={busy}
              onChange={(e) => {
                setNewHolidayRecurrence(e.target.value as ClosureRecurrenceKind);
                markDirtyEdit();
              }}
            >
              {RECURRENCE_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          {newHolidayRecurrence === 'once' ? (
            <label className="settingsEdit__field">
              <span className="settingsEdit__fieldLabel">Date (YYYY-MM-DD)</span>
              <input
                type="text"
                className="settingsEdit__input"
                placeholder="2026-12-25"
                value={newHolidayDate}
                disabled={busy}
                onChange={(e) => {
                  setNewHolidayDate(e.target.value);
                  markDirtyEdit();
                }}
                {...fieldErrorAttrs('closureDate', shownHolidayErrors.date)}
              />
            </label>
          ) : (
            <>
              <label className="settingsEdit__field">
                <span className="settingsEdit__fieldLabel">Month</span>
                <select
                  className="settingsEdit__input"
                  value={newHolidayMonth}
                  disabled={busy}
                  onChange={(e) => {
                    setNewHolidayMonth(Number(e.target.value));
                    markDirtyEdit();
                  }}
                  {...fieldErrorAttrs('closureMonth', shownHolidayErrors.month)}
                >
                  <option value={0}>Pick a month</option>
                  {MONTH_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              {newHolidayRecurrence === 'yearly-fixed' ? (
                <label className="settingsEdit__field">
                  <span className="settingsEdit__fieldLabel">Day</span>
                  <select
                    className="settingsEdit__input"
                    value={newHolidayDay}
                    disabled={busy}
                    onChange={(e) => {
                      setNewHolidayDay(Number(e.target.value));
                      markDirtyEdit();
                    }}
                    {...fieldErrorAttrs('closureDay', shownHolidayErrors.day)}
                  >
                    <option value={0}>Pick a day</option>
                    {DAY_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="settingsEdit__field">
                    <span className="settingsEdit__fieldLabel">Weekday</span>
                    <select
                      className="settingsEdit__input"
                      value={newHolidayWeekday}
                      disabled={busy}
                      onChange={(e) => {
                        setNewHolidayWeekday(Number(e.target.value));
                        markDirtyEdit();
                      }}
                      {...fieldErrorAttrs('closureWeekday', shownHolidayErrors.weekday)}
                    >
                      <option value={0}>Pick a weekday</option>
                      {WEEKDAY_OPTIONS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {newHolidayRecurrence === 'yearly-nth-weekday' ? (
                    <label className="settingsEdit__field">
                      <span className="settingsEdit__fieldLabel">Occurrence</span>
                      <select
                        className="settingsEdit__input"
                        value={newHolidayNth}
                        disabled={busy}
                        onChange={(e) => {
                          setNewHolidayNth(Number(e.target.value));
                          markDirtyEdit();
                        }}
                        {...fieldErrorAttrs('closureNth', shownHolidayErrors.nth)}
                      >
                        <option value={0}>Pick</option>
                        {NTH_OPTIONS.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </>
              )}
            </>
          )}

          <label className="settingsEdit__field">
            <span className="settingsEdit__fieldLabel">Name</span>
            <input
              type="text"
              className="settingsEdit__input"
              placeholder="Christmas closure"
              value={newHolidayName}
              disabled={busy}
              onChange={(e) => {
                setNewHolidayName(e.target.value);
                markDirtyEdit();
              }}
              {...fieldErrorAttrs('closureName', shownHolidayErrors.name)}
            />
          </label>
          <GhostButton label="Add" onClick={addCompanyHoliday} disabled={busy || !holidayAddEnabled} />
          {/* #1593: why Add is off, on its own line under the row. Each line
              is the error message of the field it names. */}
          <div className="timeOff__addErrors">
            <FieldError id="closureDate" message={shownHolidayErrors.date} />
            <FieldError id="closureMonth" message={shownHolidayErrors.month} />
            <FieldError id="closureDay" message={shownHolidayErrors.day} />
            <FieldError id="closureWeekday" message={shownHolidayErrors.weekday} />
            <FieldError id="closureNth" message={shownHolidayErrors.nth} />
            <FieldError id="closureName" message={shownHolidayErrors.name} />
          </div>
        </div>
      </div>

      <div className="settingsEdit__subsection">
        <span className="timeOff__groupLabel">Special hours</span>
        <p className="settingsEdit__hint timeOff__hint">
          Modified operating hours for a specific date (a short day, late open). Not a full closure.
        </p>
        {specialHours.length === 0 ? (
          <p className="settingsEdit__hint">No special hours added yet.</p>
        ) : (
          <ul className="timeOff__datedList">
            {specialHours.map((entry, i) => {
              const { date, label } = parseDatedEntry(entry);
              return (
                <li key={`${entry}-${i}`} className="timeOff__datedRow">
                  <span className="timeOff__datedText">
                    <span className="timeOff__datedName">{label || 'Special hours'}</span>
                    <span className="timeOff__datedDate">{date}</span>
                  </span>
                  <GhostButton label="Remove" onClick={() => removeSpecialHours(i)} disabled={busy} />
                </li>
              );
            })}
          </ul>
        )}
        <div className="timeOff__addRow">
          <label className="settingsEdit__field">
            <span className="settingsEdit__fieldLabel">Date (YYYY-MM-DD)</span>
            <input
              type="text"
              className="settingsEdit__input"
              placeholder="2026-12-24"
              value={newSpecialDate}
              disabled={busy}
              onChange={(e) => {
                setNewSpecialDate(e.target.value);
                markDirtyEdit();
              }}
              {...fieldErrorAttrs('specialDate', shownSpecialDateError)}
            />
          </label>
          <label className="settingsEdit__field">
            <span className="settingsEdit__fieldLabel">Hours (e.g. 08:00-12:00)</span>
            <input
              type="text"
              className="settingsEdit__input"
              placeholder="08:00-12:00"
              value={newSpecialHours}
              disabled={busy}
              onChange={(e) => {
                setNewSpecialHours(e.target.value);
                markDirtyEdit();
              }}
              {...fieldErrorAttrs('specialHours', shownSpecialHoursError)}
            />
          </label>
          <GhostButton label="Add" onClick={addSpecialHours} disabled={busy || !specialAddEnabled} />
          <div className="timeOff__addErrors">
            <FieldError id="specialDate" message={shownSpecialDateError} />
            <FieldError id="specialHours" message={shownSpecialHoursError} />
          </div>
        </div>
      </div>

      <div className="settingsEdit__saveRow">
        <GhostButton label="Cancel" onClick={handleCancel} disabled={!dirty || busy} />
        <PrimaryButton
          label={busy ? 'Saving…' : 'Save'}
          onClick={() => void handleSave()}
          disabled={!dirty || busy}
          busy={busy}
        />
        {justSaved && !dirty ? <span className="settingsEdit__savedNote">Saved</span> : null}
      </div>
    </DenPanel>
  );
}
