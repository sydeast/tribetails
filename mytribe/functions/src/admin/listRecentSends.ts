import { onCall, CallableRequest } from 'firebase-functions/v2/https';
import { db } from '../lib/firestoreAdmin';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { TRIBETAILS_CORS } from '../lib/cors';
import { logEvent } from '../lib/logger';
import { previewOf } from '../lib/conversations';

/**
 * Recent sends + their engagement counts, for the Communicate "Recent" panel.
 * external_messages has no client read rule (admin-SDK-only collection), so
 * this callable is the read path. Recipient is already redacted at write time.
 *
 * ── WHAT COUNTS AS A SEND (#1610) ─────────────────────────────────────────
 * Recent read `external_messages` alone, which only `sendExternalMessage`
 * writes. A broadcast writes `broadcasts/{id}` and an Inbox reply writes into
 * the household's conversation, so the panel said "No external sends yet"
 * while the Inbox showed messages the operator had sent. Three ledgers now
 * feed it, newest first, each row tagged with its `kind`:
 *
 *   external   a 1:1 email or text (sendExternalMessage), with provider counts
 *   broadcast  one row per broadcast, `recipientCount` households
 *   reply      the latest Auntie reply in each conversation thread
 *
 * #2066: the reply rows are every Auntie message, newest first, read with one
 * collection-group query over the threads' `messages` (index on senderRole +
 * createdAtMs). They used to come from the thread SUMMARIES, which hold only
 * the latest message, so a reply dropped out of Recent as soon as the
 * household wrote again, and an earlier reply in the same thread never showed.
 * While that query cannot run (the index still building), the summaries are
 * the fallback, so the panel never goes blank over it.
 *
 * The collection names are literals rather than imports so this light read
 * does not load the broadcast sender (Twilio, the mailer) on a cold start.
 */

export type RecentSendKind = 'external' | 'broadcast' | 'reply';

export interface RecentSend {
  id: string;
  kind: RecentSendKind;
  /** `email` | `sms` for external; `broadcast` or `message` otherwise. */
  channel: string;
  recipientRedacted: string;
  subject: string | null;
  sentAtMs: number;
  counts: { delivered: number; opened: number; clicked: number; bounced: number; failed: number };
  lastEvent: string | null;
  /** Broadcast only: households targeted. */
  recipientCount?: number;
  /** Broadcast only: the channels it went out on. */
  channels?: string[];
  /** Reply only: the start of what Auntie wrote. */
  preview?: string;
}

const PER_SOURCE = 30;
const zero = (): RecentSend['counts'] => ({ delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 0 });
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * #2068: `household` is the name of the household the send went to, when the
 * row names one (a Communicate draft send). Inbox reply rows are titled by the
 * household, so this row is too; a one-off send to a typed address, or a row
 * written before the household was kept, keeps its masked address.
 */
export function externalRow(id: string, x: Record<string, unknown>, household = ''): RecentSend {
  const c = (x.counts as Record<string, number> | undefined) ?? {};
  return {
    id,
    kind: 'external',
    channel: str(x.channel),
    recipientRedacted: household.trim() || str(x.recipientRedacted),
    subject: (x.subject as string | null) ?? null,
    sentAtMs: num(x.sentAtMs),
    counts: {
      delivered: c.delivered ?? 0,
      opened: c.opened ?? 0,
      clicked: c.clicked ?? 0,
      bounced: c.bounced ?? 0,
      failed: c.failed ?? 0,
    },
    lastEvent: (x.lastEvent as string | null) ?? null,
  };
}

export function broadcastRow(id: string, x: Record<string, unknown>): RecentSend {
  const channels = Array.isArray(x.channels)
    ? (x.channels as unknown[]).filter((c): c is string => typeof c === 'string')
    : [];
  return {
    id: `broadcast_${id}`,
    kind: 'broadcast',
    channel: 'broadcast',
    recipientRedacted: str(x.criteriaDescription),
    subject: typeof x.subject === 'string' && x.subject !== '' ? x.subject : null,
    sentAtMs: num(x.sentAtMs),
    counts: zero(),
    lastEvent: null,
    recipientCount: num(x.recipientCount),
    channels,
  };
}

/** A thread summary as a reply row, or null when the household spoke last. */
export function replyRow(id: string, x: Record<string, unknown>): RecentSend | null {
  if (str(x.lastSenderRole).trim().toLowerCase() !== 'auntie') return null;
  return {
    id: `reply_${id}`,
    kind: 'reply',
    channel: 'message',
    recipientRedacted: str(x.kinfolkName).trim() || 'Household',
    subject: null,
    sentAtMs: num(x.lastMessageAtMs),
    counts: zero(),
    lastEvent: null,
    preview: str(x.lastMessagePreview),
  };
}

