import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), logEventFn: vi.fn(), sentryFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: mocks.logEventFn }));
vi.mock('../src/lib/sentry', () => ({ captureFunctionError: mocks.sentryFn, initSentry: vi.fn() }));
beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.logEventFn.mockReset();
  mocks.sentryFn.mockReset();
});

import {
  IMPORT_RUN_FIELD,
  currentImporterRun,
  importRunOfEvent,
  importRunOfWrite,
  importerWriteScope,
} from '../src/lib/importerWrite';
import { wrapTrigger } from '../src/lib/wrapTrigger';
import { enqueueNotificationDetailed } from '../src/notifications/dispatcher';
import { HOUSEHOLD_SEND_GATE_FIELD } from '../src/notifications/householdSendGate';

/**
 * #2340 (operator ruling 2026-12-01, option none): records written by the
 * importer or a bulk load never set off household notices. Office and Auntie
 * copies still go, and a person's later edit of an imported record notifies as
 * any edit does.
 */

const SETTINGS_PATH = 'business_settings/business_settings';
const snap = (data: Record<string, unknown> | undefined) => ({
  exists: data !== undefined,
  data: () => data,
});
const marked = (runId: string, rest: Record<string, unknown> = {}) => ({ ...rest, [IMPORT_RUN_FIELD]: runId });

describe('importRunOfWrite: a write by a load, not a record from one', () => {
  it('a create carrying the marker is the load', () => {
    expect(importRunOfWrite(undefined, marked('run-1'))).toBe('run-1');
  });
  it('a re-run of the load with a new run id is the load, merge or overwrite', () => {
    expect(importRunOfWrite(marked('run-1', { a: 1 }), marked('run-2', { a: 2 }))).toBe('run-2');
  });
  it("a person's edit that leaves the marker as it was is not the load", () => {
    expect(importRunOfWrite(marked('run-1', { status: 'DRAFT' }), marked('run-1', { status: 'SENT' }))).toBeNull();
  });
  it('a save that drops the marker is not the load', () => {
    expect(importRunOfWrite(marked('run-1'), { status: 'SENT' })).toBeNull();
  });
  it('no marker, a blank one or a non-string one is not the load', () => {
    expect(importRunOfWrite(undefined, { a: 1 })).toBeNull();
    expect(importRunOfWrite(undefined, marked('  '))).toBeNull();
    expect(importRunOfWrite(undefined, { [IMPORT_RUN_FIELD]: 42 })).toBeNull();
  });
});

describe('importRunOfEvent: reads every Firestore trigger shape', () => {
  it('a created document', () => {
    expect(importRunOfEvent({ data: snap(marked('run-1')) })).toBe('run-1');
  });
  it('a written or updated document', () => {
    expect(importRunOfEvent({ data: { before: snap(undefined), after: snap(marked('run-1')) } })).toBe('run-1');
    expect(importRunOfEvent({ data: { before: snap(marked('run-1')), after: snap(marked('run-1')) } })).toBeNull();
  });
  it('a delete, and events that are not Firestore writes, are never the load', () => {
    expect(importRunOfEvent({ data: { before: snap(marked('run-1')), after: snap(undefined) } })).toBeNull();
    expect(importRunOfEvent({})).toBeNull();
    expect(importRunOfEvent(null)).toBeNull();
    expect(importRunOfEvent({ data: { uid: 'u1' } })).toBeNull();
  });
});

describe('the dispatcher inside and outside the importer scope', () => {
  const world = () => {
    const ctx = buildDbMock({
      docs: {
        [SETTINGS_PATH]: { timeZone: 'America/Chicago', [HOUSEHOLD_SEND_GATE_FIELD]: true },
        'businessSettings/admins': { uids: ['op1', 'op2'] },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    return ctx;
  };
  const confirm = () =>
    enqueueNotificationDetailed({
      key: 'invoice.payment.applied',
      recipientUid: 'kinUid',
      data: { kinfolkId: 'kf1', invoiceId: 'inv1' },
    });

  it("holds the household's copy with the send switch on, sends the office's, and writes no Activity Log line", async () => {
    const ctx = world();
    const outcome = await importerWriteScope('run-1', confirm);
    expect(outcome.suppressed).toEqual([{ recipientUid: 'kinUid', reason: 'import' }]);
    expect(outcome.written, 'both admins still hear').toHaveLength(2);
    expect(ctx.writes.some((w) => w.path.startsWith('activity_log'))).toBe(false);
    const ledger = (w: { path: string }) => w.path.startsWith('notificationDedupe');
    const heldLedger = ctx.writes.filter(ledger).length;
    // The household's copy stamps no dedupe entry: only the admins' do.
    const open = world();
    await confirm();
    expect(heldLedger).toBeLessThan(open.writes.filter(ledger).length);
  });

  it('the same notice outside the scope reaches the household', async () => {
    world();
    const outcome = await confirm();
    expect(outcome.suppressed).toEqual([]);
    expect(outcome.written).toHaveLength(3);
  });

  it('a household key that passes the send switch is held too', async () => {
    world();
    const outcome = await importerWriteScope('run-1', () =>
      enqueueNotificationDetailed({
        key: 'kintale.published',
        recipientUid: 'kinUid',
        data: { kinfolkId: 'kf1', kintaleId: 'kt1' },
      }),
    );
    expect(outcome.suppressed).toEqual([{ recipientUid: 'kinUid', reason: 'import' }]);
  });
});

describe('wrapTrigger puts a load write in the importer scope', () => {
  const seen: Array<string | null> = [];
  const handler = wrapTrigger('testTrigger', async () => {
    await Promise.resolve();
    seen.push(currentImporterRun());
  });
  beforeEach(() => {
    seen.length = 0;
  });

  it("the load's write runs in the scope, and the scope ends with it", async () => {
    await handler({ data: { before: snap(undefined), after: snap(marked('run-7')) } });
    expect(seen).toEqual(['run-7']);
    expect(currentImporterRun()).toBeNull();
    expect(mocks.logEventFn.mock.calls.map((c) => c[0].event)).toContain('trigger.importer-write');
  });

  it("a person's later edit of an imported record runs outside it", async () => {
    await handler({ data: { before: snap(marked('run-7', { s: 1 })), after: snap(marked('run-7', { s: 2 })) } });
    expect(seen).toEqual([null]);
  });

  it('a failing handler still throws, for the retry', async () => {
    const failing = wrapTrigger('failing', async () => {
      throw new Error('boom');
    });
    await expect(failing({ data: snap(marked('run-8')) })).rejects.toThrow('boom');
  });
});
