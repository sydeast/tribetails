// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from './Toast';
import { invalidateSharedLoad } from '../lib/useSharedOneShot';
import type {
  CancelRequestDto,
  RescheduleRequestDto,
  ListPendingBookingRequestsResultRequest,
} from '../contracts/bookingContracts.generated';

const { listRescheduleRequests, resolveBookingRescheduleRequest } = vi.hoisted(() => ({
  listRescheduleRequests: vi.fn(),
  resolveBookingRescheduleRequest: vi.fn(),
}));
vi.mock('../api/rescheduleRequests', () => ({
  listRescheduleRequests,
  resolveBookingRescheduleRequest,
}));

const { listCancelRequests, resolveBookingCancellationRequest } = vi.hoisted(() => ({
  listCancelRequests: vi.fn(),
  resolveBookingCancellationRequest: vi.fn(),
}));
vi.mock('../api/cancelRequests', () => ({
  listCancelRequests,
  resolveBookingCancellationRequest,
}));
const { listPendingBookingRequests, approveBookingRequest, declineBookingRequest } = vi.hoisted(
  () => ({
    listPendingBookingRequests: vi.fn(),
    approveBookingRequest: vi.fn(),
    declineBookingRequest: vi.fn(),
  }),
);
vi.mock('../api/bookingRequests', () => ({
  listPendingBookingRequests,
  approveBookingRequest,
  declineBookingRequest,
}));
// #2919: the server's answer to "who will be told", asked as a dialog opens.
const { previewHouseholdNotice } = vi.hoisted(() => ({ previewHouseholdNotice: vi.fn() }));
vi.mock('../api/visitNoticePreview', () => ({ previewHouseholdNotice }));
// #2907: the warm call would dial the real callable from here.
const { warmCallable } = vi.hoisted(() => ({ warmCallable: vi.fn() }));
vi.mock('../lib/warmCallable', () => ({ warmCallable }));
const { getBusinessSettings } = vi.hoisted(() => ({ getBusinessSettings: vi.fn() }));
vi.mock('../api/settings', () => ({ getBusinessSettings }));
// #1744: services are named from the KinCare catalog. "Long walk" runs 45
// minutes, so a stored `visit_45` reads as "Long walk".
const CATALOG = vi.hoisted(() => ({
  serviceRates: { 'Long walk': '45' },
  serviceDurations: { 'Long walk': '45' },
  timeBlocks: [],
}));
vi.mock('../lib/useBookingCatalog', () => ({ useBookingCatalog: () => CATALOG }));
// #1864: the live nudge. A number the test moves to stand for a household's
// ask landing in Firestore; the hook itself is tested in visitRequestSignal.test.ts.
const { liveSignal } = vi.hoisted(() => ({ liveSignal: { value: 0, kinds: [] as string[][] } }));
vi.mock('../lib/visitRequestSignal', () => ({
  useVisitRequestSignal: (kinds: string[]) => {
    liveSignal.kinds.push([...kinds]);
    return liveSignal.value;
  },
}));

import {
  VisitRequestsSection,
  acceptAssigneeLine,
  mergeQueues,
  requestKey,
  requestVisitLines,
  rowSubject,
  whenLabel,
  askWhenLabel,
} from './VisitRequestsSection';

/** `useToast()` throws outside a provider; render the real one, the NeedsTriageSection.test convention. */
function render(ui: ReactElement) {
  return rtlRender(<ToastProvider>{ui}</ToastProvider>);
}

/**
 * #704: the queue reads as ONE compact banner above the Bookings sections and
 * opens on request, so an empty-most-days queue no longer pushes the first
 * status section most of a screen down. Every test that reads a ROW opens it
 * first; the loading, empty and failed-read states have no rows and no toggle,
 * and are asserted exactly as they were.
 */
async function openQueue() {
  await userEvent.click(await screen.findByRole('button', { name: /^Review \d+$/ }));
}
const CURRENT_MS = new Date(2026, 7, 20, 9, 0).getTime();
/** The business zone the settings mock below returns (#2777). */
const BIZ = 'America/Chicago';
const PROPOSED_MS = new Date(2026, 8, 1, 15, 0).getTime();

function reschedule(overrides: Partial<RescheduleRequestDto> = {}): RescheduleRequestDto {
  return {
    kinfolkId: 'fam-1',
    batchId: 'b1',
    visitId: 'v1',
    kinfolkName: 'The Wrens',
    title: 'Morning drop-in',
    serviceType: 'Drop-in Visit',
    kinNames: ['Biscuit'],
    kinIds: [],
    status: 'confirmed',
    currentStartTimeMs: CURRENT_MS,
    currentEndTimeMs: CURRENT_MS + 30 * 60 * 1000,
    proposedStartTimeMs: PROPOSED_MS,
    proposedEndTimeMs: PROPOSED_MS + 30 * 60 * 1000,
    currentWindow: null,
    proposedWindow: null,
    reason: 'Flight moved',
    requestedAtMs: CURRENT_MS,
    ...overrides,
  };
}

function cancellation(overrides: Partial<CancelRequestDto> = {}): CancelRequestDto {
  return {
    kinfolkId: 'fam-2',
    batchId: 'b2',
    visitId: 'v2',
    kinfolkName: 'The Devlins',
    title: 'Evening sit',
    serviceType: 'Pet Sitting',
    kinNames: ['Nutmeg'],
    kinIds: [],
    status: 'confirmed',
    startTimeMs: CURRENT_MS,
    endTimeMs: CURRENT_MS + 60 * 60 * 1000,
    reason: 'We are taking her with us',
    requestedAtMs: CURRENT_MS - 1000,
    ...overrides,
  };
}

/** What the server returns for a copy that went out by email. */
const SENT = { told: true, reason: null, name: null, channels: ['email'] };

/** And for one held back because notices to households are off. */
const HELD = { told: false, reason: 'household_notices_off', name: null, channels: [] };
/** A brand new booking request: an ENVELOPE, so it carries a batchId and no visitId (#533). */
function newBooking(
  overrides: Partial<ListPendingBookingRequestsResultRequest> = {},
): ListPendingBookingRequestsResultRequest {
  return {
    kinfolkId: 'fam-3',
    batchId: 'b3',
    kinfolkName: 'The Rivera Home',
    serviceType: 'Dog Walk',
    kinNames: ['Rex'],
    kinIds: [],
    notes: 'Back door code 1234',
    visitCount: 4,
    firstStartTimeMs: CURRENT_MS,
    lastStartTimeMs: CURRENT_MS + 3 * 24 * 60 * 60 * 1000,
    startTimeMsList: [CURRENT_MS, CURRENT_MS + 24 * 60 * 60 * 1000],
    visits: [],
    requestedAtMs: CURRENT_MS - 5000,
    assignedAuntieUid: null,
    auntieDisplayName: null,
    ...overrides,
  };
}

/**
 * #2907: every date in this file is still ahead on this clock. Only `Date` is
 * faked, so timers and userEvent run as usual.
 */
const TODAY = new Date('2026-08-10T12:00:00.000Z');
afterEach(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: TODAY });
  previewHouseholdNotice.mockReset();
  previewHouseholdNotice.mockResolvedValue({ willNotify: true, reason: null, name: null, channels: ['email'] });
  warmCallable.mockReset();
  liveSignal.value = 0;
  liveSignal.kinds = [];
  listRescheduleRequests.mockReset();
  resolveBookingRescheduleRequest.mockReset();
  listCancelRequests.mockReset();
  resolveBookingCancellationRequest.mockReset();
  listPendingBookingRequests.mockReset();
  approveBookingRequest.mockReset();
  declineBookingRequest.mockReset();
  listRescheduleRequests.mockResolvedValue({ requests: [] });
  listCancelRequests.mockResolvedValue({ requests: [] });
  listPendingBookingRequests.mockResolvedValue({ requests: [] });
  getBusinessSettings.mockReset();
  getBusinessSettings.mockResolvedValue({ timeZone: 'America/Chicago' });
  // #2777: the business zone is a shared read; each case reads its own.
  invalidateSharedLoad();
});

