/**
 * Household members and invites, the READ half. (B1)
 *
 * TRANSPORT: callables, not direct Firestore reads, and deliberately so.
 * `firestore.rules` does grant `isAuntie()` a read of both
 * `families/{fid}/members/{uid}` and `inviteRequests`, so a direct read would
 * be permitted. Two things make the callables the right seam anyway:
 *
 *  - `inviteRequests` has no `tribeId` + `createdAt` composite index
 *    (`mytribe/firestore.indexes.json` carries only status + expiresAt, for the
 *    nightly sweep), so a client-side ordered query would need an index deploy.
 *  - `listInvites` reconciles expiry at read time. `expireStaleInvites` is a
 *    02:00 nightly job, so a lapsed invite still READS as EMAIL_SENT in
 *    Firestore for up to a day. Doing that reconciliation here would mean doing
 *    it again, identically, in the Android mirror. The server does it once.
 *
 * The write half is `membersWrite.ts`. Nothing in this file catches: a failed
 * read propagates so the screen can say so, per the fail-loud rule.
 */

import { call } from '../lib/fns';
import { formatStampDay } from '../lib/time';

export type MemberRole = 'PRIMARY' | 'SECONDARY';
export type MemberStatus = 'INVITED' | 'ACTIVE' | 'SUSPENDED';
export type InviteStatus = 'PENDING' | 'EMAIL_SENT' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface MemberPermissions {
  billing_full: boolean;
  messaging_direct: boolean;
  messaging_group: boolean;
  kin_edit: boolean;
  kintales_only: boolean;
  home_access: boolean;
}

export type PermissionKey = keyof MemberPermissions;

export interface PermissionMeta {
  readonly key: PermissionKey;
  readonly label: string;
  readonly description: string;
  // `adminOnly` used to live here, on `billing_full`, claiming the household's
  // own PRIMARY could not move that flag. Per the operator ruling a PRIMARY may
  // grant a SECONDARY any permission except admin, billing included, so the
  // badge asserted a restriction the server does not enforce and the product
  // does not want. Removed rather than relabelled: nothing else used the flag,
  // and the description below carries the weight honestly.
  /**
   * The server refuses to change it. `mintInvite` forces `kintales_only: true`
   * on every invite and `setMemberPermissions` does not accept the key at all,
   * so rendering it as a live toggle would be a control that no-ops.
   */
  readonly serverLocked?: true;
}

/** Order is the order rendered. Mirrors `lib/schema.ts` MemberPermissions. */
export const PERMISSION_META: readonly PermissionMeta[] = [
  {
    key: 'billing_full',
    label: 'Full billing',
    description:
      "Full access to invoices and payment methods. The household's primary contact can grant this too; every change is audited.",
  },
  {
    key: 'messaging_direct',
    label: 'Direct messaging',
    description: 'One to one messages with the Auntie.',
  },
  {
    key: 'messaging_group',
    label: 'Group messaging',
    description: 'Takes part in the household group thread.',
  },
  {
    key: 'kin_edit',
    label: 'Edit Kin',
    description: "Adds or edits the household's Kin records.",
  },
  {
    key: 'home_access',
    // #829 review item 11: the same label the portals show, naming what it grants.
    label: 'Home access (gate code, Wi-Fi, Emergency Contacts)',
    description: 'Sees and edits the household home details: entry notes and Emergency Contacts.',
  },
  {
    key: 'kintales_only',
    label: 'KinTales feed',
    description: 'Always reads the household KinTales feed. Locked on by the server.',
    serverLocked: true,
  },
];

/** The five keys `setMemberPermissions` will accept. `kintales_only` is absent. */
export const EDITABLE_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_META.filter(
  (p) => p.serverLocked !== true,
).map((p) => p.key);

/**
 * True when this member's entitlements are theirs by ROLE, and the flags on
 * their member doc are inert.
 *
 * RULING (2026-08-04): "admin can edit permissions but not like primary's
 * access to full billing, home access, kin edit, etc. The screen makes it seem
 * like these account must needs can be turned off."
 *
 * They cannot. `requirePerm` and `hasKinfolkPerm` in
 * `mytribe/functions/src/lib/memberGate.ts` both answer for a PRIMARY before
 * they ever read `permissions`, so every flag on a primary is dead data, and
 * `setMemberPermissions` now refuses a primary target outright. Any surface
 * rendering a member's permissions MUST ask this first: a toggle a primary
 * appears able to lose billing or home access to is a control that lies twice
 * over, once about what it does and once about what the role is.
 */
