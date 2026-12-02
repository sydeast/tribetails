import { describe, it, expect } from 'vitest';
import {
  STREAM_BUSINESS,
  STREAM_KINFOLK,
  STREAM_STAFF,
  type NotificationCatalogEntry,
  type NotificationMatrix,
  type NotificationOverride,
} from '../api/myNotifications';
import {
  alwaysEnabledFor,
  audienceBlurb,
  catalogForStream,
  currentOverride,
  defaultOverride,
  encodeOverridePayload,
  keptLockedOn,
  lockedOnChannel,
  lockedOnFor,
  setLockReason,
  setStreamChannel,
  setStreamEnabled,
  sharedCopyCaption,
  toggledStreamChannelLock,
  toggledStreamEnabledLock,
  withStreamGate,
} from './notificationGateEdit';

function entry(over: Partial<NotificationCatalogEntry> = {}): NotificationCatalogEntry {
  return {
    key: 'kincare.booking.confirm',
    label: 'Booking confirmed',
    category: 'visit',
    audience: 'business',
    audiences: new Set([STREAM_BUSINESS]),
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    alwaysEnabledStreams: new Set(),
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    whoReceives: [],
    recipientResolver: '',
    emitters: [],
    neverFires: false,
    templates: {},
    mergeFields: [],
    external: false,
    description: '',
    ...over,
  };
}

function matrix(over: Partial<NotificationMatrix> = {}): NotificationMatrix {
  return {
    catalog: [],
    overrides: {},
    ungated: [],
    businessAdminCount: null,
    businessAdminRosterPath: 'businessSettings/admins.uids',
    updatedAtMs: null,
    ...over,
  };
}

describe('catalogForStream', () => {
  it('keeps only entries that serve the stream', () => {
    const biz = entry({ key: 'b' });
    const kin = entry({ key: 'k', audiences: new Set([STREAM_KINFOLK]) });
    const both = entry({ key: 'x', audiences: new Set([STREAM_BUSINESS, STREAM_KINFOLK]) });
    const cat = [biz, kin, both];
    expect(catalogForStream(cat, STREAM_BUSINESS).map((e) => e.key)).toEqual(['b', 'x']);
    expect(catalogForStream(cat, STREAM_KINFOLK).map((e) => e.key)).toEqual(['k', 'x']);
    expect(catalogForStream(cat, STREAM_STAFF)).toEqual([]);
  });
});

describe('sharedCopyCaption', () => {
  it('names the OTHER audience for a shared key, null for a single-audience key', () => {
    const shared = entry({ audiences: new Set([STREAM_BUSINESS, STREAM_KINFOLK]) });
    expect(sharedCopyCaption(shared, STREAM_BUSINESS)).toBe('Kinfolk get their own copy of this one');
    expect(sharedCopyCaption(shared, STREAM_KINFOLK)).toBe('The owner gets their own copy of this one');
    expect(sharedCopyCaption(entry({}), STREAM_BUSINESS)).toBeNull();
  });

  it('is null when the entry does not serve the current stream', () => {
    expect(sharedCopyCaption(entry({}), STREAM_KINFOLK)).toBeNull();
  });
});

describe('alwaysEnabledFor', () => {
  it('applies to every served stream when alwaysEnabledStreams is empty', () => {
    const e = entry({ alwaysEnabled: true, audiences: new Set([STREAM_BUSINESS, STREAM_KINFOLK]) });
    expect(alwaysEnabledFor(e, STREAM_BUSINESS)).toBe(true);
    expect(alwaysEnabledFor(e, STREAM_KINFOLK)).toBe(true);
  });

  it('is scoped to the listed streams when alwaysEnabledStreams is non-empty', () => {
    const e = entry({
      alwaysEnabled: true,
      audiences: new Set([STREAM_BUSINESS, STREAM_KINFOLK]),
      alwaysEnabledStreams: new Set([STREAM_KINFOLK]),
    });
    expect(alwaysEnabledFor(e, STREAM_BUSINESS)).toBe(false);
    expect(alwaysEnabledFor(e, STREAM_KINFOLK)).toBe(true);
  });

  it('is false when the entry is not alwaysEnabled at all', () => {
    expect(alwaysEnabledFor(entry({}), STREAM_BUSINESS)).toBe(false);
  });
});

describe('currentOverride', () => {
  it('seeds enabled + per-allowed-channel channels from the effective flat values when none exists', () => {
    const o = currentOverride(matrix({}), entry({}));
    expect(o).toEqual({
      enabled: true,
      channels: { email: true, sms: true, push: true },
      lockedEnabled: false,
      locked: {},
      streams: {},
    });
  });

  it('returns the existing override untouched when one is stored', () => {
    const stored: NotificationOverride = {
      enabled: false,
      channels: { email: false },
      lockedEnabled: true,
      locked: { email: true },
      streams: {},
    };
    const m = matrix({ overrides: { 'kincare.booking.confirm': stored } });
    expect(currentOverride(m, entry({}))).toBe(stored);
  });
});

