import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firestoreAdmin';
import { KIN_REMOVAL_REQUESTS, kinRemovalRequestId } from './kinRemovalRequest';
import { isInactiveKinStatus, isPortalHiddenKinStatus } from './kinStatus';
import { OFFICE_STATUS_WRITE_ID, STATUS_BEFORE_ARCHIVE, isFamilyKinPath, restoredFamilyStatus } from './kinArchive';
import { adoptUnlinkedFlatKinByName, familyKinPathFor, healKinLink, resolveKinLink } from './kinLink';
import { MIRROR_ORIGIN_FAMILY, MIRROR_ORIGIN_FLAT, mirrorStamp } from '../triggers/kinMirror';
/**
 * #2900, #2918. Whether each Kin of a household has both of its copies, and
 * how a pair that is out of step is put right.
 *
 * A Kin lives in two places: the household's card `families/{id}/kin/{kinId}`,
 * which MyTribe lists, and the admin record `kin/{id}`, which every admin
 * screen lists. Two triggers keep the pair in step, but a trigger only runs
 * when one of the two is written. A pair that was already out of step stays so
 * for as long as nobody saves that Kin:
 *   - a record with no card: MyTribe says "No Kin yet" (#2900);
 *   - a card with no record of its own: the Kin is on bookings (the roster
 *     reads both places) and nowhere in the admin Directory (#2918).
 *
 * The two scripts that existed for this did not reach every shape.
 * `backfill_kin_adoption` passes over any record that carries a link, even one
 * naming a card that is not there, and passes over the sandbox household and
 * test data. `repair:crossed-kin-links` counts a card with no record as fine.
 * Nothing here is new repair logic: each repair is the one the triggers make
 * (`lib/kinLink.ts`, `adoptFlatKin`, `mirrorFamilyKinToFlat`), called for a
 * pair nobody has saved. Every write carries the mirror's echo stamp or changes
 * nothing a household can see, so nobody is notified.
 *
 * Used by `scripts/repairKinPairs.ts` only. No deployed function imports it.
 */
type Data = Record<string, unknown>;
export type KinPairProblem =
  /** A live card with no admin record, or whose link names one that is gone or is another household's. */
  | 'card-without-record'
  /** A card whose admin record is another Kin's, or two cards on one record (#1912). */
  | 'shared-record'
  /** A record that is this card's, but whose link names something else. */
  | 'record-link-wrong'
  /** A record that is this card's and names no household, so no household screen lists it. */
  | 'record-without-household'
  /** A live admin record with no card: MyTribe does not show the Kin. */
  | 'record-without-card'
  /**
   * Repaired only when asked (`unhide`): the admin has the Kin as active and
   * the card still carries an old office archive, so MyTribe hides it.
   */
  | 'card-hidden'
  /** Left for a person: the household has the Kin as active and the admin has it archived or inactive. */
  | 'status-differs'
  /** Left for a person: a live record whose link names another Kin's card, or another household's. */
  | 'record-on-another-card';
