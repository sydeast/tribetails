import { db } from '../lib/firestoreAdmin';
import { QUOTE_HOUSEHOLD_KIN_FIELD } from './templateParsers';
import { businessTokens, loadBusinessName } from '../lib/businessName';
import { logEvent } from '../lib/logger';
import { businessTimeZone, householdTimeContextFrom } from '../lib/bookingTimeBlocks';
import { isInactiveKinStatus } from '../lib/kinStatus';
import { formatUsd } from '../lib/invoiceMath';
import { amountDueDollarsOf, type AmountDueDoc } from '../lib/amountDueRule';
import { serviceDisplayName, serviceNameCatalogFrom } from '../lib/serviceDisplayName';
import { getNotificationDef } from './catalog';
import {
  START_TIME_TO_BE_SET,
  formatBookingDate,
  formatBookingTime,
  formatDateIso,
  formatOfficeDate,
  formatOfficeTime,
  formatRequestedDate,
  householdVisitTime,
  requestedDateNoonUtcMs,
} from './visitDates';
import type { Audience } from './types';

/**
 * Central template-data enrichment.
 *
 * THE PROBLEM: notification templates (emailTemplates/smsTemplates/pushTemplates)
 * reference merge fields like {{kinfolkName}}, {{invoiceNumber}}, {{amount}},
 * {{kinName}}, {{bookingDate}}, but most emitters call enqueueNotification with
 * only IDs (kinfolkId/invoiceId/bookingId). Handlebars then renders those fields
 * blank, so customers got "Hi , your invoice  for  is due".
 *
 * THE FIX: this runs once at fan-out time (onNotificationChannelCreate, the single
 * choke point every delivery mode passes through) and hydrates the standard
 * entities by id, merging their fields into the substitution context under the
 * exact token spellings the templates use.
 *
 * Invariants:
 *   - Emitter-provided values ALWAYS win (we only fill missing/blank tokens).
 *   - Fetch lazily: only the entities a key's template actually needs, once each.
 *   - Never throws: a missing/erroring entity is logged and the field is left
 *     blank so the message still reads sensibly (the senders also scrub any
 *     residual {{token}} so a raw token can never reach a customer).
 */

/**
 * Display timezone for booking date/time formatting is `DEFAULT_TIME_ZONE`,
 * imported from `notifications/visitDates.ts` along with the two date/time
 * spellings this module fills (`{{bookingDate}}` / `{{bookingTime}}`). They live
 * there, not here, because #536's envelope-grained emitters format the same two
 * tokens for template back-compat and a second copy of the rule is exactly what
 * the visit-date rendering spec exists to prevent.
 */

/**
 * The exact `{{token}}` set each catalog key's templates reference, mirrored from
 * seeds/notificationTemplates/<key>/{subject.txt,headline.txt,content.html,sms.txt,push.txt}. A
 * unit test (enrichTemplateData.test.ts) cross-checks this map against the
 * on-disk seeds so the two can never drift. Only the subset the enricher knows
 * how to hydrate (see ENRICHABLE) is fetched; the rest are emitter-supplied
 * (score, count, incidentId, ip, ...).
 *
 * #2487: `link` is on every key that has a button or a text to its item. The
 * channel trigger fills it per copy (`notifications/noticeLink.ts`): the item
 * in MyTribe for a household's copy, in AuntieOS for the office's and an
 * Auntie's. The password reset's emitter supplies its own.
 */
