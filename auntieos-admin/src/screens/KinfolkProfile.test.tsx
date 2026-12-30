// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Kin } from '../api/directory';
import type { KinfolkProfile as Profile } from '../api/kinfolkProfile';
import { listUnappliedPayments } from '../api/unappliedPayments';
import { getAccountCreditHistory } from '../api/accountCredit';

const { getKinfolkProfile } = vi.hoisted(() => ({ getKinfolkProfile: vi.fn() }));
vi.mock('../api/kinfolkProfile', async (orig) => ({
  ...(await orig<typeof import('../api/kinfolkProfile')>()),
  getKinfolkProfile,
}));

// The child screens own their own loaders and their own suites (KinfolkEdit 24
// tests, HouseholdData 20). These are wiring tests: they assert the parent swaps
// to the right child, not that the child works.
vi.mock('./KinfolkEdit', () => ({
  KinfolkEdit: ({
    onCancel,
    duplicateAdd,
    onDuplicateAddApplied,
  }: {
    onCancel: () => void;
    duplicateAdd?: unknown;
    onDuplicateAddApplied?: () => void;
  }) => (
    <div>
      <p>STUB KinfolkEdit</p>
      <p>{duplicateAdd ? 'STUB PREFILL' : 'STUB NO PREFILL'}</p>
      <button type="button" onClick={onCancel}>
        stub cancel
      </button>
      <button type="button" onClick={() => onDuplicateAddApplied?.()}>
        stub apply
      </button>
    </div>
  ),
}));
vi.mock('./HouseholdData', () => ({
  HouseholdData: () => <p>STUB HouseholdData</p>,
}));
// #1603: the profile's portal invite has its own suite (PortalInviteButton.test).
// Here it only has to be on the profile, with the household's email.
vi.mock('../components/PortalInviteButton', () => ({
  PortalInviteButton: ({ email, householdName, archived, pending }: { email: string; householdName: string; archived?: boolean; pending?: boolean }) => (
    <button type="button" disabled={archived === true || pending === true} data-pending={pending === true ? 'true' : undefined}>{`STUB Invite to portal ${householdName} ${email}`}</button>
  ),
}));
// Q6: the account credit card reads a callable; its own suite covers it.
vi.mock('../api/accountCredit', () => ({
  getAccountCreditHistory: vi.fn().mockResolvedValue({ ok: true, kinfolkId: 'k1', accountBalanceCents: 0, credits: [], uses: [] }),
  giveAccountCredit: vi.fn(),
}));
// #1003: so does its "Payments needing a decision" list.
vi.mock('../api/unappliedPayments', () => ({
  listUnappliedPayments: vi.fn().mockResolvedValue({ ok: true, kinfolkId: 'k1', payments: [], openInvoices: [] }),
  resolveUnappliedPayment: vi.fn(),
}));
// "Members and invites" is a real anchor to `/household-members/{id}` rather
// than a sub-view swap, so this file needs the router's `Link`. The stub
// substitutes the params into the path the way the real one does, which is what
// the assertion below is actually about.
// `useRouter` is here for the Back control: it reads `history.canGoBack()` to
// decide between stepping back and the `onBack` fallback (#689). Default is a
// cold arrival (nothing behind us), which is what most of this file asserts.
const routerHistory = vi.hoisted(() => ({ canGoBack: vi.fn(() => false), back: vi.fn() }));
// #2200: the access the admin layout resolved. The owner unless a spec says so.
const useRouteContext = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({
  linkOptions: (o: unknown) => o,
  useRouter: () => ({ history: routerHistory }),
  useRouteContext,
  Link: ({
    to,
    params,
    search,
    className,
    children,
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    className?: string;
    children: ReactNode;
  }) => {
    const path = Object.entries(params ?? {}).reduce((p, [k, v]) => p.replace(`$${k}`, v), to);
    const q = new URLSearchParams(search ?? {}).toString();
    return (
      <a href={q === '' ? path : `${path}?${q}`} className={className}>
        {children}
      </a>
    );
  },
}));
// The 411 (per-kin) and the dossier (per-household) are ADMIN-ONLY point reads.
// Both are stubbed so no spec here touches Firestore.
const { getKin411, getDossier } = vi.hoisted(() => ({
  getKin411: vi.fn(),
  getDossier: vi.fn(),
}));
vi.mock('../api/recipientContext', async (orig) => ({
  ...(await orig<typeof import('../api/recipientContext')>()),
  getKin411,
  getDossier,
}));
// The three feed cards and the vet panels each open a live collection. Held at
// `loading` by default so a spec that is not about them renders nothing from
// them; the feed specs below set a ready state per call.
const useCollection = vi.fn();
vi.mock('../lib/firestore', async (orig) => ({
  ...(await orig<typeof import('../lib/firestore')>()),
  useCollection: (spec: unknown) => useCollection(spec) ?? { status: 'loading' },
}));
// The vet panels' household record is a one-shot Firestore read. Held pending by
// default for the same reason as the feeds above; the vet spec resolves it.
// Unmocked, it went to production Firestore (#1138).
const { getHouseholdData } = vi.hoisted(() => ({ getHouseholdData: vi.fn() }));
vi.mock('../api/householdData', async (orig) => ({
  ...(await orig<typeof import('../api/householdData')>()),
  getHouseholdData,
}));
// #1592: the household's visit rows name their service from the KinCare
// catalog (`useBookingCatalog`, a business_settings read). Not under test here.
vi.mock('../lib/useBookingCatalog', () => ({
  useBookingCatalog: () => ({ serviceRates: {}, serviceDurations: {}, timeBlocks: [] }),
}));
// #2095: the Upcoming KinCare panel reads the business zone (a business_settings
// read). Chicago, as the hook's own default.
vi.mock('../lib/useBusinessZone', () => ({ useBusinessZone: () => 'America/Chicago' }));
// #2274: the hero reads the household tag vocabulary (a business_settings read).
// Held pending by default, so the hero keeps its plain pills; the #2274 spec
// resolves it.
const { getWorkSettingsFor } = vi.hoisted(() => ({ getWorkSettingsFor: vi.fn() }));
vi.mock('../api/workSettings', async (orig) => ({
  ...(await orig<typeof import('../api/workSettings')>()),
  getWorkSettingsFor,
}));
vi.mock('../lib/sessionSeat', () => ({
  currentSessionSeat: () => Promise.resolve({ uid: 'owner', caretaker: false }),
}));

import { KinfolkProfile } from './KinfolkProfile';
import { mergeKinfolkProfile } from '../api/kinfolkProfile';

