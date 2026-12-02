import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// jsdom has no media queries, so this reads the rule that hides the legend.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'Templates.css'), 'utf8');
describe('Templates search shortcut legend (#2049)', () => {
  it('is hidden at phone width and on touch screens, and the box takes its room back', () => {
    const at = css.indexOf('@media (max-width: 720px), (hover: none) and (pointer: coarse)');
    expect(at).toBeGreaterThanOrEqual(0);
    const block = css.slice(at, css.indexOf('\n}\n', at));
    expect(block).toMatch(/\.templates__search-kbd \{\s*display: none;/);
    expect(block).toMatch(/\.templates__search-input \{\s*padding-right: var\(--space-3\);/);
  });
});