describe('VisitRequestsSection', () => {
  it('reserves the block with a loading panel while the three queues are in flight (#698)', () => {
    listRescheduleRequests.mockReturnValue(new Promise(() => {}));
    listCancelRequests.mockReturnValue(new Promise(() => {}));
    listPendingBookingRequests.mockReturnValue(new Promise(() => {}));
    const { container } = render(<VisitRequestsSection />);
    expect(container.querySelector('.visit-requests')).not.toBeNull();
    expect(screen.getByText('Checking for requests…')).toBeInTheDocument();
  });

  it('states plainly that nothing is waiting, rather than rendering nothing (#698)', async () => {
    render(<VisitRequestsSection />);
    await waitFor(() => expect(listCancelRequests).toHaveBeenCalled());
    expect(await screen.findByText('No visit requests waiting.')).toBeInTheDocument();
  });

  it('keeps the same block mounted from the loading panel through to data, so the page never shifts (#698)', async () => {
    let settleReschedule: (v: { requests: RescheduleRequestDto[] }) => void = () => {};
    let settleCancel: (v: { requests: CancelRequestDto[] }) => void = () => {};
    let settleNewBookings: (v: { requests: ListPendingBookingRequestsResultRequest[] }) => void =
      () => {};
    listRescheduleRequests.mockReturnValue(
      new Promise((res) => {
        settleReschedule = res;
      }),
    );
    listCancelRequests.mockReturnValue(
      new Promise((res) => {
        settleCancel = res;
      }),
    );
    listPendingBookingRequests.mockReturnValue(
      new Promise((res) => {
        settleNewBookings = res;
      }),
    );

    const { container } = render(<VisitRequestsSection />);
    expect(container.querySelectorAll('.visit-requests')).toHaveLength(1);
    expect(screen.getByText('Checking for requests…')).toBeInTheDocument();

    settleReschedule({ requests: [] });
    settleCancel({ requests: [] });
    settleNewBookings({ requests: [] });

    expect(await screen.findByText('No visit requests waiting.')).toBeInTheDocument();
    // Exactly one section the whole way through: the block itself never
    // unmounts and remounts, which is what would push the stat strip below it.
    expect(container.querySelectorAll('.visit-requests')).toHaveLength(1);
  });

  it('#704: reads as one compact banner with its count, and the rows open on request', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    render(<VisitRequestsSection />);

    // Nothing is hidden: the banner states the count out loud before a press.
    expect(await screen.findByText('2 WAITING')).toBeInTheDocument();
    expect(screen.queryByText('The Devlins')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();

    const review = screen.getByRole('button', { name: 'Review 2' });
    await userEvent.click(review);
    expect(screen.getByText('The Devlins')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('shows both kinds of ask in one queue, newest first (#1607)', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    render(<VisitRequestsSection />);
    await openQueue();

    expect(await screen.findByText('Evening sit · Nutmeg')).toBeInTheDocument();
    expect(screen.getByText('Morning drop-in · Biscuit')).toBeInTheDocument();
    // Banner uppercases its pill, so the assertion matches what an operator reads.
    expect(screen.getByText('2 WAITING')).toBeInTheDocument();

    const titles = [...document.querySelectorAll('.visit-requests__row-title')].map(
      (n) => n.textContent,
    );
    // #1577: the row is named by the household asking, not by the service;
    // #1607: newest first.
    expect(titles).toEqual(['The Wrens', 'The Devlins']);
  });

  it('shows the cancellation ask with the visit it would take off and the reason', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    render(<VisitRequestsSection />);
    await openQueue();

    expect(await screen.findByText('The Devlins')).toBeInTheDocument();
    expect(screen.getByText('Evening sit · Nutmeg')).toBeInTheDocument();
    expect(screen.getByText('We are taking her with us')).toBeInTheDocument();
    expect(screen.getByText(whenLabel(CURRENT_MS, BIZ))).toBeInTheDocument();
    // The kind chip, so an operator never mistakes one ask for the other.
    expect(document.querySelector('.visit-requests__row-kind')?.textContent).toBe('Cancel');
  });

  it('writes the request time on the business clock, not the browser clock (#2777)', async () => {
    getBusinessSettings.mockResolvedValue({ timeZone: 'Asia/Kolkata' });
    const ms = Date.parse('2026-11-19T20:00:00.000Z');
    listCancelRequests.mockResolvedValue({ requests: [cancellation({ startTimeMs: ms })] });
    render(<VisitRequestsSection />);
    await openQueue();
    // 20:00Z is 01:30 the next morning in Kolkata, whatever zone this machine is in.
    expect(await screen.findByText('Nov 20, 2026 01:30')).toBeInTheDocument();
  });

  it('accepting a cancellation cancels the visit and drops the row', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    resolveBookingCancellationRequest.mockResolvedValue({
      ok: true,
      visitId: 'v2',
      decision: 'accept',
      status: 'cancelled',
      sessionUpdated: true,
      rescheduleRequestClosed: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(await screen.findByRole('dialog', { name: /cancel this visit/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel it' }));

    await waitFor(() =>
      expect(resolveBookingCancellationRequest).toHaveBeenCalledWith('fam-2', 'b2', 'v2', 'accept', ''),
    );
    await waitFor(() => expect(screen.queryByText('Evening sit')).toBeNull());
  });

  it('says so when an accepted cancellation had no schedule row to take off', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation({ status: 'requested' })] });
    resolveBookingCancellationRequest.mockResolvedValue({
      ok: true,
      visitId: 'v2',
      decision: 'accept',
      status: 'cancelled',
      sessionUpdated: false,
      rescheduleRequestClosed: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel it' }));

    expect(await screen.findByText(/no schedule row to take off/i)).toBeInTheDocument();
  });

  it('submits a cancellation decline with no note, since the office does not owe a reason (#700)', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    resolveBookingCancellationRequest.mockResolvedValue({
      ok: true,
      visitId: 'v2',
      decision: 'decline',
      status: 'confirmed',
      sessionUpdated: false,
      rescheduleRequestClosed: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Send the decline' }));

    await waitFor(() =>
      expect(resolveBookingCancellationRequest).toHaveBeenCalledWith('fam-2', 'b2', 'v2', 'decline', ''),
    );
    await waitFor(() => expect(screen.queryByText('Evening sit')).toBeNull());
  });

  it('sends a cancellation decline with its optional note and drops the row', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    resolveBookingCancellationRequest.mockResolvedValue({
      ok: true,
      visitId: 'v2',
      decision: 'decline',
      status: 'confirmed',
      sessionUpdated: false,
      rescheduleRequestClosed: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await userEvent.type(
      await screen.findByLabelText(/anything to add for the household/i),
      'Inside the 48-hour window.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send the decline' }));

    await waitFor(() =>
      expect(resolveBookingCancellationRequest).toHaveBeenCalledWith(
        'fam-2',
        'b2',
        'v2',
        'decline',
        'Inside the 48-hour window.',
      ),
    );
    await waitFor(() => expect(screen.queryByText('Evening sit')).toBeNull());
  });

  it('accepting a reschedule moves the visit and drops the row', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    resolveBookingRescheduleRequest.mockResolvedValue({
      ok: true,
      visitId: 'v1',
      decision: 'accept',
      startTimeMs: PROPOSED_MS,
      sessionUpdated: true,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(await screen.findByRole('dialog', { name: /move this visit/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Move it' }));

    await waitFor(() =>
      expect(resolveBookingRescheduleRequest).toHaveBeenCalledWith('fam-1', 'b1', 'v1', 'accept', ''),
    );
    await waitFor(() => expect(screen.queryByText('Morning drop-in')).toBeNull());
  });

  describe('accepting a reschedule onto a clash (#1100)', () => {
    const MOVED = { ok: true, visitId: 'v1', decision: 'accept', startTimeMs: PROPOSED_MS, sessionUpdated: true };
    function clash(message: string, code?: string): Error {
      return Object.assign(new Error(message), {
        code: 'functions/failed-precondition',
        ...(code !== undefined && { details: { code } }),
      });
    }
    async function openMoveDialog() {
      listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
      render(<VisitRequestsSection />);
      await openQueue();
      await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Move it' }));
    }
    it('on a busy clash shows the server message and "Accept anyway" resends with the busy override', async () => {
      resolveBookingRescheduleRequest
        .mockRejectedValueOnce(clash('That time clashes with a Google Calendar busy block.', 'booking_busy_conflict'))
        .mockResolvedValueOnce(MOVED);
      await openMoveDialog();
      expect(await screen.findByText('That time clashes with a Google Calendar busy block.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Accept anyway' }));
      await waitFor(() =>
        expect(resolveBookingRescheduleRequest).toHaveBeenLastCalledWith('fam-1', 'b1', 'v1', 'accept', '', {
          overrideBusyConflict: true,
        }),
      );
      await waitFor(() => expect(screen.queryByText('Morning drop-in')).toBeNull());
    });
    it('on a visit clash offers "Accept anyway" with the visit override', async () => {
      resolveBookingRescheduleRequest
        .mockRejectedValueOnce(clash('That time is already taken.', 'visit_overlap_conflict'))
        .mockResolvedValueOnce(MOVED);
      await openMoveDialog();
      await userEvent.click(await screen.findByRole('button', { name: 'Accept anyway' }));
      await waitFor(() =>
        expect(resolveBookingRescheduleRequest).toHaveBeenLastCalledWith('fam-1', 'b1', 'v1', 'accept', '', {
          overrideVisitConflict: true,
        }),
      );
    });
    it('a visit clash after a busy override resends with both overrides', async () => {
      resolveBookingRescheduleRequest
        .mockRejectedValueOnce(clash('Busy block.', 'booking_busy_conflict'))
        .mockRejectedValueOnce(clash('Another visit is booked then.', 'visit_overlap_conflict'))
        .mockResolvedValueOnce(MOVED);
      await openMoveDialog();
      await userEvent.click(await screen.findByRole('button', { name: 'Accept anyway' }));
      expect(await screen.findByText('Another visit is booked then.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Accept anyway' }));
      await waitFor(() =>
        expect(resolveBookingRescheduleRequest).toHaveBeenLastCalledWith('fam-1', 'b1', 'v1', 'accept', '', {
          overrideBusyConflict: true,
          overrideVisitConflict: true,
        }),
      );
    });
    it('a company closure shows its message and offers no override', async () => {
      resolveBookingRescheduleRequest.mockRejectedValue(
        clash('Tribe Tails is closed that day.', 'company_holiday_conflict'),
      );
      await openMoveDialog();
      expect(await screen.findByText('Tribe Tails is closed that day.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Accept anyway' })).toBeNull();
    });
    it('a decline never offers an override', async () => {
      listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
      resolveBookingRescheduleRequest.mockRejectedValue(clash('Busy block.', 'booking_busy_conflict'));
      render(<VisitRequestsSection />);
      await openQueue();
      await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Send the decline' }));
      expect(await screen.findByText('Busy block.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Accept anyway' })).toBeNull();
    });
  });
  it('submits a reschedule decline with no note, since the office does not owe a reason (#700)', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    resolveBookingRescheduleRequest.mockResolvedValue({
      ok: true,
      visitId: 'v1',
      decision: 'decline',
      startTimeMs: CURRENT_MS,
      sessionUpdated: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Send the decline' }));

    await waitFor(() =>
      expect(resolveBookingRescheduleRequest).toHaveBeenCalledWith('fam-1', 'b1', 'v1', 'decline', ''),
    );
    await waitFor(() => expect(screen.queryByText('Morning drop-in')).toBeNull());
  });

  it('keeps the row when the write fails, and shows the server’s reason', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    resolveBookingCancellationRequest.mockRejectedValue(
      new Error('There is no cancellation request waiting on this visit.'),
    );
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel it' }));

    expect(
      await screen.findByText('There is no cancellation request waiting on this visit.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Evening sit · Nutmeg')).toBeInTheDocument();
  });

  it('fails LOUD when a queue cannot be read, so nobody reads silence as "none waiting"', async () => {
    listCancelRequests.mockRejectedValue(new Error('permission-denied'));
    render(<VisitRequestsSection />);
    expect(await screen.findByText(/didn't load/i)).toBeInTheDocument();
    expect(await screen.findByText(/permission-denied/i)).toBeInTheDocument();
  });

  it('one broken queue does not hide the other queue’s rows', async () => {
    listRescheduleRequests.mockRejectedValue(new Error('permission-denied'));
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    render(<VisitRequestsSection />);
    await openQueue();

    expect(await screen.findByText('Evening sit · Nutmeg')).toBeInTheDocument();
    expect(screen.getByText(/reschedule requests: permission-denied/i)).toBeInTheDocument();
  });
});

describe('mergeQueues', () => {
  it('puts the newest ask first, so a request just filed is the first row (#1607)', () => {
    const rows = mergeQueues(
      [reschedule({ requestedAtMs: 300 })],
      [cancellation({ requestedAtMs: 100 }), cancellation({ visitId: 'v3', requestedAtMs: 200 })],
    );
    expect(rows.map((r) => r.request.requestedAtMs)).toEqual([300, 200, 100]);
  });

  it('sorts a row with no timestamp last, rather than claiming it just arrived', () => {
    const rows = mergeQueues(
      [reschedule({ requestedAtMs: null })],
      [cancellation({ requestedAtMs: 100 })],
    );
    expect(rows.map((r) => r.kind)).toEqual(['cancel', 'reschedule']);
  });
});

describe('requestKey', () => {
  it('is unique across households, because a visit id is only unique inside one', () => {
    const a = requestKey({ kind: 'cancel', request: cancellation({ kinfolkId: 'fam-1' }) });
    const b = requestKey({ kind: 'cancel', request: cancellation({ kinfolkId: 'fam-2' }) });
    expect(a).not.toEqual(b);
  });

  it('separates the two asks a single visit can carry at once', () => {
    const a = requestKey({ kind: 'cancel', request: cancellation() });
    const b = requestKey({
      kind: 'reschedule',
      request: reschedule({ kinfolkId: 'fam-2', batchId: 'b2', visitId: 'v2' }),
    });
    expect(a).not.toEqual(b);
  });
});

describe('whenLabel', () => {
  it('says "Not set" rather than rendering an epoch for a missing time', () => {
    expect(whenLabel(null, BIZ)).toBe('Not set');
  });
  it('writes a request time with no weekday in front, on the 24-hour clock (#2545)', () => {
    const label = whenLabel(Date.parse('2026-11-19T20:00:00.000Z'), BIZ);
    expect(label).toBe('Nov 19, 2026 14:00');
    expect(label).not.toMatch(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun),/);
  });
  it('reads the business clock it is given, never the browser clock (#2777)', () => {
    // 20:00Z is 01:30 the next morning in Kolkata, 12:00 in Los Angeles.
    expect(whenLabel(Date.parse('2026-11-19T20:00:00.000Z'), 'Asia/Kolkata')).toBe('Nov 20, 2026 01:30');
    expect(whenLabel(Date.parse('2026-11-19T20:00:00.000Z'), 'America/Los_Angeles')).toBe('Nov 19, 2026 12:00');
  });
});
describe('askWhenLabel (#1920)', () => {
  it('adds the Time Block window beside the clock the office books by', () => {
    expect(askWhenLabel(PROPOSED_MS, 'Midday (11 AM to 3 PM)', BIZ)).toBe(`${whenLabel(PROPOSED_MS, BIZ)} · Midday (11 AM to 3 PM)`);
  });
  it('keeps the clock when there is no window', () => {
    expect(askWhenLabel(PROPOSED_MS, null, BIZ)).toBe(whenLabel(PROPOSED_MS, BIZ));
    expect(askWhenLabel(null, 'Midday (11 AM to 3 PM)', BIZ)).toBe('Not set');
  });
});
describe('VisitRequestsSection: a Time Block reschedule reads as windows (#1920)', () => {
  it('the row names both windows beside both clock times', async () => {
    listRescheduleRequests.mockResolvedValue({
      requests: [reschedule({ currentWindow: 'Morning (8 AM to 11 AM)', proposedWindow: 'Midday (11 AM to 3 PM)' })],
    });
    render(<VisitRequestsSection />);
    await openQueue();
    const arrow = await screen.findByText(/→/);
    expect(arrow.textContent).toContain('Morning (8 AM to 11 AM)');
    expect(arrow.textContent).toContain('Midday (11 AM to 3 PM)');
    expect(arrow.textContent).toContain(whenLabel(PROPOSED_MS, BIZ));
    expect(arrow.textContent).toContain(whenLabel(CURRENT_MS, BIZ));
  });
});

/**
 * #533. Until this, a household could ask for care through the portal and no
 * screen in the React admin ever showed the request: the Bookings list streams
 * the flat `kin_care_sessions` collection and a `requested` envelope has no
 * session yet. These cover the third kind of row and its two answers.
 */
describe('VisitRequestsSection: new booking requests (#533)', () => {
  it('shows a pending request that no other queue would surface', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();

    expect(await screen.findByText('New request')).toBeInTheDocument();
    expect(screen.getByText('The Rivera Home')).toBeInTheDocument();
    expect(screen.getByText('Dog Walk · Rex')).toBeInTheDocument();
    // The household's own words for the request, which an operator needs before
    // answering it.
    expect(screen.getByText('Back door code 1234')).toBeInTheDocument();
  });

  it('reads a multi-visit request as a count and a span, not four rows', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();

    expect(await screen.findByText(/4 visits,/)).toBeInTheDocument();
    expect(screen.getAllByText('New request')).toHaveLength(1);
  });

  it('a one-visit request names its date plainly', async () => {
    listPendingBookingRequests.mockResolvedValue({
      requests: [newBooking({ visitCount: 1, lastStartTimeMs: CURRENT_MS })],
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await screen.findByText('New request');
    expect(screen.queryByText(/1 visits/)).toBeNull();
  });

  // #1870: Accept assigned the visits to the owner without saying so.
  it('the Accept step says who the visits are assigned to', async () => {
    listPendingBookingRequests.mockResolvedValue({
      requests: [newBooking({ assignedAuntieUid: 'u1', auntieDisplayName: 'Auntie Ruth' })],
    });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Assigned to Auntie Ruth.')).toBeInTheDocument();
  });

  it('the Accept step says when nobody is assigned yet, and Decline says nothing about it', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(await screen.findByText(/No Auntie is assigned yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    expect(screen.queryByText(/No Auntie is assigned yet/)).toBeNull();
  });
  it('approving books the whole envelope through one call, and says the household heard once', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      newlyConfirmed: 4,
      householdNotified: true,
      notice: SENT,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));

    await waitFor(() => expect(approveBookingRequest).toHaveBeenCalledWith('fam-3', 'b3'));
    // #536: once for the request, not once per visit, and the copy says so.
    expect(
      await screen.findByText(
        'The Rivera Home: Approved. All 4 visits are on the schedule. The Rivera Home was sent an email.',
      ),
    ).toBeInTheDocument();
  });

  it('#2590: a request approved only in part stays in the queue and is read again, so Try again has a card', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 2,
      failedVisits: 1,
      newlyConfirmed: 2,
      householdNotified: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();
    const readsBefore = listPendingBookingRequests.mock.calls.length;

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));

    expect(await screen.findByText(/Approved 2 of 3 visits\. The rest did not go through/)).toBeInTheDocument();
    await waitFor(() => expect(listPendingBookingRequests.mock.calls.length).toBeGreaterThan(readsBefore));
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
  });

  it('#2590: a request answered in full leaves the queue', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      newlyConfirmed: 4,
      householdNotified: true,
      notice: SENT,
    });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
    await screen.findByText(/All 4 visits are on the schedule/);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it('#2030: the note for the household typed on Accept is sent with the approval', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      newlyConfirmed: 4,
      householdNotified: true,
      notice: SENT,
    });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.type(
      screen.getByLabelText('Note for the household (optional)'),
      '  Booked. Bring the spare key.  ',
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
    await waitFor(() =>
      expect(approveBookingRequest).toHaveBeenCalledWith('fam-3', 'b3', { note: 'Booked. Bring the spare key.' }),
    );
  });
  it('#2030: a blank note on Accept is not sent at all', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      newlyConfirmed: 4,
      householdNotified: true,
      notice: SENT,
    });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.type(screen.getByLabelText('Note for the household (optional)'), '   ');
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
    await waitFor(() => expect(approveBookingRequest).toHaveBeenCalledWith('fam-3', 'b3'));
  });
  it('#2030: the note box stops at the 500 characters the server takes', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(screen.getByLabelText('Note for the household (optional)')).toHaveAttribute('maxLength', '500');
  });
  it('#1577: says what Accept did and for whom, and keeps saying it once the queue is empty', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      newlyConfirmed: 4,
      householdNotified: true,
      notice: SENT,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));

    // The answered card leaves the list, which empties it; the result stays.
    const said = await screen.findByRole('status');
    expect(said).toHaveTextContent(/^The Rivera Home: Approved\. All 4 visits are on the schedule/);
    expect(screen.getByText('No visit requests waiting.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/The Rivera Home: Approved/)).toBeNull();
  });

  it('a re-approve of something already booked does not claim the household was told again', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      newlyConfirmed: 0,
      householdNotified: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));

    expect(await screen.findByText(/already booked/i)).toBeInTheDocument();
    expect(screen.queryByText(/was sent/)).toBeNull();
  });

  it('a booking whose confirmation did not go out tells the operator to reach them another way', async () => {
    // The state that matters most, and the one the old copy could not express:
    // the visits ARE on the schedule, so this is not an error, but the household
    // does not know. An operator who is not told never finds out.
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      newlyConfirmed: 4,
      householdNotified: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));

    expect(await screen.findByText(/The notice to The Rivera Home could not be sent\./)).toBeInTheDocument();
  });

  it('a partial failure says the household has NOT been told', async () => {
    // The backend deliberately dispatches nothing on a partial failure, so the
    // retry is not a second confirmation. An operator who reads this as "they
    // heard about the ones that worked" stops chasing it.
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({
      affectedVisits: 3,
      failedVisits: 1,
      newlyConfirmed: 3,
      householdNotified: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));

    expect(
      await screen.findByText(/the household has not been told, so try again/i),
    ).toBeInTheDocument();
  });

  it('surfaces a failed approve in the dialog and leaves the request answerable', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockRejectedValue(new Error('the callable refused'));
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));

    expect(await screen.findByText('the callable refused')).toBeInTheDocument();
    // A request that failed to book must not vanish from the queue.
    expect(screen.getByRole('button', { name: 'Book it' })).toBeEnabled();
  });

  it('#1702: a refusal because the time has passed offers the decline, and no Approve anyway', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    const sentence =
      'The time this request asked for has already passed, so it cannot go on the calendar. Decline it, or move the visit to a time still ahead, then approve it.';
    approveBookingRequest.mockRejectedValue(
      Object.assign(new Error(sentence), { code: 'functions/failed-precondition', details: { code: 'approve_in_past' } }),
    );
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
    // #2907: the step says so in its own words and turns into the decline.
    expect(await screen.findByText(/A visit in this request has passed, so it cannot be booked\. Decline it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve anyway' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Book it' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Decline it' }));
    expect(screen.getByRole('button', { name: 'Send the decline' })).toBeEnabled();
  });
  it('submits a decline with no note, since the office does not owe a reason (#700)', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    declineBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      householdNotified: true,
      notice: SENT,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Send the decline' }));

    await waitFor(() => expect(declineBookingRequest).toHaveBeenCalledWith('fam-3', 'b3', ''));
    expect(await screen.findByText(/Nothing was booked\. The Rivera Home was sent an email\./)).toBeInTheDocument();
  });

  it('declining sends the optional note to the household', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    declineBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      householdNotified: true,
      notice: SENT,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await userEvent.type(
      screen.getByLabelText('Anything to add for the household (optional)'),
      'Fully booked that weekend.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send the decline' }));

    await waitFor(() =>
      expect(declineBookingRequest).toHaveBeenCalledWith(
        'fam-3',
        'b3',
        'Fully booked that weekend.',
      ),
    );
    expect(await screen.findByText(/Nothing was booked\. The Rivera Home was sent an email\./)).toBeInTheDocument();
  });

  it('says so when the decline went through and the MESSAGE did not', async () => {
    // `manageBookingSeries` decides the request and THEN dispatches, and a
    // dispatch that throws never rolls the decision back. So the request really
    // is turned down while the household is still waiting on an answer, which is
    // the silence #533 exists to end. This toast used to promise them their
    // reason either way. Android has read this field since #536
    // (`EnhancedSchedulingViewModel.householdLine`); this client had not caught
    // up, and an operator who is not told cannot phone them instead.
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    declineBookingRequest.mockResolvedValue({
      affectedVisits: 4,
      failedVisits: 0,
      householdNotified: false,
    });
    render(<VisitRequestsSection />);
    await openQueue();

    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await userEvent.type(
      screen.getByLabelText('Anything to add for the household (optional)'),
      'Fully booked that weekend.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send the decline' }));

    expect(
      await screen.findByText(
        /Nothing was booked\. The notice to The Rivera Home could not be sent\./,
      ),
    ).toBeInTheDocument();
  });

  it('a broken request queue is reported, never shown as an empty queue', async () => {
    // An operator who believes nothing is waiting, when the read never landed,
    // leaves a household waiting on an answer that is never coming.
    listPendingBookingRequests.mockRejectedValue(new Error('permission-denied'));
    render(<VisitRequestsSection />);

    expect(await screen.findByText(/New booking requests: permission-denied/)).toBeInTheDocument();
  });

  it('all three queues share one list, newest ask first (#1607)', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();

    await screen.findByText('New request');
    const kinds = screen
      .getAllByText(/^(New request|Cancel|Reschedule)$/)
      .map((n) => n.textContent);
    // newBooking asked at -5000, cancellation at -1000, reschedule at 0.
    expect(kinds).toEqual(['Reschedule', 'Cancel', 'New request']);
  });
});

