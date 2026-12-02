import { call, type CallOptions } from '../lib/fns';
import { FUNCTIONS_HTTP_BASE } from '../lib/firebase';
import { readKinDirect } from '../lib/kinDirectRead';
import type {
  AcceptInviteRequest,
  AcceptInviteResult,
  AddKinRequest,
  AddKinResult,
  ArchiveKinRequest,
  ArchiveKinResult,
  BusinessContactDto,
  ClaimInviteSignupRequest,
  ClaimInviteSignupResult,
  ConfirmSecureResetRequest,
  ConfirmSecureResetResult,
  DeleteKinRequest,
  DeleteKinResult,
  RequestKinRemovalRequest,
  RequestKinRemovalResult,
  GetInvitePreviewRequest,
  GetMyAccessResult,
  GetMyHomeRequest,
  GetMyHomeResult,
  GetMyKinRequest,
  GetMyKinResult,
  GetMyKinTalesRequest,
  GetMyKinTalesResult,
  GetMyVisitsRequest,
  GetMyVisitsResult,
  InvitePreviewResult,
  KinPayloadPartial,
  UpdateKinRequest,
  UpdateKinResult,
} from './types';
import type { GetMyBookingsResult } from '../contracts/bookingContracts.generated';

/** Access list for the signed-in user; drives launch routing (NoTribes / Home / Pick). */
export function getMyAccess(): Promise<GetMyAccessResult> {
  return call<Record<string, never>, GetMyAccessResult>('getMyAccess', {});
}

/**
 * O-5: re-mints the `kinfolkId` custom claim after a TribePicker selection,
 * so direct-Firestore-rules-gated reads (live GPS breadcrumbs) honor the
 * pick — before this, only callable reads (which pass kinfolkId explicitly)
 * did. See `activeTribe.ts`'s `setActiveKinfolkId`, which calls this.
 */
/**
 * `claimReminted` is false when an operator steps into a household that is not
 * theirs: the server intentionally does not mint a kinfolkId claim for a
 * household the caller does not own, so there is no token to refresh. Optional
 * on the type because a client can outlive a rollback to the prior deploy.
 */
export function setActiveTribe(kinfolkId: string): Promise<{ ok: true; kinfolkId: string; claimReminted?: boolean }> {
  return call<{ kinfolkId: string }, { ok: true; kinfolkId: string; claimReminted?: boolean }>('setActiveTribe', { kinfolkId });
}

export interface TribeSummary {
  id: string;
  displayName: string;
}

/**
 * Ported from PortalApi.kt's getTribeSummaries: there's no dedicated
 * "list my tribes" callable, so the picker fans out one getMyHome(id) per
 * candidate tribe and takes displayName. A per-id failure degrades to a
 * generic label rather than failing the whole picker.
 */
export async function getTribeSummaries(kinfolkIds: string[]): Promise<TribeSummary[]> {
  return Promise.all(
    kinfolkIds.map(async (id) => {
      try {
        const home = await getMyHome(id);
        return { id, displayName: home.displayName || `Tribe ${id}` };
      } catch {
        return { id, displayName: `Tribe ${id}` };
      }
    }),
  );
}

/** Home payload (identity + portal config) for one kinfolk tribe. */
export function getMyHome(kinfolkId?: string, options?: CallOptions): Promise<GetMyHomeResult> {
  const payload: GetMyHomeRequest = kinfolkId !== undefined ? { kinfolkId } : {};
  return call<GetMyHomeRequest, GetMyHomeResult>('getMyHome', payload, options);
}

/**
 * HAND-WRITTEN ON PURPOSE, same situation as invoicesApi.ts's
 * GetMyInvoicesRequest: getMyBookings parses its request against a plain
 * TypeScript interface rather than a zod schema, so there is no authority to
 * generate a request type from and the codegen emits none. This mirrors
 * `functions/src/portal/getMyBookings.ts`'s request shape.
 *
 * The RESPONSE half is generated: `GetMyBookingsResult` (and the visit/
 * envelope shapes nested in it) now comes from the schema that validates the
 * response outbound.
 */
export interface GetMyBookingsRequest {
  kinfolkId?: string;
}

/** Live visit + upcoming/recent bookings (envelope-grouped). */
export function getMyBookings(kinfolkId?: string): Promise<GetMyBookingsResult> {
  const payload: GetMyBookingsRequest = kinfolkId !== undefined ? { kinfolkId } : {};
  return call<GetMyBookingsRequest, GetMyBookingsResult>('getMyBookings', payload);
}

