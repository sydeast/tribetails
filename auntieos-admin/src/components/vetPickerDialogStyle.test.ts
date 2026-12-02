import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * #1961: in the Veterinary Information dialog the vet search results floated
 * (`position: absolute`), ran past the dialog's bottom edge, half hid the
 * "Create" row and covered Cancel and Save. jsdom does no layout, so the rule
 * itself is checked: inside a dialog the list is in the flow.
 */
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, 'VetClinicPicker.css'), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} is declared`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

describe('vet search list in a dialog (#1961)', () => {
  it('sits in the flow inside a dialog body', () => {
    expect(block('.dialog__body .vetpick__list')).toContain('position: static');
  });

  it('still floats outside a dialog', () => {
    expect(block('.vetpick__list')).toContain('position: absolute');
  });
});