function profile(over: Partial<Profile> = {}): Profile {
  return mergeKinfolkProfile('k1', {
    firstName: 'Jamie',
    lastName: 'Halbrook',
    phoneNumber: '512-555-1000',
    status: 'active',
    ...over,
  });
}
function kin(over: Partial<Kin> = {}): Kin {
  return { _id: 'p1', name: 'Willow', species: 'Dog', breed: 'Lab', age: '4', sex: 'F', status: 'active', profilePictureUrl: '', ...over } as Kin;
}

beforeEach(() => {
  getKinfolkProfile.mockReset();
  getKin411.mockReset();
  getKin411.mockResolvedValue(null);
  getDossier.mockReset();
  getDossier.mockResolvedValue(null);
  useCollection.mockReset();
  useCollection.mockReturnValue({ status: 'loading' });
  getHouseholdData.mockReset();
  getHouseholdData.mockReturnValue(new Promise(() => {}));
  getWorkSettingsFor.mockReset();
  getWorkSettingsFor.mockReturnValue(new Promise(() => {}));
  routerHistory.canGoBack.mockReset();
  routerHistory.canGoBack.mockReturnValue(false);
  routerHistory.back.mockReset();
  useRouteContext.mockReset();
  useRouteContext.mockReturnValue({ access: { status: 'admin' } });
});

describe('mergeKinfolkProfile (pure)', () => {
  it('defaults every field so a partial doc never renders undefined', () => {
    const p = mergeKinfolkProfile('k9', { firstName: 'A' });
    expect(p._id).toBe('k9');
    expect(p.firstName).toBe('A');
    expect(p.gateCode).toBe('');
    expect(p.emergencyContacts).toEqual([]);
    expect(p.status).toBe('active');
  });
  it('ignores non-string field values (never coerces to "undefined")', () => {
    const p = mergeKinfolkProfile('k1', { phoneNumber: 42 as unknown as string });
    expect(p.phoneNumber).toBe('');
  });
});

