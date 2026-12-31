import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildDbMock, HOUSEHOLD_GATE_OPEN, HOUSEHOLD_GATE_SETTINGS_PATH } from './_helpers/mockDb';
import { callableRequest } from './_helpers/callableRequest';

/**
 * #2919: every answer the office gives a household's request reports what
 * happened to the household's notice, instead of "true" because nothing threw.
 *
 * The walk pressed Book it with notices to households switched off and read
 * "the household has been told once, with every date". The dispatcher HOLDS a
 * gated copy and returns normally, so a caller that sets a flag after an await
 * that did not throw reads a held copy as a sent one. These tests run the real
 * dispatcher and the real gate over the callables, because a mocked dispatcher
 * is exactly what let that through (#536 tested the throw and nothing else).
 */

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), audit: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.audit }));
vi.mock('../src/lib/companyHolidayConflict', () => ({ guardCompanyHolidayConflict: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/lib/bookingBusyConflict', () => ({ guardBookingBusyConflict: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/lib/visitOverlapConflict', () => ({ guardVisitOverlapConflict: vi.fn().mockResolvedValue(undefined) }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => '__TS__', delete: () => '__DEL__' } };
});

import { manageBookingSeriesHandler } from '../src/admin/manageBookingSeries';
import { batchUpdateBookingsHandler } from '../src/admin/batchUpdateBookings';
import { resolveKinRemovalRequestHandler } from '../src/admin/kinRemovalRequests';
import { resolveBookingCancellationRequestHandler } from '../src/admin/cancelRequests';
import { resolveBookingRescheduleRequestHandler } from '../src/admin/rescheduleRequests';
import { previewVisitNotificationHandler } from '../src/admin/dispatchVisitNotification';

type Docs = Record<string, Record<string, unknown> | null>;

const NOW = Date.UTC(2026, 4, 1, 12, 0, 0);
const START = Date.UTC(2026, 4, 20, 15, 0, 0);
const MOVED = Date.UTC(2026, 4, 21, 15, 0, 0);
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const admin = { uid: 'op-1', token: { admin: true } };
const PARENT = 'families/fam1/bookings/b1';
const VISIT = `${PARENT}/kinCares/v1`;
const HOUSEHOLD: Docs = {
  'kinfolk/fam1': { uid: 'kinUid', kinfolkName: 'The Easts' },
  'families/fam1/members/kinUid': { status: 'ACTIVE', role: 'PRIMARY' },
  'clients/kinUid': { displayName: 'Dre East', email: 'catch@hanasamku.com' },
  [HOUSEHOLD_GATE_SETTINGS_PATH]: { ...HOUSEHOLD_GATE_OPEN, timeZone: 'America/Chicago' },
};
const GATE_OFF: Docs = {
  [HOUSEHOLD_GATE_SETTINGS_PATH]: { householdNotificationsLive: false, timeZone: 'America/Chicago' },
};
const NO_ACCOUNT: Docs = { 'kinfolk/fam1': { kinfolkName: 'The Easts' }, 'families/fam1/members/kinUid': null };
const turnedOff = (key: string): Docs => ({ 'businessSettings/notifications': { byKey: { [key]: { enabled: false } } } });

function visit(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { status: 'requested', startTime: ts(START), endTime: ts(START + 3_600_000), serviceType: 'Dog Walk', kinIds: ['k1'], ...extra };
}

function open(docs: Docs, visitData: Record<string, unknown>) {
  const ctx = buildDbMock({
    writeThrough: true,
    docs: { ...HOUSEHOLD, [VISIT]: visitData, ...docs },
    queryDocs: { [`${PARENT}/kinCares`]: [{ id: 'v1', data: visitData }] },
  });
  mocks.dbFn.mockReturnValue(ctx.db);
  return ctx;
}

/** The records the household's own login was written: what "told" has to mean. */
function toldRecords(ctx: ReturnType<typeof buildDbMock>): Record<string, unknown>[] {
  return ctx.writes
    .filter((w) => w.path.startsWith('notifications/') && (w.data as { recipientUid?: string }).recipientUid === 'kinUid')
    .map((w) => w.data as Record<string, unknown>);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  mocks.dbFn.mockReset();
  mocks.audit.mockReset().mockResolvedValue('a1');
});
afterEach(() => vi.useRealTimers());

