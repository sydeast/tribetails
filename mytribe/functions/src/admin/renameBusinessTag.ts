import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { z, ZodError } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { TRIBETAILS_CORS } from '../lib/cors';
import { savedByStamp } from '../lib/savedByStamp';
import { retagSavedSegments } from './audienceSegments';

/**
 * renameBusinessTag (owner). Renames one tag on a business tag list
 * (`business_settings.householdTags` or `.petTags`) AND on every household
 * (`kinfolk.tags`) or Kin (`kin.tags`) carrying it (#1990).
 *
 * Before this the only way to fix a typo in a tag name was Remove, which takes
 * the tag off everyone carrying it, then add it again with nobody on it. The
 * name is the key assignments use, so a rename has to rewrite both halves: the
 * list row (keeping its colour and emoji) and each record's `tags` array. The
 * same two halves `removeBusinessTag` deletes.
 *
 * ORDER, AND WHY A RETRY FINISHES IT. The records are rewritten first, in
 * batches, then the list row inside one transaction. If a batch fails, some
 * records already carry the new name and the list still has the old one: the
 * call fails loud, the screen still shows the old name, and pressing Rename
 * again rewrites the records still holding the old name and then the row. A
 * run whose list step finds the old name gone and the new one there (a lost
 * reply, then a retry) reads as done, not as a refusal.
 *
 * REFUSALS, IN PLAIN WORDS, BEFORE ANYTHING IS WRITTEN:
 *   - the old name is not on the list (renamed or removed elsewhere),
 *   - another tag on the list already has the new name (in any casing, the way
 *     `resolveTag` matches). A change of casing alone ("vip" to "VIP") is a
 *     rename of the same tag and is allowed.
 *
 * Owner-only: not in `AUNTIE_ALLOWED_CALLABLES`, the same as
 * `changeBusinessTags` and `removeBusinessTag`.
 */

/** The collection and list field for each scope. The same pairs `removeBusinessTag` uses. */
const SCOPES = {
  household: { collection: 'kinfolk', vocabField: 'householdTags', noun: 'household' },
  pet: { collection: 'kin', vocabField: 'petTags', noun: 'kin' },
} as const;

export const BUSINESS_SETTINGS_DOC = 'business_settings/business_settings';
/** Under Firestore's 500-write batch cap, matching `removeBusinessTag`. */
export const TAG_RENAME_BATCH_SIZE = 400;
/** 40 matches `MAX_TAG_NAME_LENGTH` in changeBusinessTags and the clients. */
const MAX_TAG_NAME_LENGTH = 40;

/** Refusal codes a client can read off `details.code`. */
export const TAG_EXISTS_CODE = 'tag_exists';
export const TAG_MISSING_CODE = 'tag_missing';
export const TAG_UNCHANGED_CODE = 'tag_unchanged';

const Name = z
  .string()
  .trim()
  .min(1, 'A tag name is required.')
  .max(MAX_TAG_NAME_LENGTH, `A tag name must be ${MAX_TAG_NAME_LENGTH} characters or fewer.`);

// Exported so `test/callableContract.test.ts` can freeze the request shape:
// three clients (admin web, admin Android, desktop console) build it by hand.
export const Args = z
  .object({
    scope: z.enum(['household', 'pet']),
    from: Name,
    to: Name,
  })
  .strict();

export const Result = z
  .object({
    ok: z.literal(true),
    scope: z.enum(['household', 'pet']),
    from: z.string().min(1),
    to: z.string().min(1),
    /** Households (or Kin) whose tags were rewritten. */
    recordsTouched: z.number().int().min(0),
    updatedAt: z.string(),
    updatedBy: z.string(),
  })
  .strict();

export type RenameBusinessTagResult = z.infer<typeof Result>;

/** Trim and collapse whitespace runs, mirroring `normalizeTagName` on every client. */
function normalizeTagName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/** The comparison key: normalized, then lowercased, the way `resolveTag` matches. */
function tagKey(name: string): string {
  return normalizeTagName(name).toLowerCase();
}

function rowName(row: unknown): string | null {
  if (row === null || typeof row !== 'object') return null;
  const name = (row as Record<string, unknown>)['name'];
  return typeof name === 'string' ? name : null;
}

function readTagNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((t): t is string => typeof t === 'string');
}

/**
 * A record's tags with the old name replaced by the new one, in place, and any
 * second copy of the new name dropped (a record could already hold a stray
 * copy of it). Pure; exported for the tests.
 */
export function renamedTags(tags: string[], fromKey: string, to: string): string[] {
  const toKey = tagKey(to);
  const out: string[] = [];
  let placed = false;
  for (const t of tags) {
    const k = tagKey(t);
    if (k === fromKey || k === toKey) {
      if (!placed) out.push(to);
      placed = true;
    } else {
      out.push(t);
    }
  }
  return out;
}

/**
 * The list after the rename, or the refusal. Pure; exported for the tests.
 * `done` is true when the list already holds the new name and not the old one
 * (a retry after a lost reply): nothing is left to write.
 */
