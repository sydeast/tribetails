import { describe, it, expect, vi, beforeEach } from 'vitest';

const { addDoc, setDoc, doc, getDoc, collection, writeBatch, arrayUnion, increment } = vi.hoisted(() => ({
  addDoc: vi.fn(),
  getDoc: vi.fn(),
  setDoc: vi.fn(),
  doc: vi.fn(() => 'docRef'),
  collection: vi.fn(() => 'collRef'),
  writeBatch: vi.fn(),
  arrayUnion: vi.fn((v: unknown) => ({ __op: 'arrayUnion', v })),
  increment: vi.fn((n: number) => ({ __op: 'increment', n })),
}));
vi.mock('firebase/firestore', () => ({ addDoc, setDoc, doc, getDoc, collection, writeBatch, arrayUnion, increment }));
vi.mock('../lib/firebase', () => ({ db: {} }));
// #2123: mocked only so a test can prove a send never calls it.
const { transitionBookingStatus } = vi.hoisted(() => ({ transitionBookingStatus: vi.fn() }));
vi.mock('./bookingsWrite', () => ({ transitionBookingStatus }));

const { getAuthState } = vi.hoisted(() => ({ getAuthState: vi.fn() }));
vi.mock('../lib/auth', () => ({ getAuthState }));
// #2058: the send is the `sendKinTaleReport` callable.
const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../lib/fns', () => ({ call }));

import {
  saveKinTaleDraft,
  sendKinTale,
  hasKinTaleContent,
  changedDraftFields,
  type KinTaleDraft,
} from './kinTalesWrite';

function draft(over: Partial<KinTaleDraft> = {}): KinTaleDraft {
  return {
    sessionId: 'sess1',
    kinfolkId: 'kf1',
    kinfolkName: 'The Alvarez Household',
    kinIds: ['pet1'],
    serviceType: 'Dog Walk',
    visitDate: '2026-07-16T18:00:00.000Z',
    arrivedAt: '2026-07-16T18:05:00.000Z',
    title: '',
    titleGeneratedByAi: false,
    bodyCopy: '',
    mediaFileIds: [],
    templateId: '',
    fieldResponses: {},
    ...over,
  };
}

beforeEach(() => {
  addDoc.mockReset();
  setDoc.mockReset();
  doc.mockReset().mockReturnValue('docRef');
  getDoc.mockReset();
  transitionBookingStatus.mockReset();
  collection.mockReset().mockReturnValue('collRef');
  writeBatch.mockReset();
  call.mockReset().mockResolvedValue({ ok: true, reportId: 'r1', alreadySent: false });
  arrayUnion.mockClear();
  increment.mockClear();
  getAuthState.mockReset().mockReturnValue({
    status: 'signedIn',
    user: { uid: 'u1', displayName: 'Pat Auntie' },
  });
});

describe('Kin mood on a draft (#2051)', () => {
  it('a picked mood is content worth saving', () => {
    expect(hasKinTaleContent(draft({ petMoodSelections: { pet1: 'happy' } }))).toBe(true);
    expect(hasKinTaleContent(draft({ petMoodSelections: {} }))).toBe(false);
  });
  it('an update sends only the Kin whose mood changed', () => {
    const loaded = draft({ _id: 'r1', petMoodSelections: { pet1: 'happy', pet2: 'calm' } });
    const edited = { ...loaded, petMoodSelections: { pet1: 'happy', pet2: 'playful' } };
    expect(changedDraftFields(loaded, edited)).toEqual({ petMoodSelections: { pet2: 'playful' } });
    expect(changedDraftFields(loaded, loaded)).toEqual({});
  });
  it('a draft that never had a mood writes none', () => {
    const loaded = draft({ _id: 'r1' });
    expect(changedDraftFields(loaded, { ...loaded, title: 'Hi' })).toEqual({ title: 'Hi' });
  });
});
describe('hasKinTaleContent', () => {
  it('is false for a wholly blank draft', () => {
    expect(hasKinTaleContent(draft())).toBe(false);
  });

  it('is true once title, bodyCopy, or media has content', () => {
    expect(hasKinTaleContent(draft({ title: 'A great walk' }))).toBe(true);
    expect(hasKinTaleContent(draft({ bodyCopy: 'We had fun at the park.' }))).toBe(true);
    expect(hasKinTaleContent(draft({ mediaFileIds: ['m1'] }))).toBe(true);
  });

  it('whitespace-only title/body does not count as content', () => {
    expect(hasKinTaleContent(draft({ title: '   ', bodyCopy: '\n\t' }))).toBe(false);
  });
});

