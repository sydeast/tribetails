import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapCallable } from '../lib/wrapCallable';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { resolveNonStaffKinfolkId } from '../lib/resolveNonStaffKinfolkId';
import { refuseAuntie } from '../lib/staffGate';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { TRIBETAILS_CORS } from '../lib/cors';
import { businessLabel } from '../lib/businessName';
import { approveBookingSeriesCore } from '../admin/approveBookingSeriesCore';
import { resolveDefaultAssignee, type Assignee } from '../lib/defaultAssignee';
import { kinRosterForNewVisit } from '../lib/kinRoster';
import { chooseKinEnabled } from '../lib/featureFlags';
import { guardBookingBusyConflict } from '../lib/bookingBusyConflict';
import { guardCompanyHolidayConflict } from '../lib/companyHolidayConflict';
import { assertWeeklyHoursForVisits } from '../lib/weeklyHoursRule';
import { validateResponse } from '../lib/callableResponse';
import { EnvelopeDtoSchema, readEnvelopeDto } from '../lib/portalBookingDto';
import {
  IdempotencyKeyArg,
  assertSameCaller,
  lookupIdempotentEnvelope,
  readEnvelopeVisitIds,
} from '../lib/bookingIdempotency';
import { kinCareLengthMinutes, mapServiceRates } from './getServiceCatalog';
import {
  blockWindowText,
  businessCalendarDate,
  businessTimeZone,
  businessTimeZoneIsSet,
  containmentIsInert,
  findTimeBlock,
  resolveBookingPolicy,
  visitMatchesBlock,
  type BookingPolicy,
} from '../lib/bookingTimeBlocks';

/**
 * #9 (2026-06-08): Auto-confirm repeat kinfolk. When the operator turns on
 * `business_settings/business_settings.autoConfirmRepeatKinfolk` AND the kinfolk
 * has booked before (a prior envelope exists), a new request is confirmed
 * immediately, skipping the manual Incoming-requests queue. This reuses the same
 * approve core as manageBookingSeries (creates sessions + rolls the envelope), so
 * an auto-confirmed booking is indistinguishable from an admin-approved one.
 *
 * Fail-safe: any failure (setting read, repeat check, or approve) leaves the
 * series 'requested' so it falls back to the manual queue. Never throws.
 */
async function maybeAutoConfirm(
  kinfolkId: string,
  batchId: string,
  uid: string,
  /** #1098: how many visits in this request are nights awaiting the operator's start time. */
  startTimePendingCount = 0,
): Promise<void> {
  try {
    const settingsSnap = await db().collection('business_settings').doc('business_settings').get();
    const autoConfirm = settingsSnap.data()?.autoConfirmRepeatKinfolk === true;
    if (!autoConfirm) return;

    // Repeat kinfolk = has at least one prior booking envelope (other than this one).
    const priorSnap = await db().collection(`families/${kinfolkId}/bookings`).limit(2).get();
    const isRepeat = priorSnap.docs.some((d) => d.id !== batchId);
    if (!isRepeat) return;

    // #1098: approving a night IS the operator setting its start time, which
    // nothing automatic can do. The whole request stays `requested` in the
    // manual queue (half-confirming it would tell the household some of it is
    // booked), and the skip is named so it is findable rather than inferred.
    if (startTimePendingCount > 0) {
      logEvent({
        severity: 'info', function: 'requestBooking', event: 'booking.autoConfirm.skipped.startTimePending',
        uid, extra: { kinfolkId, batchId, startTimePendingCount },
      });
      return;
    }

    const r = await approveBookingSeriesCore({ kinfolkId, batchId, actorUid: uid, actorRole: 'SYSTEM' });
    logEvent({
      severity: 'info', function: 'requestBooking', event: 'portal.booking.autoConfirmed',
      uid, extra: { kinfolkId, batchId, sessionsCreated: r.sessionsCreated, failedVisits: r.failedVisits },
    });
  } catch (err) {
    // Fail-safe: leave the booking in the manual queue rather than dropping it.
    logEvent({
      severity: 'warn', function: 'requestBooking', event: 'autoConfirm.failed',
      uid, extra: { kinfolkId, batchId }, errorMessage: (err as Error)?.message,
    });
  }
}

/** Single-visit (legacy) shape, kept for backward compat. */
const LegacyArgs = z.object({
  kinfolkId: z.string().optional(),
  /** #644. See `lib/bookingIdempotency.ts`; absent means today's behaviour. */
  idempotencyKey: IdempotencyKeyArg,
  serviceType: z.string().min(1),
  title: z.string().optional(),
  startTimeMs: z.number().int().positive(),
  endTimeMs: z.number().int().positive().nullable().optional(),
  kinIds: z.array(z.string()).optional(),
  notes: z.string().max(1000).optional(),
});

/**
 * Multi-visit (new wizard) shape.
 *
 * A VISIT CARRIES NO ADDRESS, and never will. Operator ruling, 2026-08-04:
 * addresses come from the household. `optimizeRoute.ts` and every navigation
 * affordance already read `serviceAddress` / `homeAddress` / `address` off the
 * household doc and nothing else, so a per-visit place field was an override
 * for an address the booking is not the authority on.
 *
 * This schema is deliberately NOT `.strict()`, which is what makes the removal
 * safe to deploy ahead of the clients: a cached wizard that still sends
 * `location` has the key stripped by zod rather than being refused.
 */
/**
 * #1098: the night asked for, as a business-local calendar date. Shape only;
 * whether it is a real date, and not already past, is checked in the handler.
 */
const RequestedDateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const VisitArgs = z.object({
  /**
   * #1098: OPTIONAL. Required for every KinCare except one the operator set to
   * "book at a start time" (an Overnight): that one is requested as a NIGHT
   * (`date`), and the operator sets its start when approving. A stale client
   * that still sends a time for it has the time discarded and its business
   * date kept. Enforced per visit in the handler, not here, because which rule
   * applies depends on the business's settings.
   */
  startTimeMs: z.number().int().positive().optional(),
  /** #1098: the requested night for a "book at a start time" KinCare. Ignored on every other KinCare. */
  date: RequestedDateArg.optional(),
  endTimeMs: z.number().int().positive().nullable().optional(),
  serviceId: z.string().min(1),
  serviceName: z.string().min(1).max(120),
  priceCents: z.number().int().nonnegative().nullable().optional(),
  /**
   * Time-block booking (operator requirement 2026-08-24): the NAMED window this
   * visit was asked for, from `business_settings.timeBlocks`.
   *
   * It is the mode marker as well as the value: present means "this visit was
   * chosen by block", absent means "this visit was chosen by clock", and
   * `assertVisitBookingMode` below decides whether this business allows the one
   * that was used. The id is never trusted — it is looked up in the resolved
   * policy, and a visit whose start does not fall inside that window is
   * refused, so a client cannot send an arbitrary time under a block's name.
   *
   * Optional rather than nullable here so a client built before this field
   * existed parses unchanged. See `ExportedVisitArgs` for why the GENERATED
   * shape spells it the other way round.
   */
  timeBlockId: z.string().min(1).max(80).optional(),
});

/**
 * HOW the booking is meant to be billed, recorded as the operator's stated
 * intent, NOT as an instruction this callable acts on.
 *
 * The enum has exactly one member because the wizard's Review step offers
 * exactly one choice: "New Invoice". A second member would be a branch nothing
 * can produce, nothing has tested, and no reader could tell was real. Adding
 * one is a schema change AND a UI change, together.
 *
 * Nothing here raises an invoice. This system has no path that turns an
 * approved booking into an invoice automatically: invoices are created by
 * `createInvoice` and the completed sessions are attached with
 * `linkInvoiceSessions`. Persisting the preference is what lets that later step
 * know what was promised, and the wizard's own copy says so rather than
 * claiming an invoice appears on its own.
 */
const BillingArgs = z
  .object({
    mode: z.enum(['new-invoice']),
  })
  .optional();

