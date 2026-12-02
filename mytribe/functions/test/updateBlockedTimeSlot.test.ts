import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { buildDbMock } from './_helpers/mockDb';

/**
 * #2025: a block's time or reason could not be changed, only removed and made
 * again. This is the callable for the edit.
 */

const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  writeAuditEntryFn: vi.fn(),
  guardFn: vi.fn(),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.writeAuditEntryFn }));
vi.mock('../src/lib/visitOverlapConflict', () => ({ guardVisitOverlapConflict: mocks.guardFn }));

import {
  updateBlockedTimeSlotHandler,
  UpdateBlockedTimeSlotArgs,
} from '../src/admin/updateBlockedTimeSlot';
import { IMPORTED_BUSY_SLOT_CODE } from '../src/admin/deleteBlockedTimeSlot';

function req(data: unknown, uid: string | null = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? ({ uid, token: { admin: true } } as never) : undefined,
    rawRequest: {} as never,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

const MANUAL_SLOT = {
  date: '2026-12-22',
  startTime: '14:00',
  endTime: '14:30',
  notes: 'Vet appointment',
  isAvailable: false,
  slotType: 'BLOCKED',
  source: 'INTERNAL_MANUAL',
  createdBy: 'admin1',
  createdAt: '2026-12-01T10:00:00.000Z',
};

const EDIT = {
  slotId: 'slot-1',
  date: '2026-12-22',
  startTime: '15:00',
  endTime: '16:00',
  notes: 'Dentist',
  startTimeMs: 1_000,
  endTimeMs: 2_000,
};

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.writeAuditEntryFn.mockReset();
  mocks.writeAuditEntryFn.mockResolvedValue('audit-1');
  mocks.guardFn.mockReset();
  mocks.guardFn.mockResolvedValue(undefined);
});

describe('UpdateBlockedTimeSlotArgs', () => {
  it('takes a slot id plus the create window', () => {
    expect(UpdateBlockedTimeSlotArgs.safeParse(EDIT).success).toBe(true);
  });
  it('refuses a missing slot id', () => {
    const { slotId: _drop, ...rest } = EDIT;
    expect(UpdateBlockedTimeSlotArgs.safeParse(rest).success).toBe(false);
  });
  it('refuses an end before the start, as the create does', () => {
    expect(
      UpdateBlockedTimeSlotArgs.safeParse({ ...EDIT, startTime: '16:00', endTime: '15:00' }).success,
    ).toBe(false);
  });
  it('refuses a reason longer than 500 characters', () => {
    expect(UpdateBlockedTimeSlotArgs.safeParse({ ...EDIT, notes: 'x'.repeat(501) }).success).toBe(false);
  });
});

describe('updateBlockedTimeSlotHandler', () => {
  it('changes the window and reason in place and keeps the author', async () => {
    const ctx = buildDbMock({ docs: { 'booking_time_slots/slot-1': MANUAL_SLOT } });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await updateBlockedTimeSlotHandler(req(EDIT));

    expect(res).toEqual({ ok: true, slotId: 'slot-1' });
    expect(ctx.writes).toHaveLength(1);
    const w = ctx.writes[0];
    expect(w.path).toBe('booking_time_slots/slot-1');
    expect(w.data).toMatchObject({ date: '2026-12-22', startTime: '15:00', endTime: '16:00', notes: 'Dentist' });
    expect(typeof (w.data as Record<string, unknown>).updatedAt).toBe('string');
    // Only the window, the reason and the stamp move.
    expect(Object.keys(w.data as object).sort()).toEqual(['date', 'endTime', 'notes', 'startTime', 'updatedAt']);
    expect(mocks.writeAuditEntryFn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'UPDATE_BLOCKED_TIME_SLOT',
        payload: expect.objectContaining({
          docId: 'slot-1',
          before: { date: '2026-12-22', startTime: '14:00', endTime: '14:30', notes: 'Vet appointment' },
          startTime: '15:00',
        }),
      }),
    );
  });

  it('checks the new window against booked visits, passing the override through', async () => {
    const ctx = buildDbMock({ docs: { 'booking_time_slots/slot-1': MANUAL_SLOT } });
    mocks.dbFn.mockReturnValue(ctx.db);

    await updateBlockedTimeSlotHandler(req({ ...EDIT, overrideVisitConflict: true }));

    expect(mocks.guardFn).toHaveBeenCalledWith(
      expect.objectContaining({
        visits: [{ startTimeMs: 1_000, endTimeMs: 2_000 }],
        override: true,
        attempt: 'block_time_edit',
      }),
    );
  });

  it('writes nothing when a booked visit is in the new window', async () => {
    const ctx = buildDbMock({ docs: { 'booking_time_slots/slot-1': MANUAL_SLOT } });
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.guardFn.mockRejectedValue(
      new HttpsError('failed-precondition', 'A visit is booked then.', { code: 'visit_overlap_conflict' }),
    );

    await expect(updateBlockedTimeSlotHandler(req(EDIT))).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { code: 'visit_overlap_conflict' },
    });
    expect(ctx.writes).toHaveLength(0);
    expect(mocks.writeAuditEntryFn).not.toHaveBeenCalled();
  });

  it('skips the visit check when the caller sends no instants', async () => {
    const ctx = buildDbMock({ docs: { 'booking_time_slots/slot-1': MANUAL_SLOT } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const { startTimeMs: _a, endTimeMs: _b, ...wallClockOnly } = EDIT;

    await updateBlockedTimeSlotHandler(req(wallClockOnly));

    expect(mocks.guardFn).not.toHaveBeenCalled();
    expect(ctx.writes).toHaveLength(1);
  });

  it('edits a row that has no source (an older manual block)', async () => {
    const { source: _s, ...legacy } = MANUAL_SLOT;
    const ctx = buildDbMock({ docs: { 'booking_time_slots/slot-1': legacy } });
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(updateBlockedTimeSlotHandler(req(EDIT))).resolves.toEqual({ ok: true, slotId: 'slot-1' });
  });

  it('refuses a Google Calendar mirror and writes nothing', async () => {
    const ctx = buildDbMock({
      docs: { 'booking_time_slots/slot-1': { ...MANUAL_SLOT, source: 'GOOGLE_BUSY_IMPORT' } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(updateBlockedTimeSlotHandler(req(EDIT))).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { code: IMPORTED_BUSY_SLOT_CODE, source: 'GOOGLE_BUSY_IMPORT' },
    });
    expect(ctx.writes).toHaveLength(0);
    expect(mocks.guardFn).not.toHaveBeenCalled();
  });

  it('says not-found for a block that is gone', async () => {
    const ctx = buildDbMock({ docs: {} });
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(updateBlockedTimeSlotHandler(req(EDIT))).rejects.toMatchObject({ code: 'not-found' });
    expect(ctx.writes).toHaveLength(0);
  });

  it('refuses a bad window as invalid-argument before any read', async () => {
    await expect(
      updateBlockedTimeSlotHandler(req({ ...EDIT, startTime: '9am' })),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mocks.dbFn).not.toHaveBeenCalled();
  });

  it('refuses a caller who is not signed in', async () => {
    await expect(updateBlockedTimeSlotHandler(req(EDIT, null))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });
});
