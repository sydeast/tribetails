#!/usr/bin/env node --test
/**
 * Tests for scripts/ci-filter-coverage.mjs (#2960). Run:
 *   node --test scripts/ci-filter-coverage.test.mjs
 *
 * The fixture cases pin each rule of the scanner against a fake tree. The last
 * cases run the real check against the real ci.yml and the real tracked tree,
 * and then delete one entry from the real filter in memory to show the check
 * fails and names the test and the file: that is the one that stops a PR from
 * adding a read, or dropping a filter line, without CI noticing.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  CI_YML,
  CLIENTS,
  DECLARED_READS,
  GUARD_JOB,
  ROOT,
  candidateStrings,
  covers,
  findProblems,
  formatProblem,
  globToRegExp,
  jobFilter,
  makeIndex,
  parseFilters,
  readsOf,
  resolveCandidate,
  trackedFiles,
} from './ci-filter-coverage.mjs';

// ---------------------------------------------------------------------------
// The scanner, against a fake tree.

const TREE = [
  'app/web/src/a.test.ts',
  'app/web/src/b.test.ts',
  'app/web/index.html',
  'server/src/lib/terms.ts',
  'server/src/lib/other.ts',
  'server/src/index.ts',
  'server/test/fixtures/one.json',
  'server/test/fixtures/two.json',
  'server/seeds/t/content.html',
  'droid/src/test/kotlin/TermsTest.kt',
  'droid/src/main/kotlin/Nav.kt',
  'functions/readme.md',
];
const index = makeIndex(TREE);
const client = { id: 'web', label: 'web', job: 'web', tests: /^app\/web\/src\/.*\.test\.ts$/ };
const readsFor = (text, c = client, files = TREE) => {
  const t = c === client ? 'app/web/src/a.test.ts' : files.find((f) => c.tests.test(f));
  return [...readsOf(c, files, index, (f) => (f === t ? text : ''))];
};

test('a relative path resolves from the test file and a path in a comment does not count', () => {
  const reads = readsFor(`
    // see ../../../server/src/lib/other.ts
    /* and ../../../server/src/index.ts */
    const f = readFileSync(join(here, '../../../server/src/lib/terms.ts'), 'utf8');
  `);
  assert.deepEqual(reads, [['server/src/lib/terms.ts', 'app/web/src/a.test.ts']]);
});

test('segments written as join(root, "a", "b") are joined before they are resolved', () => {
  const reads = readsFor(`const f = join(repoRoot, 'server', 'src', 'lib', 'terms.ts');`);
  assert.deepEqual(reads.map((r) => r[0]), ['server/src/lib/terms.ts']);
});

test('a list of separate path strings is read one by one, not glued together', () => {
  const reads = readsFor(`const names = ["server/src/lib/terms.ts",\n "server/src/index.ts"];`);
  assert.deepEqual(reads.map((r) => r[0]).sort(), ['server/src/index.ts', 'server/src/lib/terms.ts']);
});

test('a path read from the repo root found by walking up resolves from every folder above the test', () => {
  const droid = { id: 'droid', label: 'droid', job: 'droid', tests: /^droid\/src\/test\/.*\.kt$/ };
  const reads = readsFor('val f = File(root, "server/src/lib/terms.ts"); File("src/main/kotlin/Nav.kt")', droid);
  assert.deepEqual(reads.map((r) => r[0]).sort(), ['droid/src/main/kotlin/Nav.kt', 'server/src/lib/terms.ts']);
});

test('a string with a template hole reads the folder before the hole', () => {
  const reads = readsFor('const f = `../../../server/test/fixtures/${name}`;');
  assert.deepEqual(reads.map((r) => r[0]).sort(), ['server/test/fixtures/one.json', 'server/test/fixtures/two.json']);
  const kt = readsFor('File(dir, "server/test/fixtures/$name")');
  assert.equal(kt.length, 2);
});

test('an import written without its extension counts', () => {
  const reads = readsFor(`import { terms } from '../../../server/src/lib/terms';`);
  assert.deepEqual(reads.map((r) => r[0]), ['server/src/lib/terms.ts']);
});

test('a folder read plus names relative to that folder reads only those names', () => {
  const reads = readsFor(`const src = resolve(here, '../../../server/src'); ['lib/terms.ts'].map((f) => resolve(src, f));`);
  assert.deepEqual(reads.map((r) => r[0]), ['server/src/lib/terms.ts']);
});

test('a one-word folder name, a URL, prose and a path that only walks up are not reads', () => {
  const reads = readsFor(`
    const a = 'functions/';
    const b = 'https://example.com/server/src/index.ts';
    const c = 'see server src/index.ts for more';
    const d = join(here, '..', '..');
    const e = 'functions/deadline-exceeded';
  `);
  assert.deepEqual(reads, []);
});

test('the test files of the client are not reads of each other', () => {
  const reads = readsFor(`import './b.test'; readFileSync('src/a.test.ts')`);
  assert.deepEqual(reads, []);
});

test('resolveCandidate names a file as {file} and a folder as {dir}', () => {
  assert.deepEqual(resolveCandidate('../../../server/src/index.ts', 'app/web/src/a.test.ts', index), [
    { file: 'server/src/index.ts' },
  ]);
  assert.deepEqual(resolveCandidate('server/test/fixtures/', 'app/web/src/a.test.ts', index), [
    { dir: 'server/test/fixtures' },
  ]);
});

test('candidateStrings keeps only strings that could be a path', () => {
  assert.deepEqual(candidateStrings(`x('a/b.ts'); y("noslash"); z('two words/here');`), ['a/b.ts']);
});

// ---------------------------------------------------------------------------
// Globs and the filter block.

test('globs follow paths-filter: * stays inside a folder, ** crosses folders', () => {
  assert.ok(globToRegExp('a/**').test('a/b/c.ts'));
  assert.ok(globToRegExp('a/**/*.test.ts').test('a/x.test.ts'));
  assert.ok(globToRegExp('a/**/*.test.ts').test('a/b/x.test.ts'));
  assert.ok(!globToRegExp('a/*.ts').test('a/b/c.ts'));
  assert.ok(globToRegExp('a/*.ts').test('a/c.ts'));
  assert.ok(!globToRegExp('a/b.ts').test('a/bxts'));
  assert.throws(() => globToRegExp('a/{b,c}'), /unsupported glob/);
  assert.ok(covers(['x/**', 'a/b.ts'], 'a/b.ts'));
  assert.ok(!covers(['x/**'], 'a/b.ts'));
});

const YML = `
jobs:
  changes:
    steps:
      - id: filter
        uses: dorny/paths-filter@v4
        with:
          filters: |
            # a comment
            web:
              - 'app/web/**'
              # another comment
              - "server/src/lib/terms.ts"
              - deleted|renamed: '**'
            droid:
              - 'droid/**'

  web:
    needs: changes
    if: needs.changes.outputs.web == 'true' || github.event_name == 'workflow_dispatch'
  droid:
    needs: changes
    if: github.event_name == 'workflow_dispatch'
