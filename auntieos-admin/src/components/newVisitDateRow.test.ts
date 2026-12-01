import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// jsdom has no layout, so this reads the rule that sizes the row.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'NewVisitDialog.css'), 'utf8');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};
describe('New visit Date, Start, Minutes row (#2047)', () => {
  it('wraps, so a narrow dialog does not squeeze the date', () => {
    expect(rule('.new-visit__row')).toMatch(/flex-wrap: wrap/);
  });
  it('gives each box a floor and the Date box room for a whole date', () => {
    expect(rule('.new-visit__row .new-visit__field')).toMatch(/flex: 1 1 7rem/);
    expect(rule('.new-visit__row .new-visit__field:has(#new-visit-date)')).toMatch(/flex-basis: 11rem/);
  });
});
