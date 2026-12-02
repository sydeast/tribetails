/**
 * The fields a new invoice does NOT have to be told (#408), worked out once for
 * both invoice-creating callables.
 *
 * `createInvoice` and `createQuote` are deliberately near-identical handlers,
 * and the two rules below have to be identical between them: a quote that dated
 * itself differently from the invoice it becomes would be a difference nobody
 * chose. So they live here, with the refusal text, rather than being typed
 * twice.
 *
 * THE SERVER OWNS THE DUE DATE WHENEVER THE TERMS ARE STRUCTURED, exactly as it
 * owns the total whenever the invoice is itemized. The client sends the date it
 * computed from the mirrored resolver; if that disagrees with the server's, the
 * write is REFUSED and both dates are named, rather than one being silently
 * substituted. Silently substituting would hide a client bug while changing
 * when a household is told their money is due.
 */
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import {
  invoiceTermsWords,
  isCalendarDay,
  parseInvoiceTermsCode,
  paymentTermsSettingOf,
  resolveDueDate,
  type InvoiceTermsCode,
} from './invoiceTerms';
import { BUSINESS_SETTINGS_DOC, FALLBACK_BUSINESS_TIME_ZONE, zonedNow } from './businessHours';
import { invoiceDayOf } from './invoiceDay';
import { boundSessionIds, storedSessionIds } from './invoiceSessionLinks';

/** How many visits a new invoice's terms may be resolved from. */
export const MAX_TERMS_SESSIONS = 100;

/**
 * The `startTime` day of each linked visit, for service-relative terms.
 *
 * Read from the SESSIONS THEMSELVES, never from anything the caller sends: the
 * whole value of a resolved due date is that it comes from the work, and a
 * caller-supplied list of dates would just be the typed due date again with
 * extra steps. A session that no longer exists contributes nothing rather than
 * failing the create; the resolver then says there are no visits to count from,
 * which is the true state of that invoice.
 */
export async function serviceDaysForSessions(
  firestore: Firestore,
  sessionIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(sessionIds.filter((id) => id.trim() !== ''))].slice(0, MAX_TERMS_SESSIONS);
  if (ids.length === 0) return [];
  const refs = ids.map((id) => firestore.collection('kin_care_sessions').doc(id));
  const snaps = await firestore.getAll(...refs);
  const days: string[] = [];
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const startTime = (snap.data() ?? {})['startTime'];
    if (typeof startTime === 'string' && startTime.trim() !== '') days.push(startTime);
  }
  return days;
}

export interface StructuredTermsInput {
  termsCode: InvoiceTermsCode;
  /** The invoice's own `date`, `YYYY-MM-DD` or blank. */
  date: string;
  /** What the caller says the due date is, `YYYY-MM-DD` or blank. */
  dueDate: string;
  /** ISO start times of the visits this invoice covers. */
  serviceDates: readonly string[];
  /** Today, `YYYY-MM-DD`. Passed in so this stays testable and timezone-free. */
  now: string;
  /**
   * #1966: the business's zone, so a visit's instant is counted on the
   * business's day. Omitted reads as America/Chicago.
   */
  timeZone?: string;
}

export type StructuredTermsOutcome =
  | {
      ok: true;
      /**
       * What goes on the doc: the rule in words, and the day it resolves to.
       * `termsCode` is the rule that decided the date; `pickedTermsCode` is the
       * one the office chose (#2504), which a later re-count starts from.
       */
      fields: { terms: string; termsCode: InvoiceTermsCode; dueDate: string; pickedTermsCode: InvoiceTermsCode };
    }
  | { ok: false; message: string; code: string };

/**
 * The stored `terms` / `dueDate` / `termsCode` for an invoice created with
 * structured terms, or the refusal that stops it being written.
 */
export function resolveStructuredTerms(input: StructuredTermsInput): StructuredTermsOutcome {
  const resolution = resolveDueDate(
    { code: input.termsCode, invoiceDate: input.date },
    input.serviceDates,
    input.now,
    input.timeZone,
  );
  // #1966: a visit rule on an invoice with no visits is due on receipt, and the
  // invoice says so: it stores the rule that decided the date.
  const applied = resolution.appliedCode;
  const words = invoiceTermsWords(applied);
  const sent = input.dueDate.trim();

  // Custom terms resolve to nothing by design: the operator's typed date IS the
  // answer, and there is nothing to check it against.
  if (input.termsCode === 'custom') {
    return {
      ok: true,
      fields: { terms: words, termsCode: input.termsCode, dueDate: sent, pickedTermsCode: input.termsCode },
    };
  }

  if (resolution.dueDate === null) {
    return {
      ok: false,
      code: 'invoice_terms_unresolvable',
      // `problem` already names what is missing and what to do about it.
      message: resolution.problem ?? 'These terms cannot work out a due date for this invoice.',
    };
  }

  // #1966 review: an installed client from before the invoice-date floor
  // previews the earlier day these terms used to work out to. That preview is
  // stale, not a disagreement: the server's own date (the invoice date) is the
  // one stored, so the older Android build and a cached web bundle still save.
  const staleEarlierPreview =
    resolution.beforeInvoiceDate && isCalendarDay(sent) && resolution.dueDate !== null && sent < resolution.dueDate;
  if (sent !== '' && sent !== resolution.dueDate && !staleEarlierPreview) {
    return {
      ok: false,
      code: 'invoice_due_date_mismatch',
      message: `The due date sent (${sent}) is not the date these terms work out to (${resolution.dueDate}, counting from ${resolution.basisDay ?? 'the invoice'}). The terms decide the due date, so send that date, or choose the terms that let you pick one yourself.`,
    };
  }

  return {
    ok: true,
    fields: { terms: words, termsCode: applied, dueDate: resolution.dueDate, pickedTermsCode: input.termsCode },
  };
}

