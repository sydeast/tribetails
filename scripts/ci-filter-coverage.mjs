#!/usr/bin/env node
/**
 * Checks that .github/workflows/ci.yml runs each client's unit-test job when a
 * file that client's tests read at run time changes (#2960). Run:
 *   node scripts/ci-filter-coverage.mjs
 *
 * WHY THIS EXISTS
 * Several client tests read files outside their own source folder: the admin
 * web, Android and desktop apps each keep a copy of the payment-terms table and
 * a parity test that reads mytribe/functions/src/lib/invoiceTerms.ts. CI picks
 * jobs with path filters, and the filters only named the client's own folders.
 * #2955 changed that server file alone, every admin job was skipped, the PR was
 * green, and main failed on the next merge that did run them. #1012 and #1248
 * closed the same gap one path at a time (seeds, e2e-real); nothing stopped it
 * reopening, so this finds the files instead of trusting a list.
 *
 * HOW IT FINDS THE READS (static, on purpose: no test is executed)
 * - Each client's test files are picked by a pattern (CLIENTS below).
 * - The file is read once from the top, comments skipped. Every quoted string
 *   that contains a "/", or is a bare file name such as 'firebase.json', is a
 *   candidate path. Adjacent strings written as join(a, 'b', 'c') are also read
 *   joined. A string with a template hole (`fixtures/${name}`,
 *   "fixtures/$name") is cut back to the folder before the hole.
 * - A candidate counts when it resolves, from the test file's folder or any
 *   folder above it up to the repo root, to a tracked file, to a folder that
 *   holds tracked files, or to a tracked file once a source extension is added
 *   (an import written without one). That covers `../../../mytribe/x`,
 *   "mytribe/x" under a repo root found by walking up, and "src/main/..."
 *   read from a module's working directory.
 * - A folder read counts every tracked file under it.
 * - Reads that stay inside the client's own folder are checked too. They are
 *   covered today; checking them keeps a renamed own-tree file from slipping.
 *
 * WHAT IT CANNOT SEE
 * A path assembled from a variable the test computes at run time (the
 * api-proxy test's join(ADMIN_DIR, served.source, 'index.js')). Those are
 * written down in DECLARED_READS, and the test fails when a declaration no
 * longer matches its test. A test that writes its folder or file as a plain
 * string once is seen without that. A string that only mentions a path (a
 * describe title, a data row) is counted as a read: the cheaper way to be
 * wrong. Reads by tests outside the five clients (the functions suite, the
 * Cypress specs, scripts/) are not scanned; those jobs have their own filters.
 *
 * THE DESKTOP CONSOLE
 * D-2026-09-14-DESKTOP-CI-DISPATCH-ONLY keeps the `kotlin` job on manual
 * dispatch. A client whose job has no `needs.changes.outputs.<filter>` in its
 * `if:` is reported as dispatch-only and its reads are listed, not enforced.
 * The day the job gets a filter, the same check starts enforcing it.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CI_YML = '.github/workflows/ci.yml';

/**
 * One row per client whose tests read files. `job` is the ci.yml job id that
 * runs them; its `if:` names the path filter. `tests` matches repo-relative
 * paths of the files whose reads count.
 */
export const CLIENTS = [
  {
    id: 'admin-web',
    label: 'admin web (vitest)',
    job: 'admin',
    tests: /^auntieos-admin\/(src\/.*\.test\.tsx?|scripts\/e2e-real\/.*\.test\.mjs|test-setup\.ts)$/,
  },
  {
    id: 'admin-android',
    label: 'admin Android (unit)',
    job: 'android',
    tests: /^auntieos-admin\/android\/app\/src\/test\/.*\.kt$/,
  },
  {
    id: 'desktop',
    label: 'desktop console (composeApp jvmTest)',
    job: 'kotlin',
    tests: /^auntieos-admin\/web\/composeApp\/src\/(jvmTest|commonTest)\/.*\.kt$/,
  },
  {
    id: 'portal-web',
    label: 'portal web (vitest)',
    job: 'portal',
    tests: /^mytribe\/web\/(src\/.*\.test\.tsx?|scripts\/e2e-real\/.*\.test\.mjs|test-setup\.ts)$/,
  },
  {
    id: 'portal-android',
    label: 'portal Android and shared (gradle)',
    job: 'mytribe-gradle',
    tests: /^mytribe\/src\/(commonTest|jvmTest|androidUnitTest|composeUiTest)\/.*\.kt$/,
  },
];