/**
 * What the household is told, and how much of it.
 *
 * Both default FALSE, per the mock, which shows both with a red cross:
 * "Email confirmation: Won't send" and "Time visibility: Time windows".
 *
 *   emailConfirmation  send the household a confirmation email for this
 *                      booking. Off means the operator is telling them another
 *                      way.
 *   timeVisibility     RETIRED (#1863). Accepted so an older app's payload is
 *                      not refused, and never stored: what a household sees is
 *                      the business's one Time Blocks | Exact times mode, the
 *                      operator ruling of 2026-11-12. It was stored and never
 *                      read before that.
 *
 * Optional as a whole: an absent object means both false, so a legacy payload
 * and an explicit `{ emailConfirmation: false, timeVisibility: false }` persist
 * identically. Neither field is optional WITHIN the object: a half-specified
 * preference is a caller bug, and defaulting one of two booleans silently is
 * how a household gets an email nobody chose to send.
 */
const CommunicationArgs = z
  .object({
    emailConfirmation: z.boolean(),
    timeVisibility: z.boolean().optional(),
  })
  .optional();

const MultiArgs = z.object({
  kinfolkId: z.string().optional(),
  /** #644. See `lib/bookingIdempotency.ts`; absent means today's behaviour. */
  idempotencyKey: IdempotencyKeyArg,
  kinIds: z.array(z.string()).optional(),
  notes: z.string().max(1000).optional(),
  pattern: z.enum(['individual', 'weekly']).optional(),
  weeklyDays: z.array(z.number().int().min(0).max(6)).optional(),
  visits: z.array(VisitArgs).min(1),
  billing: BillingArgs,
  communication: CommunicationArgs,
});

/**
 * ADR-0003's requestBooking decision: COLLAPSE, not union.
 *
 * The registry (`scripts/contracts/registry.ts`) models one `args` schema per
 * callable, and `readModel.ts` refuses anything whose root is not a single
 * `z.object` (a `z.union` hits its `default` case and throws naming the
 * construct). `MultiArgs` and `LegacyArgs` above are genuinely two different
 * shapes, kept exactly as they are: this handler still dispatches on
 * `Array.isArray(data.visits)` and parses through whichever one matches,
 * UNCHANGED by anything below.
 *
 * `Args` here is a THIRD, separate schema: the superset of both, used ONLY by
 * the registry for contract generation, never for parsing. Checked against
 * what actually calls this callable (`mytribe/web/src/api/bookingApi.ts`,
 * the kinfolk portal's only caller): every live request is `MultiArgs`
 * shaped. Nothing sends the legacy single-visit shape today; `LegacyArgs`
 * is dead-letter back-compat for whatever cached client or webhook still
 * might. A union would document a live fork that does not exist; a superset
 * documents the one shape clients actually build while still typing the
 * legacy fields for the caller that needs them.
 *
 * SAFETY PROPERTY: every payload `Args` can produce also parses under
 * `MultiArgs` or `LegacyArgs`. Two fields are deliberately narrower here than
 * the branch schemas allow, because `readModel.ts` refuses a field that is
 * both `.nullable()` and `.optional()` (Kotlin's one `T?` cannot tell "key
 * omitted" from "key sent null", and on a PATCH those differ). Neither
 * branch here is a patch -- this is a create, so "omitted" and "sent null"
 * already mean the same thing to the handler -- so narrowing the GENERATED
 * shape to one of the two costs nothing real:
 *   - `visits[].endTimeMs` / `priceCents` / `timeBlockId`: always-present,
 *     nullable (the generated client always sends the key, `null` when there is
 *     no value), never omitted.
 *   - the legacy flat `endTimeMs`: optional, never asserted `null` (a
 *     generated legacy caller either has an end time or leaves the key out).
 */
const ExportedVisitArgs = z
  .object({
    /**
     * #1098: omitted for a KinCare the operator set to "book at a start time"
     * (send `date` instead); required for every other KinCare.
     */
    startTimeMs: z.number().int().positive().optional(),
    /**
     * #1098: the requested night (`YYYY-MM-DD`, business-local) for a "book at
     * a start time" KinCare. Omitted for every other KinCare.
     */
    date: RequestedDateArg.optional(),
    endTimeMs: z.number().int().positive().nullable(),
    serviceId: z.string().min(1),
    serviceName: z.string().min(1).max(120),
    priceCents: z.number().int().nonnegative().nullable(),
    /** The named window this visit was booked in, or null when it was booked by clock. */
    timeBlockId: z.string().min(1).max(80).nullable(),
  })
  .strict();

export const Args = z
  .object({
    kinfolkId: z.string().optional(),
    /**
     * #644: the caller-minted booking id that makes a retry safe. Optional on
     * BOTH branch schemas above, so a generated client that omits it still
     * parses -- which is what lets the four clients adopt it one at a time.
     */
    idempotencyKey: IdempotencyKeyArg,
    kinIds: z.array(z.string()).optional(),
    notes: z.string().max(1000).optional(),
    pattern: z.enum(['individual', 'weekly']).optional(),
    weeklyDays: z.array(z.number().int().min(0).max(6)).optional(),
    /** Multi-visit (preferred) shape. Present <=> this is a multi-visit request. */
    visits: z.array(ExportedVisitArgs).optional(),
    billing: BillingArgs,
    communication: CommunicationArgs,
    /** Legacy single-visit shape. See the header above: no live caller sends this today. */
    serviceType: z.string().min(1).optional(),
    title: z.string().optional(),
    startTimeMs: z.number().int().positive().optional(),
    endTimeMs: z.number().int().positive().optional(),
  })
  .strict();

/** The billing preference as persisted. `null` when the caller stated none. */
export type BookingBilling = { mode: 'new-invoice' } | null;

/** The communication preference as persisted. Always concrete, never null. */
export interface BookingCommunication {
  emailConfirmation: boolean;
}

/** Both preferences default to the mock's OFF, so an absent object is not an absent decision. */
export const COMMUNICATION_DEFAULT: BookingCommunication = {
  emailConfirmation: false,
};

/**
 * Both write paths (multi and legacy) return the identical shape, and both
 * always set `bookingId` -- the interface this replaced marked it optional,
 * but nothing on this file has ever returned without it, so the schema below
 * describes what actually ships rather than carrying a `?` no caller needs.
 */
export const Result = z
  .object({
    /** The envelope id (parent `bookings/{batchId}` doc). */
    batchId: z.string().min(1),
    /**
     * Legacy multi-id alias. In the envelope model this is `[batchId]`, callers
     * that grouped by the returned ids now get the single envelope id.
     */
    bookingIds: z.array(z.string().min(1)).min(1),
    /** Legacy single-id alias, always `batchId` today. */
    bookingId: z.string().min(1),
    /**
     * #1281: the envelope as stored, read back after the write (or, on a
     * replayed key, as the first attempt stored it), in exactly the shape
     * `getMyBookings` lists it. A client writes it into its bookings cache so
     * the household sees the booking the moment Create Booking resolves,
     * instead of a pre-save "No upcoming bookings" until a refetch lands.
     * Null when the read-back failed: the booking still committed, and the
     * client falls back to refetching the list.
     */
    envelope: EnvelopeDtoSchema.nullable(),
  })
  .strict();
/**
 * #1281: every reply this callable sends, the first attempt and every replay
 * of its key alike. Reading back AFTER `maybeAutoConfirm` is deliberate: an
 * auto-confirmed booking is returned confirmed, which is what the list will
 * say on its next read.
 */
async function replyWith(kinfolkId: string, batchId: string): Promise<z.infer<typeof Result>> {
  const envelope = await readEnvelopeDto(db(), kinfolkId, batchId);
  return validateResponse('requestBooking', Result, { batchId, bookingIds: [batchId], bookingId: batchId, envelope });
}

