import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Ask Auntie's voice learns from a KinTale only when the owner alone wrote its
 * text. A draft's text is open to every staff user on purpose (#2040), so the
 * server records who else wrote it (`onKinTaleTextEdit`, `textEditorUids`).
 */

const mocks = vi.hoisted(() => ({
  authFn: vi.fn(),
  logEventFn: vi.fn(),
  getUserFn: vi.fn(),
}));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: vi.fn(), auth: mocks.authFn, getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: mocks.logEventFn }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));

import { FieldValue } from 'firebase-admin/firestore';
import {
  onKinTaleTextEditHandler,
  changedTextFields,
  textWriterOf,
  TEXT_FIELDS,
  type KinTaleTextEditEvent,
} from '../src/triggers/onKinTaleTextEdit';

const OWNER = 'owner1';
const AUNTIE = 'auntie1';
const SERVICE_ACCOUNT = 'auntieos-ttpc@appspot.gserviceaccount.com';

const DRAFT = {
  status: 'DRAFT',
  authorId: OWNER,
  title: 'Morning walk',
  bodyCopy: 'Marzipan met me at the door.',
  mediaFileIds: ['m1'],
  fieldResponses: { water: 'fresh', mood: 'happy' },
  updatedAt: '2026-12-03T10:00:00.000Z',
};

/** One document: every `update` lands on it, so a re-delivered event sees the trigger's own write. */
function makeDoc(initial: Record<string, unknown> | undefined) {
  const state: { data: Record<string, unknown> | undefined; updates: Array<Record<string, unknown>> } = {
    data: initial,
    updates: [],
  };
  const ref = {
    path: 'kin_care_reports/r1',
    update: vi.fn(async (patch: Record<string, unknown>) => {
      if (!state.data) {
        const err = new Error('no document') as Error & { code: number };
        err.code = 5;
        throw err;
      }
      state.updates.push(patch);
      const next = { ...state.data };
      for (const [k, v] of Object.entries(patch)) {
        // FieldValue.arrayUnion, applied as Firestore would.
        const union = (v as { elements?: unknown[] } | null)?.elements;
        if (Array.isArray(union)) {
          const have = Array.isArray(next[k]) ? [...(next[k] as unknown[])] : [];
          for (const e of union) if (!have.includes(e)) have.push(e);
          next[k] = have;
        } else {
          next[k] = v;
        }
      }
      state.data = next;
    }),
  };
  return { state, ref };
}

function snap(data: Record<string, unknown> | undefined, ref: unknown) {
  return { exists: data !== undefined, data: () => data, ref };
}

function event(
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
  ref: unknown,
  who: Partial<Pick<KinTaleTextEditEvent, 'authType' | 'authId'>> = {},
): KinTaleTextEditEvent {
  return {
    id: 'evt-1',
    params: { reportId: 'r1' },
    authType: 'api_key',
    authId: AUNTIE,
    data: { before: snap(before, ref), after: snap(after, ref) },
    ...who,
  } as unknown as KinTaleTextEditEvent;
}

beforeEach(() => {
  mocks.logEventFn.mockReset();
  mocks.getUserFn.mockReset().mockImplementation(async (uid: string) => {
    if (uid === OWNER) return { uid, customClaims: { admin: true } };
    if (uid === AUNTIE) return { uid, customClaims: { staffRole: 'auntie' } };
    const err = new Error('no user') as Error & { code: string };
    err.code = 'auth/user-not-found';
    throw err;
  });
  mocks.authFn.mockReset().mockReturnValue({ getUser: mocks.getUserFn });
});

