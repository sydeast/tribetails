// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { render as rtlRender, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Timestamp } from 'firebase/firestore';
import { type Async } from '../lib/async';
import { type Kinfolk, type Kin } from '../api/directory';
import { ToastProvider } from '../components/Toast';

// #1013 sweep: Directory renders AddKinfolkDialog/AddKinDialog directly, and
// both now call useToast(), which throws outside a <ToastProvider>.
function render(ui: ReactElement) {
  return rtlRender(<ToastProvider>{ui}</ToastProvider>);
}

const { useCollection } = vi.hoisted(() => ({ useCollection: vi.fn() }));
vi.mock('../lib/firestore', () => ({ useCollection }));

// A household card NAVIGATES now, so the router is mocked the way Bookings.test
// and Schedule.test already mock it. `Link` is here because the profile this
// screen still renders from its route param has a real anchor to the members
// route inside it.
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
const routerHistory = vi.hoisted(() => ({ canGoBack: vi.fn(() => false), back: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  // #2200: KinfolkProfile reads the access the admin layout resolved; the owner.
  useRouteContext: () => ({ access: { status: 'admin' } }),
  // KinfolkProfile's Back reads `history.canGoBack()` (#689). Cold arrival by
  // default, which is what the profile assertions below expect to see named.
  useRouter: () => ({ history: routerHistory }),
  // Identity, the AppShell.test.tsx convention. KinfolkProfile builds its
  // breadcrumb's Directory step with `linkOptions`.
  linkOptions: (o: unknown) => o,
  Link: ({ to, children }: { to?: string; children: ReactNode }) => (
    <a href={to ?? '/household-members'}>{children}</a>
  ),
}));

// The in-screen KinfolkProfile (opened by a card when propless) reads the full doc.
const { getKinfolkProfile } = vi.hoisted(() => ({ getKinfolkProfile: vi.fn() }));
vi.mock('../api/kinfolkProfile', async (orig) => ({
  ...(await orig<typeof import('../api/kinfolkProfile')>()),
  getKinfolkProfile,
}));

// Wiring test only: KinView owns its own suite. What Directory owns is
// RESOLVING which household a kin card belongs to, since the kin doc holds an
// id and the breadcrumb needs a name.
vi.mock('./KinView', () => ({
  KinView: ({
    household,
    openedFrom,
  }: {
    household?: { id: string; name: string };
    openedFrom: 'directory' | 'profile';
  }) => (
    <p>
      STUB KinView household={household ? `${household.id}/${household.name}` : 'unresolved'}{' '}
      openedFrom={openedFrom}
    </p>
  ),
}));
// The in-screen KinfolkProfile and the Add kin dialog read callables and
// Firestore of their own, each covered by its own suite. Unmocked here they
// went to production (#1138), so each is answered at its api seam, the way
// KinfolkProfile.test.tsx and AddKinDialog.test.tsx answer them.
// #1603: the profile's Invite to portal reads listMembers; its own suite covers it.
vi.mock('../components/PortalInviteButton', () => ({ PortalInviteButton: () => null }));
vi.mock('../api/accountCredit', () => ({
  getAccountCreditHistory: vi.fn().mockResolvedValue({ ok: true, kinfolkId: 'kf1', accountBalanceCents: 0, credits: [], uses: [] }),
  giveAccountCredit: vi.fn(),
}));
vi.mock('../api/unappliedPayments', () => ({
  listUnappliedPayments: vi.fn().mockResolvedValue({ ok: true, kinfolkId: 'kf1', payments: [], openInvoices: [] }),
  resolveUnappliedPayment: vi.fn(),
}));
vi.mock('../api/breeds', async (orig) => {
  const real = await orig<typeof import('../api/breeds')>();
  return { ...real, useBreedBanks: () => ({ banks: real.EMPTY_BREED_BANKS, loading: false, failed: false }) };
});
vi.mock('../api/recipientContext', async (orig) => ({
  ...(await orig<typeof import('../api/recipientContext')>()),
  getKin411: vi.fn().mockResolvedValue(null),
  getDossier: vi.fn().mockResolvedValue(null),
}));
vi.mock('../api/householdData', async (orig) => ({
  ...(await orig<typeof import('../api/householdData')>()),
  getHouseholdData: vi.fn().mockResolvedValue(null),
}));
// #1592: the household's visit rows name their service from the KinCare
// catalog (`useBookingCatalog`, a business_settings read). Not under test here.
vi.mock('../lib/useBookingCatalog', () => ({
  useBookingCatalog: () => ({ serviceRates: {}, serviceDurations: {}, timeBlocks: [] }),
}));
// #2095: the Upcoming KinCare panel reads the business zone (a business_settings
// read). Chicago, as the hook's own default.
vi.mock('../lib/useBusinessZone', () => ({ useBusinessZone: () => 'America/Chicago' }));
// #2274: the household profile's hero reads the household tag list (a
// business_settings read). Held pending: the hero keeps its plain pills.
vi.mock('../api/workSettings', async (orig) => ({
  ...(await orig<typeof import('../api/workSettings')>()),
  getWorkSettingsFor: () => new Promise(() => {}),
}));

