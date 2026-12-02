import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), logEvent: vi.fn(), writeAuditEntry: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: mocks.logEvent }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.writeAuditEntry }));
vi.mock('../src/lib/sessionRevocation', () => import('./_helpers/mockSessionRevocation'));
// The stamp is a REAL Timestamp at the (faked) current time, not a sentinel
// string. The duplicate lookup is a `createdAt >=` range query, and a string
// would sort above every Timestamp and match for the wrong reason.
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase-admin/firestore')>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => actual.Timestamp.fromMillis(Date.now()) } };
});

import {
  createKinfolk,
  createKinfolkHandler,
  Args,
  Result,
  SERVER_OWNED_KEYS,
  PRIMARY_CONTACT_REQUIRED_MESSAGE,
  hasPrimaryContact,
  householdName,
  EMERGENCY_CONTACT_PHONE_NOT_REAL_MESSAGE,
  emergencyContactPhoneProblem,
} from '../src/admin/createKinfolk';

const NOW = Date.UTC(2026, 8, 14, 15, 0, 0);
const MIN = 60_000;

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.logEvent.mockReset();
  mocks.writeAuditEntry.mockReset().mockResolvedValue('audit-1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

function call(data: unknown, uid = 'op-1') {
  return { data, auth: { uid, token: { admin: true } } } as never;
}

function household(over: Record<string, unknown> = {}) {
  return {
    firstName: 'Jamie',
    lastName: 'Halbrook',
    phoneNumber: '(805) 555-0134',
    email: 'jamie@example.com',
    status: 'active',
    serviceAddress: '1 Bark Ave',
    ...over,
  };
}

function stored(id: string, over: Record<string, unknown>) {
  return { id, data: { ...household(), createdByUid: 'op-1', createdAt: Timestamp.fromMillis(NOW - 2 * MIN), ...over } };
}

describe('createKinfolk', () => {
  it('creates the household with the operator and the time stamped on it', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);

    const res = await createKinfolkHandler(call({ kinfolk: household() }));

    expect(res).toEqual({ kinfolkId: 'auto-1', duplicateOf: null });
    expect(mock.writes).toHaveLength(1);
    const w = mock.writes[0];
    expect(w.path).toBe('kinfolk/auto-1');
    expect(w.data).toMatchObject(household());
    expect(w.data.createdByUid).toBe('op-1');
    expect(w.data.createdAtSource).toBe('live');
    expect((w.data.createdAt as Timestamp).toMillis()).toBe(NOW);
  });

  it('never writes an Emergency Contact key, a document id, or a server-owned stamp the client sent', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);

    await createKinfolkHandler(
      call({
        kinfolk: household({
          id: 'x',
          _id: 'x',
          emergencyContacts: [{ name: 'Rae', phone: '8055550199' }],
          emergencyContactName: 'Rae',
          emergencyContactPhone: '8055550199',
          emergencyContactRelation: 'Sister',
          createdAt: '2020-01-01',
          createdAtSource: 'original',
          createdByUid: 'someone-else',
          myTribeLinkedAt: '2020-01-01',
          isTestData: true,
          gateCode: '1234',
          formValues: { petName: 'Biscuit' },
        }),
      }),
    );

    const data = mock.writes[0].data;
    for (const key of ['id', '_id', 'emergencyContacts', 'emergencyContactName', 'emergencyContactPhone', 'emergencyContactRelation', 'myTribeLinkedAt', 'isTestData']) {
      expect(data, key).not.toHaveProperty(key);
    }
    expect(data.createdByUid).toBe('op-1');
    expect(data.createdAtSource).toBe('live');
    expect(data.gateCode).toBe('1234');
    expect(data.formValues).toEqual({ petName: 'Biscuit' });
  });

  // #907 review item 6: every field a client sends reaches the document, apart from
  // the server-owned keys, and the only additions are the three stamps.
  it('writes exactly the fields sent, minus the server-owned keys, plus the three stamps', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const input = household({
      joinDate: '',
      profilePictureUrl: '',
      secondaryPhone: '805-555-0177',
      preferredContactMethod: 'Text',
      updatedAt: '2026-09-14',
      formValues: { petName: 'Biscuit' },
      emergencyContactName: 'Rae',
      id: 'x',
      createdByUid: 'someone-else',
    });

    await createKinfolkHandler(call({ kinfolk: input }));

    const expected = [
      ...Object.keys(input).filter((k) => !SERVER_OWNED_KEYS.includes(k)),
      'createdAt',
      'createdAtSource',
      'createdByUid',
    ].sort();
    expect(Object.keys(mock.writes[0].data).sort()).toEqual(expected);
    expect(mock.writes[0].data).toMatchObject({ joinDate: '', profilePictureUrl: '' });
  });

  // #907 review item 1(a): Discard on the Add prompt means "this is a new household".
  it('skips the household named in ignoreDuplicateOf and creates a new one', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [stored('kf-discarded', {})] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const res = await createKinfolkHandler(call({ kinfolk: household({ lastName: 'Halbrook-Park' }), ignoreDuplicateOf: 'kf-discarded' }));
    expect(res).toEqual({ kinfolkId: 'auto-1', duplicateOf: null });
    expect(mock.writes).toHaveLength(1);
    expect(mock.writes[0].data.lastName).toBe('Halbrook-Park');
  });

  it('still answers duplicateOf for a different matching household than the one named', async () => {
    const mock = buildDbMock({
      queryDocs: { kinfolk: [stored('kf-discarded', {}), stored('kf-other', { createdAt: Timestamp.fromMillis(NOW - 4 * MIN) })] },
    });
    mocks.dbFn.mockReturnValue(mock.db);
    const res = await createKinfolkHandler(call({ kinfolk: household(), ignoreDuplicateOf: 'kf-discarded' }));
    expect(res).toEqual({ kinfolkId: 'kf-other', duplicateOf: 'kf-other' });
    expect(mock.writes).toHaveLength(0);
  });

  it("an ignoreDuplicateOf naming someone else's household skips nothing of the caller's", async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [stored('kf-mine', {}), stored('kf-theirs', { createdByUid: 'op-2' })] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const res = await createKinfolkHandler(call({ kinfolk: household(), ignoreDuplicateOf: 'kf-theirs' }));
    expect(res).toEqual({ kinfolkId: 'kf-mine', duplicateOf: 'kf-mine' });
    expect(mock.writes).toHaveLength(0);
  });

  it('refuses a household with no first name', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [] } }).db);
    await expect(createKinfolkHandler(call({ kinfolk: household({ firstName: '  ' }) }))).rejects.toMatchObject({
      code: 'invalid-argument',
      message: 'A household needs a first name.',
    });
  });

  // #829, ruling 2026-09-27: "PK: contact info required".
  it('refuses a household whose primary has no phone and no email, and writes nothing', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    await expect(
      createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '  ', email: '' }) })),
    ).rejects.toMatchObject({
      code: 'invalid-argument',
      message: 'The primary kinfolk needs a phone number or an email.',
    });
    const { phoneNumber: _p, email: _e, ...neither } = household();
    await expect(createKinfolkHandler(call({ kinfolk: neither }))).rejects.toMatchObject({
      message: PRIMARY_CONTACT_REQUIRED_MESSAGE,
    });
    expect(mock.writes).toHaveLength(0);
  });

  it('takes a phone alone, an email alone, or a secondary phone alone as the primary contact', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    await createKinfolkHandler(call({ kinfolk: household({ email: '' }) }));
    await createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '', email: 'b@example.com' }) }));
    await createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '', email: '', secondaryPhone: '805 555 0177' }) }));
    expect(mock.writes).toHaveLength(3);
    expect(hasPrimaryContact({ phoneNumber: 42 })).toBe(false);
  });

  // #1951: the walk created a household with "abc" for its phone and a word with
  // no @ sign for its email. Each filled-in contact field is checked before
  // anything is written, with the field named for the client.
  it.each([
    ['phoneNumber', 'abc', 'The phone number needs 10 digits, or 11 starting with 1.'],
    ['phoneNumber', '555-0134', 'The phone number needs 10 digits, or 11 starting with 1.'],
    ['phoneNumber', '2 805 555 0134', 'The phone number needs 10 digits, or 11 starting with 1.'],
    ['secondaryPhone', 'xyz', 'The secondary phone needs 10 digits, or 11 starting with 1.'],
    ['email', 'catch', "The email address doesn't look right."],
    ['email', 'catch@hanasamku', "The email address doesn't look right."],
    ['email', 'catch@hanasamku..com', "The email address doesn't look right."],
    ['secondaryEmail', 'pawsome', "The secondary email address doesn't look right."],
  ])('refuses %s %j, and writes nothing', async (field, value, message) => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    await expect(
      createKinfolkHandler(call({ kinfolk: household({ email: 'catch@hanasamku.com', [field]: value }) })),
    ).rejects.toMatchObject({ code: 'invalid-argument', message, details: { field } });
    expect(mock.writes).toHaveLength(0);
    expect(mocks.writeAuditEntry).not.toHaveBeenCalled();
  });

  // #2237: an Emergency Contact phone with the right number of digits that is
  // not a real number (no such area code) passed the form's shape check, the
  // household was created, and then the contact save refused the phone.
  it('refuses an Emergency Contact phone the contact save would refuse, and writes nothing', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    await expect(
      createKinfolkHandler(call({ kinfolk: household(), emergencyContactPhones: ['(123) 555-0134'] })),
    ).rejects.toMatchObject({
      code: 'invalid-argument',
      message: EMERGENCY_CONTACT_PHONE_NOT_REAL_MESSAGE,
      details: { field: 'emergencyContactPhone' },
    });
    expect(mock.writes).toHaveLength(0);
    expect(mocks.writeAuditEntry).not.toHaveBeenCalled();
  });

  it('creates the household when every Emergency Contact phone is a real number or left blank', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const res = await createKinfolkHandler(
      call({ kinfolk: household(), emergencyContactPhones: ['(805) 555-0143', '  '] }),
    );
    expect(res.duplicateOf).toBeNull();
    // Checked only: the contact is never written by the create.
    const created = mock.writes.find((w) => w.path.startsWith('kinfolk/'));
    expect(created).toBeDefined();
    expect(Object.keys(created?.data ?? {})).not.toContain('emergencyContactPhones');
  });

  it('emergencyContactPhoneProblem names only filled-in phones that are not real numbers', () => {
    expect(emergencyContactPhoneProblem(undefined)).toBeNull();
    expect(emergencyContactPhoneProblem(['', '805-555-0144'])).toBeNull();
    expect(emergencyContactPhoneProblem(['805-555-0144', '000-000-0000'])).toBe(EMERGENCY_CONTACT_PHONE_NOT_REAL_MESSAGE);
  });

  it('takes blank secondary fields, a 10 digit, an 11 digit and an E.164 phone, and a real address', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const ok = { email: 'catch@hanasamku.com', secondaryPhone: '', secondaryEmail: '' };
    await createKinfolkHandler(call({ kinfolk: household({ ...ok, phoneNumber: '805-555-0141' }) }));
    await createKinfolkHandler(call({ kinfolk: household({ ...ok, phoneNumber: '1 (805) 555-0142', email: 'pawsome@hanasamku.com' }) }));
    await createKinfolkHandler(call({ kinfolk: household({ ...ok, phoneNumber: '+18055550143', email: 'e2e-admin@tribetails.com' }) }));
    expect(mock.writes).toHaveLength(3);
  });

  it('checks the shape after the required checks, so a blank household still reads as missing contact', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [] } }).db);
    await expect(
      createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '', email: '', secondaryEmail: 'pawsome' }) })),
    ).rejects.toMatchObject({ message: PRIMARY_CONTACT_REQUIRED_MESSAGE });
  });

  it('refuses a payload that is not { kinfolk: {...} }', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [] } }).db);
    await expect(createKinfolkHandler(call(household()))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(createKinfolkHandler(call({ kinfolk: 'Jamie' }))).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('hands back the household this operator created minutes ago with the same phone, and writes nothing', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [stored('kf-first', { email: 'other@example.com' })] } });
    mocks.dbFn.mockReturnValue(mock.db);

    const res = await createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '805-555-0134' }) }));

    expect(res).toEqual({ kinfolkId: 'kf-first', duplicateOf: 'kf-first' });
    expect(mock.writes).toHaveLength(0);
    expect(mocks.logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'kinfolk.create.duplicate', extra: { kinfolkId: 'kf-first', match: 'phone' } }),
    );
    // Never a phone or an email in the log.
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toMatch(/555|example\.com/);
  });

  it('matches on the email alone too', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [stored('kf-first', { phoneNumber: '' })] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const res = await createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '', email: ' JAMIE@example.com' }) }));
    expect(res).toEqual({ kinfolkId: 'kf-first', duplicateOf: 'kf-first' });
  });

  it('creates normally when another operator made the matching household', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [stored('kf-other', { createdByUid: 'op-2' })] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const res = await createKinfolkHandler(call({ kinfolk: household() }));
    expect(res.duplicateOf).toBeNull();
    expect(mock.writes).toHaveLength(1);
  });

  it('creates normally when the matching household is older than ten minutes', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [stored('kf-old', { createdAt: Timestamp.fromMillis(NOW - 11 * MIN) })] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const res = await createKinfolkHandler(call({ kinfolk: household() }));
    expect(res.duplicateOf).toBeNull();
    expect(mock.writes).toHaveLength(1);
  });

  it('creates normally when nothing matches, and never matches two households with no phone and no email', async () => {
    const mock = buildDbMock({
      queryDocs: {
        kinfolk: [
          stored('kf-a', { phoneNumber: '805-555-0199', email: 'someone@example.com' }),
          stored('kf-blank', { phoneNumber: '', email: '' }),
        ],
      },
    });
    mocks.dbFn.mockReturnValue(mock.db);
    expect((await createKinfolkHandler(call({ kinfolk: household() }))).duplicateOf).toBeNull();
    // A blank phone never matches the stored blank one. (Blank phone AND email is
    // refused outright since the 2026-09-27 ruling, so the email here is new.)
    expect((await createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '', email: 'new@example.com' }) }))).duplicateOf).toBeNull();
    expect(mock.writes).toHaveLength(2);
  });

  it('a retry straight after a create gets the first household back, not a second one', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] }, writeThrough: true });
    mocks.dbFn.mockReturnValue(mock.db);

    const first = await createKinfolkHandler(call({ kinfolk: household() }));
    vi.setSystemTime(new Date(NOW + 3 * MIN));
    const second = await createKinfolkHandler(call({ kinfolk: household() }));

    expect(first).toEqual({ kinfolkId: 'auto-1', duplicateOf: null });
    expect(second).toEqual({ kinfolkId: 'auto-1', duplicateOf: 'auto-1' });
    expect(mock.writes).toHaveLength(1);
  });

  // #890 test admins. A sandbox test admin carries `testTribeId` and no `admin`
  // claim. The old direct Add used an auto id, which the rules refuse for a test
  // admin (test/rules/kinfolkProfile.test.ts proves it), so createKinfolk keeps
  // that: staff only, and a test admin is refused before anything is read.
  it('refuses a sandbox test admin through the deployed export, as the auto-id direct create it replaces did', async () => {
    const mock = buildDbMock({ queryDocs: { kinfolk: [] } });
    mocks.dbFn.mockReturnValue(mock.db);
    const req = { data: { kinfolk: household() }, auth: { uid: 'test-admin-uid', token: { testTribeId: 'kin-test' } }, rawRequest: {} };
    const run = (createKinfolk as unknown as { run: (r: unknown) => Promise<unknown> }).run;
    await expect(run(req)).rejects.toMatchObject({ code: 'permission-denied' });
    // The wrapper records the refusal in its own failure log; nothing reaches kinfolk.
    expect(mock.writes.filter((w) => w.path.startsWith('kinfolk/'))).toHaveLength(0);
    expect(mock.adds.filter((a) => a.collection === 'kinfolk')).toHaveLength(0);
  });

  // #909: the CREATE audit moved here from the Android and desktop clients (web
  // wrote none). One entry per household created, none for a duplicateOf answer.
  describe('the CREATE_KINFOLK audit entry (#909)', () => {
    it('writes exactly one entry for a created household, naming the operator and the household', async () => {
      mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [] } }).db);
      const res = await createKinfolkHandler(call({ kinfolk: household() }));
      expect(res.duplicateOf).toBeNull();
      expect(mocks.writeAuditEntry).toHaveBeenCalledTimes(1);
      expect(mocks.writeAuditEntry).toHaveBeenCalledWith({
        status: 'SUCCESS',
        event: 'CREATE_KINFOLK',
        severity: 'info',
        actorRole: 'AUNTIE',
        actorUid: 'op-1',
        targetUid: 'auto-1',
        targetCollection: 'kinfolk',
        description: 'Added Kinfolk Jamie Halbrook',
      });
    });
    it('writes no entry when the answer is duplicateOf, because nothing was created', async () => {
      mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [stored('kf-first', {})] } }).db);
      const res = await createKinfolkHandler(call({ kinfolk: household() }));
      expect(res.duplicateOf).toBe('kf-first');
      expect(mocks.writeAuditEntry).not.toHaveBeenCalled();
    });
    it('writes no entry for a refused create', async () => {
      mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [] } }).db);
      await expect(createKinfolkHandler(call({ kinfolk: household({ firstName: ' ' }) }))).rejects.toMatchObject({ code: 'invalid-argument' });
      await expect(
        createKinfolkHandler(call({ kinfolk: household({ phoneNumber: '', email: '' }) })),
      ).rejects.toMatchObject({ code: 'invalid-argument' });
      expect(mocks.writeAuditEntry).not.toHaveBeenCalled();
    });
    it('a create then its retry audits once', async () => {
      mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [] }, writeThrough: true }).db);
      await createKinfolkHandler(call({ kinfolk: household() }));
      vi.setSystemTime(new Date(NOW + 3 * MIN));
      await createKinfolkHandler(call({ kinfolk: household() }));
      expect(mocks.writeAuditEntry).toHaveBeenCalledTimes(1);
    });
    it('fails the call when the audit cannot be written, the same as every other audited admin callable', async () => {
      mocks.dbFn.mockReturnValue(buildDbMock({ queryDocs: { kinfolk: [] } }).db);
      mocks.writeAuditEntry.mockRejectedValueOnce(new Error('chain head busy'));
      await expect(createKinfolkHandler(call({ kinfolk: household() }))).rejects.toThrow('chain head busy');
    });
    it('names the household the way the admin clients display it', () => {
      expect(householdName({ firstName: ' Jamie ', lastName: 'Halbrook ' })).toBe('Jamie Halbrook');
      expect(householdName({ firstName: 'Jamie', lastName: '' })).toBe('Jamie');
      expect(householdName({ firstName: '', lastName: 7 })).toBe('Kinfolk');
    });
  });
  it('exports the request and response shapes the three admin clients mirror', () => {
    expect(Args.safeParse({ kinfolk: household() }).success).toBe(true);
    expect(Args.safeParse({ kinfolk: household(), extra: 1 }).success).toBe(false);
    expect(Args.safeParse({ kinfolk: household(), ignoreDuplicateOf: 'kf-1' }).success).toBe(true);
    expect(Result.safeParse({ kinfolkId: 'a', duplicateOf: null }).success).toBe(true);
    expect(Result.safeParse({ kinfolkId: 'a' }).success).toBe(false);
  });
});
