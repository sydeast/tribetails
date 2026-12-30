import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import type { Query } from 'firebase-admin/firestore';
import { z, ZodError } from 'zod';

import { db } from '../lib/firestoreAdmin';
import { initSentry } from '../lib/sentry';
import { wrapCallable } from '../lib/wrapCallable';
import { TRIBETAILS_CORS } from '../lib/cors';
import { refuseAuntie } from '../lib/staffGate';
import { resolveInvoiceWriteActor, testOwnsDoc } from '../lib/testMode';
import { validateResponse } from '../lib/callableResponse';
import { CentsSchema, OkSchema, SignedCentsSchema } from '../lib/invoiceResponseSchema';
import { amountDueCentsOf } from '../lib/amountDueRule';
import { invoiceTotalCentsOf } from '../lib/invoiceMath';
import { isArchived } from '../lib/invoiceArchive';
import { invoiceDayOf } from '../lib/invoiceDay';
import { daysPastDue, invoiceDueDayOf } from '../lib/invoiceChase';

/**
 * THE INVOICE TOTALS, OVER EVERY INVOICE THEY ARE LABELLED WITH (#2904, #2899).
 *
 * The admin's Invoices screen lists a page at a time and used to add up its
 * tiles from the rows it had loaded, so "Billed total, invoiced in this
 * window" grew each time Load more was pressed. Home's Cash Flow card added up
 * a different set again, the newest 200. This is the one answer both read: the
 * household, window and archive choice go in, and the figures cover every
 * invoice that matches, however many are on screen.
 *
 * WHY A READ OF THE COLLECTION AND NOT A FIRESTORE `sum()`. Three of the
 * conditions cannot be asked in a query: `archivedAt` is absent on older
 * invoices (and `== null` matches only a stored null), `date` and `dueDate` can
 * hold an imported "July 14, 2026" that sorts as text, and an invoice may state
 * no balance at all (`lib/amountDueRule.ts`). Only the fields below are read.
 *
 * STATE IS THE STORED STAMP (ADR-0002), never worked out here.
 *
 * WHO. The owner, or a sandbox test admin over their own test household. An
 * Auntie never sees money.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const Args = z
  .object({
    /** First invoice day of the window, or null for every date. */
    startDay: z.string().regex(DAY, 'must be a YYYY-MM-DD day').nullable(),
    /** The day "overdue" is counted from, on the caller's calendar, as the rows beside the tiles are. */
    today: z.string().regex(DAY, 'must be a YYYY-MM-DD day'),
    /** One household, or omitted for all of them. */
    kinfolkId: z.string().min(1).max(200).optional(),
    /** Which invoices the figures are about. */
    archived: z.enum(['exclude', 'include', 'only']).default('exclude'),
  })
  .strict();

const WorstOverdueSchema = z
  .object({
    household: z.string(),
    /** Null when the stored day is past but not on any calendar ("2025-13-01"). */
    daysPastDue: z.number().int().min(1).nullable(),
  })
  .strict();

export const Result = z
  .object({
    ok: OkSchema,
    /** Invoices the figures cover. */
    invoiceCount: z.number().int().min(0),
    /** Owed on sent invoices: stored state open, with a balance. */
    outstandingCents: CentsSchema,
    outstandingCount: z.number().int().min(0),
    /** Totals of everything but unsent drafts, quotes and cancelled invoices. A credit note counts against it. */
    billedCents: SignedCentsSchema,
    /** Unsent drafts and quotes, left out of `billedCents`. */
    unbilledCount: z.number().int().min(0),
    overdueCount: z.number().int().min(0),
    /** The invoice longest past due, or null when none is. */
    worstOverdue: WorstOverdueSchema.nullable(),
    /** Open invoices whose due date names no day, so they cannot be counted overdue. */
    unreadableDueCount: z.number().int().min(0),
    /** Invoices left out of a dated window because their own date names no day. 0 for every date. */
    undatedCount: z.number().int().min(0),
    /** Invoices in the window left out by `archived`. */
    archiveExcludedCount: z.number().int().min(0),
  })
  .strict();

export type GetInvoiceTotalsArgs = z.infer<typeof Args>;
export type GetInvoiceTotalsResult = z.infer<typeof Result>;