describe('withStreamGate / setStreamEnabled / setStreamChannel', () => {
  it('creates an empty gate then applies the transform, leaving siblings alone', () => {
    const base = defaultOverride();
    const next = withStreamGate(base, STREAM_BUSINESS, (g) => ({ ...g, enabled: false }));
    expect(next.streams[STREAM_BUSINESS]).toEqual({ channels: {}, locked: {}, enabled: false });
    // Original untouched (immutability).
    expect(base.streams[STREAM_BUSINESS]).toBeUndefined();
  });

  it('setStreamChannel writes only that stream + channel', () => {
    const o = setStreamChannel(defaultOverride(), STREAM_STAFF, 'sms', false);
    expect(o.streams[STREAM_STAFF]).toEqual({ channels: { sms: false }, locked: {} });
  });

  it('setStreamEnabled writes only that stream', () => {
    const o = setStreamEnabled(defaultOverride(), STREAM_KINFOLK, false);
    expect(o.streams[STREAM_KINFOLK]).toEqual({ channels: {}, locked: {}, enabled: false });
  });
});

describe('toggledStreamChannelLock', () => {
  it('locks a channel for a stream when none is set', () => {
    const o = toggledStreamChannelLock(matrix({}), entry({}), STREAM_BUSINESS, 'email');
    expect(o.streams[STREAM_BUSINESS]?.locked).toEqual({ email: true });
  });

  it('removes a stream-only lock when toggled off', () => {
    const stored: NotificationOverride = {
      ...defaultOverride(),
      streams: { [STREAM_BUSINESS]: { channels: {}, locked: { email: true } } },
    };
    const m = matrix({ overrides: { 'kincare.booking.confirm': stored } });
    const o = toggledStreamChannelLock(m, entry({}), STREAM_BUSINESS, 'email');
    expect(o.streams[STREAM_BUSINESS]?.locked.email).toBeUndefined();
  });

  it('unlocking a FLAT lock clears it and materializes it on every OTHER served stream', () => {
    const shared = entry({ audiences: new Set([STREAM_BUSINESS, STREAM_KINFOLK]) });
    const stored: NotificationOverride = { ...defaultOverride(), locked: { email: true } };
    const m = matrix({ overrides: { 'kincare.booking.confirm': stored } });
    const o = toggledStreamChannelLock(m, shared, STREAM_BUSINESS, 'email');
    // Flat lock cleared, so it no longer leaks onto business.
    expect(o.locked.email).toBeUndefined();
    // Kinfolk's effective lock is preserved by an explicit stream lock.
    expect(o.streams[STREAM_KINFOLK]?.locked).toEqual({ email: true });
    // Business is explicitly unlocked.
    expect(o.streams[STREAM_BUSINESS]?.locked.email).toBeUndefined();
  });
});

describe('toggledStreamEnabledLock', () => {
  it('turns the stream whole-notification lock on when off', () => {
    const o = toggledStreamEnabledLock(matrix({}), entry({}), STREAM_BUSINESS);
    expect(o.streams[STREAM_BUSINESS]?.lockedEnabled).toBe(true);
  });

  it('turns it off (explicit false) when a flat lock is on, so one stream unlocks', () => {
    const stored: NotificationOverride = { ...defaultOverride(), lockedEnabled: true };
    const m = matrix({ overrides: { 'kincare.booking.confirm': stored } });
    const o = toggledStreamEnabledLock(m, entry({}), STREAM_BUSINESS);
    expect(o.streams[STREAM_BUSINESS]?.lockedEnabled).toBe(false);
  });
});