export function renameInList(
  list: unknown[],
  from: string,
  to: string,
): { next: unknown[]; done: boolean } | { refusal: { code: string; message: string } } {
  const fromKey = tagKey(from);
  const toKey = tagKey(to);
  const at = list.findIndex((row) => {
    const n = rowName(row);
    return n !== null && tagKey(n) === fromKey;
  });
  const clash = list.findIndex((row, i) => {
    const n = rowName(row);
    return i !== at && n !== null && tagKey(n) === toKey;
  });
  if (at < 0) {
    if (clash >= 0) return { next: list, done: true };
    return {
      refusal: {
        code: TAG_MISSING_CODE,
        message: `The tag list changed since this screen opened: "${from}" is no longer on it. Reload and try again.`,
      },
    };
  }
  if (clash >= 0) {
    return {
      refusal: {
        code: TAG_EXISTS_CODE,
        message: `A "${normalizeTagName(rowName(list[clash]) ?? to)}" tag already exists.`,
      },
    };
  }
  const next = [...list];
  // The stored row keeps its colour, emoji and any field this server does not
  // know about; only the name changes.
  next[at] = { ...(list[at] as Record<string, unknown>), name: to };
  return { next, done: false };
}

function refuse(code: string, message: string, scope: string, from: string): never {
  throw new HttpsError('failed-precondition', message, { code, scope, name: from });
}

export async function renameBusinessTagHandler(
  req: CallableRequest<unknown>,
): Promise<RenameBusinessTagResult> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  let args: z.infer<typeof Args>;
  try {
    args = Args.parse(req.data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', err.issues[0]?.message ?? 'That rename could not be read.', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  const scope = SCOPES[args.scope];
  const from = normalizeTagName(args.from);
  const to = normalizeTagName(args.to);
  if (from === to) {
    refuse(TAG_UNCHANGED_CODE, 'The new name is the same as the old one.', args.scope, from);
  }
  const fromKey = tagKey(from);

  const firestore = db();
  const settingsRef = firestore.doc(BUSINESS_SETTINGS_DOC);

  // Checked before any record is touched, so a refused rename writes nothing.
  const before = (await settingsRef.get()).data() ?? {};
  const precheck = renameInList(
    Array.isArray(before[scope.vocabField]) ? (before[scope.vocabField] as unknown[]) : [],
    from,
    to,
  );
  if ('refusal' in precheck) refuse(precheck.refusal.code, precheck.refusal.message, args.scope, from);

  // Same read as removeBusinessTag: tags are a small array per record and the
  // match is case-insensitive, which `array-contains` cannot do.
  const snap = await firestore.collection(scope.collection).get();
  const carriers = snap.docs
    .map((d) => ({ id: d.id, tags: readTagNames((d.data() ?? {})['tags']) }))
    .filter((row) => row.tags.some((t) => tagKey(t) === fromKey));

  let recordsTouched = 0;
  for (let i = 0; i < carriers.length; i += TAG_RENAME_BATCH_SIZE) {
    const chunk = carriers.slice(i, i + TAG_RENAME_BATCH_SIZE);
    const batch = firestore.batch();
    for (const row of chunk) {
      batch.set(
        firestore.collection(scope.collection).doc(row.id),
        { tags: renamedTags(row.tags, fromKey, to), updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
    }
    try {
      await batch.commit();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logEvent({
        severity: 'error',
        function: 'renameBusinessTag',
        event: 'tag.rename.failed',
        uid,
        errorMessage: message,
        extra: { scope: args.scope, recordsTouched, carriers: carriers.length },
      });
      throw new HttpsError(
        'internal',
        `The rename stopped after ${recordsTouched} of ${carriers.length} ${scope.noun === 'kin' ? 'Kin' : 'households'}. Press Rename again to finish it.`,
      );
    }
    recordsTouched += chunk.length;
  }

  // #2647: a saved audience segment naming the old household tag takes the new
  // name. Before the vocabulary, so a failure is finished by pressing Rename again.
  const segmentsTouched = args.scope === 'household' ? await retagSavedSegments(firestore, fromKey, to) : [];

  const stamp = savedByStamp(uid);
  const outcome = await firestore.runTransaction(async (tx) => {
    const stored = ((await tx.get(settingsRef)).data() ?? {}) as Record<string, unknown>;
    const list = Array.isArray(stored[scope.vocabField]) ? (stored[scope.vocabField] as unknown[]) : [];
    const renamed = renameInList(list, from, to);
    if ('refusal' in renamed) return renamed;
    if (!renamed.done) tx.set(settingsRef, { [scope.vocabField]: renamed.next, ...stamp }, { merge: true });
    return renamed;
  });
  if ('refusal' in outcome) refuse(outcome.refusal.code, outcome.refusal.message, args.scope, from);

  await writeAuditEntry({
    status: 'SUCCESS',
    event: AUDIT_EVENTS.BUSINESS_TAG_RENAMED,
    severity: 'info',
    actorRole: 'AUNTIE',
    actorUid: uid,
    targetCollection: scope.collection,
    description: `Renamed the ${args.scope === 'household' ? 'household' : 'Kin'} tag "${from}" to "${to}" on ${recordsTouched} ${scope.noun === 'kin' ? 'Kin' : recordsTouched === 1 ? 'household' : 'households'}`,
    payload: { scope: args.scope, from, to, recordsTouched, recordIds: carriers.map((c) => c.id), segmentsTouched },
  }).catch((err) => {
    logEvent({
      severity: 'warn',
      function: 'renameBusinessTag',
      event: 'audit.write.failed',
      uid,
      errorMessage: (err as Error)?.message,
    });
  });

  logEvent({
    severity: 'info',
    function: 'renameBusinessTag',
    event: 'admin.tag.renamed',
    uid,
    extra: { scope: args.scope, recordsTouched },
  });

  return { ok: true, scope: args.scope, from, to, recordsTouched, ...stamp };
}

export const renameBusinessTag = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('renameBusinessTag', renameBusinessTagHandler),
);
