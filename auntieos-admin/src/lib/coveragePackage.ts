/**
 * Coverage Package Builder — pure domain logic.
 *
 * Full port of the canonical `PackageBuilder_7` sketch. An operator prices a
 * multi-day pet-sitting stay by BUILDING one or more named packages: each package
 * is a template of visits (any mix of lengths/times), with per-night overnights,
 * an optional per-day override, and an optional discount. Suggestions seed a
 * package from a rule (Lean / Balance / Premium); every seeded visit is then
 * freely editable — there is no requirement for a pinned visit or an auto-filled
 * gap, so an operator can simply pick services for a client.
 *
 * Pricing rules that make this more than a sum:
 *  - An overnight is a WINDOW, not a line item. A visit inside the overnight
 *    window (or its arrival buffer) is already covered → priced $0.
 *  - Booking an overnight earns ONE free visit the next day, stacked on top of
 *    the window coverage.
 *
 * This file is pure and unit-tested; the screen and its Android twin
 * (`domain/CoveragePackage.kt`) render it. Keep the two behaviour-identical.
 *
 * WHERE THE MENU COMES FROM (issue #693). The service lengths and prices are the
 * operator's KinCare types, `business_settings.serviceRates` plus
 * `serviceDurations`, edited in Settings and already read by Schedule, the
 * new-visit dialog and SessionDetail. `durationsFromServiceRates` below is the
 * one adapter. The Packages screen used to keep a second rate card of its own in
 * `coverage_package_config/config`; that panel is gone, and with it the chance of
 * quoting a price Settings never agreed to.
 */

import { serviceOptionsFromRates } from './newBooking';
import { formatUsd } from './invoiceFormat';
import { formatCalendarDay, formatHHmm, formatYmd } from './time';

// ── model ───────────────────────────────────────────────────────────────────

export type DurationKind = 'visit' | 'overnight';

/** A named service length with its price. `kind` splits day visits from overnights. */
export interface Duration {
  readonly id: string;
  readonly label: string;
  readonly minutes: number;
  readonly price: number;
  readonly kind: DurationKind;
}

/** A visit that must happen at a fixed time every covered day (client non-negotiable). */
export interface PinnedTime {
  readonly id: string;
  readonly label: string;
  /** "HH:MM", 24h. */
  readonly time: string;
  readonly durationId: string;
}

/** Per-client coverage rules — seed the suggestion generator, not a hard gate. */
export interface CoverageRules {
  readonly wakeStart: string;
  readonly wakeEnd: string;
  readonly maxGapHours: number;
  readonly pinnedTimes: readonly PinnedTime[];
}

/** One scheduled visit inside a package. `time` is minutes since midnight. */
export interface Visit {
  readonly id: string;
  readonly time: number;
  readonly durationId: string;
  readonly label: string;
}

/** A named package: a visit template + per-night overnights + optional per-day overrides. */
export interface Package {
  readonly id: string;
  readonly name: string;
  /** The template — applies to every day that isn't customized. */
  readonly visits: readonly Visit[];
  /** `{ [dayIndex]: Visit[] }` — a day's own schedule, replacing the template. */
  readonly dayOverrides: Readonly<Record<number, readonly Visit[]>>;
  /** `{ [nightIndex]: true }` — which nights get an overnight. */
  readonly overnightNights: Readonly<Record<number, boolean>>;
  readonly overnightStart: string;
  readonly overnightBufferHours: number;
  readonly discountLabel: string;
  readonly discountPct: number;
}

/** One visit inside a generated SUGGESTION (pinned or gap-filling check-in). */
export interface Touchpoint {
  readonly type: 'pinned' | 'flex';
  readonly label: string;
  readonly time: number;
  readonly durationId: string;
  readonly durationLabel: string;
  readonly price: number;
}

/** One tier's day schedule at one price point (Lean, Balance or Premium). */
export interface DayPattern {
  readonly id: string;
  readonly strategyLabel: string;
  readonly touchpoints: readonly Touchpoint[];
  readonly dayTotal: number;
  readonly signature: string;
  /**
   * One line saying the rules could not be met as written and what this tier did
   * instead. '' when the tier satisfies the wake window and the max-gap rule.
   */
  readonly note: string;
}

/** What an overnight covers on a given day. */
export interface Coverage {
  /** Minutes since midnight from which tonight's overnight (incl. buffer) covers. */
  readonly eveningFrom: number | null;
  /** Minutes since midnight until which last night's overnight covers this morning. */
  readonly morningUntil: number | null;
  /** True when the prior night had an overnight → one free visit today. */
  readonly bonusFreeVisit: boolean;
}

const BARE_COVERAGE: Coverage = { eveningFrom: null, morningUntil: null, bonusFreeVisit: false };

/** One priced visit line. */
export interface PricedItem {
  readonly key: string;
  readonly time: number;
  readonly label: string;
  readonly durationLabel: string;
  readonly price: number;
  readonly listPrice: number;
  readonly covered: boolean;
  readonly bonus: boolean;
  readonly free: boolean;
  readonly freeReason: string | null;
}

