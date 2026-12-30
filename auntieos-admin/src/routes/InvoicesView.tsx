import { useNavigate, useSearch } from '@tanstack/react-router';
import { Invoices, isInvoiceFilterKey, type InvoiceFilterKey } from '../screens/Invoices';
import { isDateRangeKey, type DateRangeKey } from '../components/ListToolbar';

/** Adapts `/invoices?invoiceId=&composeQuoteForKinfolkId=&range=&status=` to Invoices' props. */
export function InvoicesView() {
  const { invoiceId, composeQuoteForKinfolkId, range, status } = useSearch({ from: '/admin/invoices' });
  const navigate = useNavigate();
  // #2005: the date window rides in `?range=`, written as the Admin picks one
  // (replacing the entry, so Back leaves Invoices rather than replaying every
  // window tried), so a reload and a pasted link open on the same window.
  // #2899: the status tab rides in `?status=` the same way; All is the bare
  // address. Picking one keeps the other.
  const listRange = isDateRangeKey(range) ? range : undefined;
  const listFilter = isInvoiceFilterKey(status) ? status : undefined;
  const keep = (next: { range?: DateRangeKey | undefined; status?: InvoiceFilterKey | undefined }) =>
    void navigate({
      to: '/invoices',
      search: {
        ...(invoiceId ? { invoiceId } : {}),
        ...(composeQuoteForKinfolkId ? { composeQuoteForKinfolkId } : {}),
        ...(next.range !== undefined ? { range: next.range } : {}),
        ...(next.status !== undefined && next.status !== 'all' ? { status: next.status } : {}),
      },
      replace: true,
    });
  return (
    <Invoices
      {...(invoiceId ? { initialInvoiceId: invoiceId } : {})}
      {...(composeQuoteForKinfolkId ? { composeQuoteForKinfolkId } : {})}
      {...(listRange !== undefined ? { initialRange: listRange } : {})}
      {...(listFilter !== undefined ? { initialFilter: listFilter } : {})}
      onRangeChange={(next) => keep({ range: next, status: listFilter })}
      onFilterChange={(next) => keep({ range: listRange, status: next })}
    />
  );
}
