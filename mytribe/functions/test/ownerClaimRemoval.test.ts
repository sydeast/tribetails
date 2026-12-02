import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

/**
 * #2248: removing an owner's admin claim (`setAdminClaim` with admin off, which
 * deletes `admins/{uid}`) also takes the account off the business admin list
 * and unregisters its admin-app devices, in one logged step, the way #2228
 * does for an Auntie. `onAdminRecordDelete` runs on that delete.
 */

interface FakeUser {
  uid: string;
  customClaims: Record<string, unknown>;
}

const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  users: new Map<string, FakeUser>(),
  getUserError: null as null | (Error & { code?: string }),
}));

function notFound(): Error & { code: string } {
  return Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
}

const fakeAuth = {
  getUser: vi.fn(async (uid: string) => {
    if (mocks.getUserError) throw mocks.getUserError;
    const u = mocks.users.get(uid);
    if (!u) throw notFound();
    return u;
  }),
  getUsers: vi.fn(async (ids: Array<{ uid: string }>) => ({
    users: ids.map(({ uid }) => mocks.users.get(uid)).filter((u): u is FakeUser => !!u),
    notFound: ids.filter(({ uid }) => !mocks.users.has(uid)),
  })),
};

vi.mock('../src/lib/firestoreAdmin', () => ({
  db: mocks.dbFn,
  auth: () => fakeAuth,
  getAdmin: () => ({ auth: () => fakeAuth }),
}));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('firebase-admin/firestore');
  return {
    ...actual,
    FieldValue: { serverTimestamp: () => '__SERVER_TS__', delete: () => '__DELETE__' },
  };
});

import { logEvent } from '../src/lib/logger';
import { resolveBusinessAdminUids } from '../src/lib/businessAdmins';
import { onAdminRecordDelete } from '../src/triggers/onAdminRecordDelete';

const ADMINS = 'businessSettings/admins';
const ORIGINAL_ENV = process.env.AUNTIE_OPERATOR_UIDS;

type Docs = Record<string, Record<string, unknown> | null>;

function dbWith(docs: Docs) {
  const mock = buildDbMock({ docs, writeThrough: true });
  mocks.dbFn.mockReturnValue(mock.db);
  return { ...mock, docs };
}

/** Owners op1 and op2 on the list; op2's claim has just been taken away. */
function ownersWorld(extra: Docs = {}) {
  mocks.users.set('op1', { uid: 'op1', customClaims: { admin: true } });
  mocks.users.set('op2', { uid: 'op2', customClaims: { admin: false } });
  return dbWith({
    [ADMINS]: { uids: ['op1', 'op2'], defaultAssigneeUid: 'op2' },
    'fcm_tokens/tok-op2-phone': { uid: 'op2', platform: 'android' },
    'fcm_tokens/tok-op2-portal': { uid: 'op2', platform: 'web' },
    'fcm_tokens/tok-op1': { uid: 'op1', platform: 'android' },
    ...extra,
  });
}

function auditLines(docs: Docs) {
  return Object.entries(docs).filter(
    ([path, data]) => path.startsWith('activity_log/') && data?.['actionType'] === 'PERM_OWNER_CLAIM_REMOVED',
  );
}

function tokensOf(docs: Docs, uid: string): string[] {
  return Object.entries(docs)
    .filter(([path, data]) => path.startsWith('fcm_tokens/') && data?.['uid'] === uid)
    .map(([path]) => path.slice('fcm_tokens/'.length))
    .sort();
}

function loggedEvents(event: string) {
  return vi
    .mocked(logEvent)
    .mock.calls.map((c) => c[0])
    .filter((f) => f.event === event);
}

