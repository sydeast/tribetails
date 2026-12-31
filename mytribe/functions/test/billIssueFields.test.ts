import { describe, it, expect } from 'vitest';
import {
  DUE_BEFORE_SEND_CODE,
  DUE_BEFORE_SEND_MESSAGE,
  billIssueFields,
  billTermsSource,
  pickedTermsCodeOf,
  resolveStructuredTerms,
  type InvoiceTermsSettings,
} from '../src/lib/invoiceCreateFields';
import type { InvoiceTermsCode } from '../src/lib/invoiceTerms';

/**
 * #2246 (operator ruling 2026-12-01): when a saved draft or quote becomes a
 * bill, its due date comes from the Business Settings Payment terms, counted
 * from the day it goes out. The day it was made never counts. Made Monday
 * Nov 16, sent Thursday Nov 19.
 */
const MONDAY = '2026-11-16';
const THURSDAY = '2026-11-19';
const TZ = 'America/Chicago';

function settings(paymentTerms: InvoiceTermsCode = 'due_on_receipt'): InvoiceTermsSettings {
  return { timeZone: TZ, paymentTerms };
}

function send(
  doc: Record<string, unknown>,
  opts: { serviceDates?: string[]; mode?: 'send' | 'accept'; terms?: InvoiceTermsCode } = {},
) {
  return billIssueFields({
    doc,
    issueDay: THURSDAY,
    serviceDates: opts.serviceDates ?? [],
    settings: settings(opts.terms),
    mode: opts.mode ?? 'send',
  });
}

describe('billIssueFields: the Business Settings terms, counted from the send day', () => {
  it('due on receipt: dated and due the day it goes out, never the day the draft was made', () => {
    expect(send({ date: MONDAY, dueDate: MONDAY, termsCode: 'due_on_receipt', terms: 'Due on receipt' })).toEqual({
      ok: true,
      fields: {
        date: THURSDAY,
        dueDate: THURSDAY,
        termsCode: 'due_on_receipt',
        pickedTermsCode: 'due_on_receipt',
        terms: 'Due on receipt',
      },
    });
  });

  it('the Settings terms replace terms the draft was saved with', () => {
    const out = send(
      { date: MONDAY, dueDate: '2026-11-23', termsCode: 'net_7', pickedTermsCode: 'net_7' },
      { serviceDates: ['2026-11-21T15:00:00Z'], terms: 'net_2_after_last_visit' },
    );
    expect(out).toEqual({
      ok: true,
      fields: {
        date: THURSDAY,
        dueDate: '2026-11-23',
        termsCode: 'net_2_after_last_visit',
        pickedTermsCode: 'net_2_after_last_visit',
        terms: 'Due 2 days after the last KinCare session',
      },
    });
  });

  it('a visit count runs from the visits, read on the business clock', () => {
    // 7 PM Nov 20 in Chicago is 01:00 Nov 21 in UTC.
    const out = send(
      { date: MONDAY, dueDate: MONDAY, termsCode: 'due_on_receipt' },
      { serviceDates: ['2026-11-21T01:00:00.000Z'], terms: 'net_14_after_last_visit' },
    );
    expect(out).toMatchObject({
      ok: true,
      fields: { date: THURSDAY, dueDate: '2026-12-04', termsCode: 'net_14_after_last_visit' },
    });
  });

  it('a visit count that lands before the send day is due on receipt (the #1966 floor), and the pick is kept', () => {
    const out = send(
      { date: MONDAY, dueDate: MONDAY, termsCode: 'due_on_receipt' },
      { serviceDates: ['2026-11-12T15:00:00Z'], terms: 'net_3_after_last_visit' },
    );
    expect(out).toEqual({
      ok: true,
      fields: {
        date: THURSDAY,
        dueDate: THURSDAY,
        termsCode: 'due_on_receipt',
        pickedTermsCode: 'net_3_after_last_visit',
        terms: 'Due on receipt',
      },
    });
  });

  it('a visit rule with no visits yet is due on receipt, from the send day', () => {
    expect(send({ date: MONDAY, termsCode: 'due_on_receipt' }, { terms: 'due_on_last_visit' })).toMatchObject({
      ok: true,
      fields: { date: THURSDAY, dueDate: THURSDAY, termsCode: 'due_on_receipt', pickedTermsCode: 'due_on_last_visit' },
    });
  });

  it('a date set later than the send day was set on purpose and is kept', () => {
    expect(send({ date: '2026-11-25', dueDate: '2026-11-25', termsCode: 'due_on_receipt' })).toEqual({
      ok: true,
      fields: {
        dueDate: '2026-11-25',
        termsCode: 'due_on_receipt',
        pickedTermsCode: 'due_on_receipt',
        terms: 'Due on receipt',
      },
    });
  });

  it('a draft with no date and no terms is dated the send day and takes the Settings terms', () => {
    expect(send({ dueDate: '', terms: '' })).toMatchObject({
      ok: true,
      fields: { date: THURSDAY, dueDate: THURSDAY, termsCode: 'due_on_receipt' },
    });
  });

  it('the older invoiceDueDate spelling follows the new due date when the doc carries it', () => {
    expect(send({ date: MONDAY, dueDate: MONDAY, invoiceDueDate: MONDAY, termsCode: 'due_on_receipt' })).toMatchObject({
      ok: true,
      fields: { dueDate: THURSDAY, invoiceDueDate: THURSDAY },
    });
  });
});

