// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Home } from './Home';

/**
 * #1909: Home was drawn, then a few seconds later went back to "Fetching your
 * tribe…" with both panels on their loading lines, and stayed there until Tap
 * to sync. Once drawn, nothing a later read does may blank it.
 *
 * Driven here the two ways a drawn Home could lose its answer: the household
 * id under every query key moving (access resolving late, from "no id" to the
 * household's id) while the new reads hang, and a background re-read failing.
 * An operator crossing to another household is the case that must NOT keep
 * the old page.
 */

const mocks = vi.hoisted(() => ({
  getMyHome: vi.fn(),
  getMyBookings: vi.fn(),
  getMyKinTales: vi.fn(),
  getMyAccount: vi.fn(),
  access: { kinfolkId: undefined as string | undefined, isOperator: false },
}));

vi.mock('../api/accountApi', () => ({ getMyAccount: (...args: unknown[]) => mocks.getMyAccount(...args) }));
vi.mock('../api/portal', () => ({
  getMyHome: (...args: unknown[]) => mocks.getMyHome(...args),
  getMyBookings: (...args: unknown[]) => mocks.getMyBookings(...args),
  getMyKinTales: (...args: unknown[]) => mocks.getMyKinTales(...args),
}));
vi.mock('../lib/activeTribe', () => ({
  getActiveKinfolkId: () => mocks.access.kinfolkId,
  getAccessState: () => ({ isOperator: mocks.access.isOperator }),
}));
vi.mock('../lib/auth', () => ({
  useSignOut: () => ({ signOut: vi.fn(), signingOut: false }),
  useAuth: () => ({ status: 'signedIn', user: { uid: 'u1', email: 'catch@hanasamku.com' } }),
}));
vi.mock('../components/PortalNav', () => ({ PortalNav: () => null }));
vi.mock('../components/PushPrompt', () => ({ PushPrompt: () => null }));
vi.mock('../components/AddToHomeScreen', () => ({ AddToHomeScreen: () => null }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }: { children?: ReactNode; className?: string }) => <a className={className}>{children}</a>,
}));

const HOME = { kinfolkId: 'fam1', displayName: 'TEST SANDBOX', businessName: 'Tribe Tails Pet Care', portal: { home: [] } };

function visit(id: string, serviceType: string) {
  return {
    id,
    batchId: `b-${id}`,
    kinfolkId: 'fam1',
    status: 'confirmed',
    serviceType,
    title: null,
    startTimeMs: null,
    endTimeMs: null,
    startTimePending: true,
    requestedDate: '2026-12-09',
    kinIds: [],
    kinNames: [],
    auntieDisplayName: null,
    sessionId: null,
  };
}

