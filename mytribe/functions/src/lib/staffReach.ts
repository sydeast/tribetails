import { db } from './firestoreAdmin';
import { logEvent } from './logger';
import { normalizeE164 } from './phoneNormalize';

/**
 * #2910: whether a text message or a push can reach a staff account at all.
 *
 * THE NUMBER HAD NO WAY IN. The text sender read `clients/{uid}.phone` and
 * `staff/{uid}.phone`, and nothing in the product writes the second. A staff
 * member's own number is the Phone field on the Account page, which saves to
 * `users/{uid}`. So every office text was skipped with "no mobile number on
 * file" however the Account page was filled in. This reads all three, in that
 * order, and the sender and the settings screens share it so they cannot
 * disagree.
 */
export type TextReach = 'ready' | 'no_number' | 'invalid_number';

export interface StaffReach {
  text: TextReach;
  /** Devices registered for push under this account. */
  pushDevices: number;
}

function phoneOf(data: Record<string, unknown> | undefined): string {
  const raw = data?.['phone'];
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * The number an office or Auntie text goes to. The Account page takes free
 * text, so a number from there is put in the form Twilio needs, and one that
 * is not a phone number is reported as such rather than sent.
 */
export async function staffTextNumber(uid: string): Promise<{ reach: TextReach; phone: string | null }> {
  const firestore = db();
  for (const collection of ['clients', 'staff'] as const) {
    const stored = phoneOf((await firestore.collection(collection).doc(uid).get()).data());
    if (stored !== '') return { reach: 'ready', phone: stored };
  }
  const own = phoneOf((await firestore.collection('users').doc(uid).get()).data());
  if (own === '') return { reach: 'no_number', phone: null };
  try {
    return { reach: 'ready', phone: normalizeE164(own) };
  } catch {
    return { reach: 'invalid_number', phone: null };
  }
}

/**
 * Both answers for one account, or null when they could not be read. Null is
 * "unknown": a screen must say nothing then, not that a channel is missing.
 */
export async function staffReach(uid: string, context: string): Promise<StaffReach | null> {
  try {
    const [text, devices] = await Promise.all([
      staffTextNumber(uid),
      db().collection('fcm_tokens').where('uid', '==', uid).get(),
    ]);
    return { text: text.reach, pushDevices: devices.docs.length };
  } catch (err) {
    logEvent({
      severity: 'warn',
      function: 'staffReach',
      event: 'staffReach.readFailed',
      uid,
      errorMessage: err instanceof Error ? err.message : String(err),
      extra: { context },
    });
    return null;
  }
}
