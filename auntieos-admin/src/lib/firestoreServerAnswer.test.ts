// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { orderBy } from 'firebase/firestore';

const { onSnapshot } = vi.hoisted(() => ({ onSnapshot: vi.fn() }));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('./fns', () => ({ call: vi.fn() }));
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
import { notificationsQueryFor } from '../api/notifications';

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

  it('#1876: the Notifications feed opens on the server answer, not a stale cache copy', () => {
    const cb = capture();
    const { result } = renderHook(() => useCollection<{ _id: string }>(notificationsQueryFor('admin-1')));
    expect(cb.options).toEqual({ includeMetadataChanges: true });
    // The browser cache from an earlier visit: missing the two notices written since.
    act(() => cb.next!(snap(true, ['old-1', 'old-2'])));
    expect(result.current.status).toBe('loading');
    act(() => cb.next!(snap(false, ['new-request', 'new-message', 'old-1', 'old-2'])));
    expect(result.current).toEqual({
      status: 'ready',
      data: [{ _id: 'new-request' }, { _id: 'new-message' }, { _id: 'old-1' }, { _id: 'old-2' }],
    });
    // Later live changes still arrive after the first server answer.
    act(() => cb.next!(snap(false, ['newest', 'new-request', 'new-message', 'old-1', 'old-2'])));
    expect(result.current.status === 'ready' && result.current.data[0]).toEqual({ _id: 'newest' });
  });
  it('#1876: the Notifications feed keeps its own-uid filter and order', () => {
    expect(notificationsQueryFor('admin-1')).toMatchObject({
      path: 'notifications',
      order: ['createdAt', 'desc'],
      filters: [['recipientUid', '==', 'admin-1']],
      serverAnswer: true,
    });
    expect(notificationsQueryFor('admin-1').unordered).toBeUndefined();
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
