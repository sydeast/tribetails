import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * #2920 (a regression of #1825): the portal is read by households, and its
 * words are KinCare, Kin, Kinfolk, KinTale, Auntie and Tribe. Never visit, pet,
 * client or sitter, and never "she", "her" or "his" for an Auntie or a Kinfolk.
 *
 * #1825 was closed "keep the mock's word" after one pass over Schedule and the
 * booking page, with no test behind it, so every string added since (and every
 * one the walk had not looked at) was free to bring the word back. This test
 * reads every string literal and every piece of JSX text in the portal's
 * source, so a new string that says it fails here, whatever screen it is on.
 *
 * What it does not read: lowercase one-word literals ('visit', 'pet'), which
 * are ids, class names and kinds. A one-word literal is flagged only when it
 * starts with a capital, which is how a label looks ('Visit', 'Visits').
 */
const SRC = resolve(__dirname);
const BANNED = /\b(visits?|pets?|clients?|sitters?|she|her|hers|his|him)\b/i;

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === 'node_modules') continue;
      sources(path, out);
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$|\.d\.ts$|generated/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

interface Found {
  at: number;
  text: string;
  /** What stands just before it, to tell a className from a sentence. */
  before: string;
}

/** String literals, template text and JSX text, comments dropped. */
export function literalsOf(src: string): Found[] {
  const found: Found[] = [];
  let i = 0;
  let code = '';
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const start = i;
      let text = '';
      i++;
      let depth = 0;
      while (i < n) {
        const e = src[i]!;
        if (e === '\\') {
          text += src[i + 1] ?? '';
          i += 2;
          continue;
        }
        if (c === '`' && e === '$' && src[i + 1] === '{') {
          depth++;
          text += ' ';
          i += 2;
          continue;
        }
        if (depth > 0) {
          if (e === '{') depth++;
          if (e === '}') depth--;
          i++;
          continue;
        }
        if (e === c) break;
        if (e === '\n' && c !== '`') break;
        text += e;
        i++;
      }
      i++;
      found.push({ at: start, text, before: src.slice(Math.max(0, start - 40), start) });
      code += '""';
      continue;
    }
    code += c;
    i++;
  }
  // JSX text: what stands between a tag's `>` and the next `<` or `{`.
  const jsx = /(?<![=\-])>([^<>{}";=]*[A-Za-z][^<>{}";=]*)(?=[<{])/g;
  for (const m of code.matchAll(jsx)) {
    found.push({ at: m.index ?? 0, text: m[1]!, before: '<' });
  }
  return found;
}

/** Whether a literal is a sentence or label a person reads, not an id. */
function isReadable(f: Found): boolean {
  if (/className=\{?\s*$/.test(f.before)) return false;
  const t = f.text.trim();
  if (t === '') return false;
  if (/\s/.test(t)) return true;
  if (f.before === '<') return true;
  return /^[A-Z]/.test(t) && /^[A-Za-z]+$/.test(t);
}

describe('household words in the portal source (#2920)', () => {
  const files = sources(SRC);

  it('reads a real set of files', () => {
    expect(files.length).toBeGreaterThan(80);
  });

  it('finds the offenders the scanner is meant to catch', () => {
    const hits = literalsOf(`const a = 'Book a visit'; const b = <p>Your Auntie said she will come</p>; const c = 'visit';`)
      .filter(isReadable)
      .filter((f) => BANNED.test(f.text))
      .map((f) => f.text);
    expect(hits).toEqual(['Book a visit', 'Your Auntie said she will come']);
  });

  it('says no visit, pet, client, sitter, she, her or his in any string a household can read', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      for (const f of literalsOf(src)) {
        if (!isReadable(f) || !BANNED.test(f.text)) continue;
        const pos = f.before === '<' ? Math.max(0, src.indexOf(f.text.trim().slice(0, 30))) : f.at;
        const line = src.slice(0, pos).split('\n').length;
        offenders.push(`${relative(SRC, file)}:${line}: ${f.text.trim().slice(0, 90)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
