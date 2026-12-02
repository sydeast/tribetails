/**
 * Pure display-formatting helpers shared by Home/Schedule/Kin screens.
 * Kept separate from the screens themselves so the mapping logic (not
 * just the markup) has direct vitest coverage.
 */
import { businessLabel } from './businessLabel';
import { BUSINESS_TIME_ZONE } from './messageDays';
import type { PortalHomeSection } from '../api/types';
import type { GetMyBookingsResult, GetMyBookingsResultLiveVisit } from '../contracts/bookingContracts.generated';
import { formatClockRange12, parseDateKey } from './bookingWizardLogic';

/**
 * An alias for readability, not a declaration: writing the six-state status
 * enum out here would be one more copy to keep in step with the server,
 * which is the drift ADR-0001 ends. Mirrors invoiceFormat.ts's InvoiceStatus.
 */
type BookingStatus = GetMyBookingsResultLiveVisit['status'];

/**
 * #1830 / #1832 / #1823: a visit's place in its life as the household reads
 * it. Every chip, the timeline, the status tile and the live card read the
 * stage through {@link visitStageOf}, never `status` alone.
 *
 * #2123 (operator ruling 2026-11-12): a visit is Completed at departure,
 * whether or not its KinTale has been sent. The server sends a departed visit
 * as `status: 'completed'` (`functions/src/lib/portalVisitProgress.ts`, which
 * this mirrors). An answer from before that change sent `status: 'active'`
 * with `visitProgress: 'ended'`, and that pair reads Completed here too, so no
 * screen can show a Departed stage.
 */
export type VisitStage = BookingStatus | 'declined';
/**
 * `requestDeclinedAtMs` is optional so an answer cached from before #2029,
 * which has no such field, still reads (as Cancelled, the way it did).
 */
type StagePair = Pick<GetMyBookingsResultLiveVisit, 'status' | 'visitProgress'> &
  Partial<Pick<GetMyBookingsResultLiveVisit, 'requestDeclinedAtMs'>>;

/**
 * #2029: a request the office declined is stored `cancelled`, the same status
 * as a visit someone cancelled. The server marks the decline
 * (`requestDeclinedAtMs`), and the household reads it as Declined so it can
 * tell the two apart.
 */
export function visitStageOf(b: StagePair): VisitStage {
  if (b.status === 'active' && b.visitProgress === 'ended') return 'completed';
  if (b.status === 'cancelled' && b.requestDeclinedAtMs != null) return 'declined';
  return b.status;
}

/** On the way or arrived: the Auntie has started and the visit is not finished. A departed visit is finished (#2123). */
export function isUnderWay(b: StagePair): boolean {
  const stage = visitStageOf(b);
  return stage === 'enRoute' || stage === 'active';
}

/** Completed or cancelled, read through the stage so a departed visit counts (#2123). */
export function isFinished(b: StagePair): boolean {
  const stage = visitStageOf(b);
  return stage === 'completed' || stage === 'cancelled' || stage === 'declined';
}

/**
 * The visit the live card is about, or null. The server's `liveVisit`, checked
 * again here: a cached or older answer that still names a departed visit must
 * not keep the card up after the Auntie has left.
 */
export function liveVisitOf(result: GetMyBookingsResult | undefined): GetMyBookingsResultLiveVisit | null {
  const live = result?.liveVisit ?? null;
  if (live === null) return null;
  const stage = visitStageOf(live);
  return stage === 'enRoute' || stage === 'active' ? live : null;
}

/** How often the schedule is re-read while a visit could change under the household's eyes. */
export const BOOKINGS_POLL_MS = 30_000;
/** A confirmed visit is watched from this long before its start. */
const POLL_LEAD_MS = 60 * 60_000;

/**
 * Whether to keep re-reading the schedule, and how often: {@link BOOKINGS_POLL_MS}
 * while a visit is under way, or while a confirmed visit is within the hour
 * before its start or past it (the Auntie's first tap is the one a poll gated
 * on "under way" alone would never see). `false` otherwise, so a household
 * with nothing due today costs no reads.
 *
 * There is no listener to use instead: the visit's progress lives on the
 * AuntieOS session, which the rules do not let a household read (#584).
 */
