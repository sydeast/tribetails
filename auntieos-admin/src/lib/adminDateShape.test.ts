import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * #2914 (a regression of #1828): the admin writes every date and time one way,
 * "Nov 10, 2026" and "Nov 10, 2026 22:32", through `lib/time.ts`. The first
 * sweep (#2591, #2861) went looking for screens that CALLED a formatter, so it
 * never saw a screen that printed a stored value as it was (`{invoice.dueDate}`),
 * cut one to its first ten characters (`.slice(0, 10)`, the ISO form and the UTC
 * day), or asked the browser for a locale string. This test reads the source
 * for exactly those, so the next hand-written date fails here and not in a walk.
 *
 * It is a ratchet. Every file that still holds one of these has a line below
 * with the number of times and the reason it is fine: a sort key, a date input's
 * value, a day-grouping header, a household-facing document. A count that goes
 * UP fails, and so does one that goes DOWN (so the list cannot rot). A new
 * screen needs `formatDay`, `formatWhen`, `formatCalendarDay`, `formatStampDay`
 * or `humanizeDate`, not a new line in the list.
 */
const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'contracts' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name) ? [path] : [];
  });
}

/** The code with comments and string-free doc blocks blanked, so a rule quoted in a comment does not count. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

const RULES: ReadonlyArray<{ id: string; why: string; re: RegExp }> = [
  {
    id: 'locale-date',
    why: 'toLocaleDateString / toLocaleTimeString: the browser picks the shape. Use formatDay / formatWhen / formatStampDay.',
    re: /\.toLocale(?:Date|Time)String\(/g,
  },
  {
    id: 'intl-style',
    why: 'Intl dateStyle / timeStyle / hour12 / hourCycle: a second formatter. Use lib/time.ts.',
    re: /\b(?:dateStyle|timeStyle|hour12|hourCycle)\s*:/g,
  },
  {
    id: 'intl-formatter',
    why: 'Intl.DateTimeFormat: reading a zone is fine, writing a date for a person is not. Use formatWhenInZone / formatStampDay.',
    re: /Intl\.DateTimeFormat\(/g,
  },
  {
    id: 'slice-ten',
    why: 'slice(0, 10) of a stored value: the ISO form, and for an instant the UTC day. Use formatStampDay / formatCalendarDay / humanizeDate.',
    re: /\.(?:slice|substring)\(0, ?10\)/g,
  },
  {
    id: 'twelve-hour',
    why: "A hand-built 12-hour clock ('AM' / 'PM' / % 12). The admin is 24-hour: formatHHmm / formatClock / minutesToClock.",
    re: /['"`](?:AM|PM)['"`]|% 12 ===/g,
  },
  {
    id: 'raw-date-in-jsx',
    why: 'A stored date printed as it is, {x.dueDate} / {x.date}: it shows as 2026-11-12 or as whatever was typed. Use humanizeDate.',
    // `{x.date}` as child text (not `value={x.date}` or `${x.date}`), and the ternary form `{a ? 'none' : x.date}`.
    re: /(?<![=$\w])\{[\w.?!]*\.(?:dueDate|date|dateIso|createdOn)\}|\?\s*'[^']*'\s*:\s*[\w.]*\.(?:dueDate|date)\}/g,
  },
];

/**
 * file -> rule id -> how many. Each entry says why it stays. Keep the reason
 * short and true; delete the line when the code goes.
 */
const KNOWN: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // The shared formatter itself, and the zone readers it is built on.
  'lib/time.ts': { 'intl-formatter': 1, 'intl-style': 1 },
  'lib/businessZoneTime.ts': { 'intl-formatter': 1, 'intl-style': 1, 'slice-ten': 2 }, // wall clock to instant, no text shown
  'lib/businessOperations.ts': { 'intl-formatter': 2 }, // is this zone name usable
  'lib/marketingBlastEdit.ts': { 'intl-formatter': 1 }, // the zone's own name, "Central Time"
  'lib/invoiceTerms.ts': { 'intl-formatter': 1, 'slice-ten': 2 }, // due-date arithmetic on YYYY-MM-DD keys
  'lib/settingsChecks.ts': { 'intl-formatter': 2 }, // today's key in the business zone
  'lib/joinDate.ts': { 'intl-formatter': 1, 'intl-style': 1, 'slice-ten': 1 }, // Kin join date, locale "medium" = Nov 10, 2026 (#2861 left it)
  'components/NewBookingDialog.tsx': { 'intl-formatter': 1 }, // the device's zone name for a warning
  // Keys, ranges and comparisons: nothing here is shown.
  'lib/dashboardInsights.ts': { 'slice-ten': 2 }, // day-difference arithmetic
  'lib/kinfolkProfileFeeds.ts': { 'slice-ten': 1 }, // tenure, a count of months
  'lib/sessionArchive.ts': { 'slice-ten': 1 }, // range filter
  'lib/invoiceDueOrder.ts': { 'slice-ten': 1 }, // order check
  'lib/invoiceLedger.ts': { 'slice-ten': 1 }, // the day key; the label goes through formatCalendarDay
  'lib/invoiceFormat.ts': { 'slice-ten': 2 }, // the day key
  'lib/activityDetail.ts': { 'slice-ten': 1 }, // dayBefore() key arithmetic
  'lib/newBooking.ts': { 'slice-ten': 1 }, // wizard value for a date input
  'api/invoices.ts': { 'slice-ten': 1 }, // validates a day string
  'screens/ActivityLog.tsx': { 'slice-ten': 1 }, // day-grouping key
  'screens/Invoices.tsx': { 'slice-ten': 1 }, // filter range key
  // The household's own 12-hour wording, shown in the admin as a preview of what they read.
  'lib/coveragePackage.ts': { 'locale-date': 1, 'twelve-hour': 3 }, // dateLabel/minutesToTime word the quote a household reads
  'lib/kinTaleDoneTasks.ts': { 'twelve-hour': 3 }, // the household's feed line, 12-hour on purpose
  'lib/denFormat.ts': { 'twelve-hour': 1 }, // formatTime (12-hour) has no caller; see #2861
};

describe('admin date shape guard (#2914, #1828)', () => {
  const files = sourceFiles(SRC);

  it('reads the source tree', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  for (const rule of RULES) {
    it(`${rule.id}: no new use outside the listed files`, () => {
      const found: Record<string, number> = {};
      for (const file of files) {
        const hits = code(readFileSync(file, 'utf8')).match(rule.re)?.length ?? 0;
        if (hits > 0) found[relative(SRC, file)] = hits;
      }
      const expected: Record<string, number> = {};
      for (const [file, rules] of Object.entries(KNOWN)) {
        const n = rules[rule.id];
        if (n !== undefined && n > 0) expected[file] = n;
      }
      // One message that names the rule, so the failure says what to do.
      expect({ rule: rule.why, found: sorted(found) }).toEqual({ rule: rule.why, found: sorted(expected) });
    });
  }
});

function sorted(o: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
}
