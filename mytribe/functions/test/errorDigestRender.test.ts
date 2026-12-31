import { describe, it, expect } from 'vitest';
import { SEED_CORPUS } from '../src/notifications/seedCorpus.generated';
import { sendPartsFor } from '../src/lib/emailFrame';
import { renderEmailParts } from '../src/lib/email';
import { sampleDataFor } from '../src/admin/previewEmailTemplate';

/**
 * #2954: the daily error digest prints one failure per line, in the html part and
 * in the plain text part, and an error message cannot add markup. Rendered from
 * the repo seed with the real renderer, the way `sendFromTemplate` sends it.
 */
const seed = SEED_CORPUS.find((s) => s.key === 'error.daily-digest')!;
const render = (data: Record<string, unknown>) =>
  renderEmailParts({
    ...sendPartsFor({ subject: seed.emailSubject, format: 'visual' as const, headline: seed.emailHeadline, content: seed.emailContent }),
    data,
  });

const FAILURES = [
  'ERROR_FUNCTION_FAILURE sendInvoice: refused, not allowed (permission-denied) fid=fam1',
  'AUTH_LOGIN_FAIL fid=fam2',
  'ERROR_FUNCTION_FAILURE saveKin: timed out (deadline-exceeded) fid=-',
];
const data = { date: '2026-12-30', total: 3, failures: FAILURES, sentryUrl: 'https://sentry.example/org' };

describe('error.daily-digest renders one failure per line (#2954)', () => {
  it('HAPPY: each failure is its own list item in the html part', () => {
    const { html } = render(data);
    const items = [...html!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]!.trim());
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('sendInvoice');
    expect(items[1]).toContain('AUTH_LOGIN_FAIL');
    expect(items[2]).toContain('saveKin');
  });

  it('HAPPY: each failure is on its own line in the plain text part', () => {
    const { text } = render(data);
    const lines = text.split('\n');
    for (const f of FAILURES) {
      const own = lines.filter((l) => l.includes(f));
      expect(own, f).toHaveLength(1);
    }
    expect(lines.findIndex((l) => l.includes('sendInvoice'))).toBeLessThan(lines.findIndex((l) => l.includes('AUTH_LOGIN_FAIL')));
  });

  it('NEGATIVE: markup in an error message is escaped in the html part and cannot open a tag', () => {
    const evil = '<script>alert(1)</script> <img src=x onerror=y> & "quoted"';
    const { html } = render({ ...data, total: 1, failures: [evil] });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&amp;');
  });

  it('NEGATIVE: an empty list renders an empty list, not a raw token', () => {
    const { html, text } = render({ ...data, total: 0, failures: [] });
    expect(html).not.toMatch(/\{\{|\}\}/);
    expect(text).not.toMatch(/\{\{|\}\}/);
  });

  it('the editors\' preview samples the failures as a list, so the loop shows rows', () => {
    const sample = sampleDataFor('error.daily-digest');
    expect(Array.isArray(sample.failures)).toBe(true);
    const { html } = render({ ...sample, sentryUrl: 'https://sentry.example/org' });
    expect([...html!.matchAll(/<li>/g)].length).toBeGreaterThan(1);
  });
});
