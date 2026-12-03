import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_TRAINS_VOICES,
  OUTSIDE_TRAINS_VOICES,
  SendTrainsVoicesArg,
  TrainsVoicesArg,
  VOICE_AUNTIE,
  VOICE_LAINA,
  nameWordsOfRecipient,
  phoneForms,
  trainsVoicesFor,
  trainsVoicesForSend,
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

// Ruling 2026-12-03: outside the tribe, no choice teaches no voice.
describe('trainsVoicesForSend', () => {
  const household = async () => true;
  const outside = async () => false;

  it("keeps the owner's explicit choice, none included, without reading the roster", async () => {
    let asked = false;
    const ask = async () => {
      asked = true;
      return true;
    };
    expect(await trainsVoicesForSend([], true, ask)).toEqual([]);
    expect(await trainsVoicesForSend(['auntie'], true, ask)).toEqual(['auntie']);
    expect(await trainsVoicesForSend(['laina', 'auntie'], true, ask)).toEqual(['auntie', 'laina']);
    expect(asked).toBe(false);
  });

  it('with no choice, a household send teaches Auntie and an outside send teaches nothing', async () => {
    expect(await trainsVoicesForSend(undefined, true, household)).toEqual(['auntie']);
    expect(await trainsVoicesForSend(undefined, true, outside)).toEqual([]);
    expect(OUTSIDE_TRAINS_VOICES).toEqual([]);
  });

  it("ignores anyone else's choice: Auntie to a household, nothing outside", async () => {
    expect(await trainsVoicesForSend(['laina'], false, household)).toEqual(['auntie']);
    expect(await trainsVoicesForSend(['laina'], false, outside)).toEqual([]);
  });
});

describe('phoneForms', () => {
  it('covers the shapes a US number is saved in on a household', () => {
    const forms = phoneForms('+14155552671', '415.555.2671');
    for (const f of ['+14155552671', '4155552671', '14155552671', '(415) 555-2671', '415-555-2671', '415.555.2671']) {
      expect(forms).toContain(f);
    }
    expect(forms.length).toBeLessThanOrEqual(30);
  });
});

describe('SendTrainsVoicesArg', () => {
  it('takes none, one voice or both, and refuses an unknown voice', () => {
    expect(SendTrainsVoicesArg.parse(undefined)).toBeUndefined();
    expect(SendTrainsVoicesArg.parse([])).toEqual([]);
    expect(SendTrainsVoicesArg.parse(['auntie', 'laina'])).toEqual(['auntie', 'laina']);
    expect(() => SendTrainsVoicesArg.parse(['someone'])).toThrow();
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

  it('ownWriting.js reads an empty list as no voice', () => {
    const reader = readFileSync(join(__dirname, '../../../auntieos-admin/web/functions/ownWriting.js'), 'utf8');
    expect(reader).toMatch(/row\.trainsVoices\.length === 0\) return NO_VOICE;/);
  });
});