/** AuntieOS-owned visit history (kin_care_sessions), incl. GPS route/summary. */
export function getMyVisits(kinfolkId?: string, limit?: number, options?: CallOptions): Promise<GetMyVisitsResult> {
  const payload: GetMyVisitsRequest = {
    ...(kinfolkId !== undefined ? { kinfolkId } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
  return call<GetMyVisitsRequest, GetMyVisitsResult>('getMyVisits', payload, options);
}

/**
 * The kinfolk's kin roster, including memorialized (noLongerWithUs) entries.
 *
 * #1282: read directly from Firestore when the household is known (see
 * lib/kinDirectRead.ts for why the rules allow it), so the first open of a
 * screen no longer waits on a `getMyKin` cold start. ANY failure of the direct
 * read falls back to the callable, which is the old path unchanged: a legacy
 * primary with no `members/{uid}` doc is denied by the rule but still let in by
 * `resolveKinfolkAccess`, and an offline or revoked session gets exactly the
 * error the screen already knows how to show. With no household id yet the
 * callable resolves the default one, as it always has.
 */
export async function getMyKin(kinfolkId?: string): Promise<GetMyKinResult> {
  if (kinfolkId) {
    try {
      return await readKinDirect(kinfolkId);
    } catch {
      // Fall through to the callable; see above.
    }
  }
  const payload: GetMyKinRequest = kinfolkId !== undefined ? { kinfolkId } : {};
  return call<GetMyKinRequest, GetMyKinResult>('getMyKin', payload);
}

/** One Kin a booking can cover: the server's own roster entry. */
export interface RosterKinDto {
  /** The id a booking stores for this Kin, and the one the wizard sends back. */
  id: string;
  name: string | null;
  /** This Kin's own card (`getMyKin`'s id). Null for a Kin the office added that has no card yet. */
  householdId: string | null;
}

export interface GetHouseholdKinRosterResult {
  /** The household's Kin in care: the ones a new booking covers. */
  kin: RosterKinDto[];
  /**
   * Whether specific Kin can be chosen for a booking. False, the default:
   * every booking covers every Kin and the wizard shows no picker.
   */
  chooseKin: boolean;
}

/**
 * The Kin a booking for this household covers, as the server will store them,
 * and whether they may be narrowed (#1822, #1862).
 *
 * A callable, never a direct read: the list is the server's own, the same one
 * `requestBooking` stores and the office's booking forms show, so the three
 * cannot name different Kin for one booking.
 */
export async function getHouseholdKinRoster(kinfolkId?: string): Promise<GetHouseholdKinRosterResult> {
  const res = await call<{ kinfolkId?: string }, { kin?: unknown; chooseKin?: unknown }>(
    'getHouseholdKinRoster',
    kinfolkId !== undefined ? { kinfolkId } : {},
  );
  if (!Array.isArray(res?.kin)) throw new Error('getHouseholdKinRoster: no answer');
  const kin: RosterKinDto[] = [];
  for (const row of res.kin as unknown[]) {
    const r = (row ?? {}) as { id?: unknown; name?: unknown; householdId?: unknown };
    if (typeof r.id !== 'string' || r.id === '') continue;
    kin.push({
      id: r.id,
      name: typeof r.name === 'string' && r.name.trim() !== '' ? r.name : null,
      // Sent only when it differs from the id. Absent, the id may itself be the
      // card's, so the wizard looks the card up by it.
      householdId: typeof r.householdId === 'string' && r.householdId !== '' ? r.householdId : r.id,
    });
  }
  return { kin, chooseKin: res.chooseKin === true };
}

/**
 * Adds a new kin to the roster. The `kin_edit` permission is enforced
 * server-side, same as updateKin; a denial throws and must surface (fail loud).
 */
export function addKin(kin: AddKinRequest['kin'], kinfolkId?: string, openedKinIds: string[] = []): Promise<AddKinResult> {
  const payload: AddKinRequest = {
    kin,
    ...(kinfolkId !== undefined ? { kinfolkId } : {}),
    // #2446: sent only when there is one, so the payload is as before otherwise.
    ...(openedKinIds.length > 0 ? { openedKinIds } : {}),
  };
  return call<AddKinRequest, AddKinResult>('addKin', payload);
}

/** Toggles a kin between active and memorialized (noLongerWithUs). */
export function archiveKin(kinId: string, reason: 'noLongerWithUs' | 'restore', kinfolkId?: string): Promise<ArchiveKinResult> {
  const payload: ArchiveKinRequest = { kinId, reason, ...(kinfolkId !== undefined ? { kinfolkId } : {}) };
  return call<ArchiveKinRequest, ArchiveKinResult>('archiveKin', payload);
}

/**
 * #1314. Asks whether a kin may be deleted by the household: `canDelete` is
 * true only when no visit, KinTale, photo or admin record references it. The
 * same callable as `deleteKin`, without `confirm`, so it writes nothing and
 * the one function instance the confirm tap will hit is already warm.
 */
export function canDeleteKin(kinId: string, kinfolkId?: string): Promise<DeleteKinResult> {
  const payload: DeleteKinRequest = { kinId, ...(kinfolkId !== undefined ? { kinfolkId } : {}) };
  return call<DeleteKinRequest, DeleteKinResult>('deleteKin', payload);
}

/**
 * #1314. Hard-deletes a kin with no history (both the family doc and its
 * AuntieOS mirror). The server re-checks history and refuses with one plain
 * sentence when any exists; `kin_edit` is enforced there too (fail loud).
 */
export function deleteKin(kinId: string, kinfolkId?: string): Promise<DeleteKinResult> {
  const payload: DeleteKinRequest = { kinId, confirm: true, ...(kinfolkId !== undefined ? { kinfolkId } : {}) };
  return call<DeleteKinRequest, DeleteKinResult>('deleteKin', payload);
}

/**
 * #1408. Asks the office to remove a kin that has history (visits, KinTales,
 * photos or records), which the household cannot delete itself. The server
 * re-runs the #1314 history check, refuses a kin with nothing on file (the
 * delete row is the path for that) and refuses a second open request. A blank
 * reason is sent as none.
 */
export function requestKinRemoval(kinId: string, reason: string, kinfolkId?: string): Promise<RequestKinRemovalResult> {
  const trimmed = reason.trim();
  const payload: RequestKinRemovalRequest = {
    kinId,
    ...(trimmed !== '' ? { reason: trimmed } : {}),
    ...(kinfolkId !== undefined ? { kinfolkId } : {}),
  };
  return call<RequestKinRemovalRequest, RequestKinRemovalResult>('requestKinRemoval', payload);
}

/**
 * Merges an editable subset of one kin's fields. The `kin_edit` permission is
 * enforced server-side; a denial throws and must surface (fail loud).
 */
export function updateKin(kinId: string, kin: KinPayloadPartial, kinfolkId?: string): Promise<UpdateKinResult> {
  const payload: UpdateKinRequest = { kinId, kin, ...(kinfolkId !== undefined ? { kinfolkId } : {}) };
  return call<UpdateKinRequest, UpdateKinResult>('updateKin', payload);
}

/** Most-recent-first KinTales (kin_care_reports), paginated. */
export function getMyKinTales(kinfolkId?: string, opts?: { before?: number; limit?: number }): Promise<GetMyKinTalesResult> {
  const payload: GetMyKinTalesRequest = {
    ...(kinfolkId !== undefined ? { kinfolkId } : {}),
    ...(opts?.before !== undefined ? { before: opts.before } : {}),
    ...(opts?.limit !== undefined ? { limit: opts.limit } : {}),
  };
  return call<GetMyKinTalesRequest, GetMyKinTalesResult>('getMyKinTales', payload);
}

/** Public-facing business contact details (name/email/phone/address). */
export function getBusinessContact(options?: CallOptions): Promise<BusinessContactDto> {
  return call<Record<string, never>, BusinessContactDto>('getBusinessContact', {}, options);
}

/** Public invite preview for the claim screen (no auth required). */
export function getInvitePreview(inviteId: string): Promise<InvitePreviewResult> {
  return call<GetInvitePreviewRequest, InvitePreviewResult>('getInvitePreview', { inviteId });
}

/**
 * Public server-side account creation for invited kinfolk. Client signup is
 * project-disabled; this returns a custom token to sign in with, after which
 * the client calls acceptInvite. Existing account throws already-exists.
 */
export function claimInviteSignup(inviteId: string, password: string): Promise<ClaimInviteSignupResult> {
  return call<ClaimInviteSignupRequest, ClaimInviteSignupResult>('claimInviteSignup', {
    inviteId,
    password,
  });
}

/** Authed. Caller's token email must match the invite. Idempotent per claiming uid. */
export function acceptInvite(inviteId: string): Promise<AcceptInviteResult> {
  return call<AcceptInviteRequest, AcceptInviteResult>('acceptInvite', { inviteId });
}

/**
 * Public onRequest endpoint (not a callable): consumes the oobCode, sets the
 * new password, records a security incident, and alerts the business.
 * Called signed-out from the secure-reset screen. Fail-loud.
 */
export async function confirmSecureReset(req: ConfirmSecureResetRequest): Promise<ConfirmSecureResetResult> {
  const res = await fetch(`${FUNCTIONS_HTTP_BASE}/confirmSecureReset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || body['ok'] !== true) {
    if (res.status === 429) {
      // No "contact Tribe Tails": staff reach this screen too (#892).
      throw new Error('Too many attempts for this account today. Try again tomorrow.');
    }
    if (res.status === 503 || body['retryable'] === true) {
      // #1544: a 503 (#1542: the verify body never arrived) is the service not
      // answering, not a bad link; the same link works again. Wording matches
      // secureResetFailureMessage in mytribe/src (Android and desktop).
      throw new Error("Securing accounts isn't available right now. Try again in a few minutes.");
    }
    throw new Error('Could not secure your account. The reset link may have expired.');
  }
  return body as unknown as ConfirmSecureResetResult;
}
