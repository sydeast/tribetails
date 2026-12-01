import { beforeEach, describe, expect, it, vi } from 'vitest';
import { call } from '../lib/fns';
import {
  careTaskLabel,
  commentAuthorLabel,
  commentInitial,
  commentAvatarClass,
  commentAvatarVariant,
  commentBadge,
  createShareLink,
  filterTales,
  initialOf,
  kinNameList,
  loveLine,
  nextTalesCursor,
  revokeShareLink,
  shortTimestamp,
  taleAboutLine,
  taleMetaLabel,
  taleSentLabel,
  taleVisitDayLabel,
  threadComments,
  type KinTaleCommentDto,
} from './kinTalesApi';
import type { KinTaleDto } from './types';

// Replace the single callables choke point so the createShareLink tests
// assert the exact payload the wrapper builds, without touching the
// network. Mirrors api/portal.test.ts's convention. Every other describe
// block in this file exercises pure helpers and never touches `call`.
vi.mock('../lib/fns', () => ({ call: vi.fn() }));

function tale(overrides: Partial<KinTaleDto>): KinTaleDto {
  return {
    id: 't1',
    title: '',
    body: 'A fine walk.',
    authorDisplayName: 'Maya',
    mediaIds: [],
    sentAtMs: null,
    shared: false,
    arrivedAtIso: null,
    departedAtIso: null,
    ...overrides,
  };
}

function comment(overrides: Partial<KinTaleCommentDto>): KinTaleCommentDto {
  return {
    id: 'c1',
    authorRole: 'kinfolk',
    authorUid: 'uid-1',
    guestName: null,
    body: 'Nice!',
    parentCommentId: null,
    createdAtMs: 1000,
    ...overrides,
  };
}

describe('filterTales', () => {
  const tales = [tale({ id: 'a', mediaIds: ['m1'] }), tale({ id: 'b', mediaIds: [] })];

  it('all returns everything', () => {
    expect(filterTales(tales, 'all')).toEqual(tales);
  });

  it('lore keeps only tales with no media', () => {
    expect(filterTales(tales, 'lore').map((t) => t.id)).toEqual(['b']);
  });

  it('gallery keeps only tales with media', () => {
    expect(filterTales(tales, 'gallery').map((t) => t.id)).toEqual(['a']);
  });
});

describe('nextTalesCursor', () => {
  it('returns the last tale sentAtMs', () => {
    const tales = [tale({ id: 'a', sentAtMs: 500 }), tale({ id: 'b', sentAtMs: 200 })];
    expect(nextTalesCursor(tales)).toBe(200);
  });

  it('returns undefined for an empty list', () => {
    expect(nextTalesCursor([])).toBeUndefined();
  });

  it('returns undefined when the last tale has no sentAtMs', () => {
    expect(nextTalesCursor([tale({ sentAtMs: null })])).toBeUndefined();
  });
});

describe('threadComments', () => {
  it('splits top-level vs one level of replies, each sorted oldest-first', () => {
    const comments = [
      comment({ id: 'reply-b', parentCommentId: 'top-1', createdAtMs: 300 }),
      comment({ id: 'top-2', createdAtMs: 200 }),
      comment({ id: 'top-1', createdAtMs: 100 }),
      comment({ id: 'reply-a', parentCommentId: 'top-1', createdAtMs: 150 }),
    ];
    const { topLevel, repliesByParent } = threadComments(comments);
    expect(topLevel.map((c) => c.id)).toEqual(['top-1', 'top-2']);
    expect(repliesByParent['top-1']!.map((c) => c.id)).toEqual(['reply-a', 'reply-b']);
    expect(repliesByParent['top-2']).toBeUndefined();
  });

  it('treats missing createdAtMs as 0 for sorting', () => {
    const comments = [comment({ id: 'x', createdAtMs: null }), comment({ id: 'y', createdAtMs: 5 })];
    expect(threadComments(comments).topLevel.map((c) => c.id)).toEqual(['x', 'y']);
  });
});

