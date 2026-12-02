import { type CollectionSpec } from '../lib/firestore';
import type { PagedCollectionSpec } from '../lib/usePagedCollection';
import { sessionsWindowBounds } from '../lib/sessionFormat';

/**
 * One `kin_care_sessions` row (the "Auntie Time" collection, the rail label
 * is "Auntie Time"; the slug/dest is `sessions`, see `lib/nav.ts`). Mirrors the
 * wasm `KinCareSession` data class
 * (composeApp/src/commonMain/kotlin/com/tribetails/auntieos/web/data/FirestoreClient.kt:1928),
 * the flat top-level collection both `KinCareSessionsScreen.kt` (the admin) and
 * MyTribe's `getMyVisits.ts` (the kinfolk portal's read-only visit-replay feed)
 * read.
 *
 * COLLECTION + FIELD SHAPES CONFIRMED, not assumed, against three independent
 * sources so this isn't a guess from the Kotlin model alone:
 *  - `firestore.rules:203`, `match /kin_care_sessions/{sessionId}`, `allow
 *    read: if isAuntie() || ...`, an admin gets an unfiltered collection read,
 *    same shape as INVOICES_QUERY/KINFOLK_QUERY.
 *  - `MyTribe/functions/src/admin/createKinCareSession.ts`, the ad-hoc
 *    "schedule a visit" callable's zod schema: `startTime`/`endTime` are
 *    `z.string()`, NOT Firestore Timestamps. This callable does NOT set
 *    `kinfolkName` on the doc it creates.
 *  - `MyTribe/functions/src/admin/approveBookingSeriesCore.ts`, the REAL
 *    production writer (booking-approval flow). Its `toIso()` helper stamps
 *    `startTime`/`endTime` via `FieldValue.serverTimestamp().toDate().toISOString()`
 *, a UTC-suffixed ("...Z") instant string, confirming these two fields are
 *    genuinely opaque ISO text, not Timestamps, on every doc. It DOES set
 *    `kinfolkName` (with an id fallback), which is why `sessionHousehold` in
 *    `lib/sessionFormat.ts` still needs its own "Unnamed Kinfolk" fallback for
 *    the ad-hoc path above.
 *
 * `status`/`startTime`/`endTime`/`completedAt` are all free-text strings on the
 * source doc (same "not a validated enum, not a parsed Date" caveat
 * `invoiceFormat.ts` documents for invoice `status`/`date`/`dueDate`), never
 * read directly in a screen; go through `lib/sessionFormat.ts`'s
 * `sessionState`/`sessionTimeOf` family, which is where the AO-18 (local day)
 * and AO-12-style (positive enumeration, no negation) fixes live.
 *
 * Only the fields a screen actually renders are modeled here (the Directory.ts
 * "subset type, not a blind mirror" convention). `kinIds` and `gpsSummary` are
 * modeled because the KinTale composer reads them; `formValues` and the rest
 * still are not, and belong to whichever screen first renders them.
 *
 * EVERY DOCUMENT FIELD IS OPTIONAL, and that is not pessimism, it is the shape
 * of the data. This interface is a CAST over whatever `useCollection` hands back
 * from Firestore, never a validation of it: nothing checks a doc against it at
 * runtime, so declaring `status: string` only promises a key the document may
 * simply not have. Verified live on 2026-07-20: `serviceType` is absent on 76 of
 * 99 `kin_care_sessions` docs. Under the old non-optional types tsc raised no
 * objection to `entry.status.trim()`, which then threw on those rows and let
 * React's error boundary blank the ENTIRE screen over one legacy doc. Optional
 * here forces every read site to state its fallback, so a missing field costs
 * that one field, not the page. `_id` stays required: `useCollection` always
 * sets it from the doc id, so it is the one field not read off the document.
 */

/**
 * The finalized GPS trail, baked onto the session when DEPARTED fires
 * (`saveSessionGpsSummary`; the Kotlin shape is `LocationModels.kt:16-33`, and
 * `Models.kt:769` records that the KinTale composer is one of its readers).
 * Down-sampled to at most 1000 points so the document stays under Firestore's
 * 1MB limit on a multi-hour overnight.
 *
 * Optional field-by-field for the same reason as everything on
 * {@link SessionEntry}: this is a cast over raw document data, and GPS never ran
 * on most sessions. Read it through `lib/kinTaleGps.ts#kinTaleGpsBlock`, which
 * states every fallback in one place rather than at each render site.
 */
