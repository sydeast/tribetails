import { confirmedCardLinks, type HouseholdCard, type HouseholdRecord } from '../lib/kinCardId';

/**
 * #1842 #1896 #1914 (#2350): test household T1 as the Nov 10 walk found it.
 * Four Kin on one visit. Kin 1 and Kin 2 were added by the household in MyTribe,
 * so the visit stores their household card ids. Kin 3 and Kin 4 were made by
 * the office, so the visit stores their admin record ids.
 *
 * The links are the ones `mytribe/functions/src/lib/kinLink.ts` writes for a
 * household-added Kin: the card carries `legacyKinId` (its record) and
 * `familyKinPath`, and the record carries `familyKinPath` (its card) and
 * `legacyKinId` (itself).
 */
export const T1 = 'kf-t1';

export const T1_NAMES: Record<string, string> = {
  'rec-k1': 'Juniper',
  'rec-k2': 'Biscuit',
  'rec-k3': 'Pepper',
  'rec-k4': 'Mochi',
};

const path = (card: string) => `families/${T1}/kin/${card}`;

export const T1_CARDS: (HouseholdCard & Record<string, unknown>)[] = [
  { id: 'card-k1', legacyKinId: 'rec-k1', familyKinPath: path('card-k1'), name: 'Juniper' },
  { id: 'card-k2', legacyKinId: 'rec-k2', familyKinPath: path('card-k2'), name: 'Biscuit' },
];

export const T1_RECORDS: (HouseholdRecord & Record<string, unknown>)[] = [
  { id: 'rec-k1', kinfolkId: T1, familyKinPath: path('card-k1'), legacyKinId: 'rec-k1', name: 'Juniper', species: 'Dog' },
  { id: 'rec-k2', kinfolkId: T1, familyKinPath: path('card-k2'), legacyKinId: 'rec-k2', name: 'Biscuit', species: 'Cat' },
  { id: 'rec-k3', kinfolkId: T1, name: 'Pepper', species: 'Dog' },
  { id: 'rec-k4', kinfolkId: T1, name: 'Mochi', species: 'Cat' },
];

/** The ids the visit (and its KinTale) stores, in the order it stores them. */
export const T1_VISIT_KIN_IDS = ['card-k1', 'card-k2', 'rec-k3', 'rec-k4'];

/** The links the real check confirms for T1: card-k1 to rec-k1, card-k2 to rec-k2. */
export function t1CardLinks(): Map<string, string> {
  return confirmedCardLinks(T1, T1_CARDS, T1_RECORDS);
}
