import { onSchedule } from 'firebase-functions/v2/scheduler';
import { db } from '../lib/firestoreAdmin';
import { sendFromTemplate } from '../lib/sendFromTemplate';
import { wrapScheduled } from '../lib/wrapScheduled';
import { SERIAL, SCHEDULE_RETRY_PERIODIC } from '../lib/runtimeOptions';

const DAILY_DIGEST_PAGE_SIZE = 1000;

export interface ErrorDailyDigestResult {
  sent: boolean;
  total: number;
  truncated: boolean;
}

/**
 * Summarizes the last 24h of failed activity_log entries and emails them to
 * AUNTIE_NOTIFY_EMAIL. Extracted from the schedule wrapper so its query is
 * unit-testable, the same shape as cleanupExpiredShareLinksCore.
 *
 * This queried `auditLog` (severity in [warn, critical], field `event`) since
 * it shipped. The only writer, writeAuditEntry.ts, has never written that
 * collection or those fields: it writes `activity_log` with `actionType` and
 * `status`, so the digest never matched a document. `status` (not `severity`)
 * is the writer's actual failure marker: SECRETS_TRIBEPIN_SET is `severity:
 * 'warn'` for admin visibility even though it succeeded (status SUCCESS), so
 * a severity-based filter sweeps in successes right along with failures.
 */
/** #2181: why a call failed, in plain words, by its error code. */
const REASON_WORDS: Record<string, string> = {
  'invalid-argument': 'bad input',
  'failed-precondition': 'refused, not possible in its current state',
  'permission-denied': 'refused, not allowed',
  unauthenticated: 'refused, not signed in',
  'not-found': 'not found',
  'already-exists': 'already exists',
  'resource-exhausted': 'refused, too many tries',
  aborted: 'interrupted, try again',
  'out-of-range': 'bad input',
  'deadline-exceeded': 'timed out',
  unavailable: 'a service it needs was unavailable',
  internal: 'server fault',
  unknown: 'server fault',
  'data-loss': 'server fault',
  unimplemented: 'server fault',
  cancelled: 'cancelled',
};
function payloadString(payload: unknown, key: string): string | null {
  if (payload === null || typeof payload !== 'object') return null;
  const v = (payload as Record<string, unknown>)[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}
/**
 * #2181: one failure's digest line. A failed call (`ERROR_FUNCTION_FAILURE`)
 * names the function and why it failed, from the payload `wrapCallable`
 * stores (`function`, `code`); a line with no payload still prints its kind.
 */
export function digestLine(data: unknown): string {
  const x = (data ?? {}) as { actionType?: string; familyId?: string; payload?: unknown };
  const fn = payloadString(x.payload, 'function');
  const code = payloadString(x.payload, 'code');
  const reason = code === null ? null : `${REASON_WORDS[code] ?? 'failed'} (${code})`;
  const what = [fn, reason].filter((p): p is string => p !== null).join(': ');
  return `${x.actionType ?? 'UNKNOWN'}${what === '' ? '' : ` ${what}`} fid=${x.familyId ?? '-'}`;
}
export async function errorDailyDigestCore(now: Date): Promise<ErrorDailyDigestResult> {
  if (!process.env.AUNTIE_NOTIFY_EMAIL) return { sent: false, total: 0, truncated: false };

  const cutoff = new Date(now.getTime() - 86400 * 1000);
  // `createdAt` carries the range filter, so it must lead any orderBy
  // (Firestore requires this); descending means a truncated page still
  // shows the most recent failures rather than the oldest ones in the window.
  const snap = await db().collection('activity_log')
    .where('status', '==', 'FAILURE')
    .where('createdAt', '>', cutoff)
    .orderBy('createdAt', 'desc')
    .limit(DAILY_DIGEST_PAGE_SIZE)
    .get();
  if (snap.empty) return { sent: false, total: 0, truncated: false };

  const truncated = snap.size >= DAILY_DIGEST_PAGE_SIZE;
  const lineList = snap.docs.slice(0, 50).map((d) => digestLine(d.data()));
  const lines = lineList.join('\n');
  const truncationText = `(truncated at ${DAILY_DIGEST_PAGE_SIZE}; showing the most recent failures)`;
  const truncationNote = truncated ? `\n${truncationText}` : '';

  await sendFromTemplate('error.daily-digest', process.env.AUNTIE_NOTIFY_EMAIL, {
    date: now.toISOString().slice(0, 10),
    summary: `Total: ${snap.size}\n${lines}${truncationNote}`,
    // #2954: the repo copy walks `failures` with {{#each}}, one list item per
    // failure. Handlebars escapes each item in the html part, so an error
    // message cannot add markup, and no template needs a raw (triple-stash)
    // value. `summary` stays for the stored old-format copy until it is replaced.
    total: snap.size,
    failures: [...lineList, ...(truncated ? [truncationText] : [])],
    sentryUrl: process.env.SENTRY_DASHBOARD_URL ?? '',
  });

  return { sent: true, total: snap.size, truncated };
}

export const errorDailyDigest = onSchedule(
  // One digest email a day to the operator. Keeps the 0.25 vCPU default.
  {
    schedule: 'every day 08:00',
    timeZone: 'America/New_York',
    secrets: ['SMTP2GO_API_KEY', 'EMAIL_FROM', 'SENTRY_DSN'],
    ...SERIAL,
    ...SCHEDULE_RETRY_PERIODIC,
  },
  wrapScheduled('errorDailyDigest', async () => {
    await errorDailyDigestCore(new Date());
  }),
);
