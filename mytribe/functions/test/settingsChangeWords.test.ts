import { describe, it, expect } from 'vitest';
import { changeLine, settingsChangeSummary, SETTING_WORDS } from '../src/lib/settingsChangeWords';

/**
 * #1982: a Settings save on the Activity Log reads in the Settings screen's
 * words, with before and after for a switch, a number or a choice, and never
 * a stored key, contact detail, payment detail or price.
 */
describe('changeLine', () => {
  it('a number reads before and after with its unit', () => {
    expect(changeLine('travelBufferMinutes', 30, 31)).toBe('Travel buffer: 30 to 31 minutes');
    expect(changeLine('saveRoutesForDays', 30, 31)).toBe('Keep visit routes for: 30 to 31 days');
    expect(changeLine('travelBufferMinutes', undefined, 45)).toBe('Travel buffer set to 45 minutes');
  });

  it('a switch reads on and off, an absent switch as off', () => {
    expect(changeLine('enableGPSTrackingForAllVisits', false, true)).toBe('Track visits by GPS: off to on');
    expect(changeLine('kinTaleRequired', undefined, true)).toBe('KinTale required: off to on');
  });

  it('a choice reads as words, a time zone keeps its casing', () => {
    expect(changeLine('defaultCalendarView', 'week', 'month')).toBe('Calendar opens on: week to month');
    expect(changeLine('timeZone', 'America/Chicago', 'America/Los_Angeles')).toBe(
      'Business time zone: America/Chicago to America/Los Angeles',
    );
  });

  it('free text, payment details, prices and lists are named as changed, never shown', () => {
    expect(changeLine('businessEmail', 'old@tribetails.com', 'e2e-admin@tribetails.com')).toBe('Email changed');
    expect(changeLine('businessPhone', '(555) 555-0100', '(555) 555-0101')).toBe('Phone changed');
    expect(changeLine('venmoHandle', '@a', '@b')).toBe('Venmo handle changed');
    expect(changeLine('serviceRates', { Walk: '25' }, { Walk: '30' })).toBe('KinCare types and rates changed');
    expect(changeLine('businessHours', {}, { Monday: '09:00-17:00' })).toBe('Business hours changed');
  });

  it('a field not in the table reads "Another setting changed", never its stored key', () => {
    expect(changeLine('someFutureField', 1, 2)).toBe('Another setting changed');
  });

  it('a value that cannot be read as its kind falls back to changed', () => {
    expect(changeLine('travelBufferMinutes', 30, 'abc')).toBe('Travel buffer changed');
  });

  it('every label is plain words: no stored key, no em dash', () => {
    for (const [key, words] of Object.entries(SETTING_WORDS)) {
      expect(words.label).not.toBe(key);
      // Starts with a capital (a stored key starts lower-case) and has no em dash.
      expect(words.label).toMatch(/^[A-Z]/);
      expect(words.label).not.toContain('\u2014');
    }
  });
});

describe('settingsChangeSummary', () => {
  it('one change is the whole sentence, with its section', () => {
    expect(settingsChangeSummary({ travelBufferMinutes: 30 }, { travelBufferMinutes: 31 })).toEqual({
      description: 'Booking rules: Travel buffer: 30 to 31 minutes',
      sections: ['Booking rules'],
      changed: ['Travel buffer: 30 to 31 minutes'],
    });
  });

  it('two saves in two sections make two different rows', () => {
    const a = settingsChangeSummary({ travelBufferMinutes: 30 }, { travelBufferMinutes: 31 }).description;
    const b = settingsChangeSummary({ saveRoutesForDays: 30 }, { saveRoutesForDays: 31 }).description;
    expect(a).not.toBe(b);
    expect(b).toBe('Visits and tracking: Keep visit routes for: 30 to 31 days');
  });

  it('several changes give the count and the names, in Settings order', () => {
    const s = settingsChangeSummary(
      { businessAddress: 'x', timeZone: 'America/Chicago' },
      { timeZone: 'America/Denver', businessAddress: 'y', kinTaleRequired: true },
    );
    expect(s.description).toBe('Business profile, Visits and tracking: 3 settings changed (Address, Business time zone, KinTale required)');
    expect(s.changed).toEqual(['Address changed', 'Business time zone: America/Chicago to America/Denver', 'KinTale required: off to on']);
    expect(JSON.stringify(s)).not.toMatch(/businessAddress|kinTaleRequired/);
  });
});
