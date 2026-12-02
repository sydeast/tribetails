import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_TRAINS_VOICES,
  TrainsVoicesArg,
  VOICE_AUNTIE,
  VOICE_LAINA,
  nameWordsOfRecipient,
  trainsVoicesFor,
} from '../src/lib/voiceTraining';

// #2725 ruling 2026-12-01: each send the owner writes teaches Auntie, LAINA or both.
describe('trainsVoicesFor', () => {
  it('teaches Auntie when no choice is made, as every send did before', () => {
    expect(trainsVoicesFor(undefined, true)).toEqual(['auntie']);
    expect(trainsVoicesFor([], true)).toEqual(['auntie']);
    expect(DEFAULT_TRAINS_VOICES).toEqual(['auntie']);
  });

  it("keeps the owner's choice: LAINA alone, or both, in one order however it was sent", () => {
    expect(trainsVoicesFor(['laina'], true)).toEqual(['laina']);
    expect(trainsVoicesFor(['laina', 'auntie'], true)).toEqual(['auntie', 'laina']);
    expect(trainsVoicesFor(['auntie', 'auntie'], true)).toEqual(['auntie']);
  });

  it("never lets anyone but the owner teach LAINA: an Auntie's send teaches Auntie", () => {
    expect(trainsVoicesFor(['laina'], false)).toEqual(['auntie']);
    expect(trainsVoicesFor(['auntie', 'laina'], false)).toEqual(['auntie']);
  });
});

describe('TrainsVoicesArg', () => {
  it('takes one voice or both and refuses none or an unknown voice', () => {
    expect(TrainsVoicesArg.parse(undefined)).toBeUndefined();
    expect(TrainsVoicesArg.parse(['laina'])).toEqual(['laina']);
    expect(() => TrainsVoicesArg.parse([])).toThrow();
    expect(() => TrainsVoicesArg.parse(['someone'])).toThrow();
    expect(() => TrainsVoicesArg.parse('laina')).toThrow();
  });
});

describe('nameWordsOfRecipient', () => {
  it("takes the words of an address's local part that may be a name", () => {
    expect(nameWordsOfRecipient('email', 'robin.ashe@hanasamku.com')).toEqual(['robin', 'ashe']);
    expect(nameWordsOfRecipient('email', 'Robin_Ashe42@hanasamku.com')).toEqual(['robin', 'ashe']);
  });

  it('leaves out mailbox words and single letters, and a phone carries none', () => {
    expect(nameWordsOfRecipient('email', 'info@hanasamku.com')).toEqual([]);
    expect(nameWordsOfRecipient('email', 'r.k@hanasamku.com')).toEqual([]);
    expect(nameWordsOfRecipient('email', 'catch@hanasamku.com')).toEqual(['catch']);
    expect(nameWordsOfRecipient('sms', '+14155552671')).toEqual([]);
  });
});

describe('the literals the voice reader shares', () => {
  it('ownWriting.js reads the same two voice names', () => {
    expect([VOICE_AUNTIE, VOICE_LAINA]).toEqual(['auntie', 'laina']);
    const reader = readFileSync(join(__dirname, '../../../auntieos-admin/web/functions/ownWriting.js'), 'utf8');
    expect(reader).toMatch(/const VOICE_AUNTIE = 'auntie';/);
    expect(reader).toMatch(/const VOICE_LAINA = 'laina';/);
  });
});
