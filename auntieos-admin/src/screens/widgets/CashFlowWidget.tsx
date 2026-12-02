import { useMemo } from 'react';
import { DenPanel, EmptyHint } from '../../components/DenScreenKit';
import { LoadingRow } from '../../components/LoadingRow';
import { AsyncRegion } from '../../components/AsyncRegion';
import { formatUsd } from '../../lib/invoiceFormat';
import { mondayOfWeekIso, outstandingTotals, weeklyRevenue } from '../../lib/dashboardInsights';
import { useInvoicesStream, useTodayIso } from './homeData';
import './widgets.css';

/**
 * W15 Cash Flow, the parity port of android `HomeScreen.kt`'s
 * `DashKey.CASH_FLOW` panel: money in this week, money still owed, and how many
 * invoices that is.
 *
 * The two amounts come from separate rules on purpose, both in
 * `lib/dashboardInsights.ts`. "Earned this week" is the canonical PAID test
 * (`invoiceIsPaidForRevenue`) over invoices DATED in the Monday-to-today
 * window; "Outstanding" is every SENT invoice still owed (stored state `open`,
 * a balance above zero, #2000), whatever week it belongs to, the Invoices
 * screen's rule. Archived invoices count towards neither: written off is
 * neither earned nor owed.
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
}
export function CashFlowWidget({ onOpenInvoices = null }: CashFlowWidgetProps = {}) {
  const invoices = useInvoicesStream();
  const todayIso = useTodayIso();
  const weekStart = useMemo(() => mondayOfWeekIso(todayIso), [todayIso]);

  return (
    <DenPanel
      title="Cash Flow"
      subtitle="Money in this week, and what is still owed."
      hoverLift
    >
      <AsyncRegion
        state={invoices}
        what="invoices"
        // Never empty: zero earned and zero owed is a real, reportable answer,
        // and hiding it behind an empty state would make a quiet week look like
        // a broken card.
        isEmpty={() => false}
        loading={<LoadingRow label="Loading invoices…" className="den-hint" />}
        empty={<EmptyHint>No invoices on the books yet.</EmptyHint>}
      >
        {(rows) => {
          const earned = weekStart === null ? 0 : weeklyRevenue(rows, weekStart, todayIso);
          const owed = outstandingTotals(rows);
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
                  value={formatUsd(owed.total)}
                  tone={owed.total > 0 ? 'orange' : 'success'}
                  onOpen={onOpenInvoices}
                />
              </ul>
              <p className="cash-flow__note">
                {owed.count} unpaid invoice{owed.count === 1 ? '' : 's'}
              </p>
            </div>
          );
        }}
      </AsyncRegion>
    </DenPanel>
  );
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