describe('commentAuthorLabel', () => {
  it('labels admin comments as Auntie', () => {
    expect(commentAuthorLabel(comment({ authorRole: 'admin' }), null)).toBe('Auntie');
  });

  it('labels guest comments with their name alone: the GUEST badge says the rest (#1922)', () => {
    expect(commentAuthorLabel(comment({ guestName: 'Grandma Rose' }), null)).toBe('Grandma Rose');
    expect(commentAuthorLabel(comment({ authorRole: 'guest', guestName: 'Pat', authorDisplayName: 'Pat' }), null)).toBe('Pat');
  });
  it('a guest the server left unnamed is "Guest", never "Kinfolk"', () => {
    const unnamed = comment({ authorRole: 'guest', guestName: null, authorDisplayName: null });
    expect(commentAuthorLabel(unnamed, null)).toBe('Guest');
    expect(commentBadge(unnamed)).toEqual({ label: 'Guest', tone: 'guest' });
    expect(commentInitial(unnamed, null)).toBe('G');
  });

  it('labels the current user’s own comment as You', () => {
    expect(commentAuthorLabel(comment({ authorUid: 'me' }), 'me')).toBe('You');
  });

  it('falls back to the generic Kinfolk label', () => {
    expect(commentAuthorLabel(comment({ authorUid: 'someone-else' }), 'me')).toBe('Kinfolk');
  });
  it('names an Auntie through auntieName, saying "Auntie" once', () => {
    expect(commentAuthorLabel(comment({ authorRole: 'admin', authorDisplayName: 'Maya' }), null)).toBe('Auntie Maya');
    expect(commentAuthorLabel(comment({ authorRole: 'admin', authorDisplayName: 'Auntie Maya' }), null)).toBe('Auntie Maya');
  });
  it('names a household member, and marks the signed-in user’s own comment', () => {
    expect(commentAuthorLabel(comment({ authorUid: 'k9', authorDisplayName: 'Sam' }), 'me')).toBe('Sam');
    expect(commentAuthorLabel(comment({ authorUid: 'me', authorDisplayName: 'Casey' }), 'me')).toBe('Casey (you)');
  });
  it('#1923: the reader\'s own comment says "You" when the server knows only the household', () => {
    expect(
      commentAuthorLabel(comment({ authorUid: 'me', authorDisplayName: 'The Ortega household', authorNameIsPerson: false }), 'me'),
    ).toBe('You');
    expect(
      commentAuthorLabel(comment({ authorUid: 'me', authorDisplayName: 'A member of the household', authorNameIsPerson: false }), 'me'),
    ).toBe('You');
    expect(commentAuthorLabel(comment({ authorUid: 'me', authorDisplayName: 'Casey', authorNameIsPerson: true }), 'me')).toBe('Casey (you)');
  });
  it('#1923: another member the server could not name reads as the server said', () => {
    expect(
      commentAuthorLabel(comment({ authorUid: 'k9', authorDisplayName: 'A member of the household', authorNameIsPerson: false }), 'me'),
    ).toBe('A member of the household');
  });
  it('ignores a blank name', () => {
    expect(commentAuthorLabel(comment({ authorUid: 'k9', authorDisplayName: '  ' }), 'me')).toBe('Kinfolk');
  });
});
describe('commentInitial', () => {
  it('uses the author name, never the (you) or (Guest) suffix', () => {
    expect(commentInitial(comment({ authorUid: 'me', authorDisplayName: 'Casey' }), 'me')).toBe('C');
    expect(commentInitial(comment({ guestName: 'Pat' }), null)).toBe('P');
    expect(commentInitial(comment({ authorRole: 'admin', authorDisplayName: 'Maya' }), null)).toBe('M');
  });
  it('an unnamed own comment takes the composer’s letter, not Y', () => {
    expect(commentInitial(comment({ authorUid: 'me' }), 'me', 'K')).toBe('K');
    expect(commentInitial(comment({ authorUid: 'me', authorDisplayName: 'The Ortega household', authorNameIsPerson: false }), 'me', 'K')).toBe('K');
  });
});

describe('commentBadge', () => {
  it('badges admins and kinfolk as kin', () => {
    expect(commentBadge(comment({ authorRole: 'admin' }))).toEqual({ label: 'Auntie', tone: 'kin' });
    expect(commentBadge(comment({ authorRole: 'kinfolk' }))).toEqual({ label: 'Kinfolk', tone: 'kin' });
  });

  it('badges guests distinctly', () => {
    expect(commentBadge(comment({ guestName: 'Grandma Rose' }))).toEqual({ label: 'Guest', tone: 'guest' });
  });
});

