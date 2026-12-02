import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRecordTitle } from '../lib/pageTitle';
import { Link, linkOptions } from '@tanstack/react-router';
import {
  PERMISSION_META,
  formatInviteDate,
  getInvite,
  inviteStatusLabel,
  type AdminInvite,
  type AdminInviteDetail,
  type InviteParty,
} from '../api/members';
import { type Async } from '../lib/async';
import { AsyncRegion } from '../components/AsyncRegion';
import { Spinner } from '../components/Spinner';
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
export function inviteTitle(invite: AdminInvite): string {
  return `Invite for ${invite.householdName}`;
}

/** The permission labels this invite grants, in the shared order. */
export function grantedPermissions(invite: AdminInvite): string[] {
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

/**
 * #2678: a fact only `getInvite` knows (a name Auth looks up), drawn from the
 * detail once it is in, with a visible cue while it is not.
 */
function Looked({ people, children }: { people: Async<AdminInviteDetail>; children: (d: AdminInviteDetail) => ReactNode }) {
  if (people.status === 'ready') return <>{children(people.data)}</>;
  if (people.status === 'error') return <span className="invite-detail__wait">Could not load</span>;
  return (
    <span className="invite-detail__wait" role="status">
      <Spinner label="Loading" />
      <span aria-hidden="true">Loading…</span>
    </span>
  );
}

function InviteFacts({ invite, people }: { invite: AdminInvite; people: Async<AdminInviteDetail> }) {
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
          <Row label="Invited by">
            <Looked people={people}>{(d) => invitedByLabel(d)}</Looked>
          </Row>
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
          <Row label="Claimed">
            {invite.effectiveStatus !== 'ACCEPTED' ? 'Not claimed' : <Looked people={people}>{(d) => claimedLabel(d)}</Looked>}
          </Row>
          <Row label="Permissions">{perms.length === 0 ? 'None' : perms.join(', ')}</Row>
          {people.status === 'ready' && people.data.source !== null && <Row label="Source">{people.data.source}</Row>}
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

/**
 * #2678 (operator ruling 2026-12-02, option show-row): `row` is the invite the
 * list already held (`holdInviteRow`). With it the invite shows at once and
 * only who sent and who claimed it wait on `getInvite`; without it (the notice
 * email's link) the whole screen waits, as before.
 */
export function InviteDetail({ inviteId, row = null }: { inviteId: string; row?: AdminInvite | null }) {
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

  // The read wins once it is in; until then the list's row stands in.
  const shown: AdminInvite | null = state.status === 'ready' ? state.data : row;
  const title = shown !== null ? inviteTitle(shown) : 'Invite';
  // #2007: the tab names the household the invite is for. Never the invited
  // email: an address is not a name, and the tab is read over a shoulder.
  useRecordTitle(shown !== null ? shown.householdName : null);

  return (
    <section className="invite-detail">
      <DenScreenHeading
        crumbs={[{ label: 'Invites', link: linkOptions({ to: '/invites' }) }, { label: title }]}
        title={title}
      />
      {shown === null ? (
        <AsyncRegion state={state} what="this invite" isEmpty={() => false} empty={null}>
          {(invite) => <InviteFacts invite={invite} people={state} />}
        </AsyncRegion>
      ) : (
        <>
          {/* A failed read beside a row still says so, with its retry. */}
          {state.status === 'error' && (
            <AsyncRegion state={state} what="this invite" isEmpty={() => false} empty={null}>
              {() => null}
            </AsyncRegion>
          )}
          <InviteFacts invite={shown} people={state} />
        </>
      )}
    </section>
  );
}