/** Normalized per-visit input the envelope writer consumes. */
export interface NormalizedVisit {
  /** Null only on a visit awaiting its start time (#1098); see `requestedDate`. */
  startTimeMs: number | null;
  endTimeMs: number | null;
  /**
   * #1098: the night asked for, business-local `YYYY-MM-DD`, on a visit whose
   * start the operator sets on approval. Present (non-null) exactly when
   * `startTimeMs` is null. Optional here for the same reason as `timeBlockId`:
   * `admin/createMultiDateBookingRequest.ts` builds timed visits only.
   */
  requestedDate?: string | null;
  serviceId: string | null;
  serviceName: string | null;
  priceCents: number | null;
  title: string | null;
  /**
   * Time-block booking: the window this visit was asked for, resolved and
   * verified server-side, or null when it was booked by clock.
   *
   * OPTIONAL ON THIS INTERFACE, not on the stored document. `writeEnvelope` has
   * a second caller — `admin/createMultiDateBookingRequest.ts`, where an
   * operator is picking real times on the office's own calendar and there is no
   * block to name — and making these required would have forced a field into a
   * builder that has no value for it. `writeEnvelope` persists an explicit
   * `null` either way, so a reader never has to tell "absent" from "by clock".
   */
  timeBlockId?: string | null;
  /** The block's label AS IT WAS WHEN BOOKED, so an admin sees the name the household picked even if it is later renamed. */
  timeBlockLabel?: string | null;
}

/** One catalog entry as the write path needs it: the canonical label and the price it carries. */
export interface ServicePriceEntry {
  name: string | null;
  priceCents: number | null;
}

/** serviceId -> canonical name + price. Built once per request; see {@link loadServicePriceBook}. */
export type ServicePriceBook = ReadonlyMap<string, ServicePriceEntry>;

/**
 * #546, server half: THE SAME CATALOG THE WIZARD PRICED FROM.
 *
 * `resolveService` used to read `base_services/{serviceId}` and nothing else.
 * But `getServiceCatalog` — the callable the wizard's duration cards are built
 * from — resolves `business_settings.serviceRates` FIRST and only falls back to
 * `base_services`, and this business's real catalog lives in `serviceRates`
 * (keys like `30Minute`, values "25"). So every booking a household made from
 * the real catalog looked its serviceId up in a collection that has never held
 * it, logged `service.resolve.miss`, and persisted `priceCents: null`.
 *
 * That is why fixing #546's estimate is not a client-only job: the number the
 * wizard now shows would have had no persisted counterpart at all. This reader
 * is `getServiceCatalog`'s FIRST source, resolved once for the whole request —
 * `resolveService` still falls back to the `base_services` document when the
 * rates map does not carry the id, which is `getServiceCatalog`'s second
 * source and the behaviour every existing caller already had.
 *
 * Read once per request rather than once per visit: a booking may now name
 * several different KinCares (#541), and each used to cost its own read.
 */
export async function loadServicePriceBook(): Promise<ServicePriceBook> {
  const book = new Map<string, ServicePriceEntry>();
  try {
    const settingsSnap = await db().collection('business_settings').doc('business_settings').get();
    for (const s of mapServiceRates(settingsSnap.data()?.serviceRates)) {
      book.set(s.id, { name: s.name, priceCents: s.priceCents ?? null });
    }
  } catch (err) {
    // A settings read that fails must not take the booking down with it: the
    // per-service `base_services` fallback below still resolves, exactly as it
    // did before this book existed.
    logEvent({
      severity: 'warn',
      function: 'requestBooking',
      event: 'serviceRates.read.failed',
      errorMessage: (err as Error)?.message,
    });
  }
  return book;
}

/**
 * NOTE-56: resolve `serviceName` + `priceCents` SERVER-SIDE from the canonical
 * catalog. A kinfolk client must never be trusted to supply its own price (it
 * could send `priceCents: 0`) or an arbitrary service label. When the serviceId
 * resolves, the catalog value wins; the client-supplied `priceCents` is ignored
 * entirely.
 *
 * Sources, in `getServiceCatalog`'s own order: the `serviceRates` book first
 * (#546), then the `base_services/{serviceId}` document.
 *
 * When the serviceId is absent or in neither source we set `priceCents = null`
 * and let pricing be resolved downstream at invoice time, rather than persist a
 * client-asserted amount. The client `serviceName` is used only as a display
 * fallback label when the catalog has no entry.
 *
 * `book` is optional so a caller resolving ONE visit does not have to arrange
 * the read itself; both live callers pass a book loaded once per request.
 */
export async function resolveService(
  serviceId: string | null,
  clientServiceName: string | null,
  book?: ServicePriceBook,
): Promise<{ serviceName: string | null; priceCents: number | null }> {
  if (!serviceId) {
    return { serviceName: clientServiceName, priceCents: null };
  }
  const fromRates = (book ?? (await loadServicePriceBook())).get(serviceId);
  if (fromRates) {
    const ratesName = fromRates.name !== null && fromRates.name.length > 0 ? fromRates.name : clientServiceName;
    return { serviceName: ratesName, priceCents: fromRates.priceCents };
  }
  const snap = await db().collection('base_services').doc(serviceId).get();
  const data = snap.data() as Record<string, unknown> | undefined;
  if (!data) {
    // Unknown serviceId -> do NOT trust a client price. Resolve at invoice time.
    logEvent({
      severity: 'warn',
      function: 'requestBooking',
      event: 'service.resolve.miss',
      extra: { serviceId },
    });
    return { serviceName: clientServiceName, priceCents: null };
  }
  const canonicalName = typeof data['name'] === 'string' && (data['name'] as string).length > 0
    ? (data['name'] as string)
    : clientServiceName;
  const rawPrice = data['priceCents'];
  const priceCents =
    typeof rawPrice === 'number' && isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : null;
  return { serviceName: canonicalName, priceCents };
}

/**
 * #541 / #543, server half: a booking day may carry SEVERAL KinCares, and two
 * of them may share a duration. What it may never carry is the same duration at
 * the same instant twice — that is not two visits, it is one visit asked for
 * twice, and it would put two identical `kinCares` docs in front of an Auntie
 * with nothing to tell them apart.
 *
 * Deliberately NOT an overlap rule. A 60-minute KinCare starting half an hour
 * into a 30-minute one is a scheduling question for the human who vets the
 * request (every envelope lands 'requested'), not something this callable gets
 * to decide on their behalf. Exact duplicates are the only case where refusing
 * cannot be wrong.
 */
export function duplicateVisitKey(
  visits: ReadonlyArray<{
    startTimeMs: number | null;
    serviceId: string;
    timeBlockId?: string | null | undefined;
    /** #1098: set on a visit awaiting its start time, and then the whole of its WHEN. */
    requestedDate?: string | null | undefined;
  }>,
  /** `business_settings.timeZone`. Required, never defaulted: keying block dates in a silently-assumed zone is the bug. */
  timeZone: string,
): string | null {
  const seen = new Set<string>();
  for (const v of visits) {
    // #1098: a night awaiting its start time has no instant and no block. Its
    // identity is (KinCare, night): the same Overnight twice on one night is
    // one visit asked for twice, and two nights are two visits.
    if (typeof v.requestedDate === 'string' && v.requestedDate.length > 0) {
      const key = `${v.serviceId}@date:${v.requestedDate}`;
      if (seen.has(key)) return key;
      seen.add(key);
      continue;
    }
    if (v.startTimeMs == null) continue;
    // Time-block booking: in block mode EVERY visit in a block starts at that
    // block's first minute, so keying on the instant would refuse "a 30 minute
    // and a 60 minute, both in the Midday block" — which is exactly the
    // several-KinCares-a-day case #541/#543 built. Worse, the message would
    // tell a household to "change one of the times" next to a picker that has
    // no times in it.
    //
    // #597: dropping the instant entirely dropped the DAY with it, and a
    // household picking Sep 4, Sep 5 and Sep 6 in the Midday block was told it
    // had asked for the same visit three times — which broke Pattern = Dates
    // (#547) and weekly recurring the moment block mode was on. The identity of
    // a block-mode visit is (date, KinCare, block): what is refused is the SAME
    // KinCare in the SAME block ON THE SAME DAY, which is still one visit asked
    // for twice, and nothing else is.
    //
    // The date is the BUSINESS's calendar date, not the instant and not the
    // device's day — see `businessCalendarDate`, including what it does when the
    // stored zone is unusable. The block id is trimmed here for the same reason
    // `assertVisitBookingMode` trims it: " midday " and "midday" are one block,
    // and a stray space must not walk a duplicate past this check.
    const blockId = typeof v.timeBlockId === 'string' ? v.timeBlockId.trim() : '';
    const when =
      blockId.length > 0
        ? `${businessCalendarDate(v.startTimeMs, timeZone)}@block:${blockId}`
        : `${v.startTimeMs}`;
    const key = `${v.serviceId}@${when}`;
    if (seen.has(key)) return key;
    seen.add(key);
  }
  return null;
}

