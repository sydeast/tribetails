import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom has no layout or media queries, so this reads the rules that size the row.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'KinfolkProfileFeeds.css'), 'utf8');
const phoneAt = css.indexOf('@media (max-width: 720px)');
const phone = css.slice(phoneAt);
const rule = (sheet: string, selector: string) => {
  const at = sheet.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return sheet.slice(at, sheet.indexOf('}', at));
};

describe('Upcoming KinCare row at phone width (#2045)', () => {
  it('has a phone-width rule, so the desktop row is untouched', () => {
    expect(phoneAt).toBeGreaterThanOrEqual(0);
    expect(css.slice(0, phoneAt)).not.toMatch(/\.kfeed__row--visit \{[^}]*flex-wrap/);
  });

  it('wraps the row instead of squeezing the KinCare chip', () => {
    expect(rule(phone, '.kfeed__row--visit')).toMatch(/flex-wrap: wrap/);
  });

  it('keeps the chip at its own width, never narrower than its words', () => {
    const chip = rule(phone, '.kfeed__row--visit .den-pill');
    expect(chip).toMatch(/flex: 0 0 auto/);
    expect(chip).toMatch(/max-width: 100%/);
  });
});