describe('requestKey: envelope rows (#533)', () => {
  it('keys a new request by its batch, since it has no visit id', () => {
    expect(requestKey({ kind: 'newBooking', request: newBooking() })).toBe('newBooking/fam-3/b3');
  });

  /**
   * #1098: an Overnight arrives as a NIGHT. The household asks for the date and
   * the operator sets the start time when approving, because there may be
   * evening visits to finish first.
   */
  describe('an Overnight awaiting its start time (#1098)', () => {
    function overnightRequest(
      overrides: Partial<ListPendingBookingRequestsResultRequest> = {},
    ): ListPendingBookingRequestsResultRequest {
      return newBooking({
        serviceType: 'Overnight',
        visitCount: 1,
        firstStartTimeMs: null,
        lastStartTimeMs: null,
        startTimeMsList: [],
        visits: [
          {
            visitId: 'night-1',
            serviceId: 'Overnight',
            serviceType: 'Overnight',
            startTimeMs: null,
            startTimePending: true,
            requestedDate: '2026-10-09',
            timeBlockLabel: null,
            lengthMinutes: 720,
          },
        ],
        ...overrides,
      });
    }

    const APPROVED = { affectedVisits: 1, failedVisits: 0, newlyConfirmed: 1, householdNotified: true };
    // 7:30 PM on Fri Oct 9 in the business zone (America/Chicago, CDT) is
    // 00:30 UTC on Oct 10, whatever zone the test runner is in.
    const START_MS = Date.UTC(2026, 9, 10, 0, 30);

    function refusal(message: string, code?: string): Error {
      return Object.assign(new Error(message), {
        code: 'functions/failed-precondition',
        ...(code !== undefined && { details: { code } }),
      });
    }

    async function openBookDialog() {
      render(<VisitRequestsSection />);
      await openQueue();
      await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    }

    it('shows the night on the row instead of "Not set"', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      render(<VisitRequestsSection />);
      await openQueue();
      expect(await screen.findByText(/Night of Oct 9, 2026/)).toBeInTheDocument();
      expect(screen.queryByText('Not set')).toBeNull();
    });

    it('asks for the start time on the night, and will not book until it is set', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      await openBookDialog();
      const input = await screen.findByLabelText('Start time for Overnight on Oct 9, 2026');
      expect(input).toHaveAttribute('type', 'time');
      expect(screen.getByText('Start time')).toBeInTheDocument();
      const book = screen.getByRole('button', { name: 'Set the start time first' });
      expect(book).toBeDisabled();
      expect(approveBookingRequest).not.toHaveBeenCalled();
    });

    it('sends the start time as an instant in the business zone', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      approveBookingRequest.mockResolvedValue(APPROVED);
      await openBookDialog();
      const input = await screen.findByLabelText('Start time for Overnight on Oct 9, 2026');
      await userEvent.type(input, '19:30');
      const book = await screen.findByRole('button', { name: 'Book it' });
      await waitFor(() => expect(book).toBeEnabled());
      await userEvent.click(book);
      await waitFor(() =>
        expect(approveBookingRequest).toHaveBeenCalledWith('fam-3', 'b3', {
          startTimes: { 'night-1': START_MS },
        }),
      );
      expect(await screen.findByText(/The visit is on the schedule/)).toBeInTheDocument();
    });

    it.each([
      ['has no time zone saved', {}],
      ['saved a zone this device cannot read', { timeZone: 'Mars/Olympus_Mons' }],
    ])('reads the start time in America/Chicago when the business %s (#1109)', async (_label, stored) => {
      getBusinessSettings.mockResolvedValue(stored);
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      approveBookingRequest.mockResolvedValue(APPROVED);
      await openBookDialog();
      await userEvent.type(await screen.findByLabelText('Start time for Overnight on Oct 9, 2026'), '19:30');
      const book = await screen.findByRole('button', { name: 'Book it' });
      await waitFor(() => expect(book).toBeEnabled());
      await userEvent.click(book);
      await waitFor(() =>
        expect(approveBookingRequest).toHaveBeenCalledWith('fam-3', 'b3', {
          startTimes: { 'night-1': START_MS },
        }),
      );
    });
    it('needs every night set when a request asks for more than one', async () => {
      listPendingBookingRequests.mockResolvedValue({
        requests: [
          overnightRequest({
            visitCount: 2,
            visits: [
              overnightRequest().visits[0]!,
              { ...overnightRequest().visits[0]!, visitId: 'night-2', requestedDate: '2026-10-10' },
            ],
          }),
        ],
      });
      approveBookingRequest.mockResolvedValue({ ...APPROVED, affectedVisits: 2, newlyConfirmed: 2 });
      await openBookDialog();
      await userEvent.type(await screen.findByLabelText('Start time for Overnight on Oct 9, 2026'), '19:30');
      expect(screen.getByRole('button', { name: 'Set the start times first' })).toBeDisabled();
      await userEvent.type(screen.getByLabelText('Start time for Overnight on Oct 10, 2026'), '20:00');
      await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
      await waitFor(() =>
        expect(approveBookingRequest).toHaveBeenCalledWith('fam-3', 'b3', {
          startTimes: { 'night-1': START_MS, 'night-2': Date.UTC(2026, 9, 11, 1, 0) },
        }),
      );
    });

    it('on a busy clash shows the server message and "Approve anyway" resends with the busy override', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      approveBookingRequest
        .mockRejectedValueOnce(
          refusal('That time clashes with a Google Calendar busy block.', 'booking_busy_conflict'),
        )
        .mockResolvedValueOnce(APPROVED);
      await openBookDialog();
      await userEvent.type(await screen.findByLabelText('Start time for Overnight on Oct 9, 2026'), '19:30');
      await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
      expect(
        await screen.findByText('That time clashes with a Google Calendar busy block.'),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Approve anyway' }));
      await waitFor(() =>
        expect(approveBookingRequest).toHaveBeenLastCalledWith('fam-3', 'b3', {
          startTimes: { 'night-1': START_MS },
          overrideBusyConflict: true,
        }),
      );
      expect(await screen.findByText(/The visit is on the schedule/)).toBeInTheDocument();
    });

    it('a visit clash after a busy override resends with both overrides', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      approveBookingRequest
        .mockRejectedValueOnce(refusal('Busy block.', 'booking_busy_conflict'))
        .mockRejectedValueOnce(refusal('Another visit is booked then.', 'visit_overlap_conflict'))
        .mockResolvedValueOnce(APPROVED);
      await openBookDialog();
      await userEvent.type(await screen.findByLabelText('Start time for Overnight on Oct 9, 2026'), '19:30');
      await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Approve anyway' }));
      expect(await screen.findByText('Another visit is booked then.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Approve anyway' }));
      await waitFor(() =>
        expect(approveBookingRequest).toHaveBeenLastCalledWith('fam-3', 'b3', {
          startTimes: { 'night-1': START_MS },
          overrideBusyConflict: true,
          overrideVisitConflict: true,
        }),
      );
    });

    it('an override granted for one time is dropped when the operator changes the time', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      approveBookingRequest
        .mockRejectedValueOnce(refusal('Busy block.', 'booking_busy_conflict'))
        .mockRejectedValueOnce(refusal('Another visit is booked then.', 'visit_overlap_conflict'))
        .mockResolvedValueOnce(APPROVED);
      await openBookDialog();

      const input = await screen.findByLabelText('Start time for Overnight on Oct 9, 2026');
      await userEvent.type(input, '19:30');
      await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Approve anyway' }));
      expect(await screen.findByText('Another visit is booked then.')).toBeInTheDocument();

      await userEvent.clear(input);
      await userEvent.type(input, '21:00');
      await userEvent.click(screen.getByRole('button', { name: 'Book it' }));

      await waitFor(() =>
        expect(approveBookingRequest).toHaveBeenLastCalledWith('fam-3', 'b3', {
          startTimes: { 'night-1': Date.UTC(2026, 9, 10, 2, 0) },
        }),
      );
    });

    it('names the night bare in the dialog, and joins several nights with "and" on the row', async () => {
      listPendingBookingRequests.mockResolvedValue({
        requests: [
          overnightRequest({
            visitCount: 2,
            visits: [
              overnightRequest().visits[0]!,
              { ...overnightRequest().visits[0]!, visitId: 'night-2', requestedDate: '2026-10-10' },
            ],
          }),
        ],
      });
      render(<VisitRequestsSection />);
      await openQueue();
      expect(
        await screen.findByText('Nights of Oct 9, 2026 and Oct 10, 2026, start times not set'),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
      expect(
        await screen.findByText(
          "The nights of Oct 9, 2026 and Oct 10, 2026 will go on the schedule and on the household's portal.",
        ),
      ).toBeInTheDocument();
    });

    it('a refusal with no override shows the message and offers no "Approve anyway"', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      approveBookingRequest.mockRejectedValue(
        Object.assign(
          new Error('The start time for the Overnight has to be on Oct 9, 2026, the night the household asked for.'),
          { code: 'functions/invalid-argument' },
        ),
      );
      await openBookDialog();
      await userEvent.type(await screen.findByLabelText('Start time for Overnight on Oct 9, 2026'), '19:30');
      await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
      expect(await screen.findByText(/has to be on Oct 9, 2026/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Approve anyway' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Book it' })).toBeEnabled();
    });

    it('a start_time_required refusal is shown inline with no override', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [overnightRequest()] });
      approveBookingRequest.mockRejectedValue(
        refusal('Set a start time for the Overnight on Oct 9, 2026 before approving.', 'start_time_required'),
      );
      await openBookDialog();
      await userEvent.type(await screen.findByLabelText('Start time for Overnight on Oct 9, 2026'), '19:30');
      await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
      expect(await screen.findByText(/Set a start time for the Overnight/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Approve anyway' })).toBeNull();
    });

    it('a request with no night awaiting a time makes no zone read beyond the list\'s one (#2777)', async () => {
      listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
      approveBookingRequest.mockResolvedValue({ ...APPROVED, affectedVisits: 4, newlyConfirmed: 4 });
      await openBookDialog();
      expect(screen.queryByLabelText(/Start time for/)).toBeNull();
      await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
      await waitFor(() => expect(approveBookingRequest).toHaveBeenCalledWith('fam-3', 'b3'));
      // The list reads the business clock once, shared by the dialog's request
      // times; the night-time read never starts.
      expect(getBusinessSettings).toHaveBeenCalledTimes(1);
    });
  });
});
/**
 * #1577: the QA walk could not safely answer a request it had not made itself.
 * The cards named the service, never the household; the card body did not
 * open; and Accept did not say who the answer was for.
 */
