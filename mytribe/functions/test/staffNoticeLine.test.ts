import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

/**
 * #1943: the line under a staff notice's title said what KIND of notice it was
 * ("Kinfolk/Auntie updated Profile (30-min inactive debounce).") because the
 * dispatcher stored the catalog's settings sentence on every staff copy. It now
 * stores only what the card's detail does not already show, from the copy's
 * own facts, and marks it `staffLine` so the admin lists never draw an older
 * row's settings wording.
 *
 * #1944: "Kinfolk marked a Kin as inactive" filed under Ratings.
 */

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<any>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => '__TS__', delete: () => '__DEL__' } };
});
beforeEach(() => mocks.dbFn.mockReset());

import { enqueueNotification } from '../src/notifications/dispatcher';
import { NOTIFICATION_CATALOG, getNotificationDef } from '../src/notifications/catalog';
import { staffNoticeLine } from '../src/notifications/buildNotificationDetail';

/** The operator roster and one household. */
function officeDb() {
  return buildDbMock({
    docs: {
      'businessSettings/admins': { uids: ['admin1'] },
      'staff/admin1': { displayName: 'Auntie Syd' },
      'clients/cli1': { displayName: 'Marisol Rivera' },
      'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
    },
  });
}

async function officeCopy(key: string, data: Record<string, unknown>) {
  const ctx = officeDb();
  mocks.dbFn.mockReturnValue(ctx.db);
  await enqueueNotification({ key, actorUid: 'cli1', data });
  const written = ctx.writes.find((w) => /^(notifications|pendingNotifications|notificationBatch|scheduledNotifications)\//.test(w.path) && w.data.recipientUid === 'admin1');
  expect(written, `${key} wrote no office copy`).toBeTruthy();
  return written!.data as Record<string, unknown>;
}

describe('#1943: the office copy is stored with its facts, never the settings sentence', () => {
  it('"New message from a kinfolk" carries the message itself', async () => {
    const doc = await officeCopy('message.received', { kinfolkId: 'fam1', messageId: 'm1', preview: 'Can you come at 3?' });
    expect(doc.description).toBe('Can you come at 3?');
    expect(doc.staffLine).toBe('Can you come at 3?');
    expect(doc.description).not.toBe(getNotificationDef('message.received').description);
  });

  it('"Profile updated" has no line: the card already names the household', async () => {
    const doc = await officeCopy('profile.updated', { kinfolkId: 'fam1' });
    expect(doc.description).toBe('');
    expect(doc.staffLine).toBe('');
    expect(String(doc.description)).not.toContain('debounce');
  });

  it('"Kin updated or added" has no line: the card already names the Kin', async () => {
    const doc = await officeCopy('pets.updated', { kinfolkId: 'fam1', kinName: 'Rex' });
    expect(doc.description).toBe('');
  });

  it('a low rating carries its score and what the household wrote', async () => {
    const doc = await officeCopy('rating.submitted.bad', { kinfolkId: 'fam1', ratingId: 'v1', score: 2, comment: 'Late again.' });
    expect(doc.description).toBe('2 of 5 stars: Late again.');
  });

  it('no office copy ever stores the catalog description for any staff key', async () => {
    for (const key of ['profile.updated', 'pets.updated', 'pet.marked.inactive', 'invite.expired']) {
      const doc = await officeCopy(key, { kinfolkId: 'fam1', kinName: 'Rex' });
      const catalog = getNotificationDef(key).description;
      if (catalog !== '') expect(doc.description, key).not.toBe(catalog);
    }
  });
});

describe('#1943: staffNoticeLine, from the facts alone', () => {
  it('reads the reason a household gave for removing a Kin', () => {
    expect(staffNoticeLine({ key: 'kin.removal.requested', data: { reason: 'Rex passed away.' } })).toBe(
      'Reason given: Rex passed away.',
    );
    expect(staffNoticeLine({ key: 'kin.removal.requested', data: {} })).toBe('');
  });

  it('a score outside one to five, or no score, says nothing rather than something wrong', () => {
    expect(staffNoticeLine({ key: 'rating.submitted.good', data: { score: 5 } })).toBe('5 of 5 stars');
    expect(staffNoticeLine({ key: 'rating.submitted.bad', data: { score: 1 } })).toBe('1 of 5 stars');
    expect(staffNoticeLine({ key: 'rating.submitted.good', data: { score: 9 } })).toBe('');
    expect(staffNoticeLine({ key: 'rating.submitted.good', data: { score: '4' } })).toBe('');
  });

  it('a long message is cut at a whole word', () => {
    const line = staffNoticeLine({ key: 'message.received', data: { preview: 'word '.repeat(60) } });
    expect(line.length).toBeLessThanOrEqual(140);
    expect(line.endsWith('…')).toBe(true);
  });

  it('a key with no rule has no line', () => {
    expect(staffNoticeLine({ key: 'schedule.upcoming.digest', data: { preview: 'x' } })).toBe('');
  });
});

describe('#1944: a Kin marked inactive is a Home and Kin notice, not a rating', () => {
  it('files under home', () => {
    expect(getNotificationDef('pet.marked.inactive').category).toBe('home');
  });

  it('the Ratings category holds only rating keys', () => {
    const ratings = Object.values(NOTIFICATION_CATALOG)
      .filter((d) => d!.category === 'ratings')
      .map((d) => d!.key);
    expect(ratings.length).toBeGreaterThan(0);
    for (const key of ratings) expect(key.startsWith('rating.'), key).toBe(true);
  });
});
