import { describe, expect, it } from 'vitest';
import { cardIdOf, confirmedCardLinks, householdsWithUnknownIds, kinByEitherId, kinForDocument } from './kinCardId';

interface Rec {
  _id: string;
  familyKinPath?: string;
}
const idOf = (r: Rec) => r._id;

describe('#2538 cardIdOf', () => {
  it('reads the card id off a household card path', () => {
    expect(cardIdOf('families/kf1/kin/card1')).toBe('card1');
  });

  it('reads nothing off a blank, missing or malformed path', () => {
    expect(cardIdOf('')).toBe('');
    expect(cardIdOf(undefined)).toBe('');
    expect(cardIdOf('kin/card1')).toBe('');
    expect(cardIdOf('families/kf1/bookings/b1')).toBe('');
  });
});

describe('#2538 confirmedCardLinks: the household card decides, never familyKinPath alone', () => {
  it('links a card to the record its legacyKinId stamps', () => {
    const links = confirmedCardLinks(
      'kf1',
      [{ id: 'card1', legacyKinId: 'rec1' }],
      [{ id: 'rec1', familyKinPath: 'families/kf1/kin/card1' }],
    );
    expect([...links]).toEqual([['card1', 'rec1']]);
  });

  it('falls back to the pointer only for a card with no stamp', () => {
    expect(confirmedCardLinks('kf1', [{ id: 'card1' }], [{ id: 'rec1', familyKinPath: 'families/kf1/kin/card1' }]).get('card1')).toBe('rec1');
  });

  // The held case: a crossing pointed rec1 at the newer card. Both cards claim
  // rec1, so neither resolves, and a visit under the newer card id never shows
  // the older Kin's record.
  it('a crossed pair (two cards on one record) resolves neither card', () => {
    const links = confirmedCardLinks(
      'kf1',
      [
        { id: 'older', legacyKinId: 'rec1' },
        { id: 'newer', legacyKinId: 'rec1' },
      ],
      [{ id: 'rec1', familyKinPath: 'families/kf1/kin/newer' }],
    );
    expect(links.size).toBe(0);
  });

  it('a record pointing at a card that stamps another record does not link that card to it', () => {
    const links = confirmedCardLinks(
      'kf1',
      [
        { id: 'older', legacyKinId: 'rec1' },
        { id: 'newer', legacyKinId: 'rec2' },
      ],
      [
        { id: 'rec1', familyKinPath: 'families/kf1/kin/newer' },
        { id: 'rec2', familyKinPath: 'families/kf1/kin/newer' },
      ],
    );
    expect(links.get('newer')).toBe('rec2');
    expect(links.get('older')).toBe('rec1');
  });

  it('a pointer claim counts toward a crossing, as on the server', () => {
    // 'a' has no stamp and rec1 points at it; 'b' stamps rec1. Two claimants.
    const links = confirmedCardLinks('kf1', [{ id: 'a' }, { id: 'b', legacyKinId: 'rec1' }], [
      { id: 'rec1', familyKinPath: 'families/kf1/kin/a' },
    ]);
    expect(links.size).toBe(0);
  });

  it('a live card on an archived or memorial record is crossed (#1912)', () => {
    for (const status of ['archived', 'inactive', 'noLongerWithUs']) {
      const links = confirmedCardLinks('kf1', [{ id: 'card1', legacyKinId: 'rec1', status: 'active' }], [
        { id: 'rec1', status },
      ]);
      expect(links.size).toBe(0);
    }
    const memorial = confirmedCardLinks('kf1', [{ id: 'card1', legacyKinId: 'rec1', status: 'noLongerWithUs' }], [
      { id: 'rec1', status: 'noLongerWithUs' },
    ]);
    expect(memorial.get('card1')).toBe('rec1');
  });

  it('a stamp naming a record that is gone links nothing (stricter than the pointer)', () => {
    const links = confirmedCardLinks('kf1', [{ id: 'card1', legacyKinId: 'gone' }], [
      { id: 'rec1', familyKinPath: 'families/kf1/kin/card1' },
    ]);
    expect(links.size).toBe(0);
  });

  it('a pointer into another household links nothing', () => {
    expect(confirmedCardLinks('kf1', [{ id: 'card1' }], [{ id: 'rec1', familyKinPath: 'families/kf2/kin/card1' }]).size).toBe(0);
  });
});

describe('#2538 householdsWithUnknownIds', () => {
  it('names only households whose documents store an id no record has, sorted', () => {
    const docs = [
      { kinfolkId: 'kf2', kinIds: ['card9'] },
      { kinfolkId: 'kf1', kinIds: ['rec1'] },
      { kinfolkId: 'kf3', kinIds: ['rec1', 'card3'] },
      { kinfolkId: 'kf2', kinIds: ['card8'] },
      { kinfolkId: '', kinIds: ['x'] },
    ];
    expect(householdsWithUnknownIds(docs, new Set(['rec1']))).toEqual(['kf2', 'kf3']);
  });
});

describe('#2538 kinByEitherId', () => {
  it('finds a record by its own id and by a confirmed card id', () => {
    const rec = { _id: 'rec1' };
    const map = kinByEitherId([rec], idOf, new Map([['card1', 'rec1']]));
    expect(map.get('rec1')).toBe(rec);
    expect(map.get('card1')).toBe(rec);
  });

  it('with no confirmed links, no card id resolves, whatever familyKinPath says', () => {
    const rec = { _id: 'rec1', familyKinPath: 'families/kf1/kin/card1' };
    expect(kinByEitherId([rec], idOf, new Map()).has('card1')).toBe(false);
  });

  it('a record id wins over a card id that matches it', () => {
    const a = { _id: 'rec1' };
    const b = { _id: 'rec2' };
    expect(kinByEitherId([a, b], idOf, new Map([['rec2', 'rec1']])).get('rec2')).toBe(b);
  });

  it('a link to a record not in the list resolves nothing', () => {
    expect(kinByEitherId([{ _id: 'rec1' }], idOf, new Map([['card1', 'rec7']])).has('card1')).toBe(false);
  });
});

describe('#2538 kinForDocument', () => {
  const rec = { _id: 'rec1' };
  const other = { _id: 'rec9' };
  const map = kinByEitherId([rec, other], idOf, new Map([['card1', 'rec1']]));
  it('a visit stored under the card id finds its Kin', () => {
    expect(kinForDocument(['card1', 'rec9'], map, idOf)).toEqual([rec, other]);
  });

  it('never folds two ids on one visit into one Kin', () => {
    expect(kinForDocument(['rec1', 'card1'], map, idOf)).toEqual([rec, undefined]);
    expect(kinForDocument(['card1', 'rec1'], map, idOf)).toEqual([undefined, rec]);
  });

  it('an id nothing names stays missing', () => {
    expect(kinForDocument(['nope'], map, idOf)).toEqual([undefined]);
  });
});
