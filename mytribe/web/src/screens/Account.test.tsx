// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Account } from './Account';
import type { AccountDto, PaymentMethodDto } from '../api/accountApi';
import type { GetMyHomeResult } from '../api/types';
import { warmSave } from '../lib/warmSave';

/**
 * Covers the one thing this session changed: Account.tsx's avatar upload,
 * now delegated to the shared <SignedImageUpload> component instead of an
 * inline useMutation + hidden <input>. These assertions pin the
 * user-observable contract (same validation message, same signKinfolkAvatar
 * wiring, same "no confirm step — Cloudinary's secure_url IS the photoUrl
 * until Save Changes persists it") so a future SignedImageUpload change
 * can't silently break this screen.
 */

vi.mock('../components/PortalNav', () => ({
  PortalNav: () => null,
}));

// #538: the avatar in PortalNav no longer signs anyone out, it links to this
// screen instead, and Sign Out lives here on the sticky save bar. Real
// `lib/auth.ts` reaches Firebase and a live callable, which is #555's
// territory and no part of what this suite pins down; a spy in its place
// proves the button IS wired to sign-out without exercising that network path.
const signOutSpy = vi.fn();
const accessState = { isOperator: false };
const signOutState: { signingOut: boolean; error: string | null } = { signingOut: false, error: null };
vi.mock('../lib/auth', () => ({
  useSignOut: () => ({
    signOut: vi.fn(),
    signOutNow: signOutSpy,
    signingOut: signOutState.signingOut,
    error: signOutState.error,
  }),
}));

// `to` is carried into href, because a test that cannot see a link's
// destination cannot tell a working link from the inert span it replaced.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children?: ReactNode; to?: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}));

vi.mock('../lib/activeTribe', () => ({
  getActiveKinfolkId: () => 'kin-fam-1',
  useAccessState: () => ({ isOperator: accessState.isOperator }),
}));

const signKinfolkAvatar = vi.fn();

vi.mock('../api/accountApi', async () => {
  const actual = await vi.importActual<typeof import('../api/accountApi')>('../api/accountApi');
  return {
    ...actual,
    getMyAccount: vi.fn(),
    saveMyAccount: vi.fn(),
    getFormSchema: vi.fn().mockRejectedValue(new Error('not-found')),
    addSecondaryContact: vi.fn(),
    signKinfolkAvatar: () => signKinfolkAvatar(),
    getMyPaymentMethod: vi.fn(),
    createBillingSetupSession: vi.fn(),
    syncMyPaymentMethod: vi.fn(),
    removeMyPaymentMethod: vi.fn(),
  };
});

// #1465: `getMyKin` stays mocked only so the suite can assert it is never
// called; Account no longer reads the roster.
vi.mock('../api/portal', () => ({
  getMyHome: vi.fn(),
  getMyKin: vi.fn(),
}));

class FakeXHR {
  static instances: FakeXHR[] = [];
  status = 200;
  responseText = '';
  upload = { onprogress: null as ((e: ProgressEvent) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  open() {
    /* no-op */
  }

  send() {
    FakeXHR.instances.push(this);
  }

  respondSuccess(secureUrl: string) {
    this.status = 200;
    this.responseText = JSON.stringify({ secure_url: secureUrl });
    this.onload?.();
  }
}

const ACCOUNT: AccountDto = {
  uid: 'uid-1',
  email: 'kinfolk@example.com',
  displayName: 'Riley Kinfolk',
  phone: null,
  photoUrl: null,
  backupEmail: null,
  backupPhone: null,
  kinfolkIds: ['kin-fam-1'],
  hasPaymentMethod: false,
  updatedAtMs: null,
  impersonated: false,
};

const HOME: GetMyHomeResult = {
  kinfolkId: 'kin-fam-1',
  displayName: 'Riley Kinfolk',
  businessLogoUrl: '',
  businessName: 'Tribe Tails Pet Care',
  portal: {
    logoUrl: '',
    themeId: 'default',
    banner: { enabled: false, message: '', tone: 'info', dismissMode: 'session', id: 'banner' },
    home: [],
    chat: { enabled: false, awayMessage: '', hoursEnabled: false, hours: {}, maxMessageLength: 500, rateLimitPerHour: 5 },
  },
  bannerDismissedByUser: false,
  payMethods: [{ id: 'stripe', label: 'Pay with Credit Card', kind: 'checkout', url: null, instructions: null }],
};

async function renderAccount() {
  const accountApi = await import('../api/accountApi');
  const portalApi = await import('../api/portal');
  vi.mocked(accountApi.getMyAccount).mockResolvedValue(ACCOUNT);
  vi.mocked(portalApi.getMyHome).mockResolvedValue(HOME);

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <Account />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(result.getByText('Add your name to save.')).toBeTruthy());
  return result;
}
/**
 * Renders with the billing callables stubbed. Kept separate from
 * `renderAccount` so the avatar suite above keeps its untouched fixtures, and
 * so each billing test states the card state it is about.
 */
async function renderAccountWithBilling(overrides: {
  account?: Partial<AccountDto>;
  paymentMethod?: PaymentMethodDto | Error;
} = {}) {
  const accountApi = await import('../api/accountApi');
  const portalApi = await import('../api/portal');
  vi.mocked(accountApi.getMyAccount).mockResolvedValue({ ...ACCOUNT, ...overrides.account });
  vi.mocked(portalApi.getMyHome).mockResolvedValue(HOME);
  const pm = overrides.paymentMethod ?? { hasPaymentMethod: false, card: null, updatedAtMs: null };
  if (pm instanceof Error) {
    vi.mocked(accountApi.getMyPaymentMethod).mockRejectedValue(pm);
  } else {
    vi.mocked(accountApi.getMyPaymentMethod).mockResolvedValue(pm);
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <Account />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(result.getByText('Billing Details')).toBeTruthy());
  return result;
}

function getFileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error('file input not found');
  return input as HTMLInputElement;
}

