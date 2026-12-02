import { db } from '../lib/firestoreAdmin';
import { FALLBACK_BUSINESS_TIME_ZONE } from '../lib/businessHours';
import {
  CLOCK_ONLY_TIME_CONTEXT,
  blockWindowText,
  businessTimeZone,
  householdBlockFor,
  householdTimeContextFrom,
  type HouseholdTimeContext,
} from '../lib/bookingTimeBlocks';

/**
 * ONE rule for every message that names visit dates.
 *
 * Implements steps 1 and 3 of
 * `docs/superpowers/specs/2026-08-23-visit-date-rendering-design.md`: the shared
 * reader, the formatter, and the structured data shape that `kincare.booking.confirm`
 * now carries (#536), and step 6 for `assignment.assigned`: the Auntie hears
 * about an approved request ONCE, naming her own days, on the same no-summarising
 * rule. The spec listed step 6 as needing an operator answer first; the operator
 * gave it on 2026-08-29, ordering the assignment half landed.
 *
 * The remaining steps (adopting the shape on `kincare.requested` /
 * `kincare.request.declined`, the "what was removed" diff store, and the
 * envelope-grained reminder) are deliberately NOT here: each still needs an
 * operator answer the spec names. `assignment.changed` also stays per visit and
 * keeps `{{bookingDate}}`: reassigned, unassigned and cancelled are genuinely
 * one-visit news.
 *
 * WHY A STRUCTURED ARRAY AND NOT A RENDERED STRING. `{{bookingDates}}` (#534)
 * hands the template a pre-formatted blob: "4 visits, Sep 4 to Sep 7". The
 * Template Bank can move that phrase around; it cannot restyle it, and it cannot
 * make it true. Operator ruling 2026-08-23: NO SUMMARISING. A span is false the
 * moment one visit of the four is cancelled, and it reads as a four-day block
 * when the real set is four Thursdays across a month. Kinfolk and Aunties both
 * need to know exactly which days.
 *
 * Every sender renders with Handlebars over `{ ...data }` and runs
 * `stripUnresolvedTokens` AFTER compilation, so putting an ARRAY in `data` gives
 * the template author the loop and the layout:
 *
 *   {{#each visits}}  - {{this.weekday}}, {{this.date}} at {{this.time}}
 *   {{/each}}
 *
 * Code owns correct, live, structured data. The Template Bank owns how it reads.
 *
 * `{{bookingDate}}` / `{{bookingTime}}` are NOT superseded by any of this. They
 * are correct for a message about ONE visit, and `enrichTemplateData` still owns
 * them. It imports the two formatters below so there is exactly one spelling of
 * a booking date in the codebase, not two.
 */

/**
 * Display timezone fallback, shared with `enrichTemplateData`. The operator's
 * real value lives in `business_settings/business_settings.timeZone`. It was
 * `America/New_York` until #1109, which contradicted the 2026-08-11 ruling
 * that the business runs on `America/Chicago`.
 */
export const DEFAULT_TIME_ZONE = FALLBACK_BUSINESS_TIME_ZONE;

/** Where SMS and push send a HOUSEHOLD who cannot be given the whole list. */
export const PORTAL_URL = 'https://kinfolk.tribetails.com';

/**
 * The same landing place for an AUNTIE (#536, the assignment half).
 *
 * Her SMS and push cannot enumerate either, so they point somewhere the whole
 * list is readable. That place is NOT the kinfolk portal: she has no account
 * there and it is the household's view of the household's booking. AuntieOS is
 * where her schedule lives, and it is the origin `lib/cors.ts` and
 * `notifications/fallbackTemplate.ts` already name as the office's own.
 */
export const AUNTIE_SCHEDULE_URL = 'https://auntie.tribetails.com';

/**
 * One visit of an envelope, reduced to what the formatter needs.
 *
 * `assignedAuntieUid` is carried but never formatted: the Auntie's copy of an
 * approval names only HER days (#536), and `admin/assignAuntie` is per visit, so
 * a half-reassigned envelope really does owe two people two different lists.
 */
export interface EnvelopeVisit {
  visitId: string;
  startTimeMs: number;
  /** #1863: the block the visit was booked into, when it has one. Read by {@link householdVisitTime}. */
  timeBlockId?: string | null;
  /** #1863: the catalog KinCare, so a #1092 start-time KinCare keeps its clock. */
  serviceId?: string | null;
  /** Null when nobody is on the visit; absent when the caller did not read it. */
  assignedAuntieUid?: string | null;
}

