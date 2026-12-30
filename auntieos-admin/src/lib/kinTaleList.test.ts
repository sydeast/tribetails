import { describe, it, expect } from "vitest";
import {
  draftBody,
  draftIdFromListRowId,
  isPublishedDraft,
  isHeldPushDraft,
  isUnansweredPushDraft,
  isKinTaleDraft,
  isSavedCommunicateDraft,
  savedCommunicateDrafts,
  draftCreatedAt,
  draftHousehold,
  draftKinfolkId,
  draftStatusAsKinTaleStatus,
  draftTitle,
  draftTypeLabel,
  draftsInWindow,
  kinTaleListRows,
  legacyReportsInList,
  withWaitingDrafts,
  mergeByCreatedDesc,
  reportsNewestFirst,
  rowFromDraft,
  shownMs,
  rowFromReport,
  type KinTaleListRow,
} from "./kinTaleList";
import { kinTaleState, kinTaleWhen } from "./kinTaleFormat";
import type { KinTaleEntry } from "../api/kinTales";
import type { GeneratedDraftRow } from "../api/drafts";

function report(over: Partial<KinTaleEntry> = {}): KinTaleEntry {
  return {
    _id: "r1",
    kinfolkId: "kf1",
    kinfolkName: "The Whitfields",
    status: "SENT",
    createdAt: "2026-07-16T12:00:00.000Z",
    ...over,
  };
}

/** A migrated / n8n-era draft: camelCase, `createdOn`. */
function draft(over: Partial<GeneratedDraftRow> = {}): GeneratedDraftRow {
  return {
    _id: "d1",
    kinfolk_id: "kf1",
    kinfolkName: "The Whitfields",
    communicationType: "visit_report",
    generatedCopy: "Biscuit napped in the sun for an hour.",
    status: "generated",
    createdOn: "2026-07-16T12:00:00.000Z",
    ...over,
  };
}

/** A generate.js draft: snake_case, `generated_at`, no camelCase field at all. */
function snakeDraft(over: Partial<GeneratedDraftRow> = {}): GeneratedDraftRow {
  return {
    _id: "d2",
    kinfolk_id: "kf2",
    kinfolk_name: "The Okafors",
    communication_type: "visit_report",
    generated_copy: "Mabel ate every crumb.",
    generated_title: "A clean bowl",
    status: "generated",
    generated_at: "2026-07-16T12:00:00.000Z",
    ...over,
  };
}

describe("reading a generated_drafts doc, which has two writers", () => {
  it("reads the camelCase spelling the migrated docs carry", () => {
    const d = draft();
    expect(draftHousehold(d)).toBe("The Whitfields");
    expect(draftBody(d)).toBe("Biscuit napped in the sun for an hour.");
    expect(draftTypeLabel(d)).toBe("visit report");
    expect(draftCreatedAt(d)).toBe("2026-07-16T12:00:00.000Z");
  });

  it("reads the snake_case spelling generate.js writes, rather than rendering a blank row", () => {
    const d = snakeDraft();
    expect(draftHousehold(d)).toBe("The Okafors");
    expect(draftBody(d)).toBe("Mabel ate every crumb.");
    expect(draftTitle(d)).toBe("A clean bowl");
    expect(draftTypeLabel(d)).toBe("visit report");
    expect(draftKinfolkId(d)).toBe("kf2");
    expect(draftCreatedAt(d)).toBe("2026-07-16T12:00:00.000Z");
  });

  it("prefers the camelCase value when a doc somehow carries both", () => {
    expect(draftHousehold(draft({ kinfolk_name: "Wrong" }))).toBe(
      "The Whitfields",
    );
  });

  it("treats a blank camelCase field as absent rather than as a real empty value", () => {
    expect(
      draftHousehold(
        draft({ kinfolkName: "   ", kinfolk_name: "The Okafors" }),
      ),
    ).toBe("The Okafors");
  });

  it("reports a genuinely undated draft as blank, never a fabricated instant", () => {
    expect(draftCreatedAt(draft({ createdOn: "" }))).toBe("");
  });
});

describe("mapping a draft status into the list vocabulary", () => {
  it.each(["generated", "pending", "PENDING", "", "   "])(
    "counts %o as a draft, positively",
    (status) => {
      expect(kinTaleState(draftStatusAsKinTaleStatus(status))).toBe("draft");
    },
  );

  it("refuses to call an approved draft SENT, because nothing on the doc proves a delivery", () => {
    // approveGeneratedDraft stamps 'approved' BEFORE the send and stamps nothing
    // after it, so 'approved' is equally consistent with a delivery that threw.
    expect(kinTaleState(draftStatusAsKinTaleStatus("approved"))).toBe(
      "unknown",
    );
  });

  it("gives an unrecognised status its own bucket rather than folding it into Drafts", () => {
    expect(kinTaleState(draftStatusAsKinTaleStatus("some_new_code"))).toBe(
      "unknown",
    );
  });
});

