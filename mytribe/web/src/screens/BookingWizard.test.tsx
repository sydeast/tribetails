// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { BookingWizardBody } from './BookingWizard';
import { clearSaveNotice } from '../lib/saveNotice';
import type {
  GetBookingPolicyResult,
  GetBusinessClosuresRequest,
  GetBusinessClosuresResult,
  GetServiceCatalogResult,
  ServiceDto,
  TimeBlockDto,
} from '../api/bookingApi';
import type {
  GetMyBookingsResult,
  GetMyBookingsResultEnvelope,
  GetMyBookingsResultLiveVisit,
  RequestBookingArgs,
  RequestBookingResult,
} from '../contracts/bookingContracts.generated';
import type { GetMyKinResult, KinDto } from '../api/types';
import type { GetHouseholdKinRosterResult } from '../api/portal';
import { dateKey, MAX_RECURRING_VISITS, startOfDay } from '../lib/bookingWizardLogic';
import { warmSave } from '../lib/warmSave';

/**
 * #544: the picker's lower bound is today, so a date fixture may never be
 * pinned to "the 1st of the month" -- that is a past date on 30 days out of
 * 31 and its cell is disabled. Everything below is derived from today
 * instead. `TOMORROW` can land in the next month; `pickDay` pages forward
 * when it does, so these hold on the last day of a month too.
 */
const TODAY = startOfDay(new Date());
const TOMORROW = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + 1);
/**
 * Time-block booking added `pastPlannedVisits`: a plan whose visit has already
 * STARTED now blocks the wizard, because `requestBooking` refuses every one of
 * those anyway and a household should hear it while they can still fix it.
 * That makes a fixture pinned to TODAY pass or fail by the hour the suite runs
 * at, so anywhere a test only needed "a pickable date" it uses a future one.
 */
const DAY_AFTER = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + 2);

/** Time-block booking fixtures. */
const MIDDAY: TimeBlockDto = { id: 'midday', label: 'Midday', startTime: '11:00', endTime: '15:00', durationMinutes: 240 };
const EVENING: TimeBlockDto = { id: 'evening', label: 'Evening', startTime: '17:00', endTime: '21:00', durationMinutes: 240 };
/** The pre-time-block world, and what `getBookingPolicy` itself falls back to. */
const CLOCK_ONLY_POLICY: GetBookingPolicyResult = {
  allowTimeBlockBooking: false,
  allowSpecificTimeBooking: true,
  defaultBookingMode: 'SPECIFIC_TIME',
  timeBlocks: [],
};
const BLOCK_ONLY_POLICY: GetBookingPolicyResult = {
  allowTimeBlockBooking: true,
  allowSpecificTimeBooking: false,
  defaultBookingMode: 'TIME_BLOCK',
  timeBlocks: [MIDDAY, EVENING],
};
const BOTH_MODES_POLICY: GetBookingPolicyResult = {
  allowTimeBlockBooking: true,
  allowSpecificTimeBooking: true,
  defaultBookingMode: 'TIME_BLOCK',
  timeBlocks: [MIDDAY, EVENING],
};

/**
 * A day cell, addressed by its printed day-of-month.
 *
 * Unique within a month and ONLY within a month: `BookingMonthPicker` renders
 * the anchor month's days and pads with blank spans, so nothing here says which
 * month the "1" belongs to. Always reach a cell through `showMonthOf` or
 * `pickDay` below, which put the picker on the right month first.
 */
function dayCell(d: Date) {
  return screen.getByRole('button', { name: String(d.getDate()) });
}

/** `Month YYYY`, exactly as BookingMonthPicker prints it. */
function monthLabel(d: Date): string {
  return d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

/** How many months ahead of the current one `d` sits. */
function monthsFromToday(d: Date): number {
  return (d.getFullYear() - TODAY.getFullYear()) * 12 + (d.getMonth() - TODAY.getMonth());
}

/**
 * Puts the picker on `d`'s month, FROM WHEREVER IT IS.
 *
 * #645: this used to page forward once when `d.getMonth() !== TODAY.getMonth()`,
 * which reads the target against today and never against the month on screen.
 * That is only correct while the picker happens to be sitting on the current
 * month, so calling it twice for one next-month date paged twice. The second
 * call in "the estimate follows the plan" was meant to un-pick 1 September and
 * instead clicked 1 October, adding a fourth visit; the test then failed on a
 * price, three steps from the cause. It only bit when the third date crossed a
 * month boundary, so it was green all month and red on the 29th.
 *
 * Rewinding first is what makes this callable any number of times: "Previous
 * month" is disabled at the current month, so it is a known position that needs
 * no reading of the DOM to find.
 */
async function showMonthOf(user: ReturnType<typeof userEvent.setup>, d: Date) {
  for (let guard = 0; guard < 24; guard += 1) {
    const back = screen.getByRole('button', { name: 'Previous month' });
    if ((back as HTMLButtonElement).disabled) break;
    await user.click(back);
  }
  for (let i = 0; i < monthsFromToday(d); i += 1) {
    await user.click(screen.getByRole('button', { name: 'Next month' }));
  }
  // Named here so a paging bug fails as a paging bug, rather than surfacing
  // later as a wrong price or a mysteriously extra visit.
  expect(screen.getByText(monthLabel(d))).toBeInTheDocument();
}

/** Clicks `d`'s cell, paging to its month first. Toggles, so a second call un-picks. */
async function pickDay(user: ReturnType<typeof userEvent.setup>, d: Date) {
  await showMonthOf(user, d);
  await user.click(dayCell(d));
}

function visitMs(d: Date, hour: number, minute: number) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute).getTime();
}

const getMyKin = vi.fn<() => Promise<GetMyKinResult>>();
const getServiceCatalog = vi.fn<(kinfolkId?: string) => Promise<GetServiceCatalogResult>>();
const requestBooking = vi.fn<(req: RequestBookingArgs) => Promise<RequestBookingResult>>();
const getBusinessClosures = vi.fn<(req: GetBusinessClosuresRequest) => Promise<GetBusinessClosuresResult>>();
const getBookingPolicy = vi.fn<() => Promise<GetBookingPolicyResult>>();

const getMyBookings = vi.fn<(kinfolkId?: string) => Promise<GetMyBookingsResult>>();
// #1822 / #1862: the Kin a booking covers, and whether they can be chosen, are the server's answer.
const getHouseholdKinRoster = vi.fn<(kinfolkId?: string) => Promise<GetHouseholdKinRosterResult>>();
vi.mock('../api/portal', () => ({
  getMyKin: () => getMyKin(),
  getHouseholdKinRoster: (kinfolkId?: string) => getHouseholdKinRoster(kinfolkId),
  getMyBookings: (kinfolkId?: string) => getMyBookings(kinfolkId),
}));
vi.mock('../api/bookingApi', async () => {
  const actual = await vi.importActual<typeof import('../api/bookingApi')>('../api/bookingApi');
  return {
    ...actual,
    getServiceCatalog: (kinfolkId?: string) => getServiceCatalog(kinfolkId),
    requestBooking: (req: RequestBookingArgs) => requestBooking(req),
    getBusinessClosures: (req: GetBusinessClosuresRequest) => getBusinessClosures(req),
    getBookingPolicy: () => getBookingPolicy(),
  };
});
vi.mock('../lib/activeTribe', () => ({
  getActiveKinfolkId: () => 'fam1',
}));

/** The server's roster for the default household: the same two Kin `getMyKin` describes. */
const ROSTER = [
  { id: 'k1', name: 'Buddy', householdId: 'k1' },
  { id: 'k2', name: 'Willow', householdId: 'k2' },
];

