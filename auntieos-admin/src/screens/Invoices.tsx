import { useKinfolkRoster } from '../lib/useKinfolkRoster';
import { invoiceNumberText } from '../lib/invoiceLedger';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  invoiceDispute,
  invoiceMatchesSearch,
  invoicesPageQuery,
  invoiceQuoteDecision,
  isQuoteDraft,
  invoiceStamp,
  invoiceWithinWindow,
  isArchivedInvoice,
  normalizeInvoice,
  type InvoiceEntry,
  type InvoiceState,
} from '../api/invoices';
import { kinfolkDisplayName } from '../api/directory';
import {
  formatUsd,
  humanizeDate,
  invoiceActionsOffered,
  invoiceDaysOverdue,
  invoiceStateInfo,
  invoicePartialPayment,
  type InvoiceAction,
  type InvoicePartialPayment,
  isInvoiceOverdue,
  PAST_DUE_STATE_INFO,
  partPaidLine,
  pastDueLine,
  invoiceDayOrNull,
  isUnreadableDueDate,
  localDateIso,
  unstampedStateInfo,
} from '../lib/invoiceFormat';
import { useDocById } from '../lib/firestore';
import { readInvoiceFromServer } from '../api/invoiceServerRead';
import { usePagedCollection } from '../lib/usePagedCollection';
import { asyncScalar } from '../lib/async';
import { useRovingTabs } from '../lib/useRovingTabs';
import { DenScreenHeading, DenPanel, StatCard, EmptyHint, InfoTip } from '../components/DenScreenKit';
import { LoadingRow } from '../components/LoadingRow';
import { Banner } from '../components/Banner';
import { APP_ONLY_NOTE } from '../lib/invoiceReminder';
import {
  ListToolbar,
  DATE_RANGE_PRESETS,
  DEFAULT_DATE_RANGE,
  rangeStartIso,
  type DateRangeKey,
} from '../components/ListToolbar';
import { AsyncRegion } from '../components/AsyncRegion';
import { GhostButton, PrimaryButton } from '../components/Buttons';
import { NoMatchesHint } from '../components/NoMatchesHint';
import { InvoiceDetail } from '../components/InvoiceDetail';
import { InvoiceCreate, type InvoiceCreateMode } from './InvoiceCreate';
import { navKicker } from '../lib/nav';
import './Invoices.css';

/**
 * The Den filter tabs. Every predicate below is a POSITIVE membership test
 * against the STORED `InvoiceState` stamp (or the derived overdue flag), never
 * a negation of another bucket, per the AO-12 ruling the server's classifier
 * inherited. "Open" and "Overdue" overlap on purpose (an overdue invoice is
 * still open): that mirrors the wasm's own Unpaid/Overdue tabs, which never
 * excluded each other either.
 *
 * `state` is null for a doc with no recognizable stamp (impossible per
 * ADR-0002; fail-soft). Such a row matches only "All", positively via its
 * always-true test — an unknown state is never claimed for any bucket.
 */
type FilterKey = 'all' | 'open' | 'overdue' | 'paid' | 'draft' | 'quote' | 'credit';

interface FilterDef {
  key: FilterKey;
  label: string;
  test: (state: InvoiceState | null, overdue: boolean) => boolean;
}

const FILTERS: readonly FilterDef[] = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'open', label: 'Open', test: (s) => s === 'open' },
  { key: 'overdue', label: 'Overdue', test: (_s, overdue) => overdue },
  { key: 'paid', label: 'Paid', test: (s) => s === 'paid' },
  { key: 'draft', label: 'Draft', test: (s) => s === 'draft' },
  { key: 'quote', label: 'Quote', test: (s) => s === 'quote' },
  { key: 'credit', label: 'Credit', test: (s) => s === 'credit' || s === 'redeemed' },
];

/**
 * The archive facet. Blank is the toolbar's own "all" value, so the three
 * states are: hide archived (the default), show them alongside, show only them.
 *
 * STILL APPLIED CLIENT-SIDE, NOW THAT THE FIELD IS REALLY BEING WRITTEN. Task
 * 5.1 shipped `archiveInvoice`, so `archivedAt` is no longer a field nothing
 * touches, and the obvious next move looks like pushing this into the query to
 * use the deployed `invoices (archivedAt ASC, date DESC)` index. IT IS STILL
 * WRONG, and it would fail SILENTLY, which is why this comment is longer than
 * the code it guards:
 *
 *  - `where('archivedAt', '==', null)` matches only documents that HAVE the
 *    field set to null. It does not match documents missing it.
 *  - Every invoice predating 5.1 is missing it, and archiving new invoices does
 *    not retroactively give it to the old ones.
 *  - So a "hide archived" predicate would return ZERO rows across essentially
 *    the whole collection, and Firestore would raise no error at all. An empty
 *    Invoices screen with a clean console is exactly the failure class this
 *    codebase exists to refuse.
 *
 * Converting this to a server predicate needs a backfill stamping
 * `archivedAt: null` onto every legacy invoice FIRST. That is a migration, and
 * deliberately not part of this task. `unarchiveInvoice` already writes
 * `archivedAt: null` rather than deleting the field, so restored invoices
 * already carry the shape such a backfill would converge on.
 *
 * The cost of staying client-side, stated rather than hidden: the exclusion only
 * sees rows this page has LOADED, so the hidden-invoice count in the stats note
 * is a count within the loaded page, not within the books. The note says so.
 */
type ArchivedMode = 'hide' | '' | 'only';

const ARCHIVED_OPTIONS = [
  { value: 'hide', label: 'Hidden' },
  { value: 'only', label: 'Only archived' },
] as const;

/** #1609: a draft or a quote is not money billed. */
export function isUnbilledState(state: InvoiceState | null): boolean {
  return state === 'draft' || state === 'quote';
}
function archivedAllows(mode: ArchivedMode, entry: InvoiceEntry): boolean {
  if (mode === 'hide') return !isArchivedInvoice(entry);
  if (mode === 'only') return isArchivedInvoice(entry);
  return true;
}

/**
 * The selected window as it reads inside a sentence, e.g. "the last 7 days".
 * Derived from the toolbar's own preset list so the chip and the prose can never
 * name two different windows.
 */
function rangeLabel(range: DateRangeKey): string {
  const preset = DATE_RANGE_PRESETS.find((p) => p.key === range);
  // #1609: not "the archive". That word belongs to the Archived facet, and
  // "all 0 invoices in the archive" under Only archived read as a claim about
  // archived invoices when it meant every date.
  if (preset === undefined || preset.days === null) return 'the full date range';
  return `the ${preset.label.toLowerCase()}`;
}