`;

test('the filter block is read with comments and change-type rules skipped', () => {
  assert.deepEqual(parseFilters(YML), {
    web: ['app/web/**', 'server/src/lib/terms.ts'],
    droid: ['droid/**'],
  });
});

test('a job is tied to the filter its if: names, or to none when it is dispatch-only', () => {
  assert.equal(jobFilter(YML, 'web'), 'web');
  assert.equal(jobFilter(YML, 'droid'), null);
  assert.equal(jobFilter(YML, 'nope'), undefined);
});

// ---------------------------------------------------------------------------
// The check, on the fake tree.

const run = (yml, clients, text) =>
  findProblems({
    yml,
    files: TREE,
    readText: (f) => (f === 'app/web/src/a.test.ts' ? text : ''),
    clients,
  });

test('a read the filter covers is fine; the same read with the entry removed names the test and the file', () => {
  const text = `readFileSync(join(here, '../../../server/src/lib/terms.ts'))`;
  assert.deepEqual(run(YML, [client], text).problems, []);
  const without = YML.replace(`              - "server/src/lib/terms.ts"\n`, '');
  const { problems } = run(without, [client], text);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].test, 'app/web/src/a.test.ts');
  assert.equal(problems[0].file, 'server/src/lib/terms.ts');
  const message = formatProblem(problems[0]);
  assert.match(message, /app\/web\/src\/a\.test\.ts reads server\/src\/lib\/terms\.ts/);
  assert.match(message, /"web" filter/);
});

test('a client test file the filter does not watch is reported too', () => {
  const without = YML.replace(`              - 'app/web/**'\n`, '');
  const { problems } = run(without, [client], '');
  assert.deepEqual(problems.map((p) => p.file).sort(), ['app/web/src/a.test.ts', 'app/web/src/b.test.ts']);
});

test('a dispatch-only job is listed, not enforced', () => {
  const droid = { id: 'droid', label: 'droid', job: 'droid', tests: /^droid\/src\/test\/.*\.kt$/ };
  const out = findProblems({ yml: YML, files: TREE, readText: () => 'File(root, "server/src/lib/terms.ts")', clients: [droid] });
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.notes, [{ client: 'droid', job: 'droid', reads: ['server/src/lib/terms.ts'] }]);
});

test('a client whose job is gone from ci.yml fails instead of passing silently', () => {
  const ghost = { id: 'ghost', label: 'ghost', job: 'ghost', tests: /^app\/web\/src\/.*\.test\.ts$/ };
  assert.equal(run(YML, [ghost], '').problems[0].kind, 'no-job');
});

// ---------------------------------------------------------------------------
// The real tree.

const realYml = fs.readFileSync(path.join(ROOT, CI_YML), 'utf8');
const realFiles = trackedFiles(ROOT);
const realText = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const realRun = (yml) => findProblems({ yml, files: realFiles, readText: realText });

test('every client in the table has test files, or the scan is looking at nothing', () => {
  for (const c of CLIENTS) {
    assert.ok(realFiles.filter((f) => c.tests.test(f)).length > 0, `${c.id}: no test file matches its pattern`);
  }
});

test('every declared read still exists and is still named by its test', () => {
  for (const d of DECLARED_READS) {
    assert.ok(realFiles.includes(d.file), `${d.file} is gone; delete its DECLARED_READS entry`);
    assert.ok(realFiles.includes(d.test), `${d.test} is gone; delete its DECLARED_READS entry`);
    assert.ok(realText(d.test).includes(d.mention), `${d.test} no longer mentions ${d.mention}; delete the entry`);
  }
});
test('the scan rediscovers the entries earlier issues added by hand (#1012, #1248, #1264, #1265)', () => {
  const idx = makeIndex(realFiles);
  const admin = new Set(readsOf(CLIENTS.find((c) => c.id === 'admin-web'), realFiles, idx, realText).keys());
  for (const f of [
    'auntieos-admin/e2e.real.firebase.json', // #1248
    'auntieos-admin/web/firebase.json', // #1248
    'auntieos-admin/web/functions/index.js', // #1248 (declared)
    'auntieos-admin/scripts/e2e-real/preflight.mjs', // #1248
    '.github/workflows/e2e-real.yml', // #1264
    'mytribe/web/scripts/e2e-real/run.sh', // #1264
    'auntieos-admin/index.html', // preview.yml superset note
  ]) assert.ok(admin.has(f), `the scan no longer finds the admin read of ${f}`);
  const portal = new Set(readsOf(CLIENTS.find((c) => c.id === 'portal-web'), realFiles, idx, realText).keys());
  for (const f of ['auntieos-admin/scripts/e2e-real/preflight.mjs', 'auntieos-admin/scripts/e2e-real/secret-manager.mjs']) {
    assert.ok(portal.has(f), `the scan no longer finds the portal read of ${f}`); // #1265
  }
});
test('the scan still sees the reads that caused #2955 and #1012', () => {
  const idx = makeIndex(realFiles);
  const reads = (id) => readsOf(CLIENTS.find((c) => c.id === id), realFiles, idx, realText);
  for (const id of ['admin-web', 'admin-android']) {
    assert.ok(reads(id).has('mytribe/functions/src/lib/invoiceTerms.ts'), `${id} no longer reads invoiceTerms.ts?`);
    assert.ok([...reads(id).keys()].some((f) => f.startsWith('mytribe/seeds/')), `${id} no longer reads the seeds?`);
  }
  assert.ok(reads('portal-web').has('mytribe/src/commonMain/kotlin/com/kinfolk/portal/portal/WarmOnOpen.kt'));
});

test('the check job exists, is gated by a filter that exists, and the changes job exports it', () => {
  const filter = jobFilter(realYml, GUARD_JOB);
  assert.equal(typeof filter, 'string', `${GUARD_JOB} must be gated by needs.changes.outputs.<filter>`);
  assert.ok(parseFilters(realYml)[filter], `filter "${filter}" is not defined`);
  assert.match(realYml, new RegExp(`${filter}: \\$\\{\\{ steps\\.filter\\.outputs\\.${filter} \\}\\}`));
});

test('every client job that has a filter covers every file its tests read', () => {
  const { problems } = realRun(realYml);
  assert.deepEqual(problems.map(formatProblem), []);
});

test('removing one entry from the real filter makes the check fail, naming the test and the file', () => {
  const line = `              - 'mytribe/functions/src/lib/invoiceTerms.ts'\n`;
  assert.ok(realYml.includes(line), 'the invoiceTerms.ts entries are expected in ci.yml');
  // Drop the admin web one (the first), keep the Android one.
  const at = realYml.indexOf(line);
  const withoutAdmin = realYml.slice(0, at) + realYml.slice(at + line.length);
  const { problems } = realRun(withoutAdmin);
  const hit = problems.filter((p) => p.file === 'mytribe/functions/src/lib/invoiceTerms.ts');
  assert.ok(hit.length >= 1, 'removing the admin entry must be reported');
  assert.equal(hit[0].filter, 'admin');
  assert.equal(path.basename(hit[0].test), 'invoiceTerms.parity.test.ts');
  assert.match(formatProblem(hit[0]), /invoiceTerms\.parity\.test\.ts reads mytribe\/functions\/src\/lib\/invoiceTerms\.ts/);
});

test('removing a seeds entry (#1012) is caught for the Android job', () => {
  const without = realYml.split("              - 'mytribe/seeds/**'\n").join('');
  const { problems } = realRun(without);
  assert.ok(problems.some((p) => p.filter === 'android' && p.file.startsWith('mytribe/seeds/')));
  assert.ok(problems.some((p) => p.filter === 'admin' && p.file.startsWith('mytribe/seeds/')));
});

test('the desktop console is dispatch-only today, as D-2026-09-14-DESKTOP-CI-DISPATCH-ONLY rules', () => {
  const { notes } = realRun(realYml);
  const desktop = notes.find((n) => n.client === 'desktop');
  // If this fails, the kotlin job gained a path filter: good, and the check is
  // now enforcing it. Delete this case and the note, and say so in DECISIONS.md.
  assert.ok(desktop, 'the desktop job gained a filter or was renamed');
  assert.ok(desktop.reads.includes('mytribe/functions/src/lib/invoiceTerms.ts'));
});
