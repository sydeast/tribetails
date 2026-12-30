import { useEffect, useState } from 'react';
import { listBusinessAdmins, type BusinessAdminRoster } from '../api/businessAdmins';

/**
 * #2910: whether office notices come to the signed-in account, in words.
 *
 * Every office notice is written once per account on the business admin list,
 * and the Notifications list shows an account its own copies only. An owner
 * account that is not on the list therefore has an empty list for good, and
 * "No notifications yet" told it nothing had happened. Null when they do come
 * here, or while that is still being read.
 */
export function officeNoticeLine(roster: BusinessAdminRoster, uid: string): string | null {
  if (roster.members.some((m) => m.uid === uid)) return null;
  if (roster.members.length === 0) return roster.reason ?? 'Office notices are not going to anyone.';
  const names = roster.members
    .map((m) => (m.displayName ?? '').trim())
    .filter((name) => name !== '' && !name.includes('@'));
  const to =
    names.length === 0
      ? 'another account'
      : names.length === 1
        ? names[0]!
        : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`;
  return `Office notices go to ${to}, not to this account.`;
}

/** Owner accounts only: `listBusinessAdmins` refuses an Auntie, and her list is not the office's. */
export function useOfficeNoticeLine(uid: string, enabled: boolean): string | null {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    setLine(null);
    if (!enabled || uid === '') return;
    let live = true;
    listBusinessAdmins()
      .then((roster) => {
        if (live) setLine(officeNoticeLine(roster, uid));
      })
      .catch(() => {
        if (live) setLine('Could not check whether office notices come to this account.');
      });
    return () => {
      live = false;
    };
  }, [uid, enabled]);
  return line;
}