describe('VisitRequestsSection: service names (#1744)', () => {
  it('names the KinCare on the row subject and the visit lines, never the stored key', () => {
    const row = { kind: 'newBooking' as const, request: newBooking({ serviceType: 'visit_45' }) };
    expect(rowSubject(row, CATALOG)).toBe('Long walk · Rex');
    const cancel = { kind: 'cancel' as const, request: cancellation({ title: null, serviceType: 'visit_45' }) };
    expect(rowSubject(cancel, CATALOG)).toBe('Long walk · Nutmeg');
    const lines = requestVisitLines(
      newBooking({
        visits: [
          {
            visitId: 'v1',
            serviceId: 's1',
            serviceType: 'visit_45',
            startTimeMs: CURRENT_MS,
            startTimePending: false,
            requestedDate: null,
            timeBlockLabel: null,
            lengthMinutes: null,
          },
        ],
      }),
      CATALOG,
      BIZ,
    );
    expect(lines[0]).toMatch(/ · Long walk$/);
  });

  it('the card and the opened request say the KinCare name', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking({ serviceType: 'visit_45' })] });
    render(<VisitRequestsSection />);
    await openQueue();
    expect(await screen.findByText('Long walk · Rex')).toBeInTheDocument();
    await userEvent.click(screen.getByText('Long walk · Rex'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Service').nextElementSibling).toHaveTextContent('Long walk');
    expect(screen.queryByText(/visit_45/)).toBeNull();
  });
});