function kin(overrides: Partial<KinDto>): KinDto {
  return {
    id: 'k1',
    name: 'Buddy',
    species: 'dog',
    breed: null,
    ageYears: 3,
    photoUrl: null,
    status: 'active',
    feedingInstructions: null,
    walkingInstructions: null,
    medications: null,
    allergies: null,
    emergencyNotes: null,
    sitterNotes: null,
    sex: null,
    weight: null,
    colorMarkings: null,
    spayedNeutered: false,
    vetInfo: null,
    staysAs: null,
    routine: null,
    trainingCommands: null,
    feedingBrand: null,
    vaccinations: null,
    ownVetClinicId: '',
    vet: null,
    ...overrides,
  };
}

const SERVICE_A = {
  id: 's1',
  name: 'Daily Visit',
  category: 'Held Down at Home',
  description: 'A full daily routine.',
  priceCents: 4200,
  priceMinCents: null,
  priceMaxCents: null,
  durationMinutes: null,
  isOvernight: false,
  iconKey: 'sun',
};
const SERVICE_B = {
  id: 's2',
  name: 'Overnight Stays',
  category: 'Held Down at Home',
  description: null,
  priceCents: 15000,
  priceMinCents: null,
  priceMaxCents: null,
  durationMinutes: null,
  isOvernight: true,
  iconKey: 'moon',
};

function renderWizard(onComplete = vi.fn(), queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const onClose = vi.fn();
  const onSignOut = vi.fn();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <BookingWizardBody onClose={onClose} onComplete={onComplete} onSignOut={onSignOut} />
    </QueryClientProvider>,
  );
  return { ...utils, onClose, onSignOut, queryClient };
}

async function goToStep2(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText('Kin on this booking');
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('Choose KinCare Duration');
}

/** #541/#543: a duration card ADDS a KinCare; tapping it twice asks for two. */
async function addKinCare(user: ReturnType<typeof userEvent.setup>, serviceName: string) {
  await user.click(screen.getByRole('button', { name: `Add ${serviceName}` }));
}

async function selectServiceAndGoToStep3(user: ReturnType<typeof userEvent.setup>, serviceName: string) {
  await goToStep2(user);
  await addKinCare(user, serviceName);
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Schedule Dates' });
}

/** Sets the time of the `n`-th KinCare (1-based), which is how step 3 labels them. */
async function setKinCareTime(
  user: ReturnType<typeof userEvent.setup>,
  n: number,
  serviceName: string,
  time: string,
) {
  const input = screen.getByLabelText(`${n}. ${serviceName}`);
  await user.clear(input);
  await user.type(input, time);
}

/**
 * Step 3 -> Review. #545: step 4 is Extra Love & Context; the Invoice Options
 * card that used to sit here is deleted, and `hasInvoiceOptions` below is the
 * assertion that keeps it deleted.
 */
async function goToReview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Next' })); // -> step 4
  await screen.findByRole('heading', { name: 'Extra Love & Context' });
  await user.click(screen.getByRole('button', { name: 'Next' })); // -> step 5
  await screen.findByRole('heading', { name: 'Review & Confirm' });
}

beforeEach(() => {
  clearSaveNotice();
  getMyBookings.mockReset();
  getMyBookings.mockResolvedValue({ liveVisit: null, upcoming: [], recent: [], envelopes: [] });
  getMyKin.mockReset();
  getServiceCatalog.mockReset();
  requestBooking.mockReset();
  getBusinessClosures.mockReset();
  getBookingPolicy.mockReset();
  // Default: the pre-time-block world. Every existing test picks clock times
  // exactly as it did before, and the tests that care set their own policy.
  getBookingPolicy.mockResolvedValue(CLOCK_ONLY_POLICY);
  getMyKin.mockResolvedValue({ kin: [kin({ id: 'k1', name: 'Buddy' }), kin({ id: 'k2', name: 'Willow', species: 'cat' })] });
  getHouseholdKinRoster.mockReset();
  getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: false });
  getServiceCatalog.mockResolvedValue({ services: [SERVICE_A, SERVICE_B] });
  requestBooking.mockResolvedValue({ batchId: 'batch-1', bookingIds: ['batch-1'], bookingId: 'batch-1', envelope: null });
  // Default: nothing closed, so every pre-existing test's dates stay pickable
  // exactly as before C1. Tests that care about a closure set their own fixture.
  getBusinessClosures.mockResolvedValue({ closures: [] });
});

describe('BookingWizard: service catalog', () => {
  it('renders every catalog service, grouped by category, with a price label', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);

    expect(screen.getByText('Daily Visit')).toBeInTheDocument();
    expect(screen.getByText('Overnight Stays')).toBeInTheDocument();
    expect(screen.getByText('Held Down at Home')).toBeInTheDocument();
    expect(screen.getByText('$150.00 / NIGHT')).toBeInTheDocument();
  });

  it('requires a KinCare before Next is enabled on step 2', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await addKinCare(user, 'Daily Visit');
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });
});

/**
 * #541 + #543. The grid used to be a radiogroup, so a second duration silently
 * replaced the first, and two KinCares in one day were unreachable entirely.
 */
describe('BookingWizard: #541/#543 more than one KinCare', () => {
  it('keeps both durations when two different ones are added', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Overnight Stays');
    expect(screen.getByRole('button', { name: 'Remove Daily Visit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Overnight Stays' })).toBeInTheDocument();
  });

  it('adds a second KinCare of the same duration when its card is tapped twice', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Daily Visit');
    expect(screen.getAllByRole('button', { name: 'Remove Daily Visit' })).toHaveLength(2);
    expect(screen.getByText('1. Daily Visit')).toBeInTheDocument();
    expect(screen.getByText('2. Daily Visit')).toBeInTheDocument();
  });

  it('removes only the KinCare that was removed, leaving its twin behind', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Daily Visit');
    await user.click(screen.getAllByRole('button', { name: 'Remove Daily Visit' })[0]!);
    expect(screen.getAllByRole('button', { name: 'Remove Daily Visit' })).toHaveLength(1);
  });

  /** #543: two KinCares on ONE day, submitted as two visits at two times. */
  it('submits two KinCare sessions on a single date, one per KinCare, at their own times', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Daily Visit');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });

    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '08:00');
    await setKinCareTime(user, 2, 'Daily Visit', '17:30');

    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));

    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.visits).toHaveLength(2);
    expect(req.visits!.map((v) => v.startTimeMs)).toEqual([visitMs(TOMORROW, 8, 0), visitMs(TOMORROW, 17, 30)]);
    expect(req.visits!.every((v) => v.serviceId === 's1')).toBe(true);
  });

  /** #541: two DIFFERENT durations, both submitted, on every chosen date. */
  it('submits one KinCare session per date per duration when two durations are chosen', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Overnight Stays');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });

    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '09:00');
    await setKinCareTime(user, 2, 'Overnight Stays', '20:00');

    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));

    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.visits).toHaveLength(2);
    expect(req.visits!.map((v) => v.serviceId)).toEqual(['s1', 's2']);
  });

  it('refuses to advance when two KinCares share a duration AND a time, saying which fix is needed', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Daily Visit');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });

    await pickDay(user, TOMORROW);
    // Both default to 09:00, which is one KinCare asked for twice.
    expect(
      await screen.findByText('Two KinCares have the same duration at the same time. Change one of the times.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await setKinCareTime(user, 2, 'Daily Visit', '17:00');
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());
  });
});

/**
 * #545: kinfolk should never see the invoice options screen.
 *
 * Deleted, not hidden: no step renders it, and the route exposes no step
 * parameter for a URL to reach it with (see router.test.tsx).
 */