export interface KinPairIssue {
  problem: KinPairProblem;
  kinfolkId: string;
  /** The household card, or null when there is none. */
  kinId: string | null;
  /** The admin record, or null when there is none. */
  flatId: string | null;
  /** False when the script lists it and leaves it. */
  repairable: boolean;
}
const LEFT_FOR_A_PERSON: ReadonlySet<KinPairProblem> = new Set(['card-hidden', 'status-differs', 'record-on-another-card']);
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
export interface KinPairOptions {
  /**
   * Show a Kin again in MyTribe when the admin has it as active and its card
   * is hidden. Off unless asked for: it puts an animal back in front of its
   * family, so a person reads the list first.
   */
  unhide?: boolean;
}
/** Every pair of this household that is out of step. Read only. */
export async function planHouseholdKinPairs(kinfolkId: string, opts: KinPairOptions = {}): Promise<KinPairIssue[]> {
  const firestore = db();
  const [cardSnap, recordSnap] = await Promise.all([
    firestore.collection(`families/${kinfolkId}/kin`).get(),
    firestore.collection('kin').where('kinfolkId', '==', kinfolkId).get(),
  ]);
  const cards = [...cardSnap.docs].sort(byId).map((d) => ({ id: d.id, data: (d.data() ?? {}) as Data }));
  const records = [...recordSnap.docs].sort(byId).map((d) => ({ id: d.id, data: (d.data() ?? {}) as Data }));
  const cardIds = new Set(cards.map((c) => c.id));
  const issues: KinPairIssue[] = [];
  const add = (problem: KinPairProblem, kinId: string | null, flatId: string | null): void => {
    issues.push({ problem, kinfolkId, kinId, flatId, repairable: !LEFT_FOR_A_PERSON.has(problem) || (problem === 'card-hidden' && opts.unhide === true) });
  };
  /** Admin records some card accounts for. */
  const claimed = new Set<string>();
  const shared = new Set<string>();
  const unpaired: typeof cards = [];
  for (const card of cards) {
    const link = await resolveKinLink(kinfolkId, card.id, card.data);
    if (link.state === 'none' || link.state === 'foreign') {
      // A card the office archived and never had a record for is on no screen
      // on either side, so there is nothing to put right.
      if (!isPortalHiddenKinStatus(card.data['status'])) unpaired.push(card);
      continue;
    }
    claimed.add(link.flatId);
    if (link.state === 'crossed' || link.contested) {
      if (!shared.has(link.flatId)) {
        shared.add(link.flatId);
        add('shared-record', card.id, link.flatId);
      }
      continue;
    }
    const record = ((await firestore.doc(`kin/${link.flatId}`).get()).data() ?? {}) as Data;
    if (text(record['familyKinPath']) !== familyKinPathFor(kinfolkId, card.id)) {
      add('record-link-wrong', card.id, link.flatId);
    } else if (text(record['kinfolkId']) === '') {
      add('record-without-household', card.id, link.flatId);
    }
    const cardLive = !isInactiveKinStatus(card.data['status']);
    const recordLive = !isInactiveKinStatus(record['status']);
    if (recordLive && restoredFamilyStatus(card.data) === 'active') add('card-hidden', card.id, link.flatId);
    else if (recordLive !== cardLive) add('status-differs', card.id, link.flatId);
  }
  // A card with no record takes the live, unlinked record of its own name when
  // there is one (`adoptUnlinkedFlatKinByName`), so the two are one entry.
  for (const card of unpaired) {
    const name = text(card.data['name']);
    const twin = records.find((r) => {
      if (name === '' || r.data['name'] !== name || claimed.has(r.id) || isInactiveKinStatus(r.data['status'])) return false;
      const pointer = text(r.data['familyKinPath']);
      return pointer === familyKinPathFor(kinfolkId, card.id) || !namesCardHere(pointer, kinfolkId, cardIds);
    });
    if (twin) claimed.add(twin.id);
    // A memorial and a live record of one name: the same animal with its
    // goodbye missing in the admin, or a new one named after it. Not a
    // script's call, and tying the two would mark the live record inactive.
    if (twin && isInactiveKinStatus(card.data['status'])) add('status-differs', card.id, twin.id);
    else add('card-without-record', card.id, twin?.id ?? null);
  }
  for (const record of records) {
    // An archived or memorial record gets no card: it would only be hidden.
    if (claimed.has(record.id) || isInactiveKinStatus(record.data['status'])) continue;
    const pointer = text(record.data['familyKinPath']);
    const elsewhere =
      namesCardHere(pointer, kinfolkId, cardIds) ||
      (pointer !== '' && (!isFamilyKinPath(pointer) || !pointer.startsWith(`families/${kinfolkId}/kin/`)));
    add(elsewhere ? 'record-on-another-card' : 'record-without-card', null, record.id);
  }
  return issues;
}
/** True when the link names a card this household has. */
function namesCardHere(pointer: string, kinfolkId: string, cardIds: ReadonlySet<string>): boolean {
  return pointer.startsWith(`families/${kinfolkId}/kin/`) && cardIds.has(pointer.split('/')[3] ?? '');
}
/** A removal request that waits on this Kin was filed with no record to name, or a dead one. */
async function pointRequestAt(kinfolkId: string, kinId: string, flatId: string): Promise<void> {
  const ref = db().doc(`${KIN_REMOVAL_REQUESTS}/${kinRemovalRequestId(kinfolkId, kinId)}`);
  const snap = await ref.get();
  if (!snap.exists || ((snap.data() ?? {}) as Data)['status'] !== 'pending') return;
  await ref.set({ flatKinId: flatId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}
/** Makes the one repair this problem calls for. Throws on a problem a person has to settle. */
async function repairOne(issue: KinPairIssue): Promise<void> {
  const firestore = db();
  const { kinfolkId, kinId, flatId } = issue;
  switch (issue.problem) {
    case 'shared-record':
    case 'record-link-wrong':
      await healKinLink(kinfolkId, flatId ?? '');
      return;
    case 'card-without-record': {
      const { mirrorFamilyKinToFlat } = await import('../triggers/onFamilyKinWrite.js');
      const path = familyKinPathFor(kinfolkId, kinId ?? '');
      const snap = await firestore.doc(path).get();
      if (!snap.exists) return;
      const card = (snap.data() ?? {}) as Data;
      if (flatId !== null) {
        // Tied, and nothing else: what the office typed on its record is not
        // written over. `backfill:kin-shared-fields` is what compares fields.
        const adopted = await adoptUnlinkedFlatKinByName(kinfolkId, kinId ?? '', text(card['name']));
        if (adopted !== null) {
          await firestore.doc(path).set({ legacyKinId: adopted, familyKinPath: path }, { merge: true });
          await pointRequestAt(kinfolkId, kinId ?? '', adopted);
          return;
        }
      }
      const made = await mirrorFamilyKinToFlat(kinfolkId, kinId ?? '', undefined, card);
      if (made.flatDocId !== null) await pointRequestAt(kinfolkId, kinId ?? '', made.flatDocId);
      return;
    }
    case 'record-without-card': {
      const { adoptFlatKin } = await import('../triggers/onFlatKinWrite.js');
      const snap = await firestore.doc(`kin/${flatId ?? ''}`).get();
      if (!snap.exists) return;
      const record = (snap.data() ?? {}) as Data;
      const pointer = text(record['familyKinPath']);
      await adoptFlatKin(flatId ?? '', record, pointer === '' ? {} : { missingPath: pointer });
      return;
    }
    case 'record-without-household':
      await firestore
        .doc(`kin/${flatId ?? ''}`)
        .set({ kinfolkId, ...mirrorStamp(MIRROR_ORIGIN_FAMILY), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return;
    case 'card-hidden': {
      // `archived` and `inactive` are the office's words, never the
      // household's, and the office's own record says the Kin is active. The
      // same fields an admin Restore writes (`admin/kinArchive.ts`).
      const cardRef = firestore.doc(familyKinPathFor(kinfolkId, kinId ?? ''));
      const recordRef = firestore.doc(`kin/${flatId ?? ''}`);
      await firestore.runTransaction(async (tx) => {
        const card = ((await tx.get(cardRef)).data() ?? {}) as Data;
        const record = await tx.get(recordRef);
        if (!record.exists || isInactiveKinStatus(((record.data() ?? {}) as Data)['status'])) return;
        if (restoredFamilyStatus(card) !== 'active') return;
        tx.set(
          cardRef,
          {
            status: 'active',
            removalRequestId: FieldValue.delete(),
            [STATUS_BEFORE_ARCHIVE]: FieldValue.delete(),
            [OFFICE_STATUS_WRITE_ID]: randomUUID(),
            ...mirrorStamp(MIRROR_ORIGIN_FLAT),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      });
      return;
    }
    default:
      throw new Error(`kinPairs: ${issue.problem} is not repaired by a script`);
  }
}
export interface KinPairRepair {
  repaired: KinPairIssue[];
  /** Still out of step: left for a person, or a repair that did not take. */
  remaining: KinPairIssue[];
}
/**
 * Puts a household's pairs right, one at a time. The household is planned again
 * after each repair, because one repair can settle or uncover another, and
 * because the household may be using MyTribe meanwhile. A repair that leaves
 * its own problem in place is not tried twice; it comes back in `remaining`.
 */
export async function repairHouseholdKinPairs(kinfolkId: string, opts: KinPairOptions = {}): Promise<KinPairRepair> {
  const keyOf = (i: KinPairIssue): string => `${i.problem}|${i.kinId ?? ''}|${i.flatId ?? ''}`;
  const tried = new Map<string, KinPairIssue>();
  for (;;) {
    const plan = await planHouseholdKinPairs(kinfolkId, opts);
    const next = plan.find((i) => i.repairable && !tried.has(keyOf(i)));
    if (!next) {
      const left = new Set(plan.map(keyOf));
      return { repaired: [...tried].filter(([k]) => !left.has(k)).map(([, i]) => i), remaining: plan };
    }
    tried.set(keyOf(next), next);
    await repairOne(next);
  }
}