describe('encodeOverridePayload (wire shape = saveBusinessNotificationOverride schema)', () => {
  it('always sends enabled; sends channels verbatim (both true and false)', () => {
    const o: NotificationOverride = {
      enabled: true,
      channels: { email: true, sms: false, push: true },
      lockedEnabled: false,
      locked: {},
      streams: {},
    };
    expect(encodeOverridePayload(o)).toEqual({
      enabled: true,
      channels: { email: true, sms: false, push: true },
    });
  });

  it('sends flat lockedEnabled only when true, and lock maps as literal-true only', () => {
    const o: NotificationOverride = {
      enabled: true,
      channels: {},
      lockedEnabled: true,
      locked: { email: true, sms: false },
      streams: {},
    };
    expect(encodeOverridePayload(o)).toEqual({
      enabled: true,
      lockedEnabled: true,
      locked: { email: true },
    });
  });

  it('passes lockReason through, including "" as the explicit clear', () => {
    expect(encodeOverridePayload({ ...defaultOverride(), lockReason: 'Legal requirement' })).toEqual({
      enabled: true,
      lockReason: 'Legal requirement',
    });
    expect(encodeOverridePayload({ ...defaultOverride(), lockReason: '' })).toEqual({
      enabled: true,
      lockReason: '',
    });
  });

  it('drops an empty stream gate but keeps a tri-state lockedEnabled:false overlay', () => {
    const o: NotificationOverride = {
      ...defaultOverride(),
      streams: {
        [STREAM_BUSINESS]: { channels: { sms: false }, locked: {} },
        [STREAM_STAFF]: { channels: {}, locked: {} }, // empty -> dropped
        [STREAM_KINFOLK]: { channels: {}, locked: {}, lockedEnabled: false },
      },
    };
    expect(encodeOverridePayload(o)).toEqual({
      enabled: true,
      streams: {
        [STREAM_BUSINESS]: { channels: { sms: false } },
        [STREAM_KINFOLK]: { lockedEnabled: false },
      },
    });
  });

  it('round-trips the setLockReason gesture into a bare enabled+lockReason payload', () => {
    const o = setLockReason(currentOverride(matrix({}), entry({})), 'Because safety');
    const wire = encodeOverridePayload(o);
    expect(wire.enabled).toBe(true);
    expect(wire.lockReason).toBe('Because safety');
    expect(wire.channels).toEqual({ email: true, sms: true, push: true });
  });
});
// Ruling on #2382 (2026-11-20): payment, invoice, KinTale and booking
// confirmations are required on for Kinfolk and cannot be disabled.
describe('#2382: a confirmation locked on for Kinfolk', () => {
  const locked = entry({
    key: 'invoice.new',
    audiences: new Set([STREAM_BUSINESS, STREAM_KINFOLK]),
    required: { email: true },
    lockedOnStreams: new Set([STREAM_KINFOLK]),
  });
  const base = (over: Partial<NotificationOverride> = {}): NotificationOverride => ({
    ...defaultOverride(),
    ...over,
  });
  it('is locked on for the Kinfolk copy only, email being the pinned channel', () => {
    expect(lockedOnFor(locked, STREAM_KINFOLK)).toBe(true);
    expect(lockedOnFor(locked, STREAM_BUSINESS)).toBe(false);
    expect(lockedOnChannel(locked, STREAM_KINFOLK, 'email')).toBe(true);
    expect(lockedOnChannel(locked, STREAM_KINFOLK, 'sms')).toBe(false);
    expect(lockedOnChannel(locked, STREAM_BUSINESS, 'email')).toBe(false);
    // A row with no lock, or from a server older than the field, is never locked.
    expect(lockedOnFor(entry(), STREAM_KINFOLK)).toBe(false);
    expect(lockedOnFor(entry({ alwaysEnabled: true }), STREAM_KINFOLK)).toBe(false);
  });
  it('saves an older flat off with the Kinfolk copy and email kept on', () => {
    const next = keptLockedOn(locked, base({ enabled: false, channels: { email: false, sms: false } }));
    expect(next.streams.kinfolk?.enabled).toBe(true);
    expect(next.streams.kinfolk?.channels.email).toBe(true);
    // The owner's copy and text keep exactly what the operator chose.
    expect(next.enabled).toBe(false);
    expect(next.channels.sms).toBe(false);
    expect(encodeOverridePayload(next).streams?.kinfolk).toEqual({ enabled: true, channels: { email: true } });
  });
  it('saves a stored Kinfolk overlay off back on', () => {
    const stored = base({ streams: { kinfolk: { enabled: false, channels: { email: false, push: false }, locked: {} } } });
    const next = keptLockedOn(locked, stored);
    expect(next.streams.kinfolk?.enabled).toBe(true);
    expect(next.streams.kinfolk?.channels).toEqual({ email: true, push: false });
  });
  it('leaves an override that is already on, and a row with no lock, exactly as given', () => {
    const on = base({ streams: { business: { enabled: false, channels: {}, locked: {} } } });
    expect(keptLockedOn(locked, on)).toBe(on);
    const off = base({ enabled: false });
    expect(keptLockedOn(entry(), off)).toBe(off);
  });
});
// #2232: brand words on the settings line for each audience.
describe('audienceBlurb', () => {
  it('says Kin, never pet or client', () => {
    expect(audienceBlurb(STREAM_STAFF)).toContain('Kin updates');
    for (const stream of [STREAM_BUSINESS, STREAM_STAFF, STREAM_KINFOLK] as const) {
      expect(audienceBlurb(stream)).not.toMatch(/\bpets?\b|\bclients?\b/i);
    }
  });
});