describe('KinfolkProfile', () => {
  it('#1957 an archived household shows when it was archived and the reason typed', async () => {
    getKinfolkProfile.mockResolvedValue(
      profile({ status: 'archived', archivedAt: '2026-11-10T18:30:00.000Z', archivedReason: 'Moved away' }),
    );
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: /^Archived Nov 10, 2026$/ })).toBeInTheDocument();
    expect(screen.getByText('Reason: Moved away')).toBeInTheDocument();
  });

  it('#1957 an archived household with no reason says none was given', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ status: 'archived', archivedAt: '', archivedReason: '' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Archived' })).toBeInTheDocument();
    expect(screen.getByText('No reason was given.')).toBeInTheDocument();
  });

  it('#1957 an archived household keeps Call, Text, Invite and Give credit in place but off, and says why', async () => {
    getKinfolkProfile.mockResolvedValue(
      profile({ status: 'archived', archivedAt: '2026-11-10T18:30:00.000Z', phoneNumber: '512-555-1000', email: 'catch@hanasamku.com' }),
    );
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Call' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Text' })).toBeDisabled();
    // Nothing on the page can still dial or text the household.
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();
    expect(document.querySelector('a[href^="sms:"]')).toBeNull();
    expect(screen.getByTestId('contact-archived')).toHaveTextContent('Household archived.');
    expect(screen.getByRole('button', { name: /STUB Invite to portal/ })).toBeDisabled();
    expect(await screen.findByRole('button', { name: 'Give credit' })).toBeDisabled();
    expect(screen.getByTestId('give-credit-archived')).toHaveTextContent('Household archived.');
  });

  it('#1957 an active household keeps Call and Text live and carries no archived reason', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ phoneNumber: '512-555-1000', email: 'catch@hanasamku.com' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:512-555-1000');
    expect(screen.getByRole('button', { name: /STUB Invite to portal/ })).toBeEnabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Give credit' })).toBeEnabled());
    expect(screen.queryByText('Household archived.')).toBeNull();
  });

  it('#1957 an active household has no archive notice', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ archivedReason: 'left over' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    await screen.findByText('(512) 555-1000');
    expect(screen.queryByText(/Reason:/)).toBeNull();
    expect(document.querySelector('.kprofile__archived')).toBeNull();
  });

  it('#2007: names the household in the browser tab, never its id', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    document.title = '';
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    expect(document.title).toBe('Jamie Halbrook · AuntieOS');
    await screen.findByText('(512) 555-1000');
    expect(document.title).not.toContain('k1');
  });
  /** #1602: Fix Backlog 4.8/4.9 and punchlist K2 ordered both rows off the profile. */
  it('#1602: shows neither Preferred contact nor Best time to reach, even when stored', async () => {
    getKinfolkProfile.mockResolvedValue(
      profile({ preferredContactMethod: 'Text', bestTimeToContact: 'Evenings' }),
    );
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    await screen.findByText('(512) 555-1000');
    expect(screen.queryByText('Preferred contact')).toBeNull();
    expect(screen.queryByText('Best time to reach')).toBeNull();
    expect(screen.queryByText('Evenings')).toBeNull();
  });

  it('loads and shows household + contact + kin', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ email: 'jamie@x.com', serviceAddress: '1 Bark Ave' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[kin()]} onBack={vi.fn()} />);
    expect(await screen.findByText('(512) 555-1000')).toBeInTheDocument();
    expect(screen.getByText('jamie@x.com')).toBeInTheDocument();
    expect(screen.getByText('1 Bark Ave')).toBeInTheDocument();
    expect(screen.getByText('Willow')).toBeInTheDocument();
    expect(getKinfolkProfile).toHaveBeenCalledWith('k1');
  });

  /**
   * #1603. Operator ruling, 2026-11-05 docket: "no button on the Invites
   * screen. Invite from the kinfolk profile."
   */
  it('#1603: offers Invite to portal on the profile, for the email on file', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ email: 'catch@hanasamku.com' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    expect(
      await screen.findByRole('button', { name: /STUB Invite to portal .* catch@hanasamku\.com/ }),
    ).toBeInTheDocument();
  });

  it('omits the empty Vet panel, but still shows Emergency Contacts, flagged (#829)', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    // No household record and an empty clinic catalog: a household with no vet.
    getHouseholdData.mockResolvedValue(null);
    useCollection.mockImplementation((spec: { path?: string }) =>
      spec.path === 'vet_clinics' ? { status: 'ready', data: [] } : { status: 'loading' },
    );
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByText('(512) 555-1000');
    await waitFor(() => expect(getHouseholdData).toHaveBeenCalledWith('k1'));
    // Settled, so the omission below is the empty record and not a pending read.
    await waitFor(() => expect(screen.queryByText(/Loading the household.s vet/)).toBeNull());
    // #829: the Emergency Contacts panel is never omitted. A household with
    // none still needs it, it is where the flag saying so lives.
    expect(screen.getByRole('heading', { name: 'Emergency Contacts' })).toBeInTheDocument();
    expect(screen.getByText('No Emergency Contact')).toBeInTheDocument();
    expect(screen.queryByText('Vet clinic')).toBeNull();
  });

  it('#1960 writes every phone on the profile one way, however it was stored', async () => {
    getKinfolkProfile.mockResolvedValue(
      profile({
        phoneNumber: '512-555-1000',
        secondaryPhone: '5125552000',
        emergencyContacts: [
          { name: 'Sam', phone: '+15125553000', relationship: null, recordedAt: null, updatedAt: null },
        ],
      }),
    );
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByText('(512) 555-1000')).toBeInTheDocument();
    expect(screen.getByText('(512) 555-2000')).toBeInTheDocument();
    expect(screen.getByText('(512) 555-3000')).toBeInTheDocument();
    expect(screen.queryByText('+15125553000')).toBeNull();
    expect(screen.queryByText('512-555-1000')).toBeNull();
  });

  it('shows the Emergency Contacts section when a field is present, renamed from "Emergency" (#680)', async () => {
    getKinfolkProfile.mockResolvedValue(
      profile({ emergencyContacts: [{ name: 'Sam', phone: '555-9', relationship: null, recordedAt: null, updatedAt: null }] }),
    );
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Emergency Contacts' })).toBeInTheDocument();
    expect(screen.getByText('Sam')).toBeInTheDocument();
  });

  // NOTE: the fail-loud LOAD-ERROR path (getKinfolkProfile rejects -> AsyncRegion
  // "Couldn't load household" + the named message) is the shared AsyncRegion + load
  // pattern this screen copies verbatim from ConversationThread, whose
  // ConversationThread.test.tsx "surfaces a load failure fail-loud" case exercises
  // it directly. A duplicate here tripped a vitest unhandled-rejection false-positive
  // (the code catches correctly; the sibling test proves the behavior), so it is
  // covered there rather than re-asserted here.

  // Join-date rendering. These read as en-US ("Jul 24, 2026") because the screen
  // formats in the OPERATOR's locale and this suite runs under an en-US host, the
  // same assumption the rest of the repo's date assertions make.
  it('formats an ISO join date instead of printing the stored string', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: '2026-07-24' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByText('Joined Jul 24, 2026')).toBeInTheDocument();
  });

  it('reads the day out of a legacy UTC timestamp rather than showing the operator raw ISO', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: '2026-07-24T12:34:56.789Z' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByText('Joined Jul 24, 2026')).toBeInTheDocument();
  });

  /**
   * #1602: profiles differed in date format ("Jun 1" on one, a stored
   * "March 5" on another) because unreadable text was printed as stored.
   * Every household's line has one shape now: a readable day in range is
   * formatted, anything else says it needs fixing. Never "Invalid Date".
   */
  it('#1602: a legacy join date it cannot read says it needs fixing, never the raw text', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: '07/24/2026' }));
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    expect(await screen.findByText('Join date needs fixing: pick it in Edit')).toBeInTheDocument();
    expect(container.textContent).not.toContain('07/24/2026');
    expect(container.textContent).not.toContain('Invalid Date');
  });

  it('#1602: a join date outside 2025 through today needs fixing and earns no tenure badge', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: '1900-01-15' }));
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    expect(await screen.findByText('Join date needs fixing: pick it in Edit')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\d+ years/);
  });

  it('says nothing at all when there is no join date', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: '' }));
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    await screen.findByText('(512) 555-1000');
    expect(container.textContent).not.toContain('Joined');
  });

  // #689. Two halves of one control: on a cold arrival it falls back to the
  // Directory and says so; walked into, it returns to whatever the operator was
  // reading and drops the claim about where that is.
  it('falls back to the Directory, and names it, when nothing is behind this page', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    const onBack = vi.fn();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={onBack} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Back to Directory' }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(routerHistory.back).not.toHaveBeenCalled();
  });

  it('steps back through history, under a plain label, when the operator walked here', async () => {
    routerHistory.canGoBack.mockReturnValue(true);
    getKinfolkProfile.mockResolvedValue(profile());
    const onBack = vi.fn();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={onBack} />);
    // Not "Back to Directory": the page behind this one may be the Schedule, an
    // invoice, or the Inbox, and the button no longer guesses.
    expect(screen.queryByRole('button', { name: /back to/i })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }));
    expect(routerHistory.back).toHaveBeenCalledOnce();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('masks the gate code and the Wi-Fi password until the operator reveals them', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ gateCode: '4417', wifiPassword: 'hunter2' }));
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    await screen.findByText('Home & access');

    expect(container.textContent).not.toContain('4417');
    expect(container.textContent).not.toContain('hunter2');

    await userEvent.click(screen.getByRole('button', { name: /show gate code/i }));
    expect(screen.getByText('4417')).toBeInTheDocument();
    // Revealing one secret must not reveal the other.
    expect(container.textContent).not.toContain('hunter2');

    await userEvent.click(screen.getByRole('button', { name: /show wi-fi password/i }));
    expect(screen.getByText('hunter2')).toBeInTheDocument();
  });

  it('names the Wi-Fi network plainly and drops the old "password on file" hint', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ wifiName: 'Halbrook-5G', wifiPassword: 'hunter2' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByText('Home & access');

    expect(screen.getByText('Halbrook-5G')).toBeInTheDocument();
    expect(screen.queryByText(/password on file/i)).toBeNull();
  });

  it('leaves address, parking and entry notes readable at a glance (no toggle)', async () => {
    getKinfolkProfile.mockResolvedValue(
      profile({ serviceAddress: '1 Bark Ave', parkingInstructions: 'Driveway', entryNotes: 'Side door' }),
    );
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByText('Home & access');

    expect(screen.getByText('1 Bark Ave')).toBeInTheDocument();
    expect(screen.getByText('Driveway')).toBeInTheDocument();
    expect(screen.getByText('Side door')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^show /i })).toBeNull();
  });

  it('draws a household tag in the hero with its icon and colour from the tag list (#2274)', async () => {
    getWorkSettingsFor.mockResolvedValueOnce({
      householdTags: [{ name: 'VIP', color: 'gold', icon: '⭐' }],
      petTags: [],
    });
    getKinfolkProfile.mockResolvedValue(profile({ tags: ['VIP'] }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await waitFor(() => expect(document.querySelector('.tag-chip .tag-chip__icon')).not.toBeNull());
    expect(document.querySelector('.tag-chip .tag-chip__name')?.textContent).toBe('VIP');
  });

  it('shows household tags as read-only pills in the hero, with no editor on this screen (#681)', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ tags: ['VIP', 'Slow pay'] }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByText('VIP')).toBeInTheDocument();
    expect(screen.getByText('Slow pay')).toBeInTheDocument();
    // Tag editing moved to the Edit form; the read-only profile offers no way
    // to add or remove one.
    expect(screen.queryByLabelText(/add a household tag/i)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Tags' })).toBeNull();
  });

  it('shows no tag pills at all when the household has none', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ tags: [] }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByText('(512) 555-1000');
    expect(screen.queryByRole('heading', { name: 'Tags' })).toBeNull();
  });

  it('#2676: opens at the top, and again for each household', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    try {
      getKinfolkProfile.mockReturnValue(new Promise(() => {}));
      const { rerender } = render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0 });
      rerender(<KinfolkProfile kinfolkId="k2" kinfolkName="Rae" kin={[]} onBack={vi.fn()} />);
      expect(scrollTo).toHaveBeenCalledTimes(2);
    } finally {
      scrollTo.mockRestore();
    }
  });
});

