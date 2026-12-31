import { useCallback, useEffect, useState } from 'react';
import { useRecordTitle } from '../lib/pageTitle';
import {
  PERMISSION_META,
  formatInviteDate,
  inviteStatusLabel,
  inviteStatusTone,
  listHouseholdInvites,
  listHouseholdMembers,
  listRecoveryCandidates,
  memberLabel,
  memberSubject,
  memberStatusTone,
  permissionsFollowRole,
  type HouseholdInvite,
  type HouseholdMember,
  type InviteStatus,
  type MemberRole,
  type MemberStatus,
  type PermissionKey,
  type RecoveryCandidate,
} from '../api/members';
import {
  INVITE_TTL_DAYS,
  executePrimaryRecovery,
  removeMember,
  revokeInvite,
  setMemberPermissions,
} from '../api/membersWrite';
import { linkOptions } from '@tanstack/react-router';
import { type Async } from '../lib/async';
import {
  DenPanel,
  DenScreenHeading,
  EmptyHint,
  ErrorHint,
  StatusPill,
} from '../components/DenScreenKit';
import { AsyncLoading, AsyncRegion } from '../components/AsyncRegion';
import { Avatar } from '../components/Avatar';
import { Banner } from '../components/Banner';
import { GhostButton, PrimaryButton } from '../components/Buttons';
import { BackButton } from '../components/BackButton';
import { PortalInviteButton } from '../components/PortalInviteButton';
import { Toggle } from '../components/Toggle';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { useHistoryBack } from '../lib/useHistoryBack';
import { SecondaryKinfolkList } from '../components/SecondaryKinfolkList';
import './HouseholdMembers.css';

/**
 * Household members and invites. (B1)
 *
 * The first surface for `revokeInvite`, `setMemberPermissions`, `removeMember`
 * and `inviteKinfolkToPortal`, all of which have been registered callables
 * with no caller anywhere in `src/`. Without this screen a household cannot be
 * let into the portal at all, which is why it blocks onboarding.
 *
 * WHO INVITES WHOM (ruling, 2026-08-04). The admin invites the PRIMARY. The
 * PRIMARY invites the secondary, from MyTribe, and this screen offers no way to
 * do it for them. The one admin invite, "Invite to portal", mails the primary
 * claim link to the address on the kinfolk record.
 *
 * THERE IS NO CONTACTS LIST (operator ruling 2026-09-27, #829): "there is no
 * true 'Contact List'. There can be up to 3 ppl's contact info to a household:
 * Primary Kinfolk (PK), Secondary Kinfolk (SK), and Emergency Contact (EC)."
 * That replaces the 2026-09-12 ruling that put an "Add secondary contact" button
 * and a "No portal account" list on this screen, so both are gone, and #1042
 * removed the contact list callables, rules and data path behind them. The
 * Emergency Contact is a household item and lives on the household profile,
 * not here.
 *
 * "Invite a primary by email" sent the same claim link to an address the
 * operator typed, for a household with the wrong email on file or none
 * (issue #684). The operator rejected that case: the portal invite button
 * already covers it. The form and its `submitInvite` handler are gone;
 * `mintInvite` stays a registered callable with no caller in `src/`, because
 * it is PRIMARY-only per this same ruling and the server side of it is not
 * dead code.
 *
 * WHAT A PRIMARY MAY LOSE: nothing. A primary's entitlements are inherent to
 * the role, because `requirePerm` in memberGate.ts answers for PRIMARY before
 * it reads the flags. Their card therefore carries one "all permissions
 * granted by role" capsule, the mock's own footnote, rather than switches.
 * This screen once drew five live toggles on a primary, which made billing,
 * home access and kin edit look revocable when the writes behind them changed
 * nothing any enforcement path reads. `setMemberPermissions` now refuses a
 * primary target too; `permissionsFollowRole` is the check.
 *
 * PLACEMENT follows page-specs Decision 8 (LOCKED), which re-homed both mocks
 * out of Settings: household members live under Directory / Households /
 * {household} / Members, and the Auntie "invite to app" action is a kinfolk
 * action in the Directory. So this is one household-scoped screen carrying both
 * halves, reached from the household profile and from
 * `/household-members/{kinfolkId}`, not two global Settings panels. The mocks'
 * standalone `familyId` text input is gone with it: the household is context
 * here, and a free-text tenant id is a way to invite a stranger into the wrong
 * family.
 *
 * THE SHAPE IS THE MOCK'S (#755). `ui-ideas/auntieos-members-2026-05-27.html`
 * draws a hero band with the household's crest, its name, a mono line with the
 * family id and the member counts, and the actions on the right; then a
 * Primary contact panel and a Secondary kinfolk panel, each member a block
 * with a 58px circle, the name, a role capsule and a status capsule. The
 * invites half follows `auntieos-invites-2026-05-27.html` the way the
 * admin-wide Invites screen draws it: a tone stripe, a 42px circle, the
 * address, the provenance line, the pills. The mocks' "new admin surface / no
 * UI today" banners are not rendered, because after this change that is no
 * longer true, and their sample emails, family ids and dates are placeholder
 * by their own admission: every value here is bound to a callable response.
 *
 * Two of the members mock's controls are PRIMARY-only on the server and so
 * cannot be offered to an admin: the editable `secondaryLabel` input
 * (`updateMemberLabel` calls `requirePrimary`) and "Swap contact info"
 * (`swapPrimaryContact` edits the CALLER's own client record). The label is
 * shown read-only in the mock's shape; the admin's way to move a household is
 * "Swap primary", which is `executePrimaryRecovery`.
 *
 * FAIL LOUD. Each of the five writes has its own error channel and its own
 * in-flight flag, so one failure cannot be mistaken for another and no control
 * reports a success the server did not confirm. Permission toggles are
 * optimistic and REVERT on failure. `inviteKinfolkToPortal`'s `already_active`
 * and `no_email` answers are successes that emailed nobody, so they render as a
 * warning that says nothing was sent, never as a sent-invite toast.
 */