export interface SessionGpsSummary {
  distanceMeters?: number | undefined;
  durationSeconds?: number | undefined;
  startLat?: number | undefined;
  startLng?: number | undefined;
  endLat?: number | undefined;
  endLng?: number | undefined;
  /** Epoch-millis `t` of `0` means UNKNOWN, not 1970; `kinTaleGpsBlock` drops it. */
  route?: Array<{ lat?: number | undefined; lng?: number | undefined; t?: number | undefined }> | undefined;
  computedAt?: string | undefined;
}

export interface SessionEntry {
  _id: string;
  kinfolkId?: string | undefined;
  kinfolkName?: string | undefined;
  /**
   * Pets/kin this visit covers (`KinCareSession.kinIds`, `FirestoreClient.kt:1932`).
   * Under R1 this is EVERY Kin in the household unless the booking was
   * deliberately narrowed; the server materializes the roster at write time
   * (`mytribe/functions/src/lib/kinRoster.ts`), so an empty array now means
   * "this household has no Kin on file", not "unknown".
   *
   * Read by `SessionDetail.tsx` and by `KinTaleCompose.tsx`, which scaffolds a
   * new KinTale draft's own `kinIds` from it, mirroring the wasm's
   * `scaffoldReport(session, template)`.
   */
  kinIds?: string[] | undefined;
  /**
   * Display names for [kinIds], denormalized onto the session by every writer
   * (`requestBooking.ts#writeEnvelope`, `createKinCareSession.ts`,
   * `approveBookingSeriesCore.ts`) so a detail view can NAME the Kin without a
   * read per animal. A nameless Kin contributes an id but no name, so this can
   * legitimately be shorter than `kinIds`.
   */
  kinNames?: string[] | undefined;
  serviceType?: string | undefined;
  /** Free-text ISO instant string, not a Timestamp, see `lib/sessionFormat.ts#sessionTimeOf`. */
  startTime?: string | undefined;
  /**
   * Free-text ISO instant, same caveat as `startTime`. Needed by the not-yet-built
   * compose screen (`KinTaleCompose.tsx`) to seed a new KinTale draft's `arrivedAt`,
   * mirroring the wasm's `scaffoldReport`. Blank until the visit is ARRIVED.
   */
  arrivedAt?: string | undefined;
  /**
   * When the Auntie declared she was on her way. Same free-text caveat as
   * `startTime`. Blank until ON_MY_WAY, and cleared by nothing: an undone
   * arrival clears `arrivedAt`, never this, because whether an on-my-way was
   * ever declared is what decides where the undone visit goes BACK to (see
   * `functions/src/lib/visitLifecycle.ts#undoArrivalTarget`).
   */
  onMyWayAt?: string | undefined;
  /**
   * The CLOCK-OUT, which is NOT the same event as `completedAt`. This is the
   * Auntie leaving the house; `completedAt` is the office ruling that the visit
   * happened and is therefore billable, and `transitionBookingStatus` can stamp
   * the second without the first ever existing. `SessionDetail.tsx` used to
   * label `completedAt` "Clocked out", which made every visit completed from
   * the Bookings screen look as though someone had clocked out of it.
   *
   * Read SERVER-SIDE too, by `lib/arrivalVerification.ts#missingVisitSteps`,
   * which is what the operator's "Verify arrival and departure" switch checks
   * before allowing a COMPLETE. So this field is not merely displayed.
   *
   * Same free-text caveat as `startTime`.
   */
  departedAt?: string | undefined;
  /** Same caveat as `startTime`. */
  endTime?: string | undefined;
  /** Free-text; SCHEDULED/ON_MY_WAY/ARRIVED/DEPARTED/COMPLETED/CANCELLED are the only codes any writer sets, see `lib/sessionFormat.ts#sessionState`. */
  status?: string | undefined;
  /** '' until COMPLETED; stamped by the admin's `patchKinCare` write. Same free-text caveat as `startTime`. */
  completedAt?: string | undefined;
  notes?: string | undefined;
  /**
   * The note the HOUSEHOLD wrote for this visit ("side gate, harness on the
   * hook"), as opposed to `notes`, which is admin-internal. Denormalized onto
   * the session by the booking writers; `api/bookings.ts` models the same field
   * on the envelope row it comes from.
   *
   * The Auntie Time card shows this one FIRST and falls back to `notes`, the
   * preference `Bookings.tsx` and Android's own card already apply: at the
   * door, what the family said about their own house beats what the office
   * wrote about the booking.
   */
  kinfolkNotes?: string | undefined;
  /**
   * The invoice this visit was billed on, the reciprocal of the invoice line's
   * own `sessionId`. Present only once the visit has been billed, which is why
   * the Auntie Time card renders an "Invoice linked" chip on its presence
   * rather than a "not invoiced" line on its absence: an unbilled visit is the
   * normal state of a visit, not a problem to flag.
   *
   * `updateKinCareSession`'s own doc already named this field as one of several
   * a rebuild-from-form-state save would wipe. It is modeled here now that a
   * screen renders it.
   */
  invoiceId?: string | undefined;
  /**
   * The visit's finished GPS trail: the DURABLE route copy, baked onto the
   * session when tracking stops (`LocationTrackingService#saveRoute` on
   * Android, `saveSessionGpsSummary` on both). Read by the admin route panel
   * (`SessionDetail.tsx`) and by `KinTaleCompose.tsx`'s GPS block; see
   * {@link SessionGpsSummary} for the shape. ABSENT whenever GPS never ran,
   * which is most sessions.
   *
   * Its `route` points are `{ lat, lng, t }` -- NOT the `breadcrumbs`
   * subcollection's shape, which has two spellings in the wild;
   * `lib/breadcrumbs.ts` owns both normalizers and explains why -- and since
   * #610 it owns the ONLY summary normalizer: `lib/kinTaleGps.ts` re-exports
   * that one rather than keeping the second copy that had drifted from it.
   *
   * It is a separate source from the breadcrumbs rather than a duplicate of
   * them: `scheduled/purgeOldVisitRoutes.ts` deletes breadcrumbs past the
   * operator's retention window, and this down-sampled copy is what survives.
   */
  gpsSummary?: SessionGpsSummary | undefined;
  /**
   * Expected visit length. Stamped by `approveBookingSeriesCore.ts`
   * (`durationMinutes(startIso, endIso)`) on every session it creates, and
   * ABSENT on ad-hoc sessions, `createKinCareSession.ts` never sets it. The
   * booking detail sheet uses it to recompute a reschedule's end time; see
   * `lib/bookingDetailFormat.ts#visitDurationMinutes` for the fallbacks.
   */
  serviceDurationMinutes?: number | undefined;
  /**
   * BACK-REFERENCES TO THE ENVELOPE MODEL, both stamped by
   * `approveBookingSeriesCore.ts` when it turns an approved booking request
   * into this session. Together they address
   * `families/{kinfolkId}/bookings/{kinCareBatchId}/kinCares/{kinCareVisitId}`,
   * which is where the assignment and both note subcollections live.
   *
   * ABSENT on a legacy flat session (one created directly rather than through
   * an approved request). A screen must therefore treat "assignable" and
   * "has note threads" as CONDITIONAL on both being present, and say so when
   * they are not, rather than silently omitting those controls.
   */
  kinCareBatchId?: string | undefined;
  kinCareVisitId?: string | undefined;
  /** The originating visit doc id, kept for the mid-migration legacy lookups
   *  `resolveKinCareRef.ts` still accepts. */
  sourceBookingId?: string | undefined;
  /**
   * KinTale (`kin_care_reports`) ids sent for this visit. Maintained by the
   * send transition alone (`api/kinTalesWrite.ts#markKinTaleReportSent` does
   * `reportIds: arrayUnion(...)` in the same batch that flips the report to
   * SENT), so an UNSENT draft attached to this session is not listed here.
   * That is the honest boundary: a draft has nothing to show a household yet.
   * Preferred over a `kin_care_reports where sessionId ==` lookup because the
   * back-reference is already on the doc the agenda holds, so linking costs no
   * extra listener and no composite index.
   */
  reportIds?: string[] | undefined;
  /**
   * #1793: set true by the same send batch that appends to `reportIds`, on
   * every client. Since #2123 nothing on web reads it: a visit is Completed at
   * departure, on the server. Still written for installed Android builds.
   */
  autoCompleteEligible?: boolean | undefined;
  /** How many KinTales have been sent for this visit. Every send batch bumps it. */
  sentReportCount?: number | undefined;
  /**
   * #2123: true when the visit was completed with "KinTale required" on and no
   * KinTale sent (written by the server at completion), back to false on the
   * send. Read through `lib/kinTaleTask.ts#kinTaleOwed`.
   */
  kinTaleDue?: boolean | undefined;
  /**
   * #2250: when this visit's "Undo departed" closes, an ISO instant the server
   * stamps as the departure lands (`functions/src/lib/visitLifecycle.ts`). No
   * client writes it. Read through `lib/undoDeparted.ts`.
   */
  undoDepartedUntil?: string | undefined;
}