import { Directory } from './Directory';

function fakeTs(iso: string): Timestamp {
  return { toDate: () => new Date(iso) } as unknown as Timestamp;
}

function kinfolkRow(over: Partial<Kinfolk>): Kinfolk {
  return {
    _id: 'kf1',
    firstName: 'Jamie',
    lastName: 'Halbrook',
    phoneNumber: '(512) 555-1234',
    email: 'jamie@example.com',
    profilePictureUrl: '',
    status: 'active',
    joinDate: '2026-01-01',
    ...over,
  };
}

function kinRow(over: Partial<Kin>): Kin {
  return {
    _id: 'k1',
    kinfolkId: 'kf1',
    name: 'Biscuit',
    species: 'Dog',
    breed: 'Corgi',
    age: '3',
    sex: 'Female',
    status: 'active',
    profilePictureUrl: '',
    updatedAt: fakeTs('2026-07-01T00:00:00Z'),
    ...over,
  };
}

let kinfolkAsync: Async<Kinfolk[]>;
let kinAsync: Async<Kin[]>;

beforeEach(() => {
  kinfolkAsync = { status: 'ready', data: [] };
  kinAsync = { status: 'ready', data: [] };
  navigate.mockReset();
  getKinfolkProfile.mockReset();
  useCollection.mockReset().mockImplementation((spec: { path: string }) =>
    spec.path === 'kinfolk' ? kinfolkAsync : kinAsync,
  );
});

