import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { getBookingPolicy, getBusinessClosures, getServiceCatalog, pricesVisibleOf, requestBooking } from '../api/bookingApi';
import { mintBookingIdempotencyKey } from '../lib/bookingIdempotency';
import { applyBookingWrite } from '../lib/bookingsCache';
import { announceSaved } from '../lib/saveNotice';
import type { BookingMode, GetBookingPolicyResult, ServiceDto, TimeBlockDto } from '../api/bookingApi';
import type { RequestBookingArgsVisit, RequestBookingResult } from '../contracts/bookingContracts.generated';
import { getHouseholdKinRoster, getMyKin } from '../api/portal';
import { bookingPolicyKey, businessClosuresKey, serviceCatalogKey } from '../lib/portalQueryKeys';
import type { KinDto } from '../api/types';
import { useSignOut } from '../lib/auth';
import { useWarmOnOpen } from '../lib/useWarmOnOpen';
import { getActiveKinfolkId } from '../lib/activeTribe';
import { kinVariant, speciesEmoji } from '../lib/portalFormat';
import { PortalNav } from '../components/PortalNav';
import { BookingMonthPicker } from '../components/BookingMonthPicker';
import { LaunchError } from './LaunchError';
import { OfflineNotice } from '../components/OfflineNotice';
import { LoadingLine } from '../components/Loading';
import { MutationLabel, OfflineMutationNotice } from '../components/OfflineMutationNotice';
import { errorLine, useIsMounted, usePortalMutation } from '../lib/mutationState';
import { viewOfQuery } from '../lib/queryState';
import {
  BOOKING_HORIZON_DAYS,
  bookingHorizonEnd,
  buildVisits,
  buildWeeklyVisits,
  dateKey,
  estimateBookingTotal,
  formatEstimate,
  initialBookingMode,
  MAX_RECURRING_VISITS,
  anchorOpenBlockVisits,
  pastPlannedVisits,
  plannedVisitDayKey,
  plannedVisitLine,
  priceLabel,
  renderPlannedVisits,
  slotMode,
  slotsBlocker,
  summariseSlots,
  timeBlockLabel,
  weeklyPotentialCount,
  weeklyVisitsBlocker,
} from '../lib/bookingWizardLogic';
import type { BookingTiming, KinCareSlot } from '../lib/bookingWizardLogic';
import '../styles/booking.css';
import { SettingsBusinessFootnote } from '../components/BusinessFootnote';

/**
 * C1 / #544: the lookahead window `getBusinessClosures` is asked to resolve,
 * once per wizard session. It is deliberately the SAME constant the picker
 * bounds itself by (`BOOKING_HORIZON_DAYS`, itself the server's own
 * `MAX_RANGE_DAYS`), so every month a household can page to has already had
 * its closures answered by that one read -- paging months never fires
 * another call, and never shows a month whose closed days are unknown. It
 * also covers the Weekly pattern's longest offered run (8 weeks = 56 days,
 * `WEEK_COUNT_OPTIONS`).
 */
const CLOSURE_LOOKAHEAD_DAYS = BOOKING_HORIZON_DAYS;

type Pattern = 'individual' | 'weekly';

/**
 * #542: step 2 is "KinCare Duration", not "Service". The catalog this
 * business sells is priced by length of visit (30/45/60 Minute), so the
 * kinfolk-facing word for it is a duration. Only the copy moved -- the
 * catalog, its `services` wire shape and every backend field keep their
 * names.
 */
const STEP_LABELS = ['Kin', 'KinCare Duration', 'Schedule Dates', 'Extra Love & Context', 'Review & Confirm'];
const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK_COUNT_OPTIONS = [2, 4, 6, 8];
/** What a freshly added KinCare's time starts at. The household changes it in step 3. */
const DEFAULT_VISIT_TIME = '09:00';
/**
 * Time-block booking: what the wizard runs on while `getBookingPolicy` is in
 * flight, or when it failed. Clock times, no windows — the pre-time-block
 * behaviour, and the same shape the callable itself falls back to when its own
 * settings read fails, so a loading wizard and a degraded one behave alike.
 */
/** Stable empty list, so a policy without `startTimeServiceIds` does not rebuild `timing` every render. */
const EMPTY_IDS: readonly string[] = [];
const CLOCK_ONLY_POLICY: GetBookingPolicyResult = {
  allowTimeBlockBooking: false,
  allowSpecificTimeBooking: true,
  defaultBookingMode: 'SPECIFIC_TIME',
  timeBlocks: [],
  startTimeServiceIds: [],
};
const SERVICE_ICON_EMOJI: Record<string, string> = {
  sun: '\u{2600}\u{FE0F}',
  bell: '\u{1F514}',
  heart: '\u{1F970}',
  moon: '\u{1F319}',
  walk: '\u{1F43E}',
};

function serviceIcon(s: ServiceDto): string {
  const byKey = s.iconKey ? SERVICE_ICON_EMOJI[s.iconKey] : undefined;
  if (byKey) return byKey;
  return s.isOvernight ? SERVICE_ICON_EMOJI.moon! : '\u{1F43E}';
}

/** What step 1 draws for one Kin. A Kin the office added may have a name and nothing else. */
type WizardKin = Pick<KinDto, 'id' | 'name' | 'species' | 'breed' | 'ageYears'>;

function kinSubtitle(k: WizardKin): string {
  return [k.breed ?? k.species, k.ageYears !== null ? `${k.ageYears} yrs` : null].filter((v): v is string => v !== null).join(' • ');
}

/** Preserves first-encountered category order (mirrors Kotlin's `groupBy` on a List). */
function groupServicesByCategory(services: ServiceDto[]): Array<[string, ServiceDto[]]> {
  const order: string[] = [];
  const byCategory = new Map<string, ServiceDto[]>();
  for (const s of services) {
    const cat = s.category ?? 'KinCare Durations';
    let bucket = byCategory.get(cat);
    if (!bucket) {
      bucket = [];
      byCategory.set(cat, bucket);
      order.push(cat);
    }
    bucket.push(s);
  }
  return order.map((cat) => [cat, byCategory.get(cat) ?? []]);
}

export interface BookingWizardProps {
  onClose: () => void;
  onComplete: (result: RequestBookingResult) => void;
  /** Starts on the Weekly pattern, mirrors BookingWizardScreen.kt's `startWeekly` param (e.g. a "Set up a recurring visit" entry point). */
  startWeekly?: boolean;
}

/**
 * The 5-step booking wizard, wired for the real app: adds the top nav and a
 * router-backed sign-out for the query-error screen. Everything else lives
 * in {@link BookingWizardBody}, which stays free of router/auth
 * dependencies so it can be unit-tested by rendering it directly (see
 * BookingWizard.test.tsx) without a RouterProvider.
 */
export function BookingWizard(props: BookingWizardProps) {
  const { signOut, signingOut, error: signOutError } = useSignOut();

  return (
    <>
      <PortalNav active="schedule" />
      <BookingWizardBody {...props} onSignOut={signOut} signingOut={signingOut} signOutError={signOutError} />
    </>
  );
}

