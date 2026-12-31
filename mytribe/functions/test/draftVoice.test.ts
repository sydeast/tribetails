import { describe, expect, it } from 'vitest';
import {
  draftVoiceChoice,
  DRAFT_VOICE_KIND,
  generatedCopyOf,
  ownWordsIn,
} from '../src/lib/draftVoice';

const GENERATED =
  'Hi Dana,\n\nBiscuit had a wonderful afternoon and finished every bite of dinner. ' +
  'We played fetch in the yard until the sun went down.\n\nWarmly,\nAuntie';

const OWN = 'He looked up at me like he had just won the county fair.';

describe('#2913 what the owner wrote into a draft', () => {
  it('pins the names ownWriting.js reads', () => {
    expect(DRAFT_VOICE_KIND).toBe('generated_draft');
  });
  it('a draft sent as it was generated has none of her words', () => {
    expect(ownWordsIn(GENERATED, GENERATED)).toBe('');
    expect(ownWordsIn(GENERATED, GENERATED.replace(/\n+/g, ' '))).toBe('');
  });
  it('keeps a sentence she added and nothing the generator wrote', () => {
    expect(ownWordsIn(GENERATED, GENERATED.replace('\n\nWarmly', ` ${OWN}\n\nWarmly`))).toBe(OWN);
  });
  it('a generated sentence with a word changed is still the generator’s', () => {
    expect(ownWordsIn(GENERATED, GENERATED.replace('wonderful', 'lovely'))).toBe('');
  });
  it('a draft she rewrote whole is all hers', () => {
    const mine = `${OWN}\nThen he took a nap on my left shoe and would not budge.`;
    expect(ownWordsIn(GENERATED, mine)).toBe(mine);
  });
  it('curly and straight apostrophes are the same word', () => {
    expect(ownWordsIn("He didn't want to leave the yard.", 'He didn’t want to leave the yard.')).toBe('');
  });
  it('compares with the copy the generator wrote, never the approved edit', () => {
    expect(generatedCopyOf({ generated_copy: 'first', generatedCopy: 'edited' })).toBe('first');
    expect(generatedCopyOf({ generatedCopy: 'older draft' })).toBe('older draft');
    expect(generatedCopyOf({})).toBe('');
  });
});

describe('#2950 the record a send keeps, apart from its draft', () => {
  const base = { draft: { generated_copy: GENERATED }, sent: `${GENERATED}\n${OWN}`, uid: 'owner-1', atMs: 5 };
  it('stores the choice, her words, who and when', () => {
    expect(draftVoiceChoice({ ...base, requested: ['laina', 'auntie'], callerIsOwner: true })).toEqual({
      kind: 'generated_draft', trainsVoices: ['auntie', 'laina'], ownWords: OWN, actorUid: 'owner-1', atMs: 5,
    });
  });
  it('starts on Auntie when no choice was sent', () => {
    expect(draftVoiceChoice({ ...base, requested: undefined, callerIsOwner: true })?.trainsVoices).toEqual(['auntie']);
  });
  it('an Auntie’s send keeps nothing, whatever it asked for', () => {
    expect(draftVoiceChoice({ ...base, requested: ['auntie', 'laina'], callerIsOwner: false })).toBeNull();
  });
  it('a draft sent as it was generated keeps nothing: there is nothing of hers to learn', () => {
    expect(draftVoiceChoice({ ...base, sent: GENERATED, requested: ['laina'], callerIsOwner: true })).toBeNull();
  });
  it('with no generated copy on file nothing is taken for hers', () => {
    expect(draftVoiceChoice({ ...base, draft: {}, requested: ['laina'], callerIsOwner: true })).toBeNull();
  });
});
