import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_CATALOG } from '../src/notifications/catalog';
import { CATEGORY_DESCRIPTORS } from '../src/notifications/getNotificationCatalog';
import { householdTermsWords, invoiceTermsDefs } from '../src/lib/invoiceTerms';
import { SERVICE_FALLBACK_WORD } from '../src/notifications/enrichTemplateData';
import { deleteRefusalMessage } from '../src/portal/kinWrites';
import { formatCompanyHolidayConflictMessage } from '../src/lib/companyHolidayConflict';

/**
 * #2920 (a regression of #1825). What the portal shows a household comes from
 * two places: its own source, and these functions. A household reads KinCare,
 * Kin, Kinfolk, KinTale, Auntie and Tribe. Never visit, pet, client or sitter,
 * and never she, her or his for an Auntie or a Kinfolk.
 *
 * The portal web and Android have their own tests for their own strings
 * (`householdWords.test.ts`, `HouseholdWordsTest`). This one covers what the
 * server sends: the notification settings catalog and its category titles,
 * the terms sentence on an invoice, the sentences a refused request carries,
 * and the words a notice falls back to.
 *
 * Out of reach of this test, on purpose: the office's own copy (`label` and
 * `description` on a catalog key, admin messages) and the notification
 * templates, which are other batches' files.
 */
const BANNED = /\b(visits?|pets?|clients?|sitters?|she|her|hers|his|him)\b/i;

describe('household words from the server (#2920)', () => {
  const kinfolkDefs = Object.values(NOTIFICATION_CATALOG).filter((d) => d.audiences.kinfolk);

  it.each(kinfolkDefs.map((d) => [d.key, d]))('%s: the household title and description', (_key, d) => {
    expect(d.householdTitle ?? '').not.toMatch(BANNED);
    expect(d.householdDescription ?? '').not.toMatch(BANNED);
  });

  it.each(kinfolkDefs.filter((d) => !d.householdTitle).map((d) => [d.key, d.label]))(
    '%s: no household title, so the office label is shown and must be clean too',
    (_key, label) => {
      expect(String(label)).not.toMatch(BANNED);
    },
  );

  it.each(Object.values(CATEGORY_DESCRIPTORS).map((c) => [c.id, c]))('category %s: title and description', (_id, c) => {
    expect(c.title).not.toMatch(BANNED);
    expect(c.description).not.toMatch(BANNED);
  });

  it('names the first category KinCare Updates, as the walk asked', () => {
    expect(CATEGORY_DESCRIPTORS['visit']?.title).toBe('KinCare Updates');
  });

  it('every payment-terms sentence on a new invoice is clean, and says KinCare session', () => {
    for (const def of invoiceTermsDefs()) {
      expect(def.words).not.toMatch(BANNED);
    }
    expect(invoiceTermsDefs().find((d) => d.code === 'net_3_after_last_visit')?.words).toBe(
      'Due 3 days after the last KinCare session',
    );
  });

  it('an invoice stored before the change reads the same way', () => {
    expect(householdTermsWords('Due 3 days after the last visit')).toBe('Due 3 days after the last KinCare session');
    expect(householdTermsWords('Due 7 days before the first visit')).toBe('Due 7 days before the first KinCare session');
    expect(householdTermsWords('Due on receipt')).toBe('Due on receipt');
    expect(householdTermsWords(null)).toBeNull();
  });

  it('the word a notice falls back to for an unnamed service is clean', () => {
    expect(SERVICE_FALLBACK_WORD).not.toMatch(BANNED);
  });

  it('the sentence for a Kin that cannot be removed is clean', () => {
    expect(deleteRefusalMessage('Rex', ['visits', 'tales', 'photos', 'records'])).not.toMatch(BANNED);
  });

  it('the closed-date sentence is clean', () => {
    expect(
      formatCompanyHolidayConflictMessage([{ visitIndex: 0, dateIso: '2026-11-26', holidayName: 'Thanksgiving' } as never]),
    ).not.toMatch(BANNED);
  });

  describe('a refusal the portal can print', () => {
    const dir = resolve(__dirname, '../src/portal');
    /** The message argument of every `new HttpsError(code, <message>)` call. */
    function messages(src: string): string[] {
      const out: string[] = [];
      for (const m of src.matchAll(/HttpsError\(\s*'[\w-]+',\s*(['"`])/g)) {
        const quote = m[1]!;
        let i = (m.index ?? 0) + m[0].length;
        let text = '';
        while (i < src.length && src[i] !== quote) {
          if (src[i] === '\\') i++;
          text += src[i] ?? '';
          i++;
        }
        out.push(text.replace(/\$\{[^}]*\}/g, ' '));
      }
      return out;
    }

    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));

    it('reads a real set of files', () => {
      expect(files.length).toBeGreaterThan(20);
      expect(messages(`throw new HttpsError('not-found', 'Visit not found.')`)).toEqual(['Visit not found.']);
    });

    it('says no visit, pet, client or sitter in any message', () => {
      const offenders: string[] = [];
      for (const f of files) {
        for (const text of messages(readFileSync(join(dir, f), 'utf8'))) {
          if (BANNED.test(text)) offenders.push(`${f}: ${text.slice(0, 100)}`);
        }
      }
      expect(offenders).toEqual([]);
    });
  });
});
