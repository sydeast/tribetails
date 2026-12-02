import { call } from '../lib/fns';

/**
 * AO-39 Expiration Countdown. Staff MyTribe callables over the top-level
 * `expirations` collection (read by the owner and an Auntie, #2208; no client
 * writes it).
 * Shapes are fixed by WIDGET_FANOUT_SPEC.md so all three platforms match.
 *
 * `dateIso` is a plain `YYYY-MM-DD` calendar date (not an instant), the day the
 * thing lapses. The server sorts by `dateIso` ascending; the widget re-filters
 * to the near horizon via `lib/dashboardInsights.ts#upcomingExpirations`.
 */

/** The kinds of thing that can expire. Free-text on the doc; one of these. */
export type ExpirationKind = 'gateCode' | 'vetRecord' | 'card' | 'license' | 'other';
/**
 * #2288: the words a stored kind reads as on screen, never the stored key.
 * Mirrored on Android (`expirationKindLabel`) and the desktop console.
 */
export function expirationKindLabel(kind: string | undefined): string {
  switch (kind) {
    case 'gateCode':
      return 'Gate code';
    case 'vetRecord':
      return 'Vet record';
    case 'card':
      return 'Card';
    case 'license':
      return 'License';
    default:
      return 'Other';
  }
}

/**
 * One `expirations/{id}` row as returned by `listExpirations`.
 *
 * Every string field is OPTIONAL because this interface is a cast over raw
 * Firestore document data, not a validation of it. Nothing enforces that a doc
 * carries `label`, `dateIso` or `kind`, so declaring them non-null was a lie
 * that let a string method throw on undefined and blank the whole dashboard
 * through React's error boundary. Default at the point of use (`?? ''` or
 * `lib/coerce.ts#str`) so one legacy row degrades to one dull row.
 */
export interface ExpirationRow {
  _id: string;
  label?: string | undefined;
  /** `YYYY-MM-DD` calendar date the item lapses. */
  dateIso?: string | undefined;
  /** Optional household this belongs to; blank when it is a global expiry. */
  kinfolkId?: string | undefined;
  /** One of ExpirationKind; free-text on the source doc, so typed loosely. */
  kind?: string | undefined;
}

/**
 * `listExpirations` (the owner or an Auntie): every tracked expiry, server-sorted by
 * `dateIso` ascending. Throws (via `lib/fns.call`) on failure, surfaced
 * fail-loud by the widget rather than swallowed to an empty list.
 */
export async function listExpirations(): Promise<ExpirationRow[]> {
  const res = await call<Record<string, never>, { expirations?: ExpirationRow[] }>(
    'listExpirations',
    {},
  );
  return res.expirations ?? [];
}

/** The kinds in the order the add/edit form offers them. */
export const EXPIRATION_KINDS: readonly ExpirationKind[] = ['gateCode', 'vetRecord', 'card', 'license', 'other'];

/**
 * What `upsertExpiration` writes. Omit `expirationId` to create; pass it to update.
 * `kinfolkId` is always sent: `''` means no household, and the server stores
 * what it is given, so an edit that left it out would clear a household (#2285).
 */
export interface UpsertExpirationInput {
  expirationId?: string;
  label: string;
  dateIso: string;
  kind: ExpirationKind;
  kinfolkId: string;
}

/**
 * `upsertExpiration` (the owner or an Auntie, #2285): create or update an
 * expiry, returns its id. The Expiration card's add/edit form is the caller.
 */
export async function upsertExpiration(input: UpsertExpirationInput): Promise<{ id: string }> {
  const res = await call<UpsertExpirationInput, { id: string }>('upsertExpiration', input);
  return { id: res.id };
}