beforeEach(() => {
  FakeXHR.instances = [];
  signKinfolkAvatar.mockReset();
  signOutSpy.mockReset();
  signOutState.signingOut = false;
  signOutState.error = null;
  vi.stubGlobal('XMLHttpRequest', FakeXHR as unknown as typeof XMLHttpRequest);
});

describe('Account avatar upload', () => {
  it('rejects an oversized photo with the same validateAvatarFile message, and never calls signKinfolkAvatar', async () => {
    const { container, findByText } = await renderAccount();
    const oversized = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' });

    await userEvent.upload(getFileInput(container), oversized);

    await findByText('Photos need to be 2MB or smaller.');
    expect(signKinfolkAvatar).not.toHaveBeenCalled();
    expect(FakeXHR.instances).toHaveLength(0);
  });

  it('rejects a disallowed file type with the same validateAvatarFile message', async () => {
    const { container, findByText } = await renderAccount();
    const badType = new File(['hi'], 'notes.pdf', { type: 'application/pdf' });

    // The native file picker's `accept` attribute would normally keep a
    // .pdf out of the selection dialog in the first place — this test
    // targets the defense-in-depth validate() check itself (the same path
    // a drag-drop, which ignores `accept` entirely, would hit), so it opts
    // out of user-event's default accept-filtering.
    await userEvent.setup({ applyAccept: false }).upload(getFileInput(container), badType);

    await findByText('Use a JPG, PNG, WebP, or GIF image.');
    expect(signKinfolkAvatar).not.toHaveBeenCalled();
  });

  it('uploads via signKinfolkAvatar and previews the returned secure_url directly (no confirm step)', async () => {
    signKinfolkAvatar.mockResolvedValue({
      cloudName: 'demo',
      apiKey: 'key',
      timestamp: 1700000000,
      signature: 'sig',
      folder: 'tribetails/kinfolks/uid-1/avatars',
      allowedFormats: 'jpg,png,webp,gif',
    });
    const { container } = await renderAccount();
    const file = new File(['bytes'], 'avatar.jpg', { type: 'image/jpeg' });

    await userEvent.upload(getFileInput(container), file);

    await waitFor(() => expect(FakeXHR.instances).toHaveLength(1));
    FakeXHR.instances[0]?.respondSuccess('https://res.cloudinary.com/demo/image/upload/v1/avatar.jpg');

    await waitFor(() => {
      const img = container.querySelector('img.siu-img') as HTMLImageElement | null;
      expect(img?.src).toBe('https://res.cloudinary.com/demo/image/upload/v1/avatar.jpg');
    });
  });

  it('surfaces "not available right now" when signKinfolkAvatar returns no cloudName', async () => {
    signKinfolkAvatar.mockResolvedValue({
      cloudName: '',
      apiKey: '',
      timestamp: 0,
      signature: '',
      folder: '',
      allowedFormats: '',
    });
    const { container, findByText } = await renderAccount();
    const file = new File(['bytes'], 'avatar.jpg', { type: 'image/jpeg' });

    await userEvent.upload(getFileInput(container), file);

    await findByText("Photo uploads aren't available right now. Try again later.");
    expect(FakeXHR.instances).toHaveLength(0);
  });
});
/**
 * #1018 item 3: `addSecondaryContact` used to send no email of its own, which
 * made "Invite sent." false. It now sends the real invite email
 * (mytribe/functions/src/portal/addSecondaryContact.ts, via
 * lib/inviteEmails.ts), so the confirmation says exactly that, naming the
 * address, and a failed send shows the server's own refusal rather than a
 * generic line. No claim link is ever shown here: the email is the delivery.
 */
