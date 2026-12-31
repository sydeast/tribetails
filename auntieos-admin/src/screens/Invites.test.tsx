// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({ listAllInvites: vi.fn() }));

vi.mock('../api/members', async (orig) => ({
  ...(await orig<typeof import('../api/members')>()),
  listAllInvites: api.listAllInvites,
}));

// The card's household link is a real TanStack `Link`. Rendering the screen
// bare has no RouterProvider, so the Link is stubbed to the anchor it becomes,
// which is also what the href assertion below wants to read.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children: ReactNode;
  }) => {
    const href = Object.entries(params ?? {}).reduce(
      (acc, [k, v]) => acc.replace(`$${k}`, v),
      to,
    );
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

import {
  Invites,
  INVITE_FILTERS,
  filterInvites,
  groupInvitesByStatus,
  inviteDateParts,
  invitePillTone,
} from './Invites';
import { heldInviteRow, type AdminInvite } from '../api/members';

function invite(over: Partial<AdminInvite> = {}): AdminInvite {
  const status = over.effectiveStatus ?? over.status ?? 'PENDING';
  return {
    inviteId: 'rq_8fk29abc',
    tribeId: 'f1',
    householdName: 'the Demos',
    invitedEmail: 'jane@example.com',
    secondaryLabel: null,
    proposedRole: 'PRIMARY',
    proposedPermissions: {
      billing_full: true,
      messaging_direct: true,
      messaging_group: true,
      kin_edit: true,
      kintales_only: true,
      home_access: true,
    },
    status,
    effectiveStatus: status,
    redeemable: status === 'PENDING' || status === 'EMAIL_SENT',
    createdAt: '2026-08-01T12:00:00.000Z',
    sentToInviteeAt: '2026-08-01T12:00:00.000Z',
    expiresAt: '2026-08-15T12:00:00.000Z',
    revokedAt: null,
    acceptedUid: null,
    ...over,
  };
}

beforeEach(() => {
  api.listAllInvites.mockReset();
});

describe('Invites', () => {
  /**
   * #1603: the 2026-11-05 walk found Outstanding (3) holding nothing but
   * expired invites. Outstanding is the invites still waiting on somebody;
   * expired ones have their own filter.
   */
  it('#1603: defaults to the pending invites, and files expired ones under Expired', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'i1', tribeId: 'f1', householdName: 'the Demos', status: 'PENDING' }),
      invite({ inviteId: 'i4', tribeId: 'f4', householdName: 'the Rowans', status: 'EMAIL_SENT' }),
      invite({ inviteId: 'i2', tribeId: 'f2', householdName: 'the Marlowes', status: 'EXPIRED' }),
      invite({ inviteId: 'i3', tribeId: 'f3', householdName: 'the Sparrows', status: 'ACCEPTED' }),
    ]);

    render(<Invites />);

    expect(await screen.findByRole('button', { name: 'Outstanding 2' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('the Demos')).toBeInTheDocument();
    expect(screen.getByText('the Rowans')).toBeInTheDocument();
    expect(screen.queryByText('the Marlowes')).not.toBeInTheDocument();
    expect(screen.queryByText('the Sparrows')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pending' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Expired' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Expired 1' }));
    expect(screen.getByText('the Marlowes')).toBeInTheDocument();
    expect(screen.queryByText('the Demos')).not.toBeInTheDocument();
  });

  /** #1603: a row opens its invite: the address link is stretched over the whole card. */
  it('#1603: every row opens its own invite', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'inv-abc', householdName: 'the Demos', status: 'PENDING', invitedEmail: 'catch@hanasamku.com' }),
    ]);
    render(<Invites />);
    const link = await screen.findByRole('link', { name: 'catch@hanasamku.com' });
    expect(link).toHaveAttribute('href', expect.stringContaining('/invites/inv-abc'));
    expect(link).toHaveClass('invites__email-link');
    expect(link.closest('li')).toHaveClass('invites__card');
  });

  /** #1592: the invite id is a database id; the row names the invite by its address and household. */
  it('#1592: a row never shows the invite id', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'rq_8fk29abc', householdName: 'the Demos', status: 'PENDING' }),
    ]);
    render(<Invites />);
    const row = (await screen.findByText('the Demos')).closest('li')!;
    expect(row.textContent).not.toContain('inviteId');
    expect(row.textContent).not.toContain('rq_8fk29');
  });

  it('shows the accepted ones when that filter is chosen', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'i1', householdName: 'the Demos', status: 'PENDING' }),
      invite({ inviteId: 'i3', householdName: 'the Sparrows', status: 'ACCEPTED' }),
    ]);

    render(<Invites />);
    await userEvent.click(await screen.findByRole('button', { name: 'Accepted 1' }));

    expect(screen.getByText('the Sparrows')).toBeInTheDocument();
    expect(screen.queryByText('the Demos')).not.toBeInTheDocument();
  });

  it('links each card to that household’s members and invites screen', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'i1', tribeId: 'fam_77', householdName: 'the Demos' }),
    ]);

    render(<Invites />);

    expect(await screen.findByRole('link', { name: 'the Demos' })).toHaveAttribute(
      'href',
      '/household-members/fam_77',
    );
  });

  it('#1339: links each address to that invite’s own detail screen', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'rq_detail1', invitedEmail: 'jane@example.com' }),
    ]);

    render(<Invites />);

    expect(await screen.findByRole('link', { name: 'jane@example.com' })).toHaveAttribute(
      'href',
      '/invites/rq_detail1',
    );
  });

  it('#2678: opening an invite hands its row to the invite screen', async () => {
    const row = invite({ inviteId: 'rq_handoff1', invitedEmail: 'jane@example.com' });
    api.listAllInvites.mockResolvedValue([row]);
    render(<Invites />);
    const link = await screen.findByRole('link', { name: 'jane@example.com' });
    expect(heldInviteRow('rq_handoff1')).toBeNull();
    link.addEventListener('click', (e) => e.preventDefault());
    await userEvent.click(link);
    expect(heldInviteRow('rq_handoff1')).toEqual(row);
  });
  it('shows sent and expiry dates, and says so when the server had no date', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({
        inviteId: 'i1',
        householdName: 'the Demos',
        sentToInviteeAt: '2026-08-01T12:00:00.000Z',
        expiresAt: null,
      }),
    ]);

    render(<Invites />);
    const card = (await screen.findByRole('link', { name: 'the Demos' })).closest('li')!;

    expect(within(card).getByText(/Sent Aug 1, 2026/)).toBeInTheDocument();
    // Not a blank, and not today's date: a missing expiry reads as missing.
    expect(within(card).getByText(/expires unknown/)).toBeInTheDocument();
  });
  /**
   * The mock's shape (#755): no panel around the sections, a serif heading
   * with the mono status note beside it (never inside it, so the section's
   * accessible name stays the one word), and every invite one row with a tone
   * stripe, a framed circle, the address, the provenance line and the pills.
   */
  it('draws the mock: hero, bare sections with a status note, and one row per invite', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({
        inviteId: 'i1',
        householdName: 'the Demos',
        status: 'EMAIL_SENT',
        proposedRole: 'SECONDARY',
        secondaryLabel: 'Sister',
      }),
      invite({
        inviteId: 'i2',
        householdName: 'the Marlowes',
        invitedEmail: 'marcus@example.com',
        status: 'PENDING',
      }),
    ]);
    const { container } = render(<Invites />);
    await screen.findByText('the Demos');
    // The hero is the kit's, with the mock's kicker and plain title.
    expect(screen.getByRole('heading', { level: 1, name: 'Invites' })).toBeInTheDocument();
    expect(container.querySelector('.den-heading-kicker')).toHaveTextContent('The Den · Invites');
    // No wrapping panel: the sections sit on the ground, as the mock draws them.
    expect(container.querySelector('.den-panel')).toBeNull();
    const section = screen.getByRole('heading', { level: 2, name: 'Pending' }).closest('section')!;
    // #1853: the count alone beside the heading, never the stored status keys.
    expect(within(section).getByText('2')).toHaveClass('invites__section-note');
    expect(within(section).queryByText(/PENDING|EMAIL_SENT|status:/)).toBeNull();
    expect(within(section).getAllByRole('listitem')).toHaveLength(2);
    const row = within(section).getByText('jane@example.com').closest('li')!;
    expect(row).toHaveClass('invites__card');
    expect(row.querySelector('.invites__accent')).toHaveAttribute('data-tone', 'orange');
    expect(within(row).getByRole('img', { name: 'Invite for jane@example.com' })).toBeInTheDocument();
    // The kit's pill, in the mock's tint, then the role and the label pills.
    const pills = [...row.querySelectorAll('.den-statuspill')];
    expect(pills.map((p) => [p.textContent, p.getAttribute('data-tone')])).toEqual([
      ['Email sent', 'orange'],
      ['Secondary', 'purple'],
      ['Sister', 'neutral'],
    ]);
    // Nothing screen-local stands in for the kit pill any more.
    expect(container.querySelector('.invites__pill')).toBeNull();
  });
  it('tints each status the way the mock does', () => {
    expect(invitePillTone('PENDING')).toBe('orange');
    expect(invitePillTone('EMAIL_SENT')).toBe('orange');
    expect(invitePillTone('ACCEPTED')).toBe('teal');
    expect(invitePillTone('REVOKED')).toBe('error');
    expect(invitePillTone('EXPIRED')).toBe('muted');
  });
  it('shows no label pill when the invite carries no label', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'i1', householdName: 'the Demos', secondaryLabel: null }),
    ]);
    const { container } = render(<Invites />);
    await screen.findByText('the Demos');
    expect([...container.querySelectorAll('.den-statuspill')].map((p) => p.textContent)).toEqual([
      'Pending',
      'Primary',
    ]);
  });

  it('surfaces a failed read instead of an empty list', async () => {
    api.listAllInvites.mockRejectedValue(new Error('permission-denied'));

    render(<Invites />);

    expect(await screen.findByRole('alert')).toHaveTextContent('permission-denied');
    expect(screen.queryByText(/No invites/)).not.toBeInTheDocument();
  });

  it('says the shelf is empty only when the read really succeeded with nothing', async () => {
    api.listAllInvites.mockResolvedValue([]);

    render(<Invites />);

    expect(await screen.findByText(/No invites have been sent/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  /**
   * RULING: the admin never mints a SECONDARY invite, and a primary's
   * entitlements cannot be toggled by anybody. An admin-WIDE screen has no
   * household context to mint into either. This asserts the screen never grows
   * a control that pretends otherwise, however plausible a mock makes it look.
   */
  it('offers no invite-sending control and no permission switches', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'i1', householdName: 'the Demos', proposedRole: 'PRIMARY' }),
    ]);

    render(<Invites />);
    await screen.findByText('the Demos');

    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    // The ONLY things you can act on here are the four status filters. Naming
    // them exhaustively is the assertion: any control added later (Send,
    // Resend, Revoke, a permission toggle) fails here rather than shipping
    // quietly. The two info buttons are excluded by name rather than listed,
    // because they act on nothing: since #752 a heading or panel that carries
    // an explanation shows it in a tooltip instead of a line of copy, so every
    // explained section on every screen grows one and counting them here would
    // turn this guard into a tally of how many sentences the screen has.
    const actions = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-label') !== 'About this section');
    expect(actions.map((b) => b.textContent?.trim())).toEqual([
      'Outstanding 1',
      'Accepted 0',
      'Expired 0',
      'Revoked 0',
      'All 1',
    ]);
  });

  /** The invite id is the claim-link bearer token, and a database id (#1592). */
  it('shows no part of the invite id and never a claim URL', async () => {
    api.listAllInvites.mockResolvedValue([
      invite({ inviteId: 'rq_8fk29aLONGTAIL', householdName: 'the Demos' }),
    ]);

    render(<Invites />);
    await screen.findByText('the Demos');

    expect(document.body.textContent).not.toContain('rq_8fk29');
    expect(document.body.innerHTML).not.toContain('?invite=');
  });
});

