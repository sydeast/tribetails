import { db } from './firestoreAdmin';
import { STAFF_ROLE_AUNTIE } from './auntieAccess';

export interface ResolvedActor {
  actorName: string | null;
  actorPhotoUrl: string | null;
}

/**
 * AO-28: best-effort display name + photo for a notification's ACTOR (whoever
 * caused it), so a NotificationEntry can render "Nora sent a visit report" with
 * an avatar instead of a bare catalog key. Looks in `staff` first (the operator
 * / Aunties), then `kinfolk` (a client actor). Never throws: an absent or
 * unresolvable actor yields nulls, and actor enrichment must never block or fail
 * a dispatch.
 */
/**
 * #2523: how a staff member is named on a notice, the same way the notice's
 * email names her (#2277, `onBookingNoteCreate`): her display name, never an
 * email address; "An Auntie" or "The office" when she has no name on record.
 */
export function staffActorName(staff: Record<string, unknown> | undefined): string {
  const raw = typeof staff?.['displayName'] === 'string' ? staff['displayName'].trim() : '';
  if (raw !== '' && !raw.includes('@')) return raw;
  return staff?.['staffRole'] === STAFF_ROLE_AUNTIE ? 'An Auntie' : 'The office';
}
export async function resolveActor(uid: string | null | undefined): Promise<ResolvedActor> {
  if (!uid) return { actorName: null, actorPhotoUrl: null };
  try {
    const staff = await db().collection('staff').doc(uid).get();
    if (staff.exists) {
      const d = (staff.data() ?? {}) as Record<string, unknown>;
      // #2523: never an email as a name, and a nameless Auntie is still named.
      const name = staffActorName(d);
      const photo =
        (typeof d.photoUrl === 'string' && d.photoUrl) ||
        (typeof d.photoURL === 'string' && d.photoURL) ||
        (typeof d.avatarUrl === 'string' && d.avatarUrl) ||
        null;
      return { actorName: name, actorPhotoUrl: photo };
    }
    const kin = await db().collection('kinfolk').doc(uid).get();
    if (kin.exists) {
      const d = (kin.data() ?? {}) as Record<string, unknown>;
      const first = typeof d.firstName === 'string' ? d.firstName : '';
      const last = typeof d.lastName === 'string' ? d.lastName : '';
      const name = `${first} ${last}`.trim() || null;
      const photo = (typeof d.profilePictureUrl === 'string' && d.profilePictureUrl) || null;
      return { actorName: name, actorPhotoUrl: photo };
    }
  } catch {
    // Best-effort: fall through to nulls rather than fail the dispatch.
  }
  return { actorName: null, actorPhotoUrl: null };
}
