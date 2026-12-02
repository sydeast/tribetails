import { validateKinAge, validateKinWeight } from '../lib/kinMeasures';
import { collection, doc, serverTimestamp } from 'firebase/firestore';
import { addDoc, updateDoc } from '../lib/firestoreWrite';
import { db } from '../lib/firebase';
import { call } from '../lib/fns';
import { logActivity, type ActivityPayload } from './activityLog';

/**
 * The write half of api/directory.ts (that file stays read-only, matching the
 * account.ts / accountWrite.ts split). Directory's two "Add" flows create the
 * households (`kinfolk`) and pets (`kin`) the read side already streams.
 *
 * HOUSEHOLD CREATE, since #890: the `createKinfolk` callable
 * (mytribe/functions/src/admin/createKinfolk.ts), not a direct add. A direct add
 * gave the server no chance to notice a retry, so an Add whose Emergency Contact
 * failed and was tried again made a second household. The callable hands back
 * the household this operator created in the last 10 minutes with the same phone
 * or email (`duplicateOf`). Everything below about the kin create still holds.
 *
 * CREATE PATH, as it was confirmed before #890:
 *
 *   No `createKinfolk` / `addKinfolk` / `createKin` callable existed anywhere in
 *   MyTribe/functions/src (grepped the whole tree). The only kin-create
 *   callable that exists, `addKin` in functions/src/portal/kinWrites.ts, is the
 *   KINFOLK PORTAL's own self-service callable: it resolves the target
 *   household from the CALLER's `clients/{uid}.kinfolkIds` allowlist before it
 *   ever checks a permission, so an admin operator (who has no `clients` doc,
 *   or one scoped to their own account, not an arbitrary household) cannot use
 *   it to create a pet into a household of the admin's choosing. It is the
 *   wrong tool for this screen, not a substitute.
 *
 *   The wasm admin itself creates both directly on the client:
 *   `FirestoreClient.createKinfolk` -> `platformCreateKinfolk` ->
 *   `jsAddDoc("kinfolk", ...)`, and `createKin` -> `platformCreateKin` ->
 *   `jsAddDoc("kin", ...)` (web/composeApp/.../FirestoreInterop.wasmJs.kt).
 *   `firestore.rules` backs this: `match /kinfolk/{kinfolkId} { allow write:
 *   if isAuntie() || ... }` and `match /kin/{docId} { allow create: if
 *   isAuntie() || ... }`. So this is a genuine, rules-backed DIRECT WRITE, not
 *   a missing callable this port has to invent one for.
 *
 * ONE DELIBERATE ADDITION beyond a literal port: `createKin` stamps
 * `updatedAt: serverTimestamp()` on the new doc, which neither the wasm's Kin
 * model nor its `jsAddDoc` payload includes. It feeds Directory's "Recently
 * Updated" client sort (`filterSortKin`), which otherwise has nothing to sort a
 * newly created Kin by.
 *
 * HISTORY, because the original reason here was stronger and is now WRONG:
 * this stamp used to be a VISIBILITY requirement, because KIN_QUERY ordered by
 * `updatedAt` and Firestore's `orderBy` drops any doc missing the sort field.
 * That query was measured hiding a live Kin (23 of 24 docs carried the field),
 * so KIN_QUERY now orders by document id, the one key every document is
 * guaranteed to have. Omitting this stamp can therefore no longer make a Kin
 * invisible, and nothing here should be written as if it could. Every other
 * field is copied from the wasm `Kin`/`Kinfolk` write path as-is.
 */

// ── Kinfolk (household) ──────────────────────────────────────────────────────

/** Ports the wasm create-only status choice (`KinfolkEditScreen.kt`'s
 * `SegmentedPicker(options = listOf("prospect", "active"), ...)`, shown ONLY
 * on the create path). Kinfolk gains "inactive" / "archived" later, through
 * the (not yet ported) edit/archive screen, not here. */
export type NewKinfolkStatus = 'prospect' | 'active';

export const NEW_KINFOLK_STATUS_OPTIONS: readonly NewKinfolkStatus[] = ['prospect', 'active'];

export interface NewKinfolkInput {
  firstName: string;
  lastName: string;
  phoneNumber: string;
  email: string;
  status: NewKinfolkStatus;
  /** The wasm/rules field name is `serviceAddress`; this screen's field label is "Address". */
  serviceAddress: string;
}