describe('BookingWizard: #545 no invoice options', () => {
  it('never shows Invoice Options on any step of a full run', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    expect(screen.queryByText('Invoice Options')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Extra Love & Context' })).toBeInTheDocument();
    expect(screen.queryByText('Invoice Options')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Review & Confirm' });
    expect(screen.queryByText('Invoice Options')).not.toBeInTheDocument();
  });

  it('takes the note on step 4 and submits it, so nothing was lost with the invoice card', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Extra Love & Context' });
    await user.type(screen.getByLabelText('Extra Love & Context'), 'Gate sticks.');

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Review & Confirm' });
    // Review reads the note back rather than offering a second place to type it.
    expect(screen.getByText('Gate sticks.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    expect(requestBooking.mock.calls[0]![0].notes).toBe('Gate sticks.');
  });
});

/**
 * #546 + #547: the estimate is derived from the plan, so it moves when the
 * plan moves. On the walk that filed #546 it read $25.00 next to three visits.
 */
describe('BookingWizard: #546/#547 the estimate follows the plan', () => {
  it('multiplies by the dates: 3 KinCare sessions of a $42.00 KinCare estimate at $126.00', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    const day2 = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + 2);
    const day3 = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + 3);
    await pickDay(user, TOMORROW);
    expect(await screen.findByText('$42.00')).toBeInTheDocument();
    await pickDay(user, day2);
    expect(await screen.findByText('$84.00')).toBeInTheDocument();
    await pickDay(user, day3);
    expect(await screen.findByText('$126.00')).toBeInTheDocument();
    // ...and back down when a date is taken away again.
    await pickDay(user, day3);
    expect(await screen.findByText('$84.00')).toBeInTheDocument();
  });

  it('un-picks a next-month date on the second click, rather than paging on again', async () => {
    // #645 in one assertion. The estimate test above depends on this and reports
    // it as a wrong price three steps later; this reports it as what it is.
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    const nextMonth = new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 10);
    await pickDay(user, nextMonth);
    expect(dayCell(nextMonth)).toHaveAttribute('aria-pressed', 'true');

    await pickDay(user, nextMonth);
    expect(dayCell(nextMonth)).toHaveAttribute('aria-pressed', 'false');
  });

  it('counts both KinCares of a two-KinCare day', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Overnight Stays');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });

    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 2, 'Overnight Stays', '20:00');
    // $42.00 + $150.00 on one day.
    expect(await screen.findByText('$192.00')).toBeInTheDocument();
  });

  it('shows Not set, not a price, before any date is chosen', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    expect(screen.getAllByText('Not set').length).toBeGreaterThan(0);
    expect(screen.queryByText('$42.00')).not.toBeInTheDocument();
  });

  /** #547: "Pattern = Dates. Actually display those dates." */
  it('enumerates the chosen dates on Review, in the spec spelling, and prices them', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '09:00');
    await goToReview(user);

    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(TOMORROW);
    const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(TOMORROW);
    expect(screen.getByText(`${weekday}, ${date} at 9:00 AM`)).toBeInTheDocument();
    // Review's Est. Price row alone: since #1453 the rail is not on this step.
    expect(screen.getByText('$42.00')).toBeInTheDocument();
  });

  /**
   * #547's third complaint: Review & Confirm and the Booking Summary rail were
   * on screen together, saying the same things twice. #1300 put the rail back
   * on Review to stop a layout jump; the 2026-11-01 ruling (#1453) hides it
   * again and fixes the jump at the grid instead.
   */
  it('shows the summary rail on steps 1 to 4 and not on Review (#1453)', async () => {
    const user = userEvent.setup();
    const { container } = renderWizard();
    const cols = () => container.querySelector('.cols')!;
    await screen.findByText('Kin on this booking'); // step 1
    expect(screen.getByText('Booking summary')).toBeInTheDocument();
    expect(cols()).not.toHaveClass('cols-review');
    await goToStep2(user);
    expect(screen.getByText('Booking summary')).toBeInTheDocument();
    expect(cols()).not.toHaveClass('cols-review');
    await addKinCare(user, 'Daily Visit');
    await user.click(screen.getByRole('button', { name: 'Next' })); // -> step 3
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    expect(screen.getByText('Booking summary')).toBeInTheDocument();
    expect(cols()).not.toHaveClass('cols-review');
    await pickDay(user, TOMORROW);
    await user.click(screen.getByRole('button', { name: 'Next' })); // -> step 4
    await screen.findByRole('heading', { name: 'Extra Love & Context' });
    expect(screen.getByText('Booking summary')).toBeInTheDocument();
    expect(cols()).not.toHaveClass('cols-review');
    await user.click(screen.getByRole('button', { name: 'Next' })); // -> step 5
    await screen.findByRole('heading', { name: 'Review & Confirm' });
    expect(screen.queryByText('Booking summary')).not.toBeInTheDocument();
    expect(screen.queryByText('Estimated Price')).not.toBeInTheDocument();
    // The one-column grid is the state carrier for "full width from the first
    // paint": jsdom lays nothing out, so the class is what can be asserted.
    expect(cols()).toHaveClass('cols-review');
    // Back to step 4 brings the rail and the two tracks back together.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { name: 'Extra Love & Context' });
    expect(screen.getByText('Booking summary')).toBeInTheDocument();
    expect(cols()).not.toHaveClass('cols-review');
  });
});

/**
 * #540: step 1 used to sit next to a read-only "Booking for" card in the
 * rail that listed the same Kin -- two boxes, one choice. The card is gone;
 * these pin that it is gone AND that what only it used to show (each Kin's
 * breed/species and age) survived the move into step 1.
 */
describe('BookingWizard: #540 one Kin box', () => {
  it('has no second read-only Kin panel beside Select Kin', async () => {
    renderWizard();
    await screen.findByText('Kin on this booking');
    expect(screen.queryByText('Booking for')).not.toBeInTheDocument();
    expect(screen.queryByText('Pick which Kin to include in step 1.')).not.toBeInTheDocument();
  });

  it('still names every Kin with its breed and age, once', async () => {
    getMyKin.mockResolvedValue({
      kin: [kin({ id: 'k1', name: 'Buddy', breed: 'Labrador Retriever', ageYears: 4 })],
    });
    getHouseholdKinRoster.mockResolvedValue({ kin: [{ id: 'k1', name: 'Buddy', householdId: 'k1' }], chooseKin: false });
    renderWizard();
    await screen.findByText('Kin on this booking');
    expect(screen.getAllByText('Buddy')).toHaveLength(1);
    expect(screen.getByText('LABRADOR RETRIEVER • 4 YRS')).toBeInTheDocument();
  });

  it('shows the same detail on the tick rows once Kin can be chosen', async () => {
    getMyKin.mockResolvedValue({
      kin: [kin({ id: 'k1', name: 'Buddy', breed: 'Labrador Retriever', ageYears: 4 })],
    });
    getHouseholdKinRoster.mockResolvedValue({ kin: [{ id: 'k1', name: 'Buddy', householdId: 'k1' }], chooseKin: true });
    renderWizard();
    await screen.findByText('Select Kin');
    // Exactly one detail row per Kin: the read-only roster is not printed
    // alongside the tick rows, which would rebuild the duplication #540 is
    // about.
    expect(screen.getAllByText('LABRADOR RETRIEVER • 4 YRS')).toHaveLength(1);
  });
});

