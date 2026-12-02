import { describe, expect, it } from 'vitest';
import { NOTIFICATION_CATALOG } from '../src/notifications/catalog';
/**
 * #1317: the notification settings screen prints `label` and `description` for
 * every key whose audiences include the kinfolk stream. Those strings are read
 * by households, so they must not name vendors or describe plumbing.
 */
describe('household-visible notification copy', () => {
  const VENDOR_OR_PLUMBING = /smtp2go|twilio|stripe|sendgrid|firebase|cloudinary|mapbox|server-side|callable|webhook/i;
  const kinfolkDefs = Object.values(NOTIFICATION_CATALOG).filter((d) => d.audiences.kinfolk);
  it('covers a real set of keys', () => {
    expect(kinfolkDefs.length).toBeGreaterThan(20);
  });
  it.each(kinfolkDefs.map((d) => [d.key, d.label, d.description]))(
    '%s names no vendor and no plumbing',
    (_key, label, description) => {
      expect(`${label} ${description}`).not.toMatch(VENDOR_OR_PLUMBING);
    },
  );

  // #1359: `description` is the operator's text and also feeds the admin matrix.
  // The household reads `householdDescription`, written to them.
  describe('householdDescription', () => {
    const OPERATOR_VOICE = /\bkinfolk\b|\bkinfolk\/|\bthe household\b|debounce|digest|trailing|\bdefault\b|\d+\s*-?\s*(min|minutes|hours?)\b|\bdetected\b/i;
    it.each(kinfolkDefs.map((d) => [d.key, d.label, d.householdDescription]))(
      '%s has household copy in the household\'s voice',
      (_key, label, household) => {
        expect(typeof household).toBe('string');
        const text = String(household).trim();
        expect(text.length).toBeGreaterThan(10);
        expect(text.toLowerCase()).not.toBe(String(label).toLowerCase());
        expect(text).not.toMatch(VENDOR_OR_PLUMBING);
        expect(text).not.toMatch(OPERATOR_VOICE);
      },
    );
    // #1372: the title is household copy too. Same voice rules, and a title that
    // is just the operator's `label` must be a deliberate choice, not an omission.
    it.each(kinfolkDefs.map((d) => [d.key, d.householdTitle]))(
      '%s has a household title in the household\'s voice',
      (_key, title) => {
        expect(typeof title).toBe('string');
        const text = String(title).trim();
        expect(text.length).toBeGreaterThan(5);
        expect(text).not.toMatch(VENDOR_OR_PLUMBING);
        expect(text).not.toMatch(OPERATOR_VOICE);
        // `{business}` is the settings-name placeholder (#1381), not the word.
        expect(text.replace(/\{[Bb]usiness('s)?\}/g, '')).not.toMatch(/\bthe office\b|\bbusiness\b/i);
      },
    );
    // #1929: a description that only restates its title ("Your booking is
    // confirmed" / "When your KinCare booking is confirmed.") tells the
    // household nothing. Every one adds words of its own; the seven the
    // 2026-11-10 walk listed add at least four.
    const STOP = new Set(
      'a an the of your you yours when is was were are get gets for to in on or and been has have it its this that with by from one new more any be if can do not no out so up as at all kincare'.split(' '),
    );
    const words = (t: string) =>
      (t.toLowerCase().replace(/\{business('s)?\}/g, '').match(/[a-z]+/g) ?? []).filter((w) => !STOP.has(w));
    const newWords = (d: (typeof kinfolkDefs)[number]) => {
      const title = new Set(words(d.householdTitle ?? d.label));
      return [...new Set(words(d.householdDescription ?? ''))].filter((w) => !title.has(w));
    };
    it.each(kinfolkDefs.map((d) => [d.key, d]))('%s: the description adds to its title', (_key, d) => {
      expect(newWords(d).length).toBeGreaterThanOrEqual(2);
    });
    it.each([
      'kincare.booking.confirm',
      'kincare.booking.cancel',
      'invoice.new',
      'invoice.updated',
      'invoice.receipt',
      'profile.updated',
      'pets.updated',
    ])('#1929: %s says more than its title', (key) => {
      expect(newWords(NOTIFICATION_CATALOG[key]).length).toBeGreaterThanOrEqual(4);
    });
    it('leaves the operator label alone for the admin matrix', () => {
      expect(NOTIFICATION_CATALOG['quote.accepted'].label).toBe('Kinfolk accepted a quote');
      expect(NOTIFICATION_CATALOG['quote.accepted'].householdTitle).toBe('A quote was accepted');
    });
    it('leaves the operator text alone for the admin matrix', () => {
      expect(NOTIFICATION_CATALOG['kincare.changed'].description).toBe(
        'Kinfolk/Auntie updated, deleted, or requested changes to KinCare.',
      );
    });
  });

  // #1926: the booking and the portal spell it "cancelled"; the notice did not.
  it.each(Object.values(NOTIFICATION_CATALOG).map((d) => [d.key, d]))('%s spells cancelled with two Ls', (_key, d) => {
    expect(`${d.label} ${d.description} ${d.householdTitle ?? ''} ${d.householdDescription ?? ''}`).not.toMatch(/\bcancel(ed|ing)\b/i);
  });
  // #1916: the operator text never carries a fixed business name; the setting names it.
  it.each(Object.values(NOTIFICATION_CATALOG).map((d) => [d.key, d]))('%s names no fixed business', (_key, d) => {
    expect(`${d.label} ${d.description}`).not.toMatch(/tribe ?tails/i);
  });
  // #1886: the brand word is Kin. The admin matrix, Template Routing and the
  // portal's notices all print these, and "Pets updated or added" was on all three.
  it.each(Object.values(NOTIFICATION_CATALOG).map((d) => [d.key, d.label, d.description]))(
    '%s says Kin, never pet',
    (_key, label, description) => {
      expect(`${label} ${description}`).not.toMatch(/\bpets?\b/i);
    },
  );
});
