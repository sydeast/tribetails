import { describe, it, expect, vi, beforeEach } from 'vitest';

const { addDoc, collection, serverTimestamp, doc, updateDoc } = vi.hoisted(() => ({
  addDoc: vi.fn(),
  collection: vi.fn(),
  serverTimestamp: vi.fn(),
  doc: vi.fn(),
  updateDoc: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({ addDoc, collection, serverTimestamp, doc, updateDoc }));
vi.mock('../lib/firebase', () => ({ db: {} }));
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../lib/fns', () => ({ call }));

import {
  createKinfolk,
  createKin,
  updateKin,
  updateKinTags,
  updateKinfolkTags,
  kinfolkTagWords,
  setKinArchived,
  kinActivityWords,
  PRIMARY_CONTACT_REQUIRED,
  type NewKinfolkInput,
  type NewKinInput,
} from './directoryWrite';

function kinfolkInput(over: Partial<NewKinfolkInput> = {}): NewKinfolkInput {
  return {
    firstName: 'Jamie',
    lastName: 'Halbrook',
    phoneNumber: '(512) 555-1234',
    email: 'jamie@example.com',
    status: 'active',
    serviceAddress: '123 Bark Ave',
    ...over,
  };
}

function kinInput(over: Partial<NewKinInput> = {}): NewKinInput {
  return {
    kinfolkId: 'kf1',
    name: 'Biscuit',
    species: 'Dog',
    breed: 'Corgi',
    age: '3',
    sex: 'Female',
    ...over,
  };
}

beforeEach(() => {
  call.mockReset();
  addDoc.mockReset();
  collection.mockReset();
  serverTimestamp.mockReset();
  doc.mockReset();
  updateDoc.mockReset();
  collection.mockImplementation((_db: unknown, path: string) => `collection-ref:${path}`);
  doc.mockImplementation((_db: unknown, path: string, id: string) => `doc-ref:${path}/${id}`);
  serverTimestamp.mockReturnValue('server-timestamp-sentinel');
});

describe('createKinfolk', () => {
  // #907 review item 1(a).
  it('sends the discarded household as ignoreDuplicateOf, and leaves the key off when there is none', async () => {
    call.mockResolvedValue({ kinfolkId: 'kf-new', duplicateOf: null });
    await createKinfolk(kinfolkInput(), 'kf-left');
    expect(call).toHaveBeenLastCalledWith('createKinfolk', expect.objectContaining({ ignoreDuplicateOf: 'kf-left' }));
    await createKinfolk(kinfolkInput(), null);
    expect(call.mock.calls.at(-1)?.[1]).not.toHaveProperty('ignoreDuplicateOf');
    await createKinfolk(kinfolkInput(), '  ');
    expect(call.mock.calls.at(-1)?.[1]).not.toHaveProperty('ignoreDuplicateOf');
  });

  // #2237: the Emergency Contact phones go along to be checked before anything is created.
  it('sends the filled-in Emergency Contact phones to be checked, and leaves the key off when there are none', async () => {
    call.mockResolvedValue({ kinfolkId: 'kf-new', duplicateOf: null });
    await createKinfolk(kinfolkInput(), null, [' (512) 555-0190 ', '']);
    expect(call).toHaveBeenLastCalledWith(
      'createKinfolk',
      expect.objectContaining({ emergencyContactPhones: ['(512) 555-0190'] }),
    );
    await createKinfolk(kinfolkInput(), null, ['  ']);
    expect(call.mock.calls.at(-1)?.[1]).not.toHaveProperty('emergencyContactPhones');
    await createKinfolk(kinfolkInput());
    expect(call.mock.calls.at(-1)?.[1]).not.toHaveProperty('emergencyContactPhones');
  });

  // #890: through the createKinfolk callable, never a direct add, so the server
  // can hand back a household this operator just created instead of a second one.
  it('creates through the createKinfolk callable with the trimmed fields plus real Kinfolk model defaults', async () => {
    call.mockResolvedValue({ kinfolkId: 'new-kf-1', duplicateOf: null });
    const res = await createKinfolk(kinfolkInput({ firstName: '  Jamie  ', lastName: '  Halbrook  ' }));
    expect(res).toEqual({ kinfolkId: 'new-kf-1', duplicateOf: null });
    expect(call).toHaveBeenCalledWith('createKinfolk', {
      kinfolk: {
        firstName: 'Jamie',
        lastName: 'Halbrook',
        phoneNumber: '(512) 555-1234',
        email: 'jamie@example.com',
        status: 'active',
        serviceAddress: '123 Bark Ave',
        profilePictureUrl: '',
        joinDate: '',
      },
    });
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('passes on duplicateOf when the server hands back a household this operator just created', async () => {
    call.mockResolvedValue({ kinfolkId: 'kf-existing', duplicateOf: 'kf-existing' });
    expect(await createKinfolk(kinfolkInput())).toEqual({ kinfolkId: 'kf-existing', duplicateOf: 'kf-existing' });
  });

  it('refuses an answer with no household id', async () => {
    call.mockResolvedValue({ duplicateOf: null });
    await expect(createKinfolk(kinfolkInput())).rejects.toThrow(/no household id/);
  });

  it('rejects a blank first name without calling the callable', async () => {
    await expect(createKinfolk(kinfolkInput({ firstName: '   ' }))).rejects.toThrow(/first name/i);
    expect(call).not.toHaveBeenCalled();
  });

  it('rejects a blank last name without calling the callable', async () => {
    await expect(createKinfolk(kinfolkInput({ lastName: '' }))).rejects.toThrow(/last name/i);
    expect(call).not.toHaveBeenCalled();
  });

  // #829, ruling 2026-09-27: "PK: contact info required".
  it('rejects a primary with no phone and no email without calling the callable', async () => {
    await expect(createKinfolk(kinfolkInput({ phoneNumber: ' ', email: '' }))).rejects.toThrow(PRIMARY_CONTACT_REQUIRED);
    expect(PRIMARY_CONTACT_REQUIRED).toBe('The primary kinfolk needs a phone number or an email.');
    expect(call).not.toHaveBeenCalled();
  });

  it('takes a phone alone or an email alone as the primary contact', async () => {
    call.mockResolvedValue({ kinfolkId: 'kf-1', duplicateOf: null });
    await createKinfolk(kinfolkInput({ email: '' }));
    await createKinfolk(kinfolkInput({ phoneNumber: '' }));
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('propagates a genuine failure for the caller to surface fail-loud', async () => {
    call.mockRejectedValue(new Error('permission-denied'));
    await expect(createKinfolk(kinfolkInput())).rejects.toThrow('permission-denied');
  });
});

describe('createKin', () => {
  it('adds to the top-level kin collection with the trimmed fields, a stamped updatedAt, and status always active', async () => {
    addDoc.mockResolvedValue({ id: 'new-kin-1' });
    const id = await createKin(kinInput({ name: '  Biscuit  ', species: ' Dog ', sex: ' Female ' }));
    expect(id).toBe('new-kin-1');
    expect(collection).toHaveBeenCalledWith({}, 'kin');
    expect(addDoc).toHaveBeenCalledWith('collection-ref:kin', {
      kinfolkId: 'kf1',
      name: 'Biscuit',
      species: 'Dog',
      breed: 'Corgi',
      age: '3',
      sex: 'Female',
      status: 'active',
      profilePictureUrl: '',
      updatedAt: 'server-timestamp-sentinel',
    });
  });

  it('rejects a blank kinfolkId (no household chosen) without calling addDoc', async () => {
    await expect(createKin(kinInput({ kinfolkId: '' }))).rejects.toThrow(/household/i);
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('rejects a blank name without calling addDoc', async () => {
    await expect(createKin(kinInput({ name: '  ' }))).rejects.toThrow(/name/i);
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('rejects a blank species without calling addDoc', async () => {
    await expect(createKin(kinInput({ species: '' }))).rejects.toThrow(/species/i);
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('rejects a blank gender/sex without calling addDoc', async () => {
    await expect(createKin(kinInput({ sex: '' }))).rejects.toThrow(/gender/i);
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('propagates a genuine write failure for the caller to surface fail-loud', async () => {
    addDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(createKin(kinInput())).rejects.toThrow('permission-denied');
  });
});

describe('setKinArchived (#1492)', () => {
  it('archives through the setKinArchived callable, never a direct write of the flat doc', async () => {
    const result = { ok: true, archived: true, flatStatus: 'archived', familyStatus: 'archived', familyUpdated: true };
    call.mockResolvedValue(result);
    await expect(setKinArchived(' p1 ', true)).resolves.toEqual(result);
    expect(call).toHaveBeenCalledWith('setKinArchived', { kinId: 'p1', archived: true });
    expect(updateDoc).not.toHaveBeenCalled();
  });
  // #1493: the callable writes the ARCHIVE_KIN / RESTORE_KIN Activity Log
  // entry for every client. Web adds none of its own (no `logActivity` call),
  // so an archive from the web leaves exactly one entry, like Android.
  it('makes one call and writes no client audit entry of its own', async () => {
    call.mockResolvedValue({ ok: true, archived: true, flatStatus: 'archived', familyStatus: null, familyUpdated: false });
    await setKinArchived('p1', true);
    await setKinArchived('p1', false);
    expect(call.mock.calls.map((c) => c[0])).toEqual(['setKinArchived', 'setKinArchived']);
    expect(addDoc).not.toHaveBeenCalled();
  });
  it('restores through the same callable', async () => {
    call.mockResolvedValue({ ok: true, archived: false, flatStatus: 'active', familyStatus: 'active', familyUpdated: true });
    await setKinArchived('p1', false);
    expect(call).toHaveBeenCalledWith('setKinArchived', { kinId: 'p1', archived: false });
  });
  it('rejects a blank kin id without calling the server', async () => {
    await expect(setKinArchived('  ', true)).rejects.toThrow(/kin id/i);
    expect(call).not.toHaveBeenCalled();
  });
  it('propagates a refusal for the caller to surface fail-loud', async () => {
    call.mockRejectedValue(new Error('permission-denied'));
    await expect(setKinArchived('p1', true)).rejects.toThrow('permission-denied');
  });
});
describe('updateKinTags', () => {
  it('merges the tag name list plus a stamped updatedAt onto the flat kin doc', async () => {
    updateDoc.mockResolvedValue(undefined);
    await updateKinTags('p1', ['Reactive', 'Feeding']);
    expect(doc).toHaveBeenCalledWith({}, 'kin', 'p1');
    expect(updateDoc).toHaveBeenCalledWith('doc-ref:kin/p1', {
      tags: ['Reactive', 'Feeding'],
      updatedAt: 'server-timestamp-sentinel',
    });
  });

  it('rejects a blank kin id without calling updateDoc', async () => {
    await expect(updateKinTags('  ', ['x'])).rejects.toThrow(/kin id/i);
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it('propagates a genuine write failure for the caller to surface fail-loud', async () => {
    updateDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(updateKinTags('p1', [])).rejects.toThrow('permission-denied');
  });
});

describe('updateKinfolkTags', () => {
  it('merges the tag name list plus a stamped updatedAt onto the kinfolk doc', async () => {
    updateDoc.mockResolvedValue(undefined);
    await updateKinfolkTags('kf1', ['VIP']);
    expect(doc).toHaveBeenCalledWith({}, 'kinfolk', 'kf1');
    expect(updateDoc).toHaveBeenCalledWith('doc-ref:kinfolk/kf1', {
      tags: ['VIP'],
      updatedAt: 'server-timestamp-sentinel',
    });
  });

  it('rejects a blank kinfolk id without calling updateDoc', async () => {
    await expect(updateKinfolkTags('', ['x'])).rejects.toThrow(/kinfolk id/i);
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it('propagates a genuine write failure for the caller to surface fail-loud', async () => {
    updateDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(updateKinfolkTags('kf1', [])).rejects.toThrow('permission-denied');
  });
});

describe('kin age and weight are numbers (#1583)', () => {
  beforeEach(() => {
    addDoc.mockReset();
    updateDoc.mockReset();
  });

  it('createKin refuses a non-numeric age before any write', async () => {
    await expect(createKin(kinInput({ age: 'abc-5' }))).rejects.toThrow(/number of years/);
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('updateKin refuses a non-numeric age or weight before any write', async () => {
    await expect(updateKin('p1', { age: 'abc-5' })).rejects.toThrow(/number of years/);
    await expect(updateKin('p1', { weight: 'heavy-ish' })).rejects.toThrow(/Weight is a number/);
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it('updateKin lets a patch that leaves age and weight alone through, and accepts good ones', async () => {
    updateDoc.mockResolvedValue(undefined);
    await updateKin('p1', { colorMarkings: 'Brindle' });
    await updateKin('p1', { age: '5', weight: '40 lb' });
    expect(updateDoc).toHaveBeenCalledTimes(2);
  });
});

/**
 * #2018: adding a Kin, saving an edit and changing its tags left no Activity
 * Log line. Each now writes one after the write went through, never before,
 * and a failed line never fails the save.
 */
describe('Kin Activity Log lines (#2018)', () => {
  const logCalls = () => call.mock.calls.filter((c) => c[0] === 'logActivity').map((c) => c[1]);

  it('an added Kin leaves a CREATE_KIN line naming the Kin and its household', async () => {
    addDoc.mockResolvedValue({ id: 'new-kin-1' });
    call.mockResolvedValue(undefined);
    await createKin(kinInput());
    expect(logCalls()).toEqual([
      expect.objectContaining({
        actionType: 'CREATE_KIN',
        description: 'Added Kin Biscuit',
        targetId: 'new-kin-1',
        targetCollection: 'kin',
        familyId: 'kf1',
        payload: expect.objectContaining({ kinId: 'new-kin-1', kinfolkId: 'kf1' }),
      }),
    ]);
  });

  it('a saved edit leaves an UPDATE_KIN line with the changed field names', async () => {
    updateDoc.mockResolvedValue(undefined);
    call.mockResolvedValue(undefined);
    await updateKin('p1', { colorMarkings: 'Brindle', weight: '40' }, { kinName: 'Biscuit', kinfolkId: 'kf1' });
    expect(logCalls()).toEqual([
      expect.objectContaining({
        actionType: 'UPDATE_KIN',
        description: 'Updated Kin Biscuit',
        familyId: 'kf1',
        payload: expect.objectContaining({ kinId: 'p1', changedFields: ['colorMarkings', 'weight'] }),
      }),
    ]);
  });

  it('a renamed Kin is named by its new name', async () => {
    updateDoc.mockResolvedValue(undefined);
    call.mockResolvedValue(undefined);
    await updateKin('p1', { name: 'Gravy' }, { kinName: 'Biscuit', kinfolkId: 'kf1' });
    expect(logCalls()[0]).toEqual(expect.objectContaining({ description: 'Updated Kin Gravy' }));
  });

  it('a household tag change leaves an UPDATE_KINFOLK_TAGS line naming the household (#2669)', async () => {
    updateDoc.mockResolvedValue(undefined);
    call.mockResolvedValue(undefined);
    await updateKinfolkTags('kf1', ['VIP', 'Gate code'], { householdName: 'Marla Whitfield', previous: ['VIP', 'Slow pay'] });
    expect(logCalls()).toEqual([
      expect.objectContaining({
        actionType: 'UPDATE_KINFOLK_TAGS',
        description: 'Changed tags on Kinfolk Marla Whitfield',
        targetId: 'kf1',
        targetCollection: 'kinfolk',
        familyId: 'kf1',
        payload: expect.objectContaining({ addedTags: ['Gate code'], removedTags: ['Slow pay'] }),
      }),
    ]);
  });

  it('a household tag line never names the household by its id (#2669)', () => {
    expect(kinfolkTagWords('kf1', 'kf1')).toBe('Changed tags on a Kinfolk household');
    expect(kinfolkTagWords('kf1', ' ')).toBe('Changed tags on a Kinfolk household');
  });

  it('a refused household tag write leaves no line (#2669)', async () => {
    updateDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(updateKinfolkTags('kf1', ['x'], { householdName: 'Marla' })).rejects.toThrow();
    expect(logCalls()).toEqual([]);
  });

  it('a tag change leaves an UPDATE_KIN_TAGS line saying what was added and removed', async () => {
    updateDoc.mockResolvedValue(undefined);
    call.mockResolvedValue(undefined);
    await updateKinTags('p1', ['Reactive', 'Meds'], { kinName: 'Biscuit', kinfolkId: 'kf1', previous: ['Reactive', 'Senior'] });
    expect(logCalls()).toEqual([
      expect.objectContaining({
        actionType: 'UPDATE_KIN_TAGS',
        description: 'Changed tags on Kin Biscuit',
        payload: expect.objectContaining({ tags: ['Reactive', 'Meds'], addedTags: ['Meds'], removedTags: ['Senior'] }),
      }),
    ]);
  });

  it('a refused write leaves no line', async () => {
    updateDoc.mockRejectedValue(new Error('permission-denied'));
    addDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(updateKin('p1', { colorMarkings: 'x' }, { kinName: 'Biscuit', kinfolkId: 'kf1' })).rejects.toThrow();
    await expect(updateKinTags('p1', ['x'], { kinName: 'Biscuit', kinfolkId: 'kf1' })).rejects.toThrow();
    await expect(createKin(kinInput())).rejects.toThrow();
    expect(logCalls()).toEqual([]);
  });

  it('a line that fails to write never fails the save', async () => {
    updateDoc.mockResolvedValue(undefined);
    call.mockRejectedValue(new Error('unavailable'));
    await expect(updateKinTags('p1', ['x'], { kinName: 'Biscuit', kinfolkId: 'kf1' })).resolves.toBeUndefined();
  });

  it('never puts an id where the name goes', () => {
    expect(kinActivityWords('UPDATE_KIN', 'p1', 'p1')).toBe('Updated a Kin');
    expect(kinActivityWords('CREATE_KIN', 'p1', '  ')).toBe('Added a Kin');
    expect(kinActivityWords('UPDATE_KIN_TAGS', 'p1', 'Biscuit')).toBe('Changed tags on Kin Biscuit');
  });
});
