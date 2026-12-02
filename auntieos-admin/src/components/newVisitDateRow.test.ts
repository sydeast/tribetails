import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom has no layout or media queries, so this reads the rules that size the row.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'NewVisitDialog.css'), 'utf8');
const phoneAt = css.indexOf('@media (max-width: 720px)');
const desktop = css.slice(0, phoneAt);
const phone = css.slice(phoneAt);
const rule = (sheet: string, selector: string) => {
  const at = sheet.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return sheet.slice(at, sheet.indexOf('}', at));
};

describe('New visit Date, Start, Minutes row (#2047)', () => {
  it('has a phone-width rule', () => {
    expect(phoneAt).toBeGreaterThanOrEqual(0);
  });

  it('at phone width wraps, and the Date box takes a whole line', () => {
    expect(rule(phone, '.new-visit__row')).toMatch(/flex-wrap: wrap/);
    expect(rule(phone, '.new-visit__row .new-visit__field:has(#new-visit-date)')).toMatch(/flex-basis: 100%/);
  });

  it('leaves the desktop row as three equal boxes on one line', () => {
    expect(rule(desktop, '.new-visit__row')).not.toMatch(/flex-wrap/);
    expect(rule(desktop, '.new-visit__row .new-visit__field')).toMatch(/flex: 1 1 0/);
  });
});
