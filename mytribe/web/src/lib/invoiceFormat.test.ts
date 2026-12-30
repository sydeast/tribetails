import { describe, expect, it } from 'vitest';
import {
  offersPayment,
  paymentHistoryOf,
  paymentRowDayLabel,
  paymentRowIsCredit,
  paymentRowMethodLabel,
  calTileFor,
  savedCreditWords,
  declinedRowLabel,
  formatCentsUsd,
  formatUsd,
  invoiceRowStatusInfo,
  invoiceStatusInfo,
  longDateLabel,
  longDateLabelFromMs,
  parseDateMs,
  partPaidStatusInfo,
  partPaidSummary,
  quoteActorLabel,
  shortDateLabel,
  documentNoun,
  invoiceName,
  invoiceNumberOrWords,
  paidDollarsOf,
  discountAmountText,
  discountNoteOf,
  invoiceDiscountFigures,
  lineDiscountLine,
  isInvoicePastDue,
  localTodayIso,
  pastDueLine,
} from './invoiceFormat';

describe('#1974 discount figures', () => {
  it('a line discount reads as the admin and the PDF word it, and nothing when there is none', () => {
    expect(lineDiscountLine(5000)).toBe('includes $50.00 off');
    expect(lineDiscountLine(0)).toBeNull();
    expect(lineDiscountLine(null)).toBeNull();
    expect(lineDiscountLine(undefined)).toBeNull();
  });

  it('figures come only with a subtotal; an older server or a legacy invoice reads null', () => {
    expect(invoiceDiscountFigures({ subtotalCents: 118400, invoiceDiscountCents: 1000 })).toEqual({
      subtotalCents: 118400,
      invoiceDiscountCents: 1000,
    });
    expect(invoiceDiscountFigures({ subtotalCents: 3400, invoiceDiscountCents: null })).toEqual({
      subtotalCents: 3400,
      invoiceDiscountCents: 0,
    });
    expect(invoiceDiscountFigures({ subtotalCents: null, invoiceDiscountCents: null })).toBeNull();
    expect(invoiceDiscountFigures({})).toBeNull();
  });

  it('the amount taken off reads in the mock notation; a blank note is no note', () => {
    expect(discountAmountText(1000)).toBe('(10.00)');
    expect(discountAmountText(123456)).toBe('(1,234.56)');
    expect(discountNoteOf('  Referral  ')).toBe('Referral');
    expect(discountNoteOf('   ')).toBeNull();
    expect(discountNoteOf(null)).toBeNull();
  });
});

describe('documentNoun (#2092)', () => {
  it('a quote is a Quote, answered or not; every other state is an Invoice', () => {
    expect(documentNoun({ status: 'quote' })).toBe('Quote');
    for (const status of ['open', 'paid', 'draft', 'zero', 'cancelled', 'credit', 'redeemed'] as const) {
      expect(documentNoun({ status })).toBe('Invoice');
    }
  });
});

describe('formatUsd', () => {
  it('formats positive amounts with two decimals', () => {
    expect(formatUsd(36)).toBe('$36.00');
    expect(formatUsd(72.5)).toBe('$72.50');
  });

  it('formats negative amounts with a leading minus outside the dollar sign', () => {
    expect(formatUsd(-15)).toBe('-$15.00');
  });

  it('formats zero', () => {
    expect(formatUsd(0)).toBe('$0.00');
  });
  it('leaves three-digit dollars ungrouped', () => {
    expect(formatUsd(999.99)).toBe('$999.99');
  });
  it('groups thousands, matching the Android portal', () => {
    expect(formatUsd(1000)).toBe('$1,000.00');
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd(-1234.5)).toBe('-$1,234.50');
    expect(formatUsd(1234567.89)).toBe('$1,234,567.89');
    expect(formatUsd(1_000_000)).toBe('$1,000,000.00');
  });
});

describe('formatCentsUsd', () => {
  it('converts cents to dollars', () => {
    expect(formatCentsUsd(3600)).toBe('$36.00');
    expect(formatCentsUsd(150)).toBe('$1.50');
    expect(formatCentsUsd(123450)).toBe('$1,234.50');
  });
});

