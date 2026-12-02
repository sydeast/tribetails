import { describe, it, expect } from 'vitest';
import Handlebars from 'handlebars';
import { SEED_CORPUS } from '../src/notifications/seedCorpus.generated';
import { sendPartsFor } from '../src/lib/emailFrame';
import { renderEmailParts } from '../src/lib/email';

/**
 * #2415: the owner's "Card payment not applied" notice is true for every
 * reason a payment is held. Since #2385 a payment is also held when the
 * invoice on the checkout is another household's or no longer exists; nothing
 * is recorded on any invoice then, and there is no invoice number to print
 * (#2405 fills the notice only from an invoice of the same household). Rendered
 * from the repo seeds with real Handlebars, the way they are sent.
 */
const seed = SEED_CORPUS.find((s) => s.key === 'invoice.payment.unapplied')!;
const email = (data: Record<string, unknown>) =>
  renderEmailParts({
    ...sendPartsFor({ subject: seed.emailSubject, format: 'visual' as const, headline: seed.emailHeadline, content: seed.emailContent }),
    data,
  });
const line = (tpl: string, data: Record<string, unknown>) => Handlebars.compile(tpl)(data).trim();

const base = { Business: 'TribeTails', unappliedAmount: '$40.00', link: 'https://admin.tribetails.com/directory/fam1' };
const withNumber = { ...base, invoiceNumber: '1029', unappliedReason: 'the invoice was cancelled' };
const notFound = { ...base, invoiceNumber: '', unappliedReason: 'the invoice could not be found' };
const otherHousehold = { ...base, unappliedReason: 'the invoice belongs to a different household' };

describe('#2415: the card payment not applied notice', () => {
  it('names the invoice when there is one', () => {
    const out = email(withNumber);
    expect(out.text).toContain('A card payment of $40.00 came in for invoice 1029, but the invoice was cancelled.');
    expect(line(seed.pushTxt, withNumber)).toBe('Card payment of $40.00 not applied. Invoice 1029. Tap to decide what it becomes.');
    expect(line(seed.smsTxt, withNumber)).toBe(
      'TribeTails: a card payment of $40.00 on invoice 1029 was not applied because the invoice was cancelled. Open the household in AuntieOS to decide.',
    );
  });

  it.each([
    ['the invoice no longer exists', notFound, 'the invoice could not be found'],
    ['the invoice is another household’s', otherHousehold, 'the invoice belongs to a different household'],
  ])('reads as whole sentences with no invoice number: %s', (_label, data, reason) => {
    const out = email(data);
    expect(out.text).toContain(`A card payment of $40.00 came in, but ${reason}.`);
    expect(out.text).not.toMatch(/invoice\s+,/);
    expect(line(seed.pushTxt, data)).toBe('Card payment of $40.00 not applied. Tap to decide what it becomes.');
    expect(line(seed.smsTxt, data)).toBe(
      `TribeTails: a card payment of $40.00 was not applied because ${reason}. Open the household in AuntieOS to decide.`,
    );
  });

  it('never says the payment is recorded on the invoice, and says where the owner finds it', () => {
    for (const data of [withNumber, notFound, otherHousehold]) {
      const out = email(data);
      expect(out.text).not.toContain('recorded on the invoice');
      expect(out.text).toContain('It is listed under the household that paid, in Payments needing a decision.');
    }
  });
});
