import { collection, doc, onSnapshot } from 'firebase/firestore';
import { addDoc, setDoc } from '../lib/firestoreWrite';
import { call } from '../lib/fns';
import { db } from '../lib/firebase';
import { getAuthState } from '../lib/auth';
import { checklistHasContent } from '../lib/kinTaleChecklist';
import type { FieldResponse } from '../lib/kinTale/model';
import { householdNoticeOf, type HouseholdNotice } from '../lib/householdNoticeWords';
import type { WritingVoice } from '../lib/voices';

/**
 * The write-side counterpart to `api/kinTales.ts` (list/read only). Confirmed
 * against three independent sources, not assumed from the Kotlin model alone:
 *
 *  - `firestore.rules:181`, `match /kin_care_reports/{reportId}`, `allow
 *    create: if isAuntie() || testOwnsIncoming()` / `allow update: if
 *    isAuntie() || testOwnsExisting()`: an admin writes DRAFTS of this
 *    collection DIRECTLY from the client SDK. There is no `createKinTaleReport`
 *    / `updateKinTaleReport` Cloud Function. The SEND is the one exception,
 *    since #2058: it goes through the `sendKinTaleReport` callable, so the
 *    tale's own copy of its care tasks is taken in the same write (see
 *    `sendKinTale` below). `onKinTaleUpdate.ts` fires `kintale.published` on the
 *    DRAFT->SENT flip `sendKinTale` performs below — that trigger is the ONLY
 *    thing that tells the household a web-composed KinTale exists — and
 *    `kintale.note.added` for a later post-send edit. `onKinTaleCreate.ts` fires
 *    only for a report created already SENT, so the draft `saveKinTaleDraft`
 *    writes is silent.
 *  - `FirestoreInterop.wasmJs.kt#platformCreateKinTaleReport` /
 *    `#platformUpdateKinTaleReport`, the wasm's real writers: `addDoc`/`setDoc`
 *    on `kin_care_reports`, stamping `createdAt`/`updatedAt` via a
 *    client-computed ISO string (`nowIsoUtc()`), never
 *    `FieldValue.serverTimestamp()`, matching every other date field already
 *    documented as opaque text in `api/kinTales.ts`.
 *  - The send transition used to be a client `writeBatch` mirroring
 *    `firebase-bridge.js`'s `markKinTaleReportSent`. Since #2058 the server
 *    does the same two writes (the report to `SENT`, the parent
 *    `kin_care_sessions` doc's `reportIds`/`sentReportCount` transforms) plus
 *    the care-task copy, in one transaction.
 *
 * DELIBERATE DIVERGENCE from the wasm on UPDATE: the wasm always overwrites
 * the WHOLE document (`setDoc` with the client's complete in-memory
 * `KinCareReport`, every field, because that object is what it read the doc
 * into in the first place). This screen's `KinTaleDraft` is a deliberate
 * SUBSET (the `KinTaleEntry`/`SessionEntry` "subset type, not a blind mirror"
 * convention already used by the read side): it does not carry
 * `formValues`/the orphan-triage fields, because this compose surface doesn't
 * render them (`fieldResponses` and, since #2051, `petMoodSelections` are
 * written per key). `setDoc`-ing that subset
 * WITHOUT `{ merge: true }` would silently ERASE those fields on every save,
 * a worse defect than anything the AO-12/AO-18 fixes document elsewhere
 * (silent data loss, not just a display mistake). `{ merge: true }` is the
 * fix: only the fields this screen actually edits are touched, on both
 * create and update.
 */

