import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));

vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => '__TS__' } }));

import {
  UpsertExpirationArgs,
  listExpirationsHandler,
  upsertExpirationHandler,
} from '../src/admin/expirations';
import { writeAuditEntry } from '../src/lib/writeAuditEntry';

function req(data: unknown, uid: string | null = 'auntie-1'): CallableRequest<unknown> {
  return { data, auth: uid ? ({ uid, token: { admin: true } } as any) : undefined } as unknown as CallableRequest<unknown>;
}

beforeEach(() => {
  mocks.dbFn.mockReset();
  (writeAuditEntry as any).mockClear();
});

describe('UpsertExpirationArgs validation', () => {
  it('accepts a valid gate code expiration', () => {
    expect(UpsertExpirationArgs.safeParse({ label: 'Front gate', dateIso: '2026-09-01', kind: 'gateCode' }).success).toBe(true);
  });
  it('rejects a non-ISO date', () => {
    expect(UpsertExpirationArgs.safeParse({ label: 'x', dateIso: '09/01/2026', kind: 'card' }).success).toBe(false);
  });
  it('rejects a bad kind', () => {
    expect(UpsertExpirationArgs.safeParse({ label: 'x', dateIso: '2026-09-01', kind: 'passport' }).success).toBe(false);
  });
});

describe('listExpirationsHandler', () => {
  it('returns expirations sorted by dateIso ascending', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        expirations: [
          { id: 'c', data: { label: 'Late', dateIso: '2026-12-01', kind: 'license' } },
          { id: 'a', data: { label: 'Early', dateIso: '2026-08-01', kind: 'gateCode', kinfolkId: 'kf1' } },
          { id: 'b', data: { label: 'Mid', dateIso: '2026-10-01', kind: 'card' } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await listExpirationsHandler(req({}));
    expect(res.expirations.map((e) => e._id)).toEqual(['a', 'b', 'c']);
    expect(res.expirations[0]).toMatchObject({ label: 'Early', dateIso: '2026-08-01', kind: 'gateCode', kinfolkId: 'kf1' });
  });

  it('rejects unauthenticated', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock().db);
    await expect(listExpirationsHandler(req({}, null))).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});

// #2208: an Auntie reads the expirations list. No money reaches her.
describe('#2208 expirations for an Auntie', () => {
  it('lists the rows for her, and each row carries only the five expiration fields', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        expirations: [
          // amountCents is not a field this collection has; a stray one must not travel.
          { id: 'a', data: { label: 'Side gate code', dateIso: '2026-12-01', kind: 'gateCode', kinfolkId: 'kf1', amountCents: 500, updatedBy: 'owner-1' } },
        ],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const auntie = { data: {}, auth: { uid: 'auntie-9', token: { staffRole: 'auntie' } } } as unknown as CallableRequest<unknown>;
    const res = await listExpirationsHandler(auntie);
    expect(res.expirations).toEqual([
      { _id: 'a', label: 'Side gate code', dateIso: '2026-12-01', kind: 'gateCode', kinfolkId: 'kf1' },
    ]);
  });
});

describe('upsertExpirationHandler', () => {
  it('creates a new expiration when no expirationId given', async () => {
    const ctx = buildDbMock();
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await upsertExpirationHandler(req({ label: 'Rabies cert', dateIso: '2027-01-15', kind: 'vetRecord', kinfolkId: 'kf9' }));
    expect(res.id).toBeTruthy();
    const w = ctx.writes.find((x) => x.path.startsWith('expirations/'));
    expect(w?.data.label).toBe('Rabies cert');
    expect(w?.data.kinfolkId).toBe('kf9');
    expect(w?.data.createdAt).toBe('__TS__');
    expect(writeAuditEntry).toHaveBeenCalledWith(expect.objectContaining({ event: 'EXPIRATION_UPSERTED' }));
  });

  it('updates in place (no createdAt) when expirationId given', async () => {
    const ctx = buildDbMock();
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await upsertExpirationHandler(req({ expirationId: 'e3', label: 'Card', dateIso: '2026-11-01', kind: 'card' }));
    expect(res.id).toBe('e3');
    const w = ctx.writes.find((x) => x.path === 'expirations/e3');
    expect(w?.data.createdAt).toBeUndefined();
    expect(w?.data.kinfolkId).toBe(''); // optional omitted -> empty string
  });

  // #2285: the household can be taken off a row once set. An edit that sends
  // '' (or no household at all) stores '', never leaves the old one behind.
  it('clears a household set before when the edit sends an empty household', async () => {
    const ctx = buildDbMock({ docs: { 'expirations/e4': { label: 'Gate', dateIso: '2026-12-01', kind: 'gateCode', kinfolkId: 'kf1' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await upsertExpirationHandler(req({ expirationId: 'e4', label: 'Gate', dateIso: '2026-12-01', kind: 'gateCode', kinfolkId: '' }));
    const w = ctx.writes.find((x) => x.path === 'expirations/e4');
    expect(w?.data.kinfolkId).toBe('');
  });

  it('adds and edits an expiration for an Auntie and writes the Activity Log row as the Auntie', async () => {
    const ctx = buildDbMock();
    mocks.dbFn.mockReturnValue(ctx.db);
    const auntie = { data: { expirationId: 'e5', label: 'Side gate', dateIso: '2027-02-01', kind: 'gateCode', kinfolkId: 'kf2' }, auth: { uid: 'auntie-9', token: { staffRole: 'auntie' } } } as unknown as CallableRequest<unknown>;
    const res = await upsertExpirationHandler(auntie);
    expect(res.id).toBe('e5');
    const w = ctx.writes.find((x) => x.path === 'expirations/e5');
    expect(w?.data).toMatchObject({ label: 'Side gate', kinfolkId: 'kf2', updatedBy: 'auntie-9' });
    expect(writeAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'EXPIRATION_UPSERTED',
        actorUid: 'auntie-9',
        payload: { id: 'e5', created: false, kind: 'gateCode', dateIso: '2027-02-01', admin: false, staffRole: 'auntie' },
      }),
    );
  });

  it('rejects a malformed date with invalid-argument', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock().db);
    await expect(upsertExpirationHandler(req({ label: 'x', dateIso: 'nope', kind: 'other' }))).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});