export interface HouseholdMembersProps {
  kinfolkId: string;
  /** For the heading and the confirm copy. The id is used when it is blank. */
  kinfolkName?: string;
  /**
   * #1602: the household's email on file, the address Invite to portal mails.
   * The route reads it with the name. Blank turns the invite off, with why.
   */
  kinfolkEmail?: string;
  /**
   * #1957 (ruling 2026-12-01): the household is archived. Invite to portal
   * stays in place but off, with "Household archived.", as on the profile.
   */
  kinfolkArchived?: boolean;
  /**
   * Where Back goes on a COLD arrival only (#689): this screen has its own
   * `/household-members/{id}` route, so an operator who walked here has an
   * entry behind them and Back returns to that instead, whatever it was.
   */
  onBack: () => void;
  /**
   * An Auntie is signed in, from the access the admin layout resolved before
   * the screen drew. She reads who is in the household (`listMembers`) and
   * lists, adds and edits secondary kinfolk. Everything else here is the
   * owner's and refused her, so none of it is drawn: Invite to portal, Swap
   * primary, Remove, the permission switches, and the Invites panel, whose
   * read (`listInvites`) is never asked for.
   */
  isAuntie?: boolean;
}

/** Invite groups, in the order the invites mock stacks them. */
const INVITE_GROUPS: ReadonlyArray<{ heading: string; statuses: readonly InviteStatus[] }> = [
  { heading: 'Pending', statuses: ['PENDING', 'EMAIL_SENT'] },
  { heading: 'Accepted', statuses: ['ACCEPTED'] },
  { heading: 'Expired', statuses: ['EXPIRED'] },
  { heading: 'Revoked', statuses: ['REVOKED'] },
];

function errText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message !== '' ? err.message : fallback;
}

/**
 * The mock's crest letter: "W" for "the Wrens". A leading article is skipped
 * so a household named "the Walls" reads W rather than T; an id-only fallback
 * name ("fam1") keeps its first letter, which is honest if not pretty.
 */
export function householdInitial(name: string): string {
  const trimmed = name.trim().replace(/^the\s+/i, '');
  return (trimmed === '' ? name.trim() : trimmed).charAt(0).toUpperCase();
}

/**
 * The line under the household name: "2 people · 1 primary, 1 secondary".
 *
 * #1844: the mock's line opened with `familyId: fam_7Qk2` and counted by stored
 * role key. The settled rule wins over the mock: no field name, no id and no
 * stored key on screen. The secondary count is the SAME number the Secondary
 * kinfolk panel shows (portal members plus the people with no portal account),
 * so the two can never disagree. Until both reads land the line is blank,
 * never "0 secondary".
 */
export function whereLine(primaryCount: number | null, secondaryCount: number | null): string {
  if (primaryCount === null || secondaryCount === null) return '';
  const people = primaryCount + secondaryCount;
  return `${peopleCount(people)} · ${primaryCount} primary, ${secondaryCount} secondary`;
}

