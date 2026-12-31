import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// #1574: the fixtures below are fixed 2026 dates, and every reschedule path now
// refuses a start that has already passed. The clock is pinned before the
// earliest of them so these tests keep testing what they were written for.
// Only Date is faked: timers and promises run as normal.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
});
import { buildDbMock } from './_helpers/mockDb';
import { callableRequest } from './_helpers/callableRequest';

/**
 * The office's end of the kinfolk reschedule ask (#399 item 2).
 *
 * Two assertions here carry the design. First: accepting writes BOTH records,
 * the kinCares doc the portal reads and the flat `kin_care_sessions` row the
 * admin schedule reads, because `admin/rescheduleBooking` only ever wrote the
 * second and a visit moved through it alone still reads at its old time in the
 * portal. Second: the mirror is written only when it exists, and its id is
 * `vis_{visitId}` unless the visit carries its own, the same rule
 * batchUpdateBookings follows.
 *
 * Authorisation is `wrapAdminCallable`, which these tests do not exercise
 * because they call the handler directly, the convention in this suite. The
 * gate is asserted once, over the wrapper, in wrapAdminCallable.test.ts.
 */
const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  writeAuditEntryFn: vi.fn(),
  guardCompanyHolidayConflictFn: vi.fn(),
  guardBookingBusyConflictFn: vi.fn(),
  guardVisitOverlapConflictFn: vi.fn(),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.writeAuditEntryFn }));
vi.mock('../src/lib/companyHolidayConflict', () => ({
  guardCompanyHolidayConflict: mocks.guardCompanyHolidayConflictFn,
}));
vi.mock('../src/lib/bookingBusyConflict', () => ({
  guardBookingBusyConflict: mocks.guardBookingBusyConflictFn,
}));
vi.mock('../src/lib/visitOverlapConflict', () => ({
  guardVisitOverlapConflict: mocks.guardVisitOverlapConflictFn,
}));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => '__SERVER_TS__' } };
});

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.writeAuditEntryFn.mockReset();
  mocks.writeAuditEntryFn.mockResolvedValue('audit-id');
  mocks.guardCompanyHolidayConflictFn.mockReset();
  mocks.guardCompanyHolidayConflictFn.mockResolvedValue(undefined);
  mocks.guardBookingBusyConflictFn.mockReset();
  mocks.guardBookingBusyConflictFn.mockResolvedValue(undefined);
  mocks.guardVisitOverlapConflictFn.mockReset();
  mocks.guardVisitOverlapConflictFn.mockResolvedValue(undefined);
});

const VISIT = 'families/f1/bookings/b1/kinCares/v1';
const NEW_START_MS = Date.UTC(2026, 8, 1, 15, 0, 0);
const NEW_END_MS = NEW_START_MS + 60 * 60 * 1000;

/** A Timestamp-shaped value with the two methods the handler calls. */
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });

function pendingVisit(extra: Record<string, unknown> = {}) {
  return {
    status: 'confirmed',
    startTime: ts(Date.UTC(2026, 7, 20, 9, 0, 0)),
    rescheduleRequestStatus: 'pending',
    rescheduleRequestedStartTime: ts(NEW_START_MS),
    rescheduleRequestedEndTime: ts(NEW_END_MS),
    rescheduleRequestReason: 'Flight moved',
    ...extra,
  };
}

const acceptArgs = { kinfolkId: 'f1', batchId: 'b1', visitId: 'v1', decision: 'accept' as const };