/** Which duplicate rule tripped, so the refusal can name a control the household actually has. */
function duplicateVisitMessage(key: string): string {
  if (key.includes('@date:')) {
    return 'The same KinCare is in this request twice for the same night. Remove one, or move it to another night.';
  }
  return key.includes('@block:')
    ? 'Two KinCares in this request are the same duration in the same time block on the same day. Remove one, or move it to another block.'
    : 'Two KinCares in this request have the same duration at the same time. Change one of the times.';
}

/**
 * Time-block booking: the policy this request is judged against, plus the zone
 * its windows are stated in.
 *
 * Read through `resolveBookingPolicy` — the SAME decoder `getBookingPolicy`
 * serves the portal from — so the wizard cannot be offered a control this
 * validator refuses. Validating against the raw `business_settings` fields
 * instead is the one bug this design can produce by accident, so the raw fields
 * are never read here at all.
 *
 * A failed settings read falls back to the resolver's own defaults (specific
 * time allowed, no blocks), which is the pre-time-block behaviour exactly: a
 * Firestore blip must not start refusing every booking in the business.
 *
 * #1093: also hands back the raw `serviceDurations` map from the same read,
 * for {@link kinCareEndTimeMs}. It is not part of the policy and judges nothing.
 */
export async function loadBookingPolicy(): Promise<{
  policy: BookingPolicy;
  timeZone: string;
  serviceDurations: unknown;
  /** The settings document for the weekly-hours rule (#1382); null when the read failed, which fails open. */
  settings: Record<string, unknown> | null;
}> {
  let raw: unknown = {};
  let readFailed = false;
  try {
    const snap = await db().collection('business_settings').doc('business_settings').get();
    raw = snap.data() ?? {};
  } catch (err) {
    readFailed = true;
    logEvent({
      severity: 'warn',
      function: 'requestBooking',
      event: 'bookingPolicy.read.failed',
      errorMessage: (err as Error)?.message,
    });
  }
  const policy = resolveBookingPolicy(raw).policy;
  const timeZone = businessTimeZone(raw);

  // #1109: a missing zone is no longer a silent UTC. It resolves to the ruled
  // America/Chicago, the same default both admin apps carry, and says so here
  // so a log search finds a business that has never picked one.
  if (!businessTimeZoneIsSet(raw)) {
    logEvent({
      severity: 'warn',
      function: 'requestBooking',
      event: 'business.timezone.missing',
      errorMessage: `business_settings.timeZone is blank or not a usable IANA zone, so ${timeZone} is being used.`,
      extra: { timeZone },
    });
  }

  // #596, the wider half: `visitMatchesBlock` fails open on a zone it cannot
  // read, which is deliberate and stays — but a business taking block bookings
  // with no usable `timeZone` has rule 4 of `assertVisitBookingMode` switched
  // off for EVERY block, and that is an enforcement control not running rather
  // than a household-side unknown. It gets a named line at the enforcement
  // point, so it shows up in a log search instead of being inferred from
  // bookings that should have been refused. Deliberately NOT also logged in
  // `getBookingPolicy`: that callable enforces nothing, runs on every wizard
  // open, and would only bury this one under its own copies.
  if (containmentIsInert(policy, timeZone)) {
    logEvent({
      severity: 'error',
      function: 'requestBooking',
      event: 'timeblock.containment.inert',
      errorMessage:
        'business_settings.timeZone is blank or not a usable IANA zone, so time-block containment is not being checked on any block.',
      extra: { timeZone, blockCount: policy.timeBlocks.length },
    });
  }

  return {
    policy,
    timeZone,
    serviceDurations: (raw as Record<string, unknown>)['serviceDurations'],
    settings: readFailed ? null : (raw as Record<string, unknown>),
  };
}

/**
 * #1093: a timed visit's END, worked out on the server.
 *
 * The portal sends every visit with `endTimeMs: null`, and with no end the busy
 * and holiday guards could only check a visit's first instant: a two-hour visit
 * at 10:00 sailed past an 11:00 busy block. The KinCare's own length
 * (`kinCareLengthMinutes`, the number the wizard shows) gives every visit its
 * real window, and that window is what is guarded AND stored, so approval
 * re-checks the same one and the session it creates has a real duration.
 *
 * The length wins over an end the client sent: a client-chosen end is a way to
 * shrink the window under a busy block. A KinCare with no length the server can
 * read keeps the client's end, or none (the guards then check its start, as
 * before).
 */
export function kinCareEndTimeMs(
  startTimeMs: number,
  serviceId: string | null | undefined,
  clientEndTimeMs: number | null | undefined,
  serviceDurations: unknown,
): number | null {
  const minutes = serviceId ? kinCareLengthMinutes(serviceId, serviceDurations) : null;
  if (minutes != null) return startTimeMs + minutes * 60_000;
  return clientEndTimeMs ?? null;
}

/** One multi-visit request entry, as `VisitArgs` parsed it. */
type ParsedVisit = z.infer<typeof VisitArgs>;

/**
 * #1098: what the server decided a visit's WHEN is, before anything else runs.
 *
 *   timed    the household picked the start (every KinCare but a flagged one).
 *   pending  a KinCare the operator set to "book at a start time" (an
 *            Overnight): the household asked for a NIGHT, and the operator
 *            sets the start when approving, because they finish the evening's
 *            other visits first.
 */
export type PlannedVisit =
  | (ParsedVisit & { kind: 'timed'; startTimeMs: number })
  | (ParsedVisit & { kind: 'pending'; requestedDate: string });

/** `YYYY-MM-DD` that is a real calendar date (`2026-02-31` is not). */
function isRealCalendarDate(dateIso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!m) return false;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === dateIso;
}

/**
 * #1098: sorts one visit into timed or pending, and refuses what is neither.
 *
 * A FLAGGED KinCare (`policy.startTimeServiceIds`) is always pending. Its night
 * is `date` when sent. A client built before #1098 sends a clock time instead;
 * that time is the household picking the start, which is exactly what this
 * change takes away, so it is DISCARDED and only its business-zone date kept.
 * Neither means there is no night to ask for, and it is refused. A night
 * already past in the business zone is refused; tonight is fine.
 *
 * Every OTHER KinCare needs `startTimeMs` exactly as before, and a `date` sent
 * with it is ignored.
 */
export function planVisit(
  visit: ParsedVisit,
  policy: BookingPolicy,
  timeZone: string,
  nowMs: number,
  businessName = '',
): PlannedVisit {
  if (policy.startTimeServiceIds.includes(visit.serviceId)) {
    const requestedDate =
      visit.date ?? (visit.startTimeMs != null ? businessCalendarDate(visit.startTimeMs, timeZone) : null);
    if (requestedDate === null) {
      throw new HttpsError(
        'invalid-argument',
        `Choose a night for the ${visit.serviceName}. ${businessLabel(businessName, { capital: true })} sets the start time when your request is approved.`,
      );
    }
    if (!isRealCalendarDate(requestedDate)) {
      throw new HttpsError('invalid-argument', `${requestedDate} is not a date. Choose the night again.`);
    }
    if (requestedDate < businessCalendarDate(nowMs, timeZone)) {
      throw new HttpsError('invalid-argument', `The night for the ${visit.serviceName} has already passed. Choose tonight or a later night.`);
    }
    return { ...visit, kind: 'pending', requestedDate, startTimeMs: undefined, endTimeMs: null, timeBlockId: undefined };
  }
  if (visit.startTimeMs == null) {
    throw new HttpsError('invalid-argument', `Choose a time for the ${visit.serviceName}.`);
  }
  return { ...visit, kind: 'timed', startTimeMs: visit.startTimeMs };
}