/**
 * Creates a new household in the top-level `kinfolk` collection. Mirrors
 * `KinfolkEditScreen.kt#build()` -> `client.createKinfolk(draft)` for the
 * fields this screen actually collects (name/first/last, phone, email,
 * status, address); every other field on the full wasm `Kinfolk` model
 * (emergency contact, vet clinic, wifi/gate access, referral, internal notes,
 * formValues, ...) is left at its real Kotlin default rather than fabricated
 * here, so a later full edit screen finds exactly the blanks the wasm editor
 * would have left too.
 *
 * `joinDate` is left `''` on purpose: neither the wasm (`KinfolkEditScreen.kt`,
 * grepped for `joinDate`, zero hits) nor the Android editor auto-stamps it on
 * create, and no MyTribe function stamps it either (see the `joinDate` doc on
 * `Kinfolk` in api/directory.ts). That is a real, verified cross-platform quirk,
 * not something this port silently "fixes" by inventing a default the source
 * never had.
 *
 * Requires firstName + lastName (ports `firstNameError` / `lastNameError`,
 * the two fields the wasm's `canSave` always enforces regardless of which
 * other optional fields this trimmed-down form omits).
 */
export interface CreateKinfolkResult {
  kinfolkId: string;
  /**
   * #890: set when the server found a household this operator created in the
   * last 10 minutes with the same phone or email, and handed that one back
   * instead of creating another. `kinfolkId` is then that household.
   */
  duplicateOf: string | null;
}

/**
 * #829, operator ruling 2026-09-27: "PK: contact info required". The server's
 * `PRIMARY_CONTACT_REQUIRED_MESSAGE` in `mytribe/functions/src/admin/createKinfolk.ts`,
 * word for word, so the refusal reads the same whichever side caught it. A
 * phone or an email is enough. Add only: an edit is never refused for it.
 */
export const PRIMARY_CONTACT_REQUIRED = 'The primary kinfolk needs a phone number or an email.';

/** True when the primary kinfolk has a phone or an email to reach them on. */
export function hasPrimaryContact(input: Pick<NewKinfolkInput, 'phoneNumber' | 'email'>): boolean {
  return input.phoneNumber.trim() !== '' || input.email.trim() !== '';
}

/**
 * `ignoreDuplicateOf` (#907 review item 1a): the household this operator just
 * Discarded on the Add prompt. Discard means the next Add is a new household, so
 * the server's duplicate check skips that one id.
 */
/**
 * `emergencyContactPhones` (#2237): the phones the Add form saves as its
 * Emergency Contact next. The server checks them with the contact save's own
 * rule and refuses the create when one would be refused, so nothing is created
 * until the whole form passes. They are checked, never written here.
 */
export async function createKinfolk(
  input: NewKinfolkInput,
  ignoreDuplicateOf?: string | null,
  emergencyContactPhones: readonly string[] = [],
): Promise<CreateKinfolkResult> {
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  if (firstName === '') throw new Error('createKinfolk requires a first name');
  if (lastName === '') throw new Error('createKinfolk requires a last name');
  if (!hasPrimaryContact(input)) throw new Error(PRIMARY_CONTACT_REQUIRED);

  const ignore = ignoreDuplicateOf?.trim() ?? '';
  const ecPhones = emergencyContactPhones.map((p) => p.trim()).filter((p) => p !== '');
  const res = await call<
    { kinfolk: Record<string, unknown>; ignoreDuplicateOf?: string; emergencyContactPhones?: string[] },
    Partial<CreateKinfolkResult> | null
  >('createKinfolk', {
    ...(ignore !== '' ? { ignoreDuplicateOf: ignore } : {}),
    ...(ecPhones.length > 0 ? { emergencyContactPhones: ecPhones } : {}),
    kinfolk: {
      firstName,
      lastName,
      phoneNumber: input.phoneNumber.trim(),
      email: input.email.trim(),
      status: input.status,
      serviceAddress: input.serviceAddress.trim(),
      profilePictureUrl: '',
      joinDate: '',
    },
  });
  if (typeof res?.kinfolkId !== 'string' || res.kinfolkId === '') {
    throw new Error('createKinfolk returned no household id');
  }
  return { kinfolkId: res.kinfolkId, duplicateOf: typeof res.duplicateOf === 'string' ? res.duplicateOf : null };
}

// ── Kin (pet) ────────────────────────────────────────────────────────────────

