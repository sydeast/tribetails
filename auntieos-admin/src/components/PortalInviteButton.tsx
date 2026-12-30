import { useEffect, useState } from 'react';
import { ARCHIVED_ACTION_REASON } from '../api/directory';
import { listHouseholdMembers } from '../api/members';
import { describePortalInviteOutcome, inviteKinfolkToPortal, INVITE_TTL_DAYS } from '../api/membersWrite';
import { Dialog } from './Dialog';
import { GhostButton, PrimaryButton } from './Buttons';
import { useToast } from './Toast';
import './PortalInviteButton.css';

/**
 * "Invite to portal" on the household profile (#1603).
 *
 * Operator ruling, 2026-11-05 docket: "no button on the Invites screen. Invite
 * from the kinfolk profile." This is that invite: `inviteKinfolkToPortal`,
 * which mails the household's PRIMARY claim link to the email on file. It is
 * the admin's only invite (the primary invites any secondary from MyTribe).
 *
 * It never fires on one click. It asks first and names the address it will
 * mail, and it is off, with the reason beside it, when it cannot succeed: no
 * email on file, or a primary already on the portal. Whether a primary is on
 * the portal is read from `listMembers`; if that read fails the button stays
 * on, because the server still refuses to re-invite an active household and
 * says so (`already_active`), which the dialog shows.
 */
export interface PortalInviteButtonProps {
  kinfolkId: string;
  householdName: string;
  /** The household's email on file. Blank means nobody can be invited. */
  email: string;
  /**
   * #1602: whether a primary is already ACTIVE, when the caller already knows
   * (the Members screen has the roster). Left out, the button reads it from
   * `listMembers` itself.
   */
  hasActivePrimary?: boolean | null;
  /** #1602: drawn as the primary action, where a screen's hero puts it. */
  primary?: boolean;
  /** Called after an invite actually went out, so the caller can reload. */
  onSent?: () => void;
  /** #1957: the household is archived, so the button is off and says so. */
  archived?: boolean;
  /**
   * #2901: the screen has not read what it needs yet (the household's own
   * record, or its roster). The button holds its place, off, with the same
   * "Checking the portal…" note, instead of being absent and then arriving.
   */
  pending?: boolean;
}

/** Why the invite cannot be sent, or null when it can. Pure, so it is tested directly. */
export function portalInviteBlocker(
  email: string,
  hasActivePrimary: boolean | null,
  archived = false,
): string | null {
  if (archived) return ARCHIVED_ACTION_REASON;
  if (email.trim() === '') return 'No email on file, so there is nobody to invite.';
  if (hasActivePrimary === true) return 'Already on the portal.';
  return null;
}

function errText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message !== '' ? err.message : fallback;
}

export function PortalInviteButton({
  kinfolkId,
  householdName,
  email,
  hasActivePrimary: knownActivePrimary,
  primary = false,
  onSent,
  archived = false,
  pending = false,
}: PortalInviteButtonProps) {
  const { showToast } = useToast();
  const callerKnows = knownActivePrimary !== undefined;
  const [readActivePrimary, setHasActivePrimary] = useState<boolean | null>(null);
  // #1888: "still reading" is not "read failed". Only a failed read leaves the
  // button on; while the answer is out it is off, so it cannot look live and then grey.
  const [reading, setReading] = useState(!callerKnows);
  const hasActivePrimary = callerKnows ? knownActivePrimary : readActivePrimary;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (callerKnows) return undefined;
    let live = true;
    setReading(true);
    listHouseholdMembers(kinfolkId)
      .then((members) => {
        if (live) setHasActivePrimary(members.some((m) => m.role === 'PRIMARY' && m.status === 'ACTIVE'));
      })
      .catch(() => {
        // Unknown, not "no primary": the button stays on and the server decides.
        if (live) setHasActivePrimary(null);
      })
      .finally(() => {
        if (live) setReading(false);
      });
    return () => {
      live = false;
    };
  }, [kinfolkId, callerKnows]);

  // While the caller is still reading, the email and standing it passed are blanks, not answers.
  const blocker = pending ? null : portalInviteBlocker(email, hasActivePrimary, archived);
  const checking = (pending || (!callerKnows && reading)) && blocker === null;
  const open = () => {
    setError(null);
    setConfirming(true);
  };
  const address = email.trim();

  async function send() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await inviteKinfolkToPortal(kinfolkId);
      const outcome = describePortalInviteOutcome(result, householdName);
      if (outcome.sent) {
        showToast(outcome.message);
        setConfirming(false);
        onSent?.();
      } else {
        setError(outcome.message);
        if (result.status === 'already_active') setHasActivePrimary(true);
      }
    } catch (err: unknown) {
      setError(`The portal invite was not sent: ${errText(err, 'Try again in a moment.')}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {/* #1888: the note hangs under the button, out of the row's flow, so its
          arrival never moves the buttons beside this one. */}
      <span className="portal-invite">
        {primary ? (
          <PrimaryButton label="Invite to portal" onClick={open} disabled={blocker !== null || checking} />
        ) : (
          <GhostButton label="Invite to portal" onClick={open} disabled={blocker !== null || checking} />
        )}
        {blocker !== null && (
          <span className="kinfolk-profile__action-note portal-invite__note" data-testid="portal-invite-blocker">
            {blocker}
          </span>
        )}
        {checking && (
          <span className="kinfolk-profile__action-note portal-invite__note" role="status">
            Checking the portal…
          </span>
        )}
      </span>
      {confirming && (
        <Dialog
          title="Invite to portal"
          onClose={() => {
            if (!busy) setConfirming(false);
          }}
          footer={
            <>
              <GhostButton label="Cancel" onClick={() => setConfirming(false)} disabled={busy} />
              <PrimaryButton
                label={busy ? 'Sending…' : 'Send invite'}
                onClick={() => void send()}
                disabled={busy}
                busy={busy}
              />
            </>
          }
        >
          <p>
            Send {householdName}&rsquo;s portal claim link to <strong>{address}</strong>? The link expires in{' '}
            {INVITE_TTL_DAYS} days, and whoever opens it becomes the primary for this household.
          </p>
          {error !== null && (
            <p className="kinfolk-profile__invite-error" role="alert">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}
