import { useMemo } from "react";
import { DenPanel, EmptyHint } from "../../components/DenScreenKit";
import { LoadingRow } from "../../components/LoadingRow";
import { AsyncRegion } from "../../components/AsyncRegion";
import { PrimaryButton } from "../../components/Buttons";
import { waitingTaleRows } from "../../lib/dashboardInsights";
import { useWaitingKinTales } from "../../lib/useWaitingKinTales";
import "./widgets.css";

interface KinTalesPendingWidgetProps {
  /**
   * Opens Communicate, where a draft is reviewed and sent, on the draft with
   * this `generated_drafts` id, or on a blank form when null (#1563).
   */
  onReviewTales: (draftId: string | null) => void;
  /** #2915: a visit's KinTale still in draft opens as a KinTale, in KinTales. */
  onOpenKinTale?: (reportId: string) => void;
}

/**
 * W3 KinTales pending, the parity port of android `HomeScreen.kt`'s
 * `DashKey.KINTALES` panel: the newest generated drafts waiting on a sign-off,
 * four at a time, with the review queue's own button under them.
 *
 * READS `generated_drafts`, NOT `kin_care_reports`, exactly as the phone does.
 * See `api/drafts.ts` for why those are two different things and why putting
 * sent reports in a "waiting for your sign-off" card would be a false claim
 * about every row.
 *
 * The three slots per row are built by `pendingTaleRows`, which carries the
 * spec's item-6 fix: the household name appears ONCE, in the meta line. The old
 * Compose row printed it as both the subtitle and the meta, which is how the
 * live screenshot came to read "visit report / Sara / GENERATED · Sara".
 *
 * EVERY ROW OPENS ITS DRAFT, and the button opens the newest one (#1563). Both
 * used to lead nowhere useful: the rows were static, and the button opened a
 * blank Communicate form with no draft loaded, so a draft counted here could
 * never be reviewed or sent.
 */
export function KinTalesPendingWidget({
  onReviewTales,
  onOpenKinTale,
}: KinTalesPendingWidgetProps) {
  // #2915: the set the Home count and KinTales' Drafts read, not the newest 50 drafts.
  const drafts = useWaitingKinTales();
  const rows = useMemo(
    () => (drafts.status === "ready" ? waitingTaleRows(drafts.data, 4) : []),
    [drafts],
  );
  const open = (row: { id: string; kind?: "draft" | "report" | undefined }) =>
    row.kind === "report" && onOpenKinTale !== undefined
      ? onOpenKinTale(row.id)
      : onReviewTales(row.id);
  // #1850: the card above counts every draft waiting; this list draws the
  // newest four. When those differ, the list says so.
  const total = drafts.status === "ready" ? drafts.data.count : 0;

  return (
    <DenPanel
      title="KinTales pending"
      subtitle="Visit reports waiting for your sign-off."
      hoverLift
    >
      <AsyncRegion
        state={drafts}
        what="drafts"
        isEmpty={() => rows.length === 0}
        loading={<LoadingRow label="Loading drafts…" className="den-hint" />}
        empty={
          <>
            <EmptyHint>All caught up, no drafts waiting.</EmptyHint>
            <PrimaryButton
              label="Review and send tales"
              onClick={() => onReviewTales(null)}
            />
          </>
        }
      >
        {() => (
          <div className="dash-widget">
            <ul className="dash-widget__list">
              {rows.map((row, i) => (
                // The mark's tone cycles over three, matching the phone's
                // `index % 3`, so a stack of four rows reads as four rows.
                <li key={row.id} className="tale-row__item">
                  <button
                    type="button"
                    className="tale-row tale-row--open"
                    data-mark={i % 3}
                    onClick={() => open(row)}
                  >
                    <span className="tale-row__mark" aria-hidden="true" />
                    <span className="tale-row__body">
                      <span className="tale-row__title">{row.title}</span>
                      <span className="tale-row__blurb">{row.blurb}</span>
                      <span className="tale-row__meta">{row.meta}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {total > rows.length && (
              <p className="den-hint" data-testid="kintales-pending-shown">
                {pendingShownLine(rows.length, total)}
                {drafts.status === "ready" && drafts.data.truncated
                  ? " More are waiting than can be counted here."
                  : ""}
              </p>
            )}
            <PrimaryButton
              label="Review and send tales"
              onClick={() =>
                rows[0] !== undefined ? open(rows[0]) : onReviewTales(null)
              }
            />
          </div>
        )}
      </AsyncRegion>
    </DenPanel>
  );
}

/** #1850: "Newest 4 of 12 drafts." under the list when it draws fewer than are waiting. */
export function pendingShownLine(shown: number, total: number): string {
  return `Newest ${String(shown)} of ${String(total)} drafts.`;
}
