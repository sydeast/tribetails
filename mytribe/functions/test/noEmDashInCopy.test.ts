import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { SEED_CORPUS } from '../src/notifications/seedCorpus.generated';
import { NOTIFICATION_CATALOG } from '../src/notifications/catalog';

/**
 * #1859, #2908: no em dash in anything a person reads, and no "visit" or
 * lower-case "kinfolk" in the notification copy where a household or the office
 * reads it.
 *
 * Two scans, both over the checked-in files so a stored (live) template is not
 * what this protects: the live bank only changes when the owner runs Template
 * Import with `overwriteIds`, which is why the seeds are held to the rule.
 *
 *  1. Every file of every notification seed. Strict: not one em dash.
 *  2. The runtime source of the four clients and the functions, with comments
 *     stripped. A quoted string or JSX text that holds an em dash is copy.
 *
 * Em dashes in comments are not copy and stay allowed. So do the two
 * `NO_DASHES` validators, which exist to refuse the character.
 */

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const EM_DASH = '\u2014';

/** Roots whose non-test source is user-facing at runtime, relative to the repo root. */
const SOURCE_ROOTS: Array<{ dir: string; exts: string[] }> = [
  { dir: 'mytribe/web/src', exts: ['.ts', '.tsx'] },
  { dir: 'mytribe/src/commonMain', exts: ['.kt'] },
  { dir: 'mytribe/src/androidMain', exts: ['.kt'] },
  { dir: 'mytribe/src/jsMain/resources', exts: ['.webmanifest'] },
  { dir: 'mytribe/functions/src', exts: ['.ts'] },
  { dir: 'packages/geo/src', exts: ['.ts'] },
  { dir: 'auntieos-admin/src', exts: ['.ts', '.tsx'] },
  { dir: 'auntieos-admin/android/app/src/main', exts: ['.kt', '.xml'] },
  { dir: 'auntieos-admin/web/composeApp/src/commonMain', exts: ['.kt'] },
];

const SKIP_FILE = /(\.test\.|\.spec\.|\.generated\.|Test\.kt$|\/node_modules\/|\/build\/)/;

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name === 'build') continue;
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => name.endsWith(e)) && !SKIP_FILE.test(p)) out.push(p);
  }
  return out;
}

/** Lines of `text` that still hold an em dash once comments are removed. */
export function emDashLinesOutsideComments(text: string): Array<{ line: number; text: string }> {
  const hits: Array<{ line: number; text: string }> = [];
  let inBlock = false;
  text.split('\n').forEach((raw, i) => {
    let s = raw;
    if (inBlock) {
      const end = s.indexOf('*/');
      if (end === -1) return;
      s = s.slice(end + 2);
      inBlock = false;
    }
    s = s.replace(/\/\*.*?\*\//g, '');
    const open = s.indexOf('/*');
    if (open !== -1) {
      s = s.slice(0, open);
      inBlock = true;
    }
    const t = s.trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('<!--')) return;
    s = s.replace(/(^|\s)\/\/.*$/, '').replace(/<!--.*?-->/g, '');
    // The validators that refuse the character name it on purpose.
    if (/NO_DASHES\s*=/.test(s)) return;
    if (s.includes(EM_DASH)) hits.push({ line: i + 1, text: raw.trim().slice(0, 140) });
  });
  return hits;
}

describe('the em dash scanner', () => {
  it('flags a string and JSX text', () => {
    expect(emDashLinesOutsideComments(`const a = "x ${EM_DASH} y";`)).toHaveLength(1);
    expect(emDashLinesOutsideComments(`<p>Say hello ${EM_DASH} now</p>`)).toHaveLength(1);
  });
  it('skips line comments, block comments and doc comments', () => {
    const src = [
      `// a ${EM_DASH} b`,
      `/* a ${EM_DASH} b */`,
      '/**',
      ` * a ${EM_DASH} b`,
      ' */',
      `const ok = 1; // trailing ${EM_DASH} note`,
      `const re = /[${EM_DASH}\u2013]/; const NO_DASHES = /[${EM_DASH}\u2013]/;`,
    ].join('\n');
    expect(emDashLinesOutsideComments(src)).toEqual([]);
  });
  it('does not mistake a URL for a comment', () => {
    expect(emDashLinesOutsideComments(`const u = "https://x.test/a"; const t = "a ${EM_DASH} b";`)).toHaveLength(1);
  });
});

describe('no em dash in the notification seeds (#1859)', () => {
  const dir = join(REPO_ROOT, 'mytribe/seeds/notificationTemplates');
  const files = readdirSync(dir).flatMap((k) => readdirSync(join(dir, k)).map((f) => join(dir, k, f)));
  it('reads a real corpus', () => {
    expect(files.length).toBeGreaterThan(300);
  });
  it('holds no em dash in any seed file', () => {
    const bad = files.filter((f) => readFileSync(f, 'utf8').includes(EM_DASH)).map((f) => relative(dir, f));
    expect(bad).toEqual([]);
  });
  it('holds none in the bundled corpus either', () => {
    const bad = SEED_CORPUS.filter((s) =>
      [s.emailSubject, s.emailHeadline, s.emailContent, s.smsTxt, s.pushTxt].some((t) => t.includes(EM_DASH)),
    ).map((s) => s.key);
    expect(bad).toEqual([]);
  });
});

describe('no em dash in what the clients and functions print (#1859)', () => {
  for (const root of SOURCE_ROOTS) {
    it(`${root.dir}`, () => {
      const files = walk(join(REPO_ROOT, root.dir), root.exts);
      expect(files.length, `${root.dir} should hold source files`).toBeGreaterThan(0);
      const bad: string[] = [];
      for (const f of files) {
        for (const h of emDashLinesOutsideComments(readFileSync(f, 'utf8'))) {
          bad.push(`${relative(REPO_ROOT, f)}:${h.line}: ${h.text}`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
});

describe('notification seed wording (#2908)', () => {
  /** Merge tokens and link targets are not prose. */
  const prose = (t: string) => t.replace(/\{\{[^}]*\}\}/g, '').replace(/href="[^"]*"/g, '');
  const householdKeys = new Set([
    ...Object.values(NOTIFICATION_CATALOG).filter((d) => d.audiences.kinfolk).map((d) => d.key),
    // The legacy alias of kintale.published, and the direct sends a household gets.
    'kincare.report.sent',
    'invite.verify-email',
    'invite.primary',
    'invite.secondary',
    'invite.primary-receipt',
    'recovery.requested',
    'recovery.completed',
  ]);
  const household = SEED_CORPUS.filter((s) => householdKeys.has(s.key));

  it('covers the household-facing seeds', () => {
    expect(household.length).toBeGreaterThan(20);
  });

  for (const s of household) {
    it(`${s.key}: a household never reads "visit"`, () => {
      const all = [s.emailSubject, s.emailHeadline, s.emailContent, s.smsTxt, s.pushTxt].map(prose).join('\n');
      expect(all).not.toMatch(/\bvisits?\b/i);
    });
  }

  for (const s of SEED_CORPUS) {
    it(`${s.key}: Kinfolk is capitalized in prose`, () => {
      const all = [s.emailSubject, s.emailHeadline, s.emailContent, s.smsTxt, s.pushTxt].map(prose).join('\n');
      expect(all).not.toMatch(/\bkinfolk\b/);
    });
  }
});
