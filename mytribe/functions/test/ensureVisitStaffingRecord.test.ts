import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), roster: vi.fn(), staffName: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/kinRoster', () => ({ materializeKinRoster: mocks.roster }));
vi.mock('../src/lib/assigneeName', () => ({ staffNameFor: mocks.staffName }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<any>('firebase-admin/firestore');
  return {
    ...actual,
    FieldValue: { serverTimestamp: () => '__SERVER_TS__', delete: () => '__DELETE__' },
  };
});

import { ensureVisitStaffingRecordHandler } from '../src/admin/ensureVisitStaffingRecord';
import { staffingRecordPlan, staffingRecordSkip, STAFFING_RECORD_REPAIRED_FIELD } from '../src/lib/staffingRecord';

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.roster.mockReset();
  mocks.staffName.mockReset();
  mocks.roster.mockResolvedValue({ kinIds: ['k1', 'k2'], kinNames: ['Biscuit', 'Mochi'] });
  mocks.staffName.mockResolvedValue('Laina');
});

const OLD_VISIT = {
  kinfolkId: 'fam1',
  status: 'SCHEDULED',
  serviceType: '30 Minute Quick Check',
  startTime: '2026-10-20T15:00:00.000Z',
  endTime: '2026-10-20T15:30:00.000Z',
  kinIds: [],
};

function req(sessionId: unknown, uid: string | null = 'owner1') {
  return { data: { sessionId }, auth: uid ? { uid, token: { admin: true } } : undefined } as any;
}

describe('#2555 lib/staffingRecord: which older visits get a record', () => {
  it('a visit on the calendar with no record needs one', () => {
    for (const status of ['SCHEDULED', 'ON_MY_WAY', 'ARRIVED', 'DEPARTED', 'COMPLETED', 'scheduled']) {
      expect(staffingRecordSkip({ ...OLD_VISIT, status })).toBeNull();
    }
  });

  it('skips one already linked, cancelled, not yet approved, or with no household or start', () => {
    expect(staffingRecordSkip({ ...OLD_VISIT, kinCareBatchId: 'b1', kinCareVisitId: 'v1' })).toBe('linked');
    expect(staffingRecordSkip({ ...OLD_VISIT, status: 'CANCELLED' })).toBe('cancelled');
    expect(staffingRecordSkip({ ...OLD_VISIT, status: 'DRAFT' })).toBe('not_on_calendar');
    expect(staffingRecordSkip({ ...OLD_VISIT, status: 'PENDING' })).toBe('not_on_calendar');
    expect(staffingRecordSkip({ ...OLD_VISIT, status: undefined })).toBe('not_on_calendar');
    expect(staffingRecordSkip({ ...OLD_VISIT, kinfolkId: '' })).toBe('no_household');
    expect(staffingRecordSkip({ ...OLD_VISIT, startTime: 'not a time' })).toBe('no_start');
  });

  it('the record is the New visit shape, with the owner as its Auntie and the repair mark', () => {
    const out = staffingRecordPlan('s1', OLD_VISIT, { uid: 'owner1', name: 'Laina' }, { kinIds: ['k1'], kinNames: ['Biscuit'] });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.plan.batchId).toBe('ses_s1');
    expect(out.plan.visitPath).toBe('families/fam1/bookings/ses_s1/kinCares/ses_s1');
    expect(out.plan.envelope).toMatchObject({ envelopeStatus: 'confirmed', scheduledByOffice: true, visitIds: ['ses_s1'] });
    expect(out.plan.visit).toMatchObject({
      status: 'confirmed',
      sessionId: 's1',
      assignedAuntieUid: 'owner1',
      auntieDisplayName: 'Laina',
      kinIds: ['k1'],
      [STAFFING_RECORD_REPAIRED_FIELD]: '__SERVER_TS__',
    });
    expect(out.plan.sessionLink).toMatchObject({ kinCareBatchId: 'ses_s1', kinCareVisitId: 'ses_s1' });
  });

  it('a completed visit gets a completed record', () => {
    const out = staffingRecordPlan('s1', { ...OLD_VISIT, status: 'COMPLETED' }, { uid: 'o', name: null }, { kinIds: [], kinNames: [] });
    expect(out.ok && out.plan.envelope['envelopeStatus']).toBe('completed');
    expect(out.ok && out.plan.visit['status']).toBe('completed');
  });
});

