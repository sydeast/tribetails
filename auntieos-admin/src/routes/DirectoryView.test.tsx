// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

/**
 * #1954: the `/directory` route keeps the search box's text in the address
 * (`?q=`), so browser Back from a kinfolk profile returns to the list as it
 * was left. Typing replaces the entry rather than pushing one.
 */

const { navigate, useSearch, directoryProps } = vi.hoisted(() => ({
  navigate: vi.fn(),
  useSearch: vi.fn(),
  directoryProps: { current: null as null | Record<string, unknown> },
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useSearch: () => useSearch(),
  useRouteContext: () => ({ access: { status: 'admin' } }),
  useRouter: () => ({ history: { go: vi.fn() } }),
}));

vi.mock('../screens/Directory', () => ({
  Directory: (props: Record<string, unknown>) => {
    directoryProps.current = props;
    return null;
  },
}));

import { DirectoryView } from './DirectoryView';

function props() {
  return directoryProps.current as {
    initialQuery: string;
    onQueryChange: (q: string) => void;
    onKinRouteChange: (next: { id: string; edit: boolean } | null) => void;
  };
}

describe('DirectoryView search in the address (#1954)', () => {
  beforeEach(() => {
    navigate.mockReset();
    useSearch.mockReset();
    directoryProps.current = null;
  });

  it('opens the list with the search text the address carries', () => {
    useSearch.mockReturnValue({ q: 'Jamie' });
    render(<DirectoryView />);
    expect(props().initialQuery).toBe('Jamie');
  });

  it('opens with an empty search when the address has none', () => {
    useSearch.mockReturnValue({});
    render(<DirectoryView />);
    expect(props().initialQuery).toBe('');
  });

  it('typing replaces the address with the text, keeping the other params', () => {
    useSearch.mockReturnValue({ tab: 'kin', inCare: '1' });
    render(<DirectoryView />);
    props().onQueryChange('Ja');
    expect(navigate).toHaveBeenCalledWith({
      to: '/directory',
      search: { tab: 'kin', inCare: '1', q: 'Ja' },
      replace: true,
    });
  });

  it('clearing the search drops q from the address', () => {
    useSearch.mockReturnValue({ q: 'Ja' });
    render(<DirectoryView />);
    props().onQueryChange('   ');
    expect(navigate).toHaveBeenCalledWith({ to: '/directory', search: {}, replace: true });
  });

  it('opening a Kin keeps the search text in the address', () => {
    useSearch.mockReturnValue({ tab: 'kin', q: 'Biscuit' });
    render(<DirectoryView />);
    props().onKinRouteChange({ id: 'kin1', edit: false });
    expect(navigate).toHaveBeenCalledWith({
      to: '/directory',
      search: { tab: 'kin', q: 'Biscuit', kin: 'kin1' },
      replace: false,
    });
  });
});
