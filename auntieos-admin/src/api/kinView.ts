import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { loadCardLinks } from './kinCardLinks';

/**
 * The FULL pet record at `kin/{id}` (rules: `allow read: if isAuntie()`), for the
 * kin detail view. The Directory LIST type (`api/directory.ts#Kin`) carries only
 * list fields; a pet profile needs the care / health / behavior fields the wasm
 * `Kin` model holds, read directly via a one-shot getDoc (the `api/kinfolkProfile.ts`
 * pattern). A subset of the doc (formValues/timestamps omitted); every field is
 * defaulted so a legacy/partial doc never renders `undefined`. `checklist` is
 * included because the KinTale condition engine (`lib/kinTale/engine.ts`) reads
 * it as a catalogued attribute.
 */
export interface KinDetail {
  _id: string;
  kinfolkId: string;
  name: string;
  species: string;
  breed: string;
  age: string;
  sex: string;
  weight: string;
  status: string;
  profilePictureUrl: string;
  colorMarkings: string;
  spayedNeutered: boolean;
  reactive: boolean;
  staysAs: string;
  routine: string;
  trainingCommands: string;
  feedingBrand: string;
  vaccinations: string;
  /** #1908 kin-meds: ONE field with the household's Medications (the mirror carries it both ways). */
  medicationHealthNotes: string;
  /** Legacy free-text vet note. No longer an input (#1908 kin-vet); shown only when no clinic resolves. */
  vetInfo: string;
  /** #1908 kin-vet: a `vet_clinics` id for this Kin alone, '' when it goes to the household's vet. */
  ownVetClinicId: string;
  /**
   * #1908: the household's care block, now edited here too. Existing docs may
   * hold null for any of them (the portal clears with null); they read as ''.
   */
  feedingInstructions: string;
  walkingInstructions: string;
  allergies: string;
  emergencyNotes: string;
  /** The household's notes for the Auntie. Not `officeNotes`, which stays the office's own. */
  sitterNotes: string;
  officeNotes: string;
  /**
   * Pet tag NAMES (e.g. "Reactive"), the `petTags` vocabulary's assignment side.
   * NEW field: legacy `kin` docs have no `tags`, so it reads default `[]`, and
   * writes (`updateKinTags`) are a merge, leaving legacy docs untouched until the
   * first tag is assigned. String-only reader, matching `KinfolkProfile.tags`.
   */
  tags: string[];
  /**
   * Free-text care checklist on the pet doc. Read by the KinTale condition
   * engine (`lib/kinTale/engine.ts`, KIN_ATTRIBUTE key `checklist`). It exists
   * in Firestore on the `kin` doc (the Kotlin `Kin` model carries it); modeled
   * here so the engine can resolve the catalogued `checklist` attribute rather
   * than reading it as blank.
   */
  checklist: string;
}

const EMPTY: Omit<KinDetail, '_id'> = {
  kinfolkId: '', name: '', species: 'Dog', breed: '', age: '', sex: '', weight: '', status: 'active',
  profilePictureUrl: '', colorMarkings: '', spayedNeutered: false, reactive: false,
  staysAs: '', routine: '', trainingCommands: '', feedingBrand: '', vaccinations: '',
  medicationHealthNotes: '', vetInfo: '', ownVetClinicId: '', feedingInstructions: '', walkingInstructions: '',
  allergies: '', emergencyNotes: '', sitterNotes: '', officeNotes: '', tags: [], checklist: '',
};