describe('commentAvatarClass (#1923)', () => {
  it('the reader\'s own comment takes the composer colour, every other row cycles', () => {
    expect(commentAvatarClass(comment({ authorUid: 'me' }), 'me', 0)).toBe('me');
    expect(commentAvatarClass(comment({ authorUid: 'me' }), 'me', 1)).toBe('me');
    expect(commentAvatarClass(comment({ authorUid: 'k9' }), 'me', 1)).toBe('c2');
    expect(commentAvatarClass(comment({ authorUid: 'me' }), null, 0)).toBe('c1');
  });
});
describe('commentAvatarVariant', () => {
  it('cycles c1/c2/c3', () => {
    expect([0, 1, 2, 3, 4].map(commentAvatarVariant)).toEqual(['c1', 'c2', 'c3', 'c1', 'c2']);
  });
});

describe('initialOf', () => {
  it('uppercases the first character', () => {
    expect(initialOf('jordan')).toBe('J');
  });

  it('falls back to ? for blank input', () => {
    expect(initialOf('   ')).toBe('?');
    expect(initialOf('')).toBe('?');
  });
  it('#1956 skips a leading emoji instead of drawing half of it', () => {
    expect(initialOf('\u{1F436} Biscuit')).toBe('B');
    expect(initialOf('\u{1F436}')).toBe('?');
    expect(initialOf('zo\u00EB')).toBe('Z');
  });
});

describe('shortTimestamp', () => {
  it('combines relative day + time, uppercased', () => {
    const now = new Date(2026, 5, 10, 9, 31).getTime();
    expect(shortTimestamp(now, now)).toBe('TODAY, 9:31 AM');
  });

  it('returns empty string for null', () => {
    expect(shortTimestamp(null)).toBe('');
  });
});

