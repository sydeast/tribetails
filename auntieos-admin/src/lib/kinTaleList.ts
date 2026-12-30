import { str } from "./coerce";
import { tsToDate } from "./time";
import {
  APPROVED_STATUS,
  kinTaleState,
  kinTaleTimeOf,
  SENDING_STATUS,
  SEND_UNCONFIRMED_STATUS,
} from "./kinTaleFormat";
import { draftListPlace } from "./draftSent";
import type { KinTaleEntry } from "../api/kinTales";
import type { GeneratedDraftRow } from "../api/drafts";

/**
 * The KinTales LIST's row model: one KinTale, from either of the two
 * collections a KinTale currently lives in.
 *
 * ── THE DEFECT THIS MODULE CLOSES ───────────────────────────────────────────
 * The admin KinTales screen read `kin_care_reports` only. It has a Drafts
 * bucket in its own stat strip and a Drafts tab in its own filter row, and both
 * read 0 forever, because a KinTale in draft state is not written to
 * `kin_care_reports` by the generator at all, it is written to
 * `generated_drafts`. Home's "KinTales pending" panel read that second
 * collection, so the same session showed KinTales on Home and "No KinTales in
 * the last 30 days" on the KinTales screen.
 *
 * The operator's ruling, 2026-08-04, verbatim: "generated drafts are just
 * drafts of the kintales, when i generate a copy from the text generator, the
 * copy it makes is what generated-drafts was". One entity. Two collections.
 * This module is the join, kept pure and out of the screen so every rule below
 * has direct vitest coverage (the `sessionFormat.ts` / `kinTaleFormat.ts`
 * convention).
 *
 * ── WHAT THIS IS NOT ────────────────────────────────────────────────────────
 * It is not the destination. The right long-term shape is ONE collection with a
 * status field and the other treated as legacy; a client-side join cannot page,
 * cannot window server-side, and inherits both writers' field spellings. That
 * is a data migration, not a screen fix. This module makes the screen honest
 * TODAY and states its own limits on screen rather than quietly presenting a
 * partial list as a whole one.
 */

/** Which collection a row came out of. Rendered nowhere; used for keys and for the detail route a later phase will wire. */
export type KinTaleSource = "kin_care_reports" | "generated_drafts";

export interface KinTaleListRow extends KinTaleEntry {
  source: KinTaleSource;
  /**
   * `generated_drafts` only: the draft's `communication_type`, humanised
   * ("visit_report" -> "visit report"), or blank.
   *
   * Shown on the row because this collection holds drafts of EVERY generator
   * output, not only visit recaps: `generate.js`'s `ALLOWED_TYPES` covers sms,
   * email, push, visit_report, social_post, blog_post and general. Under the
   * operator's ruling all of them are drafts of something that goes to a
   * kinfolk. #1999 (ruling 2026-12-01): a Communicate draft still waiting to
   * be sent is listed in Communicate > Saved drafts instead, and Home leaves
   * it out too; one that went out stays here under Sent (#2440). Naming the
   * type on the row keeps that honest: an sms draft reads as an sms draft
   * rather than silently as a visit recap.
   */
  draftType?: string | undefined;
}

// ── reading a draft doc, which has two writers ──────────────────────────────

/** First non-blank of the two spellings this collection is written in. See `GeneratedDraftRow`'s field notes. */
function either(a: unknown, b: unknown): string {
  const first = str(a).trim();
  return first !== "" ? first : str(b).trim();
}

/** The draft's household name, either spelling. */
export function draftHousehold(draft: GeneratedDraftRow): string {
  return either(draft.kinfolkName, draft.kinfolk_name);
}

/** The draft's household FK, either spelling. */
export function draftKinfolkId(draft: GeneratedDraftRow): string {
  return either(draft.kinfolk_id, draft.kinfolkId);
}

/** The draft's body copy, either spelling. */
export function draftBody(draft: GeneratedDraftRow): string {
  return either(draft.generatedCopy, draft.generated_copy);
}

/** The generator's title, either spelling. Blank means "no title", which the row renders as a body preview. */
export function draftTitle(draft: GeneratedDraftRow): string {
  return either(draft.generatedTitle, draft.generated_title);
}

/**
 * The draft's creation instant as free ISO-ish text: `createdOn` (the
 * migrated/n8n spelling, and the field `GENERATED_DRAFTS_QUERY` sorts on) then
 * `generated_at` (generate.js's). Blank when neither is set, which the row
 * renders as "Date TBD" rather than a fabricated time.
 */