describe('Account: secondary invite confirmation (#1018 item 3)', () => {
  it('says the invite was sent, and names the address', async () => {
    const user = userEvent.setup();
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.addSecondaryContact).mockResolvedValue({ inviteId: 'inv-1' });
    const { getByLabelText, getByRole, findByText, queryByText } = await renderAccount();

    await user.type(getByLabelText('Backup Email'), 'sam@example.com');
    await user.click(getByRole('button', { name: /Send Invite/ }));

    expect(await findByText('Invite sent to sam@example.com.')).toBeInTheDocument();
    expect(queryByText(/claim\?invite=/)).not.toBeInTheDocument();
  });

  it('names the lowercased address the server actually mails, even when typed in mixed case', async () => {
    const user = userEvent.setup();
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.addSecondaryContact).mockResolvedValue({ inviteId: 'inv-2' });
    const { getByLabelText, getByRole, findByText } = await renderAccount();

    await user.type(getByLabelText('Backup Email'), 'Sam@Example.COM');
    await user.click(getByRole('button', { name: /Send Invite/ }));

    expect(await findByText('Invite sent to sam@example.com.')).toBeInTheDocument();
  });

  it('shows the server\'s own refusal when the send fails, not a generic line', async () => {
    const user = userEvent.setup();
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.addSecondaryContact).mockRejectedValue(new Error('failed-precondition: already invited'));
    const { getByLabelText, getByRole, findByText, queryByText } = await renderAccount();

    await user.type(getByLabelText('Backup Email'), 'sam@example.com');
    await user.click(getByRole('button', { name: /Send Invite/ }));

    expect(await findByText(/Invite failed.*already invited/)).toBeInTheDocument();
    expect(queryByText(/Invite sent/)).not.toBeInTheDocument();
  });

  // #1277: Account › Recovery Contacts › Send Invite showed
  // "AUNTIE_OS_REVIEW_BASE_URL is not configured [400]" to the household.
  it('never shows a backend setting name: a config refusal reads as a plain line', async () => {
    const user = userEvent.setup();
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.addSecondaryContact).mockRejectedValue(new Error('CLAIM_LINK_BASE_URL is not configured [400]'));
    const { getByLabelText, getByRole, findByText, queryByText } = await renderAccount();
    await user.type(getByLabelText('Backup Email'), 'catch@hanasamku.com');
    await user.click(getByRole('button', { name: /Send Invite/ }));
    expect(await findByText("Invites can't be sent right now. It's been reported to Auntie.")).toBeInTheDocument();
    expect(queryByText(/CLAIM_LINK_BASE_URL|is not configured/)).not.toBeInTheDocument();
  });
});

// #1326: Account › Secondary Kinfolk with "bad-email" typed gave no reason.
describe('Account: invite email check (#1326)', () => {
  it('says why Send Invite is disabled for a bad backup email', async () => {
    const user = userEvent.setup();
    const { getByLabelText, getByRole, findByText, queryByText } = await renderAccount();
    expect(queryByText('Enter a valid email.')).not.toBeInTheDocument();
    await user.type(getByLabelText('Backup Email'), 'bad-email');
    expect(await findByText('Enter a valid email.')).toBeInTheDocument();
    expect(getByRole('button', { name: /Send Invite/ })).toBeDisabled();
    await user.clear(getByLabelText('Backup Email'));
    await user.type(getByLabelText('Backup Email'), 'catch@hanasamku.com');
    expect(queryByText('Enter a valid email.')).not.toBeInTheDocument();
    expect(getByRole('button', { name: /Send Invite/ })).toBeEnabled();
  });
});
/**
 * #1465 (the #1295 mobile map): Account keeps Profile, Secondary Kinfolk,
 * Billing Details and Sign out with its confirm step. The kin list went to the
 * roster Tribe owns, and "Message your Auntie" (once #401's sibling, a real
 * link to /messages) went with the Messages bar tab. Neither is drawn here.
 */