const REMOVAL = 'kin_removal_requests/fam1_k1';
const PENDING_REMOVAL = { kinfolkId: 'fam1', kinId: 'k1', flatKinId: null, kinName: 'Buddy', status: 'pending', requestedAt: ts(NOW) };
const cancelAsk = (extra: Record<string, unknown> = {}) =>
  visit({ status: 'confirmed', cancelRequestedAt: ts(NOW), cancelRequestStatus: 'pending', cancelRequestReason: 'Away', ...extra });
const moveAsk = (extra: Record<string, unknown> = {}) =>
  visit({
    status: 'confirmed',
    rescheduleRequestStatus: 'pending',
    rescheduleRequestedStartTime: ts(MOVED),
    rescheduleRequestedEndTime: ts(MOVED + 3_600_000),
    ...extra,
  });
const ask = { kinfolkId: 'fam1', batchId: 'b1', visitId: 'v1' };

/** Each answer the household hears about, with the key it is sent under. */
const ANSWERS = [
  {
    name: 'Book it',
    key: 'kincare.booking.confirm',
    visit: visit(),
    docs: { [PARENT]: { envelopeStatus: 'requested', serviceName: 'Dog Walk' } } as Docs,
    run: () => manageBookingSeriesHandler(callableRequest({ action: 'APPROVE', kinfolkId: 'fam1', batchId: 'b1' }, admin)),
  },
  {
    name: 'Decline a request',
    key: 'kincare.request.declined',
    visit: visit(),
    docs: { [PARENT]: { envelopeStatus: 'requested', serviceName: 'Dog Walk' } } as Docs,
    run: () => manageBookingSeriesHandler(callableRequest({ action: 'CANCEL', kinfolkId: 'fam1', batchId: 'b1' }, admin)),
  },
  {
    name: 'Archive a Kin',
    key: 'kin.removal.archived',
    visit: visit(),
    docs: { [REMOVAL]: PENDING_REMOVAL, 'families/fam1/kin/k1': { name: 'Buddy', status: 'active' } } as Docs,
    run: () => resolveKinRemovalRequestHandler(callableRequest({ requestId: 'fam1_k1', decision: 'archive' }, admin)),
  },
  {
    name: 'Decline a Kin removal',
    key: 'kin.removal.declined',
    visit: visit(),
    docs: { [REMOVAL]: PENDING_REMOVAL, 'families/fam1/kin/k1': { name: 'Buddy', status: 'active' } } as Docs,
    run: () => resolveKinRemovalRequestHandler(callableRequest({ requestId: 'fam1_k1', decision: 'decline' }, admin)),
  },
  {
    name: 'Accept a cancellation',
    key: 'kincare.booking.cancel',
    visit: cancelAsk(),
    docs: {} as Docs,
    run: () => resolveBookingCancellationRequestHandler(callableRequest({ ...ask, decision: 'accept' }, admin)),
  },
  {
    name: 'Decline a cancellation',
    key: 'kincare.cancel.declined',
    visit: cancelAsk(),
    docs: {} as Docs,
    run: () => resolveBookingCancellationRequestHandler(callableRequest({ ...ask, decision: 'decline' }, admin)),
  },
  {
    name: 'Accept a new time',
    key: 'kincare.changed',
    visit: moveAsk(),
    docs: {} as Docs,
    run: () => resolveBookingRescheduleRequestHandler(callableRequest({ ...ask, decision: 'accept' }, admin)),
  },
] as const;

