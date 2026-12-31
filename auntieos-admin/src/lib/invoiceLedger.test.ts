import { describe, expect, it } from 'vitest';
import {
  ledgerCoversBalance,
  ledgerRowCameOffABalance,
  ledgerRowAppliedLabel,
  ledgerRowBalanceCents,
  ledgerRowCaveat,
  ledgerRowTotalCents,
  ledgerRowTowardBillCents,
  paymentDayLabel,
  paymentMethodLabel,
  BROUGHT_OVER_LINE,
  broughtOverCents,
  paymentsPanelIsEmpty,
  paymentsTotalCents,
  sessionDayLabel,
  sessionServiceLabel,
  sessionStatusLabel,
  sessionsWithBrokenBacklink,
} from './invoiceLedger';
import type {
  GetInvoiceLedgerResultLedgerPayment,
  GetInvoiceLedgerResultSession,
} from '../contracts/invoiceContracts.generated';

function session(over: Partial<GetInvoiceLedgerResultSession> = {}): GetInvoiceLedgerResultSession {
  return {
    sessionId: 's1',
    serviceType: 'Dog walking',
    status: 'COMPLETED',
    startTime: '2026-07-10T14:00:00Z',
    completedAt: null,
    durationMinutes: 30,
    linkedBack: true,
    ...over,
  };
}

describe('paymentDayLabel', () => {
  it('#1968: reads the payment on the business clock, never the UTC day', () => {
    // 8:30 PM on Jul 20 in Chicago; its first ten characters say Jul 21.
    expect(paymentDayLabel('2026-07-21T01:30:00Z', 'America/Chicago')).toBe('Jul 20, 2026');
    // The same instant east of UTC is the 21st.
    expect(paymentDayLabel('2026-07-21T01:30:00Z', 'Europe/Berlin')).toBe('Jul 21, 2026');
    // No zone given: the server's default, America/Chicago.
    expect(paymentDayLabel('2026-07-21T01:30:00Z')).toBe('Jul 20, 2026');
    // A bare day is that day; unreadable text keeps its first ten characters.
    expect(paymentDayLabel('2026-07-20')).toBe('Jul 20, 2026');
    expect(paymentDayLabel('July 20th, paid by check')).toBe('July 20th, paid by check');
  });
  it('says a payment carries no date rather than rendering a blank', () => {
    expect(paymentDayLabel(null)).toBe('no date recorded');
    expect(paymentDayLabel('')).toBe('no date recorded');
  });
});

describe('paymentMethodLabel', () => {
  it('passes a real method through', () => {
    expect(paymentMethodLabel('check')).toBe('check');
  });

  it('reports a blank method as unrecorded, never as an empty cell or "unknown"', () => {
    // markInvoicePaid stores an explicit null when the operator left it blank.
    // A payment recorded in a hurry is still a payment.
    expect(paymentMethodLabel(null)).toBe('no method recorded');
    expect(paymentMethodLabel('   ')).toBe('no method recorded');
  });

  // #2334: a checkout payment reads as what it was paid with.
  it("uses the server's plain words for a checkout payment", () => {
    expect(paymentMethodLabel('stripe', 'Klarna')).toBe('Klarna');
    expect(paymentMethodLabel('stripe', 'Card')).toBe('Card');
    expect(paymentMethodLabel('stripe', 'Online payment')).toBe('Online payment');
  });

  it('never shows the stored word "stripe", even from a server older than the label', () => {
    expect(paymentMethodLabel('stripe')).toBe('Online payment');
    expect(paymentMethodLabel('stripe', '')).toBe('Online payment');
    expect(paymentMethodLabel('Stripe', null)).toBe('Online payment');
  });

  it('a blank label leaves a hand-recorded method and a blank one as they were', () => {
    expect(paymentMethodLabel('Venmo', '')).toBe('Venmo');
    expect(paymentMethodLabel(null, '')).toBe('no method recorded');
  });
});