/** Ports `KinEditScreen.kt`'s `SPECIES_OPTIONS` verbatim. */
export const NEW_KIN_SPECIES_OPTIONS: readonly string[] = [
  'Dog',
  'Cat',
  'Bird',
  'Rabbit',
  'Reptile',
  'Small mammal',
  'Other',
];

/** Ports `KinEditScreen.kt`'s `GENDER_OPTIONS` verbatim (model key stays `sex`, the source's own note: "relabel Sex -> Gender, model key kept to avoid a schema migration"). */
export const NEW_KIN_SEX_OPTIONS: readonly string[] = ['Male', 'Female', 'Unknown'];

export interface NewKinInput {
  /** The household this pet belongs to. Required, there is no ownerless kin in this schema. */
  kinfolkId: string;
  name: string;
  species: string;
  breed: string;
  age: string;
  sex: string;
}

/**
 * Creates a new pet in the top-level `kin` collection (the flat mirror
 * collection this admin reads, see api/directory.ts's KIN_QUERY doc). Mirrors
 * `KinEditScreen.kt#build()` -> `client.createKin(draft)`: `status` is NEVER
 * user-editable on create in the source (`build()`'s `status = existing?.status
 * ?: "active"`, always `"active"` when `existing` is null; the only status
 * control anywhere on this screen is the separate archive action), so this
 * function does not accept a status input either, it always writes "active".
 *
 * Requires kinfolkId (a household must be chosen), name, species, and sex,
 * ports the wasm's `canSave = name.isNotBlank() && species.isNotBlank() &&
 * sex.isNotBlank()` exactly. Breed and age stay optional, same as the source.
 */
export async function createKin(input: NewKinInput): Promise<string> {
  const kinfolkId = input.kinfolkId.trim();
  const name = input.name.trim();
  const species = input.species.trim();
  const sex = input.sex.trim();
  if (kinfolkId === '') throw new Error('createKin requires a household (kinfolkId)');
  if (name === '') throw new Error('createKin requires a name');
  if (species === '') throw new Error('createKin requires a species');
  if (sex === '') throw new Error('createKin requires a gender');
  const ageProblem = validateKinAge(input.age);
  if (ageProblem !== null) throw new Error(ageProblem);

  const ref = await addDoc(collection(db, 'kin'), {
    kinfolkId,
    name,
    species,
    breed: input.breed.trim(),
    age: input.age.trim(),
    sex,
    status: 'active',
    profilePictureUrl: '',
    // Stamped so Directory's "Recently Updated" sort (`filterSortKin`) can place
    // this Kin. NOT a visibility requirement any more: KIN_QUERY orders by
    // document id precisely BECAUSE no writer stamps `updatedAt` on every path,
    // so a missing value can no longer hide a Kin from the list.
    updatedAt: serverTimestamp(),
  });
  void logActivity({
    actionType: 'CREATE_KIN',
    ...kinLine('CREATE_KIN', ref.id, { kinName: name, kinfolkId }),
  }).catch(lineFailed);
  return ref.id;
}

// ── Activity Log lines for Kin records (#2018) ───────────────────────────────

/** What a Kin's Activity Log line names: the Kin and its household. */
export interface KinLogContext {
  kinName: string;
  kinfolkId: string;
}

type KinActivityKind = 'CREATE_KIN' | 'UPDATE_KIN' | 'UPDATE_KIN_TAGS';

const KIN_ACTIVITY_VERB: Record<KinActivityKind, string> = {
  CREATE_KIN: 'Added',
  UPDATE_KIN: 'Updated',
  UPDATE_KIN_TAGS: 'Changed tags on',
};

/**
 * #2018: the words for a Kin's Activity Log line. The name only when it is a
 * name: a screen that fell back to the Kin's id passes that id, and an id never
 * goes into a line an operator reads.
 */
export function kinActivityWords(kind: KinActivityKind, kinId: string, kinName: string): string {
  const name = kinName.trim();
  const verb = KIN_ACTIVITY_VERB[kind];
  return name !== '' && name !== kinId ? `${verb} Kin ${name}` : `${verb} a Kin`;
}

/**
 * #2018: adding a Kin, saving an edit and changing its tags left no Activity
 * Log line on admin web (archive and restore are the `setKinArchived`
 * callable's). The #1959 contract: written only after the write went through,
 * not awaited, and it never fails the save. Each caller names its kind as a
 * literal in its own `logActivity({ actionType })` call, so the server-only
 * scan (`serverOnlyAuditEvents.test.ts`) reads it; this builds the rest.
 */
