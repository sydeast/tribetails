import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRecordTitle } from '../lib/pageTitle';
import { Link, linkOptions } from '@tanstack/react-router';
import {
  PERMISSION_META,
  formatInviteDate,
  getInvite,
  inviteStatusLabel,
  type AdminInviteDetail,
  type InviteParty,
} from '../api/members';
import { type Async } from '../lib/async';
import { AsyncRegion } from '../components/AsyncRegion';
import { DenPanel, DenScreenHeading, StatusPill } from '../components/DenScreenKit';
import { invitePillTone } from './Invites';
import './InviteDetail.css';

/**
 * ONE invite, at `/invites/$inviteId` (#1339).
 *
 * WHY IT EXISTS. The `invite.auntie-notify` email, the business's own copy of
 * every household invite, links to `${AUNTIE_OS_REVIEW_BASE_URL}/invites/<id>`.
 * The router had only the admin-wide list, so that link opened nothing.
 *
 * THE READ is `getInvite`, by id. Not a lookup in a page of `listAllInvites`:
 * that page holds 200 rows, and an older invite falling off it would read as
 * "not found" when it is not.
 *
 * ACTIONS. The list this opens from offers one: the household link, because
 * Revoke and the rest live on the household's own Members and invites screen
 * (the 2026-08-04 invite ruling; see `Invites.tsx`). This screen offers the
 * same one. It does not grow a second Revoke beside the one that already exists.
 *
 * THE INVITE ID IS A BEARER TOKEN. The URL carries it because the email link
 * does; the page shows no part of it (#1592: it is a database id, and the
 * address and household already name the invite).
 */

function errText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message !== '' ? err.message : fallback;
}

/** A date, or the words for not having one. Never today's date standing in. */
function dateOr(iso: string | null, missing: string): string {
  return formatInviteDate(iso) ?? missing;
}

function roleLabel(role: AdminInviteDetail['proposedRole']): string {
  return role === 'PRIMARY' ? 'Primary' : 'Secondary';
}

function partyLabel(party: InviteParty): string {
  if (party.displayName !== null && party.email !== null) return `${party.displayName} (${party.email})`;
  return party.displayName ?? party.email ?? 'Account not found';
}

/** Who sent it, in words. */
export function invitedByLabel(invite: AdminInviteDetail): string {
  // #1916: no fixed brand name; it was "TribeTails (admin invite)", a name no setting holds.
  if (invite.invitedByRole === 'AUNTIE') return 'Staff, from auntieOS';
  if (invite.invitedBy === null) return 'Household primary (account not recorded)';
  return `${partyLabel(invite.invitedBy)}, household primary`;
}

/**
 * When and by whom it was claimed, or why there is nothing to say. #2020: an
 * invite claimed before the server stamped the time names the person first,
 * so the line reads "By Jane (jane@...), date not recorded", not a sentence
 * that opens on the missing date.
 */
export function claimedLabel(invite: AdminInviteDetail): string {
  if (invite.effectiveStatus !== 'ACCEPTED') return 'Not claimed';
  const when = formatInviteDate(invite.acceptedAt);
  if (invite.acceptedBy === null) return `Claimed, ${when ?? 'date not recorded'}`;
  if (when === null) return `By ${partyLabel(invite.acceptedBy)}, date not recorded`;
  return `${when}, by ${partyLabel(invite.acceptedBy)}`;
}

/**
 * #2020: "the Joneses" takes a bare apostrophe ("the Joneses’"), any other
 * name takes "’s". It read "the Joneses’s".
 */
export function possessive(name: string): string {
  const n = name.trim();
  return /s$/i.test(n) ? `${n}\u2019` : `${n}\u2019s`;
}

/**
 * #2020: the screen's title is the household the invite is for, never the
 * invited address (that is on the "Invited" row). It matches the tab (#2007).
 */
export function inviteTitle(invite: AdminInviteDetail): string {
  return `Invite for ${invite.householdName}`;
}