export function permissionsFollowRole(role: MemberRole): boolean {
  return role === 'PRIMARY';
}

export interface HouseholdMember {
  uid: string;
  /**
   * The person's name as the server resolved it (#1589): the member doc's
   * `displayName`, or for a primary with none the household's contact name.
   * Null when nothing on file names them; a screen then falls back to their
   * email and never to the uid.
   */
  displayName: string | null;
  secondaryLabel: string | null;
  role: MemberRole;
  status: MemberStatus;
  permissions: MemberPermissions;
  invitedEmail: string | null;
}

export interface HouseholdInvite {
  /**
   * Also the claim-link bearer token (`?invite=<inviteId>`). Shown truncated so
   * the operator can match a row to an audit entry; never rendered as a URL and
   * never offered for copy. See listInvites.ts.
   */
  inviteId: string;
  tribeId: string;
  invitedEmail: string;
  secondaryLabel: string | null;
  proposedRole: MemberRole;
  proposedPermissions: MemberPermissions;
  /** Raw document status. Prefer `effectiveStatus` for anything the eye sees. */
  status: InviteStatus;
  /** `status`, except a lapsed PENDING/EMAIL_SENT reads EXPIRED. */
  effectiveStatus: InviteStatus;
  /** True only when `acceptInvite` would still accept this invite today. */
  redeemable: boolean;
  createdAt: string | null;
  sentToInviteeAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  acceptedUid: string | null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function bool(v: unknown): boolean {
  return v === true;
}

/** Complete permission shape from an arbitrary payload; absent flags read false. */
function asPermissions(v: unknown): MemberPermissions {
  const p = (v ?? {}) as Record<string, unknown>;
  return {
    billing_full: bool(p['billing_full']),
    messaging_direct: bool(p['messaging_direct']),
    messaging_group: bool(p['messaging_group']),
    kin_edit: bool(p['kin_edit']),
    kintales_only: bool(p['kintales_only']),
    home_access: bool(p['home_access']),
  };
}

function asRole(v: unknown): MemberRole {
  return v === 'PRIMARY' ? 'PRIMARY' : 'SECONDARY';
}

function asMemberStatus(v: unknown): MemberStatus {
  return v === 'ACTIVE' || v === 'SUSPENDED' ? v : 'INVITED';
}

const INVITE_STATUSES: readonly InviteStatus[] = [
  'PENDING',
  'EMAIL_SENT',
  'ACCEPTED',
  'REVOKED',
  'EXPIRED',
];

function asInviteStatus(v: unknown): InviteStatus {
  return INVITE_STATUSES.includes(v as InviteStatus) ? (v as InviteStatus) : 'PENDING';
}

/**
 * The household roster.
 *
 * `listMembers` is the shared portal callable: an operator may target any
 * household (audited cross-tenant server-side) and MUST pass a kinfolkId,
 * because staff have no default household of their own.
 */
export async function listHouseholdMembers(kinfolkId: string): Promise<HouseholdMember[]> {
  const id = kinfolkId.trim();
  if (id === '') throw new Error('listHouseholdMembers requires a household id');

  const res = await call<{ kinfolkId: string }, { members?: unknown }>('listMembers', {
    kinfolkId: id,
  });
  const rows = Array.isArray(res?.members) ? res.members : [];
  return rows
    .map((row) => (row ?? {}) as Record<string, unknown>)
    .filter((row) => typeof row['uid'] === 'string' && row['uid'] !== '')
    .map((row) => ({
      uid: row['uid'] as string,
      displayName: str(row['displayName']),
      secondaryLabel: str(row['secondaryLabel']),
      role: asRole(row['role']),
      status: asMemberStatus(row['status']),
      permissions: asPermissions(row['permissions']),
      invitedEmail: str(row['invitedEmail']),
    }));
}

/** A household member the recovery claim link may legally be sent to. */
export interface RecoveryCandidate {
  uid: string;
  /** The address on the Auth account, lowercased by the server. */
  email: string;
  secondaryLabel: string | null;
  role: MemberRole;
  status: MemberStatus;
}

/**
 * The addresses `executePrimaryRecovery` will accept for this household.
 *
 * WHY THE SERVER OWNS THE LIST. Eligibility turns on `emailVerified` on the
 * Firebase Auth account, which the client cannot see for anybody but the signed
 * in operator, and it is deliberately NOT the same question as the `email`
 * field on the member doc (that one is whatever was typed at invite time). So
 * this cannot be derived from `listHouseholdMembers`, and must not be: the
 * recovery dialog offers exactly what the gate accepts, or it is a picker that
 * fails on submit.
 *
 * `oldUid` is the primary being recovered away from. The server leaves them out
 * of the answer, because the one place a recovery link cannot go is back to the
 * account that has just lost the household.
 *
 * Nothing catches: a failed read propagates so the dialog can say so.
 */
export async function listRecoveryCandidates(
  familyId: string,
  oldUid?: string,
): Promise<RecoveryCandidate[]> {
  const id = familyId.trim();
  if (id === '') throw new Error('listRecoveryCandidates requires a household id');

  const res = await call<{ familyId: string; oldUid?: string }, { candidates?: unknown }>(
    'listRecoveryCandidates',
    oldUid === undefined || oldUid.trim() === ''
      ? { familyId: id }
      : { familyId: id, oldUid: oldUid.trim() },
  );
  const rows = Array.isArray(res?.candidates) ? res.candidates : [];
  return rows
    .map((row) => (row ?? {}) as Record<string, unknown>)
    .filter((row) => typeof row['uid'] === 'string' && row['uid'] !== '')
    .filter((row) => typeof row['email'] === 'string' && row['email'] !== '')
    .map((row) => ({
      uid: row['uid'] as string,
      email: row['email'] as string,
      secondaryLabel: str(row['secondaryLabel']),
      role: asRole(row['role']),
      status: asMemberStatus(row['status']),
    }));
}

/**
 * One invite row from either read. Shared, not copied: `listInvites` and
 * `listAllInvites` return the identical projection (the callable literally
 * imports `mapInviteDoc` from its sibling), and two hand-kept mappers would be
 * two places for `redeemable`'s default to drift.
 */
function mapInviteRow(row: Record<string, unknown>): HouseholdInvite {
  return {
    inviteId: row['inviteId'] as string,
    tribeId: typeof row['tribeId'] === 'string' ? (row['tribeId'] as string) : '',
    invitedEmail: typeof row['invitedEmail'] === 'string' ? (row['invitedEmail'] as string) : '',
    secondaryLabel: str(row['secondaryLabel']),
    proposedRole: asRole(row['proposedRole']),
    proposedPermissions: asPermissions(row['proposedPermissions']),
    status: asInviteStatus(row['status']),
    effectiveStatus: asInviteStatus(row['effectiveStatus'] ?? row['status']),
    // Absent `redeemable` must NOT default true: offering Revoke on an invite
    // the server considers dead is a control that fails when clicked.
    redeemable: bool(row['redeemable']),
    createdAt: str(row['createdAt']),
    sentToInviteeAt: str(row['sentToInviteeAt']),
    expiresAt: str(row['expiresAt']),
    revokedAt: str(row['revokedAt']),
    acceptedUid: str(row['acceptedUid']),
  };
}

/** Rows carrying an id, which is the only thing a caller can act on. */
function inviteRows(payload: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(payload) ? payload : [];
  return rows
    .map((row) => (row ?? {}) as Record<string, unknown>)
    .filter((row) => typeof row['inviteId'] === 'string' && row['inviteId'] !== '');
}

/** Every invite ever minted for one household, newest first. */
export async function listHouseholdInvites(familyId: string): Promise<HouseholdInvite[]> {
  const id = familyId.trim();
  if (id === '') throw new Error('listHouseholdInvites requires a household id');

  const res = await call<{ familyId: string }, { invites?: unknown }>('listInvites', {
    familyId: id,
  });
  return inviteRows(res?.invites).map(mapInviteRow);
}

/**
 * A household invite, carrying the name of the household it belongs to.
 *
 * The one added field, and it exists because the admin-wide list is the only
 * place a row is read outside its own household's screen, where `tribeId`
 * alone is an opaque id.
 */
export interface AdminInvite extends HouseholdInvite {
  /** Never blank. An unnameable household says so in words; see below. */
  householdName: string;
}

/**
 * Every invite across every household, newest first.
 *
 * WHY IT EXISTS. `listInvites` is scoped to one household, so "who never
 * accepted" meant opening all 13 households by hand and comparing four lists.
 *
 * READ ONLY, and permanently so. Per the invite ruling the admin's only invite
 * is inviting a PRIMARY to the portal, which is household-scoped
 * (`mintInvite` / `inviteKinfolkToPortal`); the PRIMARY invites the secondary
 * from MyTribe. An admin-WIDE surface has no household to mint into, so there
 * is deliberately no write beside this read.
 *
 * Nothing catches: a failed read propagates so the screen can say so.
 */
export async function listAllInvites(): Promise<AdminInvite[]> {
  const res = await call<Record<string, never>, { invites?: unknown }>('listAllInvites', {});
  return inviteRows(res?.invites).map((row) => ({
    ...mapInviteRow(row),
    // The server always sends one, including its own loud markers for a missing
    // or unnamed household, and those are passed through verbatim. This branch
    // covers an older server that sends none: it names the id rather than
    // rendering a card with a blank heading, which would read as "no household".
    householdName:
      str(row['householdName']) ??
      `(household name missing: ${typeof row['tribeId'] === 'string' ? row['tribeId'] : '?'})`,
  }));
}

/**
 * #2678 (operator ruling 2026-12-02, option show-row): the invite list hands
 * the row it already holds to the invite's own screen, so the screen draws the
 * invite at once and only the names `getInvite` looks up (who sent it, who
 * claimed it) wait. Kept for the life of the page; a screen opened from the
 * notice email has no row and loads as before.
 */
const heldInviteRows = new Map<string, AdminInvite>();

export function holdInviteRow(row: AdminInvite): void {
  heldInviteRows.set(row.inviteId, row);
}

export function heldInviteRow(inviteId: string): AdminInvite | null {
  return heldInviteRows.get(inviteId.trim()) ?? null;
}

/** An account on one side of an invite, as Firebase Auth names it. */
export interface InviteParty {
  uid: string;
  /** Null when the account has no name, or Auth could not read it. */
  displayName: string | null;
  email: string | null;
}

/**
 * ONE invite, as the detail screen at `/invites/$inviteId` shows it (#1339).
 * `AdminInvite` plus what a single row can afford: who sent it, who claimed
 * it, and when.
 */
export interface AdminInviteDetail extends AdminInvite {
  /** AUNTIE when the business minted it, PRIMARY when a household primary did. */
  invitedByRole: 'AUNTIE' | 'PRIMARY';
  /** The inviting primary's account. Null when the business minted it. */
  invitedBy: InviteParty | null;
  /** Who claimed it. Null until claimed. */
  acceptedBy: InviteParty | null;
  /** Null when unclaimed, or claimed before the server recorded the time. */
  acceptedAt: string | null;
  /** Where the invite came from, e.g. `mytribe-portal`, when recorded. */
  source: string | null;
}

function asParty(v: unknown): InviteParty | null {
  if (v === null || typeof v !== 'object') return null;
  const p = v as Record<string, unknown>;
  const uid = str(p['uid']);
  if (uid === null) return null;
  return { uid, displayName: str(p['displayName']), email: str(p['email']) };
}

/**
 * One invite by id (`getInvite`). The invite notice email links here, so the
 * read cannot be "find it in a page of listAllInvites": an older invite would
 * fall off that page and read as missing.
 *
 * Nothing catches: a `not-found` reaches the screen as an error it can name.
 */
export async function getInvite(inviteId: string): Promise<AdminInviteDetail> {
  const id = inviteId.trim();
  if (id === '') throw new Error('getInvite requires an invite id');
  const res = await call<{ inviteId: string }, { invite?: unknown }>('getInvite', { inviteId: id });
  const rows = inviteRows([res?.invite]);
  const row = rows[0];
  if (row === undefined) throw new Error('getInvite returned no invite');
  return {
    ...mapInviteRow(row),
    householdName:
      str(row['householdName']) ??
      `(household name missing: ${typeof row['tribeId'] === 'string' ? row['tribeId'] : '?'})`,
    invitedByRole: row['invitedByRole'] === 'AUNTIE' ? 'AUNTIE' : 'PRIMARY',
    invitedBy: asParty(row['invitedBy']),
    acceptedBy: asParty(row['acceptedBy']),
    acceptedAt: str(row['acceptedAt']),
    source: str(row['source']),
  };
}

/**
 * Display name for a member row. Never blank, never a database id (#1589) and
 * never an email in place of a name (#1853): the person's name, then the
 * secondary's label, then their role in words. The email is still shown, as
 * the email, on the line under the name.
 */
export const UNNAMED_PRIMARY = 'Primary contact';
export const UNNAMED_SECONDARY = 'Secondary kinfolk';
function memberName(member: HouseholdMember): string | null {
  for (const v of [member.displayName, member.secondaryLabel]) {
    if (v !== null && v.trim() !== '') return v.trim();
  }
  return null;
}

export function memberLabel(member: HouseholdMember): string {
  return memberName(member) ?? (member.role === 'PRIMARY' ? UNNAMED_PRIMARY : UNNAMED_SECONDARY);
}

/** The same, as the start of a sentence: "The primary contact will be suspended". */
export function memberSubject(member: HouseholdMember): string {
  return memberName(member) ?? (member.role === 'PRIMARY' ? 'The primary contact' : 'This secondary kinfolk');
}

/**
 * A subset of the kit's `DenTone`, spelled out here so this module does not
 * import a component file. Every value resolves through the kit's `data-tone`
 * map.
 */
export type PillTone = 'success' | 'warning' | 'error' | 'muted' | 'neutral' | 'teal' | 'orange';

/**
 * The invites mock's own tints (`ui-ideas/auntieos-invites-2026-05-27.html`,
 * #755): pending and email sent in orange, accepted in teal, revoked in coral,
 * expired in the muted grey. The admin-wide Invites screen carries the same
 * map as its local `invitePillTone`; this one paints the household's Members
 * screen.
 */
export function inviteStatusTone(status: InviteStatus): PillTone {
  if (status === 'ACCEPTED') return 'teal';
  if (status === 'EMAIL_SENT' || status === 'PENDING') return 'orange';
  if (status === 'REVOKED') return 'error';
  if (status === 'EXPIRED') return 'muted';
  return 'neutral';
}

/**
 * The members mock's `.status` LED (`ui-ideas/auntieos-members-2026-05-27.html`):
 * active in teal, invited in orange. Suspended is not drawn there; coral is the
 * app's colour for a member who has been removed.
 */
export function memberStatusTone(status: MemberStatus): PillTone {
  if (status === 'ACTIVE') return 'teal';
  if (status === 'INVITED') return 'orange';
  if (status === 'SUSPENDED') return 'error';
  return 'neutral';
}

/** Human status text. EXPIRED-by-lapse and EXPIRED-by-sweep read the same. */
export function inviteStatusLabel(status: InviteStatus): string {
  if (status === 'EMAIL_SENT') return 'Email sent';
  return status.charAt(0) + status.slice(1).toLowerCase();
}

/**
 * "May 20, 2026" from an ISO string, on the viewer's calendar (#2914: it was
 * `2026-05-20`, the UTC day). Returns null for null or unparseable input
 * rather than a today's-date stand-in, so a missing timestamp reads as missing.
 */
export function formatInviteDate(iso: string | null): string | null {
  if (iso === null) return null;
  return formatStampDay(iso);
}

/**
 * A short, non-reversible handle for an invite, for matching a row against the
 * activity log. Truncated on purpose: the full id is the claim token.
 */
export function inviteHandle(inviteId: string): string {
  return inviteId.length <= 8 ? inviteId : `${inviteId.slice(0, 8)}…`;
}
