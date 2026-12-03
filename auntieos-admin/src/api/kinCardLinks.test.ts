import { beforeEach, describe, expect, it, vi } from 'vitest';
import { T1, T1_CARDS, T1_RECORDS } from '../testing/householdAddedKin';

/**
 * #1842 #1896 #1914: the reads behind every admin web screen that finds a Kin
 * stored under its MyTribe card id (#2839). Only Firestore is faked; the link
 * check, `getKinByCardId` and `getKinCardId` run for real over test household
 * T1, where Kin 1 and Kin 2 were added by the household.
 */
type Row = { id: string } & Record<string, unknown>;
let cards: Row[] = [];
let records: Row[] = [];
let failReads = false;

const { collection, query, where, doc, getDocs, getDoc } = vi.hoisted(() => ({
  collection: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  query: vi.fn((ref: { path: string }, clause: { field: string; value: string }) => ({ ...ref, clause })),
  where: vi.fn((field: string, _op: string, value: string) => ({ field, value })),
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  getDocs: vi.fn(),
  getDoc: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({ collection, query, where, doc, getDocs, getDoc }));
vi.mock('../lib/firebase', () => ({ db: {} }));

/** A stored document: the id is the document's, the rest is its data. */
function snapOf({ id, ...data }: Row) {
  return { id, exists: () => true, data: () => data };
}

beforeEach(() => {
  cards = T1_CARDS.map((c) => ({ ...c }));
  records = T1_RECORDS.map((r) => ({ ...r }));
  failReads = false;
  getDocs.mockReset().mockImplementation(async (ref: { path: string; clause?: { field: string; value: string } }) => {
    if (failReads) throw new Error('unavailable');
    if (ref.path === `families/${T1}/kin`) return { docs: cards.map(snapOf) };
    if (ref.path === 'kin' && ref.clause?.field === 'kinfolkId') {
      return { docs: records.filter((r) => r['kinfolkId'] === ref.clause?.value).map(snapOf) };
    }
    return { docs: [] };
  });
  getDoc.mockReset().mockImplementation(async (ref: { path: string }) => {
    const [, id] = ref.path.split('/');
    const hit = ref.path.startsWith('kin/') ? records.find((r) => r.id === id) : undefined;
    return hit ? snapOf(hit) : { id, exists: () => false, data: () => undefined };
  });
});

const { loadCardLinks } = await import('./kinCardLinks');
const { getKinByCardId, getKinCardId } = await import('./kinView');

describe('household-added Kin found by card id (#1842 #1896 #1914)', () => {
  it('links each household card to its own record', async () => {
    const links = await loadCardLinks(T1);
    expect([...links.entries()]).toEqual([
      ['card-k1', 'rec-k1'],
      ['card-k2', 'rec-k2'],
    ]);
  });

  it('opens Kin 2 from the card id a visit stores, under that card id', async () => {
    const hit = await getKinByCardId(T1, 'card-k2');
    expect(hit?.recordId).toBe('rec-k2');
    expect(hit?.detail._id).toBe('card-k2');
    expect(hit?.detail.name).toBe('Biscuit');
  });

  it("gives Kin 2's page the card id its visits are stored under", async () => {
    await expect(getKinCardId('rec-k2')).resolves.toBe('card-k2');
    // An office-made Kin has no card id; its visits store its record id.
    await expect(getKinCardId('rec-k3')).resolves.toBe('');
  });

  it("reads a document's own id, never an `id` field stored in its data", async () => {
    // Kin 2's record carries a stale `id` field of its own in its data.
    getDocs.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === `families/${T1}/kin`) return { docs: cards.map(snapOf) };
      return {
        docs: records.map((r) => {
          const s = snapOf(r);
          return r.id === 'rec-k2' ? { ...s, data: () => ({ ...s.data(), id: 'old-import-id' }) } : s;
        }),
      };
    });
    const links = await loadCardLinks(T1);
    expect(links.get('card-k2')).toBe('rec-k2');
  });

  it('links nothing for a crossed pair: two cards on one record', async () => {
    cards = [...cards, { id: 'card-k2b', legacyKinId: 'rec-k2', familyKinPath: `families/${T1}/kin/card-k2b` }];
    const links = await loadCardLinks(T1);
    expect(links.has('card-k2')).toBe(false);
    expect(links.has('card-k2b')).toBe(false);
    await expect(getKinByCardId(T1, 'card-k2')).resolves.toBeNull();
    expect(links.get('card-k1')).toBe('rec-k1');
  });

  it('finds nothing by card id when the household card read fails', async () => {
    failReads = true;
    await expect(loadCardLinks(T1)).rejects.toThrow('unavailable');
  });
});
