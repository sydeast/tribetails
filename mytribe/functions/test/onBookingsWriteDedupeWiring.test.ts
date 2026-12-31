import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { buildDbMock } from './_helpers/mockDb';

/**
 * #832: WIRING. `onBookingsWrite` must hand the dispatcher the identity of each
 * event it announces. The identity helpers are tested on their own elsewhere;
 * this drives the real trigger and asserts what reaches `enqueueNotification`,
 * so a call site that stops passing the identity fails here (the review found
 * that dropping `kincare.changed`'s identity passed every other test).
 */
const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), enqueue: vi.fn(), resolveKinfolkUid: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
vi.mock('../src/notifications/dispatcher', async () => {
  const actual = await vi.importActual<typeof import('../src/notifications/dispatcher')>('../src/notifications/dispatcher');
  return { contentDedupeKey: actual.contentDedupeKey, enqueueNotification: mocks.enqueue };
});
vi.mock('../src/lib/resolveKinfolkUid', () => ({ resolveKinfolkUid: mocks.resolveKinfolkUid }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => '__TS__' } };
});

import { onBookingsWrite, rescheduleDedupeKey } from '../src/triggers/onBookingsWrite';

const SEP4 = Date.parse('2026-09-04T16:00:00Z');
const start = { toMillis: () => SEP4 };

beforeEach(() => {
  mocks.enqueue.mockReset().mockResolvedValue(['n1']);
  mocks.resolveKinfolkUid.mockReset().mockResolvedValue('uid-kinfolk');
  mocks.dbFn.mockReset().mockReturnValue(
    buildDbMock({ docs: { 'business_settings/business_settings': { timeZone: 'America/New_York' } } }).db,
  );
});

async function write(eventId: string, before: Record<string, unknown>, after: Record<string, unknown>) {
  await onBookingsWrite.run({
    id: eventId,
    params: { kinfolkId: 'fam1', batchId: 'req_1', visitId: 'v1' },
    data: {
      before: { data: () => before, exists: true },
      after: { data: () => after, exists: true },
    },
  } as never);
}

function sent(key: string): Array<{ dedupeKey?: string }> {
  return mocks.enqueue.mock.calls.map((c) => c[0]).filter((a: { key: string }) => a.key === key);
}

describe('onBookingsWrite passes each event its identity (#832)', () => {
  it('kincare.changed is named by the write event, so A, B, back to A are three identities', async () => {
    await write('evt-1', { status: 'confirmed', startTime: start, notes: 'a' }, { status: 'confirmed', startTime: start, notes: 'b' });
    await write('evt-2', { status: 'confirmed', startTime: start, notes: 'b' }, { status: 'confirmed', startTime: start, notes: 'a' });
    await write('evt-3', { status: 'confirmed', startTime: start, notes: 'a' }, { status: 'confirmed', startTime: start, notes: 'b' });

    expect(sent('kincare.changed').map((a) => a.dedupeKey)).toEqual([
      'booking:v1:kincare.changed:event:evt-1',
      'booking:v1:kincare.changed:event:evt-2',
      'booking:v1:kincare.changed:event:evt-3',
    ]);
  });

  it('kincare.reschedule.requested is named by the ask', async () => {
    const after = {
      status: 'confirmed',
      startTime: start,
      rescheduleRequestedAt: { toMillis: () => SEP4 - 3600_000 },
      rescheduleRequestedStartTime: { toMillis: () => SEP4 + 86_400_000 },
      rescheduleRequestReason: 'vet visit',
      rescheduleRequestStatus: 'pending',
    };
    await write('evt-9', { status: 'confirmed', startTime: start }, after);

    const asks = sent('kincare.reschedule.requested');
    expect(asks).toHaveLength(1);
    expect(asks[0].dedupeKey).toBe(rescheduleDedupeKey('v1', after));
  });

  it('a status transition (confirm) is named by the write event', async () => {
    await write('evt-7', { status: 'requested', startTime: start }, { status: 'confirmed', startTime: start });

    expect(sent('kincare.booking.confirm').map((a) => a.dedupeKey)).toEqual([
      'booking:v1:kincare.booking.confirm:event:evt-7',
    ]);
  });

  it('a cancellation is named by the write event', async () => {
    await write('evt-8', { status: 'confirmed', startTime: start }, { status: 'cancelled', startTime: start });

    expect(sent('kincare.booking.cancel').map((a) => a.dedupeKey)).toEqual([
      'booking:v1:kincare.booking.cancel:event:evt-8',
    ]);
  });
});