/** One visit as a template author consumes it. No formatting left to do. */
export interface RenderedVisit {
  /** '2026-09-04'. Sorting key, and the portal deep-link's day. */
  dateIso: string;
  /** 'Thu' */
  weekday: string;
  /** 'Sep 4' */
  date: string;
  /** '9:00 AM' */
  time: string;
  /**
   * #1863: what the HOUSEHOLD's copy says instead of `time`, set only when the
   * emitter rendered for a household. The dispatcher swaps it in on the
   * kinfolk stream and drops it from every other copy ({@link visitTimesForStream}).
   */
  householdTime?: string;
  visitId: string;
}

/** The exact `data` block a date-bearing dispatch carries (spec: "Data shape"). */
export interface VisitDateData {
  visits: RenderedVisit[];
  visitCount: number;
  /** SMS and push name this one instead of enumerating. Null on an empty set. */
  nextVisit: { weekday: string; date: string; time: string; householdTime?: string } | null;
  /**
   * Dates the recipient was told about and that are no longer happening.
   *
   * ALWAYS EMPTY TODAY, and that is the spec's own answer, not an oversight:
   * naming what was dropped needs the `lastNotifiedVisitIds` diff store, which
   * is step 4 and blocked on an open operator question (does `removed`
   * accumulate across messages, or reset once reported?). Carried in the shape
   * now so a template written today does not have to be rewritten when it lands.
   */
  removed: Array<{ weekday: string; date: string; dateIso: string }>;
  removedCount: number;
  portalUrl: string;
}

/** Timestamp | ISO string | epoch millis -> millis, or null when unreadable. */
export function startMillisOf(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : null;
  }
  const ts = v as { toMillis?: () => number; toDate?: () => Date };
  if (typeof ts.toMillis === 'function') {
    try {
      const ms = ts.toMillis();
      return Number.isFinite(ms) ? ms : null;
    } catch {
      return null;
    }
  }
  if (typeof ts.toDate === 'function') {
    try {
      const ms = ts.toDate().getTime();
      return Number.isFinite(ms) ? ms : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** 'Thu' */
export function formatWeekday(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(new Date(ms));
}

/** 'Sep 4' */
export function formatDayAndMonth(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: tz }).format(
    new Date(ms),
  );
}

/** '2026-09-04'. en-CA is ISO-ordered, which is why it is the locale here. */
export function formatDateIso(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: tz,
  }).format(new Date(ms));
}

/**
 * 'Thu, Sep 4'. The single-visit `{{bookingDate}}` spelling every booking
 * template has always used. Exported so `enrichTemplateData` and the emitters
 * below share ONE definition rather than drifting apart.
 */
export function formatBookingDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: tz,
  }).format(new Date(ms));
}

/** '2:30 PM'. The `{{bookingTime}}` spelling; same single-definition reason. */
export function formatBookingTime(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: tz,
  }).format(new Date(ms));
}

/**
 * #2777: 'Nov 19, 2026'. The date on the office's own notification card, the
 * way auntieOS writes every date (#1828 ruling 2026-11-12): month as a word,
 * the year, no weekday, on the business clock. Never a template spelling.
 */
export function formatOfficeDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: tz,
  }).format(new Date(ms));
}

/**
 * #2777: '14:00'. The time on the office's own notification card, on the
 * 24-hour business clock. `hourCycle: 'h23'` so midnight reads '00:00'.
 */
export function formatOfficeTime(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(new Date(ms));
}

/**
 * #1098: what a message says in place of a clock time for a visit whose start
 * the operator has not set yet (an Overnight is requested as a night, and the
 * time is chosen on approval).
 */
export const START_TIME_TO_BE_SET = 'start time to be set';

/**
 * A business-local calendar date (`YYYY-MM-DD`) as an epoch instant that every
 * formatter in this file renders as THAT date when asked for `timeZone: 'UTC'`:
 * noon UTC. Midnight would be the trap here, since `Date.parse('2026-10-09')`
 * is UTC midnight and reads as Oct 8 in any American zone. Null when the string
 * is not a real date (`2026-02-31` round-trips to March, so it is refused).
 */