describe('VisitRequestsSection: the Kin fact counts Kin with no name on file (#2422)', () => {
  async function kinFact(): Promise<string | null | undefined> {
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: /The Rivera Home/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New request from The Rivera Home' });
    return within(dialog).getByText('Kin').nextElementSibling?.textContent;
  }
  it('a request whose only Kin has no name counts it, never "Not on the request"', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking({ kinNames: [], kinIds: ['k1'] })] });
    expect(await kinFact()).toBe('1 (names not on file)');
  });
  it('a request for a named Kin and a nameless one lists the name and counts the other', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking({ kinNames: ['Rex'], kinIds: ['k1', 'k2'] })] });
    expect(await kinFact()).toBe('Rex · 1 without a name on file');
  });
  it('a request with no Kin at all still reads "Not on the request"', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking({ kinNames: [], kinIds: [] })] });
    expect(await kinFact()).toBe('Not on the request');
  });
  it('a server that sends no kinIds yet still names the Kin (deployed before #2422)', async () => {
    const { kinIds: _dropped, ...older } = newBooking({ kinNames: ['Rex'] });
    listPendingBookingRequests.mockResolvedValue({ requests: [older as ListPendingBookingRequestsResultRequest] });
    expect(await kinFact()).toBe('Rex');
  });
  it('a cancellation for a nameless Kin counts it too', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation({ kinNames: [], kinIds: ['k1', 'k2'] })] });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: /The Devlins/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Kin').nextElementSibling).toHaveTextContent('2 (names not on file)');
  });
});
describe('VisitRequestsSection: whose request it is (#1577)', () => {
  it('names the household on every kind of card', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();
    const titles = [...document.querySelectorAll('.visit-requests__row-title')].map((n) => n.textContent);
    expect(titles).toEqual(expect.arrayContaining(['The Wrens', 'The Devlins', 'The Rivera Home']));
  });
  it('says plainly when the household name did not read, rather than showing the service in its place', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation({ kinfolkName: null })] });
    render(<VisitRequestsSection />);
    await openQueue();
    expect(await screen.findByText('Household name not on file')).toBeInTheDocument();
  });
  it('opens the request from the card body, with every visit, the notes and the household', async () => {
    listPendingBookingRequests.mockResolvedValue({
      requests: [
        newBooking({
          visitCount: 2,
          visits: [
            {
              visitId: 'v1',
              serviceId: 's1',
              serviceType: 'Dog Walk',
              startTimeMs: CURRENT_MS,
              startTimePending: false,
              requestedDate: null,
              timeBlockLabel: null,
              lengthMinutes: 30,
            },
            {
              visitId: 'v2',
              serviceId: 's1',
              serviceType: 'Dog Walk',
              startTimeMs: CURRENT_MS + 24 * 60 * 60 * 1000,
              startTimePending: false,
              requestedDate: null,
              timeBlockLabel: null,
              lengthMinutes: 90,
            },
          ],
        }),
      ],
    });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: /The Rivera Home/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New request from The Rivera Home' });
    expect(dialog).toHaveTextContent('Rex');
    expect(dialog).toHaveTextContent(`${whenLabel(CURRENT_MS, BIZ)} · Dog Walk · 30 min`);
    expect(dialog).toHaveTextContent('1 hr 30 min');
    expect(dialog).toHaveTextContent('Back door code 1234');
  });
  it('Accept from the opened request goes to the confirm step, which names the household', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: /The Rivera Home/ }));
    const detail = await screen.findByRole('dialog', { name: 'New request from The Rivera Home' });
    await userEvent.click(within(detail).getByRole('button', { name: 'Accept' }));
    const confirm = await screen.findByRole('dialog', { name: 'Book this request for The Rivera Home' });
    expect(confirm).toHaveTextContent('Dog Walk · Rex');
    expect(screen.queryByRole('dialog', { name: 'New request from The Rivera Home' })).toBeNull();
  });
  it.each([
    ['reschedule', 'accept', 'Move this visit for The Wrens'],
    ['reschedule', 'decline', 'Decline this new time from The Wrens'],
    ['cancel', 'accept', 'Cancel this visit for The Devlins'],
    ['cancel', 'decline', 'Keep this visit for The Devlins'],
    ['newBooking', 'decline', 'Turn down this request from The Rivera Home'],
  ] as const)('the %s %s dialog is titled with the household', async (kind, decision, title) => {
    if (kind === 'reschedule') listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    if (kind === 'cancel') listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    if (kind === 'newBooking') listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(
      await screen.findByRole('button', { name: decision === 'accept' ? 'Accept' : 'Decline' }),
    );
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
  });
});

