import { useMemo } from 'react';
import { DenPanel, EmptyHint } from '../../components/DenScreenKit';
import { LoadingRow } from '../../components/LoadingRow';
import { AsyncRegion } from '../../components/AsyncRegion';
import { formatUsd } from '../../lib/invoiceFormat';
import { mondayOfWeekIso, weeklyRevenue } from '../../lib/dashboardInsights';
import { useInvoiceTotals } from '../../lib/useInvoiceTotals';
import { useInvoicesStream, useTodayIso } from './homeData';
import type { Async } from '../../lib/async';
import type { InvoiceEntry } from '../../api/invoices';
import type { GetInvoiceTotalsResult } from '../../contracts/invoiceContracts.generated';
import './widgets.css';

/**
 * W15 Cash Flow, the parity port of android `HomeScreen.kt`'s
 * `DashKey.CASH_FLOW` panel: money in this week, money still owed, and how many
 * invoices that is.
 *
 * "Earned this week" is the canonical PAID test (`invoiceIsPaidForRevenue`)
 * over invoices DATED in the Monday-to-today window. "Outstanding" is every
 * SENT invoice still owed (#2000), whatever week it belongs to: the figure the
 * Invoices screen shows under All (archive), from the same `getInvoiceTotals`
 * (#2899), and pressing it opens Invoices on those invoices. Archived invoices
 * count towards neither.
 *
 * Amounts render with cents (`formatUsd`), unlike the stat tile's rounded
 * `formatRevenue`. Android draws the same distinction between its `formatMoney`
 * and `formatRevenue`, and for the same reason: a tile is a glance, a ledger
 * row is an amount somebody may be about to chase.
 *
 * A FAILED INVOICE READ IS NOT "$0 EARNED". `AsyncRegion` shows the failure and
 * says the region is unknown, because a dashboard that reports zero revenue
 * during a permission error is the exact defect this codebase is built around.
 */
interface CashFlowWidgetProps {
  /** #2002: each figure opens Invoices. Null for an Auntie, who never sees money. */
  onOpenInvoices?: (() => void) | null;
  /** #2899: Outstanding opens the open invoices of every date, the ones it counts. */
  onOpenOutstanding?: (() => void) | null;
}
export function CashFlowWidget({ onOpenInvoices = null, onOpenOutstanding = null }: CashFlowWidgetProps = {}) {
  const invoices = useInvoicesStream();
  const todayIso = useTodayIso();
  const weekStart = useMemo(() => mondayOfWeekIso(todayIso), [todayIso]);
  // The stream says when to ask again; the totals themselves cover every invoice.
  const revision = useMemo(
    () =>
      invoices.status === 'ready'
        ? invoices.data.map((r) => `${r._id}:${r.status}:${String(r.amountDue)}:${String(r.archivedAt != null)}`).join('|')
        : '',
    [invoices],
  );
  const totals = useInvoiceTotals({ startDay: null, today: todayIso, archived: 'exclude' }, revision);
  const figures = useMemo(() => bothReady(invoices, totals), [invoices, totals]);

  return (
    <DenPanel
      title="Cash Flow"
      subtitle="Money in this week, and what is still owed."
      hoverLift
    >
      <AsyncRegion
        state={figures}
        what="invoices"
        // Never empty: zero earned and zero owed is a real, reportable answer,
        // and hiding it behind an empty state would make a quiet week look like
        // a broken card.
        isEmpty={() => false}
        loading={<LoadingRow label="Loading invoices…" className="den-hint" />}
        empty={<EmptyHint>No invoices on the books yet.</EmptyHint>}
      >
        {({ rows, totals: owed }) => {
          const earned = weekStart === null ? 0 : weeklyRevenue(rows, weekStart, todayIso);
          return (
            <div className="dash-widget">
              <ul className="cash-flow">
                <CashFlowFigure
                  label="Earned this week"
                  value={formatUsd(earned)}
                  tone="success"
                  onOpen={onOpenInvoices}
                />
                <CashFlowFigure
                  label="Outstanding"
                  value={formatUsd(owed.outstandingCents / 100)}
                  tone={owed.outstandingCents > 0 ? 'orange' : 'success'}
                  onOpen={onOpenOutstanding}
                />
              </ul>
              <p className="cash-flow__note">
                {owed.outstandingCount} unpaid invoice{owed.outstandingCount === 1 ? '' : 's'}
              </p>
            </div>
          );
        }}
      </AsyncRegion>
    </DenPanel>
  );
}

/** Both reads as one state: either failing is the card failing, never a $0.00. */
function bothReady(
  rows: Async<InvoiceEntry[]>,
  totals: Async<GetInvoiceTotalsResult>,
): Async<{ rows: InvoiceEntry[]; totals: GetInvoiceTotalsResult }> {
  if (rows.status === 'error') return rows;
  if (totals.status === 'error') return totals;
  if (rows.status !== 'ready' || totals.status !== 'ready') return { status: 'loading' };
  return { status: 'ready', data: { rows: rows.data, totals: totals.data } };
}

/**
 * One labelled amount. #2002: it opens Invoices, as the Revenue stat card
 * does, so it is a button with the label and the amount as its name.
 */
function CashFlowFigure({
  label,
  value,
  tone,
  onOpen,
}: {
  label: string;
  value: string;
  tone: 'success' | 'orange';
  onOpen: (() => void) | null;
}) {
  const body = (
    <>
      <span className="cash-flow__label">{label}</span>
      <span className="cash-flow__value">{value}</span>
    </>
  );
  return (
    <li className="cash-flow__item">
      {onOpen === null ? (
        <span className="cash-flow__row" data-tone={tone}>
          {body}
        </span>
      ) : (
        <button type="button" className="cash-flow__row dash-row-open" data-tone={tone} onClick={onOpen}>
          {body}
        </button>
      )}
    </li>
  );
}