describe('Account: kin list and Messages link are gone (#1465)', () => {
  it('draws no "Your tribe" section, no kin rows and no The Kin link', async () => {
    const { queryByText, queryByRole, container } = await renderAccount();
    expect(queryByText('Your tribe')).toBeNull();
    expect(queryByRole('link', { name: 'The Kin' })).toBeNull();
    expect(container.querySelector('.kinrow')).toBeNull();
    expect(queryByText(/Loading your kin/i)).toBeNull();
  });

  it('never asks for the kin roster', async () => {
    const portalApi = await import('../api/portal');
    vi.mocked(portalApi.getMyKin).mockClear();
    await renderAccount();
    expect(portalApi.getMyKin).not.toHaveBeenCalled();
  });

  it('keeps the "Cared for by" card without the Message your Auntie link', async () => {
    const { container, queryByRole, queryByText } = await renderAccount();
    // The page footnote also reads "Cared for by", so look at the card itself.
    const label = Array.from(container.querySelectorAll('.sectlabel')).find((el) => el.textContent === 'Cared for by');
    expect(label).toBeTruthy();
    const card = label!.closest('section')!;
    expect(card.querySelector('.title')?.textContent).toBe('Tribe Tails Pet Care');
    expect(card.querySelector('a')).toBeNull();
    expect(queryByRole('link', { name: /message your auntie/i })).toBeNull();
    expect(queryByText(/message your auntie/i)).toBeNull();
  });

  it('carries no explanatory sentence under Secondary Kinfolk or Cared for by (#1476)', async () => {
    const { container, getByRole, queryByText } = await renderAccount();
    const sentence = 'A backup person we can reach if we cannot reach you during a KinCare session.';
    const sk = Array.from(container.querySelectorAll('.sectlabel'))
      .find((el) => el.textContent === 'Recovery Contacts')!
      .closest('section')!;
    // Not drawn in the card body; the info tip beside the title holds it.
    expect(queryByText(sentence)).toBeNull();
    expect(sk.querySelector('p.sub')).toBeNull();
    const tip = getByRole('button', { name: 'Who is Secondary Kinfolk' });
    expect(sk.querySelector('.title')!.contains(tip)).toBe(true);
    expect(tip.getAttribute('title')).toBe(sentence);
    fireEvent.click(tip);
    expect(getByRole('tooltip').textContent).toBe(sentence);
    const cared = Array.from(container.querySelectorAll('.sectlabel')).find((el) => el.textContent === 'Cared for by')!.closest('section')!;
    expect(cared.querySelector('p')).toBeNull();
    expect(queryByText(/care team can see your profile name/i)).toBeNull();
  });
  it('still shows Profile, Secondary Kinfolk, Billing Details and the Sign Out confirm step', async () => {
    const { getByText, getByRole, findByText } = await renderAccountWithBilling();
    expect(getByText('Profile')).toBeTruthy();
    expect(getByText('Secondary Kinfolk')).toBeTruthy();
    expect(getByText('Billing Details')).toBeTruthy();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    await findByText('Sign out everywhere?');
    expect(getByRole('button', { name: 'Yes, sign out' })).toBeTruthy();
    expect(signOutSpy).not.toHaveBeenCalled();
  });
});
/**
 * Billing Details card management (#399 item 3).
 *
 * The bug this replaces: "Manage" was a <span class="navlink-inert"> with a
 * "Coming soon" title, so a household could never add or change a card. Each
 * test below names the state it asserts by its state carrier (the panel's
 * testid, the button label), not by `toBeVisible`, which passes on collapsed
 * content in jsdom.
 */