export function draftCreatedAt(draft: GeneratedDraftRow): string {
  return either(draft.createdOn, draft.generated_at);
}

/**
 * A draft's `communication_type`, humanised for display. Either spelling,
 * underscores spaced out, matching what `pendingTaleRows` already prints on
 * Home so the two surfaces name the same draft the same way.
 */
export function draftTypeLabel(draft: GeneratedDraftRow): string {
  return either(draft.communicationType, draft.communication_type)
    .replace(/_/g, " ")
    .trim();
}

/**
 * Map a `generated_drafts` status onto the list's own `KinTaleState`
 * vocabulary, POSITIVELY (the AO-12 convention `kinTaleState` documents: every
 * branch is a match on literal text, never "not one of the others").
 *
 * `generated` and `pending` are the two codes that mean nobody has signed this
 * off yet (`generate.js` writes `'generated'`; android's `Draft` defaults to
 * `'pending'` and `getPendingDraftCount` counts exactly that string). Blank
 * counts too: a draft doc with no status is still an unsent draft, and android's
 * model defaults it to `pending` for the same reason.
 *
 * EVERYTHING ELSE IS PASSED THROUGH UNMAPPED, which makes it `'unknown'`, and
 * that is a deliberate refusal rather than an oversight. `approved` is the
 * obvious candidate for "sent", and it is not one: `approveGeneratedDraft`
 * stamps `status: 'approved'` BEFORE the send and stamps nothing at all
 * afterwards, so an approved doc is equally consistent with a delivered message
 * and with a delivery that threw. Calling it Sent would be inventing a delivery
 * receipt. `unknown` rows still appear under the All tab, exactly as an
 * unrecognised `kin_care_reports` status does; they are simply not counted as
 * Sent, Drafts or Needs-another-look.
 *
 * #2440: that refusal stands for this function, which reads the status word
 * alone. A Communicate draft that did go out is told by what the server
 * stamps on it, and `rowFromDraft` asks `draftListPlace` before it gets here.
 */
export function draftStatusAsKinTaleStatus(status: string): string {
  switch (str(status).trim().toLowerCase()) {
    case "generated":
    case "pending":
    case "":
      return "DRAFT";
    default:
      return str(status);
  }
}

/**
 * #1563: true once `publishGeneratedDraft` has sent this draft as a
 * `kin_care_reports` doc. The household has that report now and the list shows
 * it under Sent, so the draft it came from is not a second row.
 */
export function isPublishedDraft(draft: GeneratedDraftRow): boolean {
  return str(draft.publishedReportId).trim() !== "";
}
/**
 * #2293: an approved Push draft the server held back (household notices off,
 * or message notices turned off). Nothing reached the household, so it is
 * listed under Drafts again and opens with its Try again. Its own predicate:
 * the pending counts on Home do not change.
 */
export function isHeldPushDraft(draft: GeneratedDraftRow): boolean {
  return (
    either(draft.communicationType, draft.communication_type).toLowerCase() ===
      "push" &&
    str(draft.status).trim().toLowerCase() === "approved" &&
    str(draft.pushOutcome).trim() === "held"
  );
}
/**
 * #2381: an approved Push draft with no answer on it. Its send was cut off
 * (a dropped connection, a timeout) before the server could say what happened,
 * so it is listed under Drafts and opens with Try again, like a held one.
 */
export function isUnansweredPushDraft(draft: GeneratedDraftRow): boolean {
  return (
    either(draft.communicationType, draft.communication_type).toLowerCase() ===
      "push" &&
    str(draft.status).trim().toLowerCase() === "approved" &&
    str(draft.pushOutcome).trim() === ""
  );
}
/**
 * #2440: the list status of a draft row.
 *
 * A Communicate draft that went out (a Push the household was sent, an Email
 * or Text stamped sent or sent by an older version of the app) is `SENT`. It
 * was listed under "Unknown status" in the warning colour and left out of the
 * Sent count, because only the status word was read and `approved` is not one
 * the list knows. A held or unanswered Push is a draft again (#2293, #2381).
 *
 * #2452: an Email or Text whose send got no answer is never `SENT`. It has its
 * own status, and one still being sent has another.
 */