describe('Directory screen, Kinfolk tab', () => {
  it('renders a household card with its active pets as chips', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    kinAsync = {
      status: 'ready',
      data: [kinRow({ _id: 'a', name: 'Biscuit' }), kinRow({ _id: 'b', name: 'Gravy' })],
    };
    render(<Directory />);
    expect(screen.getByText('Jamie Halbrook')).toBeInTheDocument();
    expect(screen.getByText('the Halbrooks')).toBeInTheDocument();
    expect(screen.getByText('Biscuit')).toBeInTheDocument();
    expect(screen.getByText('Gravy')).toBeInTheDocument();
  });

  it('AO-11: shows a household\'s 4th+ pet via a visible overflow chip, never clipped', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    kinAsync = {
      status: 'ready',
      data: [
        kinRow({ _id: 'a', name: 'Biscuit' }),
        kinRow({ _id: 'b', name: 'Gravy' }),
        kinRow({ _id: 'c', name: 'Nacho' }),
        kinRow({ _id: 'd', name: 'Waffles' }),
      ],
    };
    render(<Directory />);
    // First three shown by name...
    expect(screen.getByText('Biscuit')).toBeInTheDocument();
    expect(screen.getByText('Gravy')).toBeInTheDocument();
    expect(screen.getByText('Nacho')).toBeInTheDocument();
    // ...the 4th surfaces through the overflow chip, not its own name.
    expect(screen.queryByText('Waffles')).toBeNull();
    const overflow = screen.getByText('+1 more');
    expect(overflow).toBeInTheDocument();
    expect(overflow).toBeVisible();
  });

  it('excludes archived kin from a household\'s pet chips', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    kinAsync = {
      status: 'ready',
      data: [
        kinRow({ _id: 'a', name: 'Biscuit' }),
        kinRow({ _id: 'b', name: 'Gravy', status: 'archived' }),
      ],
    };
    render(<Directory />);
    expect(screen.getByText('Biscuit')).toBeInTheDocument();
    expect(screen.queryByText('Gravy')).toBeNull();
  });

  it('a kinfolk load failure is surfaced, never rendered as an empty or "Unnamed" list', () => {
    kinfolkAsync = { status: 'error', message: 'permission-denied' };
    render(<Directory />);
    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
    expect(screen.queryByText(/unnamed/i)).toBeNull();
    expect(screen.queryByText(/no kinfolk on file/i)).toBeNull();
    expect(screen.queryByText(/no matches/i)).toBeNull();
  });

  it('a broken Kin stream is disclosed by a banner rather than silently rendering every household as pet-less', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    kinAsync = { status: 'error', message: 'deadline-exceeded' };
    render(<Directory />);
    // The household still renders...
    expect(screen.getByText('Jamie Halbrook')).toBeInTheDocument();
    // ...but the failure is disclosed, not hidden behind a false "No kin on file".
    expect(screen.getByText(/couldn.t load Kin data/i)).toBeInTheDocument();
    expect(screen.getByText(/deadline-exceeded/i)).toBeInTheDocument();
  });

  it('renders the proven-empty state only when the stream is ready and genuinely empty', () => {
    kinfolkAsync = { status: 'ready', data: [] };
    render(<Directory />);
    expect(screen.getByText(/no kinfolk on file yet/i)).toBeInTheDocument();
  });

  it('search filters kinfolk by name, phone, or email', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [kinfolkRow({ _id: 'a', firstName: 'Jamie' }), kinfolkRow({ _id: 'b', firstName: 'Amy', lastName: 'Adams', email: 'amy@x.com' })],
    };
    render(<Directory />);
    await userEvent.type(screen.getByRole('searchbox'), 'amy');
    expect(screen.queryByText('Jamie Halbrook')).toBeNull();
    expect(screen.getByText('Amy Adams')).toBeInTheDocument();
  });

  it('#1954 opens with the search text the address kept, so Back from a profile lands on the same list', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [kinfolkRow({ _id: 'a', firstName: 'Jamie' }), kinfolkRow({ _id: 'b', firstName: 'Amy', lastName: 'Adams', email: 'amy@x.com' })],
    };
    render(<Directory initialQuery="amy" />);
    expect(screen.getByRole('searchbox')).toHaveValue('amy');
    expect(screen.queryByText('Jamie Halbrook')).toBeNull();
    expect(screen.getByText('Amy Adams')).toBeInTheDocument();
  });

  it('#1954 reports every change to the search text, including a tab switch clearing it', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'a' })] };
    const onQueryChange = vi.fn();
    render(<Directory onQueryChange={onQueryChange} />);
    await userEvent.type(screen.getByRole('searchbox'), 'ja');
    expect(onQueryChange).toHaveBeenLastCalledWith('ja');
    await userEvent.click(screen.getByRole('tab', { name: /^kin(\s|·|$)/i }));
    expect(onQueryChange).toHaveBeenLastCalledWith('');
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('#2005: reports a tab switch so the address keeps it', async () => {
    const onTabChange = vi.fn();
    render(<Directory onTabChange={onTabChange} />);
    await userEvent.click(screen.getByRole('tab', { name: /^kin(\s|·|$)/i }));
    expect(onTabChange).toHaveBeenLastCalledWith('kin');
    await userEvent.click(screen.getByRole('tab', { name: /^kinfolk/i }));
    expect(onTabChange).toHaveBeenLastCalledWith('kinfolk');
  });

  it('#1952 text with a digit in it does not list households by the digits in their phones', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'a', firstName: 'Jamie', phoneNumber: '(805) 555-0188' }),
        kinfolkRow({ _id: 'b', firstName: 'Amy', lastName: 'Adams', email: 'pawsome@hanasamku.com', phoneNumber: '805-555-0128' }),
      ],
    };
    render(<Directory />);
    await userEvent.type(screen.getByRole('searchbox'), 'zzzz8');
    expect(screen.queryByText('Jamie Halbrook')).toBeNull();
    expect(screen.queryByText('Amy Adams')).toBeNull();
    expect(screen.getByText('No matches for "zzzz8".')).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('searchbox'));
    await userEvent.type(screen.getByRole('searchbox'), '555-0188');
    expect(screen.getByText('Jamie Halbrook')).toBeInTheDocument();
    expect(screen.queryByText('Amy Adams')).toBeNull();
  });

  it('#1953 Recently Created puts the household made last first, though its join date is blank', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'a', firstName: 'Amy', lastName: 'Adams', joinDate: '2026-06-01' }),
        kinfolkRow({ _id: 'n', firstName: 'Nia', lastName: 'Nash', joinDate: '', createdAt: fakeTs('2026-11-10T15:00:00.000Z') }),
        kinfolkRow({ _id: 'z', firstName: 'Zack', lastName: 'Young', joinDate: '' }),
      ],
    };
    render(<Directory />);
    const names = () => screen.getAllByText(/^(Amy Adams|Nia Nash|Zack Young)$/).map((el) => el.textContent);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /sort/i }), 'Recently Created');
    expect(names()).toEqual(['Nia Nash', 'Amy Adams', 'Zack Young']);
  });

  it('#1937 the title tooltip names what the screen holds, with no database wording', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'kf1' })] };
    const { container } = render(<Directory />);
    expect(container.textContent).not.toMatch(/firestore|streamed/i);
    expect(screen.getByText('Every household and kin on file.')).toBeInTheDocument();
  });

  it('clicking a household card calls onSelectKinfolk with its id', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'kf1' })] };
    const onSelectKinfolk = vi.fn();
    render(<Directory onSelectKinfolk={onSelectKinfolk} />);
    await userEvent.click(screen.getByText('Jamie Halbrook'));
    expect(onSelectKinfolk).toHaveBeenCalledWith('kf1');
  });

  it('navigates to the profile route instead of swapping in-place state', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'kf1' })] };
    render(<Directory />);
    // The card is an interactive button; activating it changes the URL rather
    // than swapping a sibling view in behind an unchanged `/directory`.
    await userEvent.click(screen.getByRole('button', { name: /Jamie Halbrook/i }));
    expect(navigate).toHaveBeenCalledWith({
      to: '/directory/$kinfolkId',
      params: { kinfolkId: 'kf1' },
    });
    // And it did NOT open the profile in place: no read was issued for it.
    expect(getKinfolkProfile).not.toHaveBeenCalled();
  });

  // The landing half of the Notifications feed's kinfolk deep link (issue #20):
  // /directory/{id} mounts this screen straight into the household profile.
  it('initialKinfolkId opens that household profile on mount, no click needed', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'kf1' })] };
    getKinfolkProfile.mockResolvedValue(
      (await import('../api/kinfolkProfile')).mergeKinfolkProfile('kf1', { firstName: 'Jamie', lastName: 'Halbrook' }),
    );
    render(<Directory initialKinfolkId="kf1" />);
    expect(await screen.findByRole('button', { name: /back to directory/i })).toBeInTheDocument();
    expect(getKinfolkProfile).toHaveBeenCalledWith('kf1');
  });

  it('the sort select reverses alphabetical order between A→Z and Z→A', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'a', firstName: 'Zack', lastName: 'Young' }),
        kinfolkRow({ _id: 'b', firstName: 'Amy', lastName: 'Adams' }),
      ],
    };
    render(<Directory />);
    const names = () => screen.getAllByText(/^(Zack Young|Amy Adams)$/).map((el) => el.textContent);
    expect(names()).toEqual(['Amy Adams', 'Zack Young']);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /sort/i }), 'Z → A');
    expect(names()).toEqual(['Zack Young', 'Amy Adams']);
  });

  it('#829 flags a household card with no Emergency Contact, and only that one', () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Jamie', lastName: 'Halbrook' }),
        kinfolkRow({ _id: 'kf2', firstName: 'Dana', lastName: 'Mercer', emergencyContacts: [{ name: 'Rae', phone: '+18055550199' }] }),
        kinfolkRow({ _id: 'kf3', firstName: 'Lee', lastName: 'Park', emergencyContactPhone: '805-555-0100' }),
      ],
    };
    kinAsync = { status: 'ready', data: [] };
    render(<Directory />);
    expect(screen.getAllByText('No Emergency Contact')).toHaveLength(1);
  });
});

