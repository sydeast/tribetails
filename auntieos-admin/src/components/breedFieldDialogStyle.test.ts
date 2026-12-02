import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * #2011: in the Add kin dialog the breed suggestions floated
 * (`position: absolute`), were cut off by the dialog's bottom edge and covered
 * Gender, Cancel and "Add kin". jsdom does no layout, so the rule itself is
 * checked: inside a dialog the list is in the flow, as the vet search is (#1961).
 */
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'BreedField.css'), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} is declared`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

describe('breed suggestion list in a dialog (#2011)', () => {
  it('sits in the flow inside a dialog body', () => {
    expect(block('.dialog__body .breedfield__list')).toContain('position: static');
  });

  it('still floats outside a dialog, on the Edit kin page', () => {
    expect(block('.breedfield__list')).toContain('position: absolute');
  });
});
