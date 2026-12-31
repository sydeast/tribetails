/**
 * #2910: whether a text or a push can reach a staff account at all, as
 * `listBusinessAdmins` and `getMyAdminNotificationPrefs` answer it
 * (mytribe/functions/src/lib/staffReach.ts). A channel can be switched on and
 * still have nowhere to go; the screens that draw the switches say so.
 */
export type TextReach = 'ready' | 'no_number' | 'invalid_number';

export interface StaffReach {
  text: TextReach;
  /** Devices registered for push under the account. */
  pushDevices: number;
}

/** Null when the server could not read it, or predates it: unknown, so nothing is claimed. */
export function decodeStaffReach(raw: unknown): StaffReach | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { text, pushDevices } = raw as { text?: unknown; pushDevices?: unknown };
  if (text !== 'ready' && text !== 'no_number' && text !== 'invalid_number') return null;
  if (typeof pushDevices !== 'number') return null;
  return { text, pushDevices };
}

/** What stops each channel reaching the signed-in person. Empty when nothing does. */
export function myReachNotices(reach: StaffReach | null, on: { sms: boolean; push: boolean }): string[] {
  if (reach === null) return [];
  const out: string[] = [];
  if (on.sms && reach.text === 'no_number') {
    out.push('Text messages cannot be sent to you until your Account page has a mobile number.');
  }
  if (on.sms && reach.text === 'invalid_number') {
    out.push('Text messages cannot be sent to you: the phone on your Account page is not a valid number.');
  }
  if (on.push && reach.pushDevices === 0) {
    out.push('Push notifications cannot be sent to you until you sign in to the AuntieOS Android app with notifications allowed.');
  }
  return out;
}

/** The same facts about one person on the business admin list, for the line under her name. */
export function memberReachWords(reach: StaffReach | null): string[] {
  if (reach === null) return [];
  const out: string[] = [];
  if (reach.text === 'no_number') out.push('no texts: no mobile number on their Account page');
  if (reach.text === 'invalid_number') out.push('no texts: the phone on their Account page is not a valid number');
  if (reach.pushDevices === 0) out.push('no push: no device set up');
  return out;
}