describe('parseDateMs', () => {
  it('parses a valid ISO date string', () => {
    expect(parseDateMs('2026-06-07')).not.toBeNull();
  });

  it('returns null for null/unparseable input', () => {
    expect(parseDateMs(null)).toBeNull();
    expect(parseDateMs('not-a-date')).toBeNull();
  });
});

describe('shortDateLabel', () => {
  it('formats a parseable date without zero-padding the day', () => {
    expect(shortDateLabel('2026-06-02T12:00:00Z')).toBe('Jun 2');
  });

  it('falls back to the raw string when unparseable', () => {
    expect(shortDateLabel('Net 14')).toBe('Net 14');
  });

  it('returns null for null/empty input', () => {
    expect(shortDateLabel(null)).toBeNull();
    expect(shortDateLabel('')).toBeNull();
  });
});

describe('longDateLabel', () => {
  it('formats a parseable date with a zero-padded day and year', () => {
    expect(longDateLabel('2026-06-01T12:00:00Z')).toBe('Jun 01, 2026');
  });

  it('falls back to the raw string when unparseable', () => {
    expect(longDateLabel('draft estimate')).toBe('draft estimate');
  });
});

describe('calTileFor', () => {
  it('formats a parseable date as month + zero-padded day', () => {
    expect(calTileFor('2026-06-07T12:00:00Z')).toEqual({ month: 'Jun', day: '07' });
  });

  it('falls back to an em-dash tile when unparseable/absent', () => {
    expect(calTileFor(null)).toEqual({ month: '--', day: '--' });
    expect(calTileFor('not a date')).toEqual({ month: '--', day: '--' });
  });
});

describe('invoiceStatusInfo', () => {
  it('maps each status to its friendly label + chip/row classes', () => {
    expect(invoiceStatusInfo('draft', null)).toEqual({ label: 'Draft', chipLabel: 'DRAFT', cssClass: 'draft', invClass: 'draft' });
    expect(invoiceStatusInfo('open', null)).toEqual({ label: 'Pending', chipLabel: 'PENDING', cssClass: 'pending', invClass: 'due' });
    expect(invoiceStatusInfo('paid', null)).toEqual({ label: 'Paid', chipLabel: 'PAID', cssClass: 'paid', invClass: '' });
    expect(invoiceStatusInfo('cancelled', null)).toEqual({ label: 'Cancelled', chipLabel: 'CANCELLED', cssClass: 'cancelled', invClass: '' });
  });

  it('covers the stamped states the retired 5-state enum could not spell (ADR-0002)', () => {
    // A quote is a proposal, not a bill: no due-row treatment, and its chip is
    // not the pending orange.
    expect(invoiceStatusInfo('quote', null)).toEqual({ label: 'Quote', chipLabel: 'QUOTE', cssClass: 'quote', invClass: 'draft' });
    // A genuinely $0 invoice is not "Paid": nothing was collected.
    expect(invoiceStatusInfo('zero', null)).toEqual({ label: 'Zero balance', chipLabel: 'ZERO', cssClass: 'zero', invClass: '' });
    // The stamp says redeemed directly; no redemption-time refinement needed.
    expect(invoiceStatusInfo('redeemed', null)).toEqual({ label: 'Redeemed', chipLabel: 'REDEEMED', cssClass: 'redeemed', invClass: 'credit' });
  });

  it('distinguishes redeemed vs unredeemed credit', () => {
    expect(invoiceStatusInfo('credit', null)).toEqual({ label: 'Credit', chipLabel: 'CREDIT', cssClass: 'creditc', invClass: 'credit' });
    // The fail-soft path: an unstamped doc can still say `credit` while
    // carrying a redemption time, and a spent credit must never be re-offered.
    expect(invoiceStatusInfo('credit', 1_750_000_000_000)).toEqual({
      label: 'Redeemed',
      chipLabel: 'REDEEMED',
      cssClass: 'redeemed',
      invClass: 'credit',
    });
  });
});