describe('resolveBookingRescheduleRequestHandler', () => {
  it('rejects an unauthenticated caller', async () => {
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs)),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('accepting moves the visit AND the flat session row', async () => {
    const ctx = buildDbMock({
      docs: {
        [VISIT]: pendingVisit(),
        'kin_care_sessions/vis_v1': { startTime: '2026-08-20T09:00:00.000Z' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');

    const res = await resolveBookingRescheduleRequestHandler(
      callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } }),
    );

    expect(res).toMatchObject({ ok: true, decision: 'accept', startTimeMs: NEW_START_MS, sessionUpdated: true });

    const visitWrite = ctx.writes.find((w) => w.path === VISIT);
    expect(visitWrite?.data?.['rescheduleRequestStatus']).toBe('accepted');
    expect((visitWrite?.data?.['startTime'] as { toMillis: () => number }).toMillis()).toBe(NEW_START_MS);

    const sessionWrite = ctx.writes.find((w) => w.path === 'kin_care_sessions/vis_v1');
    // ISO on the flat row, Timestamp on the subcollection doc. Two shapes, on purpose.
    expect(sessionWrite?.data?.['startTime']).toBe(new Date(NEW_START_MS).toISOString());
    expect(sessionWrite?.data?.['endTime']).toBe(new Date(NEW_END_MS).toISOString());
  });

  it('prefers the visit’s own sessionId over the derived vis_ id', async () => {
    const ctx = buildDbMock({
      docs: {
        [VISIT]: pendingVisit({ sessionId: 'sess-abc' }),
        'kin_care_sessions/sess-abc': { startTime: '2026-08-20T09:00:00.000Z' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    const res = await resolveBookingRescheduleRequestHandler(
      callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } }),
    );
    expect(res.sessionUpdated).toBe(true);
    expect(ctx.writes.some((w) => w.path === 'kin_care_sessions/sess-abc')).toBe(true);
  });

  it('still moves the visit when no mirror session exists, and says so', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit({ status: 'requested' }) } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    const res = await resolveBookingRescheduleRequestHandler(
      callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } }),
    );
    expect(res.sessionUpdated).toBe(false);
    expect(ctx.writes.filter((w) => w.path.startsWith('kin_care_sessions/'))).toHaveLength(0);
    expect(ctx.writes.find((w) => w.path === VISIT)?.data?.['rescheduleRequestStatus']).toBe('accepted');
  });

  it('refuses a proposal that lands on a company closure, before any write', async () => {
    mocks.guardCompanyHolidayConflictFn.mockRejectedValue(
      Object.assign(new Error('Tribe Tails is closed that day.'), { code: 'failed-precondition' }),
    );
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } })),
    ).rejects.toMatchObject({ message: 'Tribe Tails is closed that day.' });
    expect(ctx.writes).toHaveLength(0);
  });

  it('declining records the answer and leaves the visit where it is', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    const res = await resolveBookingRescheduleRequestHandler(
      callableRequest(
        { ...acceptArgs, decision: 'decline', note: 'That morning is fully booked.' },
        { uid: 'op-1', token: { admin: true } },
      ),
    );
    expect(res.decision).toBe('decline');
    const write = ctx.writes.find((w) => w.path === VISIT);
    expect(write?.data?.['rescheduleRequestStatus']).toBe('declined');
    expect(write?.data?.['rescheduleResponseNote']).toBe('That morning is fully booked.');
    expect(write?.data).not.toHaveProperty('startTime');
  });

  it('declines with no note, since the office does not owe a reason (#700)', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    const res = await resolveBookingRescheduleRequestHandler(
      callableRequest({ ...acceptArgs, decision: 'decline' }, { uid: 'op-1', token: { admin: true } }),
    );
    expect(res.decision).toBe('decline');
    const write = ctx.writes.find((w) => w.path === VISIT);
    expect(write?.data?.['rescheduleRequestStatus']).toBe('declined');
    expect(write?.data?.['rescheduleResponseNote']).toBeNull();
  });

  it('refuses an unknown decision', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(
        callableRequest({ ...acceptArgs, decision: 'maybe' }, { uid: 'op-1', token: { admin: true } }),
      ),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('refuses a visit with no request waiting', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: { status: 'confirmed' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } })),
    ).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('reports a visit that does not exist as not-found', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: {} }).db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } })),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('listRescheduleRequestsHandler', () => {
  it('rejects an unauthenticated caller', async () => {
    const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
    await expect(listRescheduleRequestsHandler(callableRequest({}))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });

  it('returns the pending queue with the household and both windows on each row', async () => {
    const ctx = buildDbMock({
      collectionGroupDocs: {
        kinCares: [
          {
            id: 'v1',
            path: VISIT,
            data: {
              ...pendingVisit(),
              title: 'Morning drop-in',
              kinNames: ['Biscuit'],
              rescheduleRequestedAt: ts(1_700_000_000_000),
            },
          },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
    const res = await listRescheduleRequestsHandler(
      callableRequest({}, { uid: 'op-1', token: { admin: true } }),
    );

    expect(res.requests).toHaveLength(1);
    expect(res.requests[0]).toMatchObject({
      kinfolkId: 'f1',
      batchId: 'b1',
      visitId: 'v1',
      title: 'Morning drop-in',
      kinNames: ['Biscuit'],
      proposedStartTimeMs: NEW_START_MS,
      proposedEndTimeMs: NEW_END_MS,
      reason: 'Flight moved',
    });
  });

  it('#2422: carries the visit\'s Kin ids, so a Kin with no name on file is counted', async () => {
    const ctx = buildDbMock({
      collectionGroupDocs: {
        kinCares: [
          {
            id: 'v1',
            path: VISIT,
            data: { ...pendingVisit(), kinIds: ['k1', 'k2', 3], kinNames: ['Biscuit'], rescheduleRequestedAt: ts(1_700_000_000_000), },
          },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
    const res = await listRescheduleRequestsHandler(callableRequest({}, { uid: 'op-1', token: { admin: true } }));
    expect(res.requests[0]).toMatchObject({ kinIds: ['k1', 'k2'], kinNames: ['Biscuit'] });
  });
  it('#2422: a visit with no Kin ids returns an empty list', async () => {
    const ctx = buildDbMock({
      collectionGroupDocs: { kinCares: [{ id: 'v1', path: VISIT, data: { ...pendingVisit(), rescheduleRequestedAt: ts(1_700_000_000_000), } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
    const res = await listRescheduleRequestsHandler(callableRequest({}, { uid: 'op-1', token: { admin: true } }));
    expect(res.requests[0]?.kinIds).toEqual([]);
  });

  describe('#1920: each time carries the window it falls in', () => {
    /** 2030-11-21 is CST (UTC-6) in America/Chicago. */
    const at = (day: number, hh: number) => Date.UTC(2030, 10, day, hh + 6, 0);
    const BLOCKS = [
      { id: 'morning', label: 'Morning', startTime: '08:00', endTime: '11:00', active: true },
      { id: 'midday', label: 'Midday', startTime: '11:00', endTime: '15:00', active: true },
    ];
    async function list(mode: Record<string, unknown> | null, visit: Record<string, unknown> = {}) {
      const ctx = buildDbMock({
        docs: mode
          ? { 'business_settings/business_settings': { ...mode, timeZone: 'America/Chicago', timeBlocks: BLOCKS } }
          : {},
        collectionGroupDocs: {
          kinCares: [
            {
              id: 'v1',
              path: VISIT,
              data: pendingVisit({
                startTime: ts(at(21, 11)),
                timeBlockId: 'midday',
                rescheduleRequestedStartTime: ts(at(22, 11)),
                rescheduleRequestedTimeBlockId: 'midday',
                rescheduleRequestedAt: ts(1_700_000_000_000),
                ...visit,
              }),
            },
          ],
        },
      });
      mocks.dbFn.mockReturnValue(ctx.db);
      const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
      return (await listRescheduleRequestsHandler(callableRequest({}, { uid: 'op-1', token: { admin: true } }))).requests[0]!;
    }
    it('Time Blocks: a Midday visit asked to move to Midday reads as two Midday windows', async () => {
      const row = await list({ allowTimeBlockBooking: true, allowSpecificTimeBooking: false, defaultBookingMode: 'TIME_BLOCK' });
      expect(row.currentWindow).toBe('Midday (11 AM to 3 PM)');
      expect(row.proposedWindow).toBe('Midday (11 AM to 3 PM)');
    });

    it('#2906: a time in no block carries no window, whichever side of the move it is on', async () => {
      const blocks = { allowTimeBlockBooking: true, allowSpecificTimeBooking: false, defaultBookingMode: 'TIME_BLOCK' };
      const from = await list(blocks, { startTime: ts(at(21, 17)), timeBlockId: null });
      expect(from.currentWindow).toBeNull();
      expect(from.proposedWindow).toBe('Midday (11 AM to 3 PM)');
      // Exactly at Midday's end is outside it.
      const to = await list(blocks, { rescheduleRequestedStartTime: ts(at(22, 15)) });
      expect(to.currentWindow).toBe('Midday (11 AM to 3 PM)');
      expect(to.proposedWindow).toBeNull();
    });
    it('Exact times: no window, the clock stands', async () => {
      const row = await list({ allowTimeBlockBooking: false, allowSpecificTimeBooking: true, defaultBookingMode: 'SPECIFIC_TIME' });
      expect(row.currentWindow).toBeNull();
      expect(row.proposedWindow).toBeNull();
    });
    it('no settings doc: no window', async () => {
      const row = await list(null);
      expect(row.currentWindow).toBeNull();
      expect(row.proposedWindow).toBeNull();
    });
  });
  it('#1577: names the household on each row, one family read per household', async () => {
    const ctx = buildDbMock({
      docs: { 'families/f1': { displayName: 'The Wrens' } },
      collectionGroupDocs: {
        kinCares: [
          { id: 'v1', path: VISIT, data: { ...pendingVisit(), rescheduleRequestedAt: ts(1_700_000_000_000) } },
          {
            id: 'v2',
            path: 'families/f9/bookings/b9/kinCares/v2',
            data: { ...pendingVisit(), rescheduleRequestedAt: ts(1_700_000_000_001) },
          },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
    const res = await listRescheduleRequestsHandler(
      callableRequest({}, { uid: 'op-1', token: { admin: true } }),
    );
    // A household with no family doc still lists, nameless, rather than dropping.
    expect(res.requests.map((r) => [r.visitId, r.kinfolkName])).toEqual([
      ['v1', 'The Wrens'],
      ['v2', null],
    ]);
  });
  it('refuses a limit outside the allowed range', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ collectionGroupDocs: { kinCares: [] } }).db);
    const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      listRescheduleRequestsHandler(callableRequest({ limit: 5000 }, { uid: 'op-1', token: { admin: true } })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('returns an empty queue rather than failing when nothing is waiting', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ collectionGroupDocs: { kinCares: [] } }).db);
    const { listRescheduleRequestsHandler } = await import('../src/admin/rescheduleRequests');
    const res = await listRescheduleRequestsHandler(
      callableRequest({}, { uid: 'op-1', token: { admin: true } }),
    );
    expect(res.requests).toEqual([]);
  });
});

/**
 * #1098 backstop: an ask that reached the queue on a night that is still
 * awaiting its start time (written before the portal refused it) cannot be
 * ACCEPTED, because accepting would give the visit a time while it still says
 * it is awaiting one. Declining it is still allowed: that only answers the ask.
 */
describe('resolveBookingRescheduleRequestHandler: a night awaiting its start time (#1098)', () => {
  const night = () =>
    pendingVisit({ status: 'requested', startTime: null, startTimePending: true, requestedDate: '2026-10-09' });

  it('refuses to accept, before any write', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: night() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } })),
    ).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringContaining('start time') });
    expect(ctx.writes).toHaveLength(0);
  });

  it('still lets the office decline the ask', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: night() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    const res = await resolveBookingRescheduleRequestHandler(
      callableRequest({ ...acceptArgs, decision: 'decline' }, { uid: 'op-1', token: { admin: true } }),
    );
    expect(res).toMatchObject({ ok: true, decision: 'decline', startTimeMs: null });
  });
});

/**
 * #1100: accepting a household's new time is a fresh slot request on the NEW
 * window, so it runs the same busy and overlap guards `rescheduleBooking` does,
 * with the same two override flags. The visit being moved is excluded from its
 * own overlap check, by the same session id the mirror write uses.
 */
describe('resolveBookingRescheduleRequestHandler: busy and overlap guards (#1100)', () => {
  const op = { uid: 'op-1', token: { admin: true } };
  const window = [{ startTimeMs: NEW_START_MS, endTimeMs: NEW_END_MS }];
  it('runs both guards on the proposed window, excluding the visit own session', async () => {
    const ctx = buildDbMock({
      docs: { [VISIT]: pendingVisit({ sessionId: 'sess-abc' }), 'kin_care_sessions/sess-abc': { startTime: 'x' } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op));
    expect(mocks.guardBookingBusyConflictFn).toHaveBeenCalledWith(
      expect.objectContaining({ visits: window, actorUid: 'op-1', actorRole: 'AUNTIE', override: undefined }),
    );
    expect(mocks.guardVisitOverlapConflictFn).toHaveBeenCalledWith(
      expect.objectContaining({
        visits: window,
        actorUid: 'op-1',
        actorRole: 'AUNTIE',
        excludeSessionId: 'sess-abc',
        override: undefined,
      }),
    );
  });
  it('excludes the derived vis_ session id when the visit carries none', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op));
    expect(mocks.guardVisitOverlapConflictFn).toHaveBeenCalledWith(
      expect.objectContaining({ excludeSessionId: 'vis_v1' }),
    );
  });
  it('passes each override flag to its own guard and not the other', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(
      callableRequest({ ...acceptArgs, overrideBusyConflict: true }, op),
    );
    expect(mocks.guardBookingBusyConflictFn).toHaveBeenLastCalledWith(expect.objectContaining({ override: true }));
    expect(mocks.guardVisitOverlapConflictFn).toHaveBeenLastCalledWith(
      expect.objectContaining({ override: undefined }),
    );
    await resolveBookingRescheduleRequestHandler(
      callableRequest({ ...acceptArgs, overrideVisitConflict: true }, op),
    );
    expect(mocks.guardBookingBusyConflictFn).toHaveBeenLastCalledWith(
      expect.objectContaining({ override: undefined }),
    );
    expect(mocks.guardVisitOverlapConflictFn).toHaveBeenLastCalledWith(expect.objectContaining({ override: true }));
  });
  it('a busy refusal passes through with its code and nothing is written', async () => {
    mocks.guardBookingBusyConflictFn.mockRejectedValue(
      Object.assign(new Error('Busy on Google Calendar.'), {
        code: 'failed-precondition',
        details: { code: 'booking_busy_conflict' },
      }),
    );
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op)),
    ).rejects.toMatchObject({ details: { code: 'booking_busy_conflict' } });
    expect(ctx.writes).toHaveLength(0);
  });
  it('an overlap refusal passes through with its code and nothing is written', async () => {
    mocks.guardVisitOverlapConflictFn.mockRejectedValue(
      Object.assign(new Error('That time is already taken.'), {
        code: 'failed-precondition',
        details: { code: 'visit_overlap_conflict' },
      }),
    );
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op)),
    ).rejects.toMatchObject({ details: { code: 'visit_overlap_conflict' } });
    expect(ctx.writes).toHaveLength(0);
  });
  it('a decline runs no guard, since nothing moves', async () => {
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(callableRequest({ ...acceptArgs, decision: 'decline' }, op));
    expect(mocks.guardBookingBusyConflictFn).not.toHaveBeenCalled();
    expect(mocks.guardVisitOverlapConflictFn).not.toHaveBeenCalled();
  });
  it('a still-pending overnight is refused before any guard runs', async () => {
    const ctx = buildDbMock({
      docs: { [VISIT]: pendingVisit({ status: 'requested', startTime: null, startTimePending: true }) },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mocks.guardBookingBusyConflictFn).not.toHaveBeenCalled();
    expect(mocks.guardVisitOverlapConflictFn).not.toHaveBeenCalled();
  });
});
/**
 * #1118: a household that sends no end still gets the visit's real length.
 * Accepting used the requested start as the end, so the busy, holiday and
 * overlap guards checked one instant and the stored visit kept no end. The end
 * is now the new start plus the KinCare's length (the #1093 rule), else the
 * visit's current duration, else nothing (today's behaviour).
 */
