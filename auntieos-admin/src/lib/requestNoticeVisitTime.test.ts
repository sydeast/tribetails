import { describe, it, expect } from 'vitest';
import type { NotificationEntry } from '../api/notifications';
import { notificationDetailSummary } from './notificationDetail';
import { bookingWhenLabel, requestWhenLabel } from './bookingDetailFormat';

/**
 * #2245: an older "Kinfolk requested a KinCare visit" row read "Fri, Aug 21 ·
 * 6:00 PM" while the visit its Open landed on read 5:00 PM.
 *
 * The row prints the date and time the server stored on the notice
 * (`buildNotificationDetail`, which since #2780 writes the office's copy on the
 * business clock). The visit drawer and the request card format the visit's
 * start instant on the same clock (#2781, #2795). The server half of this
 * fixture is `mytribe/functions/test/buildNotificationDetail.test.ts` ("a visit
 * request notice and the visit it opens read the same time"): it stores
 * 'Aug 21, 2026' / '17:00' for 22:00Z, and 'Jan 16, 2026' / '17:00' for 23:00Z.
 */
const ZONE = 'America/Chicago';

function requestNotice(bookingDate: string, bookingTime: string): NotificationEntry {
  return {
    _id: 'n1',
    key: 'kincare.requested',
    detail: { kinName: '', bookingDate, bookingTime },
  };
}

/** The row's date and time, joined the way the drawer writes them. */
function rowWhen(entry: NotificationEntry): string {
  const [date, time] = notificationDetailSummary(entry).split(' · ');
  return `${date} ${time}`;
}

describe('a visit request notice and the visit it opens read the same time (#2245)', () => {
  it('summer: the row and the drawer both read Aug 21, 2026 17:00', () => {
    const row = rowWhen(requestNotice('Aug 21, 2026', '17:00'));
    expect(row).toBe('Aug 21, 2026 17:00');
    expect(bookingWhenLabel('2026-08-21T22:00:00.000Z', ZONE)).toBe(row);
    expect(requestWhenLabel('2026-08-21T22:00:00.000Z', ZONE)).toBe(row);
  });

  it('winter: the row and the drawer both read Jan 16, 2026 17:00', () => {
    const row = rowWhen(requestNotice('Jan 16, 2026', '17:00'));
    expect(bookingWhenLabel('2026-01-16T23:00:00.000Z', ZONE)).toBe(row);
    expect(requestWhenLabel('2026-01-16T23:00:00.000Z', ZONE)).toBe(row);
  });

  it('reads the business clock, not the viewer clock', () => {
    // The same instant seen from another zone is a different hour, so the
    // equality above is the business zone's doing, not a coincidence.
    expect(bookingWhenLabel('2026-08-21T22:00:00.000Z', 'America/New_York')).toBe('Aug 21, 2026 18:00');
  });
});