describe('inviteDateParts', () => {
  /**
   * The mock's provenance line: sent (or created), then the one date that
   * matters for the row's state. Only dates the server returned; a missing one
   * reads "unknown", never today.
   */
  it('names the date that matters for the state, and no other', () => {
    const base = {
      sentToInviteeAt: '2026-05-26T12:00:00.000Z',
      expiresAt: '2026-06-09T12:00:00.000Z',
      revokedAt: '2026-05-19T12:00:00.000Z',
    };
    expect(inviteDateParts(invite({ ...base, status: 'EMAIL_SENT' }))).toEqual([
      'Sent May 26, 2026',
      'expires Jun 9, 2026',
    ]);
    expect(inviteDateParts(invite({ ...base, status: 'EXPIRED' }))).toEqual([
      'Sent May 26, 2026',
      'expired Jun 9, 2026',
    ]);
    expect(inviteDateParts(invite({ ...base, status: 'REVOKED' }))).toEqual([
      'Sent May 26, 2026',
      'revoked May 19, 2026',
    ]);
    // No acceptance timestamp comes back from the server, so nothing is shown
    // for one: an expiry on an accepted invite is a date nobody acts on.
    expect(inviteDateParts(invite({ ...base, status: 'ACCEPTED' }))).toEqual(['Sent May 26, 2026']);
  });
  it('falls back to the creation date when the mail never went, and says unknown when it has nothing', () => {
    expect(
      inviteDateParts(
        invite({ sentToInviteeAt: null, createdAt: '2026-05-27T12:00:00.000Z', expiresAt: null }),
      ),
    ).toEqual(['Created May 27, 2026', 'expires unknown']);
    expect(
      inviteDateParts(invite({ status: 'REVOKED', revokedAt: null })),
    ).toEqual(['Sent Aug 1, 2026', 'revoked unknown']);
  });
});
describe('filterInvites', () => {
  const rows = [
    invite({ inviteId: 'p', status: 'PENDING' }),
    invite({ inviteId: 's', status: 'EMAIL_SENT' }),
    invite({ inviteId: 'x', status: 'EXPIRED' }),
    invite({ inviteId: 'a', status: 'ACCEPTED' }),
    invite({ inviteId: 'r', status: 'REVOKED' }),
  ];

  /**
   * #1603: "Outstanding" is the invites still waiting on somebody. An EXPIRED
   * invite can no longer be accepted, so it is under Expired, not here.
   */
  it('#1603: counts pending and sent as outstanding, and not expired or revoked', () => {
    expect(filterInvites(rows, 'outstanding').map((r) => r.inviteId)).toEqual(['p', 's']);
    expect(filterInvites(rows, 'expired').map((r) => r.inviteId)).toEqual(['x']);
    expect(filterInvites(rows, 'accepted').map((r) => r.inviteId)).toEqual(['a']);
    expect(filterInvites(rows, 'revoked').map((r) => r.inviteId)).toEqual(['r']);
    expect(filterInvites(rows, 'all')).toHaveLength(5);
  });

  /**
   * `effectiveStatus`, not `status`. `expireStaleInvites` runs at 02:00, so a
   * lapsed invite still READS as EMAIL_SENT for up to a day; filtering on the
   * raw status would file it under Pending and invite a chase that is over.
   */
  it('files a lapsed invite by its effective status, not its stored one', () => {
    const lapsed = invite({ inviteId: 'l', status: 'EMAIL_SENT', effectiveStatus: 'EXPIRED' });
    expect(filterInvites([lapsed], 'outstanding')).toEqual([]);
    const [row] = filterInvites([lapsed], 'expired');
    expect(row?.inviteId).toBe('l');
    expect(groupInvitesByStatus([lapsed]).find((s) => s.rows.length > 0)?.heading).toBe('Expired');
  });

  /** The mock's order, which is also the order HouseholdMembers stacks them. */
  it('returns every section in the mock order, empty ones included', () => {
    expect(groupInvitesByStatus([]).map((s) => s.heading)).toEqual([
      'Pending',
      'Accepted',
      'Expired',
      'Revoked',
    ]);
  });

  it('offers exactly the five filters, outstanding first', () => {
    expect(INVITE_FILTERS.map((f) => f.key)).toEqual([
      'outstanding',
      'accepted',
      'expired',
      'revoked',
      'all',
    ]);
  });
});