describe('VisitRequestsSection stays live (#1607)', () => {
  it('reads the queues again when the screen files a request, keeping the rows on screen meanwhile', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    const { rerender } = render(<VisitRequestsSection refreshKey={0} />);
    await openQueue();
    expect(await screen.findByText('Morning drop-in · Biscuit')).toBeInTheDocument();
    expect(listRescheduleRequests).toHaveBeenCalledTimes(1);
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    rerender(
      <ToastProvider>
        <VisitRequestsSection refreshKey={1} />
      </ToastProvider>,
    );
    // The row already shown stays while the next read is in flight.
    expect(screen.getByText('Morning drop-in · Biscuit')).toBeInTheDocument();
    expect(await screen.findByText('Evening sit · Nutmeg')).toBeInTheDocument();
    expect(listRescheduleRequests).toHaveBeenCalledTimes(2);
    expect(screen.getByText('2 WAITING')).toBeInTheDocument();
  });
});

/**
 * #1864: the walk filed a request and watched Bookings for 70 seconds while
 * the count stood at 5 WAITING and the open list did not change. #1607's
 * 60-second poll plus a slow callable was not live. The queue now reads again
 * the moment the live signal moves.
 */
describe('VisitRequestsSection is live on a household ask (#1864)', () => {
  it('watches all three queues', () => {
    listRescheduleRequests.mockReturnValue(new Promise(() => {}));
    render(<VisitRequestsSection />);
    expect(liveSignal.kinds.at(-1)?.slice().sort()).toEqual(['cancel', 'newBooking', 'reschedule']);
  });

  it('a new request lands first, and the count moves, without a reload or a poll', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking({ batchId: 'b-old', kinfolkName: 'The Wrens' })] });
    const { rerender } = render(<VisitRequestsSection />);
    expect(await screen.findByText('1 WAITING')).toBeInTheDocument();
    expect(listPendingBookingRequests).toHaveBeenCalledTimes(1);

    // A Kinfolk files a request: Firestore tells the listener, the signal moves.
    listPendingBookingRequests.mockResolvedValue({
      requests: [
        newBooking({ batchId: 'b-old', kinfolkName: 'The Wrens' }),
        newBooking({ batchId: 'b-new', kinfolkName: 'The Rivera Home', requestedAtMs: CURRENT_MS + 60_000 }),
      ],
    });
    liveSignal.value = 1;
    rerender(
      <ToastProvider>
        <VisitRequestsSection />
      </ToastProvider>,
    );
    expect(await screen.findByText('2 WAITING')).toBeInTheDocument();
    expect(listPendingBookingRequests).toHaveBeenCalledTimes(2);
    await openQueue();
    const titles = screen.getAllByText(/^The (Wrens|Rivera Home)$/).map((el) => el.textContent);
    expect(titles[0]).toBe('The Rivera Home');
  });

  it('reads nothing again while the signal stands still', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    const { rerender } = render(<VisitRequestsSection />);
    expect(await screen.findByText('1 WAITING')).toBeInTheDocument();
    rerender(
      <ToastProvider>
        <VisitRequestsSection />
      </ToastProvider>,
    );
    expect(listPendingBookingRequests).toHaveBeenCalledTimes(1);
  });
});

