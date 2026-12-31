// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useFileProbe } from './useFileProbe';
afterEach(() => vi.unstubAllGlobals());
describe('useFileProbe (#2905)', () => {
  it('makes no request until a picture has failed', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useFileProbe('https://cdn/a.jpg', false));
    expect(result.current).toBe('unknown');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    [404, 'missing'],
    [410, 'missing'],
    [200, 'exists'],
    [500, 'unknown'],
  ])('reads a %i answer as %s', async (status, expected) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status, ok: status >= 200 && status < 300 }));
    const { result } = renderHook(() => useFileProbe('https://cdn/a.jpg', true));
    expect(result.current).toBe('checking');
    await waitFor(() => expect(result.current).toBe(expected));
  });
  it('reads no answer at all as unknown, never as gone', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    const { result } = renderHook(() => useFileProbe('https://cdn/a.jpg', true));
    await waitFor(() => expect(result.current).toBe('unknown'));
  });
});
