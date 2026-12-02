/**
 * #2538 (lead decision a): admin screens find a visit's Kin by either of its
 * two ids.
 *
 * A Kin a household added itself has a card in MyTribe
 * (`families/{kinfolkId}/kin/{cardId}`) and an admin record (`kin/{id}`). The
 * record names its card in `familyKinPath`. Visits and KinTales should store
 * the record id (#2350), and `backfill:visit-kin-ids` moves the ones stored
 * under a card id, but it lists and leaves some documents for good. Those used
 * to show their Kin nowhere on the admin screens.
 *
 * Three rules keep a card id from ever showing the wrong Kin:
 *   - a record's own id always wins over a card id that happens to match it;
 *   - a card id resolves only when exactly one record names that card;
 *   - on one document, a card id whose record is already named there (directly
 *     or by another card id) does not resolve, so two ids never fold into one
 *     Kin (#2530). That Kin keeps the name stored on the visit, as before.
 */

/** The card id at the end of a record's `familyKinPath` (`families/{kf}/kin/{cardId}`), or '' when it has none. */
export function cardIdOf(familyKinPath: unknown): string {
  if (typeof familyKinPath !== 'string') return '';
  const parts = familyKinPath.trim().split('/');
  if (parts.length !== 4 || parts[0] !== 'families' || parts[2] !== 'kin') return '';
  return (parts[3] ?? '').trim();
}

/**
 * Every record keyed by its own id, plus by its card id where that card id is
 * not some record's own id and no second record names the same card.
 */
export function kinByEitherId<T>(
  records: readonly T[],
  idOf: (record: T) => string,
  pathOf: (record: T) => unknown,
): Map<string, T> {
  const byId = new Map<string, T>();
  for (const r of records) {
    const id = idOf(r);
    if (id !== '') byId.set(id, r);
  }
  const byCard = new Map<string, T | null>();
  for (const r of records) {
    const card = cardIdOf(pathOf(r));
    if (card === '' || card === idOf(r) || byId.has(card)) continue;
    // Two records naming one card: neither is sure, so neither is used.
    byCard.set(card, byCard.has(card) ? null : r);
  }
  const out = new Map(byId);
  for (const [card, r] of byCard) if (r !== null) out.set(card, r);
  return out;
}

/**
 * The record behind each id one visit or KinTale stores, in order, or
 * undefined where there is none. A card id whose record the same document
 * already names is undefined (never fold two ids into one Kin).
 */
export function kinForDocument<T>(
  ids: readonly string[],
  lookup: ReadonlyMap<string, T>,
  idOf: (record: T) => string,
): (T | undefined)[] {
  const named = new Set<string>();
  for (const id of ids) {
    const direct = lookup.get(id);
    if (direct !== undefined && idOf(direct) === id) named.add(id);
  }
  const claimed = new Set<string>(named);
  return ids.map((id) => {
    const record = lookup.get(id);
    if (record === undefined) return undefined;
    const recordId = idOf(record);
    if (recordId === id) return record;
    if (claimed.has(recordId)) return undefined;
    claimed.add(recordId);
    return record;
  });
}
