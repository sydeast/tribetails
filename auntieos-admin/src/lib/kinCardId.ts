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
 * Four rules keep a card id from ever showing the wrong Kin:
 *   - a record's own id always wins over a card id that happens to match it;
 *   - a card id resolves only to the record the HOUSEHOLD CARD owns
 *     ([confirmedCardLinks]). The record's `familyKinPath` is not proof: a
 *     crossing overwrites it with the newer Kin's card (`functions/src/lib/
 *     kinLink.ts`), so in a crossed pair it names the wrong card;
 *   - a card of a crossed pair (two cards on one record, or a live card on an
 *     archived or memorial record, `crossedCardIds` in `functions/src/lib/
 *     kinRoster.ts`, #2829) never resolves;
 *   - on one document, a card id whose record is already named there (directly
 *     or by another card id) does not resolve, so two ids never fold into one
 *     Kin (#2530). That Kin keeps the name stored on the visit, as before.
 */

/** A household card (`families/{kinfolkId}/kin/{id}`) as the link check reads it. */
export interface HouseholdCard {
  id: string;
  legacyKinId?: unknown;
  status?: unknown;
}

/** An admin record (`kin/{id}`) of the same household, as the link check reads it. */
export interface HouseholdRecord {
  id: string;
  familyKinPath?: unknown;
  status?: unknown;
}

/** Mirrors `functions/src/lib/kinStatus.ts#isInactiveKinStatus`. */
const INACTIVE_KIN_STATUSES = new Set(['inactive', 'archived', 'noLongerWithUs']);
function isInactiveKinStatus(status: unknown): boolean {
  return typeof status === 'string' && INACTIVE_KIN_STATUSES.has(status);
}

function textOf(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * #2538: each household card id that safely names one admin record, mapped to
 * that record's id. PURE. [records] must be the household's whole record set
 * (`kin` where `kinfolkId` is this household), archived ones included.
 *
 * Mirrors the server's `linkedRecordOf` + `crossedCardIds`
 * (`functions/src/lib/kinRoster.ts`): a card links to the record its
 * `legacyKinId` stamps when that record exists, else to the record whose
 * `familyKinPath` names it, else to a record under its own id. Every card that
 * shares its record with another card, and every live card on an inactive
 * record, is crossed and left out. Stricter than the server in one place: a
 * stamped card is never resolved by the pointer, because the stamp is the
 * ownership. A card whose id is its record's id is left out (the record id
 * already finds it).
 */
export function confirmedCardLinks(
  kinfolkId: string,
  cards: readonly HouseholdCard[],
  records: readonly HouseholdRecord[],
): Map<string, string> {
  const recordIds = new Set(records.map((r) => r.id));
  const statusOf = new Map(records.map((r) => [r.id, r.status]));
  const linkOf = (card: HouseholdCard): string | null => {
    const stamped = textOf(card.legacyKinId);
    if (stamped !== '' && recordIds.has(stamped)) return stamped;
    const pointed = records.find((r) => textOf(r.familyKinPath) === `families/${kinfolkId}/kin/${card.id}`);
    if (pointed) return pointed.id;
    return recordIds.has(card.id) ? card.id : null;
  };
  const claimants = new Map<string, string[]>();
  const crossed = new Set<string>();
  const links = new Map<string, string>();
  for (const card of cards) {
    const linked = linkOf(card);
    if (linked === null) continue;
    links.set(card.id, linked);
    claimants.set(linked, [...(claimants.get(linked) ?? []), card.id]);
    if (!isInactiveKinStatus(card.status) && isInactiveKinStatus(statusOf.get(linked))) crossed.add(card.id);
  }
  for (const ids of claimants.values()) if (ids.length > 1) for (const id of ids) crossed.add(id);
  const out = new Map<string, string>();
  for (const card of cards) {
    const linked = links.get(card.id);
    if (linked === undefined || linked === card.id || crossed.has(card.id)) continue;
    const stamped = textOf(card.legacyKinId);
    if (stamped !== '' && stamped !== linked) continue;
    out.set(card.id, linked);
  }
  return out;
}

/** The card id at the end of a record's `familyKinPath` (`families/{kf}/kin/{cardId}`), or '' when it has none. */
export function cardIdOf(familyKinPath: unknown): string {
  if (typeof familyKinPath !== 'string') return '';
  const parts = familyKinPath.trim().split('/');
  if (parts.length !== 4 || parts[0] !== 'families' || parts[2] !== 'kin') return '';
  return (parts[3] ?? '').trim();
}

/**
 * Every record keyed by its own id, plus by each card id in [cardLinks]
 * ([confirmedCardLinks], card id to record id) whose record is in [records] and
 * that is not some record's own id. With no links, no card id resolves.
 */
export function kinByEitherId<T>(
  records: readonly T[],
  idOf: (record: T) => string,
  cardLinks: ReadonlyMap<string, string>,
): Map<string, T> {
  const byId = new Map<string, T>();
  for (const r of records) {
    const id = idOf(r);
    if (id !== '') byId.set(id, r);
  }
  const out = new Map(byId);
  for (const [card, recordId] of cardLinks) {
    if (byId.has(card)) continue;
    const r = byId.get(recordId);
    if (r !== undefined) out.set(card, r);
  }
  return out;
}

/**
 * The households whose documents store an id no record has, the only ones
 * whose cards need reading. Sorted and de-duplicated so a hook key is stable.
 */
export function householdsWithUnknownIds(
  docs: readonly { kinfolkId?: unknown; kinIds?: unknown }[],
  recordIds: ReadonlySet<string>,
): string[] {
  const out = new Set<string>();
  for (const d of docs) {
    const kf = textOf(d.kinfolkId);
    if (kf === '' || !Array.isArray(d.kinIds)) continue;
    if (d.kinIds.some((id) => typeof id === 'string' && id.trim() !== '' && !recordIds.has(id))) out.add(kf);
  }
  return [...out].sort();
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
