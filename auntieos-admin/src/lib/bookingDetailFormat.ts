import type { RescheduleBookingArgs } from '../contracts/bookingContracts.generated';
import { businessInstantMs, businessWallClock, businessWallClockToMs } from './businessZoneTime';
import { DEFAULT_BUSINESS_TIME_ZONE } from './businessOperations';
import { formatHHmm, formatYmd } from './time';

/**
 * Pure display + arithmetic helpers for the Schedule booking detail sheet
 * (`components/BookingDetailModal.tsx`), kept out of the component so the
 * cutoff rule and the reschedule maths have direct vitest coverage (the
 * `sessionFormat.ts` / `invoiceFormat.ts` convention).
 *
 * ── AO-18 applies to every function here ──────────────────────────────────
 * `kin_care_sessions.startTime`/`endTime` are free-text ISO instant strings,
 * and the real writer (`approveBookingSeriesCore.ts#toIso`) stamps them
 * UTC-suffixed ("...Z"). The archive's `BookingDetailModal.kt` prefilled its
 * reschedule fields by SLICING those characters (`iso.substring(0, 10)`,
 * `iso.substring(11, 16)`), which shows an operator in Chicago the UTC hour:
 * a 20:00 local visit prefills as "01:00" on the following day. Every helper
 * below parses to a real instant first and reads it back on a wall clock.
 *
 * #1155: the clock the operator edits is the BUSINESS's (`business_settings.
 * timeZone`), not the device's. The server reads a visit's hour in that zone, so
 * an operator on a laptop in another zone who typed 9:00 and read back 9:00
 * would otherwise be moving the visit to 9:00 on a clock the business never
 * uses. The prefills and `buildRescheduleTimes` take the zone and use it both
 * ways, so what is shown, what is typed and what is written agree.
 */

/**
 * How long before a visit starts the note composers lock, in milliseconds.
 *
 * A MIRROR OF THE SERVER RULE, not the rule itself. Both note callables
 * enforce this window in `mytribe/functions/src/lib/bookingNoteCutoff.ts` and
 * reject with `failed-precondition` + `details.code === 'booking_note_cutoff'`.
 * The lock this constant drives exists so the operator sees a closed composer
 * instead of typing a note and being refused.
 *
 * ONE constant on this side too, deliberately. Two literals in two places is
 * how a client and a server drift into disagreeing about whether a note is
 * allowed, which reads to an operator as a button that does nothing. Change it
 * only alongside the server's, which `test/callableContract.test.ts` freezes.
 */
export const NOTE_CUTOFF_MS = 3 * 60 * 60 * 1000;

/** Visit length assumed when nothing on the doc says otherwise. Matches the
 *  archive's own reschedule fallback and android's `buildRescheduleTimes`. */
export const DEFAULT_VISIT_MINUTES = 30;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^\d{2}:\d{2}$/;

/**
 * A real `Date` for a free-text ISO field, or null. Never throws, never guesses.
 *
 * #1158: a zone-less value is the BUSINESS's wall clock, the same reading
 * `sessionsByBusinessDay` and the server use, never the device's. Without a
 * zone given, that is the server's own default (America/Chicago, #1109).
 */
function parseInstant(iso: string, businessZone: string = DEFAULT_BUSINESS_TIME_ZONE): Date | null {
  const ms = businessInstantMs(iso, businessZone);
  return ms === null ? null : new Date(ms);
}

/**
 * True once the visit is within [NOTE_CUTOFF_MS] of starting (or has already
 * started). A session with no parseable start is NOT locked: there is no
 * window to be inside of, and the server is the real gate on the
 * kinfolk-facing side either way, so guessing "locked" would block a note the
 * backend would have accepted.
 */
export function notesLocked(startIso: string, nowMs: number, businessZone: string): boolean {
  const start = parseInstant(startIso, businessZone);
  if (start === null) return false;
  return nowMs >= start.getTime() - NOTE_CUTOFF_MS;
}

/** The copy shown beside a locked composer. Says WHY, rather than leaving the
 *  operator with a grey control and no explanation. */
export function noteLockReason(): string {
  return 'Notes are locked: this visit starts in under 3 hours.';
}

/** Business-zone `YYYY-MM-DD` for an `<input type="date">` prefill, or '' when unknown. */
export function businessDateInput(iso: string, businessZone: string): string {
  const d = parseInstant(iso, businessZone);
  if (d === null) return '';
  return businessWallClock(d.getTime(), businessZone).dateIso;
}
/** Business-zone `HH:mm` for an `<input type="time">` prefill, or '' when unknown. */
export function businessTimeInput(iso: string, businessZone: string): string {
  const d = parseInstant(iso, businessZone);
  if (d === null) return '';
  return businessWallClock(d.getTime(), businessZone).hhmm;
}
/** The subset of a session doc the duration is derived from. */
export interface DurationSource {
  serviceDurationMinutes?: number | undefined;
  startTime?: string | undefined;
  endTime?: string | undefined;
}