export function bookingsPollMs(result: GetMyBookingsResult | undefined, now: number = Date.now()): number | false {
  if (!result) return false;
  const due = [result.liveVisit, ...result.upcoming].some(
    (b) =>
      b !== null &&
      (isUnderWay(b) || (b.status === 'confirmed' && b.startTimeMs !== null && b.startTimeMs - POLL_LEAD_MS <= now)),
  );
  return due ? BOOKINGS_POLL_MS : false;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The `.cal` tile on a visit row: 3-letter month + zero-padded day. */
export function calTile(ms: number): { month: string; day: string } {
  const d = new Date(ms);
  return { month: MONTHS[d.getMonth()]!, day: String(d.getDate()).padStart(2, '0') };
}

/** "Mon, 8:00 AM" — used in the visit row subtitle. */
export function weekdayTime(ms: number): string {
  const d = new Date(ms);
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${WEEKDAYS[d.getDay()]}, ${hours}:${minutes} ${ampm}`;
}

/**
 * #2030, #2231: "Nov 1, 3:05 PM" on the business's clock (America/Chicago),
 * whatever zone the device is in, so a household away from home reads the time
 * a note was written by the business's clock: the office's notes and the
 * household's own (#1283). The device-clock version this replaced read a laptop
 * set to UTC five or six hours off. Mirrored on Android by
 * `noteWrittenAt(ms, BUSINESS_TIME_ZONE)`.
 */
export function businessNoteWrittenAt(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_TIME_ZONE,
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(ms));
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '';
  return `${MONTHS[Number(get('month')) - 1]} ${get('day')}, ${get('hour')}:${get('minute')} ${get('dayPeriod').toUpperCase()}`;
}
/** The named window a block-booked visit sits in (#1301); absent on by-the-clock visits and on older servers. */
type VisitBlock = Partial<Pick<GetMyBookingsResultLiveVisit, 'timeBlockLabel' | 'timeBlockStartTime' | 'timeBlockEndTime'>>;
/**
 * #1301: "Midday (11 AM to 3 PM)" for a visit booked into a window, or null for
 * a by-the-clock visit. A block visit's stored start is only the window's
 * anchor, so printing it ("Sun, 11:00 AM") claims a precision nobody booked.
 * When the window has since been removed there are no hours to print, and the
 * stored label alone is the honest answer.
 */
export function visitBlockText(b: VisitBlock): string | null {
  const label = b.timeBlockLabel ?? null;
  if (label === null) return null;
  const start = b.timeBlockStartTime ?? null;
  const end = b.timeBlockEndTime ?? null;
  return start !== null && end !== null ? `${label} (${formatClockRange12(start, end)})` : label;
}
/** "Mon, 8:00 AM" for a clock visit, "Mon, Midday (11 AM to 3 PM)" for a block visit. */
function weekdayWhen(ms: number, block: VisitBlock): string {
  const text = visitBlockText(block);
  if (text === null) return weekdayTime(ms);
  return `${WEEKDAYS[new Date(ms).getDay()]}, ${text}`;
}
/**
 * #1863: the time a household ASKED to move a visit to, the way it is shown
 * everywhere else: "Tue, Evening (4 PM to 7 PM)" in Time Blocks mode (the
 * server names the block), "Tue, 4:00 PM" in Exact times mode. '' with no ask.
 */
export function rescheduleAskWhen(
  b: Partial<
    Pick<
      GetMyBookingsResultLiveVisit,
      | 'rescheduleRequestedStartTimeMs'
      | 'rescheduleRequestedTimeBlockLabel'
      | 'rescheduleRequestedTimeBlockStartTime'
      | 'rescheduleRequestedTimeBlockEndTime'
    >
  >,
): string {
  const ms = b.rescheduleRequestedStartTimeMs ?? null;
  if (ms === null) return '';
  return weekdayWhen(ms, {
    timeBlockLabel: b.rescheduleRequestedTimeBlockLabel ?? null,
    timeBlockStartTime: b.rescheduleRequestedTimeBlockStartTime ?? null,
    timeBlockEndTime: b.rescheduleRequestedTimeBlockEndTime ?? null,
  });
}
/**
 * #1322. An Auntie's name with the role word in front, said once: "Maya" reads
 * "Auntie Maya", but a display name that already carries the word ("TEST
 * SANDBOX Auntie", "Auntie Maya") is left as it is, where every screen used to
 * print "Auntie TEST SANDBOX Auntie". The name itself is the operator's
 * setting and is never rewritten, only the prefix is skipped.
 *
 * Returns null for a missing or blank name, so each caller keeps its own
 * fallback ("Your Auntie", "your Auntie").
 */
export function auntieName(displayName: string | null | undefined): string | null {
  const name = (displayName ?? '').trim();
  if (name === '') return null;
  return /\bauntie\b/i.test(name) ? name : `Auntie ${name}`;
}
/** "Mon, 8:00 AM with Auntie Maya" / just the weekday-time if no auntie assigned yet. */
export function visitSubtitle(startTimeMs: number | null, auntieDisplayName: string | null, block: VisitBlock = {}): string {
  const auntie = auntieName(auntieDisplayName);
  if (startTimeMs === null) return auntie ? `With ${auntie}` : 'Time to be confirmed';
  const base = weekdayWhen(startTimeMs, block);
  return auntie ? `${base} with ${auntie}` : base;
}
/** The fields that say WHEN a booked visit happens. */
type VisitWhen = Pick<GetMyBookingsResultLiveVisit, 'startTimeMs' | 'startTimePending' | 'requestedDate'> & VisitBlock;
/** #1098: what a night-only visit says in place of a clock time until the Auntie sets one. */
export const AUNTIE_SETS_START_TIME = 'Start time set by your Auntie';
/**
 * #1098: whether this visit is a night still waiting for the Auntie to set its
 * start. An older server sends no such field, which reads as no.
 */
export function isStartTimePending(b: Pick<VisitWhen, 'startTimePending'>): boolean {
  return b.startTimePending === true;
}
/** The requested night as a LOCAL date, or null. Never `new Date('YYYY-MM-DD')`, which is UTC. */
function requestedNight(b: VisitWhen): Date | null {
  return isStartTimePending(b) && b.requestedDate ? parseDateKey(b.requestedDate) : null;
}
/** The `.cal` tile for a booked visit: its start, or its requested night (#1098), or `--` (#1859: no em dash). */
export function visitTile(b: VisitWhen): { month: string; day: string } {
  if (b.startTimeMs !== null && !isStartTimePending(b)) return calTile(b.startTimeMs);
  const night = requestedNight(b);
  if (night !== null) return calTile(night.getTime());
  return b.startTimeMs !== null ? calTile(b.startTimeMs) : { month: '--', day: '--' };
}
/**
 * When a booked visit happens, without the Auntie: "Mon, 8:00 AM", or for a
 * night still waiting on its start (#1098) "Fri night · Start time set by your
 * Auntie", or "Time to be confirmed".
 */
export function visitWhenLine(b: VisitWhen): string {
  if (isStartTimePending(b)) {
    const night = requestedNight(b);
    return night === null ? AUNTIE_SETS_START_TIME : `${WEEKDAYS[night.getDay()]} night · ${AUNTIE_SETS_START_TIME}`;
  }
  return b.startTimeMs !== null ? weekdayWhen(b.startTimeMs, b) : 'Time to be confirmed';
}
/** {@link visitSubtitle} for a whole booking, so a night waiting on its start (#1098) says so. */
export function bookingSubtitle(b: VisitWhen & Pick<GetMyBookingsResultLiveVisit, 'auntieDisplayName'>): string {
  if (isStartTimePending(b)) return visitWhenLine(b);
  return visitSubtitle(b.startTimeMs, b.auntieDisplayName, b);
}
/**
 * "Today" / "Yesterday" / "3 days ago" / falls back to a short date past a week
 * out, with the year when it is not the current one (#1775: migrated tales go
 * back past a year, and "Sep 3" would read as this September).
 */
export function relativeDay(ms: number, now: number = Date.now()): string {
  const startOfDay = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  const d = new Date(ms);
  const monthDay = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === new Date(now).getFullYear() ? monthDay : `${monthDay}, ${d.getFullYear()}`;
}

const SPECIES_EMOJI: Record<string, string> = {
  dog: '\u{1F436}',
  cat: '\u{1F431}',
  rabbit: '\u{1F430}',
  bird: '\u{1F426}',
  fish: '\u{1F41F}',
  reptile: '\u{1F98E}',
  small_mammal: '\u{1F439}',
  small_animal: '\u{1F439}',
  turtle: '\u{1F422}',
};

/** Best-effort emoji for a kin's species; falls back to a paw print. */
export function speciesEmoji(species: string | null): string {
  if (!species) return '\u{1F43E}';
  // "Small mammal" (the picker's spelling) and small_mammal are the same key.
  return SPECIES_EMOJI[species.trim().toLowerCase().replace(/[\s-]+/g, '_')] ?? '\u{1F43E}';
}

export interface ChipInfo {
  label: string;
  tone: 'warm' | 'go' | 'done';
}

/**
 * Chip label + color tone for a booking's status, per the mockup's
 * CONFIRMED/PENDING/COMPLETED chips. #1298: the LABEL is not chosen here. It
 * comes from {@link bookingStatusChip}, the same source the detail badge uses,
 * so one booking cannot read PENDING in a list and REQUESTED on its page. This
 * function only picks the coarser three-tone colour.
 */
export function bookingChip(stage: VisitStage): ChipInfo {
  const { label } = bookingStatusChip(stage);
  switch (stage) {
    case 'requested':
      return { label, tone: 'go' };
    case 'completed':
    case 'cancelled':
    case 'declined':
      return { label, tone: 'done' };
    default:
      return { label, tone: 'warm' };
  }
}
/**
 * A change the household has asked for that the office has not ruled on yet,
 * for the line under a visit on Home and Schedule (#1299). `requestBooking
 * Cancellation` and `requestBookingReschedule` now refuse a second ask while
 * one is open, so a visit carries one at most. A visit written before that
 * rule can carry both; the cancellation is the one named, because it is the
 * larger of the two and the one that ends the visit.
 */
export type PendingChange = 'cancellation' | 'reschedule';
type ChangeFields = Pick<GetMyBookingsResultLiveVisit, 'cancelRequestStatus' | 'rescheduleRequestStatus'>;
export function pendingChangeOf(b: ChangeFields): PendingChange | null {
  if (b.cancelRequestStatus === 'pending') return 'cancellation';
  if (b.rescheduleRequestStatus === 'pending') return 'reschedule';
  return null;
}
/** The sentence for {@link pendingChangeOf}, or null. One wording on every screen. */
export function pendingChangeLabel(b: ChangeFields): string | null {
  switch (pendingChangeOf(b)) {
    case 'cancellation':
      return 'Cancellation requested';
    case 'reschedule':
      return 'New time requested';
    case null:
      return null;
  }
}
/**
 * The glyph beside the Status tile on the detail page (#1298). It used to be a
 * green check for every status, which on REQUESTED read as confirmed. Only a
 * visit that is confirmed or beyond gets the check.
 */
export function bookingStatusIcon(stage: VisitStage): string {
  switch (stage) {
    case 'requested':
      return '\u{1F552}';
    case 'cancelled':
    case 'declined':
      return '\u2715';
    default:
      return '\u2705';
  }
}
/**
 * Finds one booking by its visit id: the drill-in lookup BookingDetail.tsx
 * uses, and where every visit notice lands.
 *
 * #1830: the three lists are not every visit. Upcoming and Past Visits are
 * what belongs on a list today (Past Visits is the latest ten), so a visit can
 * be on neither and still be the household's: one whose time passed with
 * nothing done about it, or an older completed one. The envelopes carry every
 * visit the household has, so the lookup falls back to them and a notice
 * opens its visit at any point in the visit's life.
 */
export function findBookingById(result: GetMyBookingsResult | undefined, id: string): GetMyBookingsResultLiveVisit | null {
  if (!result) return null;
  const listed = [result.liveVisit, ...result.upcoming, ...result.recent].filter(
    (b): b is GetMyBookingsResultLiveVisit => b !== null,
  );
  return (
    listed.find((b) => b.id === id) ??
    (result.envelopes ?? []).flatMap((e) => e.kinCares).find((b) => b.id === id) ??
    null
  );
}

export interface BookingStatusChip {
  label: string;
  tone: 'requested' | 'confirmed' | 'inprogress' | 'completed' | 'cancelled';
}

/**
 * Large status chip for BookingDetail, per the mockup's `.chip.lg` variants
 * (ui-ideas/mytribe-booking-detail-2026-05-31.html). A distinct, more
 * granular tone set than bookingChip's 3-tone summary chip above — this one
 * needs to tell EN ROUTE from CONFIRMED from IN PROGRESS at a glance.
 */
export function bookingStatusChip(stage: VisitStage): BookingStatusChip {
  switch (stage) {
    case 'requested':
      return { label: 'REQUESTED', tone: 'requested' };
    case 'confirmed':
      return { label: 'CONFIRMED', tone: 'confirmed' };
    case 'enRoute':
      return { label: 'EN ROUTE', tone: 'inprogress' };
    case 'active':
      return { label: 'IN PROGRESS', tone: 'inprogress' };
    case 'completed':
      return { label: 'COMPLETED', tone: 'completed' };
    case 'cancelled':
      return { label: 'CANCELLED', tone: 'cancelled' };
    case 'declined':
      return { label: 'DECLINED', tone: 'cancelled' };
  }
}

export type BookingTimelineStepId = 'requested' | 'confirmed' | 'enRoute' | 'active' | 'completed';

/** The 5 real non-cancelled backend states, in order. Cancelled has no position — see bookingTimelineIndex. */
export const BOOKING_TIMELINE_STEPS: { id: BookingTimelineStepId; label: string }[] = [
  { id: 'requested', label: 'Requested' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'enRoute', label: 'En route' },
  { id: 'active', label: 'In progress' },
  { id: 'completed', label: 'Completed' },
];

/**
 * Index into BOOKING_TIMELINE_STEPS for a booking's current status, or `null`
 * for cancelled (a cancelled visit has no position on a forward progress
 * bar — BookingDetail shows the CANCELLED chip instead of the timeline).
 * Every other status gets its own forward step, including `enRoute`, which
 * is distinct from `active`: the Auntie being on her way is not the same as
 * the Auntie being in the house. A departed visit is Completed (#2123).
 */
export function bookingTimelineIndex(stage: VisitStage): number | null {
  switch (stage) {
    case 'requested':
      return 0;
    case 'confirmed':
      return 1;
    case 'enRoute':
      return 2;
    case 'active':
      return 3;
    case 'completed':
      return 4;
    case 'cancelled':
    case 'declined':
      return null;
  }
}

/**
 * Whether timeline step `i` is ticked. Every step behind the current one is,
 * and on a completed visit the last one is too (#1303: nothing comes after
 * Completed, so it does not stay "current"). A departed visit is completed,
 * so it ticks all five (#2123).
 */
export function isTimelineStepDone(stage: VisitStage, i: number): boolean {
  const index = bookingTimelineIndex(stage);
  return index !== null && (i < index || stage === 'completed');
}

/** Cycles the mockup's v1/v2/v3 calendar-tile color variants by row index. */
export function visitVariant(index: number): 'v1' | 'v2' | 'v3' {
  const variants = ['v1', 'v2', 'v3'] as const;
  return variants[index % 3]!;
}

/** Cycles the mockup's k1..k4 kin-row border color variants by row index. */
export function kinVariant(index: number): 'k1' | 'k2' | 'k3' | 'k4' {
  const variants = ['k1', 'k2', 'k3', 'k4'] as const;
  return variants[index % 4]!;
}

/** "Saturday morning" / "Saturday afternoon" / "Saturday evening" — the Home hero kicker. */
export function greetingKick(now: number = Date.now()): string {
  const d = new Date(now);
  const hour = d.getHours();
  const part = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  return `${WEEKDAYS_FULL[d.getDay()]} ${part}`;
}

const WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Whole minutes elapsed since `startMs`, floored at 0 (clock skew / future timestamps). */
export function elapsedMinutes(startMs: number, now: number = Date.now()): number {
  return Math.max(0, Math.floor((now - startMs) / 60_000));
}

/**
 * #2109: the live card's line once the Auntie has arrived, counted from her
 * arrival tap: "Checked in 12 minutes ago", "Checked in 1 minute ago", or
 * "Checked in just now" in the first minute.
 */
export function checkedInAgo(arrivedAtMs: number, now: number = Date.now()): string {
  const n = elapsedMinutes(arrivedAtMs, now);
  if (n === 0) return 'Checked in just now';
  return `Checked in ${n} ${n === 1 ? 'minute' : 'minutes'} ago`;
}
/** "Saturday, June 6" — the Schedule page-head kicker. */
export function fullDateKick(now: number = Date.now()): string {
  const d = new Date(now);
  return `${WEEKDAYS_FULL[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** "8:02 AM" from an ISO timestamp, or null if absent/unparseable. */
export function isoTime(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : weekdayTime(ms).split(', ')[1] ?? null;
}

// ── Home section layout (O-14: parity with HomeScreen.kt's resolveHomeLayout) ──

/** A resolved home section: id + per-section limit (0 = unlimited). */
export interface HomeSectionResolved {
  id: string;
  limit: number;
}

/** Canonical section order used when the operator supplies no config. */
export const CANONICAL_HOME_ORDER = ['liveVisit', 'upNext', 'tales', 'roster', 'quickStart'] as const;

/**
 * Resolves the home layout from the operator `sections` config — a direct
 * port of HomeScreen.kt's `resolveHomeLayout`, kept behavior-identical so
 * the same operator config produces the same layout on web and Android.
 * Empty config -> the canonical order, all sections enabled, unlimited.
 * Otherwise -> the CONFIGURED order, dropping disabled sections and any
 * unknown id, carrying each section's limit through.
 */
export function resolveHomeLayout(sections: PortalHomeSection[]): HomeSectionResolved[] {
  if (sections.length === 0) {
    return CANONICAL_HOME_ORDER.map((id) => ({ id, limit: 0 }));
  }
  return sections
    .filter((s) => s.enabled && (CANONICAL_HOME_ORDER as readonly string[]).includes(s.id))
    .map((s) => ({ id: s.id, limit: s.limit }));
}

/** The sections Home can draw. `roster` is in the canonical order for old configs but has had no card since #1412. */
const DRAWN_HOME_ORDER: readonly string[] = ['liveVisit', 'upNext', 'tales', 'quickStart'];
/**
 * #1987: which page shape Home takes. `columns` is the standard page (Quick
 * start beside Up next and Recent KinTales on a wide screen, above them on a
 * phone); `stacked` is one column in the operator's own order.
 *
 * ORDER is the only thing that chooses. The page is stacked when the operator
 * has moved a section out of the standard order, because a custom order cannot
 * be forced into two fixed columns. A Limit only caps how many rows a card
 * lists and a switch only hides a card, so neither is read here: before this,
 * any saved list at all (one Limit of 2, or four rows equal to the default)
 * flipped every household's Home to the stacked page.
 *
 * Two cases have nothing to put side by side, so they are stacked too, in the
 * same order the columns would have read on a phone: Quick start switched off,
 * or both Up next and Recent KinTales switched off.
 *
 * Mirrored by `homeLayoutMode` in the Android portal's `HomeLayout.kt`.
 */
export function homeLayoutMode(sections: PortalHomeSection[]): 'columns' | 'stacked' {
  const shown = resolveHomeLayout(sections)
    .map((s) => DRAWN_HOME_ORDER.indexOf(s.id))
    .filter((i) => i >= 0);
  const standardOrder = shown.every((at, i) => i === 0 || at > shown[i - 1]!);
  if (!standardOrder) return 'stacked';
  const has = (id: string) => shown.includes(DRAWN_HOME_ORDER.indexOf(id));
  return has('quickStart') && (has('upNext') || has('tales')) ? 'columns' : 'stacked';
}

/**
 * #2030: the line above one note from the office: what it was about, who wrote
 * it and when. "Booked · Syd · Nov 1, 3:05 PM". The writer is the staff name the
 * server resolved, else the business, never an email (the server drops those).
 * The time is on the business's clock (`businessNoteWrittenAt`).
 */
export function businessNoteHeading(
  n: { kind: string; createdAtMs: number | null; authorName: string | null },
  businessName: string,
): string {
  const what = n.kind === 'requestAccepted' ? 'Booked' : n.kind === 'requestDeclined' ? 'Not booked' : 'Note';
  const who = n.authorName && n.authorName.trim() !== '' ? n.authorName.trim() : businessLabel(businessName);
  return [what, who, n.createdAtMs !== null ? businessNoteWrittenAt(n.createdAtMs) : null].filter(Boolean).join(' · ');
}