// route-only lookup (no static import of router.tsx's route object needed —
// avoids a circular import while still code-splitting this whole screen,
// including this wrapper, into its own chunk via router.tsx's
// lazyRouteComponent).
const bookingRouteApi = getRouteApi('/schedule/book');

/**
 * Route-ready wrapper: reads `?weekly=1` (BookingWizardScreen.kt's
 * "Set up a recurring visit" entry point) and wires close/complete back to
 * /schedule. Kept in this file (not router.tsx) so dynamically importing
 * this module for code-splitting pulls the whole booking-wizard chunk in
 * one piece.
 */
export function BookingWizardRoute() {
  const navigate = useNavigate();
  const { weekly } = bookingRouteApi.useSearch();
  return (
    <BookingWizard
      startWeekly={weekly}
      onClose={() => void navigate({ to: '/schedule' })}
      onComplete={() => void navigate({ to: '/schedule' })}
    />
  );
}

export interface BookingWizardBodyProps extends BookingWizardProps {
  onSignOut: () => void;
  signingOut?: boolean;
  /** `useSignOut().error`, for the load-error screen (#2140). */
  signOutError?: string | null | undefined;
}

/**
 * The 5-step booking wizard's actual content (no PortalNav, no router
 * hooks). Behavior ported from
 * src/commonMain/kotlin/com/kinfolk/portal/screens/schedule/BookingWizardScreen.kt
 * + RecurringBooking.kt (see lib/bookingWizardLogic.ts); desktop layout
 * (stepper, 3-col duration grid, persistent summary/price rail) from
 * ui-ideas/mytribe-booking-wizard-2026-05-31.html.
 *
 * #545: the steps are Kin -> KinCare Duration -> Dates -> Extra Love &
 * Context -> Review, which is the mock's own list. What used to sit at step 4
 * was an "Invoice Options" card that said an invoice arrives later and offered
 * nothing to decide — a kinfolk-facing surface for a decision kinfolk do not
 * make. It is deleted, not hidden: there is no component left to render, and
 * the route's `validateSearch` exposes only `weekly`, so no URL selects a step
 * at all. The Extra Love & Context note moved out of Review and into the step
 * the stepper has always named for it.
 *
 * `plannedVisits` below is the single source of truth for the visit list, for
 * BOTH patterns: computed once per (pattern, dates, weeklyDays, weekCount,
 * slots) via useMemo (same shape as the Kotlin `remember(...)` block) and
 * reused for the Step 3 count, the summary rail's count AND price, the Review
 * step's enumerated dates and price, AND the requestBooking payload. The
 * Individual pattern used to be the exception, building its visits only inside
 * the submit mutation — which is exactly how #546/#547 happened: the rail and
 * Review had no visit list to read a price off, so they read the catalog
 * sticker price instead and never changed. Every number a kinfolk sees is now
 * derived from the same array that gets submitted.
 */
