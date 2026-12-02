import { describe, it, expect, vi, beforeEach } from 'vitest';

const { doc, updateDoc, setDoc, serverTimestamp } = vi.hoisted(() => ({
  doc: vi.fn(),
  updateDoc: vi.fn(),
  setDoc: vi.fn(),
  serverTimestamp: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({ doc, updateDoc, setDoc, serverTimestamp }));
vi.mock('../lib/firebase', () => ({ db: {} }));

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../lib/fns', () => ({ call }));
const { logActivity } = vi.hoisted(() => ({ logActivity: vi.fn() }));
vi.mock('./activityLog', () => ({ logActivity }));

import {
  changedKinfolkEditFields,
  updateKinfolkProfile,
  kinfolkUpdatedWords,
  archiveKinfolk,
  unarchiveKinfolk,
  kinfolkRestoredMessage,
  KINFOLK_ARCHIVE_OWNER_ONLY,
  KINFOLK_EDIT_FIELDS,
  type KinfolkEditPatch,
} from './kinfolkProfileWrite';

function patch(over: Partial<KinfolkEditPatch> = {}): KinfolkEditPatch {
  return {
    firstName: 'Jamie',
    lastName: 'Halbrook',
    phoneNumber: '(512) 555-1234',
    email: 'jamie@example.com',
    status: 'active',
    joinDate: '2026-01-04',
    secondaryPhone: '',
    secondaryEmail: '',
    serviceAddress: '123 Bark Ave',
    gateCode: '4242',
    parkingInstructions: 'Driveway is fine.',
    entryNotes: 'Side gate sticks.',
    wifiName: 'Halbrook Home',
    wifiPassword: 'sunflower-porch',
    ...over,
  };
}

beforeEach(() => {
  doc.mockReset();
  updateDoc.mockReset();
  setDoc.mockReset();
  serverTimestamp.mockReset();
  call.mockReset();
  logActivity.mockReset().mockResolvedValue(undefined);
  doc.mockImplementation((_db: unknown, path: string, id: string) => `doc-ref:${path}/${id}`);
  serverTimestamp.mockReturnValue('server-timestamp-sentinel');
});

/** The payload handed to the single updateDoc call. */
function writtenFields(): Record<string, unknown> {
  expect(updateDoc).toHaveBeenCalledTimes(1);
  return updateDoc.mock.calls[0]![1] as Record<string, unknown>;
}

describe('#1959 a saved Kinfolk edit leaves an Activity Log line', () => {
  it('names the household and lists the changed fields', async () => {
    await updateKinfolkProfile('kf1', { phoneNumber: '5125550100', gateCode: '42' }, 'Dana Mercer');
    expect(logActivity).toHaveBeenCalledTimes(1);
    expect(logActivity).toHaveBeenCalledWith({
      actionType: 'UPDATE_KINFOLK',
      description: 'Updated Kinfolk Dana Mercer',
      targetId: 'kf1',
      targetCollection: 'kinfolk',
      familyId: 'kf1',
      payload: { kinfolkId: 'kf1', changedFields: ['phoneNumber', 'gateCode'] },
    });
  });
  it('never puts the household id in the words', async () => {
    await updateKinfolkProfile('kf1', { gateCode: '42' }, 'kf1');
    expect(logActivity.mock.calls[0]![0]).toMatchObject({ description: 'Updated a Kinfolk household' });
    expect(kinfolkUpdatedWords('kf1', '  ')).toBe('Updated a Kinfolk household');
  });
  it('writes no line when nothing was written', async () => {
    await updateKinfolkProfile('kf1', {}, 'Dana Mercer');
    expect(logActivity).not.toHaveBeenCalled();
  });
  it('a refused write leaves no line', async () => {
    updateDoc.mockRejectedValueOnce(new Error('permission-denied'));
    await expect(updateKinfolkProfile('kf1', { gateCode: '42' }, 'Dana Mercer')).rejects.toThrow('permission-denied');
    expect(logActivity).not.toHaveBeenCalled();
  });
  it('a failed line does not fail the save', async () => {
    logActivity.mockRejectedValueOnce(new Error('offline'));
    await expect(updateKinfolkProfile('kf1', { gateCode: '42' }, 'Dana Mercer')).resolves.toBe(true);
  });
});
describe('updateKinfolkProfile', () => {
  it('writes to kinfolk/{id} and stamps a server updatedAt', async () => {
    await updateKinfolkProfile('kf1', patch());
    expect(updateDoc.mock.calls[0]![0]).toBe('doc-ref:kinfolk/kf1');
    expect(writtenFields()['updatedAt']).toBe('server-timestamp-sentinel');
  });

  it('sends exactly the managed fields, and nothing else', async () => {
    await updateKinfolkProfile('kf1', patch());
    const keys = Object.keys(writtenFields()).sort();
    expect(keys).toEqual([...KINFOLK_EDIT_FIELDS, 'updatedAt'].sort());
  });

  // #829 review item 5: a save sends only what changed, and nothing at all when nothing did.
  it('writes only the fields it is given, and makes no write for an empty patch', async () => {
    expect(await updateKinfolkProfile('kf1', { phoneNumber: ' 8055550100 ' })).toBe(true);
    expect(Object.keys(writtenFields()).sort()).toEqual(['phoneNumber', 'updatedAt']);
    expect(writtenFields()['phoneNumber']).toBe('8055550100');

    updateDoc.mockReset();
    expect(await updateKinfolkProfile('kf1', {})).toBe(false);
    expect(updateDoc).not.toHaveBeenCalled();
  });
});

describe('changedKinfolkEditFields', () => {
  it('returns only what differs from the stored record, trimming exactly the fields the write trims', () => {
    const stored = patch({ firstName: 'Jamie ', entryNotes: 'Side gate sticks.' });
    expect(changedKinfolkEditFields(stored, patch())).toEqual({});
    expect(changedKinfolkEditFields(stored, patch({ phoneNumber: '8055550100' }))).toEqual({ phoneNumber: '8055550100' });
    // Free-text notes are compared as typed: a trailing space there is an edit.
    expect(changedKinfolkEditFields(stored, patch({ entryNotes: 'Side gate sticks. ' }))).toEqual({ entryNotes: 'Side gate sticks. ' });
  });

  /**
   * THE test this module exists for. A prior bug in this codebase destroyed
   * fields by writing a whole object; both Kotlin clients still do (see the
   * module header). This proves the web write cannot.
   *
   * Rather than asserting on key names alone, this simulates Firestore's actual
   * `updateDoc` semantics over a seeded document, so the assertion is about what
   * SURVIVES on the stored record, not about what the caller happened to pass.
   */
  it('is a field-level merge: every field it does not manage survives the save', async () => {
    const stored: Record<string, unknown> = {
      // The fields the edit form owns, at their pre-edit values.
      firstName: 'Jamie',
      lastName: 'Halbrook',
      serviceAddress: '123 Bark Ave',
      // Backend-only and other-surface fields. NONE of these may change.
      uid: 'auth-uid-abc',
      myTribeLinkedAt: 'linked-timestamp',
      archivedAt: '2026-02-02T00:00:00.000Z',
      archivedReason: 'paused service',
      archivedBy: 'admin',
      displayName: 'Halbrook household',
      businessName: 'Tribe Tails',
      householdMemberCount: 3,
      isTestData: false,
      contactOverride: { channel: 'sms' },
      formValues: { allergy: 'none' },
      internalNotes: 'Prefers the back gate.',
      referralSource: 'Word of mouth',
      outstandingBalance: '42.00',
      tags: ['VIP'],
      preferredContactMethod: 'Text',
      bestTimeToContact: 'Evenings',
      profilePictureUrl: 'https://example.test/photo.jpg',
    };
    const before = structuredClone(stored);

    // Firestore's real updateDoc: shallow merge of the named keys only.
    updateDoc.mockImplementation((_ref: unknown, fields: Record<string, unknown>) => {
      Object.assign(stored, fields);
      return Promise.resolve();
    });

    await updateKinfolkProfile('kf1', patch({ firstName: 'Jaime', serviceAddress: '77 New Road' }));

    // The edit landed.
    expect(stored['firstName']).toBe('Jaime');
    expect(stored['serviceAddress']).toBe('77 New Road');

    // Nothing this form does not manage moved. Named individually rather than
    // looped, so a failure says WHICH field was destroyed.
    expect(stored['uid']).toBe(before['uid']);
    expect(stored['myTribeLinkedAt']).toBe(before['myTribeLinkedAt']);
    expect(stored['archivedAt']).toBe(before['archivedAt']);
    expect(stored['archivedReason']).toBe(before['archivedReason']);
    expect(stored['archivedBy']).toBe(before['archivedBy']);
    expect(stored['displayName']).toBe(before['displayName']);
    expect(stored['businessName']).toBe(before['businessName']);
    expect(stored['householdMemberCount']).toBe(before['householdMemberCount']);
    expect(stored['isTestData']).toBe(before['isTestData']);
    expect(stored['contactOverride']).toEqual(before['contactOverride']);
    expect(stored['formValues']).toEqual(before['formValues']);
    expect(stored['internalNotes']).toBe(before['internalNotes']);
    expect(stored['referralSource']).toBe(before['referralSource']);
    expect(stored['outstandingBalance']).toBe(before['outstandingBalance']);
    expect(stored['tags']).toEqual(before['tags']);
    expect(stored['profilePictureUrl']).toBe(before['profilePictureUrl']);
  });

  it('never round-trips the two fields a Kinfolk can edit from the portal', async () => {
    await updateKinfolkProfile('kf1', patch());
    const fields = writtenFields();
    // firestore.rules onlyAllowedKinfolkFields lets a Kinfolk write these from
    // MyTribe. Writing back what this form read at load would clobber an edit
    // the household made in between.
    expect(fields).not.toHaveProperty('preferredContactMethod');
    expect(fields).not.toHaveProperty('bestTimeToContact');
  });

  it('never uses setDoc, the whole-object write that caused the loss', async () => {
    await updateKinfolkProfile('kf1', patch());
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('ignores extra properties riding along on the caller object', async () => {
    const contaminated = { ...patch(), _id: 'kf1', uid: 'SHOULD-NOT-BE-SENT' } as KinfolkEditPatch;
    await updateKinfolkProfile('kf1', contaminated);
    const fields = writtenFields();
    expect(fields).not.toHaveProperty('_id');
    expect(fields).not.toHaveProperty('uid');
  });

  it('trims identity and contact fields but leaves free-text notes as typed', async () => {
    await updateKinfolkProfile(
      'kf1',
      patch({ firstName: '  Jamie  ', entryNotes: '  line one\n  line two  ' }),
    );
    const fields = writtenFields();
    expect(fields['firstName']).toBe('Jamie');
    expect(fields['entryNotes']).toBe('  line one\n  line two  ');
  });

  it('fails loud on a blank id rather than writing to a bad path', async () => {
    await expect(updateKinfolkProfile('  ', patch())).rejects.toThrow(/requires a kinfolk id/);
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it('propagates a rejected write', async () => {
    updateDoc.mockRejectedValue(new Error('permission-denied'));
    await expect(updateKinfolkProfile('kf1', patch())).rejects.toThrow('permission-denied');
  });
});

// #2161: archive and restore go through the owner-only `setKinfolkArchived`
// callable, which writes the fields and the Activity Log line. No direct write.
describe('archiveKinfolk (#2161)', () => {
  it('archives through setKinfolkArchived with the trimmed reason, never a direct write', async () => {
    const result = { ok: true, archived: true, status: 'archived', changed: true };
    call.mockResolvedValue(result);
    await expect(archiveKinfolk(' kf1 ', '  moved away  ')).resolves.toEqual(result);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('setKinfolkArchived', { kinfolkId: 'kf1', archived: true, reason: 'moved away' });
    expect(updateDoc).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('sends a blank reason, since the dialog labels it optional', async () => {
    call.mockResolvedValue({ ok: true, archived: true, status: 'archived', changed: true });
    await archiveKinfolk('kf1', '');
    expect(call).toHaveBeenCalledWith('setKinfolkArchived', { kinfolkId: 'kf1', archived: true, reason: '' });
  });

  it('a refusal reads as the owner-only sentence', async () => {
    call.mockRejectedValue(Object.assign(new Error('Admin claim required.'), { code: 'functions/permission-denied' }));
    await expect(archiveKinfolk('kf1', 'x')).rejects.toThrow(KINFOLK_ARCHIVE_OWNER_ONLY);
  });

  it('any other failure propagates unchanged', async () => {
    call.mockRejectedValue(Object.assign(new Error('The server could not be reached.'), { code: 'functions/unavailable' }));
    await expect(archiveKinfolk('kf1', 'x')).rejects.toThrow('The server could not be reached.');
  });

  it('fails loud on a blank id', async () => {
    await expect(archiveKinfolk('', 'why')).rejects.toThrow(/requires a kinfolk id/);
    expect(call).not.toHaveBeenCalled();
  });
});

describe('unarchiveKinfolk (#2161)', () => {
  it('restores through the same callable, with no reason', async () => {
    const result = { ok: true, archived: false, status: 'active', changed: true };
    call.mockResolvedValue(result);
    await expect(unarchiveKinfolk('kf1')).resolves.toEqual(result);
    expect(call).toHaveBeenCalledWith('setKinfolkArchived', { kinfolkId: 'kf1', archived: false });
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it('a refusal reads as the owner-only sentence', async () => {
    call.mockRejectedValue(Object.assign(new Error('Admin claim required.'), { code: 'permission-denied' }));
    await expect(unarchiveKinfolk('kf1')).rejects.toThrow(KINFOLK_ARCHIVE_OWNER_ONLY);
  });

  it('fails loud on a blank id', async () => {
    await expect(unarchiveKinfolk('   ')).rejects.toThrow(/requires a kinfolk id/);
    expect(call).not.toHaveBeenCalled();
  });
});

describe('kinfolkRestoredMessage (#1958)', () => {
  it('names the status the household came back as', () => {
    expect(kinfolkRestoredMessage('Dre East', 'prospect')).toBe('Dre East is restored as a Prospect.');
    expect(kinfolkRestoredMessage('Dre East', ' Inactive ')).toBe('Dre East is restored as Inactive.');
    expect(kinfolkRestoredMessage('Dre East', 'active')).toBe('Dre East is active again.');
    expect(kinfolkRestoredMessage('Dre East', '')).toBe('Dre East is active again.');
  });
});