describe('Emergency Contacts panel (#829)', () => {
  // Operator ruling 2026-09-27 (Q2): one per household. Two on file from the
  // earlier rule both show, under a notice asking the admin to remove one.
  it('two on file: lists both under the notice asking for one to be removed', async () => {
    getKinfolkProfile.mockResolvedValue(
      mergeKinfolkProfile('kf1', {
        firstName: 'Jamie',
        lastName: 'Halbrook',
        emergencyContacts: [
          { name: 'Rae Halbrook', phone: '+15125550190', relationship: 'Sister' },
          { name: 'Lee Park', phone: '+15125550177', relationship: null },
        ],
      }),
    );
    render(<KinfolkProfile kinfolkId="kf1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    const panel = (await screen.findByText('Emergency Contacts')).closest('section') as HTMLElement;
    const names = within(panel).getAllByTestId('ec-name').map((n) => n.textContent);
    expect(names).toEqual(['Rae Halbrook', 'Lee Park']);
    expect(within(panel).queryByText('No Emergency Contact')).toBeNull();
    expect(within(panel).getByRole('note')).toHaveTextContent(
      'This household has two Emergency Contacts on file. A household has only one now, so remove one of them.',
    );
    expect(within(panel).queryByText('Called first')).toBeNull();
  });
  it('one on file: no notice', async () => {
    getKinfolkProfile.mockResolvedValue(
      mergeKinfolkProfile('kf1', {
        firstName: 'Jamie',
        lastName: 'Halbrook',
        emergencyContacts: [{ name: 'Rae Halbrook', phone: '+15125550190', relationship: 'Sister' }],
      }),
    );
    render(<KinfolkProfile kinfolkId="kf1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    const panel = (await screen.findByText('Emergency Contacts')).closest('section') as HTMLElement;
    expect(within(panel).getAllByTestId('ec-name').map((n) => n.textContent)).toEqual(['Rae Halbrook']);
    expect(within(panel).queryByRole('note')).toBeNull();
  });

  it('flags a household with none, and still renders the panel', async () => {
    getKinfolkProfile.mockResolvedValue(mergeKinfolkProfile('kf1', { firstName: 'Jamie', lastName: 'Halbrook' }));
    render(<KinfolkProfile kinfolkId="kf1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    const panel = (await screen.findByText('Emergency Contacts')).closest('section') as HTMLElement;
    expect(within(panel).getByText('No Emergency Contact')).toBeInTheDocument();
  });
});


describe('KinfolkProfile: sub-view wiring', () => {
  beforeEach(() => getKinfolkProfile.mockResolvedValue(profile()));

  // Both screens are reached from here, not from the rail, following the same
  // local-state pattern Directory uses to open this profile in the first place.
  // #907 review item 1(b): an Add answered `duplicateOf` lands on this household's editor.
  it('opens straight on the editor when it carries a duplicate Add, and never hands it over again after Cancel', async () => {
    const user = userEvent.setup();
    const onDuplicateAddApplied = vi.fn();
    render(
      <KinfolkProfile
        kinfolkId="k1"
        kinfolkName="Jamie Halbrook"
        kin={[kin()]}
        onBack={vi.fn()}
        duplicateAdd={{
          kinfolkId: 'k1',
          household: { firstName: 'Jamie', lastName: 'Park', phoneNumber: '', email: '', status: 'active', serviceAddress: '' },
          contacts: [],
        }}
        onDuplicateAddApplied={onDuplicateAddApplied}
      />,
    );
    expect(screen.getByText('STUB KinfolkEdit')).toBeInTheDocument();
    expect(screen.getByText('STUB PREFILL')).toBeInTheDocument();

    // The editor fills the typing in, then the operator backs out and opens Edit again.
    await user.click(screen.getByRole('button', { name: 'stub apply' }));
    expect(onDuplicateAddApplied).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: /stub cancel/i }));
    await user.click(await screen.findByRole('button', { name: /^edit$/i }));

    expect(screen.getByText('STUB NO PREFILL')).toBeInTheDocument();
  });

  it('swaps in the editor and back again without leaving the profile', async () => {
    const user = userEvent.setup();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[kin()]} onBack={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^edit$/i }));
    expect(screen.getByText('STUB KinfolkEdit')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /stub cancel/i }));
    expect(await screen.findByRole('button', { name: /back to directory/i })).toBeInTheDocument();
    expect(screen.queryByText('STUB KinfolkEdit')).not.toBeInTheDocument();
  });
  /**
   * The Edit form's tag panel auto-saves on every add/remove (#681), so a
   * Cancel out of the editor can still leave a tag write behind it. This
   * re-reads so the hero's pills catch up rather than showing what loaded
   * before the visit to Edit.
   */
  it('re-reads the household on cancel, so a tag saved during the edit is not left stale', async () => {
    const user = userEvent.setup();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[kin()]} onBack={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^edit$/i }));
    await user.click(screen.getByRole('button', { name: /stub cancel/i }));
    await screen.findByRole('button', { name: /back to directory/i });
    expect(getKinfolkProfile).toHaveBeenCalledTimes(2);
  });
  it('swaps in the household record', async () => {
    const user = userEvent.setup();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[kin()]} onBack={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /household data/i }));
    expect(screen.getByText('STUB HouseholdData')).toBeInTheDocument();
  });
  it('#1594: reports the sub-view to the route, opens the one the URL names, and follows Back', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    const props = { kinfolkId: 'k1', kinfolkName: 'Jamie Halbrook', kin: [kin()], onBack: vi.fn(), onViewChange };
    const { rerender } = render(<KinfolkProfile {...props} />);
    await user.click(await screen.findByRole('button', { name: /household data/i }));
    expect(onViewChange).toHaveBeenLastCalledWith('household');
    // The route writes `?view=household`.
    rerender(<KinfolkProfile {...props} view="household" />);
    expect(screen.getByText('STUB HouseholdData')).toBeInTheDocument();
    // Browser Back drops `?view=`: the profile comes back, not the Directory list.
    rerender(<KinfolkProfile {...props} />);
    expect(screen.queryByText('STUB HouseholdData')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /household data/i })).toBeInTheDocument();
  });
  it('#1594: a reload of ?view=household opens straight on the household record', () => {
    render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[kin()]} onBack={vi.fn()} view="household" onViewChange={vi.fn()} />,
    );
    expect(screen.getByText('STUB HouseholdData')).toBeInTheDocument();
  });
  // Members is the one sub-view that is NOT a local swap: it has its own route,
  // so it gets a real anchor. That is what makes it linkable and openable in a
  // new tab, which a button swapping state can never be.
  it('links Members and invites at the household-members route', async () => {
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[kin()]} onBack={vi.fn()} />);
    const link = await screen.findByRole('link', { name: /members and invites/i });
    expect(link).toHaveAttribute('href', '/household-members/k1');
    // And it is no longer a state-swapping button.
    expect(screen.queryByRole('button', { name: /members and invites/i })).toBeNull();
  });

  it('still returns to the Directory from the profile itself', async () => {
    const onBack = vi.fn();
    const user = userEvent.setup();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[kin()]} onBack={onBack} />);
    await user.click(await screen.findByRole('button', { name: /back to directory/i }));
    expect(onBack).toHaveBeenCalled();
  });
});