async function deleteAdminRecord(uid: string) {
  await onAdminRecordDelete.run({ id: `evt-${uid}`, params: { uid }, data: { data: () => ({ uid }), exists: true } } as never);
}

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.users.clear();
  mocks.getUserError = null;
  vi.mocked(logEvent).mockClear();
  delete process.env.AUNTIE_OPERATOR_UIDS;
});

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.AUNTIE_OPERATOR_UIDS;
  else process.env.AUNTIE_OPERATOR_UIDS = ORIGINAL_ENV;
});

describe('onAdminRecordDelete (#2248)', () => {
  it('takes the removed owner off the list, clears its admin-app devices and writes one log line; other owners untouched', async () => {
    const world = ownersWorld();

    await deleteAdminRecord('op2');

    expect(world.docs[ADMINS]?.['uids']).toEqual(['op1']);
    expect(world.docs[ADMINS]?.['defaultAssigneeUid']).not.toBe('op2');
    expect(tokensOf(world.docs, 'op2')).toEqual(['tok-op2-portal']);
    expect(tokensOf(world.docs, 'op1')).toEqual(['tok-op1']);
    const lines = auditLines(world.docs);
    expect(lines).toHaveLength(1);
    expect(lines[0]![1]).toMatchObject({
      targetId: 'op2',
      actorRole: 'SYSTEM',
      severity: 'warn',
      payload: { source: 'onAdminRecordDelete', removedFromList: true, devicesCleared: 1, defaultAssigneeCleared: true },
    });
    expect(String(lines[0]![1]!['description'])).not.toMatch(/op2|uid|fcm|businessSettings/);
  });

  it('afterwards the removed owner gets no business notice', async () => {
    ownersWorld();
    await deleteAdminRecord('op2');
    expect(await resolveBusinessAdminUids('test')).toEqual(['op1']);
  });

  it('a re-run (a redelivered event) writes nothing and no second line', async () => {
    const world = ownersWorld();
    await deleteAdminRecord('op2');
    const writes = world.writes.length;
    await deleteAdminRecord('op2');
    expect(world.writes.length).toBe(writes);
    expect(auditLines(world.docs)).toHaveLength(1);
  });

  it('the last owner on the list is not removed silently: logged at error, and notices fall back to the allowlist', async () => {
    const world = ownersWorld({ [ADMINS]: { uids: ['op2'] } });
    process.env.AUNTIE_OPERATOR_UIDS = 'op1';

    await deleteAdminRecord('op2');

    expect(world.docs[ADMINS]?.['uids']).toEqual([]);
    const done = loggedEvents('staffAccess.end.done');
    expect(done).toHaveLength(1);
    expect(done[0]?.severity).toBe('error');
    expect(auditLines(world.docs)).toHaveLength(1);
    expect(await resolveBusinessAdminUids('test')).toEqual(['op1']);
  });

  it('an account that still holds the owner claim keeps its place (a record deleted by hand)', async () => {
    const world = ownersWorld();
    mocks.users.set('op2', { uid: 'op2', customClaims: { admin: true } });
    await deleteAdminRecord('op2');
    expect(world.writes).toHaveLength(0);
    expect(world.docs[ADMINS]?.['uids']).toEqual(['op1', 'op2']);
  });

  it('an owner on the allowlist keeps its place', async () => {
    const world = ownersWorld();
    process.env.AUNTIE_OPERATOR_UIDS = 'op2';
    await deleteAdminRecord('op2');
    expect(world.writes).toHaveLength(0);
  });

  it('a failed account lookup changes nothing', async () => {
    const world = ownersWorld();
    mocks.getUserError = Object.assign(new Error('auth down'), { code: 'auth/internal-error' });
    await deleteAdminRecord('op2');
    expect(world.writes).toHaveLength(0);
    expect(loggedEvents('claim.read.failed')).toHaveLength(1);
  });

  it('a uid with no sign-in account left comes off the list', async () => {
    const world = ownersWorld();
    mocks.users.delete('op2');
    await deleteAdminRecord('op2');
    expect(world.docs[ADMINS]?.['uids']).toEqual(['op1']);
  });
});