describe('#2555 ensureVisitStaffingRecord', () => {
  it('writes the record, the visit and the session link together, with the owner assigned', async () => {
    const ctx = buildDbMock({ docs: { 'kin_care_sessions/s1': OLD_VISIT, 'staff/owner1': { displayName: 'Laina' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await ensureVisitStaffingRecordHandler(req('s1'));
    expect(res).toEqual({
      ok: true,
      kinfolkId: 'fam1',
      batchId: 'ses_s1',
      visitId: 'ses_s1',
      created: true,
      assignedAuntieUid: 'owner1',
      auntieDisplayName: 'Laina',
    });
    const paths = ctx.writes.map((w) => w.path).sort();
    expect(paths).toEqual([
      'families/fam1/bookings/ses_s1',
      'families/fam1/bookings/ses_s1/kinCares/ses_s1',
      'kin_care_sessions/s1',
    ]);
    const visit = ctx.writes.find((w) => w.path.endsWith('/kinCares/ses_s1'))!.data;
    expect(visit).toMatchObject({ assignedAuntieUid: 'owner1', kinIds: ['k1', 'k2'], kinNames: ['Biscuit', 'Mochi'] });
    expect(ctx.db.runTransaction).toHaveBeenCalledTimes(1);
  });

  it('a visit that already has its record answers with its ids and writes nothing', async () => {
    const ctx = buildDbMock({
      docs: { 'kin_care_sessions/s1': { ...OLD_VISIT, kinCareBatchId: 'b9', kinCareVisitId: 'v9' } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await ensureVisitStaffingRecordHandler(req('s1'));
    expect(res).toMatchObject({ kinfolkId: 'fam1', batchId: 'b9', visitId: 'v9', created: false });
    expect(ctx.writes).toEqual([]);
  });

  it('a record left by an earlier half-finished run is linked, not rewritten', async () => {
    const ctx = buildDbMock({
      docs: {
        'kin_care_sessions/s1': OLD_VISIT,
        'families/fam1/bookings/ses_s1/kinCares/ses_s1': { status: 'confirmed', assignedAuntieUid: 'aunt2' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await ensureVisitStaffingRecordHandler(req('s1'));
    expect(res.created).toBe(false);
    expect(ctx.writes.map((w) => w.path)).toEqual(['kin_care_sessions/s1']);
  });

  it('refuses a cancelled visit, in words, with nothing written', async () => {
    const ctx = buildDbMock({ docs: { 'kin_care_sessions/s1': { ...OLD_VISIT, status: 'CANCELLED' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(ensureVisitStaffingRecordHandler(req('s1'))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'This visit is cancelled, so it cannot be given an Auntie.',
      details: { code: 'staffing_record_cancelled' },
    });
    expect(ctx.writes).toEqual([]);
  });

  it('refuses a request not yet approved', async () => {
    const ctx = buildDbMock({ docs: { 'kin_care_sessions/s1': { ...OLD_VISIT, status: 'PENDING' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(ensureVisitStaffingRecordHandler(req('s1'))).rejects.toMatchObject({
      details: { code: 'staffing_record_not_on_calendar' },
    });
  });

  it('404s on a missing visit, refuses bad args and a signed-out caller', async () => {
    const ctx = buildDbMock();
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(ensureVisitStaffingRecordHandler(req('nope'))).rejects.toMatchObject({ code: 'not-found' });
    await expect(ensureVisitStaffingRecordHandler(req(''))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(ensureVisitStaffingRecordHandler(req('s1', null))).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});
