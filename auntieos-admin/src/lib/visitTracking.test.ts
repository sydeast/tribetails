// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * The browser's visit tracker (issue #772).
 *
 * `navigator.geolocation` is a hand-rolled double: jsdom ships none, and the
 * points that matter are WHEN it is asked (inside the click, synchronously)
 * and WHAT lands in Firestore (Android's seven-field `LocationPoint`, nothing
 * else). Firestore itself is mocked at the SDK boundary so the document shape
 * `addDoc` receives is asserted verbatim.
 */

const { addDoc, onSnapshot, waitForAuthReady } = vi.hoisted(() => ({
  addDoc: vi.fn(),
  onSnapshot: vi.fn(),
  waitForAuthReady: vi.fn(),
}));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  addDoc,
  onSnapshot,
  collection: vi.fn((_db: unknown, ...path: string[]) => ({ kind: 'collection', path })),
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ kind: 'doc', path })),
}));
vi.mock('./auth', () => ({ waitForAuthReady }));

import {
  beginVisitTracking,
  breadcrumbFromPosition,
  endVisitTracking,
  getVisitTrackingStatus,
  isVisitTrackingParked,
  resetVisitTrackingForTests,
  forgetVisitTrackingMemoryForTests,
  resumeVisitTracking,
  shouldWriteFix,
  STILL_PING_CHECK_MS,
  STILL_PING_INTERVAL_MS,
  stillPingDoc,
  stopVisitTracking,
} from './visitTracking';

const STORAGE_KEY = 'auntieos.visitTracking.sessionId';
const PARKED_KEY = 'auntieos.visitTracking.parkedSessionId';

type SuccessCb = (p: GeolocationPosition) => void;
type ErrorCb = (e: GeolocationPositionError) => void;

const geo = {
  getCurrentPosition: vi.fn<(ok: SuccessCb, err?: ErrorCb, opts?: PositionOptions) => void>(),
  watchPosition: vi.fn<(ok: SuccessCb, err?: ErrorCb, opts?: PositionOptions) => number>(() => 7),
  clearWatch: vi.fn(),
};

/** `null` installs no geolocation at all, the way a locked-down browser has none. */
function installGeolocation(value: typeof geo | null) {
  Object.defineProperty(navigator, 'geolocation', { value, configurable: true, writable: true });
}

function position(
  lat: number,
  lng: number,
  timestamp: number,
  extra: Partial<GeolocationCoordinates> = {},
): GeolocationPosition {
  return {
    timestamp,
    coords: {
      latitude: lat,
      longitude: lng,
      altitude: null,
      accuracy: 12,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
      ...extra,
    },
    toJSON: () => ({}),
  } as GeolocationPosition;
}

