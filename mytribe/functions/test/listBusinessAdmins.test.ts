import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), getUsers: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({
  db: mocks.dbFn,
  auth: vi.fn(),
  getAdmin: () => ({ auth: () => ({ getUsers: mocks.getUsers }) }),
}));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));

import { listBusinessAdminsHandler } from '../src/admin/provisionBusinessAdmins';

const ORIGINAL_ENV = process.env.AUNTIE_OPERATOR_UIDS;
const DOC = 'businessSettings/admins';

const req = { auth: { uid: 'op1' } } as unknown as CallableRequest<unknown>;

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.getUsers.mockReset().mockResolvedValue({ users: [], notFound: [] });
  delete process.env.AUNTIE_OPERATOR_UIDS;
});

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.AUNTIE_OPERATOR_UIDS;
  else process.env.AUNTIE_OPERATOR_UIDS = ORIGINAL_ENV;
});

/**
 * The read behind the notification gate's business-admin roster (issue #450).
 *
 * The gate could say "every business admin, 4 people today" and name a
 * Firestore path. For every other audience it answers with a person; for this
 * one the operator had to go and read the document themselves, which is the
 * "look it up yourself" #396 was filed against.
 */
describe('listBusinessAdmins', () => {
  it('resolves the stored roster to names, and marks the default assignee', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1', 'op2'], defaultAssigneeUid: 'op2' },
        'staff/op1': { displayName: 'Auntie Nora', email: 'nora@tribetails.com' },
        'staff/op2': { displayName: 'Auntie Ray', email: 'ray@tribetails.com' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);

    expect(res.source).toBe('roster');
    expect(res.reason).toBeNull();
    expect(res.rosterPath).toBe('businessSettings/admins.uids');
    expect(res.members).toEqual([
      {
        uid: 'op1',
        displayName: 'Auntie Nora',
        email: 'nora@tribetails.com',
        hasStaffRecord: true,
        defaultAssignee: false,
        reach: { text: 'no_number', pushDevices: 0 },
      },
      {
        uid: 'op2',
        displayName: 'Auntie Ray',
        email: 'ray@tribetails.com',
        hasStaffRecord: true,
        defaultAssignee: true,
        reach: { text: 'no_number', pushDevices: 0 },
      },
    ]);
  });

  /**
   * An allowlist-seeded operator can legitimately have no `staff/{uid}` doc.
   * They still receive every business notification, so dropping them off this
   * list would under-report the audience, which is the failure this whole read
   * exists to prevent.
   */
  it('keeps a member with no staff record, showing the uid and no name', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1', 'ghost'] },
        'staff/op1': { displayName: 'Auntie Nora', email: 'nora@tribetails.com' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);

    expect(res.members).toHaveLength(2);
    expect(res.members[1]).toEqual({
      uid: 'ghost',
      displayName: null,
      email: null,
      hasStaffRecord: false,
      // No stored default, so the first uid on the roster is the implicit one.
      defaultAssignee: false,
      reach: { text: 'no_number', pushDevices: 0 },
    });
    expect(res.members[0]?.defaultAssignee).toBe(true);
  });

  /**
   * #2223: an Auntie or household account left on the list receives no
   * business notice, so the gate must not name her as somebody who does.
   */
  it('leaves out an Auntie or household account on the list, without writing', async () => {
    mocks.getUsers.mockResolvedValue({
      users: [
        { uid: 'op1', customClaims: { admin: true } },
        { uid: 'a1', customClaims: { staffRole: 'auntie' } },
        { uid: 'h1', customClaims: { role: 'kinfolk', kinfolkId: 'k1' } },
      ],
      notFound: [],
    });
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['a1', 'op1', 'h1'] },
        'staff/op1': { displayName: 'Nora', email: 'nora@tribetails.com' },
        'staff/a1': { displayName: 'Dee', staffRole: 'auntie' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);

    expect(res.source).toBe('roster');
    expect(res.members.map((m) => m.uid)).toEqual(['op1']);
    expect(ctx.writes.filter((w) => w.path === DOC)).toEqual([]);
  });

  it('says so in plain words when nobody on the list is an owner account', async () => {
    mocks.getUsers.mockResolvedValue({ users: [{ uid: 'a1', customClaims: { staffRole: 'auntie' } }], notFound: [] });
    const ctx = buildDbMock({ docs: { [DOC]: { uids: ['a1'] } } });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);

    expect(res.source).toBe('none');
    expect(res.members).toEqual([]);
    expect(res.reason).toMatch(/Nobody on the business admin roster is an owner account/);
    expect(res.reason).not.toMatch(/businessSettings|uids|provision/);
  });

  it('reads a blank display name as no name rather than as an empty label', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1'] },
        'staff/op1': { displayName: '   ', email: '' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);
    expect(res.members[0]).toMatchObject({ uid: 'op1', displayName: null, email: null, hasStaffRecord: true });
  });

  /**
   * The empty-roster arm, and the reason this handler does not call
   * `resolveBusinessAdminUids`: that resolver SELF-HEALS by writing the roster
   * back from the allowlist. Opening a settings screen must not edit who
   * receives business mail, which is the same call `notificationOverrides.ts`
   * makes for the same document.
   */
  it('falls back to the operator allowlist without writing anything', async () => {
    process.env.AUNTIE_OPERATOR_UIDS = 'op9,op8';
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: [] },
        'staff/op9': { displayName: 'Auntie Sam', email: 'sam@tribetails.com' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);

    expect(res.source).toBe('operatorAllowlist');
    expect(res.members.map((m) => m.uid)).toEqual(['op9', 'op8']);
    expect(res.members[0]?.displayName).toBe('Auntie Sam');
    expect(res.members[1]).toMatchObject({ uid: 'op8', hasStaffRecord: false });
    // THE POINT: reading the gate left the roster exactly as it found it.
    expect(ctx.writes.filter((w) => w.path === DOC)).toEqual([]);
  });

  it('reports the outage when nothing is configured at all', async () => {
    const ctx = buildDbMock({ docs: { [DOC]: { uids: [] } } });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);

    expect(res.members).toEqual([]);
    expect(res.source).toBe('none');
    expect(res.reason).toMatch(/nobody is on the business admin roster/i);
    // #1592: the gate shows this sentence as written, so no path, no function.
    expect(res.reason).not.toMatch(/businessSettings|provisionBusinessAdmins|\//);
    expect(ctx.writes.filter((w) => w.path === DOC)).toEqual([]);
  });

  /**
   * #1564: the only business admin on the 2026-11-05 walk had a staff record
   * with no name and no email, so the roster showed a uid. The sign-in display
   * name now fills the NAME. Only the name: business email goes to
   * `businessEmail` (operator ruling, 2026-11-05 docket), so the record's email
   * stays what the record says.
   */
  it('#1564: fills a missing name from the sign-in display name, never the email', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['nppJNdMNYJfUigibGKUQj3n4obt2'] },
        'staff/nppJNdMNYJfUigibGKUQj3n4obt2': { staffRole: 'admin' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.getUsers.mockResolvedValue({
      users: [{ uid: 'nppJNdMNYJfUigibGKUQj3n4obt2', displayName: 'E2E Admin', email: 'e2e-admin@tribetails.com' }],
      notFound: [],
    });

    const res = await listBusinessAdminsHandler(req);

    expect(mocks.getUsers).toHaveBeenCalledWith([{ uid: 'nppJNdMNYJfUigibGKUQj3n4obt2' }]);
    expect(res.members[0]).toMatchObject({
      displayName: 'E2E Admin',
      email: null,
      hasStaffRecord: true,
    });
  });

  // #1882: an email is never a name. #1564 fell back to the sign-in address,
  // and the walk then read it under "By name:".
  it('#1882: with no name anywhere, the name is null, never the sign-in email', async () => {
    const ctx = buildDbMock({
      docs: { [DOC]: { uids: ['op1'] }, 'staff/op1': {} },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.getUsers.mockResolvedValue({
      users: [{ uid: 'op1', displayName: '', email: 'e2e-admin@tribetails.com' }],
      notFound: [],
    });
    const res = await listBusinessAdminsHandler(req);
    expect(res.members[0]).toMatchObject({ displayName: null, email: null });
  });
  // #1882 root cause: the owner's Account page saves his name to users/{uid},
  // which the roster never read.
  it('#1882: takes the name the owner saved on his Account page', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1'] },
        'staff/op1': {},
        'users/op1': { displayName: 'Jamie', firstName: 'Jamie', lastName: 'Tester' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.getUsers.mockResolvedValue({
      users: [{ uid: 'op1', displayName: '', email: 'e2e-admin@tribetails.com' }],
      notFound: [],
    });
    const res = await listBusinessAdminsHandler(req);
    expect(res.members[0]).toMatchObject({ displayName: 'Jamie', email: null });
  });
  it('#1882: an address stored as a display name is not a name', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1'] },
        'staff/op1': { displayName: 'e2e-admin@tribetails.com' },
        'users/op1': { displayName: '', firstName: 'Jamie', lastName: '' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await listBusinessAdminsHandler(req);
    expect(res.members[0]).toMatchObject({ displayName: 'Jamie' });
  });

  it('#1882: a failed Account page read falls through to the sign-in name', async () => {
    const ctx = buildDbMock({ docs: { [DOC]: { uids: ['op1'] }, 'staff/op1': {} } });
    const realGetAll = ctx.db.getAll.bind(ctx.db);
    ctx.db.getAll = (...refs: Array<{ path: string }>) =>
      refs[0]?.path.startsWith('users/') ? Promise.reject(new Error('read failed')) : realGetAll(...refs);
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.getUsers.mockResolvedValue({
      users: [{ uid: 'op1', displayName: 'Jamie Signin', email: 'e2e-admin@tribetails.com' }],
      notFound: [],
    });
    const res = await listBusinessAdminsHandler(req);
    expect(res.members[0]).toMatchObject({ displayName: 'Jamie Signin', email: null });
  });
  it('#1564: carries businessEmail, where every business email goes', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1'] },
        'staff/op1': { displayName: 'Auntie Nora' },
        'business_settings/business_settings': { businessEmail: ' pawsome@hanasamku.com ' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await listBusinessAdminsHandler(req);
    expect(res.businessEmail).toBe('pawsome@hanasamku.com');
  });

  it('#1564: businessEmail is blank when settings has none', async () => {
    const ctx = buildDbMock({ docs: { [DOC]: { uids: ['op1'] }, 'staff/op1': { displayName: 'Auntie Nora' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await listBusinessAdminsHandler(req);
    expect(res.businessEmail).toBe('');
  });

  it('#1564: a record name wins over the sign-in account', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1'] },
        'staff/op1': { displayName: 'Auntie Nora' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.getUsers.mockResolvedValue({
      users: [{ uid: 'op1', displayName: 'Sign-in Name', email: 'catch@hanasamku.com' }],
      notFound: [],
    });

    const res = await listBusinessAdminsHandler(req);
    expect(res.members[0]).toMatchObject({ displayName: 'Auntie Nora', email: null });
  });

  it('#1564: the name lookup does not read Auth when every record is complete', async () => {
    const ctx = buildDbMock({
      docs: {
        [DOC]: { uids: ['op1'] },
        'staff/op1': { displayName: 'Auntie Nora', email: 'nora@tribetails.com' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await listBusinessAdminsHandler(req);
    // One Auth read, and it is #2223's owner-only check on the list, which
    // has to read claims. The name lookup adds none.
    expect(mocks.getUsers).toHaveBeenCalledTimes(1);
  });

  it('#1564: an Auth failure leaves the gap showing rather than failing the roster', async () => {
    const ctx = buildDbMock({
      docs: { [DOC]: { uids: ['op1'] }, 'staff/op1': {} },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    mocks.getUsers.mockRejectedValue(new Error('auth unavailable'));

    const res = await listBusinessAdminsHandler(req);
    expect(res.members[0]).toMatchObject({ uid: 'op1', displayName: null, email: null });
  });

  it('reports the outage when the roster document does not exist', async () => {
    const ctx = buildDbMock({ docs: {} });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await listBusinessAdminsHandler(req);
    expect(res.source).toBe('none');
    expect(res.members).toEqual([]);
  });
});