// Operator ruling 2026-11-12 (#1822, #1862): every booking covers every Kin.
// No Kin picker unless the office has switched choosing Kin on.
describe('BookingWizard: the Kin a booking covers (#1822, #1862)', () => {
  /** Walks steps 2 to 5 and submits, for a test that only cares what step 1 sent. */
  async function finishAndSubmit(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Choose KinCare Duration');
    await addKinCare(user, 'Daily Visit');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '09:00');
    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    return requestBooking.mock.calls[0]![0];
  }

  it('asks the server for the Kin of this household', async () => {
    renderWizard();
    await screen.findByText('Kin on this booking');
    expect(getHouseholdKinRoster).toHaveBeenCalledWith('fam1');
  });

  it('HAPPY, choosing off: names every Kin, offers nothing to tick, and books them all', async () => {
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Kin on this booking');
    expect(screen.getByText('Every booking covers all Kin in your home.')).toBeInTheDocument();
    expect(screen.getByText('Buddy')).toBeInTheDocument();
    expect(screen.getByText('Willow')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Choose specific Kin/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    const sent = await finishAndSubmit(user);
    expect(sent.kinIds).toEqual(['k1', 'k2']);
  });

  it('lists the Kin the server names, in its order, and leaves a memorial Kin off', async () => {
    getMyKin.mockResolvedValue({
      kin: [
        kin({ id: 'k1', name: 'Buddy' }),
        kin({ id: 'k2', name: 'Willow', species: 'cat' }),
        kin({ id: 'k3', name: 'Old Boy', status: 'noLongerWithUs' }),
      ],
    });
    // The office added Pepper and the household has no card for it yet.
    getHouseholdKinRoster.mockResolvedValue({
      kin: [
        { id: 'k2', name: 'Willow', householdId: 'k2' },
        { id: 'k1', name: 'Buddy', householdId: 'k1' },
        { id: 'flat9', name: 'Pepper', householdId: null },
      ],
      chooseKin: false,
    });
    renderWizard();
    await screen.findByText('Kin on this booking');
    const names = Array.from(document.querySelectorAll('.kinroster .kinrow b')).map((b) => b.textContent);
    expect(names).toEqual(['Willow', 'Buddy', 'Pepper']);
    expect(screen.queryByText('Old Boy')).not.toBeInTheDocument();
  });

  it('books a Kin under the id the server gave, and describes it from its own card', async () => {
    getMyKin.mockResolvedValue({
      kin: [kin({ id: 'card-1', name: 'Buddy', breed: 'Labrador Retriever', ageYears: 4 })],
    });
    // The booking stores this Kin under another id than its card's.
    getHouseholdKinRoster.mockResolvedValue({
      kin: [{ id: 'flat-1', name: 'Buddy', householdId: 'card-1' }],
      chooseKin: false,
    });
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Kin on this booking');
    expect(screen.getByText('LABRADOR RETRIEVER • 4 YRS')).toBeInTheDocument();

    const sent = await finishAndSubmit(user);
    expect(sent.kinIds).toEqual(['flat-1']);
  });

  it('HAPPY, choosing on: every Kin starts ticked and, left alone, all are booked', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: true });
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Select Kin');
    expect(screen.getByRole('checkbox', { name: /Buddy/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Willow/ })).toBeChecked();
    const rail = screen.getByText('Booking summary').closest('section')!;
    expect(rail).toHaveTextContent('All Kin in this home');

    const sent = await finishAndSubmit(user);
    expect(sent.kinIds).toEqual(['k1', 'k2']);
  });

  it('choosing on: unticking a Kin books only the Kin left ticked, and the summary names them', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: true });
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Select Kin');
    await user.click(screen.getByRole('checkbox', { name: /Buddy/ }));
    expect(screen.getByRole('checkbox', { name: /Buddy/ })).not.toBeChecked();
    const rail = screen.getByText('Booking summary').closest('section')!;
    expect(rail).toHaveTextContent('Willow');
    expect(rail).not.toHaveTextContent('All Kin in this home');

    const sent = await finishAndSubmit(user);
    expect(sent.kinIds).toEqual(['k2']);
  });

  it('choosing on: ticking the Kin back is "all Kin" again', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: true });
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Select Kin');
    await user.click(screen.getByRole('checkbox', { name: /Buddy/ }));
    await user.click(screen.getByRole('checkbox', { name: /Buddy/ }));
    const rail = screen.getByText('Booking summary').closest('section')!;
    expect(rail).toHaveTextContent('All Kin in this home');
  });

  it('SAD, choosing on: with no Kin ticked it says so and Next does nothing', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: true });
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Select Kin');
    await user.click(screen.getByRole('checkbox', { name: /Buddy/ }));
    await user.click(screen.getByRole('checkbox', { name: /Willow/ }));
    expect(screen.getByText('Tick at least one Kin to go on.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('ERROR: when the server cannot say, the wizard opens on the household\'s own Kin with nothing to tick', async () => {
    getHouseholdKinRoster.mockRejectedValue(new Error('internal'));
    getMyKin.mockResolvedValue({
      kin: [kin({ id: 'k1', name: 'Buddy' }), kin({ id: 'k3', name: 'Old Boy', status: 'noLongerWithUs' })],
    });
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Kin on this booking');
    expect(screen.getByText('Buddy')).toBeInTheDocument();
    expect(screen.queryByText('Old Boy')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    const sent = await finishAndSubmit(user);
    expect(sent.kinIds).toEqual(['k1']);
  });

  it('holds the wizard on its loading line until the server has answered, so step 1 never swaps under a thumb', async () => {
    getHouseholdKinRoster.mockReturnValue(new Promise(() => {}));
    renderWizard();
    expect(await screen.findByText('Loading the booking wizard…')).toBeInTheDocument();
    expect(screen.queryByText('Kin on this booking')).not.toBeInTheDocument();
    expect(screen.queryByText('Select Kin')).not.toBeInTheDocument();
  });
});

/**
 * #542: "my services are by time not activity". The kinfolk-facing word for
 * step 2 is KinCare Duration everywhere it is printed. Backend field names
 * (`serviceId`, `serviceName`, the `services` catalog) are untouched, and
 * the payload assertions elsewhere in this file are what hold that line.
 */
describe('BookingWizard: #542 KinCare Duration wording', () => {
  it('labels the step and the heading as KinCare Duration', async () => {
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Kin on this booking');
    // Stepper label, before anything is chosen. (The summary rail's own row is
    // "KinCare" since #541/#543 made it a list rather than one duration.)
    expect(screen.getByText('KinCare Duration')).toBeInTheDocument();
    expect(screen.queryByText('Service')).not.toBeInTheDocument();

    await goToStep2(user);
    // A group, not a radiogroup: #541 made this a multi-add control.
    expect(screen.getByRole('group', { name: 'KinCare Duration' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Choose KinCare Duration' })).toBeInTheDocument();
    expect(screen.queryByText('Choose Service')).not.toBeInTheDocument();
  });

  it('carries the wording through step 3 and the review summary', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    expect(screen.getByText('1. Daily Visit')).toBeInTheDocument();

    await pickDay(user, TOMORROW);
    await goToReview(user);
    expect(screen.queryByText('Service')).not.toBeInTheDocument();
    expect(screen.getAllByText('KinCare').length).toBeGreaterThanOrEqual(1);
  });
});

describe('BookingWizard: individual pattern', () => {
  /**
   * #544: the picker was frozen on the current month with no way out, so
   * "book ahead" was impossible -- late in a month a household had a handful
   * of days left in the entire portal.
   */
  it('books a date in a future month', async () => {
    const nextMonth = new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 10);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    await pickDay(user, nextMonth);

    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));

    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.visits).toHaveLength(1);
    expect(dateKey(new Date(req.visits![0]!.startTimeMs!))).toBe(dateKey(nextMonth));
  });

  it('will not offer a date before today', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    if (TODAY.getDate() > 1) {
      const yesterday = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - 1);
      expect(dayCell(yesterday)).toBeDisabled();
    }
    expect(dayCell(TODAY)).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  });


  it('submits exactly the tapped dates as KinCare sessions, at the chosen time, for the chosen service', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    // Individual is the default pattern; tap two future days.
    await pickDay(user, TOMORROW);
    await pickDay(user, DAY_AFTER);

    await setKinCareTime(user, 1, 'Daily Visit', '10:15');

    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));

    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.pattern).toBe('individual');
    expect(req.weeklyDays).toBeUndefined();
    expect(req.visits).toHaveLength(2);

    const expected = [visitMs(TOMORROW, 10, 15), visitMs(DAY_AFTER, 10, 15)];
    expect(req.visits!.map((v) => v.startTimeMs).sort()).toEqual(expected.sort());
    expect(req.visits!.every((v) => v.serviceId === 's1')).toBe(true);
  });
});

