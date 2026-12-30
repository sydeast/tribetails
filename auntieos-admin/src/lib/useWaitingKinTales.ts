import { useMemo } from "react";
import { useCollection } from "./firestore";
import type { Async } from "./async";
import {
  KINTALE_DRAFT_REPORTS_MAX,
  KINTALE_DRAFT_REPORTS_QUERY,
  type KinTaleEntry,
} from "../api/kinTales";
import {
  WAITING_DRAFTS_MAX,
  WAITING_DRAFTS_QUERY,
  type GeneratedDraftRow,
} from "../api/drafts";
import { isDraftAwaitingReview } from "./dashboardInsights";
import { kinTaleState } from "./kinTaleFormat";
/**
 * #2915: the KinTale drafts waiting to be sent, from BOTH collections a KinTale
 * draft lives in, whatever their date.
 *
 *  - `generated_drafts` the generator wrote (`isDraftAwaitingReview`: a KinTale
 *    draft, with copy, not yet sent as a report).
 *  - `kin_care_reports` started from a visit and still DRAFT.
 *
 * ONE DEFINITION, THREE READERS. Home's "KinTales to review" count, its
 * "KinTales pending" list and KinTales' Drafts bucket all read this, so the
 * number on Home and the rows it opens cannot differ. Email, Text and Push
 * drafts are Communicate's and are not in it (#1999).
 *
 * `count` is the number of rows read by queries that carry no date window and
 * no 50-row cap; `truncated` says one of them hit its own (large) cap, and the
 * number is then a floor, not a total.
 */
export interface WaitingKinTales {
  drafts: GeneratedDraftRow[];
  reports: KinTaleEntry[];
  count: number;
  truncated: boolean;
}
/** Pure join, tested directly. */
export function waitingKinTales(
  draftRows: readonly GeneratedDraftRow[],
  reportRows: readonly KinTaleEntry[],
): WaitingKinTales {
  const drafts = draftRows.filter(isDraftAwaitingReview);
  const reports = reportRows.filter(
    (r) => kinTaleState(r.status ?? "") === "draft",
  );
  return {
    drafts,
    reports,
    count: drafts.length + reports.length,
    truncated:
      draftRows.length >= WAITING_DRAFTS_MAX ||
      reportRows.length >= KINTALE_DRAFT_REPORTS_MAX,
  };
}
export function useWaitingKinTales(): Async<WaitingKinTales> {
  const drafts = useCollection<GeneratedDraftRow>(WAITING_DRAFTS_QUERY);
  const reports = useCollection<KinTaleEntry>(KINTALE_DRAFT_REPORTS_QUERY);
  return useMemo((): Async<WaitingKinTales> => {
    // A failed half is a failed count: the number is never the half that read.
    if (drafts.status === "error") return drafts;
    if (reports.status === "error") return reports;
    if (drafts.status !== "ready" || reports.status !== "ready")
      return { status: "loading" };
    return {
      status: "ready",
      data: waitingKinTales(drafts.data, reports.data),
    };
  }, [drafts, reports]);
}