/**
 * #2504: the terms a re-count starts from. The code the office picked
 * (`pickedTermsCode`) when the invoice carries one, else the stored code
 * (invoices from before the picked code was kept), else null (typed or
 * imported terms, which follow no rule).
 */
export function pickedTermsCodeOf(doc: Record<string, unknown>): InvoiceTermsCode | null {
  return parseInvoiceTermsCode(doc['pickedTermsCode']) ?? parseInvoiceTermsCode(doc['termsCode']);
}

/** #1966: what a new invoice's terms need from `business_settings`. */
export interface InvoiceTermsSettings {
  /** The business's zone, resolved as every server reader resolves it (#1109). */
  timeZone: string;
  /** Settings > Invoices > Payment terms; absent reads as due on receipt. */
  paymentTerms: InvoiceTermsCode;
}

/**
 * #1966: the business's payment terms and zone, from one settings read.
 * Fail-soft: an unreadable document gives the defaults (due on receipt,
 * America/Chicago), which is what an unset business has.
 */
export async function readInvoiceTermsSettings(firestore: Firestore): Promise<InvoiceTermsSettings> {
  let data: unknown;
  try {
    data = (await firestore.doc(BUSINESS_SETTINGS_DOC).get()).data();
  } catch {
    data = undefined;
  }
  return invoiceTermsSettingsOf(data);
}

/** The pure half of {@link readInvoiceTermsSettings}, on a settings document already in hand. */
export function invoiceTermsSettingsOf(settings: unknown): InvoiceTermsSettings {
  const doc = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>;
  const stored = typeof doc['timeZone'] === 'string' ? (doc['timeZone'] as string).trim() : '';
  return {
    timeZone: stored !== '' && zonedNow(0, stored) !== null ? stored : FALLBACK_BUSINESS_TIME_ZONE,
    paymentTerms: paymentTermsSettingOf(doc['invoicePaymentTerms']),
  };
}

/** Today on the business's clock, `YYYY-MM-DD`. */
export function businessToday(timeZone: string, nowMs: number = Date.now()): string {
  return (
    zonedNow(nowMs, timeZone)?.dateIso ??
    zonedNow(nowMs, FALLBACK_BUSINESS_TIME_ZONE)?.dateIso ??
    new Date(nowMs).toISOString().slice(0, 10)
  );
}

/**
 * #2246: WHEN A SAVED DRAFT OR QUOTE BECOMES A BILL, ITS DUE DATE COMES FROM
 * BUSINESS SETTINGS, COUNTED FROM THE DAY IT GOES OUT.
 *
 * Operator ruling 2026-12-01: "The bill's due date is based off what's listed
 * in Business Settings. Their creation date has no effect on the due date."
 *
 * WHAT WENT WRONG. A draft kept the date it was made on, and its due date was
 * worked out from that date when it was saved. Sent days later on "Due on
 * receipt" (the starting Payment terms) it arrived due on the day it was made,
 * already overdue, and the overdue notice went out at the next notice hour. A
 * quote accepted in MyTribe days after it was made became a bill the same way.
 *
 * THE RULE, at the office's send (`reviewAndSendDraftInvoice`) and at the
 * household's accept of a quote (`portal/quoteDecision.ts`):
 *
 *   - the invoice date moves up to that business day when it is earlier (or
 *     missing), so no later re-count (Edit) can count from the creation day
 *     again. A date later than that day was set on purpose and is kept;
 *   - the terms are Settings > Invoices > Payment terms as they stand that day
 *     ({@link billTermsSource}), counted from the visits and that date with the
 *     #1966 floor. The due date, the terms code, its words and the picked code
 *     are written together, so they agree;
 *   - a due date picked by hand (`custom`, or a typed date with no code) is the
 *     office's own date, not a count from any day, and is kept. One that has
 *     already passed refuses the office's send (`invoice_due_before_send`),
 *     saying what to do. A household accept cannot be sent back to the office,
 *     so there such a date is brought up to the accept day (`mode: 'accept'`).
 *
 * `billIssueFields` is PURE: the caller reads the settings and the visits
 * (`readVisitStartTimes`, inside its transaction, before any write) and writes
 * the fields it returns in the same write that makes the invoice open.
 */