/** One priced day of the stay. */
export interface PricedDayRow {
  readonly dayIndex: number;
  readonly items: readonly PricedItem[];
  readonly customized: boolean;
  /** True only when the day's own list differs from the template. `customized` alone just means an editable copy exists (#1605). */
  readonly changed: boolean;
  readonly canOvernight: boolean;
  readonly isOvernight: boolean;
  readonly overnightCost: number;
  readonly overnightLabel: string;
  readonly overnightStartMin: number | null;
  readonly coverage: Coverage;
  readonly dayCost: number;
}

/** A fully priced package across the stay. */
export interface PricedPackage {
  readonly rows: readonly PricedDayRow[];
  readonly subtotal: number;
  readonly discountPct: number;
  readonly discount: number;
  readonly total: number;
}

/** Context needed to price a package. */
export interface PriceContext {
  readonly days: number;
  readonly nights: number;
  readonly durations: readonly Duration[];
  readonly overnightDuration: Duration | undefined;
}

// ── defaults ────────────────────────────────────────────────────────────────

/** The shipped default menu. Only the 12hr is a true overnight; the 2hr and 6hr
 *  are long daytime stays (they can fill gaps, so "Premium" reaches for the 6hr). */
export const DEFAULT_DURATIONS: readonly Duration[] = [
  { id: 'd1', label: '15-min visit', minutes: 15, price: 15, kind: 'visit' },
  { id: 'd2', label: '30-min visit', minutes: 30, price: 25, kind: 'visit' },
  { id: 'd3', label: '45-min visit', minutes: 45, price: 35, kind: 'visit' },
  { id: 'd4', label: '60-min visit', minutes: 60, price: 45, kind: 'visit' },
  { id: 'd5', label: '90-min visit', minutes: 90, price: 60, kind: 'visit' },
  { id: 'd6', label: '2-hour visit', minutes: 120, price: 80, kind: 'visit' },
  { id: 'd8', label: '6-hour visit', minutes: 360, price: 100, kind: 'visit' },
  { id: 'd7', label: 'Overnight (12hr)', minutes: 720, price: 150, kind: 'overnight' },
];

/** Durations saved before `kind` existed carry no type. d7 was the only real
 *  overnight ever shipped, so everything else migrates to a visit — length is not
 *  a reliable signal (a 6hr stay is a visit, a 12hr is not). */
const LEGACY_OVERNIGHT_IDS = new Set<string>(['d7']);

export function withKind(list: readonly Partial<Duration>[]): Duration[] {
  return list.map((d) => ({
    id: d.id ?? uid(),
    label: d.label ?? '',
    minutes: d.minutes ?? 0,
    price: d.price ?? 0,
    kind: d.kind ?? (LEGACY_OVERNIGHT_IDS.has(d.id ?? '') ? 'overnight' : 'visit'),
  }));
}

/**
 * True when a KinCare type's NAME says it is an overnight.
 *
 * `serviceRates` carries a name, a length and a price, and nothing else: there
 * is no `kind` column for the operator to set, so the name is the only signal
 * there is. Substring-matching "overnight" in a lowercased service name is the
 * rule `denFormat.ts` and `DenScreenKit.tsx` already colour sessions by, so a
 * type reads the same way on the calendar and here. Length is deliberately NOT
 * a signal: a 6-hour day stay is a visit, a 12-hour stay is not.
 */
export function isOvernightServiceName(name: string): boolean {
  return name.toLowerCase().includes('overnight');
}

/**
 * The operator's KinCare types, read as the package builder's menu.
 *
 * `rates` is `business_settings.serviceRates` (`Record<name, price-as-string>`)
 * and `durations` is the parallel `business_settings.serviceDurations`
 * (`Record<name, minutes-as-string>`). `serviceOptionsFromRates` does the reading
 * and the duration precedence (stated minutes first, then the length parsed out
 * of the name), so this stays the one place that maps a KinCare type onto a
 * `Duration`.
 *
 * The service NAME is the id. Names are the key `serviceRates` is stored under
 * and the canonical value every other reader sends, so a visit that points at
 * "Overnight" keeps pointing at it when Settings changes its price.
 *
 * A type with no stated or parseable length gets 0 minutes: it still prices, and
 * only the overnight-coverage window and the gap-filling spacing care about
 * length. A blank price reads as 0, which keeps the type pickable and leaves it
 * out of the tier generator (which only fills with priced visits).
 */
export function durationsFromServiceRates(
  rates: Record<string, string>,
  durations: Record<string, string> = {},
): Duration[] {
  return serviceOptionsFromRates(rates, durations).map((option) => ({
    id: option.name,
    label: option.name,
    minutes: option.durationMinutes ?? 0,
    price: Number(option.rate) || 0,
    kind: isOvernightServiceName(option.name) ? 'overnight' : 'visit',
  }));
}

/**
 * Repoint any pinned visit whose length no longer exists onto the first visit
 * type in the menu (or onto nothing, when the menu has no visit type).
 *
 * The builder's menu used to be its own list with its own synthetic ids
 * (`d1`…`d8`); it is now the KinCare types, keyed by name. A quote saved before
 * that, and the shipped default pinned visit, both carry a dead id, which would
 * otherwise render as "no duration set" and price at $0 with no explanation.
 */
export function alignPinnedToDurations(rules: CoverageRules, durations: readonly Duration[]): CoverageRules {
  const fallback = durations.find((d) => d.kind === 'visit')?.id ?? '';
  const known = new Set(durations.map((d) => d.id));
  const pinnedTimes = rules.pinnedTimes.map((p) => (known.has(p.durationId) ? p : { ...p, durationId: fallback }));
  return { ...rules, pinnedTimes };
}

