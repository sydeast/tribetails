import { onCall, CallableRequest } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { auth, db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { TRIBETAILS_CORS } from '../lib/cors';

/**
 * Migrated from sotu-hosting/functions/index.js revokeKinfolkClaim.
 *
 * Unlinks a MyTribe Firebase Auth user from a kinfolk record:
 *   1. Ends the login's household member record and takes the household off
 *      its client listing (#2146), the way Members and invites removes a
 *      member, together with blanking `kinfolk/{kinfolkId}.uid` and removing
 *      `myTribeLinkedAt`, in one transaction. A member record left ACTIVE kept
 *      the household's PRIMARY seat taken, so a new link to the household was
 *      refused with "household already has a primary".
 *   2. Clears custom claims on the target uid.
 *
 * Auth: MyTribe operator allowlist (AUNTIE_OPERATOR_UIDS env).
 */
const Args = z.object({
  uid: z.string().min(1),
  kinfolkId: z.string().min(1),
});

export async function revokeKinfolkClaimHandler(
  req: CallableRequest<unknown>,
): Promise<{ ok: true; uid: string; kinfolkId: string }> {
  const args = Args.parse(req.data);

  const memberRef = db().doc(`families/${args.kinfolkId}/members/${args.uid}`);
  let memberEnded = false;
  await db().runTransaction(async (tx) => {
    const member = await tx.get(memberRef);
    const status = member.exists ? (member.data() as { status?: unknown } | undefined)?.status : undefined;
    if (status === 'ACTIVE') {
      tx.update(memberRef, { status: 'SUSPENDED', updatedAt: FieldValue.serverTimestamp() });
      memberEnded = true;
    }
    tx.set(
      db().doc(`clients/${args.uid}`),
      { kinfolkIds: FieldValue.arrayRemove(args.kinfolkId), updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    tx.update(db().collection('kinfolk').doc(args.kinfolkId), {
      uid: '',
      myTribeLinkedAt: FieldValue.delete(),
    });
  });

  // WARNING-22: only strip the kinfolk-link claims (role + kinfolkId), preserving
  // any other claims (e.g. an operator/admin claim) on this uid. Replacing the
  // whole object with {} previously wiped every claim the user held.
  const existing = (await auth().getUser(args.uid)).customClaims ?? {};
  const { role, kinfolkId, ...rest } = existing as Record<string, unknown>;
  void role;
  void kinfolkId;
  await auth().setCustomUserClaims(args.uid, rest);

  logEvent({
    severity: 'info',
    function: 'revokeKinfolkClaim',
    event: 'admin.kinfolk.unlinked',
    uid: args.uid,
    extra: { kinfolkId: args.kinfolkId, actorUid: req.auth?.uid, memberEnded },
  });

  return { ok: true, uid: args.uid, kinfolkId: args.kinfolkId };
}

export const revokeKinfolkClaim = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'] },
  wrapAdminCallable('revokeKinfolkClaim', revokeKinfolkClaimHandler),
);
