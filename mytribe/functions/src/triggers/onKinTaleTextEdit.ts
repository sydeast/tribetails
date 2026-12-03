import {
  onDocumentWrittenWithAuthContext,
  type Change,
  type DocumentSnapshot,
  type FirestoreAuthEvent,
} from 'firebase-functions/v2/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { auth } from '../lib/firestoreAdmin';
import { isOwnerClaim, type StaffToken } from '../lib/staffGate';
import { logEvent } from '../lib/logger';
import { wrapTrigger } from '../lib/wrapTrigger';

/**
 * WHO ELSE WROTE A KINTALE'S WORDS. Ask Auntie's voice learns from a sent
 * KinTale only when the owner alone wrote it (#2867,
 * `auntieos-admin/web/functions/ownWriting.js`). `authorId` says who made the
 * draft and `sentByUid` who sent it, but a draft's text stays open to every
 * staff user on purpose: "Finish the KinTale" reopens the visit's one draft
 * for whoever is on the visit (#2040). So an Auntie's words could sit in a
 * draft the owner made and then sent, and nothing on the tale said so.
 *
 * This trigger says so. When a write changes a text field (`TEXT_FIELDS`)
 * and the signed-in writer is not the owner, it adds the writer's uid to
 * `textEditorUids`. No client writes that field (`firestore.rules`), and the
 * voice skips a tale whose list holds any uid that is not the owner's.
 *
 * WHO THE WRITER IS. The event carries `authType` and `authId`. Neither value
 * is documented for Firestore: a client write has been seen as `api_key` with
 * the signed-in uid, an Admin SDK write as `unknown` with the service
 * account's email, and the emulator sends `unknown` with a fake email on
 * every write. So `authType` decides only the plain cases (a service account,
 * the system, no credentials), and `authId` is looked up in Auth:
 *   - no Auth user with that id (a service account, a fake id): not a person,
 *     nothing recorded. The server's own writes (the send stamping kept
 *     notes, a title backfill) land here.
 *   - the owner claim (`isOwnerClaim`): the owner's own words, nothing
 *     recorded.
 *   - any other user: recorded.
 *   - a lookup that fails for another reason: recorded. The voice resolves
 *     every uid again when it reads, so the owner's uid recorded by mistake
 *     still counts as hers, and an Auntie's edit is never lost to a blip.
 *
 * ITS OWN WRITE does not loop: it changes `textEditorUids` and nothing in
 * `TEXT_FIELDS`, so the event it causes stops at the text check, before any
 * lookup. A uid already on the list is not written again.
 */

/** The fields that carry a KinTale's words. Same list as the sent-tale edit rule in `firestore.rules`. */
export const TEXT_FIELDS = [
  'title',
  'bodyCopy',
  'mediaFileIds',
  'fieldResponses',
  'petMoodSelections',
  'formValues',
  'keptNotes',
  'keptNotesDraft',
] as const;

/** The server-only list of uids other than the owner that wrote a tale's text. */
export const TEXT_EDITORS_FIELD = 'textEditorUids';

type ReportData = Record<string, unknown>;

export type KinTaleTextEditEvent = FirestoreAuthEvent<Change<DocumentSnapshot> | undefined, { reportId: string }>;

/** Same codes `lib/kinTaleTemplateAudit.ts` reads as "no such user". */
const NOT_A_USER = new Set(['auth/user-not-found', 'auth/invalid-uid', 'auth/argument-error']);

/** Principals that are never a person writing a tale. */
const NOT_A_PERSON_AUTH_TYPES = new Set(['service_account', 'system', 'unauthenticated']);

/** JSON with object keys sorted, so a map read back in another key order is the same value. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value) ?? 'null';
}

/** The text fields this write changed. A create counts every text field it carries. */
export function changedTextFields(before: ReportData | undefined, after: ReportData | undefined): string[] {
  if (!after) return [];
  const was = before ?? {};
  return TEXT_FIELDS.filter((field) => {
    if (!before) return field in after;
    return stableJson(was[field]) !== stableJson(after[field]);
  });
}

export type WriterVerdict = 'not-a-person' | 'owner' | 'editor';

/** Who wrote this event, as far as recording goes. Exported for the tests. */
export async function textWriterOf(
  event: Pick<KinTaleTextEditEvent, 'authType' | 'authId'>,
): Promise<{ uid: string | null; verdict: WriterVerdict; lookup?: string }> {
  const uid = typeof event.authId === 'string' ? event.authId.trim() : '';
  if (uid === '' || NOT_A_PERSON_AUTH_TYPES.has(String(event.authType))) {
    return { uid: null, verdict: 'not-a-person' };
  }
  try {
    const user = await auth().getUser(uid);
    if (isOwnerClaim((user.customClaims ?? {}) as StaffToken)) return { uid, verdict: 'owner' };
    return { uid, verdict: 'editor' };
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && NOT_A_USER.has(code)) return { uid: null, verdict: 'not-a-person' };
    return { uid, verdict: 'editor', lookup: typeof code === 'string' ? code : 'failed' };
  }
}

function editorsOn(data: ReportData | undefined): string[] {
  const raw = data?.[TEXT_EDITORS_FIELD];
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
}

/** Firestore NOT_FOUND, as the Admin SDK reports an update to a deleted document. */
function isNotFound(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 5 || code === 'not-found' || code === 'NOT_FOUND';
}

export async function onKinTaleTextEditHandler(event: KinTaleTextEditEvent): Promise<void> {
  const reportId = event.params.reportId;
  const beforeSnap = event.data?.before;
  const afterSnap = event.data?.after;
  if (!afterSnap?.exists) return;
  const before = beforeSnap?.exists ? (beforeSnap.data() as ReportData | undefined) : undefined;
  const after = afterSnap.data() as ReportData | undefined;

  const changed = changedTextFields(before, after);
  if (changed.length === 0) return;

  const writer = await textWriterOf(event);
  const already = writer.uid !== null && editorsOn(after).includes(writer.uid);
  const record = writer.verdict === 'editor' && writer.uid !== null && !already;
  logEvent({
    severity: 'info',
    function: 'onKinTaleTextEdit',
    event: record ? 'kintale.text_editor.recorded' : 'kintale.text_editor.skipped',
    extra: {
      reportId,
      authType: String(event.authType ?? ''),
      verdict: writer.verdict,
      alreadyListed: already,
      fields: changed,
      ...(writer.lookup ? { lookup: writer.lookup } : {}),
    },
  });
  if (!record) return;

  try {
    // `update`, never a merge: a tale deleted meanwhile is not brought back as a stub.
    await afterSnap.ref.update({ [TEXT_EDITORS_FIELD]: FieldValue.arrayUnion(writer.uid) });
  } catch (err) {
    if (isNotFound(err)) return;
    throw err;
  }
}

export const onKinTaleTextEdit = onDocumentWrittenWithAuthContext(
  {
    document: 'kin_care_reports/{reportId}',
    region: 'us-central1',
    secrets: ['SENTRY_DSN'],
  },
  wrapTrigger('onKinTaleTextEdit', onKinTaleTextEditHandler),
);