/** What the server decided one visit's WHEN actually is. Persisted on the visit. */
export interface ResolvedVisitBlock {
  timeBlockId: string | null;
  timeBlockLabel: string | null;
}

/**
 * Is this visit's WHEN something this business allows, and is the block real?
 *
 * Throws `invalid-argument` and returns the verified block otherwise. THIS IS
 * THE REFUSAL PATH the whole feature turns on: a client that sends an arbitrary
 * clock time while the business only allows block booking is refused, not
 * trusted, and so is a client that names a block that does not exist, is not
 * active, or does not contain the time it sent.
 *
 * Four rules, in the order a reader should think about them:
 *
 *  1. NO BLOCK NAMED + specific-time not allowed -> refused. This is the
 *     operator's requirement enforced: "kinfolk book within time blocks, not at
 *     a specific set time".
 *  2. BLOCK NAMED + block booking not allowed -> refused. Symmetry matters:
 *     an operator who turned blocks off should not keep receiving them from a
 *     stale client.
 *  3. BLOCK NAMED but unknown to the policy -> refused. `findTimeBlock` searches
 *     the RESOLVED list, which already dropped inactive and unreadable rows, so
 *     "not active" and "not a block" refuse identically and for one reason.
 *  4. BLOCK NAMED and real, but `startTimeMs` falls outside its window ->
 *     refused. Containment is checked on the BUSINESS's wall clock; when the
 *     stored ZONE is unusable the check is skipped (see `visitMatchesBlock`)
 *     rather than guessed at, and rules 1-3 still stand. A block whose OWN
 *     times are unreadable is the other way round and refuses (#596): the
 *     server wrote those strings, so that is a bug here, not missing operator
 *     configuration, and it must never read as a "cannot tell".
 */
export function assertVisitBookingMode(
  visit: { startTimeMs: number; timeBlockId?: string | null | undefined; serviceId?: string | undefined },
  policy: BookingPolicy,
  timeZone: string,
): ResolvedVisitBlock {
  const namedId = typeof visit.timeBlockId === 'string' ? visit.timeBlockId.trim() : '';

  if (namedId.length === 0) {
    // #1092: a KinCare the operator set to "book at a start time" is the one
    // exception to rule 1. The legacy single-visit shape carries no serviceId,
    // so it never gets this exemption.
    const booksAtStartTime = visit.serviceId !== undefined && policy.startTimeServiceIds.includes(visit.serviceId);
    if (!policy.allowSpecificTimeBooking && !booksAtStartTime) {
      throw new HttpsError(
        'invalid-argument',
        'This business takes bookings inside its time blocks. Choose a time block for every KinCare.',
      );
    }
    return { timeBlockId: null, timeBlockLabel: null };
  }

  if (!policy.allowTimeBlockBooking) {
    throw new HttpsError(
      'invalid-argument',
      'This business is not taking time-block bookings right now. Choose a specific time for every KinCare.',
    );
  }

  const block = findTimeBlock(policy, namedId);
  if (block === null) {
    throw new HttpsError(
      'invalid-argument',
      'That time block is no longer available. Reload the booking wizard and pick one of the current blocks.',
    );
  }

  const match = visitMatchesBlock(visit.startTimeMs, block, timeZone);
  if (match === 'outside') {
    throw new HttpsError(
      'invalid-argument',
      // #1863: the household reads a block as its window, 12-hour (#1828), never `11:00-15:00`.
      `That time is outside ${blockWindowText(block)}. Pick the block again.`,
    );
  }
  // #596: a block whose OWN times will not parse is a server-side defect, not a
  // household-side unknown, so it refuses rather than falling open the way an
  // unusable ZONE does. It should be unreachable — `parseTimeBlockRow` re-parses
  // what it emits — and if it ever fires, the alternative is accepting a visit
  // under the name of a window nothing can check it against.
  if (match === 'block-unreadable') {
    logEvent({
      severity: 'error',
      function: 'requestBooking',
      event: 'timeblock.block.unreadable',
      errorMessage: `Time block ${block.id} has unreadable times ${block.startTime}-${block.endTime}.`,
      extra: { timeBlockId: block.id, startTime: block.startTime, endTime: block.endTime },
    });
    throw new HttpsError(
      'invalid-argument',
      `Something is wrong with the ${block.label} block on our side, so it cannot be booked right now. Pick another block.`,
    );
  }

  return { timeBlockId: block.id, timeBlockLabel: block.label };
}

/**
 * Sanity bound on one request. The wizard's own weekly cap is 26
 * (MAX_RECURRING_VISITS) but the Individual pattern has no such ceiling —
 * dates x KinCares can be arbitrarily large — and `writeEnvelope` puts every
 * visit in ONE Firestore transaction, which has a hard 500-write limit. 200
 * leaves generous room under it for the envelope doc and any future per-visit
 * write, while being far more than a household plans by hand.
 */
export const MAX_VISITS_PER_REQUEST = 200;

/**
 * Writes one parent envelope `families/{kinfolkId}/bookings/{batchId}` plus one
 * `kinCares/{visitId}` per visit inside a single transaction. Envelope-level
 * fields are rolled up from the visit list.
 */