/**
 * Reads the scan cannot see because the path is computed at run time. Each one
 * is checked for as long as it is declared: the file must exist and the test
 * must still contain `mention`, so a declaration cannot outlive its read.
 */
export const DECLARED_READS = [
  {
    client: 'admin-web',
    test: 'auntieos-admin/scripts/e2e-real/api-proxy.test.mjs',
    file: 'auntieos-admin/web/functions/index.js',
    // join(ADMIN_DIR, served.source, 'index.js'), where `source` comes from web/firebase.json.
    mention: "'index.js'",
  },
];
/** The job that runs this check, and so the filter that must watch its inputs. */
export const GUARD_JOB = 'ci-filter-coverage';

const IMPORT_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.json', '.kt'];

// ---------------------------------------------------------------------------
// The tracked tree.

export function trackedFiles(root = ROOT) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status === 0) return r.stdout.split('\0').filter(Boolean);
  // No git (an exported tarball): walk the disk, skipping what is never source.
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (['node_modules', '.git', 'build', 'dist', '.gradle'].includes(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else out.push(rel);
    }
  };
  walk('');
  return out;
}

/** An index over a list of tracked paths: files, and the folders above them. */
export function makeIndex(files) {
  const fileSet = new Set(files);
  const dirs = new Map(); // dir -> every file under it
  for (const f of files) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      const d = parts.slice(0, i).join('/');
      if (!dirs.has(d)) dirs.set(d, []);
      dirs.get(d).push(f);
    }
  }
  return { fileSet, dirs };
}

// ---------------------------------------------------------------------------
// Finding the reads in one test file.

/**
 * The quoted strings of a source file, in order, each with the text between it
 * and the previous one. Comments are skipped; quotes inside a comment, and a
 * comment marker inside a string, are therefore handled by reading the file
 * once from the top rather than with a regexp per feature. Handles ', ", `,
 * Kotlin """ raw strings, and // and block comments.
 */