function geoError(code: 1 | 2 | 3): GeolocationPositionError {
  return {
    code,
    message: 'nope',
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as GeolocationPositionError;
}

/** Let every queued promise continuation run. */
async function flush() {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
}

/** The watch callbacks the module registered on the last `watchPosition`. */
function watchCallbacks() {
  const call = geo.watchPosition.mock.calls.at(-1);
  if (call === undefined) throw new Error('watchPosition was not called');
  return { onFix: call[0], onError: call[1] as ErrorCb };
}

/** The snapshot callback the module registered on the session document. */
function docCallback(): (snap: { exists: () => boolean; data: () => unknown }) => void {
  const call = onSnapshot.mock.calls.at(-1);
  if (call === undefined) throw new Error('onSnapshot was not called');
  return call[1] as (snap: { exists: () => boolean; data: () => unknown }) => void;
}

const unsubscribeDoc = vi.fn();

beforeEach(() => {
  // `resetAllMocks` drops implementations too, so a `getCurrentPosition`
  // answer set by one case cannot answer the next case's click.
  vi.resetAllMocks();
  installGeolocation(geo);
  geo.getCurrentPosition.mockImplementation(() => {});
  geo.watchPosition.mockReturnValue(7);
  addDoc.mockResolvedValue({ id: 'crumb' });
  onSnapshot.mockReturnValue(unsubscribeDoc);
  waitForAuthReady.mockResolvedValue({ status: 'signedIn', user: {} });
  sessionStorage.clear();
  resetVisitTrackingForTests();
  delete (navigator as { permissions?: unknown }).permissions;
});

afterEach(() => {
  resetVisitTrackingForTests();
});

describe('breadcrumbFromPosition writes the Android LocationPoint shape', () => {
  it('maps the seven fields and turns null readings into 0', () => {
    expect(breadcrumbFromPosition(position(30.2672, -97.7431, 1_770_000_000_000))).toEqual({
      latitude: 30.2672,
      longitude: -97.7431,
      altitude: 0,
      accuracy: 12,
      timestamp: 1_770_000_000_000,
      speed: 0,
      bearing: 0,
    });
  });

  it('carries altitude, speed and heading when the device reports them', () => {
    expect(
      breadcrumbFromPosition(
        position(1, 2, 3, { altitude: 150.5, speed: 1.4, heading: 270, accuracy: 5 }),
      ),
    ).toEqual({
      latitude: 1,
      longitude: 2,
      altitude: 150.5,
      accuracy: 5,
      timestamp: 3,
      speed: 1.4,
      bearing: 270,
    });
  });
});

describe('shouldWriteFix matches the Android save filter', () => {
  const origin = { lat: 30.2672, lng: -97.7431, at: 10_000 };

  it('always writes the first fix', () => {
    expect(shouldWriteFix(null, origin)).toBe(true);
  });

  it('drops a fix under 5 m from the last saved one', () => {
    // ~3 m north.
    expect(shouldWriteFix(origin, { lat: 30.26723, lng: -97.7431, at: 20_000 })).toBe(false);
  });

  it('drops a fix inside the 2 s fastest interval however far it moved', () => {
    expect(shouldWriteFix(origin, { lat: 30.28, lng: -97.7431, at: 11_000 })).toBe(false);
  });

  it('writes a fix that is both 5 m and 2 s past the last one', () => {
    // ~20 m north.
    expect(shouldWriteFix(origin, { lat: 30.26738, lng: -97.7431, at: 12_000 })).toBe(true);
  });
});

describe('beginVisitTracking on the arrive click', () => {
  it('asks for the position synchronously, inside the click, before anything resolves', () => {
    beginVisitTracking('s1', new Promise<boolean>(() => {}));
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'starting' });
  });

  it('granted and arrived: writes the first fix in the Android shape, starts the watch, remembers the tab', async () => {
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.2672, -97.7431, 1_000)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();

    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(addDoc).toHaveBeenCalledWith(
      { kind: 'collection', path: ['kin_care_sessions', 's1', 'breadcrumbs'] },
      {
        latitude: 30.2672,
        longitude: -97.7431,
        altitude: 0,
        accuracy: 12,
        timestamp: 1_000,
        speed: 0,
        bearing: 0,
      },
    );
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    expect(geo.watchPosition.mock.calls[0]?.[2]).toMatchObject({ enableHighAccuracy: true });
    expect(onSnapshot).toHaveBeenCalledWith(
      { kind: 'doc', path: ['kin_care_sessions', 's1'] },
      expect.any(Function),
      expect.any(Function),
    );
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe('s1');
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 1 });
  });

  it('denied: the visit still arrives (the caller owns that), nothing is written, the row says why', async () => {
    geo.getCurrentPosition.mockImplementation((_ok, err) => err?.(geoError(1)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();

    expect(addDoc).not.toHaveBeenCalled();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(getVisitTrackingStatus('s1')).toEqual({
      phase: 'off',
      reason: 'denied',
      message: 'location was denied in this browser.',
    });
  });

  it('unavailable: same as denied with its own sentence', async () => {
    geo.getCurrentPosition.mockImplementation((_ok, err) => err?.(geoError(2)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(getVisitTrackingStatus('s1')).toMatchObject({ phase: 'off', reason: 'unavailable' });
  });

  it('a timed-out first fix still starts the watch: the timeout clock only runs once permission is granted', async () => {
    geo.getCurrentPosition.mockImplementation((_ok, err) => err?.(geoError(3)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    expect(addDoc).not.toHaveBeenCalled();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 0 });
  });

  it('a refused arrive starts nothing, even with location granted', async () => {
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(1, 2, 3)));
    beginVisitTracking('s1', Promise.reject(new Error('Wrong status')));
    await flush();
    expect(addDoc).not.toHaveBeenCalled();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });

  it('a browser with no geolocation is off/unsupported and never throws', async () => {
    installGeolocation(null);
    expect(() => beginVisitTracking('s1', Promise.resolve(true))).not.toThrow();
    await flush();
    expect(getVisitTrackingStatus('s1')).toMatchObject({ phase: 'off', reason: 'unsupported' });
  });

  it('a refused breadcrumb write turns tracking off rather than claiming it is on', async () => {
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(1, 2, 3)));
    addDoc.mockRejectedValue(new Error('Missing or insufficient permissions.'));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(getVisitTrackingStatus('s1')).toEqual({
      phase: 'off',
      reason: 'write-failed',
      message: 'the route could not be saved. Missing or insufficient permissions.',
    });
  });
});

