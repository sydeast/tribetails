import { describe, it, expect, vi } from 'vitest';
import { parseArgs, planSessions, resolveOwnerUid } from '../backfillVisitStaffingRecords';

/** #2555: older visits get their staffing record, with the owner as Auntie. */
const OLD = {
  kinfolkId: 'fam1',
  status: 'COMPLETED',
  serviceType: '30 Minute Quick Check',
  startTime: '2026-10-01T15:00:00.000Z',
  endTime: '2026-10-01T15:30:00.000Z',
};

describe('parseArgs', () => {
  it('defaults to a dry run', () => {
    expect(parseArgs([])).toEqual({ mode: 'dry-run', allowProd: false, projectId: null, ownerUid: null });
  });

  it('--allow-prod applies, and --dry-run wins in either order', () => {
    expect(parseArgs(['--allow-prod']).mode).toBe('apply');
    expect(parseArgs(['--allow-prod', '--dry-run']).mode).toBe('dry-run');
    expect(parseArgs(['--dry-run', '--allow-prod']).mode).toBe('dry-run');
  });

  it('takes an owner and a project, and refuses a flag as their value', () => {
    expect(parseArgs(['--owner-uid', 'u1', '--project', 'p1'])).toMatchObject({ ownerUid: 'u1', projectId: 'p1' });
    expect(() => parseArgs(['--owner-uid', '--dry-run'])).toThrow('--owner-uid requires a value');
    expect(() => parseArgs(['--nope'])).toThrow('unknown arg');
  });
});

describe('resolveOwnerUid', () => {
  it('the flag, else the one admin on the list', () => {
    expect(resolveOwnerUid('u9', { uids: ['u1', 'u2'] })).toEqual({ uid: 'u9' });
    expect(resolveOwnerUid(null, { uids: ['u1'] })).toEqual({ uid: 'u1' });
  });

  it('refuses to guess between several admins, or with none', () => {
    expect(resolveOwnerUid(null, { uids: ['u1', 'u2'] }).uid).toBeNull();
    expect(resolveOwnerUid(null, undefined).uid).toBeNull();
  });
});

describe('planSessions', () => {
  it('plans a record for each older visit, and counts what it leaves alone', async () => {
    const roster = vi.fn(async () => ({ kinIds: ['k1'], kinNames: ['Biscuit'] }));
    const { summary, plans } = await planSessions(
      [
        { id: 's1', data: OLD },
        { id: 's2', data: { ...OLD, status: 'SCHEDULED' } },
        { id: 's3', data: { ...OLD, kinCareBatchId: 'b', kinCareVisitId: 'v' } },
        { id: 's4', data: { ...OLD, status: 'CANCELLED' } },
        { id: 's5', data: { ...OLD, status: 'PENDING' } },
        { id: 's6', data: { ...OLD, kinfolkId: '' } },
      ],
      { uid: 'owner1', name: 'Laina' },
      roster,
    );
    expect(summary).toEqual({
      scanned: 6,
      planned: 2,
      skipped: { linked: 1, cancelled: 1, not_on_calendar: 1, no_household: 1, no_start: 0 },
    });
    expect(plans.map((p) => p.sessionId)).toEqual(['s1', 's2']);
    expect(plans[0].plan.visit).toMatchObject({ status: 'completed', assignedAuntieUid: 'owner1', kinNames: ['Biscuit'] });
    expect(plans[1].plan.visit).toMatchObject({ status: 'confirmed', assignedAuntieUid: 'owner1' });
    // The roster is read only for the visits that get a record.
    expect(roster).toHaveBeenCalledTimes(2);
  });
});