const never = () => new Promise<never>(() => {});
/** React Query tells its observers on a zero-delay timer, so let that run before reading the screen. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function renderHome() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <Home />
    </QueryClientProvider>,
  );
  const rerender = () =>
    view.rerender(
      <QueryClientProvider client={client}>
        <Home />
      </QueryClientProvider>,
    );
  return { client, rerender };
}

async function drawn() {
  expect(await screen.findByText('Drop-in')).toBeInTheDocument();
  expect(await screen.findByText('Biscuit had a sunny walk')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Hi Casey, your tribe is in good hands/);
}

function stillDrawn() {
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Hi Casey, your tribe is in good hands/);
  expect(screen.queryByText(/Fetching your tribe/)).toBeNull();
  expect(screen.getByText('Drop-in')).toBeInTheDocument();
  expect(screen.getByText('Biscuit had a sunny walk')).toBeInTheDocument();
  expect(screen.queryByText(/Loading your schedule/)).toBeNull();
  expect(screen.queryByText(/Loading recent KinTales/)).toBeNull();
}

beforeEach(() => {
  mocks.access.kinfolkId = undefined;
  mocks.access.isOperator = false;
  mocks.getMyHome.mockResolvedValue(HOME);
  mocks.getMyAccount.mockResolvedValue({ displayName: 'Casey QA', email: 'catch@hanasamku.com', impersonated: false });
  mocks.getMyBookings.mockResolvedValue({ liveVisit: null, upcoming: [visit('v1', 'Drop-in')], recent: [] });
  mocks.getMyKinTales.mockResolvedValue({ tales: [{ id: 't1', title: 'Biscuit had a sunny walk', body: 'Two laps.' }] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Home keeps what it drew (#1909)', () => {
  it('a household whose tribe resolves late keeps its page while the new reads are out', async () => {
    const { rerender } = renderHome();
    await drawn();
    // Access resolves: every key moves from no id to the household's id, and
    // the reads under the new keys hang (a cold start).
    mocks.getMyHome.mockImplementation(never);
    mocks.getMyAccount.mockImplementation(never);
    mocks.getMyBookings.mockImplementation(never);
    mocks.getMyKinTales.mockImplementation(never);
    mocks.access.kinfolkId = 'fam1';
    act(() => rerender());
    await settle();
    expect(mocks.getMyBookings).toHaveBeenLastCalledWith('fam1');
    stillDrawn();
  });

  it('the same household under the same id keeps its page through a refetch that hangs', async () => {
    mocks.access.kinfolkId = 'fam1';
    const { client } = renderHome();
    await drawn();
    mocks.getMyBookings.mockImplementation(never);
    mocks.getMyKinTales.mockImplementation(never);
    // The cache is dropped under the screen (the other way every key can come back empty).
    // Not awaited: the refetch a reset starts never answers here.
    act(() => {
      void client.resetQueries({ queryKey: ['myKinTales'] });
      void client.resetQueries({ queryKey: ['myBookings'] });
    });
    await settle();
    expect(mocks.getMyBookings).toHaveBeenCalledTimes(2);
    stillDrawn();
  });

  it('a background re-read that fails does not paint the failure screen over a drawn page', async () => {
    mocks.access.kinfolkId = 'fam1';
    const { client } = renderHome();
    await drawn();
    mocks.getMyHome.mockRejectedValue(new Error('deadline-exceeded'));
    mocks.getMyBookings.mockRejectedValue(new Error('deadline-exceeded'));
    mocks.getMyKinTales.mockRejectedValue(new Error('deadline-exceeded'));
    await act(async () => {
      await client.refetchQueries();
    });
    await settle();
    expect(client.getQueryState(['myHome', 'fam1'])?.status).toBe('error');
    stillDrawn();
    expect(screen.queryByText(/schedule is unavailable/)).toBeNull();
    expect(screen.queryByText(/KinTales unavailable/)).toBeNull();
    expect(screen.queryByText(/trouble loading your tribe/i)).toBeNull();
  });

  it('an operator moved to another household does not keep the first one on screen', async () => {
    mocks.access.isOperator = true;
    mocks.access.kinfolkId = 'fam1';
    const { rerender } = renderHome();
    await drawn();
    mocks.getMyHome.mockImplementation(never);
    mocks.getMyBookings.mockImplementation(never);
    mocks.getMyKinTales.mockImplementation(never);
    mocks.access.kinfolkId = 'fam2';
    act(() => rerender());
    await settle();
    expect(screen.queryByText('Drop-in')).toBeNull();
    expect(screen.queryByText('Biscuit had a sunny walk')).toBeNull();
    expect(screen.getByText(/Loading your schedule/)).toBeInTheDocument();
    expect(screen.getByText(/Fetching your tribe/)).toBeInTheDocument();
  });

  it('a first read that fails with nothing drawn still shows the failure screen', async () => {
    mocks.access.kinfolkId = 'fam1';
    mocks.getMyHome.mockRejectedValue(new Error('internal'));
    renderHome();
    expect(await screen.findByText(/trouble loading your tribe/i)).toBeInTheDocument();
  });
});