describe('billIssueFields: a due date picked by hand', () => {
  it('is kept when it is on or after the send day', () => {
    expect(send({ date: MONDAY, dueDate: THURSDAY, termsCode: 'custom' })).toEqual({ ok: true, fields: { date: THURSDAY } });
    expect(send({ date: MONDAY, dueDate: '2026-11-30', terms: 'Pay at the first visit' })).toEqual({
      ok: true,
      fields: { date: THURSDAY },
    });
  });

  it('refuses the office send when it has already passed, saying what to do', () => {
    for (const doc of [
      { date: MONDAY, dueDate: '2026-11-18', termsCode: 'custom' },
      { date: MONDAY, dueDate: '2026-11-18', terms: 'Net 2' },
      { date: MONDAY, dueDate: '2026-11-18', termsCode: 'due_on_receipt', pickedTermsCode: 'custom' },
    ]) {
      expect(send(doc)).toEqual({ ok: false, code: DUE_BEFORE_SEND_CODE, message: DUE_BEFORE_SEND_MESSAGE });
    }
    expect(DUE_BEFORE_SEND_MESSAGE).not.toMatch(/—|–/);
  });

  it('on a household accept, is brought up to the accept day instead (the household cannot send it back)', () => {
    expect(send({ date: MONDAY, dueDate: '2020-01-01', termsCode: 'custom' }, { mode: 'accept' })).toEqual({
      ok: true,
      fields: { date: THURSDAY, dueDate: THURSDAY },
    });
  });
});

describe('billIssueFields: nothing to work from', () => {
  it('an unreadable send day changes nothing', () => {
    expect(
      billIssueFields({
        doc: { date: MONDAY, termsCode: 'due_on_receipt' },
        issueDay: '',
        serviceDates: [],
        settings: settings(),
        mode: 'send',
      }),
    ).toEqual({ ok: true, fields: {} });
  });
});

describe('billTermsSource: the one choice the send and the accept share', () => {
  it('reads the Settings code for every rule, whatever the draft carried', () => {
    expect(billTermsSource({ termsCode: 'net_30' }, 'due_on_first_visit')).toEqual({
      kind: 'settings',
      code: 'due_on_first_visit',
    });
    expect(billTermsSource({}, 'due_on_receipt')).toEqual({ kind: 'settings', code: 'due_on_receipt' });
  });

  it('keeps a hand-picked date', () => {
    expect(billTermsSource({ termsCode: 'custom', dueDate: THURSDAY }, 'due_on_receipt')).toEqual({ kind: 'hand' });
    expect(billTermsSource({ dueDate: THURSDAY, terms: 'Net 2' }, 'due_on_receipt')).toEqual({ kind: 'hand' });
  });
});

describe('#2504: the picked terms are kept beside the ones that applied', () => {
  it('a visit rule with no visits stores due on receipt as applied and the rule as picked', () => {
    const out = resolveStructuredTerms({
      termsCode: 'net_7_after_last_visit',
      date: MONDAY,
      dueDate: '',
      serviceDates: [],
      now: MONDAY,
      timeZone: TZ,
    });
    expect(out).toEqual({
      ok: true,
      fields: {
        terms: 'Due on receipt',
        termsCode: 'due_on_receipt',
        dueDate: MONDAY,
        pickedTermsCode: 'net_7_after_last_visit',
      },
    });
  });

  it('a re-count starts from the pick, then the stored code, then nothing', () => {
    expect(pickedTermsCodeOf({ termsCode: 'due_on_receipt', pickedTermsCode: 'net_7_after_last_visit' })).toBe(
      'net_7_after_last_visit',
    );
    expect(pickedTermsCodeOf({ termsCode: 'net_14' })).toBe('net_14');
    expect(pickedTermsCodeOf({ termsCode: '', pickedTermsCode: '' })).toBeNull();
  });
});
