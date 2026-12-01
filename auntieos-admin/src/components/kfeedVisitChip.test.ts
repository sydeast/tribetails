import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// jsdom has no layout, so this reads the rules that size the row.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'KinfolkProfileFeeds.css'), 'utf8');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};
describe('Upcoming KinCare row at phone width (#2045)', () => {
  it('wraps the row instead of squeezing the KinCare chip', () => {
    expect(rule('.kfeed__row--visit')).toMatch(/flex-wrap: wrap/);
  });
  it('keeps the chip at its own width, never narrower than its words', () => {
    const chip = rule('.kfeed__row--visit .den-pill');
    expect(chip).toMatch(/flex: 0 0 auto/);
    expect(chip).toMatch(/max-width: 100%/);
  });
});