export function draftRowStatus(
  draft: GeneratedDraftRow,
  nowMs: number,
): string {
  if (isHeldPushDraft(draft) || isUnansweredPushDraft(draft)) return "DRAFT";
  switch (draftListPlace(draft, nowMs)) {
    case "sent":
      return "SENT";
    case "unconfirmed":
      return SEND_UNCONFIRMED_STATUS;
    case "sending":
      return SENDING_STATUS;
    case "approved":
      return APPROVED_STATUS;
    case null:
      return draftStatusAsKinTaleStatus(str(draft.status));
  }
}
/**
 * #1999 (ruling 2026-12-01, option a): the Communicate composer's own copy
 * formats. A draft of one of these is a Communicate draft, listed under
 * Communicate > Saved drafts and never under KinTales > Drafts or Home's
 * "KinTales pending". Every other type (`visit_report`, blank, anything
 * unknown) is a KinTale draft, which is how the composer opens it
 * (`CommunicatePersonalize`'s `messageTypeOfDraft`), so a row can never sit
 * in one list and open as the other kind.
 */
const COMMUNICATE_DRAFT_TYPES: readonly string[] = [
  "email",
  "sms",
  "push",
  "social_post",
  "blog_post",
  "general",
];
/** #1999: the draft's stored type, lower case, either spelling; blank when it has none. */
export function draftStoredType(draft: GeneratedDraftRow): string {
  return either(
    draft.communicationType,
    draft.communication_type,
  ).toLowerCase();
}
/** #1999: true for a KinTale draft, false for an Email, Text, Push, Social, Blog or General one. */
export function isKinTaleDraft(draft: GeneratedDraftRow): boolean {
  return !COMMUNICATE_DRAFT_TYPES.includes(draftStoredType(draft));
}
/**
 * #1999: a Communicate draft that the KinTales list used to file under Drafts:
 * unsent, a held or unanswered Push (#2293, #2381), or an Email or Text still
 * being sent. These are Communicate > Saved drafts now. One that went out or
 * whose send got no answer keeps its place under Sent or Needs another look
 * on KinTales (#2440, #2452).
 */
export function isSavedCommunicateDraft(
  draft: GeneratedDraftRow,
  nowMs: number,
): boolean {
  if (isKinTaleDraft(draft) || isPublishedDraft(draft)) return false;
  const status = draftRowStatus(draft, nowMs);
  return status === "DRAFT" || status === SENDING_STATUS;
}
/** #1999: Communicate > Saved drafts, in the stream's order (newest first). */
export function savedCommunicateDrafts(
  drafts: readonly GeneratedDraftRow[],
  nowMs: number,
): GeneratedDraftRow[] {
  return drafts.filter((d) => isSavedCommunicateDraft(d, nowMs));
}
/** The prefix `rowFromDraft` puts on a draft row's `_id`. */
export const DRAFT_ROW_PREFIX = "generated_drafts/";
/**
 * #1563: the bare `generated_drafts` doc id behind a list row id, or null when
 * the id names a `kin_care_reports` doc.
 *
 * The KinTales list hands every row's `_id` to its `onSelect`, and a draft
 * row's is namespaced. Handing that to the report detail, which searches
 * `kin_care_reports`, is how every draft opened to "No KinTale found with id
 * generated_drafts/...". Whoever routes a selection asks this first.
 */
export function draftIdFromListRowId(id: string): string | null {
  if (!id.startsWith(DRAFT_ROW_PREFIX)) return null;
  const bare = id.slice(DRAFT_ROW_PREFIX.length).trim();
  return bare === "" ? null : bare;
}
// ── the two adapters ───────────────────────────────────────────────────────

/** A `kin_care_reports` row, tagged with where it came from. No field is rewritten. */
export function rowFromReport(entry: KinTaleEntry): KinTaleListRow {
  return { ...entry, source: "kin_care_reports" };
}

/**
 * A `generated_drafts` doc as a KinTale list row.
 *
 * `_id` is NAMESPACED (`generated_drafts/<id>`) rather than passed through. Two
 * collections can hold the same document id, and this id is a React key today
 * and a detail route's argument tomorrow; an unnamespaced collision would
 * render one row and open the wrong document. Callers that need the bare id
 * have `source` plus the prefix to strip.
 *
 * Every field a draft genuinely has no answer for is left ABSENT, not filled
 * with a plausible-looking blank: no `sentVia` (nothing was sent, and a blank
 * one would render the misleading "imported" pip `sentViaLabel` documents), no
 * `serviceType` (a draft is not attached to a visit), no `mediaFileIds`,
 * no `sessionId`. `createdAt` carries the draft's own creation instant so the
 * row dates itself through the same `kinTaleWhen` path every report uses.
 */