/**
 * C1: company holidays were stored (PR #150) but read by nothing anywhere in
 * this codebase, including here -- the portal's month picker offered every
 * date with no notion of "closed" at all. `getBusinessClosures` is the new
 * seam (portal cannot read `business_settings` directly), and
 * `requestBooking` itself refuses a closed date server-side regardless of
 * what this UI does; these pin the CLIENT half, that a household is not
 * OFFERED a doomed date in the first place.
 */
describe('BookingWizard: C1 company holidays', () => {
  it('a bookable date is disabled and cannot be selected when it is a closure', async () => {
    getBusinessClosures.mockResolvedValue({ closures: [{ date: dateKey(TODAY), name: 'Owner away' }] });
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    const closedButton = dayCell(TODAY);
    await vi.waitFor(() => expect(closedButton).toBeDisabled());

    await user.click(closedButton).catch(() => undefined); // userEvent refuses a disabled target; ignore
    expect(closedButton).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('an open date next to a closed one is still selectable', async () => {
    getBusinessClosures.mockResolvedValue({ closures: [{ date: dateKey(TODAY), name: 'Owner away' }] });
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    await vi.waitFor(() => expect(dayCell(TODAY)).toBeDisabled());
    await pickDay(user, TOMORROW);
    expect(dayCell(TOMORROW)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  /**
   * #544 + C1 together: the single closure window the wizard resolves spans
   * the whole horizon, so a closure three months out is already marked the
   * moment that month is paged to -- no second read, no unmarked month.
   */
  it('marks a closure in a month reached by paging forward', async () => {
    const twoMonthsOut = new Date(TODAY.getFullYear(), TODAY.getMonth() + 2, 15);
    getBusinessClosures.mockResolvedValue({ closures: [{ date: dateKey(twoMonthsOut), name: 'Staff retreat' }] });
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    await showMonthOf(user, twoMonthsOut);
    await vi.waitFor(() => expect(dayCell(twoMonthsOut)).toBeDisabled());
    expect(dayCell(twoMonthsOut)).toHaveAttribute('title', 'Closed: Staff retreat');
  });

  it('asks the server for a window wide enough to answer every reachable month', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await vi.waitFor(() => expect(getBusinessClosures).toHaveBeenCalled());
    const { fromDate, toDate } = getBusinessClosures.mock.calls[0]![0];
    expect(fromDate).toBe(dateKey(TODAY));
    expect(toDate).toBe(dateKey(new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + 120)));
  });

  it('a weekly-generated visit landing on a closure is refused, naming the date, before Next is allowed', async () => {
    // PICK THE CLOSURE RELATIVE TO TODAY, NOT TO THE FIRST OF THE MONTH.
    // `monthPickerDays` counts 28 days from the 1st, so `days[1]` is always the
    // 2nd of the month. That is a future date only while today IS the 1st: on
    // 2026-08-02 it resolved to today, the weekly pattern never generated it
    // (generation starts after today), and the assertion below looked for a
    // date the screen had no reason to print. Main went red at midnight for
    // that reason and for no other. The old comment reasoned carefully about
    // WEEKDAY coverage and not at all about day-of-month.
    //
    // Seven days out is generated by any weekday selection over a 4 week span,
    // and is always in the future whatever today is.
    const today = new Date();
    const closure = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
    const closedDate = dateKey(closure);
    getBusinessClosures.mockResolvedValue({ closures: [{ date: closedDate, name: 'Staff retreat' }] });
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    await user.click(screen.getByRole('radio', { name: 'Repeating Schedule' }));
    // Every weekday, so the closure date is guaranteed to be hit regardless
    // of which weekday the closure itself falls on.
    for (const label of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) {
      await user.click(screen.getByRole('button', { name: label }));
    }
    await user.click(screen.getByRole('button', { name: '4' })); // 4 weeks

    await screen.findByText(new RegExp(closedDate));
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });
});

describe('BookingWizard: weekly pattern (F35/F36 regression)', () => {
  async function switchToWeeklyAndConfigure(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('radio', { name: 'Repeating Schedule' }));
    await user.click(screen.getByRole('button', { name: 'Mon' }));
    await user.click(screen.getByRole('button', { name: 'Wed' }));
    await user.click(screen.getByRole('button', { name: '4' }));
  }

  it('submits exactly the count shown in the Step 3 preview, so preview and submit never drift', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await switchToWeeklyAndConfigure(user);

    const previewText = (await screen.findByText(/KinCare session\(s\) over 4 weeks/)).textContent ?? '';
    const shownCount = Number(/^(\d+) KinCare session/.exec(previewText)?.[1]);
    expect(Number.isNaN(shownCount)).toBe(false);
    expect(shownCount).toBeGreaterThan(0);

    await goToReview(user);

    // Review must show the SAME count as Step 3's preview.
    const reviewVisitsRow = (await screen.findAllByText(/sessions?$/)).find((el) => /^\d+ KinCare sessions?$/.test(el.textContent ?? ''));
    expect(reviewVisitsRow?.textContent).toBe(shownCount === 1 ? '1 KinCare session' : `${shownCount} KinCare sessions`);

    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));

    const req = requestBooking.mock.calls[0]![0];
    expect(req.pattern).toBe('weekly');
    expect(req.weeklyDays).toEqual([1, 3]);
    // This is the actual regression check: the submitted visit count must
    // equal the count the kinfolk was shown on Step 3, not a separately
    // re-derived number.
    expect(req.visits).toHaveLength(shownCount);
  });

  it('caps at MAX_RECURRING_VISITS with a visible warning instead of silently truncating', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    await user.click(screen.getByRole('radio', { name: 'Repeating Schedule' }));
    for (const day of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) {
      await user.click(screen.getByRole('button', { name: day }));
    }
    await user.click(screen.getByRole('button', { name: '8' })); // 7 days x 8 weeks = 56 potential, way over the cap.

    const warning = await screen.findByText(/more than we can book at once/);
    expect(warning.textContent).toContain(String(MAX_RECURRING_VISITS));

    await goToReview(user);
    expect(screen.getByText(new RegExp(`Capped at ${MAX_RECURRING_VISITS} KinCare sessions`))).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    // Never silently drop past the cap: exactly MAX_RECURRING_VISITS, not the
    // 56 potentially-requested occurrences.
    expect(req.visits).toHaveLength(MAX_RECURRING_VISITS);
  });
});

describe('BookingWizard: submit error handling', () => {
  it('surfaces a failed submit on the Review step instead of swallowing it', async () => {
    requestBooking.mockRejectedValue(new Error('Could not create booking. Try again.'));
    const onComplete = vi.fn();
    const user = userEvent.setup();
    renderWizard(onComplete);
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    await pickDay(user, TOMORROW);

    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));

    await screen.findByText('Could not create booking. Try again.');
    expect(onComplete).not.toHaveBeenCalled();
  });

  // #1382: the server refuses a time outside the weekly business hours with a
  // plain sentence. The wizard prints it as sent, in the warning line on the
  // Review step, and does not close.
  it.each([
    'That time is outside our hours on Mondays (9 AM to 5 PM). Pick a time inside them.',
    'We are closed on Sundays. Pick another day for this KinCare session.',
    '2026-11-04: That time is outside our hours on Wednesdays (9 AM to 5 PM). Pick a time inside them.',
  ])('shows the server weekly-hours refusal verbatim: %s', async (refusal) => {
    requestBooking.mockRejectedValue(new Error(refusal));
    const onComplete = vi.fn();
    const user = userEvent.setup();
    renderWizard(onComplete);
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    const line = await screen.findByText(refusal);
    expect(line).toHaveClass('wiz-warn');
    expect(onComplete).not.toHaveBeenCalled();
    // The household can fix the plan and try again.
    expect(screen.getByRole('button', { name: 'Create Booking' })).toBeEnabled();
  });
});