export const TEMPLATE_FIELDS: Record<string, readonly string[]> = {
  // #536, the assignment half: an approved REQUEST is one piece of news for the
  // Auntie too, so her copy enumerates the days it covers instead of naming one.
  // Same structured, emitter-supplied shape the confirmation below carries
  // (notifications/visitDates.ts); `portalUrl` is AuntieOS for her, not the
  // kinfolk portal she has no account on. `bookingDate` / `bookingTime` left the
  // seed with the single-visit wording; both emitters still SEND them so the
  // already-imported Firestore template renders until the operator re-imports.
  'assignment.assigned': [
    'Business',
    'kinName',
    'link',
    'nextVisit.date',
    'nextVisit.time',
    'nextVisit.weekday',
    'serviceType',
    'visitCount',
    'visits',
  ],
  // Stays per visit, and stays on `{{bookingDate}}`: reassigned, unassigned,
  // cancelled and edited are all genuinely news about ONE visit. The one
  // exception (#1822): a Kin added to her upcoming visits is told once, naming
  // her days; `kinAdded` / `addedKinName` and the structured dates are
  // emitter-supplied by `admin/addKinToUpcomingVisits`.
  'assignment.changed': [
    'addedKinName',
    'bookingDate',
    'Business',
    'kinAdded',
    'kinName',
    'link',
    'nextVisit.date',
    'nextVisit.weekday',
    'serviceType',
    'visitCount',
    'visits',
  ],
  'account.welcome.kinfolk': ['kinfolkName', 'link'],
  'auth.account.locked': ['business', 'email', 'link'],
  'auth.failedLogin.attempts': ['attemptsInWindow', 'business', 'email', 'link'],
  'auth.password.reset': ['Business', 'displayName', 'link'],
  'invite.expired': ['Business', 'invitedEmail', 'link'],
  // #1586: a direct send (membership/acceptInvite.ts), not a catalog row, so the
  // enricher never runs on it. Every token is supplied by the sender.
  // #2487: the portal invites and the recovery emails, given repo copies so
  // Template Import can load them and the editor previews them with samples.
  // Direct sends (`sendFromTemplate`): the enricher never runs on them, and
  // every token is the sender's (`lib/inviteEmails.ts`, `lib/inviteNames.ts`),
  // with `{{Business}}` filled by `sendFromTemplate` itself.
  'invite.auntie-notify': ['auntieReviewUrl', 'invitedEmail', 'primaryDisplayName', 'tribeName'],
  'invite.primary': ['Business', 'claimUrl', 'expiresInDays', 'primaryDisplayName', 'tribeName'],
  'invite.primary-receipt': ['expiresInDays', 'invitedEmail', 'tribeName'],
  'invite.secondary': ['claimUrl', 'expiresInDays', 'primaryDisplayName', 'secondaryDisplayName', 'tribeName'],
  'recovery.completed': ['claimUrl', 'tribeName'],
  'recovery.requested': ['tribeName'],
  'invite.verify-email': ['claimUrl', 'invitedEmail', 'verifyUrl'],
  // #1859: the daily digest (scheduled/errorDailyDigest.ts) is a direct send
  // with a repo copy, so its stored old-format subject (an em dash) can be
  // replaced by Template Import. The sender still passes `summary` for that stored
  // copy; the repo copy prints `failureList` instead (its html part has no
  // line breaks, and a loop would lock the email in the editor), so `summary`
  // is not a field here.
  'error.daily-digest': ['date', 'failureList', 'sentryUrl', 'total'],
  'invoice.charge.failed': ['invoiceNumber', 'kinfolkName', 'link'],
  'invoice.new': ['amount', 'dueDate', 'invoiceNumber', 'isQuote', 'kinfolkName', 'kinName', 'link'],
  'invoice.overdue': ['bookingDate', 'kinfolkName', 'kinName', 'link'],
  'invoice.payment.applied': ['invoiceNumber', 'link'],
  // `disputeAmount` / `disputeReason` / `disputeStatus` are emitter-supplied by
  // `billing/stripeDispute.ts`, like `link` / `score` / `incidentId`: they come
  // off the Stripe Dispute object and there is no local entity to hydrate them
  // from. `invoiceNumber` is the one the enricher fills, and it renders blank
  // on an unattributed dispute — which is the honest output, not a defect.
  'invoice.payment.disputed': [
    'Business',
    'disputeAmount',
    'disputeReason',
    'disputeStatus',
    'invoiceNumber',
    'link',
  ],
  // `unappliedAmount` / `unappliedReason` are emitter-supplied by
  // `billing/stripeWebhook.ts` (docket Q5), off the Stripe event.
  'invoice.payment.unapplied': ['Business', 'invoiceNumber', 'link', 'unappliedAmount', 'unappliedReason'],
  'invoice.receipt': ['amount', 'invoiceNumber', 'kinfolkName', 'link'],
  'invoice.reminder': ['amount', 'invoiceNumber', 'kinName', 'link'],
  'invoice.updated': ['invoiceNumber', 'kinName', 'link'],
  // #1831: the visit steps name the Kin (the enricher reads them off the visit)
  // and, on the way, the arrival estimate the Auntie gave (emitter-supplied).
  'kincare.auntie.arrived': ['kinName', 'link', 'serviceType'],
  'kincare.auntie.departed': ['kinName', 'link', 'serviceType'],
  'kincare.auntie.on_my_way': ['etaMinutes', 'kinName', 'link', 'serviceType'],
  'kincare.booking.cancel': ['bookingDate', 'kinfolkName', 'kinName', 'link', 'serviceType'],
  // #536: the confirmation is about a REQUEST, not a visit, so it enumerates the
  // whole envelope. `visits` / `visitCount` / `nextVisit.*` / `portalUrl` are
  // emitter-supplied structured data (notifications/visitDates.ts), not tokens
  // this enricher hydrates -- see the visit-date rendering spec. The old
  // `bookingDate` / `bookingTime` pair left the seed along with the summarising
  // wording it belonged to; both emitters still SEND them so the previously
  // imported Firestore template keeps rendering until the operator re-imports.
  // #2280: `note` is the office's note to the household with its yes (#2030),
  // emitter-supplied by the approve core, like the decline's below. The email
  // prints it inside `{{#if note}}`, so a confirmation without one has no line.
  'kincare.booking.confirm': [
    'kinfolkName',
    'kinName',
    'link',
    'nextVisit.date',
    'nextVisit.time',
    'nextVisit.weekday',
    'note',
    'serviceType',
    'visitCount',
    'visits',
  ],
  'kincare.cancel.requested': ['bookingDate', 'Business', 'kinfolkName', 'kinName', 'link', 'serviceType'],
  // `note` is emitter-supplied, like the dispute fields above: it is the
  // operator's own words, carried on the dispatch, with no entity to hydrate
  // it from. The four below are the ones this enricher fills.
  'kincare.cancel.declined': ['bookingDate', 'Business', 'kinfolkName', 'kinName', 'link', 'note', 'serviceType'],
  // #1822: `kinAdded` / `addedKinName` and the structured dates are
  // emitter-supplied by `admin/addKinToUpcomingVisits`, which tells the whole
  // change once instead of once per visit.
  'kincare.changed': [
    'addedKinName',
    'bookingDate',
    'kinAdded',
    'kinfolkName',
    'kinName',
    'link',
    'nextVisit.date',
    'nextVisit.weekday',
    'serviceType',
    'visitCount',
    'visits',
  ],
  // #1408. `reason` (the household's words) and `note` (the office's) are
  // emitter-supplied; kinName rides on the dispatch too, and the enricher
  // fills kinfolkName from the household.
  'kin.removal.archived': ['Business', 'kinfolkName', 'kinName', 'link', 'note'],
  'kin.removal.declined': ['Business', 'kinfolkName', 'kinName', 'link', 'note'],
  'kin.removal.requested': ['Business', 'kinfolkName', 'kinName', 'link', 'reason'],
  // #2277: {{actorName}} is emitter-supplied (onBookingNoteCreate names the
  // writer from her staff record), like quote.accepted's below.
  'kincare.note.auntie': ['actorName', 'Business', 'kinName', 'link'],
  'kincare.note.kinfolk': ['Business', 'kinName', 'link'],
  'kincare.report.sent': ['kinfolkName', 'kinName'],
  'kincare.requested': ['bookingDates', 'Business', 'kinfolkName', 'kinName', 'link', 'serviceType'],
  'kincare.request.declined': ['bookingDates', 'Business', 'kinfolkName', 'kinName', 'link', 'note', 'serviceType'],
  'kincare.reschedule.requested': [
    'bookingDate',
    'bookingTime',
    'Business',
    'kinfolkName',
    'kinName',
    'link',
    'serviceType',
  ],
  'kincare.unavailable': ['bookingDate', 'kinfolkName', 'link', 'serviceType'],
  'kincare.upcoming.reminder': ['bookingDate', 'bookingTime', 'kinfolkName', 'kinName', 'link', 'serviceType'],
  'kintale.comment.added': ['kinName', 'link'],
  'kintale.note.added': ['kinName', 'link'],
  'kintale.published': ['kinfolkName', 'kinName', 'link'],
  'marketing.optin': ['business', 'link'],
  'message.received': ['Business', 'kinfolkName', 'link', 'preview'],
  'message.reply': ['Business', 'link', 'preview'],
  'newsletter.announcement': ['business', 'link'],
  'pet.marked.inactive': ['Business', 'kinName', 'link'],
  'pets.updated': ['kinName', 'link'],
  'profile.updated': ['link'],
  // #1039: {{actorName}} is emitter-supplied (portal/quoteDecision.ts passes
  // it directly, same as `invoiceNumber` on other keys) rather than hydrated
  // here — there is no id to fetch it FROM, the decision itself is the
  // source. Still listed below so the drift guard, which mirrors every token
  // a seed uses regardless of who fills it in, does not flag the seed as
  // carrying a token this map never heard of.
  // #2252: `officeCopy` is set by the channel trigger on the office's copy,
  // which reads who accepted which quote, not the household's thank-you.
  'quote.accepted': ['actorName', 'invoiceNumber', 'kinfolkName', 'kinName', 'link', 'officeCopy'],
  'quote.denied': ['actorName', 'Business', 'link'],
  'rating.submitted.bad': ['Business', 'link', 'score'],
  'rating.submitted.good': ['Business', 'link', 'score'],
  'schedule.upcoming.digest': ['Business', 'count', 'link'],
  'security.account.locked.operator': ['Business', 'kinfolkEmail', 'kinfolkName', 'link'],
  'security.failedLogin.attempts.operator': ['attemptsInWindow', 'Business', 'kinfolkEmail', 'kinfolkName', 'link'],
  'security.failedLogin.budgetExhausted.operator': ['Business', 'kinfolkEmail', 'kinfolkName', 'link', 'reportLimit'],
  'security.account.locked.spike.operator': ['Business', 'link', 'lockedAccounts', 'windowMinutes'],
  'security.breach_attempt.kinfolk': [
    'Business',
    'incidentId',
    'ip',
    'kinfolkEmail',
    'link',
    'timestampIso',
    'userAgent',
  ],
  'security.breach_attempt.staff': [
    'Business',
    'incidentId',
    'ip',
    'link',
    'staffEmail',
    'timestampIso',
    'userAgent',
  ],
  'survey.event': ['link'],
};