describe('Account billing management', () => {
  beforeEach(async () => {
    window.history.replaceState({}, '', '/account');
    // Call counts, not stubs: each test sets its own resolved values inside
    // renderAccountWithBilling, which runs after this hook.
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.getMyPaymentMethod).mockClear();
    vi.mocked(accountApi.createBillingSetupSession).mockClear();
    vi.mocked(accountApi.syncMyPaymentMethod).mockClear();
    vi.mocked(accountApi.removeMyPaymentMethod).mockClear();
  });
  it('opens the manage panel and offers to add a card when none is on file', async () => {
    const { getByRole, queryByTestId, findByTestId } = await renderAccountWithBilling();
    expect(queryByTestId('billing-manage')).toBeNull();
    await userEvent.click(getByRole('button', { name: 'Manage' }));
    await findByTestId('billing-manage');
    expect(getByRole('button', { name: 'Add a card' })).toBeTruthy();
    expect(queryByTestId('billing-manage')?.textContent).toContain('Nothing is charged when you save it.');
  });
  it('shows the card on file and offers to replace or remove it', async () => {
    const { getByRole, findByText } = await renderAccountWithBilling({
      account: { hasPaymentMethod: true },
      paymentMethod: {
        hasPaymentMethod: true,
        card: { brand: 'visa', last4: '4242', expMonth: 4, expYear: 2030 },
        updatedAtMs: 1_700_000_000_000,
      },
    });
    await findByText('Visa •••• 4242 · exp 04/2030');
    await userEvent.click(getByRole('button', { name: 'Manage' }));
    expect(getByRole('button', { name: 'Replace card' })).toBeTruthy();
    expect(getByRole('button', { name: 'Remove card' })).toBeTruthy();
  });
  it('asks the server for a Checkout link that returns to this screen', async () => {
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.createBillingSetupSession).mockResolvedValue({
      checkoutUrl: 'https://checkout.stripe.com/setup',
      sessionId: 'cs_setup_1',
    });
    const { getByRole, findByTestId } = await renderAccountWithBilling();
    await userEvent.click(getByRole('button', { name: 'Manage' }));
    await findByTestId('billing-manage');
    await userEvent.click(getByRole('button', { name: 'Add a card' }));
    await waitFor(() => expect(accountApi.createBillingSetupSession).toHaveBeenCalled());
    const call = vi.mocked(accountApi.createBillingSetupSession).mock.calls[0];
    if (!call) throw new Error('createBillingSetupSession was not called');
    const [successUrl, cancelUrl, kinfolkId] = call;
    expect(successUrl).toContain('?billing=saved');
    expect(cancelUrl).not.toContain('billing=saved');
    expect(kinfolkId).toBe('kin-fam-1');
  });
  it('reports a Checkout failure in words the household can act on', async () => {
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.createBillingSetupSession).mockRejectedValue(
      Object.assign(new Error('permission-denied'), { code: 'functions/permission-denied' }),
    );
    const { getByRole, findByText, findByTestId } = await renderAccountWithBilling();
    await userEvent.click(getByRole('button', { name: 'Manage' }));
    await findByTestId('billing-manage');
    await userEvent.click(getByRole('button', { name: 'Add a card' }));
    await findByText('You need billing access to manage billing. Your primary kinfolk can give it to you.');
  });
  it('takes two clicks to remove a card, and says what removal does not do', async () => {
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.removeMyPaymentMethod).mockResolvedValue({ ok: true, alreadyEmpty: false });
    const { getByRole, findByText } = await renderAccountWithBilling({
      account: { hasPaymentMethod: true },
      paymentMethod: {
        hasPaymentMethod: true,
        card: { brand: 'visa', last4: '4242', expMonth: 4, expYear: 2030 },
        updatedAtMs: null,
      },
    });
    await userEvent.click(getByRole('button', { name: 'Manage' }));
    await userEvent.click(getByRole('button', { name: 'Remove card' }));
    expect(accountApi.removeMyPaymentMethod).not.toHaveBeenCalled();
    await findByText(/leaves any unpaid invoices exactly as they are/);
    await userEvent.click(getByRole('button', { name: 'Yes, take it off' }));
    await waitFor(() => expect(accountApi.removeMyPaymentMethod).toHaveBeenCalledWith('kin-fam-1'));
    await findByText('Card removed.');
  });
  it('names the permission wall rather than a generic failure when the read is denied', async () => {
    const { getByRole, findByText } = await renderAccountWithBilling({
      paymentMethod: Object.assign(new Error('permission-denied'), { code: 'functions/permission-denied' }),
    });
    await userEvent.click(getByRole('button', { name: 'Manage' }));
    await findByText('You need billing access to manage billing. Your primary kinfolk can give it to you.');
  });
  it('syncs the card when the browser comes back from Stripe', async () => {
    window.history.replaceState({}, '', '/account?billing=saved');
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.syncMyPaymentMethod).mockResolvedValue({
      hasPaymentMethod: true,
      card: { brand: 'visa', last4: '4242', expMonth: 4, expYear: 2030 },
      updatedAtMs: 1_700_000_000_000,
      changed: true,
    });
    const { findByText } = await renderAccountWithBilling();
    await waitFor(() => expect(accountApi.syncMyPaymentMethod).toHaveBeenCalledWith('kin-fam-1'));
    await findByText('Card saved.');
    // The marker is cleared so a refresh does not re-run the sync.
    expect(window.location.search).toBe('');
  });
  it('says so when Stripe reports no card after the return trip', async () => {
    window.history.replaceState({}, '', '/account?billing=saved');
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.syncMyPaymentMethod).mockResolvedValue({
      hasPaymentMethod: false,
      card: null,
      updatedAtMs: null,
      changed: false,
    });
    const { findByText } = await renderAccountWithBilling();
    await findByText('Stripe did not report a card. Try adding it again.');
  });
  it('keeps Manage inert for an operator viewing another household', async () => {
    const accountApi = await import('../api/accountApi');
    const { getByText, queryByRole } = await renderAccountWithBilling({ account: { impersonated: true } });
    expect(queryByRole('button', { name: 'Manage' })).toBeNull();
    expect(getByText('Manage').className).toContain('navlink-inert');
    expect(accountApi.getMyPaymentMethod).not.toHaveBeenCalled();
  });
});