/**
 * #2123: the visits the server left owing a KinTale, at any age. The board's
 * window holds only a few days, and the Auntie keeps this task until the
 * KinTale is sent. `lib/kinTaleTask.ts#splitOwedKinTales` drops any that have
 * been sent since. Index: `kinTaleDue` + `startTime` desc
 * (`mytribe/firestore.indexes.json`).
 */
export const KINTALES_DUE_QUERY: CollectionSpec = {
  path: 'kin_care_sessions',
  order: ['startTime', 'desc'],
  max: 100,
  filters: [['kinTaleDue', '==', true]],
};

/**
 * The bounded, server-ordered `kin_care_sessions` listener. Ordered by
 * `startTime` descending, capped at 300.
 *
 * DELIBERATE IMPROVEMENT over the wasm reference, not a faithfully-ported
 * behavior: the wasm's `client.sessionsStream()` (via `platformSessionsStream()`)
 * is a plain unbounded whole-collection listen, the exact AO-29 pattern
 * `useCollection` exists to close off by construction. This spec is what makes
 * that fix apply here too.
 *
 * Sorted by `startTime` rather than a real Firestore Timestamp field (unlike
 * `INVOICES_QUERY`'s `createdAt`): `kin_care_sessions` genuinely has no
 * Timestamp-typed sort key on every doc the way `invoices.createdAt` does, but
 * `startTime` IS the one MyTribe's own `getMyVisits.ts` already orders the same
 * collection by (`.orderBy('startTime', 'desc')`), which confirms the real
 * writers populate it and Firestore can sort it as a plain string field.
 *
 * KNOWN TRADEOFFS (accepted, documented rather than silently swallowed):
 *  - Lexical string sort is only chronological when the offsets match. This
 *    collection has BOTH `...Z` UTC writes (approveBookingSeriesCore) and local
 *    no-offset writes (bookingFormat.ts:99); a mixed batch can drift by up to the
 *    zone offset right at the 300-row boundary. Acceptable for a bounded admin
 *    list; a detail/report view should parse to instants before ordering.
 *  - `orderBy('startTime')` DROPS any doc missing `startTime` (direct client-SDK
 *    writes are allowed by rules), it never reaches the 'Undated' group. Flagged
 *    for operator prod-verification; backfill rather than weaken the sort.
 *  - `desc` keeps the most-FUTURE 300: a large approved recurring series could
 *    push today off the page and undercount the Today/Wrapped stats. If that
 *    surfaces, add an upper-bound horizon filter or raise the cap.
 *
 * The STREAM's own `desc` order is only what bounds the 300-row page, it is
 * NOT the order the screen displays. `lib/sessionFormat.ts#groupSessionsByDay`
 * re-derives the screen's actual chronological, day-grouped display order from
 * whatever page comes back, the same way `Invoices.tsx` re-derives its own
 * filter-tab views from `INVOICES_QUERY`'s bounded page rather than trusting
 * the raw stream order to already be what the screen wants to show.
 *
 * NO `filters`, a single-field orderBy needs no composite index (same note as
 * `INVOICES_QUERY`/`NOTIFICATIONS_QUERY`). Any "today only" / "active only"
 * narrowing happens client-side over the already-streamed page, same as the
 * wasm's own client-side `visible`/`grouped` filtering, just bounded now
 * instead of run over an unbounded stream. On the Auntie Time board that
 * narrowing is `groupSessionsByPhase`; the filter tabs this note used to name
 * were removed with #703, since the phase groups are the split.
 */
