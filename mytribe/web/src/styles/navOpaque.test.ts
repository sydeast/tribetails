import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// The top nav is position: sticky over the page. A translucent fill let the page
// titles show through it as the page scrolled. jsdom loads no stylesheet, so
// computed style cannot be read; this pins the rule's source instead.
describe('the sticky top nav is opaque', () => {
  const css = readFileSync(resolve(__dirname, 'base.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = css.match(/(^|\n)\.nav\s*\{([^}]*)\}/)?.[2] ?? '';
  it('declares the .nav rule', () => {
    expect(rule).toMatch(/position:\s*sticky/);
  });
  it('fills with a solid colour token, not a translucent one', () => {
    const fill = rule.match(/background:\s*([^;]+);/)?.[1]?.trim() ?? '';
    expect(fill).toBe('var(--cream)');
    expect(fill).not.toMatch(/rgba|hsla|\/\s*0?\./);
  });
});