describe('resolveBookingRescheduleRequestHandler: no end sent (#1118)', () => {
  const op = { uid: 'op-1', token: { admin: true } };
  const HOUR = 60 * 60 * 1000;
  const TEN = Date.UTC(2026, 8, 1, 10, 0, 0);
  const SETTINGS = 'business_settings/business_settings';
  const noEndVisit = (extra: Record<string, unknown> = {}) =>
    pendingVisit({
      serviceId: 'Sitter',
      startTime: ts(Date.UTC(2026, 7, 20, 9, 0, 0)),
      endTime: ts(Date.UTC(2026, 7, 20, 11, 0, 0)),
      rescheduleRequestedStartTime: ts(TEN),
      rescheduleRequestedEndTime: null,
      ...extra,
    });
  it('guards the whole 2-hour window, so an 11:00 busy block refuses the move', async () => {
    const ctx = buildDbMock({
      docs: { [VISIT]: noEndVisit(), [SETTINGS]: { serviceDurations: { Sitter: '120' } } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    // The real guard refuses any window that reaches an 11:00 block.
    mocks.guardBookingBusyConflictFn.mockImplementation(
      async ({ visits }: { visits: { startTimeMs: number; endTimeMs: number }[] }) => {
        if (visits.some((v) => v.startTimeMs <= TEN + HOUR && v.endTimeMs > TEN + HOUR)) {
          throw Object.assign(new Error('busy'), { code: 'failed-precondition' });
        }
      },
    );
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await expect(resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op))).rejects.toThrow('busy');
    expect(mocks.guardBookingBusyConflictFn).toHaveBeenCalledWith(
      expect.objectContaining({ visits: [{ startTimeMs: TEN, endTimeMs: TEN + 2 * HOUR }] }),
    );
    expect(ctx.writes).toHaveLength(0);
  });
  it('stores the 12:00 end on the visit and the session', async () => {
    const ctx = buildDbMock({
      docs: {
        [VISIT]: noEndVisit(),
        'kin_care_sessions/vis_v1': { startTime: 'x' },
        [SETTINGS]: { serviceDurations: { Sitter: '120' } },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op));
    const visitEnd = ctx.writes.find((w) => w.path === VISIT)?.data?.['endTime'] as { toMillis: () => number };
    expect(visitEnd.toMillis()).toBe(TEN + 2 * HOUR);
    const session = ctx.writes.find((w) => w.path === 'kin_care_sessions/vis_v1');
    expect(session?.data?.['endTime']).toBe(new Date(TEN + 2 * HOUR).toISOString());
  });
  it('keeps the visit’s old duration when the KinCare length is unknown', async () => {
    const ctx = buildDbMock({
      docs: { [VISIT]: noEndVisit({ serviceId: 'Mystery' }), 'kin_care_sessions/vis_v1': { startTime: 'x' } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op));
    expect(mocks.guardBookingBusyConflictFn).toHaveBeenCalledWith(
      expect.objectContaining({ visits: [{ startTimeMs: TEN, endTimeMs: TEN + 2 * HOUR }] }),
    );
    const visitEnd = ctx.writes.find((w) => w.path === VISIT)?.data?.['endTime'] as { toMillis: () => number };
    expect(visitEnd.toMillis()).toBe(TEN + 2 * HOUR);
  });
  it('with no length and no old end, behaves as before: start only, no end stored', async () => {
    const ctx = buildDbMock({
      docs: { [VISIT]: noEndVisit({ serviceId: 'Mystery', endTime: null }) },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op));
    expect(mocks.guardBookingBusyConflictFn).toHaveBeenCalledWith(
      expect.objectContaining({ visits: [{ startTimeMs: TEN, endTimeMs: TEN }] }),
    );
    expect(ctx.writes.find((w) => w.path === VISIT)?.data).not.toHaveProperty('endTime');
  });
  it('an end the household sent is still used as sent', async () => {
    const ctx = buildDbMock({
      docs: { [VISIT]: noEndVisit({ rescheduleRequestedEndTime: ts(TEN + HOUR) }), [SETTINGS]: { serviceDurations: { Sitter: '120' } } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    await resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, op));
    expect(mocks.guardBookingBusyConflictFn).toHaveBeenCalledWith(
      expect.objectContaining({ visits: [{ startTimeMs: TEN, endTimeMs: TEN + HOUR }] }),
    );
  });
});

// #1574: accepting a household's ask is a move, and a move into the past stays
// blocked. The portal refuses a past proposal when it is made; this is the ask
// whose time went by while it waited in the queue.
describe('#1574 accepting an ask whose time has passed', () => {
  it('refuses with the reschedule_in_past code and writes nothing', async () => {
    vi.setSystemTime(new Date(NEW_START_MS + 60_000));
    const ctx = buildDbMock({
      docs: {
        [VISIT]: pendingVisit(),
        'kin_care_sessions/vis_v1': { startTime: '2026-08-20T09:00:00.000Z' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    const { RESCHEDULE_ASK_PASSED_MESSAGE } = await import('../src/lib/pastVisit');
    await expect(
      resolveBookingRescheduleRequestHandler(callableRequest(acceptArgs, { uid: 'op-1', token: { admin: true } })),
    ).rejects.toMatchObject({
      code: 'failed-precondition',
      message: RESCHEDULE_ASK_PASSED_MESSAGE,
      details: { code: 'reschedule_in_past' },
    });
    expect(ctx.writes).toHaveLength(0);
    expect(mocks.guardVisitOverlapConflictFn).not.toHaveBeenCalled();
  });

  it('still lets the office decline that ask', async () => {
    vi.setSystemTime(new Date(NEW_START_MS + 60_000));
    const ctx = buildDbMock({ docs: { [VISIT]: pendingVisit() } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { resolveBookingRescheduleRequestHandler } = await import('../src/admin/rescheduleRequests');
    const res = await resolveBookingRescheduleRequestHandler(
      callableRequest({ ...acceptArgs, decision: 'decline' }, { uid: 'op-1', token: { admin: true } }),
    );
    expect(res).toMatchObject({ ok: true, decision: 'decline' });
  });
});
