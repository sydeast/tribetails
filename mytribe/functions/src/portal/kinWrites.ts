import { KIN_AGE_MAX_YEARS, validateKinWeight } from '../lib/kinMeasures';
import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapCallable } from '../lib/wrapCallable';
import { householdStaffFlag } from '../lib/staffGate';
import { requireKinfolkPerm } from '../lib/memberGate';
import { TRIBETAILS_CORS } from '../lib/cors';
import { resolveKinfolkAccess } from '../lib/resolveKinfolkAccess';
import { isInactiveKinStatus, isPortalHiddenKinStatus, MEMORIAL_KIN_STATUS } from '../lib/kinStatus';
import { enqueueNotification } from '../notifications/dispatcher';
import { ensureOwnFlatKinId, resolveKinLink } from '../lib/kinLink';
import {
  KIN_REMOVAL_REQUESTS,
  kinRemovalRequestDto,
  kinRemovalRequestId,
  type KinRemovalRequestDto,
} from '../lib/kinRemovalRequest';

/** Only http(s) URLs allowed, defends against javascript:, data:, file: payloads. */
const SafeUrl = z
  .string()
  .url()
  .refine((s) => /^https?:\/\//i.test(s), { message: 'photoUrl must be http or https' });

const KinPayload = z.object({
  name: z
    .string()
    .min(1)
    .max(80)
    .refine((s) => s.trim().length > 0, { message: 'name cannot be whitespace-only' }),
  species: z.string().max(40).nullable().optional(),
  breed: z.string().max(80).nullable().optional(),
  ageYears: z.number().nonnegative().max(KIN_AGE_MAX_YEARS).nullable().optional(),
  photoUrl: SafeUrl.nullable().optional(),
  feedingInstructions: z.string().max(2000).nullable().optional(),
  walkingInstructions: z.string().max(2000).nullable().optional(),
  // #1908 kin-meds: one field with the admin's Medication / health notes. Both
  // sides' notes were joined into it by scripts/backfillKinSharedFields.ts,
  // so it is allowed twice the room either had.
  medications: z.string().max(4000).nullable().optional(),
  allergies: z.string().max(2000).nullable().optional(),
  emergencyNotes: z.string().max(2000).nullable().optional(),
  sitterNotes: z.string().max(2000).nullable().optional(),
  // #1912: no `legacyKinId` here. The mirror makes the tie between a Kin and
  // its admin record (lib/kinLink.ts); zod drops the key when an older client
  // still sends one.
  // Descriptive fields the admin also persists on the pet (the AuntieOS `Kin`
  // model: sex, weight, colorMarkings, spayedNeutered, vetInfo). The household
  // owns them too (kinMirror.ts HOUSEHOLD_SHARED_FIELDS). They are NOT
  // nullable on purpose: the admin Android model declares them non-null
  // `String` / `Boolean`, and a null written here crashes its toObject()
  // decode. An empty string is how a household clears one.
  sex: z.string().max(40).optional(),
  weight: z.string().max(40).optional(),
  colorMarkings: z.string().max(200).optional(),
  spayedNeutered: z.boolean().optional(),
  vetInfo: z.string().max(2000).optional(),
  // #1908 (owner ruling 2026-11-11): the care facts the admin always kept, now
  // filled by the household too. Not nullable, for the same Kotlin reason.
  staysAs: z.string().max(2000).optional(),
  routine: z.string().max(2000).optional(),
  trainingCommands: z.string().max(2000).optional(),
  feedingBrand: z.string().max(2000).optional(),
  vaccinations: z.string().max(2000).optional(),
  // #1908 kin-vet: a clinic from the area vet list for this Kin alone, or ''
  // for the household's vet. Checked against `vet_clinics` below.
  ownVetClinicId: z.string().max(128).optional(),
});
/**
 * #1908 kin-vet. A Kin's own vet must be a clinic on the area vet list that a
 * household may pick: it exists, is not archived, and is not a pending
 * submission. '' is always allowed (the household's vet).
 */
export async function assertPickableVetClinic(clinicId: string | undefined): Promise<void> {
  if (clinicId === undefined) return;
  const id = clinicId.trim();
  if (id === '') return;
  if (id.includes('/')) throw new HttpsError('invalid-argument', 'That vet is not on the list.');
  const snap = await db().doc(`vet_clinics/${id}`).get();
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (!snap.exists || data['archived'] === true || data['verified'] === false) {
    throw new HttpsError('invalid-argument', 'That vet is not on the list.');
  }
}

const AddArgs = z.object({
  kinfolkId: z.string().optional(),
  kin: KinPayload,
  /**
   * #2446: the Kin whose page this household has opened in the app it is
   * adding from. An office-made Kin on this list is never joined (see
   * `findJoinableOfficeKin`). Older builds send nothing, which reads as none.
   */
  openedKinIds: z.array(z.string().min(1).max(128)).max(500).optional(),
});
const UpdateArgs = z.object({
  kinfolkId: z.string().optional(),
  kinId: z.string().min(1),
  kin: KinPayload.partial(),
});
const ArchiveArgs = z.object({
  kinfolkId: z.string().optional(),
  kinId: z.string().min(1),
  reason: z.enum(['noLongerWithUs', 'restore']),
});
const DeleteArgs = z.object({
  kinfolkId: z.string().optional(),
  kinId: z.string().min(1).max(120),
  /**
   * Fail-safe polarity (#1314): without `confirm: true` the callable only
   * reports whether the Kin can be deleted and writes nothing. The edit
   * screens call it that way on open to decide whether to show the row, so
   * the one function instance the confirm tap will hit is already warm.
   */
  confirm: z.boolean().optional(),
});
const RemovalRequestArgs = z.object({
  kinfolkId: z.string().optional(),
  kinId: z.string().min(1).max(120),
  /** Optional words for the office. Blank is the same as none. */
  reason: z.string().trim().max(500).optional(),
});

/** What a Kin's history can consist of, in the order the refusal names it. */
export type KinHistoryKind = 'visits' | 'tales' | 'photos' | 'records';

export interface DeleteKinResult {
  ok: true;
  /** True only after a confirmed delete removed the documents. */
  deleted: boolean;
  /** False when any document anywhere still references this Kin. */
  canDelete: boolean;
  blockedBy: KinHistoryKind[];
  /**
   * #1408. The household's latest request to remove this Kin, or null when
   * there has never been one. A Kin with history shows its state (pending, or
   * the office's decline and note) where the delete row would be.
   */
  removalRequest: KinRemovalRequestDto | null;
}

export interface RequestKinRemovalResult {
  ok: true;
  removalRequest: KinRemovalRequestDto;
}

/** First row, or none, of a single-field query; the only shape the history check needs. */
async function anyMatch(query: FirebaseFirestore.Query): Promise<boolean> {
  const snap = await query.limit(1).get();
  return !snap.empty;
}

/**
 * #1314. Every collection that stores a Kin id, checked for THIS Kin under
 * either of its two ids: the family doc id (what the portal writes into
 * `kinIds` on bookings, visits and sessions it creates) and the flat
 * `kin/{docId}` mirror id (what AuntieOS writes into sessions, KinTales,
 * media tags, training documents and `the_411`). Every query is single-field
 * so no composite index is needed, and the ids are Firestore document ids, so
 * a match in another household is not a real possibility.
 *
 * Invoices are NOT queried: `invoices/{id}` carries `sessionIds` and line
 * items, never a kin id (see portal/getMyInvoices.ts). An invoice reaches a
 * Kin only through a `kin_care_sessions` row, and that row is caught here, so
 * a Kin with an invoice is a Kin with a session and is refused on that.
 *
 * `families/{fid}/kinTales` (the legacy `ingestKinTale` layout) carries no kin
 * id at all, so it cannot be checked and is not.
 */
export async function findKinHistory(
  kinfolkId: string,
  ids: readonly string[],
): Promise<KinHistoryKind[]> {
  const firestore = db();
  const idList = [...new Set(ids.filter((id) => id.length > 0))];
  if (idList.length === 0) return [];
  const flatIds = idList.slice(0, 10);

  // Portal bookings stamp `kinIds` on the envelope and on each visit; the
  // kinCares collection-group read filtered in memory is the same read
  // getMyBookings makes, so its index already exists.
  const visitChecks = await Promise.all([
    anyMatch(firestore.collection(`families/${kinfolkId}/bookings`).where('kinIds', 'array-contains-any', flatIds)),
    firestore
      .collectionGroup('kinCares')
      .where('familyId', '==', kinfolkId)
      .get()
      .then((snap) =>
        snap.docs.some((d) => {
          const kinIds = (d.data() as Record<string, unknown>)['kinIds'];
          return Array.isArray(kinIds) && kinIds.some((k) => typeof k === 'string' && idList.includes(k));
        }),
      ),
    anyMatch(firestore.collection('kin_care_sessions').where('kinIds', 'array-contains-any', flatIds)),
  ]);
  const taleChecks = await Promise.all([
    anyMatch(firestore.collection('kin_care_reports').where('kinIds', 'array-contains-any', flatIds)),
  ]);
  // media_files points at a pet three ways: the admin gallery's owner link
  // (`entityType: 'KIN'` + `entityId`, the flat id), the #447 tag list, and a
  // legacy `kinId`. `entityType` is not filtered on (its casing is
  // inconsistent in production, see admin/deleteMediaFile.ts); a kin id in
  // `entityId` is a kin reference whatever the type says.
  const photoChecks = await Promise.all([
    anyMatch(firestore.collection('media_files').where('entityId', 'in', flatIds)),
    anyMatch(firestore.collection('media_files').where('kinId', 'in', flatIds)),
    anyMatch(firestore.collection('media_files').where('taggedKinIds', 'array-contains-any', flatIds)),
  ]);
  // the_411: `upsert_kin411` writes the deterministic id `411_{kinId}`; the
  // admin Android app reads by the `kinId` field, so older records may sit
  // under any id. Both spellings are checked.
  const recordChecks = await Promise.all([
    anyMatch(firestore.collection('training_documents').where('targetKinId', 'in', flatIds)),
    anyMatch(firestore.collection('the_411').where('kinId', 'in', flatIds)),
    ...idList.map((id) => firestore.doc(`the_411/411_${id}`).get().then((s) => s.exists)),
  ]);

  const blockedBy: KinHistoryKind[] = [];
  if (visitChecks.some(Boolean)) blockedBy.push('visits');
  if (taleChecks.some(Boolean)) blockedBy.push('tales');
  if (photoChecks.some(Boolean)) blockedBy.push('photos');
  if (recordChecks.some(Boolean)) blockedBy.push('records');
  return blockedBy;
}

/** The one plain sentence a refused delete carries. */
export function deleteRefusalMessage(kinName: string | null, blockedBy: readonly KinHistoryKind[]): string {
  const who = kinName && kinName.trim().length > 0 ? kinName.trim() : 'This Kin';
  const words: Record<KinHistoryKind, string> = {
    visits: 'KinCare',
    tales: 'KinTales',
    photos: 'photos',
    records: 'records',
  };
  const named = blockedBy.map((b) => words[b]);
  const list =
    named.length <= 1
      ? named[0] ?? 'history'
      : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
  return `${who} has ${list} on file, so this profile cannot be deleted from here.`;
}

// Was a hard clients/{uid}.kinfolkIds check with no staff path: an operator
// impersonating a household got permission-denied here, before ever reaching
// requireKinfolkPerm below (which already knew how to bypass staff). Now
// delegates to the same resolver the read side uses, so staff (admin claim OR
// the AUNTIE_OPERATOR_UIDS allowlist) resolve any existing kinfolkId, and a
// cross-tenant resolution is audit-logged inside the resolver itself.
async function resolveKinfolkId(
  uid: string,
  requested: string | undefined,
  hasAdminClaim: boolean,
  functionName: string,
): Promise<string> {
  const { kinfolkId } = await resolveKinfolkAccess(uid, requested, hasAdminClaim, functionName);
  return kinfolkId;
}

/**
 * #2446 (operator ruling 2026-12-02, option merge): when the office and the
 * household add the same Kin within seconds of each other, the household's add
 * becomes the office's Kin instead of a second record.
 *
 * WHICH KIN. One in this household that the office made (the flat -> family
 * mirror made it: it carries `legacyKinId` and no `createdByUid`, which every
 * household add stamps), live, with exactly this name (trimmed, as
 * `adoptFlatKin` matches the other order of the same race), made within the
 * last `OFFICE_KIN_JOIN_WINDOW_MS`, and whose page the household has not
 * opened (`openedKinIds`, sent by the app it is adding from). Anything else is
 * a real second Kin, as two Kin of one name always may be.
 *
 * THE OTHER ORDER is already one record: a household add that lands first is
 * found by name when the office's record is mirrored (`adoptFlatKin`).
 */
export const OFFICE_KIN_JOIN_WINDOW_MS = 60_000;

function millisOf(v: unknown): number | null {
  if (v !== null && typeof v === 'object' && typeof (v as { toMillis?: unknown }).toMillis === 'function') {
    const ms = (v as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

function blank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/** True when this household copy is an office-made Kin the add may become. PURE. */
export function isJoinableOfficeKin(
  kinId: string,
  data: Record<string, unknown>,
  nowMs: number,
  openedKinIds: ReadonlySet<string>,
): boolean {
  if (openedKinIds.has(kinId)) return false;
  if (blank(data['legacyKinId']) || !blank(data['createdByUid'])) return false;
  const status = data['status'];
  if (isInactiveKinStatus(status) || status === MEMORIAL_KIN_STATUS) return false;
  const madeAt = millisOf(data['createdAt']);
  if (madeAt === null) return false;
  // A little skew either way between this instance's clock and Firestore's.
  return madeAt <= nowMs + 5_000 && nowMs - madeAt <= OFFICE_KIN_JOIN_WINDOW_MS;
}

/**
 * What the household typed that the office's Kin does not have yet. A value
 * the office already gave is kept; a household "yes" fills an office "no"
 * (the admin models store false for a box nobody ticked). PURE.
 */
export function householdFillsOf(existing: Record<string, unknown>, typed: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(typed)) {
    if (key === 'name' || blank(value)) continue;
    const held = existing[key];
    if (typeof value === 'boolean') {
      if (value && held !== true) out[key] = true;
      continue;
    }
    if (blank(held)) out[key] = value;
  }
  return out;
}

async function findJoinableOfficeKin(
  kinfolkId: string,
  name: string,
  openedKinIds: ReadonlySet<string>,
  nowMs: number,
): Promise<{ id: string; data: Record<string, unknown> } | null> {
  const trimmed = name.trim();
  if (trimmed === '') return null;
  const snap = await db().collection(`families/${kinfolkId}/kin`).where('name', '==', trimmed).get();
  const joinable = snap.docs
    .map((d) => ({ id: d.id, data: (d.data() ?? {}) as Record<string, unknown> }))
    .filter((d) => isJoinableOfficeKin(d.id, d.data, nowMs, openedKinIds))
    // The newest one: the office's add that this add raced.
    .sort((a, b) => (millisOf(b.data['createdAt']) ?? 0) - (millisOf(a.data['createdAt']) ?? 0) || (a.id < b.id ? -1 : 1));
  return joinable[0] ?? null;
}

export async function addKinHandler(req: CallableRequest<unknown>): Promise<{ kinId: string; joined: boolean }> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const args = AddArgs.parse(req.data);
  // #1583: weight is a number with an optional unit.
  const weightProblem = args.kin.weight === undefined ? null : validateKinWeight(args.kin.weight);
  if (weightProblem !== null) throw new HttpsError('invalid-argument', weightProblem);
  const hasAdminClaim = householdStaffFlag(req.auth, 'addKin');
  const kinfolkId = await resolveKinfolkId(uid, args.kinfolkId, hasAdminClaim, 'addKin');
  await requireKinfolkPerm(uid, kinfolkId, 'kin_edit', hasAdminClaim, 'addKin');
  await assertPickableVetClinic(args.kin.ownVetClinicId);

  // #2446: the office may have added this Kin a moment ago.
  const office = await findJoinableOfficeKin(kinfolkId, args.kin.name, new Set(args.openedKinIds ?? []), Date.now());
  if (office !== null) {
    const fills = householdFillsOf(office.data, args.kin as Record<string, unknown>);
    if (Object.keys(fills).length > 0) {
      await db().doc(`families/${kinfolkId}/kin/${office.id}`).set(
        { ...fills, updatedAt: FieldValue.serverTimestamp(), updatedByUid: uid },
        { merge: true },
      );
    }
    logEvent({
      severity: 'info',
      function: 'addKin',
      event: 'portal.kin.joined-office-kin',
      uid,
      extra: { kinfolkId, kinId: office.id, filled: Object.keys(fills) },
    });
    return { kinId: office.id, joined: true };
  }

  const ref = await db().collection(`families/${kinfolkId}/kin`).add({
    ...args.kin,
    status: 'active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    createdByUid: uid,
  });
  logEvent({ severity: 'info', function: 'addKin', event: 'portal.kin.added', uid, extra: { kinfolkId, kinId: ref.id } });
  return { kinId: ref.id, joined: false };
}

export async function updateKinHandler(req: CallableRequest<unknown>): Promise<{ ok: true }> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const args = UpdateArgs.parse(req.data);
  const hasAdminClaim = householdStaffFlag(req.auth, 'updateKin');
  const kinfolkId = await resolveKinfolkId(uid, args.kinfolkId, hasAdminClaim, 'updateKin');
  await requireKinfolkPerm(uid, kinfolkId, 'kin_edit', hasAdminClaim, 'updateKin');
  await assertPickableVetClinic(args.kin.ownVetClinicId);
  // #1583: weight is a number with an optional unit. A weight the pet already
  // carries is let through unchanged, so an old free-text value does not block
  // an unrelated edit that happens to re-send it.
  if (args.kin.weight !== undefined) {
    const current = await db().doc(`families/${kinfolkId}/kin/${args.kinId}`).get();
    const stored = (current.data() as { weight?: unknown } | undefined)?.weight;
    const weightProblem = validateKinWeight(args.kin.weight, typeof stored === 'string' ? stored : null);
    if (weightProblem !== null) throw new HttpsError('invalid-argument', weightProblem);
  }

  await db().doc(`families/${kinfolkId}/kin/${args.kinId}`).set(
    {
      ...args.kin,
      updatedAt: FieldValue.serverTimestamp(),
      updatedByUid: uid,
    },
    { merge: true },
  );
  logEvent({ severity: 'info', function: 'updateKin', event: 'portal.kin.updated', uid, extra: { kinfolkId, kinId: args.kinId } });
  return { ok: true };
}

export async function archiveKinHandler(req: CallableRequest<unknown>): Promise<{ ok: true }> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const args = ArchiveArgs.parse(req.data);
  const hasAdminClaim = householdStaffFlag(req.auth, 'archiveKin');
  const kinfolkId = await resolveKinfolkId(uid, args.kinfolkId, hasAdminClaim, 'archiveKin');
  await requireKinfolkPerm(uid, kinfolkId, 'kin_edit', hasAdminClaim, 'archiveKin');

  const status = args.reason === 'restore' ? 'active' : 'noLongerWithUs';
  await db().doc(`families/${kinfolkId}/kin/${args.kinId}`).set(
    {
      status,
      updatedAt: FieldValue.serverTimestamp(),
      updatedByUid: uid,
    },
    { merge: true },
  );
  logEvent({ severity: 'info', function: 'archiveKin', event: 'portal.kin.archived', uid, extra: { kinfolkId, kinId: args.kinId, status } });
  return { ok: true };
}

