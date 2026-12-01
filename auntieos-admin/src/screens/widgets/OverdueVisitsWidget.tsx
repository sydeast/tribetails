import { DenPanel, EmptyHint, ServicePill } from '../../components/DenScreenKit';
import { LoadingRow } from '../../components/LoadingRow';
import { AsyncRegion } from '../../components/AsyncRegion';
import { overdueVisits } from '../../lib/dashboardInsights';
import { humanizeDate } from '../../lib/invoiceFormat';
import { bookingServiceName } from '../../lib/bookingFormat';
import { useBookingCatalog } from '../../lib/useBookingCatalog';
import { useSessionsWindowStream, useTodayIso } from './homeData';
import './widgets.css';

/**
 * W9 Overdue visits: the visits Auntie Time files under OVERDUE, most recent
 * miss first.
 *
 * #2003: it reads Auntie Time's rule (`isOverdueSession`, via `overdueVisits`)
 * over the same rows the Today's Pack banner counts (`useSessionsWindowStream`),
 * so the card, the banner and the board's heading give one number. It used to
 * read "ended before today, not completed" with a 30-day cap, which counted a
 * DEPARTED visit still under way and missed the older ones the board lists.
 */
export function OverdueVisitsWidget() {
  const todayIso = useTodayIso();
  // #2003: the rows the Today's Pack banner and Auntie Time count overdue from.
  const sessions = useSessionsWindowStream(todayIso);
  // #1592: the pill names the KinCare, never the stored `visit_60`.
  const catalog = useBookingCatalog();

  return (
    <DenPanel
      title="Overdue visits"
      subtitle="Visits more than a day past their date that nobody started, the same list as Overdue on Auntie Time."
      hoverLift
    >
      <AsyncRegion
        state={sessions}
        what="visits"
        isEmpty={(rows) => overdueVisits(rows, todayIso).length === 0}
        loading={<LoadingRow label="Loading visits…" className="den-hint" />}
        empty={<EmptyHint>Every visit is closed out.</EmptyHint>}
      >
        {(rows) => {
          const late = overdueVisits(rows, todayIso);
          return (
            <div className="dash-widget">
              <p className="dash-widget__count">
                {late.length}{' '}
                <span className="dash-widget__count-unit">
                  visit{late.length === 1 ? '' : 's'} to close out
                </span>
              </p>
              <ul className="dash-widget__list">
                {/* #2003: five rows, as on Android and the desktop console; the count above is the whole list. */}
                {late.slice(0, 5).map((v) => (
                  <li key={v.sessionId} className="overdue-row">
                    <span className="overdue-row__who" title={v.household}>
                      {v.household}
                    </span>
                    <ServicePill serviceType={v.serviceType} label={bookingServiceName(v.serviceType, catalog)} />
                    <span className="overdue-row__when">
                      {humanizeDate(v.endedAt, todayIso)}
                    </span>
                  </li>
                ))}
              </ul>
              {late.length > 5 && <p className="dash-widget__more">and {late.length - 5} more</p>}
            </div>
          );
        }}
      </AsyncRegion>
    </DenPanel>
  );
}
