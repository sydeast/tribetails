import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { confirmedCardLinks } from '../lib/kinCardId';

/**
 * #2538: which household card ids safely name which admin record, read from the
 * household's cards and its whole record set (`lib/kinCardId.ts#
 * confirmedCardLinks`). Staff read both (`firestore.rules`: families/{fid}/kin
 * and kin). A read failure links nothing: the Kin then keeps the name stored on
 * the visit, never another Kin's record.
 */
export async function loadCardLinks(kinfolkId: string): Promise<Map<string, string>> {
  const kf = kinfolkId.trim();
  if (kf === '') return new Map();
  const [cards, records] = await Promise.all([
    getDocs(collection(db, 'families', kf, 'kin')),
    getDocs(query(collection(db, 'kin'), where('kinfolkId', '==', kf))),
  ]);
  return confirmedCardLinks(
    kf,
    cards.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) })),
    records.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) })),
  );
}

/** One read per household per page load; a failed read is not cached. */
const cache = new Map<string, Promise<Map<string, string>>>();

function cachedLinks(kinfolkId: string): Promise<Map<string, string>> {
  const hit = cache.get(kinfolkId);
  if (hit) return hit;
  const p = loadCardLinks(kinfolkId).catch(() => {
    cache.delete(kinfolkId);
    return new Map<string, string>();
  });
  cache.set(kinfolkId, p);
  return p;
}

/** Test seam: forget every household read so far. */
export function clearCardLinkCache(): void {
  cache.clear();
}

/**
 * The confirmed card links of [kinfolkIds], merged (card ids are document ids,
 * unique across households). Empty until the reads land, so nothing resolves
 * by card id before the household's cards say it may. Pass only the households
 * a screen actually needs (`householdsWithUnknownIds`).
 */
export function useCardLinks(kinfolkIds: readonly string[]): ReadonlyMap<string, string> {
  const key = kinfolkIds.join('|');
  const [links, setLinks] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    if (key === '') {
      setLinks(new Map());
      return;
    }
    let live = true;
    void Promise.all(key.split('|').map(cachedLinks)).then((maps) => {
      if (!live) return;
      const merged = new Map<string, string>();
      for (const m of maps) for (const [card, rec] of m) merged.set(card, rec);
      setLinks(merged);
    });
    return () => {
      live = false;
    };
  }, [key]);
  return links;
}