describe('Directory screen, the mock on the glass ground (#755)', () => {
  it('draws the tab count in its own mono span, so the tab still reads "Kinfolk"', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({}), kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams' })] };
    kinAsync = { status: 'ready', data: [kinRow({})] };
    render(<Directory />);
    const kinfolkTab = screen.getByRole('tab', { name: /^kinfolk/i });
    const count = kinfolkTab.querySelector('.directory__tab-count');
    expect(count).not.toBeNull();
    expect(count?.textContent).toBe('2');
    expect(screen.getByRole('tab', { name: /^kin(\s|·|$)/i }).querySelector('.directory__tab-count')?.textContent).toBe('1');
  });

  it('never fabricates a tab count while its stream is still loading', () => {
    kinfolkAsync = { status: 'loading' };
    kinAsync = { status: 'loading' };
    render(<Directory />);
    expect(document.querySelector('.directory__tab-count')).toBeNull();
  });

  it('leaves an active household unbadged, and badges the exception in the kit pill', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({}),
        kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams', status: 'archived' }),
      ],
    };
    render(<Directory />);
    const active = screen.getByRole('button', { name: /Jamie Halbrook/i });
    expect(active.querySelector('.directory__badge')).toBeNull();
    // #1957: an archived household is only on the Archived list.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter kinfolk by status' }), 'archived');
    const archived = screen.getByRole('button', { name: /Amy Adams/i });
    const badge = archived.querySelector('.directory__badge .den-statuspill');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe('archived');
    expect(badge?.getAttribute('data-tone')).toBe('warning');
    // At the kit's compact size (#780): the mock's `.badge` is 9.5px, and the
    // default capsule sat larger in the corner than the mock draws it.
    expect(badge?.classList.contains('den-statuspill--compact')).toBe(true);
    // The screen-local pill is gone; the kit's is the only one on the card.
    expect(document.querySelector('.directory__status-pill')).toBeNull();
  });

  it('leads each kin chip with the pet\'s own photo when it has one', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    kinAsync = {
      status: 'ready',
      data: [
        kinRow({ profilePictureUrl: 'https://res.cloudinary.com/x/biscuit.jpg' }),
        kinRow({ _id: 'k2', name: 'Gravy' }),
      ],
    };
    render(<Directory />);
    const chips = document.querySelectorAll('.directory__pet-chip');
    expect(chips).toHaveLength(2);
    expect(within(chips[0] as HTMLElement).getByRole('img', { name: 'Biscuit' }).tagName).toBe('IMG');
    // No photo: the paw glyph on the gradient, under the same accessible name.
    expect(within(chips[1] as HTMLElement).getByRole('img', { name: 'Gravy' }).tagName).toBe('SPAN');
  });

  it('#1957 an archived household leaves the default list and the tab count; Show > Archived brings it back', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'a', firstName: 'Jamie' }),
        kinfolkRow({ _id: 'b', firstName: 'Amy', lastName: 'Adams', status: 'archived' }),
      ],
    };
    render(<Directory />);
    expect(screen.getByRole('button', { name: /Jamie Halbrook/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Amy Adams/i })).toBeNull();
    const kinfolkTab = screen.getByRole('tab', { name: /^kinfolk/i });
    expect(kinfolkTab.querySelector('.directory__tab-count')?.textContent).toBe('1');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter kinfolk by status' }), 'archived');
    expect(screen.getByRole('button', { name: /Amy Adams/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Jamie Halbrook/i })).toBeNull();
  });
  it('#1957 names the Show picker when it alone empties the list', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'b', status: 'archived' })] };
    render(<Directory />);
    expect(screen.getByText('Every household on file is archived. Choose Archived under Show to see them.')).toBeInTheDocument();
  });
  it('#1957 an archived list with nothing on it says so', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'a' })] };
    render(<Directory />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter kinfolk by status' }), 'archived');
    expect(screen.getByText('No archived kinfolk.')).toBeInTheDocument();
  });
  it('#1960 writes every card phone one way, however it was stored', () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'a', firstName: 'Jamie', phoneNumber: '5125550100' }),
        kinfolkRow({ _id: 'b', firstName: 'Amy', lastName: 'Adams', phoneNumber: '+15125550101' }),
        kinfolkRow({ _id: 'c', firstName: 'Rae', lastName: 'Park', phoneNumber: '512-555-0102' }),
      ],
    };
    render(<Directory />);
    const phones = Array.from(document.querySelectorAll('.directory__card-contact-item'))
      .map((el) => el.textContent ?? '')
      .filter((t) => !t.includes('@'));
    expect(phones.sort()).toEqual(['(512) 555-0100', '(512) 555-0101', '(512) 555-0102']);
  });

  it('puts the phone and mail glyphs beside the contact lines, and the search glyph in its box', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    render(<Directory />);
    const card = screen.getByRole('button', { name: /Jamie Halbrook/i });
    const items = card.querySelectorAll('.directory__card-contact-item');
    expect(items).toHaveLength(2);
    expect(items[0]?.querySelector('svg')).not.toBeNull();
    expect(items[0]?.textContent).toBe('(512) 555-1234');
    expect(items[1]?.querySelector('svg')).not.toBeNull();
    expect(items[1]?.textContent).toBe('jamie@example.com');
    const search = screen.getByRole('searchbox').closest('.directory__search');
    expect(search?.querySelector('.directory__search-glyph svg')).not.toBeNull();
  });

  it('renders the proven-empty state as the kit hint, not a screen-local one', () => {
    render(<Directory />);
    expect(screen.getByText(/no kinfolk on file yet/i).className).toBe('den-hint');
    expect(document.querySelector('.directory__hint')).toBeNull();
  });

  it('renders the no-match state as the kit hint too', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    render(<Directory />);
    await userEvent.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No matches for "zzz".').className).toBe('den-hint');
  });
});