describe('who wrote a KinTale\'s text is recorded when it is not the owner', () => {
  it('an Auntie editing the owner\'s draft is recorded', async () => {
    const after = { ...DRAFT, bodyCopy: 'Marzipan met me at the door and we sat in the sun.' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: AUNTIE }));
    expect(doc.ref.update).toHaveBeenCalledTimes(1);
    expect(doc.ref.update).toHaveBeenCalledWith({ textEditorUids: FieldValue.arrayUnion(AUNTIE) });
    expect(doc.state.data?.textEditorUids).toEqual([AUNTIE]);
  });

  it('the owner editing her own draft records nothing', async () => {
    const after = { ...DRAFT, bodyCopy: 'A new sentence.' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: OWNER }));
    expect(doc.ref.update).not.toHaveBeenCalled();
  });

  it('every text field counts, each on its own', async () => {
    const changes: Record<string, unknown> = {
      title: 'Evening walk',
      bodyCopy: 'Different words.',
      mediaFileIds: ['m1', 'm2'],
      fieldResponses: { water: 'refilled', mood: 'happy' },
      petMoodSelections: { k1: 'playful' },
      formValues: { notes: 'ate well' },
      keptNotes: 'Her own note.',
      keptNotesDraft: 'A note in progress.',
    };
    expect(Object.keys(changes).sort()).toEqual([...TEXT_FIELDS].sort());
    for (const [field, value] of Object.entries(changes)) {
      const after = { ...DRAFT, [field]: value };
      const doc = makeDoc(after);
      await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: AUNTIE }));
      expect(doc.ref.update, field).toHaveBeenCalledTimes(1);
    }
  });

  it('an Auntie creating a draft with text is recorded', async () => {
    const created = { ...DRAFT, authorId: AUNTIE };
    const doc = makeDoc(created);
    await onKinTaleTextEditHandler(event(undefined, created, doc.ref, { authId: AUNTIE }));
    expect(doc.state.data?.textEditorUids).toEqual([AUNTIE]);
  });

  it('a second Auntie is added beside the first, and the first is not written twice', async () => {
    mocks.getUserFn.mockImplementation(async (uid: string) => ({
      uid,
      customClaims: uid === OWNER ? { admin: true } : { staffRole: 'auntie' },
    }));
    const listed = { ...DRAFT, textEditorUids: [AUNTIE] };
    const again = { ...listed, bodyCopy: 'Edited again by the same Auntie.' };
    const doc = makeDoc(again);
    await onKinTaleTextEditHandler(event(listed, again, doc.ref, { authId: AUNTIE }));
    expect(doc.ref.update).not.toHaveBeenCalled();
    const second = { ...again, bodyCopy: 'And by another.' };
    doc.state.data = second;
    await onKinTaleTextEditHandler(event(again, second, doc.ref, { authId: 'auntie2' }));
    expect(doc.state.data?.textEditorUids).toEqual([AUNTIE, 'auntie2']);
  });
});

describe('writes that are not a person\'s edit record nothing', () => {
  it('the server\'s own write (Admin SDK: unknown, a service account id) records nothing', async () => {
    const after = { ...DRAFT, status: 'SENT', keptNotes: 'stamped by the send' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authType: 'unknown', authId: SERVICE_ACCOUNT }));
    expect(doc.ref.update).not.toHaveBeenCalled();
  });

  it('a service account, system or unauthenticated principal is never looked up', async () => {
    const after = { ...DRAFT, title: 'Backfilled title' };
    for (const authType of ['service_account', 'system', 'unauthenticated'] as const) {
      const doc = makeDoc(after);
      await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authType, authId: SERVICE_ACCOUNT }));
      expect(doc.ref.update, authType).not.toHaveBeenCalled();
    }
    expect(mocks.getUserFn).not.toHaveBeenCalled();
  });

  it('the emulator\'s fake principal records nothing', async () => {
    const after = { ...DRAFT, bodyCopy: 'Changed.' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authType: 'unknown', authId: 'fake-auth-id@gmail.com' }));
    expect(doc.ref.update).not.toHaveBeenCalled();
  });

  it('a write with no principal id records nothing', async () => {
    const after = { ...DRAFT, bodyCopy: 'Changed.' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authType: 'unknown', authId: undefined }));
    expect(doc.ref.update).not.toHaveBeenCalled();
  });

  it('an Auntie\'s write that changes no text field records nothing, and looks nobody up', async () => {
    const after = { ...DRAFT, updatedAt: '2026-12-03T11:00:00.000Z', gpsSummary: { miles: 1 }, triageStatus: 'ok' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: AUNTIE }));
    expect(doc.ref.update).not.toHaveBeenCalled();
    expect(mocks.getUserFn).not.toHaveBeenCalled();
  });

  it('a map read back with its keys in another order is no change', async () => {
    const reordered = { ...DRAFT, fieldResponses: { mood: 'happy', water: 'fresh' } };
    expect(changedTextFields(DRAFT, reordered)).toEqual([]);
  });

  it('a delete records nothing', async () => {
    const doc = makeDoc(undefined);
    await onKinTaleTextEditHandler(event(DRAFT, undefined, doc.ref, { authId: AUNTIE }));
    expect(doc.ref.update).not.toHaveBeenCalled();
  });
});