export function rowFromDraft(
  draft: GeneratedDraftRow,
  nowMs: number = Date.now(),
): KinTaleListRow {
  const type = draftTypeLabel(draft);
  return {
    _id: `${DRAFT_ROW_PREFIX}${draft._id}`,
    source: "generated_drafts",
    kinfolkId: draftKinfolkId(draft),
    kinfolkName: draftHousehold(draft),
    title: draftTitle(draft),
    bodyCopy: draftBody(draft),
    status: draftRowStatus(draft, nowMs),
    createdAt: draftCreatedAt(draft),
    ...(type !== "" ? { draftType: type } : {}),
  };
}

// ── the window and the facet, applied client-side to drafts ────────────────

export interface DraftWindowOptions {
  /** The toolbar's lower bound, or null for "All (archive)". Same value the reports query gets as a server predicate. */
  startIso: string | null;
  /** The household facet. Blank means every household. */
  kinfolkId?: string | undefined;
}

/**
 * Narrow the loaded drafts to the same window and household the reports query
 * was given, CLIENT-SIDE.
 *
 * It has to be client-side, and that is a real limitation rather than a
 * shortcut. The reports side windows on `createdAt` server-side because that
 * field is an ISO string that compares correctly against `rangeStartIso`'s
 * output. The drafts side cannot: `GENERATED_DRAFTS_QUERY` already orders on
 * `createdOn`, adding a range predicate on a DIFFERENT field would need a
 * composite index and a second sort key, and half the docs date themselves on
 * `generated_at` instead. So the drafts stream stays exactly the spec Home
 * already uses (one Watch target, see `api/drafts.ts`) and the narrowing
 * happens here, over the newest 50. The screen says so.
 *
 * AN UNDATED DRAFT IS KEPT, not dropped. Dropping it would hide a real row for
 * the one reason the operator cannot see from the screen; keeping it costs a
 * row that sorts last (see `mergeByCreatedDesc`). Silent omission is the
 * failure this codebase is built to refuse.
 */
export function draftsInWindow(
  drafts: readonly GeneratedDraftRow[],
  { startIso, kinfolkId }: DraftWindowOptions,
): GeneratedDraftRow[] {
  const bound = startIso === null ? null : Date.parse(startIso);
  const wantHousehold = str(kinfolkId).trim();
  return drafts.filter((d) => {
    if (wantHousehold !== "" && draftKinfolkId(d) !== wantHousehold)
      return false;
    if (bound === null || Number.isNaN(bound)) return true;
    const at = createdMs({ createdAt: draftCreatedAt(d) });
    return at === null || at >= bound;
  });
}

// ── the merge ──────────────────────────────────────────────────────────────

/**
 * A row's creation instant in ms, or null when the field is blank or
 * unparseable.
 *
 * Through `kinTaleTimeOf`, never `new Date()` directly: 83 of the 92 live
 * `kin_care_reports` store "September 3, 2025 2:02pm", which `new Date()`
 * rejects outright (see `kinTaleFormat.ts` and `parseFlexibleDate`). A bare
 * parse here would call the majority of the archive undated.
 */
function createdMs(row: Pick<KinTaleEntry, "createdAt">): number | null {
  // `tsToDate`, not `t.toDate()`: FsTime is `Timestamp | null | undefined`.
  const d = tsToDate(kinTaleTimeOf(str(row.createdAt)));
  return d === null ? null : d.getTime();
}

/**
 * #1856: the instant the row's DATE LABEL shows, in ms, or null when the label
 * reads "Date TBD".
 *
 * The label is `kinTaleWhen`: the first non-blank of visitDate, arrivedAt,
 * sentAt, createdAt. The list used to be ordered on `createdAt` alone, and a
 * migrated report's `createdAt` can be the day it was copied over rather than
 * the day of the visit. Those rows came out oldest first, with a 2026 row among
 * the 2025 ones, because the order and the label read two different fields.
 * Same precedence, same parser, so the two can no longer disagree.
 */