describe("a draft as a list row", () => {
  it("is a DRAFT, carries the household, the copy and its own created instant", () => {
    const row = rowFromDraft(draft());
    expect(row.source).toBe("generated_drafts");
    expect(kinTaleState(row.status ?? "")).toBe("draft");
    expect(row.kinfolkName).toBe("The Whitfields");
    expect(row.bodyCopy).toBe("Biscuit napped in the sun for an hour.");
    expect(row.createdAt).toBe("2026-07-16T12:00:00.000Z");
    expect(row.draftType).toBe("visit report");
  });

  it("namespaces the id, so a draft and a report sharing a document id are two rows", () => {
    const rows = kinTaleListRows(
      [report({ _id: "same" })],
      [draft({ _id: "same" })],
      {
        startIso: null,
      },
    );
    expect(rows.map((r) => r._id)).toEqual(["same", "generated_drafts/same"]);
  });

  it("#1563: leaves out a draft already sent as a report; the report is its row", () => {
    const rows = kinTaleListRows(
      [report({ _id: "r7" })],
      [draft({ _id: "d7", publishedReportId: "r7" }), draft({ _id: "d8" })],
      {
        startIso: null,
      },
    );
    expect(rows.map((r) => r._id)).toEqual(["r7", "generated_drafts/d8"]);
    expect(isPublishedDraft(draft({ publishedReportId: "r7" }))).toBe(true);
    expect(isPublishedDraft(draft())).toBe(false);
  });
  it('leaves sentVia ABSENT, so a draft never shows the misleading "imported" pip', () => {
    expect(rowFromDraft(draft()).sentVia).toBeUndefined();
  });

  it("claims no service type, no media and no session: a draft is not attached to a visit", () => {
    const row = rowFromDraft(draft());
    expect(row.serviceType).toBeUndefined();
    expect(row.mediaFileIds).toBeUndefined();
    expect(row.sessionId).toBeUndefined();
  });

  it("omits the type pip entirely when the draft carries no communication type", () => {
    expect(
      rowFromDraft(draft({ communicationType: "" })).draftType,
    ).toBeUndefined();
  });

  it("tags a report row without rewriting a single field of it", () => {
    const r = report();
    expect(rowFromReport(r)).toEqual({ ...r, source: "kin_care_reports" });
  });
});

describe("the window and the facet, applied to drafts client-side", () => {
  const bound = "2026-07-10T00:00:00.000Z";

  it("keeps a draft created inside the window", () => {
    expect(
      draftsInWindow([draft({ createdOn: "2026-07-16T12:00:00.000Z" })], {
        startIso: bound,
      }),
    ).toHaveLength(1);
  });

  it("drops a draft older than the window, matching what the server did to the reports", () => {
    expect(
      draftsInWindow([draft({ createdOn: "2026-06-01T12:00:00.000Z" })], {
        startIso: bound,
      }),
    ).toHaveLength(0);
  });

  it("KEEPS an undated draft rather than hiding a real row for a reason nobody can see", () => {
    expect(
      draftsInWindow([draft({ createdOn: "" })], { startIso: bound }),
    ).toHaveLength(1);
  });

  it("windows on the free-text dates the migration actually wrote, not just ISO", () => {
    // "September 3, 2025 2:02pm" is the majority format in this data; a bare
    // `new Date()` rejects it and would call the row undated.
    const rows = draftsInWindow(
      [draft({ createdOn: "September 3, 2025 2:02pm" })],
      {
        startIso: "2026-01-01T00:00:00.000Z",
      },
    );
    expect(rows).toHaveLength(0);
  });

  it("applies no bound at all for the archive", () => {
    expect(
      draftsInWindow([draft({ createdOn: "2019-01-01T00:00:00.000Z" })], {
        startIso: null,
      }),
    ).toHaveLength(1);
  });

  it("narrows to the chosen household, on either spelling of the FK", () => {
    const rows = draftsInWindow(
      [draft({ kinfolk_id: "kf1" }), snakeDraft({ kinfolk_id: "kf2" })],
      {
        startIso: null,
        kinfolkId: "kf2",
      },
    );
    expect(rows.map((d) => d._id)).toEqual(["d2"]);
  });

  it("offers every household when the facet is blank", () => {
    expect(
      draftsInWindow([draft(), snakeDraft()], {
        startIso: null,
        kinfolkId: "",
      }),
    ).toHaveLength(2);
  });
});

