import { useMemo } from "react";
import { StatCard } from "../../components/DenScreenKit";
import { asyncScalar, type Async, type ResolvedScalar } from "../../lib/async";
import {
  activeKinCount,
  formatRevenue,
  mondayOfWeekIso,
  todayPack,
  todayPackTrend,
  weeklyRevenue,
} from "../../lib/dashboardInsights";
import {
  useInvoicesStream,
  useKinStream,
  useSessionsStream,
  useTodayIso,
} from "./homeData";
import {
  useWaitingKinTales,
  type WaitingKinTales,
} from "../../lib/useWaitingKinTales";
import "./widgets.css";

/**
 * W1 The stat row, the parity port of android `HomeScreen.kt`'s `DashKey.STATS`
 * block: four tiles reading today's run, the review queue, the pack and the
 * week's takings. Same four, same order, same trend lines.
 *
 * Every tile goes through `asyncScalar`, so a number here is a number somebody
 * actually read. That is not decoration: the 2026-07-15 defect this project
 * keeps citing was a stat card printing a confident "0" over a permission
 * denial, and `StatCard` takes a `ResolvedScalar<number>` precisely so there is
 * nowhere left to put a `?? 0`. A failed stream shows a dash and names the
 * failure; a loading one shows an ellipsis and claims nothing.
 *
 * The tile is always full width in the layout model (`normalize` in
 * `lib/dashboardLayout.ts` forces `stats` wide), so the four cards lay
 * themselves out inside it: four across on a wide board, two on a medium one,
 * one on a phone. Android does the same 2x2 fold; this only adds the four-wide
 * case the phone has no room for.
 */
interface StatsWidgetProps {
  /** Today's pack: Auntie Time, where the day's visits and the Overdue group live. */
  onOpenSessions: () => void;
  /** KinTales to review: the KinTales list, widened to the archive so the drafts counted are the drafts listed. */
  onOpenKinTales: () => void;
  /** Kin in care: the Directory's Kin tab, filtered to the same pets. */
  onOpenKinInCare: () => void;
  /**
   * This week: Invoices, where the paid invoices behind the figure are.
   *
   * Null when the signed-in account has no Invoices to open (#2200 / #2201:
   * an Auntie, who never sees money). The revenue tile is then not drawn at
   * all, and its invoices read is never opened.
   */
  onOpenInvoices: (() => void) | null;
}
export function StatsWidget({
  onOpenSessions,
  onOpenKinTales,
  onOpenKinInCare,
  onOpenInvoices,
}: StatsWidgetProps) {
  const sessions = useSessionsStream();
  const waiting = useWaitingKinTales();
  const kin = useKinStream();
  const todayIso = useTodayIso();

  const pack = useMemo(
    () =>
      sessions.status === "ready" ? todayPack(sessions.data, todayIso) : null,
    [sessions, todayIso],
  );

  const todayValue: ResolvedScalar<number> = asyncScalar(
    sessions,
    (rows) => todayPack(rows, todayIso).count,
  );
  // #2915: the same waiting set the KinTales Drafts bucket and the pending list read.
  const reviewValue: ResolvedScalar<number> = asyncScalar(
    waiting,
    (w) => w.count,
  );
  const kinValue: ResolvedScalar<number> = asyncScalar(kin, activeKinCount);

  return (
    <div
      className={
        onOpenInvoices === null ? "stat-row stat-row--three" : "stat-row"
      }
    >
      <StatCard
        label="Today's pack"
        value={todayValue}
        trend={pack === null ? "" : todayPackTrend(pack)}
        tone="orange"
        feature
        className="stat-row__feature"
        onClick={onOpenSessions}
      />
      <StatCard
        label="KinTales to review"
        value={reviewValue}
        trend={trendForDrafts(waiting)}
        tone="teal"
        onClick={onOpenKinTales}
      />
      <StatCard
        label="Kin in care"
        value={kinValue}
        trend="across all households"
        tone="purple"
        onClick={onOpenKinInCare}
      />
      {onOpenInvoices !== null && (
        <RevenueStatCard todayIso={todayIso} onOpenInvoices={onOpenInvoices} />
      )}
    </div>
  );
}

/**
 * The week's takings. Its own component so the invoices read lives and dies
 * with the tile: where there is no Invoices to open (#2200 / #2201), neither
 * the tile nor the read exists.
 */
function RevenueStatCard({
  todayIso,
  onOpenInvoices,
}: {
  todayIso: string;
  onOpenInvoices: () => void;
}) {
  const invoices = useInvoicesStream();
  // The week window the revenue tile sums over: Monday to today, inclusive,
  // the same bound android's `localWeekStartIso()` computes.
  const weekStart = useMemo(() => mondayOfWeekIso(todayIso), [todayIso]);
  const revenueValue: ResolvedScalar<number> = asyncScalar(invoices, (rows) =>
    weekStart === null ? 0 : weeklyRevenue(rows, weekStart, todayIso),
  );
  return (
    <StatCard
      label="This week"
      value={revenueValue}
      trend="paid invoices this week"
      tone="success"
      formatValue={formatRevenue}
      onClick={onOpenInvoices}
    />
  );
}

/**
 * What the big number counts, or nothing at all while the stream is not ready.
 *
 * #1850: this used to read "4 recent drafts" under a 12. The 4 was how many rows
 * KinTales pending draws (it shows the newest four), not anything this card
 * counts, so the card and the list below it disagreed. The line now says what
 * the number is, and KinTales pending says when it is showing fewer.
 *
 * Returned blank rather than guessed, because `StatCard` renders a trend ONLY
 * beside a real value; a sentence composed from data nobody read would be the
 * second half of the bug the value guard above closes.
 */
export function trendForDrafts(waiting: Async<WaitingKinTales>): string {
  if (waiting.status !== "ready") return "";
  if (waiting.data.count === 0) return "all caught up";
  return waiting.data.truncated
    ? "drafts waiting to send, at least"
    : "drafts waiting to send";
}