/**
 * #1314. A household deletes a Kin itself ONLY when nothing references it:
 * no booking, visit or session, no KinTale, no tagged photo, no admin record.
 * With history the request path is #1408 (operator archives), not this.
 *
 * Without `confirm: true` this is a read: it answers `canDelete` and writes
 * nothing. With it, and no history, it hard-deletes the family doc
 * `families/{kinfolkId}/kin/{kinId}` AND its flat mirror in one batch, with
 * the Kin's removal request when one is on file (a request for a Kin that no
 * longer exists has nothing left to answer). Both mirror triggers
 * (`onFamilyKinWrite`, `onFlatKinWrite`) return on a delete event (`!after`),
 * so neither copy is re-created.
 *
 * #1912: "its flat mirror" is the record `lib/kinLink.ts` says is this Kin's
 * own, never just the one its stamp names. A record another Kin holds, or one
 * outside the household, is not this Kin's history and is never deleted here.
 */
export async function deleteKinHandler(req: CallableRequest<unknown>): Promise<DeleteKinResult> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const args = DeleteArgs.parse(req.data);
  const hasAdminClaim = householdStaffFlag(req.auth, 'deleteKin');
  const kinfolkId = await resolveKinfolkId(uid, args.kinfolkId, hasAdminClaim, 'deleteKin');
  await requireKinfolkPerm(uid, kinfolkId, 'kin_edit', hasAdminClaim, 'deleteKin');

  const firestore = db();
  const familyKinPath = `families/${kinfolkId}/kin/${args.kinId}`;
  const familyRef = firestore.doc(familyKinPath);
  const familySnap = await familyRef.get();
  if (!familySnap.exists) throw new HttpsError('not-found', 'That Kin is no longer on this profile.');
  const family = (familySnap.data() ?? {}) as Record<string, unknown>;
  const kinName = typeof family['name'] === 'string' ? (family['name'] as string) : null;

  // The Kin's own admin record, verified (#1912). Read-only here: a link that
  // names another Kin's record counts as no record, so that Kin's visits are
  // not this one's history.
  const link = await resolveKinLink(kinfolkId, args.kinId, family);
  const linkedFlatId = link.state === 'linked' ? link.flatId : null;
  const blockedBy = await findKinHistory(kinfolkId, linkedFlatId ? [args.kinId, linkedFlatId] : [args.kinId]);
  const canDelete = blockedBy.length === 0;
  if (args.confirm !== true) {
    const removalRequest = await readKinRemovalRequest(kinfolkId, args.kinId);
    logEvent({ severity: 'info', function: 'deleteKin', event: 'portal.kin.delete.checked', uid, extra: { kinfolkId, kinId: args.kinId, canDelete, blockedBy, removalRequest: removalRequest?.status ?? null } });
    return { ok: true, deleted: false, canDelete, blockedBy, removalRequest };
  }
  if (!canDelete) {
    logEvent({ severity: 'info', function: 'deleteKin', event: 'portal.kin.delete.refused', uid, extra: { kinfolkId, kinId: args.kinId, blockedBy } });
    throw new HttpsError('failed-precondition', deleteRefusalMessage(kinName, blockedBy));
  }
  // The write path repairs a crossed link first, so the record another Kin
  // owns is handed back to it before this Kin goes.
  const flatId =
    link.state === 'linked' && !link.contested ? link.flatId : await ensureOwnFlatKinId(kinfolkId, args.kinId, family);
  const batch = firestore.batch();
  batch.delete(familyRef);
  if (flatId) batch.delete(firestore.doc(`kin/${flatId}`));
  const requestRef = firestore.doc(`${KIN_REMOVAL_REQUESTS}/${kinRemovalRequestId(kinfolkId, args.kinId)}`);
  const hadRequest = (await requestRef.get()).exists;
  if (hadRequest) batch.delete(requestRef);
  await batch.commit();
  logEvent({ severity: 'info', function: 'deleteKin', event: 'portal.kin.deleted', uid, extra: { kinfolkId, kinId: args.kinId, flatId, removalRequestCleared: hadRequest } });
  return { ok: true, deleted: true, canDelete: true, blockedBy: [], removalRequest: null };
}

