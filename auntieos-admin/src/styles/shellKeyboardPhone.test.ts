import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// jsdom has no layout, so these read the stylesheet that does the work.
const shell = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'shell.css'), 'utf8');
const phone = shell.slice(shell.indexOf('@media (max-width: 720px)'));
function block(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at, `${selector} rule`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
}
describe('shell keyboard and phone width', () => {
  it('#1998: the desktop rail is one window tall and scrolls itself, with room for the ring', () => {
    const rail = block(shell, '.shell__rail');
    expect(rail).toMatch(/position: sticky/);
    expect(rail).toMatch(/height: 100dvh/);
    expect(rail).toMatch(/scroll-padding-block:/);
  });
  it('#1998: the skip link is off screen until focused', () => {
    expect(block(shell, '.shell__skip')).toMatch(/transform: translateY/);
    expect(block(shell, '.shell__skip:focus')).toMatch(/transform: none/);
  });
  it('#2044: at phone width the top bar with the menu button stays at the top', () => {
    const bar = block(phone, '.shell__topbar');
    expect(bar).toMatch(/position: sticky/);
    expect(bar).toMatch(/top: 0/);
    expect(bar).toMatch(/background: var\(--color-background\)/);
  });
});