export function stringsOf(src) {
  const out = [];
  let i = 0;
  let gap = '';
  while (i < src.length) {
    const ch = src[i];
    const two = src.slice(i, i + 2);
    if (two === '//') {
      while (i < src.length && src[i] !== '\n') i += 1;
    } else if (two === '/*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      const triple = ch === '"' && src.startsWith('"""', i);
      const close = triple ? '"""' : ch;
      i += close.length;
      let text = '';
      while (i < src.length && !src.startsWith(close, i)) {
        if (src[i] === '\\' && !triple) {
          text += src.slice(i, i + 2);
          i += 2;
        } else {
          if (src[i] === '\n' && !triple && ch !== '`') break; // an unterminated quote: stop at the line
          text += src[i];
          i += 1;
        }
      }
      i += close.length;
      out.push({ text, gap });
      gap = '';
    } else {
      gap += ch;
      i += 1;
    }
  }
  return out;
}
/** Strings, plus join(a, 'b', 'c') written as separate adjacent strings read as 'b/c'. */
function stringReadings(src) {
  const strings = stringsOf(src);
  const readings = strings.map((s) => s.text);
  for (let i = 0; i < strings.length; i += 1) {
    let joined = strings[i].text;
    for (let j = i + 1; j < strings.length && /^\s*,\s*$/.test(strings[j].gap); j += 1) {
      joined += `/${strings[j].text}`;
      readings.push(joined);
    }
  }
  return readings;
}
const NAMED_FILE = /^[\w.@-]+\.(?:json|html|ts|tsx|js|mjs|cjs|kt|kts|xml|yml|yaml|rules|properties|sh|md|css|txt)$/;
export function candidateStrings(src) {
  const out = new Set();
  for (let s of stringReadings(src)) {
    // A bare file name (readJson('firebase.json')) is a read from a folder the
    // test names elsewhere; a path needs a "/" to be one at all.
    if (!s.includes('/') && !NAMED_FILE.test(s)) continue;
    if (/\s/.test(s) || s.length > 220 || /^[a-z]+:\/\//i.test(s)) continue;
    const hole = s.search(/[$]|\{\{|\{/);
    if (hole >= 0) {
      s = s.slice(0, hole);
      s = s.slice(0, s.lastIndexOf('/') + 1);
      if (!s) continue;
    }
    out.add(s);
  }
  return [...out];
}
function normalize(p) {
  const out = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

/**
 * What a candidate string names from `testFile`: tracked files, and folders
 * that hold tracked files. [{ file }] or [{ dir }].
 */
export function resolveCandidate(candidate, testFile, index) {
  const c = candidate.replace(/^\.\//, '');
  if (c.startsWith('/') || /^[A-Za-z]:/.test(c)) return [];
  // A one-word folder ("functions/", "e2e/") is almost always prose or an error
  // code, not a read; a folder read names at least two segments.
  const named = c.split('/').filter((seg) => seg && seg !== '.' && seg !== '..').length;
  if (named === 0) return []; // only walks up
  const bases = [];
  const parts = testFile.split('/').slice(0, -1);
  for (let i = parts.length; i >= 0; i -= 1) bases.push(parts.slice(0, i).join('/'));
  const hits = new Map();
  for (const b of bases) {
    const p = normalize(b ? `${b}/${c}` : c);
    if (p === null || p === '' || p === testFile) continue;
    if (testFile.startsWith(`${p}/`)) continue; // a folder the test sits in: walking up, not reading it
    if (index.fileSet.has(p)) hits.set(p, { file: p });
    else if (index.dirs.has(p) && named >= 2) hits.set(`${p}/`, { dir: p });
    else if (!c.endsWith('/')) {
      for (const ext of IMPORT_EXTENSIONS) if (index.fileSet.has(p + ext)) hits.set(p + ext, { file: p + ext });
    }
  }
  return [...hits.values()];
}
/**
 * Map of read file -> the first test file (per client) that reads it.
 *
 * A folder read counts every tracked file under it, unless the same test also
 * names files relative to that folder (`resolve(src, 'portal/account.ts')`):
 * then it reads those files and only those.
 */
export function readsOf(client, files, index, readText) {
  const reads = new Map();
  for (const d of DECLARED_READS) {
    if (d.client === client.id && index.fileSet.has(d.file) && index.fileSet.has(d.test)) reads.set(d.file, d.test);
  }
  const add = (file, test) => {
    if (!client.tests.test(file) && !reads.has(file)) reads.set(file, test);
  };
  for (const t of files.filter((f) => client.tests.test(f))) {
    const cands = candidateStrings(readText(t));
    const dirs = new Set();
    for (const cand of cands) {
      for (const hit of resolveCandidate(cand, t, index)) {
        if (hit.file) add(hit.file, t);
        else dirs.add(hit.dir);
      }
    }
    for (const dir of dirs) {
      const named = [];
      for (const cand of cands) {
        const rel = normalize(`${dir}/${cand.replace(/^\.\//, '')}`);
        if (rel && rel !== dir && index.fileSet.has(rel)) named.push(rel);
      }
      for (const f of named.length ? named : index.dirs.get(dir)) add(f, t);
    }
  }
  return reads;
}
// ---------------------------------------------------------------------------
// ci.yml: the filters and which filter gates which job.

/** Glob -> RegExp with dorny/paths-filter's rules: `*` stays in a folder, `**` crosses. */
export function globToRegExp(glob) {
  if (/[{}!]/.test(glob)) throw new Error(`ci-filter-coverage: unsupported glob syntax in "${glob}"`);
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i += 1;
        if (glob[i + 1] === '/') {
          i += 1;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function parseFilters(yml) {
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => /^\s+filters:\s*\|\s*$/.test(l));
  if (start < 0) throw new Error('ci-filter-coverage: no `filters: |` block in ci.yml');
  const filters = {};
  let current = null;
  let baseIndent = null;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.length - line.trimStart().length;
    if (baseIndent === null) baseIndent = indent;
    if (indent < baseIndent) break;
    const key = line.trim().match(/^([\w-]+):\s*$/);
    if (indent === baseIndent && key) {
      current = key[1];
      filters[current] = [];
      continue;
    }
    const item = line.trim().match(/^-\s+(.*)$/);
    if (item && current) {
      let v = item[1].replace(/\s+#.*$/, '').trim();
      if (/^[\w|]+:\s/.test(v)) continue; // a change-type rule such as `deleted|renamed: '**'`
      v = v.replace(/^(['"])(.*)\1$/, '$2');
      filters[current].push(v);
    } else {
      throw new Error(`ci-filter-coverage: cannot read line ${i + 1} of the filters block: ${line.trim()}`);
    }
  }
  return filters;
}

/** The filter name a job's `if:` reads, null when it runs on dispatch only, undefined when there is no such job. */
export function jobFilter(yml, job) {
  const lines = yml.split('\n');
  const at = lines.findIndex((l) => l === `  ${job}:`);
  if (at < 0) return undefined; // no such job
  for (let i = at + 1; i < lines.length && !/^  [\w-]+:\s*$/.test(lines[i]); i += 1) {
    if (/^    if:/.test(lines[i])) {
      const m = lines[i].match(/needs\.changes\.outputs\.(\w+)/);
      return m ? m[1] : null;
    }
  }
  return null;
}

export function covers(patterns, file) {
  return patterns.some((p) => globToRegExp(p).test(file));
}

// ---------------------------------------------------------------------------
// The check.

/**
 * Problems, each { client, test, file, filter, job, kind }. `kind` is
 * 'uncovered' (a read the client's filter misses) or 'dispatch-only'.
 */
export function findProblems({ yml, files, readText, clients = CLIENTS }) {
  const filters = parseFilters(yml);
  const index = makeIndex(files);
  const problems = [];
  const notes = [];
  for (const client of clients) {
    const filterName = jobFilter(yml, client.job);
    const reads = readsOf(client, files, index, readText);
    if (filterName === undefined) {
      problems.push({ client: client.label, job: client.job, kind: 'no-job' });
      continue;
    }
    if (filterName === null) {
      notes.push({ client: client.id, job: client.job, reads: [...reads.keys()] });
      continue;
    }
    if (!filters[filterName]) {
      problems.push({ client: client.id, job: client.job, filter: filterName, kind: 'no-filter' });
      continue;
    }
    // The client's own test files, which a change to must run the client's job.
    for (const t of files.filter((f) => client.tests.test(f))) {
      if (!covers(filters[filterName], t)) {
        problems.push({ client: client.label, test: t, file: t, filter: filterName, job: client.job, kind: 'uncovered' });
      }
    }
    for (const [file, test] of reads) {
      if (!covers(filters[filterName], file)) {
        problems.push({ client: client.label, test, file, filter: filterName, job: client.job, kind: 'uncovered' });
      }
    }
    // The check job itself must run when a client test or a file it reads changes.
    const guardFilter = jobFilter(yml, GUARD_JOB);
    if (typeof guardFilter === 'string' && filters[guardFilter]) {
      for (const [file, test] of reads) {
        if (!covers(filters[guardFilter], file)) {
          problems.push({ client: client.label, test, file, filter: guardFilter, job: GUARD_JOB, kind: 'uncovered' });
        }
      }
      for (const t of files.filter((f) => client.tests.test(f))) {
        if (!covers(filters[guardFilter], t)) {
          problems.push({ client: client.label, test: t, file: t, filter: guardFilter, job: GUARD_JOB, kind: 'uncovered' });
        }
      }
    }
  }
  return { problems, notes };
}

export function formatProblem(p) {
  if (p.kind === 'no-job') return `${p.client}: job "${p.job}" is not in ${CI_YML}; update CLIENTS in scripts/ci-filter-coverage.mjs`;
  if (p.kind === 'no-filter') return `${p.client}: job "${p.job}" reads filter "${p.filter}" which is not defined in ci.yml`;
  return (
    `${p.client}: ${p.test} reads ${p.file}, but the "${p.filter}" filter in ${CI_YML} does not cover it, ` +
    `so job "${p.job}" would be skipped on a PR that changes only that file. Add it to the filter, with a comment.`
  );
}

export function run(root = ROOT) {
  const yml = fs.readFileSync(path.join(root, CI_YML), 'utf8');
  const files = trackedFiles(root);
  const cache = new Map();
  const readText = (f) => {
    if (!cache.has(f)) cache.set(f, fs.readFileSync(path.join(root, f), 'utf8'));
    return cache.get(f);
  };
  return findProblems({ yml, files, readText });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { problems, notes } = run();
  for (const n of notes) {
    console.log(`note: ${n.client} (job "${n.job}") runs on dispatch only; ${n.reads.length} outside files read, not enforced`);
  }
  if (problems.length) {
    for (const p of problems) console.error(`FAIL: ${formatProblem(p)}`);
    process.exit(1);
  }
  console.log('ci-filter-coverage: every enforced client filter covers the files its tests read');
}