/** `details.code` when a hand-picked due date has already passed on the send day. */
export const DUE_BEFORE_SEND_CODE = 'invoice_due_before_send';

/** The refusal, word for word what the admin clients show. */
export const DUE_BEFORE_SEND_MESSAGE =
  'The due date picked for this invoice is before today, and the invoice goes out dated today. Change the due date in Edit, then send it.';

/**
 * Where a bill's due date comes from when it goes out: the office's own date
 * (`hand`), or the Business Settings Payment terms (`settings`). The one place
 * that choice is made, for the send and the accept alike.
 */
export type BillTermsSource = { kind: 'hand' } | { kind: 'settings'; code: InvoiceTermsCode };

export function billTermsSource(doc: Record<string, unknown>, settingsCode: InvoiceTermsCode): BillTermsSource {
  const code = parseInvoiceTermsCode(doc['termsCode']);
  const picked = parseInvoiceTermsCode(doc['pickedTermsCode']);
  const typedDue = typeof doc['dueDate'] === 'string' ? doc['dueDate'].trim() : '';
  if (code === 'custom' || picked === 'custom' || (code === null && typedDue !== '')) return { kind: 'hand' };
  return { kind: 'settings', code: settingsCode };
}

export interface BillIssueInput {
  /** The invoice as stored. */
  doc: Record<string, unknown>;
  /** The business day it goes out (`businessToday(timeZone)`), `YYYY-MM-DD`. */
  issueDay: string;
  /** The `startTime` of every visit it bills. */
  serviceDates: readonly string[];
  /** The business's zone and Payment terms (`readInvoiceTermsSettings`). */
  settings: InvoiceTermsSettings;
  /** `send`: the office's send, which may refuse. `accept`: the household's accept, which never refuses. */
  mode: 'send' | 'accept';
}

export type BillIssueOutcome =
  | { ok: true; fields: Record<string, unknown> }
  | { ok: false; code: typeof DUE_BEFORE_SEND_CODE; message: string };

export function billIssueFields(input: BillIssueInput): BillIssueOutcome {
  const { doc, issueDay, serviceDates, settings, mode } = input;
  if (!isCalendarDay(issueDay)) return { ok: true, fields: {} };
  const stored = invoiceDayOf(doc['date']);
  const date = stored !== null && stored > issueDay ? stored : issueDay;
  const fields: Record<string, unknown> = date === stored ? {} : { date };
  const source = billTermsSource(doc, settings.paymentTerms);
  if (source.kind === 'settings') {
    const outcome = resolveStructuredTerms({
      termsCode: source.code,
      date,
      dueDate: '',
      serviceDates,
      now: issueDay,
      timeZone: settings.timeZone,
    });
    if (outcome.ok) return { ok: true, fields: { ...fields, ...withLegacyDue(doc, outcome.fields) } };
    return { ok: true, fields };
  }
  const due = invoiceDayOf(doc['dueDate']) ?? invoiceDayOf(doc['invoiceDueDate']);
  if (due === null || due >= date) return { ok: true, fields };
  if (mode === 'send') return { ok: false, code: DUE_BEFORE_SEND_CODE, message: DUE_BEFORE_SEND_MESSAGE };
  return { ok: true, fields: { ...fields, ...withLegacyDue(doc, { dueDate: date }) } };
}

/**
 * The older `invoiceDueDate` spelling follows the new due date when the doc
 * carries it, so a notice that reads it never names the old day.
 */
function withLegacyDue(doc: Record<string, unknown>, fields: Record<string, unknown>): Record<string, unknown> {
  if (typeof doc['invoiceDueDate'] !== 'string' || !('dueDate' in fields)) return fields;
  return { ...fields, invoiceDueDate: fields['dueDate'] };
}

/**
 * The start time of every visit the invoice bills (its linked visits and its
 * lines' visits), read in the caller's transaction, for its terms.
 */
export async function readVisitStartTimes(
  tx: Transaction,
  firestore: Firestore,
  doc: Record<string, unknown>,
): Promise<string[]> {
  const ids = Array.from(
    new Set([...storedSessionIds(doc), ...boundSessionIds(doc['lineItems'])].map((id) => id.trim())),
  )
    .filter((id) => id !== '')
    .slice(0, MAX_TERMS_SESSIONS);
  const snaps = await Promise.all(ids.map((id) => tx.get(firestore.collection('kin_care_sessions').doc(id))));
  const out: string[] = [];
  for (const snap of snaps) {
    const startTime = snap.exists ? (snap.data() ?? {})['startTime'] : undefined;
    if (typeof startTime === 'string' && startTime.trim() !== '') out.push(startTime);
  }
  return out;
}