describe('sessionDayLabel', () => {
  it('#1968: the business day of startTime, the day the invoice line names', () => {
    // Started 9 PM Jul 10 in Chicago, finished 12:30 AM Jul 11: one visit, Jul 10.
    expect(
      sessionDayLabel({ completedAt: '2026-07-11T05:30:00Z', startTime: '2026-07-11T02:00:00Z' }, 'America/Chicago'),
    ).toBe('Jul 10, 2026');
    expect(sessionDayLabel({ completedAt: null, startTime: '2026-07-10T14:00:00Z' }, 'America/Chicago')).toBe(
      'Jul 10, 2026',
    );
  });
  it('falls back to completedAt only when the visit has no start on file', () => {
    expect(sessionDayLabel({ completedAt: '2026-07-11T02:00:00Z', startTime: '' }, 'America/Chicago')).toBe(
      'Jul 10, 2026',
    );
  });
  it('names the unplaceable visit rather than showing a blank', () => {
    // An empty startTime sorts before every real date, so no date window can
    // reach it. That is the shape listUninvoicedSessions reports as `unplaceable`.
    expect(sessionDayLabel({ completedAt: null, startTime: '' })).toBe('no date on the visit');
  });
});

describe('sessionStatusLabel', () => {
  it('opens out the stored SCREAMING_SNAKE for reading', () => {
    expect(sessionStatusLabel('ON_MY_WAY')).toBe('on my way');
    expect(sessionStatusLabel('COMPLETED')).toBe('completed');
  });

  it('normalizes for display only and never folds one spelling onto another', () => {
    // CANCELED and CANCELLED are two things this collection genuinely stores.
    // Mapping them together would be classification, and this panel reports
    // what the visit doc says.
    expect(sessionStatusLabel('CANCELED')).toBe('canceled');
    expect(sessionStatusLabel('CANCELLED')).toBe('cancelled');
  });

  it('says a visit carries no status rather than rendering nothing', () => {
    expect(sessionStatusLabel('')).toBe('no status');
  });
});

describe('sessionServiceLabel', () => {
  it('stands in for a blank service type', () => {
    expect(sessionServiceLabel('')).toBe('Visit');
    expect(sessionServiceLabel('Dog walking')).toBe('Dog walking');
  });
});

describe('ledgerRowTotalCents', () => {
  it('adds the gratuity once', () => {
    expect(ledgerRowTotalCents({ amountCents: 3000, tipCents: 500 })).toBe(3500);
  });
});

describe('paymentsTotalCents', () => {
  it('sums the subcollection rows the panel is showing', () => {
    expect(paymentsTotalCents([{ amountCents: 2000 }, { amountCents: 1500 }])).toBe(3500);
  });

  it('is 0 for no payments, which is a real answer and not a missing one', () => {
    expect(paymentsTotalCents([])).toBe(0);
  });
  it('#2470 adds what was paid before the invoice was brought over', () => {
    expect(paymentsTotalCents([{ amountCents: 1000 }], 1500)).toBe(2500);
    expect(paymentsTotalCents([], 1500)).toBe(1500);
  });
});
describe('#2470 the brought-over line', () => {
  it('reads only a positive whole number of cents', () => {
    expect(broughtOverCents({ broughtOverPaidCents: 1500 })).toBe(1500);
    expect(broughtOverCents({})).toBe(0);
    expect(broughtOverCents({ broughtOverPaidCents: -1 })).toBe(0);
    expect(broughtOverCents({ broughtOverPaidCents: 1.5 })).toBe(0);
  });
  it('keeps the panel from reading empty', () => {
    expect(paymentsPanelIsEmpty({ payments: [], ledgerPayments: [], broughtOverPaidCents: 1500 })).toBe(false);
    expect(paymentsPanelIsEmpty({ payments: [], ledgerPayments: [], broughtOverPaidCents: 0 })).toBe(true);
  });
  it('is named in plain words', () => {
    expect(BROUGHT_OVER_LINE).toBe('Paid in the old system');
  });
});