describe("merging the two lists newest-first", () => {
  const row = (
    id: string,
    createdAt: string,
    source: "kin_care_reports" | "generated_drafts",
  ) => ({ _id: id, createdAt, source }) as KinTaleListRow;

  it("interleaves by created instant", () => {
    const reports = [
      row("r-new", "2026-07-20T00:00:00.000Z", "kin_care_reports"),
      row("r-old", "2026-07-10T00:00:00.000Z", "kin_care_reports"),
    ];
    const drafts = [
      row("d-mid", "2026-07-15T00:00:00.000Z", "generated_drafts"),
    ];
    expect(mergeByCreatedDesc(reports, drafts).map((r) => r._id)).toEqual([
      "r-new",
      "d-mid",
      "r-old",
    ]);
  });

  it("NEVER reorders the reports among themselves, whatever the merge decides", () => {
    // The merge only chooses which list to take from; ordering the reports is
    // `reportsNewestFirst`'s job (#1599), done before the merge.
    const reports = [
      row("r1", "September 3, 2025 2:02pm", "kin_care_reports"),
      row("r2", "2026-07-20T00:00:00.000Z", "kin_care_reports"),
    ];
    expect(mergeByCreatedDesc(reports, []).map((r) => r._id)).toEqual([
      "r1",
      "r2",
    ]);
  });

  it("keeps the drafts in the order the server gave them, too", () => {
    const drafts = [
      row("d1", "2026-07-20T00:00:00.000Z", "generated_drafts"),
      row("d2", "2026-07-19T00:00:00.000Z", "generated_drafts"),
    ];
    expect(mergeByCreatedDesc([], drafts).map((r) => r._id)).toEqual([
      "d1",
      "d2",
    ]);
  });

  it("sorts an undated row after everything dated, and never drops it", () => {
    const reports = [
      row("r-dated", "2026-07-20T00:00:00.000Z", "kin_care_reports"),
    ];
    const drafts = [row("d-undated", "", "generated_drafts")];
    expect(mergeByCreatedDesc(reports, drafts).map((r) => r._id)).toEqual([
      "r-dated",
      "d-undated",
    ]);
  });

  it("returns the other list whole when one side is empty", () => {
    const reports = [row("r1", "2026-07-20T00:00:00.000Z", "kin_care_reports")];
    expect(mergeByCreatedDesc(reports, []).map((r) => r._id)).toEqual(["r1"]);
    expect(mergeByCreatedDesc([], reports).map((r) => r._id)).toEqual(["r1"]);
    expect(mergeByCreatedDesc([], [])).toEqual([]);
  });
});

describe("kinTaleListRows, the whole join", () => {
  it("puts a draft and a report in one list, each keeping its own state", () => {
    const rows = kinTaleListRows([report()], [draft()], { startIso: null });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => kinTaleState(r.status ?? "")).sort()).toEqual([
      "draft",
      "sent",
    ]);
  });

  it("is exactly the reports when no draft survives the window", () => {
    const rows = kinTaleListRows(
      [report()],
      [draft({ createdOn: "2019-01-01T00:00:00.000Z" })],
      {
        startIso: "2026-01-01T00:00:00.000Z",
      },
    );
    expect(rows.map((r) => r.source)).toEqual(["kin_care_reports"]);
  });
});

/**
 * #1563: the list hands a row's `_id` to `onSelect`, and a draft row's is
 * namespaced. Handed to the report detail it read "No KinTale found with id
 * generated_drafts/...". This is the check every router of a selection makes.
 */
describe("draftIdFromListRowId", () => {
  it("strips the namespace off a draft row id", () => {
    expect(draftIdFromListRowId(rowFromDraft(draft({ _id: "abc" }))._id)).toBe(
      "abc",
    );
  });
  it("is null for a report id, which the detail screen opens as it is", () => {
    expect(draftIdFromListRowId("tale-42")).toBeNull();
  });
  it("is null for a bare prefix with no id after it", () => {
    expect(draftIdFromListRowId("generated_drafts/")).toBeNull();
  });
});

