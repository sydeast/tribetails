// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { orderBy } from 'firebase/firestore';

const { onSnapshot } = vi.hoisted(() => ({ onSnapshot: vi.fn() }));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => 'coll'),
  doc: vi.fn(),
  documentId: vi.fn(() => '__name__'),
  query: vi.fn((...a: unknown[]) => a),
  orderBy: vi.fn(() => 'orderBy'),
  limit: vi.fn(() => 'limit'),
  where: vi.fn(() => 'where'),
  onSnapshot,
}));

import { SERVER_ANSWER_WAIT_MS, useCollection, type CollectionSpec } from './firestore';
import { setTestScope } from './testScope';
import { setCaretakerScope } from './caretakerScope';
import { visitKinTalesQuery } from '../api/kinTales';

type Snap = { docs: { id: string; data: () => unknown }[]; metadata: { fromCache: boolean } };
type NextFn = (snap: Snap) => void;

function snap(fromCache: boolean, ids: string[]): Snap {
  return { docs: ids.map((id) => ({ id, data: () => ({}) })), metadata: { fromCache } };
}

function capture() {
  const cb: { next?: NextFn; options?: unknown } = {};
  onSnapshot.mockImplementation((...args: unknown[]) => {
    // (query, options, next, error) for a serverAnswer read.
    cb.options = args[1];
    cb.next = args[2] as NextFn;
    return () => {};
  });
  return cb;
}

const SPEC: CollectionSpec = { path: 'kin_care_reports', order: ['createdAt', 'desc'], max: 50, serverAnswer: true, unordered: true };

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
}

beforeEach(() => {
  onSnapshot.mockReset().mockReturnValue(() => {});
  vi.mocked(orderBy).mockClear();
  setTestScope(null);
  setCaretakerScope(false);
  setOnline(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useCollection serverAnswer (#2267)', () => {
  it('online: holds a cache answer and takes the server one', () => {
    const cb = capture();
    const { result } = renderHook(() => useCollection<{ _id: string }>(SPEC));
    expect(cb.options).toEqual({ includeMetadataChanges: true });
    act(() => cb.next!(snap(true, [])));
    expect(result.current.status).toBe('loading');
    act(() => cb.next!(snap(false, ['draft-from-phone'])));
    expect(result.current).toEqual({ status: 'ready', data: [{ _id: 'draft-from-phone' }] });
  });

  it('offline: takes the cache answer at once', () => {
    setOnline(false);
    const cb = capture();
    const { result } = renderHook(() => useCollection<{ _id: string }>(SPEC));
    act(() => cb.next!(snap(true, ['cached'])));
    expect(result.current).toEqual({ status: 'ready', data: [{ _id: 'cached' }] });
  });

  it('a server that never answers does not leave it loading: the cache answer is used after the wait', () => {
    vi.useFakeTimers();
    const cb = capture();
    const { result } = renderHook(() => useCollection<{ _id: string }>(SPEC));
    act(() => cb.next!(snap(true, ['cached'])));
    expect(result.current.status).toBe('loading');
    act(() => vi.advanceTimersByTime(SERVER_ANSWER_WAIT_MS));
    expect(result.current).toEqual({ status: 'ready', data: [{ _id: 'cached' }] });
  });

  it('an unordered spec adds no orderBy, so an equality read needs no composite index', () => {
    capture();
    renderHook(() => useCollection(SPEC));
    expect(orderBy).not.toHaveBeenCalled();
  });

  it('no spec is no read, answered as an empty list', () => {
    const { result } = renderHook(() => useCollection(null));
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(result.current).toEqual({ status: 'ready', data: [] });
  });

  it('the visit query is equality only, server answered', () => {
    expect(visitKinTalesQuery('v1')).toMatchObject({
      path: 'kin_care_reports',
      filters: [['sessionId', '==', 'v1']],
      unordered: true,
      serverAnswer: true,
    });
  });
});