describe('taleMetaLabel', () => {
  it('combines photo count and timestamp', () => {
    const sentAtMs = new Date(2026, 5, 10, 9, 14).getTime();
    expect(taleMetaLabel(tale({ mediaIds: ['a', 'b'], sentAtMs }), sentAtMs)).toBe('2 PHOTOS · TODAY, 9:14 AM');
  });

  it('uses singular PHOTO for exactly one', () => {
    expect(taleMetaLabel(tale({ mediaIds: ['a'], sentAtMs: null }))).toBe('1 PHOTO');
  });

  it('is empty when there is no media and no timestamp', () => {
    expect(taleMetaLabel(tale({ mediaIds: [], sentAtMs: null }))).toBe('');
  });
  it('shows the stored text as written when the server read no date from it (#1775)', () => {
    expect(taleMetaLabel(tale({ mediaIds: ['a'], sentAtMs: null, sentAtText: 'sometime in the spring' }))).toBe(
      '1 PHOTO · sometime in the spring',
    );
    expect(taleMetaLabel(tale({ sentAtMs: null, sentAtText: 'sometime in the spring' }))).toBe('sometime in the spring');
  });
  it('prefers the parsed time over any stored text', () => {
    const sentAtMs = new Date(2026, 5, 10, 9, 14).getTime();
    expect(taleMetaLabel(tale({ sentAtMs, sentAtText: 'ignored' }), sentAtMs)).toBe('TODAY, 9:14 AM');
  });
});
// #2056: a tale says which KinCare, which day and which Kin it is about.
describe('what a tale is about', () => {
  const NOV_2026 = new Date(2026, 10, 14).getTime();

  it('lists Kin the way a person would say them', () => {
    expect(kinNameList(['Biscuit'])).toBe('Biscuit');
    expect(kinNameList(['Biscuit', 'Mochi'])).toBe('Biscuit and Mochi');
    expect(kinNameList(['Biscuit', 'Mochi', 'Pip', 'Tux'])).toBe('Biscuit, Mochi, Pip and Tux');
  });

  it('lists nothing for no names, blanks, or a value that is not a list', () => {
    expect(kinNameList([])).toBe('');
    expect(kinNameList(undefined)).toBe('');
    expect(kinNameList(null)).toBe('');
    expect(kinNameList(['', '  '])).toBe('');
    expect(kinNameList([undefined, 'Biscuit', 7])).toBe('Biscuit');
  });

  it('names the KinCare and the Kin, or whichever it has', () => {
    expect(taleAboutLine({ serviceLabel: '30 Minute Quick Check', kinNames: ['Biscuit', 'Mochi'] })).toBe(
      '30 Minute Quick Check · Biscuit and Mochi',
    );
    expect(taleAboutLine({ serviceLabel: '30 Minute Quick Check' })).toBe('30 Minute Quick Check');
    expect(taleAboutLine({ kinNames: ['Biscuit'] })).toBe('Biscuit');
  });

  it('an older tale with neither has no line, and never the word undefined', () => {
    expect(taleAboutLine({})).toBe('');
    expect(taleAboutLine({ serviceLabel: '   ', kinNames: [] })).toBe('');
    expect(taleAboutLine(tale({}))).toBe('');
  });

  it('prints the visit day off its date key, with the year only when it is not this one', () => {
    expect(taleVisitDayLabel('2026-11-10', NOV_2026)).toBe('Tue, Nov 10');
    expect(taleVisitDayLabel('2025-11-10', NOV_2026)).toBe('Mon, Nov 10, 2025');
  });

  it('reads the key as a calendar day, never as UTC midnight', () => {
    // `new Date('2026-11-01')` is Oct 31 in every zone west of Greenwich.
    expect(taleVisitDayLabel('2026-11-01', NOV_2026)).toBe('Sun, Nov 1');
  });

  it('prints no day for a missing or unreadable key', () => {
    expect(taleVisitDayLabel(undefined)).toBeNull();
    expect(taleVisitDayLabel(null)).toBeNull();
    expect(taleVisitDayLabel('')).toBeNull();
    expect(taleVisitDayLabel('March 3')).toBeNull();
    expect(taleVisitDayLabel('2026-13-40')).toBeNull();
    expect(taleVisitDayLabel('2026-11-10T15:00:00.000Z')).toBeNull();
  });

  it('a care task done for named Kin says so; a once-per-visit task is just its name', () => {
    expect(careTaskLabel({ key: 'fed', text: 'Fed', kinNames: ['Biscuit'] })).toBe('Fed for Biscuit');
    expect(careTaskLabel({ key: 'fed', text: 'Fed', kinNames: ['Biscuit', 'Pip'] })).toBe('Fed for Biscuit and Pip');
    expect(careTaskLabel({ key: 'lights_off', text: 'Lights turned off' })).toBe('Lights turned off');
    expect(careTaskLabel({ key: 'fed', text: 'Fed', kinNames: [] })).toBe('Fed');
  });
});

describe('taleSentLabel', () => {
  it('formats a migrated row like any other once the server has parsed it', () => {
    // "September 3, 2025 2:02pm" Chicago = 19:02 UTC; the label is the device-zone clock for that instant
    const sentAtMs = Date.UTC(2025, 8, 3, 19, 2);
    const now = Date.UTC(2026, 10, 9);
    expect(taleSentLabel(tale({ sentAtMs }), now)).toBe(shortTimestamp(sentAtMs, now));
    expect(taleSentLabel(tale({ sentAtMs }), now)).not.toBe('');
  });
  it('is blank for a blank stored text, never a placeholder date', () => {
    expect(taleSentLabel(tale({ sentAtMs: null, sentAtText: '   ' }))).toBe('');
    expect(taleSentLabel(tale({ sentAtMs: null }))).toBe('');
  });
});

describe('loveLine', () => {
  it('matches the mockup exactly: loved by me + 2 others', () => {
    expect(loveLine({ loved: true, loveCount: 3 })).toBe('You and 2 others loved this');
  });

  it('singular "other" for exactly one other', () => {
    expect(loveLine({ loved: true, loveCount: 2 })).toBe('You and 1 other loved this');
  });

  it('just "You loved this" when nobody else has', () => {
    expect(loveLine({ loved: true, loveCount: 1 })).toBe('You loved this');
  });

  it('"N people loved this" when others loved it but not me', () => {
    expect(loveLine({ loved: false, loveCount: 3 })).toBe('3 people loved this');
  });

  it('singular "person" for exactly one other', () => {
    expect(loveLine({ loved: false, loveCount: 1 })).toBe('1 person loved this');
  });

  it('invites the first love when nobody has reacted', () => {
    expect(loveLine({ loved: false, loveCount: 0 })).toBe('Be the first to love this');
  });
});

