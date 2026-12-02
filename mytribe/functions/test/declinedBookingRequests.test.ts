import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: mocks.getAdmin }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));

import { listDeclinedBookingRequestsHandler } from '../src/admin/declinedBookingRequests';

beforeEach(() => mocks.dbFn.mockReset());

const ts = (ms: number) => ({ toMillis: () => ms });
const NOV19 = Date.UTC(2026, 10, 19, 15, 0);
const NOV10 = Date.UTC(2026, 10, 10, 18, 0);
const NOV11 = Date.UTC(2026, 10, 11, 18, 0);

function req(data: unknown, uid: string | null = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? ({ uid, token: { admin: true } } as never) : undefined,
    rawRequest: {} as never,
    instanceIdToken: undefined,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

const visitPath = (fam: string, batch: string, visit: string) => `families/${fam}/bookings/${batch}/kinCares/${visit}`;

function dbWith(visits: Array<{ path: string; data: Record<string, unknown> }>) {
  return buildDbMock({
    docs: { 'families/fam1': { displayName: 'The Rivera Home' } },
    collectionGroupDocs: {
      kinCares: visits.map((v) => ({ id: v.path.split('/').pop()!, path: v.path, data: v.data })),
    },
  }).db;
}

describe('listDeclinedBookingRequests (#2031)', () => {
  it('refuses an unauthenticated caller', async () => {
    mocks.dbFn.mockReturnValue(dbWith([]));
    await expect(listDeclinedBookingRequestsHandler(req({}, null))).rejects.toThrow(/Sign-in required/);
  });

  it('rejects a limit outside the allowed range', async () => {
    mocks.dbFn.mockReturnValue(dbWith([]));
    await expect(listDeclinedBookingRequestsHandler(req({ limit: 101 }))).rejects.toThrow(/validation failed/);
  });

  it('lists only declined visits, newest decline first, with the household, the time asked and the note sent', async () => {
    mocks.dbFn.mockReturnValue(
      dbWith([
        // A cancelled visit that was never a declined request is not listed.
        { path: visitPath('fam1', 'req_0', 'v0'), data: { status: 'cancelled', startTime: ts(NOV19) } },
        {
          path: visitPath('fam1', 'req_1', 'v1'),
          data: {
            status: 'cancelled',
            serviceType: '60 Minute',
            startTime: ts(NOV19),
            requestDeclinedAt: ts(NOV10),
            requestDeclineNote: 'We are full that day.',
          },
        },
        {
          path: visitPath('fam2', 'req_2', 'v2'),
          data: {
            status: 'cancelled',
            serviceName: 'Drop-in',
            startTimePending: true,
            requestedDate: '2026-11-26',
            timeBlockLabel: 'Midday (11 AM to 3 PM)',
            requestDeclinedAt: ts(NOV11),
            requestDeclineNote: '   ',
          },
        },
      ]),
    );
    const out = await listDeclinedBookingRequestsHandler(req({}));
    expect(out.visits).toEqual([
      {
        kinfolkId: 'fam2',
        batchId: 'req_2',
        visitId: 'v2',
        kinfolkName: null,
        serviceType: 'Drop-in',
        startTimeMs: null,
        requestedDate: '2026-11-26',
        timeBlockLabel: 'Midday (11 AM to 3 PM)',
        declinedAtMs: NOV11,
        declineNote: null,
      },
      {
        kinfolkId: 'fam1',
        batchId: 'req_1',
        visitId: 'v1',
        kinfolkName: 'The Rivera Home',
        serviceType: '60 Minute',
        startTimeMs: NOV19,
        requestedDate: null,
        timeBlockLabel: null,
        declinedAtMs: NOV10,
        declineNote: 'We are full that day.',
      },
    ]);
  });

  it('leaves out a visit approved again after its decline', async () => {
    mocks.dbFn.mockReturnValue(
      dbWith([
        { path: visitPath('fam1', 'req_1', 'v1'), data: { status: 'confirmed', requestDeclinedAt: ts(NOV10) } },
      ]),
    );
    const out = await listDeclinedBookingRequestsHandler(req({}));
    expect(out.visits).toEqual([]);
  });

  it('honours the limit', async () => {
    mocks.dbFn.mockReturnValue(
      dbWith([
        { path: visitPath('fam1', 'req_1', 'v1'), data: { status: 'cancelled', requestDeclinedAt: ts(NOV10) } },
        { path: visitPath('fam1', 'req_1', 'v2'), data: { status: 'cancelled', requestDeclinedAt: ts(NOV11) } },
      ]),
    );
    const out = await listDeclinedBookingRequestsHandler(req({ limit: 1 }));
    expect(out.visits.map((v) => v.visitId)).toEqual(['v2']);
  });
});