/** The permission labels this invite grants, in the shared order. */
export function grantedPermissions(invite: AdminInviteDetail): string[] {
  return PERMISSION_META.filter((m) => invite.proposedPermissions[m.key]).map((m) => m.label);
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="invite-detail__row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function InviteFacts({ invite }: { invite: AdminInviteDetail }) {
  const perms = grantedPermissions(invite);
  const tone = invitePillTone(invite.effectiveStatus);
  const label = invite.secondaryLabel?.trim() ?? '';
  return (
    <>
      <div className="invite-detail__pills">
        <StatusPill label={inviteStatusLabel(invite.effectiveStatus)} tone={tone} />
        <StatusPill label={roleLabel(invite.proposedRole)} tone="purple" />
        {label !== '' && <StatusPill label={label} tone="neutral" />}
      </div>

      <DenPanel title="Invite">
        <dl className="invite-detail__facts">
          <Row label="Household">
            <Link
              to="/household-members/$kinfolkId"
              params={{ kinfolkId: invite.tribeId }}
              className="invite-detail__household"
            >
              {invite.householdName}
            </Link>
          </Row>
          <Row label="Invited by">{invitedByLabel(invite)}</Row>
          <Row label="Invited">{invite.invitedEmail}</Row>
          <Row label="Role">{roleLabel(invite.proposedRole)}</Row>
          <Row label="Status">{inviteStatusLabel(invite.effectiveStatus)}</Row>
          <Row label="Created">{dateOr(invite.createdAt, 'unknown')}</Row>
          <Row label="Sent">{dateOr(invite.sentToInviteeAt, 'not sent')}</Row>
          {invite.effectiveStatus !== 'ACCEPTED' && invite.effectiveStatus !== 'REVOKED' && (
            <Row label={invite.effectiveStatus === 'EXPIRED' ? 'Expired' : 'Expires'}>
              {dateOr(invite.expiresAt, 'unknown')}
            </Row>
          )}
          {invite.effectiveStatus === 'REVOKED' && (
            <Row label="Revoked">{dateOr(invite.revokedAt, 'unknown')}</Row>
          )}
          <Row label="Claimed">{claimedLabel(invite)}</Row>
          <Row label="Permissions">{perms.length === 0 ? 'None' : perms.join(', ')}</Row>
          {invite.source !== null && <Row label="Source">{invite.source}</Row>}
        </dl>
      </DenPanel>

      <p className="invite-detail__actions">
        <Link
          to="/household-members/$kinfolkId"
          params={{ kinfolkId: invite.tribeId }}
          className="invite-detail__action"
        >
          Open {possessive(invite.householdName)} members and invites
        </Link>
      </p>
    </>
  );
}

export function InviteDetail({ inviteId }: { inviteId: string }) {
  const [state, setState] = useState<Async<AdminInviteDetail>>({ status: 'loading' });

  const load = useCallback(() => {
    let live = true;
    setState({ status: 'loading', retry: load });
    getInvite(inviteId)
      .then((data) => {
        if (live) setState({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (live) {
          setState({
            status: 'error',
            message: `Could not load: ${errText(err, 'Load failed')}`,
            retry: load,
          });
        }
      });
    return () => {
      live = false;
    };
  }, [inviteId]);

  useEffect(() => load(), [load]);

  const title = state.status === 'ready' ? inviteTitle(state.data) : 'Invite';
  // #2007: the tab names the household the invite is for. Never the invited
  // email: an address is not a name, and the tab is read over a shoulder.
  useRecordTitle(state.status === 'ready' ? state.data.householdName : null);

  return (
    <section className="invite-detail">
      <DenScreenHeading
        crumbs={[{ label: 'Invites', link: linkOptions({ to: '/invites' }) }, { label: title }]}
        title={title}
      />
      <AsyncRegion state={state} what="this invite" isEmpty={() => false} empty={null}>
        {(invite) => <InviteFacts invite={invite} />}
      </AsyncRegion>
    </section>
  );
}