export function shownMs(
  row: Pick<KinTaleEntry, "createdAt"> &
    Partial<Pick<KinTaleEntry, "visitDate" | "arrivedAt" | "sentAt">>,
): number | null {
  const raw = [row.visitDate, row.arrivedAt, row.sentAt, row.createdAt]
    .map((v) => str(v).trim())
    .find((v) => v !== "");
  if (raw === undefined) return null;
  const d = tsToDate(kinTaleTimeOf(raw));
  return d === null ? null : d.getTime();
}
// ── the reports: ISO pages plus the free-text rows, by parsed date ─────────
/**
 * Orders rows newest-first by the PARSED instant their date label shows
 * (#1599, #1856: see `shownMs`; it was `createdAt` alone).
 *
 * The server cannot do this for the whole collection: `createdAt` is an ISO
 * string on every row written since the migration learned to parse, but the 83
 * rows the May 2026 run wrote hold the legacy free text "September 3, 2025
 * 2:02pm". Firestore orders strings by byte, so those rows sort above every
 * ISO row and, among themselves, alphabetically by month name. A stable sort on
 * the parsed instant is the only order that means anything.
 *
 * `kinTaleTimeOf` is the parser (ISO first, then the legacy free text, the same
 * reading the row's date label uses), so the order and the label never
 * disagree. A row whose date does not parse sorts LAST, in the order it
 * arrived, and is shown as stored; it is never dropped and never given a
 * date. Migrated rows keep their original dates; nothing here reads the
 * migration time.
 */
export function reportsNewestFirst<
  T extends Pick<KinTaleEntry, "createdAt"> &
    Partial<Pick<KinTaleEntry, "visitDate" | "arrivedAt" | "sentAt">>,
>(rows: readonly T[]): T[] {
  return (
    rows
      // #1856: by the instant the label shows, not `createdAt` alone.
      .map((row, index) => ({ row, index, at: shownMs(row) }))
      .sort((a, b) => {
        if (a.at === null && b.at === null) return a.index - b.index;
        if (a.at === null) return 1;
        if (b.at === null) return -1;
        return b.at - a.at || a.index - b.index;
      })
      .map((entry) => entry.row)
  );
}
export interface LegacyJoinOptions extends DraftWindowOptions {
  /** True while the ISO pager has older pages left to load. */
  hasMore: boolean;
}
/**
 * The free-text rows that belong in the list as loaded NOW.
 *
 *  - Inside the toolbar's window, by parsed date (the server's `>=` cannot do
 *    it: every letter is above every digit, so these rows used to pass
 *    "last 7 days").
 *  - While the pager still has older pages, no further back than the oldest ISO
 *    row loaded. Otherwise a September 2025 row would sit above an unloaded
 *    October 2025 row and the next "Load more" would insert rows above it.
 *  - A row with no readable date is kept, and sorts last.
 *
 * `legacy` is the household-scoped read, so no facet is applied here.
 */
export function legacyReportsInList(
  legacy: readonly KinTaleEntry[],
  isoPage: readonly KinTaleEntry[],
  { startIso, hasMore }: LegacyJoinOptions,
): KinTaleEntry[] {
  const windowStart = startIso === null ? null : Date.parse(startIso);
  const pagedFloor = hasMore
    ? isoPage.reduce<number | null>((oldest, r) => {
        const at = createdMs(r);
        return at === null
          ? oldest
          : oldest === null
            ? at
            : Math.min(oldest, at);
      }, null)
    : null;
  return legacy.filter((r) => {
    const at = createdMs(r);
    if (at === null) return true;
    if (windowStart !== null && !Number.isNaN(windowStart) && at < windowStart)
      return false;
    return pagedFloor === null || at >= pagedFloor;
  });
}
/**
 * Interleave two ALREADY-ORDERED lists into one newest-first list.
 *
 * ── A MERGE, NOT A SORT ─────────────────────────────────────────────────────
 * Both inputs are already newest-first by PARSED date: the reports through
 * `reportsNewestFirst` (#1599, which also places the free-text rows the pager
 * cannot order), the drafts by their own listener. This step only decides which
 * list to take the next row from, so each input keeps its internal order.
 *
 * An undated row never wins a comparison, so it lands after everything dated in
 * the other list while holding its place within its own. It is never dropped.
 */
