import {
  FieldValue,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isSessionCancelled, isSessionClaimed } from './sessionInvoicing';
import { businessCalendarDate } from './bookingTimeBlocks';
import { FALLBACK_BUSINESS_TIME_ZONE } from './businessHours';
import { isQuoteDraft, quoteDecisionOf } from './quoteDecision';

/**
 * #1901 / #1970 / #2091: ONE place that sets and clears a visit's billed link.
 *
 * A visit is "billed" by an invoice in two places that have to agree: the
 * invoice's `sessionIds` names it, and the visit's own `invoiceId` names the
 * invoice back. `listUninvoicedSessions` reads only the visit's side, the
 * ledger reads both and warns when they differ. Three callables change which
 * visits an invoice bills:
 *
 *   - `createInvoice` (New invoice) claims the visits its lines were drawn from.
 *     Until #1901 it stored `sessionIds` and never touched the visits, so the
 *     visit stayed un-invoiced and was offered for the next invoice too.
 *   - `updateInvoice` (Edit) replaces the lines wholesale. Until #1970 removing
 *     a visit's line left the visit linked on both sides.
 *   - `linkInvoiceSessions` (Link visits) sets the set directly.
 *
 * Each now goes through this module, inside its own transaction, so both sides
 * move together or not at all. The split into a READ step and a STAGE step is
 * Firestore's rule, not a style: every read in a transaction comes before any
 * write, and `createInvoice` has its own reads and writes (the number counter)
 * to slot around these.
 */