describe("reportsNewestFirst: sorting on the parsed date (#1599)", () => {
  const at = (id: string, createdAt: string) => ({ _id: id, createdAt });
  const ids = (rows: readonly { _id: string }[]) => rows.map((r) => r._id);
  it("orders ISO rows newest first", () => {
    const rows = [
      at("a", "2026-03-01T00:00:00.000Z"),
      at("b", "2026-05-01T00:00:00.000Z"),
      at("c", "2026-04-01T00:00:00.000Z"),
    ];
    expect(ids(reportsNewestFirst(rows))).toEqual(["b", "c", "a"]);
  });
  it("orders the legacy free text by its date, not alphabetically by month name", () => {
    // String order would give September, March, August, April (S > M > A, and
    // "April" < "August"). The dates run Apr 2026, Mar 2026, Sep 2025, Aug 2025.
    const rows = [
      at("sep", "September 3, 2025 2:02pm"),
      at("mar", "March 9, 2026 10:15am"),
      at("aug", "August 6, 2025 8:00am"),
      at("apr", "April 10, 2026 4:30pm"),
    ];
    expect(ids(reportsNewestFirst(rows))).toEqual(["apr", "mar", "sep", "aug"]);
  });
  it("interleaves free text and ISO rows by date", () => {
    const rows = [
      at("legacy-old", "August 6, 2025 8:00am"),
      at("iso-new", "2026-07-16T12:00:00.000Z"),
      at("legacy-mid", "April 10, 2026 4:30pm"),
      at("iso-old", "2025-09-01T12:00:00.000Z"),
    ];
    expect(ids(reportsNewestFirst(rows))).toEqual([
      "iso-new",
      "legacy-mid",
      "iso-old",
      "legacy-old",
    ]);
  });
  it("puts unparseable and blank dates last, in arrival order, and drops nothing", () => {
    const rows = [
      at("junk", "last Tuesday-ish"),
      at("iso", "2026-07-16T12:00:00.000Z"),
      at("blank", ""),
      at("legacy", "April 10, 2026 4:30pm"),
    ];
    expect(ids(reportsNewestFirst(rows))).toEqual([
      "iso",
      "legacy",
      "junk",
      "blank",
    ]);
  });
  it("keeps equal dates in arrival order (stable)", () => {
    const rows = [
      at("first", "2026-07-16T12:00:00.000Z"),
      at("second", "2026-07-16T12:00:00.000Z"),
    ];
    expect(ids(reportsNewestFirst(rows))).toEqual(["first", "second"]);
  });
  it("does not mutate its input", () => {
    const rows = [
      at("a", "2026-01-01T00:00:00.000Z"),
      at("b", "2026-02-01T00:00:00.000Z"),
    ];
    reportsNewestFirst(rows);
    expect(ids(rows)).toEqual(["a", "b"]);
  });
});
describe("legacyReportsInList: placing the free-text rows (#1599)", () => {
  const at = (id: string, createdAt: string) => ({ _id: id, createdAt });
  const ids = (rows: readonly { _id: string }[]) => rows.map((r) => r._id);
  it("keeps every row for the archive once the pager is exhausted", () => {
    const legacy = [
      at("a", "August 6, 2025 8:00am"),
      at("b", "April 10, 2026 4:30pm"),
    ];
    expect(
      ids(legacyReportsInList(legacy, [], { startIso: null, hasMore: false })),
    ).toEqual(["a", "b"]);
  });
  it('applies the toolbar window to the parsed date, so an old row no longer passes "last 7 days"', () => {
    const legacy = [
      at("old", "August 6, 2025 8:00am"),
      at("recent", "April 10, 2026 4:30pm"),
    ];
    const rows = legacyReportsInList(legacy, [], {
      startIso: "2026-04-01T00:00:00.000Z",
      hasMore: false,
    });
    expect(ids(rows)).toEqual(["recent"]);
  });
  it("holds back rows older than the oldest loaded ISO row while the pager has more", () => {
    const legacy = [
      at("older", "August 6, 2025 8:00am"),
      at("newer", "April 10, 2026 4:30pm"),
    ];
    const page = [
      at("p1", "2026-07-16T12:00:00.000Z"),
      at("p2", "2026-02-01T12:00:00.000Z"),
    ];
    expect(
      ids(legacyReportsInList(legacy, page, { startIso: null, hasMore: true })),
    ).toEqual(["newer"]);
  });
  it("shows them all once the pager has nothing older to load", () => {
    const legacy = [
      at("older", "August 6, 2025 8:00am"),
      at("newer", "April 10, 2026 4:30pm"),
    ];
    const page = [
      at("p1", "2026-07-16T12:00:00.000Z"),
      at("p2", "2026-02-01T12:00:00.000Z"),
    ];
    expect(
      ids(
        legacyReportsInList(legacy, page, { startIso: null, hasMore: false }),
      ),
    ).toEqual(["older", "newer"]);
  });
  it("keeps an unreadable date through every window, so no row vanishes unseen", () => {
    const legacy = [at("junk", "sometime in spring")];
    const page = [at("p1", "2026-07-16T12:00:00.000Z")];
    expect(
      ids(
        legacyReportsInList(legacy, page, {
          startIso: "2026-07-01T00:00:00.000Z",
          hasMore: true,
        }),
      ),
    ).toEqual(["junk"]);
  });
  it("with an empty first page and more to load there is no floor, so nothing is held back", () => {
    const legacy = [at("a", "April 10, 2026 4:30pm")];
    expect(
      ids(legacyReportsInList(legacy, [], { startIso: null, hasMore: true })),
    ).toEqual(["a"]);
  });
});
describe("kinTaleListRows with the legacy rows", () => {
  it("lists ISO, free-text and draft rows in one date order, the free text where its date puts it", () => {
    const rows = kinTaleListRows(
      [
        report({ _id: "iso-new", createdAt: "2026-07-16T12:00:00.000Z" }),
        report({ _id: "iso-old", createdAt: "2025-12-01T12:00:00.000Z" }),
      ],
      [draft({ _id: "dr", createdOn: "2026-05-01T12:00:00.000Z" })],
      { startIso: null },
      {
        rows: [
          report({ _id: "legacy-a", createdAt: "April 10, 2026 4:30pm" }),
          report({ _id: "legacy-b", createdAt: "September 3, 2025 2:02pm" }),
        ],
        hasMore: false,
      },
    );
    expect(rows.map((r) => r._id)).toEqual([
      "iso-new",
      "generated_drafts/dr",
      "legacy-a",
      "iso-old",
      "legacy-b",
    ]);
  });
  it("reads exactly as before when there are no legacy rows", () => {
    expect(
      kinTaleListRows([report()], [], { startIso: null }).map((r) => r._id),
    ).toEqual(["r1"]);
  });
});
describe("isHeldPushDraft (#2293)", () => {
  const held = {
    communicationType: "push",
    status: "approved",
    pushOutcome: "held",
    pushReason: "household_notices_off",
  };
  it("an approved push the server held is listed under Drafts again", () => {
    expect(isHeldPushDraft(draft(held))).toBe(true);
    expect(kinTaleState(rowFromDraft(draft(held)).status ?? "")).toBe("draft");
  });
  it("reads the snake_case type generate.js writes", () => {
    expect(
      isHeldPushDraft(
        draft({
          ...held,
          communicationType: undefined,
          communication_type: "push",
        }),
      ),
    ).toBe(true);
  });
  it("a push that went out, or reached their list, is not held", () => {
    expect(isHeldPushDraft(draft({ ...held, pushOutcome: "sent" }))).toBe(
      false,
    );
    expect(isHeldPushDraft(draft({ ...held, pushOutcome: "listed" }))).toBe(
      false,
    );
    // #2440: it is listed under Sent. It used to fall under "Unknown status".
    expect(
      kinTaleState(
        rowFromDraft(draft({ ...held, pushOutcome: "sent" })).status ?? "",
      ),
    ).toBe("sent");
  });
  it("an approved push with no answer on it, and a held stamp on another type, are not held", () => {
    expect(isHeldPushDraft(draft({ ...held, pushOutcome: undefined }))).toBe(
      false,
    );
    expect(isHeldPushDraft(draft({ ...held, communicationType: "sms" }))).toBe(
      false,
    );
    expect(isHeldPushDraft(draft({ ...held, status: "generated" }))).toBe(
      false,
    );
  });
});
describe("isUnansweredPushDraft (#2381)", () => {
  const unanswered = { communicationType: "push", status: "approved" };
  it("an approved push whose send never answered is listed under Drafts", () => {
    expect(isUnansweredPushDraft(draft(unanswered))).toBe(true);
    expect(
      isUnansweredPushDraft(draft({ ...unanswered, pushOutcome: "" })),
    ).toBe(true);
    expect(
      isUnansweredPushDraft(
        draft({
          communicationType: undefined,
          communication_type: "push",
          status: "approved",
        }),
      ),
    ).toBe(true);
    expect(kinTaleState(rowFromDraft(draft(unanswered)).status ?? "")).toBe(
      "draft",
    );
  });
  it("a push with any answer on it is not unanswered", () => {
    for (const pushOutcome of ["sent", "listed", "held"]) {
      expect(isUnansweredPushDraft(draft({ ...unanswered, pushOutcome }))).toBe(
        false,
      );
    }
  });
  it("another type, or a push nobody approved, is not unanswered", () => {
    expect(
      isUnansweredPushDraft(draft({ ...unanswered, communicationType: "sms" })),
    ).toBe(false);
    expect(
      isUnansweredPushDraft(
        draft({ ...unanswered, communicationType: "visit_report" }),
      ),
    ).toBe(false);
    expect(
      isUnansweredPushDraft(draft({ ...unanswered, status: "generated" })),
    ).toBe(false);
    // An approved email stays out of Drafts, as before. #2440: it went out, so it is Sent.
    expect(
      kinTaleState(
        rowFromDraft(draft({ communicationType: "email", status: "approved" }))
          .status ?? "",
      ),
    ).toBe("sent");
  });
});