/** Every field the figures read. `kinfolkId` is the query's own. */
const FIELDS = [
  'status',
  'archivedAt',
  'date',
  'dueDate',
  'invoiceDueDate',
  'total',
  'totalCents',
  'amountDue',
  'amountDueCents',
  'paidCents',
  'broughtOverPaidCents',
  'kinfolkName',
  'client',
] as const;

const NOT_BILLED = new Set(['draft', 'quote', 'cancelled']);

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** The figures over a set of invoice documents. PURE. */
export function invoiceTotalsOf(
  docs: readonly Record<string, unknown>[],
  args: Pick<GetInvoiceTotalsArgs, 'startDay' | 'today' | 'archived'>,
): Omit<GetInvoiceTotalsResult, 'ok'> {
  const out: Omit<GetInvoiceTotalsResult, 'ok'> = {
    invoiceCount: 0,
    outstandingCents: 0,
    outstandingCount: 0,
    billedCents: 0,
    unbilledCount: 0,
    overdueCount: 0,
    worstOverdue: null,
    unreadableDueCount: 0,
    undatedCount: 0,
    archiveExcludedCount: 0,
  };

  for (const doc of docs) {
    const archived = isArchived(doc);
    const wanted = args.archived === 'include' || archived === (args.archived === 'only');
    if (args.startDay !== null) {
      const day = invoiceDayOf(doc['date']);
      if (day === null) {
        if (wanted) out.undatedCount += 1;
        continue;
      }
      if (day < args.startDay) continue;
    }
    if (!wanted) {
      out.archiveExcludedCount += 1;
      continue;
    }
    out.invoiceCount += 1;

    const status = doc['status'];
    if (status === 'draft' || status === 'quote') out.unbilledCount += 1;
    if (typeof status !== 'string' || !NOT_BILLED.has(status)) out.billedCents += invoiceTotalCentsOf(doc);
    if (status !== 'open') continue;

    const paid = doc['paidCents'];
    const due = amountDueCentsOf(doc, typeof paid === 'number' ? paid : null);
    if (due > 0) {
      out.outstandingCents += due;
      out.outstandingCount += 1;
    }

    const dueDay = invoiceDueDayOf(doc);
    if (dueDay === null) {
      if (text(doc['dueDate']) !== '') out.unreadableDueCount += 1;
      continue;
    }
    // The row beside the tile compares the same two days the same way.
    if (dueDay >= args.today) continue;
    out.overdueCount += 1;
    const days = daysPastDue(dueDay, args.today);
    const late = Number.isFinite(days) ? days : null;
    if (out.worstOverdue === null || (late ?? 0) > (out.worstOverdue.daysPastDue ?? 0)) {
      out.worstOverdue = {
        household: text(doc['kinfolkName']) || text(doc['client']) || 'a household',
        daysPastDue: late,
      };
    }
  }
  return out;
}

export async function getInvoiceTotalsHandler(req: CallableRequest<unknown>): Promise<GetInvoiceTotalsResult> {
  initSentry();
  refuseAuntie(req.auth, 'getInvoiceTotals');
  const actor = resolveInvoiceWriteActor(req, 'getInvoiceTotals');

  let args: GetInvoiceTotalsArgs;
  try {
    args = Args.parse(req.data ?? {});
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'getInvoiceTotals validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  // A sandbox admin asking about no household in particular gets their own.
  const kinfolkId = args.kinfolkId ?? (actor.testMode.active ? actor.testMode.testTribeId : undefined);
  if (kinfolkId !== undefined && !testOwnsDoc(actor.testMode, kinfolkId)) {
    throw new HttpsError('permission-denied', 'This household is outside your test sandbox.');
  }

  let query: Query = db().collection('invoices');
  if (kinfolkId !== undefined) query = query.where('kinfolkId', '==', kinfolkId);
  const snap = await query.select(...FIELDS).get();

  return validateResponse('getInvoiceTotals', Result, {
    ok: true,
    ...invoiceTotalsOf(
      snap.docs.map((d) => (d.data() ?? {}) as Record<string, unknown>),
      args,
    ),
  });
}

export const getInvoiceTotals = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('getInvoiceTotals', getInvoiceTotalsHandler),
);