export interface KinTaleDraft {
  /** Absent on a not-yet-created draft; the compose screen scaffolds a blank one from a session. */
  _id?: string;
  /**
   * REQUIRED even on create, unlike the read-side `KinTaleEntry`: the send
   * transition below has to reach the parent `kin_care_sessions` doc, so a
   * draft with no `sessionId` could never be sent, only ever saved.
   */
  sessionId: string;
  kinfolkId: string;
  kinfolkName: string;
  kinIds: string[];
  serviceType: string;
  /** Free-text ISO instant, same caveat as `KinTaleEntry.visitDate`. */
  visitDate: string;
  /** Same caveat. */
  arrivedAt: string;
  title: string;
  /**
   * True when Auntie's generator wrote this title and the operator has not
   * replaced it. Mirrors the field MyTribe's backfill stamps
   * (`aiBatchPollCron.ts` writes `titleGeneratedByAi: true`), so a title's
   * provenance reads the same whether it was written live at compose time or
   * filled in later by the cron.
   *
   * The generator sets it ONLY over a blank title, and any keystroke in the
   * headline field clears it back to false. An operator's own words are never
   * labelled as the machine's.
   */
  titleGeneratedByAi: boolean;
  bodyCopy: string;
  /**
   * `media_files` document ids, in attach order. Append-only from this screen,
   * matching Android (`KinTaleReportViewModel.kt:654`). Detaching filters the id
   * out of this list and deliberately does NOT delete the `media_files` doc, so
   * the photo stays in the Den's gallery, exactly as Android's `removeMedia`
   * (`:674-682`) behaves.
   */
  mediaFileIds: string[];
  /**
   * The `kintale_templates` doc id this recap was composed against, or `''` for
   * the built-in default. Stamped once at scaffold time and never re-derived,
   * mirroring `scaffoldReport` on both Kotlin composers
   * (`KinTaleReportViewModel.kt:366`, `KinTaleComposeScreen.kt:1167`), each of
   * which strips its own sentinel id so it never reaches Firestore.
   *
   * Not bookkeeping: the send reads it to take the tale's own copy of its
   * care tasks (#2058, `sendKinTaleReport`), so without it the copy would be
   * the built-in template's items regardless of which template the visit was
   * actually captured under.
   */
  templateId: string;
  /**
   * Captured checklist answers, keyed `"$kinId|$fieldKey"` (bare `fieldKey` for
   * a per-visit item). Built and read exclusively through
   * `lib/kinTaleChecklist.ts`, whose header documents the wire shape and why
   * unticking writes `false` rather than deleting the entry.
   */
  fieldResponses: Record<string, FieldResponse>;
  /**
   * #2051: each Kin's mood, `kinId -> moodOption.key` off the template's
   * palette (Android `petMoodSelections`, `Models.kt`). Picking a mood sets it;
   * picking another replaces it, as on Android. Saved per Kin, the way
   * `fieldResponses` is saved per answer, so a mood another client set for a
   * different Kin is left alone. Absent on a draft built before this.
   */
  petMoodSelections?: Record<string, string>;
  /**
   * #2052: the Auntie's own typed notes, kept from the moment she took a draft
   * Ask Auntie wrote, so "Back to my notes" still works after the composer is
   * closed and reopened. Blank (or absent, on a draft saved before this) means
   * there is nothing to put back. Staff only: `kin_care_reports` has no Kinfolk
   * read, the portal's feed copies named fields, and the send removes it.
   */
  keptNotes?: string;
  /**
   * #2052: the draft as it went into the note when she took it. Kept with
   * `keptNotes` so asking Auntie again after a reopen still works from her
   * notes while the note is the untouched draft, and from the note once she
   * has changed it.
   */
  keptNotesDraft?: string;
}

/**
 * True when a draft has enough real content to be worth persisting or
 * sending. Mirrors the wasm composer's own `hasContent()` gate
 * (`KinTaleComposeScreen.kt:1171-1179`): an empty draft never round-trips to
 * Firestore just because the screen opened, and Send stays disabled until
 * there's something to send.
 *
 * A ticked checklist item counts, via `checklistHasContent`. UNTICKING does
 * not: the desktop predicate requires `boolValue == true || stringValue`
 * non-blank, and Android's (`KinTaleReportViewModel.kt:621`) counts any
 * non-empty `fieldResponses` map at all, which means opening the screen and
 * unticking one row mints a Firestore document that records nothing happening.
 * The desktop's is the one both platforms' own "no ghost row" comments are
 * reaching for, so it is the one ported.
 *
 * Still narrower than the wasm's on purpose: this compose surface carries no
 * `petMoodSelections`/`formValues`, so those cannot count toward "has content"
 * here.
 */
export function hasKinTaleContent(
  draft: Pick<KinTaleDraft, 'title' | 'bodyCopy' | 'mediaFileIds' | 'fieldResponses' | 'petMoodSelections'>,
): boolean {
  return (
    draft.title.trim() !== '' ||
    draft.bodyCopy.trim() !== '' ||
    draft.mediaFileIds.length > 0 ||
    checklistHasContent(draft.fieldResponses) ||
    // #2051: a picked mood is something to keep, as on the desktop console.
    Object.keys(draft.petMoodSelections ?? {}).length > 0
  );
}