export function BookingWizardBody(props: BookingWizardBodyProps) {
  const queryClient = useQueryClient();
  const kinfolkId = getActiveKinfolkId();

  const [step, setStep] = useState(1);
  // #1300: every step change lands on the stepper. Without this the page kept
  // the scroll offset of the long step it just left and opened the next one
  // mid-page with the stepper out of sight. Skipped on the first render so
  // opening the wizard does not jump the page.
  const stepperRef = useRef<HTMLDivElement>(null);
  const lastStep = useRef(step);
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    stepperRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [step]);
  const [allKinMode, setAllKinMode] = useState(true);
  const [selectedKinIds, setSelectedKinIds] = useState<Set<string>>(new Set());
  // #541 / #543: a LIST of KinCares, each with its own time of day, not one
  // service and one clock. See KinCareSlot in lib/bookingWizardLogic.ts.
  const [slots, setSlots] = useState<KinCareSlot[]>([]);
  const [pattern, setPattern] = useState<Pattern>(props.startWeekly ? 'weekly' : 'individual');
  const [selectedDates, setSelectedDates] = useState<Map<string, Date>>(new Map());
  const [weeklyDays, setWeeklyDays] = useState<Set<number>>(new Set());
  const [weekCount, setWeekCount] = useState(4);
  const [notes, setNotes] = useState('');
  /**
   * Time-block booking: null means "whatever this business opens on". The
   * household's own choice overrides it once they use the toggle, which only
   * exists when the business allows both.
   */
  const [modeChoice, setModeChoice] = useState<BookingMode | null>(null);

  const kinQuery = useQuery({ queryKey: ['myKin', kinfolkId], queryFn: () => getMyKin(kinfolkId) });
  // #1822 / #1862: which Kin a booking covers, and whether they can be chosen,
  // is the server's answer. Asked each time the wizard opens, never cached: the
  // office can switch choosing on or off between two bookings.
  const rosterQuery = useQuery({
    queryKey: ['kinRoster', kinfolkId],
    queryFn: () => getHouseholdKinRoster(kinfolkId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const servicesQuery = useQuery({ queryKey: serviceCatalogKey(kinfolkId), queryFn: () => getServiceCatalog(kinfolkId) });

  // C1: which dates are closed. A failed or still-loading read degrades to
  // "nothing known closed" (the picker offers every date, same as before this
  // task) rather than blocking the wizard on a secondary read -- the server
  // is the actual authority and refuses a closed date regardless of what this
  // client shows.
  const closuresQuery = useQuery({
    queryKey: businessClosuresKey(),
    queryFn: () => {
      const today = new Date();
      const from = dateKey(today);
      const to = dateKey(bookingHorizonEnd(today, CLOSURE_LOOKAHEAD_DAYS));
      return getBusinessClosures({ fromDate: from, toDate: to });
    },
  });
  const closedDates: ReadonlyMap<string, string> = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of closuresQuery.data?.closures ?? []) m.set(c.date, c.name);
    return m;
  }, [closuresQuery.data]);

  /**
   * Time-block booking: what this business lets a household choose.
   *
   * {@link CLOCK_ONLY_POLICY} only stands in while nothing is drawn: the
   * wizard waits for this read, and #2211: a read that FAILED (or is paused
   * offline) stops the wizard with a retry instead. Drawing the clock picker
   * then showed a Time Blocks business's household a time field it cannot use,
   * and the server refused the clock time it sent. `getBookingPolicy` itself
   * answers with its own fallback when only its settings read fails.
   */
  const policyQuery = useQuery({ queryKey: bookingPolicyKey(), queryFn: () => getBookingPolicy() });
  const policy = policyQuery.data ?? CLOCK_ONLY_POLICY;
  // #1504: the wizard is open once its Kin and KinCares have loaded (step 1
  // can be filled in from then), so the submit's instance is woken now. A
  // booking takes the household minutes to set up; the submit then lands on a
  // running instance. After the wizard's own reads (#1561).
  useWarmOnOpen('requestBooking', kinQuery.data !== undefined && servicesQuery.data !== undefined);

  /**
   * The mode in force. Derived rather than stored, so it can never be a mode
   * the business does not allow — including in the moment between the wizard
   * mounting and the policy arriving.
   */
  const mode: BookingMode = (() => {
    const preferred = modeChoice ?? initialBookingMode(policy);
    if (preferred === 'TIME_BLOCK' && !policy.allowTimeBlockBooking) return 'SPECIFIC_TIME';
    if (preferred === 'SPECIFIC_TIME' && !policy.allowSpecificTimeBooking) return 'TIME_BLOCK';
    return preferred;
  })();
  const timeBlocks = policy.timeBlocks;
  // #1092: an older server omits the field; that means no start-time KinCares.
  const startTimeServiceIds = policy.startTimeServiceIds ?? EMPTY_IDS;
  const timing: BookingTiming = useMemo(
    () => ({ mode, blocks: mode === 'TIME_BLOCK' ? timeBlocks : [], startTimeServiceIds }),
    [mode, timeBlocks, startTimeServiceIds],
  );
  /** Both modes on offer: the only case where the household gets a choice to make. */
  const canChooseMode = policy.allowTimeBlockBooking && policy.allowSpecificTimeBooking;

  // Slot ids are local and never sent; they exist so two KinCares of the same
  // duration stay distinguishable to React while one of their times or blocks
  // is edited.
  const slotSeq = useRef(0);
  const addSlot = (serviceId: string) => {
    slotSeq.current += 1;
    setSlots((prev) => [
      ...prev,
      {
        slotId: `slot-${slotSeq.current}`,
        serviceId,
        time: DEFAULT_VISIT_TIME,
        // In block mode a fresh KinCare lands in the FIRST window rather than
        // on "choose one": a picker whose every row starts unset is a blocker
        // dressed as a control, and the household can move it in one tap. A
        // night-only KinCare (#1098) uses neither field.
        timeBlockId: slotMode({ serviceId }, timing) === 'TIME_BLOCK' ? (timeBlocks[0]?.id ?? null) : null,
      },
    ]);
  };
  const removeSlot = (slotId: string) => setSlots((prev) => prev.filter((s) => s.slotId !== slotId));
  const setSlotTime = (slotId: string, time: string) =>
    setSlots((prev) => prev.map((s) => (s.slotId === slotId ? { ...s, time } : s)));
  const setSlotBlock = (slotId: string, timeBlockId: string) =>
    setSlots((prev) => prev.map((s) => (s.slotId === slotId ? { ...s, timeBlockId } : s)));

  /**
   * The Kin this booking can cover. The server's roster decides who is on it
   * and in what order; `getMyKin` only fills in each one's breed and age. If
   * the roster cannot be read the wizard still opens on the household's own
   * active Kin, with nothing to choose, and the server books the whole home.
   */
  const activeKin = useMemo<WizardKin[]>(() => {
    const own = (kinQuery.data?.kin ?? []).filter((k) => k.status === 'active');
    const roster = rosterQuery.data?.kin;
    if (roster === undefined) return own;
    const byId = new Map(own.map((k) => [k.id, k]));
    // Each Kin under the id the booking stores (`r.id`), described by its own
    // card when the household has one.
    return roster.map((r) => {
      const card = r.householdId !== null ? byId.get(r.householdId) : undefined;
      return card
        ? { id: r.id, name: card.name ?? r.name, species: card.species, breed: card.breed, ageYears: card.ageYears }
        : { id: r.id, name: r.name, species: null, breed: null, ageYears: null };
    });
  }, [kinQuery.data, rosterQuery.data]);
  /** Operator ruling 2026-11-12: every booking covers every Kin, unless choosing Kin is switched on. */
  const chooseKin = rosterQuery.data?.chooseKin === true;
  const coversAllKin = allKinMode || !chooseKin;
  const services = useMemo(() => servicesQuery.data?.services ?? [], [servicesQuery.data]);
  // D-2026-09-28-VISIT-PRICES-ARE-BILLING (#1037): a member without billing
  // access is shown no price label and no estimate row. The server has already
  // stripped the prices; this only keeps the empty rows off the screen.
  const showPrices = pricesVisibleOf(servicesQuery.data);
  // #1300: the summary names the chosen Kin ("Biscuit, Maple"), not a count.
  const selectedKin = activeKin.filter((k) => selectedKinIds.has(k.id));
  const selectedKinNames = selectedKin.map((k) => k.name ?? 'Unnamed Kin');
  const resolvedKinIds = (coversAllKin ? activeKin : selectedKin).map((k) => k.id);
  /** Ticks or unticks one Kin. Every Kin ticked again is "all Kin" again. */
  const toggleKin = (id: string) => {
    const current = allKinMode ? activeKin.map((k) => k.id) : selectedKin.map((k) => k.id);
    const next = current.includes(id) ? current.filter((k) => k !== id) : [...current, id];
    if (next.length === activeKin.length) {
      setAllKinMode(true);
      setSelectedKinIds(new Set());
    } else {
      setAllKinMode(false);
      setSelectedKinIds(new Set(next));
    }
  };

  // Single source of truth for the visit list, BOTH patterns; see the doc
  // comment above. Deliberately NOT keyed on a ticking clock, so it recomputes
  // exactly when the plan changes.
  const plannedVisits: RequestBookingArgsVisit[] = useMemo(() => {
    if (pattern === 'weekly') {
      return buildWeeklyVisits({ nowMs: Date.now(), weeklyDays, weeks: weekCount, slots, services, timing });
    }
    // A block already open today starts a little after now rather than at its
    // first minute; see `anchorOpenBlockVisit`.
    return anchorOpenBlockVisits(buildVisits([...selectedDates.values()], slots, services, timing), timing.blocks, Date.now());
  }, [pattern, weeklyDays, weekCount, slots, selectedDates, services, timing]);

  /** #546: the running estimate, derived from the plan above and from nothing else. */
  const estimate = useMemo(() => estimateBookingTotal(plannedVisits, services), [plannedVisits, services]);

  const weeklyPotential = weeklyPotentialCount(weeklyDays, weekCount, slots.length);
  const weeklyCapped = pattern === 'weekly' && plannedVisits.length > 0 && weeklyPotential > plannedVisits.length;
  const weeklyBlocker = weeklyVisitsBlocker(weeklyDays, weekCount, slots, timing);
  const individualBlocker = selectedDates.size === 0 ? 'Tap at least one date.' : slotsBlocker(slots, timing);

  /**
   * C1: every date currently in the plan that `closedDates` says is closed.
   * The Individual-pattern picker already refuses to let one get selected in
   * the first place (`BookingMonthPicker`'s `disabled`), so this mainly
   * catches the Weekly pattern, which has no per-date picker to disable at
   * all -- a generated weekly date can land on a closure with no UI short of
   * this check ever telling the household so before they hit Create Booking
   * and the whole request comes back refused.
   */
  const closedDatesInPlan = useMemo(() => {
    if (pattern === 'individual') {
      return [...selectedDates.keys()].filter((k) => closedDates.has(k));
    }
    const seen = new Set<string>();
    for (const v of plannedVisits) {
      const k = plannedVisitDayKey(v);
      if (closedDates.has(k)) seen.add(k);
    }
    return [...seen];
  }, [pattern, selectedDates, plannedVisits, closedDates]);

  /**
   * Visits the plan already puts in the PAST. `requestBooking` refuses any
   * start more than a minute ago, and the Individual pattern has never
   * filtered for one, so this used to surface only as a refusal at Create
   * Booking. Time blocks make it routine rather than rare: a window offers one
   * start time, so today's Midday visits are all in the past from the moment
   * the window opens, and the household has no control to nudge.
   *
   * Recomputed with the plan, not on a clock: the household is editing, and a
   * warning that appears while nobody touched anything is worse than one that
   * appears when they next change something.
   */
  const pastVisits = useMemo(() => pastPlannedVisits(plannedVisits, Date.now()), [plannedVisits]);

  const scheduleReady =
    (pattern === 'individual' ? individualBlocker === null : weeklyBlocker === null) &&
    closedDatesInPlan.length === 0 &&
    pastVisits.length === 0;
  const visitCount = plannedVisits.length;
  /** How many calendar days the plan touches; with 2 KinCares a day that is not the visit count. */
  const dayCount =
    pattern === 'individual'
      ? selectedDates.size
      : new Set(plannedVisits.map(plannedVisitDayKey)).size;

  /**
   * #644: the id THIS submission will be stored under, held across attempts.
   *
   * One key per submission, not per press: it has to survive the automatic
   * retry inside `call()` and a household that taps Book again after seeing an
   * error, because both are the same booking and the server dedupes on it.
   *
   * Keyed off the PAYLOAD rather than reset by each editor. The admin's dialog
   * clears its key in the one `update()` every edit passes through; this wizard
   * has no such choke point (dates, Kin, pattern, notes and duration each set
   * their own state), and a key that outlived an edit would be the dangerous
   * failure: the server would replay the first booking and the household would
   * be told an edit was saved that never left the device.
   */
  const submissionKey = useRef<{ signature: string; key: string } | null>(null);
  function keyForSubmission(args: unknown): string {
    const signature = JSON.stringify(args);
    if (submissionKey.current?.signature !== signature) {
      submissionKey.current = { signature, key: mintBookingIdempotencyKey() };
    }
    return submissionKey.current.key;
  }

  const canAdvance = (() => {
    switch (step) {
      case 1:
        return coversAllKin ? activeKin.length > 0 : selectedKin.length > 0;
      case 2:
        return slots.length > 0;
      case 3:
        return scheduleReady;
      default:
        return true;
    }
  })();

  // HOLD, and this is the create that earns it. #819's rule was that a create
  // gets no re-send affordance, because nothing client-side can abort a
  // request already away. This one carries an `idempotencyKey` minted ONCE per
  // submission and held in `submissionKey` across every attempt at it, and the
  // envelope at families/{id}/bookings/{batchId} IS the dedupe record
  // (functions/src/lib/bookingIdempotency.ts). A re-send of the same
  // submission is the same booking, not a second one — so a household who
  // taps Create in a dead zone gets the booking they asked for when their
  // signal comes back, rather than losing the whole wizard's work.
  const isMounted = useIsMounted();
  // #1281: one press, one call. `disabled` only lands on the next render, so
  // two clicks inside one frame both reached `mutate()`. Cleared on error so a
  // household can try again; never cleared on success.
  const pressed = useRef(false);
  const submit = usePortalMutation({
    mutationFn: async () => {
      if (slots.length === 0) throw new Error('Choose a KinCare Duration first.');
      // The SAME array the rail, step 3 and Review have been showing,
      // re-anchored against the clock NOW: a household that sat on Review past
      // an anchored start would otherwise send a start the server calls past.
      // Visits still ahead are untouched, so the submission key holds.
      const visits = anchorOpenBlockVisits(plannedVisits, timing.blocks, Date.now());
      if (visits.length === 0) throw new Error('No KinCare sessions to book. Check the days and weeks.');
      const args = {
        ...(kinfolkId !== undefined ? { kinfolkId } : {}),
        kinIds: resolvedKinIds,
        pattern,
        ...(pattern === 'weekly' ? { weeklyDays: [...weeklyDays].sort((a, b) => a - b) } : {}),
        visits,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      };
      return requestBooking({ ...args, idempotencyKey: keyForSubmission(args) });
    },
    onSuccess: async (result) => {
      // #1281: the key is NOT cleared here. It used to be, and the button
      // re-enabled while the move to Schedule was still under way, so a second
      // press minted a new key and really booked twice. Held, a second press of
      // the same booking replays the first one; an edited booking still gets a
      // new key, because the key follows the payload's signature.
      //
      // #1281: the booking goes into the Schedule cache BEFORE the move, from
      // the record the server wrote. Nothing observes ['myBookings'] on this
      // route, so the invalidate this used to rely on did nothing and Schedule
      // opened on its pre-booking list. Returning this promise keeps the
      // button on "Creating…" until the cache shows the booking.
      await applyBookingWrite(queryClient, kinfolkId, { envelope: result.envelope ?? null });
      announceSaved('Booking requested');
      // Guarded because this write is HELD and `onComplete` NAVIGATES. The
      // options callback lives on the Mutation rather than the observer, so it
      // runs when the queued booking resumes whether or not the wizard is
      // still open — and being thrown onto Schedule while reading something
      // else, twenty minutes after the tap, connects to nothing. The cache
      // write above is the part that still matters from a dead screen: the
      // booking shows up next time Schedule is opened.
      if (isMounted()) props.onComplete(result);
    },
    onError: () => {
      pressed.current = false;
    },
  }, { policy: 'hold', what: 'your booking' });

  if (kinQuery.isError || servicesQuery.isError || policyQuery.isError) {
    return (
      <LaunchError
        onRetry={() => {
          void kinQuery.refetch();
          void servicesQuery.refetch();
          void policyQuery.refetch();
        }}
        retrying={kinQuery.isRefetching || servicesQuery.isRefetching || policyQuery.isRefetching}
        onSignOut={props.onSignOut}
        signingOut={props.signingOut ?? false}
        signOutError={props.signOutError}
      />
    );
  }

  // A paused read used to fall straight through this gate, because
  // `isLoading` is false while a query is paused. The wizard then drew itself
  // over an empty kin roster and an empty service catalog: a booking form a
  // household could fill in and submit against nothing it had actually read.
  // Offline, the wizard does not open.
  const kinView = viewOfQuery(kinQuery);
  const servicesView = viewOfQuery(servicesQuery);
  if (kinView.kind === 'offline' || servicesView.kind === 'offline' || viewOfQuery(policyQuery).kind === 'offline') {
    return (
      <div className="wrap">
        <section className="glass card">
          <OfflineNotice what="the booking wizard" />
        </section>
      </div>
    );
  }
  // The booking policy is held for too, while it is actually fetching: drawing
  // CLOCK_ONLY meanwhile showed a clock field to a business that books only in
  // blocks, and a KinCare added in that moment landed with no block chosen. A
  // failed or paused read is stopped above (#2211), never drawn as CLOCK_ONLY.
  const policyFetching = policyQuery.isPending && policyQuery.fetchStatus === 'fetching';
  // Held for as well, while it is fetching: drawing step 1 first would show the
  // household's Kin as fixed and then swap in tick boxes a moment later.
  const rosterFetching = rosterQuery.isPending && rosterQuery.fetchStatus === 'fetching';
  if (kinView.kind !== 'data' || servicesView.kind !== 'data' || policyFetching || rosterFetching) {
    return (
      <div className="wrap">
        <LoadingLine
          variant="block"
          what="the booking wizard"
          retry={() => {
            void kinQuery.refetch();
            void servicesQuery.refetch();
            void policyQuery.refetch();
            void rosterQuery.refetch();
          }}
        >
          Loading the booking wizard…
        </LoadingLine>
      </div>
    );
  }

  // #807: null for the offline phases, which carry their own sentence under
  // the button. `errorLine` is where that rule lives for every screen.
  const submitErrorMessage = errorLine(submit, 'Could not create booking');

  return (
    <div className="wrap">
        <header className="hero-greet">
          <div className="kick">Schedule</div>
          <h1>
            New <span>Booking</span>
          </h1>
        </header>

        <div className="stepper" role="list" aria-label="Booking steps" ref={stepperRef}>
          {STEP_LABELS.map((label, idx) => {
            const n = idx + 1;
            const state = n === step ? 'on' : n < step ? 'done' : '';
            return (
              <div key={label} className={`step ${state}`} role="listitem" aria-current={n === step ? 'step' : undefined}>
                <div className="dot">
                  <div className="num">{n}</div>
                  <div className="lbl">{label}</div>
                </div>
                <div className="ln" />
              </div>
            );
          })}
        </div>

        {/*
          #1453: `cols-review` is the one-column form of the grid. It is set in
          the same render that drops the rail (below), so the first paint of
          step 5 is already full width.
        */}
        <div className={step === 5 ? 'cols cols-review' : 'cols'}>
          <div className="stack">
            <section className="glass card d1">
              {step === 1 && (
                <Step1KinSelect
                  kin={activeKin}
                  chooseKin={chooseKin}
                  isSelected={(id) => coversAllKin || selectedKinIds.has(id)}
                  onToggle={toggleKin}
                />
              )}
              {step === 2 && (
                <Step2KinCareSelect services={services} showPrices={showPrices} slots={slots} onAdd={addSlot} onRemove={removeSlot} />
              )}
              {step === 3 && (
                <Step3ScheduleDates
                  pattern={pattern}
                  onPatternChange={setPattern}
                  selectedDates={selectedDates}
                  onToggleDate={(key, date) =>
                    setSelectedDates((prev) => {
                      const next = new Map(prev);
                      if (next.has(key)) next.delete(key);
                      else next.set(key, date);
                      return next;
                    })
                  }
                  weeklyDays={weeklyDays}
                  onToggleWeekday={(day) =>
                    setWeeklyDays((prev) => {
                      const next = new Set(prev);
                      if (next.has(day)) next.delete(day);
                      else next.add(day);
                      return next;
                    })
                  }
                  weekCount={weekCount}
                  onWeekCountChange={setWeekCount}
                  slots={slots}
                  services={services}
                  onSlotTimeChange={setSlotTime}
                  onSlotBlockChange={setSlotBlock}
                  mode={mode}
                  canChooseMode={canChooseMode}
                  onModeChange={setModeChoice}
                  timeBlocks={timeBlocks}
                  timing={timing}
                  weeklyEmitted={plannedVisits.length}
                  weeklyCapped={weeklyCapped}
                  weeklyBlocker={weeklyBlocker}
                  individualBlocker={individualBlocker}
                  visitCount={visitCount}
                  closedDates={closedDates}
                  closedDatesInPlan={closedDatesInPlan}
                  pastVisitCount={pastVisits.length}
                  pastVisitsAllInBlocks={pastVisits.every((v) => v.timeBlockId != null)}
                />
              )}
              {step === 4 && <Step4ExtraLoveAndContext notes={notes} onNotesChange={setNotes} />}
              {step === 5 && (
                <Step5Review
                  kinNames={coversAllKin ? ['All Kin in this home'] : selectedKinNames}
                  kinCareSummary={summariseSlots(slots, services)}
                  pattern={pattern}
                  visits={plannedVisits}
                  timeBlocks={timeBlocks}
                  notes={notes}
                  estimateLabel={showPrices ? formatEstimate(estimate) : null}
                  capped={weeklyCapped}
                  submitting={submit.isPending}
                  error={submitErrorMessage}
                />
              )}
            </section>

            <div className="wiz-foot">
              <button type="button" className="btn cancel" onClick={props.onClose}>
                Cancel
              </button>
              <span className="spacer" />
              {step > 1 && (
                <button type="button" className="btn ghost" onClick={() => setStep((s) => s - 1)}>
                  Back
                </button>
              )}
              {step < 5 ? (
                <button type="button" className="btn grad" disabled={!canAdvance} onClick={() => setStep((s) => s + 1)}>
                  Next
                </button>
              ) : (
                <button
                  type="button"
                  className="btn grad"
                  // #1281: disabled after success as well, until the move to
                  // Schedule lands. A booking that went through is not a
                  // button to press again.
                  disabled={submit.isPending || submit.isSuccess || slots.length === 0 || !scheduleReady || plannedVisits.length === 0}
                  onClick={() => {
                    if (pressed.current) return;
                    pressed.current = true;
                    submit.mutate();
                  }}
                >
                  {submit.isSuccess ? (
                    'Booking requested'
                  ) : (
                    <MutationLabel mutation={submit} busy="Creating…">
                      Create Booking
                    </MutationLabel>
                  )}
                </button>
              )}
            </div>
            <OfflineMutationNotice phase={submit.phase} what="your booking" check="your schedule" />
          </div>

          {/*
            #547, restored by the 2026-11-01 ruling (#1453): the rail stands
            down on Review. Review IS the summary, in more detail, so the two
            were saying the same things twice on one page. Every earlier step
            still needs it, because on those the summary is the only place the
            plan is visible.

            #1300 had put the rail back on Review because dropping it left the
            grid at two tracks with one child, and the page re-flowed as the
            household opened their plan. That is why `cols-review` above goes
            on in the same render as this condition: React commits both at
            once, the grid is one track before step 5 is first painted, and
            nothing moves after the step opens. On a phone `.cols` is already
            one column and the rail simply stops appearing below the buttons.
          */}
          {step < 5 && (
            <div className="stack">
              <section className="glass card d3">
                <div className="sectlabel">Booking summary</div>

                <div className="sum-row">
                  <div className="sk">KinCare</div>
                  {slots.length > 0 ? (
                    <div className="sv">{summariseSlots(slots, services)}</div>
                  ) : (
                    <div className="sv muted">Not chosen yet</div>
                  )}
                </div>

                <div className="sum-row">
                  <div className="sk">Kin</div>
                  <div className={`sv ${coversAllKin || selectedKinNames.length > 0 ? '' : 'muted'}`}>
                    {coversAllKin ? 'All Kin in this home' : selectedKinNames.length > 0 ? selectedKinNames.join(', ') : 'Not chosen yet'}
                  </div>
                </div>

                <div className="sum-row">
                  <div className="sk">{pattern === 'weekly' ? 'Schedule' : 'Dates'}</div>
                  {visitCount > 0 ? (
                    <div className="sv">
                      {visitCount} {visitCount === 1 ? 'KinCare session' : 'KinCare sessions'}
                      <small>
                        {pattern === 'weekly'
                          ? `over ${weekCount} weeks`
                          : `across ${dayCount} ${dayCount === 1 ? 'day' : 'days'}`}
                      </small>
                    </div>
                  ) : (
                    <div className="sv muted">No dates selected yet.</div>
                  )}
                </div>

                {showPrices && (
                  <>
                    <div className="price-box">
                      <span className="pl">Estimated Price</span>
                      <span className="pv">{formatEstimate(estimate)}</span>
                    </div>
                    <p className="sub" style={{ marginTop: 12 }}>
                      {/*
                        The old line here promised the estimate updates "as you add
                        Kin and dates". Kin have never moved the price — the catalog
                        is priced per visit, not per animal — so half of that
                        sentence was describing something the app does not do.
                      */}
                      Your estimate updates as you add KinCare and dates. Your Auntie confirms the final price before the
                      booking starts.
                    </p>
                  </>
                )}
              </section>
            </div>
          )}
        </div>

        <SettingsBusinessFootnote />
      </div>
  );
}