/**
 * THE ROW'S QUICK ACTION, mirroring Android's `RowAction`.
 *
 * Android offers exactly one state-appropriate action per row, drawn from the
 * shared `invoiceActionsFor`, so an operator working a list of overdue invoices
 * sends reminders without drilling into each one. The web list offered none: the
 * only path to any action was to open the detail modal, which is a click, a read
 * and a close per invoice.
 *
 * WHAT THIS DOES NOT DO IS FIRE THE CALLABLE FROM THE ROW. Every one of these
 * actions reaches a real household (a reminder email, a receipt, a draft
 * becoming a real bill), and this app's convention is that such a thing is
 * confirmed before it happens (see InvoiceDetail's confirm panel, whose copy
 * spells out what each action does to a person). Android has no such step, and
 * copying its behaviour rather than its information architecture would mean
 * either shipping an unconfirmed one-click send or writing a second confirm
 * flow whose wording could drift from the first.
 *
 * So the row's button OPENS THE DETAIL ARMED ON THAT ACTION: one click lands on
 * the confirm step that already exists, with the same copy, the same callable
 * and the same fail-loud reporting. The parity gap that mattered was that the
 * action was invisible from the list, and that is what closes.
 *
 * `markPaid` is deliberately not offered here, exactly as on Android: recording
 * a payment needs the amount / method / reference fields, so a row button for it
 * would be a button that only ever means "open the detail".
 */
const ROW_ACTION_LABELS: Readonly<Record<InvoiceAction, string>> = {
  reminder: 'Send reminder',
  reviewSend: 'Review and send',
  receipt: 'Receipt',
  markPaid: 'Record payment',
};

/** The one action a row offers, or null. Order is the offer precedence. */
function rowActionFor(state: InvoiceState | null, archived: boolean): InvoiceAction | null {
  if (state === null) return null;
  // #2168: an archived draft's row offers no Review and send; Restore is in its detail.
  const allowed = invoiceActionsOffered(state, archived);
  return allowed.find((a) => a === 'reviewSend' || a === 'reminder' || a === 'receipt') ?? null;
}

/** One row's display facts, read once per render pass. */
interface RowView {
  entry: InvoiceEntry;
  /** The STORED state stamp (ADR-0002). Null when the doc carries none: fail-soft, never re-derived. */
  state: InvoiceState | null;
  overdue: boolean;
  /** Whole days past due, or null when the invoice is not a dated overdue balance. */
  daysOverdue: number | null;
  /**
   * #1570: the invoice carries a due date that names no day ("Net 14",
   * "07/14/2026"), so it can never be counted overdue. Flagged on the row and
   * counted on the Overdue card, never dropped silently.
   */
  dueUnreadable: boolean;
  /** Non-null when money has come in that does not cover the invoice. */
  partial: InvoicePartialPayment | null;
}

/** #1609: the day an invoice date names, for sorting. */
function invoiceSortDay(raw: string): string | null {
  // #1570's reader: an imported "July 14, 2026" sorts by the day it names.
  return invoiceDayOrNull(raw);
}

/** #1609: the loaded rows by invoice day, newest first; ties by creation, undated last. */
function newestFirst(views: RowView[]): RowView[] {
  const day = (v: RowView) => invoiceSortDay(v.entry.date);
  const made = (v: RowView) => v.entry.createdAt?.toMillis?.() ?? 0;
  return [...views].sort((a, b) => {
    const da = day(a);
    const db = day(b);
    if (da !== db) {
      if (da === null) return 1;
      if (db === null) return -1;
      return da < db ? 1 : -1;
    }
    return made(b) - made(a);
  });
}

/** A Firestore stamp in ms: a Timestamp, its `{ seconds, nanoseconds }` shape, or an ISO string. Null when unreadable. */
function stampMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'object') {
    const v = value as { toMillis?: unknown; seconds?: unknown; nanoseconds?: unknown };
    if (typeof v.toMillis === 'function') return (v.toMillis as () => number)();
    if (typeof v.seconds === 'number') {
      return v.seconds * 1000 + (typeof v.nanoseconds === 'number' ? Math.floor(v.nanoseconds / 1e6) : 0);
    }
  }
  return null;
}
/**
 * #1871: which of the listener's copy and the copy read from the server after
 * an edit is the newer. The listener wins once its `updatedAt` reaches the saved
 * copy's, so a later write (a payment, a send) still shows; until then the saved
 * copy stands in, because the listener can trail the save by many seconds.
 */
export function fresherInvoice(
  live: InvoiceEntry | undefined,
  saved: InvoiceEntry | undefined,
): InvoiceEntry | undefined {
  if (saved === undefined) return live;
  if (live === undefined) return saved;
  const liveAt = stampMs((live as unknown as { updatedAt?: unknown }).updatedAt);
  const savedAt = stampMs((saved as unknown as { updatedAt?: unknown }).updatedAt);
  if (savedAt === null) return live;
  if (liveAt !== null && liveAt >= savedAt) return live;
  return saved;
}

/**
 * #1569: do the page's copy of an invoice and the sheet's live copy say the same
 * thing? Compared field by field with the keys sorted, so two reads of one
 * unchanged document agree whatever order their fields arrived in.
 */
export function sameDoc(a: unknown, b: unknown): boolean {
  return stableJson(a) === stableJson(b);
}
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
    const rec = v as Record<string, unknown>;
    // A Firestore Timestamp serializes through its own toJSON; anything else
    // with one (a Date) is read the same way.
    if (typeof (rec as { toJSON?: unknown }).toJSON === 'function') return v;
    return Object.fromEntries(Object.keys(rec).sort().map((k) => [k, rec[k]]));
  });
}

function rowViewsFor(rows: InvoiceEntry[], todayIso: string): RowView[] {
  // Normalize BEFORE anything reads a field. InvoiceEntry is a cast over raw
  // Firestore data, not a guarantee, and real docs ARE missing keys it declares.
  return rows.map(normalizeInvoice).map((entry) => {
    // The state is READ off the doc, not computed from it: the server stamped
    // the classifier's verdict in the same write as the money (ADR-0002), so
    // re-deriving it here would be a second opinion at best.
    const { state } = invoiceStamp(entry);
    return {
      entry,
      state,
      overdue: isInvoiceOverdue(state, entry.dueDate, todayIso),
      daysOverdue: invoiceDaysOverdue(state, entry.dueDate, todayIso),
      dueUnreadable: isUnreadableDueDate(entry.dueDate),
      // Like `overdue`, a display refinement of `open` rather than a state of
      // its own, so it changes the chip and never the actions.
      partial: invoicePartialPayment(state, entry),
    };
  });
}