function kinLine(kind: KinActivityKind, kinId: string, context: KinLogContext, extra: ActivityPayload = {}) {
  const kinfolkId = context.kinfolkId.trim();
  return {
    description: kinActivityWords(kind, kinId, context.kinName),
    targetId: kinId,
    targetCollection: 'kin',
    ...(kinfolkId !== '' ? { familyId: kinfolkId } : {}),
    payload: { kinId, ...(kinfolkId !== '' ? { kinfolkId } : {}), ...extra },
  };
}

function lineFailed(): void {
  // The save stands; a missing line is the callable's to report.
}

/**
 * The editable flat-`kin` fields (the rich model KinView reads). Every field is
 * optional so the editor sends exactly what it edits; `updateDoc` is a MERGE,
 * so unlisted fields (and `status`, owned by the archive action) are untouched.
 *
 * DIRECT write to `kin/{id}`, not the `updateKin` CALLABLE: the callable edits a
 * DIFFERENT portal model (ageYears/feedingInstructions/... on the source doc that
 * a trigger mirrors to this flat one) and cannot set most of the rich flat fields
 * this admin shows. The flat `kin` collection is `isAuntie`-writable (the same
 * rule `createKin` above relies on), so the edit is a direct merge, mirroring
 * `createKin`'s direct create. `updatedAt` is re-stamped to feed Directory's
 * "Recently Updated" client sort, not to keep the row visible: KIN_QUERY now
 * orders by document id, so a missing `updatedAt` cannot drop a Kin.
 */
export interface KinEditPatch {
  name?: string;
  species?: string;
  breed?: string;
  age?: string;
  sex?: string;
  weight?: string;
  colorMarkings?: string;
  spayedNeutered?: boolean;
  reactive?: boolean;
  staysAs?: string;
  routine?: string;
  trainingCommands?: string;
  feedingBrand?: string;
  vaccinations?: string;
  medicationHealthNotes?: string;
  vetInfo?: string;
  /** #1908 kin-vet: '' sends the Kin back to the household's vet. */
  ownVetClinicId?: string;
  /** #1908: the household's care block, which the admin now edits too. */
  feedingInstructions?: string;
  walkingInstructions?: string;
  allergies?: string;
  emergencyNotes?: string;
  sitterNotes?: string;
  officeNotes?: string;
}

/**
 * #2018: `context` names the Kin and its household on the `UPDATE_KIN`
 * Activity Log line written after the save, with the changed field names.
 */
export async function updateKin(
  kinId: string,
  patch: KinEditPatch,
  context: KinLogContext = { kinName: '', kinfolkId: '' },
): Promise<void> {
  const id = kinId.trim();
  if (id === '') throw new Error('updateKin requires a kin id');
  if ((patch.name ?? '').trim() === '' && 'name' in patch) throw new Error('A kin name is required.');
  // #1583: the patch carries only fields the editor changed, so a legacy value
  // left alone is never in it and is never refused here.
  const measureProblem =
    (patch.age !== undefined ? validateKinAge(patch.age) : null) ??
    (patch.weight !== undefined ? validateKinWeight(patch.weight) : null);
  if (measureProblem !== null) throw new Error(measureProblem);
  await updateDoc(doc(db, 'kin', id), { ...patch, updatedAt: serverTimestamp() });
  void logActivity({
    actionType: 'UPDATE_KIN',
    ...kinLine('UPDATE_KIN', id, { ...context, kinName: patch.name?.trim() || context.kinName }, {
      changedFields: Object.keys(patch),
    }),
  }).catch(lineFailed);
}

/** What the `setKinArchived` callable answers (`mytribe/functions/src/admin/kinArchive.ts`). */
export interface SetKinArchivedResult {
  ok: true;
  archived: boolean;
  /** The status now on the flat `kin/{id}` doc. */
  flatStatus: string;
  /** The status now on the household's copy, or null when the Kin has none. */
  familyStatus: string | null;
  familyUpdated: boolean;
}
/**
 * Archive / restore a pet: the ONLY status control (createKin's doc notes status
 * is never edited on the main form). Ports the wasm's archive action.
 *
 * #1492: through the `setKinArchived` callable, not a direct write of the flat
 * doc. `status` never travels flat to family, so the direct write left an
 * archived Kin on the household's portal roster, and left a Kin restored after
 * a removal request hidden from them. The callable writes both copies in one
 * transaction. Owner-only on the server (archiving is destructive); `KinEdit`
 * hides the control from an Auntie.
 *
 * #1493: the callable also writes the `ARCHIVE_KIN` / `RESTORE_KIN` Activity
 * Log entry, once for every client, so this writes none of its own.
 */