describe('createShareLink wrapper', () => {
  beforeEach(() => {
    vi.mocked(call).mockReset();
    vi.mocked(call).mockResolvedValue({ shareId: 'share-1', shareUrl: 'https://kinfolk.tribetails.com/share/share-1' } as never);
  });

  it('sends familyId + kinTaleId with photos included by default', async () => {
    await createShareLink('t1', 'fam1');
    expect(call).toHaveBeenCalledWith('createShareLink', { familyId: 'fam1', kinTaleId: 't1', includePhotos: true });
  });

  it('returns the callable result', async () => {
    await expect(createShareLink('t1', 'fam1')).resolves.toEqual({
      shareId: 'share-1',
      shareUrl: 'https://kinfolk.tribetails.com/share/share-1',
    });
  });

  it('does not swallow a rejection, e.g. a SECONDARY member denied by requirePrimary (fail loud)', async () => {
    vi.mocked(call).mockRejectedValueOnce(new Error('permission-denied'));
    await expect(createShareLink('t1', 'fam1')).rejects.toThrow('permission-denied');
  });
});

// These pin what goes on the wire once the dialog can supply expiry/passcode
// options (P2 ruling, plan line 2214: "send them; do not widen the
// contract" — the server's zod schema at createShareLink.ts:15-20 is
// unchanged, only the client payload grows).
describe('createShareLink wrapper — expiry + passcode options', () => {
  beforeEach(() => {
    vi.mocked(call).mockReset();
    vi.mocked(call).mockResolvedValue({ shareId: 'share-1', shareUrl: 'https://kinfolk.tribetails.com/share/share-1' } as never);
  });

  it('omits a blank passcode from the payload rather than sending an empty string (the server’s .min(4) would reject it)', async () => {
    await createShareLink('t1', 'fam1', { includePhotos: true, expiresInDays: 7, passcode: '' });
    expect(call).toHaveBeenCalledWith('createShareLink', {
      familyId: 'fam1',
      kinTaleId: 't1',
      includePhotos: true,
      expiresInDays: 7,
    });
  });

  it('omits a whitespace-only passcode too', async () => {
    await createShareLink('t1', 'fam1', { includePhotos: true, expiresInDays: 7, passcode: '   ' });
    expect(call).toHaveBeenCalledWith('createShareLink', {
      familyId: 'fam1',
      kinTaleId: 't1',
      includePhotos: true,
      expiresInDays: 7,
    });
  });

  it('sends a supplied expiresInDays and passcode through unchanged', async () => {
    await createShareLink('t1', 'fam1', { includePhotos: false, expiresInDays: 30, passcode: 'sesame1' });
    expect(call).toHaveBeenCalledWith('createShareLink', {
      familyId: 'fam1',
      kinTaleId: 't1',
      includePhotos: false,
      expiresInDays: 30,
      passcode: 'sesame1',
    });
  });

  it('the default (no options) call still sends includePhotos: true and nothing else, so any current 2-arg caller keeps compiling and keeps its exact wire shape', async () => {
    await createShareLink('t1', 'fam1');
    expect(call).toHaveBeenCalledWith('createShareLink', { familyId: 'fam1', kinTaleId: 't1', includePhotos: true });
  });
});

describe('revokeShareLink wrapper', () => {
  beforeEach(() => {
    vi.mocked(call).mockReset();
    vi.mocked(call).mockResolvedValue({ ok: true } as never);
  });

  it('calls the revokeShareLink callable with { shareId }', async () => {
    await revokeShareLink('s1');
    expect(call).toHaveBeenCalledWith('revokeShareLink', { shareId: 's1' });
  });

  it('returns the callable result', async () => {
    await expect(revokeShareLink('s1')).resolves.toEqual({ ok: true });
  });

  it('does not swallow a rejection (fail loud)', async () => {
    vi.mocked(call).mockRejectedValueOnce(new Error('not-found'));
    await expect(revokeShareLink('s1')).rejects.toThrow('not-found');
  });
});