describe.each(ANSWERS)('#2919 $name reports what happened to the household notice', (a) => {
  it('HAPPY: sent: names who and how, and exactly one record reached them', async () => {
    const ctx = open(a.docs, a.visit);
    const res = await a.run();
    expect(res.notice).toEqual({ told: true, reason: null, name: 'Dre East', channels: ['email'] });
    if ('householdNotified' in res) expect(res.householdNotified).toBe(true);
    expect(toldRecords(ctx)).toHaveLength(1);
    expect(toldRecords(ctx)[0]!['key']).toBe(a.key);
  });

  it('SAD: notices to households off: not told, and says that is why', async () => {
    const ctx = open({ ...a.docs, ...GATE_OFF }, a.visit);
    const res = await a.run();
    expect(res.notice).toMatchObject({ told: false, reason: 'household_notices_off', name: 'Dre East' });
    if ('householdNotified' in res) expect(res.householdNotified).toBe(false);
    expect(toldRecords(ctx)).toHaveLength(0);
  });

  // A booking confirmation is locked on for households (#2382), so the setting cannot hold it back.
  it.skipIf(a.key === 'kincare.booking.confirm')('SAD: this notice turned off for the household: not told, and says so', async () => {
    const ctx = open({ ...a.docs, ...turnedOff(a.key) }, a.visit);
    const res = await a.run();
    expect(res.notice).toMatchObject({ told: false, reason: 'household_prefs_suppressed' });
    if ('householdNotified' in res) expect(res.householdNotified).toBe(false);
    expect(toldRecords(ctx)).toHaveLength(0);
  });

  it('SAD: no portal account: not told, and names the household', async () => {
    open({ ...a.docs, ...NO_ACCOUNT }, a.visit);
    const res = await a.run();
    expect(res.notice).toMatchObject({ told: false, reason: 'household_has_no_portal_account', name: 'The Easts' });
    if ('householdNotified' in res) expect(res.householdNotified).toBe(false);
  });

  it('the confirm may ask about this key before the press, and predicts the same answer', async () => {
    open({ ...a.docs, ...GATE_OFF }, a.visit);
    const preview = await previewVisitNotificationHandler(callableRequest({ familyId: 'fam1', key: a.key }, admin));
    expect(preview).toMatchObject({ willNotify: false, reason: 'household_notices_off', name: 'Dre East' });
  });
});

describe('#2919 the answers that send nothing say nothing was sent', () => {
  it('declining a new time sends no notice: the household reads the answer on its booking', async () => {
    const ctx = open({}, moveAsk());
    const res = await resolveBookingRescheduleRequestHandler(callableRequest({ ...ask, decision: 'decline' }, admin));
    expect(res.notice).toMatchObject({ told: false, reason: 'not_a_household_notice' });
    expect(toldRecords(ctx)).toHaveLength(0);
  });

  it('a new time on a visit not yet confirmed moves it and tells nobody, as the trigger always did', async () => {
    const ctx = open({}, moveAsk({ status: 'requested' }));
    const res = await resolveBookingRescheduleRequestHandler(callableRequest({ ...ask, decision: 'accept' }, admin));
    expect(res.notice).toMatchObject({ told: false, reason: 'not_a_household_notice' });
    expect(toldRecords(ctx)).toHaveLength(0);
    const write = ctx.writes.find((w) => w.path === VISIT)!.data as Record<string, unknown>;
    expect(write['officeNoticeStamp']).toBeUndefined();
  });
});

describe('#2919 the visit answers stamp their write, so the trigger does not send a second copy', () => {
  it.each([
    ['accept a cancellation', cancelAsk(), () => resolveBookingCancellationRequestHandler(callableRequest({ ...ask, decision: 'accept' }, admin))],
    ['decline a cancellation', cancelAsk(), () => resolveBookingCancellationRequestHandler(callableRequest({ ...ask, decision: 'decline' }, admin))],
    ['accept a new time', moveAsk(), () => resolveBookingRescheduleRequestHandler(callableRequest({ ...ask, decision: 'accept' }, admin))],
  ])('%s', async (_name, data, run) => {
    const ctx = open({}, data);
    await run();
    const write = ctx.writes.find((w) => w.path === VISIT)!.data as Record<string, unknown>;
    expect(typeof write['officeNoticeStamp']).toBe('string');
  });
});

describe('#2919 a bulk approve returns one notice per request it booked', () => {
  const docs: Docs = { [PARENT]: { envelopeStatus: 'requested', serviceName: 'Dog Walk' } };
  const run = () => batchUpdateBookingsHandler(callableRequest({ ids: ['v1'], action: 'APPROVE' }, admin));
  function openBatch(extra: Docs) {
    const data = visit();
    const ctx = buildDbMock({
      writeThrough: true,
      docs: { ...HOUSEHOLD, [VISIT]: data, ...docs, ...extra },
      queryDocs: {
        [`${PARENT}/kinCares`]: [{ id: 'v1', data }],
      },
      collectionGroupDocs: { kinCares: [{ id: 'v1', path: VISIT, data }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    return ctx;
  }

  it('HAPPY and SAD: told with notices on, held with them off', async () => {
    openBatch({});
    expect((await run()).notices).toEqual([{ id: 'v1', notice: { told: true, reason: null, name: 'Dre East', channels: ['email'] } }]);
    openBatch(GATE_OFF);
    expect((await run()).notices).toMatchObject([{ id: 'v1', notice: { told: false, reason: 'household_notices_off' } }]);
  });
});