/** Defensive field-by-field merge (never `undefined`, never fabricates a value). */
export function mergeKinDetail(id: string, raw: Record<string, unknown> | undefined | null): KinDetail {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, def: string): string => (typeof v === 'string' ? v : def);
  const b = (v: unknown): boolean => v === true;
  /** Keep only string entries; a legacy/malformed `tags` never yields `undefined` rows. */
  const arr = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return {
    _id: id,
    tags: arr(r.tags),
    kinfolkId: s(r.kinfolkId, EMPTY.kinfolkId),
    name: s(r.name, EMPTY.name),
    species: s(r.species, EMPTY.species),
    breed: s(r.breed, EMPTY.breed),
    age: s(r.age, EMPTY.age),
    sex: s(r.sex, EMPTY.sex),
    weight: s(r.weight, EMPTY.weight),
    status: s(r.status, EMPTY.status),
    profilePictureUrl: s(r.profilePictureUrl, EMPTY.profilePictureUrl),
    colorMarkings: s(r.colorMarkings, EMPTY.colorMarkings),
    spayedNeutered: b(r.spayedNeutered),
    reactive: b(r.reactive),
    staysAs: s(r.staysAs, EMPTY.staysAs),
    routine: s(r.routine, EMPTY.routine),
    trainingCommands: s(r.trainingCommands, EMPTY.trainingCommands),
    feedingBrand: s(r.feedingBrand, EMPTY.feedingBrand),
    vaccinations: s(r.vaccinations, EMPTY.vaccinations),
    medicationHealthNotes: s(r.medicationHealthNotes, EMPTY.medicationHealthNotes),
    vetInfo: s(r.vetInfo, EMPTY.vetInfo),
    ownVetClinicId: s(r.ownVetClinicId, EMPTY.ownVetClinicId),
    feedingInstructions: s(r.feedingInstructions, EMPTY.feedingInstructions),
    walkingInstructions: s(r.walkingInstructions, EMPTY.walkingInstructions),
    allergies: s(r.allergies, EMPTY.allergies),
    emergencyNotes: s(r.emergencyNotes, EMPTY.emergencyNotes),
    sitterNotes: s(r.sitterNotes, EMPTY.sitterNotes),
    officeNotes: s(r.officeNotes, EMPTY.officeNotes),
    checklist: s(r.checklist, EMPTY.checklist),
  };
}

/**
 * One-shot read of `kin/{id}`. A MISSING doc throws (a kin is only ever opened
 * from an existing Directory card, so a missing pet is a real fail-loud error,
 * not a silent empty). A read rejection propagates.
 */
export async function getKin(id: string): Promise<KinDetail> {
  const snap = await getDoc(doc(db, 'kin', id));
  if (!snap.exists()) throw new Error(`Kin not found: ${id}`);
  return mergeKinDetail(id, snap.data() as Record<string, unknown>);
}

/**
 * #2538: the Kin the household card `cardId` owns, for a visit or KinTale
 * stored under the card id. Its `_id` is the CARD id, the one the document
 * stores, so per-Kin answers and moods kept under it still attach; `recordId`
 * is the record's own id. Null unless the household's cards confirm the link
 * (`api/kinCardLinks.ts#loadCardLinks`): the record's `familyKinPath` alone is
 * not proof, since a crossing points it at the newer Kin's card.
 */
export async function getKinByCardId(
  kinfolkId: string,
  cardId: string,
): Promise<{ detail: KinDetail; recordId: string } | null> {
  if (kinfolkId.trim() === '' || cardId.trim() === '') return null;
  const recordId = (await loadCardLinks(kinfolkId)).get(cardId);
  if (recordId === undefined) return null;
  const snap = await getDoc(doc(db, 'kin', recordId));
  if (!snap.exists()) return null;
  return { detail: mergeKinDetail(cardId, snap.data() as Record<string, unknown>), recordId };
}

/**
 * #2538: the household card id that owns the record `kin/{id}`, or '' when
 * none safely does (no card, or a crossed pair). A Kin's page lists the visits
 * and KinTales stored under that id too, so a crossed pair never lists the
 * other Kin's.
 */
export async function getKinCardId(id: string): Promise<string> {
  const snap = await getDoc(doc(db, 'kin', id));
  if (!snap.exists()) return '';
  const kinfolkId = (snap.data() as Record<string, unknown>)['kinfolkId'];
  if (typeof kinfolkId !== 'string' || kinfolkId.trim() === '') return '';
  for (const [card, recordId] of await loadCardLinks(kinfolkId)) if (recordId === id) return card;
  return '';
}