describe("#2457: an approved Social post, Blog post or General draft", () => {
  const NOW = Date.parse("2026-11-20T18:00:00.000Z");
  const stateOf = (over: Partial<GeneratedDraftRow>) =>
    kinTaleState(rowFromDraft(draft(over), NOW).status ?? "");
  it("is Approved: saved and sent to nobody, so never Sent and never Unknown", () => {
    expect(
      stateOf({ communicationType: "social_post", status: "approved" }),
    ).toBe("approved");
    expect(
      stateOf({ communicationType: "blog_post", status: "approved" }),
    ).toBe("approved");
    expect(
      stateOf({
        communicationType: undefined,
        communication_type: "general",
        status: "approved",
      }),
    ).toBe("approved");
  });

  it("one not approved yet is still a draft, and an approved KinTale draft is not Approved", () => {
    expect(
      stateOf({ communicationType: "social_post", status: "generated" }),
    ).toBe("draft");
    expect(
      stateOf({ communicationType: "visit_report", status: "approved" }),
    ).toBe("unknown");
  });
});

describe("a Communicate draft that went out is listed as Sent (#2440)", () => {
  const NOW = Date.parse("2026-11-20T18:00:00.000Z");
  const stateOf = (over: Partial<GeneratedDraftRow>) =>
    kinTaleState(rowFromDraft(draft(over), NOW).status ?? "");
  it("a stamped Email or Text, one an older version sent, and a Push the household was sent", () => {
    expect(
      stateOf({
        communicationType: "email",
        status: "approved",
        sentAt: "2026-11-20T16:00:00.000Z",
      }),
    ).toBe("sent");
    expect(
      stateOf({
        communicationType: undefined,
        communication_type: "sms",
        status: "approved",
      }),
    ).toBe("sent");
    expect(
      stateOf({
        communicationType: "push",
        status: "approved",
        pushOutcome: "sent",
      }),
    ).toBe("sent");
    expect(
      stateOf({
        communicationType: "push",
        status: "approved",
        pushOutcome: "listed",
      }),
    ).toBe("sent");
  });
  it("none of them is left under Unknown status", () => {
    const rows = kinTaleListRows(
      [],
      [
        draft({
          _id: "a",
          communicationType: "email",
          status: "approved",
          sentAt: "2026-11-20T16:00:00.000Z",
        }),
        draft({ _id: "b", communicationType: "sms", status: "approved" }),
        draft({
          _id: "c",
          communicationType: "push",
          status: "approved",
          pushOutcome: "listed",
        }),
      ],
      { startIso: null },
      { rows: [], hasMore: false },
      NOW,
    );
    expect(rows.map((r) => kinTaleState(r.status ?? ""))).toEqual([
      "sent",
      "sent",
      "sent",
    ]);
  });
  it("#2452 a send that got no answer is its own state, never Sent and never a Draft", () => {
    const unconfirmed = {
      communicationType: "email",
      status: "approved",
      sendClaimedAt: "2026-11-20T16:00:00.000Z",
      sendUnconfirmedAt: "2026-11-20T16:00:31.000Z",
    };
    expect(stateOf(unconfirmed)).toBe("unconfirmed");
    // A claim nobody answered, past its two minutes.
    expect(
      stateOf({
        communicationType: "sms",
        status: "approved",
        sendClaimedAt: "2026-11-20T16:00:00.000Z",
      }),
    ).toBe("unconfirmed");
  });
  it("a send still running is Sending", () => {
    expect(
      stateOf({
        communicationType: "sms",
        status: "approved",
        sendClaimedAt: new Date(NOW - 5000).toISOString(),
      }),
    ).toBe("sending");
  });
  it("a held Push, an unanswered Push and an unapproved draft stay Drafts", () => {
    expect(
      stateOf({
        communicationType: "push",
        status: "approved",
        pushOutcome: "held",
      }),
    ).toBe("draft");
    expect(stateOf({ communicationType: "push", status: "approved" })).toBe(
      "draft",
    );
    expect(stateOf({ communicationType: "email", status: "generated" })).toBe(
      "draft",
    );
  });

  it("an approved draft of a type that is never sent from here is not called Sent (#2457: it is Approved)", () => {
    expect(
      stateOf({ communicationType: "social_post", status: "approved" }),
    ).toBe("approved");
    expect(
      stateOf({ communicationType: "blog_post", status: "approved" }),
    ).toBe("approved");
  });
});
/**
 * #1856: KinTales > All (archive) > Sent ran its 2025 rows oldest first, with a
 * 2026 row among them. The rows were ordered on `createdAt` while each row's
 * date label reads visitDate first, and a migrated report's `createdAt` is the
 * day it was copied over. The copier stamped the oldest visit last, so newest
 * `createdAt` first came out as oldest visit first.
 */