/** The distinct, non-blank visit ids the lines are bound to, in line order. */
export function boundSessionIds(lines: unknown): string[] {
  if (!Array.isArray(lines)) return [];
  const out: string[] = [];
  for (const line of lines) {
    const sid = (line as { sessionId?: unknown } | null)?.sessionId;
    if (typeof sid !== 'string') continue;
    const id = sid.trim();
    if (id !== '' && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The stored `sessionIds`, tolerant of legacy docs where the field is absent or junk. */
export function storedSessionIds(data: Record<string, unknown>): string[] {
  const raw = data['sessionIds'];
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : [];
}

/**
 * The linked visits this invoice carries no line for. Every one of them is off
 * the un-invoiced list without its price being on this invoice, which is the
 * thing #2091 says nobody was told. An un-itemized invoice (a typed total, no
 * lines) reports every linked visit here: its total was typed, not drawn from
 * the visits.
 */
export function linkedWithoutLine(sessionIds: readonly string[], lines: unknown): string[] {
  const bound = new Set(boundSessionIds(lines));
  return sessionIds.filter((id) => !bound.has(id));
}

/**
 * How a visit is named in a refusal the clients show verbatim: its day, never its id.
 *
 * The day is the BUSINESS day (America/Chicago). A stored `startTime` that is an
 * instant (`...Z` or an offset) is read in that zone, so an evening visit is not
 * named by the next UTC day; a zone-less wall-clock value keeps its own date.
 */
export function visitWords(data: Record<string, unknown> | undefined): string {
  const start = typeof data?.['startTime'] === 'string' ? (data['startTime'] as string).trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}/.test(start)) return 'a visit with no date';
  const ms = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(start) ? Date.parse(start) : NaN;
  const day = Number.isFinite(ms) ? businessCalendarDate(ms, FALLBACK_BUSINESS_TIME_ZONE) : start.slice(0, 10);
  return `the visit on ${day}`;
}

export interface SessionLinkRequest {
  /** The invoice that is taking or giving up the visits. */
  invoiceId: string;
  /** Visits to mark as billed by this invoice. */
  claim: readonly string[];
  /** Visits this invoice no longer bills. */
  release: readonly string[];
  /**
   * Called once per touched visit that exists, BEFORE any refusal is decided,
   * so a caller with a scope rule (the test sandbox) can throw its own error
   * first. Optional.
   */
  checkScope?: (sessionId: string, data: Record<string, unknown>) => void;
}

/** What the read step decided. Pass it, unchanged, to `stageSessionLinks`. */
export interface SessionLinkPlan {
  invoiceId: string;
  /** Visits whose back-link is set to this invoice. */
  claim: string[];
  /**
   * Visits whose back-link is cleared. A visit whose back-link names ANOTHER
   * invoice is left alone (#1259): that invoice still bills it, and clearing it
   * would offer the visit to the composer again.
   */
  release: string[];
}

/**
 * The READ half. Reads every touched visit inside `tx` and refuses, before
 * anything is written, a claim on a visit that:
 *
 *   - does not exist (`session_not_found`): an invoice must not bill work with
 *     no record behind it;
 *   - was cancelled (`session_cancelled`, #1609): work that did not happen;
 *   - is already billed by another invoice (`session_on_other_invoice`,
 *     #1254): taking it would bill the same work twice. Two New invoice saves
 *     for one visit reaching the server together are refereed here: Firestore
 *     re-runs the second transaction against what the first committed, and the
 *     re-run sees the claim.
 *
 * A back-link that already names THIS invoice is a half-link being completed,
 * not a conflict.
 */
export async function readSessionLinks(
  tx: Transaction,
  firestore: Firestore,
  req: SessionLinkRequest,
): Promise<SessionLinkPlan> {
  const claim = Array.from(new Set(req.claim));
  const claimSet = new Set(claim);
  const release = Array.from(new Set(req.release)).filter((id) => !claimSet.has(id));
  const touched = [...claim, ...release];
  const snaps = await Promise.all(
    touched.map((id) => tx.get(firestore.collection('kin_care_sessions').doc(id))),
  );

  const missing: string[] = [];
  const cancelled: Array<{ sessionId: string; data: Record<string, unknown> }> = [];
  const elsewhere: Array<{ sessionId: string; invoiceId: string; data: Record<string, unknown> | undefined }> = [];
  const releasable: string[] = [];

  snaps.forEach((snap, i) => {
    const sid = touched[i];
    const isClaim = claimSet.has(sid);
    if (!snap.exists) {
      // A release of a visit that is gone has nothing to clear; only a claim
      // on one is a caller bug.
      if (isClaim) missing.push(sid);
      return;
    }
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    req.checkScope?.(sid, data);
    const owner = isSessionClaimed(data['invoiceId']) ? String(data['invoiceId']).trim() : '';
    if (isClaim) {
      if (isSessionCancelled(data['status'])) cancelled.push({ sessionId: sid, data });
      if (owner !== '' && owner !== req.invoiceId) elsewhere.push({ sessionId: sid, invoiceId: owner, data });
      return;
    }
    if (owner === '' || owner === req.invoiceId) releasable.push(sid);
  });

  if (missing.length > 0) {
    throw new HttpsError(
      'failed-precondition',
      missing.length === 1
        ? 'One of the visits picked has no record, so it cannot be billed. Reload and pick again.'
        : `${missing.length} of the visits picked have no record, so they cannot be billed. Reload and pick again.`,
      { code: 'session_not_found', missing },
    );
  }
  if (cancelled.length > 0) {
    throw new HttpsError(
      'failed-precondition',
      `A cancelled visit cannot be billed: ${cancelled.map((c) => visitWords(c.data)).join(', ')}. Untick it, or restore the visit first.`,
      { code: 'session_cancelled', sessionIds: cancelled.map((c) => c.sessionId) },
    );
  }
  if (elsewhere.length > 0) {
    // Still before any write. The other invoice is read only to name it by its
    // number in the message the clients show verbatim; a missing or
    // number-less invoice is "another invoice" and its number is '', never
    // its id, which does not go on screen.
    const holders = await otherInvoices(txGet(tx), firestore, elsewhere.map((e) => e.invoiceId));
    const conflicts = elsewhere.map((e) => ({
      sessionId: e.sessionId,
      invoiceId: e.invoiceId,
      invoiceNumber: holders.get(e.invoiceId)?.number ?? '',
    }));
    const named = elsewhere
      .map((e) => `${visitWords(e.data)} is on ${invoiceWordsFor(holders.get(e.invoiceId))}`)
      .join('; ');
    // #2156: a quote holds its visits from the moment it is made, so the
    // holder can be a quote. "Billed" is not true of one, and removing the
    // line in its Edit is how a quote lets a visit go.
    const anyQuote = elsewhere.some((e) => holders.get(e.invoiceId)?.quote === true);
    throw new HttpsError(
      'failed-precondition',
      anyQuote
        ? `Already on another quote or invoice: ${named}. Remove it there first.`
        : `Already billed on another invoice: ${named}. Unlink it there first.`,
      { code: 'session_on_other_invoice', conflicts },
    );
  }

  return { invoiceId: req.invoiceId, claim, release: releasable };
}

/**
 * The WRITE half: stages the back-link on every claimed visit and clears it on
 * every released one, in the caller's transaction. The stamps are the ones
 * `linkInvoiceSessions` has always written (Android decodes `_attributionAt`
 * as a String, so it stays ISO text, never a Timestamp), and a release writes
 * `''`, not a delete, because the un-invoiced list treats absent and empty as
 * one state.
 */
export function stageSessionLinks(
  tx: Transaction,
  firestore: Firestore,
  plan: SessionLinkPlan,
  nowIso: string,
): void {
  for (const sid of plan.claim) {
    tx.set(
      firestore.collection('kin_care_sessions').doc(sid),
      { invoiceId: plan.invoiceId, _attribution: 'manual', _attributionAt: nowIso, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
  }
  for (const sid of plan.release) {
    tx.set(
      firestore.collection('kin_care_sessions').doc(sid),
      { invoiceId: '', _attribution: 'manual_unlink', _attributionAt: nowIso, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
  }
}

// ── #2168: archiving a draft lets go of its visits; restoring takes them back ──
/**
 * The visits an invoice would bill: its stored `sessionIds`, the visits its
 * lines are bound to, and (for an archived draft) the ones archiving let go,
 * in that order, each once.
 */
export function visitsNamedBy(data: Record<string, unknown>): string[] {
  const released = Array.isArray(data['releasedSessionIds'])
    ? (data['releasedSessionIds'] as unknown[]).filter((s): s is string => typeof s === 'string' && s.trim() !== '')
    : [];
  return Array.from(new Set([...storedSessionIds(data), ...boundSessionIds(data['lineItems']), ...released]));
}

/**
 * The READ half of archiving a draft. Archiving is how an unwanted draft is
 * abandoned (there is no delete), so the visits it holds go back on the
 * un-invoiced list. Only a visit whose back-link names THIS draft is let go: a
 * visit another invoice bills is that invoice's, and a blank one has nothing
 * to clear. Pass the plan to `stageSessionLinks`.
 */
export async function readSessionsHeldBy(
  tx: Transaction,
  firestore: Firestore,
  invoiceId: string,
  candidates: readonly string[],
): Promise<SessionLinkPlan> {
  const ids = Array.from(new Set(candidates));
  const snaps = await Promise.all(ids.map((id) => tx.get(firestore.collection('kin_care_sessions').doc(id))));

  const release: string[] = [];

  snaps.forEach((snap, i) => {
    if (!snap.exists) return;
    const owner = (snap.data() as Record<string, unknown> | undefined)?.['invoiceId'];
    if (isSessionClaimed(owner) && String(owner).trim() === invoiceId) release.push(ids[i]);
  });

  return { invoiceId, claim: [], release };
}

/** A visit a restored draft could not take back, and why. */
export interface ReclaimLoss {
  sessionId: string;
  /** `on_other_invoice`: billed since by another invoice. `cancelled`: the visit was cancelled. `not_found`: no record. */
  reason: 'on_other_invoice' | 'cancelled' | 'not_found';
  /** The other invoice's number ('' when it has none, never its id), or '' for the other reasons. */
  invoiceNumber: string;
}

export interface SessionReclaim {
  plan: SessionLinkPlan;
  lost: ReclaimLoss[];
  /** What the clients show after the restore, in plain words. '' when every visit came back. */
  notice: string;
}

/**
 * The READ half of restoring an archived draft. It takes back every visit it
 * names that is still free (or still names it), and NEVER takes one another
 * invoice has billed since: that would bill the same work twice. Each visit is
 * read inside `tx`, so a New invoice save racing the restore for one visit is
 * refereed by Firestore: whichever commits second re-runs and sees the other's
 * claim. Nothing is refused: the restore goes ahead, and `notice` names each
 * visit it could not take back, by its day, never its id.
 */
export async function readSessionReclaim(
  tx: Transaction,
  firestore: Firestore,
  invoiceId: string,
  candidates: readonly string[],
  lines: unknown,
  /** #2195: what is being restored, for the notice's words. A quote's line is removed in Edit, not before a send. */
  kind: 'draft' | 'quote' = 'draft',
): Promise<SessionReclaim> {
  const ids = Array.from(new Set(candidates));
  const snaps = await Promise.all(ids.map((id) => tx.get(firestore.collection('kin_care_sessions').doc(id))));
  const claim: string[] = [];
  const lost: Array<ReclaimLoss & { data: Record<string, unknown> | undefined }> = [];

  snaps.forEach((snap, i) => {
    const sid = ids[i];
    if (!snap.exists) {
      lost.push({ sessionId: sid, reason: 'not_found', invoiceNumber: '', data: undefined });
      return;
    }
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    const owner = isSessionClaimed(data['invoiceId']) ? String(data['invoiceId']).trim() : '';
    if (owner !== '' && owner !== invoiceId) {
      lost.push({ sessionId: sid, reason: 'on_other_invoice', invoiceNumber: owner, data });
      return;
    }
    // A visit that still names this draft is already its own; only a free one
    // is checked for having been cancelled since.
    if (owner === '' && isSessionCancelled(data['status'])) {
      lost.push({ sessionId: sid, reason: 'cancelled', invoiceNumber: '', data });
      return;
    }
    claim.push(sid);
  });

  // No number: '' rather than the id, which never goes on screen.
  const holders = await nameHolders(txGet(tx), firestore, lost);

  let notice = '';
  if (lost.length > 0) {
    const parts = lost.map((l) =>
      l.reason === 'on_other_invoice'
        ? `${visitWords(l.data)} is now on ${invoiceWordsFor(holders.get(l.sessionId))}`
        : l.reason === 'cancelled'
          ? `${visitWords(l.data)} was cancelled`
          : 'one visit no longer has a record',
    );
    const bound = new Set(boundSessionIds(lines));
    const onLines = lost.filter((l) => bound.has(l.sessionId)).length;
    const one = lost.length === 1;
    const after = kind === 'quote' ? '' : ' before sending the draft';
    notice =
      `${one ? '1 visit' : `${lost.length} visits`} could not be taken back: ${parts.join('; ')}.` +
      (onLines === 0
        ? ''
        : onLines === 1
          ? one
            ? ` Its line is still on this ${kind}, so remove it in Edit${after}.`
            : ` The line for one of them is still on this ${kind}, so remove it in Edit${after}.`
          : ` Their lines are still on this ${kind}, so remove them in Edit${after}.`);
  }

  return {
    plan: { invoiceId, claim, release: [] },
    lost: lost.map(({ sessionId, reason, invoiceNumber }) => ({ sessionId, reason, invoiceNumber })),
    notice,
  };
}

/** Reads one document, in a transaction or outside one. */
type DocGet = (ref: DocumentReference) => Promise<DocumentSnapshot>;

/** Reads through `tx`, so Firestore re-runs the caller when the document changes first. */
function txGet(tx: Transaction): DocGet {
  return (ref) => tx.get(ref);
}

/** What a refusal says about the invoice that holds a visit now. */
interface OtherInvoice {
  /** Its number, or '' when it has none or no record; never its id, which does not go on screen. */
  number: string;
  /** #2156: true when it is a quote, which holds a visit without billing it yet. */
  quote: boolean;
}

/** The invoices that hold some visit now, keyed by invoice id. */
async function otherInvoices(
  get: DocGet,
  firestore: Firestore,
  invoiceIds: readonly string[],
): Promise<Map<string, OtherInvoice>> {
  const ids = Array.from(new Set(invoiceIds));
  const snaps = await Promise.all(ids.map((id) => get(firestore.collection('invoices').doc(id))));
  const holders = new Map<string, OtherInvoice>();
  snaps.forEach((snap, i) => {
    const data = snap.exists ? ((snap.data() ?? {}) as Record<string, unknown>) : {};
    const n = data['invoiceNumber'];
    const rawStatus = data['status'] ?? data['invoiceStatus'];
    holders.set(ids[i], {
      number: typeof n === 'string' && n.trim() !== '' ? n.trim() : '',
      // A quote saved unsent (#2087) is a draft carrying the quote mark, and
      // is still a quote to the office reading the refusal.
      quote: (typeof rawStatus === 'string' && rawStatus.trim().toLowerCase() === 'quote') || isQuoteDraft(data),
    });
  });
  return holders;
}

/** "invoice 1042" or "quote 1042"; "another invoice" or "another quote" when it has no number. */
function invoiceWordsFor(holder: OtherInvoice | undefined): string {
  const kind = holder?.quote === true ? 'quote' : 'invoice';
  return holder === undefined || holder.number === '' ? `another ${kind}` : `${kind} ${holder.number}`;
}

/**
 * For each `on_other_invoice` loss, which on entry carries the holder's id in
 * `invoiceNumber`, reads the holder, puts its NUMBER there instead (the id
 * never goes on screen), and returns the holder keyed by visit.
 */
async function nameHolders(
  get: DocGet,
  firestore: Firestore,
  lost: Array<{ sessionId: string; reason: string; invoiceNumber: string }>,
): Promise<Map<string, OtherInvoice | undefined>> {
  const elsewhere = lost.filter((l) => l.reason === 'on_other_invoice');
  const holders = await otherInvoices(get, firestore, elsewhere.map((l) => l.invoiceNumber));
  const bySession = new Map<string, OtherInvoice | undefined>();
  for (const l of elsewhere) {
    const holder = holders.get(l.invoiceNumber);
    bySession.set(l.sessionId, holder);
    l.invoiceNumber = holder?.number ?? '';
  }
  return bySession;
}

/** "is billed on invoice 1042", or "is on quote 1042": a quote holds a visit without billing it. */
function heldWords(holder: OtherInvoice | undefined): string {
  return holder?.quote === true ? `is on ${invoiceWordsFor(holder)}` : `is billed on ${invoiceWordsFor(holder)}`;
}

/** What a refusal says about the invoice or quote that holds a visit, read outside a transaction. */
export interface HolderWords {
  /** "is billed on invoice 1042", "is on quote 1042", "is on another quote": never an id. */
  held: string;
  /** True when it is a quote, which holds a visit without billing it. */
  quote: boolean;
}

/**
 * #2196: the words for each invoice or quote that holds a visit, keyed by its
 * id, read by number the same way New invoice's refusal names them (#2156).
 * For a caller outside a transaction (`setSessionDoNotInvoice`).
 */
export async function holderWordsFor(
  firestore: Firestore,
  invoiceIds: readonly string[],
): Promise<Map<string, HolderWords>> {
  const holders = await otherInvoices((ref) => ref.get(), firestore, invoiceIds);
  const out = new Map<string, HolderWords>();
  for (const id of new Set(invoiceIds)) {
    const holder = holders.get(id);
    out.set(id, { held: heldWords(holder), quote: holder?.quote === true });
  }
  return out;
}

// ── #2168 review: a draft is sent only when every visit its lines bill is its own ──

/** `details.code` when a draft's lines bill a visit it cannot bill. */
export const DRAFT_VISITS_NOT_BILLABLE_CODE = 'draft_visits_not_billable';

/** A visit a draft's line bills that the draft cannot send, and why. Same reasons as a restore's. */
export type UnbillableVisit = ReclaimLoss;

/**
 * Judges every visit a line of `invoiceId` bills: the free ones to claim, and
 * the ones it cannot bill (another invoice holds it, it was cancelled, or it
 * has no record), with the words that name each problem. Shared by sending a
 * draft and sending a declined quote back out, so the two cannot disagree
 * about what a line may bill.
 */
async function judgeLineVisits(
  get: DocGet,
  firestore: Firestore,
  invoiceId: string,
  lines: unknown,
): Promise<{ claim: string[]; lost: UnbillableVisit[]; parts: string[] }> {
  const ids = boundSessionIds(lines);
  const snaps = await Promise.all(ids.map((id) => get(firestore.collection('kin_care_sessions').doc(id))));
  const claim: string[] = [];
  const lost: Array<UnbillableVisit & { data: Record<string, unknown> | undefined }> = [];

  snaps.forEach((snap, i) => {
    const sid = ids[i];
    if (!snap.exists) {
      lost.push({ sessionId: sid, reason: 'not_found', invoiceNumber: '', data: undefined });
      return;
    }
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    const owner = isSessionClaimed(data['invoiceId']) ? String(data['invoiceId']).trim() : '';
    if (owner !== '' && owner !== invoiceId) {
      lost.push({ sessionId: sid, reason: 'on_other_invoice', invoiceNumber: owner, data });
      return;
    }
    if (isSessionCancelled(data['status'])) {
      lost.push({ sessionId: sid, reason: 'cancelled', invoiceNumber: '', data });
      return;
    }
    if (owner === '') claim.push(sid);
  });

  const parts: string[] = [];
  if (lost.length > 0) {
    const holders = await nameHolders(get, firestore, lost);
    for (const l of lost) {
      if (l.reason === 'on_other_invoice') parts.push(`${visitWords(l.data)} ${heldWords(holders.get(l.sessionId))}`);
      if (l.reason === 'cancelled') parts.push(`${visitWords(l.data)} was cancelled`);
    }
    const gone = lost.filter((l) => l.reason === 'not_found').length;
    if (gone === 1) parts.push('one visit no longer has a record');
    if (gone > 1) parts.push(`${gone} visits no longer have a record`);
  }

  return {
    claim,
    lost: lost.map(({ sessionId, reason, invoiceNumber }) => ({ sessionId, reason, invoiceNumber })),
    parts,
  };
}

/**
 * The READ half of sending a draft (`reviewAndSendDraftInvoice`). Every visit a
 * line of the draft bills must be the draft's own when it goes out:
 *
 *   - one another invoice now bills (`on_other_invoice`): a restore leaves a
 *     visit billed while the draft was archived where it is, but its line stays
 *     on the draft, and sending would bill that work twice;
 *   - one that was cancelled (`cancelled`): work that did not happen;
 *   - one with no record (`not_found`).
 *
 * Any of those refuses the send (`failed-precondition`,
 * `draft_visits_not_billable`) before anything is written, naming each visit by
 * its day and the other invoice by its number. A line's visit whose back-link
 * is blank (a draft made before #1901) is claimed for the draft, which is the
 * link its line already implies; one that names the draft needs nothing. A
 * visit linked with no line is attribution and is not judged here. Pass the
 * plan to `stageSessionLinks`.
 */
export async function readSendClaims(
  tx: Transaction,
  firestore: Firestore,
  invoiceId: string,
  lines: unknown,
  /** #2087: a quote saved unsent is sent by the same path, and named as a quote. */
  kind: 'draft' | 'quote' = 'draft',
): Promise<SessionLinkPlan> {
  const { claim, lost, parts } = await judgeLineVisits(txGet(tx), firestore, invoiceId, lines);
  if (lost.length > 0) {
    throw new HttpsError(
      'failed-precondition',
      `This ${kind} cannot be sent: ${parts.join('; ')}. ` +
        `Remove ${lost.length === 1 ? 'its line' : 'those lines'} in Edit, then send the ${kind}.`,
      { code: DRAFT_VISITS_NOT_BILLABLE_CODE, visits: lost },
    );
  }
  return { invoiceId, claim, release: [] };
}

// ── #2156: a quote holds its visits from the moment it is made ─────────────
//
// Operator ruling 2026-11-13: when a quote is made from visits, those visits
// leave the un-invoiced list straight away, so no second invoice can claim
// them; when the Kinfolk declines the quote, they go back on the list.
//
//   - `createQuote` claims them through `readSessionLinks`, as New invoice does.
//   - `updateInvoice` claims a visit a quote's new line is for and lets go of
//     one whose line it removed, as for any invoice, WHILE the quote is
//     waiting for an answer.
//   - `denyQuote` lets go of every visit the quote holds (`readDeclineRelease`),
//     including one a line added in Edit took: the #2160 review found that
//     hold had nothing to release it.
//   - A declined quote holds nothing (`quoteHoldsNoVisits`). An Edit of it
//     records which visits its lines now name in `releasedSessionIds` and
//     writes no back-link; Link visits refuses it.
//   - `resendQuote` takes them back in the one transaction that checks,
//     claims and reopens (`readQuoteReopen`), refusing when a line's visit is
//     now billed elsewhere; the household is told only after it commits, and a
//     failed notice puts the quote back to declined and lets the visits go.
//   - `acceptQuote` keeps them: the quote becomes the invoice that bills them.
//     A quote made before this rule holds nothing, so accepting one claims its
//     free visits, and is refused only when another invoice now bills a visit
//     one of its lines is for, which would bill that work twice
//     (`readAcceptClaims`).
//   - #2195 (lead ruling 2026-11-13): archiving a quote works like archiving
//     a draft. MyTribe stops showing it and it cannot be answered, so every
//     visit it holds goes back on the un-invoiced list (`readDeclineRelease`,
//     in `archiveInvoice`'s transaction), and restoring it takes back only the
//     ones still free (`readSessionReclaim`, with quote words). A declined
//     quote holds none, so archiving or restoring it moves no visit.
//   - #2088: withdrawing a quote (`withdrawQuote`) lets go of its visits like
//     a decline (`readDeclineRelease`). Turning it into an invoice
//     (`convertQuoteToInvoice`) keeps them, and takes back a declined one's
//     by the resend rule (`readQuoteReopen`, `convert` words).

/** #2088: a quote the office withdrew. It is cancelled, and holds no visits for good. */
export function quoteWithdrawn(data: Record<string, unknown>): boolean {
  const raw = data['status'] ?? data['invoiceStatus'];
  const status = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return status === 'cancelled' && data['quoteWithdrawnAt'] !== undefined && data['quoteWithdrawnAt'] !== null;
}

/**
 * A quote that holds no visits: a declined one, until it is sent back out, and
 * (#2088) a withdrawn one, which let go of them like a decline.
 */
export function quoteHoldsNoVisits(data: Record<string, unknown>): boolean {
  return quoteDecisionOf(data['quoteDecision']) === 'denied' || quoteWithdrawn(data);
}

/** The stored `releasedSessionIds`, tolerant of legacy docs. */
export function storedReleasedSessionIds(data: Record<string, unknown>): string[] {
  const raw = data['releasedSessionIds'];
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : [];
}

/** A plan plus the invoice fields that record it, both for the caller's transaction. */
export interface QuoteVisitChange {
  plan: SessionLinkPlan;
  /** Merge into the invoice's own write. `{}` when nothing on the invoice changes. */
  fields: Record<string, unknown>;
  /** #1966: the visits the quote holds once this change lands (`readQuoteReopen` only). */
  held?: string[];
}

/**
 * The READ half of a Kinfolk declining a quote (`denyQuote`), and since #2088
 * and #2195 of the office withdrawing or archiving one: every visit the
 * quote holds goes back on the un-invoiced list. Only a visit whose back-link
 * names THIS quote is let go; one another invoice bills is that invoice's. Its
 * `sessionIds` empties and the set is kept in `releasedSessionIds`, which a
 * resend takes back from; its lines stay, as the record of what was quoted.
 */
export async function readDeclineRelease(
  tx: Transaction,
  firestore: Firestore,
  invoiceId: string,
  data: Record<string, unknown>,
): Promise<QuoteVisitChange> {
  const named = visitsNamedBy(data);
  const plan: SessionLinkPlan =
    named.length > 0
      ? await readSessionsHeldBy(tx, firestore, invoiceId, named)
      : { invoiceId, claim: [], release: [] };
  const stored = storedSessionIds(data);
  const fields =
    stored.length > 0 || plan.release.length > 0
      ? {
          sessionIds: [],
          releasedSessionIds: Array.from(new Set([...storedReleasedSessionIds(data), ...stored, ...plan.release])),
        }
      : {};
  return { plan, fields };
}

/** `details.code` when a declined quote's lines name a visit it can no longer quote. */
export const QUOTE_VISITS_NOT_BILLABLE_CODE = 'quote_visits_not_billable';

/**
 * The visits a quote names that it can hold, read inside `tx`: the ones that
 * already name it, and the free ones (blank back-link, a record, not
 * cancelled), which are to be claimed. `elsewhere` is the ones another
 * invoice holds. In the quote's own order.
 */
async function readHoldable(
  tx: Transaction,
  firestore: Firestore,
  invoiceId: string,
  candidates: readonly string[],
): Promise<{ held: string[]; claim: string[]; elsewhere: string[]; cancelled: string[] }> {
  const ids = Array.from(new Set(candidates));
  const snaps = await Promise.all(ids.map((id) => tx.get(firestore.collection('kin_care_sessions').doc(id))));
  const held: string[] = [];
  const claim: string[] = [];
  const elsewhere: string[] = [];
  const cancelled: string[] = [];
  snaps.forEach((snap, i) => {
    if (!snap.exists) return;
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    const owner = isSessionClaimed(data['invoiceId']) ? String(data['invoiceId']).trim() : '';
    if (owner === invoiceId) {
      held.push(ids[i]);
      return;
    }
    if (owner !== '') {
      elsewhere.push(ids[i]);
      return;
    }
    if (isSessionCancelled(data['status'])) {
      cancelled.push(ids[i]);
      return;
    }
    held.push(ids[i]);
    claim.push(ids[i]);
  });
  return { held, claim, elsewhere, cancelled };
}

/** The invoice fields that record which visits a quote holds now. */
function holdFields(data: Record<string, unknown>, held: string[]): Record<string, unknown> {
  const before = storedSessionIds(data);
  const same = before.length === held.length && before.every((id, i) => id === held[i]);
  return {
    ...(same ? {} : { sessionIds: held }),
    ...(storedReleasedSessionIds(data).length > 0 ? { releasedSessionIds: [] } : {}),
  };
}

/**
 * The READ half of sending a declined quote back out (`resendQuote`), inside
 * the ONE transaction that checks, claims and reopens, before the household is
 * told. Every visit a line of the quote is for must be free or already the
 * quote's: one another invoice now bills, a cancelled one, or one with no
 * record refuses the resend (`quote_visits_not_billable`), with nothing
 * written, in the words a draft send uses. A New invoice save racing it for
 * the same visit is refereed by Firestore: whichever commits second re-runs
 * and sees the other's claim. The visits it can hold are then taken back.
 */
export async function readQuoteReopen(
  tx: Transaction,
  firestore: Firestore,
  invoiceId: string,
  data: Record<string, unknown>,
  /**
   * #2088: turning a quote into an invoice holds its visits by the same rule,
   * since the invoice it becomes bills them. Only the words differ.
   */
  action: 'resend' | 'convert' = 'resend',
): Promise<QuoteVisitChange> {
  const { lost, parts } = await judgeLineVisits(txGet(tx), firestore, invoiceId, data['lineItems']);
  if (lost.length > 0) {
    const lines = lost.length === 1 ? 'its line' : 'those lines';
    throw new HttpsError(
      'failed-precondition',
      action === 'convert'
        ? `This quote cannot be turned into an invoice: ${parts.join('; ')}. Remove ${lines} in Edit, then try again.`
        : `This quote cannot be sent back out: ${parts.join('; ')}. Remove ${lines} in Edit, then send it again.`,
      { code: QUOTE_VISITS_NOT_BILLABLE_CODE, visits: lost },
    );
  }
  const { held, claim } = await readHoldable(tx, firestore, invoiceId, visitsNamedBy(data));
  return { plan: { invoiceId, claim, release: [] }, fields: holdFields(data, held), held };
}

/** `details.code` when a quote cannot be accepted because its work is billed elsewhere. */
export const QUOTE_VISITS_BILLED_ELSEWHERE_CODE = 'quote_visits_billed_elsewhere';

/** #2198: `details.code` when a quote cannot be accepted because a visit one of its lines is for was cancelled. */
export const QUOTE_VISITS_CANCELLED_CODE = 'quote_visits_cancelled';

/**
 * The READ half of a Kinfolk accepting a quote (`acceptQuote`). The quote
 * becomes the invoice that bills its visits, so it keeps every one it holds.
 * One it does not hold yet (a quote made before #2156, or a visit a resend
 * could not take back) is claimed when it is free. When another invoice holds
 * a visit one of the quote's LINES is for, the answer is refused with nothing
 * written: accepting would bill the same work twice. The words are the
 * household's, so they name no invoice and send them to their Auntie.
 */
export async function readAcceptClaims(
  tx: Transaction,
  firestore: Firestore,
  invoiceId: string,
  data: Record<string, unknown>,
): Promise<QuoteVisitChange> {
  const { held, claim, elsewhere, cancelled } = await readHoldable(tx, firestore, invoiceId, visitsNamedBy(data));
  const onLines = new Set(boundSessionIds(data['lineItems']));
  // #2198: a quote made before #2156 holds nothing, so a visit one of its lines
  // is for can be cancelled after it went out. Accepting would make a bill for
  // work that did not happen; a draft send refuses the same case.
  if (cancelled.some((id) => onLines.has(id))) {
    throw new HttpsError(
      'failed-precondition',
      'This quote can no longer be accepted, because some of the work on it was cancelled since it was sent. Ask your Auntie for an up-to-date quote.',
      { code: QUOTE_VISITS_CANCELLED_CODE },
    );
  }
  if (elsewhere.some((id) => onLines.has(id))) {
    throw new HttpsError(
      'failed-precondition',
      'This quote can no longer be accepted, because some of the work on it has been billed on another invoice since it was sent. Ask your Auntie for an up-to-date quote.',
      { code: QUOTE_VISITS_BILLED_ELSEWHERE_CODE },
    );
  }
  return { plan: { invoiceId, claim, release: [] }, fields: holdFields(data, held) };
}
