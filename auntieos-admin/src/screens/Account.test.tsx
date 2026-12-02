// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import { mergeBusinessSettings } from '../api/settings';
import { STREAM_BUSINESS, STREAM_STAFF, type NotificationCatalogEntry } from '../api/myNotifications';

const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }));
const { useRouteContext, useNavigate, navigate } = vi.hoisted(() => {
  const navigate = vi.fn();
  return { useRouteContext: vi.fn(), useNavigate: vi.fn(() => navigate), navigate };
});
const { getUserProfile } = vi.hoisted(() => ({ getUserProfile: vi.fn() }));
const { saveUserProfile, saveMyStaffProfile } = vi.hoisted(() => ({
  saveUserProfile: vi.fn(),
  saveMyStaffProfile: vi.fn(),
}));
const { changeEmail, sendReset, signOut, AccountSecurityError } = vi.hoisted(() => {
  class AccountSecurityError extends Error {}
  return {
    changeEmail: vi.fn(),
    sendReset: vi.fn(),
    signOut: vi.fn(),
    AccountSecurityError,
  };
});
const { listBusinessAdmins } = vi.hoisted(() => ({ listBusinessAdmins: vi.fn() }));
const { getBusinessSettings } = vi.hoisted(() => ({ getBusinessSettings: vi.fn() }));
const { saveBusinessSettings } = vi.hoisted(() => ({ saveBusinessSettings: vi.fn() }));
const { getNotificationMatrix, getMyNotificationPrefs, saveMyAdminNotificationPrefs } = vi.hoisted(
  () => ({
    getNotificationMatrix: vi.fn(),
    getMyNotificationPrefs: vi.fn(),
    saveMyAdminNotificationPrefs: vi.fn(),
  }),
);

