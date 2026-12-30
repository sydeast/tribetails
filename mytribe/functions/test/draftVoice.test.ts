import { describe, expect, it } from 'vitest';
import {
  draftVoiceFields,
  generatedCopyOf,
  OWN_WORDS_AT_FIELD,
  OWN_WORDS_BY_FIELD,
  OWN_WORDS_FIELD,
  ownWordsIn,
  TRAINS_VOICES_FIELD,
} from '../src/lib/draftVoice';

const GENERATED =
  'Hi Dana,\n\nBiscuit had a wonderful afternoon and finished every bite of dinner. ' +
  'We played fetch in the yard until the sun went down.\n\nWarmly,\nAuntie';

const OWN = 'He looked up at me like he had just won the county fair.';

describe('#2913 what the owner wrote into a draft', () => {
  it('pins the names ownWriting.js reads', () => {
    expect([OWN_WORDS_FIELD, OWN_WORDS_BY_FIELD, OWN_WORDS_AT_FIELD, TRAINS_VOICES_FIELD]).toEqual([
      'ownWords', 'ownWordsBy', 'ownWordsAtMs', 'trainsVoices',
    ]);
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

describe('#2913 the fields a send leaves on its draft', () => {
  const base = { draft: { generated_copy: GENERATED }, sent: `${GENERATED}\n${OWN}`, uid: 'owner-1', atMs: 5 };
  it('stores the choice, her words, who and when', () => {
    expect(draftVoiceFields({ ...base, requested: ['laina', 'auntie'], callerIsOwner: true })).toEqual({
      trainsVoices: ['auntie', 'laina'], ownWords: OWN, ownWordsBy: 'owner-1', ownWordsAtMs: 5,
    });
  });
  it('starts on Auntie when no choice was sent', () => {
    expect(draftVoiceFields({ ...base, requested: undefined, callerIsOwner: true })['trainsVoices']).toEqual(['auntie']);
  });
  it('an Auntie’s send leaves nothing, whatever it asked for', () => {
    expect(draftVoiceFields({ ...base, requested: ['auntie', 'laina'], callerIsOwner: false })).toEqual({});
  });
  it('with no generated copy on file nothing is taken for hers', () => {
    expect(draftVoiceFields({ ...base, draft: {}, requested: ['laina'], callerIsOwner: true })).toMatchObject({
      trainsVoices: ['laina'], ownWords: '',
    });
  });
});
