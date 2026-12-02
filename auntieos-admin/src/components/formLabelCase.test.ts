import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #1942: inside one form the address label ("ADDRESS", "SERVICE ADDRESS") and
 * the visit drawer's "ADD A KINFOLK-FACING NOTE" were drawn in capitals while
 * every label beside them was in sentence case. jsdom applies no stylesheet,
 * so the rule is read off the CSS the labels are drawn with.
 */
const here = dirname(fileURLToPath(import.meta.url));
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '');
const css = (file: string) => stripComments(readFileSync(join(here, file), 'utf8'));

/** The declarations of one exact selector's rule block. */
function rule(src: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(src);
  if (!m) throw new Error(`no rule for ${selector}`);
  return m[1]!;
}

describe('#1942: one label style per form', () => {
  it.each([
    ['AddressAutofillField.css', '.addrfield__label'],
    ['VetClinicPicker.css', '.vetpick__label'],
    ['BookingDetailModal.css', '.bdm__field-label'],
  ])('%s %s is sentence case, like the labels beside it', (file, selector) => {
    const block = rule(css(file), selector);
    expect(block).not.toMatch(/text-transform\s*:\s*uppercase/);
    expect(block).not.toMatch(/letter-spacing/);
  });

  it('the household edit form labels and the address label share one size', () => {
    expect(rule(css('AddressAutofillField.css'), '.addrfield__label')).toMatch(/font-size:\s*var\(--type-label-sm-size\)/);
    expect(rule(css('../screens/KinfolkEdit.css'), '.kfedit__label')).toMatch(/font-size:\s*var\(--type-label-sm-size\)/);
  });

  it('on Add kinfolk the address label matches "First name" and "Phone"', () => {
    const dialog = css('AddKinfolkDialog.css');
    const own = rule(dialog, '.add-kinfolk__label');
    const address = rule(dialog, '.add-kinfolk__fields .addrfield__label');
    for (const decl of [/font-size:\s*var\(--type-body-sm-size\)/, /font-weight:\s*500/]) {
      expect(own).toMatch(decl);
      expect(address).toMatch(decl);
    }
  });

  it('the drawer note label is the size of "Add an internal note"', () => {
    const size = (block: string) => /font-size:\s*([^;]+);/.exec(block)?.[1]?.trim();
    expect(size(rule(css('BookingDetailModal.css'), '.bdm__field-label'))).toBe(
      size(rule(css('VisitInternalNotes.css'), '.vin__label')),
    );
  });
});