describe('Directory screen, Kin tab', () => {
  async function openKinTab() {
    await userEvent.click(screen.getByRole('tab', { name: /^kin(\s|·|$)/i }));
  }

  /** #1602: two kin named Mia could not be told apart; each card names its household. */
  it('#1602: each kin card names its household', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Dre', lastName: 'East' }),
        kinfolkRow({ _id: 'kf2', firstName: 'Rae', lastName: 'Wren' }),
      ],
    };
    kinAsync = {
      status: 'ready',
      data: [kinRow({ _id: 'a', name: 'Mia', kinfolkId: 'kf1' }), kinRow({ _id: 'b', name: 'Mia', kinfolkId: 'kf2' })],
    };
    render(<Directory />);
    await openKinTab();
    const households = screen.getAllByTestId('kin-card-household').map((el) => el.textContent);
    expect(households).toHaveLength(2);
    expect(new Set(households).size).toBe(2);
    expect(households.join(' ')).toMatch(/East/);
    expect(households.join(' ')).toMatch(/Wren/);
  });

  it('renders every active kin as a standalone card', async () => {
    kinAsync = {
      status: 'ready',
      data: [kinRow({ _id: 'a', name: 'Biscuit' }), kinRow({ _id: 'b', name: 'Gravy', status: 'archived' })],
    };
    render(<Directory />);
    await openKinTab();
    expect(screen.getByText('Biscuit')).toBeInTheDocument();
    expect(screen.queryByText('Gravy')).toBeNull();
  });

  const inactiveAndActive = [
    kinRow({ _id: 'a', name: 'Biscuit', status: 'active' }),
    kinRow({ _id: 'b', name: 'Sandbox Bird', status: 'inactive' }),
  ];
  it('lists inactive pets under "All Kin", and drops them under "In care" (#1601)', async () => {
    kinAsync = { status: 'ready', data: inactiveAndActive };
    render(<Directory />);
    await openKinTab();
    expect(screen.getByText('Sandbox Bird')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter kin by status' }), 'inCare');
    expect(screen.getByText('Biscuit')).toBeInTheDocument();
    expect(screen.queryByText('Sandbox Bird')).toBeNull();
  });
  it('opens on the Kin tab already narrowed to pets in care when Home sends it there (#1601)', () => {
    kinAsync = { status: 'ready', data: inactiveAndActive };
    render(<Directory initialTab="kin" initialKinInCare />);
    expect(screen.getByText('Biscuit')).toBeInTheDocument();
    expect(screen.queryByText('Sandbox Bird')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Filter kin by status' })).toHaveValue('inCare');
  });

  // #1902: an archived Kin was on no list, so its Restore could not be reached.
  const withArchived = [
    kinRow({ _id: 'a', name: 'Biscuit', status: 'active' }),
    kinRow({ _id: 'b', name: 'Gravy', status: 'archived' }),
    kinRow({ _id: 'c', name: 'Pepper', status: ' Archived ' }),
  ];
  it('#1902: Show offers All kin, In care and Archived', async () => {
    kinAsync = { status: 'ready', data: withArchived };
    render(<Directory />);
    await openKinTab();
    const show = screen.getByRole('combobox', { name: 'Filter kin by status' });
    expect([...show.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All Kin', 'In care', 'Archived']);
  });
  it('#1902: Archived lists only the archived kin, any spelling, and search works inside it', async () => {
    kinAsync = { status: 'ready', data: withArchived };
    render(<Directory />);
    await openKinTab();
    expect(screen.queryByText('Gravy')).toBeNull();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter kin by status' }), 'archived');
    expect(screen.getByText('Gravy')).toBeInTheDocument();
    expect(screen.getByText('Pepper')).toBeInTheDocument();
    expect(screen.queryByText('Biscuit')).toBeNull();
    await userEvent.type(screen.getByRole('searchbox'), 'grav');
    expect(screen.getByText('Gravy')).toBeInTheDocument();
    expect(screen.queryByText('Pepper')).toBeNull();
  });
  it('#1902: an archived kin card opens, so Edit and Restore can be reached', async () => {
    kinAsync = { status: 'ready', data: withArchived };
    const onSelectKin = vi.fn();
    render(<Directory onSelectKin={onSelectKin} />);
    await openKinTab();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter kin by status' }), 'archived');
    await userEvent.click(screen.getByText('Gravy'));
    expect(onSelectKin).toHaveBeenCalledWith('b');
  });
  it('#1902: Archived with nothing archived says so, not "No matches"', async () => {
    kinAsync = { status: 'ready', data: [kinRow({ _id: 'a', name: 'Biscuit', status: 'active' })] };
    render(<Directory />);
    await openKinTab();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter kin by status' }), 'archived');
    expect(screen.getByText('No archived kin.')).toBeInTheDocument();
    expect(screen.queryByText(/No matches/)).toBeNull();
  });
  it('search filters kin by species or breed', async () => {
    kinAsync = {
      status: 'ready',
      data: [kinRow({ _id: 'a', name: 'Biscuit', species: 'Dog' }), kinRow({ _id: 'b', name: 'Whiskers', species: 'Cat', breed: 'Tabby' })],
    };
    render(<Directory />);
    await openKinTab();
    await userEvent.type(screen.getByRole('searchbox'), 'tabby');
    expect(screen.queryByText('Biscuit')).toBeNull();
    expect(screen.getByText('Whiskers')).toBeInTheDocument();
  });

  it('clicking a kin card calls onSelectKin with its id', async () => {
    kinAsync = { status: 'ready', data: [kinRow({ _id: 'k9', name: 'Biscuit' })] };
    const onSelectKin = vi.fn();
    render(<Directory onSelectKin={onSelectKin} />);
    await openKinTab();
    await userEvent.click(screen.getByText('Biscuit'));
    expect(onSelectKin).toHaveBeenCalledWith('k9');
  });

  it('a kin load failure is surfaced, never a false empty list', async () => {
    kinAsync = { status: 'error', message: 'insufficient permissions' };
    render(<Directory />);
    await openKinTab();
    expect(screen.getByText(/insufficient permissions/i)).toBeInTheDocument();
    expect(screen.queryByText(/no kin on file/i)).toBeNull();
  });

  /**
   * Item 7b. The kin detail's trail reads Directory / <household> / <kin>
   * (`auntieos-kin-detail-2026-05-27.html`), and only this screen holds both
   * streams needed to turn the kin's `kinfolkId` into a household name.
   */
  it('hands the kin detail the household the pet belongs to', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({})] };
    kinAsync = { status: 'ready', data: [kinRow({ _id: 'k9', name: 'Biscuit', kinfolkId: 'kf1' })] };
    render(<Directory />);
    await openKinTab();
    await userEvent.click(screen.getByText('Biscuit'));
    expect(screen.getByText(/household=kf1\/Jamie Halbrook/)).toBeInTheDocument();
    // Opened from the Kin TAB, so the URL is still /directory (#689).
    expect(screen.getByText(/openedFrom=directory/)).toBeInTheDocument();
  });
  /**
   * #689. The same view, drilled into from a household profile, is standing on
   * `/directory/{id}` instead, and only this screen knows which of the two
   * mounts it is: the profile is open underneath whenever the route named one.
   */
  it('tells the kin detail it was opened from a household profile', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'kf1' })] };
    kinAsync = { status: 'ready', data: [kinRow({ _id: 'k9', name: 'Biscuit', kinfolkId: 'kf1' })] };
    getKinfolkProfile.mockResolvedValue(
      (await import('../api/kinfolkProfile')).mergeKinfolkProfile('kf1', {
        firstName: 'Jamie',
        lastName: 'Halbrook',
      }),
    );
    render(<Directory initialKinfolkId="kf1" />);
    await userEvent.click(await screen.findByText('Biscuit'));
    expect(screen.getByText(/openedFrom=profile/)).toBeInTheDocument();
  });
  /**
   * Unresolved, not invented. A kin whose `kinfolkId` names no household this
   * stream holds gets NO household step: a trail step is a claim about where
   * you are, and a guessed one points at a home the pet does not live in.
   */
  it('leaves the household unresolved rather than guessing at one', async () => {
    kinAsync = {
      status: 'ready',
      data: [kinRow({ _id: 'k9', name: 'Biscuit', kinfolkId: 'kf-gone' })],
    };
    render(<Directory />);
    await openKinTab();
    await userEvent.click(screen.getByText('Biscuit'));
    expect(screen.getByText(/household=unresolved/)).toBeInTheDocument();
  });
  it('does not offer "Recently Created" as a sort, no backing field on the Kin collection', async () => {
    render(<Directory />);
    await openKinTab();
    expect(screen.queryByRole('option', { name: 'Recently Created' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Recently Updated' })).toBeInTheDocument();
  });
});

describe('Directory screen, Add kinfolk / Add kin (the deferred create flows)', () => {
  it('the "Add kinfolk" header button opens the Add kinfolk dialog', async () => {
    render(<Directory />);
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    expect(screen.getByRole('dialog', { name: /^add kinfolk$/i })).toBeInTheDocument();
  });

  it('Cancel closes the Add kinfolk dialog without creating anything', async () => {
    render(<Directory />);
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(screen.queryByRole('dialog', { name: /^add kinfolk$/i })).toBeNull();
  });

  it('the "Add Kin" header button opens the Add kin dialog, offering every loaded household in its picker', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Jamie', lastName: 'Halbrook' }),
        kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams' }),
      ],
    };
    render(<Directory />);
    await userEvent.click(screen.getByRole('button', { name: /^add kin$/i }));
    expect(screen.getByRole('dialog', { name: /^add kin$/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Jamie Halbrook' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Amy Adams' })).toBeInTheDocument();
  });

  it('#2013: the Add kin household picker leaves out an archived household', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Jamie', lastName: 'Halbrook' }),
        kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams', status: 'archived' }),
      ],
    };
    render(<Directory />);
    await userEvent.click(screen.getByRole('button', { name: /^add kin$/i }));
    const householdSelect = screen.getByLabelText('Household');
    expect(within(householdSelect).getByRole('option', { name: 'Jamie Halbrook' })).toBeInTheDocument();
    expect(within(householdSelect).queryByRole('option', { name: 'Amy Adams' })).toBeNull();
    expect(within(householdSelect).getAllByRole('option')).toHaveLength(2);
  });

  it('the Add kin household picker is empty while the Kinfolk stream is still loading, never fabricated', async () => {
    kinfolkAsync = { status: 'loading' };
    render(<Directory />);
    await userEvent.click(screen.getByRole('button', { name: /^add kin$/i }));
    const householdSelect = screen.getByLabelText('Household');
    expect(householdSelect).toHaveValue('');
    // Only the "Choose a household…" placeholder, scoped to this select (the
    // page behind the dialog has its own <option>s, e.g. the sort dropdown).
    expect(within(householdSelect).getAllByRole('option')).toHaveLength(1);
  });

  it('Cancel closes the Add kin dialog without creating anything', async () => {
    render(<Directory />);
    await userEvent.click(screen.getByRole('button', { name: /^add kin$/i }));
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(screen.queryByRole('dialog', { name: /^add kin$/i })).toBeNull();
  });
});