/**
 * Create or update the draft. Returns the report id on a real write, or
 * `null` when there's nothing worth saving yet (a still-blank new draft),
 * same "no ghost row in Firestore" guard the wasm's own `persistDraft()`
 * applies before ever calling create/update.
 *
 * CREATE stamps `authorId`/`authorDisplayName` off the signed-in admin
 * (falling back to "Auntie", the wasm's own fallback, when the account has no
 * display name) plus `createdAt`/`updatedAt`. UPDATE only restamps
 * `updatedAt`, via `{ merge: true }` (see the file header for why merge, not
 * a full overwrite). Both use a client-computed ISO string, mirroring
 * `nowIsoUtc()`, never `serverTimestamp()`, matching every other field on
 * this doc.
 */
export async function saveKinTaleDraft(draft: KinTaleDraft, loaded?: KinTaleDraft): Promise<string | null> {
  if (!hasKinTaleContent(draft)) return draft._id ?? null;
  const now = new Date().toISOString();

  const fields = draftFields(draft);

  if (draft._id === undefined || draft._id === '') {
    const auth = getAuthState();
    const authorId = auth.status === 'signedIn' ? auth.user.uid : '';
    const authorDisplayName = (auth.status === 'signedIn' ? auth.user.displayName : null)?.trim() || 'Auntie';
    const ref = await addDoc(collection(db, 'kin_care_reports'), {
      ...fields,
      status: 'DRAFT',
      sentAt: '',
      sentVia: '',
      authorId,
      authorDisplayName,
      createdAt: now,
      updatedAt: now,
    });
    return ref.id;
  }

  // #994: an update sends only what changed since `loaded`, the draft as this
  // screen read it or last wrote it. Every editable field used to go out on
  // every save, so a field another client changed meanwhile went back to the
  // value read at load time. `fieldResponses` goes per answer: `{ merge: true }`
  // merges a nested map key by key, so ticking one item leaves the rest alone.
  if (!loaded) throw new Error('saveKinTaleDraft: an update needs the draft as it was loaded');
  const changes = changedDraftFields(loaded, draft);
  if (Object.keys(changes).length === 0) return draft._id;
  await setDoc(doc(db, 'kin_care_reports', draft._id), { ...changes, updatedAt: now }, { merge: true });
  return draft._id;
}

/** The fields a draft save persists. One place, so create and update cannot drift. */
function draftFields(draft: KinTaleDraft) {
  return {
    sessionId: draft.sessionId,
    kinfolkId: draft.kinfolkId,
    kinfolkName: draft.kinfolkName,
    kinIds: draft.kinIds,
    serviceType: draft.serviceType,
    visitDate: draft.visitDate,
    arrivedAt: draft.arrivedAt,
    title: draft.title,
    titleGeneratedByAi: draft.titleGeneratedByAi,
    bodyCopy: draft.bodyCopy,
    mediaFileIds: draft.mediaFileIds,
    templateId: draft.templateId,
    fieldResponses: draft.fieldResponses,
    ...(draft.petMoodSelections !== undefined && Object.keys(draft.petMoodSelections).length > 0
      ? { petMoodSelections: draft.petMoodSelections }
      : {}),
    // Always a string, never null: the Android model decodes a stored null
    // into a non-null field and throws.
    keptNotes: draft.keptNotes ?? '',
    keptNotesDraft: draft.keptNotesDraft ?? '',
  };
}

/** JSON with object keys sorted, so two equal values compare equal whatever order they were built in. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * #994: the persisted fields of `edited` that differ from `loaded`.
 * `fieldResponses` holds only the answers that changed. An answer is never
 * removed from this screen (unticking writes `false`), so a key missing from
 * `edited` is left as stored.
 */