export const SESSIONS_QUERY: CollectionSpec = {
  path: 'kin_care_sessions',
  order: ['startTime', 'desc'],
  max: 300,
};
/** The cap on the household profile's sessions read; `feedCountMeta` needs it by name. */
export const SESSIONS_PROFILE_MAX = 300;
/**
 * Every Kin Care session for ONE household, for the household profile's
 * "Upcoming KinCare" card.
 *
 * DESCENDING, then reversed in memory by `upcomingVisitsFor`, which is not an
 * oversight: the deployed pair is `kin_care_sessions (kinfolkId ASC, startTime
 * DESC)` and flipping the direction here would need an index that is not
 * deployed (the same constraint `sessionsPageQuery` documents). The card shows
 * five rows out of a 300-row cap, so the ordering work is trivial and the index
 * stays the one that exists.
 *
 * The `orderBy('startTime')` caveat from `SESSIONS_QUERY` still applies: a doc
 * missing `startTime` is dropped by the sort, and such a doc could not be shown
 * as an upcoming visit anyway.
 */
export function sessionsForKinfolkQuery(kinfolkId: string): CollectionSpec {
  return {
    path: 'kin_care_sessions',
    order: ['startTime', 'desc'],
    max: SESSIONS_PROFILE_MAX,
    filters: [['kinfolkId', '==', kinfolkId]],
  };
}