vi.mock('../lib/auth', () => ({ useAuth, changeEmail, sendReset, signOut, AccountSecurityError }));
// `Link` and `linkOptions` back the hero's crumb trail (the KinfolkProfile
// test's stub, trimmed to what a static path needs).
vi.mock('@tanstack/react-router', () => ({
  useRouteContext,
  useNavigate,
  linkOptions: (o: unknown) => o,
  Link: ({ to, className, children }: { to: string; className?: string; children: ReactNode }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));
vi.mock('../api/account', () => ({ getUserProfile }));
vi.mock('../api/accountWrite', () => ({ saveUserProfile, saveMyStaffProfile }));
vi.mock('../api/businessAdmins', () => ({ listBusinessAdmins }));
// Spread the real module: the Business profile panel imports its field list and
// its fee-schedule helpers from `screens/settings/sections`, which reads them
// from here. Only the network read is replaced.
vi.mock('../api/settings', async (orig) => ({
  ...(await orig<typeof import('../api/settings')>()),
  getBusinessSettings,
}));
vi.mock('../api/settingsWrite', () => ({ saveBusinessSettings }));
vi.mock('../api/myNotifications', async (orig) => ({
  ...(await orig<typeof import('../api/myNotifications')>()),
  getNotificationMatrix,
  getMyNotificationMatrix: getNotificationMatrix,
  getMyNotificationPrefs,
}));
vi.mock('../api/myNotificationsWrite', () => ({ saveMyAdminNotificationPrefs }));
const { uploadUserPhoto, uploadMyStaffPhoto } = vi.hoisted(() => ({
  uploadUserPhoto: vi.fn(),
  uploadMyStaffPhoto: vi.fn(),
}));
vi.mock('../api/accountPhoto', () => ({ uploadUserPhoto, uploadMyStaffPhoto }));

import { Account, AccountRouteView } from './Account';

function signedIn(userOver: Record<string, unknown> = {}) {
  return {
    status: 'signedIn',
    user: {
      uid: 'op-1-abcdefghij',
      email: 'auntie@tribetails.com',
      displayName: '',
      emailVerified: true,
      providerData: [{ providerId: 'password' }],
      metadata: {
        creationTime: 'Wed, 01 Jan 2025 12:00:00 GMT',
        lastSignInTime: 'Thu, 16 Jul 2026 12:00:00 GMT',
      },
      ...userOver,
    },
  };
}

function profile(over: Record<string, unknown> = {}) {
  return {
    uid: 'op-1-abcdefghij',
    email: 'auntie@tribetails.com',
    displayName: 'Auntie Nora',
    firstName: 'Nora',
    lastName: 'Brooks',
    phone: '555-0100',
    title: 'Head of Care',
    photoUrl: '',
    bio: 'Loves dogs.',
    ...over,
  };
}

function admin(uid: string) {
  return { uid, displayName: null, email: null, hasStaffRecord: true, defaultAssignee: false };
}

function roster(members: ReturnType<typeof admin>[]) {
  return { members, source: 'roster', rosterPath: 'businessSettings/admins.uids', reason: null, businessEmail: '' };
}

function catalogEntry(key: string): NotificationCatalogEntry {
  return {
    key,
    label: key,
    category: 'visit',
    audience: 'business',
    audiences: new Set([STREAM_BUSINESS]),
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    alwaysEnabledStreams: new Set(),
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    description: '',
    whoReceives: [],
    recipientResolver: '',
    emitters: [],
    neverFires: false,
    templates: {},
    mergeFields: [],
    external: false,
  };
}

function matrix() {
  return {
    catalog: [catalogEntry('booking.confirmed')],
    overrides: {},
    ungated: [],
    businessAdminCount: 1,
    businessAdminRosterPath: 'businessSettings/admins.uids',
    updatedAtMs: null,
  };
}

/** The hero name: the kit band's h1. The Avatar's accessible label carries the name too. */
function heroName() {
  return screen.findByText('Auntie Nora', { selector: '.den-heading-title' });
}
/** The hidden file input, by name. The camera tile beside it shares the name. */
function photoInput() {
  return screen.getByLabelText('Change photo', { selector: 'input' });
}
/** Scoped to the personal Profile panel: "Phone" is a label in two panels. */
function profilePanel() {
  const panel = screen
    .getByText('What kinfolk see on your KinTales and replies.')
    .closest('section') as HTMLElement;
  return within(panel);
}

beforeEach(() => {
  useAuth.mockReturnValue(signedIn());
  useRouteContext.mockReturnValue({ access: { status: 'admin' } });
  getUserProfile.mockReset().mockResolvedValue(profile());
  saveUserProfile.mockReset().mockResolvedValue(undefined);
  saveMyStaffProfile.mockReset().mockResolvedValue(undefined);
  navigate.mockReset();
  uploadUserPhoto.mockReset();
  uploadMyStaffPhoto.mockReset();
  listBusinessAdmins.mockReset().mockResolvedValue(roster([admin('op-1-abcdefghij')]));
  getBusinessSettings.mockReset().mockResolvedValue(
    mergeBusinessSettings({
      businessName: 'Tribe Tails Pet Care',
      businessEmail: 'hello@tribetails.com',
      businessPhone: '512-555-0199',
      businessAddress: '100 Creekside Ln',
    }),
  );
  saveBusinessSettings
    .mockReset()
    .mockResolvedValue({ updatedAt: '2026-09-10T00:00:00.000Z', updatedBy: 'auntie' });
  getNotificationMatrix.mockReset().mockResolvedValue(matrix());
  getMyNotificationPrefs.mockReset().mockResolvedValue({
    prefs: { byKey: {}, byCategory: {}, marketingOptIn: {} },
    updatedAtMs: null,
  });
  saveMyAdminNotificationPrefs.mockReset().mockResolvedValue(undefined);
});

describe('Account hero', () => {
  it('carries the name, role line, email and the badges the mock draws', async () => {
    render(<Account />);
    expect(await heroName()).toBeInTheDocument();
    expect(screen.getByText('Head of Care · Operator (full admin)')).toBeInTheDocument();
    expect(screen.getByText('auntie@tribetails.com')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    // No stored id on screen (#1950): no uid pill in the hero.
    expect(screen.queryByText(/uid/i)).toBeNull();
    expect(screen.queryByText(/op-1-abc/)).toBeNull();
  });
  it('is the kit band (#755): crumbs, avatar leading, name as the h1, role as detail, kit pills', async () => {
    const { container } = render(<Account />);
    const h1 = await heroName();
    const band = h1.closest('header') as HTMLElement;
    expect(band).toHaveClass('den-heading', 'account__hero');
    // One band, no page title above it, no second hero box under it.
    expect(container.querySelectorAll('.den-heading')).toHaveLength(1);
    expect(screen.queryByText('account.')).toBeNull();
    // The mock's crumb trail where a list screen puts its kicker.
    const crumbs = within(band).getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(within(crumbs).getByText('User profile')).toHaveAttribute('aria-current', 'page');
    expect(band.querySelector('.den-heading-kicker')).toBeNull();
    // The avatar sits in the leading slot, before the title block.
    expect(band.querySelector('.den-heading-leading [role="img"]')).toHaveAccessibleName('Auntie Nora');
    expect(band.querySelector('.den-heading-detail')).toHaveTextContent('Head of Care · Operator (full admin)');
    expect(band.querySelector('.den-heading-extra .account__heroEmail')).toHaveTextContent('auntie@tribetails.com');
    // Kit pills in the mock's tones: .tag orange, .tag.sole purple. No uid pill (#1950).
    const pills = within(band.querySelector('.den-heading-badges') as HTMLElement).getAllByText(/./, {
      selector: '.den-statuspill',
    });
    expect(pills.map((el) => [el.textContent, el.getAttribute('data-tone')])).toEqual([
      ['Active', 'orange'],
      ['Sole admin', 'purple'],
    ]);
    expect(container.querySelector('.account__badge')).toBeNull();
    // The two actions: the camera tile and the primary Save, in the trailing slot.
    const actions = band.querySelector('.den-heading-trailing') as HTMLElement;
    expect(within(actions).getByRole('button', { name: 'Change photo' })).toHaveClass('auntie-icon-btn');
    expect(within(actions).getByRole('button', { name: 'Save profile' })).toBeDisabled();
  });
  it('draws the band from the Auth user while the profile read is in flight', () => {
    getUserProfile.mockReturnValue(new Promise(() => {}));
    render(<Account />);
    // No document yet, so no display name: the email's local part stands in,
    // the photo picker waits for a document to write to, and Save has nothing.
    expect(screen.getByText('auntie', { selector: '.den-heading-title' })).toBeInTheDocument();
    expect(photoInput()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    expect(screen.getByText('Loading your profile…')).toBeInTheDocument();
  });

  it('badges the operator Sole admin when the admin list holds exactly one', async () => {
    render(<Account />);
    expect(await screen.findByText('Sole admin')).toBeInTheDocument();
    expect(listBusinessAdmins).toHaveBeenCalledTimes(1);
  });

  it('shows no Sole admin badge when a second admin is on the roster', async () => {
    listBusinessAdmins.mockResolvedValue(roster([admin('op-1-abcdefghij'), admin('op-2')]));
    render(<Account />);
    await heroName();
    expect(screen.queryByText('Sole admin')).toBeNull();
  });

  it('claims nothing about sole admin when the roster cannot be read', async () => {
    listBusinessAdmins.mockRejectedValue(new Error('permission-denied'));
    render(<Account />);
    await heroName();
    expect(screen.queryByText('Sole admin')).toBeNull();
    // The rest of the hero is unaffected: an unread roster is not a dead screen.
    expect(screen.getByText('auntie@tribetails.com')).toBeInTheDocument();
  });
});

describe('Account profile: inline editing', () => {
  it('renders First name and Last name as separate editable fields', async () => {
    render(<Account />);
    await heroName();
    expect(screen.getByLabelText('First name')).toHaveValue('Nora');
    expect(screen.getByLabelText('Last name')).toHaveValue('Brooks');
    // The old combined read-only "Full name" row is gone.
    expect(screen.queryByText('Full name')).toBeNull();
  });
  it('lays the fields out as the mock does: two pairs, the display name and the bio between', async () => {
    render(<Account />);
    await heroName();
    const fields = profilePanel().getByLabelText('First name').closest('.account__fields') as HTMLElement;
    const labels = [...fields.querySelectorAll('.account__label')].map((el) => el.textContent);
    expect(labels).toEqual(['First name', 'Last name', 'Display name', 'Phone', 'Title / Role', 'Bio']);
    expect(screen.getByLabelText('First name').closest('.account__frow')).toBe(
      screen.getByLabelText('Last name').closest('.account__frow'),
    );
    expect(screen.getByLabelText('Bio')).toHaveAttribute('placeholder', 'A short note for your team.');
  });

  it('keeps Save profile disabled until something actually changes', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const save = screen.getByRole('button', { name: 'Save profile' });
    expect(save).toBeDisabled();

    await user.clear(screen.getByLabelText('Last name'));
    await user.type(screen.getByLabelText('Last name'), 'Brooks-Hale');
    expect(save).toBeEnabled();
  });

  it('writes the edited fields on Save, then re-reads the document', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.clear(screen.getByLabelText('First name'));
    await user.type(screen.getByLabelText('First name'), 'Nora Jean');
    await user.clear(screen.getByLabelText('Title / Role'));
    await user.type(screen.getByLabelText('Title / Role'), 'Owner');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(saveUserProfile).toHaveBeenCalledWith('op-1-abcdefghij', {
      displayName: 'Auntie Nora',
      firstName: 'Nora Jean',
      lastName: 'Brooks',
      phone: '555-0100',
      title: 'Owner',
      bio: 'Loves dogs.',
    });
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
    // The screen reports the document, so it re-reads rather than trusting the form.
    expect(getUserProfile).toHaveBeenCalledTimes(2);
  });

  it('refuses a blank display name and says so beside the field', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.clear(screen.getByLabelText('Display name'));
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByText("Display name can't be blank.")).toBeInTheDocument();
    expect(saveUserProfile).not.toHaveBeenCalled();
  });

  it('keeps the typed edits and says why when the save is rejected', async () => {
    saveUserProfile.mockRejectedValueOnce(new Error('permission-denied'));
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.clear(profilePanel().getByLabelText('Phone'));
    await user.type(profilePanel().getByLabelText('Phone'), '555-0111');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByText(/Could not save: permission-denied/)).toBeInTheDocument();
    expect(profilePanel().getByLabelText('Phone')).toHaveValue('555-0111');
    // #2287: the owner's save is still the direct write.
    expect(saveMyStaffProfile).not.toHaveBeenCalled();
  });
  it('#2287: a database refusal on Save reads as a sentence, never the database message', async () => {
    saveUserProfile.mockRejectedValueOnce(
      Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
    );
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.clear(profilePanel().getByLabelText('Phone'));
    await user.type(profilePanel().getByLabelText('Phone'), '555-0111');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(
      await screen.findByText('Could not save: Your account is not allowed to do this.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/insufficient permissions/i)).toBeNull();
  });
  it('#2287: a database refusal on the profile read reads as a sentence too', async () => {
    getUserProfile.mockReset().mockRejectedValue(
      Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
    );
    render(<Account />);
    expect(
      await screen.findByText("Couldn't read your profile: Your account is not allowed to do this."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/insufficient permissions/i)).toBeNull();
  });

  it('surfaces a profile read error fail-loud (never a blank/fabricated card)', async () => {
    getUserProfile.mockRejectedValueOnce(new Error('permission-denied'));
    render(<Account />);
    expect(await screen.findByText(/couldn.t read your profile/i)).toBeInTheDocument();
    expect(screen.getByText(/permission-denied/i)).toBeInTheDocument();
  });

  it('warns rather than crashing when no operator is signed in', () => {
    useAuth.mockReturnValue({ status: 'signedOut' });
    render(<Account />);
    expect(screen.getByText(/not signed in/i)).toBeInTheDocument();
  });
});

describe('Account columns', () => {
  it('stacks the panels in the mock order: Profile and Business profile left, Notifications and Security right', async () => {
    const { container } = render(<Account />);
    await heroName();
    await screen.findByText('Business profile');
    const cols = container.querySelectorAll('.account__col');
    expect(cols).toHaveLength(2);
    const titles = (col: Element) =>
      [...col.querySelectorAll('.den-panel-title')].map((el) => el.textContent);
    expect(titles(cols[0] as Element)).toEqual(['Profile', 'Business profile']);
    expect(titles(cols[1] as Element)).toEqual(['Notifications', 'Security']);
  });
  it('leads every notification row and every security row with an icon tile', async () => {
    render(<Account />);
    await heroName();
    await screen.findByRole('switch', { name: 'Email notifications' });
    for (const name of ['Email notifications', 'SMS notifications', 'Push notifications']) {
      const row = screen.getByRole('switch', { name }).closest('.account__toggleRow') as HTMLElement;
      expect(row.firstElementChild).toHaveClass('icon-tile');
    }
    for (const title of ['Change password', 'Sign out']) {
      const row = screen
        .getByText(title, { selector: '.security__rowTitle' })
        .closest('.security__row') as HTMLElement;
      expect(row.firstElementChild).toHaveClass('icon-tile');
    }
  });
});
describe('Account business profile', () => {
  it('renders the same field list the Settings business profile uses, and saves it', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const panel = (await screen.findByText('Business profile')).closest('section');
    expect(panel).not.toBeNull();
    const g = within(panel as HTMLElement);
    expect(g.getByLabelText('Business name')).toHaveValue('Tribe Tails Pet Care');
    expect(g.getByLabelText('Address')).toHaveValue('100 Creekside Ln');
    // Its own Save, separate from the hero's (the mock draws both).
    await user.clear(g.getByLabelText('Phone'));
    await user.type(g.getByLabelText('Phone'), '512-555-0122');
    await user.click(g.getByRole('button', { name: 'Save' }));

    expect(saveBusinessSettings).toHaveBeenCalledWith(
      expect.objectContaining({ businessPhone: '512-555-0122' }),
    );
    expect(saveUserProfile).not.toHaveBeenCalled();
  });

  it('carries the privacy policy link (#1410) and refuses to save one that is not https', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const panel = (await screen.findByText('Business profile')).closest('section') as HTMLElement;
    const g = within(panel);
    const link = g.getByLabelText('Privacy policy link');
    expect(link).toHaveValue('');
    await user.type(link, 'http://example.com/privacy');
    expect(g.getByRole('alert')).toHaveTextContent('Enter a full https:// link.');
    expect(g.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.clear(link);
    await user.type(link, 'https://example.com/privacy');
    expect(g.queryByRole('alert')).toBeNull();
    await user.click(g.getByRole('button', { name: 'Save' }));
    expect(saveBusinessSettings).toHaveBeenCalledWith(
      expect.objectContaining({ privacyPolicyUrl: 'https://example.com/privacy' }),
    );
  });

  it('refuses to save a blank business name (#1409) and says why beside the field', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const panel = (await screen.findByText('Business profile')).closest('section') as HTMLElement;
    const g = within(panel);
    const name = g.getByLabelText('Business name');
    expect(name).toHaveAttribute('aria-required', 'true');
    expect(g.queryByRole('alert')).toBeNull();

    await user.clear(name);
    expect(g.getByRole('alert')).toHaveTextContent('Enter the business name.');
    expect(g.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(g.getByRole('button', { name: 'Save' }));
    expect(saveBusinessSettings).not.toHaveBeenCalled();

    await user.type(name, 'Sunny Paws');
    expect(g.queryByRole('alert')).toBeNull();
    await user.click(g.getByRole('button', { name: 'Save' }));
    expect(saveBusinessSettings).toHaveBeenCalledWith(expect.objectContaining({ businessName: 'Sunny Paws' }));
  });

  it('keeps an in-progress business edit through a hero profile save', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const panel = (await screen.findByText('Business profile')).closest('section') as HTMLElement;
    const g = within(panel);
    await user.clear(g.getByLabelText('Phone'));
    await user.type(g.getByLabelText('Phone'), '512-555-0133');
    // The hero Save re-reads the profile. That must not unmount the sibling
    // panels and throw away what the operator typed in this one.
    await user.clear(screen.getByLabelText('Display name'));
    await user.type(screen.getByLabelText('Display name'), 'Auntie N');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    await screen.findByText('Profile saved.');
    expect(g.getByLabelText('Phone')).toHaveValue('512-555-0133');
    expect(saveBusinessSettings).not.toHaveBeenCalled();
    // And the sibling loads did not run again.
    expect(listBusinessAdmins).toHaveBeenCalledTimes(1);
    expect(getBusinessSettings).toHaveBeenCalledTimes(1);
    expect(getNotificationMatrix).toHaveBeenCalledTimes(1);
  });
  it('leaves the hero and the profile column working when business settings fail to load', async () => {
    getBusinessSettings.mockRejectedValue(new Error('permission-denied'));
    render(<Account />);
    await heroName();
    expect(await screen.findByText(/couldn.t load business settings/i)).toBeInTheDocument();
    expect(screen.getByLabelText('First name')).toHaveValue('Nora');
  });
});

