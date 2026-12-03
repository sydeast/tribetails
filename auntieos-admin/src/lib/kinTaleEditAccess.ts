import { kinTaleState } from './kinTaleFormat';

/**
 * Who may change a KinTale's text, the same answer `mytribe/firestore.rules`
 * gives on `kin_care_reports`:
 *
 *  - a draft: any staff user. A visit holds one draft and whoever writes the
 *    visit's KinTale reopens it (#2040), whoever started it.
 *  - a sent tale: the owner, the test admin (inside its own test household,
 *    the only one it reads), or the Auntie stamped as its `authorId`.
 *
 * So the one sign-in turned away is an Auntie on a sent tale she did not make.
 * The screens leave the control off for her rather than offer a save the
 * server refuses.
 */
export function canEditKinTale(
  tale: { status?: string | undefined; authorId?: string | undefined },
  viewer: { isAuntie: boolean; uid: string | null | undefined },
): boolean {
  if (kinTaleState(tale.status ?? '') !== 'sent') return true;
  if (!viewer.isAuntie) return true;
  const author = (tale.authorId ?? '').trim();
  const uid = (viewer.uid ?? '').trim();
  return author !== '' && author === uid;
}