/**
 * #1827: the counts the coverage sentences carried, as the Invoices panel's
 * value. Undefined while nothing has loaded, or when the page is the whole
 * window and nothing was left out.
 */
export function invoicesPanelDetail(loaded: number | null, hasMore: boolean, misdatedHidden: number): string | undefined {
  if (loaded === null) return undefined;
  const parts: string[] = [];
  if (hasMore) parts.push(`${String(loaded)} loaded so far`);
  if (misdatedHidden > 0) parts.push(`${String(misdatedHidden)} with no real date left out`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}
/**
 * Admin Invoices list ("The Den · Invoices"). Reads the flat `invoices`
 * collection a PAGE at a time through `usePagedCollection` (invoice `date` desc,
 * windowed by the toolbar's date preset), then reads every row's STORED state
 * stamp (`invoiceStamp`, ADR-0002 — this screen never classifies) for both the
 * summary stat strip and the filter tabs.
 *
 * WHAT PHASE 4 CHANGED. The date window, the household facet and the archive
 * facet are SERVER-side or list-wide; the status tabs and the search box narrow
 * what is already loaded. They compose in that order, and the screen says which
 * is which, because the difference decides what a count means:
 *
 *  - the toolbar note states the window, how many invoices are LOADED, and that
 *    search runs over those rather than over the books,
 *  - the stat strip carries a line saying whether Outstanding / Billed / Overdue
 *    cover the whole window or only what is loaded so far. "Billed total" in
 *    particular reads like a business fact, and across a partial page it is not
 *    one,
 *  - the empty state names the window, never the books.
 *
 * ARCHIVED INVOICES ARE EXCLUDED BY DEFAULT, by the presence of `archivedAt`,
 * with a facet to include or isolate them. Nothing writes that field until Task
 * 5.1; until then the exclusion is a no-op that costs nothing and needs no
 * second code path later.
 *
 * InvoiceDetail (row actions: reminder/mark-paid/receipt) and InvoiceCreate
 * (new invoice/new quote) are now BUILT. Unlike the FormSchemas editor (a
 * separate ROUTE the router must wire in later), both are in-screen modals,
 * so this screen owns their open/close state itself rather than exposing an
 * `onSelect` placeholder prop for a router to fill in. That is the one
 * substantive change from the read-only version of this screen: the prop is
 * gone, every row is now a real, always-interactive button, and the
 * `onSelect`-absent "static row" branch (the dead-control guard that made
 * sense while there was nothing to select INTO) is retired along with it.
 */
export interface InvoicesProps {
  /**
   * Opens this invoice's detail on mount. Set by the router from
   * `/invoices?invoiceId=<id>`, which is where the Notifications feed's "Open"
   * lands for an invoice notification. Resolved by a BY-ID read, so the date
   * window, the household facet and the archive facet cannot hide it; an id
   * with no readable document behind it says so in a banner.
   */
  initialInvoiceId?: string;
  /**
   * Opens the QUOTE composer on mount, pre-filled with this household. Set by
   * the router from `/invoices?composeQuoteForKinfolkId=<id>`, the destination
   * of the Notifications feed's "Create quote". The archive threaded the same
   * seed through its App shell under this exact name; here it rides the URL, so
   * a seeded composer survives a reload and is linkable.
   */
  composeQuoteForKinfolkId?: string;
  /** #2005: the date window the list opens in, from `?range=`, so a reload keeps it. */
  initialRange?: DateRangeKey;
  /** #2005: told when the Admin picks another window, so the route keeps it in `?range=`. */
  onRangeChange?: (range: DateRangeKey) => void;
}
/** The composer's open state: which mode, and the household it was seeded with. */
interface CreatingState {
  mode: InvoiceCreateMode;
  seedKinfolkId?: string;
}
export function Invoices({
  initialInvoiceId,
  composeQuoteForKinfolkId,
  initialRange = DEFAULT_DATE_RANGE,
  onRangeChange,
}: InvoicesProps = {}) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [range, setRange] = useState<DateRangeKey>(initialRange);
  const [kinfolkId, setKinfolkId] = useState('');
  const [archived, setArchived] = useState<ArchivedMode>('hide');
  const [selectedId, setSelectedId] = useState<string | null>(initialInvoiceId ?? null);
  // Which action the detail should open ALREADY ON its confirm step, set by a
  // row's quick-action button. Null when the row itself was clicked, which opens
  // the detail as it always did. Cleared alongside `selectedId` on close, so
  // reopening the same invoice from the row never re-arms a stale action.
  const [armedAction, setArmedAction] = useState<InvoiceAction | null>(null);
  // The invoice the composer just created, so the sheet can open it by id even
  // when the list's current window does not hold it. Cleared with the sheet.
  const [createdId, setCreatedId] = useState<string | null>(null);
  // #1511: the one thing the composer's answer can say that the open sheet
  // cannot show: a quote the composer sent reached the household in the app
  // only, with every delivery channel off for them. Null otherwise, which is
  // the plain open-the-new-invoice this screen always did. Cleared with the sheet.
  const [createdNotice, setCreatedNotice] = useState<string | null>(null);
  // Seeded only on mount: reopening the composer from the "New invoice" button
  // later must start blank, not silently re-seed the household from a stale URL.
  const [creating, setCreating] = useState<CreatingState | null>(
    composeQuoteForKinfolkId ? { mode: 'quote', seedKinfolkId: composeQuoteForKinfolkId } : null,
  );

  // Roving-tabindex keyboard nav for the filter tablist below (Left/Right,
  // Home/End, roving tabIndex); called unconditionally at the top level per
  // the Rules of Hooks, since the tabs themselves render inside AsyncRegion's
  // conditionally-invoked render prop.
  const { getTabProps } = useRovingTabs({
    count: FILTERS.length,
    activeIndex: FILTERS.findIndex((f) => f.key === filter),
  });

  // Computed once per render, not per keystroke/tick: today doesn't change
  // mid-session, and recomputing on every render would be a stable value
  // recreated every time regardless, this just names that stability.
  const todayIso = useMemo(() => localDateIso(new Date()), []);

  // The window's lower bound as a DAY, because `invoices.date` is a `YYYY-MM-DD`
  // day string rather than an instant (see `invoicesPageQuery`). Truncating the
  // instant to its day makes the boundary day itself fall inside the window,
  // which is what "last 7 days" means to the person reading it.
  const startDay = useMemo(() => rangeStartIso(range, new Date())?.slice(0, 10) ?? null, [range]);
  const spec = useMemo(() => invoicesPageQuery({ startDay, kinfolkId }), [startDay, kinfolkId]);
  const { state: pagedRows, hasMore, more, loadMore, reload } = usePagedCollection<InvoiceEntry>(spec);

  // The facet's options come from the household DIRECTORY rather than from the
  // loaded invoices: a facet built from the page can only offer households that
  // are already visible, which is the opposite of what the control is for.
  const households = useKinfolkRoster();
  const householdOptions = useMemo(
    () =>
      households.status === 'ready'
        ? households.data.map((kf) => ({ value: kf._id, label: kinfolkDisplayName(kf) }))
        : [],
    [households],
  );

  // THE DEEP LINK IS READ BY ID, not looked for among the rows this page holds.
  // `/invoices?invoiceId=<id>` is where the Notifications feed's "Open" lands,
  // and it used to resolve by find-in-loaded-page: one page of one date window,
  // seven days by default. The walk's invoice was 46 days old, so Open put the
  // operator on the list under a red "not in the last 7 days" banner: the
  // list, not the record, which is issue #389's invoice half. The by-id read
  // does not care what the toolbar is currently showing, so no filter of this
  // screen's can hide the record a link names.
  //
  // Only ever the id the link carried: `selectedId` also holds ids picked from
  // rows, and letting the fetched document answer for one of those would leak
  // the deep-linked invoice into a later selection.
  //
  // A JUST-CREATED INVOICE IS THE SAME PROBLEM ARRIVING BY A DIFFERENT DOOR
  // (#408). The composer mints an invoice dated today; the list defaults to a
  // 7-day window but can be on any of them, and on "Last 7 days" with a
  // back-dated invoice, or on any narrower facet, the row the operator just
  // made is not in the loaded page either. Same by-id read, same rule: only an
  // id this screen itself is responsible for, and cleared when the sheet does.
  const deepLinkId =
    initialInvoiceId !== undefined && selectedId === initialInvoiceId
      ? initialInvoiceId
      : createdId !== null && selectedId === createdId
        ? createdId
        : null;
  const deepLinked = useDocById<InvoiceEntry>('invoices', deepLinkId);
  // THE OPEN SHEET IS LIVE (#1113). The list rows are a one-shot page read, so a
  // sheet built from one would never show what the server writes after it
  // opens: the open payment links line the paid trigger records seconds later,
  // or the result of Try again. The selected invoice is therefore also read by
  // id as a listener, and it wins over the row once it has arrived.
  const liveSelected = useDocById<InvoiceEntry>('invoices', selectedId);

  // NORMALIZED, the same as the list rows. `rowViewsFor` normalizes what the
  // LIST reads, and this find used to hand the detail sheet the raw document,
  // so the two halves of one screen disagreed about the same invoice.
  //
  // It reached the server. Mark 10 of the 2026-08-17 walk opened
  // test-kinfolk-001-invoice-open, whose `client` and `invoiceNumber` are both
  // absent, took a payment, and sent `{"client":null,"invoiceNumber":null}` to
  // `recordPayment`, which answered 400: those fields are optional on the
  // contract and the server defaults them to '', but zod will not take a null
  // where a string may go. InvoiceEntry is a cast over Firestore data, not a
  // guarantee; normalizeInvoice is what turns the declaration back into truth.
  // The by-id document goes through it too: it is the same collection, so it
  // arrives with the same absent fields.
  const selectedRow =
    selectedId && pagedRows.status === 'ready' ? pagedRows.data.find((r) => r._id === selectedId) : undefined;
  const deepLinkedRow =
    deepLinkId !== null && deepLinked.status === 'ready' && deepLinked.data !== null
      ? deepLinked.data
      : undefined;
  const liveRow =
    selectedId !== null &&
    liveSelected.status === 'ready' &&
    liveSelected.data !== null &&
    liveSelected.data._id === selectedId
      ? liveSelected.data
      : undefined;
  // #1871: THE SAVED COPY. After an edit the sheet reads the invoice from the
  // server and holds that copy until the listener has caught up with it, so the
  // sheet and its row show the new figures as soon as the save is confirmed.
  const [savedCopy, setSavedCopy] = useState<InvoiceEntry | null>(null);
  const savedRow =
    savedCopy !== null && savedCopy._id === selectedId ? savedCopy : undefined;
  const currentRow = fresherInvoice(liveRow, savedRow);
  const refreshAfterEdit = useCallback(async (): Promise<boolean> => {
    if (selectedId === null) return false;
    const fetched = await readInvoiceFromServer(selectedId);
    if (fetched === null) return false;
    setSavedCopy(fetched);
    return true;
  }, [selectedId]);
  const selectedRaw = currentRow ?? selectedRow ?? deepLinkedRow;
  const selected = selectedRaw === undefined ? undefined : normalizeInvoice(selectedRaw);
  // #1569: THE LIST FOLLOWS WHAT THE SHEET CHANGES. The page is a one-shot read,
  // so an edit made in the open sheet ($43.00 to $78.50 on the walk) left the
  // row and the Billed total on the old figure until the operator left the page.
  // Two halves:
  //  - while the sheet is open, its live document stands in for its row, so the
  //    row and every total above it move with the edit, the send or the payment;
  //  - once anything changed, closing the sheet re-reads the page, which also
  //    brings in what the live copy cannot place: a new invoice, or one whose
  //    edit moved it into or out of this window.
  // An untouched sheet closes without a re-read, so the list keeps its loaded
  // pages and its place.
  const [listStale, setListStale] = useState(false);
  const liveDiffers =
    currentRow !== undefined && selectedRow !== undefined && !sameDoc(currentRow, selectedRow);
  useEffect(() => {
    if (liveDiffers) setListStale(true);
  }, [liveDiffers]);
  const rows = useMemo<typeof pagedRows>(
    () =>
      currentRow !== undefined && pagedRows.status === 'ready'
        ? { status: 'ready', data: pagedRows.data.map((r) => (r._id === currentRow._id ? currentRow : r)) }
        : pagedRows,
    [pagedRows, currentRow],
  );

  // What the link RESOLVED TO, as one of three states the banner below renders.
  // 'opening' covers the read still being in flight: an unresolved id is not a
  // missing invoice, and flashing "no longer available" for a moment before the
  // sheet opens would be a lie the operator has time to read.
  const deepLinkState: 'none' | 'opening' | 'missing' | 'error' =
    deepLinkId === null || selected !== undefined
      ? 'none'
      : deepLinked.status === 'loading'
        ? 'opening'
        : deepLinked.status === 'error'
          ? 'error'
          : 'missing';

  // Read every row's stamp exactly once (memoized), then project the stat strip
  // AND the list off the SAME views, rather than re-walking the page per stat.
  // asyncScalar's projector runs only in the `ready` branch, where `views` holds
  // the ready data; AsyncRegion likewise renders its children only when ready.
  // #1609: NEWEST FIRST, AS THE SUBTITLE PROMISES. The page arrives in
  // Firestore's `date desc`, which is a TEXT order: a stored "July 14, 2026"
  // outranks every ISO day, so the walk's list was not newest first. The loaded
  // rows are put in day order here, newest first, ties by when each was made,
  // and rows whose date names no day last.
  const views = useMemo(
    () => (rows.status === 'ready' ? newestFirst(rowViewsFor(rows.data, todayIso)) : []),
    [rows, todayIso],
  );

  // THE WINDOW, RE-ASKED AS ARITHMETIC. `where('date','>=',startDay)` is a
  // STRING comparison on a field that legacy documents fill with free text, and
  // in UTF-8 every letter outranks every digit, so a stored "Feb 12, 2026"
  // cleared the bound on its first character AND sorted above every real date.
  // "Last 30 days" was listing invoices six months old, at the top of the list.
  // `invoiceWithinWindow` re-tests each returned row as two instants, so a row
  // whose `date` is not a real calendar day on or after the bound cannot survive
  // whatever the server let through. Server writers are fixed too; this stays
  // because the documents already stored are not, until the backfill is run.
  const inWindow = useMemo(
    () => views.filter((v) => invoiceWithinWindow(v.entry, startDay)),
    [views, startDay],
  );
  const misdatedHidden = views.length - inWindow.length;

  // The archive facet is list-wide, not a tab: it decides which rows this screen
  // is ABOUT, so the stat strip is projected off the survivors. An archived
  // invoice counted into Outstanding would be money the operator has already
  // decided to stop chasing.
  const inScope = useMemo(
    () => inWindow.filter((v) => archivedAllows(archived, v.entry)),
    [inWindow, archived],
  );
  const archivedHidden = inWindow.length - inScope.length;

  const openRows = useMemo(() => inScope.filter((r) => r.state === 'open'), [inScope]);
  const overdueRows = useMemo(() => inScope.filter((r) => r.overdue), [inScope]);

  const outstandingTotal = asyncScalar(rows, () =>
    openRows.reduce((sum, r) => sum + r.entry.amountDue, 0),
  );
  // #1609: BILLED MEANS SENT. A draft has gone to nobody and a quote is an
  // estimate the household has not agreed to, so neither is money billed; the
  // walk's Billed total counted an unsent draft. Both still list below.
  // #2088: a withdrawn quote is cancelled, and a cancelled invoice is not money
  // billed either. It is not "unsent", so it is not in the count below.
  const billedRows = useMemo(
    () => inScope.filter((r) => !isUnbilledState(r.state) && r.state !== 'cancelled'),
    [inScope],
  );
  const unbilledCount = useMemo(() => inScope.filter((r) => isUnbilledState(r.state)).length, [inScope]);
  const billedTotal = asyncScalar(rows, () => billedRows.reduce((sum, r) => sum + r.entry.total, 0));
  const overdueCount = asyncScalar(rows, () => overdueRows.length);
  // #1570: open invoices whose due date names no day. Each could be overdue
  // and none can be counted, so the Overdue card says how many.
  const unreadableDueOpen = useMemo(() => openRows.filter((r) => r.dueUnreadable).length, [openRows]);

  /**
   * WHO IS WORST, and by how long. Android's Overdue card carries this and the
   * web card said only "past their due date", which is the one thing the number
   * above it already told you.
   *
   * Named from the loaded rows, so it is a fact about what is on screen rather
   * than a claim about the books; the stats note directly below already states
   * that scope for all three cards. An overdue row whose age cannot be computed
   * contributes its household and no number rather than a fabricated one.
   */
  const worstOverdue = useMemo(() => {
    let worst: RowView | null = null;
    for (const row of overdueRows) {
      if (worst === null || (row.daysOverdue ?? 0) > (worst.daysOverdue ?? 0)) worst = row;
    }
    if (worst === null) return null;
    const who = worst.entry.kinfolkName || worst.entry.client || 'a household';
    return worst.daysOverdue === null ? who : `${who}, ${String(worst.daysOverdue)} days past`;
  }, [overdueRows]);

  const windowLabel = rangeLabel(range);
  const loaded = rows.status === 'ready' ? inScope.length : null;
  const plural = loaded === 1 ? '' : 's';
  // "all 1 invoice" is not a sentence anyone writes.
  const everyOne = loaded === 1 ? 'the 1' : `all ${String(loaded)}`;

  // Built as single strings rather than as adjacent JSX expressions: each of
  // these is ONE sentence to the operator, and it should be one text node to a
  // screen reader too.
  const statsNote =
    loaded === null
      ? null
      : (hasMore
          ? `These totals cover the ${String(loaded)} invoice${plural} loaded so far, not all of ${windowLabel}.`
          : loaded === 0
            ? // #1609: "all 0 invoices" is not a sentence anyone writes either.
              `No invoices in ${windowLabel} are counted in these totals.`
            : `These totals cover ${everyOne} invoice${plural} in ${windowLabel}.`) +
        // #1609: under Only archived the rows left out are the ones NOT
        // archived, and the sentence used to call them archived.
        (archivedHidden > 0
          ? archived === 'only'
            ? ` ${String(archivedHidden)} invoice${archivedHidden === 1 ? '' : 's'} not archived excluded, counted within the invoices loaded here rather than across the books.`
            : ` ${String(archivedHidden)} archived invoice${archivedHidden === 1 ? '' : 's'} excluded, counted within the invoices loaded here rather than across the books.`
          : '') +
        (unbilledCount > 0
          ? ` Billed total leaves out ${String(unbilledCount)} unsent draft${unbilledCount === 1 ? '' : 's'} or quote${unbilledCount === 1 ? '' : 's'}.`
          : '');

  // THE HONESTY LINE. What the search box actually reaches, plus the two costs of
  // windowing on the `date` field, said out loud rather than left as rows that
  // quietly never appear.
  //
  // The second sentence is a COUNT, not a warning, and it should read zero on a
  // healthy collection: it names invoices the server handed back whose `date` is
  // not a real day, which the window then dropped. Every one of them is a
  // document written before creation validated the field. Naming them is how the
  // operator learns the backfill has not been run yet, instead of noticing a
  // short page and assuming the books are thin.
  const misdatedNote =
    misdatedHidden > 0
      ? ` ${String(misdatedHidden)} invoice${misdatedHidden === 1 ? ' whose stored date is not a real date was' : 's whose stored dates are not real dates were'} left out of this window.`
      : '';
  const scopeNote =
    (loaded === null
      ? `Search covers invoice number, household and Kinfolk, within ${windowLabel}.`
      : `Searching the ${String(loaded)} invoice${plural} loaded from ${windowLabel}, by number, household and Kinfolk.` +
        (hasMore ? ' Load more to reach further back.' : '')) +
    (range === 'all' ? '' : ' Invoices with no date appear only under All (archive).' + misdatedNote);

  return (
    <div className="screen">
      <DenScreenHeading
        kicker={navKicker('invoices')}
        title="Getting"
        accentTail="paid."
        subtitle="Every invoice in the window you choose, by invoice date, newest first."
        trailing={
          <div className="invoices__new-actions">
            {/* ONE ENTRY POINT, not two (#408). A quote is an invoice in QUOTE
                status, which is what the status filters above have always said,
                so the composer asks which kind this is rather than the screen
                asking the operator to decide before they have picked anybody.
                `createQuote` still does the writing when they say quote. */}
            <PrimaryButton label="New invoice" onClick={() => setCreating({ mode: 'invoice' })} />
          </div>
        }
      />

      <div className="invoices__summary">
        <StatCard
          label="Outstanding"
          value={outstandingTotal}
          // The count, like Android's, rather than the bare word "open": a
          // $4,000 outstanding total means something different across 2 invoices
          // than across 40. The trend only ever renders beside a proven number.
          trend={`across ${String(openRows.length)} open invoice${openRows.length === 1 ? '' : 's'}`}
          tone={outstandingTotal.kind === 'value' && outstandingTotal.value > 0 ? 'orange' : 'success'}
          feature={outstandingTotal.kind === 'value' && outstandingTotal.value > 0}
          formatValue={formatUsd}
        />
        <StatCard label="Billed total" value={billedTotal} trend="invoiced in this window" tone="teal" formatValue={formatUsd} />
        <StatCard
          label="Overdue"
          value={overdueCount}
          // Names the worst offender and how long, matching Android. "all clear"
          // rather than a blank when there are none, because an empty subline
          // under a zero reads as a card that failed to finish rendering.
          trend={
            unreadableDueOpen > 0
              ? `${worstOverdue === null ? '' : `${worstOverdue}. `}${String(unreadableDueOpen)} open invoice${
                  unreadableDueOpen === 1 ? ' has a due date' : 's have due dates'
                } that cannot be read`
              : (worstOverdue ?? 'all clear')
          }
          tone={
            (overdueCount.kind === 'value' && overdueCount.value > 0) || unreadableDueOpen > 0 ? 'error' : 'muted'
          }
          feature={overdueCount.kind === 'value' && overdueCount.value > 0}
        />
      </div>

      {/* What the three totals above actually cover. "Billed total" especially:
          summed across a partial page it reads like a book figure and is not
          one, so the line reads off `hasMore` rather than assuming a full page. */}

      {/* #1827: the sentences are a tip; the counts stay on screen as the
          panel's value, so a partial page and a dropped invoice still show. */}
      <DenPanel
        title="Invoices"
        subtitle="By invoice date, newest first, a page at a time."
        detail={invoicesPanelDetail(loaded, hasMore, misdatedHidden)}
      >
        <ListToolbar
          label="Filter invoices"
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search invoices"
          range={range}
          onRangeChange={(next) => {
            setRange(next);
            onRangeChange?.(next);
          }}
          facets={[
            {
              id: 'household',
              label: 'Household',
              value: kinfolkId,
              onChange: setKinfolkId,
              options: householdOptions,
            },
            {
              id: 'archived',
              label: 'Archived',
              value: archived,
              onChange: (value) => setArchived(value as ArchivedMode),
              options: ARCHIVED_OPTIONS,
              allLabel: 'Included',
            },
          ]}
          note={
            <>
              {/* #1827: what the search reaches and what the totals cover is
                  guidance, so it is an info tip rather than a paragraph under
                  the title. The figures themselves stay on the stat cards. */}
              <InfoTip text={statsNote === null ? scopeNote : `${scopeNote} ${statsNote}`} />
              {households.status === 'error' && (
                <span className="invoices__facet-error">
                  {' '}
                  Household list unavailable: {households.message}
                </span>
              )}
            </>
          }
        />

        {/* #1511: a quote the composer sent with no email or text behind it.
            Warning tone, as every app-only send on the detail sheet: the words
            say nothing was emailed or texted, and the colour agrees. */}
        {createdNotice && (
          <Banner tone="warning" title="Done, but not all of it" onDismiss={() => setCreatedNotice(null)}>
            {createdNotice}
          </Banner>
        )}

        {/* The three honest answers a deep link can get, never a silent nothing.
            'opening' is a status line rather than an alert: nothing has gone
            wrong yet, the read is simply still in flight. */}
        {deepLinkState === 'opening' && (
          <p className="invoices__deep-link-miss" role="status">
            Opening the invoice this link points at…
          </p>
        )}
        {/* Which invoice this is about, in the operator's terms. An invoice
            they just created and one a link pointed at fail the same way and
            need different sentences: "this link" is nonsense to somebody who
            has just pressed Create. */}
        {deepLinkState === 'missing' && (
          <p className="invoices__deep-link-miss" role="alert">
            {deepLinkId === createdId
              ? 'The invoice you just created cannot be opened. It was created, so look for it in the list; if it is not there either, it may belong to a household this account cannot see.'
              : 'The invoice this link points at is no longer available. It may have been deleted, or it may belong to a household this account cannot see.'}
          </p>
        )}
        {deepLinkState === 'error' && deepLinked.status === 'error' && (
          <p className="invoices__deep-link-miss" role="alert">
            {deepLinkId === createdId
              ? 'Couldn\u2019t open the invoice you just created. It was created; this is the read that failed. '
              : 'Couldn\u2019t open the invoice this link points at. '}
            {deepLinked.message}
            {deepLinked.retry && (
              <button type="button" className="async-retry" onClick={deepLinked.retry}>
                Retry
              </button>
            )}
          </p>
        )}

        <AsyncRegion
          state={rows}
          what="invoices"
          isEmpty={(data) => data.length === 0}
          loading={<LoadingRow label="Loading invoices…" className="invoices__hint" />}
          empty={<EmptyHint>{`No invoices in ${windowLabel}.`}</EmptyHint>}
        >
          {(data) => {
            // Non-null: FILTERS lists all seven FilterKey members above, and `filter`
            // only ever holds a key set via setFilter(f.key) from that same array, so
            // this always finds one, TS just can't see that invariant through .find().
            const activeFilter = FILTERS.find((f) => f.key === filter)!;
            const visible = inScope
              .filter((v) => activeFilter.test(v.state, v.overdue))
              .filter((v) => invoiceMatchesSearch(v.entry, search));

            return (
              <>
                <div className="invoices__tabs" role="tablist" aria-label="Filter invoices">
                  {FILTERS.map((f, index) => (
                    <button
                      key={f.key}
                      type="button"
                      role="tab"
                      aria-selected={filter === f.key}
                      className={filter === f.key ? 'invoices__tab invoices__tab--active' : 'invoices__tab'}
                      onClick={() => setFilter(f.key)}
                      {...getTabProps(index)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {visible.length === 0 ? (
                  <NoMatchesHint
                    noun="invoices"
                    query={search}
                    filterLabel={filter === 'all' ? undefined : FILTERS.find((f) => f.key === filter)?.label}
                    windowLabel={windowLabel}
                    onSearchAllDates={range === 'all' ? null : () => setRange('all')}
                    onClearSearch={search.trim() === '' ? null : () => setSearch('')}
                  />
                ) : (
                  <ul className="invoices__list">
                    {visible.map((v) => (
                      <InvoiceRow
                        key={v.entry._id}
                        view={v}
                        todayIso={todayIso}
                        onSelect={(id) => {
                          setArmedAction(null);
                          setSelectedId(id);
                        }}
                        onAction={(id, action) => {
                          setArmedAction(action);
                          setSelectedId(id);
                        }}
                      />
                    ))}
                  </ul>
                )}

                {/* A FAILED PAGE IS NOT A FAILED LIST. The rows above are still
                    true, the cursor has not moved, and the failure is reported
                    beside them rather than replacing them. That is why this is
                    an inline alert and not the AsyncRegion banner above. */}
                {hasMore && (
                  <div className="invoices__more">
                    <GhostButton
                      label={more.status === 'loading' ? 'Loading more…' : 'Load more'}
                      onClick={loadMore}
                      disabled={more.status === 'loading'}
                    />
                    {more.status === 'error' && (
                      <p className="invoices__more-error" role="alert">
                        Couldn&rsquo;t load more invoices. {more.message} The{' '}
                        {String(data.length)} already listed are unaffected.
                        {more.retry && (
                          <button type="button" className="async-retry" onClick={more.retry}>
                            Retry
                          </button>
                        )}
                      </p>
                    )}
                  </div>
                )}
              </>
            );
          }}
        </AsyncRegion>
      </DenPanel>

      {selected && (
        <InvoiceDetail
          invoice={selected}
          {...(armedAction ? { initialAction: armedAction } : {})}
          onEdited={refreshAfterEdit}
          onClose={() => {
            setSavedCopy(null);
            setSelectedId(null);
            setArmedAction(null);
            setCreatedId(null);
            setCreatedNotice(null);
            // #1569: re-read only when the sheet changed something.
            if (listStale || liveDiffers) reload();
            setListStale(false);
          }}
        />
      )}

      {creating && (
        <InvoiceCreate
          mode={creating.mode}
          {...(creating.seedKinfolkId ? { seedKinfolkId: creating.seedKinfolkId } : {})}
          // THE NEW INVOICE OPENS (#408). Creating one used to close the dialog
          // and drop the operator back on a list that, on the default 7-day
          // window, frequently does not even contain it: no confirmation, no
          // number, no sight of what was billed. The detail sheet resolves by
          // id through the same by-id read the deep links use, so it opens
          // whatever the list is showing, and it is where the invoice is
          // reviewed and sent from.
          onCreated={(invoiceId, sent) => {
            setCreatedId(invoiceId);
            setSelectedId(invoiceId);
            // #1569: the new invoice joins the list (and its totals) now, not
            // after a date chip is switched.
            reload();
            // #1511: only a QUOTE is sent by its create. The composer's invoice
            // is a draft and sends nothing (#1513): `invoice.new` goes out from
            // reviewAndSendDraftInvoice, so `appOnly` is never set for a draft.
            setCreatedNotice(
              // #2087: saved as a draft, but the send failed: the server's sentence.
              sent.notSent ??
                (sent.quote && sent.appOnly ? `Quote created and sent in the app only. ${APP_ONLY_NOTE}` : null),
            );
          }}
          onClose={() => setCreating(null)}
        />
      )}
    </div>
  );
}

interface InvoiceRowProps {
  view: RowView;
  todayIso: string;
  onSelect: (invoiceId: string) => void;
  /** The row's one quick action: opens the detail already on that confirm step. */
  onAction: (invoiceId: string, action: InvoiceAction) => void;
}

function InvoiceRow({ view, todayIso, onSelect, onAction }: InvoiceRowProps) {
  const { entry, state, overdue, partial, dueUnreadable } = view;
  // Overdue is a display-level refinement of "open" (see FILTERS' comment),
  // it never becomes its own InvoiceState, it just outranks the plain "Open"
  // chip visually, the same relationship the wasm's InvoiceRow renders.
  // Part-paid is the same kind of refinement, ranked below overdue: an overdue
  // invoice that is also part-paid is still, first, overdue.
  // A null state is a doc with no recognizable stamp: the neutral chip renders
  // the raw status text and claims nothing. The deliberate fail-soft, never a
  // re-classification from the money fields.
  // #1976 (ruling 2026-12-01): PAST DUE, the word the MyTribe portal shows the
  // household for the same invoice.
  const info = overdue
    ? PAST_DUE_STATE_INFO
    : partial
      ? { label: 'Part paid', chipLabel: 'PART PAID', cssClass: 'partpaid' }
      : state === null
        ? unstampedStateInfo(entry.status)
        : invoiceStateInfo(state);
  const household = entry.kinfolkName || entry.client || 'Unknown';
  const secondary = entry.client && entry.client !== entry.kinfolkName ? entry.client : null;
  // #1976 (ruling 2026-12-01): a past-due row says "Due Nov 1, 2026, now past
  // due", the line the household reads in the portal. It used to say "12 days
  // overdue". Android's meta line reads the same. An overdue invoice whose day
  // cannot be read keeps the plain due date rather than inventing one.
  const pastDue = pastDueLine(state, entry.dueDate, todayIso);
  // #1570: a due date that names no day is said, quoted, where the due date
  // would be, so the operator can see what is stored and fix it.
  const flagDue = dueUnreadable && (state === 'open' || !entry.date);
  const dateLine = flagDue
    ? `due date cannot be read: "${entry.dueDate.trim()}"`
    : pastDue !== null
      ? pastDue
      : state === 'open' && entry.dueDate
        ? `due ${humanizeDate(entry.dueDate, todayIso)}`
        : entry.date
          ? `${state === 'paid' ? 'paid' : 'dated'} ${humanizeDate(entry.date, todayIso)}`
          : entry.dueDate
            ? `due ${humanizeDate(entry.dueDate, todayIso)}`
            : 'no date';

  const archived = isArchivedInvoice(entry);
  // A quote the household turned down. It keeps `status: 'quote'` server-side
  // (issue #385: `cancelled` means the operator withdrew it, which is a
  // different fact), so without this marker a dead quote sits in the Quote
  // filter looking exactly like one still waiting for an answer.
  const declinedQuote = state === 'quote' && invoiceQuoteDecision(entry) === 'denied';
  // #2087: a quote saved unsent is a draft whose send makes it a Quote. The row
  // says it is a quote, and its send is named for what it does.
  const quoteDraft = isQuoteDraft(entry);
  const action = rowActionFor(state, archived);
  const number = invoiceNumberText(entry.invoiceNumber);
  // OPEN disputes only. See the chip below for why a won one is not marked.
  const disputed = invoiceDispute(entry)?.open === true;

  const body = (
    <>
      {number === '' ? (
        <span className="invoices__row-number invoices__row-number--missing">No number</span>
      ) : (
        <span className="invoices__row-number" title={`#${number}`}>
          #{number}
        </span>
      )}

      <span className="invoices__row-who">
        <span className="invoices__row-name">{household}</span>
        {secondary ? <span className="invoices__row-secondary">{secondary}</span> : null}
      </span>

      <span
        className={
          overdue || flagDue ? 'invoices__row-meta invoices__row-meta--overdue' : 'invoices__row-meta'
        }
      >
        {dateLine}
        {entry.sessionIds.length > 0 ? (
          <span className="invoices__row-visits">
            linked to {entry.sessionIds.length} visit{entry.sessionIds.length === 1 ? '' : 's'}
          </span>
        ) : null}
        {/* WHAT IS ACTUALLY STILL OWED. The screen already computed this to
            decide the PART PAID chip and then threw the figures away, so the row
            said "$40.00" for an invoice with $20 left on it. On a money surface
            the chip naming a condition without naming the amount is the half of
            the fact that does not help anyone collect. */}
        {partial ? (
          <span className="invoices__row-partial">
            {/* #1976: "$X of $Y paid" in the portal's words, then what is left. */}
            {partPaidLine(partial.paidCents, entry.total)}, {formatUsd(partial.remainingCents / 100)} still owed
          </span>
        ) : null}
      </span>

      <span className="invoices__row-amount">{formatUsd(entry.total)}</span>

      <span className="invoices__row-chips">
        <span className={`invoices__chip invoices__chip--${info.cssClass}`}>{info.chipLabel}</span>
        {/* Only ever rendered under the Included / Only archived facet, since the
            default hides these rows entirely. Without it an archived invoice sits
            among active ones looking identical while being excluded from the
            Outstanding and Billed totals directly above, which makes those totals
            impossible to check by eye. */}
        {archived ? <span className="invoices__chip invoices__chip--archived">ARCHIVED</span> : null}
        {/* A DISPUTED ROW LOOKS EXACTLY LIKE A SETTLED ONE WITHOUT THIS. A
            chargeback deliberately leaves `status: paid` and `amountDue: 0`
            alone, so the row keeps its PAID chip and stays inside the Billed
            total above while the money is being pulled back out of the Stripe
            balance. This is the marker that stops the list from asserting
            something the ledger no longer supports.

            It sits BESIDE the state chip rather than replacing it, like
            ARCHIVED: a dispute is not one of the eight stamped invoice states
            and re-labelling the row would be classifying, which no client does.

            OPEN DISPUTES ONLY. Nothing ever clears `disputeStatus` — the
            contest happened and stays on record — so marking every invoice
            that carries one would put a permanent badge on every invoice ever
            disputed and won. A marker that never goes away is one the eye
            stops seeing, which would cost exactly the invoice this exists for.
            The won history is on the detail panel, where it is read on
            purpose rather than scanned past. */}
        {disputed ? <span className="invoices__chip invoices__chip--disputed">DISPUTED</span> : null}
        {/* BESIDE the QUOTE chip, not instead of it, for the same reason
            ARCHIVED and DISPUTED sit beside theirs: the doc really is still a
            quote, and re-labelling the row would be classifying. */}
        {declinedQuote ? <span className="invoices__chip invoices__chip--declined">DECLINED</span> : null}
        {/* #2087: BESIDE the DRAFT chip, for the same reason: it really is a
            draft, which the household cannot see, and it goes out as a quote. */}
        {quoteDraft ? <span className="invoices__chip invoices__chip--quote">QUOTE</span> : null}
      </span>
    </>
  );

  return (
    <li className="invoices__row">
      <button type="button" className="invoices__row-main lift" onClick={() => onSelect(entry._id)}>
        {body}
      </button>
      {/* OUTSIDE the row button, not inside it: a button inside a button is
          invalid HTML and the inner click would be swallowed by the outer one. */}
      {action ? (
        <div className="invoices__row-action">
          <GhostButton
            label={quoteDraft && action === 'reviewSend' ? 'Send quote' : ROW_ACTION_LABELS[action]}
            onClick={() => onAction(entry._id, action)}
          />
        </div>
      ) : null}
    </li>
  );
}