/**
 * Tokens the enricher can hydrate from standard entities by id.
 *
 * A SUPERSET of the tokens any template references, and deliberately so since
 * R5: `buildNotificationDetail` asks this same enricher for the fields a CARD
 * needs, passing them as `extraFields`. `notes` is the first such token, no
 * email or SMS body references it, but "wheres the notes" was one of the four
 * things the operator could not see on a notification. Adding a card-only token
 * here does not affect the TEMPLATE_FIELDS/seed drift guard, which cross-checks
 * TEMPLATE_FIELDS against the on-disk seeds and never reads this set.
 *
 * That `notes` is enrichable does NOT make it publishable. It is asked for only
 * by staff- and business-stream card details now; see STAFF_ONLY_DETAIL_FIELDS
 * in `buildNotificationDetail.ts` and issue #380.
 */
const ENRICHABLE: ReadonlySet<string> = new Set([
  // #1381: the business name from settings, "your Auntie" when unset.
  'business',
  'Business',
  'kinfolkName',
  'kinName',
  'serviceType',
  'bookingDate',
  'bookingDates',
  'bookingTime',
  // #2777: card-only, the office's copy. The visit's date and time the way
  // auntieOS writes them ("Nov 19, 2026", "14:00"), on the business clock.
  // Always resolved from the visit's instant, so an emitter's household-worded
  // `bookingDate` / `bookingTime` never reach the office's card.
  'officeBookingDate',
  'officeBookingTime',
  'invoiceNumber',
  'amount',
  'dueDate',
  'email',
  'kinfolkEmail',
  'displayName',
  'notes',
]);

type Doc = Record<string, unknown> | null;
/**
 * #1749: what {{serviceType}} reads when the visit's stored label is a code the
 * KinCare list cannot name. A card detail drops it (`buildNotificationDetail`):
 * "Service: visit" tells the operator nothing.
 */
export const SERVICE_FALLBACK_WORD = 'KinCare';

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
function hasValue(v: unknown): boolean {
  if (typeof v === 'string') return v.trim().length > 0;
  if (typeof v === 'number') return Number.isFinite(v);
  return false;
}
function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const p = parseFloat(v);
    return Number.isFinite(p) ? p : null;
  }
  return null;
}
function usd(n: number): string {
  return formatUsd(Math.abs(n));
}
function joinNames(v: unknown): string {
  if (!Array.isArray(v)) return '';
  return v.map((x) => str(x)).filter((s) => s.length > 0).join(', ');
}

/** #2093: a notice about a quote: its answer (`quote.*`), or `invoice.new` sending one (`isQuote`). */
function isQuoteNotice(key: string, data: Record<string, unknown>): boolean {
  return key.startsWith('quote.') || data.isQuote === true;
}

/**
 * Hydrates the template context for one notification. Returns a NEW object: the
 * emitter's data plus any standard entity fields it was missing. Never mutates
 * the input, never throws.
 */