export async function setKinArchived(kinId: string, archived: boolean): Promise<SetKinArchivedResult> {
  const id = kinId.trim();
  if (id === '') throw new Error('setKinArchived requires a kin id');
  return call<{ kinId: string; archived: boolean }, SetKinArchivedResult>('setKinArchived', { kinId: id, archived });
}

// ── Tags (kin + kinfolk) ─────────────────────────────────────────────────────

/**
 * Replace a pet's tag NAME list on the flat `kin/{id}` doc. Tags are stored as
 * a `string[]` of vocabulary names (the vocabulary itself lives on
 * `business_settings`); this is a whole-list replace, not a per-tag merge, so
 * removing the last tag genuinely clears the field. Same direct, rules-backed
 * transport as `updateKin` (the flat `kin` collection is `isAuntie`-writable),
 * with `updatedAt` re-stamped to feed Directory's "Recently Updated" client
 * sort. It is no longer load-bearing for visibility: KIN_QUERY orders by
 * document id. Fail-loud: a rejected write propagates to the caller.
 *
 * #2018: `context` names the Kin on the `UPDATE_KIN_TAGS` Activity Log line,
 * and `previous` (the list before this save) lets it say which tags were
 * added and which removed.
 */
export async function updateKinTags(
  kinId: string,
  tags: string[],
  context: KinLogContext & { previous?: readonly string[] } = { kinName: '', kinfolkId: '' },
): Promise<void> {
  const id = kinId.trim();
  if (id === '') throw new Error('updateKinTags requires a kin id');
  await updateDoc(doc(db, 'kin', id), { tags, updatedAt: serverTimestamp() });
  const before = context.previous ?? [];
  void logActivity({
    actionType: 'UPDATE_KIN_TAGS',
    ...kinLine('UPDATE_KIN_TAGS', id, context, {
      tags,
      addedTags: tags.filter((t) => !before.includes(t)),
      removedTags: before.filter((t) => !tags.includes(t)),
    }),
  }).catch(lineFailed);
}

/**
 * Replace a household's tag NAME list on the `kinfolk/{id}` doc. Ports the same
 * pattern as `updateKinTags`: a whole-list `string[]` replace, direct
 * rules-backed `updateDoc` (kinfolk is `isAuntie`-writable), fail-loud. This is
 * the write half of the otherwise read-only `api/kinfolkProfile.ts`. `updatedAt`
 * is stamped so a tag change moves the household under the Directory's
 * "Recently Updated" (`kinfolkUpdatedMillis`, #2155).
 *
 * #2669: a tag change leaves one `UPDATE_KINFOLK_TAGS` Activity Log line naming
 * the household and the tags added and removed (`previous` is the list before
 * this save), as a Kin's does (#2018). Written only after the write went
 * through, not awaited, and it never fails the save.
 */
export async function updateKinfolkTags(
  kinfolkId: string,
  tags: string[],
  context: { householdName: string; previous?: readonly string[] } = { householdName: '' },
): Promise<void> {
  const id = kinfolkId.trim();
  if (id === '') throw new Error('updateKinfolkTags requires a kinfolk id');
  await updateDoc(doc(db, 'kinfolk', id), { tags, updatedAt: serverTimestamp() });
  const before = context.previous ?? [];
  void logActivity({
    actionType: 'UPDATE_KINFOLK_TAGS',
    description: kinfolkTagWords(id, context.householdName),
    targetId: id,
    targetCollection: 'kinfolk',
    familyId: id,
    payload: {
      kinfolkId: id,
      tags,
      addedTags: tags.filter((t) => !before.includes(t)),
      removedTags: before.filter((t) => !tags.includes(t)),
    },
  }).catch(lineFailed);
}

/**
 * #2669: the words for a household's tag-change line. The name only when it is
 * a name: a screen that fell back to the id passes that id, and an id never
 * goes into a line an operator reads.
 */
export function kinfolkTagWords(kinfolkId: string, householdName: string): string {
  const name = householdName.trim();
  return name !== '' && name !== kinfolkId ? `Changed tags on Kinfolk ${name}` : 'Changed tags on a Kinfolk household';
}