describe("the list runs in the order its date labels read (#1856)", () => {
  // Visit dates from the walk, each with a migration-time `createdAt` that
  // climbs as the visit date falls, the shape that put them oldest first.
  const migrated = [
    {
      _id: "aug06a",
      visitDate: "2025-08-06T18:38:00",
      createdAt: "2026-04-05T10:00:01.000Z",
    },
    {
      _id: "aug06b",
      visitDate: "2025-08-06T19:56:00",
      createdAt: "2026-04-05T10:00:00.000Z",
    },
    {
      _id: "aug10",
      visitDate: "2025-08-10T11:59:00",
      createdAt: "2026-04-04T23:00:00.000Z",
    },
    {
      _id: "apr04",
      visitDate: "2026-04-04T16:09:00",
      createdAt: "2026-04-04T22:00:00.000Z",
    },
    {
      _id: "aug27",
      visitDate: "2025-08-27T09:00:00",
      createdAt: "2026-04-04T21:00:00.000Z",
    },
    {
      _id: "aug29",
      visitDate: "2025-08-29T09:00:00",
      createdAt: "2026-04-04T20:00:00.000Z",
    },
  ].map((r) => report({ ...r, status: "SENT" }));
  const recent = [
    report({
      _id: "nov11",
      visitDate: "2026-11-11T08:00:00",
      createdAt: "2026-11-11T09:00:00.000Z",
    }),
    report({
      _id: "jul01",
      visitDate: "2026-07-01T08:00:00",
      createdAt: "2026-07-01T09:00:00.000Z",
    }),
  ];
  it("orders by the date the label shows, newest first, every 2026 row above every 2025 row", () => {
    const ordered = reportsNewestFirst([...migrated, ...recent]).map(
      (r) => r._id,
    );
    expect(ordered).toEqual([
      "nov11",
      "jul01",
      "apr04",
      "aug29",
      "aug27",
      "aug10",
      "aug06b",
      "aug06a",
    ]);
  });
  it("the label and the order never disagree, drafts merged in included", () => {
    const drafts = [
      rowFromDraft(
        draft({ _id: "d-sep", createdOn: "2025-09-15T12:00:00.000Z" }),
      ),
    ];
    const rows = kinTaleListRows([...migrated, ...recent], [], {
      startIso: null,
      kinfolkId: "",
    });
    const merged = mergeByCreatedDesc(rows, drafts);
    const times = merged.map((r) => shownMs(r));
    for (let i = 1; i < times.length; i += 1) {
      expect(times[i]!).toBeLessThanOrEqual(times[i - 1]!);
    }
    // The draft dated Sep 2025 lands between the 2026 rows and the Aug 2025 ones.
    expect(merged.map((r) => r._id).indexOf("generated_drafts/d-sep")).toBe(3);
    // Each row's label is the instant it was ordered on.
    const label = (r: KinTaleListRow) =>
      kinTaleWhen({
        visitDate: r.visitDate ?? "",
        arrivedAt: r.arrivedAt ?? "",
        sentAt: r.sentAt ?? "",
        createdAt: r.createdAt ?? "",
      });
    expect(label(merged[2]!)).toBe(
      kinTaleWhen({
        visitDate: "2026-04-04T16:09:00",
        arrivedAt: "",
        sentAt: "",
        createdAt: "",
      }),
    );
  });
  it("shownMs takes the first non-blank of visitDate, arrivedAt, sentAt, createdAt", () => {
    expect(
      shownMs({
        createdAt: "2026-01-01T00:00:00.000Z",
        sentAt: "2026-02-01T00:00:00.000Z",
      }),
    ).toBe(Date.parse("2026-02-01T00:00:00.000Z"));
    expect(
      shownMs({ createdAt: "2026-01-01T00:00:00.000Z", visitDate: "  " }),
    ).toBe(Date.parse("2026-01-01T00:00:00.000Z"));
    expect(shownMs({ createdAt: "" })).toBeNull();
    // An unreadable first field is "Date TBD" on the label, so it sorts as undated.
    expect(
      shownMs({
        createdAt: "2026-01-01T00:00:00.000Z",
        visitDate: "last Tuesday-ish",
      }),
    ).toBeNull();
  });
});
/** #1999 (ruling 2026-12-01, option a): KinTale drafts and Communicate's saved drafts are two lists. */
describe("#1999 KinTale drafts and Communicate saved drafts", () => {
  const NOW = Date.parse("2026-12-01T12:00:00.000Z");
  it("reads a draft as a KinTale the way the composer opens it: visit_report, blank or unknown", () => {
    expect(isKinTaleDraft(draft())).toBe(true);
    expect(isKinTaleDraft(draft({ communicationType: "" }))).toBe(true);
    expect(isKinTaleDraft(draft({ communicationType: "something_new" }))).toBe(
      true,
    );
    for (const t of [
      "email",
      "sms",
      "push",
      "social_post",
      "blog_post",
      "general",
      "Email",
    ]) {
      expect(isKinTaleDraft(draft({ communicationType: t }))).toBe(false);
    }
    expect(
      isKinTaleDraft(
        draft({ communicationType: undefined, communication_type: "sms" }),
      ),
    ).toBe(false);
  });
  it("files an unsent, held or still-sending Communicate draft in Saved drafts, nothing it sent", () => {
    expect(
      isSavedCommunicateDraft(draft({ communicationType: "email" }), NOW),
    ).toBe(true);
    expect(
      isSavedCommunicateDraft(
        draft({
          communicationType: "push",
          status: "approved",
          pushOutcome: "held",
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      isSavedCommunicateDraft(
        draft({ communicationType: "push", status: "approved" }),
        NOW,
      ),
    ).toBe(true);
    expect(
      isSavedCommunicateDraft(
        draft({
          communicationType: "email",
          status: "approved",
          sendClaimedAt: "2026-12-01T11:59:30.000Z",
        }),
        NOW,
      ),
    ).toBe(true);
    expect(
      isSavedCommunicateDraft(
        draft({
          communicationType: "email",
          status: "approved",
          sentAt: "2026-12-01T11:00:00.000Z",
          sentChannel: "email",
        }),
        NOW,
      ),
    ).toBe(false);
    expect(
      isSavedCommunicateDraft(
        draft({
          communicationType: "push",
          status: "approved",
          pushOutcome: "sent",
        }),
        NOW,
      ),
    ).toBe(false);
    expect(isSavedCommunicateDraft(draft(), NOW)).toBe(false);
  });
  it("KinTales lists no saved Communicate draft, and keeps a sent one under Sent", () => {
    const drafts = [
      draft({ _id: "tale" }),
      draft({ _id: "email", communicationType: "email" }),
      draft({
        _id: "held",
        communicationType: "push",
        status: "approved",
        pushOutcome: "held",
      }),
      draft({
        _id: "sent",
        communicationType: "push",
        status: "approved",
        pushOutcome: "sent",
      }),
    ];
    const rows = kinTaleListRows(
      [],
      drafts,
      { startIso: null },
      undefined,
      NOW,
    );
    expect(rows.map((r) => r._id)).toEqual([
      "generated_drafts/tale",
      "generated_drafts/sent",
    ]);
    expect(rows[1]!.status).toBe("SENT");
    expect(savedCommunicateDrafts(drafts, NOW).map((d) => d._id)).toEqual([
      "email",
      "held",
    ]);
  });
});
describe("#2915 waiting drafts are listed whatever the window", () => {
  const NOW = Date.parse("2026-12-30T12:00:00.000Z");
  const week = { startIso: "2026-12-23T00:00:00.000Z" };
  const OLD = "2025-03-01T10:00:00.000Z";
  it("lists a waiting draft the window dropped, and a waiting report the pager never reached", () => {
    const old = draft({ _id: "old", createdOn: OLD });
    const oldReport = report({ _id: "old-r", status: "DRAFT", createdAt: OLD });
    const windowOnly = kinTaleListRows([], [old], week, undefined, NOW);
    expect(windowOnly).toHaveLength(0);
    const rows = kinTaleListRows([], [old], week, undefined, NOW, {
      drafts: [old],
      reports: [oldReport],
    });
    expect(rows.map((r) => r._id).sort()).toEqual([
      "generated_drafts/old",
      "old-r",
    ]);
    expect(rows.every((r) => kinTaleState(r.status ?? "") === "draft")).toBe(
      true,
    );
  });
  it("does not list a draft-state shell the count does not count, and never lists one twice", () => {
    const shell = draft({ _id: "shell", generatedCopy: "" });
    const real = draft({ _id: "real" });
    const reportInWindow = report({ _id: "in-win", status: "DRAFT" });
    const rows = kinTaleListRows(
      [reportInWindow],
      [shell, real],
      week,
      undefined,
      NOW,
      {
        drafts: [real],
        reports: [reportInWindow],
      },
    );
    expect(rows.map((r) => r._id).sort()).toEqual([
      "generated_drafts/real",
      "in-win",
    ]);
  });
  it("keeps sent and needs-another-look rows windowed as before", () => {
    const sentOld = report({ _id: "sent-old", status: "SENT", createdAt: OLD });
    const sentNew = report({
      _id: "sent-new",
      status: "SENT",
      createdAt: "2026-12-29T10:00:00.000Z",
    });
    const rows = kinTaleListRows([sentNew], [], week, undefined, NOW, {
      drafts: [],
      reports: [],
    });
    expect(rows.map((r) => r._id)).toEqual(["sent-new"]);
    expect(sentOld._id).toBe("sent-old");
  });
  it("narrows the waiting set by household and leaves the rest alone", () => {
    const a = draft({ _id: "a", kinfolk_id: "kf1" });
    const b = draft({ _id: "b", kinfolk_id: "kf2" });
    const rows = withWaitingDrafts(
      [],
      { drafts: [a, b], reports: [] },
      "kf2",
      NOW,
    );
    expect(rows.map((r) => r._id)).toEqual(["generated_drafts/b"]);
  });
});