/**
 * #713's second half: "tags are just labels and not actual tags which act like
 * a filter." Both lists narrow by tag now, client-side over the rows the screen
 * already streams.
 */
describe('Directory screen, tag filter', () => {
  it('narrows the household list to the chosen tag', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Jamie', lastName: 'Halbrook', tags: ['VIP'] }),
        kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams', tags: ['Slow pay'] }),
        kinfolkRow({ _id: 'kf3', firstName: 'Ros', lastName: 'Vance' }),
      ],
    };
    render(<Directory />);
    expect(screen.getByText('Amy Adams')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Filter kinfolk by tag'), 'VIP');

    expect(screen.getByText('Jamie Halbrook')).toBeInTheDocument();
    expect(screen.queryByText('Amy Adams')).toBeNull();
    expect(screen.queryByText('Ros Vance')).toBeNull();
  });

  it('narrows the Kin list to the chosen tag', async () => {
    kinAsync = {
      status: 'ready',
      data: [
        kinRow({ _id: 'k1', name: 'Biscuit', tags: ['Reactive'] }),
        kinRow({ _id: 'k2', name: 'Gravy', tags: ['On meds'] }),
      ],
    };
    render(<Directory />);
    await userEvent.click(screen.getByRole('tab', { name: /^kin(\s|·|$)/i }));
    expect(screen.getByText('Gravy')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Filter kin by tag'), 'Reactive');

    expect(screen.getByText('Biscuit')).toBeInTheDocument();
    expect(screen.queryByText('Gravy')).toBeNull();
  });

  it('offers each tab its own vocabulary, never the other list\'s tags', async () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'kf1', tags: ['VIP'] })] };
    kinAsync = { status: 'ready', data: [kinRow({ _id: 'k1', tags: ['Reactive'] })] };
    render(<Directory />);

    const householdFilter = screen.getByLabelText('Filter kinfolk by tag');
    expect(within(householdFilter).getByRole('option', { name: 'VIP' })).toBeInTheDocument();
    expect(within(householdFilter).queryByRole('option', { name: 'Reactive' })).toBeNull();

    await userEvent.click(screen.getByRole('tab', { name: /^kin(\s|·|$)/i }));
    const kinFilter = screen.getByLabelText('Filter kin by tag');
    expect(within(kinFilter).getByRole('option', { name: 'Reactive' })).toBeInTheDocument();
    expect(within(kinFilter).queryByRole('option', { name: 'VIP' })).toBeNull();
  });

  it('says the TAG is what emptied the list, not the search box', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Jamie', lastName: 'Halbrook', tags: ['VIP'] }),
        kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams' }),
      ],
    };
    render(<Directory />);
    await userEvent.selectOptions(screen.getByLabelText('Filter kinfolk by tag'), 'VIP');
    await userEvent.type(screen.getByLabelText(/search kinfolk/i), 'Amy');

    expect(screen.getByText('No matches for "Amy" tagged "VIP".')).toBeInTheDocument();
  });

  it('hides the filter entirely when nothing on the tab carries a tag', () => {
    kinfolkAsync = { status: 'ready', data: [kinfolkRow({ _id: 'kf1' })] };
    render(<Directory />);
    expect(screen.queryByLabelText('Filter kinfolk by tag')).toBeNull();
  });

  /**
   * The sequence this PR makes reachable: filter by a tag here, delete that tag
   * in Settings, and the live stream drops every assignment. The picker hides
   * itself, so a filter left standing would strand the list on an empty result
   * with no control left to clear it.
   */
  it('falls back to every row when the filtered tag stops existing', async () => {
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Jamie', lastName: 'Halbrook', tags: ['VIP'] }),
        kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams' }),
      ],
    };
    const { rerender } = render(<Directory />);
    await userEvent.selectOptions(screen.getByLabelText('Filter kinfolk by tag'), 'VIP');
    expect(screen.queryByText('Amy Adams')).toBeNull();

    // The cascade lands: no household carries "VIP" any more.
    kinfolkAsync = {
      status: 'ready',
      data: [
        kinfolkRow({ _id: 'kf1', firstName: 'Jamie', lastName: 'Halbrook' }),
        kinfolkRow({ _id: 'kf2', firstName: 'Amy', lastName: 'Adams' }),
      ],
    };
    rerender(<Directory />);

    expect(screen.queryByLabelText('Filter kinfolk by tag')).toBeNull();
    expect(screen.getByText('Jamie Halbrook')).toBeInTheDocument();
    expect(screen.getByText('Amy Adams')).toBeInTheDocument();
  });
});

/**
 * Adding a household is the owner's: `createKinfolk` is not on the Auntie's
 * callable list, so her Add kinfolk dialog could be filled in and then
 * refused. She gets no button. Add kin stays, because the rules let her
 * create a Kin.
 */
describe('Directory screen, an Auntie gets no Add kinfolk', () => {
  it('draws her Add kin and no Add kinfolk', () => {
    render(<Directory isAuntie />);
    expect(screen.queryByRole('button', { name: 'Add kinfolk' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Kin' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps both for the owner', () => {
    render(<Directory />);
    expect(screen.getByRole('button', { name: 'Add kinfolk' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Kin' })).toBeInTheDocument();
  });
});
