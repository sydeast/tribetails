import { describe, it, expect } from 'vitest';
import { bookingNotesQuery, noteBody, noteAuthorLabel, noteCreatedMs, sortNotes } from './bookingNotes';

describe('bookingNotesQuery', () => {
  it('reads kinfolk-facing notes from the envelope notes subcollection', () => {
    expect(bookingNotesQuery('kf1', 'batch1', 'visit1', false)).toEqual({
      path: 'families/kf1/bookings/batch1/kinCares/visit1/notes',
      order: ['createdAt', 'asc'],
      max: 100,
    });
  });

  it('reads internal notes from internalNotes, the separate admin-only path', () => {
    // Not a field flag on one collection: firestore.rules draws the kinfolk
    // boundary at the PATH, so these are two different subcollections.
    expect(bookingNotesQuery('kf1', 'batch1', 'visit1', true).path).toBe(
      'families/kf1/bookings/batch1/kinCares/visit1/internalNotes',
    );
  });
});

describe('noteBody / noteAuthorLabel / noteCreatedMs', () => {
  it('reads a well-formed note', () => {
    expect(noteBody({ _id: 'n1', body: 'Fed the cat.' })).toBe('Fed the cat.');
    // #1607: staff notes are named by their writer, never assumed to be an Auntie.
    expect(noteAuthorLabel({ _id: 'n1', authorRole: 'admin' })).toBe('Staff');
    expect(
      noteAuthorLabel({ _id: 'n1', authorRole: 'admin', authorUid: 'u-owner' }, new Map([['u-owner', 'The office']])),
    ).toBe('The office');
    expect(noteAuthorLabel({ _id: 'n1', authorRole: 'admin', authorUid: 'u-gone' }, new Map())).toBe('Staff');
    expect(noteAuthorLabel({ _id: 'n1', authorRole: 'kinfolk' })).toBe('Kinfolk');
    // #1882: the walk saw a kinfolk-facing note signed with the sign-in email.
    expect(
      noteAuthorLabel({ _id: 'n1', authorRole: 'admin', authorUid: 'u1' }, new Map([['u1', 'e2e-admin@tribetails.com']])),
    ).toBe('Staff');
    // #2024: with no name on file, the writer's role signs it, as internal notes are signed.
    const noName = new Map<string, string>();
    expect(noteAuthorLabel({ _id: 'n1', authorRole: 'admin', authorUid: 'u1' }, noName, new Map([['u1', 'owner']]))).toBe('Office');
    expect(noteAuthorLabel({ _id: 'n1', authorRole: 'admin', authorUid: 'u2' }, noName, new Map([['u2', 'auntie']]))).toBe('Auntie');
    expect(noteAuthorLabel({ _id: 'n1', authorRole: 'admin', authorUid: 'u3' }, noName, new Map())).toBe('Staff');
  });

  it('never throws on a legacy or partial note doc', () => {
    expect(noteBody({ _id: 'n1' })).toBe('');
    expect(noteAuthorLabel({ _id: 'n1' })).toBe('Unknown');
    expect(noteCreatedMs({ _id: 'n1' })).toBe(0);
  });

  it('reads createdAt whether it arrives as a Timestamp or as ISO text', () => {
    const iso = '2026-07-16T14:00:00.000Z';
    expect(noteCreatedMs({ _id: 'n1', createdAt: iso })).toBe(Date.parse(iso));
    expect(
      noteCreatedMs({ _id: 'n1', createdAt: { toDate: () => new Date(iso) } as never }),
    ).toBe(Date.parse(iso));
  });
});

describe('sortNotes', () => {
  it('orders oldest first so a thread reads top to bottom', () => {
    const rows = [
      { _id: 'b', body: 'second', createdAt: '2026-07-16T15:00:00.000Z' },
      { _id: 'a', body: 'first', createdAt: '2026-07-16T14:00:00.000Z' },
    ];
    expect(sortNotes(rows).map((n) => n._id)).toEqual(['a', 'b']);
  });

  it('keeps undated notes at the top rather than dropping them', () => {
    const rows = [
      { _id: 'b', body: 'dated', createdAt: '2026-07-16T15:00:00.000Z' },
      { _id: 'a', body: 'pending server stamp' },
    ];
    expect(sortNotes(rows).map((n) => n._id)).toEqual(['a', 'b']);
  });

  it('does not mutate the caller array (it is a live snapshot)', () => {
    const rows = [
      { _id: 'b', createdAt: '2026-07-16T15:00:00.000Z' },
      { _id: 'a', createdAt: '2026-07-16T14:00:00.000Z' },
    ];
    sortNotes(rows);
    expect(rows.map((n) => n._id)).toEqual(['b', 'a']);
  });
});
