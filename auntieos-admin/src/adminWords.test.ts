import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
/**
 * #2916: the Admin reads Kin, Kinfolk, KinCare, KinTale, Auntie and Tribe. Not
 * "client", "pet", "sitter", "Visit Report" or a lower-case "kinfolk", no vendor
 * name for the upload service, no "AI recap", and US spelling ("meters").
 *
 * #2920 did the same for the portal (`mytribe/web/src/householdWords.test.ts`).
 * This reads every string literal, template text and piece of JSX text in the
 * admin's source, so a new string that says one of these words fails here,
 * whatever screen it is on.
 *
 * Lower-case one-word literals ('kinfolk', 'pet') are collection names, keys
 * and tags and are not read. Prose is: a literal with a space in it.
 */
const SRC = resolve(__dirname);
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === 'node_modules' || name === 'contracts') continue;
      sources(path, out);
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$|\.d\.ts$|generated/.test(name)) {
      out.push(path);
    }
  }
  return out;
}
interface Rule {
  name: string;
  test: RegExp;
  /** Strings that may carry the word: file path suffix, or the text itself. */
  allow?: (file: string, text: string) => boolean;
}
const RULES: Rule[] = [
  { name: 'lower-case kinfolk', test: /(?<![\w./$-])kinfolk(?![\w:/=-]|\.[a-z])/ },
  {
    name: 'client / pet / sitter',
    test: /\b(clients?|pets?|sitters?)\b/i,
    // Google and Stripe call their own credential a "client"; that is their word.
    allow: (_f, t) => /OAuth|Google accepted|Stripe Connect client ID/i.test(t),
  },
  {
    name: 'vendor name for the upload service',
    test: /cloudinary/i,
    // Addresses and endpoints, and the integrations row that names the vendor.
    allow: (f, t) => /cloudinary\.com|\/api\/cloudinary/i.test(t) || f.endsWith('IntegrationsSection.tsx'),
  },
  { name: 'Visit Report', test: /visit[ _-]reports?\b/i, allow: (_f, t) => /^visit_report$/.test(t) },
  { name: 'AI recap', test: /\bAI (recap|summary)\b/i },
  { name: 'British spelling', test: /\bmetres?\b/i },
];
/** String literals, template text and JSX text, comments dropped. `jsx` marks text between tags. */
export function textsOf(src: string): { at: number; text: string; jsx: boolean }[] {
  const found: { at: number; text: string; jsx: boolean }[] = [];
  let code = '';
  let i = 0;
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
      let depth = 0;
      i++;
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
      found.push({ at: start, text: text.replace(/\s+/g, ' ').trim(), jsx: false });
      code += '""';
      continue;
    }
    code += c;
    i++;
  }
  // JSX text: what stands between a tag's `>` and the next `<` or `{`.
  for (const m of code.matchAll(/(?<![=\-])>([^<>{}"=]*[A-Za-z][^<>{}"=]*)(?=[<{])/g)) {
    found.push({ at: m.index ?? 0, text: m[1]!.replace(/\s+/g, ' ').trim(), jsx: true });
  }
  return found;
}
describe('the Admin reads the house words (#2916)', () => {
  const files = sources(SRC);
  it('finds the offenders the scanner is meant to catch', () => {
    const hits = textsOf(`const a = 'Talk to your kinfolk'; const b = <p>Showing the raw message (no AI recap came back)</p>; const c = 'kinfolk';`)
      .filter((f) => RULES.some((r) => (f.jsx || /\s/.test(f.text)) && r.test.test(f.text)))
      .map((f) => f.text);
    expect(hits).toEqual(['Talk to your kinfolk', 'Showing the raw message (no AI recap came back)']);
  });
  it('finds the source it is meant to read', () => {
    expect(files.length).toBeGreaterThan(200);
  });
  for (const rule of RULES) {
    it(`no string says ${rule.name}`, () => {
      const hits: string[] = [];
      for (const file of files) {
        const src = readFileSync(file, 'utf8');
        for (const { at, text, jsx } of textsOf(src)) {
          if (!rule.test.test(text)) continue;
          // One lower-case word is a key, a collection or a class name.
          if (!jsx && !/\s/.test(text) && text === text.toLowerCase()) continue;
          const line = src.slice(0, jsx ? Math.max(0, src.indexOf(text.slice(0, 30))) : at).split('\n').length;
          if (rule.allow?.(file, text) === true) continue;
          hits.push(`${relative(SRC, file)}:${String(line)}: ${text.slice(0, 120)}`);
        }
      }
      expect(hits, hits.join('\n')).toEqual([]);
    });
  }
});