export function mergeByCreatedDesc(
  reports: readonly KinTaleListRow[],
  drafts: readonly KinTaleListRow[],
): KinTaleListRow[] {
  const out: KinTaleListRow[] = [];
  let i = 0;
  let j = 0;
  while (i < reports.length && j < drafts.length) {
    // Non-null: both indices are bounds-checked by the loop condition.
    const a = reports[i]!;
    const b = drafts[j]!;
    // #1856: the same instant each row's label shows.
    const ta = shownMs(a);
    const tb = shownMs(b);
    if (tb === null || (ta !== null && ta >= tb)) {
      out.push(a);
      i += 1;
    } else {
      out.push(b);
      j += 1;
    }
  }
  return [...out, ...reports.slice(i), ...drafts.slice(j)];
}

/**
 * The list the KinTales screen renders: the loaded page of `kin_care_reports`
 * plus every loaded `generated_drafts` doc that falls in the same window and
 * household, newest first. A draft already sent as a report is left out; the
 * report is its row (#1563).
 *
 * `legacy.rows` are the free-text-dated reports from `kinTalesLegacyQuery`;
 * `legacy.hasMore` is the ISO pager's `hasMore`. They are placed among the ISO
 * rows by parsed date (#1599).
 */
export function kinTaleListRows(
  reports: readonly KinTaleEntry[],
  drafts: readonly GeneratedDraftRow[],
  options: DraftWindowOptions,
  legacy: { rows: readonly KinTaleEntry[]; hasMore: boolean } = {
    rows: [],
    hasMore: false,
  },
  nowMs: number = Date.now(),
  waiting?: WaitingKinTalesInput,
): KinTaleListRow[] {
  const placedLegacy = legacyReportsInList(legacy.rows, reports, {
    ...options,
    hasMore: legacy.hasMore,
  });
  const windowed = mergeByCreatedDesc(
    reportsNewestFirst([...reports, ...placedLegacy]).map(rowFromReport),
    draftsInWindow(drafts, options)
      // #1999: a Communicate draft waiting to be sent lives in Communicate >
      // Saved drafts, not here.
      .filter((d) => !isPublishedDraft(d) && !isSavedCommunicateDraft(d, nowMs))
      .map((d) => rowFromDraft(d, nowMs)),
  );
  return waiting === undefined
    ? windowed
    : withWaitingDrafts(windowed, waiting, options.kinfolkId, nowMs);
}
/**
 * #2915: the KinTale drafts waiting to be sent, as the two kinds of draft the
 * Home count counts (`useWaitingKinTales`), already narrowed to those.
 */
export interface WaitingKinTalesInput {
  drafts: readonly GeneratedDraftRow[];
  reports: readonly KinTaleEntry[];
}
/**
 * #2915: put the waiting drafts in the list WHATEVER the date window.
 *
 * The window is for what has gone out; a draft that still waits to be sent has
 * no date that makes it stale, and the list used to lose it the week after it
 * was written ("Last 7 days", 0 KinTales, while Home said 11 waited). So every
 * draft-state row the window produced is dropped and the waiting set takes its
 * place, whole. That also makes the Drafts bucket the same rows, and the same
 * number, as Home's count: a draft-state row the count does not count (an empty
 * shell, nothing to send) is not listed as waiting. The household facet still
 * narrows it, the one filter that names who the draft is for.
 */
export function withWaitingDrafts(
  windowed: readonly KinTaleListRow[],
  waiting: WaitingKinTalesInput,
  kinfolkId: string | undefined,
  nowMs: number,
): KinTaleListRow[] {
  const household = str(kinfolkId).trim();
  // A windowed DRAFT-state row from `generated_drafts` is replaced by the waiting
  // set (an empty shell, which the count does not count, drops out). A windowed
  // report in draft stays where it is: it is a real KinTale, and the waiting
  // read adds only the ones the window did not reach.
  const kept = windowed.filter(
    (row) =>
      kinTaleState(row.status ?? "") !== "draft" ||
      row.source === "kin_care_reports",
  );
  const have = new Set(kept.map((row) => row._id));
  const waitingReports = waiting.reports.filter(
    (r) =>
      !have.has(r._id) &&
      (household === "" || str(r.kinfolkId).trim() === household),
  );
  const waitingDrafts = waiting.drafts.filter(
    (d) => household === "" || draftKinfolkId(d) === household,
  );
  const waitingRows = mergeByCreatedDesc(
    reportsNewestFirst(waitingReports).map(rowFromReport),
    waitingDrafts.map((d) => rowFromDraft(d, nowMs)),
  );
  return mergeByCreatedDesc(kept, waitingRows);
}