/**
 * Time-block booking in the wizard. Operator requirement 2026-08-24: "kinfolk
 * book within time blocks, not at a specific set time. I need to be able to
 * create these time blocks and those are what the kinfolk should be able to
 * select from when booking."
 *
 * The three switches on `business_settings` decide what step 3 offers, and
 * every one of the four combinations is pinned here — including the one where
 * a household must never see a free time field at all.
 */
describe('BookingWizard: time-block booking', () => {
  it('block only: the KinCare gets a block picker and no time field anywhere', async () => {
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    const control = await screen.findByLabelText('1. Daily Visit');
    expect(control.tagName).toBe('SELECT');
    // No free time picker survives anywhere on the step.
    expect(document.querySelectorAll('input[type="time"]')).toHaveLength(0);
    // And no mode toggle: there is nothing to choose between.
    expect(screen.queryByRole('radio', { name: 'A Specific Time' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Time Blocks' })).toBeInTheDocument();
  });

  it('offers the business blocks by name and hours, and defaults to the first', async () => {
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    const select = (await screen.findByLabelText('1. Daily Visit')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Midday (11 AM to 3 PM)',
      'Evening (5 PM to 9 PM)',
    ]);
    // A fresh KinCare lands in the first window rather than on "choose one".
    expect(select.value).toBe('midday');
  });

  it('sends the chosen block and its start time to requestBooking', async () => {
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    await user.selectOptions(await screen.findByLabelText('1. Daily Visit'), 'evening');

    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));

    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.visits).toHaveLength(1);
    expect(req.visits![0]!.timeBlockId).toBe('evening');
    expect(req.visits![0]!.startTimeMs).toBe(visitMs(TOMORROW, 17, 0));
    // The block says WHEN. The KinCare still says what it costs.
    expect(req.visits![0]!.serviceId).toBe('s1');
    expect(req.visits![0]!.priceCents).toBe(4200);
  });

  it('names the block on Review instead of a clock time the household never gave', async () => {
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    await goToReview(user);

    expect(screen.getByText(/, Midday \(11 AM to 3 PM\)/)).toBeInTheDocument();
  });

  it('two KinCares in one block are two KinCare sessions, not a duplicate', async () => {
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Overnight Stays');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    await pickDay(user, TOMORROW);

    // Both default into Midday, and both are sendable.
    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.visits).toHaveLength(2);
    expect(req.visits!.every((v) => v.timeBlockId === 'midday')).toBe(true);
  });

  it('refuses the SAME KinCare in the same block twice, in block words', async () => {
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, 'Daily Visit');
    await addKinCare(user, 'Daily Visit');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    await pickDay(user, TOMORROW);

    expect(
      await screen.findByText(
        'Two KinCares are the same duration in the same time block. Remove one, or move it to another block.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    // Moving one to the other window is what unblocks it.
    await user.selectOptions(screen.getByLabelText('2. Daily Visit'), 'evening');
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());
  });

  it('both modes: opens on defaultBookingMode and the household can switch', async () => {
    getBookingPolicy.mockResolvedValue(BOTH_MODES_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    // defaultBookingMode is TIME_BLOCK.
    expect(((await screen.findByLabelText('1. Daily Visit')) as HTMLElement).tagName).toBe('SELECT');
    await user.click(screen.getByRole('radio', { name: 'A Specific Time' }));
    await vi.waitFor(() => expect(screen.getByLabelText('1. Daily Visit')).toHaveAttribute('type', 'time'));
    await user.click(screen.getByRole('radio', { name: 'Time Blocks' }));
    await vi.waitFor(() => expect(screen.getByLabelText('1. Daily Visit').tagName).toBe('SELECT'));
  });

  it('both modes: switching back to specific time sends a clock visit with no block', async () => {
    getBookingPolicy.mockResolvedValue(BOTH_MODES_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await user.click(screen.getByRole('radio', { name: 'A Specific Time' }));
    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '10:15');

    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.visits![0]!.timeBlockId).toBeNull();
    expect(req.visits![0]!.startTimeMs).toBe(visitMs(TOMORROW, 10, 15));
  });

  it('specific only: today’s behaviour, no block picker and no mode toggle', async () => {
    getBookingPolicy.mockResolvedValue(CLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');

    expect(await screen.findByLabelText('1. Daily Visit')).toHaveAttribute('type', 'time');
    expect(screen.queryByRole('radio', { name: 'Time Blocks' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'KinCare Times' })).toBeInTheDocument();
  });

  it('#2211: a failed policy read stops the wizard with a retry, never a clock picker', async () => {
    getBookingPolicy.mockRejectedValue(new Error('unavailable'));
    const user = userEvent.setup();
    renderWizard();
    const retry = await screen.findByRole('button', { name: /Try again/ });
    expect(screen.queryByLabelText('1. Daily Visit')).toBeNull();
    expect(document.querySelector('input[type="time"]')).toBeNull();

    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    await user.click(retry);
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull());
    expect(getBookingPolicy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  /**
   * A block offers no clock, so its visit is carried on the window's first
   * minute — which on today's date is past the moment the window opens. While
   * the window is still open the household can still book it: the visit starts
   * a little after now, inside the same window. Only `Date` is faked, so the
   * clock is pinned without stalling the user-event timers.
   */
  describe('today, inside an open window', () => {
    const MIDDAY_ONLY: GetBookingPolicyResult = {
      ...BLOCK_ONLY_POLICY,
      timeBlocks: [{ id: 'midday', label: 'Midday', startTime: '11:00', endTime: '15:00', durationMinutes: 240 }],
    };
    afterEach(() => {
      vi.useRealTimers();
    });

    it('books the open window, starting the KinCare session from now', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), 12, 30));
      getBookingPolicy.mockResolvedValue(MIDDAY_ONLY);
      const user = userEvent.setup();
      renderWizard();
      await selectServiceAndGoToStep3(user, 'Daily Visit');
      await pickDay(user, TODAY);

      expect(screen.queryByText(/Pick a later block/)).not.toBeInTheDocument();
      await goToReview(user);
      await user.click(screen.getByRole('button', { name: 'Create Booking' }));
      await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
      const req = requestBooking.mock.calls[0]![0];
      expect(req.visits![0]!.timeBlockId).toBe('midday');
      expect(req.visits![0]!.startTimeMs).toBe(visitMs(TODAY, 12, 45));
    });

    it('refuses a window that has already closed, and says which control to use', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), 15, 30));
      getBookingPolicy.mockResolvedValue(MIDDAY_ONLY);
      const user = userEvent.setup();
      renderWizard();
      await selectServiceAndGoToStep3(user, 'Daily Visit');
      await pickDay(user, TODAY);

      expect(await screen.findByText(/ended or closes too soon/)).toBeInTheDocument();
      expect(screen.getByText(/Pick a later block/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    });
  });
});

/**
 * #1098: a KinCare flagged in `startTimeServiceIds` (the overnight) is asked
 * for by night only. The Auntie sets its start time when she approves it,
 * because she may have evening visits to finish first, so the wizard offers no
 * clock and no block for it, while every other KinCare in the plan keeps its
 * own control.
 */