describe('saveKinTaleDraft', () => {
  it('skips the round-trip for a still-blank new draft, no ghost row in Firestore', async () => {
    const result = await saveKinTaleDraft(draft());
    expect(result).toBeNull();
    expect(addDoc).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('creates via addDoc, stamping author + createdAt/updatedAt, once the draft has content', async () => {
    addDoc.mockResolvedValue({ id: 'newReport1' });
    const result = await saveKinTaleDraft(draft({ bodyCopy: 'Great visit today.' }));

    expect(result).toBe('newReport1');
    expect(addDoc).toHaveBeenCalledTimes(1);
    const [collRef, payload] = addDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(collRef).toBe('collRef');
    expect(payload).toMatchObject({
      status: 'DRAFT',
      sentAt: '',
      sentVia: '',
      bodyCopy: 'Great visit today.',
      authorId: 'u1',
      authorDisplayName: 'Pat Auntie',
    });
    expect(typeof payload.createdAt).toBe('string');
    expect(payload.createdAt).toBe(payload.updatedAt);
  });

  it('falls back to "Auntie" when the signed-in admin has no display name (the wasm fallback)', async () => {
    getAuthState.mockReturnValue({ status: 'signedIn', user: { uid: 'u1', displayName: '' } });
    addDoc.mockResolvedValue({ id: 'r2' });
    await saveKinTaleDraft(draft({ title: 'Hi there' }));
    const [, payload] = addDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(payload.authorDisplayName).toBe('Auntie');
  });

  it('stamps a blank authorId when no admin is signed in, never a fabricated uid', async () => {
    getAuthState.mockReturnValue({ status: 'signedOut' });
    addDoc.mockResolvedValue({ id: 'r3' });
    await saveKinTaleDraft(draft({ title: 'Hi there' }));
    const [, payload] = addDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(payload.authorId).toBe('');
  });

  it('updates an existing draft via a MERGE setDoc, never a full overwrite that could wipe untracked fields', async () => {
    setDoc.mockResolvedValue(undefined);
    const result = await saveKinTaleDraft(
      draft({ _id: 'existing1', title: 'Updated headline' }),
      draft({ _id: 'existing1', title: 'Old headline' }),
    );

    expect(result).toBe('existing1');
    expect(setDoc).toHaveBeenCalledTimes(1);
    const [ref, payload, opts] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>, Record<string, unknown>];
    expect(ref).toBe('docRef');
    expect(payload).toMatchObject({ title: 'Updated headline' });
    expect(opts).toEqual({ merge: true });
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('an update never re-stamps author/createdAt (only updatedAt)', async () => {
    setDoc.mockResolvedValue(undefined);
    await saveKinTaleDraft(draft({ _id: 'existing1', bodyCopy: 'edit' }), draft({ _id: 'existing1', bodyCopy: 'x' }));
    const [, payload] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(payload).not.toHaveProperty('authorId');
    expect(payload).not.toHaveProperty('createdAt');
    expect(typeof payload.updatedAt).toBe('string');
  });

  it('#994: an update sends only the fields that changed since load', async () => {
    // Every editable field used to go out on every save, so a field another
    // client changed after this screen read the draft went back to the old value.
    setDoc.mockResolvedValue(undefined);
    const loaded = draft({ _id: 'existing1', title: 'A walk', bodyCopy: 'Short.' });
    await saveKinTaleDraft({ ...loaded, bodyCopy: 'A long, good walk.' }, loaded);
    const [, payload] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(Object.keys(payload).sort()).toEqual(['bodyCopy', 'updatedAt']);
  });

  it('#994: writes nothing when nothing changed since load', async () => {
    const loaded = draft({ _id: 'existing1', title: 'A walk' });
    expect(await saveKinTaleDraft({ ...loaded }, loaded)).toBe('existing1');
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('#994: refuses an update with no loaded draft to diff against', async () => {
    await expect(saveKinTaleDraft(draft({ _id: 'existing1', title: 'A walk' }))).rejects.toThrow(/loaded/);
    expect(setDoc).not.toHaveBeenCalled();
  });
});

describe('sendKinTale', () => {
  it('rejects a blank reportId, fail-loud', async () => {
    await expect(sendKinTale({ reportId: '', sessionId: 's1' })).rejects.toThrow(/reportId/);
  });

  it('rejects a blank sessionId, fail-loud', async () => {
    await expect(sendKinTale({ reportId: 'r1', sessionId: '' })).rejects.toThrow(/sessionId/);
  });

  it('#2058: sends through the sendKinTaleReport callable, which stamps the care tasks in the same write', async () => {
    await sendKinTale({ reportId: 'r1', sessionId: 's1' });
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('sendKinTaleReport', { reportId: 'r1', sentVia: 'pending' });
    // #2932: the voices go only when the caller names them.
    await sendKinTale({ reportId: 'r1', sessionId: 's1', trainsVoices: ['laina'] });
    expect(call).toHaveBeenLastCalledWith('sendKinTaleReport', { reportId: 'r1', sentVia: 'pending', trainsVoices: ['laina'] });
    // The client no longer writes the flip, or the visit's totals, itself.
    expect(writeBatch).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
  });
  it('a refused send rejects, and the caller can tell', async () => {
    call.mockRejectedValue(new Error('unavailable'));
    await expect(sendKinTale({ reportId: 'r1', sessionId: 's1' })).rejects.toThrow('unavailable');
  });
  it('a blank id never reaches the server', async () => {
    await expect(sendKinTale({ reportId: ' ', sessionId: 's1' })).rejects.toThrow(/reportId/);
    expect(call).not.toHaveBeenCalled();
  });
});
/**
 * The two fields the KinTale composer's template + checklist blocks add to the
 * document. Pinned here rather than only in the screen test, because a field
 * that fails to reach Firestore looks identical on screen to one that arrives.
 */
describe('templateId and fieldResponses reach the document', () => {
  const ticked = {
    'pet1|fed': {
      fieldKey: 'fed',
      kinId: 'pet1',
      sectionKey: '',
      boolValue: true,
      intValue: null,
      stringValue: '',
      mediaIds: [],
    },
  };
  it('counts a ticked checklist item as content on its own', () => {
    expect(hasKinTaleContent(draft({ fieldResponses: ticked }))).toBe(true);
  });
  it('does NOT count an all-unticked checklist, so unticking mints no ghost row', async () => {
    const unticked = {
      'pet1|fed': { ...ticked['pet1|fed'], boolValue: false },
    };
    expect(hasKinTaleContent(draft({ fieldResponses: unticked }))).toBe(false);
    expect(await saveKinTaleDraft(draft({ fieldResponses: unticked }))).toBeNull();
    expect(addDoc).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
  });
  it('writes both fields on CREATE', async () => {
    addDoc.mockResolvedValue({ id: 'new1' });
    await saveKinTaleDraft(draft({ title: 'A great walk', templateId: 'tpl_walk', fieldResponses: ticked }));
    const written = addDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(written['templateId']).toBe('tpl_walk');
    expect(written['fieldResponses']).toEqual(ticked);
  });
  it('writes both fields on UPDATE, still merging so untouched fields survive', async () => {
    setDoc.mockResolvedValue(undefined);
    await saveKinTaleDraft(
      draft({ _id: 'r1', title: 'A great walk', templateId: 'tpl_walk', fieldResponses: ticked }),
      draft({ _id: 'r1', title: 'A great walk' }),
    );
    const [, payload, options] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>, unknown];
    expect(payload['templateId']).toBe('tpl_walk');
    expect(payload['fieldResponses']).toEqual(ticked);
    expect(options).toEqual({ merge: true });
  });
  it('#994: an UPDATE sends only the checklist answers that changed', async () => {
    setDoc.mockResolvedValue(undefined);
    const walked = { ...ticked['pet1|fed'], fieldKey: 'walked' };
    const loaded = draft({ _id: 'r1', title: 'A great walk', fieldResponses: { ...ticked, 'pet1|walked': { ...walked, boolValue: false } } });
    const edited = { ...loaded, fieldResponses: { ...loaded.fieldResponses, 'pet1|walked': { ...walked, boolValue: true } } };
    await saveKinTaleDraft(edited, loaded);
    const [, payload] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(Object.keys(payload).sort()).toEqual(['fieldResponses', 'updatedAt']);
    expect(Object.keys(payload['fieldResponses'] as object)).toEqual(['pet1|walked']);
  });
  /** The built-in default is a blank id on the wire, never a sentinel string. */
  it('writes a blank templateId through unchanged rather than omitting it', async () => {
    addDoc.mockResolvedValue({ id: 'new1' });
    await saveKinTaleDraft(draft({ title: 'A great walk' }));
    const written = addDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(written).toHaveProperty('templateId', '');
    expect(written).toHaveProperty('fieldResponses', {});
  });
});

/**
 * #2123: a send never completes a visit any more (departure does, on the
 * server), so nothing here reads the session back or calls the callable.
 */
describe('a send does not decide completion', () => {
  it('reads nothing back and asks the server for nothing after the send', async () => {
    await sendKinTale({ reportId: 'r1', sessionId: 's1' });
    expect(getDoc).not.toHaveBeenCalled();
    expect(transitionBookingStatus).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledTimes(1);
  });
});
// #2052: the notes kept for "Back to my notes" are saved on the draft.
describe('the notes kept from before an Ask Auntie draft was taken', () => {
  it('go out in the same write as the note that replaced them, and only those fields', async () => {
    setDoc.mockResolvedValue(undefined);
    await saveKinTaleDraft(
      draft({ _id: 'r1', bodyCopy: 'The draft.', keptNotes: 'my notes', keptNotesDraft: 'The draft.' }),
      draft({ _id: 'r1', bodyCopy: 'my notes' }),
    );
    expect(setDoc).toHaveBeenCalledTimes(1);
    const [, payload] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(Object.keys(payload).sort()).toEqual(['bodyCopy', 'keptNotes', 'keptNotesDraft', 'updatedAt']);
    expect(payload).toMatchObject({ bodyCopy: 'The draft.', keptNotes: 'my notes', keptNotesDraft: 'The draft.' });
  });
  it('are cleared to blank text, never null, when she goes back to them', async () => {
    setDoc.mockResolvedValue(undefined);
    await saveKinTaleDraft(
      draft({ _id: 'r1', bodyCopy: 'my notes', keptNotes: '', keptNotesDraft: '' }),
      draft({ _id: 'r1', bodyCopy: 'The draft.', keptNotes: 'my notes', keptNotesDraft: 'The draft.' }),
    );
    const [, payload] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(payload).toMatchObject({ bodyCopy: 'my notes', keptNotes: '', keptNotesDraft: '' });
  });
  it('a draft loaded without them and saved without them writes neither', async () => {
    setDoc.mockResolvedValue(undefined);
    await saveKinTaleDraft(draft({ _id: 'r1', title: 'New' }), draft({ _id: 'r1', title: 'Old' }));
    const [, payload] = setDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(payload).not.toHaveProperty('keptNotes');
    expect(payload).not.toHaveProperty('keptNotesDraft');
  });
  it('a new draft is created with both as blank text', async () => {
    getAuthState.mockReturnValue({ status: 'signedIn', user: { uid: 'u1', displayName: 'Pat Auntie' } });
    addDoc.mockResolvedValue({ id: 'r9' });
    await saveKinTaleDraft(draft({ title: 'Hi there' }));
    const [, payload] = addDoc.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(payload).toMatchObject({ keptNotes: '', keptNotesDraft: '' });
  });
});
