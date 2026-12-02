import { describe, it, expect } from 'vitest';
import Handlebars from 'handlebars';
import { SEED_CORPUS } from '../src/notifications/seedCorpus.generated';
import { sendPartsFor } from '../src/lib/emailFrame';
import { renderEmailParts } from '../src/lib/email';
import { parsePushTxt } from '../src/notifications/templateParsers';

/**
 * #2252: one `quote.accepted` dispatch reaches the household and the office.
 * The household's copy is Auntie's thank-you; the office's says who accepted
 * which quote and what to do next, with no thank-you and no signature. The
 * channel trigger sets `officeCopy` on the office's copy. Rendered from the
 * repo seeds with real Handlebars, the way they are sent.
 */
const seed = SEED_CORPUS.find((s) => s.key === 'quote.accepted')!;
const email = (data: Record<string, unknown>) =>
  renderEmailParts({
    ...sendPartsFor({ subject: seed.emailSubject, format: 'visual' as const, headline: seed.emailHeadline, content: seed.emailContent }),
    data,
  });
const line = (tpl: string, data: Record<string, unknown>) => Handlebars.compile(tpl)(data).trim();

const facts = {
  actorName: 'Jordan',
  kinfolkName: 'The Riveras',
  invoiceNumber: 'Q-1029',
  kinName: 'Rex',
  link: 'https://admin.tribetails.com/invoices?invoiceId=inv1',
};

describe("#2252: the office's copy of an accepted quote", () => {
  it('names who accepted which quote, and what comes next', () => {
    const out = email({ ...facts, officeCopy: true });
    expect(out.subject).toBe('A quote was accepted');
    expect(out.text).toContain("Jordan from The Riveras accepted quote Q-1029 for Rex's care.");
    expect(out.text).toContain('It is now an open invoice the household can pay.');
    expect(out.text).toContain('Reach out to the household with the next steps.');
    expect(out.html).toContain('See the invoice');
  });

  it('is not the household thank-you, and is not signed by Auntie', () => {
    const out = email({ ...facts, officeCopy: true });
    for (const words of ['Thank you for choosing me', "Can't wait", 'Auntie', 'excited', "You're all set"]) {
      expect(out.text).not.toContain(words);
      expect(out.subject).not.toContain(words);
    }
    expect(line(seed.pushTxt, { ...facts, officeCopy: true })).toBe('Quote accepted. Jordan accepted quote Q-1029. Tap to open it.');
  });

  it("the household's copy is unchanged", () => {
    const out = email(facts);
    expect(out.subject).toBe("You're all set, let's do this");
    expect(out.text).toContain("Hi there! Jordan accepted the quote for Rex's care, and I'm genuinely excited to get started.");
    expect(out.text).toContain("Can't wait,");
    expect(out.html).toContain('See the invoice');
    expect(line(seed.pushTxt, facts)).toBe("Quote accepted. You're all set for Rex's care. Tap to see the details.");
  });

  it('reads as a whole sentence when the quote has no number', () => {
    const out = email({ ...facts, invoiceNumber: '', officeCopy: true });
    expect(out.text).toContain("Jordan from The Riveras accepted a quote for Rex's care.");
    expect(line(seed.pushTxt, { ...facts, invoiceNumber: '', officeCopy: true })).toBe(
      'Quote accepted. Jordan accepted a quote. Tap to open it.',
    );
  });
  it('the push title stays "Quote accepted" for both sides', () => {
    expect(parsePushTxt(seed.pushTxt).title).toBe('Quote accepted');
  });
});