describe('BookingWizard: a night-only KinCare (#1098)', () => {
  const OVERNIGHT = {
    ...SERVICE_B,
    id: 'Overnight',
    name: 'Overnight',
  };
  const MIDDAY_VISIT = {
    ...SERVICE_A,
    id: '60Minute',
    name: '60 Minute',
  };
  const BLOCK_ONLY_WITH_OVERNIGHT: GetBookingPolicyResult = {
    ...BLOCK_ONLY_POLICY,
    startTimeServiceIds: ['Overnight'],
  };
  beforeEach(() => {
    getServiceCatalog.mockResolvedValue({ services: [MIDDAY_VISIT, OVERNIGHT] });
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_WITH_OVERNIGHT);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it('shows the flagged KinCare no time control and the other its block', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, '60 Minute');
    await addKinCare(user, 'Overnight');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    expect(screen.getByLabelText('1. 60 Minute').tagName).toBe('SELECT');
    const overnight = screen.getByRole('group', { name: '2. Overnight' });
    expect(overnight).toHaveTextContent('Your Auntie sets the start time');
    expect(overnight.querySelector('input, select')).toBeNull();
    expect(document.querySelectorAll('input[type="time"]')).toHaveLength(0);
  });
  it('asks for the night only, sending its date and no start time, beside a Midday visit that keeps its block', async () => {
    // Pinned to 08:00 today so TOMORROW is fixed; only Date is faked.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), 8, 0));
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    await addKinCare(user, '60 Minute');
    await addKinCare(user, 'Overnight');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    await pickDay(user, TOMORROW);
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    await goToReview(user);
    expect(screen.getByText(/, Midday \(11 AM to 3 PM\)/)).toBeInTheDocument();
    expect(screen.getByText(/, start time set by your Auntie$/)).toBeInTheDocument();
    expect(screen.queryByText(/ at \d/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const visits = requestBooking.mock.calls[0]![0].visits!;
    expect(visits).toHaveLength(2);
    const midday = visits.find((v) => v.serviceId === '60Minute')!;
    const overnight = visits.find((v) => v.serviceId === 'Overnight')!;
    expect(midday.timeBlockId).toBe('midday');
    expect(midday.startTimeMs).toBe(visitMs(TOMORROW, 11, 0));
    expect(overnight).toEqual({
      date: dateKey(TOMORROW),
      endTimeMs: null,
      serviceId: 'Overnight',
      serviceName: 'Overnight',
      priceCents: OVERNIGHT.priceCents ?? OVERNIGHT.priceMinCents ?? null,
      timeBlockId: null,
    });
    expect('startTimeMs' in overnight).toBe(false);
  });
  it('a policy without the field (an older server) keeps the flagged KinCare in a block', async () => {
    getBookingPolicy.mockResolvedValue(BLOCK_ONLY_POLICY);
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Overnight');
    expect((await screen.findByLabelText('1. Overnight')).tagName).toBe('SELECT');
    expect(screen.queryByText('Your Auntie sets the start time')).toBeNull();
  });
});
/**
 * The wizard is the site where a paused read does real damage, not just a
 * misleading sentence. `kinQuery.isLoading || servicesQuery.isLoading` is false
 * while a query is PAUSED, so the gate fell through and drew the whole booking
 * form over an empty kin roster and an empty service catalog: a household could
 * work it and submit a request built on nothing it had read.
 *
 * The pause here is the real one. `onlineManager` is driven offline before
 * render and both query functions are asserted never to have run.
 */
describe('BookingWizard, signal lost with the tab open', () => {
  afterEach(() => {
    // Unmount before restoring the network, or the still-mounted wizard resumes
    // its paused queries into the next test.
    cleanup();
    onlineManager.setOnline(true);
  });
  it('refuses to open the wizard, and says the reason', () => {
    onlineManager.setOnline(false);
    renderWizard();
    expect(getMyKin).not.toHaveBeenCalled();
    expect(getServiceCatalog).not.toHaveBeenCalled();
    expect(screen.getByText(/We can.t reach your Auntie/)).toBeInTheDocument();
    expect(screen.getByText(/the booking wizard has not loaded/)).toBeInTheDocument();
    // None of the wizard itself, and above all no way to submit a booking
    // against a roster and a catalog that were never read.
    expect(screen.queryByText('Kin on this booking')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create Booking/ })).not.toBeInTheDocument();
  });
  it('does not offer a Try again that cannot try', () => {
    // refetch() on a paused query goes straight back to pause() (retryer.js
    // canStart), so a retry control here would be inert every time.
    onlineManager.setOnline(false);
    renderWizard();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });
});

/**
 * #1037, D-2026-09-28-VISIT-PRICES-ARE-BILLING: "visit prices are billing
 * information; hide them from members without billing access." The server
 * strips the price keys and says `pricesVisible: false`; the wizard must then
 * draw no price label, no estimate row and no "$0", "$NaN" or "undefined".
 */
describe('BookingWizard: #1037 visit prices are billing information', () => {
  const strip = ({ priceCents: _p, priceMinCents: _min, priceMaxCents: _max, ...rest }: ServiceDto): ServiceDto => rest;
  function assertNoMoney() {
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/\$/);
    expect(text).not.toMatch(/NaN|undefined/);
    expect(screen.queryByText(/Estimated Price|Est\. Price/)).not.toBeInTheDocument();
    expect(screen.queryByText(/confirms the final price/)).not.toBeInTheDocument();
  }
  it('asks for the catalog of the active tribe, so a multi-tribe account is answered for the right household', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    expect(getServiceCatalog).toHaveBeenCalledWith('fam1');
  });
  it('a member without billing access sees the services and no price anywhere, through Review', async () => {
    getServiceCatalog.mockResolvedValue({ services: [strip(SERVICE_A), strip(SERVICE_B)], pricesVisible: false });
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    expect(screen.getByText('Daily Visit')).toBeInTheDocument();
    expect(screen.getByText('Overnight Stays')).toBeInTheDocument();
    assertNoMoney();
    await addKinCare(user, 'Daily Visit');
    expect(document.querySelector('.slotprice')).toBeNull();
    expect(document.querySelector('.svc .pr')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '09:00');
    assertNoMoney();
    await goToReview(user);
    assertNoMoney();
    expect(screen.getAllByText('KinCare').length).toBeGreaterThan(0);
  });
  it('a member without billing access still books, sending a null price the server ignores', async () => {
    getServiceCatalog.mockResolvedValue({ services: [strip(SERVICE_A)], pricesVisible: false });
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '09:00');
    await goToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(1));
    const req = requestBooking.mock.calls[0]![0];
    expect(req.visits![0]!.priceCents).toBeNull();
  });
  it('a member with billing access (pricesVisible: true) keeps every price and the estimate', async () => {
    getServiceCatalog.mockResolvedValue({ services: [SERVICE_A, SERVICE_B], pricesVisible: true });
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    expect(screen.getByText('$150.00 / NIGHT')).toBeInTheDocument();
    await addKinCare(user, 'Daily Visit');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Schedule Dates' });
    await pickDay(user, TOMORROW);
    expect(await screen.findByText('$42.00')).toBeInTheDocument();
    expect(screen.getByText('Estimated Price')).toBeInTheDocument();
  });
});