// ---- step components ----

function SelectedIndicator() {
  return (
    <span className="selected-indicator">
      {'✓'} Selected
    </span>
  );
}

/**
 * #540: step 1 owns the whole "who is this booking for" story now.
 *
 * The rail used to carry a second, read-only "Booking for" card listing the
 * same Kin next to this one -- two boxes for one choice, and the operator
 * called it: only one of them did anything. The card is gone; what it alone
 * used to show (each Kin's photo ring, breed/species and age, and the
 * "no Kin on file yet" state) moved in here, under the All-Kin option, so
 * nothing was lost with it. The roster renders in All-Kin mode only: in
 * specific-pick mode the pickable rows already say the same thing, and
 * printing both would rebuild the exact duplication being removed.
 */
function Step1KinSelect(props: {
  kin: WizardKin[];
  /** The "choose Kin" feature flag, as the server answered it for this household. */
  chooseKin: boolean;
  isSelected: (id: string) => boolean;
  onToggle: (id: string) => void;
}) {
  const { kin, chooseKin, isSelected, onToggle } = props;
  return (
    <>
      <h3 className="title">{chooseKin ? 'Select Kin' : 'Kin on this booking'}</h3>
      <p className="sub">
        {chooseKin
          ? 'Every Kin in your home is included. Untick any Kin this booking is not for.'
          : 'Every booking covers all Kin in your home.'}
      </p>
      {kin.length === 0 ? (
        <p className="sub" style={{ marginTop: 12 }}>
          No Kin on file yet. Add them first: open the menu (top right) and choose The Kin.
        </p>
      ) : !chooseKin ? (
        // Operator ruling 2026-11-12 (#1822, #1862): every booking covers every
        // Kin, so this names them and there is nothing to tick.
        <>
          <div className="kinopt is-static" style={{ marginTop: 14 }}>
            <div>
              <div className="kt">All Kin in this home</div>
            </div>
            <SelectedIndicator />
          </div>
          <div className="kinroster">
            {kin.map((k, i) => (
              <div className={`kinrow ${kinVariant(i)}`} key={k.id}>
                <div className="pic">{speciesEmoji(k.species)}</div>
                <div>
                  <b>{k.name ?? 'Unnamed Kin'}</b>
                  {kinSubtitle(k) && <small>{kinSubtitle(k).toUpperCase()}</small>}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        // Choosing Kin is switched on: one tick row per Kin, every one ticked
        // to begin with.
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
          {kin.map((k, i) => {
            const selected = isSelected(k.id);
            return (
              <button
                type="button"
                key={k.id}
                className="kinopt"
                role="checkbox"
                aria-checked={selected}
                onClick={() => onToggle(k.id)}
              >
                <div className={`kinrow ${kinVariant(i)} is-static`}>
                  <div className="pic">{speciesEmoji(k.species)}</div>
                  <div>
                    <b>{k.name ?? 'Unnamed Kin'}</b>
                    {kinSubtitle(k) && <small>{kinSubtitle(k).toUpperCase()}</small>}
                  </div>
                </div>
                {selected && <SelectedIndicator />}
              </button>
            );
          })}
          {!kin.some((k) => isSelected(k.id)) && (
            <p className="sub" role="alert">
              Tick at least one Kin to go on.
            </p>
          )}
        </div>
      )}
    </>
  );
}

/**
 * #541 + #543: step 2 builds the day's KinCare LIST, not a single choice.
 *
 * The grid used to be a `radiogroup`: picking a second duration silently
 * unpicked the first, which is #541, and there was no way at all to ask for two
 * KinCares in one day, which is #543. A radio group is the wrong control for
 * either — so the cards are now ADD buttons (tap a card again for a second one
 * of the same duration, which is how the morning-and-evening walk gets asked
 * for), and the list below is where a KinCare is taken back out. Adding on the
 * card and removing in the list keeps one control from having to mean both.
 *
 * Each KinCare's time of day is set on step 3, next to the dates, where the
 * single "Visit Time" field used to live.
 */
function Step2KinCareSelect(props: {
  services: ServiceDto[];
  /** #1037: false for a member without billing access; no price is drawn. */
  showPrices: boolean;
  slots: readonly KinCareSlot[];
  onAdd: (serviceId: string) => void;
  onRemove: (slotId: string) => void;
}) {
  const groups = groupServicesByCategory(props.services);
  const countFor = (id: string) => props.slots.filter((s) => s.serviceId === id).length;
  return (
    <>
      <h3 className="title">Choose KinCare Duration</h3>
      <p className="sub">
        How long should each KinCare session run? Add as many as this booking needs. Tap a duration twice for two of them in the same
        day.
      </p>
      {groups.map(([category, list]) => (
        <div key={category}>
          <div className="svc-category">{category}</div>
          <div className="svc-grid" role="group" aria-label="KinCare Duration">
            {list.map((s) => {
              const count = countFor(s.id);
              return (
                <button
                  type="button"
                  key={s.id}
                  className={`svc ${count > 0 ? 'sel' : ''}`}
                  aria-label={`Add ${s.name}`}
                  onClick={() => props.onAdd(s.id)}
                >
                  <div className="pick">{count > 1 ? `×${count}` : '✓'}</div>
                  <div className="ico">{serviceIcon(s)}</div>
                  <h4>{s.name}</h4>
                  {s.description && <p>{s.description}</p>}
                  {props.showPrices && priceLabel(s) !== '' && <div className="pr">{priceLabel(s).toUpperCase()}</div>}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      <div className="svc-category" style={{ marginTop: 18 }}>
        KinCare in each day
      </div>
      {props.slots.length === 0 ? (
        <p className="sub">Nothing added yet. Tap a duration above.</p>
      ) : (
        <ul className="slotlist">
          {props.slots.map((slot, idx) => {
            const service = props.services.find((s) => s.id === slot.serviceId);
            const name = service?.name ?? slot.serviceId;
            return (
              <li key={slot.slotId} className="slotrow">
                <span className="slotname">
                  {idx + 1}. {name}
                </span>
                {props.showPrices && <span className="slotprice">{service ? priceLabel(service) : ''}</span>}
                <button type="button" className="btn ghost" aria-label={`Remove ${name}`} onClick={() => props.onRemove(slot.slotId)}>
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Step3ScheduleDates(props: {
  pattern: Pattern;
  onPatternChange: (p: Pattern) => void;
  selectedDates: Map<string, Date>;
  onToggleDate: (key: string, date: Date) => void;
  weeklyDays: Set<number>;
  onToggleWeekday: (day: number) => void;
  weekCount: number;
  onWeekCountChange: (n: number) => void;
  slots: readonly KinCareSlot[];
  services: ServiceDto[];
  onSlotTimeChange: (slotId: string, time: string) => void;
  /** Time-block booking: which named window this KinCare goes in. */
  onSlotBlockChange: (slotId: string, timeBlockId: string) => void;
  mode: BookingMode;
  /** True only when the business allows BOTH, which is the only case with a choice to render. */
  canChooseMode: boolean;
  onModeChange: (m: BookingMode) => void;
  timeBlocks: readonly TimeBlockDto[];
  /** Decides, per KinCare, whether it books in a block or at a start time (#1092). */
  timing: BookingTiming;
  weeklyEmitted: number;
  weeklyCapped: boolean;
  weeklyBlocker: string | null;
  individualBlocker: string | null;
  visitCount: number;
  /** C1: date key -> closure name, from `getBusinessClosures`. */
  closedDates: ReadonlyMap<string, string>;
  /** C1: dates currently in the plan that land on one of `closedDates`. */
  closedDatesInPlan: readonly string[];
  /** Visits the plan already puts in the past; the server refuses every one of them. */
  pastVisitCount: number;
  /** True when every past visit is a block visit; a start-time one (#1092) has a clock to move instead. */
  pastVisitsAllInBlocks: boolean;
}) {
  const { pattern, weeklyDays, weekCount, slots, mode, canChooseMode, timeBlocks, timing, weeklyEmitted, weeklyCapped, weeklyBlocker, individualBlocker, visitCount, closedDatesInPlan, pastVisitCount, pastVisitsAllInBlocks } =
    props;
  return (
    <>
      <h3 className="title">Schedule Dates</h3>
      <div className="pattern-toggle" role="radiogroup" aria-label="Booking pattern">
        <button
          type="button"
          className={`pattern-btn ${pattern === 'individual' ? 'is-on' : ''}`}
          role="radio"
          aria-checked={pattern === 'individual'}
          onClick={() => props.onPatternChange('individual')}
        >
          Individual Dates
        </button>
        <button
          type="button"
          className={`pattern-btn ${pattern === 'weekly' ? 'is-on' : ''}`}
          role="radio"
          aria-checked={pattern === 'weekly'}
          onClick={() => props.onPatternChange('weekly')}
        >
          Repeating Schedule
        </button>
      </div>

      {pattern === 'weekly' ? (
        <>
          <h4 style={{ marginTop: 16 }}>Repeat on</h4>
          <p className="sub">Each chosen day repeats every week.</p>
          <div className="chiprow" style={{ marginTop: 8 }}>
            {WEEKDAY_LABELS.map((label, idx) => (
              <button
                key={label}
                type="button"
                className={`togglechip ${weeklyDays.has(idx) ? 'is-on' : ''}`}
                aria-pressed={weeklyDays.has(idx)}
                onClick={() => props.onToggleWeekday(idx)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="sub" style={{ marginTop: 16, marginBottom: 6 }}>
            For how many weeks
          </p>
          <div className="chiprow">
            {WEEK_COUNT_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                className={`togglechip ${weekCount === n ? 'is-on' : ''}`}
                aria-pressed={weekCount === n}
                onClick={() => props.onWeekCountChange(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <h4 style={{ marginTop: 16 }}>Choose Individual Dates</h4>
          <p className="sub">Tap dates to add or remove from the booking. Closed dates can&rsquo;t be selected.</p>
          <BookingMonthPicker
            selectedDates={new Set(props.selectedDates.keys())}
            onToggle={props.onToggleDate}
            closedDates={props.closedDates}
          />
        </>
      )}

      {/*
        Time-block booking (operator requirement 2026-08-24). The mode is a
        BOOKING-level choice, not a per-KinCare one: the operator asked for
        blocks instead of clocks, not for a mixture. It is only rendered when
        the business allows both — with one mode on offer there is nothing to
        decide, and a disabled toggle would be a control that lies.
      */}
      {canChooseMode && (
        <>
          <h4 style={{ marginTop: 18 }}>How do you want to set the time?</h4>
          <div className="pattern-toggle" role="radiogroup" aria-label="Time selection">
            <button
              type="button"
              className={`pattern-btn ${mode === 'TIME_BLOCK' ? 'is-on' : ''}`}
              role="radio"
              aria-checked={mode === 'TIME_BLOCK'}
              onClick={() => props.onModeChange('TIME_BLOCK')}
            >
              Time Blocks
            </button>
            <button
              type="button"
              className={`pattern-btn ${mode === 'SPECIFIC_TIME' ? 'is-on' : ''}`}
              role="radio"
              aria-checked={mode === 'SPECIFIC_TIME'}
              onClick={() => props.onModeChange('SPECIFIC_TIME')}
            >
              A Specific Time
            </button>
          </div>
        </>
      )}

      {/*
        #543: one control PER KinCare, not one for the booking. Two KinCares of
        the same duration in a day are only two things at all because they
        differ here — by the clock in specific-time mode, and by the window in
        block mode.
      */}
      <h4 style={{ marginTop: 18 }}>{mode === 'TIME_BLOCK' ? 'Time Blocks' : 'KinCare Times'}</h4>
      {mode === 'TIME_BLOCK' && (slots.length === 0 || slots.some((s) => slotMode(s, timing) === 'TIME_BLOCK')) && (
        <p className="sub">
          Your Auntie arrives at some point during the block you pick. That leaves them room to get between homes without rushing anyone.
        </p>
      )}
      {slots.length === 0 ? (
        <p className="sub">No KinCare chosen yet. Go back a step to add one.</p>
      ) : (
        <div className="slottimes">
          {slots.map((slot, idx) => {
            const name = props.services.find((s) => s.id === slot.serviceId)?.name ?? slot.serviceId;
            const inputId = `booking-time-${slot.slotId}`;
            const kind = slotMode(slot, timing);
            if (kind === 'NIGHT_ONLY') {
              // #1098: the household asks for the night only. The Auntie sets
              // the start when she approves it, so there is nothing to pick.
              const labelId = `${inputId}-label`;
              return (
                <div className="field" key={slot.slotId} style={{ maxWidth: 260 }} role="group" aria-labelledby={labelId}>
                  <label id={labelId}>
                    {idx + 1}. {name}
                  </label>
                  <p className="sub" style={{ margin: 0 }}>
                    Your Auntie sets the start time
                  </p>
                </div>
              );
            }
            const inBlock = kind === 'TIME_BLOCK';
            return (
              <div className="field" key={slot.slotId} style={{ maxWidth: 260 }}>
                <label htmlFor={inputId}>
                  {idx + 1}. {name}
                </label>
                {inBlock ? (
                  <select
                    id={inputId}
                    className="inp"
                    value={slot.timeBlockId ?? ''}
                    onChange={(e) => props.onSlotBlockChange(slot.slotId, e.target.value)}
                  >
                    {slot.timeBlockId === null && <option value="">Choose a time block</option>}
                    {timeBlocks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {timeBlockLabel(b)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={inputId}
                    type="time"
                    className="inp"
                    value={slot.time}
                    onChange={(e) => props.onSlotTimeChange(slot.slotId, e.target.value)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {pattern === 'weekly' ? (
        <>
          <p className={weeklyBlocker === null ? 'wiz-ok' : 'wiz-warn'}>
            {weeklyBlocker ?? `${weeklyEmitted} KinCare session(s) over ${weekCount} weeks. Your Auntie confirms each KinCare session.`}
          </p>
          {weeklyCapped && (
            <p className="wiz-warn">
              That&rsquo;s more than we can book at once. Only the first {MAX_RECURRING_VISITS} KinCare sessions will be requested. Reduce the days or weeks
              to send fewer.
            </p>
          )}
        </>
      ) : individualBlocker !== null ? (
        <p className={props.selectedDates.size === 0 ? 'sub' : 'wiz-warn'}>{individualBlocker}</p>
      ) : (
        <p className="wiz-ok">
          {props.selectedDates.size} {props.selectedDates.size === 1 ? 'date' : 'dates'} selected, {visitCount}{' '}
          {visitCount === 1 ? 'KinCare session' : 'KinCare sessions'}
        </p>
      )}

      {closedDatesInPlan.length > 0 && (
        <p className="wiz-warn">
          {closedDatesInPlan.length === 1
            ? `${closedDatesInPlan[0]} is closed`
            : `${closedDatesInPlan.length} of these dates are closed (${closedDatesInPlan.join(', ')})`}
          . Remove {closedDatesInPlan.length === 1 ? 'it' : 'them'} to continue. A closed date can&rsquo;t be booked.
        </p>
      )}

      {pastVisitCount > 0 && (
        <p className="wiz-warn">
          {mode === 'TIME_BLOCK' && pastVisitsAllInBlocks
            ? `${pastVisitCount === 1 ? '1 KinCare session in this plan is in a block' : `${pastVisitCount} KinCare sessions in this plan are in blocks`} that ${pastVisitCount === 1 ? 'has' : 'have'} ended or ${pastVisitCount === 1 ? 'closes' : 'close'} too soon to book today. Pick a later block, or drop today from the dates.`
            : `${pastVisitCount === 1 ? '1 KinCare session in this plan has' : `${pastVisitCount} KinCare sessions in this plan have`} already started. Pick a later time, or drop today from the dates.`}
        </p>
      )}
    </>
  );
}

/**
 * #545: step 4 is what the stepper has always called it.
 *
 * The card that used to sit here was headed "Invoice Options" and offered no
 * option: it said an Auntie raises the invoice after she confirms, and gave the
 * household a Next button. Kinfolk do not choose how they are billed, so
 * nothing belonged on this step but the note the stepper already promised —
 * which was stranded at the bottom of Review. It lives here now.
 */
function Step4ExtraLoveAndContext(props: { notes: string; onNotesChange: (v: string) => void }) {
  return (
    <>
      <h3 className="title">Extra Love &amp; Context</h3>
      <p className="sub">Anything your Auntie should know before they arrive? Optional.</p>
      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="booking-notes">Extra Love &amp; Context</label>
        <textarea
          id="booking-notes"
          className="inp"
          value={props.notes}
          onChange={(e) => props.onNotesChange(e.target.value)}
          placeholder="e.g. Shy with new people today, or the gate is tricky to open…"
        />
        <span className="hint">
          This note will be highlighted for Auntie during the KinCare session.
        </span>
      </div>
    </>
  );
}

function Step5Review(props: {
  kinNames: string[];
  kinCareSummary: string;
  pattern: Pattern;
  visits: readonly RequestBookingArgsVisit[];
  /** Time-block booking: needed to NAME the window each visit was booked into. */
  timeBlocks: readonly TimeBlockDto[];
  notes: string;
  /** #1037: null for a member without billing access; the row is not drawn. */
  estimateLabel: string | null;
  capped: boolean;
  submitting: boolean;
  error: string | null;
}) {
  const { pattern, visits, notes, estimateLabel, capped, submitting, error } = props;
  const rendered = renderPlannedVisits(visits, props.timeBlocks);
  return (
    <>
      <h3 className="title">Review &amp; Confirm</h3>

      <div style={{ marginTop: 10 }}>
        <div className="sum-row">
          <div className="sk">Kin</div>
          <div className="sv">{props.kinNames.join(', ') || 'Not set'}</div>
        </div>
        <div className="sum-row">
          <div className="sk">KinCare</div>
          <div className="sv">{props.kinCareSummary || 'Not set'}</div>
        </div>
        <div className="sum-row">
          <div className="sk">Pattern</div>
          <div className="sv">{pattern === 'individual' ? 'Individual Dates' : 'Repeating Schedule'}</div>
        </div>
        {estimateLabel !== null && (
          <div className="sum-row">
            <div className="sk">Est. Price</div>
            <div className="sv">{estimateLabel}</div>
          </div>
        )}
      </div>

      {/*
        #547: "Pattern = Dates. Actually display those dates." Review used to
        print "3 visits" and leave the household to remember which three. Every
        visit is enumerated here, spelled the way
        docs/superpowers/specs/2026-08-23-visit-date-rendering-design.md
        spells one ("Thu, Sep 4 at 9:00 AM") so the wizard and the messages
        that follow it name the same day the same way.
      */}
      <h4 style={{ marginTop: 18 }}>
        {rendered.length === 1 ? '1 KinCare session' : `${rendered.length} KinCare sessions`}
      </h4>
      {rendered.length === 0 ? (
        <p className="sub">No KinCare sessions in this booking yet.</p>
      ) : (
        <ul className="visitlist">
          {rendered.map((v) => (
            <li key={v.key}>
              <b>{plannedVisitLine(v)}</b>
              <small> {v.serviceName}</small>
            </li>
          ))}
        </ul>
      )}

      {capped && <p className="wiz-warn">Capped at {MAX_RECURRING_VISITS} KinCare sessions. Reduce days or weeks to request fewer.</p>}

      <div className="sum-row" style={{ marginTop: 18 }}>
        <div className="sk">Extra Love &amp; Context</div>
        <div className={`sv ${notes.trim() ? '' : 'muted'}`}>{notes.trim() || 'None added'}</div>
      </div>

      {error && <p className="wiz-warn" style={{ marginTop: 12 }}>{error}</p>}
      {submitting && <p className="sub">Creating your booking…</p>}
    </>
  );
}
