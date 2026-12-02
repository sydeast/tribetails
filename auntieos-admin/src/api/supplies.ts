import { call } from '../lib/fns';

/**
 * AO-41 Supplies Tracker. Staff MyTribe callables over the top-level `supplies`
 * collection (read by the owner and an Auntie, #2208; no client writes it).
 * Shapes are fixed by WIDGET_FANOUT_SPEC.md so all three platforms call the
 * same thing.
 *
 * A supply is "low" when `onHand <= par` (par being the reorder threshold). The
 * server returns `lowCount` under that exact rule; `lib/dashboardInsights.ts#
 * lowSupplies` applies the same rule client-side to pick and order the rows, so
 * the headline count and the visible rows can never disagree.
 */

/**
 * One `supplies/{id}` row as returned by `listSupplies`.
 *
 * `name` and `unit` are OPTIONAL because this interface is a cast over raw
 * Firestore document data, not a validation of it: nothing guarantees a doc
 * carries either key, and a non-null declaration let a string method throw on
 * undefined, which React's error boundary escalates from one bad row into a
 * blank dashboard. Default at the point of use (`?? ''` or `lib/coerce.ts#str`).
 *
 * `onHand` and `par` stay plain numbers: the "low" rule is `onHand <= par`, and
 * defaulting either to 0 would invent a stock level the document never stated.
 */
export interface SupplyRow {
  _id: string;
  name?: string | undefined;
  onHand: number;
  /** Reorder threshold: at or below this, the supply is "low". */
  par: number;
  unit?: string | undefined;
}

/** The `listSupplies` response: the rows plus the server-computed low count. */
export interface SupplyList {
  supplies: SupplyRow[];
  lowCount: number;
}

/**
 * `listSupplies` (the owner or an Auntie): the full supply list plus how many are at or
 * below par. Throws (via `lib/fns.call`) on failure, surfaced fail-loud.
 */
export async function listSupplies(): Promise<SupplyList> {
  const res = await call<Record<string, never>, { supplies?: SupplyRow[]; lowCount?: number }>(
    'listSupplies',
    {},
  );
  return {
    supplies: res.supplies ?? [],
    lowCount: res.lowCount ?? 0,
  };
}

/**
 * `adjustSupply` (the owner or an Auntie): change one supply's on-hand count by [delta]
 * (the server clamps at 0 and fails loud if the supply is missing), returns the
 * new on-hand. Rejects propagate; the row shows the error rather than pretending
 * the restock landed.
 */
export async function adjustSupply(supplyId: string, delta: number): Promise<{ onHand: number }> {
  const res = await call<{ supplyId: string; delta: number }, { onHand: number }>('adjustSupply', {
    supplyId,
    delta,
  });
  return { onHand: res.onHand };
}

/** What `upsertSupply` writes. Omit `supplyId` to create; pass it to update in place. */
export interface UpsertSupplyInput {
  supplyId?: string;
  name: string;
  onHand: number;
  par: number;
  unit: string;
}

/**
 * `upsertSupply` (the owner or an Auntie, #2285): create or update a supply,
 * returns its id. The Supplies card's add/edit form is the caller.
 */
export async function upsertSupply(input: UpsertSupplyInput): Promise<{ id: string }> {
  const res = await call<UpsertSupplyInput, { id: string }>('upsertSupply', input);
  return { id: res.id };
}
