import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { wrapCallable } from '../lib/wrapCallable';
import { auth } from '../lib/firestoreAdmin';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { auditActorPayload, resolveAuditActor } from '../lib/auditActor';
import { forgetSession } from '../lib/sessionRevocation';
import { TRIBETAILS_CORS } from '../lib/cors';

/**
 * #2909: the app a sign-out came from, in the words the Activity Log shows.
 * The only caller is the MyTribe portal's Sign out. AuntieOS signs out one
 * device and never calls this, so an AuntieOS session that ends here was ended
 * from the portal, on the same account.
 */
const SIGNED_OUT_FROM: Readonly<Record<string, string>> = {
  web: 'MyTribe website',
  android: 'MyTribe Android app',
  desktop: 'MyTribe desktop app',
};

/**
 * `source` is a label for the log and nothing else. A value this does not know,
 * or none (an app installed before #2909), must never stop a sign-out, so it is
 * read here rather than validated.
 */
function signedOutFrom(data: unknown): string | null {
  const source = (data as { source?: unknown } | null | undefined)?.source;
  return typeof source === 'string' && Object.hasOwn(SIGNED_OUT_FROM, source) ? SIGNED_OUT_FROM[source]! : null;
}

export async function signOutAllDevicesHandler(req: CallableRequest<unknown>): Promise<{ ok: true }> {
  if (!req.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  await auth().revokeRefreshTokens(req.auth.uid);
  // #557: this instance cached "not revoked" for this uid on the way in. Drop
  // it, or the very instance that performed the revoke goes on serving its own
  // stale answer for the rest of the TTL. Other warm instances are out of
  // reach from here — the short TTL is what bounds them.
  forgetSession(req.auth.uid);
  // #2120: staff are stored as staff, a household member by her own role.
  const actor = await resolveAuditActor(req.auth, 'signOutAllDevices');
  const from = signedOutFrom(req.data);
  await writeAuditEntry({
    status: 'SUCCESS',
    event: AUDIT_EVENTS.AUTH_LOGOUT_ALL,
    severity: 'info',
    actorRole: actor.actorRole,
    actorUid: req.auth.uid,
    description:
      from === null
        ? 'Signed out on every device. Which app it was done from was not recorded.'
        : `Signed out on every device, from the ${from}.`,
    payload: { ...auditActorPayload(actor), ...(from === null ? {} : { signedOutFrom: from }) },
  });
  return { ok: true };
}

export const signOutAllDevices = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapCallable('signOutAllDevices', signOutAllDevicesHandler),
);