/** The cap on one booking's visits read; far above any series the office books. */
export const BOOKING_SESSIONS_MAX = 1000;
/**
 * #2425: one booking's visits, by the request id approval stamps on each as
 * `kinCareBatchId`. Read on the booking itself, not picked out of the
 * household's newest 300, so a household with more than 300 later visits
 * still finds them. Equality only and unordered, so no composite index is
 * needed; the caller orders what comes back.
 */
export function sessionsForBookingQuery(kinfolkId: string, batchId: string): CollectionSpec {
  return {
    path: 'kin_care_sessions',
    order: ['startTime', 'desc'],
    max: BOOKING_SESSIONS_MAX,
    filters: [
      ['kinfolkId', '==', kinfolkId],
      ['kinCareBatchId', '==', batchId],
    ],
    unordered: true,
  };
}

/**
 * THE AUNTIE TIME LIST'S OWN QUERY (operator issue #17).
 *
 * `SESSIONS_QUERY` above stays exactly as it is: `KinTaleCompose`,
 * `SafeboxWidget` and `CareFlagsWidget` all read this collection for their own
 * reasons and want the latest rows, not a day-of window. Only the LIST screen
 * needs its data to match its sub-header, so only the list screen gets a date
 * range.
 *
 * Bounded on both axes: a server-side `startTime` range plus the same 300 cap.
 * The range and the `orderBy` are the SAME field, so this needs no composite
 * index of its own; and the order stays `desc` because a test admin's spec picks
 * up a `kinfolkId ==` predicate from `lib/testScope`, and the index deployed for
 * that pair (`mytribe/firestore.indexes.json`) is `(kinfolkId ASC, startTime
 * DESC)`. Flipping to asc here would need an index that is not deployed, for no
 * gain: `groupSessionsByPhase` re-derives the display order from whatever page
 * comes back, exactly as `groupSessionsByDay` always did.
 *
 * The bounds come from `sessionsWindowBounds`, which is deliberately WIDER than
 * the displayed window; that function's doc explains both margins. Comparing a
 * `YYYY-MM-DD` bound against a full ISO instant string works because every
 * writer stamps an ISO-8601 value, so the date is a plain lexical prefix, and
 * the day-boundary slop that leaves is exactly what the wider fetch absorbs.
 *
 * The `orderBy('startTime')` caveat from `SESSIONS_QUERY` still applies: a doc
 * missing `startTime` is dropped by the sort and never reaches the 'Undated'
 * group. Backfill rather than weaken the sort.
 */
/**
 * #1607: SCHEDULED visits from before the board's own window. Auntie Time reads
 * a window from 30 days back, so a July visit nobody closed out was overdue in
 * Bookings and absent from Auntie Time's Overdue. This reaches the rest, newest
 * first, on the existing `status` + `startTime` index.
 */
export function overdueBeforeWindowQuery(todayIso: string): CollectionSpec {
  const { from } = sessionsWindowBounds(todayIso);
  return {
    path: 'kin_care_sessions',
    order: ['startTime', 'desc'],
    max: 200,
    filters: [
      ['status', '==', 'SCHEDULED'],
      ['startTime', '<', from],
    ],
  };
}

export function sessionsWindowQuery(todayIso: string): CollectionSpec {
  const { from, to } = sessionsWindowBounds(todayIso);
  return sessionsArchiveQuery(from, to);
}