/**
 * #2066: one Auntie message as a reply row. `kinfolkId` is the thread's id and
 * `kinfolkName` its household; null for a message that is not Auntie's. Pure.
 */
export function messageReplyRow(
  kinfolkId: string,
  messageId: string,
  x: Record<string, unknown>,
  kinfolkName: string,
): RecentSend | null {
  if (str(x.senderRole).trim().toLowerCase() !== 'auntie') return null;
  return {
    id: `reply_${kinfolkId}_${messageId}`,
    kind: 'reply',
    channel: 'message',
    recipientRedacted: kinfolkName.trim() || 'Household',
    subject: null,
    sentAtMs: num(x.createdAtMs),
    counts: zero(),
    lastEvent: null,
    preview: previewOf(str(x.body)),
  };
}

/** #2066: every recent Auntie reply, or null when the query cannot run (the summaries stand in). */
async function auntieReplyRows(): Promise<RecentSend[] | null> {
  let snap: FirebaseFirestore.QuerySnapshot;
  try {
    snap = await db()
      .collectionGroup('messages')
      .where('senderRole', '==', 'auntie')
      .orderBy('createdAtMs', 'desc')
      .limit(PER_SOURCE)
      .get();
  } catch (err) {
    logEvent({
      severity: 'warn',
      function: 'listRecentSends',
      event: 'recent.replies.query_failed',
      extra: { error: err instanceof Error ? err.message : String(err) },
    });
    return null;
  }
  // Only a thread's messages: `conversations/{kinfolkId}/messages/{id}`.
  const threadOf = (path: string): string => {
    const segs = path.split('/');
    return segs.length === 4 && segs[0] === 'conversations' && segs[2] === 'messages' ? (segs[1] ?? '') : '';
  };
  const inThread = snap.docs.filter((d) => threadOf(d.ref.path) !== '');
  const threadIds = [...new Set(inThread.map((d) => threadOf(d.ref.path)))];
  const names = new Map<string, string>();
  if (threadIds.length > 0) {
    try {
      const threads = await db().getAll(...threadIds.map((id) => db().collection('conversations').doc(id)));
      for (const t of threads) names.set(t.id, str((t.data() ?? {}).kinfolkName));
    } catch {
      // "Household" is still a true title.
    }
  }
  return inThread
    .map((d) => {
      const kinfolkId = threadOf(d.ref.path);
      return messageReplyRow(kinfolkId, d.id, d.data() as Record<string, unknown>, names.get(kinfolkId) ?? '');
    })
    .filter((r): r is RecentSend => r !== null);
}

/** Newest first across all three ledgers, capped. Pure. */
export function mergeRecentSends(rows: RecentSend[], cap = PER_SOURCE * 2): RecentSend[] {
  return [...rows].sort((a, b) => b.sentAtMs - a.sentAtMs).slice(0, cap);
}

export async function listRecentSendsHandler(_req: CallableRequest<unknown>): Promise<{ sends: RecentSend[] }> {
  const [external, broadcasts, replies] = await Promise.all([
    db().collection('external_messages').orderBy('sentAtMs', 'desc').limit(PER_SOURCE).get(),
    db().collection('broadcasts').orderBy('sentAtMs', 'desc').limit(PER_SOURCE).get(),
    auntieReplyRows(),
  ]);
  const threads =
    replies === null ? await db().collection('conversations').orderBy('lastMessageAtMs', 'desc').limit(PER_SOURCE).get() : null;
  const names = await householdNames(external.docs.map((d) => str((d.data() as Record<string, unknown>).kinfolkId)));
  const rows: RecentSend[] = [
    ...external.docs.map((d) => {
      const x = d.data() as Record<string, unknown>;
      return externalRow(d.id, x, names.get(str(x.kinfolkId)) ?? '');
    }),
    ...broadcasts.docs.map((d) => broadcastRow(d.id, d.data() as Record<string, unknown>)),
    ...(replies ??
      (threads?.docs ?? [])
        .map((d) => replyRow(d.id, d.data() as Record<string, unknown>))
        .filter((r): r is RecentSend => r !== null)),
  ];
  return { sends: mergeRecentSends(rows) };
}

/** #2068: household names by kinfolk id, read in one batch. A failed read titles the rows by their masked address. */
async function householdNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id) => id.trim() !== ''))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  try {
    const snaps = await db().getAll(...unique.map((id) => db().collection('kinfolk').doc(id)));
    for (const snap of snaps) {
      if (!snap.exists) continue;
      const k = (snap.data() ?? {}) as Record<string, unknown>;
      const name = [str(k.firstName).trim(), str(k.lastName).trim()].filter(Boolean).join(' ');
      if (name !== '') names.set(snap.id, name);
    }
  } catch {
    // The masked address is still a true title.
  }
  return names;
}

export const listRecentSends = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('listRecentSends', listRecentSendsHandler),
);