describe('the trigger\'s own write does not set it off again', () => {
  it('the event its write causes stops at the text check', async () => {
    const after = { ...DRAFT, bodyCopy: 'An Auntie\'s sentence.' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: AUNTIE }));
    expect(doc.ref.update).toHaveBeenCalledTimes(1);
    const stamped = doc.state.data!;
    expect(changedTextFields(after, stamped)).toEqual([]);
    mocks.getUserFn.mockClear();
    // The write's own event, as production delivers it: an Admin SDK principal.
    await onKinTaleTextEditHandler(event(after, stamped, doc.ref, { authType: 'unknown', authId: SERVICE_ACCOUNT }));
    // And as if it arrived carrying the Auntie's identity: still stops.
    await onKinTaleTextEditHandler(event(after, stamped, doc.ref, { authId: AUNTIE }));
    expect(doc.ref.update).toHaveBeenCalledTimes(1);
    expect(mocks.getUserFn).not.toHaveBeenCalled();
    expect(doc.state.data?.textEditorUids).toEqual([AUNTIE]);
  });
});

describe('when the writer cannot be looked up', () => {
  it('a failed lookup still records the uid; the voice checks every uid again when it reads', async () => {
    mocks.getUserFn.mockRejectedValue(Object.assign(new Error('unavailable'), { code: 'auth/internal-error' }));
    const after = { ...DRAFT, bodyCopy: 'Changed.' };
    const doc = makeDoc(after);
    await onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: AUNTIE }));
    expect(doc.state.data?.textEditorUids).toEqual([AUNTIE]);
  });

  it('the verdicts', async () => {
    await expect(textWriterOf({ authType: 'api_key', authId: OWNER })).resolves.toMatchObject({ verdict: 'owner' });
    await expect(textWriterOf({ authType: 'api_key', authId: AUNTIE })).resolves.toMatchObject({ verdict: 'editor', uid: AUNTIE });
    // A future `app_user` (the CloudEvents name for an end user) reads the same.
    await expect(textWriterOf({ authType: 'app_user' as never, authId: AUNTIE })).resolves.toMatchObject({ verdict: 'editor' });
    await expect(textWriterOf({ authType: 'unknown', authId: SERVICE_ACCOUNT })).resolves.toMatchObject({ verdict: 'not-a-person', uid: null });
    await expect(textWriterOf({ authType: 'api_key', authId: '  ' })).resolves.toMatchObject({ verdict: 'not-a-person' });
  });

  it('a tale deleted before the write lands is not brought back', async () => {
    const after = { ...DRAFT, bodyCopy: 'Changed.' };
    const doc = makeDoc(after);
    doc.state.data = undefined;
    await expect(onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: AUNTIE }))).resolves.toBeUndefined();
    expect(doc.state.data).toBeUndefined();
  });

  it('any other failed write throws, so the fault is reported', async () => {
    const after = { ...DRAFT, bodyCopy: 'Changed.' };
    const doc = makeDoc(after);
    doc.ref.update.mockRejectedValueOnce(Object.assign(new Error('deadline'), { code: 4 }));
    await expect(onKinTaleTextEditHandler(event(DRAFT, after, doc.ref, { authId: AUNTIE }))).rejects.toThrow('deadline');
  });
});
