// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { createKinCareSession } = vi.hoisted(() => ({ createKinCareSession: vi.fn() }));
vi.mock('../api/scheduleWrite', async () => {
  const actual = await vi.importActual<typeof import('../api/scheduleWrite')>('../api/scheduleWrite');
  return { ...actual, createKinCareSession };
});

// #2185: who is signed in, for the one line that would name Settings.
const { seat } = vi.hoisted(() => ({ seat: { caretaker: false } }));
vi.mock('../lib/sessionSeat', async (orig) => ({
  ...(await orig<typeof import('../lib/sessionSeat')>()),
  currentSessionSeat: async () => ({ uid: 'u1', caretaker: seat.caretaker }),
}));
// #1822: the household's Kin, and whether they can be chosen, are the server's answer.
const { getHouseholdKinRoster } = vi.hoisted(() => ({ getHouseholdKinRoster: vi.fn() }));
vi.mock('../api/kinRoster', () => ({ getHouseholdKinRoster }));
const ROSTER = [
  { id: 'k1', name: 'Biscuit', householdId: null },
  { id: 'k2', name: 'Gravy', householdId: null },
];
beforeEach(() => {
  getHouseholdKinRoster.mockReset().mockResolvedValue({ kin: ROSTER, chooseKin: false });
});
import { NewVisitDialog, NEW_VISIT_MINUTES_MESSAGE } from './NewVisitDialog';

// #1838/#2027/#1841: the confirms ask the server who a household notice reaches.
const { previewHouseholdNotice } = vi.hoisted(() => ({ previewHouseholdNotice: vi.fn() }));
vi.mock('../api/visitNoticePreview', async (orig) => ({
  ...(await orig<typeof import('../api/visitNoticePreview')>()),
  previewHouseholdNotice,
}));
beforeEach(() => {
  previewHouseholdNotice
    .mockReset()
    .mockResolvedValue({ willNotify: true, reason: null, name: 'Dre East', channels: ['email'] });
});


// #1574: the fixtures here are fixed 2026 dates, and a visit is never moved
// into the past (nor a New visit scheduled there). The clock is pinned before
// the earliest of them; only Date is faked, so userEvent's timers run as normal.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

// #1155: device America/Los_Angeles, business America/Chicago.
let originalTz: string | undefined;
beforeAll(() => {
  originalTz = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
});
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const onClose = vi.fn();
const onCreated = vi.fn();
const user = userEvent.setup();

/** The operator's real catalog shape: a name -> dollars-as-string map. */
const SERVICE_RATES = { '30Minute': '25', 'Half-Day 6Hrs': '100', Consultation: '' };

beforeEach(() => {
  createKinCareSession.mockReset().mockResolvedValue({ ok: true, sessionId: 'sess-9' });
  onClose.mockReset();
  onCreated.mockReset();
});

function open(over: Partial<Parameters<typeof NewVisitDialog>[0]> = {}) {
  render(
    <NewVisitDialog
      households={[
        { id: 'kf1', label: 'Ada Lovelace' },
        { id: 'kf2', label: 'Grace Hopper' },
      ]}
      serviceRates={SERVICE_RATES}
      serviceDurations={{}}
      initialDate="2026-07-16"
      businessZone="America/Chicago"
      onClose={onClose}
      onCreated={onCreated}
      {...over}
    />,
  );
}

function refusal(code: string, message: string) {
  return Object.assign(new Error(message), { code: 'functions/failed-precondition', details: { code } });
}

async function fillHouseholdAndService(service = '30Minute · $25') {
  await user.selectOptions(screen.getByLabelText('Household'), 'kf1');
  await user.selectOptions(screen.getByLabelText('Service'), screen.getByRole('option', { name: service }));
}

