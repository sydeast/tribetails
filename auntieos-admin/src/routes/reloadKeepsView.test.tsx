// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

/**
 * #2005: a reload dropped the chosen view on Schedule (Month came back as
 * Week), Invoices ("All (archive)" came back as "Last 7 days", with a bare
 * /invoices address) and Directory (the Kin tab came back as Kinfolk). Each
 * route now keeps that choice in the address, replaced as it is picked.
 */

const { navigate, useSearch, captured, grab } = vi.hoisted(() => {
  const captured = { current: null as null | Record<string, unknown> };
  const grab = (props: Record<string, unknown>) => {
    captured.current = props;
    return null;
  };
  return { navigate: vi.fn(), useSearch: vi.fn(), captured, grab };
});

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useSearch: () => useSearch(),
  useRouteContext: () => ({ access: { status: 'admin' } }),
  useRouter: () => ({ history: { go: vi.fn() } }),
}));

vi.mock('../screens/Schedule', () => ({ Schedule: grab }));
vi.mock('../screens/Invoices', async (orig) => ({
  isInvoiceFilterKey: (await orig<typeof import('../screens/Invoices')>()).isInvoiceFilterKey,
  Invoices: grab,
}));
vi.mock('../screens/Directory', () => ({ Directory: grab }));

import { ScheduleView } from './ScheduleView';
import { InvoicesView } from './InvoicesView';
import { DirectoryView } from './DirectoryView';

const props = <T,>() => captured.current as T;

beforeEach(() => {
  navigate.mockReset();
  useSearch.mockReset();
  captured.current = null;
});

describe('Schedule keeps Day, Week or Month in ?view= (#2005)', () => {
  it('opens on the view the address carries', () => {
    useSearch.mockReturnValue({ view: 'month' });
    render(<ScheduleView />);
    expect(props<{ initialView?: string }>().initialView).toBe('month');
  });

  it('ignores a view it does not know, so the screen picks its own default', () => {
    useSearch.mockReturnValue({ view: 'year' });
    render(<ScheduleView />);
    expect(props<Record<string, unknown>>()).not.toHaveProperty('initialView');
  });

  it('picking a view replaces the address', () => {
    useSearch.mockReturnValue({});
    render(<ScheduleView />);
    props<{ onViewChange: (v: string) => void }>().onViewChange('month');
    expect(navigate).toHaveBeenCalledWith({ to: '/schedule', search: { view: 'month' }, replace: true });
  });
});

describe('Invoices keeps its date window in ?range= (#2005)', () => {
  it('opens on the window the address carries', () => {
    useSearch.mockReturnValue({ range: 'all' });
    render(<InvoicesView />);
    expect(props<{ initialRange?: string }>().initialRange).toBe('all');
  });

  it('ignores a window it does not know', () => {
    useSearch.mockReturnValue({ range: '365d' });
    render(<InvoicesView />);
    expect(props<Record<string, unknown>>()).not.toHaveProperty('initialRange');
  });

  it('picking a window replaces the address and keeps an open invoice', () => {
    useSearch.mockReturnValue({ invoiceId: 'inv1' });
    render(<InvoicesView />);
    props<{ onRangeChange: (r: string) => void }>().onRangeChange('all');
    expect(navigate).toHaveBeenCalledWith({
      to: '/invoices',
      search: { invoiceId: 'inv1', range: 'all' },
      replace: true,
    });
  });
});

describe('Invoices keeps its status tab in ?status= (#2899)', () => {
  it('opens on the tab and the window the address carries', () => {
    useSearch.mockReturnValue({ range: 'all', status: 'open' });
    render(<InvoicesView />);
    expect(props<{ initialRange?: string; initialFilter?: string }>()).toMatchObject({
      initialRange: 'all',
      initialFilter: 'open',
    });
  });

  it('ignores a tab it does not know', () => {
    useSearch.mockReturnValue({ status: 'unpaid' });
    render(<InvoicesView />);
    expect(props<Record<string, unknown>>()).not.toHaveProperty('initialFilter');
  });

  it('picking a tab keeps the window, picking a window keeps the tab, and All is the bare address', () => {
    useSearch.mockReturnValue({ range: 'all', status: 'open' });
    render(<InvoicesView />);
    const p = props<{ onRangeChange: (r: string) => void; onFilterChange: (f: string) => void }>();
    p.onFilterChange('paid');
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/invoices',
      search: { range: 'all', status: 'paid' },
      replace: true,
    });
    p.onRangeChange('30d');
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/invoices',
      search: { range: '30d', status: 'open' },
      replace: true,
    });
    p.onFilterChange('all');
    expect(navigate).toHaveBeenLastCalledWith({ to: '/invoices', search: { range: 'all' }, replace: true });
  });
});

describe('Directory keeps its tab in ?tab= (#2005)', () => {
  it('opens on the Kin tab the address carries', () => {
    useSearch.mockReturnValue({ tab: 'kin' });
    render(<DirectoryView />);
    expect(props<{ initialTab: string }>().initialTab).toBe('kin');
  });

  it('switching to Kin writes the tab; switching back drops it', () => {
    useSearch.mockReturnValue({ q: 'Ja' });
    render(<DirectoryView />);
    const { onTabChange } = props<{ onTabChange: (t: string) => void }>();
    onTabChange('kin');
    expect(navigate).toHaveBeenLastCalledWith({ to: '/directory', search: { tab: 'kin' }, replace: true });
    onTabChange('kinfolk');
    expect(navigate).toHaveBeenLastCalledWith({ to: '/directory', search: {}, replace: true });
  });
});