describe('Account notifications', () => {
  /**
   * #2182: an Auntie's panel draws from her own options (staff rows only), so
   * it loads, and a flip saves to her own prefs. Which callable serves that
   * matrix is pinned in api/myNotificationsSeat.test.ts.
   */
  it("an Auntie's panel loads her staff rows and saves a flip to her own prefs", async () => {
    const staffRow = { ...catalogEntry('schedule.upcoming.digest'), audience: 'staff', audiences: new Set([STREAM_STAFF]) };
    getNotificationMatrix.mockResolvedValue({ ...matrix(), catalog: [staffRow], businessAdminCount: null });
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.click(await screen.findByRole('switch', { name: 'SMS notifications' }));
    expect(saveMyAdminNotificationPrefs).toHaveBeenCalledWith({
      byKey: { 'schedule.upcoming.digest': { sms: true } },
      byCategory: {},
      marketingOptIn: {},
    });
  });

  it('shows one switch per channel, off where the operator receives nothing', async () => {
    render(<Account />);
    await heroName();
    // The catalog default: email on, sms and push off.
    expect(await screen.findByRole('switch', { name: 'Email notifications' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'SMS notifications' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked();
  });

  it('writes the flipped channel to the same prefs store /my-notifications edits', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.click(await screen.findByRole('switch', { name: 'SMS notifications' }));

    expect(saveMyAdminNotificationPrefs).toHaveBeenCalledWith({
      byKey: { 'booking.confirmed': { sms: true } },
      byCategory: {},
      marketingOptIn: {},
    });
    expect(screen.getByRole('switch', { name: 'SMS notifications' })).toBeChecked();
  });

  it('leaves the switch where it was and says why when the save fails', async () => {
    saveMyAdminNotificationPrefs.mockRejectedValueOnce(new Error('callable unavailable'));
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.click(await screen.findByRole('switch', { name: 'Push notifications' }));

    expect(await screen.findByText('callable unavailable')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Push notifications' })).not.toBeChecked();
  });

  it('keeps the link to the full notification settings page', async () => {
    render(<Account />);
    await heroName();
    expect(screen.getByText('Open my notification settings')).toBeInTheDocument();
    // Unwired (a bare <Account />) it stays a static span, never a dead button.
    expect(screen.queryByRole('button', { name: /open my notification settings/i })).toBeNull();
  });
});

describe('Account security and meta block', () => {
  it('carries the Security panel: the operator can reach a password reset from here', async () => {
    render(<Account />);
    await heroName();
    expect(screen.getByRole('button', { name: 'Send reset email' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /login email/i })).toBeInTheDocument();
  });

  it('keeps the Access and Activity facts the mock did not draw', async () => {
    render(<Account />);
    await heroName();
    expect(screen.getByText('Operator (full admin)')).toBeInTheDocument();
    expect(screen.getByText('Email and password')).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();
    // The signed-in account's stored id is not one of them (#1950).
    expect(screen.queryByText('User ID')).toBeNull();
    expect(screen.queryByText('op-1-abcdefghij')).toBeNull();
    // authDateLabel renders in the operator's own wall-clock zone, so assert
    // the day rather than a fixed hour.
    expect(screen.getByText(/^Jul 16, 2026,/)).toBeInTheDocument();
  });

  it('shows the sandbox tribe for a test admin', async () => {
    useRouteContext.mockReturnValue({ access: { status: 'testAdmin', testTribeId: '0I' } });
    render(<Account />);
    await heroName();
    expect(screen.getByText('Test admin (sandbox)')).toBeInTheDocument();
    expect(screen.getByText('0I')).toBeInTheDocument();
  });
});

/**
 * #2163, operator ruling 2026-11-13: an Auntie never sees business settings.
 * Her own Account page stays, without the Business profile panel (whose read
 * the rules refuse her, which left an error box on her page) and without a
 * crumb into Settings, a screen she cannot open.
 */
describe('Account offline with a sign-in that cannot be renewed (#2319)', () => {
  function tokenUser(claims: Record<string, unknown>) {
    const payload = btoa(JSON.stringify(claims)).replace(/=+$/, '');
    return { toJSON: () => ({ stsTokenManager: { accessToken: `h.${payload}.s` } }) };
  }

  it('sends an Auntie\'s Save the server\'s way, never as a queued write the rules would drop', async () => {
    useRouteContext.mockReturnValue({ access: null });
    useAuth.mockReturnValue(signedIn(tokenUser({ staffRole: 'auntie' })));
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const p = profilePanel();
    await user.clear(p.getByLabelText('Bio'));
    await user.type(p.getByLabelText('Bio'), 'Walks at dawn.');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(saveMyStaffProfile).toHaveBeenCalledTimes(1));
    expect(saveUserProfile).not.toHaveBeenCalled();
  });

  it('keeps the owner\'s queued direct write', async () => {
    useRouteContext.mockReturnValue({ access: null });
    useAuth.mockReturnValue(signedIn(tokenUser({ admin: true })));
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const p = profilePanel();
    await user.clear(p.getByLabelText('Bio'));
    await user.type(p.getByLabelText('Bio'), 'Walks at dawn.');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(saveUserProfile).toHaveBeenCalledTimes(1));
    expect(saveMyStaffProfile).not.toHaveBeenCalled();
  });
});

describe('Account for an Auntie (#2163)', () => {
  beforeEach(() => {
    useRouteContext.mockReturnValue({ access: { status: 'caretaker' } });
  });

  it('renders her page with no business profile panel and no business settings read', async () => {
    const { container } = render(<Account />);
    expect(await heroName()).toBeInTheDocument();
    await screen.findByRole('switch', { name: 'Email notifications' });
    expect(screen.getByText('Auntie (caretaker)')).toBeInTheDocument();
    const cols = container.querySelectorAll('.account__col');
    const titles = (col: Element) =>
      [...col.querySelectorAll('.den-panel-title')].map((el) => el.textContent);
    expect(titles(cols[0] as Element)).toEqual(['Profile']);
    expect(titles(cols[1] as Element)).toEqual(['Notifications', 'Security']);
    expect(screen.queryByText('Business profile')).toBeNull();
    expect(getBusinessSettings).not.toHaveBeenCalled();
    expect(saveBusinessSettings).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gives her no Settings crumb, and makes no business-admin roster read', async () => {
    render(<Account />);
    const band = (await heroName()).closest('header') as HTMLElement;
    const crumbs = within(band).getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).queryByRole('link')).toBeNull();
    expect(within(crumbs).queryByText('Settings')).toBeNull();
    expect(within(crumbs).getByText('User profile')).toBeInTheDocument();
    expect(listBusinessAdmins).not.toHaveBeenCalled();
    expect(screen.queryByText('Sole admin')).toBeNull();
  });

  // The #812 offline entry (`access` null) is not the Auntie: claims unread,
  // so the owner on a bad network keeps the panel and the Settings crumb.
  it('keeps the business profile panel and the Settings crumb when access is null', async () => {
    useRouteContext.mockReturnValue({ access: null });
    render(<Account />);
    const band = (await heroName()).closest('header') as HTMLElement;
    const crumbs = within(band).getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    expect(await screen.findByText('Business profile')).toBeInTheDocument();
    expect(listBusinessAdmins).toHaveBeenCalled();
  });

  // #2287: the rules refuse her a browser write to her own record, so her Save
  // goes through the server, which takes her uid from her sign-in.
  it('saves her own profile through the server, with no uid and no browser write', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const p = profilePanel();
    await user.clear(p.getByLabelText('Title / Role'));
    await user.type(p.getByLabelText('Title / Role'), 'Auntie');
    await user.clear(p.getByLabelText('Phone'));
    await user.type(p.getByLabelText('Phone'), '555-0111');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(saveMyStaffProfile).toHaveBeenCalledTimes(1);
    expect(saveMyStaffProfile).toHaveBeenCalledWith({
      displayName: 'Auntie Nora',
      firstName: 'Nora',
      lastName: 'Brooks',
      phone: '555-0111',
      title: 'Auntie',
      bio: 'Loves dogs.',
    });
    expect(saveUserProfile).not.toHaveBeenCalled();
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
    expect(getUserProfile).toHaveBeenCalledTimes(2);
  });
  it('shows Saving on the button and locks the fields while her save is in flight', async () => {
    let finish: () => void = () => {};
    saveMyStaffProfile.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const p = profilePanel();
    await user.clear(p.getByLabelText('Bio'));
    await user.type(p.getByLabelText('Bio'), 'Walks at dawn.');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    const busy = await screen.findByRole('button', { name: 'Saving…' });
    expect(busy).toBeDisabled();
    expect(p.getByLabelText('Bio')).toBeDisabled();
    finish();
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
    expect(saveMyStaffProfile).toHaveBeenCalledTimes(1);
  });
  it('keeps her edits and shows the server sentence when her save is refused', async () => {
    saveMyStaffProfile.mockRejectedValueOnce(new Error('Bio can be at most 2,000 characters.'));
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    const p = profilePanel();
    await user.clear(p.getByLabelText('Bio'));
    await user.type(p.getByLabelText('Bio'), 'Too long, says the server.');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(
      await screen.findByText('Could not save: Bio can be at most 2,000 characters.'),
    ).toBeInTheDocument();
    expect(p.getByLabelText('Bio')).toHaveValue('Too long, says the server.');
    expect(screen.queryByText('Profile saved.')).toBeNull();
    expect(getUserProfile).toHaveBeenCalledTimes(1);
  });
  it('does not send a blank display name to the server', async () => {
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.clear(screen.getByLabelText('Display name'));
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText("Display name can't be blank.")).toBeInTheDocument();
    expect(saveMyStaffProfile).not.toHaveBeenCalled();
  });
  it('changes her photo through the server path, then re-reads her profile', async () => {
    uploadMyStaffPhoto.mockResolvedValue('https://res.cloudinary.com/demo/new.jpg');
    getUserProfile
      .mockResolvedValueOnce(profile())
      .mockResolvedValueOnce(profile({ photoUrl: 'https://res.cloudinary.com/demo/new.jpg' }));
    render(<Account />);
    await heroName();
    await userEvent.upload(
      photoInput(),
      new File([new Uint8Array([137, 80, 78, 71])], 'me.png', { type: 'image/png' }),
    );
    expect(uploadMyStaffPhoto).toHaveBeenCalledWith('op-1-abcdefghij', expect.any(File), expect.any(Function));
    expect(uploadUserPhoto).not.toHaveBeenCalled();
    expect(await screen.findByRole('img', { name: 'Auntie Nora' })).toHaveAttribute(
      'src',
      'https://res.cloudinary.com/demo/new.jpg',
    );
  });
  it('names the stage while her photo is saving, and says why in a sentence when it is refused', async () => {
    let fail: (err: Error) => void = () => {};
    uploadMyStaffPhoto.mockImplementation(
      (_uid: string, _file: File, onStage: (s: string) => void) =>
        new Promise<string>((_resolve, reject) => {
          onStage('saving');
          fail = reject;
        }),
    );
    render(<Account />);
    await heroName();
    await userEvent.upload(
      photoInput(),
      new File([new Uint8Array([137, 80, 78, 71])], 'me.png', { type: 'image/png' }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Saving…');
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeDisabled();
    fail(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
    expect(await screen.findByText('Your account is not allowed to do this.')).toBeInTheDocument();
    expect(screen.queryByText(/insufficient permissions/i)).toBeNull();
    expect(getUserProfile).toHaveBeenCalledTimes(1);
  });
});

/**
 * The routed wrapper. It exists so the notification control's navigation is a
 * plain unit test instead of a full router mount: router.tsx registers THIS as
 * the /account component, so a regression that unwires the prop fails here.
 */
describe('AccountRouteView', () => {
  it('renders the notifications control as a real button, not the dead static span', async () => {
    render(<AccountRouteView />);
    await heroName();
    expect(
      screen.getByRole('button', { name: /open my notification settings/i }),
    ).toBeInTheDocument();
  });

  it('navigates to /my-notifications when that button is clicked', async () => {
    const user = userEvent.setup();
    render(<AccountRouteView />);
    await heroName();
    await user.click(screen.getByRole('button', { name: /open my notification settings/i }));
    expect(navigate).toHaveBeenCalledWith({ to: '/my-notifications' });
  });
});

describe('Account screen: profile photo', () => {
  function pngFile(): File {
    return new File([new Uint8Array([137, 80, 78, 71])], 'me.png', { type: 'image/png' });
  }
  it('offers a Change photo control that opens an image-only file picker', async () => {
    render(<Account />);
    await heroName();
    const input = photoInput() as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.accept).toBe('image/*');
  });
  it('uploads the picked file for the signed-in uid, then re-reads the profile', async () => {
    uploadUserPhoto.mockResolvedValue('https://res.cloudinary.com/demo/new.jpg');
    getUserProfile
      .mockResolvedValueOnce(profile())
      .mockResolvedValueOnce(profile({ photoUrl: 'https://res.cloudinary.com/demo/new.jpg' }));
    render(<Account />);
    await heroName();
    await userEvent.upload(photoInput(), pngFile());
    expect(uploadUserPhoto).toHaveBeenCalledWith(
      'op-1-abcdefghij',
      expect.any(File),
      expect.any(Function),
    );
    // #2287: the owner's photo path is unchanged.
    expect(uploadMyStaffPhoto).not.toHaveBeenCalled();
    // The screen shows what Firestore now holds, not what the upload returned.
    expect(getUserProfile).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('img', { name: 'Auntie Nora' })).toHaveAttribute(
      'src',
      'https://res.cloudinary.com/demo/new.jpg',
    );
  });
  it('keeps a half-typed edit through the re-read a photo upload triggers', async () => {
    uploadUserPhoto.mockResolvedValue('https://res.cloudinary.com/demo/new.jpg');
    const user = userEvent.setup();
    render(<Account />);
    await heroName();
    await user.clear(screen.getByLabelText('Bio'));
    await user.type(screen.getByLabelText('Bio'), 'Half a sentence');
    await userEvent.upload(photoInput(), pngFile());
    expect(await screen.findByLabelText('Bio')).toHaveValue('Half a sentence');
  });
  it('keeps the old photo and says why when the upload fails', async () => {
    uploadUserPhoto.mockRejectedValue(new Error('Cloudinary upload failed (HTTP 500)'));
    getUserProfile.mockResolvedValue(
      profile({ photoUrl: 'https://res.cloudinary.com/demo/old.jpg' }),
    );
    render(<Account />);
    await screen.findByRole('img', { name: 'Auntie Nora' });
    await userEvent.upload(photoInput(), pngFile());
    expect(await screen.findByText('Cloudinary upload failed (HTTP 500)')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Auntie Nora' })).toHaveAttribute(
      'src',
      'https://res.cloudinary.com/demo/old.jpg',
    );
    expect(getUserProfile).toHaveBeenCalledTimes(1);
  });
  it('disables the picker and names the stage while an upload is in flight', async () => {
    let finish: (url: string) => void = () => {};
    uploadUserPhoto.mockImplementation(
      (_uid: string, _file: File, onStage: (s: string) => void) =>
        new Promise<string>((resolve) => {
          onStage('uploading');
          finish = resolve;
        }),
    );
    render(<Account />);
    await heroName();
    await userEvent.upload(photoInput(), pngFile());
    expect(photoInput()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Uploading…');
    finish('https://res.cloudinary.com/demo/new.jpg');
    await screen.findByRole('button', { name: 'Change photo' });
    expect(await screen.findByLabelText('Change photo', { selector: 'input' })).toBeEnabled();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

// #1593: the Account copy of the business profile runs the same checks, has
// a Cancel beside Save, and shows a server refusal beside its field.
describe('Account business profile #1593', () => {
  async function businessPanel() {
    render(<Account />);
    await heroName();
    const panel = (await screen.findByText('Business profile')).closest('section') as HTMLElement;
    return within(panel);
  }

  it('refuses a bad email and phone beside each field, and Save stays off until both are fixed', async () => {
    const user = userEvent.setup();
    const g = await businessPanel();
    const email = g.getByLabelText('Email');
    const phone = g.getByLabelText('Phone');
    await user.clear(email);
    await user.type(email, 'hello at tribetails');
    await user.clear(phone);
    await user.type(phone, '555-0199');
    expect(email).toHaveAccessibleErrorMessage('Enter an email like name@example.com, or leave it blank.');
    expect(phone).toHaveAccessibleErrorMessage('Enter a 10-digit phone number, or leave it blank.');
    expect(g.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.clear(email);
    await user.type(email, 'hello@tribetails.com');
    await user.clear(phone);
    await user.type(phone, '(512) 555-0199');
    expect(g.queryByRole('alert')).toBeNull();
    await user.click(g.getByRole('button', { name: 'Save' }));
    // The email is back at its stored value, so only the phone travels (#1783).
    expect(saveBusinessSettings).toHaveBeenCalledWith({ businessPhone: '(512) 555-0199' });
  });

  it('Cancel puts the saved values back, and is off until something changes', async () => {
    const user = userEvent.setup();
    const g = await businessPanel();
    const cancel = g.getByRole('button', { name: 'Cancel' });
    expect(cancel).toBeDisabled();
    await user.clear(g.getByLabelText('Address'));
    await user.type(g.getByLabelText('Address'), '1 Elsewhere Rd');
    expect(cancel).toBeEnabled();
    await user.click(cancel);
    expect(g.getByLabelText('Address')).toHaveValue('100 Creekside Ln');
    expect(g.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(saveBusinessSettings).not.toHaveBeenCalled();
  });

  it('shows the server refusal sentence beside the field it names', async () => {
    const user = userEvent.setup();
    saveBusinessSettings.mockRejectedValueOnce(
      Object.assign(new Error('Enter an email like name@example.com, or leave it blank.'), {
        details: {
          code: 'settings_refused',
          field: 'businessEmail',
          refusals: [{ field: 'businessEmail', message: 'Enter an email like name@example.com, or leave it blank.' }],
        },
      }),
    );
    const g = await businessPanel();
    await user.clear(g.getByLabelText('Address'));
    await user.type(g.getByLabelText('Address'), '1 Elsewhere Rd');
    await user.click(g.getByRole('button', { name: 'Save' }));
    expect(await g.findByText('Enter an email like name@example.com, or leave it blank.')).toBeInTheDocument();
    expect(g.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(g.queryByText('Save failed')).toBeNull();
  });

  it('shows any other failure in the panel banner', async () => {
    const user = userEvent.setup();
    saveBusinessSettings.mockRejectedValueOnce(new Error('You are offline. Nothing was sent.'));
    const g = await businessPanel();
    await user.clear(g.getByLabelText('Address'));
    await user.type(g.getByLabelText('Address'), '1 Elsewhere Rd');
    await user.click(g.getByRole('button', { name: 'Save' }));
    expect(await g.findByText('You are offline. Nothing was sent.')).toBeInTheDocument();
    expect(g.getByText('Save failed')).toBeInTheDocument();
  });
});