/**
 * Minutes this visit is expected to run. `serviceDurationMinutes` is the field
 * `approveBookingSeriesCore.ts` stamps on every session it creates, so it is
 * preferred; the start/end span covers ad-hoc sessions
 * (`createKinCareSession.ts` does not stamp the duration), and the default
 * covers a doc with neither. An end at or before the start is garbage, not a
 * zero/negative visit, so it falls through to the default too.
 */
export function visitDurationMinutes(source: DurationSource): number {
  const stored = source.serviceDurationMinutes;
  if (typeof stored === 'number' && Number.isFinite(stored) && stored > 0) return Math.round(stored);

  const start = parseInstant(source.startTime ?? '');
  const end = parseInstant(source.endTime ?? '');
  if (start !== null && end !== null) {
    const minutes = Math.round((end.getTime() - start.getTime()) / 60_000);
    if (minutes > 0) return minutes;
  }
  return DEFAULT_VISIT_MINUTES;
}

/** "1 hr 30 min". `Not recorded` rather than a misleading "0 min". */
export function durationLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'Not recorded';
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} hr`;
  return `${hours} hr ${rest} min`;
}

/**
 * The `{startTime, endTime}` pair `rescheduleBooking` writes, aliased off the
 * generated `RescheduleBookingArgs` (contracts/bookingContracts.generated.ts)
 * rather than re-declared, so this stays the same shape the server actually
 * validates.
 */
export type RescheduleTimes = Pick<RescheduleBookingArgs, 'startTime' | 'endTime'>;

/**
 * Build the `{startTime, endTime}` pair `rescheduleBooking` writes, from a
 * date + time the operator typed on the BUSINESS's clock (#1155) and the
 * visit's own duration.
 *
 * Emits UTC-suffixed ISO, matching what `approveBookingSeriesCore.ts` already
 * writes to this collection, so a rescheduled session sorts and re-parses
 * identically to one that was never touched. (The archive emitted a
 * zone-LESS local string here, which then reads as UTC everywhere downstream:
 * the same AO-18 class of bug, on the write side.)
 *
 * Returns null on anything malformed, including a date that does not exist
 * (2026-02-30) or an out-of-range clock time, so the caller fails loud instead
 * of writing a garbage window to a real household's visit.
 */
export function buildRescheduleTimes(
  date: string,
  time: string,
  durationMinutes: number,
  businessZone: string,
): RescheduleTimes | null {
  if (!ISO_DATE.test(date) || !ISO_TIME.test(time)) return null;
  const startMs = businessWallClockToMs(date, time, businessZone);
  if (startMs === null) return null;
  const minutes =
    Number.isFinite(durationMinutes) && durationMinutes > 0
      ? Math.round(durationMinutes)
      : DEFAULT_VISIT_MINUTES;
  return {
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(startMs + minutes * 60_000).toISOString(),
  };
}
/**
 * "Thu, Jul 16, 2026 14:00" (#1828: the admin day and 24-hour clock from
 * lib/time.ts, with the weekday in front). `Not set` when the field is blank or unparseable:
 * never a fabricated date. In the BUSINESS zone when `businessZone` is given
 * (#1155, beside the reschedule fields that read the same clock), else the
 * viewer's own.
 */
export function bookingWhenLabel(iso: string, businessZone?: string): string {
  const parts = whenParts(iso, businessZone);
  if (parts === null) return 'Not set';
  return `${WEEKDAYS[parts.weekday]}, ${formatYmd(parts.year, parts.month1, parts.day)} ${formatHHmm(parts.hour24, parts.minute)}`;
}

/**
 * A request time the way auntieOS reads (#1828 ruling 2026-11-12, #2545): "Nov
 * 19, 2026 11:00", month as a word, 24-hour clock, no weekday in front. The
 * same form as the desktop console and Android request cards. Same zone rule
 * and `Not set` fallback as [bookingWhenLabel].
 */
export function requestWhenLabel(iso: string, businessZone?: string): string {
  const parts = whenParts(iso, businessZone);
  if (parts === null) return 'Not set';
  return `${formatYmd(parts.year, parts.month1, parts.day)} ${formatHHmm(parts.hour24, parts.minute)}`;
}

interface WhenParts {
  weekday: number;
  year: number;
  month1: number;
  day: number;
  hour24: number;
  minute: number;
}

function whenParts(iso: string, businessZone?: string): WhenParts | null {
  const d = parseInstant(iso, businessZone);
  if (d === null) return null;
  if (businessZone !== undefined) {
    const { dateIso, hhmm } = businessWallClock(d.getTime(), businessZone);
    const [y, mo, day] = dateIso.split('-').map(Number) as [number, number, number];
    const [h, m] = hhmm.split(':').map(Number) as [number, number];
    const weekday = new Date(Date.UTC(y, mo - 1, day)).getUTCDay();
    return { weekday, year: y, month1: mo, day, hour24: h, minute: m };
  }
  return {
    weekday: d.getDay(),
    year: d.getFullYear(),
    month1: d.getMonth() + 1,
    day: d.getDate(),
    hour24: d.getHours(),
    minute: d.getMinutes(),
  };
}