/** The least the "Max gap between visits" rule may be, in hours (#1582). The field has always said `min=1`. */
export const MAX_GAP_MIN_HOURS = 1;
export type MaxGapParse = { ok: true; value: number } | { ok: false; message: string };
/**
 * Reads what was typed into "Max gap between visits (hrs)".
 *
 * REFUSES instead of coercing (#1582). The field used to turn anything it could
 * not read into 1, so typing the "-" of "-5" repriced every package at a 1 hour
 * gap and the next keystroke made it "15", with no message. A half-typed or
 * negative entry now comes back as a message to show beside the field, and the
 * caller keeps the last good value. There is no upper bound: how long a gap the
 * client accepts is the operator's call.
 */
export function parseMaxGapHours(text: string): MaxGapParse {
  const t = text.trim();
  if (t === '') return { ok: false, message: 'Enter the longest gap between visits, in hours.' };
  if (!/^\d+(\.\d+)?$/.test(t)) {
    return { ok: false, message: 'Enter hours as a plain number, like 6 or 4.5. A minus sign is not allowed.' };
  }
  const value = Number(t);
  if (!Number.isFinite(value) || value < MAX_GAP_MIN_HOURS) {
    return { ok: false, message: `Max gap must be at least ${MAX_GAP_MIN_HOURS} hour.` };
  }
  return { ok: true, value };
}
/**
 * A stored max gap the field would refuse (a quote saved while the field still
 * coerced, so `-5` could be stored), as the message the field shows for it, or
 * null when it is usable. The screen shows the stored value and this message
 * rather than quietly pricing against something else.
 */
export function storedMaxGapRefusal(rules: CoverageRules): string | null {
  const parsed = parseMaxGapHours(String(rules.maxGapHours));
  return parsed.ok ? null : parsed.message;
}
/** Rules read back from storage, with a refused max gap replaced by the shipped default for pricing. */
export function sanitizeStoredRules(rules: CoverageRules): CoverageRules {
  return storedMaxGapRefusal(rules) === null ? rules : { ...rules, maxGapHours: DEFAULT_COVERAGE_RULES.maxGapHours };
}
/** The shipped default coverage rules. Pinned id is fixed (not random) so the
 *  default is stable across reads and safe to compare in tests. Its `durationId`
 *  is a menu id that no KinCare rate card carries, so the screen runs the default
 *  through `alignPinnedToDurations` before showing it. */
export const DEFAULT_COVERAGE_RULES: CoverageRules = {
  wakeStart: '07:00',
  wakeEnd: '22:00',
  maxGapHours: 6,
  pinnedTimes: [{ id: 'seed-morning', label: 'Morning feeding', time: '07:30', durationId: 'd2' }],
};

/** Blank-package defaults, filled in over any partial persisted package. */
export const PACKAGE_DEFAULTS: Omit<Package, 'id' | 'name'> = {
  visits: [],
  dayOverrides: {},
  overnightNights: {},
  overnightStart: '21:00',
  overnightBufferHours: 2,
  discountLabel: '',
  discountPct: 0,
};

/** What a package's Discount % or Buffer (hrs) field made of its typed text (#1593). */
export type PackageFieldParse = { ok: true; value: number } | { ok: false; message: string };
export const DISCOUNT_REFUSAL = 'Enter a discount from 0 to 100 percent.';
export const BUFFER_REFUSAL = 'Enter the buffer in hours, 0 or more, like 1 or 1.5.';
const PLAIN_NUMBER = /^\d+(\.\d+)?$/;
/**
 * Reads what was typed into a package's Discount %.
 *
 * REFUSES instead of coercing (#1593). The field used to read "150" as 100,
 * "-20" and "abc" as 0, with no message. Blank still means no discount. Anything
 * else must be a plain number from 0 to 100; the caller shows the message beside
 * the field and prices at the value held before the edit (`typeIntoFields`).
 */
export function parseDiscountPct(text: string): PackageFieldParse {
  const t = text.trim();
  if (t === '') return { ok: true, value: 0 };
  const value = Number(t);
  if (!PLAIN_NUMBER.test(t) || !Number.isFinite(value) || value > 100) return { ok: false, message: DISCOUNT_REFUSAL };
  return { ok: true, value };
}
/**
 * Reads what was typed into a package's overnight Buffer (hrs).
 *
 * REFUSES instead of coercing (#1593). "abc" and blank used to become 0 and
 * "-1" was stored but priced as 0. There is no upper bound: how early the
 * sitter arrives is the operator's call.
 */
export function parseBufferHours(text: string): PackageFieldParse {
  const t = text.trim();
  const value = Number(t);
  if (!PLAIN_NUMBER.test(t) || !Number.isFinite(value)) return { ok: false, message: BUFFER_REFUSAL };
  return { ok: true, value };
}
/**
 * One typed field on the quote: the text as typed, the value pricing held when
 * this edit began, and whether the edit is still going (#2021).
 */