export async function enrichTemplateData(
  key: string,
  recipientUid: string,
  data: Record<string, unknown>,
  /**
   * Tokens to hydrate IN ADDITION to the ones this key's templates reference.
   *
   * The card detail (`buildNotificationDetail`) wants a consistent set of
   * entity fields regardless of which merge fields a given key's email happens
   * to use: an assignment notification's template needs `bookingDate` but not
   * `kinfolkName`, and the card needs both. Rather than widening TEMPLATE_FIELDS
   * (which is seed-mirrored and must keep describing the templates exactly),
   * the caller names what it additionally wants. Unknown or non-ENRICHABLE
   * names are ignored, same as they are in TEMPLATE_FIELDS.
   */
  extraFields: readonly string[] = [],
  /**
   * #1863: this copy is addressed to the household's stream. Only the card
   * detail knows the stream per copy (`buildNotificationDetail`); without it a
   * kinfolk-audience key is the household's and any other key is the office's.
   */
  householdCopy = false,
): Promise<Record<string, unknown>> {
  const ctx: Record<string, unknown> = { ...data };
  // RECIPIENT IS THE ACTOR (#1039). An emitter that names who acted passes
  // `actorName` and `actorUid` in `data`, and one dispatch fans out to several
  // copies. The copy addressed to the person who acted says "You" rather than
  // their own first name; every other copy keeps the name. Templates put
  // {{actorName}} at the start of a sentence so the capital reads right.
  // Runs before the early return below: it needs no Firestore read.
  const actorUid = str(ctx.actorUid);
  if (actorUid && actorUid === recipientUid && hasValue(ctx.actorName)) {
    ctx.actorName = 'You';
  }
  const fields = [...(TEMPLATE_FIELDS[key] ?? []), ...extraFields];
  const want = new Set(fields.filter((f) => ENRICHABLE.has(f) && !hasValue(ctx[f])));
  // #1749: `serviceType` is resolved even when the emitter sent one; see the
  // resolution block below. So a key whose templates use it never returns here.
  const resolveService = fields.includes('serviceType');
  if (want.size === 0 && !resolveService) return ctx;

  let audience: Audience = 'kinfolk';
  try {
    audience = getNotificationDef(key).audience;
  } catch {
    // Unknown key (should not happen; dispatcher validates). Default to kinfolk
    // so the recipient-as-client fallback stays available.
  }

  const firestore = db();
  const familyId = str(data.kinfolkId) || str(data.familyId);
  const invoiceId = str(data.invoiceId);

  function logMiss(entity: string, id: string): void {
    logEvent({
      severity: 'info',
      function: 'enrichTemplateData',
      event: 'enrich.entity.not_found',
      extra: { key, entity, id },
    });
  }
  function logErr(entity: string, id: string, err: unknown): void {
    logEvent({
      severity: 'warn',
      function: 'enrichTemplateData',
      event: 'enrich.entity.load_failed',
      extra: { key, entity, id, err: (err as Error)?.message ?? String(err) },
    });
  }

  /**
   * A NAMED INVOICE THAT IS NOT IN THE FLAT COLLECTION (#932).
   *
   * Louder than `logMiss`, and deliberately so. An emitter that carried an
   * `invoiceId` is naming a bill it believes exists; a missing family or
   * booking is ordinary (plenty of keys carry ids for entities the template
   * does not need), but a missing invoice is not. Until this change the miss
   * was masked: a second read of the RETIRED `families/{id}/invoices` path
   * hydrated the merge fields from a copy the migration was trying to delete,
   * so a backfill that had not run, or had half-run, looked like a success.
   * With the fallback gone, this line is the only thing that says so, and it
   * has to be findable in the logs.
   *
   * `familyId` rides along so an operator can check the retired path by hand
   * (`families/{familyId}/invoices/{invoiceId}`) and tell "the backfill never
   * ran" apart from "this invoice was deleted". This function does not read
   * that path itself: it is retired, and a reader is what made it survive.
   */
  function logInvoiceNotFound(): void {
    logEvent({
      severity: 'warn',
      function: 'enrichTemplateData',
      event: 'enrich.invoice.flat_missing',
      extra: { key, entity: 'invoice', id: invoiceId, familyId },
    });
  }

  // ── lazy, memoized loaders ────────────────────────────────────────────────
  let invoiceLoaded = false;
  let invoice: Doc = null;
  async function loadInvoice(): Promise<Doc> {
    if (invoiceLoaded) return invoice;
    invoiceLoaded = true;
    if (!invoiceId) return (invoice = null);
    try {
      // The flat top-level collection is the ONLY invoice store. See #932 and
      // the header of scripts/backfillNestedInvoices.ts.
      const flat = await firestore.doc(`invoices/${invoiceId}`).get();
      if (flat.exists) {
        const found = (flat.data() as Doc) ?? null;
        // ONE HOUSEHOLD. A notice about a household is filled only from that
        // household's invoice. When both are known and differ, the invoice is
        // left out whole: its number, amount, dates and name fill nothing, for
        // the household's copy and the office's alike. An invoice that carries
        // no household (older rows) and a notice that names none read as before.
        const invoiceKin = str(found?.kinfolkId);
        if (familyId && invoiceKin && invoiceKin !== familyId) {
          logEvent({
            severity: 'warn',
            function: 'enrichTemplateData',
            event: 'enrich.invoice.other_household',
            extra: { key, entity: 'invoice', id: invoiceId, familyId },
          });
          return (invoice = null);
        }
        return (invoice = found);
      }
      logInvoiceNotFound();
    } catch (err) {
      logErr('invoice', invoiceId, err);
    }
    return (invoice = null);
  }

  let familyLoaded = false;
  let family: Doc = null;
  async function loadFamily(): Promise<Doc> {
    if (familyLoaded) return family;
    familyLoaded = true;
    if (!familyId) return (family = null);
    try {
      const snap = await firestore.doc(`families/${familyId}`).get();
      if (snap.exists) return (family = (snap.data() as Doc) ?? null);
      logMiss('family', familyId);
    } catch (err) {
      logErr('family', familyId, err);
    }
    return (family = null);
  }

  const clientCache = new Map<string, Doc>();
  async function loadClient(uid: string): Promise<Doc> {
    if (!uid) return null;
    if (clientCache.has(uid)) return clientCache.get(uid) ?? null;
    let out: Doc = null;
    try {
      const snap = await firestore.doc(`clients/${uid}`).get();
      if (snap.exists) out = (snap.data() as Doc) ?? null;
    } catch (err) {
      logErr('client', uid, err);
    }
    clientCache.set(uid, out);
    return out;
  }

  const staffCache = new Map<string, Doc>();
  async function loadStaff(uid: string): Promise<Doc> {
    if (!uid) return null;
    if (staffCache.has(uid)) return staffCache.get(uid) ?? null;
    let out: Doc = null;
    try {
      const snap = await firestore.doc(`staff/${uid}`).get();
      if (snap.exists) out = (snap.data() as Doc) ?? null;
    } catch (err) {
      logErr('staff', uid, err);
    }
    staffCache.set(uid, out);
    return out;
  }

  let bookingLoaded = false;
  let booking: Doc = null;
  async function loadBooking(): Promise<Doc> {
    if (bookingLoaded) return booking;
    bookingLoaded = true;
    if (!familyId) return (booking = null);
    const batchId = str(data.batchId);
    const visitId = str(data.visitId) || str(data.bookingId);
    const bookingId = str(data.bookingId);
    try {
      if (batchId && visitId) {
        const snap = await firestore
          .doc(`families/${familyId}/bookings/${batchId}/kinCares/${visitId}`)
          .get();
        if (snap.exists) return (booking = (snap.data() as Doc) ?? null);
      }
      if (bookingId) {
        const snap = await firestore.doc(`families/${familyId}/bookings/${bookingId}`).get();
        if (snap.exists) return (booking = (snap.data() as Doc) ?? null);
      }
    } catch (err) {
      logErr('booking', visitId || bookingId, err);
    }
    return (booking = null);
  }

  /**
   * The booking ENVELOPE (`families/{fid}/bookings/{batchId}`), as distinct from
   * the visit session `loadBooking` prefers.
   *
   * `notes` is an envelope-level field: `writeEnvelope` stamps the requester's
   * free text once for the whole request, not once per visit. So a notification
   * carrying `{ batchId, visitId }` resolves its session through `loadBooking`
   * and finds no notes there; they are one level up. Loaded lazily and only when
   * the `notes` token is actually wanted, so no key pays for this read unless it
   * is building a card detail.
   */
  let envelopeLoaded = false;
  let envelope: Doc = null;
  async function loadBookingEnvelope(): Promise<Doc> {
    if (envelopeLoaded) return envelope;
    envelopeLoaded = true;
    const batchId = str(data.batchId) || str(data.bookingId);
    if (!familyId || !batchId) return (envelope = null);
    try {
      const snap = await firestore.doc(`families/${familyId}/bookings/${batchId}`).get();
      if (snap.exists) return (envelope = (snap.data() as Doc) ?? null);
    } catch (err) {
      logErr('bookingEnvelope', batchId, err);
    }
    return (envelope = null);
  }

  async function loadKinName(): Promise<string> {
    if (str(data.kinId) && familyId) {
      try {
        const snap = await firestore.doc(`families/${familyId}/kin/${str(data.kinId)}`).get();
        if (snap.exists) {
          const name = str((snap.data() as Doc)?.name);
          if (name) return name;
        }
      } catch (err) {
        logErr('kin', str(data.kinId), err);
      }
    }
    const b = await loadBooking();
    const fromBooking = joinNames(b?.kinNames);
    if (fromBooking) return fromBooking;
    return loadFamilyPetsName();
  }

  /**
   * #2093: the Kin a QUOTE is for, read from the visits it holds and from
   * nothing else. A quote is for particular work; the household's whole
   * roster is not what it covers, and a quote with no visit on it names no
   * Kin at all ('' here, and no Kin line on the card).
   */
  async function loadQuoteKinNames(): Promise<string> {
    const inv = await loadInvoice();
    const raw = inv?.sessionIds;
    const ids = Array.isArray(raw)
      ? Array.from(new Set(raw.map((x) => str(x)).filter((x) => x.length > 0)))
      : [];
    const names: string[] = [];
    for (const id of ids) {
      try {
        const snap = await firestore.doc(`kin_care_sessions/${id}`).get();
        const session = snap.exists ? ((snap.data() as Doc) ?? null) : null;
        // #2487: ONE HOUSEHOLD, as for the invoice itself. A visit the bill
        // lists that belongs to another household names nothing.
        const sessionKin = str(session?.kinfolkId);
        const billKin = str(inv?.kinfolkId) || familyId;
        if (sessionKin && billKin && sessionKin !== billKin) continue;
        const kin = session?.kinNames;
        if (Array.isArray(kin)) {
          for (const n of kin.map((x) => str(x)).filter((x) => x.length > 0)) {
            if (!names.includes(n)) names.push(n);
          }
        }
      } catch (err) {
        logErr('quoteSession', id, err);
      }
    }
    return names.join(', ');
  }

  /**
   * #2487: the Kin a KINTALE is about: "A new KinTale about {{kinName}}"
   * named the household's whole roster, so a tale about one Kin named every
   * Kin the household has. The tale's visit names its Kin, the read the
   * notifications list line makes (`buildNotificationDetail`); a tale with no
   * visit names the Kin it was written for (`kinIds`, flat `kin/{id}` ids,
   * the only Kin field a tale stores). Only this household's tale counts. ''
   * when the tale names none, and the caller falls back to the roster.
   */
  async function loadTaleKinNames(): Promise<string> {
    const taleId = str(data.taleId) || str(data.reportId);
    if (!taleId || !familyId) return '';
    try {
      const snap = await firestore.doc(`kin_care_reports/${taleId}`).get();
      const tale = snap.exists ? ((snap.data() as Doc) ?? null) : null;
      if (!tale) return '';
      const taleKin = str(tale.kinfolkId);
      if (taleKin && taleKin !== familyId) return '';
      const sessionId = str(tale.sessionId);
      if (sessionId) {
        const session = await firestore.doc(`kin_care_sessions/${sessionId}`).get();
        const s = session.exists ? ((session.data() as Doc) ?? null) : null;
        const sessionKin = str(s?.kinfolkId);
        const names = sessionKin && sessionKin !== familyId ? '' : joinNames(s?.kinNames);
        if (names) return names;
      }
      const ids = Array.isArray(tale.kinIds) ? tale.kinIds.map((x) => str(x)).filter((x) => x !== '') : [];
      if (ids.length === 0) return '';
      const roster = await firestore.collection('kin').where('kinfolkId', '==', familyId).get();
      const byId = new Map(roster.docs.map((d) => [d.id, str((d.data() as Doc)?.name)]));
      return ids
        .map((id) => byId.get(id) ?? '')
        .filter((n) => n !== '')
        .join(', ');
    } catch (err) {
      logErr('kintale', taleId, err);
      return '';
    }
  }

  async function loadFamilyPetsName(): Promise<string> {
    if (!familyId) return '';
    try {
      const snap = await firestore.collection('kin').where('kinfolkId', '==', familyId).get();
      const all = snap.docs.map((d) => d.data() as Record<string, unknown>);
      // Statuses that mean "not in active care", memorial included; see
      // `lib/kinStatus.ts` for the one shared definition. A pet with NO status
      // counts as active, so it still contributes its name here.
      const active = all.filter((d) => !isInactiveKinStatus(d.status));
      const names = (active.length > 0 ? active : all)
        .map((d) => str(d.name))
        .filter((s) => s.length > 0);
      return names.join(', ');
    } catch (err) {
      logErr('familyPets', familyId, err);
      return '';
    }
  }

  // One read of the settings document, shared by the time zone and the KinCare
  // catalog (#1749) so a key that needs both pays for it once.
  let settingsLoaded = false;
  let settings: Doc = null;
  async function loadSettings(): Promise<Doc> {
    if (settingsLoaded) return settings;
    settingsLoaded = true;
    try {
      const snap = await firestore.doc('business_settings/business_settings').get();
      settings = (snap.data() as Doc) ?? null;
    } catch {
      // keep null: the default time zone and an empty catalog
    }
    return settings;
  }
  async function loadTimeZone(): Promise<string> {
    return businessTimeZone((await loadSettings()) ?? undefined);
  }

  function fill(token: string, value: string): void {
    if (!want.has(token)) return;
    if (hasValue(ctx[token])) return;
    if (value && value.trim().length > 0) ctx[token] = value;
  }

  function bookingStartMs(b: Doc): number | null {
    if (!b) return null;
    const st = b.startTime as { toMillis?: () => number } | null | undefined;
    if (st && typeof st.toMillis === 'function') {
      try {
        return st.toMillis();
      } catch {
        // fall through
      }
    }
    return num(b.scheduledAtMs) ?? num(b.startTimeMs);
  }
  // `formatDate` / `formatTime` are `formatBookingDate` / `formatBookingTime`
  // from `notifications/visitDates.ts`. One spelling of a booking date and time,
  // shared with the #536 emitters, which is the whole point of that module.
  const formatDate = formatBookingDate;
  const formatTime = formatBookingTime;
  /**
   * A whole booking envelope's dates in one phrase (#532).
   *
   * One visit reads as the plain date, so a single-visit request says what it
   * always said. More than one collapses to a COUNT AND A SPAN rather than the
   * full list, which is what keeps a 30-visit standing request inside one SMS
   * segment; the exact days are one tap away in the request itself.
   *
   *   []                           -> ''            (senders scrub the token)
   *   [Sep 4]                      -> 'Thu, Sep 4'
   *   [Sep 4, Sep 5, Sep 6, Sep 7] -> '4 visits, Sep 4 to Sep 7'
   *
   * A single visit keeps the weekday-led `formatDate` spelling every other
   * booking template uses, so a one-visit request reads exactly as it always
   * did. A span drops the weekday: "4 visits, Thu, Sep 4 to Sun, Sep 7" stacks
   * three commas into one phrase, and on a span the count and the range are the
   * information, not which day of the week each end lands on.
   *
   * Sorts by business date itself (#1098): the timed instants and the
   * requested nights arrive as two lists, so neither caller can pre-sort them.
   */
  function formatSpanDate(ms: number, tz: string): string {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: tz,
    }).format(new Date(ms));
  }

  /**
   * #1098: a visit with no start instant yet (an Overnight requested as a
   * night; the operator sets the time on approval) is placed by its requested
   * DATE, and the phrase says how many times are still to come. A requested
   * date is already the business's own, so it is rendered from noon UTC in UTC
   * (`requestedDateNoonUtcMs`), never shifted by `tz` onto the day before.
   */
  function formatDateSpan(msList: number[], tz: string, requestedDates: string[] = []): string {
    const entries = [
      ...msList.map((ms) => ({ dateIso: formatDateIso(ms, tz), ms, zone: tz })),
      ...requestedDates.map((d) => ({ dateIso: d, ms: requestedDateNoonUtcMs(d)!, zone: 'UTC' })),
    ].sort((a, b) => (a.dateIso === b.dateIso ? a.ms - b.ms : a.dateIso < b.dateIso ? -1 : 1));
    if (entries.length === 0) return '';
    const pending = requestedDates.length;
    if (entries.length === 1) {
      const only = entries[0]!;
      const date = formatDate(only.ms, only.zone);
      return pending === 1 ? `${date}, ${START_TIME_TO_BE_SET}` : date;
    }

    const first = entries[0]!;
    const last = entries[entries.length - 1]!;
    const span = `${entries.length} visits, ${formatSpanDate(first.ms, first.zone)} to ${formatSpanDate(last.ms, last.zone)}`;
    if (pending === 0) return span;
    return `${span}, ${pending} ${pending === 1 ? 'start time' : 'start times'} to be set`;
  }
  // Invoice-style date ("Jun 15, 2026") — matches the pre-formatted `date`
  // strings AuntieOS writes on invoice docs, unlike the weekday-led booking
  // format above ("Mon, Jun 15").
  function formatInvoiceDate(ms: number, tz: string): string {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: tz,
    }).format(new Date(ms));
  }

  // ── resolution (only the wanted tokens; loaders fire lazily) ──────────────
  // #1749: {{serviceType}} IS THE KINCARE'S NAME, never the stored key.
  //
  // `serviceType` on a visit is free text that often holds a code (`visit_60`,
  // `30minute`), and emitters pass it through as written: the auntie arrived /
  // departed / on-my-way pushes send `booking.serviceType`, the booking trigger
  // and the reminder cron send it as `serviceName`. So this field is the one
  // exception to "the emitter wins": whatever arrived is a label to resolve
  // against the operator's KinCare list, through the same resolver the portal's
  // schedule uses (`lib/serviceDisplayName.ts`), so the text a household reads
  // names the service the way its schedule does. A label that is already a name
  // ("Drop-in visit") comes back as written.
  //
  // A code the catalog cannot place (two 60-minute KinCares, or a KinCare the
  // operator removed) reads as SERVICE_FALLBACK_WORD rather than the code; every
  // template says "your {{serviceType}}" or "the {{serviceType}} for", which a
  // plain "visit" completes and a blank breaks.
  if (resolveService) {
    let raw = str(ctx.serviceType).trim() || str(data.serviceName).trim();
    let storedName: unknown = data.serviceName;
    if (!raw) {
      const b = await loadBooking();
      raw = str(b?.serviceType).trim() || str(b?.serviceName).trim() || str(b?.title).trim();
      storedName = b?.serviceName;
    }
    if (raw) {
      const catalog = serviceNameCatalogFrom(await loadSettings());
      ctx.serviceType = serviceDisplayName(raw, catalog, storedName) ?? SERVICE_FALLBACK_WORD;
    }
  }

  // #532: the whole envelope's dates, for the one notification that is about a
  // REQUEST rather than a visit. Falls back to the single `startTimeMs` the
  // emitter already sends so a dispatch that could not read its children still
  // names a date instead of going blank.
  if (want.has('bookingDates')) {
    const raw = Array.isArray(data.startTimeMsList) ? data.startTimeMsList : [];
    const msList = raw
      .map((v) => num(v))
      .filter((ms): ms is number => ms != null);
    // #1098: the nights of visits that have no start time yet. Anything that is
    // not a real `YYYY-MM-DD` is dropped rather than printed.
    const requestedDates = (Array.isArray(data.requestedDateList) ? data.requestedDateList : []).filter(
      (d): d is string => requestedDateNoonUtcMs(d) != null,
    );
    if (msList.length === 0 && requestedDates.length === 0) {
      const single = num(data.startTimeMs);
      if (single != null) msList.push(single);
    }
    if (msList.length > 0 || requestedDates.length > 0) {
      fill('bookingDates', formatDateSpan(msList, await loadTimeZone(), requestedDates));
    }
  }

  if (
    want.has('bookingDate') ||
    want.has('bookingTime') ||
    want.has('officeBookingDate') ||
    want.has('officeBookingTime')
  ) {
    let ms = num(data.startTimeMs) ?? num(data.scheduledAtMs);
    if (ms == null) ms = bookingStartMs(await loadBooking());
    if (ms != null) {
      const tz = await loadTimeZone();
      // #2777: the office's card, on the business clock, in the auntieOS form.
      fill('officeBookingDate', formatOfficeDate(ms, tz));
      fill('officeBookingTime', formatOfficeTime(ms, tz));
      if (want.has('bookingDate')) fill('bookingDate', formatDate(ms, tz));
      if (want.has('bookingTime')) {
        // #1863: a household's copy names the time the portal shows it, a
        // window in Time Blocks mode ("Midday (11 AM to 3 PM)") and the clock
        // in Exact times mode. The office's own copies keep the clock. On a key
        // that reaches both sides, the caller says which copy this is.
        if (audience !== 'kinfolk' && !householdCopy) {
          fill('bookingTime', formatTime(ms, tz));
        } else {
          const b = await loadBooking();
          const household = householdTimeContextFrom((await loadSettings()) ?? {});
          fill(
            'bookingTime',
            householdVisitTime(
              {
                startTimeMs: ms,
                timeBlockId: str(data.timeBlockId) || str(b?.timeBlockId),
                serviceId: str(data.serviceId) || str(b?.serviceId),
              },
              household,
              tz,
            ),
          );
        }
      }
    } else {
      // #1098: a night awaiting its start time (an Overnight the operator has
      // not timed yet) has no instant to format. It still has its night, and
      // the honest time is "start time to be set", never a blank or midnight.
      const b = await loadBooking();
      const night = b?.startTimePending === true ? formatRequestedDate(b.requestedDate) : null;
      if (night) {
        if (want.has('bookingDate')) fill('bookingDate', night);
        if (want.has('bookingTime')) fill('bookingTime', START_TIME_TO_BE_SET);
      }
    }
    // Invoice-origin keys (invoice.overdue) carry no timestamp; the service date
    // lives on the invoice doc as a pre-formatted string. Legacy invoice docs
    // (pre-`date` field) fall through every string, so the final fallback formats
    // the doc's createdAt Timestamp: the issue date reads sensibly in "for your
    // visit on {{bookingDate}}" copy and beats a blank.
    if (want.has('bookingDate') && !hasValue(ctx.bookingDate)) {
      const inv = await loadInvoice();
      const fromStrings =
        str(inv?.date) || str(inv?.dueDate) || str(inv?.invoiceDueDate) || str(data.invoiceDueDate);
      if (fromStrings) {
        fill('bookingDate', fromStrings);
      } else {
        const created = inv?.createdAt as { toMillis?: () => number } | null | undefined;
        if (created && typeof created.toMillis === 'function') {
          try {
            fill('bookingDate', formatInvoiceDate(created.toMillis(), await loadTimeZone()));
          } catch {
            // Malformed timestamp: leave blank, senders scrub the residual token.
          }
        }
      }
    }
  }

  if (want.has('invoiceNumber')) {
    const inv = await loadInvoice();
    fill('invoiceNumber', str(inv?.invoiceNumber));
  }
  if (want.has('amount')) {
    let amt = '';
    const minor = num(data.amountMinor);
    if (minor != null) amt = usd(minor / 100);
    if (!amt) {
      const inv = await loadInvoice();
      // #2435: a stated balance never asks for more than the total less what
      // has been applied (the stored `paidCents`), the figure the checkout
      // charges.
      const stated = num(inv?.amountDue);
      const paidCents = num(inv?.paidCents);
      const owed =
        stated !== null && stated > 0 && inv && typeof inv.amountDue === 'number'
          ? Math.min(
              stated,
              amountDueDollarsOf(inv as AmountDueDoc, paidCents !== null && Number.isInteger(paidCents) ? paidCents : null),
            )
          : stated;
      const dollars =
        owed ??
        num(inv?.total) ??
        (num(inv?.amountMinor) != null ? num(inv?.amountMinor)! / 100 : null);
      if (dollars != null) amt = usd(dollars);
    }
    fill('amount', amt);
  }
  if (want.has('dueDate')) {
    const inv = await loadInvoice();
    fill('dueDate', str(inv?.dueDate) || str(inv?.invoiceDueDate) || str(data.invoiceDueDate));
  }

  if (want.has('kinfolkName')) {
    // #2487: a stored "name" that is an address (an older portal invite named
    // the household by the address it went to) is skipped, never printed as
    // a greeting.
    const nm = (x: unknown): string => {
      const t = str(x).trim();
      return t.includes('@') ? '' : t;
    };
    let v = nm(data.recipientDisplayName);
    if (!v) v = nm((await loadInvoice())?.kinfolkName);
    if (!v) {
      const fam = await loadFamily();
      v = nm(fam?.displayName) || nm(fam?.name);
    }
    if (!v) {
      const puid = str((await loadFamily())?.primaryUid);
      if (puid) {
        const c = await loadClient(puid);
        v = nm(c?.displayName) || nm(c?.name);
      }
    }
    // Recipient-as-client fallback ONLY when the recipient IS the kinfolk
    // (kinfolk-audience keys). For business/both keys the recipient may be a
    // staff admin, whose name must never stand in for the kinfolk's.
    if (!v && audience === 'kinfolk' && recipientUid) {
      const c = await loadClient(recipientUid);
      v = nm(c?.displayName) || nm(c?.name);
    }
    fill('kinfolkName', v);
  }

  if (want.has('displayName') && recipientUid) {
    const c = await loadClient(recipientUid);
    let v = str(c?.displayName) || str(c?.name);
    if (!v) {
      const s = await loadStaff(recipientUid);
      v = str(s?.displayName) || str(s?.name);
    }
    fill('displayName', v);
  }

  if (want.has('email') && recipientUid) {
    const c = await loadClient(recipientUid);
    let v = str(c?.email);
    if (!v) v = str((await loadStaff(recipientUid))?.email);
    fill('email', v);
  }

  if (want.has('kinfolkEmail')) {
    let v = str((await loadFamily())?.email);
    if (!v) {
      const puid = str((await loadFamily())?.primaryUid);
      if (puid) v = str((await loadClient(puid))?.email);
    }
    if (!v && audience === 'kinfolk' && recipientUid) {
      v = str((await loadClient(recipientUid))?.email);
    }
    fill('kinfolkEmail', v);
  }

  if (want.has('kinName')) {
    let v = str(data.kinName) || joinNames(data.kinNames);
    // #2093: a quote's notice (its answer, or `invoice.new` sending it) names
    // the Kin on the quote, never the household's roster.
    if (!v && isQuoteNotice(key, data)) {
      v = await loadQuoteKinNames();
      if (!v) {
        // Only for a stored template from before #2093 (QUOTE_HOUSEHOLD_KIN_FIELD).
        const roster = await loadKinName();
        if (roster !== '') ctx[QUOTE_HOUSEHOLD_KIN_FIELD] = roster;
      }
    } else if (!v) {
      // #2487: a KinTale's notice names the tale's Kin, and a bill's the Kin
      // on the visits it bills, before the roster: "your invoice for Rex,
      // Biscuit's care" for a bill that is only Rex's names the wrong Kin.
      if (key.startsWith('kintale.')) v = await loadTaleKinNames();
      else if (invoiceId) v = await loadQuoteKinNames();
      if (!v) v = await loadKinName();
    }
    fill('kinName', v);
  }

  // Card-only token (see ENRICHABLE). Session first, then the envelope that
  // actually owns the field, so a `{batchId, visitId}` dispatch still finds it.
  //
  // Every source below is admin-writable, which is why `buildNotificationDetail`
  // stops asking for this token on a kinfolk-stream copy and refuses to write it
  // even when the emitter supplied it (#380). Nothing here decides that: this
  // resolves the value, the caller decides who may see it.
  if (want.has('notes')) {
    let v = str(data.notes);
    if (!v) v = str((await loadBooking())?.notes);
    if (!v) v = str((await loadBookingEnvelope())?.notes);
    fill('notes', v);
  }

  // #1381: `{{business}}` / `{{Business}}`, the settings name or "your Auntie".
  if (want.has('business') || want.has('Business')) {
    const tokens = businessTokens(await loadBusinessName('enrichTemplateData'));
    fill('business', tokens.business);
    fill('Business', tokens.Business);
  }

  return ctx;
}