describe('NewVisitDialog', () => {
  // #1827: the sentence that opened the body is the title's info tip, so the
  // title reads alone and a screen reader still hears it as the description.
  it('carries its explanation as the title tip, not a paragraph under the title', () => {
    open();
    const title = screen.getByRole('heading', { name: 'New visit' });
    const tip = document.getElementById(title.getAttribute('aria-describedby') ?? '');
    expect(tip).toHaveAttribute('role', 'tooltip');
    expect(tip).toHaveTextContent(/^Puts a confirmed visit on the calendar now\./);
    expect(screen.queryByText(/Puts a confirmed visit/, { selector: 'p' })).toBeNull();
  });

  /**
   * The service picker is the whole billing chain: a session carries no price,
   * so `listUninvoicedSessions` looks this exact string up in
   * `business_settings.serviceRates`. Free text would come back unpriceable.
   */
  it('offers the operator’s configured KinCare types, shortest first, with their rates', () => {
    open();
    const labels = Array.from(screen.getByLabelText('Service').querySelectorAll('option')).map(
      (o) => o.textContent,
    );
    expect(labels).toEqual([
      'Pick a service…',
      '30Minute · $25',
      'Half-Day 6Hrs · $100',
      // A type whose name states no duration sorts last, and a blank rate still
      // lists: an unpriced service must not vanish from the picker.
      'Consultation',
    ]);
  });

  it('says so out loud when nothing is configured, rather than offering a made-up list', () => {
    open({ serviceRates: {} });
    expect(screen.getByText(/No KinCare types are configured yet/)).toBeInTheDocument();
  });

  it('#2185: the owner is sent to Settings, word for word', () => {
    seat.caretaker = false;
    open({ serviceRates: {} });
    expect(
      screen.getByText('No KinCare types are configured yet. Add them in Settings, so the visit can be priced.'),
    ).toBeInTheDocument();
  });

  it('#2185: an Auntie is told to ask the owner, and no Settings screen is named', async () => {
    seat.caretaker = true;
    try {
      open({ serviceRates: {} });
      expect(
        await screen.findByText('No KinCare types are set up yet. Ask the owner to add them.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Settings/)).toBeNull();
    } finally {
      seat.caretaker = false;
    }
  });

  it('prefills the duration from the picked service, and sends the canonical name', async () => {
    open();
    await fillHouseholdAndService();
    expect(screen.getByLabelText('Minutes')).toHaveValue(30);

    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({
      kinfolkId: 'kf1',
      serviceType: '30Minute',
      serviceDurationMinutes: 30,
      // Every visit covers every Kin: nothing named, the server stores them all.
      kinIds: [],
    });
  });

  it('an operator-stated duration wins over the one parsed out of the name', async () => {
    open({ serviceDurations: { '30Minute': '45' } });
    await fillHouseholdAndService('30Minute · $25');
    expect(screen.getByLabelText('Minutes')).toHaveValue(45);
  });

  /** A move never resizes a visit, and neither does a create: end = start + duration. */
  it('computes the end from the duration, as UTC-suffixed ISO', async () => {
    open();
    await fillHouseholdAndService('Half-Day 6Hrs · $100');
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));

    const args = createKinCareSession.mock.calls[0]![0];
    // 09:00 on the BUSINESS clock (Chicago, CDT) is 14:00Z; the LA device would give 16:00Z.
    expect(args.startTime).toBe('2026-07-16T14:00:00.000Z');
    expect(args.endTime).toBe('2026-07-16T20:00:00.000Z');
    expect(args.serviceDurationMinutes).toBe(360);
    expect(onCreated).toHaveBeenCalledWith('sess-9', expect.any(String));
  });

  it('will not submit without a household and a service', async () => {
    open();
    expect(screen.getByRole('button', { name: 'Schedule visit' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Household'), 'kf1');
    expect(screen.getByRole('button', { name: 'Schedule visit' })).toBeDisabled();
    expect(createKinCareSession).not.toHaveBeenCalled();
  });

  // #2023: the dim button said nothing about why.
  it('names what the dim button is waiting for, and drops the line once it is all there', async () => {
    open();
    expect(screen.getByTestId('new-visit-missing')).toHaveTextContent('Pick a household and a service to schedule.');
    await user.selectOptions(screen.getByLabelText('Household'), 'kf1');
    expect(screen.getByTestId('new-visit-missing')).toHaveTextContent('Pick a service to schedule.');
    await user.selectOptions(screen.getByLabelText('Service'), screen.getByRole('option', { name: '30Minute · $25' }));
    expect(screen.queryByTestId('new-visit-missing')).toBeNull();
  });

  // #2023: -5 drew a red outline with no words, and 99999 (69 days) was accepted.
  it.each(['-5', '0', '99999', '1441', '2.5'])('refuses %s minutes, says what is allowed, and sends nothing', async (typed) => {
    open();
    await fillHouseholdAndService();
    const minutes = screen.getByLabelText('Minutes');
    await user.clear(minutes);
    await user.type(minutes, typed);
    expect(minutes).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(NEW_VISIT_MINUTES_MESSAGE);
    expect(minutes).toHaveAccessibleDescription(NEW_VISIT_MINUTES_MESSAGE);
    const button = screen.getByRole('button', { name: 'Schedule visit' });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(createKinCareSession).not.toHaveBeenCalled();
  });

  it('takes the longest visit the server takes, 1440 minutes, with no message', async () => {
    open();
    await fillHouseholdAndService();
    const minutes = screen.getByLabelText('Minutes');
    await user.clear(minutes);
    await user.type(minutes, '1440');
    expect(minutes).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByText(NEW_VISIT_MINUTES_MESSAGE)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ serviceDurationMinutes: 1440 });
  });

  // ── the refusal path ───────────────────────────────────────────────────────

  it('surfaces the server’s sentence when the slot is already occupied', async () => {
    createKinCareSession.mockRejectedValueOnce(
      refusal('visit_overlap_conflict', 'That time is already taken: visit 1 overlaps a visit already booked.'),
    );
    open();
    await fillHouseholdAndService();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));

    expect(screen.getByText('Couldn’t schedule the visit')).toBeInTheDocument();
    expect(screen.getByText(/overlaps a visit already booked/)).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('the override retry carries the flag that matches the refusal, not the other one', async () => {
    createKinCareSession
      .mockRejectedValueOnce(refusal('booking_busy_conflict', 'This time is not available: … busy block …'))
      .mockResolvedValueOnce({ ok: true, sessionId: 'sess-9' });
    open();
    await fillHouseholdAndService();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(screen.getByText(/imported Google Calendar busy block/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Schedule anyway' }));
    const retry = createKinCareSession.mock.calls[1]![0];
    expect(retry).toMatchObject({ overrideBusyConflict: true });
    expect(retry).not.toHaveProperty('overrideVisitConflict');
  });

  it('a company closure is final: no override is offered', async () => {
    createKinCareSession.mockRejectedValueOnce(
      refusal('company_holiday_conflict', 'This date is not available. The business is closed.'),
    );
    open();
    await fillHouseholdAndService();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));

    expect(screen.getByText(/The business is closed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Schedule anyway' })).toBeNull();
  });
});

/**
 * #1574, operator ruling 2026-11-05: a visit created with a past date is
 * allowed only as already Completed, never Scheduled. The form reads the clock
 * (pinned above to 2026-06-01 00:00Z, which is 2026-05-31 19:00 in Chicago).
 */
describe('NewVisitDialog, a window in the past (#1574)', () => {
  it('a window that has ended offers "Record completed visit" and sends recordAsCompleted', async () => {
    open({ initialDate: '2026-05-20' });
    await fillHouseholdAndService();
    expect(screen.queryByRole('button', { name: 'Schedule visit' })).toBeNull();
    expect(screen.getByText(/recorded as completed\. The household is not notified\./)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Record completed visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({
      startTime: '2026-05-20T14:00:00.000Z',
      endTime: '2026-05-20T14:30:00.000Z',
      recordAsCompleted: true,
    });
    expect(onCreated).toHaveBeenCalledWith('sess-9', expect.any(String));
  });

  it('a window still ahead is scheduled and never carries the flag', async () => {
    open({ initialDate: '2026-06-10' });
    await fillHouseholdAndService();
    expect(screen.queryByText(/recorded as completed/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).not.toHaveProperty('recordAsCompleted');
  });

  it('a window under way right now can be neither, and says so', async () => {
    // 09:00 to 21:00 Chicago on 2026-05-31 straddles the pinned 19:00.
    open({ initialDate: '2026-05-31' });
    await fillHouseholdAndService();
    await user.clear(screen.getByLabelText('Minutes'));
    await user.type(screen.getByLabelText('Minutes'), '720');

    expect(screen.getByRole('alert')).toHaveTextContent('That visit would already be under way.');
    expect(screen.getByRole('button', { name: 'Schedule visit' })).toBeDisabled();
    expect(createKinCareSession).not.toHaveBeenCalled();
  });
});
/**
 * #1841 (operator ruling 2026-11-12): New visit has a per-visit "Send the
 * household a confirmation" control, on by default, never offered for a past
 * visit recorded as completed, and the form says what will happen. Before
 * this the form said nothing and the household was sent nothing.
 */
describe('NewVisitDialog, the household confirmation (#1841)', () => {
  it('HAPPY: on by default, the form names who will get what, and the summary says who was told', async () => {
    createKinCareSession.mockResolvedValue({
      ok: true,
      sessionId: 'sess-9',
      notice: { told: true, reason: null, name: 'Dre East', channels: ['email'] },
    });
    open();
    await fillHouseholdAndService();
    expect(screen.getByRole('checkbox', { name: 'Send the household a confirmation' })).toBeChecked();
    expect(await screen.findByText('Dre East will get an email.')).toBeInTheDocument();
    expect(previewHouseholdNotice).toHaveBeenCalledWith('kf1', 'kincare.booking.confirm');
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ notifyHousehold: true });
    expect(onCreated).toHaveBeenCalledWith('sess-9', 'Visit scheduled. Dre East was sent an email.');
  });
  it('SAD: turned off, the form says nobody will be told and the server is asked to send nothing', async () => {
    createKinCareSession.mockResolvedValue({
      ok: true,
      sessionId: 'sess-9',
      notice: { told: false, reason: 'not_requested', name: 'Ada Lovelace', channels: [] },
    });
    open();
    await fillHouseholdAndService();
    await user.click(screen.getByRole('checkbox', { name: 'Send the household a confirmation' }));
    expect(screen.getByText('Nobody will be told about this visit.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ notifyHousehold: false });
    expect(onCreated).toHaveBeenCalledWith('sess-9', 'Visit scheduled. No confirmation was sent.');
  });
  it('NEGATIVE: never offered for a past visit recorded as completed, and nothing is asked for', async () => {
    open({ initialDate: '2026-05-20' });
    await fillHouseholdAndService();
    expect(screen.queryByRole('checkbox', { name: 'Send the household a confirmation' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Record completed visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ recordAsCompleted: true, notifyHousehold: false });
    expect(onCreated).toHaveBeenCalledWith('sess-9', 'Visit recorded as completed.');
  });
  it('NEGATIVE: household notices off: the form says nobody will be told, before the visit is written', async () => {
    previewHouseholdNotice.mockResolvedValue({ willNotify: false, reason: 'household_notices_off', name: 'Dre East', channels: [] });
    open();
    await fillHouseholdAndService();
    expect(await screen.findByText('Nobody will be told: notices to households are off in Settings.')).toBeInTheDocument();
  });
  it('ERROR: an older server answers with no notice: the summary claims nothing about the household', async () => {
    createKinCareSession.mockResolvedValue({ ok: true, sessionId: 'sess-9' });
    open();
    await fillHouseholdAndService();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(onCreated).toHaveBeenCalledWith('sess-9', 'Visit scheduled.');
  });
});

// #1822, operator ruling 2026-11-12: every visit covers every Kin. New visit
// names the household's Kin and has no picker, unless the "Choose Kin for a
// visit" feature flag is on.
describe('NewVisitDialog, the Kin a visit covers (#1822)', () => {
  it('shows nothing about Kin until a household is picked', () => {
    open();
    expect(screen.queryByText('Kin covered')).toBeNull();
    expect(getHouseholdKinRoster).not.toHaveBeenCalled();
  });

  it('HAPPY, choosing off: names every Kin of the household and offers nothing to tick', async () => {
    open();
    await fillHouseholdAndService();
    expect(getHouseholdKinRoster).toHaveBeenCalledWith('kf1');
    expect(await screen.findByText('All Kin in this home')).toBeInTheDocument();
    expect(screen.getByText('Biscuit, Gravy')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Biscuit' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ kinfolkId: 'kf1', kinIds: [] });
  });

  it('HAPPY, choosing on: every Kin is ticked, and left alone the visit is for all of them', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: true });
    open();
    await fillHouseholdAndService();
    expect(await screen.findByRole('checkbox', { name: 'Biscuit' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Gravy' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ kinIds: [] });
  });

  it('choosing on: unticking a Kin sends only the Kin left ticked', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: true });
    open();
    await fillHouseholdAndService();
    await user.click(await screen.findByRole('checkbox', { name: 'Biscuit' }));

    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ kinIds: ['k2'] });
  });

  it('SAD, choosing on: with no Kin ticked it says so and will not schedule', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: ROSTER, chooseKin: true });
    open();
    await fillHouseholdAndService();
    await user.click(await screen.findByRole('checkbox', { name: 'Biscuit' }));
    await user.click(screen.getByRole('checkbox', { name: 'Gravy' }));

    expect(screen.getByText('Tick at least one Kin.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schedule visit' })).toBeDisabled();
    expect(createKinCareSession).not.toHaveBeenCalled();
  });

  it('NEGATIVE: picking another household starts over with all of its Kin', async () => {
    getHouseholdKinRoster.mockImplementation((id: string) =>
      Promise.resolve(
        id === 'kf1'
          ? { kin: ROSTER, chooseKin: true }
          : { kin: [{ id: 'k9', name: 'Pepper', householdId: null }], chooseKin: true },
      ),
    );
    open();
    await fillHouseholdAndService();
    await user.click(await screen.findByRole('checkbox', { name: 'Biscuit' }));
    await user.selectOptions(screen.getByLabelText('Household'), 'kf2');

    expect(await screen.findByRole('checkbox', { name: 'Pepper' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Gravy' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ kinfolkId: 'kf2', kinIds: [] });
  });

  it('shows a loading line while the Kin are on their way', async () => {
    getHouseholdKinRoster.mockReturnValue(new Promise(() => {}));
    open();
    await fillHouseholdAndService();
    expect(screen.getByText('Loading this household’s Kin…')).toBeInTheDocument();
  });

  it('ERROR: when the Kin cannot be loaded it says so, and the visit can still be scheduled for the whole home', async () => {
    getHouseholdKinRoster.mockRejectedValue(new Error('internal'));
    open();
    await fillHouseholdAndService();
    expect(
      await screen.findByText(
        'The Kin of this household could not be loaded. The visit still covers every Kin in the home.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession.mock.calls[0]![0]).toMatchObject({ kinIds: [] });
  });

  it('says a household has no Kin on file, and still schedules the visit', async () => {
    getHouseholdKinRoster.mockResolvedValue({ kin: [], chooseKin: true });
    open();
    await fillHouseholdAndService();
    expect(await screen.findByText('No Kin on this household yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Schedule visit' }));
    expect(createKinCareSession).toHaveBeenCalledTimes(1);
  });
});
describe('NewVisitDialog keyboard (#1993, #1994)', () => {
  it('Enter in Minutes schedules the visit once the button is lit', async () => {
    open();
    await fillHouseholdAndService();
    await user.click(screen.getByLabelText('Minutes'));
    await user.keyboard('{Enter}');
    expect(createKinCareSession).toHaveBeenCalledOnce();
  });
  it('Enter does nothing while the button is not lit', async () => {
    open();
    await user.click(screen.getByLabelText('Minutes'));
    await user.keyboard('{Enter}');
    expect(createKinCareSession).not.toHaveBeenCalled();
  });
  it('Escape after picking a household asks before closing', async () => {
    open();
    await user.selectOptions(screen.getByLabelText('Household'), 'kf1');
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Close and lose what you typed?')).toBeInTheDocument();
  });
});