export interface FieldDraft {
  readonly text: string;
  readonly before: number;
  readonly open: boolean;
}
/** Every typed field on the quote, by field key. */
export type FieldDrafts = Readonly<Record<string, FieldDraft>>;
/** The key Max gap is held under in a `FieldDrafts`; package fields use "<package id>:<field>". */
export const MAX_GAP_FIELD = 'rules:gap';
/**
 * One change to a typed number field: the drafts afterwards, and the value
 * pricing uses now.
 *
 * `accepted` is what the field's parser made of `typed`, or null when it refused
 * it. `committed` is the value pricing holds at this moment.
 *
 * WHY THERE IS A `before` (#2021). #1593 priced every keystroke that parsed and
 * called that "the last good value". Typed a key at a time, "150" is "1", then
 * "15", then a refusal, so the package was left 15% off: a discount nobody
 * chose, under a message that said the entry was refused. A good keystroke is
 * still priced as it is typed, but a refused entry now prices at what the field
 * held when the edit began, however many readable prefixes it passed through.
 *
 * An edit begins at the first change after the field was last left and ends at
 * `closeFieldEdits`. Typing in one field ends the edit in every other, so a
 * value typed and then left alone counts as chosen.
 */
export function typeIntoFields(
  drafts: FieldDrafts,
  key: string,
  committed: number,
  typed: string,
  accepted: number | null,
): { drafts: FieldDrafts; value: number } {
  const current = drafts[key];
  const before = current !== undefined && current.open ? current.before : committed;
  const next: Record<string, FieldDraft> = {};
  for (const [k, d] of Object.entries(drafts)) next[k] = d.open ? { ...d, open: false } : d;
  next[key] = { text: typed, before, open: true };
  return { drafts: next, value: accepted ?? before };
}
/**
 * Ends every edit in progress: the field was left, Enter was pressed, or
 * something else on the quote was used. What each field holds now is the value a
 * later refused entry falls back to. Hands back the same map when nothing is
 * open, so calling it on every blur costs no render.
 */
export function closeFieldEdits(drafts: FieldDrafts): FieldDrafts {
  if (!Object.values(drafts).some((d) => d.open)) return drafts;
  const next: Record<string, FieldDraft> = {};
  for (const [k, d] of Object.entries(drafts)) next[k] = d.open ? { ...d, open: false } : d;
  return next;
}
/**
 * A stored package's Discount % and Buffer (hrs) the fields would refuse, as the
 * text each field shows, or null when the stored value is usable or absent. A
 * quote saved while the fields still coerced can hold `150` or `-1`; the screen
 * shows it as stored, with its message, and prices at the default until retyped.
 */
export function storedPackageRefusals(p: Partial<Package>): { discount: string | null; buffer: string | null } {
  const refused = (v: unknown, parse: (t: string) => PackageFieldParse): string | null =>
    v === undefined || v === null || parse(String(v)).ok ? null : String(v);
  return { discount: refused(p.discountPct, parseDiscountPct), buffer: refused(p.overnightBufferHours, parseBufferHours) };
}

/**
 * Fill a partial (persisted) package up to a full one. A stored discount or
 * buffer the field would refuse prices at the default; `storedPackageRefusals`
 * names it so the screen can say so.
 *
 * A quote saved before #1858 carries a `note` on each tier: the sentence written
 * when the tier was built. It is dropped here, so it is neither shown nor saved
 * again; `packageNote` works the sentence out from the rules as they are now.
 */
export function normalizePackage(stored: Partial<Package>): Package {
  const { note: _frozenNote, ...p } = stored as Partial<Package> & { note?: unknown };
  const refusals = storedPackageRefusals(p);
  const readable = (v: unknown, fallback: number): number => (v === undefined || v === null ? fallback : Number(v));
  return {
    ...PACKAGE_DEFAULTS,
    ...p,
    id: p.id ?? uid(),
    name: p.name ?? 'Package',
    discountPct: refusals.discount === null ? readable(p.discountPct, PACKAGE_DEFAULTS.discountPct) : PACKAGE_DEFAULTS.discountPct,
    overnightBufferHours:
      refusals.buffer === null
        ? readable(p.overnightBufferHours, PACKAGE_DEFAULTS.overnightBufferHours)
        : PACKAGE_DEFAULTS.overnightBufferHours,
  };
}

// ── small helpers ─────────────────────────────────────────────────────────────

/** A short, collision-unlikely id for a client-created row. */
export function uid(): string {
  return Math.random().toString(36).slice(2, 9);
}

/**
 * Today as a "YYYY-MM-DD" value an `<input type="date">` accepts, in the
 * operator's LOCAL zone.
 *
 * Built from `getFullYear`/`getMonth`/`getDate`, never from
 * `toISOString().slice(0, 10)`: that converts to UTC first, so anyone west of
 * Greenwich gets tomorrow's date after their local evening. The rest of this
 * file already reads a date string as local wall-clock time (`daysBetween`,
 * `dateLabel` both parse `${date}T00:00:00`), so this matches them.
 */