describe('the running watch', () => {
  async function arriveTracked() {
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.2672, -97.7431, 10_000)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    addDoc.mockClear();
  }

  it('drops a fix under 5 m and writes one that has moved, counting only the writes', async () => {
    await arriveTracked();
    const { onFix } = watchCallbacks();
    onFix(position(30.26723, -97.7431, 13_000));
    await flush();
    expect(addDoc).not.toHaveBeenCalled();

    onFix(position(30.26738, -97.7431, 16_000));
    await flush();
    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(addDoc.mock.calls[0]?.[1]).toMatchObject({ latitude: 30.26738, timestamp: 16_000 });
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 2 });
  });

  it('stops when the session document leaves ARRIVED, whoever moved it', async () => {
    await arriveTracked();
    docCallback()({ exists: () => true, data: () => ({ status: 'DEPARTED' }) });
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(unsubscribeDoc).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });

  it('keeps running on a snapshot that still reads ARRIVED', async () => {
    await arriveTracked();
    docCallback()({ exists: () => true, data: () => ({ status: 'arrived' }) });
    expect(geo.clearWatch).not.toHaveBeenCalled();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 1 });
  });

  it('stops when the document is gone', async () => {
    await arriveTracked();
    docCallback()({ exists: () => false, data: () => undefined });
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });

  it('a revoked permission mid-visit stops the watch and says so; a lost signal does not', async () => {
    await arriveTracked();
    const { onError } = watchCallbacks();
    onError(geoError(2));
    expect(geo.clearWatch).not.toHaveBeenCalled();
    onError(geoError(1));
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(getVisitTrackingStatus('s1')).toMatchObject({ phase: 'off', reason: 'denied' });
  });

  it('one visit per tab: arriving a second visit stops the first', async () => {
    await arriveTracked();
    geo.watchPosition.mockReturnValue(8);
    beginVisitTracking('s2', Promise.resolve(true));
    await flush();
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
    expect(getVisitTrackingStatus('s2')).toEqual({ phase: 'on', fixes: 1 });
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe('s2');
  });

  it('stopVisitTracking (undo arrival) clears the watch with no final fix', async () => {
    await arriveTracked();
    stopVisitTracking('s1');
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(addDoc).not.toHaveBeenCalled();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });
});