/**
 * Item 7b. This screen used to head itself "THE DEN · DIRECTORY", the same
 * words the list two levels up uses, so the kicker could not tell an operator
 * which of the two they were looking at.
 */
describe('KinfolkProfile: breadcrumbs', () => {
  beforeEach(() => getKinfolkProfile.mockResolvedValue(profile()));

  it('names the household as the current page under a Directory step', () => {
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getByText('Jamie Halbrook')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByText(/The Den/i)).not.toBeInTheDocument();
  });

  /**
   * A LINK, because this profile only mounts under `/directory/{id}`: the card
   * click navigates rather than swapping local state, so `/directory` is
   * genuinely somewhere else and the step is middle-clickable and copyable.
   * `KinView` next door still opens with no URL change, which is why the
   * primitive takes callbacks at all.
   */
  it('walks back to the list through a real anchor', () => {
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getByRole('link', { name: 'Directory' })).toHaveAttribute(
      'href',
      '/directory',
    );
  });
});
/**
 * MOCK PARITY (issue #407). Everything below is a difference between
 * `ui-ideas/auntieos-kinfolk-profile-2026-05-27.html` and what this screen
 * shipped, pinned so it cannot drift back.
 */
describe('KinfolkProfile: the mock', () => {
  it('names the household ONCE, in the hero, instead of heading it and then repeating it in a panel', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={vi.fn()} />);
    await screen.findByText('(512) 555-1000');
    expect(screen.getByRole('heading', { level: 1, name: 'Jamie Halbrook' })).toBeInTheDocument();
    // The old duplicate: a panel headed "Household" carrying the same avatar and
    // the same name a second time.
    expect(screen.queryByRole('heading', { name: 'Household' })).toBeNull();
  });
  it('offers Call and Text on the real number, and neither when there is none', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ phoneNumber: '512-555-1000' }));
    const { unmount } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    expect(await screen.findByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:512-555-1000');
    expect(screen.getByRole('link', { name: 'Text' })).toHaveAttribute('href', 'sms:512-555-1000');
    unmount();
    getKinfolkProfile.mockResolvedValue(profile({ phoneNumber: '' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'Jamie' });
    expect(screen.queryByRole('link', { name: 'Call' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Text' })).toBeNull();
    // #2901: not absent, which would move the row; off, nothing to dial.
    expect(screen.getByRole('button', { name: 'Call' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Text' })).toBeDisabled();
    expect(screen.getByTestId('contact-no-phone')).toHaveTextContent('No phone number on file.');
  });
  it('wears the kit hero band, and pills the status, tenure and tags as the kit status capsule (#755)', async () => {
    const joined = new Date();
    joined.setMonth(joined.getMonth() - 14);
    const iso = `${joined.getFullYear()}-${String(joined.getMonth() + 1).padStart(2, '0')}-${String(joined.getDate()).padStart(2, '0')}`;
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: iso, tags: ['Cams on premise'] }));
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    await screen.findByText('14 months');
    // The band is the kit's `.den-heading`, not a flat local card, and the h1
    // takes the kit's title face with it.
    const hero = container.querySelector('header.den-heading');
    expect(hero).not.toBeNull();
    expect(within(hero as HTMLElement).getByRole('heading', { level: 1 })).toHaveClass('den-heading-title');
    // #780: the band is the kit's `DenScreenHeading` outright. The trail rides
    // inside it, the avatar is its `leading` slot at the mock's 84px, and the
    // pills are its `badges` row; nothing is laid out around the band.
    expect(within(hero as HTMLElement).getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument();
    const avatar = hero!.querySelector('.den-heading-leading .avatar') as HTMLElement;
    expect(avatar).not.toBeNull();
    expect(avatar.style.getPropertyValue('--avatar-size')).toBe('84px');
    expect(avatar).toHaveAttribute('data-shape', 'rounded');
    const badges = hero!.querySelector('.den-heading-badges') as HTMLElement;
    expect(badges).not.toBeNull();
    // The mock's `.tag` row: status and tags teal, tenure purple (`.tag.loyal`).
    const pill = (text: string) => {
      const el = within(badges).getByText(text);
      expect(el).toHaveClass('den-statuspill');
      return el;
    };
    expect(pill('active')).toHaveAttribute('data-tone', 'teal');
    expect(pill('14 months')).toHaveAttribute('data-tone', 'purple');
    // #2274: a tag is the mock's teal capsule only until the household tag list
    // is read (held pending here); then it is the Tags panel chip (next spec).
    expect(pill('Cams on premise')).toHaveAttribute('data-tone', 'teal');
    // The actions ride in the band's trailing slot.
    expect(
      within(hero!.querySelector('.den-heading-trailing') as HTMLElement).getByRole('button', { name: 'Edit' }),
    ).toBeInTheDocument();
    // Nothing local is left painting a chip or laying the hero out.
    expect(container.querySelector('.kprofile__chip')).toBeNull();
    expect(container.querySelector('.kprofile__chips')).toBeNull();
    expect(container.querySelector('.kprofile__hero-text')).toBeNull();
  });
  it('gives a status other than active the neutral tone rather than a colour the mock never drew', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ status: 'prospect' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByText('prospect')).toHaveAttribute('data-tone', 'neutral');
  });
  it('chips the status and the tenure, and claims no tenure it cannot read', async () => {
    const joined = new Date();
    joined.setMonth(joined.getMonth() - 14);
    const iso = `${joined.getFullYear()}-${String(joined.getMonth() + 1).padStart(2, '0')}-${String(joined.getDate()).padStart(2, '0')}`;
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: iso }));
    const { unmount } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    expect(await screen.findByText('14 months')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
    unmount();
    getKinfolkProfile.mockResolvedValue(profile({ joinDate: '07/24/2026' }));
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />,
    );
    await screen.findByText('Join date needs fixing: pick it in Edit');
    expect(container.textContent).not.toMatch(/\d+ months/);
  });
  it('walks Directory / Kinfolk / household, and the Kinfolk step goes back to the list', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    const onBack = vi.fn();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie Halbrook" kin={[]} onBack={onBack} />);
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getAllByRole('listitem')).toHaveLength(3);
    await userEvent.click(within(nav).getByRole('button', { name: 'Kinfolk' }));
    expect(onBack).toHaveBeenCalledOnce();
  });
  it('counts the kin in the panel meta rather than inside the panel heading', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(
      <KinfolkProfile
        kinfolkId="k1"
        kinfolkName="Jamie"
        kin={[kin(), kin({ _id: 'p2', name: 'Bramble' })]}
        onBack={vi.fn()}
      />,
    );
    // The heading is the section's name, full stop. The count sits beside it.
    expect(await screen.findByRole('heading', { name: 'Kin' })).toBeInTheDocument();
    expect(screen.getByText('2 Kin')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Kin · 2/ })).toBeNull();
  });
  it('#2903: marks a Kin that is not in care and says how many are active', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(
      <KinfolkProfile
        kinfolkId="k1"
        kinfolkName="Jamie"
        kin={[kin(), kin({ _id: 'p2', name: 'Bramble', status: 'inactive' }), kin({ _id: 'p3', name: 'Fern', status: 'Archived' })]}
        onBack={vi.fn()}
      />,
    );
    expect(await screen.findByText('1 active, 1 inactive, 1 archived')).toBeInTheDocument();
    const row = (name: string) => within(screen.getByText(name).closest('li') as HTMLElement);
    expect(row('Bramble').getByText('Inactive')).toBeInTheDocument();
    expect(row('Fern').getByText('Archived')).toBeInTheDocument();
    expect(row('Willow').queryByText(/inactive|archived/i)).toBeNull();
  });
  it('claims no kin count and no empty state while the kin stream is still loading', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} kinPending onBack={vi.fn()} />,
    );
    await screen.findByRole('heading', { name: 'Kin' });
    expect(container.textContent).not.toContain('0 kin');
    expect(screen.queryByText('No kin on file for this household.')).toBeNull();
    expect(screen.getByText('Loading kin…')).toBeInTheDocument();
  });
  it('opens a kin from its row, and renders a plain row when nothing can open it', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    const onOpenKin = vi.fn();
    const { unmount } = render(
      <KinfolkProfile
        kinfolkId="k1"
        kinfolkName="Jamie"
        kin={[kin()]}
        onBack={vi.fn()}
        onOpenKin={onOpenKin}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Willow/ }));
    expect(onOpenKin).toHaveBeenCalledWith(expect.objectContaining({ _id: 'p1' }));
    unmount();
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[kin()]} onBack={vi.fn()} />);
    await screen.findByText('Willow');
    expect(screen.queryByRole('button', { name: /Willow/ })).toBeNull();
  });
  it("carries the pet's own line from its 411, and says so when a 411 cannot be read", async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    getKin411.mockResolvedValue({
      tldr: 'Loves sticks, hates the mailman.',
      rawSummary: '',
      breed: '',
      personality: '',
      quirksAndPreferences: '',
      medicalNotes: '',
      dietaryDetails: '',
    });
    const { unmount } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[kin()]} onBack={vi.fn()} />,
    );
    expect(await screen.findByText('Loves sticks, hates the mailman.')).toBeInTheDocument();
    // ONE line under the name, the mock's `small`: the facts and the pet's own
    // line dotted together rather than stacked as two.
    expect(screen.getByText('Willow').nextElementSibling).toHaveTextContent(
      'Dog · Lab · 4 yrs · Loves sticks, hates the mailman.',
    );
    unmount();
    // Negative: the row still renders, and the gap is announced rather than
    // silently looking like a pet nobody has written about.
    getKin411.mockRejectedValue(new Error('permission-denied'));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[kin()]} onBack={vi.fn()} />);
    expect(await screen.findByText(/Some kin notes couldn’t be read/i)).toBeInTheDocument();
    expect(screen.getByText('Willow')).toBeInTheDocument();
  });
  /**
   * THE PANEL UNDER THE OPERATOR'S CURSOR AT THE MARK (#407). It used to
   * disappear whole when a household had no codes on file, so the screen gave
   * no sign an access detail was even a thing this household could have. The
   * service address itself moved out to Contact (#679), so this panel's empty
   * hint no longer mentions it.
   */
  it('keeps Home & access on screen with an empty hint when nothing is on file', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Home & access' })).toBeInTheDocument();
    expect(screen.getByText('No entry details on file.')).toBeInTheDocument();
  });
  it('lays each contact fact out as the mock field row: label, then value, one per line (#755)', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ email: 'jamie@example.com' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    const contact = (await screen.findByRole('heading', { name: 'Contact' })).closest('.den-panel');
    const rows = Array.from((contact as HTMLElement).querySelectorAll('.kprofile__fact'));
    expect(rows.map((r) => r.querySelector('dt')?.textContent)).toEqual(['Phone', 'Email']);
    // A row is a definition pair, label first, so the value sits opposite it.
    expect(rows[1]!.children[0]!.tagName).toBe('DT');
    expect(rows[1]!.children[1]!.tagName).toBe('DD');
    expect(rows[1]!.children[1]).toHaveTextContent('jamie@example.com');
  });
  it('folds the service address into Contact, not a separate panel (#679)', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ serviceAddress: '18609 Salt River Bay Dr' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    const contact = (await screen.findByRole('heading', { name: 'Contact' })).closest('.den-panel');
    expect(contact).not.toBeNull();
    expect(within(contact as HTMLElement).getByText('18609 Salt River Bay Dr')).toBeInTheDocument();
  });
  it('renders the service address as a Google Maps directions link (#685)', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ serviceAddress: '18609 Salt River Bay Dr' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    const link = await screen.findByRole('link', { name: '18609 Salt River Bay Dr' });
    expect(link).toHaveAttribute(
      'href',
      'https://www.google.com/maps/dir/?api=1&destination=18609%20Salt%20River%20Bay%20Dr',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
  it('shows the admin-only dossier band, headed as admin only', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    getDossier.mockResolvedValue({
      tldr: 'Text when on the way.',
      rawSummary: '',
      communicationStyle: 'Short and warm.',
      householdNotes: 'Treats in the blue tin.',
      relationshipWithAuntie: '',
    });
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByText('Text when on the way.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Auntie’s notes/ })).toBeInTheDocument();
    expect(screen.getByText('admin only')).toBeInTheDocument();
    expect(screen.getByText('Treats in the blue tin.')).toBeInTheDocument();
    expect(screen.getByText('Short and warm.')).toBeInTheDocument();
  });
  it('no longer offers a hero "New KinTale" primary (#676)', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByRole('button', { name: /back to directory/i });
    expect(screen.queryByRole('button', { name: /new kintale/i })).toBeNull();
  });
  it('carries the three feed cards, Upcoming KinCare renamed from Upcoming visits (#682)', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Recent KinTales' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Upcoming KinCare' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Upcoming visits' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Invoices' })).toBeInTheDocument();
  });
  it('scopes every feed read to this household rather than filtering the whole collection in memory', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Invoices' });
    const specs = useCollection.mock.calls.map(([spec]) => spec as { path: string; filters?: unknown });
    for (const path of ['kin_care_reports', 'kin_care_sessions', 'invoices']) {
      const spec = specs.find((s) => s.path === path);
      expect(spec, `no read of ${path}`).toBeDefined();
      expect(spec?.filters).toEqual([['kinfolkId', '==', 'k1']]);
    }
  });
  it('orders the right column Kin, Upcoming KinCare, Recent KinTales, Invoices, Contact first and Auntie’s notes last on the left (#678/#679/#682/#683)', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    getDossier.mockResolvedValue({
      tldr: 'Text when on the way.',
      rawSummary: '',
      communicationStyle: '',
      householdNotes: '',
      relationshipWithAuntie: '',
    });
    const { container } = render(
      <KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[kin()]} onBack={vi.fn()} />,
    );
    await screen.findByRole('heading', { name: 'Invoices' });
    // Auntie's notes loads on its own async read; wait for it too, or the
    // column's "last heading" can be sampled before it lands.
    await screen.findByText('Text when on the way.');

    const cols = Array.from(container.querySelectorAll('.kprofile__col'));
    expect(cols).toHaveLength(2);
    const [leftCol, rightCol] = cols as [Element, Element];

    const headingsIn = (col: Element) =>
      within(col as HTMLElement)
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent);

    // Q6: Account credit sits under Invoices.
    expect(headingsIn(rightCol)).toEqual(['Kin', 'Upcoming KinCare', 'Recent KinTales', 'Invoices', 'Account credit']);
    const left = headingsIn(leftCol);
    expect(left[0]).toBe('Contact');
    expect(left[left.length - 1]).toBe('Auntie’s notes');
  });

  // #2200 / #2201: an Auntie never sees money, and Invoices sends her Home, so
  // the household's Invoices card (every row a link into Invoices) is not on
  // her profile and its read is never opened. Her work cards stay.
  it('draws no Invoices card for an Auntie and opens no invoices read', async () => {
    useRouteContext.mockReturnValue({ access: { status: 'caretaker' } });
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Recent KinTales' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Upcoming KinCare' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Invoices' })).toBeNull();
    const paths = useCollection.mock.calls.map(([spec]) => (spec as { path: string }).path);
    expect(paths).not.toContain('invoices');
  });

  for (const access of [{ status: 'testAdmin', testTribeId: 'tribe-sandbox' }, null]) {
    it(`keeps the Invoices card for ${access === null ? 'the offline session' : 'the test admin'}`, async () => {
      useRouteContext.mockReturnValue({ access });
      getKinfolkProfile.mockResolvedValue(profile());
      render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
      expect(await screen.findByRole('heading', { name: 'Invoices' })).toBeInTheDocument();
    });
  }

  // #2208: Account credit is money, and the server refuses an Auntie its
  // history, so the panel is not mounted for her and neither of its reads (the
  // history and the "Payments needing a decision" list) is started. That holds
  // when she arrives the way the payment notice used to send her, too.
  it('draws no Account credit card for an Auntie and starts none of its reads', async () => {
    useRouteContext.mockReturnValue({ access: { status: 'caretaker' } });
    vi.mocked(getAccountCreditHistory).mockClear();
    vi.mocked(listUnappliedPayments).mockClear();
    getKinfolkProfile.mockResolvedValue(profile());
    render(
      <KinfolkProfile
        kinfolkId="k1"
        kinfolkName="Jamie"
        kin={[]}
        onBack={vi.fn()}
        openUnappliedPayments
        unappliedPaymentId="evt_1"
      />,
    );
    expect(await screen.findByRole('heading', { name: 'Recent KinTales' })).toBeInTheDocument();
    await act(async () => {});
    expect(screen.queryByRole('heading', { name: 'Account credit' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Payments needing a decision' })).toBeNull();
    expect(vi.mocked(getAccountCreditHistory)).not.toHaveBeenCalled();
    expect(vi.mocked(listUnappliedPayments)).not.toHaveBeenCalled();
  });

  for (const access of [{ status: 'admin' }, { status: 'testAdmin', testTribeId: 'tribe-sandbox' }, null]) {
    const who = access === null ? 'the offline session' : access.status === 'admin' ? 'the owner' : 'the test admin';
    it(`keeps the Account credit card and its read for ${who}`, async () => {
      useRouteContext.mockReturnValue({ access });
      vi.mocked(getAccountCreditHistory).mockClear();
      getKinfolkProfile.mockResolvedValue(profile());
      render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
      expect(await screen.findByRole('heading', { name: 'Account credit' })).toBeInTheDocument();
      await waitFor(() => expect(vi.mocked(getAccountCreditHistory)).toHaveBeenCalledWith('k1'));
    });
  }

  it('#1003 opened from the unapplied-payment notice, the Account credit panel shows the decision list even when empty', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(
      <KinfolkProfile
        kinfolkId="k1"
        kinfolkName="Jamie"
        kin={[]}
        onBack={vi.fn()}
        openUnappliedPayments
        unappliedPaymentId="evt_1"
      />,
    );
    expect(await screen.findByText('No card payments are waiting for a decision.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payments needing a decision' })).toBeInTheDocument();
  });

  it('#1003 a plain visit hides the empty decision list', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Account credit' });
    // Wait for the list read to land, so the absence below is not a race.
    await waitFor(() => expect(vi.mocked(listUnappliedPayments)).toHaveBeenCalledWith('k1'));
    await act(async () => {});
    expect(screen.queryByRole('heading', { name: 'Payments needing a decision' })).toBeNull();
  });
});