export function todayIso(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export const DATE_ORDER_REFUSAL = 'The end date has to be on or after the start date.';
/**
 * The message beside End when it falls before Start, or null (#1593). A reversed
 * range used to price nothing with no reason given: the day count just vanished.
 */
export function dateRangeRefusal(start: string, end: string): string | null {
  if (!start || !end) return null;
  const s = new Date(`${start}T00:00:00`).getTime();
  const e = new Date(`${end}T00:00:00`).getTime();
  return Number.isFinite(s) && Number.isFinite(e) && e < s ? DATE_ORDER_REFUSAL : null;
}

/** Inclusive day count between two "YYYY-MM-DD" dates; 0 if unset or reversed. */
export function daysBetween(start: string, end: string): number {
  if (!start || !end) return 0;
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const diff = Math.round((e.getTime() - s.getTime()) / 86_400_000) + 1;
  return diff > 0 ? diff : 0;
}

/** A "YYYY-MM-DD" start date + a day offset → a short label; '' when unparseable. */
export function dateLabel(
  startDate: string,
  offset = 0,
  opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' },
): string {
  if (!startDate) return '';
  const d = new Date(`${startDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-US', opts);
}

/** "HH:MM" → minutes since midnight, or null when unparseable. */
export function timeToMinutes(t: string): number | null {
  if (!t) return null;
  const parts = t.split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

/** Minutes since midnight → a 12h "h:MM AM/PM" label. */
export function minutesToTime(mins: number): string {
  const norm = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

/**
 * Minutes since midnight → "07:30", the 24-hour clock the admin writes (#1828,
 * #2914). The Package Builder's own controls, notes and warnings use this. The
 * quote a household reads (`quoteText`, and the preview of it) keeps
 * `minutesToTime`, because households read a 12-hour clock.
 */
export function minutesToClock(mins: number): string {
  const wrapped = ((Math.round(mins) % 1440) + 1440) % 1440;
  return formatHHmm(Math.floor(wrapped / 60), wrapped % 60);
}

/**
 * A "YYYY-MM-DD" start date + a day offset → "Nov 12, 2026", the admin's day
 * shape. The count is on the calendar, with no time zone in it. '' when the
 * start is not a day. (`dateLabel` still words the household quote.)
 */
export function adminDayLabel(startDate: string, offset = 0): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate.trim());
  if (m === null || formatCalendarDay(startDate) === null) return '';
  const moved = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + offset));
  return formatYmd(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

/** Minutes since midnight → "HH:MM" for an `<input type="time">`. */
export function minutesToInput(mins: number): string {
  const v = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}

/** A gap in minutes → "1h 30m" / "45m" / "2h". */
export function formatGap(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// ── tiers ─────────────────────────────────────────────────────────────────────

type FillStrategy = 'cheapest' | 'mid' | 'richest';
const FILL_STRATEGIES: readonly FillStrategy[] = ['cheapest', 'mid', 'richest'];

function pick<T>(pool: readonly T[], strategy: FillStrategy): T | undefined {
  if (pool.length === 0) return undefined;
  if (strategy === 'cheapest') return pool[0];
  if (strategy === 'richest') return pool[pool.length - 1];
  return pool[Math.floor((pool.length - 1) / 2)];
}

/**
 * The operator's names for the three tiers (issue #694, "Return the Lean,
 * Balance, and Premium auto creation").
 *
 * The STRATEGY KEYS below (`cheapest` / `mid` / `richest`) are what a pattern's
 * `id` carries and are never renamed: they are the stable value, and these are
 * only their labels. The mid tier used to read "Balanced" and the richest one
 * "Generous".
 */
function strategyLabel(strategy: FillStrategy): string {
  if (strategy === 'cheapest') return 'Lean';
  if (strategy === 'richest') return 'Premium';
  return 'Balance';
}

/** The wake window every tier falls back to when the client's own is unusable. */
const FALLBACK_WAKE_START = 7 * 60;
const FALLBACK_WAKE_END = 22 * 60;

/**
 * Build the three tiers, Lean / Balance / Premium: fill any gap wider than the
 * client's max-gap rule with one repeated duration, at three price points. Only
 * a SEED: every visit produced is editable afterwards, which is the whole point
 * of the package model.
 *
 * ALWAYS THREE, WHENEVER THERE IS A PRICED VISIT TO SELL (issue #694). This used
 * to drop a tier two ways, and the operator's own menu hit both: a wake window no
 * wider than the max gap with no pinned visit produced no touchpoints at all, and
 * near-identical tiers deduped into one. So the Packages screen offered nothing
 * but "New package". Now a tier that cannot satisfy the rules DEGRADES to the
 * closest thing it can build (one check-in in the middle of the day, in a length
 * that fits the window) and says so in `note`, and nothing is deduped: three
 * tiers that happen to price the same are still three cards the operator edits
 * apart. The `note` stays on the pattern and is never copied onto a package:
 * `packageNote` reads it back for a package that still holds the tier's visits. The one precondition left is a priced visit duration; with none there is
 * no tier to build and the list is empty.
 */
export function buildDayPatterns(
  durations: readonly Duration[],
  pinnedTimes: readonly PinnedTime[],
  maxGapHours: number,
  wakeStart: string,
  wakeEnd: string,
): DayPattern[] {
  const maxGapMin = maxGapHours * 60;
  const rawStart = timeToMinutes(wakeStart);
  const rawEnd = timeToMinutes(wakeEnd);
  const windowUsable = rawStart !== null && rawEnd !== null && rawEnd > rawStart;
  const wakeStartMin = windowUsable ? rawStart! : FALLBACK_WAKE_START;
  const wakeEndMin = windowUsable ? rawEnd! : FALLBACK_WAKE_END;
  // A window that does not end after it starts cannot be honoured, and refusing
  // to build was the same as showing the operator nothing. Build on the shipped
  // 07:00 to 22:00 day and say which day was used.
  const windowNote = windowUsable
    ? ''
    : 'Day window is not set (the end is not after the start), so this uses 07:00 to 22:00.';

  const pinned = pinnedTimes
    .map((p) => ({ ...p, minutes: timeToMinutes(p.time) }))
    .filter((p): p is PinnedTime & { minutes: number } => p.minutes !== null)
    .sort((a, b) => a.minutes - b.minutes);

  const eligibleDurations = durations.filter((d) => d.price > 0 && d.kind === 'visit');
  if (eligibleDurations.length === 0) return [];

  const anchors = [wakeStartMin, ...pinned.map((p) => p.minutes), wakeEndMin].sort((a, b) => a - b);

  const gaps: Array<{ start: number; size: number }> = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const size = anchors[i + 1]! - anchors[i]!;
    if (size > maxGapMin) gaps.push({ start: anchors[i]!, size });
  }

  const sortedByPrice = [...eligibleDurations].sort((a, b) => a.price - b.price);
  const patterns: DayPattern[] = [];

  for (const strategy of FILL_STRATEGIES) {
    const fallbackFill = pick(sortedByPrice, strategy);
    if (!fallbackFill) continue;

    const touchpoints: Touchpoint[] = pinned.map((p) => {
      const pd = durations.find((d) => d.id === p.durationId);
      return {
        type: 'pinned',
        label: p.label || 'Pinned visit',
        time: p.minutes,
        durationId: p.durationId || fallbackFill.id,
        durationLabel: pd?.label ?? fallbackFill.label,
        price: pd?.price ?? fallbackFill.price,
      };
    });

    for (const gap of gaps) {
      const numFillVisits = Math.ceil(gap.size / maxGapMin) - 1;
      if (numFillVisits <= 0) continue;
      const spacing = gap.size / (numFillVisits + 1);
      // A repeated check-in must not run longer than the space between check-ins,
      // or it overlaps the next — that's a day-stay/overnight the sitter books by
      // hand. Fall back to the shortest if nothing fits.
      const fits = sortedByPrice.filter((d) => d.minutes <= spacing);
      const fillDuration = pick(fits.length ? fits : [sortedByPrice[0]!], strategy)!;
      for (let i = 1; i <= numFillVisits; i++) {
        touchpoints.push({
          type: 'flex',
          label: 'Check-in',
          time: gap.start + (gap.size * i) / (numFillVisits + 1),
          durationId: fillDuration.id,
          durationLabel: fillDuration.label,
          price: fillDuration.price,
        });
      }
    }

    // The rules asked for nobody on site: the day is no wider than the max gap
    // and the client pinned no visit. Returning nothing here is what left the
    // Packages screen with no tiers at all. Degrade instead: one check-in in the
    // middle of the day, in the longest length this strategy would pick that
    // still fits inside the window, and say so on the card.
    let note = windowNote;
    if (touchpoints.length === 0) {
      const windowSize = wakeEndMin - wakeStartMin;
      const fits = sortedByPrice.filter((d) => d.minutes <= windowSize);
      const only = pick(fits.length ? fits : [sortedByPrice[0]!], strategy)!;
      const at = Math.round((wakeStartMin + wakeEndMin) / 2);
      touchpoints.push({ type: 'flex', label: 'Check-in', time: at, durationId: only.id, durationLabel: only.label, price: only.price });
      const gapNote = `The ${formatGap(windowSize)} day fits inside the ${maxGapHours}h max gap, so this tier is one check-in at ${minutesToClock(at)}.`;
      note = note === '' ? gapNote : `${note} ${gapNote}`;
    }
    touchpoints.sort((a, b) => a.time - b.time);

    const dayTotal = touchpoints.reduce((s, t) => s + t.price, 0);
    const signature = touchpoints.map((t) => `${t.durationId}@${Math.round(t.time)}`).join('|');
    // Deliberately NOT deduped: two tiers that price the same are still two cards
    // the operator renames and edits apart, and collapsing them is half of why
    // the three tiers stopped appearing.
    patterns.push({ id: strategy, strategyLabel: strategyLabel(strategy), touchpoints, dayTotal, signature, note });
  }

  return patterns.sort((a, b) => a.dayTotal - b.dayTotal);
}

/**
 * The three tiers as ready-to-edit packages, which is how the operator asked for
 * them: auto-created for every quote alongside the custom package, not as seed
 * buttons they have to find and press (issue #694).
 */
export function packagesFromPatterns(patterns: readonly DayPattern[]): Package[] {
  return patterns.map((p) =>
    normalizePackage({ id: uid(), name: p.strategyLabel, visits: visitsFromPattern(p) }),
  );
}
/** Times and lengths only, in one fixed order: ids, labels and list order are not what a tier is. */
function scheduleKey(entries: readonly { readonly time: number; readonly durationId: string }[]): string {
  return entries
    .map((e) => `${Math.round(e.time)}@${e.durationId}`)
    .sort()
    .join('|');
}
/**
 * The line at the top of a package card: what a tier did instead when the
 * client's rules could not be met as written, or '' when there is nothing to say.
 *
 * WORKED OUT, NEVER STORED (#1858). The sentence used to be written once, when
 * the tier was built, and saved on the package. So a tier built under a 24 hour
 * max gap went on saying "24h" after the rule became 6, a duplicate inherited
 * it, and it stayed on a package whose only visit had been removed. Now
 * `patterns` is the three tiers the rules build at this moment, and a package
 * shows a pattern's note only while its every-day visits are that pattern's
 * visits, time for time and length for length. Change the rule and the sentence
 * follows it; change or remove the visit and the sentence, no longer true of the
 * package, goes.
 */
export function packageNote(pkg: Pick<Package, 'visits'>, patterns: readonly DayPattern[]): string {
  if (pkg.visits.length === 0) return '';
  const held = scheduleKey(pkg.visits);
  return patterns.find((p) => p.note !== '' && scheduleKey(p.touchpoints) === held)?.note ?? '';
}

/** Seed a package's visit template from a suggestion. */
export function visitsFromPattern(pattern: DayPattern): Visit[] {
  return pattern.touchpoints.map((tp) => ({
    id: uid(),
    time: Math.round(tp.time),
    durationId: tp.durationId,
    label: tp.label,
  }));
}

/** Seed a blank package from the client's pinned visits. */
export function visitsFromPinned(pinnedTimes: readonly PinnedTime[]): Visit[] {
  return pinnedTimes
    .map((p) => ({ ...p, minutes: timeToMinutes(p.time) }))
    .filter((p): p is PinnedTime & { minutes: number } => p.minutes !== null)
    .sort((a, b) => a.minutes - b.minutes)
    .map((p) => ({ id: uid(), time: p.minutes, durationId: p.durationId, label: p.label }));
}

// ── pricing ───────────────────────────────────────────────────────────────────

/** The visits actually scheduled on a given day: its override if it has one, else the template. */
export function effectiveVisits(pkg: Package, dayIndex: number): readonly Visit[] {
  return pkg.dayOverrides[dayIndex] ?? pkg.visits;
}

/**
 * What an overnight covers on `dayIndex`. An overnight is a window that starts at
 * the package's overnight time and runs for the overnight duration's length,
 * spilling into the next morning. A visit inside that window — or the arrival
 * buffer just before it — is already covered.
 */
export function coverageForDay(
  pkg: Package,
  dayIndex: number,
  nights: number,
  overnightDuration: Duration | undefined,
): Coverage {
  const startMin = timeToMinutes(pkg.overnightStart);
  if (startMin === null || !overnightDuration) return BARE_COVERAGE;

  const span = Number(overnightDuration.minutes) || 0;
  const bufferMin = Math.max(0, Number(pkg.overnightBufferHours) || 0) * 60;
  const tonight = dayIndex < nights && !!pkg.overnightNights[dayIndex];
  const priorNight = dayIndex > 0 && !!pkg.overnightNights[dayIndex - 1];
  const endAbs = startMin + span;

  return {
    eveningFrom: tonight ? startMin - bufferMin : null,
    morningUntil: priorNight && endAbs > 1440 ? endAbs - 1440 : null,
    bonusFreeVisit: priorNight,
  };
}

/** Price a single day's visits against its overnight coverage. */
export function priceDay(
  visits: readonly Visit[],
  durations: readonly Duration[],
  coverage: Coverage,
): { items: PricedItem[]; total: number } {
  const { eveningFrom, morningUntil, bonusFreeVisit } = coverage;
  const sorted = [...visits].sort((a, b) => a.time - b.time);

  const items: PricedItem[] = sorted.map((v) => {
    const d = durations.find((x) => x.id === v.durationId);
    const price = d ? d.price : 0;
    const coveredMorning = morningUntil !== null && v.time <= morningUntil;
    const coveredEvening = eveningFrom !== null && v.time >= eveningFrom;
    const covered = coveredMorning || coveredEvening;
    return {
      key: v.id,
      time: v.time,
      label: v.label || 'Visit',
      durationLabel: d ? d.label : 'no duration set',
      price: covered ? 0 : price,
      listPrice: price,
      covered,
      bonus: false,
      free: covered,
      freeReason: covered ? 'covered by overnight' : null,
    };
  });

  // The overnight loyalty perk: one free visit the day after an overnight, applied
  // to the earliest still-paid visit. The window (above) is the sitter being there;
  // this free visit is a separate promise stacked on top, so a covered morning does
  // NOT consume it — the credit floats to the next paid visit.
  if (bonusFreeVisit) {
    const idx = items.findIndex((it) => !it.free);
    if (idx >= 0) {
      items[idx] = { ...items[idx]!, price: 0, bonus: true, free: true, freeReason: 'free visit, overnight bundle' };
    }
  }

  return { items, total: items.reduce((s, i) => s + i.price, 0) };
}

/** Gaps checked against the rule but never blocking — a hand-built day is the sitter's call. */
export function gapWarnings(
  visits: readonly Visit[],
  wakeStart: string,
  wakeEnd: string,
  maxGapHours: number,
  coverage: Coverage,
): string[] {
  const ws = timeToMinutes(wakeStart);
  const we = timeToMinutes(wakeEnd);
  if (ws === null || we === null || we <= ws) return [];

  const from = coverage.morningUntil !== null ? Math.max(ws, coverage.morningUntil) : ws;
  const to = coverage.eveningFrom !== null ? Math.min(we, coverage.eveningFrom) : we;
  if (to <= from) return [];

  const maxGap = maxGapHours * 60;
  const inside = visits.map((v) => v.time).filter((t) => t > from && t < to).sort((a, b) => a - b);
  const anchors = [from, ...inside, to];
  const out: string[] = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const size = anchors[i + 1]! - anchors[i]!;
    if (size > maxGap) out.push(`${minutesToClock(anchors[i]!)} → ${minutesToClock(anchors[i + 1]!)} is ${formatGap(size)}`);
  }
  return out;
}

/**
 * Whether a day's own visit list differs from the package template (#1605).
 * "Customize this day" forks the template into an editable copy; until the
 * operator changes something that copy is the template, so the day is not
 * customized yet. Ids are ignored (the fork mints fresh ones), order is not.
 */
export function dayDiffersFromTemplate(pkg: Package, dayIndex: number): boolean {
  const own = pkg.dayOverrides[dayIndex];
  if (!own) return false;
  const key = (v: Visit): string => `${v.time}|${v.durationId}|${v.label}`;
  const sig = (list: readonly Visit[]): string => list.map(key).sort().join(';');
  return sig(own) !== sig(pkg.visits);
}
/**
 * A name for a duplicate that no other package carries (#1605): "Lean copy",
 * then "Lean copy 2". Duplicating a copy extends the original's name rather than
 * stacking another " copy" on it.
 */
export function uniqueCopyName(name: string, existing: readonly string[]): string {
  const base = name.replace(/ copy( \d+)?$/, '');
  const taken = new Set(existing);
  const first = `${base} copy`;
  if (!taken.has(first)) return first;
  for (let n = 2; ; n++) {
    const candidate = `${first} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}
/** Price a whole package across the stay: per-day rows, subtotal, discount, total. */
export function pricePackage(pkg: Package, ctx: PriceContext): PricedPackage {
  const { days, nights, durations, overnightDuration } = ctx;
  const rows: PricedDayRow[] = [];
  for (let i = 0; i < days; i++) {
    const coverage = coverageForDay(pkg, i, nights, overnightDuration);
    const day = priceDay(effectiveVisits(pkg, i), durations, coverage);
    const canOvernight = i < nights;
    const isOvernight = canOvernight && !!pkg.overnightNights[i];
    const overnightCost = isOvernight && overnightDuration ? overnightDuration.price : 0;
    rows.push({
      dayIndex: i,
      items: day.items,
      customized: !!pkg.dayOverrides[i],
      changed: dayDiffersFromTemplate(pkg, i),
      canOvernight,
      isOvernight,
      overnightCost,
      overnightLabel: overnightDuration ? overnightDuration.label : '',
      overnightStartMin: timeToMinutes(pkg.overnightStart),
      coverage,
      dayCost: day.total + overnightCost,
    });
  }
  const subtotal = rows.reduce((s, r) => s + r.dayCost, 0);
  // The Discount field and `normalizePackage` refuse anything outside 0..100
  // (#1593); this clamp is a guard, never the thing that reads a typed value.
  const pct = Math.min(100, Math.max(0, Number(pkg.discountPct) || 0));
  const discount = subtotal * (pct / 100);
  return { rows, subtotal, discountPct: pct, discount, total: subtotal - discount };
}

// ── quote text ────────────────────────────────────────────────────────────────

export interface QuoteInput {
  readonly clientName: string;
  readonly startDate: string;
  readonly days: number;
  readonly priced: PricedPackage & { readonly pkg: Package };
}

/** A clean plain-text quote for the clipboard — pastes into an email, text, or agreement. */
export function quoteText({ clientName, startDate, days, priced }: QuoteInput): string {
  const { pkg, rows, subtotal, discountPct, discount, total } = priced;
  const money = formatUsd;
  const lines: string[] = ['TribeTails Coverage Package', ''];
  if (clientName.trim() !== '') lines.push(`Prepared for: ${clientName.trim()}`);
  lines.push(`${pkg.name} · ${days} day${days !== 1 ? 's' : ''}`);
  if (startDate) lines.push(`${dateLabel(startDate, 0)} – ${dateLabel(startDate, days - 1)}`);
  lines.push('');

  for (const r of rows) {
    const when = startDate ? dateLabel(startDate, r.dayIndex) : `Day ${r.dayIndex + 1}`;
    const on = r.isOvernight && r.overnightStartMin !== null ? `   (overnight from ${minutesToTime(r.overnightStartMin)})` : '';
    lines.push(`Day ${r.dayIndex + 1}: ${when}${on}   ${money(r.dayCost)}`);
    for (const it of r.items) {
      const price = it.free ? 'free' : money(it.price);
      const reason = it.freeReason ? `, ${it.freeReason}` : '';
      lines.push(`   ${minutesToTime(it.time).padEnd(9)} ${it.label} (${it.durationLabel})${reason}   ${price}`);
    }
    if (r.isOvernight && r.overnightStartMin !== null) {
      lines.push(`   ${minutesToTime(r.overnightStartMin).padEnd(9)} ${r.overnightLabel}   ${money(r.overnightCost)}`);
    }
    lines.push('');
  }

  lines.push(`Subtotal   ${money(subtotal)}`);
  if (discountPct > 0) lines.push(`${pkg.discountLabel || 'Discount'} (${discountPct}%)   -${money(discount)}`);
  lines.push(`Total   ${money(total)}`);
  return lines.join('\n');
}