describe('savedCreditWords (#2922)', () => {
  it.each([
    [2000, 'Saved to Account Balance', 'It is in your account balance.'],
    [1250, 'Saved to Account Balance', '$12.50 of it is left in your account balance.'],
    [0, 'All applied', 'It has all been used on your invoices.'],
    // The server cannot say, or is older than the field: nothing about now.
    [null, 'Saved to Account Balance', 'It was saved to your account balance.'],
    [undefined, 'Saved to Account Balance', 'It was saved to your account balance.'],
  ] as const)('%s left of $20.00', (creditRemainingCents, status, detail) => {
    const inv = { creditAmountCents: 2000, creditTarget: 'accountBalance' as const };
    expect(savedCreditWords(creditRemainingCents === undefined ? inv : { ...inv, creditRemainingCents })).toEqual({
      status,
      detail,
    });
  });
  it('says nothing about the balance when the record does not name it', () => {
    expect(savedCreditWords({ creditAmountCents: 2000, creditTarget: null, creditRemainingCents: null })).toEqual({
      status: 'Redeemed',
      detail: null,
    });
  });
});
describe('part-paid rendering (the portal must not call it paid or unpaid)', () => {
  const partPaid = { partiallyPaid: true, paidCents: 2000, total: 40 };
  it('gives a part-paid invoice its own chip, distinct from PAID and from PENDING', () => {
    const info = partPaidStatusInfo();
    expect(info.chipLabel).toBe('PART PAID');
    expect(info.chipLabel).not.toBe(invoiceStatusInfo('paid', null).chipLabel);
    expect(info.chipLabel).not.toBe(invoiceStatusInfo('open', null).chipLabel);
  });
  it('keeps the open row treatment, so a part-paid invoice is still payable and still chased', () => {
    expect(partPaidStatusInfo().invClass).toBe(invoiceStatusInfo('open', null).invClass);
  });
  it('spells out both numbers rather than leaving the household to subtract', () => {
    expect(partPaidSummary(partPaid)).toBe('$20.00 of $40.00 paid');
  });
  it('says nothing at all when the invoice is not part-paid', () => {
    expect(partPaidSummary({ partiallyPaid: false, paidCents: 0, total: 40 })).toBeNull();
    // Not even when a stale paidCents is present without the flag.
    expect(partPaidSummary({ partiallyPaid: false, paidCents: 2000, total: 40 })).toBeNull();
  });
});

describe('a quote the household answered (issue #385)', () => {
  const quote = { status: 'quote', creditRedeemedAtMs: null, partiallyPaid: false } as const;
  it('reads DECLINED once they have turned it down, not QUOTE', () => {
    // "QUOTE" on a quote nobody can answer any more leaves the household
    // waiting for a decision they already made.
    expect(invoiceRowStatusInfo({ ...quote, quoteDecision: 'denied' }).chipLabel).toBe('DECLINED');
    expect(invoiceRowStatusInfo({ ...quote, quoteDecision: null }).chipLabel).toBe('QUOTE');
  });
  it('leaves every other invoice exactly as it was', () => {
    expect(invoiceRowStatusInfo({ status: 'open', creditRedeemedAtMs: null, partiallyPaid: false, quoteDecision: null }))
      .toEqual(invoiceStatusInfo('open', null));
    expect(invoiceRowStatusInfo({ status: 'open', creditRedeemedAtMs: null, partiallyPaid: true, quoteDecision: null }))
      .toEqual(partPaidStatusInfo());
    // An ACCEPTED quote is an open invoice by then, and reads like one.
    expect(invoiceRowStatusInfo({ status: 'open', creditRedeemedAtMs: null, partiallyPaid: false, quoteDecision: 'accepted' }).chipLabel)
      .toBe('PENDING');
  });
  it('names the day a decision was made, and says nothing when there is none', () => {
    expect(longDateLabelFromMs(Date.UTC(2026, 7, 18, 18, 0))).toContain('2026');
    expect(longDateLabelFromMs(null)).toBeNull();
  });
});
describe('offersPayment (docket Q5: a paid invoice takes no payment)', () => {
  it('only an open, unpaid invoice with a balance', () => {
    expect(offersPayment({ status: 'open', amountDue: 40, isPaid: false })).toBe(true);
    expect(offersPayment({ status: 'open', amountDue: 40, isPaid: true })).toBe(false);
    expect(offersPayment({ status: 'paid', amountDue: 40, isPaid: true })).toBe(false);
    expect(offersPayment({ status: 'paid', amountDue: 40, isPaid: false })).toBe(false);
    expect(offersPayment({ status: 'open', amountDue: 0, isPaid: false })).toBe(false);
    expect(offersPayment({ status: 'quote', amountDue: 40, isPaid: false })).toBe(false);
  });
});