/** #1408. The Kin's removal request, or null when there has never been one. */
async function readKinRemovalRequest(kinfolkId: string, kinId: string): Promise<KinRemovalRequestDto | null> {
  const id = kinRemovalRequestId(kinfolkId, kinId);
  const snap = await db().doc(`${KIN_REMOVAL_REQUESTS}/${id}`).get();
  if (!snap.exists) return null;
  return kinRemovalRequestDto(id, (snap.data() ?? {}) as Record<string, unknown>);
}

/** The sentence a removal request for a Kin with nothing on file is refused with. */
export function nothingOnFileMessage(kinName: string | null): string {
  const who = kinName && kinName.trim().length > 0 ? kinName.trim() : 'This Kin';
  return `${who} has nothing on file, so you can delete this profile from here instead.`;
}

/**
 * #1408, the other half of the #1314 ruling. A Kin WITH history is never
 * deleted by the household; the household asks, and the office archives it
 * (keeping every visit, invoice and tale) or declines
 * (`admin/kinRemovalRequests.ts`).
 *
 * "Has history" is `findKinHistory`, the exact check `deleteKin` runs, so the
 * two paths cannot overlap: a Kin with nothing on file is refused here with a
 * pointer to the delete row, and a Kin with anything on file is refused there.
 *
 * Same gate chain as every Kin write (`resolveKinfolkAccess`, `kin_edit`,
 * operator bypass). One open request per Kin: the request doc id is
 * deterministic and the duplicate check and the write share one transaction,
 * so two taps (or two household members) cannot open two. A declined request
 * may be followed by a new one, which replaces it.
 *
 * The office hears through `kin.removal.requested` (business admins). The Kin
 * stays on the household's roster, unchanged, until the office acts.
 */
