import { useNavigate, useSearch } from '@tanstack/react-router';
import { Invoices } from '../screens/Invoices';
import { isDateRangeKey } from '../components/ListToolbar';

/** Adapts `/invoices?invoiceId=&composeQuoteForKinfolkId=` to Invoices' props. */
export function InvoicesView() {
  const { invoiceId, composeQuoteForKinfolkId, range } = useSearch({ from: '/admin/invoices' });
  const navigate = useNavigate();
  // #2005: the date window rides in `?range=`, written as the Admin picks one
  // (replacing the entry, so Back leaves Invoices rather than replaying every
  // window tried), so a reload and a pasted link open on the same window.
  const listRange = isDateRangeKey(range) ? range : undefined;
  return (
    <Invoices
      {...(invoiceId ? { initialInvoiceId: invoiceId } : {})}
      {...(composeQuoteForKinfolkId ? { composeQuoteForKinfolkId } : {})}
      {...(listRange !== undefined ? { initialRange: listRange } : {})}
      onRangeChange={(next) =>
        void navigate({
          to: '/invoices',
          search: {
            ...(invoiceId ? { invoiceId } : {}),
            ...(composeQuoteForKinfolkId ? { composeQuoteForKinfolkId } : {}),
            range: next,
          },
          replace: true,
        })
      }
    />
  );
}