// ISSUE #1039: a SECONDARY with billing access can accept/decline a quote
// too (D-2026-09-28-BILLING-ACCESS-PAYS), so "You accepted/declined this"
// can no longer assume the signed-in viewer is always the one who answered.
describe('quoteActorLabel', () => {
  it('says "You" when the viewer is the one who decided', () => {
    expect(quoteActorLabel({ quoteDecidedByUid: 'u1', quoteDecidedByName: 'Sam' }, 'u1')).toBe('You');
  });
  it('names the actor when someone else in the household decided', () => {
    expect(quoteActorLabel({ quoteDecidedByUid: 'u1', quoteDecidedByName: 'Sam' }, 'u2')).toBe('Sam');
  });
  it('says "You" off the uid alone when no name was stored', () => {
    expect(quoteActorLabel({ quoteDecidedByUid: 'u1', quoteDecidedByName: null }, 'u1')).toBe('You');
  });
  it('still names the actor with no viewer to compare against', () => {
    expect(quoteActorLabel({ quoteDecidedByUid: 'u1', quoteDecidedByName: 'Sam' }, null)).toBe('Sam');
  });
  it('is null when the doc carries neither field (no actor to match or name)', () => {
    expect(quoteActorLabel({ quoteDecidedByUid: null, quoteDecidedByName: null }, 'u1')).toBeNull();
  });
});

describe('declinedRowLabel', () => {
  it('"You declined this" for the viewer, the actor\'s name for anyone else', () => {
    expect(declinedRowLabel({ quoteDecidedByUid: 'u1', quoteDecidedByName: 'Sam' }, 'u1')).toBe('You declined this');
    expect(declinedRowLabel({ quoteDecidedByUid: 'u1', quoteDecidedByName: 'Sam' }, 'u2')).toBe('Sam declined this');
  });
  it('falls back to bare "Declined" rather than guessing a subject', () => {
    expect(declinedRowLabel({ quoteDecidedByUid: null, quoteDecidedByName: null }, 'u1')).toBe('Declined');
  });
});

// #2090: written off is its own label, never Paid, and never a way to pay.
describe('#2090 written off', () => {
  it('is labelled Written off', () => {
    expect(invoiceStatusInfo('written_off', null)).toEqual({
      label: 'Written off',
      chipLabel: 'WRITTEN OFF',
      cssClass: 'writtenoff',
      invClass: '',
    });
  });
  it('offers no payment', () => {
    expect(offersPayment({ status: 'written_off', amountDue: 0, isPaid: false })).toBe(false);
  });
  it('counts only the recorded payments as paid, never total minus balance', () => {
    expect(paidDollarsOf({ status: 'written_off', paidCents: 0, total: 50, amountDue: 0 })).toBe(0);
    expect(paidDollarsOf({ status: 'written_off', paidCents: 2000, total: 50, amountDue: 0 })).toBe(20);
    // Every other state keeps the legacy fallback.
    expect(paidDollarsOf({ status: 'paid', paidCents: 0, total: 50, amountDue: 0 })).toBe(50);
  });
});