describe('endVisitTracking on the depart click', () => {
  async function arriveTracked() {
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.2672, -97.7431, 10_000)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    addDoc.mockClear();
    geo.getCurrentPosition.mockClear();
  }

  it('asks for the last fix inside the click, and writes it once the depart is confirmed', async () => {
    await arriveTracked();
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.27, -97.75, 90_000)));
    endVisitTracking('s1', Promise.resolve(true));
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    await flush();

    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(unsubscribeDoc).toHaveBeenCalled();
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(addDoc.mock.calls[0]?.[1]).toMatchObject({
      latitude: 30.27,
      longitude: -97.75,
      timestamp: 90_000,
    });
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });

  it('a refused depart keeps the watch running and writes nothing', async () => {
    await arriveTracked();
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.27, -97.75, 90_000)));
    endVisitTracking('s1', Promise.reject(new Error('Wrong status')));
    await flush();
    expect(geo.clearWatch).not.toHaveBeenCalled();
    expect(addDoc).not.toHaveBeenCalled();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 1 });
  });

  it('is a no-op when this tab is not the tracker, so a web depart of a phone-tracked visit writes no stray crumb', async () => {
    endVisitTracking('s9', Promise.resolve(true));
    await flush();
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(addDoc).not.toHaveBeenCalled();
  });
});