/** #1853: a permission in words for the toast, never its stored key ("billing_full"). */
function permissionWords(key: PermissionKey): string {
  const label = PERMISSION_META.find((p) => p.key === key)?.label ?? 'access';
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** "1 person", "3 people". */
export function peopleCount(n: number): string {
  return `${n} ${n === 1 ? 'person' : 'people'}`;
}

/** "Active" from ACTIVE. The mock's LED text is title case. */
function statusWord(status: MemberStatus): string {
  return status.charAt(0) + status.slice(1).toLowerCase();
}

function roleWord(role: MemberRole): string {
  return role === 'PRIMARY' ? 'Primary' : 'Secondary';
}

export function HouseholdMembers({
  kinfolkId,
  kinfolkName,
  kinfolkEmail = '',
  kinfolkArchived = false,
  onBack,
  isAuntie = false,
}: HouseholdMembersProps) {
  const { showToast } = useToast();
  // #1589: never the database id. The route reads the household and passes its
  // name; a household with no name on file reads "This household".
  const householdName = (kinfolkName ?? '').trim() === '' ? 'This household' : (kinfolkName as string);
  // #689. Named after the household rather than "household" so the fallback
  // wording still points at something the operator can picture.
  const back = useHistoryBack({ fallbackLabel: householdName, onFallback: onBack });
  // #2007: the tab names the household when it has a name on file.
  useRecordTitle(kinfolkName);

  const [members, setMembers] = useState<Async<HouseholdMember[]>>({ status: 'loading' });
  const [invites, setInvites] = useState<Async<HouseholdInvite[]>>({ status: 'loading' });

  // One error channel and one in-flight flag per write. Sharing them would make
  // a failed revoke look like a failed mint.
  const [permError, setPermError] = useState<string | null>(null);
  const [savingPerm, setSavingPerm] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<HouseholdMember | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  // #1018 item 1: removeMember can move a secondary kinfolk's person record
  // back to 'NONE' server-side. SecondaryKinfolkList loads once on mount, so
  // bumping this key is what tells it to refetch after a remove succeeds.
  const [secondaryKinfolkReloadKey, setSecondaryKinfolkReloadKey] = useState(0);
  /** #1602: how many no-portal secondaries the list below shows; null until it has read them. */
  const [noPortalSecondaryCount, setNoPortalSecondaryCount] = useState<number | null>(null);
  // Primary recovery. The choice list is loaded when the dialog opens, never on
  // first paint: it costs an Auth lookup per member and nobody recovers a
  // household by accident.
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryCandidates, setRecoveryCandidates] = useState<Async<RecoveryCandidate[]>>({
    status: 'loading',
  });
  const [recoveryChoice, setRecoveryChoice] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const loadMembers = useCallback(() => {
    let live = true;
    setMembers({ status: 'loading' });
    listHouseholdMembers(kinfolkId)
      .then((data) => {
        if (live) setMembers({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (live) {
          setMembers({
            status: 'error',
            message: `Could not load: ${errText(err, 'Load failed')}`,
            retry: loadMembers,
          });
        }
      });
    return () => {
      live = false;
    };
  }, [kinfolkId]);

  const loadInvites = useCallback(() => {
    let live = true;
    // The server refuses an Auntie this read, and her screen draws no Invites
    // panel, so it is never asked.
    if (isAuntie) {
      return () => {
        live = false;
      };
    }
    setInvites({ status: 'loading' });
    listHouseholdInvites(kinfolkId)
      .then((data) => {
        if (live) setInvites({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (live) {
          setInvites({
            status: 'error',
            message: `Could not load: ${errText(err, 'Load failed')}`,
            retry: loadInvites,
          });
        }
      });
    return () => {
      live = false;
    };
  }, [kinfolkId, isAuntie]);

  useEffect(() => loadMembers(), [loadMembers]);
  useEffect(() => loadInvites(), [loadInvites]);

  async function togglePermission(member: HouseholdMember, key: PermissionKey, next: boolean) {
    if (members.status !== 'ready' || savingPerm !== null) return;
    // No toggle is rendered for a primary, and the server refuses the write
    // anyway. Belt and braces, so a future row layout cannot reintroduce it
    // quietly.
    if (permissionsFollowRole(member.role)) return;
    const busyKey = `${member.uid}:${key}`;
    const prev = members.data;
    // Optimistic, then reverted on failure. A toggle that snaps back with a
    // named error is honest; one that stays flipped after a rejected write is
    // not.
    setMembers({
      status: 'ready',
      data: prev.map((m) =>
        m.uid === member.uid ? { ...m, permissions: { ...m.permissions, [key]: next } } : m,
      ),
    });
    setSavingPerm(busyKey);
    setPermError(null);
    try {
      await setMemberPermissions(kinfolkId, member.uid, { [key]: next });
      showToast(`${next ? 'Granted' : 'Revoked'} ${permissionWords(key)} for ${memberLabel(member)}.`);
    } catch (err: unknown) {
      setMembers({ status: 'ready', data: prev });
      setPermError(
        `Could not save the access for ${memberLabel(member)}: ${errText(err, 'Save failed')}`,
      );
    } finally {
      setSavingPerm(null);
    }
  }

  async function revoke(invite: HouseholdInvite) {
    if (revokingId !== null) return;
    setRevokingId(invite.inviteId);
    setRevokeError(null);
    try {
      await revokeInvite(invite.inviteId);
      showToast(`Revoked the invite to ${invite.invitedEmail}.`);
      loadInvites();
    } catch (err: unknown) {
      setRevokeError(
        `Could not cancel the invite for ${invite.invitedEmail}: ${errText(err, 'The invite is still live.')}`,
      );
    } finally {
      setRevokingId(null);
    }
  }

  async function confirmRemove() {
    if (removeTarget === null || removing) return;
    const target = removeTarget;
    setRemoving(true);
    setRemoveError(null);
    try {
      await removeMember(kinfolkId, target.uid);
      showToast(`${memberSubject(target)} is suspended and signed out.`);
      setRemoveTarget(null);
      loadMembers();
      // A removed SECONDARY's person record may have just gone back to 'NONE'.
      setSecondaryKinfolkReloadKey((k) => k + 1);
    } catch (err: unknown) {
      setRemoveError(`Could not remove: ${errText(err, 'The member was not removed.')}`);
    } finally {
      setRemoving(false);
    }
  }

  // The primary this recovery would take the household away from. A suspended
  // one does not count: there is nothing left to suspend, and `oldUid` is what
  // the server suspends.
  const sittingPrimary =
    members.status === 'ready'
      ? (members.data.find((m) => m.role === 'PRIMARY' && m.status !== 'SUSPENDED') ?? null)
      : null;

  function loadRecoveryCandidates(oldUid: string) {
    setRecoveryCandidates({ status: 'loading' });
    listRecoveryCandidates(kinfolkId, oldUid)
      .then((data) => setRecoveryCandidates({ status: 'ready', data }))
      .catch((err: unknown) => {
        setRecoveryCandidates({
          status: 'error',
          message: `Could not load: ${errText(err, 'Load failed')}`,
          retry: () => loadRecoveryCandidates(oldUid),
        });
      });
  }

  function openRecovery() {
    if (sittingPrimary === null) return;
    setRecoveryChoice('');
    setRecoveryError(null);
    setRecoveryOpen(true);
    loadRecoveryCandidates(sittingPrimary.uid);
  }

  async function confirmRecovery() {
    if (sittingPrimary === null || recovering || recoveryChoice === '') return;
    setRecovering(true);
    setRecoveryError(null);
    try {
      await executePrimaryRecovery({
        familyId: kinfolkId,
        newEmail: recoveryChoice,
        oldUid: sittingPrimary.uid,
      });
      showToast(`Claim link sent to ${recoveryChoice}. ${memberSubject(sittingPrimary)} is suspended.`);
      setRecoveryOpen(false);
      loadMembers();
      loadInvites();
    } catch (err: unknown) {
      // The server's own message, verbatim. It names the eligible addresses and
      // the way out when there are none, and a generic "recovery failed" would
      // leave an operator with a locked-out household and no next move.
      setRecoveryError(errText(err, 'The claim link was not sent, and nothing was changed.'));
    } finally {
      setRecovering(false);
    }
  }

  function startRemove(member: HouseholdMember) {
    setRemoveError(null);
    setRemoveTarget(member);
  }

  // The count beside the Secondary kinfolk panel's title, "2 people" (#1853:
  // the mock's "2 of role: SECONDARY" printed a stored key). Written only from
  // a read roster; a count is a claim.
  // #1602: the people added here with no portal account count too. The walk
  // added one and the panel still read 0 with its empty sentence, after reload.
  const portalSecondaryCount =
    members.status === 'ready' ? members.data.filter((m) => m.role === 'SECONDARY').length : null;
  const secondaryCount =
    portalSecondaryCount === null || noPortalSecondaryCount === null
      ? null
      : portalSecondaryCount + noPortalSecondaryCount;
  const inviteCount = invites.status === 'ready' ? invites.data.length : null;
  const secondaryMeta = secondaryCount === null ? '' : peopleCount(secondaryCount);
  const primaryCount =
    members.status === 'ready' ? members.data.filter((m) => m.role === 'PRIMARY').length : null;
  const countsLine = whereLine(primaryCount, secondaryCount);

  return (
    <div className="screen hmembers">
      <div className="d1">
        <DenScreenHeading
          // Both walkable steps are real ROUTE LINKS: this screen has exactly
          // one mount, its own `/household-members/{id}` route, so `/directory`
          // and the household profile are both somewhere else and both can be
          // middle-clicked, copied and opened in a new tab (#689). The
          // household step used to be `onBack`, which was the same destination
          // by a worse road: a button that only one kind of click reaches.
          crumbs={[
            { label: 'Directory', link: linkOptions({ to: '/directory' }) },
            {
              label: householdName,
              link: linkOptions({ to: '/directory/$kinfolkId', params: { kinfolkId } }),
            },
            { label: 'Members and invites' },
          ]}
          // The mock's hero names the HOUSEHOLD, not the screen: the trail
          // above already says Members. The crest is the mock's 72px tile.
          title={householdName}
          subtitle={`Who can reach ${householdName}, and what each of them may do. Invite to portal mails a primary claim link that expires in ${INVITE_TTL_DAYS} days, and whoever opens it manages the household and receives its notifications; a household that already has an active primary is left alone rather than emailed again.`}
          leading={
            <Avatar
              label={householdName}
              initials={householdInitial(householdName)}
              gradientSeed={kinfolkId}
              size={72}
              shape="rounded"
              ring={false}
              className="hmembers__crest"
            />
          }
          trailing={
            <div className="hmembers__actions">
              <BackButton back={back} fallbackLabel={householdName} />
              {/* The mock's "Swap primary". Present only while there is a
                  primary to swap out: `executePrimaryRecovery` suspends
                  `oldUid`, and with nobody sitting there is nothing to do. */}
              {/* #2901: held in place, off, while the roster is read, so it does
                  not arrive after the roster and push Back left. Once the
                  roster is read it is there for a primary to swap out and
                  absent when nobody holds the household (nothing to explain
                  beside a button that can never be used). */}
              {!isAuntie && (members.status === 'loading' || sittingPrimary !== null) && (
                <GhostButton
                  label="Swap primary"
                  onClick={openRecovery}
                  disabled={sittingPrimary === null}
                />
              )}
              {/* The one admin invite. "Add secondary contact" sat beside it
                  under the 2026-09-12 ruling; the 2026-09-27 ruling (#829)
                  removed the contacts list, so the invite has the primary slot. */}
              {/* #1602: asks first, names the address, and is off with the
                  reason when it cannot succeed. It fired on one click before,
                  then said the household already had an account. */}
              {!isAuntie && (
                <PortalInviteButton
                  kinfolkId={kinfolkId}
                  householdName={householdName}
                  email={kinfolkEmail}
                  archived={kinfolkArchived}
                  primary
                  pending={members.status === 'loading'}
                  hasActivePrimary={
                    members.status === 'ready'
                      ? members.data.some((m) => m.role === 'PRIMARY' && m.status === 'ACTIVE')
                      : null
                  }
                  onSent={() => {
                    loadInvites();
                    loadMembers();
                  }}
                />
              )}
            </div>
          }
        >
          {/* #2901: the line holds its height while the roster is read, so the
              band does not grow and move the buttons beside it. */}
          <p className="hmembers__where" aria-hidden={countsLine === '' ? true : undefined}>
            {countsLine === '' ? '\u00a0' : countsLine}
          </p>
        </DenScreenHeading>
      </div>

      {permError !== null && (
        <Banner
          tone="error"
          title="That permission did not save"
          onDismiss={() => setPermError(null)}
        >
          {permError}
        </Banner>
      )}
      {revokeError !== null && (
        <Banner tone="error" title="The invite was not revoked" onDismiss={() => setRevokeError(null)}>
          {revokeError}
        </Banner>
      )}

      <DenPanel
        className="d1"
        title="Primary contact"
        subtitle="The household account owner. Held by role, not by setting: full billing, home access, kin edits and messaging come with being the primary, so there is nothing here to switch off. Swap primary suspends them and emails a claim link to a verified member you pick."
      >
        <AsyncRegion
          state={members}
          what="members"
          isEmpty={(rows) => !rows.some((m) => m.role === 'PRIMARY')}
          empty={
            isAuntie ? (
              // She cannot send the invite, so the sentence does not point at it.
              <EmptyHint>
                {members.status === 'ready' && members.data.length === 0
                  ? 'Nobody has claimed this household yet.'
                  : 'This household has no active primary.'}
              </EmptyHint>
            ) : members.status === 'ready' && members.data.length === 0 ? (
              <EmptyHint>
                Nobody has claimed this household yet. Invite to portal sends the claim link, and
                this fills in once it is accepted.
              </EmptyHint>
            ) : (
              <EmptyHint>
                There is no active primary to recover. Invite to portal sends the claim link, and
                whoever accepts becomes the primary.
              </EmptyHint>
            )
          }
        >
          {(rows) => (
            <ul className="hmembers__list">
              {rows
                .filter((m) => m.role === 'PRIMARY')
                .map((member) => (
                  <MemberBlock
                    key={member.uid}
                    member={member}
                    readOnly={isAuntie}
                    savingPerm={savingPerm}
                    onToggle={(key, next) => void togglePermission(member, key, next)}
                    onRemove={() => startRemove(member)}
                  />
                ))}
            </ul>
          )}
        </AsyncRegion>
      </DenPanel>

      <DenPanel
        className="d2"
        // Q4 (operator, 2026-09-27): "Secondary kinfolk", the ruling's own term.
        title="Secondary kinfolk"
        meta={secondaryMeta}
        // 2026-09-11 ruling: a tooltip at most, one sentence. DenPanel already
        // renders this behind the info button, never as copy under the title.
        subtitle="Added here with no portal access, or invited to the portal by their own primary."
      >
        {members.status === 'loading' && <AsyncLoading what="secondary kinfolk" />}
        {/* One named failure on the page, in the panel above. This one only
            says it is unknown, so the same message is not read out twice. */}
        {members.status === 'error' && (
          <ErrorHint>Secondary kinfolk with portal access are unavailable while the member list is failing.</ErrorHint>
        )}
        {members.status === 'ready' &&
          (members.data.some((m) => m.role === 'SECONDARY') ? (
            <ul className="hmembers__list">
              {members.data
                .filter((m) => m.role === 'SECONDARY')
                .map((member) => (
                  <MemberBlock
                    key={member.uid}
                    member={member}
                    readOnly={isAuntie}
                    savingPerm={savingPerm}
                    onToggle={(key, next) => void togglePermission(member, key, next)}
                    onRemove={() => startRemove(member)}
                  />
                ))}
            </ul>
          ) : (
            // #1602: only when the list below is empty too, so a secondary
            // added there is never contradicted by an empty sentence above it.
            noPortalSecondaryCount === 0 && (
              <EmptyHint>
                No secondary kinfolk yet. Add one below, or their primary invites them from MyTribe.
              </EmptyHint>
            )
          ))}
        {/* 2026-09-27 Q3: secondary kinfolk with no portal account. Added
            here with no invite; portal access only through their primary. */}
        <SecondaryKinfolkList
          kinfolkId={kinfolkId}
          reloadKey={secondaryKinfolkReloadKey}
          onCountChange={setNoPortalSecondaryCount}
          canRemove={!isAuntie}
        />

      </DenPanel>

      {!isAuntie && (
      <DenPanel
        className="d3"
        title="Invites"
        meta={inviteCount === null ? '' : `${inviteCount} total`}
        subtitle="Every invite this household has been sent. An invite reads Expired the moment it lapses."
      >
        <AsyncRegion
          state={invites}
          what="invites"
          isEmpty={(rows) => rows.length === 0}
          empty={<EmptyHint>No invite has ever been sent to this household.</EmptyHint>}
        >
          {(rows) => (
            <div className="hmembers__groups">
              {INVITE_GROUPS.map((group) => {
                const inGroup = rows.filter((i) => group.statuses.includes(i.effectiveStatus));
                if (inGroup.length === 0) return null;
                return (
                  <section key={group.heading} className="hmembers__group">
                    {/* The note is a sibling of the heading, never inside it,
                        so the section's accessible name stays the one word. */}
                    <div className="hmembers__group-head">
                      <h3 className="hmembers__group-title">{group.heading}</h3>
                      <span className="hmembers__group-note">{inGroup.length}</span>
                    </div>
                    <ul className="hmembers__list">
                      {inGroup.map((invite) => (
                        <InviteRow
                          key={invite.inviteId}
                          invite={invite}
                          revoking={revokingId === invite.inviteId}
                          revokeBusy={revokingId !== null}
                          onRevoke={() => void revoke(invite)}
                        />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </AsyncRegion>
      </DenPanel>
      )}

      {recoveryOpen && sittingPrimary !== null && !isAuntie && (
        <Dialog
          title="Who should the household go to?"
          onClose={() => {
            if (!recovering) setRecoveryOpen(false);
          }}
          footer={
            <>
              <GhostButton
                label="Cancel"
                onClick={() => setRecoveryOpen(false)}
                disabled={recovering}
              />
              <PrimaryButton
                label={recovering ? 'Sending…' : 'Send the claim link'}
                onClick={() => void confirmRecovery()}
                disabled={recovering || recoveryChoice === ''}
                busy={recovering}
              />
            </>
          }
        >
          <p>
            {memberSubject(sittingPrimary)} will be suspended and signed out. The member you pick
            is emailed a claim link that expires in {INVITE_TTL_DAYS} days. Once they open it, they
            have full access to this household, billing included.
          </p>
          <AsyncRegion
            state={recoveryCandidates}
            what="eligible members"
            isEmpty={(rows) => rows.length === 0}
            empty={
              // Not an input, and not a "try a different address" prompt. When
              // nobody qualifies there is no address that would work, so the
              // only honest thing to show is the step that makes one exist.
              <EmptyHint>
                Nobody else on this household has a verified email address, so there is no one the
                claim link can safely go to. Invite the right person to this household, have them
                verify their email, then start recovery again.
              </EmptyHint>
            }
          >
            {(rows) => (
              <fieldset className="hmembers__fieldset" disabled={recovering}>
                <legend className="hmembers__legend">Send the claim link to</legend>
                <div role="radiogroup" aria-label="Send the claim link to">
                  {rows.map((candidate) => (
                    <label key={candidate.uid} className="hmembers__choice">
                      <input
                        type="radio"
                        name="recoveryCandidate"
                        value={candidate.email}
                        checked={recoveryChoice === candidate.email}
                        onChange={() => {
                          setRecoveryChoice(candidate.email);
                          setRecoveryError(null);
                        }}
                      />
                      <span className="hmembers__choice-text">
                        <span className="hmembers__choice-email">{candidate.email}</span>
                        <span className="hmembers__choice-meta">
                          {candidate.secondaryLabel !== null ? `${candidate.secondaryLabel} · ` : ''}
                          {roleWord(candidate.role)} · verified
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </AsyncRegion>
          {recoveryError !== null && (
            <Banner tone="error" title="Nothing was sent, and nothing changed">
              {recoveryError}
            </Banner>
          )}
        </Dialog>
      )}

      {removeTarget !== null && (
        <Dialog
          title="Remove this member?"
          onClose={() => {
            if (!removing) setRemoveTarget(null);
          }}
          footer={
            <>
              <GhostButton
                label="Cancel"
                onClick={() => setRemoveTarget(null)}
                disabled={removing}
              />
              <PrimaryButton
                label={removing ? 'Removing…' : 'Remove'}
                onClick={() => void confirmRemove()}
                disabled={removing}
                busy={removing}
              />
            </>
          }
        >
          <p>
            {memberSubject(removeTarget)} will be suspended on {householdName} and signed out of every
            device. This does not delete their record: the row stays in the list marked Suspended,
            and any invite they already accepted stays accepted.
          </p>
          {removeError !== null && (
            <Banner tone="error" title="That did not work">
              {removeError}
            </Banner>
          )}
        </Dialog>
      )}

    </div>
  );
}

/**
 * The mock's `.member` block (and its `.primecard`, which is the same identity
 * row without the permission list): a 58px circle, the name in Fraunces, the
 * role capsule and the status capsule beside it, the uid in mono under it, the
 * secondary's label in the mock's `.labelwrap` shape, and the actions on the
 * right. A secondary then gets the permission list under a hairline; a primary
 * gets the mock's footnote capsule, "all permissions granted by role".
 */
function MemberBlock({
  member,
  readOnly,
  savingPerm,
  onToggle,
  onRemove,
}: {
  member: HouseholdMember;
  /**
   * An Auntie is signed in. `removeMember` and `setMemberPermissions` are the
   * owner's, so she gets no Remove and each permission reads On or Off
   * instead of carrying a switch.
   */
  readOnly: boolean;
  savingPerm: string | null;
  onToggle: (key: PermissionKey, next: boolean) => void;
  onRemove: () => void;
}) {
  const label = memberLabel(member);
  const byRole = permissionsFollowRole(member.role);
  return (
    <li className="hmembers__member" data-role={member.role.toLowerCase()}>
      <div className="hmembers__member-top">
        <Avatar
          label={label}
          initials={label.charAt(0)}
          gradientSeed={member.uid}
          size={58}
          className="hmembers__photo"
        />
        <div className="hmembers__member-who">
          <div className="hmembers__member-nameline">
            <span className="hmembers__member-name">{label}</span>
            <StatusPill
              label={roleWord(member.role)}
              tone={member.role === 'PRIMARY' ? 'purple' : 'teal'}
              size="compact"
            />
            <StatusPill
              label={statusWord(member.status)}
              tone={memberStatusTone(member.status)}
              size="compact"
            />
          </div>
          {member.invitedEmail !== null && member.invitedEmail !== label && (
            // The email is the heading when nothing names the person; do not print it twice.
            <span className="hmembers__member-contact">{member.invitedEmail}</span>
          )}
          {member.role === 'SECONDARY' && member.secondaryLabel !== null && (
            // Read-only. `updateMemberLabel` is PRIMARY-only on the server, so
            // the mock's input would be a control the admin cannot use.
            <span className="hmembers__labelwrap">
              <span className="hmembers__labeled">Label</span>
              <span className="hmembers__labelval">{member.secondaryLabel}</span>
            </span>
          )}
        </div>
        {!readOnly && (
          <div className="hmembers__member-actions">
            <GhostButton label="Remove" onClick={onRemove} className="hmembers__danger" />
          </div>
        )}
      </div>

      {byRole ? (
        <div className="hmembers__cbar">
          <StatusPill label="All permissions granted by role" tone="success" size="compact" />
        </div>
      ) : (
        <div className="hmembers__perms">
          <p className="hmembers__permhdr">permissions</p>
          <ul className="hmembers__permlist">
            {PERMISSION_META.map((perm) => {
              const busy = savingPerm === `${member.uid}:${perm.key}`;
              const locked = perm.serverLocked === true;
              return (
                <li key={perm.key} className="hmembers__perm">
                  <div className="hmembers__perm-text">
                    <span className="hmembers__perm-name">{perm.label}</span>
                    <span className="hmembers__perm-desc">{perm.description}</span>
                  </div>
                  {busy && (
                    <span role="status" className="hmembers__saving">
                      Saving…
                    </span>
                  )}
                  {locked && <StatusPill label="Locked on" tone="teal" size="compact" />}
                  {readOnly ? (
                    !locked && (
                      <StatusPill
                        label={member.permissions[perm.key] ? 'On' : 'Off'}
                        tone={member.permissions[perm.key] ? 'success' : 'neutral'}
                        size="compact"
                      />
                    )
                  ) : (
                    <Toggle
                      checked={member.permissions[perm.key]}
                      label={`${perm.label} for ${label}`}
                      disabled={locked || savingPerm !== null}
                      onChange={(next) => onToggle(perm.key, next)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}

/**
 * The invites mock's `.iv`, as the admin-wide Invites screen draws it: a 4px
 * stripe in the status tone, a 42px circle, the address, the provenance line,
 * then the pills. Revoke sits at the right, and only while the server says
 * the invite is still redeemable: a Revoke on a dead invite is a button that
 * fails when clicked.
 */
function InviteRow({
  invite,
  revoking,
  revokeBusy,
  onRevoke,
}: {
  invite: HouseholdInvite;
  revoking: boolean;
  revokeBusy: boolean;
  onRevoke: () => void;
}) {
  const tone = inviteStatusTone(invite.effectiveStatus);
  return (
    <li className="hmembers__invite">
      <span className="hmembers__invite-accent" data-tone={tone} aria-hidden="true" />
      <Avatar
        label={invite.invitedEmail}
        initials={invite.invitedEmail.charAt(0)}
        gradientSeed={invite.invitedEmail}
        size={42}
        className="hmembers__invite-pic"
      />
      <div className="hmembers__invite-main">
        <span className="hmembers__invite-email">{invite.invitedEmail}</span>
        <span className="hmembers__invite-meta">{inviteMetaLine(invite)}</span>
        <div className="hmembers__invite-pills">
          <StatusPill label={inviteStatusLabel(invite.effectiveStatus)} tone={tone} size="compact" />
          <StatusPill label={roleWord(invite.proposedRole)} tone="purple" size="compact" />
          {invite.secondaryLabel !== null && (
            <StatusPill label={invite.secondaryLabel} tone="neutral" size="compact" />
          )}
        </div>
      </div>
      {invite.redeemable && (
        <GhostButton
          label={revoking ? 'Revoking…' : 'Revoke'}
          onClick={onRevoke}
          disabled={revokeBusy}
          className="hmembers__danger"
        />
      )}
    </li>
  );
}

/**
 * The one-line invite provenance. Only dates the server actually returned are
 * shown; a missing timestamp is omitted rather than filled with today.
 */
export function inviteMetaLine(invite: HouseholdInvite): string {
  const parts: string[] = [];
  const sent = formatInviteDate(invite.sentToInviteeAt);
  const created = formatInviteDate(invite.createdAt);
  if (sent !== null) parts.push(`Sent ${sent}`);
  else if (created !== null) parts.push(`Created ${created}`);

  if (invite.effectiveStatus === 'REVOKED') {
    const revoked = formatInviteDate(invite.revokedAt);
    if (revoked !== null) parts.push(`revoked ${revoked}`);
  } else if (invite.effectiveStatus !== 'ACCEPTED') {
    // #1603: an accepted invite is spent, so its expiry date says nothing.
    const expires = formatInviteDate(invite.expiresAt);
    if (expires !== null) {
      parts.push(invite.effectiveStatus === 'EXPIRED' ? `expired ${expires}` : `expires ${expires}`);
    }
  }
  // #1592: no invite id on the row. It is a database id; the address names it.
  return parts.join(' · ');
}