describe('#1848: how the portal names an invoice', () => {
  it('prints the number after the noun', () => {
    expect(invoiceName({ status: 'open', invoiceNumber: '1042' })).toBe('Invoice #1042');
    expect(invoiceName({ status: 'paid', invoiceNumber: ' INV-2027-0001 ' })).toBe('Invoice #INV-2027-0001');
    expect(invoiceName({ status: 'quote', invoiceNumber: 'Q-7' })).toBe('Quote #Q-7');
  });

  it('says so in words when there is no number, whatever shape "none" arrives in', () => {
    expect(invoiceName({ status: 'open', invoiceNumber: null })).toBe('Invoice with no number');
    expect(invoiceName({ status: 'open', invoiceNumber: '' })).toBe('Invoice with no number');
    expect(invoiceName({ status: 'open', invoiceNumber: '   ' })).toBe('Invoice with no number');
    expect(invoiceName({ status: 'quote', invoiceNumber: null })).toBe('Quote with no number');
  });

  it('a server older than the field sends no key: the bare noun, not a claim that there is no number', () => {
    expect(invoiceName({ status: 'open' })).toBe('Invoice');
    expect(invoiceName({ status: 'quote' })).toBe('Quote');
  });

  it('names the invoice a credit was spent on by its number, or in words', () => {
    expect(invoiceNumberOrWords('INV-1009')).toBe('INV-1009');
    expect(invoiceNumberOrWords(null)).toBe('an invoice with no number');
    expect(invoiceNumberOrWords('')).toBe('an invoice with no number');
    expect(invoiceNumberOrWords(undefined)).toBe('an invoice with no number');
  });
});
describe('Payment History rows (#2334)', () => {
  it('reads the server words, and never a stored stripe or a blank', () => {
    expect(paymentRowMethodLabel({ methodLabel: 'Klarna' })).toBe('Klarna');
    expect(paymentRowMethodLabel({ methodLabel: 'stripe' })).toBe('Online payment');
    expect(paymentRowMethodLabel({ methodLabel: '  ' })).toBe('Payment');
  });
  it('spells the day out, and says nothing for a row with none', () => {
    expect(paymentRowDayLabel({ paidDay: '2026-11-20' })).toBe('Nov 20, 2026');
    expect(paymentRowDayLabel({ paidDay: null })).toBeNull();
  });
  it('an older server with no payments key reads as no rows', () => {
    expect(paymentHistoryOf({})).toEqual([]);
    expect(paymentHistoryOf({ payments: null })).toEqual([]);
  });
  it('account credit is the credit tile', () => {
    expect(paymentRowIsCredit({ methodLabel: 'Account credit' })).toBe(true);
    expect(paymentRowIsCredit({ methodLabel: 'Card' })).toBe(false);
  });
});

describe('#1976 past due', () => {
  const open = { status: 'open' as const, creditRedeemedAtMs: null, partiallyPaid: false, quoteDecision: null };
  it('an open invoice whose due day has passed is past due, and says when it was due', () => {
    expect(isInvoicePastDue({ ...open, dueDate: '2026-11-01' }, '2026-11-12')).toBe(true);
    expect(pastDueLine({ ...open, dueDate: '2026-11-01' }, '2026-11-12')).toBe('Due Nov 1, 2026, now past due');
    expect(pastDueLine({ ...open, dueDate: '2026-11-11' }, '2026-11-12')).toBe('Due Nov 11, 2026, now past due');
  });
  it('due today, due later, no due date or an unreadable one is not past due', () => {
    expect(pastDueLine({ ...open, dueDate: '2026-11-12' }, '2026-11-12')).toBeNull();
    expect(pastDueLine({ ...open, dueDate: '2026-12-01' }, '2026-11-12')).toBeNull();
    expect(pastDueLine({ ...open, dueDate: null }, '2026-11-12')).toBeNull();
    expect(pastDueLine({ ...open, dueDate: 'Net 14' }, '2026-11-12')).toBeNull();
  });
  it('only an open bill is ever past due', () => {
    for (const status of ['paid', 'draft', 'quote', 'zero', 'credit', 'redeemed', 'cancelled', 'written_off'] as const) {
      expect(isInvoicePastDue({ status, dueDate: '2020-01-01' }, '2026-11-12')).toBe(false);
    }
  });
  it('PAST DUE outranks PART PAID, and a declined quote stays declined', () => {
    expect(invoiceRowStatusInfo({ ...open, partiallyPaid: true, dueDate: '2020-01-01' }, '2026-11-12').chipLabel).toBe('PAST DUE');
    expect(invoiceRowStatusInfo({ ...open, partiallyPaid: true, dueDate: '2999-01-01' }, '2026-11-12').chipLabel).toBe('PART PAID');
    expect(invoiceRowStatusInfo({ ...open, dueDate: '2020-01-01' }, '2026-11-12').label).toBe('Past due');
    expect(
      invoiceRowStatusInfo({ ...open, status: 'quote', quoteDecision: 'denied', dueDate: '2020-01-01' }, '2026-11-12').chipLabel,
    ).toBe('DECLINED');
  });
  it('localTodayIso reads the local calendar day', () => {
    expect(localTodayIso(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
