import { describe, it, expect, vi, beforeEach } from 'vitest';

const revokeMock = vi.fn().mockResolvedValue(undefined);
const auditMock = vi.fn().mockResolvedValue('a');
const getUserMock = vi.fn().mockResolvedValue({ disabled: false });

vi.mock('../src/lib/firestoreAdmin', () => ({
  auth: () => ({ revokeRefreshTokens: revokeMock, getUser: getUserMock }),
}));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: auditMock }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ captureFunctionError: vi.fn(), initSentry: () => {} }));

beforeEach(() => {
  revokeMock.mockClear();
  auditMock.mockClear();
  getUserMock.mockClear();
});

describe('signOutAllDevicesHandler', () => {
  it('rejects unauthenticated', async () => {
    const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
    await expect(
      signOutAllDevicesHandler({ auth: undefined, data: {} } as any),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('revokes refresh tokens for caller', async () => {
    const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
    const r = await signOutAllDevicesHandler({ auth: { uid: 'u1' }, data: {} } as any);
    expect(r.ok).toBe(true);
    expect(revokeMock).toHaveBeenCalledWith('u1');
    expect(auditMock).toHaveBeenCalled();
  });

  it('#2120: the owner is stored as staff, with admin: true', async () => {
    const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
    await signOutAllDevicesHandler({ auth: { uid: 'op1', token: { admin: true } }, data: {} } as any);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ actorRole: 'AUNTIE', payload: { admin: true, staffRole: null } }),
    );
  });

  it('#2120: an Auntie is stored as staff, with staffRole auntie', async () => {
    const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
    await signOutAllDevicesHandler({ auth: { uid: 'au1', token: { staffRole: 'auntie' } }, data: {} } as any);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ actorRole: 'AUNTIE', payload: { admin: false, staffRole: 'auntie' } }),
    );
  });

  it('#2120: a Kinfolk keeps a household role and no staff keys', async () => {
    const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
    await signOutAllDevicesHandler({ auth: { uid: 'kin1', token: {} }, data: {} } as any);
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ actorRole: 'PRIMARY', payload: {} }));
  });

  it.each([
    ['web', 'MyTribe website'],
    ['android', 'MyTribe Android app'],
    ['desktop', 'MyTribe desktop app'],
  ])('#2909: the log says the sign-out came from %s', async (source, words) => {
    const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
    await signOutAllDevicesHandler({ auth: { uid: 'op1', token: { admin: true } }, data: { source } } as any);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        description: `Signed out on every device, from the ${words}.`,
        payload: { admin: true, staffRole: null, signedOutFrom: words },
      }),
    );
  });

  it.each([[undefined], [null], [{}], [{ source: 'toaster' }], [{ source: 'constructor' }], [{ source: 7 }]])(
    '#2909: an unknown or missing source (%j) still signs out, and the log says it is not known',
    async (data) => {
      const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
      const r = await signOutAllDevicesHandler({ auth: { uid: 'kin1', token: {} }, data } as any);
      expect(r.ok).toBe(true);
      expect(revokeMock).toHaveBeenCalledWith('kin1');
      expect(auditMock).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'Signed out on every device. Which app it was done from was not recorded.',
          payload: {},
        }),
      );
    },
  );

  // #557: the instance that performs the revoke has this uid cached as "not
  // revoked" from its own inbound check. Without the eviction it would keep
  // serving that answer for the rest of the TTL — the one instance that
  // provably knows better.
  it('drops its own cached session facts for the caller after revoking', async () => {
    const { signOutAllDevicesHandler } = await import('../src/auth/signOutAllDevices');
    const { assertSessionNotRevoked, resetSessionRevocationCacheForTest } = await import(
      '../src/lib/sessionRevocation'
    );
    resetSessionRevocationCacheForTest();
    const req = { auth: { uid: 'u1', token: { auth_time: 1_800_000_000 } }, data: {} } as any;

    await assertSessionNotRevoked(req, 'signOutAllDevices');
    expect(getUserMock).toHaveBeenCalledTimes(1);
    // Cached: a second check inside the TTL does not look up again.
    await assertSessionNotRevoked(req, 'signOutAllDevices');
    expect(getUserMock).toHaveBeenCalledTimes(1);

    await signOutAllDevicesHandler(req);

    await assertSessionNotRevoked(req, 'getMyHome');
    expect(getUserMock).toHaveBeenCalledTimes(2);
  });
});
