import { getIdTokenResult } from 'firebase/auth';
import { auth } from './firebase';
import { caretakerFromClaim } from './gate';

/**
 * Who is signed in, as far as a READ needs to know: the uid, and whether the
 * session is an Auntie's (#2164).
 *
 * The same reading the gate makes (`lib/access.ts#accessFromClaims`, first
 * branch): a `staffRole: 'auntie'` claim is an Auntie whatever else the token
 * carries, so an account holding both claims reads as her, as it does on the
 * server and in `firestore.rules`.
 *
 * Read off the CACHED token (no forced refresh): the gate already refreshed it
 * on the way in, and this is asked on every screen that loads settings. With no
 * user signed in (a unit test, or the moment after sign-out) it answers the
 * owner's path with a blank uid; the owner's reads then fail on their own
 * terms, as they always have.
 */
export interface SessionSeat {
  uid: string;
  caretaker: boolean;
}

export async function currentSessionSeat(): Promise<SessionSeat> {
  const user = auth.currentUser;
  if (!user) return { uid: '', caretaker: false };
  try {
    const token = await getIdTokenResult(user);
    return { uid: user.uid, caretaker: caretakerFromClaim(token.claims.staffRole) };
  } catch {
    // No token to read (the #812 offline session, a refresh outage): take the
    // direct read the owner always made, so the owner's screens work exactly as
    // they did. An Auntie on that path is refused by the rules and her screen
    // says so; nothing here widens what she can read.
    return { uid: user.uid, caretaker: false };
  }
}

/**
 * A cache key that cannot carry one session's answer into another's: an owner
 * who signs out and an Auntie who signs in on the same tab get different keys,
 * so she is never served the owner's cached settings.
 */
export function seatKey(prefix: string, seat: SessionSeat): string {
  return `${prefix}:${seat.uid}:${seat.caretaker ? 'auntie' : 'owner'}`;
}

/**
 * #2319: whether the token this device last held names an Auntie, read off the
 * stored token WITHOUT a refresh, so it answers in the #812 offline entry,
 * where the sign-in can no longer be renewed and `access` is unknown. `null`
 * when there is no stored token to read.
 *
 * It only picks which way a Save goes (an Auntie's through the server, which
 * says plainly when it cannot be reached; the owner's as a queued direct
 * write). It grants nothing: the rules and the server still decide.
 */
export function cachedCaretakerClaim(user: { toJSON(): object } | null | undefined): boolean | null {
  try {
    const json = user?.toJSON() as { stsTokenManager?: { accessToken?: unknown } } | undefined;
    const token = json?.stsTokenManager?.accessToken;
    if (typeof token !== 'string') return null;
    const part = token.split('.')[1];
    if (part === undefined || part === '') return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as Record<string, unknown>;
    return caretakerFromClaim(claims['staffRole']);
  } catch {
    return null;
  }
}

