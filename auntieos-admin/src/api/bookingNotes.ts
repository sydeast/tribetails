import type { Timestamp } from 'firebase/firestore';
import { type CollectionSpec } from '../lib/firestore';

/**
 * The READ half of a KinCare visit's two note threads. The write half lives in
 * `api/bookingsWrite.ts` (`addBookingNote` / `addInternalBookingNote`), because
 * both are callables while these are direct client listens.
 *
 * TWO SUBCOLLECTIONS, NOT ONE COLLECTION WITH A FLAG, and that distinction is
 * enforced by `mytribe/firestore.rules`, not by convention:
 *
 *   families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}/notes
 *     allow read: if activeMember(fid) || isAuntie();   allow write: if false;
 *   families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}/internalNotes
 *     allow read: if isAuntie();                        allow write: if false;
 *
 * The kinfolk boundary is drawn at the PATH so no field masking is needed: a
 * household member simply cannot reach `internalNotes`. Both are write-denied
 * to every client, which is why adding a note goes through a callable.
 *
 * ENVELOPE IDS ARE REQUIRED. The path needs `batchId` + `visitId`, which only
 * sessions created by `approveBookingSeriesCore.ts` carry (as
 * `kinCareBatchId` / `kinCareVisitId`). A legacy flat session has no
 * resolvable notes path from the client at all, so the sheet says so rather
 * than rendering two convincing empty threads.
 *
 * ARCHIVE BUG NOT PORTED: `FirestoreInterop.wasmJs.kt#platformBookingNotesStream`
 * defaults `visitId` to blank, and `BookingDetailModal.kt` never passed one, so
 * the wasm admin READ `families/{k}/bookings/{bookingId}/notes` while
 * `addBookingNote` (which resolves through `resolveKinCareRef`) WROTE to
 * `.../kinCares/{visitId}/notes`. Notes saved there were never displayed back.
 * This port reads the nested path the server actually writes.
 */
export interface BookingNoteEntry {
  _id: string;
  /** Sanitised rich text (`sanitizeRichText` server-side). */
  body?: string | undefined;
  /** `'admin'` or `'kinfolk'`, stamped by the callable from the caller's role. */
  authorRole?: string | undefined;
  authorUid?: string | undefined;
  /** `FieldValue.serverTimestamp()` server-side, so a Timestamp on a settled
   *  doc, but briefly null and (on legacy rows) plain ISO text. */
  createdAt?: Timestamp | string | null | undefined;
}

/** How many notes one thread renders. A visit's thread is a handful of lines;
 *  the cap exists so this is a bounded listener like every other (AO-29). */
const NOTES_MAX = 100;

/**
 * The bounded, server-ordered listener for one thread.
 *
 * Ordered by `createdAt` ascending so the newest note lands at the bottom, the
 * way a thread reads. `sortNotes` re-derives the display order client-side
 * anyway (a note whose server timestamp has not landed yet sorts as 0 and would
 * otherwise be dropped from an `orderBy`-only view).
 *
 * No `filters`, so no composite index is needed.
 */
export function bookingNotesQuery(
  kinfolkId: string,
  batchId: string,
  visitId: string,
  internal: boolean,
): CollectionSpec {
  const sub = internal ? 'internalNotes' : 'notes';
  return {
    path: `families/${kinfolkId}/bookings/${batchId}/kinCares/${visitId}/${sub}`,
    order: ['createdAt', 'asc'],
    max: NOTES_MAX,
  };
}

/** The note text, or '' for a partial doc. Never throws in render. */
export function noteBody(note: BookingNoteEntry): string {
  return typeof note.body === 'string' ? note.body : '';
}

/**
 * Who wrote it, in operator language. `Unknown` rather than a blank byline.
 *
 * #1607: a note the admin wrote was labelled AUNTIE. `authorRole: 'admin'` is
 * stamped for EVERY staff caller (admin or Auntie alike), so the role cannot
 * say which of them it was; the `authorUid` can. A staff note is named by the
 * person (`staffNames`, the shared `listStaff` read), and reads `Staff` until
 * that lands or for a uid it does not know, never a role the writer may not have.
 */
export function noteAuthorLabel(
  note: BookingNoteEntry,
  staffNames: ReadonlyMap<string, string> = new Map(),
  staffRoles: ReadonlyMap<string, string> = new Map(),
): string {
  switch (note.authorRole) {
    case 'admin': {
      // #1882: the staff byline (a name, else "Office" or "Auntie"), and never
      // an email whatever the map holds.
      const name = note.authorUid !== undefined ? staffNames.get(note.authorUid) : undefined;
      if (name !== undefined && name.trim() !== '' && !name.includes('@')) return name;
      // #2024: with no name on file, the writer's role signs it, the way the
      // internal notes beside it are signed ("Office" or "Auntie").
      const role = note.authorUid !== undefined ? staffRoles.get(note.authorUid) : undefined;
      if (role === 'owner') return 'Office';
      if (role === 'auntie') return 'Auntie';
      return 'Staff';
    }
    case 'kinfolk':
      return 'Kinfolk';
    default:
      return 'Unknown';
  }
}

/**
 * Epoch ms for a note, whichever shape `createdAt` arrived in (Timestamp on a
 * settled doc, ISO text on a legacy one, absent while the server stamp is
 * still in flight). `0` for anything unreadable, which sorts it to the top
 * rather than dropping it.
 */
export function noteCreatedMs(note: BookingNoteEntry): number {
  const raw = note.createdAt;
  if (raw == null) return 0;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const ts = raw as { toDate?: () => Date };
  if (typeof ts.toDate === 'function') {
    const d = ts.toDate();
    return Number.isNaN(d.getTime()) ? 0 : d.getTime();
  }
  return 0;
}

/** Oldest first. Copies rather than sorting in place: the input is a live
 *  snapshot array owned by `useCollection`. */
export function sortNotes<T extends BookingNoteEntry>(notes: readonly T[]): T[] {
  return notes.slice().sort((a, b) => noteCreatedMs(a) - noteCreatedMs(b));
}

/**
 * #2030: the two answer notes the office wrote the household on the request
 * itself, as `manageBookingSeries` stamps them on the visit doc: the note on
 * Accept and the note on Decline. They are kinfolk-facing (the household reads
 * them on the booking through `getBookingNotes`), so the kinfolk-facing thread
 * lists them too. Before this, a fresh accept read "No kinfolk-facing notes
 * yet" straight after the operator had written one.
 */
export interface VisitAnswerFields {
  requestAcceptNote?: unknown;
  requestAcceptedAt?: unknown;
  requestAcceptedBy?: unknown;
  requestDeclineNote?: unknown;
  requestDeclinedAt?: unknown;
  requestDeclinedBy?: unknown;
}
/** The visit's answer notes as thread entries, so they render like any staff note. Blank ones are left out. */
export function answerNoteEntries(visit: VisitAnswerFields | null | undefined): BookingNoteEntry[] {
  if (!visit) return [];
  const out: BookingNoteEntry[] = [];
  const add = (id: string, body: unknown, at: unknown, by: unknown) => {
    if (typeof body !== 'string' || body.trim() === '') return;
    out.push({
      _id: id,
      body: body.trim(),
      authorRole: 'admin',
      authorUid: typeof by === 'string' ? by : undefined,
      createdAt: (at ?? null) as BookingNoteEntry['createdAt'],
    });
  };
  add('request-accepted', visit.requestAcceptNote, visit.requestAcceptedAt, visit.requestAcceptedBy);
  add('request-declined', visit.requestDeclineNote, visit.requestDeclinedAt, visit.requestDeclinedBy);
  return out;
}
