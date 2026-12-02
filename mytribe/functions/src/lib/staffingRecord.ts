/**
 * #2555: THE STAFFING RECORD AN OLDER VISIT NEVER GOT, AND ITS OWNER AUNTIE.
 *
 * Staffing (the assigned Auntie) and the kinfolk-facing notes live on the
 * visit's booking record (`lib/officeBookingRecord.ts`), reached from the
 * session through `kinCareBatchId` / `kinCareVisitId`. Every New visit has
 * written that record since #1633 (2026-11-06). Visits made before then, and
 * visits brought in by an import that writes bare sessions, have none, so
 * Staffing read "Unavailable" and the notes could not be written.
 *
 * Operator ruling 2026-12-01: "Assign all old visits to me the Admin Auntie."
 * Such a visit gets the same two documents New visit writes, with the owner
 * as its Auntie, and the session is linked to them. Two paths share this plan:
 * the owner's first Staffing or notes use of the visit
 * (`admin/ensureVisitStaffingRecord.ts`) and the backfill
 * (`mytribe/scripts/backfillVisitStaffingRecords.ts`).
 *
 * WHICH VISITS. One on the calendar: scheduled, under way, departed, or
 * completed (the record is written completed, as a backdated New visit is).
 * A draft or a pending request gets its record when it is approved
 * (`transitionBookingStatus`), and a cancelled visit takes no Auntie, so
 * neither is given one here. A session with no household or no readable
 * start cannot be given a record a household could read.
 *
 * NOBODY IS TOLD. The visit carries `staffingRecordRepairedAt`, and
 * `onBookingsWrite` sends nothing for a record created with it: the owner is
 * not sent "a visit is yours" for each of her own older visits. A later
 * change of Auntie is an ordinary assignment and is announced as one.
 *
 * The ids derive from the session id (`ses_{sessionId}`), as an approval's
 * do, so a retry or a second run writes the same documents, never a second
 * record.
 *
 * PURE. The caller reads the session, the household's Kin and the owner's
 * name, and writes what this returns.
 */
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { normalizeBookingStatus } from './bookingTransitions';
import { officeBookingRecordDocs } from './officeBookingRecord';

/** Stamped on a visit whose record was made here; `onBookingsWrite` sends nothing on its create. */
export const STAFFING_RECORD_REPAIRED_FIELD = 'staffingRecordRepairedAt';

export type StaffingRecordSkip = 'linked' | 'cancelled' | 'not_on_calendar' | 'no_household' | 'no_start';

export interface StaffingRecordOwner {
  uid: string;
  /** The owner's name as an Auntie, or null when it cannot be read. */
  name: string | null;
}

export interface StaffingRecordPlan {
  kinfolkId: string;
  batchId: string;
  visitId: string;
  envelopePath: string;
  visitPath: string;
  envelope: Record<string, unknown>;
  visit: Record<string, unknown>;
  /** Merged onto the session. */
  sessionLink: Record<string, unknown>;
}

export type StaffingRecordOutcome = { ok: true; plan: StaffingRecordPlan } | { ok: false; skip: StaffingRecordSkip };

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function instantMs(v: unknown): number | null {
  if (typeof v === 'string' && v.trim() !== '') {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : null;
  }
  if (v && typeof v === 'object' && typeof (v as { toMillis?: unknown }).toMillis === 'function') {
    const ms = (v as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/** Why this session gets no record, or null when it needs one. */
export function staffingRecordSkip(session: Record<string, unknown>): StaffingRecordSkip | null {
  if (str(session['kinCareBatchId']) !== '' || str(session['kinCareVisitId']) !== '') return 'linked';
  const status = normalizeBookingStatus(session['status']);
  if (status === 'CANCELLED') return 'cancelled';
  if (status === null || status === 'DRAFT' || status === 'PENDING') return 'not_on_calendar';
  if (str(session['kinfolkId']) === '') return 'no_household';
  if (instantMs(session['startTime']) === null) return 'no_start';
  return null;
}

export function staffingRecordPlan(
  sessionId: string,
  session: Record<string, unknown>,
  owner: StaffingRecordOwner,
  kin: { kinIds: string[]; kinNames: string[] },
): StaffingRecordOutcome {
  const skip = staffingRecordSkip(session);
  if (skip !== null) return { ok: false, skip };
  const kinfolkId = str(session['kinfolkId']);
  const startMs = instantMs(session['startTime']) as number;
  const endMs = instantMs(session['endTime']);
  const batchId = `ses_${sessionId}`;
  const visitId = batchId;
  const envelopePath = `families/${kinfolkId}/bookings/${batchId}`;
  const householdNote = str(session['kinfolkNotes']) !== '' ? (session['kinfolkNotes'] as string) : null;
  const { envelope, visit } = officeBookingRecordDocs({
    kinfolkId,
    uid: owner.uid,
    batchId,
    visitId,
    sessionId,
    serviceType: str(session['serviceType']),
    startTs: Timestamp.fromMillis(startMs),
    endTs: endMs !== null && endMs > startMs ? Timestamp.fromMillis(endMs) : null,
    kinIds: kin.kinIds,
    kinNames: kin.kinNames,
    backdated: normalizeBookingStatus(session['status']) === 'COMPLETED',
    householdNote,
  });
  return {
    ok: true,
    plan: {
      kinfolkId,
      batchId,
      visitId,
      envelopePath,
      visitPath: `${envelopePath}/kinCares/${visitId}`,
      envelope,
      visit: {
        ...visit,
        assignedAuntieUid: owner.uid,
        auntieDisplayName: owner.name,
        [STAFFING_RECORD_REPAIRED_FIELD]: FieldValue.serverTimestamp(),
      },
      sessionLink: {
        kinCareBatchId: batchId,
        kinCareVisitId: visitId,
        updatedAt: FieldValue.serverTimestamp(),
      },
    },
  };
}
