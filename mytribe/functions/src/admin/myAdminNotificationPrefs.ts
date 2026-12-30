import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { TRIBETAILS_CORS } from '../lib/cors';
import { prefsSetOptions, SaveArgs } from '../notifications/prefsSchema';
import { withAliasedChoicesResolved } from '../notifications/prefs';
import { staffReach, type StaffReach } from '../lib/staffReach';
import type { UserNotificationPrefs } from '../notifications/types';

/**
 * The ADMIN's OWN notification receive-preferences.
 *
 * Same model as the kinfolk portal prefs, but for the operator: stored at
 * `staff/{uid}.notificationPrefs`. The dispatcher already honors these via
 * `loadUserPrefs(uid, 'staff')` in resolveChannels. These callables back the
 * admin's notification settings screen in AuntieOS, where the operator picks,
 * within the channels the business gate enabled, which they actually receive.
 *
 * Admin-gated by wrapAdminCallable. The handler writes the CALLER's own staff
 * doc (req.auth.uid), so an admin can only edit their own prefs.
 */

interface PrefsDto {
  prefs: UserNotificationPrefs;
  updatedAtMs: number | null;
  /**
   * #2910: whether a text or a push can reach the caller at all, so the screen
   * can say a switched-on channel has nowhere to go. Null when unreadable.
   */
  reach: StaffReach | null;
}

export async function getMyAdminNotificationPrefsHandler(
  req: CallableRequest<unknown>,
): Promise<PrefsDto> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  const [snap, reach] = await Promise.all([
    db().collection('staff').doc(uid).get(),
    staffReach(uid, 'getMyAdminNotificationPrefs'),
  ]);
  const data = snap.data() ?? {};
  // #501: aliases resolved here, not in each client. A choice stored under a
  // retired key is honored by `resolveChannels` and invisible to every screen
  // that looks the canonical key up, so the screen draws ON while the
  // dispatcher sends nothing. See withAliasedChoicesResolved.
  const prefs = withAliasedChoicesResolved(
    (data['notificationPrefs'] as UserNotificationPrefs | undefined) ?? {},
  );
  const ts = data['notificationPrefsUpdatedAt'];
  const updatedAtMs =
    ts && typeof (ts as { toMillis?: () => number }).toMillis === 'function'
      ? (ts as { toMillis(): number }).toMillis()
      : null;

  return { prefs, updatedAtMs, reach };
}

export async function saveMyAdminNotificationPrefsHandler(
  req: CallableRequest<unknown>,
): Promise<{ ok: true }> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  const args = SaveArgs.parse(req.data);
  // The same write as the portal handler, on staff/{uid} instead of
  // clients/{uid} — they share PrefsShape precisely so they cannot drift, and a
  // merge set on either one silently keeps a pref the caller removed.
  await db().collection('staff').doc(uid).set(
    {
      notificationPrefs: args.prefs,
      notificationPrefsUpdatedAt: FieldValue.serverTimestamp(),
    },
    prefsSetOptions(),
  );

  logEvent({ severity: 'info', function: 'saveMyAdminNotificationPrefs', event: 'admin.prefs.saved', uid });
  return { ok: true };
}

export const getMyAdminNotificationPrefs = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('getMyAdminNotificationPrefs', getMyAdminNotificationPrefsHandler),
);

export const saveMyAdminNotificationPrefs = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('saveMyAdminNotificationPrefs', saveMyAdminNotificationPrefsHandler),
);
