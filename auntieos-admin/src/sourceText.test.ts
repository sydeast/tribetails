import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * #2449: a raw NUL character in a source file makes `file` call it data and
 * `grep` skip it as binary, so a code sweep silently misses that screen.
 * Gallery.tsx held three. A sentinel that needs one writes it as `'\0'`.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|css)$/.test(name) ? [path] : [];
  });
}

describe('admin web source is plain text (#2449)', () => {
  it('no source file under src holds a raw NUL character', () => {
    const root = __dirname;
    const withNul = sourceFiles(root)
      .filter((path) => readFileSync(path).includes(0))
      .map((path) => relative(root, path));
    expect(withNul).toEqual([]);
  });
});
