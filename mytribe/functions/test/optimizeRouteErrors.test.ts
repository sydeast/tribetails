import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';

vi.mock('../src/lib/firestoreAdmin', () => ({ db: {} }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));

import { optimizeTrip, ROUTE_SERVICE_FAILED } from '../src/admin/optimizeRoute';

/**
 * #2004: the Route optimizer card printed "mapbox_optimize_NotImplemented".
 * The admin reads a sentence; the service's code rides in `details.reason`.
 */
describe('#2004 optimizeTrip failures read as words', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const coords = [
    { lon: -97.7, lat: 30.2 },
    { lon: -97.8, lat: 30.3 },
  ];

  async function failureOf(response: unknown): Promise<HttpsError> {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    try {
      await optimizeTrip(coords, 'token');
    } catch (err) {
      return err as HttpsError;
    }
    throw new Error('optimizeTrip did not fail');
  }

  it('a refused request', async () => {
    const err = await failureOf({ ok: false, status: 401, json: () => Promise.resolve({}) });
    expect(err).toBeInstanceOf(HttpsError);
    expect(err.code).toBe('unavailable');
    expect(err.message).toBe(ROUTE_SERVICE_FAILED);
    expect(err.details).toEqual({ reason: 'mapbox_optimize_401' });
  });

  it('a reply with no trip, such as NotImplemented', async () => {
    const err = await failureOf({ ok: true, status: 200, json: () => Promise.resolve({ code: 'NotImplemented' }) });
    expect(err.message).toBe(ROUTE_SERVICE_FAILED);
    expect(err.message).not.toMatch(/mapbox|NotImplemented/);
    expect(err.details).toEqual({ reason: 'mapbox_optimize_NotImplemented' });
  });
});