export async function writeEnvelope(opts: {
  kinfolkId: string;
  uid: string;
  batchId: string;
  pattern: 'individual' | 'weekly';
  weeklyDays: number[] | null;
  /**
   * The Kin the caller NAMED. They are kept only when the choose-Kin flag is
   * on for `uid`; otherwise, and when none is named, the visit covers the
   * whole household, materialized into the concrete roster below. It is never
   * persisted as `[]`.
   */
  kinIds: string[];
  notes: string | null;
  /**
   * #1579 / #1626: the office's own note on a request it books for a
   * household (the admin wizard's "Private notes"). It is NOT the envelope's
   * `notes`: the portal shows those to the household (`getBookingNotes`
   * `bookingNote`, `portalBookingDto`), and an active member can read the
   * envelope doc directly. It is written to each visit's staff-only
   * `internalNotes` thread instead, the path `firestore.rules` gives staff
   * alone, so it is on the visit from the moment the request exists and is
   * still there once the visit is approved. Never set by `requestBooking`.
   */
  staffNotes?: { body: string; authorUid: string; authorRole: 'admin' | 'auntie' } | null;
  visits: NormalizedVisit[];
  /** Default-assignee (2026-07-02): the Auntie every new visit starts assigned to. */
  assignee: Assignee | null;
  /** Stated billing intent, or null when the caller stated none. */
  billing?: BookingBilling;
  /** Stated communication preference. Absent means both false, never "unknown". */
  communication?: BookingCommunication;
}): Promise<{ batchId: string; visitIds: string[]; deduped: boolean }> {
  const { kinfolkId, uid, batchId, pattern, weeklyDays, kinIds, notes, visits, assignee } = opts;
  // Resolved HERE rather than at each call site, so every writer, portal and
  // admin, persists the same concrete pair. A missing preference is a decision
  // (the mock's default is off for both), not an unknown to leave undefined for
  // a reader to guess at.
  const billing = opts.billing ?? null;
  const communication = opts.communication ?? COMMUNICATION_DEFAULT;
  const firestore = db();
  const parentRef = firestore.doc(`families/${kinfolkId}/bookings/${batchId}`);

  // Roll envelope fields from the visits. #1098: only from visits that HAVE a
  // start instant. A night awaiting its start time has none, and an envelope of
  // nights alone carries null here until the approval sets their times (which
  // rolls these again; see `approveBookingSeriesCore`).
  const startMsList = visits.map((v) => v.startTimeMs).filter((ms): ms is number => ms != null);
  const firstStartMs = startMsList.length > 0 ? Math.min(...startMsList) : null;
  const lastStartMs = startMsList.length > 0 ? Math.max(...startMsList) : null;
  const serviceIds = new Set(visits.map((v) => v.serviceId ?? null));
  const serviceNames = new Set(visits.map((v) => v.serviceName ?? null));
  const homogeneousServiceId = serviceIds.size === 1 ? [...serviceIds][0] : null;
  const homogeneousServiceName = serviceNames.size === 1 ? [...serviceNames][0] : null;
  // Every visit covers every Kin (operator ruling 2026-11-12): the household's
  // whole active roster is stored, whatever the caller named, unless the
  // choose-Kin flag is on for this caller, when the Kin they named are kept.
  // Either way the concrete roster is what lands, never the literal `[]` that
  // left every reader downstream with nothing to name. See kinRoster.ts for the
  // ruling and for the roster-drift consequence this freeze-at-write accepts.
  //
  // Resolved once for the whole envelope (every visit here shares the same
  // kinIds today) and stamped on the envelope AND each visit, rather than the
  // `kinNames: []` that used to leave the portal saying "your kin" and
  // Android's Schedule with no Pets line at all.
  const { kinIds: kinIdUnion, kinNames } = await kinRosterForNewVisit(kinfolkId, kinIds, {
    chooseKin: await chooseKinEnabled(uid),
  });
  const visitIds: string[] = [];
  let storedEnvelope: Record<string, unknown> | undefined;
  await firestore.runTransaction(async (tx) => {
    // Reset per attempt: Firestore re-runs this callback on contention, and the
    // ids are minted inside it. Before the read below there was nothing to
    // contend on and the array could only be filled once; now that this
    // transaction reads, a re-run would otherwise return the previous attempt's
    // ids appended to this one's.
    visitIds.length = 0;
    storedEnvelope = undefined;

    // #644: THE DEDUPE, and the reason it lives inside the transaction rather
    // than in a check-then-write before it. Two attempts at one submission can
    // be in flight at once (the automatic retry racing a request that was slow
    // rather than dropped); a read outside the transaction lets both see
    // "absent" and both write. Firestore aborts the loser here instead.
    //
    // Reached at all only when the caller supplied an idempotencyKey — without
    // one the batchId is freshly minted per call and this read always misses,
    // which is exactly the pre-#644 behaviour.
    const existing = await tx.get(parentRef);
    if (existing.exists) {
      const data = existing.data() ?? {};
      assertSameCaller(data, uid);
      storedEnvelope = data;
      return;
    }

    // Minted BEFORE the envelope write so the envelope can carry them: #644's
    // deduped reply has to return the same visit ids the first attempt did, and
    // one denormalized array beats a subcollection scan on every retry.
    const visitRefs = visits.map(() => parentRef.collection('kinCares').doc());
    for (const ref of visitRefs) visitIds.push(ref.id);

    tx.set(parentRef, {
      familyId: kinfolkId,
      requestBatchId: batchId,
      visitIds: [...visitIds],
      envelopeStatus: 'requested',
      requestedByUid: uid,
      pattern,
      weeklyDays,
      serviceId: homogeneousServiceId,
      serviceName: homogeneousServiceName,
      kinIds: kinIdUnion,
      kinNames,
      notes,
      // Booking-level preferences, stated once for the whole request. They are
      // not per-visit: an operator does not send one confirmation email per
      // visit, and does not bill half a series to a different invoice.
      billing,
      communication,
      visitCount: visits.length,
      confirmedCount: 0,
      completedCount: 0,
      cancelledCount: 0,
      firstStartTime: firstStartMs != null ? Timestamp.fromMillis(firstStartMs) : null,
      lastStartTime: lastStartMs != null ? Timestamp.fromMillis(lastStartMs) : null,
      targetType: 'KIN',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    // #1626: the office's private note, one copy on every visit's staff-only
    // thread, in the same transaction so a request never exists without it.
    const staffNote = opts.staffNotes ?? null;
    if (staffNote !== null && staffNote.body.trim() !== '') {
      for (const ref of visitRefs) {
        tx.set(ref.collection('internalNotes').doc(), {
          authorUid: staffNote.authorUid,
          authorRole: staffNote.authorRole,
          body: staffNote.body,
          source: 'bookingRequest',
          createdAt: FieldValue.serverTimestamp(),
        });
      }
    }
    visits.forEach((v, i) => {
      const visitRef = visitRefs[i];
      tx.set(visitRef, {
        batchId,
        familyId: kinfolkId,
        status: 'requested',
        visitProgress: null,
        serviceId: v.serviceId,
        serviceName: v.serviceName,
        serviceType: v.serviceName,
        priceCents: v.priceCents,
        // Time-block booking: WHICH named window this visit was asked for, so
        // the admin side reads the household's actual choice rather than
        // inferring it. AuntieOS already labels a session by containment
        // (`resolveTimeBlock(startTime, timeBlocks)`), and that still works —
        // this is the household's stated answer, which survives an operator
        // later moving or renaming the window.
        //
        // Always written, `null` for a by-the-clock visit, so no reader has to
        // tell "this predates blocks" from "this was booked by clock".
        timeBlockId: v.timeBlockId ?? null,
        timeBlockLabel: v.timeBlockLabel ?? null,
        // No `location`. A visit happens at the household's address, which is
        // read live off the household doc by everything that needs it
        // (`optimizeRoute.ts`, the address chips, `BookingDetailModal.tsx`).
        // Operator ruling, 2026-08-04.
        title: v.title ?? v.serviceName,
        startTime: v.startTimeMs != null ? Timestamp.fromMillis(v.startTimeMs) : null,
        endTime: v.startTimeMs != null && v.endTimeMs != null ? Timestamp.fromMillis(v.endTimeMs) : null,
        // #1098: a night awaiting its start time. `startTime` / `endTime` stay
        // null and `requestedDate` holds the night (business-local
        // `YYYY-MM-DD`) until the operator sets the start on approval, which
        // flips this to false. ALWAYS WRITTEN, like `timeBlockId`: a timed visit
        // carries `false` and `requestedDate: null`, so no reader has to tell
        // "predates #1098" from "has a time". (A doc written before #1098 has
        // neither field, and every reader treats absent as false / null.)
        startTimePending: v.startTimeMs == null,
        requestedDate: v.startTimeMs == null ? (v.requestedDate ?? null) : null,
        kinIds: kinIdUnion,
        kinNames,
        // Default-assignee (2026-07-02): new visits start on the admin's plate;
        // onBookingsWrite fires assignment.assigned off this field.
        assignedAuntieUid: assignee?.uid ?? null,
        auntieDisplayName: assignee?.displayName ?? null,
        auntieAvatarUrl: null,
        requestedByUid: uid,
        sourceBookingId: null,
        sessionId: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  });

  if (storedEnvelope !== undefined) {
    // #644: nothing was written. The reply is rebuilt from the envelope the
    // first attempt stored, so a retry is indistinguishable to the caller from
    // the success it never saw.
    return {
      batchId,
      visitIds: await readEnvelopeVisitIds(kinfolkId, batchId, storedEnvelope),
      deduped: true,
    };
  }
  return { batchId, visitIds, deduped: false };
}

/**
 * Kinfolk-initiated booking request.
 * Two payload shapes supported:
 *   - Multi-visit (preferred): { visits: [...], kinIds, pattern }
 *   - Legacy: { serviceType, startTimeMs, endTimeMs, kinIds }
 *
 * Both shapes now write the envelope model: ONE parent
 * `families/{kinfolkId}/bookings/{batchId}` doc plus one `kinCares/{visitId}`
 * per visit. The legacy single-visit path is stored as a 1-visit envelope.
 */
export async function requestBookingHandler(
  req: CallableRequest<unknown>,
): Promise<z.infer<typeof Result>> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  // #984: money. A request writes priced visits under the household and
  // commits it to the bill. resolveNonStaffKinfolkId below would hand an
  // Auntie assigned one tribe that household, so she is refused by role.
  refuseAuntie(req.auth, 'requestBooking');

  const firestore = db();

  const data = (req.data ?? {}) as Record<string, unknown>;
  const isMulti = Array.isArray((data as { visits?: unknown }).visits);

  // PR28b: both branches below resolve the household AFTER parsing their args.
  // This used to be split: the clients/{uid} lookup and the zero-households
  // check ran here, above the dispatch and before either parse, while the
  // actual id matching already ran after it. Now the whole resolution is one
  // call, after parsing. The reorder has one narrow deliberate consequence: a
  // caller with zero linked households who also sends a malformed payload now
  // gets the zod 'invalid-argument' where they used to get
  // 'failed-precondition'. Both refuse the request; every other ordering is
  // unchanged.
  if (isMulti) {
    const args = MultiArgs.parse(req.data);
    const kinfolkId = await resolveNonStaffKinfolkId(uid, args.kinfolkId);

    // #644: a retry of a submission that already landed returns what it stored,
    // without re-running a single guard below. Placed AFTER household
    // resolution because the envelope path is scoped by household, and before
    // everything else because none of it should run twice. See
    // `lookupIdempotentEnvelope` for why a re-run is not merely wasteful.
    const replayed = await lookupIdempotentEnvelope({ kinfolkId, key: args.idempotencyKey, uid });
    if (replayed) {
      logEvent({
        severity: 'info', function: 'requestBooking',
        event: 'portal.booking.requested.deduped', uid,
        extra: { kinfolkId, batchId: replayed.batchId, count: replayed.visitCount },
      });
      return replyWith(kinfolkId, replayed.batchId);
    }

    const now = Date.now();
    if (args.visits.length > MAX_VISITS_PER_REQUEST) {
      throw new HttpsError(
        'invalid-argument',
        `A booking request can carry at most ${MAX_VISITS_PER_REQUEST} KinCare sessions. Send fewer dates or fewer KinCare sessions per day.`,
      );
    }

    // Time-block booking: resolved BEFORE the duplicate check, because in block
    // mode the duplicate rule keys on the block rather than the instant, and
    // before the busy/holiday guards, because a refusal a household can act on
    // ("pick a block") should not be reached through one it cannot.
    //
    // #1098: read first of all now, because it also decides which visits are
    // nights awaiting the operator's start time (see `planVisit`).
    const { policy, timeZone, serviceDurations, settings } = await loadBookingPolicy();
    const planned = args.visits.map((v) =>
      planVisit(v, policy, timeZone, now, typeof settings?.['businessName'] === 'string' ? settings['businessName'] : ''),
    );
    planned.forEach((v) => {
      if (v.kind !== 'timed') return;
      if (v.startTimeMs < now - 60_000) {
        throw new HttpsError('invalid-argument', 'Every KinCare session has to start in the future.');
      }
      if (v.endTimeMs && v.endTimeMs <= v.startTimeMs) {
        throw new HttpsError('invalid-argument', 'endTime must be after startTime.');
      }
    });
    // #1093: every timed visit gets its end from its KinCare's length, so the
    // guards below see the whole visit and the stored visit carries it. A night
    // awaiting its start (#1098) has neither and keeps neither.
    const visits = planned.map((v): PlannedVisit =>
      v.kind === 'timed'
        ? { ...v, endTimeMs: kinCareEndTimeMs(v.startTimeMs, v.serviceId, v.endTimeMs, serviceDurations) }
        : v,
    );

    // A night has no WHEN to check against a block yet: it is stored with no
    // block, whatever a client sent, and the operator sets its start.
    const resolvedBlocks: ResolvedVisitBlock[] = visits.map((v) =>
      v.kind === 'timed' ? assertVisitBookingMode(v, policy, timeZone) : { timeBlockId: null, timeBlockLabel: null },
    );

    // #543: several KinCares in one day are fine; the SAME one twice is not.
    // #597: "one day" is the BUSINESS's day, which is why the zone goes in.
    // #1098: a night is keyed by its date; see `duplicateVisitKey`.
    const dupKey = duplicateVisitKey(
      visits.map((v) =>
        v.kind === 'timed'
          ? v
          : { serviceId: v.serviceId, startTimeMs: null, timeBlockId: null, requestedDate: v.requestedDate },
      ),
      timeZone,
    );
    if (dupKey !== null) {
      throw new HttpsError('invalid-argument', duplicateVisitMessage(dupKey));
    }
    // Kinfolk have no override: a busy-import conflict always refuses the request.
    // #1098: run on the timed visits only. A night has no time to check until
    // the operator sets one, and the approve core runs this guard then.
    const timedVisits = visits.filter((v): v is Extract<PlannedVisit, { kind: 'timed' }> => v.kind === 'timed');
    await guardBookingBusyConflict({ firestore, visits: timedVisits, actorUid: uid, actorRole: 'PRIMARY' });
    // A closed day always refuses the request too -- no override, for anyone.
    // See companyHolidayConflict.ts's header for why this guard has none.
    // #1098: a night is checked by its requested DATE, so a closed day still
    // refuses it even though it has no time yet.
    await guardCompanyHolidayConflict({
      firestore,
      visits: visits.map((v) => (v.kind === 'timed' ? v : { dateIso: v.requestedDate })),
    });
    // #1382: the weekly business hours, the same rule (and sentences) a
    // reschedule meets. Every visit of a series is checked and the request
    // names the first bad date.
    // #1406 (ruling on #1301: block every type): a night awaiting its start
    // (#1098) is checked by its requested DATE, like the holiday guard above.
    // A night on a weekday with no hours at all is refused; on an open day it
    // gets no clock check, since the operator sets the start.
    assertWeeklyHoursForVisits(
      settings,
      timeZone,
      policy,
      visits.map((v, idx) =>
        v.kind === 'timed'
          ? {
              startTimeMs: v.startTimeMs,
              timeBlockId: resolvedBlocks[idx]?.timeBlockId ?? null,
              serviceId: v.serviceId,
            }
          : { requestedDate: v.requestedDate, serviceId: v.serviceId },
      ),
    );

    // #644: the caller's key IS the envelope id when it sent one. Without one
    // this is the same server-minted id it has always been, and the dedupe read
    // inside `writeEnvelope` can never hit.
    const batchId = args.idempotencyKey ?? `req_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const pattern = args.pattern ?? 'individual';
    // NOTE-56: resolve serviceName + priceCents from the canonical catalog. The
    // client-supplied `v.priceCents` is intentionally discarded here. The book is
    // read ONCE for the whole request; a booking may now name several different
    // KinCares (#541) and used to cost one catalog read per visit.
    const priceBook = await loadServicePriceBook();
    const normalized: NormalizedVisit[] = await Promise.all(
      visits.map(async (v, idx) => {
        // Time-block booking does NOT touch pricing. A block says WHEN; the
        // KinCare (`serviceId`) still says how long and how much, and it is
        // still resolved here through `resolveService` against the same
        // `serviceRates`-first price book #546 fixed. A block-booked visit
        // therefore reaches `priceCents` by the identical path a clock-booked
        // one does, which is the whole reason the block is a separate field
        // rather than a replacement for the service.
        const resolved = await resolveService(v.serviceId, v.serviceName, priceBook);
        const block = resolvedBlocks[idx] ?? { timeBlockId: null, timeBlockLabel: null };
        return {
          startTimeMs: v.kind === 'timed' ? v.startTimeMs : null,
          endTimeMs: v.kind === 'timed' ? (v.endTimeMs ?? null) : null,
          requestedDate: v.kind === 'pending' ? v.requestedDate : null,
          serviceId: v.serviceId,
          serviceName: resolved.serviceName,
          priceCents: resolved.priceCents,
          title: resolved.serviceName ?? v.serviceName,
          timeBlockId: block.timeBlockId,
          timeBlockLabel: block.timeBlockLabel,
        };
      }),
    );

    const written = await writeEnvelope({
      kinfolkId,
      uid,
      batchId,
      pattern,
      weeklyDays: args.weeklyDays ?? null,
      kinIds: args.kinIds ?? [],
      notes: args.notes ?? null,
      visits: normalized,
      assignee: await resolveDefaultAssignee(),
      billing: args.billing ?? null,
      ...(args.communication ? { communication: { emailConfirmation: args.communication.emailConfirmation } } : {}),
    });

    if (written.deduped) {
      // Lost a race with this submission's OWN other attempt: the fast path
      // above missed because the winner had not committed yet, and the
      // transaction guard caught it instead. The winner has already audited and
      // already run auto-confirm, so this attempt does neither and only reports
      // what is stored. A second BOOKING_SUBMITTED row and a second approve
      // pass are precisely the duplicates #644 exists to prevent.
      logEvent({
        severity: 'info', function: 'requestBooking',
        event: 'portal.booking.requested.deduped', uid,
        extra: { kinfolkId, batchId, count: written.visitIds.length, race: true },
      });
      return replyWith(kinfolkId, batchId);
    }

    logEvent({
      severity: 'info', function: 'requestBooking',
      event: 'portal.booking.requested.multi', uid,
      extra: {
        kinfolkId,
        batchId,
        count: normalized.length,
        pattern,
        blockVisits: normalized.filter((v) => v.timeBlockId !== null).length,
        startTimePendingVisits: normalized.filter((v) => v.startTimeMs == null).length,
      },
    });
    await writeAuditEntry({
      status: 'SUCCESS',
      event: AUDIT_EVENTS.BOOKING_SUBMITTED,
      severity: 'info',
      actorRole: 'PRIMARY',
      actorUid: uid,
      targetUid: batchId,
      targetCollection: `families/${kinfolkId}/bookings/${batchId}`,
      // #1818: words. The pattern was its stored key ("(individual)").
      description: (await import('../lib/activityWords.js')).visitsRequestedWords(normalized.length, pattern),
      payload: { kinfolkId, batchId, count: normalized.length, pattern, requestBatchId: batchId },
    }).catch((err) => {
      logEvent({
        severity: 'warn', function: 'requestBooking', event: 'audit.write.failed',
        uid, errorMessage: (err as Error)?.message,
      });
    });
    await maybeAutoConfirm(kinfolkId, batchId, uid, normalized.filter((v) => v.startTimeMs == null).length);
    return replyWith(kinfolkId, batchId);
  }

  // Legacy single-visit path, stored as a 1-visit envelope.
  const args = LegacyArgs.parse(req.data);
  // Household resolution: see the PR28b note above the isMulti dispatch.
  const kinfolkId = await resolveNonStaffKinfolkId(uid, args.kinfolkId);

  // #644, same fast path as the multi branch. The legacy shape has no live
  // caller today, but it writes the same envelope through the same writer, so
  // leaving it out would mean one of the two branches could still double-book.
  const replayedLegacy = await lookupIdempotentEnvelope({ kinfolkId, key: args.idempotencyKey, uid });
  if (replayedLegacy) {
    logEvent({
      severity: 'info', function: 'requestBooking',
      event: 'portal.booking.requested.deduped', uid,
      extra: { kinfolkId, batchId: replayedLegacy.batchId, legacy: true },
    });
    return replyWith(kinfolkId, replayedLegacy.batchId);
  }

  if (args.endTimeMs && args.endTimeMs <= args.startTimeMs) {
    throw new HttpsError('invalid-argument', 'endTime must be after startTime.');
  }
  if (args.startTimeMs < Date.now() - 60_000) {
    throw new HttpsError('invalid-argument', 'startTime must be in the future.');
  }
  // Time-block booking: the legacy shape carries NO `timeBlockId` and never
  // will, so under a block-only policy every request through it is an arbitrary
  // clock time and is refused here. Without this line the refusal above would
  // be bypassable by sending the older payload — a guard on one branch of a
  // two-branch handler is not a guard.
  const legacyPolicy = await loadBookingPolicy();
  assertVisitBookingMode({ startTimeMs: args.startTimeMs }, legacyPolicy.policy, legacyPolicy.timeZone);
  // #1093: the legacy shape names its KinCare only by `serviceType`; when that
  // is a catalog key with a length, it sets the end the same way.
  const legacyEndTimeMs = kinCareEndTimeMs(
    args.startTimeMs,
    args.serviceType,
    args.endTimeMs,
    legacyPolicy.serviceDurations,
  );
  // Kinfolk have no override: a busy-import conflict always refuses the request.
  await guardBookingBusyConflict({
    firestore,
    visits: [{ startTimeMs: args.startTimeMs, endTimeMs: legacyEndTimeMs }],
    actorUid: uid,
    actorRole: 'PRIMARY',
  });
  // A closed day always refuses the request too -- no override, for anyone.
  await guardCompanyHolidayConflict({
    firestore,
    visits: [{ startTimeMs: args.startTimeMs, endTimeMs: legacyEndTimeMs }],
  });
  // #1382: the weekly business hours, as on the multi-visit path.
  assertWeeklyHoursForVisits(legacyPolicy.settings, legacyPolicy.timeZone, legacyPolicy.policy, [
    { startTimeMs: args.startTimeMs, timeBlockId: null, serviceId: args.serviceType },
  ]);

  const batchId = args.idempotencyKey ?? `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const writtenLegacy = await writeEnvelope({
    kinfolkId,
    uid,
    batchId,
    pattern: 'individual',
    weeklyDays: null,
    kinIds: args.kinIds ?? [],
    notes: args.notes ?? null,
    visits: [
      {
        startTimeMs: args.startTimeMs,
        endTimeMs: legacyEndTimeMs,
        serviceId: null,
        serviceName: args.serviceType,
        priceCents: null,
        title: args.title ?? args.serviceType,
      },
    ],
    assignee: await resolveDefaultAssignee(),
  });

  if (writtenLegacy.deduped) {
    // See the multi branch's own deduped return for why this audits nothing.
    logEvent({
      severity: 'info', function: 'requestBooking',
      event: 'portal.booking.requested.deduped', uid,
      extra: { kinfolkId, batchId, legacy: true, race: true },
    });
    return replyWith(kinfolkId, batchId);
  }

  logEvent({ severity: 'info', function: 'requestBooking', event: 'portal.booking.requested', uid, extra: { kinfolkId, batchId } });
  await writeAuditEntry({
    status: 'SUCCESS',
    event: AUDIT_EVENTS.BOOKING_SUBMITTED,
    severity: 'info',
    actorRole: 'PRIMARY',
    actorUid: uid,
    targetUid: batchId,
    targetCollection: `families/${kinfolkId}/bookings/${batchId}`,
    description: 'Kinfolk submitted booking (legacy single-visit)',
    payload: { kinfolkId, batchId, serviceType: args.serviceType },
  }).catch((err) => {
    logEvent({
      severity: 'warn', function: 'requestBooking', event: 'audit.write.failed',
      uid, errorMessage: (err as Error)?.message,
    });
  });
  await maybeAutoConfirm(kinfolkId, batchId, uid);
  return replyWith(kinfolkId, batchId);
}

export const requestBooking = onCall(
  {
    region: 'us-central1',
    cors: TRIBETAILS_CORS,
    // AUNTIE_OPERATOR_UIDS: `maybeAutoConfirm` runs `approveBookingSeriesCore`,
    // which since #536 dispatches `kincare.booking.confirm` to the household AND
    // to `businessAdmins`. `lib/businessAdmins` self-heals an empty roster from
    // this secret only inside a function that binds it. Same reason
    // `manageBookingSeries` gained it.
    secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'],
  },
  wrapCallable('requestBooking', requestBookingHandler),
);
