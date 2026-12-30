import { call } from '../lib/fns';
import type { GetInvoiceTotalsArgs, GetInvoiceTotalsResult } from '../contracts/invoiceContracts.generated';

/**
 * getInvoiceTotals (admin, read only): Outstanding, Billed and Overdue over
 * EVERY invoice in a window, however many the list has loaded (#2904). Amounts
 * are integer cents. The server reads the stored state stamp; nothing here or
 * in a caller works one out.
 */
export async function getInvoiceTotals(args: GetInvoiceTotalsArgs): Promise<GetInvoiceTotalsResult> {
  return call<GetInvoiceTotalsArgs, GetInvoiceTotalsResult>('getInvoiceTotals', args, { idempotent: true });
}