/**
 * #1838/#2027 review: WIRING for the office notice stamp. A cancel or a move
 * whose callable told the household itself stamps the visit; the trigger must
 * then send neither notice, and must send again for every later write that
 * leaves the stamp as it was.
 */
describe('onBookingsWrite leaves a stamped cancel or move to the callable that made it (#1838, #2027)', () => {
  // Real Timestamps: the trigger compares the two windows by their stored value.
  const start = Timestamp.fromMillis(SEP4);
  const later = Timestamp.fromMillis(SEP4 + 86_400_000);
  it('a stamped cancel sends no cancel from here', async () => {
    await write(
      'evt-20',
      { status: 'confirmed', startTime: start },
      { status: 'cancelled', startTime: start, officeNoticeStamp: 's-1' },
    );
    expect(sent('kincare.booking.cancel')).toHaveLength(0);
  });
  it('a stamped move sends no change from here', async () => {
    await write(
      'evt-21',
      { status: 'confirmed', startTime: start },
      { status: 'confirmed', startTime: later, officeNoticeStamp: 's-2' },
    );
    expect(sent('kincare.changed')).toHaveLength(0);
  });
  it('#2919: a stamped decline of a cancellation request sends none from here; an unstamped one still does', async () => {
    const ask = { status: 'confirmed', startTime: start, cancelRequestedAt: start, cancelRequestStatus: 'pending' };
    const declined = { ...ask, cancelRequestStatus: 'declined' };
    await write('evt-24', ask, { ...declined, officeNoticeStamp: 's-3' });
    expect(sent('kincare.cancel.declined')).toHaveLength(0);
    await write('evt-25', ask, declined);
    expect(sent('kincare.cancel.declined')).toHaveLength(1);
  });
  it('a later write that carries the same stamp still sends: a move, then a cancel, by anyone else', async () => {
    await write(
      'evt-22',
      { status: 'confirmed', startTime: start, officeNoticeStamp: 's-2' },
      { status: 'confirmed', startTime: later, officeNoticeStamp: 's-2' },
    );
    await write(
      'evt-23',
      { status: 'confirmed', startTime: later, officeNoticeStamp: 's-2' },
      { status: 'cancelled', startTime: later, officeNoticeStamp: 's-2' },
    );
    expect(sent('kincare.changed')).toHaveLength(1);
    expect(sent('kincare.booking.cancel')).toHaveLength(1);
  });
});
describe('#2555 a staffing record made for an older visit tells nobody', () => {
  async function create(eventId: string, after: Record<string, unknown>) {
    await onBookingsWrite.run({
      id: eventId,
      params: { kinfolkId: 'fam1', batchId: 'ses_s1', visitId: 'ses_s1' },
      data: {
        before: { data: () => undefined, exists: false },
        after: { data: () => after, exists: true },
      },
    } as never);
  }
  it('the owner is not sent "a visit is yours" when the record is created with her as its Auntie', async () => {
    await create('evt-r1', {
      status: 'confirmed',
      startTime: start,
      assignedAuntieUid: 'owner1',
      seriesApprovedAt: '__TS__',
      staffingRecordRepairedAt: '__TS__',
    });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it('without the repair mark the same create is an ordinary assignment', async () => {
    await create('evt-r2', { status: 'confirmed', startTime: start, assignedAuntieUid: 'owner1', seriesApprovedAt: '__TS__' });
    expect(sent('assignment.assigned')).toHaveLength(1);
  });
});