/**
 * #538, the other half of the fix. PortalNav's avatar no longer signs
 * anyone out; it links here instead. These specs are what makes that a safe
 * trade rather than a regression: Sign Out has to still be reachable, and
 * still work, from the screen the avatar now points at.
 */
describe('Account: Sign out (#1307, #1308, #1931, #1932)', () => {
  it('keeps Cancel and the confirm button together, and not in the Save Changes row', async () => {
    const { getByRole, container } = await renderAccount();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    const confirm = getByRole('button', { name: 'Yes, sign out' });
    const cancel = getByRole('button', { name: 'Cancel' });
    const save = getByRole('button', { name: /Save Changes/ });
    expect(confirm.parentElement).toBe(cancel.parentElement);
    expect(confirm.closest('.savebar')).toBeNull();
    expect(save.closest('.signout')).toBeNull();
    // Sign out sits below the Save row, so the primary action is never beside it.
    const bar = container.querySelector('.savebar')!;
    const out = container.querySelector('.signout')!;
    expect(bar.compareDocumentPosition(out) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('puts the Save row in the page flow, not in a fixed or sticky bar (#1307)', async () => {
    const { container } = await renderAccount();
    const css = readFileSync(resolve(process.cwd(), 'src/styles/account.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(container.querySelector('.savebar')).not.toBeNull();
    const rule = css.split('}').find((r) => r.includes('.acct .savebar {'))!;
    expect(rule).not.toMatch(/position:\s*(sticky|fixed)/);
  });

  it('offers Sign out on the save bar', async () => {
    const { getByRole } = await renderAccount();
    expect(getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('asks for confirmation before signing out', async () => {
    const { getByRole, findByText } = await renderAccount();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    await findByText('Sign out everywhere?');
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it('says every other device is signed out too, before it happens (#2909)', async () => {
    const { getByRole, getByText, queryByText } = await renderAccount();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    expect(getByText(/this device and on every other phone, tablet and computer/)).toBeTruthy();
    expect(queryByText(/AuntieOS/)).toBeNull();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it('tells an operator that AuntieOS is signed out too (#2909)', async () => {
    accessState.isOperator = true;
    try {
      const { getByRole, getByText } = await renderAccount();
      await userEvent.click(getByRole('button', { name: 'Sign out' }));
      expect(getByText(/That includes AuntieOS/)).toBeTruthy();
    } finally {
      accessState.isOperator = false;
    }
  });

  it('signs out on confirmation', async () => {
    const { getByRole } = await renderAccount();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    await userEvent.click(getByRole('button', { name: 'Yes, sign out' }));
    expect(signOutSpy).toHaveBeenCalledTimes(1);
  });

  it('backs out of the confirmation on Cancel, without signing out', async () => {
    const { getByRole, queryByText } = await renderAccount();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    await userEvent.click(getByRole('button', { name: 'Cancel' }));
    expect(queryByText('Sign out everywhere?')).toBeNull();
    expect(getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it('uses one wording: Sign out, Yes, sign out (#1931)', async () => {
    const { getByRole, queryByRole } = await renderAccount();
    expect(queryByRole('button', { name: 'Sign Out' })).toBeNull();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    expect(queryByRole('button', { name: 'Yes, Sign Out' })).toBeNull();
    expect(getByRole('button', { name: 'Yes, sign out' })).toBeTruthy();
  });

  it('keeps the question, Cancel and the confirm button in ONE group (#1932)', async () => {
    const { getByRole, getByText } = await renderAccount();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    const question = getByText('Sign out everywhere?').closest('.signout__ask')!;
    const confirm = getByRole('button', { name: 'Yes, sign out' });
    expect(question.parentElement).toBe(confirm.closest('.signout__group'));
    expect(getByRole('button', { name: 'Cancel' }).closest('.signout__group')).toBe(question.parentElement);
  });

  it('left-aligns the sign-out row so it never lines up under Save Changes (#1932)', async () => {
    await renderAccount();
    const css = readFileSync(resolve(process.cwd(), 'src/styles/account.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = css.split('}').find((r) => r.includes('.acct .signout {'))!;
    expect(rule).not.toMatch(/space-between|flex-end/);
    const group = css.split('}').find((r) => r.includes('.acct .signout__group {'))!;
    expect(group).toMatch(/display:\s*flex/);
    expect(group).not.toMatch(/space-between|flex-end/);
  });

  it('shows a wait indicator while signing out, and the confirm cannot be pressed twice', async () => {
    signOutState.signingOut = true;
    const { getByRole } = await renderAccount();
    // Reach the confirm step first (the flag only matters once it is shown).
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    const busy = getByRole('button', { name: /Signing out/ });
    expect(busy).toBeDisabled();
  });

  it('tells the person when sign-out failed and that they are still signed in', async () => {
    signOutState.error = "We couldn't sign you out. You are still signed in. Check your connection and try again.";
    const { getByRole, findByRole } = await renderAccount();
    await userEvent.click(getByRole('button', { name: 'Sign out' }));
    const alert = await findByRole('alert');
    expect(alert.textContent).toContain('still signed in');
    expect(getByRole('button', { name: 'Yes, sign out' })).not.toBeDisabled();
  });
});

/**
 * #1005: a member without billing access (a SECONDARY the PRIMARY did not
 * grant billing) sees no Billing Details card at all, and the card callable
 * is never asked. No error line either: there is nothing wrong.
 */
describe('Account billing, member without billing access (#1005)', () => {
  it('draws no Billing Details card and never asks for the card on file', async () => {
    const accountApi = await import('../api/accountApi');
    const portalApi = await import('../api/portal');
    vi.mocked(accountApi.getMyPaymentMethod).mockClear();
    vi.mocked(accountApi.getMyAccount).mockResolvedValue(ACCOUNT);
    vi.mocked(portalApi.getMyHome).mockResolvedValue({ ...HOME, payMethods: [], billingAccess: false });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const result = render(
      <QueryClientProvider client={queryClient}>
        <Account />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(result.getByText('Add your name to save.')).toBeTruthy());
    await waitFor(() => expect(vi.mocked(portalApi.getMyHome)).toHaveBeenCalled());
    await waitFor(() => expect(result.queryByText('Billing Details')).toBeNull());
    expect(result.queryByText(/You need billing access/)).toBeNull();
    expect(vi.mocked(accountApi.getMyPaymentMethod)).not.toHaveBeenCalled();
  });
  it('a member with billing access still gets the card', async () => {
    const portalApi = await import('../api/portal');
    const result = await renderAccountWithBilling();
    expect(vi.mocked(portalApi.getMyHome)).toHaveBeenCalled();
    expect(result.getByText('Billing Details')).toBeTruthy();
  });
});
/**
 * #1289 / #1306: a bad phone is caught on the field in plain words, and a saved
 * one comes back the way a person writes it, never as E.164.
 */
describe('Account: phone (#1289, #1306)', () => {
  async function renderWith(account: Partial<AccountDto>) {
    const accountApi = await import('../api/accountApi');
    const portalApi = await import('../api/portal');
    vi.mocked(accountApi.getMyAccount).mockResolvedValue({ ...ACCOUNT, ...account });
    vi.mocked(portalApi.getMyHome).mockResolvedValue(HOME);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const result = render(
      <QueryClientProvider client={queryClient}>
        <Account />
      </QueryClientProvider>,
    );
    await waitFor(() => expect((result.getByLabelText('Display Name') as HTMLInputElement).value).toBe('Riley Kinfolk'));
    return result;
  }
  it('shows a stored E.164 number as (512) 555-0142', async () => {
    const { getByLabelText } = await renderWith({ phone: '+15125550142', backupPhone: '5125667512' });
    expect((getByLabelText('Phone') as HTMLInputElement).value).toBe('(512) 555-0142');
    expect((getByLabelText('Backup Phone') as HTMLInputElement).value).toBe('(512) 566-7512');
  });
  it('says what is wrong with abc123 on the field, and does not offer Save', async () => {
    const user = userEvent.setup();
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.saveMyAccount).mockClear();
    const { getByLabelText, getByRole, findByRole } = await renderWith({});
    await user.type(getByLabelText('Phone'), 'abc123');
    const alert = await findByRole('alert');
    expect(alert.textContent).toBe('Enter a 10-digit phone number.');
    expect(getByLabelText('Phone')).toHaveAttribute('aria-invalid', 'true');
    expect(getByRole('button', { name: /Save Changes/ })).toBeDisabled();
    expect(accountApi.saveMyAccount).not.toHaveBeenCalled();
  });
  it('names the backup phone separately', async () => {
    const user = userEvent.setup();
    const { getByLabelText, findByRole, getByRole } = await renderWith({});
    await user.type(getByLabelText('Backup Phone'), '12345');
    expect((await findByRole('alert')).textContent).toBe('Enter a 10-digit phone number.');
    expect(getByRole('button', { name: /Save Changes/ })).toBeDisabled();
  });
  it('formats what was typed on blur, and the save reply comes back formatted', async () => {
    const user = userEvent.setup();
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.saveMyAccount).mockResolvedValue({ ok: true });
    const { getByLabelText, getByRole, findByText } = await renderWith({});
    await user.type(getByLabelText('Phone'), '512-555-0142');
    await user.tab();
    expect((getByLabelText('Phone') as HTMLInputElement).value).toBe('(512) 555-0142');
    vi.mocked(accountApi.getMyAccount).mockResolvedValue({ ...ACCOUNT, phone: '+15125550142' });
    await user.click(getByRole('button', { name: /Save Changes/ }));
    expect(await findByText('Saved.')).toBeInTheDocument();
    expect((getByLabelText('Phone') as HTMLInputElement).value).toBe('(512) 555-0142');
  });
  it('shows the server sentence, not machinery, if the server refuses a number the form let through', async () => {
    const user = userEvent.setup();
    const accountApi = await import('../api/accountApi');
    vi.mocked(accountApi.saveMyAccount).mockRejectedValue(new Error('Enter a 10-digit phone number.'));
    const { getByLabelText, getByRole, findByText } = await renderWith({});
    await user.type(getByLabelText('Phone'), '123-456-7890');
    await user.click(getByRole('button', { name: /Save Changes/ }));
    const note = await findByText(/Save failed/);
    expect(note.textContent).toBe('Save failed: Enter a 10-digit phone number.');
    expect(note.textContent).not.toMatch(/phoneNormalize|\[\d{3}\]/);
  });
});

describe('Account, reads start together (#1282)', () => {
  // #1465: the kin read is gone with the kin list, so only home starts early.
  it('asks for home while getMyAccount is still in flight, and never for kin', async () => {
    const accountApi = await import('../api/accountApi');
    const portalApi = await import('../api/portal');
    vi.mocked(accountApi.getMyAccount).mockReturnValue(new Promise(() => {}));
    vi.mocked(portalApi.getMyHome).mockResolvedValue(HOME);
    vi.mocked(portalApi.getMyKin).mockClear();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <Account />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(portalApi.getMyHome).toHaveBeenCalledWith('kin-fam-1'));
    expect(portalApi.getMyKin).not.toHaveBeenCalled();
    // The card row still waits for the account answer: it needs `impersonated`.
    expect(accountApi.getMyPaymentMethod).not.toHaveBeenCalled();
  });
});

describe('Account: warm on open (#1504)', () => {
  it('wakes saveMyAccount once the form is seeded, and typing never fires it again', async () => {
    const user = userEvent.setup();
    const { getByLabelText } = await renderAccount();
    await waitFor(() => expect(warmSave).toHaveBeenCalledWith('saveMyAccount'));
    await user.type(getByLabelText('Backup Email'), 'sam@example.com');
    expect(vi.mocked(warmSave).mock.calls).toEqual([['saveMyAccount']]);
    const accountApi = await import('../api/accountApi');
    expect(accountApi.saveMyAccount).not.toHaveBeenCalled();
  });
});