/**
 * #2028: Open on a "Kinfolk requested a KinCare visit" notice showed "Booking
 * unavailable". It now opens the request's own card, ready to Accept or
 * Decline.
 */
describe('VisitRequestsSection opens the request a notice named (#2028)', () => {
  it('arrives unfolded with that request open, ready to answer', async () => {
    listPendingBookingRequests.mockResolvedValue({
      requests: [
        newBooking({ batchId: 'b-other', kinfolkName: 'The Wrens' }),
        newBooking({ kinfolkId: 'fam-3', batchId: 'b3', kinfolkName: 'The Rivera Home' }),
      ],
    });
    render(<VisitRequestsSection focusRequest={{ kinfolkId: 'fam-3', batchId: 'b3' }} />);
    const dialog = await screen.findByRole('dialog', { name: 'New request from The Rivera Home' });
    expect(within(dialog).getByRole('button', { name: 'Accept' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    // The queue is open behind it.
    expect(screen.getByRole('button', { name: 'Hide' })).toBeInTheDocument();
  });

  it('shows the loading cue while the queue reads, then the card', async () => {
    let settle: (v: { requests: ListPendingBookingRequestsResultRequest[] }) => void = () => {};
    listPendingBookingRequests.mockReturnValue(new Promise((res) => (settle = res)));
    render(<VisitRequestsSection focusRequest={{ kinfolkId: 'fam-3', batchId: 'b3' }} />);
    expect(screen.getByText('Checking for requests…')).toBeInTheDocument();
    settle({ requests: [newBooking()] });
    expect(await screen.findByRole('dialog', { name: 'New request from The Rivera Home' })).toBeInTheDocument();
  });

  it('says so when the request is no longer waiting, instead of "Booking unavailable"', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [] });
    render(<VisitRequestsSection focusRequest={{ kinfolkId: 'fam-3', batchId: 'b3' }} />);
    expect(await screen.findByText('That request is no longer waiting')).toBeInTheDocument();
    expect(screen.queryByText('Booking unavailable')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('That request is no longer waiting')).toBeNull();
  });

  // #2367: Bookings says what became of the booking (its visits, or gone).
  it('hands a request it does not hold back to the caller, once, and draws no note', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking({ batchId: 'b-other' })] });
    const onFocusNotWaiting = vi.fn();
    render(<VisitRequestsSection focusRequest={{ kinfolkId: 'fam-3', batchId: 'b3' }} onFocusNotWaiting={onFocusNotWaiting} />);
    await waitFor(() => expect(onFocusNotWaiting).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('That request is no longer waiting')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not hand a waiting request back: its card opens as before', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    const onFocusNotWaiting = vi.fn();
    render(<VisitRequestsSection focusRequest={{ kinfolkId: 'fam-3', batchId: 'b3' }} onFocusNotWaiting={onFocusNotWaiting} />);
    expect(await screen.findByRole('dialog', { name: 'New request from The Rivera Home' })).toBeInTheDocument();
    expect(onFocusNotWaiting).not.toHaveBeenCalled();
  });

  it('opens the card once: closing it does not bring it back when the queue reads again', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    const { rerender } = render(<VisitRequestsSection focusRequest={{ kinfolkId: 'fam-3', batchId: 'b3' }} />);
    const dialog = await screen.findByRole('dialog', { name: 'New request from The Rivera Home' });
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!);
    liveSignal.value = 1;
    rerender(
      <ToastProvider>
        <VisitRequestsSection focusRequest={{ kinfolkId: 'fam-3', batchId: 'b3' }} />
      </ToastProvider>,
    );
    await waitFor(() => expect(listPendingBookingRequests).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/**
 * #2313: an Auntie reads the new booking requests (`listPendingBookingRequests`
 * is hers) and answers none. Accept and Decline go through
 * `manageBookingSeries`, which refuses her, and the reschedule and
 * cancellation queues refuse her the read, which showed as a failed load.
 */
describe('VisitRequestsSection for an Auntie (#2313)', () => {
  it('reads only the queue she is allowed, and reports no failed load for the other two', async () => {
    listRescheduleRequests.mockRejectedValue(new Error('Admin claim required.'));
    listCancelRequests.mockRejectedValue(new Error('Admin claim required.'));
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection isAuntie />);
    await openQueue();
    expect(await screen.findByText('New request')).toBeInTheDocument();
    expect(listPendingBookingRequests).toHaveBeenCalled();
    expect(listRescheduleRequests).not.toHaveBeenCalled();
    expect(listCancelRequests).not.toHaveBeenCalled();
    expect(screen.queryByText("One of these queues didn't load")).toBeNull();
    expect(screen.queryByText(/Admin claim required/)).toBeNull();
  });

  it('draws no Accept or Decline on the card or in its detail', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection isAuntie />);
    await openQueue();
    await screen.findByText('New request');
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
    await userEvent.click(screen.getByText('The Rivera Home'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0);
    expect(within(dialog).queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Decline' })).toBeNull();
    expect(approveBookingRequest).not.toHaveBeenCalled();
    expect(declineBookingRequest).not.toHaveBeenCalled();
  });

  it('says so when her one queue fails', async () => {
    listPendingBookingRequests.mockRejectedValue(new Error('unavailable'));
    render(<VisitRequestsSection isAuntie />);
    expect(await screen.findByText("One of these queues didn't load")).toBeInTheDocument();
    expect(screen.getByText(/New booking requests: unavailable/)).toBeInTheDocument();
  });

  it('keeps Accept and Decline, and all three reads, for the owner', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    render(<VisitRequestsSection />);
    await openQueue();
    await screen.findByText('New request');
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    expect(listRescheduleRequests).toHaveBeenCalled();
    expect(listCancelRequests).toHaveBeenCalled();
  });
});

describe('acceptAssigneeLine (#1870)', () => {
  const owner = { uid: 'u1', displayName: 'e2e-admin@tribetails.com', email: 'e2e-admin@tribetails.com', role: 'owner' as const };
  it('uses the stored name', () => {
    expect(acceptAssigneeLine({ assignedAuntieUid: 'u1', auntieDisplayName: 'Auntie Ruth' }, null)).toBe('Assigned to Auntie Ruth.');
  });

  it('waits on the roster for a nameless assignee, then never shows an email', () => {
    expect(acceptAssigneeLine({ assignedAuntieUid: 'u1', auntieDisplayName: null }, null)).toBeNull();
    expect(acceptAssigneeLine({ assignedAuntieUid: 'u1', auntieDisplayName: null }, [owner])).toBe('Assigned to the Office.');
    expect(acceptAssigneeLine({ assignedAuntieUid: 'u1', auntieDisplayName: 'e2e-admin@tribetails.com' }, [owner])).toBe(
      'Assigned to the Office.',
    );
    expect(acceptAssigneeLine({ assignedAuntieUid: 'gone', auntieDisplayName: null }, [owner])).toBe('Assigned to a staff member.');

  });

  it('says nothing when the server sends no assignee at all (a deploy from before #1870)', () => {
    expect(acceptAssigneeLine({ auntieDisplayName: null } as never, null)).toBeNull();
  });

  it('says when nobody is assigned', () => {
    expect(acceptAssigneeLine({ assignedAuntieUid: null, auntieDisplayName: null }, null)).toMatch(/No Auntie is assigned yet/);
  });
});