describe('BookingWizard: #1300 / #1302 step behaviour', () => {
  it('scrolls the stepper into view on each step change, not on open', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Kin on this booking');
    expect(scroll).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Choose KinCare Duration');
    expect(scroll).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(scroll).toHaveBeenCalledTimes(2);
  });
  it('marks the current step in the step row (#1933)', async () => {
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Kin on this booking');
    const items = within(screen.getByRole('list', { name: 'Booking steps' })).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveAttribute('aria-current', 'step');
    expect(items[1]).not.toHaveAttribute('aria-current');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Choose KinCare Duration');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
  });
  it('names the chosen Kin in the summary instead of counting them', async () => {
    getHouseholdKinRoster.mockResolvedValue({
      kin: [...ROSTER, { id: 'k3', name: 'Maple', householdId: null }],
      chooseKin: true,
    });
    const user = userEvent.setup();
    renderWizard();
    await screen.findByText('Select Kin');
    await user.click(screen.getByRole('checkbox', { name: /Maple/ }));
    const rail = screen.getByText('Booking summary').closest('section')!;
    expect(rail).toHaveTextContent('Buddy, Willow');
    expect(rail).not.toHaveTextContent('2 chosen');
  });
  it('styles the note helper as a neutral hint, not an error', async () => {
    const user = userEvent.setup();
    renderWizard();
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    await setKinCareTime(user, 1, 'Daily Visit', '09:00');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const hint = await screen.findByText('This note will be highlighted for Auntie during the KinCare session.');
    expect(hint).toHaveClass('hint');
    expect(hint.getAttribute('style') ?? '').not.toMatch(/coral|red/);
  });
});

/**
 * #1281: Create Booking landed on a Schedule that said "No upcoming bookings"
 * for about five seconds, and a second press really booked twice because the
 * wizard reset its key on success. The booking now goes into the Schedule
 * cache before the move, from the record the server returns, and a booking
 * that went through is not a button to press again.
 */
describe('BookingWizard: #1281 after a successful Create Booking', () => {
  function visitDto(overrides: Partial<GetMyBookingsResultLiveVisit> = {}): GetMyBookingsResultLiveVisit {
    return {
      id: 'v-new', batchId: 'batch-1', kinfolkId: 'fam1', status: 'requested', serviceType: 'Daily Visit', serviceLabel: 'Daily Visit', serviceId: null,
      title: 'Daily Visit', startTimeMs: visitMs(TOMORROW, 9, 0), endTimeMs: null, startTimePending: false,
      requestedDate: null, timeBlockLabel: null, timeBlockStartTime: null, timeBlockEndTime: null,
      kinIds: ['k1'], kinNames: ['Buddy'], auntieDisplayName: null, auntieAvatarUrl: null,
      notes: null, requestedByUid: 'u1', createdAtMs: null, updatedAtMs: null, visitProgress: null,
      sourceBookingId: null, sessionId: null, cancelRequested: false, cancelRequestStatus: null,
      cancelRequestReason: null, cancelResponseNote: null, requestDeclinedAtMs: null, arrivedAtMs: null, rescheduleRequestStatus: null,
      rescheduleRequestedStartTimeMs: null, rescheduleRequestedEndTimeMs: null, rescheduleRequestedTimeBlockLabel: null, rescheduleRequestedTimeBlockStartTime: null, rescheduleRequestedTimeBlockEndTime: null, rescheduleRequestReason: null,
      rescheduleResponseNote: null, address: null, kinTaleId: null, invoiceId: null, ...overrides,
    };
  }
  function envelopeDto(): GetMyBookingsResultEnvelope {
    return {
      batchId: 'batch-1', envelopeStatus: 'requested', pattern: 'individual', serviceName: 'Daily Visit',
      kinIds: ['k1'], kinNames: ['Buddy'], notes: null, visitCount: 1, confirmedCount: 0, completedCount: 0,
      firstStartTimeMs: visitMs(TOMORROW, 9, 0), lastStartTimeMs: visitMs(TOMORROW, 9, 0), kinCares: [visitDto()],
    };
  }
  const EMPTY: GetMyBookingsResult = { liveVisit: null, upcoming: [], recent: [], envelopes: [] };
  async function fillToReview(user: ReturnType<typeof userEvent.setup>) {
    await selectServiceAndGoToStep3(user, 'Daily Visit');
    await pickDay(user, TOMORROW);
    await goToReview(user);
  }
  it('the new booking is in the Schedule cache when onComplete fires, with no refetch', async () => {
    requestBooking.mockResolvedValue({ batchId: 'batch-1', bookingIds: ['batch-1'], bookingId: 'batch-1', envelope: envelopeDto() });
    // The refetch never answers: what Schedule shows must not depend on it.
    getMyBookings.mockReturnValue(new Promise(() => {}));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['myBookings', 'fam1'], EMPTY);
    let seenAtComplete: GetMyBookingsResult | undefined;
    const onComplete = vi.fn(() => {
      seenAtComplete = queryClient.getQueryData<GetMyBookingsResult>(['myBookings', 'fam1']);
    });
    const user = userEvent.setup();
    renderWizard(onComplete, queryClient);
    await fillToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(seenAtComplete?.upcoming.map((v) => v.id)).toEqual(['v-new']);
    expect(seenAtComplete?.envelopes.map((e) => e.batchId)).toEqual(['batch-1']);
    expect(await screen.findByText('Booking requested', { selector: '.savenotice .tt, button' })).toBeInTheDocument();
  });
  it('a double click makes ONE call, and the button stays shut after success', async () => {
    requestBooking.mockResolvedValue({ batchId: 'batch-1', bookingIds: ['batch-1'], bookingId: 'batch-1', envelope: envelopeDto() });
    getMyBookings.mockResolvedValue(EMPTY);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['myBookings', 'fam1'], EMPTY);
    // onComplete does NOT unmount the wizard here, so the button is still
    // there to press again: the case a slow navigation produced.
    const user = userEvent.setup();
    renderWizard(vi.fn(), queryClient);
    await fillToReview(user);
    await user.dblClick(screen.getByRole('button', { name: 'Create Booking' }));
    const done = await screen.findByRole('button', { name: 'Booking requested' });
    expect(done).toBeDisabled();
    await user.click(done);
    expect(requestBooking).toHaveBeenCalledTimes(1);
  });
  it('keeps its key after an error, so the retry names the same booking', async () => {
    requestBooking.mockRejectedValueOnce(new Error('Could not create booking. Try again.'));
    requestBooking.mockResolvedValue({ batchId: 'batch-1', bookingIds: ['batch-1'], bookingId: 'batch-1', envelope: envelopeDto() });
    getMyBookings.mockResolvedValue(EMPTY);
    const user = userEvent.setup();
    renderWizard();
    await fillToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await screen.findByText('Could not create booking. Try again.');
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(requestBooking).toHaveBeenCalledTimes(2));
    const [first, second] = requestBooking.mock.calls.map((c) => c[0].idempotencyKey);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });
  it('with no record from the server, waits for a fresh list before moving on', async () => {
    requestBooking.mockResolvedValue({ batchId: 'batch-1', bookingIds: ['batch-1'], bookingId: 'batch-1', envelope: null });
    let answer!: (r: GetMyBookingsResult) => void;
    getMyBookings.mockReturnValue(new Promise((r) => { answer = r; }));
    const onComplete = vi.fn();
    const user = userEvent.setup();
    const { queryClient } = renderWizard(onComplete);
    await fillToReview(user);
    await user.click(screen.getByRole('button', { name: 'Create Booking' }));
    await vi.waitFor(() => expect(getMyBookings).toHaveBeenCalled());
    // Still pending, with its busy label, while the list loads.
    expect(screen.getByRole('button', { name: /Creating/ })).toBeDisabled();
    expect(onComplete).not.toHaveBeenCalled();
    answer({ ...EMPTY, upcoming: [visitDto()], envelopes: [envelopeDto()] });
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(queryClient.getQueryData<GetMyBookingsResult>(['myBookings', 'fam1'])?.upcoming.map((v) => v.id)).toEqual(['v-new']);
  });
});

describe('BookingWizard: warm on open (#1504)', () => {
  it('wakes requestBooking once its Kin and KinCares load, and stepping through never fires it again', async () => {
    const user = userEvent.setup();
    renderWizard();
    await goToStep2(user);
    expect(vi.mocked(warmSave).mock.calls).toEqual([['requestBooking']]);
  });
});
