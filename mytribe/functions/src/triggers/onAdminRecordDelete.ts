import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { auth as authAdmin } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { wrapTrigger } from '../lib/wrapTrigger';

/**
 * #2248: removing an owner's admin claim takes the account off the business
 * admin list and unregisters its admin-app devices, in one logged step.
 *
 * `setAdminClaim` (the admin functions codebase) revokes the claim and then
 * deletes `admins/{uid}`. Before this, nothing else changed: the uid stayed on
 * `businessSettings/admins.uids` and kept getting business notices. This
 * trigger runs on that delete, reads the account's claims as they are now,
 * and hands off to `endOwnerBusinessAccess` (`lib/staffAccessEnd.ts`), which
 * keeps an account that still holds the owner claim or is on the allowlist,
 * and writes nothing when there is nothing to change, so a redelivered event
 * is a no-op.
 *
 * A failed claims read changes nothing: an owner is never dropped over a
 * lookup blip. No sign-in account at all reads as "not an owner".
 */
export const onAdminRecordDelete = onDocumentDeleted(
  // AUNTIE_OPERATOR_UIDS so the owner check sees the allowlist half of
  // "owner"; without the binding it reads nothing and an allowlisted owner
  // whose record was deleted by hand would be taken off the list.
  { document: 'admins/{uid}', region: 'us-central1', secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapTrigger('onAdminRecordDelete', async (event) => {
    const uid = event.params.uid;
    let claimsNow: Record<string, unknown> | null;
    try {
      claimsNow = ((await authAdmin().getUser(uid)).customClaims ?? {}) as Record<string, unknown>;
    } catch (e) {
      if ((e as { code?: unknown })?.code !== 'auth/user-not-found') {
        logEvent({
          severity: 'warn',
          function: 'onAdminRecordDelete',
          event: 'claim.read.failed',
          uid,
          extra: { err: String(e), note: 'business admin list left as it was' },
        });
        return;
      }
      claimsNow = null;
    }
    // Loaded here, not at the top: keeps the trigger's cold start small, as
    // `onClientsWrite` does for the same module.
    const { endOwnerBusinessAccess } = await import('../lib/staffAccessEnd.js');
    await endOwnerBusinessAccess({ uid, claimsNow });
  }),
);