describe('sessionsWithBrokenBacklink', () => {
  it('finds the visits whose own invoiceId does not point back', () => {
    const broken = sessionsWithBrokenBacklink([
      session({ sessionId: 'ok' }),
      session({ sessionId: 'half', linkedBack: false }),
    ]);
    expect(broken.map((s) => s.sessionId)).toEqual(['half']);
  });
});

describe('ledgerRowTowardBillCents', () => {
  it('is the amount less the tip inside it', () => {
    expect(ledgerRowTowardBillCents({ amountCents: 13750, tipCents: 1000 })).toBe(12750);
  });
  it('is the whole amount on a row with no tip', () => {
    expect(ledgerRowTowardBillCents({ amountCents: 3000, tipCents: 0 })).toBe(3000);
  });
  it('is zero when the tip is the whole payment', () => {
    expect(ledgerRowTowardBillCents({ amountCents: 1000, tipCents: 1000 })).toBe(0);
  });
  it('never goes below zero', () => {
    expect(ledgerRowTowardBillCents({ amountCents: 500, tipCents: 2000 })).toBe(0);
  });
});
describe('ledgerCoversBalance', () => {
  it('flags the Stripe case: ledger rows covering a balance nothing settled', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 4000,
        ledgerPayments: [{ amountCents: 4000, tipCents: 0 }],
      }),
    ).toBe(true);
  });

  // #2413: the amount is gross and the tip is inside it. A tip is never applied
  // to a bill, so what a row puts toward the balance is its amount less its tip.
  it('stays quiet on a $100.00 payment with a $10.00 tip against $100.00 owed: it covers $90.00', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 10000,
        ledgerPayments: [{ amountCents: 10000, tipCents: 1000 }],
      }),
    ).toBe(false);
  });
  it('does not add the tip on top of the amount', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 4000,
        ledgerPayments: [{ amountCents: 3600, tipCents: 500 }],
      }),
    ).toBe(false);
  });
  it('stays quiet on the reported case: $100.00 owed, one $95.00 payment with a $10.00 tip inside it', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 10000,
        ledgerPayments: [{ amountCents: 9500, tipCents: 1000 }],
      }),
    ).toBe(false);
  });
  it('adds several tipped rows by amount less tip, to the cent', () => {
    const rows = [
      { amountCents: 5000, tipCents: 800 },
      { amountCents: 4000, tipCents: 700 },
    ];
    // $42.00 + $33.00 = $75.00 toward the bill, out of $90.00 collected.
    expect(ledgerCoversBalance({ amountDueCents: 9000, ledgerPayments: rows })).toBe(false);
    expect(ledgerCoversBalance({ amountDueCents: 7501, ledgerPayments: rows })).toBe(false);
    expect(ledgerCoversBalance({ amountDueCents: 7500, ledgerPayments: rows })).toBe(true);
  });
  it('flags a tipped row when the amount less the tip meets the balance', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 4000,
        ledgerPayments: [{ amountCents: 4500, tipCents: 500 }],
      }),
    ).toBe(true);
  });
  it('lets a row whose tip is larger than its amount count for nothing, not for less than nothing', () => {
    const rows = [
      { amountCents: 500, tipCents: 2000 },
      { amountCents: 4000, tipCents: 0 },
    ];
    // Unfloored, the first row would take $15.00 off the second and hide the warning.
    expect(ledgerCoversBalance({ amountDueCents: 4000, ledgerPayments: rows })).toBe(true);
    expect(ledgerCoversBalance({ amountDueCents: 4001, ledgerPayments: rows })).toBe(false);
  });
  it('stays quiet on a settled invoice, where a ledger row is just the receipt', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 0,
        ledgerPayments: [{ amountCents: 4000, tipCents: 0 }],
      }),
    ).toBe(false);
  });

  it('stays quiet when the ledger falls short: a partial is not a contradiction', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 4000,
        ledgerPayments: [{ amountCents: 1000, tipCents: 0 }],
      }),
    ).toBe(false);
  });

  it('stays quiet when there is no ledger row at all', () => {
    expect(ledgerCoversBalance({ amountDueCents: 4000, ledgerPayments: [] })).toBe(false);
  });
  // #2467: a row that already came off a balance is not money the balance has not seen.
  it('#2467 leaves out a part payment that was applied to this invoice', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 4000,
        ledgerPayments: [{ amountCents: 6000, tipCents: 0, appliedCents: 6000 }],
      }),
    ).toBe(false);
  });
  it('#2467 leaves out a row whose leftover went to account credit', () => {
    expect(
      ledgerCoversBalance({
        amountDueCents: 11700,
        ledgerPayments: [{ amountCents: 60000, tipCents: 0, appliedCents: 10000 }],
      }),
    ).toBe(false);
  });
  it('#2467 still flags a card row that applied nothing, beside one that did', () => {
    const rows = [
      { amountCents: 6000, tipCents: 0, appliedCents: 6000 },
      { amountCents: 4000, tipCents: 0, appliedCents: 0 },
    ];
    expect(ledgerCoversBalance({ amountDueCents: 4000, ledgerPayments: rows })).toBe(true);
    expect(ledgerCoversBalance({ amountDueCents: 4001, ledgerPayments: rows })).toBe(false);
  });
  it('#2467 a row that applied money came off a balance; one that applied none did not', () => {
    expect(ledgerRowCameOffABalance({ appliedCents: 1 })).toBe(true);
    expect(ledgerRowCameOffABalance({ appliedCents: 0 })).toBe(false);
    expect(ledgerRowCameOffABalance({})).toBe(false);
  });
});
/**
 * ── THE PAYMENT HISTORY COLUMNS, 2026-08-04 ───────────────────────────────
 *
 * Three columns her production screen has always had were missing here
 * (Applied to #n, Tip, Balance), plus Fee, which nothing in this system stored.
 * Invoice #1029 is why it mattered: Amount $137.50, Applied $127.50, Tip $7.29,
 * Balance $0.00, and $2.71 nobody could account for.
 */
