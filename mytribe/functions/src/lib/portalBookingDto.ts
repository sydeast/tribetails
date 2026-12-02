/**
 * #1281: the portal's booking read model, shared by the callable that LISTS
 * bookings (`getMyBookings`) and the callables that WRITE them
 * (`requestBooking`, `requestBookingReschedule`, `requestBookingCancellation`).
 *
 * The writers hand back the record they just wrote, in exactly the shape the
 * list returns, so a client can put it straight into its cache instead of
 * showing the household its pre-save list until a refetch lands (the 5 to 20
 * seconds #1281 is about). One mapper, so a written record and a listed one
 * can never decode into two different shapes. Moved here verbatim from
 * `portal/getMyBookings.ts`; the schemas are the same objects that file's
 * `Result` is built from, which is also what keeps the generated contract
 * names unchanged.
 */
import { Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { NO_EXTRAS, readHouseholdAddress, type VisitExtras } from './portalVisitLinks';
import { assigneeNamesFor, hasAssignee, needsAssigneeName, withAssigneeName, withoutEmailName } from './assigneeName';
import {
  CLOCK_ONLY_TIME_CONTEXT,
  householdBlockFor,
  householdTimeContextFrom,
  type HouseholdTimeContext,
} from './bookingTimeBlocks';
import { kinTaleSignature } from './portalVisitLinks';
export { CLOCK_ONLY_TIME_CONTEXT, householdTimeContextFrom, type HouseholdTimeContext };
import {
  serviceDisplayName,
  serviceNameCatalogFrom,
  EMPTY_SERVICE_NAME_CATALOG,
  type ServiceNameCatalog,
} from './serviceDisplayName';
export const BookingDtoSchema = z
  .object({
    /** kinCare (per-visit) document id. */
    id: z.string().min(1),
    /** Envelope id this visit belongs to. */
    batchId: z.string().min(1).nullable(),
    kinfolkId: z.string().min(1),
    status: z.enum(['requested', 'confirmed', 'enRoute', 'active', 'completed', 'cancelled']),
    serviceType: z.string().nullable(),
    /**
     * #1297: what the household is shown for the service, resolved on the
     * server against the operator's KinCare list (`lib/serviceDisplayName.ts`).
     * `serviceType` stays the raw stored value; no client prints it. Null when
     * there is no name to show, and the client uses its own word for a visit.
     */
    serviceLabel: z.string().nullable(),
    /**
     * #1284: the catalog service this visit was booked as, so the reschedule
     * picker can tell a start-time KinCare (an overnight, booked by the clock
     * whatever the block switches say) from one that rides a time block. Null
     * on a visit that carries none (a session with no booking, an older doc).
     */
    serviceId: z.string().nullable(),
    title: z.string().nullable(),
    startTimeMs: z.number().int().nullable(),
    endTimeMs: z.number().int().nullable(),
    /**
     * #1098: true while Tribe Tails has not set this visit's start time. An
     * Overnight is requested as a night and the operator sets its start when
     * approving, so until then `startTimeMs` / `endTimeMs` are null and
     * `requestedDate` names the night. False on every other visit, and on any
     * visit written before #1098.
     */
    startTimePending: z.boolean(),
    /** #1098: the night asked for (business-local `YYYY-MM-DD`) while `startTimePending`; null otherwise. */
    requestedDate: z.string().nullable(),
    /**
     * #1301 / #1863: the named window the household is SHOWN for this visit
     * ("Midday"), or null when it is shown by the clock. Decided on the server
     * by `householdBlockFor` (lib/bookingTimeBlocks.ts): set on every timed
     * visit in Time Blocks mode (the nearest block when the office booked a
     * clock time), null in Exact times mode. Clients print the window, never
     * the clock, whenever this is set.
     */
    timeBlockLabel: z.string().nullable(),
    /** That window's `HH:MM` bounds in the business's zone; null exactly when `timeBlockLabel` is. */
    timeBlockStartTime: z.string().nullable(),
    timeBlockEndTime: z.string().nullable(),
    kinIds: z.array(z.string()),
    kinNames: z.array(z.string()),
    auntieDisplayName: z.string().nullable(),
    auntieAvatarUrl: z.string().nullable(),
    notes: z.string().nullable(),
    /**
     * #1870: true when a staff member is assigned to this visit, whether or not
     * they have a name to show. The household then reads "Your Auntie" instead
     * of "Not yet assigned". Carries no uid and no email. Optional because a
     * cached answer, or a server from before #1870, does not have it.
     */
    auntieAssigned: z.boolean().optional(),
    requestedByUid: z.string().nullable(),
    createdAtMs: z.number().int().nullable(),
    updatedAtMs: z.number().int().nullable(),
    /** Active visit progress hint, only on status=active. */
    visitProgress: z.enum(['confirmed', 'enRoute', 'active', 'ended']).nullable(),
    /** AuntieOS back-references (null until AuntieOS writes them). */
    sourceBookingId: z.string().nullable(),
    sessionId: z.string().nullable(),
    /**
     * Vendor-parity (2026-07-02): a cancellation ask is PENDING on this visit.
     *
     * Pending, not "was ever asked for". Every client uses this flag to hide
     * the ask button and show the waiting banner, which is what pending means;
     * reading it as "ever asked" would leave a household that was declined
     * staring at a waiting banner it can never leave. A declined ask flips this
     * back to false so they can ask again, with `cancelRequestStatus` carrying
     * what happened.
     */
    cancelRequested: z.boolean(),
    /**
     * The cancellation ask (#438), or null when this visit has never had one.
     * `pending` while the office has not ruled; `accepted` once the visit has
     * been cancelled; `declined` when the office is keeping it on the schedule.
     *
     * A request written before #438 landed carries no status field at all --
     * those are the July backlog the issue is about -- so an old
     * `cancelRequestedAt` with nothing else reads as `pending` here.
     */
    cancelRequestStatus: z.enum(['pending', 'accepted', 'declined']).nullable(),
    /** Why the household asked. */
    cancelRequestReason: z.string().nullable(),
    /** What the office said when it accepted or declined. */
    cancelResponseNote: z.string().nullable(),
    /**
     * #2029: when the office DECLINED this visit's request, or null. Set only
     * while the visit reads `cancelled` and carries the `requestDeclinedAt`
     * stamp that `manageBookingSeries` CANCEL writes on a decline (#533). A
     * declined request and a cancelled visit share the `cancelled` status, so
     * without this the household read "Cancelled" on a visit nobody cancelled.
     * A declined request approved later reads its new status, so this is null.
     */
    requestDeclinedAtMs: z.number().int().nullable(),
    /**
     * #2109: when the Auntie tapped Arrived, from the visit's session, while
     * the visit reads `active`; null otherwise or when no arrival is on file.
     * The live card counts its minutes from this, never from the booked start
     * (a Time Block visit's start is only the window's anchor).
     */
    arrivedAtMs: z.number().int().nullable(),
    /**
     * The kinfolk reschedule ask (#399 item 2), or null when this visit has
     * never had one. `pending` while the office has not ruled; `accepted` once
     * the visit has been moved to the proposed time; `declined` when it has
     * not. The proposed window and the operator's note survive the decision on
     * purpose, so the screen can say what was asked for and what came back
     * rather than just "declined".
     */
    rescheduleRequestStatus: z.enum(['pending', 'accepted', 'declined']).nullable(),
    rescheduleRequestedStartTimeMs: z.number().int().nullable(),
    rescheduleRequestedEndTimeMs: z.number().int().nullable(),
    /**
     * #1863: the window the household is shown for the time it ASKED for, by
     * the same rule as `timeBlockLabel`. Null in Exact times mode and when no
     * ask is on file; the bounds are null exactly when the label is.
     */
    rescheduleRequestedTimeBlockLabel: z.string().nullable(),
    rescheduleRequestedTimeBlockStartTime: z.string().nullable(),
    rescheduleRequestedTimeBlockEndTime: z.string().nullable(),
    rescheduleRequestReason: z.string().nullable(),
    /** What the office said when it accepted or declined. */
    rescheduleResponseNote: z.string().nullable(),
    /**
     * #1303: the household's address, which is where every visit happens (a
     * visit carries none of its own). Null when none is on file.
     */
    address: z.string().nullable(),
    /**
     * #1303: the sent KinTale for this visit, set only on a completed visit
     * that has one. Null otherwise.
     */
    kinTaleId: z.string().nullable(),
    /**
     * #1303: the invoice billing this visit, set only on a completed visit
     * that has one AND only for a member with billing access. Null otherwise,
     * so a member without billing access never learns an invoice exists.
     */
    invoiceId: z.string().nullable(),
  })
  .strict();
export type BookingDto = z.infer<typeof BookingDtoSchema>;

export const EnvelopeDtoSchema = z
  .object({
    batchId: z.string().min(1),
    envelopeStatus: z.enum([
      'requested',
      'partiallyConfirmed',
      'confirmed',
      'inProgress',
      'completed',
      'cancelled',
    ]),
    pattern: z.enum(['individual', 'weekly']),
    serviceName: z.string().nullable(),
    kinIds: z.array(z.string()),
    kinNames: z.array(z.string()),
    notes: z.string().nullable(),
    visitCount: z.number().int().nonnegative(),
    confirmedCount: z.number().int().nonnegative(),
    completedCount: z.number().int().nonnegative(),
    firstStartTimeMs: z.number().int().nullable(),
    lastStartTimeMs: z.number().int().nullable(),
    kinCares: z.array(BookingDtoSchema),
  })
  .strict();

export type EnvelopeDto = z.infer<typeof EnvelopeDtoSchema>;
/**
 * The context, read once per reply. A failed read degrades to the clock: the
 * visit still shows its real time rather than no time.
 */
export async function loadHouseholdTimeContext(firestore: Firestore): Promise<HouseholdTimeContext> {
  try {
    const snap = await firestore.collection('business_settings').doc('business_settings').get();
    return householdTimeContextFrom(snap.data() ?? {});
  } catch {
    return CLOCK_ONLY_TIME_CONTEXT;
  }
}
/**
 * #1297: the operator's KinCare list, so a written visit read back for the
 * cache carries the same `serviceLabel` the list does. Fail-soft: a settings
 * read that fails leaves names unresolved, never the read-back empty.
 */
export async function loadServiceCatalog(firestore: Firestore): Promise<ServiceNameCatalog> {
  try {
    const snap = await firestore.collection('business_settings').doc('business_settings').get();
    return serviceNameCatalogFrom(snap.data());
  } catch {
    return EMPTY_SERVICE_NAME_CATALOG;
  }
}
function blockFieldsOf(data: Record<string, unknown>, time: HouseholdTimeContext) {
  const block = householdBlockFor(
    { startTimeMs: tsMillis(data['startTime']), timeBlockId: data['timeBlockId'], serviceId: data['serviceId'] },
    time.policy,
    time.timeZone,
  );
  const asked = householdBlockFor(
    {
      startTimeMs: tsMillis(data['rescheduleRequestedStartTime']),
      timeBlockId: data['rescheduleRequestedTimeBlockId'],
      serviceId: data['serviceId'],
    },
    time.policy,
    time.timeZone,
  );
  return {
    timeBlockLabel: block?.label ?? null,
    timeBlockStartTime: block?.startTime ?? null,
    timeBlockEndTime: block?.endTime ?? null,
    rescheduleRequestedTimeBlockLabel: asked?.label ?? null,
    rescheduleRequestedTimeBlockStartTime: asked?.startTime ?? null,
    rescheduleRequestedTimeBlockEndTime: asked?.endTime ?? null,
  };
}
/**
 * One `kinCares/{id}` document as the portal reads it. `time` (#1863) is the
 * business's mode and blocks; without it every visit is shown by the clock.
 */
export function kinCareToDto(
  id: string,
  stored: Record<string, unknown>,
  batchId: string | null,
  kinfolkId: string,
  extras: VisitExtras = NO_EXTRAS,
  time: HouseholdTimeContext = CLOCK_ONLY_TIME_CONTEXT,
  serviceCatalog: ServiceNameCatalog = EMPTY_SERVICE_NAME_CATALOG,
): BookingDto {
  // #1857: an email stored where the name belongs never reaches a household.
  const data = withoutEmailName(stored);
  const cancelStatus = cancelRequestStatusOf(data);
  const status = (data['status'] as BookingDto['status']) ?? 'requested';
  const sessionId = stringOrNull(data['sessionId']);
  const completedSession = status === 'completed' && sessionId !== null ? sessionId : null;
  const blocks = blockFieldsOf(data, time);
  return {
    id,
    batchId,
    kinfolkId,
    status,
    serviceType: stringOrNull(data['serviceType']) ?? stringOrNull(data['serviceName']),
    serviceLabel: serviceDisplayName(data['serviceType'], serviceCatalog, data['serviceName']),
    serviceId: stringOrNull(data['serviceId']),
    title: stringOrNull(data['title']),
    startTimeMs: tsMillis(data['startTime']),
    endTimeMs: tsMillis(data['endTime']),
    startTimePending: data['startTimePending'] === true,
    requestedDate: data['startTimePending'] === true ? stringOrNull(data['requestedDate']) : null,
    timeBlockLabel: blocks.timeBlockLabel,
    timeBlockStartTime: blocks.timeBlockStartTime,
    timeBlockEndTime: blocks.timeBlockEndTime,
    kinIds: Array.isArray(data['kinIds']) ? (data['kinIds'] as string[]) : [],
    kinNames: Array.isArray(data['kinNames']) ? (data['kinNames'] as string[]) : [],
    // #1836: a completed visit nobody was assigned to (the office worked it
    // itself) is signed by its sent KinTale, never "Not yet assigned". A stored
    // name that is really a sign-in address is never handed to a household.
    auntieDisplayName:
      kinTaleSignature(data['auntieDisplayName']) ??
      (completedSession !== null ? (extras.kinTaleAuthorBySession.get(completedSession) ?? null) : null),
    auntieAvatarUrl: stringOrNull(data['auntieAvatarUrl']),
    notes: stringOrNull(data['notes']),
    auntieAssigned: hasAssignee(data['assignedAuntieUid']),
    requestedByUid: stringOrNull(data['requestedByUid']),
    createdAtMs: tsMillis(data['createdAt']),
    updatedAtMs: tsMillis(data['updatedAt']),
    visitProgress: (data['visitProgress'] as BookingDto['visitProgress']) ?? null,
    sourceBookingId: stringOrNull(data['sourceBookingId']),
    sessionId,
    cancelRequested: cancelStatus === 'pending',
    cancelRequestStatus: cancelStatus,
    cancelRequestReason: stringOrNull(data['cancelRequestReason']),
    cancelResponseNote: stringOrNull(data['cancelResponseNote']),
    requestDeclinedAtMs: status === 'cancelled' ? tsMillis(data['requestDeclinedAt']) : null,
    // #2109: `sessionArrivedAt` is set by the caller that joined the session.
    arrivedAtMs: status === 'active' ? instantMillis(data['sessionArrivedAt']) : null,
    rescheduleRequestStatus: rescheduleStatusOf(data['rescheduleRequestStatus']),
    rescheduleRequestedStartTimeMs: tsMillis(data['rescheduleRequestedStartTime']),
    rescheduleRequestedEndTimeMs: tsMillis(data['rescheduleRequestedEndTime']),
    rescheduleRequestedTimeBlockLabel: blocks.rescheduleRequestedTimeBlockLabel,
    rescheduleRequestedTimeBlockStartTime: blocks.rescheduleRequestedTimeBlockStartTime,
    rescheduleRequestedTimeBlockEndTime: blocks.rescheduleRequestedTimeBlockEndTime,
    rescheduleRequestReason: stringOrNull(data['rescheduleRequestReason']),
    rescheduleResponseNote: stringOrNull(data['rescheduleResponseNote']),
    address: extras.address,
    kinTaleId: completedSession !== null ? (extras.kinTaleBySession.get(completedSession) ?? null) : null,
    invoiceId: completedSession !== null ? (extras.invoiceBySession.get(completedSession) ?? null) : null,
  };
}
/** One `bookings/{batchId}` envelope with its visits, as the portal reads it. */
export function envelopeToDto(
  batchId: string,
  env: Record<string, unknown>,
  visits: BookingDto[],
): EnvelopeDto {
  const kinCares = [...visits].sort((a, b) => visitSortMs(a) - visitSortMs(b));
  return {
    batchId,
    envelopeStatus: (env['envelopeStatus'] as EnvelopeDto['envelopeStatus']) ?? 'requested',
    pattern: (env['pattern'] as EnvelopeDto['pattern']) ?? 'individual',
    serviceName: stringOrNull(env['serviceName']),
    kinIds: Array.isArray(env['kinIds']) ? (env['kinIds'] as string[]) : [],
    kinNames: Array.isArray(env['kinNames']) ? (env['kinNames'] as string[]) : [],
    notes: stringOrNull(env['notes']),
    visitCount: numberOr(env['visitCount'], kinCares.length),
    confirmedCount: numberOr(env['confirmedCount'], 0),
    completedCount: numberOr(env['completedCount'], 0),
    firstStartTimeMs: tsMillis(env['firstStartTime']),
    lastStartTimeMs: tsMillis(env['lastStartTime']),
    kinCares,
  };
}
/**
 * Reads one envelope and its visits back after a write, for the writer's reply.
 *
 * Never throws: the write has already committed, and a household must not be
 * told a booking failed because the read-back did. Null tells the client to
 * fall back to refetching the list, which is what it did before #1281.
 */
export async function readEnvelopeDto(
  firestore: Firestore,
  kinfolkId: string,
  batchId: string,
): Promise<EnvelopeDto | null> {
  try {
    const parentRef = firestore.doc(`families/${kinfolkId}/bookings/${batchId}`);
    const [parentSnap, visitsSnap, time, serviceCatalog] = await Promise.all([
      parentRef.get(),
      parentRef.collection('kinCares').get(),
      loadHouseholdTimeContext(firestore),
      loadServiceCatalog(firestore),
    ]);
    if (!parentSnap.exists) return null;
    const env = (parentSnap.data() ?? {}) as Record<string, unknown>;
    // A written envelope's visits are upcoming ones: the address rides along so
    // the cache entry it replaces does not lose it, and there are no completed
    // visits to link.
    const extras: VisitExtras = { ...NO_EXTRAS, address: await readHouseholdAddress(firestore, kinfolkId) };
    // #1870: the same assignee-name fill the household's list gets.
    const rows = visitsSnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
    const names = await assigneeNamesFor(rows.map((r) => needsAssigneeName(r.data) ?? ''), 'readEnvelopeDto');
    const visits = rows.map(({ id, data }) =>
      kinCareToDto(id, withAssigneeName(data, names), stringOrNull(data['batchId']) ?? batchId, kinfolkId, extras, time, serviceCatalog),
    );
    return EnvelopeDtoSchema.parse(envelopeToDto(batchId, env, visits));
  } catch {
    return null;
  }
}
/** One visit read back after a write; null on any failure, same reasoning as {@link readEnvelopeDto}. */
export async function readVisitDto(
  firestore: Firestore,
  kinfolkId: string,
  batchId: string,
  visitId: string,
): Promise<BookingDto | null> {
  try {
    const [snap, time, serviceCatalog] = await Promise.all([
      firestore.doc(`families/${kinfolkId}/bookings/${batchId}/kinCares/${visitId}`).get(),
      loadHouseholdTimeContext(firestore),
      loadServiceCatalog(firestore),
    ]);
    if (!snap.exists) return null;
    const stored = (snap.data() ?? {}) as Record<string, unknown>;
    const missing = needsAssigneeName(stored);
    const data = missing === null ? stored : withAssigneeName(stored, await assigneeNamesFor([missing], 'readVisitDto'));
    const extras: VisitExtras = { ...NO_EXTRAS, address: await readHouseholdAddress(firestore, kinfolkId) };
    return BookingDtoSchema.parse(kinCareToDto(visitId, data, stringOrNull(data['batchId']) ?? batchId, kinfolkId, extras, time, serviceCatalog));
  } catch {
    return null;
  }
}
/**
 * #1098: where a visit sits in time for ordering. Its start when it has one; a
 * night awaiting its start time sorts at the END of its requested date in UTC,
 * after that day's timed visits (an overnight starts in the evening). This
 * callable reads no business zone, so the placement is approximate across a
 * day boundary; it only decides order, never which bucket a visit is in beyond
 * `isUpcoming` below. A visit with neither sorts as 0, as it always has.
 */
export function visitSortMs(b: BookingDto): number {
  if (b.startTimeMs != null) return b.startTimeMs;
  if (b.requestedDate) {
    const ms = Date.parse(`${b.requestedDate}T23:59:59.999Z`);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

/**
 * The stored reschedule state, or null for anything this contract does not
 * publish. An unrecognised string is null rather than passed through: the DTO
 * is `.strict()` and three clients switch on these three values.
 */
export function rescheduleStatusOf(v: unknown): 'pending' | 'accepted' | 'declined' | null {
  return v === 'pending' || v === 'accepted' || v === 'declined' ? v : null;
}
/**
 * The cancellation ask's state, healing the requests written before #438.
 *
 * `requestBookingCancellation` only ever stamped `cancelRequestedAt`; the
 * status field arrives with #438. A doc carrying the stamp and no status is a
 * request nobody has ruled on, so it reads as `pending` -- which is the whole
 * point of the issue, since those are the asks that have been sitting in
 * Firestore since July.
 */
export function cancelRequestStatusOf(data: Record<string, unknown>): 'pending' | 'accepted' | 'declined' | null {
  const explicit = data['cancelRequestStatus'];
  if (explicit === 'pending' || explicit === 'accepted' || explicit === 'declined') return explicit;
  return data['cancelRequestedAt'] ? 'pending' : null;
}
/** Prefers the doc's own `batchId` field; falls back to the parent doc id. */
export function resolveBatchId(
  doc: { ref?: { parent?: { parent?: { id?: string } | null } } },
  data: Record<string, unknown>,
): string | null {
  const fromField = stringOrNull(data['batchId']);
  if (fromField) return fromField;
  const fromParent = doc.ref?.parent?.parent?.id;
  return typeof fromParent === 'string' && fromParent.length > 0 ? fromParent : null;
}

export function stringOrNull(v: unknown): string | null { return typeof v === 'string' && v.length > 0 ? v : null; }
export function numberOr(v: unknown, fallback: number): number { return typeof v === 'number' ? v : fallback; }
/** #2109: a stored instant as epoch ms, whether a Timestamp, a number or an ISO string. */
export function instantMillis(v: unknown): number | null {
  if (typeof v === 'string') {
    if (v.length === 0) return null;
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? null : ms;
  }
  return tsMillis(v);
}

export function tsMillis(v: unknown): number | null {
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v === 'number') return v;
  return null;
}
