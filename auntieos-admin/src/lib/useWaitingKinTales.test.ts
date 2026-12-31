import { describe, it, expect } from "vitest";
import { waitingKinTales } from "./useWaitingKinTales";
import { pendingDraftCount, waitingTaleRows } from "./dashboardInsights";
import type { GeneratedDraftRow } from "../api/drafts";
import type { KinTaleEntry } from "../api/kinTales";
const draft = (over: Partial<GeneratedDraftRow> = {}): GeneratedDraftRow => ({
  _id: "d1",
  kinfolk_id: "kf1",
  kinfolkName: "The Okafors",
  communicationType: "visit_report",
  generatedCopy: "Mabel ate every crumb.",
  status: "generated",
  createdOn: "2026-12-01T10:00:00.000Z",
  ...over,
});
const report = (over: Partial<KinTaleEntry> = {}): KinTaleEntry => ({
  _id: "r1",
  kinfolkId: "kf2",
  kinfolkName: "The Whitfields",
  status: "DRAFT",
  bodyCopy: "Biscuit napped.",
  createdAt: "2026-12-10T10:00:00.000Z",
  ...over,
});
/** #2915: the one definition of what waits to be sent. */
describe("waitingKinTales", () => {
  it("counts KinTale drafts and visit KinTales in draft, and nothing else", () => {
    const w = waitingKinTales(
      [
        draft({ _id: "a" }),
        draft({ _id: "b", status: "pending" }),
        draft({ _id: "email", communicationType: "email" }),
        draft({ _id: "shell", generatedCopy: "" }),
        draft({ _id: "sent", publishedReportId: "r9" }),
        draft({ _id: "approved", status: "approved" }),
      ],
      [
        report(),
        report({ _id: "r2", status: "draft" }),
        report({ _id: "r3", status: "SENT" }),
      ],
    );
    expect(w.drafts.map((d) => d._id)).toEqual(["a", "b"]);
    expect(w.reports.map((r) => r._id)).toEqual(["r1", "r2"]);
    expect(w.count).toBe(4);
    expect(w.truncated).toBe(false);
  });
  it("is the same number whether or not the draft sat in the newest 50", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      draft({ _id: `x${String(i)}` }),
    );
    expect(waitingKinTales(many, []).count).toBe(60);
    // The old count read only the newest 50 of every kind.
    expect(pendingDraftCount(many.slice(0, 50))).toBe(50);
  });
  it("says when a read hit its own cap, so the number is a floor", () => {
    const rows = Array.from({ length: 500 }, (_, i) =>
      draft({ _id: `x${String(i)}` }),
    );
    expect(waitingKinTales(rows, []).truncated).toBe(true);
  });
});
describe("waitingTaleRows", () => {
  it("puts the newest first across both kinds, and marks a visit KinTale as one", () => {
    const rows = waitingTaleRows(
      waitingKinTales([draft({ _id: "a" })], [report()]),
      4,
    );
    expect(rows.map((r) => [r.id, r.kind ?? "draft"])).toEqual([
      ["r1", "report"],
      ["a", "draft"],
    ]);
    expect(rows[0]?.meta).toBe("DRAFT · The Whitfields · Dec 10, 2026");
  });
  it("caps the list and leaves the count to the caller", () => {
    const w = waitingKinTales(
      Array.from({ length: 9 }, (_, i) => draft({ _id: `d${String(i)}` })),
      [],
    );
    expect(waitingTaleRows(w, 4)).toHaveLength(4);
    expect(w.count).toBe(9);
  });
});