export async function requestKinRemovalHandler(req: CallableRequest<unknown>): Promise<RequestKinRemovalResult> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const args = RemovalRequestArgs.parse(req.data);
  const hasAdminClaim = householdStaffFlag(req.auth, 'requestKinRemoval');
  const kinfolkId = await resolveKinfolkId(uid, args.kinfolkId, hasAdminClaim, 'requestKinRemoval');
  await requireKinfolkPerm(uid, kinfolkId, 'kin_edit', hasAdminClaim, 'requestKinRemoval');

  const firestore = db();
  const familyKinPath = `families/${kinfolkId}/kin/${args.kinId}`;
  const familySnap = await firestore.doc(familyKinPath).get();
  if (!familySnap.exists) throw new HttpsError('not-found', 'That Kin is no longer on this profile.');
  const family = (familySnap.data() ?? {}) as Record<string, unknown>;
  const kinName = typeof family['name'] === 'string' && family['name'].trim() !== '' ? family['name'].trim() : null;
  if (isPortalHiddenKinStatus(family['status'])) {
    throw new HttpsError('failed-precondition', `${kinName ?? 'This Kin'} is already archived.`);
  }

  // #1912: the Kin's own admin record, after any repair a crossed link needed.
  const flatId = await ensureOwnFlatKinId(kinfolkId, args.kinId, family);
  const blockedBy = await findKinHistory(kinfolkId, flatId ? [args.kinId, flatId] : [args.kinId]);
  if (blockedBy.length === 0) {
    logEvent({ severity: 'info', function: 'requestKinRemoval', event: 'portal.kin.removal.no-history', uid, extra: { kinfolkId, kinId: args.kinId } });
    throw new HttpsError('failed-precondition', nothingOnFileMessage(kinName));
  }

  const requestId = kinRemovalRequestId(kinfolkId, args.kinId);
  const ref = firestore.doc(`${KIN_REMOVAL_REQUESTS}/${requestId}`);
  const reason = args.reason && args.reason.length > 0 ? args.reason : null;
  await firestore.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists && (existing.data() ?? {})['status'] === 'pending') {
      throw new HttpsError('already-exists', `Removal of ${kinName ?? 'this Kin'} has already been requested.`);
    }
    tx.set(ref, {
      kinfolkId,
      kinId: args.kinId,
      flatKinId: flatId,
      kinName,
      reason,
      status: 'pending',
      blockedBy,
      requestedByUid: uid,
      requestedAt: FieldValue.serverTimestamp(),
      resolvedByUid: null,
      resolvedAt: null,
      resolutionNote: null,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  logEvent({ severity: 'info', function: 'requestKinRemoval', event: 'portal.kin.removal.requested', uid, extra: { kinfolkId, kinId: args.kinId, flatId, blockedBy } });

  const saved = await ref.get();
  const removalRequest = kinRemovalRequestDto(requestId, (saved.data() ?? {}) as Record<string, unknown>);

  // After the commit and wrapped: the request is recorded either way, and the
  // office's queue and the Kin's admin profile both show it without the notice.
  try {
    await enqueueNotification({
      key: 'kin.removal.requested',
      recipientUid: '',
      data: { kinfolkId, kinId: args.kinId, flatKinId: flatId, kinName, reason, requestId },
      actorUid: uid,
      targetType: 'kinfolk',
      targetId: kinfolkId,
      // #832: one notice per request. A request after a decline is a new one.
      dedupeKey: `kinRemoval:${requestId}:requested:${removalRequest.requestedAtMs ?? 'unstamped'}`,
    });
  } catch (err) {
    logEvent({ severity: 'warn', function: 'requestKinRemoval', event: 'notification.dispatch.failed', uid, extra: { kinfolkId, kinId: args.kinId, err: (err as Error)?.message } });
  }

  return { ok: true, removalRequest };
}

export const addKin = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('addKin', addKinHandler),
);
export const updateKin = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('updateKin', updateKinHandler),
);
export const archiveKin = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('archiveKin', archiveKinHandler),
);
export const deleteKin = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('deleteKin', deleteKinHandler),
);
export const requestKinRemoval = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapCallable('requestKinRemoval', requestKinRemovalHandler),
);