/** #2919: every answer says who will be told before it is sent, and who was after. */
describe('VisitRequestsSection: what the household is told (#2919)', () => {
  const OFF = { willNotify: false, reason: 'household_notices_off', name: null, channels: [] };
  const OPTED_OUT = { told: false, reason: 'household_prefs_suppressed', name: null, channels: [] };
  const booked = { affectedVisits: 4, failedVisits: 0, newlyConfirmed: 4 };
  async function openAnswer(button: 'Accept' | 'Decline') {
    render(<VisitRequestsSection />);
    await openQueue();
    await userEvent.click(await screen.findByRole('button', { name: button }));
    return screen.findByRole('dialog');
  }

  it('with notices off, Book it says nobody will be told, and then that nobody was', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    previewHouseholdNotice.mockResolvedValue(OFF);
    approveBookingRequest.mockResolvedValue({ ...booked, householdNotified: false, notice: HELD });
    const dialog = await openAnswer('Accept');
    expect(
      await within(dialog).findByText('Nobody will be told: notices to households are off in Settings.'),
    ).toBeInTheDocument();
    expect(previewHouseholdNotice).toHaveBeenCalledWith('fam-3', 'kincare.booking.confirm');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book it' }));
    expect(
      await screen.findByText(
        'The Rivera Home: Approved. All 4 visits are on the schedule. Nobody was told: notices to households are off in Settings.',
      ),
    ).toBeInTheDocument();
  });

  it('a household that turned the notice off is named as the reason', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    declineBookingRequest.mockResolvedValue({ ...booked, householdNotified: false, notice: OPTED_OUT });
    const dialog = await openAnswer('Decline');
    expect(previewHouseholdNotice).toHaveBeenCalledWith('fam-3', 'kincare.request.declined');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send the decline' }));
    expect(
      await screen.findByText(/Nothing was booked\. Nobody was told: this notice is turned off for The Rivera Home\./),
    ).toBeInTheDocument();
  });

  it('a server from before the notice was returned is not taken at its word', async () => {
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    approveBookingRequest.mockResolvedValue({ ...booked, householdNotified: true });
    const dialog = await openAnswer('Accept');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Book it' }));
    expect(
      await screen.findByText('The Rivera Home: Approved. All 4 visits are on the schedule.'),
    ).toBeInTheDocument();
  });

  it('says nothing about the household when the server could not be asked', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    listPendingBookingRequests.mockResolvedValue({ requests: [newBooking()] });
    previewHouseholdNotice.mockRejectedValue(new Error('offline'));
    const dialog = await openAnswer('Accept');
    await waitFor(() => expect(within(dialog).queryByText('Checking who will be told.')).toBeNull());
    expect(within(dialog).queryByText(/will get|Nobody will be told/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Book it' })).toBeEnabled();
  });
  it.each([
    ['Accept', 'kincare.booking.cancel', 'Cancel it', /Cancelled\. .*Nobody was told: notices to households are off/],
    ['Decline', 'kincare.cancel.declined', 'Send the decline', /stays on the schedule\. Nobody was told: notices to households are off/],
  ] as const)('%s on a cancellation asks about %s and reports it', async (button, key, confirm, said) => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    previewHouseholdNotice.mockResolvedValue(OFF);
    resolveBookingCancellationRequest.mockResolvedValue({ sessionUpdated: true, notice: HELD });
    const dialog = await openAnswer(button);
    expect(await within(dialog).findByText(/^Nobody will be told/)).toBeInTheDocument();
    expect(previewHouseholdNotice).toHaveBeenCalledWith('fam-2', key);
    await userEvent.click(within(dialog).getByRole('button', { name: confirm }));
    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it('accepting a new time on a booked visit asks about the change and reports it', async () => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule()] });
    resolveBookingRescheduleRequest.mockResolvedValue({ sessionUpdated: true, notice: SENT });
    const dialog = await openAnswer('Accept');
    expect(await within(dialog).findByText('The Wrens will get an email.')).toBeInTheDocument();
    expect(previewHouseholdNotice).toHaveBeenCalledWith('fam-1', 'kincare.changed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move it' }));
    expect(await screen.findByText(/now show the new time\. The Wrens was sent an email\./)).toBeInTheDocument();
  });
  it.each([
    ['a declined new time', 'Decline', 'confirmed'],
    ['a new time on a visit not booked yet', 'Accept', 'requested'],
  ] as const)('%s sends no notice, and the step says so without asking', async (_name, button, status) => {
    listRescheduleRequests.mockResolvedValue({ requests: [reschedule({ status })] });
    const dialog = await openAnswer(button);
    expect(within(dialog).getByText('No notice goes to The Wrens for this.')).toBeInTheDocument();
    expect(previewHouseholdNotice).not.toHaveBeenCalled();
  });
});

/** #2907: a request whose time has gone by is marked, and never offered as bookable. */
describe('VisitRequestsSection: requests whose time has passed (#2907)', () => {
  const HOUR = 3_600_000;
  const visit = (over: Partial<ListPendingBookingRequestsResultRequest['visits'][number]>) => ({
    visitId: 'x',
    serviceId: null,
    serviceType: null,
    startTimeMs: null,
    startTimePending: false,
    requestedDate: null,
    timeBlockLabel: null,
    lengthMinutes: 30,
    ...over,
  });
  const single = (startTimeMs: number) =>
    newBooking({
      visitCount: 1,
      firstStartTimeMs: startTimeMs,
      lastStartTimeMs: startTimeMs,
      startTimeMsList: [startTimeMs],
      visits: [visit({ startTimeMs })],
    });
  async function show(request: ListPendingBookingRequestsResultRequest) {
    listPendingBookingRequests.mockResolvedValue({ requests: [request] });
    render(<VisitRequestsSection />);
    await openQueue();
  }

  it('marks the row and offers only Decline', async () => {
    await show(single(TODAY.getTime() - 1));
    expect(screen.getByText('Time passed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
  });

  it('a start exactly at now is still ahead', async () => {
    await show(single(TODAY.getTime()));
    expect(screen.queryByText('Time passed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
  });

  it('the opened request says what to do instead, with no Accept', async () => {
    await show(single(TODAY.getTime() - HOUR));
    await userEvent.click(screen.getByText('The Rivera Home'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/record it with New visit on Schedule/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it('a series with some dates gone counts them, marks each one, and points at New booking', async () => {
    await show(
      newBooking({
        visitCount: 3,
        visits: [
          visit({ visitId: 'a', startTimeMs: TODAY.getTime() - 24 * HOUR }),
          visit({ visitId: 'b', startTimeMs: TODAY.getTime() + 24 * HOUR }),
          visit({ visitId: 'c', startTimeMs: TODAY.getTime() + 48 * HOUR }),
        ],
      }),
    );
    expect(screen.getByText('1 of 3 visits passed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    await userEvent.click(screen.getByText('The Rivera Home'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/1 of the 3 visits in this request has passed.*use New booking/)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/ · Passed$/)).toHaveLength(1);
  });

  it('a night with no start time has passed once its date is before today', async () => {
    const night = (requestedDate: string) =>
      newBooking({
        visitCount: 1,
        firstStartTimeMs: null,
        lastStartTimeMs: null,
        startTimeMsList: [],
        visits: [visit({ startTimePending: true, requestedDate })],
      });
    await show(night('2026-08-09'));
    expect(screen.getByText('Time passed')).toBeInTheDocument();
  });

  it('a new time that has passed cannot be accepted, and the visit keeps its own', async () => {
    listRescheduleRequests.mockResolvedValue({
      requests: [reschedule({ proposedStartTimeMs: TODAY.getTime() - HOUR })],
    });
    render(<VisitRequestsSection />);
    await openQueue();
    expect(screen.getByText('Time passed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    await userEvent.click(screen.getByText('The Wrens'));
    expect(await screen.findByText(/Decline it and the visit keeps its current time/)).toBeInTheDocument();
  });

  it('a cancellation of a visit that has passed can still be answered', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation({ startTimeMs: TODAY.getTime() - HOUR })] });
    render(<VisitRequestsSection />);
    await openQueue();
    expect(screen.queryByText('Time passed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
  });

  it('a time that passes while the step is open is caught before anything is sent', async () => {
    await show(single(TODAY.getTime() + HOUR));
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    vi.setSystemTime(new Date(TODAY.getTime() + 2 * HOUR));
    await userEvent.click(await screen.findByRole('button', { name: 'Book it' }));
    expect(await screen.findByRole('button', { name: 'Decline it' })).toBeInTheDocument();
    expect(approveBookingRequest).not.toHaveBeenCalled();
  });

  it('wakes the answering service as the queue opens, one call per kind waiting', async () => {
    listCancelRequests.mockResolvedValue({ requests: [cancellation()] });
    await show(newBooking());
    await waitFor(() => expect(warmCallable).toHaveBeenCalledWith('manageBookingSeries'));
    expect(warmCallable).toHaveBeenCalledWith('resolveBookingCancellationRequest');
    expect(warmCallable).not.toHaveBeenCalledWith('resolveBookingRescheduleRequest');
  });
});