describe('the reason tracking is off survives a reload of the tab (#2035)', () => {
  it('a denied clock-in still reads "Tracking off" after a reload, and the live line never takes over', async () => {
    geo.getCurrentPosition.mockImplementation((_ok, err) => err?.(geoError(1)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    const denied = getVisitTrackingStatus('s1');
    expect(denied).toMatchObject({ phase: 'off', reason: 'denied' });

    forgetVisitTrackingMemoryForTests();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
    await resumeVisitTracking();
    expect(getVisitTrackingStatus('s1')).toEqual(denied);
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });

  it('a visit that leaves Arrived forgets the reason, so the next reload shows nothing stale', async () => {
    geo.getCurrentPosition.mockImplementation((_ok, err) => err?.(geoError(1)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    stopVisitTracking('s1');

    forgetVisitTrackingMemoryForTests();
    await resumeVisitTracking();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });

  it('unreadable storage restores nothing and throws nothing', async () => {
    sessionStorage.setItem('auntieos.visitTracking.offStatuses', '{not json');
    await expect(resumeVisitTracking()).resolves.toBeUndefined();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });
});

describe('resumeVisitTracking after a reload', () => {
  function installPermissions(state: string | null) {
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      writable: true,
      value:
        state === null
          ? undefined
          : { query: vi.fn().mockResolvedValue({ state }) },
    });
  }

  it('does nothing when this tab clocked nothing in', async () => {
    await resumeVisitTracking();
    expect(waitForAuthReady).not.toHaveBeenCalled();
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });

  it('restarts the watch without a prompt when permission is already granted', async () => {
    sessionStorage.setItem(STORAGE_KEY, 's1');
    installPermissions('granted');
    await resumeVisitTracking();
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 0 });
  });

  it('never starts a watch outside a gesture when the browser would prompt again', async () => {
    sessionStorage.setItem(STORAGE_KEY, 's1');
    installPermissions('prompt');
    await resumeVisitTracking();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(getVisitTrackingStatus('s1')).toMatchObject({ phase: 'off', reason: 'permission-lost' });
  });

  it('tries the watch on a browser with no Permissions API, and lets the watch error settle it', async () => {
    sessionStorage.setItem(STORAGE_KEY, 's1');
    installPermissions(null);
    await resumeVisitTracking();
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    watchCallbacks().onError(geoError(1));
    expect(getVisitTrackingStatus('s1')).toMatchObject({ phase: 'off', reason: 'denied' });
  });

  it('waits for auth and gives up when the tab is signed out', async () => {
    sessionStorage.setItem(STORAGE_KEY, 's1');
    installPermissions('granted');
    waitForAuthReady.mockResolvedValue({ status: 'signedOut' });
    await resumeVisitTracking();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('a visit the phone departed while the tab was away stops on the first snapshot', async () => {
    sessionStorage.setItem(STORAGE_KEY, 's1');
    installPermissions('granted');
    await resumeVisitTracking();
    docCallback()({ exists: () => true, data: () => ({ status: 'COMPLETED' }) });
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'idle' });
  });
});
describe('#2338: an undone departure resumes on the tab that was tracking, and only there', () => {
  type Snap = { exists: () => boolean; data: () => unknown; metadata?: { fromCache: boolean } };
  const snap = (data: unknown, fromCache = false): Snap => ({
    exists: () => true,
    data: () => data,
    metadata: { fromCache },
  });
  const docCb = () => docCallback() as unknown as (s: Snap) => void;
  async function arriveTracked() {
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.2672, -97.7431, 10_000)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    addDoc.mockClear();
  }
  it('HAPPY: departed from another device, then undone: the watch starts again here, with no prompt', async () => {
    await arriveTracked();
    geo.getCurrentPosition.mockClear();
    docCb()(snap({ status: 'COMPLETED' }));
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(isVisitTrackingParked('s1')).toBe(true);
    expect(sessionStorage.getItem(PARKED_KEY)).toBe('s1');
    geo.watchPosition.mockClear();
    docCb()(snap({ status: 'ARRIVED' }));
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 0 });
    expect(isVisitTrackingParked('s1')).toBe(false);
    expect(sessionStorage.getItem(STORAGE_KEY)).toBe('s1');
    expect(sessionStorage.getItem(PARKED_KEY)).toBeNull();
  });
  it('the second part writes to the same route: the next fix lands in the same breadcrumbs', async () => {
    await arriveTracked();
    docCb()(snap({ status: 'DEPARTED' }));
    docCb()(snap({ status: 'ARRIVED' }));
    watchCallbacks().onFix(position(30.27, -97.75, 60_000));
    await flush();
    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(addDoc.mock.calls[0]?.[0]).toMatchObject({ path: ['kin_care_sessions', 's1', 'breadcrumbs'] });
  });
  it("this tab's own Departed: a cached Arrived from before the write is not an undo", async () => {
    await arriveTracked();
    endVisitTracking('s1', Promise.resolve(true));
    await flush();
    expect(isVisitTrackingParked('s1')).toBe(true);
    geo.watchPosition.mockClear();
    docCb()(snap({ status: 'ARRIVED' }, true));
    expect(geo.watchPosition).not.toHaveBeenCalled();
    docCb()(snap({ status: 'DEPARTED' }, true));
    docCb()(snap({ status: 'ARRIVED' }));
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
  });
  it('NEGATIVE: a tab that was not tracking starts nothing when the visit is undone', async () => {
    // Nothing tracked here: the owner at a desk taps Undo departed.
    expect(isVisitTrackingParked('s1')).toBe(false);
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });
  it('SAD: the undo window closes and the wait ends, so a later Arrived starts nothing', async () => {
    await arriveTracked();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const until = new Date(Date.now() + 5 * 60_000).toISOString();
      docCb()(snap({ status: 'COMPLETED', undoDepartedUntil: until }));
      expect(isVisitTrackingParked('s1')).toBe(true);
      vi.advanceTimersByTime(5 * 60_000);
      expect(isVisitTrackingParked('s1')).toBe(true);
      vi.advanceTimersByTime(60_000 + 1);
      expect(isVisitTrackingParked('s1')).toBe(false);
      expect(sessionStorage.getItem(PARKED_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it('with no window stamped yet, the wait is still bounded', async () => {
    await arriveTracked();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      docCb()(snap({ status: 'DEPARTED' }));
      expect(isVisitTrackingParked('s1')).toBe(true);
      vi.advanceTimersByTime(30 * 60_000 + 1);
      expect(isVisitTrackingParked('s1')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it('a cancelled or deleted visit ends the wait', async () => {
    await arriveTracked();
    docCb()(snap({ status: 'DEPARTED' }));
    docCb()(snap({ status: 'CANCELLED' }));
    expect(isVisitTrackingParked('s1')).toBe(false);
    await arriveTracked();
    docCb()(snap({ status: 'DEPARTED' }));
    docCb()({ exists: () => false, data: () => undefined });
    expect(isVisitTrackingParked('s1')).toBe(false);
  });
  it('arriving another visit ends the wait: one visit per tab', async () => {
    await arriveTracked();
    docCb()(snap({ status: 'DEPARTED' }));
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.2672, -97.7431, 10_000)));
    beginVisitTracking('s2', Promise.resolve(true));
    await flush();
    expect(isVisitTrackingParked('s1')).toBe(false);
  });
  it('a stop that is not a departure (undo arrival, a refused write) does not wait', async () => {
    await arriveTracked();
    stopVisitTracking('s1');
    expect(isVisitTrackingParked('s1')).toBe(false);
    await arriveTracked();
    docCb()(snap({ status: 'ON_MY_WAY' }));
    expect(isVisitTrackingParked('s1')).toBe(false);
  });
  it('a reload while waiting keeps waiting when location is allowed, and not when it would prompt', async () => {
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      writable: true,
      value: { query: vi.fn().mockResolvedValue({ state: 'granted' }) },
    });
    waitForAuthReady.mockResolvedValue({ status: 'signedIn' });
    sessionStorage.setItem(PARKED_KEY, 's1');
    await resumeVisitTracking();
    expect(isVisitTrackingParked('s1')).toBe(true);
    docCb()(snap({ status: 'ARRIVED' }));
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    resetVisitTrackingForTests();
    (navigator as unknown as { permissions: { query: ReturnType<typeof vi.fn> } }).permissions.query.mockResolvedValue({
      state: 'prompt',
    });
    sessionStorage.setItem(PARKED_KEY, 's1');
    await resumeVisitTracking();
    expect(isVisitTrackingParked('s1')).toBe(false);
    expect(sessionStorage.getItem(PARKED_KEY)).toBeNull();
  });
});
describe('a phone that stays still (#2475)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it('saves the last point again once a minute has passed: same place, no speed', () => {
    const last = breadcrumbFromPosition(position(30.2672, -97.7431, 10_000, { speed: 1.4 }));
    expect(STILL_PING_INTERVAL_MS).toBe(60_000);
    expect(stillPingDoc(last, 10_000 + STILL_PING_INTERVAL_MS - 1)).toBeNull();
    expect(stillPingDoc(last, 10_000 + STILL_PING_INTERVAL_MS)).toEqual({ ...last, timestamp: 70_000, speed: 0 });
    expect(stillPingDoc(null, 999_999)).toBeNull();
  });
  it('the running watch saves its last point again with no new fix, counts no fix, and stops with the watch', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(10_000);
    geo.getCurrentPosition.mockImplementation((ok) => ok(position(30.2672, -97.7431, 10_000)));
    beginVisitTracking('s1', Promise.resolve(true));
    await flush();
    addDoc.mockClear();
    vi.advanceTimersByTime(STILL_PING_INTERVAL_MS - STILL_PING_CHECK_MS);
    await flush();
    expect(addDoc).not.toHaveBeenCalled();
    vi.advanceTimersByTime(STILL_PING_CHECK_MS);
    await flush();
    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(addDoc.mock.calls[0]?.[1]).toMatchObject({ latitude: 30.2672, longitude: -97.7431, timestamp: 70_000, speed: 0 });
    expect(getVisitTrackingStatus('s1')).toEqual({ phase: 'on', fixes: 1 });
    // A fix that has moved resets the clock: no still ping a minute after the last one.
    const { onFix } = watchCallbacks();
    onFix(position(30.26738, -97.7431, Date.now()));
    await flush();
    addDoc.mockClear();
    vi.advanceTimersByTime(STILL_PING_INTERVAL_MS - STILL_PING_CHECK_MS);
    await flush();
    expect(addDoc).not.toHaveBeenCalled();
    stopVisitTracking('s1');
    vi.advanceTimersByTime(5 * STILL_PING_INTERVAL_MS);
    await flush();
    expect(addDoc).not.toHaveBeenCalled();
  });
});
