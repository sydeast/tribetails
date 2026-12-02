import { describe, expect, it } from 'vitest';
import { cardIdOf, kinByEitherId, kinForDocument } from './kinCardId';

interface Rec {
  _id: string;
  familyKinPath?: string;
}
const idOf = (r: Rec) => r._id;
const pathOf = (r: Rec) => r.familyKinPath;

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

describe('#2538 kinByEitherId', () => {
  it('finds a record by its own id and by its card id', () => {
    const rec = { _id: 'rec1', familyKinPath: 'families/kf1/kin/card1' };
    const map = kinByEitherId([rec], idOf, pathOf);
    expect(map.get('rec1')).toBe(rec);
    expect(map.get('card1')).toBe(rec);
  });

  it('a record id wins over a card id that matches it', () => {
    const a = { _id: 'rec1', familyKinPath: 'families/kf1/kin/rec2' };
    const b = { _id: 'rec2' };
    expect(kinByEitherId([a, b], idOf, pathOf).get('rec2')).toBe(b);
  });

  it('two records naming one card: the card id finds neither', () => {
    const a = { _id: 'rec1', familyKinPath: 'families/kf1/kin/card1' };
    const b = { _id: 'rec2', familyKinPath: 'families/kf1/kin/card1' };
    expect(kinByEitherId([a, b], idOf, pathOf).has('card1')).toBe(false);
  });
});

describe('#2538 kinForDocument', () => {
  const rec = { _id: 'rec1', familyKinPath: 'families/kf1/kin/card1' };
  const other = { _id: 'rec9' };
  const map = kinByEitherId([rec, other], idOf, pathOf);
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
