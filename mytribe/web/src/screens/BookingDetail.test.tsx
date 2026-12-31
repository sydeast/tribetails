// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { auntieTileLabel, BookingDetail } from './BookingDetail';
import type { GetBookingPolicyResult, GetBusinessClosuresResult } from '../api/bookingApi';
import type {
  AddBookingNoteResult,
  GetBookingNotesResult,
  GetMyBookingsResult,
  GetMyBookingsResultLiveVisit,
  RequestBookingCancellationResult,
  RequestBookingRescheduleResult,
} from '../contracts/bookingContracts.generated';
import { warmSave } from '../lib/warmSave';
import { CallableTimeoutError } from '../lib/fns';

const mocks = vi.hoisted(() => ({
  getMyBookings: vi.fn<() => Promise<GetMyBookingsResult>>(),
  getBookingNotes: vi.fn<(kinfolkId: string, batchId: string, visitId: string) => Promise<GetBookingNotesResult>>(),
  getBookingPolicy: vi.fn<() => Promise<GetBookingPolicyResult>>(),
  getBusinessClosures: vi.fn<() => Promise<GetBusinessClosuresResult>>(),
  getMyVisits: vi.fn(),
  getMyHome: vi.fn(),
  addBookingNote: vi.fn<(kinfolkId: string, batchId: string, visitId: string, body: string) => Promise<AddBookingNoteResult>>(),
  requestBookingCancellation: vi.fn<
    (kinfolkId: string, batchId: string, visitId: string, reason?: string) => Promise<RequestBookingCancellationResult>
  >(),
  requestBookingReschedule: vi.fn<
    (
      kinfolkId: string,
      batchId: string,
      visitId: string,
      proposedStartTimeMs: number,
      reason?: string,
      timeBlockId?: string | null,
    ) => Promise<RequestBookingRescheduleResult>
  >(),
}));

vi.mock('../api/portal', () => ({
  getMyHome: () => mocks.getMyHome(),
  getMyBookings: () => mocks.getMyBookings(),
  getMyVisits: (...args: unknown[]) => mocks.getMyVisits(...args),
}));
vi.mock('../components/RouteMap', () => ({ RouteMap: () => <div data-testid="route-map" /> }));
vi.mock('../api/bookingApi', () => ({
  getBookingNotes: (kinfolkId: string, batchId: string, visitId: string) => mocks.getBookingNotes(kinfolkId, batchId, visitId),
  getBookingPolicy: () => mocks.getBookingPolicy(),
  getBusinessClosures: () => mocks.getBusinessClosures(),
  addBookingNote: (kinfolkId: string, batchId: string, visitId: string, body: string) =>
    mocks.addBookingNote(kinfolkId, batchId, visitId, body),
  requestBookingCancellation: (kinfolkId: string, batchId: string, visitId: string, reason?: string) =>
    mocks.requestBookingCancellation(kinfolkId, batchId, visitId, reason),
  requestBookingReschedule: (
    kinfolkId: string,
    batchId: string,
    visitId: string,
    proposedStartTimeMs: number,
    reason?: string,
    timeBlockId?: string | null,
  ) => mocks.requestBookingReschedule(kinfolkId, batchId, visitId, proposedStartTimeMs, reason, timeBlockId),
}));
vi.mock('../lib/activeTribe', () => ({ getActiveKinfolkId: () => 'fam1' }));
vi.mock('../lib/auth', () => ({ useSignOut: () => ({ signOut: vi.fn(), signingOut: false }) }));
vi.mock('../components/PortalNav', () => ({ PortalNav: () => null }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ visitId: 'v1' }),
  Link: ({ children, to, search, params }: { children?: ReactNode; to?: string; search?: unknown; params?: unknown }) => (
    <a href="#" data-to={to} data-search={JSON.stringify(search ?? null)} data-params={JSON.stringify(params ?? null)}>
      {children}
    </a>
  ),
}));

function booking(overrides: Partial<GetMyBookingsResultLiveVisit> = {}): GetMyBookingsResultLiveVisit {
  return {
    id: 'v1',
    batchId: 'b1',
    kinfolkId: 'fam1',
    status: 'confirmed',
    serviceType: 'Drop-in Visit',
    // #1297: the server-resolved name; follows an overridden serviceType.
    serviceLabel: overrides.serviceType ?? 'Drop-in Visit',
    serviceId: null,
    title: null,
    startTimeMs: new Date(2026, 5, 2, 8, 0).getTime(),
    endTimeMs: null,
    kinIds: ['k1'],
    kinNames: ['Miso'],
    auntieDisplayName: 'Maya',
    auntieAvatarUrl: null,
    notes: null,
    requestedByUid: 'u1',
    createdAtMs: null,
    updatedAtMs: null,
    visitProgress: null,
    sourceBookingId: null,
    sessionId: null,
    cancelRequested: false,
    cancelRequestStatus: null,
    cancelRequestReason: null,
    cancelResponseNote: null,
    requestDeclinedAtMs: null, arrivedAtMs: null,
    rescheduleRequestStatus: null,
    rescheduleRequestedStartTimeMs: null,
    rescheduleRequestedEndTimeMs: null,
    rescheduleRequestedTimeBlockLabel: null,
    rescheduleRequestedTimeBlockStartTime: null,
    rescheduleRequestedTimeBlockEndTime: null,
    rescheduleRequestReason: null,
    rescheduleResponseNote: null,
    address: null,
    kinTaleId: null,
    invoiceId: null,
    startTimePending: false,
    requestedDate: null,
    timeBlockLabel: null,
    timeBlockStartTime: null,
    timeBlockEndTime: null,
    ...overrides,
  };
}

function bookingsResult(overrides: Partial<GetMyBookingsResult> = {}): GetMyBookingsResult {
  return { liveVisit: null, upcoming: [], recent: [], envelopes: [], ...overrides };
}

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <BookingDetail />
    </QueryClientProvider>,
  );
}

const CLOCK_ONLY: GetBookingPolicyResult = {
  allowTimeBlockBooking: false,
  allowSpecificTimeBooking: true,
  defaultBookingMode: 'SPECIFIC_TIME',
  timeBlocks: [],
};
const NO_CLOSURES: GetBusinessClosuresResult = { closures: [], weeklyHours: [], timeZone: 'America/Chicago' };
beforeEach(() => {
  mocks.getMyHome.mockResolvedValue({ businessName: '' });
  mocks.getBookingNotes.mockReset();
  mocks.getBookingNotes.mockResolvedValue({ bookingNote: null, notes: [], fromBusiness: [] });
  mocks.getBookingPolicy.mockReset();
  mocks.getBookingPolicy.mockResolvedValue(CLOCK_ONLY);
  mocks.getBusinessClosures.mockReset();
  mocks.getBusinessClosures.mockResolvedValue(NO_CLOSURES);
  mocks.getMyBookings.mockReset();
  mocks.getMyVisits.mockReset();
  mocks.addBookingNote.mockReset();
  mocks.requestBookingCancellation.mockReset();
  mocks.requestBookingReschedule.mockReset();
});


