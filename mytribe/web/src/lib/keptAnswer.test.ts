import { describe, expect, it } from 'vitest';
import { keptSnapshot, sameHousehold } from './keptAnswer';

describe('sameHousehold (#1909)', () => {
  it('the same id is the same household for anyone', () => {
    expect(sameHousehold('fam1', 'fam1', false)).toBe(true);
    expect(sameHousehold('fam1', 'fam1', true)).toBe(true);
    expect(sameHousehold(undefined, undefined, true)).toBe(true);
  });

  it('a household account crossing between no id and its id stays itself', () => {
    expect(sameHousehold(undefined, 'fam1', false)).toBe(true);
    expect(sameHousehold('fam1', undefined, false)).toBe(true);
  });

  it('an operator crossing between no id and an id is not assumed to be the same household', () => {
    expect(sameHousehold(undefined, 'fam2', true)).toBe(false);
    expect(sameHousehold('fam1', undefined, true)).toBe(false);
  });

  it('two different ids are never the same household', () => {
    expect(sameHousehold('fam1', 'fam2', false)).toBe(false);
    expect(sameHousehold('fam1', 'fam2', true)).toBe(false);
  });
});

describe('keptSnapshot (#1909)', () => {
  const kept = { kinfolkId: 'fam1', data: 'drawn' };

  it('a query with data is drawn as it is', () => {
    const q = { status: 'success', fetchStatus: 'idle', data: 'fresh' } as const;
    expect(keptSnapshot(q, 'fam1', kept, false)).toBe(q);
  });

  it('a failed re-read that still holds data is drawn as data, not as a failure', () => {
    const q = { status: 'error', fetchStatus: 'idle', data: 'fresh' } as const;
    expect(keptSnapshot(q, 'fam1', kept, false)).toEqual({ status: 'success', fetchStatus: 'idle', data: 'fresh' });
  });

  it('a pending read for the same household draws the kept answer and keeps its fetch status', () => {
    const q = { status: 'pending', fetchStatus: 'fetching', data: undefined } as const;
    expect(keptSnapshot<string>(q, 'fam1', kept, false)).toEqual({ status: 'success', fetchStatus: 'fetching', data: 'drawn' });
  });

  it('a pending read for another household draws nothing kept', () => {
    const q = { status: 'pending', fetchStatus: 'fetching', data: undefined } as const;
    expect(keptSnapshot<string>(q, 'fam2', kept, false)).toBe(q);
  });

  it('a first read that fails with nothing kept stays a failure', () => {
    const q = { status: 'error', fetchStatus: 'idle', data: undefined } as const;
    expect(keptSnapshot<string>(q, 'fam1', null, false)).toBe(q);
  });
});