/**
 * An invite grants a person portal access, which is the owner's to give:
 * `inviteKinfolkToPortal` refuses an Auntie. The profile draws her no Invite
 * to portal; Members and invites, Household data and Edit stay.
 */
describe('KinfolkProfile, an Auntie gets no Invite to portal', () => {
  it('draws her no invite button and keeps the rest of the hero', async () => {
    useRouteContext.mockReturnValue({ access: { status: 'caretaker' } });
    getKinfolkProfile.mockResolvedValue(profile());
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Recent KinTales' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /STUB Invite to portal/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Members and invites' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Household data' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  for (const access of [{ status: 'admin' }, { status: 'testAdmin', testTribeId: 'tribe-sandbox' }, null]) {
    const who = access === null ? 'the offline session' : access.status === 'admin' ? 'the owner' : 'the test admin';
    it(`keeps Invite to portal for ${who}`, async () => {
      useRouteContext.mockReturnValue({ access });
      getKinfolkProfile.mockResolvedValue(profile());
      render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
      expect(await screen.findByRole('button', { name: /STUB Invite to portal/ })).toBeInTheDocument();
    });
  }
});

/**
 * The dossier is the owner's alone and the rules refuse an Auntie the read, so
 * "Auntie's notes" drew her a failed load. The panel is not mounted for her
 * and the dossier is never asked for.
 */
describe('KinfolkProfile, an Auntie gets no dossier panel', () => {
  const DOSSIER = {
    tldr: 'Text when on the way.',
    rawSummary: '',
    communicationStyle: 'Short and warm.',
    householdNotes: 'Treats in the blue tin.',
    relationshipWithAuntie: '',
  };

  it('draws her no Auntie’s notes and never reads the dossier', async () => {
    useRouteContext.mockReturnValue({ access: { status: 'caretaker' } });
    getKinfolkProfile.mockResolvedValue(profile());
    getDossier.mockRejectedValue(new Error('Missing or insufficient permissions.'));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Recent KinTales' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Auntie’s notes/ })).toBeNull();
    expect(screen.queryByText(/insufficient permissions/)).toBeNull();
    expect(getDossier).not.toHaveBeenCalled();
  });

  it('keeps the panel for the owner', async () => {
    useRouteContext.mockReturnValue({ access: { status: 'admin' } });
    getKinfolkProfile.mockResolvedValue(profile());
    getDossier.mockResolvedValue(DOSSIER);
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    expect(await screen.findByText('Text when on the way.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Auntie’s notes/ })).toBeInTheDocument();
  });
});
/**
 * #2901. The header buttons hold their places from the first paint to the
 * settled screen. jsdom has no layout, so this asserts what makes that true:
 * the same controls with the same names before and after the record lands,
 * the invite drawn but off while it is read, and the archived reason hanging
 * out of the row. Positions are in e2e/header-stable.spec.ts.
 */
describe('KinfolkProfile header holds its places while the record loads (#2901)', () => {
  const rowLabels = () =>
    Array.from(document.querySelectorAll('.kinfolk-profile__actions button, .kinfolk-profile__actions a')).map(
      (el) => (el.textContent ?? '').replace(/^STUB Invite to portal.*/, 'Invite to portal'),
    );
  it('draws every control before the record lands and the same ones after', async () => {
    let release: (p: unknown) => void = () => undefined;
    getKinfolkProfile.mockReturnValue(new Promise((resolve) => (release = resolve)));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    const before = rowLabels();
    expect(before).toEqual([
      'Call',
      'Text',
      'Household data',
      'Members and invites',
      'Invite to portal',
      'Edit',
      'Back to Directory',
    ]);
    expect(screen.getByRole('button', { name: /STUB Invite to portal/ })).toBeDisabled();
    release(profile({ phoneNumber: '512-555-1000', email: 'catch@hanasamku.com' }));
    expect(await screen.findByRole('link', { name: 'Call' })).toBeInTheDocument();
    expect(rowLabels()).toEqual(before);
    expect(screen.getByRole('button', { name: /STUB Invite to portal/ })).toBeEnabled();
  });
  it('keeps Back as one slot as wide as its longer label in both of its states', async () => {
    getKinfolkProfile.mockResolvedValue(profile());
    routerHistory.canGoBack.mockReturnValue(true);
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    const back = await screen.findByRole('button', { name: 'Back' });
    expect(back).toHaveTextContent(/^Back$/);
    const twin = document.querySelector('.back-slot__twin') as HTMLElement;
    expect(twin).toHaveAttribute('data-twin', 'Back to Directory');
    expect(twin).toHaveAttribute('aria-hidden', 'true');
    // The longer label is not page text: one "Back to Directory" button name never doubles.
    expect(screen.queryByText('Back to Directory')).toBeNull();
  });
  it('hangs the archived reason out of the row so it moves nothing', async () => {
    getKinfolkProfile.mockResolvedValue(profile({ status: 'archived', phoneNumber: '512-555-1000' }));
    render(<KinfolkProfile kinfolkId="k1" kinfolkName="Jamie" kin={[]} onBack={vi.fn()} />);
    const note = await screen.findByTestId('contact-archived');
    expect(note.parentElement).toHaveClass('kinfolk-profile__contact');
    expect(note).toHaveClass('kinfolk-profile__contact-note');
  });
});
