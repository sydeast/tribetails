import { beforeEach, describe, expect, it, vi } from 'vitest';
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('./fns', () => ({ call }));
import { WARM_AGAIN_AFTER_MS, forgetWarmed, warmCallable } from './warmCallable';

describe('warmCallable (#2907)', () => {
  beforeEach(() => {
    forgetWarmed();
    call.mockReset();
    call.mockResolvedValue({ ok: true, warm: true });
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-10T12:00:00.000Z') });
    return () => vi.useRealTimers();
  });

  it('sends exactly the warm payload, which the server answers without running the handler', async () => {
    await warmCallable('manageBookingSeries');
    expect(call).toHaveBeenCalledWith('manageBookingSeries', { __warm: true });
  });

  it('asks again only once the instance may have gone idle', async () => {
    await warmCallable('manageBookingSeries');
    await warmCallable('manageBookingSeries');
    expect(call).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + WARM_AGAIN_AFTER_MS);
    await warmCallable('manageBookingSeries');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('never throws, and a failed one may be tried again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    call.mockRejectedValueOnce(new Error('offline'));
    await expect(warmCallable('manageBookingSeries')).resolves.toBeUndefined();
    await warmCallable('manageBookingSeries');
    expect(call).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