export function requestedDateNoonUtcMs(dateIso: unknown): number | null {
  if (typeof dateIso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return new Date(ms).toISOString().slice(0, 10) === dateIso ? ms : null;
}

/**
 * 'Fri, Oct 9' for a requested night, in the `formatBookingDate` spelling. The
 * date is already the business's own, so it is formatted in UTC from noon UTC
 * and never shifted by a zone. Null for anything that is not a real date, so a
 * caller can never print "Invalid Date".
 */
export function formatRequestedDate(dateIso: unknown): string | null {
  const ms = requestedDateNoonUtcMs(dateIso);
  return ms == null ? null : formatBookingDate(ms, 'UTC');
}

/**
 * #1863: the TIME a household is told for a visit. In Time Blocks mode it is a
 * window, "Midday (11 AM to 3 PM)", decided by `householdBlockFor` (the nearest
 * block for a clock time the office set); in Exact times mode it is the clock,
 * "2:30 PM". The office's and an Auntie's own copies never come through here:
 * they keep the clock.
 */
export function householdVisitTime(
  visit: { startTimeMs: number; timeBlockId?: unknown; serviceId?: unknown },
  household: HouseholdTimeContext,
  tz: string,
): string {
  const block = householdBlockFor(visit, household.policy, household.timeZone);
  return block === null ? formatBookingTime(visit.startTimeMs, tz) : blockWindowText(block);
}
/**
 * One visit, fully formatted. `household` is passed by an emitter whose message
 * reaches the household (#1863): `time` stays the clock, which is what the
 * office's and an Auntie's copies read, and `householdTime` carries what the
 * household's copy says instead.
 */
export function renderVisit(visit: EnvelopeVisit, tz: string, household?: HouseholdTimeContext): RenderedVisit {
  return {
    dateIso: formatDateIso(visit.startTimeMs, tz),
    weekday: formatWeekday(visit.startTimeMs, tz),
    date: formatDayAndMonth(visit.startTimeMs, tz),
    time: formatBookingTime(visit.startTimeMs, tz),
    ...(household ? { householdTime: householdVisitTime(visit, household, tz) } : {}),
    visitId: visit.visitId,
  };
}
/** #1863: the emitter-supplied stand-in for `{{bookingTime}}` on the household's copy. */
export const HOUSEHOLD_BOOKING_TIME = 'householdBookingTime';
/**
 * #1863: ONE dispatch, TWO readings of its times. An emitter that reaches the
 * household sends the clock (`bookingTime`, `visits[].time`, `nextVisit.time`)
 * and, beside each, what the household is told (`householdBookingTime`,
 * `householdTime`). The dispatcher calls this per copy, where the stream is
 * known: the household's copy reads its own times, every other copy reads the
 * clock, and no copy keeps the stand-ins. Returns a new object; data without
 * stand-ins comes back with the same values.
 */
export function visitTimesForStream(data: Record<string, unknown>, stream: string): Record<string, unknown> {
  const household = stream === 'kinfolk';
  const out: Record<string, unknown> = { ...data };
  const standIn = out[HOUSEHOLD_BOOKING_TIME];
  delete out[HOUSEHOLD_BOOKING_TIME];
  if (household && typeof standIn === 'string' && standIn.trim() !== '') out['bookingTime'] = standIn;
  const swap = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
    const row = { ...(v as Record<string, unknown>) };
    const own = row['householdTime'];
    delete row['householdTime'];
    if (household && typeof own === 'string' && own.trim() !== '') row['time'] = own;
    return row;
  };
  if (Array.isArray(out['visits'])) out['visits'] = (out['visits'] as unknown[]).map(swap);
  if (out['nextVisit'] !== undefined) out['nextVisit'] = swap(out['nextVisit']);
  return out;
}

/**
 * The whole `data` block for a date-bearing dispatch.
 *
 * Sorts oldest-first here rather than trusting the caller, because `nextVisit`
 * is defined as the earliest one and an unsorted list would name the wrong day
 * on the two channels that only get to name one.
 */