/**
 * Older history, behind the Archive affordance: the same bounded shape over an
 * operator-chosen `YYYY-MM-DD` range.
 *
 * Kept as a plain `CollectionSpec` because `sessionsWindowQuery` above is built
 * from it and both are still the shape a live `useCollection` listener takes.
 * The LIST screen no longer uses either; it pages through `sessionsPageQuery`
 * below, which is the Task 4.1 seam this function's previous comment promised.
 */
export function sessionsArchiveQuery(fromDay: string, toDay: string): CollectionSpec {
  return {
    path: 'kin_care_sessions',
    order: ['startTime', 'desc'],
    max: 300,
    filters: [
      ['startTime', '>=', fromDay],
      ['startTime', '<=', toDay],
    ],
  };
}

/**
 * Rows per "Load more" on Auntie Time.
 *
 * FOUR TIMES the other two lists' page size, and that is deliberate rather than
 * inconsistent. Auntie Time is a BOARD, not a feed: its rows are grouped into
 * Active / Overdue / Upcoming / Recent and every group wears a count chip, so a
 * page that stops part-way through the window makes four counts describe a
 * fragment. The sort is `desc` (see the index note below), so a small first
 * page would be the most FUTURE visits, and today's could sit on page two.
 *
 * 100 rows over a 45 day window is the whole window for any realistic book, so
 * the first page is normally complete and "Load more" is the overflow valve
 * rather than the usual path.
 */
export const SESSIONS_PAGE_SIZE = 100;

/**
 * THE AUNTIE TIME LIST'S PAGED QUERY, for both the day-of window and the
 * Archive. Same `YYYY-MM-DD` inclusive range as `sessionsArchiveQuery`, with the
 * 300-row cap replaced by a cursor and a page size.
 *
 * ORDER STAYS `desc`, and that is an index constraint rather than a preference:
 * a sandbox admin's spec picks up a `kinfolkId ==` predicate from
 * `lib/testScope`, and the deployed pair is `kin_care_sessions (kinfolkId ASC,
 * startTime DESC)`. Flipping to asc would need an index that is not deployed,
 * and would buy nothing, since `groupSessionsByPhase` / `groupSessionsByDay`
 * re-derive the displayed order from whatever page comes back.
 *
 * The range and the `orderBy` are the same field, so the unfaceted query needs
 * no composite index at all. Comparing a `YYYY-MM-DD` bound against a full ISO
 * instant works because every writer stamps ISO-8601, making the day a lexical
 * prefix; `sessionsWindowBounds` fetches wider than it displays precisely to
 * absorb the day-boundary slop that leaves.
 *
 * The `orderBy('startTime')` caveat from `SESSIONS_QUERY` still applies: a doc
 * missing `startTime` is dropped by the sort and never reaches the 'Undated'
 * group. Backfill rather than weaken the sort.
 */
export function sessionsPageQuery(fromDay: string, toDay: string): PagedCollectionSpec {
  return {
    path: 'kin_care_sessions',
    order: ['startTime', 'desc'],
    pageSize: SESSIONS_PAGE_SIZE,
    filters: [
      ['startTime', '>=', fromDay],
      ['startTime', '<=', toDay],
    ],
  };
}

/**
 * #2036: THE ARCHIVE'S PAGED QUERY. Same collection, order and page size as
 * `sessionsPageQuery`, over the bare-day bounds `archiveFetchBounds` widens the
 * operator's FROM and TO to: from [fromDay], up to but not including
 * [beforeDay].
 *
 * The bounds are wider than the picked days on purpose. A bare day compared
 * against a stored instant cuts at UTC midnight, which is the evening before
 * where the business is, and a `startTime` is stored both as an instant and as
 * a zone-less business wall clock, so no string bound places both. The screen
 * makes the exact cut on the business's clock (`lib/sessionArchive.ts`).
 */
export function sessionsArchivePageQuery(fromDay: string, beforeDay: string): PagedCollectionSpec {
  return {
    path: 'kin_care_sessions',
    order: ['startTime', 'desc'],
    pageSize: SESSIONS_PAGE_SIZE,
    filters: [
      ['startTime', '>=', fromDay],
      ['startTime', '<', beforeDay],
    ],
  };
}

/** The day-of window as a paged query: the same bounds `sessionsWindowQuery` uses. */
export function sessionsWindowPageQuery(todayIso: string): PagedCollectionSpec {
  const { from, to } = sessionsWindowBounds(todayIso);
  return sessionsPageQuery(from, to);
}