function ledgerRow(over: Partial<GetInvoiceLedgerResultLedgerPayment> = {}) {
  return {
    paymentId: 'r1',
    amountCents: 13750,
    amountResolved: true,
    tipCents: 1000,
    feeCents: 271,
    tipBasis: 'gross' as const,
    reconciles: true,
    appliedCents: 12750,
    unappliedCents: 0,
    proceedsCents: 13479,
    autoApply: false,
    appliedInvoiceId: 'inv1029',
    appliedInvoiceNumber: '1029',
    method: 'venmo',
    reference: 'VN-1029',
    date: 'February 17, 2026',
    notes: '',
    recordedBy: 'admin1',
    ...over,
  };
}
describe('ledgerRowBalanceCents', () => {
  it('is the leftover after the bill and the gross tip, which is #1029 closing at zero', () => {
    const row = ledgerRow();
    expect(ledgerRowBalanceCents(row)).toBe(0);
    // amount = applied + tipGross + balance
    expect(row.appliedCents + row.tipCents + ledgerRowBalanceCents(row)).toBe(row.amountCents);
  });
  it('is the money over on a payment bigger than the bill', () => {
    expect(
      ledgerRowBalanceCents(ledgerRow({ amountCents: 30000, appliedCents: 18000, tipCents: 0, unappliedCents: 12000 })),
    ).toBe(12000);
  });
  it('reports a negative leftover rather than flooring it at zero', () => {
    expect(ledgerRowBalanceCents(ledgerRow({ unappliedCents: -500 }))).toBe(-500);
  });
});
describe('ledgerRowAppliedLabel', () => {
  it('prefers the human invoice number, prefixed the way the operator writes it', () => {
    expect(ledgerRowAppliedLabel(ledgerRow())).toBe('#1029');
  });
  it('#2420: says so in plain words when the invoice carries no number, never its stored id', () => {
    const label = ledgerRowAppliedLabel(ledgerRow({ appliedInvoiceNumber: '' }));
    expect(label).toBe('an invoice with no number');
    expect(label).not.toContain('inv1029');
    expect(ledgerRowAppliedLabel(ledgerRow({ appliedInvoiceNumber: '  ' }))).toBe('an invoice with no number');
  });
  it('is EMPTY when the payment touched no balance, so the cell can say so', () => {
    // Never "$0.00 applied": a payment that applied to nothing is a different
    // fact from one that applied zero dollars.
    expect(ledgerRowAppliedLabel(ledgerRow({ appliedInvoiceId: '', appliedInvoiceNumber: '' }))).toBe('');
  });
  it('ignores whitespace-only values, which are blanks with a space in them', () => {
    expect(
      ledgerRowAppliedLabel(ledgerRow({ appliedInvoiceId: '  ', appliedInvoiceNumber: ' ' })),
    ).toBe('');
  });
});
describe('ledgerRowCaveat: the rows that cannot be made to add up', () => {
  it('is silent on a row this system wrote, which reconciles on its own', () => {
    expect(ledgerRowCaveat(ledgerRow())).toBe('');
  });
  it('names the migrated row whose fee was dropped, and does NOT guess a gross tip', () => {
    // The gross cannot be recovered from a net tip whose deduction is unknown,
    // and a plausible guess would put a number that was never collected onto a
    // tax return.
    const caveat = ledgerRowCaveat(ledgerRow({ reconciles: false, tipCents: 729, feeCents: 0 }));
    expect(caveat).toMatch(/migrated without its processor fee/i);
    expect(caveat).toMatch(/no gross tip has been guessed/i);
  });
  it('names an over-applied row, which does not balance either', () => {
    expect(ledgerRowCaveat(ledgerRow({ unappliedCents: -500 }))).toMatch(/does not balance/i);
  });
  it('stays silent on a reconcilable row with no tip at all, which is every Stripe row', () => {
    expect(ledgerRowCaveat(ledgerRow({ tipCents: 0, reconciles: true }))).toBe('');
  });
  it('names the row whose amount could not be read, which reconciles() knows nothing about', () => {
    // THE ROW THAT FELL THROUGH EVERY EXISTING BRANCH. `amountResolved: false`
    // says the server could not interpret the stored figure at all; the row can
    // still carry `reconciles: true` and a non-negative balance, so before this
    // branch it produced no caveat and the table printed a confident $0.00.
    const caveat = ledgerRowCaveat(
      ledgerRow({ amountCents: 0, amountResolved: false, tipCents: 0, feeCents: 0, reconciles: true, appliedCents: 0, unappliedCents: 0 }),
    );
    expect(caveat).toMatch(/could not be read/i);
    expect(caveat).toMatch(/never a reading/i);
  });
  it('puts the unreadable amount FIRST, so an unreadable row is never described as a fee problem', () => {
    // A row can be both. Which sentence it gets matters: "the fee was dropped"
    // invites the operator to trust the amount beside it, and on this row the
    // amount is the part nobody can vouch for.
    const caveat = ledgerRowCaveat(
      ledgerRow({ amountCents: 0, amountResolved: false, reconciles: false, tipCents: 729, feeCents: 0 }),
    );
    expect(caveat).toMatch(/could not be read/i);
    expect(caveat).not.toMatch(/migrated without its processor fee/i);
  });
});
describe('#1568 paymentsPanelIsEmpty', () => {
  it('is empty only when neither list has a row', () => {
    expect(paymentsPanelIsEmpty({ payments: [], ledgerPayments: [] })).toBe(true);
  });
  it('is not empty when the payment exists only in the history (invoice #1018)', () => {
    expect(paymentsPanelIsEmpty({ payments: [], ledgerPayments: [{}] })).toBe(false);
  });
  it('is not empty when the payment exists only as a settlement row', () => {
    expect(paymentsPanelIsEmpty({ payments: [{}], ledgerPayments: [] })).toBe(false);
  });
});