/**
 * The instant at which the Chicago wall clock reads `hhmm` on `dayKey`, found
 * by search rather than by the code under test, so the assertion has its own
 * oracle for the zone arithmetic.
 */
function chicagoMs(dayKey: string, hhmm: string): number {
  const [y, m, d] = dayKey.split('-').map(Number);
  const base = Date.UTC(y!, m! - 1, d!);
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (let t = base - 14 * 3600_000; t <= base + 38 * 3600_000; t += 15 * 60_000) {
    const parts = fmt.formatToParts(new Date(t));
    const g = (k: string) => parts.find((p) => p.type === k)?.value;
    if (`${g('year')}-${g('month')}-${g('day')}` === dayKey && `${g('hour')}:${g('minute')}` === hhmm) return t;
  }
  throw new Error('no instant');
}
/** Clicks the month grid's cell for a day `daysAhead` out, paging forward when it is in the next month. */
async function pickDay(user: ReturnType<typeof userEvent.setup>, within_: HTMLElement, daysAhead = 3): Promise<string> {
  const target = new Date();
  target.setHours(0, 0, 0, 0);
  target.setDate(target.getDate() + daysAhead);
  if (target.getMonth() !== new Date().getMonth()) {
    await user.click(within(within_).getByRole('button', { name: /next month/i }));
  }
  await user.click(within(within_).getByRole('button', { name: String(target.getDate()) }));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}`;
}
async function setTime(user: ReturnType<typeof userEvent.setup>, form: HTMLElement, hhmm: string) {
  const input = await within(form).findByLabelText(/^time$/i);
  await user.clear(input);
  await user.type(input, hhmm);
}

describe('BookingDetail: lookup', () => {
  it('shows a not-found state for an unknown visitId', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult());
    renderScreen();
    expect(await screen.findByText(/couldn.t find that booking/i)).toBeInTheDocument();
  });

  it('renders the found booking’s fields', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    expect(await screen.findByRole('heading', { name: 'Drop-in Visit' })).toBeInTheDocument();
    expect(screen.getByText('Miso')).toBeInTheDocument();
    expect(screen.getByText('Maya')).toBeInTheDocument();
    expect(screen.getByText('CONFIRMED')).toBeInTheDocument();
  });

  it('#1464: keeps its own link to Messages for this KinCare session', async () => {
    // The Schedule page lost its "Message your Auntie" button; the per-booking
    // link is where a household messages about a visit, so it must stay.
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    const link = screen.getByRole('link', { name: /Message Auntie Maya/ });
    expect(link).toHaveAttribute('data-to', '/messages');
  });

  it('surfaces a getMyBookings failure via LaunchError rather than a blank page', async () => {
    mocks.getMyBookings.mockRejectedValue(new Error('network down'));
    renderScreen();
    expect(await screen.findByText(/trouble loading your tribe/i)).toBeInTheDocument();
  });
});

describe('BookingDetail: add a note', () => {
  it('happy path: saves the note with kinfolkId/batchId/visitId from the found booking and shows confirmation', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.addBookingNote.mockResolvedValue({ noteId: 'n1' });
    const user = userEvent.setup();
    renderScreen();

    const textarea = await screen.findByPlaceholderText(/vet check/i);
    await user.type(textarea, 'Please use the back door.');
    await user.click(screen.getByRole('button', { name: /Save Note/i }));

    await waitFor(() =>
      expect(mocks.addBookingNote).toHaveBeenCalledWith('fam1', 'b1', 'v1', 'Please use the back door.'),
    );
    expect(await screen.findByText(/Note saved/i)).toBeInTheDocument();
    // the draft clears after a successful save
    expect((textarea as HTMLTextAreaElement).value).toBe('');
  });

  it('negative path: the Save button stays disabled for a blank note', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    await screen.findByPlaceholderText(/vet check/i);
    expect(screen.getByRole('button', { name: /Save Note/i })).toBeDisabled();
    expect(mocks.addBookingNote).not.toHaveBeenCalled();
  });

  it('error path: surfaces the 3-hour cutoff rejection instead of swallowing it (fail loud)', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.addBookingNote.mockRejectedValue(new Error('Notes cannot be edited within 3 hours of booking start window.'));
    const user = userEvent.setup();
    renderScreen();

    const textarea = await screen.findByPlaceholderText(/vet check/i);
    await user.type(textarea, 'too late');
    await user.click(screen.getByRole('button', { name: /Save Note/i }));

    expect(await screen.findByText(/3 hours/i)).toBeInTheDocument();
    // a failed save keeps the draft so the kinfolk can retry
    expect((textarea as HTMLTextAreaElement).value).toBe('too late');
  });

  it('unauthorized path: surfaces a permission-denied rejection verbatim', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.addBookingNote.mockRejectedValue(new Error('No access.'));
    const user = userEvent.setup();
    renderScreen();

    const textarea = await screen.findByPlaceholderText(/vet check/i);
    await user.type(textarea, 'hi');
    await user.click(screen.getByRole('button', { name: /Save Note/i }));

    expect(await screen.findByText(/No access\./)).toBeInTheDocument();
  });

  it('gates the note box off a booking with no batchId (an envelope-less AuntieOS session)', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ batchId: null })] }));
    renderScreen();
    expect(await screen.findByText(/linked to a booking yet/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/vet check/i)).not.toBeInTheDocument();
  });
});

describe('BookingDetail: what the office told the household (#2030)', () => {
  // `h`:05 on Nov 2 on the business's clock (America/Chicago is UTC-6 that
  // day), so the expected rows hold on a runner in any zone.
  const at = (h: number) => Date.UTC(2026, 10, 2, h + 6, 5);
  const fromBusiness = [
    { id: 'request-declined', kind: 'requestDeclined' as const, body: 'We are full that week.', createdAtMs: at(9), authorName: 'Syd' },
    { id: 'n9', kind: 'visitNote' as const, body: 'Treats are on the shelf.', createdAtMs: at(11), authorName: null },
    { id: 'request-accepted', kind: 'requestAccepted' as const, body: 'Booked. Bring the spare key.', createdAtMs: at(15), authorName: 'Syd' },
  ];
  it('shows the accept note, the decline note and the KinCare session note, each with what it is, who wrote it and when', async () => {
    mocks.getMyHome.mockResolvedValue({ businessName: 'Test Business' });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.getBookingNotes.mockResolvedValue({ bookingNote: null, notes: [], fromBusiness });
    renderScreen();
    const card = await screen.findByTestId('business-notes');
    expect(within(card).getByText('From Test Business')).toBeInTheDocument();
    const rows = within(card).getAllByTestId('business-note').map((r) => r.textContent);
    expect(rows).toEqual([
      'Not booked · Syd · Nov 2, 9:05 AMWe are full that week.',
      // No staff name the household may see: the business is named instead.
      'Note · Test Business · Nov 2, 11:05 AMTreats are on the shelf.',
      'Booked · Syd · Nov 2, 3:05 PMBooked. Bring the spare key.',
    ]);
  });
  it("keeps the office's notes out of the household's own notes card", async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.getBookingNotes.mockResolvedValue({ bookingNote: null, notes: [], fromBusiness });
    renderScreen();
    await screen.findByTestId('business-notes');
    const own = screen.getByTestId('saved-notes');
    expect(within(own).queryByText('Booked. Bring the spare key.')).toBeNull();
    expect(within(own).getByText('Nothing yet.')).toBeInTheDocument();
  });
  it('shows the decline note on a request that was turned down', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [booking({ status: 'cancelled' })] }));
    mocks.getBookingNotes.mockResolvedValue({ bookingNote: null, notes: [], fromBusiness: [fromBusiness[0]!] });
    renderScreen();
    const card = await screen.findByTestId('business-notes');
    expect(within(card).getByText('We are full that week.')).toBeInTheDocument();
  });
  it('draws no card when the office wrote nothing, or when an older server sends no list', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.getBookingNotes.mockResolvedValue({ bookingNote: null, notes: [] } as never);
    renderScreen();
    await screen.findByTestId('saved-notes');
    await waitFor(() => expect(mocks.getBookingNotes).toHaveBeenCalled());
    expect(screen.queryByTestId('business-notes')).toBeNull();
  });
});
describe('BookingDetail: the notes you already wrote (#1283)', () => {
  it('shows the booking note and each saved note with the time it was written', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.getBookingNotes.mockResolvedValue({
      bookingNote: 'QA walk test booking - please cancel.',
      notes: [
        // #2231: 21:05 UTC is 3:05 PM in Chicago, whatever zone the device is in.
        { id: 'n1', body: 'Back door is easier.', createdAtMs: Date.UTC(2026, 10, 1, 21, 5) },
        { id: 'n2', body: 'Second note', createdAtMs: null },
      ],
      fromBusiness: [],
    });
    renderScreen();
    const card = await screen.findByTestId('saved-notes');
    expect(await within(card).findByText('QA walk test booking - please cancel.')).toBeInTheDocument();
    expect(within(card).getByText('Back door is easier.')).toBeInTheDocument();
    expect(within(card).getByText('Nov 1, 3:05 PM')).toBeInTheDocument();
    expect(within(card).getByText('Second note')).toBeInTheDocument();
    expect(mocks.getBookingNotes).toHaveBeenCalledWith('fam1', 'b1', 'v1');
  });
  it('says so when there is nothing yet', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    expect(await within(await screen.findByTestId('saved-notes')).findByText('Nothing yet.')).toBeInTheDocument();
  });
  it('lists a note right after it is saved, instead of clearing to the placeholder', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.addBookingNote.mockResolvedValue({ noteId: 'n9' });
    mocks.getBookingNotes
      .mockResolvedValueOnce({ bookingNote: null, notes: [], fromBusiness: [] })
      .mockResolvedValue({ bookingNote: null, notes: [{ id: 'n9', body: 'Please use the back door.', createdAtMs: Date.now() }], fromBusiness: [] });
    const user = userEvent.setup();
    renderScreen();
    await user.type(await screen.findByPlaceholderText(/vet check/i), 'Please use the back door.');
    await user.click(screen.getByRole('button', { name: /Save Note/i }));
    const card = await screen.findByTestId('saved-notes');
    expect(await within(card).findByText('Please use the back door.')).toBeInTheDocument();
  });
  it('offers a retry when the notes cannot be loaded', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.getBookingNotes.mockRejectedValue(new Error('down'));
    renderScreen();
    expect(await within(await screen.findByTestId('saved-notes')).findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
  it('asks for nothing on a KinCare session with no booking envelope', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ batchId: null })] }));
    renderScreen();
    await screen.findByText(/linked to a booking yet/i);
    expect(screen.queryByTestId('saved-notes')).toBeNull();
    expect(mocks.getBookingNotes).not.toHaveBeenCalled();
  });
});
describe('BookingDetail: request cancellation', () => {
  it('happy path: confirms, sends the request, and invalidates the bookings cache', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'requested' })] }));
    mocks.requestBookingCancellation.mockResolvedValue({ ok: true, visitId: 'v1', alreadyPending: false, visit: null });
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));

    await waitFor(() => expect(mocks.requestBookingCancellation).toHaveBeenCalledWith('fam1', 'b1', 'v1', ''));
    // invalidation triggers a refetch of the same query
    await waitFor(() => expect(mocks.getMyBookings).toHaveBeenCalledTimes(2));
  });

  it('sends a typed reason', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'confirmed' })] }));
    mocks.requestBookingCancellation.mockResolvedValue({ ok: true, visitId: 'v1', alreadyPending: false, visit: null });
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.type(screen.getByPlaceholderText(/optional reason/i), 'Trip got moved');
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));

    await waitFor(() =>
      expect(mocks.requestBookingCancellation).toHaveBeenCalledWith('fam1', 'b1', 'v1', 'Trip got moved'),
    );
  });

  it('"Never mind" backs out without calling the server', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'requested' })] }));
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Never mind/i }));

    expect(screen.getByRole('button', { name: /Request cancellation/i })).toBeInTheDocument();
    expect(mocks.requestBookingCancellation).not.toHaveBeenCalled();
  });

  it('error path: surfaces a rejection instead of swallowing it (fail loud)', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'requested' })] }));
    mocks.requestBookingCancellation.mockRejectedValue(
      new Error('Only an upcoming requested or confirmed visit can ask for a cancellation.'),
    );
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));

    expect(await screen.findByText(/can ask for a cancellation/i)).toBeInTheDocument();
  });

  it('unauthorized path: surfaces a permission-denied rejection verbatim', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'requested' })] }));
    mocks.requestBookingCancellation.mockRejectedValue(new Error('No access.'));
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));

    expect(await screen.findByText(/No access\./)).toBeInTheDocument();
  });

  it('shows the waiting state instead of the button while an ask is pending', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({
        upcoming: [
          booking({ status: 'confirmed', cancelRequested: true, cancelRequestStatus: 'pending' }),
        ],
      }),
    );
    renderScreen();
    // #438: the copy may now promise a queue, because there is one. Before it,
    // this banner told the household the office knew when nothing had read the
    // flag since July.
    expect(await screen.findByTestId('cancel-pending')).toHaveTextContent(/queue/i);
    expect(screen.queryByRole('button', { name: /Request cancellation/i })).not.toBeInTheDocument();
  });

  it('#438: shows the office’s reason when the cancellation was declined, and lets them ask again', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({
        upcoming: [
          booking({
            status: 'confirmed',
            cancelRequested: false,
            cancelRequestStatus: 'declined',
            cancelResponseNote: 'Inside the 48-hour window.',
          }),
        ],
      }),
    );
    renderScreen();
    const declined = await screen.findByTestId('cancel-declined');
    expect(declined).toHaveTextContent(/keeping this KinCare session/i);
    expect(declined).toHaveTextContent('Inside the 48-hour window.');
    expect(screen.getByRole('button', { name: /Ask again/i })).toBeInTheDocument();
  });

  it('#1381: names the business from settings in the declined answers, and falls back to "Your Auntie" when unset', async () => {
    mocks.getMyHome.mockResolvedValue({ businessName: 'Test Business' });
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({
        upcoming: [booking({ status: 'confirmed', cancelRequested: false, cancelRequestStatus: 'declined' })],
      }),
    );
    const named = renderScreen();
    await waitFor(() =>
      expect(screen.getByTestId('cancel-declined')).toHaveTextContent('Test Business is keeping this KinCare session on the books.'),
    );
    expect(screen.getByTestId('cancel-declined')).not.toHaveTextContent(/Tribe Tails/);
    named.unmount();
    mocks.getMyHome.mockResolvedValue({ businessName: '' });
    renderScreen();
    expect(await screen.findByTestId('cancel-declined')).toHaveTextContent('Your Auntie is keeping this KinCare session on the books.');
  });
  it('#438: says the KinCare session is cancelled once the office accepted', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({
        recent: [
          booking({
            status: 'cancelled',
            cancelRequested: false,
            cancelRequestStatus: 'accepted',
            cancelResponseNote: 'No charge for this one.',
          }),
        ],
      }),
    );
    renderScreen();
    const accepted = await screen.findByTestId('cancel-accepted');
    expect(accepted).toHaveTextContent(/this KinCare session is cancelled/i);
    expect(accepted).toHaveTextContent('No charge for this one.');
    expect(screen.queryByRole('button', { name: /Request cancellation/i })).not.toBeInTheDocument();
  });

  it('does not offer cancellation for a completed visit', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [booking({ status: 'completed' })] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    expect(screen.queryByRole('button', { name: /Request cancellation/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('cancel-pending')).not.toBeInTheDocument();
  });

  it('does not offer cancellation for a booking with no batchId', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({ upcoming: [booking({ status: 'requested', batchId: null })] }),
    );
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    expect(screen.queryByRole('button', { name: /Request cancellation/i })).not.toBeInTheDocument();
  });
});

describe('BookingDetail: status timeline', () => {
  // The "This booking" card also renders the status as plain text (e.g. "In
  // progress"), so timeline-step assertions are scoped to the timeline
  // section itself rather than matching against the whole screen.
  async function findTimeline() {
    const heading = await screen.findByText('Status timeline');
    return within(heading.closest('section') as HTMLElement);
  }

  it('shows En route as its own step, ahead of In progress, for an enRoute booking', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'enRoute' })] }));
    renderScreen();
    const timeline = await findTimeline();
    expect(timeline.getByText('En route')).toBeInTheDocument();
    expect(timeline.getByText('In progress')).toBeInTheDocument();
  });

  it('marks En route done and In progress current once the KinCare session is active', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'active' })] }));
    renderScreen();
    const timeline = await findTimeline();
    const enRouteStep = timeline.getByText('En route').closest('.tl-step');
    const inProgressStep = timeline.getByText('In progress').closest('.tl-step');
    expect(enRouteStep).toHaveClass('done');
    expect(inProgressStep).toHaveClass('now');
  });

  it('still renders no timeline for a cancelled booking', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'cancelled' })] }));
    renderScreen();
    expect(await screen.findByText('CANCELLED')).toBeInTheDocument();
    expect(screen.queryByText('Status timeline')).not.toBeInTheDocument();
    expect(screen.queryByText('En route')).not.toBeInTheDocument();
  });
});
/**
 * "Reschedule visit" (#399 item 2).
 *
 * It was a `<span class="btn ghost block navlink-inert" title="Coming soon">`:
 * a control that looked like a button, could not be focused or pressed, and had
 * no callable behind it. A client could ask for a cancellation but never
 * propose a new time. These assert the control is real, that it PROPOSES rather
 * than moves, and that every state of the answer is rendered.
 */
describe('BookingDetail: reschedule request', () => {
  it('offers a real button, not the inert span it replaced', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    const button = await screen.findByRole('button', { name: /reschedule KinCare/i });
    expect(button).toBeEnabled();
  });
  it('uses the booking wizard\'s day grid, not a raw date-time input (#1284)', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    expect(await within(form).findByRole('button', { name: /previous month/i })).toBeInTheDocument();
    expect(form.querySelector('input[type="datetime-local"]')).toBeNull();
    // Nothing to send until a day is picked.
    expect(within(form).getByRole('button', { name: /send this time to your auntie/i })).toBeDisabled();
  });
  it('shows a loading cue while the days and times load', async () => {
    mocks.getBusinessClosures.mockReturnValue(new Promise(() => {}));
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    expect(await screen.findByText(/loading the days and times you can pick/i)).toBeInTheDocument();
  });
  it('sends the chosen day and time on the Chicago clock, with the reason, and never touches the KinCare session itself', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingReschedule.mockResolvedValue({
      ok: true,
      visitId: 'v1',
      proposedStartTimeMs: 0,
      proposedEndTimeMs: null,
      visit: null,
    });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    const day = await pickDay(user, form);
    await setTime(user, form, '1030');
    await user.type(within(form).getByPlaceholderText(/why the change/i), 'Flight moved');
    await user.click(within(form).getByRole('button', { name: /send this time to your auntie/i }));
    await waitFor(() =>
      expect(mocks.requestBookingReschedule).toHaveBeenCalledWith('fam1', 'b1', 'v1', chicagoMs(day, '10:30'), 'Flight moved', null),
    );
  });
  it('greys out a closed weekday and a company closure in the day grid', async () => {
    // #2851: closed weekdays are only marked from today on, in today's month.
    // On the real clock this failed whenever the closure landed on the month's
    // last Sunday (2026-11-27) or in the next month. Pin today to Wednesday
    // 2026-05-20: the closure is Friday the 22nd and Sundays 24 and 31 follow.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 20, 12, 0));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const closed = new Date();
    closed.setDate(closed.getDate() + 2);
    const pad = (n: number) => String(n).padStart(2, '0');
    const closedKey = `${closed.getFullYear()}-${pad(closed.getMonth() + 1)}-${pad(closed.getDate())}`;
    mocks.getBusinessClosures.mockResolvedValue({
      closures: [{ date: closedKey, name: 'Owner away' }],
      weeklyHours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: weekday !== 0, startTime: weekday !== 0 ? '09:00' : null, endTime: weekday !== 0 ? '17:00' : null })),
      timeZone: 'America/Chicago',
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    await within(form).findByRole('button', { name: /previous month/i });
    const closedButtons = form.querySelectorAll('.mp-day.is-closed');
    const titles = Array.from(closedButtons).map((b) => b.getAttribute('title') ?? '');
    expect(titles).toContain('Closed: Owner away');
    expect(titles.some((t) => t.includes('Closed: Sundays'))).toBe(true);
  });
  it('refuses a clock time outside that weekday\'s hours, before the callable is reached', async () => {
    mocks.getBusinessClosures.mockResolvedValue({
      closures: [],
      weeklyHours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: true, startTime: '09:00', endTime: '17:00' })),
      timeZone: 'America/Chicago',
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    await pickDay(user, form);
    await setTime(user, form, '0200');
    expect(await within(form).findByText(/we are open 9 AM to 5 PM/i)).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: /send this time to your auntie/i })).toBeDisabled();
    expect(mocks.requestBookingReschedule).not.toHaveBeenCalled();
  });
  it('offers the business\'s time blocks when it books by block, and sends the block id', async () => {
    mocks.getBookingPolicy.mockResolvedValue({
      allowTimeBlockBooking: true,
      allowSpecificTimeBooking: false,
      defaultBookingMode: 'TIME_BLOCK',
      timeBlocks: [
        { id: 'morning', label: 'Morning', startTime: '08:00', endTime: '12:00', durationMinutes: 240 },
        { id: 'afternoon', label: 'Afternoon', startTime: '12:00', endTime: '17:00', durationMinutes: 300 },
      ],
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingReschedule.mockResolvedValue({ ok: true, visitId: 'v1', proposedStartTimeMs: 0, proposedEndTimeMs: null, visit: null });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    const day = await pickDay(user, form);
    expect(within(form).queryByLabelText(/^time$/i)).toBeNull();
    await user.selectOptions(await within(form).findByLabelText(/time block/i), 'afternoon');
    await user.click(within(form).getByRole('button', { name: /send this time to your auntie/i }));
    await waitFor(() =>
      expect(mocks.requestBookingReschedule).toHaveBeenCalledWith('fam1', 'b1', 'v1', chicagoMs(day, '12:00'), '', 'afternoon'),
    );
  });
  it("shows the server's own words when the request is refused", async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingReschedule.mockRejectedValue(
      new Error('Only a requested or confirmed visit can ask for a new time.'),
    );
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    await pickDay(user, form);
    await user.click(within(form).getByRole('button', { name: /send this time to your auntie/i }));
    expect(
      await screen.findByText(/only a requested or confirmed visit can ask for a new time/i),
    ).toBeInTheDocument();
  });
  it('renders the waiting state and hides the control while a request is pending', async () => {
    const pending = booking({
      rescheduleRequestStatus: 'pending',
      rescheduleRequestedStartTimeMs: new Date(2026, 8, 1, 15, 0).getTime(),
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [pending] }));
    renderScreen();
    const banner = await screen.findByTestId('reschedule-pending');
    expect(banner.textContent).toMatch(/new time requested/i);
    expect(screen.queryByRole('button', { name: /reschedule KinCare/i })).toBeNull();
  });
  it('#1863: in Time Blocks mode the asked-for time reads as its window, never a clock', async () => {
    const pending = booking({
      rescheduleRequestStatus: 'pending',
      rescheduleRequestedStartTimeMs: new Date(2026, 8, 1, 16, 0).getTime(),
      rescheduleRequestedTimeBlockLabel: 'Evening',
      rescheduleRequestedTimeBlockStartTime: '16:00',
      rescheduleRequestedTimeBlockEndTime: '19:00',
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [pending] }));
    renderScreen();
    const banner = await screen.findByTestId('reschedule-pending');
    expect(banner.textContent).toContain('New time requested for Tue, Evening (4 PM to 7 PM).');
    expect(banner.textContent).not.toMatch(/4:00 PM/);
  });
  it('#1863: in Exact times mode the asked-for time reads as the clock', async () => {
    const pending = booking({
      rescheduleRequestStatus: 'pending',
      rescheduleRequestedStartTimeMs: new Date(2026, 8, 1, 16, 0).getTime(),
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [pending] }));
    renderScreen();
    const banner = await screen.findByTestId('reschedule-pending');
    expect(banner.textContent).toContain('New time requested for Tue, 4:00 PM.');
  });
  it('#1299: offers no cancellation while a new time is waiting, and says when it will', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({ upcoming: [booking({ rescheduleRequestStatus: 'pending' })] }),
    );
    renderScreen();
    await screen.findByTestId('reschedule-pending');
    expect(screen.queryByRole('button', { name: /request cancellation/i })).toBeNull();
    expect(screen.getByTestId('cancel-held').textContent).toMatch(/once your Auntie answers your new time/i);
  });
  it('#1299: offers no new time while a cancellation is waiting', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({ upcoming: [booking({ cancelRequested: true, cancelRequestStatus: 'pending' })] }),
    );
    renderScreen();
    await screen.findByTestId('cancel-pending');
    expect(screen.queryByRole('button', { name: /reschedule KinCare/i })).toBeNull();
  });
  it('#1298: a requested visit shows REQUESTED in the badge and a clock, not a green check, on the Status tile', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'requested' })] }));
    renderScreen();
    await screen.findByText('REQUESTED');
    expect(screen.queryByText('\u2705')).toBeNull();
    expect(screen.getByText('\u{1F552}')).toBeInTheDocument();
  });
  it('renders the accepted answer', async () => {
    const accepted = booking({
      rescheduleRequestStatus: 'accepted',
      rescheduleRequestedStartTimeMs: new Date(2026, 8, 1, 15, 0).getTime(),
      rescheduleResponseNote: 'See you then.',
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [accepted] }));
    renderScreen();
    const banner = await screen.findByTestId('reschedule-accepted');
    expect(banner.textContent).toMatch(/accepted/i);
    expect(banner.textContent).toMatch(/see you then/i);
  });
  it('renders a declined answer with the reason, and lets the household try again', async () => {
    const declined = booking({
      rescheduleRequestStatus: 'declined',
      rescheduleRequestedStartTimeMs: new Date(2026, 8, 1, 15, 0).getTime(),
      rescheduleResponseNote: 'That morning is fully booked.',
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [declined] }));
    renderScreen();
    const banner = await screen.findByTestId('reschedule-declined');
    expect(banner.textContent).toMatch(/that morning is fully booked/i);
    expect(screen.getByRole('button', { name: /reschedule KinCare/i })).toBeEnabled();
  });
  it('#1920: drops the answer to a new-time ask once the booking is cancelled', async () => {
    const cancelled = booking({
      status: 'cancelled',
      rescheduleRequestStatus: 'declined',
      rescheduleRequestedStartTimeMs: new Date(2026, 8, 1, 15, 0).getTime(),
    });
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [cancelled] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    expect(screen.queryByTestId('reschedule-declined')).toBeNull();
    expect(screen.queryByText(/could not take/)).toBeNull();
  });
  it('#1920: drops an accepted answer too once the booking is cancelled', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({ recent: [booking({ status: 'cancelled', rescheduleRequestStatus: 'accepted' })] }),
    );
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    expect(screen.queryByTestId('reschedule-accepted')).toBeNull();
  });
  it('offers no reschedule control on a KinCare session with no booking envelope', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ batchId: null })] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    expect(screen.queryByRole('button', { name: /reschedule KinCare/i })).toBeNull();
  });
  it('offers no reschedule control on a completed visit', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [booking({ status: 'completed' })] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    expect(screen.queryByRole('button', { name: /reschedule KinCare/i })).toBeNull();
  });
});

/**
 * #1098: the overnight's start time is the Auntie's to set, and
 * `requestBookingReschedule` refuses a visit that has none yet. So the
 * household is not offered a control that can only fail; cancelling stays.
 */
describe('BookingDetail: a KinCare session whose start time the Auntie sets (#1098)', () => {
  const pending = () =>
    booking({ serviceType: 'Overnight', startTimeMs: null, startTimePending: true, requestedDate: '2026-10-09', status: 'requested' });
  it('shows the night and who sets the start, never "Time to be confirmed"', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [pending()] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Overnight' });
    expect(screen.getAllByText('Fri night · Start time set by your Auntie').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Time to be confirmed|TBD|Invalid Date|12:00 AM/)).toBeNull();
    expect(screen.getByText('Oct')).toBeInTheDocument();
    expect(screen.getByText('09')).toBeInTheDocument();
  });
  it('hides Reschedule with the reason, and keeps cancellation', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [pending()] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Overnight' });
    expect(screen.queryByRole('button', { name: /reschedule KinCare/i })).toBeNull();
    expect(screen.getByText('Your Auntie has not set the start time yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Request cancellation/i })).toBeEnabled();
  });
  it('offers Reschedule again once the start time is set', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({ upcoming: [booking({ startTimePending: false, requestedDate: '2026-10-09' })] }),
    );
    renderScreen();
    expect(await screen.findByRole('button', { name: /reschedule KinCare/i })).toBeEnabled();
    expect(screen.queryByText('Your Auntie has not set the start time yet.')).toBeNull();
  });
});
/**
 * #1281: the panel closed on success and the visit kept its pre-ask look for
 * 10s+ until the refetch landed. The server now returns the visit as stored,
 * and it is on screen the moment the call resolves, refetch or no refetch.
 */
describe('BookingDetail: #2211 a failed booking policy read', () => {
  it('shows an error with a retry in the reschedule form, never a clock picker', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.getBookingPolicy.mockRejectedValue(new Error('unavailable'));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    const alert = await within(form).findByTestId('reschedule-policy-error');
    expect(alert).toHaveTextContent('We could not load the times you can pick.');
    expect(within(form).queryByTestId('reschedule-picker')).toBeNull();
    expect(form.querySelector('input[type="time"]')).toBeNull();
    mocks.getBookingPolicy.mockResolvedValue(CLOCK_ONLY);
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(form).findByTestId('reschedule-picker')).toBeInTheDocument();
  });
});
describe('BookingDetail: #1281 the ask shows the moment it resolves', () => {
  it('reschedule: "New time requested" is drawn from the returned visit, with the refetch still out', async () => {
    const ms = Date.now() + 3 * 24 * 60 * 60 * 1000;
    mocks.getMyBookings.mockResolvedValueOnce(bookingsResult({ upcoming: [booking()] }));
    // Every later read hangs, so only the cache write can explain the banner.
    mocks.getMyBookings.mockReturnValue(new Promise(() => {}));
    mocks.requestBookingReschedule.mockResolvedValue({
      ok: true,
      visitId: 'v1',
      proposedStartTimeMs: ms,
      proposedEndTimeMs: null,
      visit: booking({ rescheduleRequestStatus: 'pending', rescheduleRequestedStartTimeMs: ms }),
    });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    await pickDay(user, form);
    await user.click(within(form).getByRole('button', { name: /send this time to your auntie/i }));
    expect(await screen.findByText(/New time requested/)).toBeInTheDocument();
    expect(screen.queryByTestId('reschedule-form')).not.toBeInTheDocument();
    expect(mocks.requestBookingReschedule).toHaveBeenCalledTimes(1);
  });
  it('cancel: "Cancellation requested" is drawn from the returned visit, with the refetch still out', async () => {
    mocks.getMyBookings.mockResolvedValueOnce(bookingsResult({ upcoming: [booking()] }));
    mocks.getMyBookings.mockReturnValue(new Promise(() => {}));
    mocks.requestBookingCancellation.mockResolvedValue({
      ok: true,
      visitId: 'v1',
      alreadyPending: false,
      visit: booking({ cancelRequested: true, cancelRequestStatus: 'pending' }),
    });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));
    expect(await screen.findByText(/Cancellation requested/)).toBeInTheDocument();
    expect(mocks.requestBookingCancellation).toHaveBeenCalledTimes(1);
  });
  it('with no visit in the reply, stays on "Sending…" until the fresh list arrives', async () => {
    let answer!: (r: GetMyBookingsResult) => void;
    mocks.getMyBookings.mockResolvedValueOnce(bookingsResult({ upcoming: [booking()] }));
    mocks.getMyBookings.mockReturnValue(new Promise((r) => { answer = r; }));
    mocks.requestBookingCancellation.mockResolvedValue({ ok: true, visitId: 'v1', alreadyPending: false, visit: null });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));
    await waitFor(() => expect(mocks.getMyBookings).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: /Sending/ })).toBeDisabled();
    answer(bookingsResult({ upcoming: [booking({ cancelRequested: true, cancelRequestStatus: 'pending' })] }));
    expect(await screen.findByText(/Cancellation requested/)).toBeInTheDocument();
  });
});

describe('BookingDetail: a KinCare session that is over (#1285, #1303)', () => {
  const done = (overrides: Partial<GetMyBookingsResultLiveVisit> = {}) =>
    booking({
      status: 'completed',
      sessionId: 'sess-1',
      address: '12 Elm St, Austin TX',
      kinTaleId: 'tale-9',
      invoiceId: 'inv-3',
      ...overrides,
    });
  it('#1285: has no before-the-visit note box on a completed visit', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done()] }));
    mocks.getMyVisits.mockResolvedValue({ visits: [] });
    renderScreen();
    await screen.findByText('COMPLETED', { selector: '.chip' });
    expect(screen.queryByText(/Leave a note for/)).toBeNull();
    expect(screen.queryByText(/before this visit/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /save note/i })).toBeNull();
  });

  it('#1836: a completed visit the office worked itself reads "Your Auntie", never "Not yet assigned"', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done({ auntieDisplayName: null })] }));
    mocks.getMyVisits.mockResolvedValue({ visits: [] });
    renderScreen();
    await screen.findByText('COMPLETED', { selector: '.chip' });
    expect(screen.getByText('Your Auntie')).toBeInTheDocument();
    expect(screen.queryByText('Not yet assigned')).toBeNull();
    expect(screen.getByRole('link', { name: /Read the KinTale/ })).toBeInTheDocument();
    expect(screen.queryByText(/Nothing has been sent/)).toBeNull();
  });

  it('#1285: or on a cancelled one', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done({ status: 'cancelled' })] }));
    renderScreen();
    await screen.findByText('CANCELLED', { selector: '.chip' });
    expect(screen.queryByText(/Leave a note for/)).toBeNull();
    expect(screen.queryByTestId('after-visit')).toBeNull();
  });
  it('#1285: still offers the note box on an upcoming visit', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    expect(await screen.findByText(/Leave a note for/)).toBeInTheDocument();
  });
  it('#1303: every step of a completed visit is a check, including the last, and none is a number', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done()] }));
    mocks.getMyVisits.mockResolvedValue({ visits: [] });
    const { container } = renderScreen();
    await screen.findByText('COMPLETED', { selector: '.chip' });
    const dots = [...container.querySelectorAll('.tl-dot')].map((d) => d.textContent);
    expect(dots).toEqual(['✓', '✓', '✓', '✓', '✓']);
  });
  it('#1303: a confirmed visit still counts its upcoming steps', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    const { container } = renderScreen();
    await screen.findByText('CONFIRMED');
    expect([...container.querySelectorAll('.tl-dot')].map((d) => d.textContent)).toEqual(['✓', '2', '3', '4', '5']);
  });
  it('#1303: shows the address under When and where', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done()] }));
    mocks.getMyVisits.mockResolvedValue({ visits: [] });
    renderScreen();
    expect((await screen.findByTestId('visit-address')).textContent).toContain('12 Elm St, Austin TX');
  });
  it('#1303: says nothing about an address that is not on file', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done({ address: null })] }));
    mocks.getMyVisits.mockResolvedValue({ visits: [] });
    renderScreen();
    await screen.findByText('COMPLETED', { selector: '.chip' });
    expect(screen.queryByTestId('visit-address')).toBeNull();
  });
  it('#1303: links to the KinTale and the invoice', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done()] }));
    mocks.getMyVisits.mockResolvedValue({ visits: [] });
    renderScreen();
    const tale = await screen.findByRole('link', { name: /Read the KinTale/ });
    expect(tale).toHaveAttribute('data-to', '/kintales');
    expect(tale).toHaveAttribute('data-search', JSON.stringify({ tale: 'tale-9' }));
    const invoice = screen.getByRole('link', { name: /See the invoice/ });
    expect(invoice).toHaveAttribute('data-to', '/invoices/$invoiceId');
    expect(invoice).toHaveAttribute('data-params', JSON.stringify({ invoiceId: 'inv-3' }));
  });
  it('#1303: offers no link to a record that does not exist', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done({ kinTaleId: null, invoiceId: null })] }));
    mocks.getMyVisits.mockResolvedValue({ visits: [] });
    renderScreen();
    expect(await screen.findByText(/Nothing has been sent for this KinCare session yet/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /KinTale|invoice/ })).toBeNull();
  });
  it('#1303: shows the KinCare replay when the session recorded a route', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done()] }));
    mocks.getMyVisits.mockResolvedValue({
      visits: [{ id: 'sess-1', status: 'COMPLETED', gpsSummary: { route: [{ lat: 1, lng: 2 }], distanceMeters: 900, durationSeconds: 600 } }],
    });
    renderScreen();
    expect(await screen.findByTestId('route-map')).toBeInTheDocument();
    expect(screen.getByText('KinCare Replay')).toBeInTheDocument();
  });
  it('#1303: a replay lookup that fails drops the replay and nothing else', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [done()] }));
    mocks.getMyVisits.mockRejectedValue(new Error('nope'));
    renderScreen();
    expect(await screen.findByRole('link', { name: /Read the KinTale/ })).toBeInTheDocument();
    expect(screen.queryByTestId('route-map')).toBeNull();
  });
});
describe('BookingDetail: back to the tab the KinCare session lives in (#1304)', () => {
  it('names Past KinCare from a completed visit and the default tab from an upcoming one', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [booking({ status: 'completed' })] }));
    const { unmount } = renderScreen();
    expect(await screen.findByRole('link', { name: /Back to Schedule/ })).toHaveAttribute('data-search', JSON.stringify({ tab: 'past' }));
    unmount();
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    expect(await screen.findByRole('link', { name: /Back to Schedule/ })).toHaveAttribute('data-search', JSON.stringify({}));
  });
});

describe('BookingDetail: warm on open (#1504)', () => {
  it('wakes addBookingNote once for a KinCare session that can still take a note', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    await waitFor(() => expect(vi.mocked(warmSave).mock.calls).toEqual([['addBookingNote']]));
  });
  it('wakes nothing for a finished visit, which has no note box', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'cancelled' })] }));
    renderScreen();
    await screen.findByRole('heading', { name: 'Drop-in Visit' });
    expect(warmSave).not.toHaveBeenCalled();
  });
});

/**
 * #1919: the send took over 20 seconds, the page said it may not have gone
 * through, and a reload showed the new time on file. #1281 covered the reply
 * that arrives; these cover the reply that does not.
 */
describe('BookingDetail: a send that got no answer (#1919)', () => {
  it('reschedule: looks before saying anything, and closes as sent when the new time is on file', async () => {
    mocks.getMyBookings.mockResolvedValueOnce(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingReschedule.mockImplementation(async (_k, _b, _v, startMs) => {
      // The server saved it; only the reply was lost.
      mocks.getMyBookings.mockResolvedValue(
        bookingsResult({
          upcoming: [booking({ rescheduleRequestStatus: 'pending', rescheduleRequestedStartTimeMs: startMs })],
        }),
      );
      throw new CallableTimeoutError('requestBookingReschedule');
    });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    await pickDay(user, form);
    await user.click(within(form).getByRole('button', { name: /send this time to your auntie/i }));
    expect(await screen.findByText(/New time requested/)).toBeInTheDocument();
    expect(screen.queryByTestId('reschedule-form')).not.toBeInTheDocument();
    expect(screen.queryByText(/No answer came back/)).not.toBeInTheDocument();
    expect(mocks.requestBookingReschedule).toHaveBeenCalledTimes(1);
  });

  it('reschedule: says so in plain words, with no function name, when the time is not on file', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingReschedule.mockRejectedValue(new CallableTimeoutError('requestBookingReschedule'));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    await pickDay(user, form);
    await user.click(within(form).getByRole('button', { name: /send this time to your auntie/i }));
    expect(await within(form).findByText(/No answer came back within 20 seconds/)).toBeInTheDocument();
    expect(form.textContent).not.toMatch(/requestBookingReschedule|Tribe Tails/);
    // It looked before it spoke: the first read, then the check.
    expect(mocks.getMyBookings).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('reschedule-form')).toBeInTheDocument();
  });

  it('reschedule: any other refusal is shown as it arrives, with no extra read', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingReschedule.mockRejectedValue(new Error('Only a requested or confirmed visit can ask for a new time.'));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /reschedule KinCare/i }));
    const form = await screen.findByTestId('reschedule-form');
    await pickDay(user, form);
    await user.click(within(form).getByRole('button', { name: /send this time to your auntie/i }));
    expect(await screen.findByText(/only a requested or confirmed visit can ask for a new time/i)).toBeInTheDocument();
    expect(mocks.getMyBookings).toHaveBeenCalledTimes(1);
  });

  it('cancel: closes as sent when the cancellation is on file after no answer', async () => {
    mocks.getMyBookings.mockResolvedValueOnce(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingCancellation.mockImplementation(async () => {
      mocks.getMyBookings.mockResolvedValue(
        bookingsResult({ upcoming: [booking({ cancelRequested: true, cancelRequestStatus: 'pending' })] }),
      );
      throw new CallableTimeoutError('requestBookingCancellation');
    });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));
    expect(await screen.findByText(/Cancellation requested/)).toBeInTheDocument();
    expect(screen.queryByText(/No answer came back/)).not.toBeInTheDocument();
  });

  it('cancel: never reads as sent when the cancellation is not on file', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking()] }));
    mocks.requestBookingCancellation.mockRejectedValue(new CallableTimeoutError('requestBookingCancellation'));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /Request cancellation/i }));
    await user.click(screen.getByRole('button', { name: /Yes, request cancellation/i }));
    expect(await screen.findByText(/No answer came back within \d+ seconds/)).toBeInTheDocument();
    expect(screen.queryByText(/Cancellation requested/)).not.toBeInTheDocument();
    // It looked before it spoke: the first read, then the check.
    expect(mocks.getMyBookings).toHaveBeenCalledTimes(2);
  });
});

describe('BookingDetail: an assigned Auntie with no name (#1870)', () => {
  it('reads Your Auntie on an upcoming visit, never Not yet assigned', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({ upcoming: [booking({ status: 'confirmed', auntieDisplayName: null, auntieAssigned: true })] }),
    );
    renderScreen();
    expect(await screen.findByText('Your Auntie')).toBeInTheDocument();
    expect(screen.queryByText('Not yet assigned')).not.toBeInTheDocument();
  });

  it('still reads Not yet assigned when nobody is assigned, and on an answer with no flag', async () => {
    mocks.getMyBookings.mockResolvedValue(
      bookingsResult({ upcoming: [booking({ status: 'confirmed', auntieDisplayName: null })] }),
    );
    renderScreen();
    expect(await screen.findByText('Not yet assigned')).toBeInTheDocument();
  });

  it('keeps the name, and the words for a declined or cancelled visit', () => {
    expect(auntieTileLabel('Maya', 'confirmed', true)).toBe('Maya');
    expect(auntieTileLabel(null, 'requested', true)).toBe('Your Auntie');
    expect(auntieTileLabel('  ', 'enRoute', true)).toBe('Your Auntie');
    expect(auntieTileLabel(null, 'declined', true)).toBe('Not assigned');
    expect(auntieTileLabel(null, 'cancelled', true)).toBe('Not yet assigned');
    expect(auntieTileLabel(null, 'confirmed', false)).toBe('Not yet assigned');
  });
});

/**
 * #2029: a request the office declined read CANCELLED on its page, Status
 * "Cancelled" and Auntie "Not yet assigned", and nothing on the page said
 * declined.
 */
describe('BookingDetail: a declined request (#2029)', () => {
  const declined = () =>
    booking({ status: 'cancelled', auntieDisplayName: null, requestDeclinedAtMs: Date.now() - 60_000 });

  it('reads DECLINED on the badge and Declined on the Status tile, never Cancelled', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [declined()] }));
    renderScreen();
    expect(await screen.findByText('DECLINED')).toBeInTheDocument();
    expect(screen.getByText('Declined')).toBeInTheDocument();
    expect(screen.queryByText('CANCELLED')).not.toBeInTheDocument();
    expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
  });

  it('does not promise an Auntie on a request that will never get one', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [declined()] }));
    renderScreen();
    expect(await screen.findByText('Not assigned')).toBeInTheDocument();
    expect(screen.queryByText('Not yet assigned')).not.toBeInTheDocument();
  });

  it('still reads CANCELLED on a KinCare session that was cancelled, not declined', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ upcoming: [booking({ status: 'cancelled' })] }));
    renderScreen();
    expect(await screen.findByText('CANCELLED')).toBeInTheDocument();
    expect(screen.queryByText('DECLINED')).not.toBeInTheDocument();
  });

  it('shows the office note beside the Declined badge', async () => {
    mocks.getMyBookings.mockResolvedValue(bookingsResult({ recent: [declined()] }));
    mocks.getBookingNotes.mockResolvedValue({
      bookingNote: null,
      notes: [],
      fromBusiness: [
        { id: 'request-declined', kind: 'requestDeclined', body: 'We are full that week.', createdAtMs: Date.now() - 60_000, authorName: 'Syd' },
      ],
    });
    renderScreen();
    expect(await screen.findByText('DECLINED')).toBeInTheDocument();
    expect(await screen.findByText('We are full that week.')).toBeInTheDocument();
  });
});

describe('auntieTileLabel (#2029, #1836)', () => {
  it('names the Auntie on record', () => {
    expect(auntieTileLabel('Maya', 'completed')).toBe('Maya');
    expect(auntieTileLabel('Maya', 'confirmed')).toBe('Maya');
  });

  it('says who is left when the record names nobody', () => {
    expect(auntieTileLabel(null, 'completed')).toBe('Your Auntie');
    expect(auntieTileLabel('  ', 'completed')).toBe('Your Auntie');
    expect(auntieTileLabel(null, 'declined')).toBe('Not assigned');
    expect(auntieTileLabel(null, 'confirmed')).toBe('Not yet assigned');
    expect(auntieTileLabel(null, 'requested')).toBe('Not yet assigned');
  });
});