export function buildVisitDateData(
  visits: EnvelopeVisit[],
  tz: string,
  /**
   * Where THIS recipient reads the whole list, when the channel cannot carry it.
   *
   * Defaults to the household's portal because every caller before #536's
   * assignment half was writing to a household. The Auntie's copy passes
   * `AUNTIE_SCHEDULE_URL` instead: same token, same shape, a link she can
   * actually open. The token keeps the spec's name (`portalUrl`) so one template
   * idiom covers both audiences.
   */
  linkUrl: string = PORTAL_URL,
  /** #1863: set on the household's copy; see {@link renderVisit}. */
  household?: HouseholdTimeContext,
): VisitDateData {
  const sorted = [...visits].sort((a, b) => a.startTimeMs - b.startTimeMs);
  const rendered = sorted.map((v) => renderVisit(v, tz, household));
  const first = rendered[0];
  return {
    visits: rendered,
    visitCount: rendered.length,
    nextVisit: first
      ? {
          weekday: first.weekday,
          date: first.date,
          time: first.time,
          ...(first.householdTime !== undefined ? { householdTime: first.householdTime } : {}),
        }
      : null,
    removed: [],
    removedCount: 0,
    portalUrl: linkUrl,
  };
}

/**
 * The operator's display timezone. Never throws: an unreadable settings document
 * falls back to the zone the schedulers already run in.
 */
export async function loadBusinessTimeZone(): Promise<string> {
  try {
    const snap = await db().collection('business_settings').doc('business_settings').get();
    return businessTimeZone(snap.data());
  } catch {
    // keep the default
  }
  return DEFAULT_TIME_ZONE;
}
/**
 * #1863: the business's mode and blocks for a household's message. Never
 * throws: an unreadable settings document tells the household the clock time,
 * which is never a window the business did not keep.
 */
export async function loadHouseholdTimeContext(): Promise<HouseholdTimeContext> {
  try {
    const snap = await db().collection('business_settings').doc('business_settings').get();
    return householdTimeContextFrom(snap.data() ?? {});
  } catch {
    return CLOCK_ONLY_TIME_CONTEXT;
  }
}
/** Statuses that are not part of "the visits this booking covers". */
const NOT_HAPPENING = new Set(['cancelled', 'unavailable']);

/**
 * Is this visit status one of {@link NOT_HAPPENING}? Exported so the approve
 * core can leave a cancelled night awaiting its start time alone (#1098) by
 * the same rule its confirmation message uses to leave that night out.
 */
export function isNotHappeningStatus(status: unknown): boolean {
  return typeof status === 'string' && NOT_HAPPENING.has(status);
}

/**
 * Every live visit of one envelope, oldest first, read at CALL time.
 *
 * "At call time" is the point. A `startTimeMsList` captured when the booking was
 * made is stale the moment a visit is cancelled, and the message would then
 * report visits that are not happening. So this re-reads, and it drops
 * `cancelled` / `unavailable` children.
 *
 * DELIBERATE DIFFERENCE FROM `onBookingEnvelopeCreate` (#532), which reads ALL
 * children including confirmed ones and filters nothing: at the CREATE moment
 * `maybeAutoConfirm` may already have flipped every child, so filtering there
 * would hand an auto-confirmed envelope an empty list. Every LATER moment wants
 * cancelled visits excluded. The two rules look contradictory and are not; this
 * is written down because the spec asked for it to be.
 *
 * Never throws: a failed read returns an empty list and the caller decides
 * whether a message with no dates still beats no message at all.
 */
export async function loadEnvelopeVisits(
  kinfolkId: string,
  batchId: string,
): Promise<EnvelopeVisit[]> {
  const snap = await db()
    .doc(`families/${kinfolkId}/bookings/${batchId}`)
    .collection('kinCares')
    .get();
  const out: EnvelopeVisit[] = [];
  for (const doc of snap.docs) {
    const data = doc.data() as Record<string, unknown>;
    const status = typeof data['status'] === 'string' ? data['status'] : '';
    if (NOT_HAPPENING.has(status)) continue;
    const ms = startMillisOf(data['startTime']);
    if (ms == null) continue;
    const auntie = data['assignedAuntieUid'];
    out.push({
      visitId: doc.id,
      startTimeMs: ms,
      timeBlockId: typeof data['timeBlockId'] === 'string' ? data['timeBlockId'] : null,
      serviceId: typeof data['serviceId'] === 'string' ? data['serviceId'] : null,
      assignedAuntieUid: typeof auntie === 'string' && auntie ? auntie : null,
    });
  }
  return out.sort((a, b) => a.startTimeMs - b.startTimeMs);
}