export function changedDraftFields(loaded: KinTaleDraft, edited: KinTaleDraft): Record<string, unknown> {
  const before = draftFields(loaded) as Record<string, unknown>;
  const after = draftFields(edited) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(after)) {
    if (key === 'fieldResponses' || key === 'petMoodSelections') continue;
    if (stableJson(value) !== stableJson(before[key])) out[key] = value;
  }
  const responses: Record<string, FieldResponse> = {};
  for (const [key, answer] of Object.entries(edited.fieldResponses)) {
    if (stableJson(answer) !== stableJson(loaded.fieldResponses[key])) responses[key] = answer;
  }
  if (Object.keys(responses).length > 0) out['fieldResponses'] = responses;
  // #2051: a mood goes per Kin, for the same reason an answer goes per key.
  const moods: Record<string, string> = {};
  for (const [kinId, mood] of Object.entries(edited.petMoodSelections ?? {})) {
    if (mood !== (loaded.petMoodSelections ?? {})[kinId]) moods[kinId] = mood;
  }
  if (Object.keys(moods).length > 0) out['petMoodSelections'] = moods;
  return out;
}

export interface SendKinTaleInput {
  reportId: string;
  sessionId: string;
  /** #2932: the writing voices this KinTale teaches. Left out, Auntie. */
  trainsVoices?: WritingVoice[];
}
/**
 * The send: `kin_care_reports/{reportId}` flips DRAFT -> SENT through the
 * `sendKinTaleReport` callable (#2058). The server does it in ONE transaction
 * with the two things a client batch could not keep together: the tale's own
 * copy of its care tasks (`careTasks`, operator ruling 2026-11-12, stamp at
 * send), read from the template at that same moment, and the visit's record of
 * the send (`reportIds`, `sentReportCount`, `autoCompleteEligible`,
 * `kinTaleDue: false`). It used to be a `writeBatch` here, and a copy taken by
 * a later write could miss a template deleted in between.
 *
 * `sentVia: 'pending'`: this client announces nothing itself, so
 * `onKinTaleUpdate` tells the household on the DRAFT -> SENT flip. A tale that
 * was already sent is left as it is, so a retry cannot count it twice.
 *
 * Fail-loud on a blank id: a send with nowhere to route throws rather than
 * reaching the server. The server reads the visit off the tale itself.
 */
export async function sendKinTale(input: SendKinTaleInput): Promise<void> {
  if (input.reportId.trim() === '') throw new Error('sendKinTale requires a non-blank reportId');
  if (input.sessionId.trim() === '') throw new Error('sendKinTale requires a non-blank sessionId');
  await call<{ reportId: string; sentVia: 'pending'; trainsVoices?: WritingVoice[] }, { ok: true; reportId: string; alreadySent: boolean }>(
    'sendKinTaleReport',
    {
      reportId: input.reportId,
      sentVia: 'pending',
      ...(input.trainsVoices ? { trainsVoices: input.trainsVoices } : {}),
    },
  );
}
/**
 * #1816: where the server records what the household was told about one
 * KinTale send. Built the same way by `functions/src/triggers/onKinTaleUpdate.ts`
 * (`kinTaleSendNoticeId`).
 */
export function kinTaleSendNoticeId(reportId: string): string {
  return `kintale__${reportId}`;
}
/** How long the composer waits for that record before it says it is still checking. */
export const KINTALE_NOTICE_WAIT_MS = 12_000;
/**
 * #1816: what the household was told about a KinTale this screen just sent.
 *
 * The send is a direct Firestore write, so the trigger that announces it is
 * the only thing that knows; it records the outcome at
 * `visit_step_notices/kintale__{reportId}`. This waits for that record.
 * Never rejects: no record in time (or a read refused) answers `null`, which
 * the toast says as "still checking", never as "told" or "not told".
 */
export function awaitKinTaleSendNotice(reportId: string, waitMs = KINTALE_NOTICE_WAIT_MS): Promise<HouseholdNotice | null> {
  const ref = doc(db, 'visit_step_notices', kinTaleSendNoticeId(reportId));
  return new Promise<HouseholdNotice | null>((resolve) => {
    let done = false;
    let unsubscribe: (() => void) | null = null;
    const finish = (notice: HouseholdNotice | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (unsubscribe !== null) unsubscribe();
      resolve(notice);
    };
    const timer = setTimeout(() => finish(null), waitMs);
    const stop = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as { notice?: unknown; notified?: unknown; reason?: unknown };
        finish(
          householdNoticeOf(data.notice) ?? {
            told: data.notified === true,
            reason: typeof data.reason === 'string' ? data.reason : null,
            name: null,
            channels: [],
          },
        );
      },
      (err) => {
        console.warn('[kinTale] could not read what the household was told', err);
        finish(null);
      },
    );
    if (done) stop();
    else unsubscribe = stop;
  });
}
