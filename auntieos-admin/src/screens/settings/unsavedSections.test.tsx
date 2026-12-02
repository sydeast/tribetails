// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import {
  UnsavedLeaveGuard,
  UnsavedSectionScope,
  sectionList,
  useReportUnsaved,
  useUnsavedSections,
} from './unsavedSections';

/**
 * #1981: Settings knows which sections hold edits not saved yet, marks them,
 * and asks before the operator leaves with them.
 */

function Editor({ label }: { label: string }) {
  const [value, setValue] = useState('');
  useReportUnsaved(value !== '');
  return (
    <label>
      {label}
      <input value={value} onChange={(e) => setValue(e.target.value)} />
    </label>
  );
}

function Harness({ show = true }: { show?: boolean }) {
  const { unsaved, onReport } = useUnsavedSections();
  return (
    <>
      <p data-testid="unsaved">{[...unsaved].join(',')}</p>
      <UnsavedSectionScope section="bookingRules" onReport={onReport}>
        <Editor label="Travel buffer" />
      </UnsavedSectionScope>
      <UnsavedSectionScope section="notifications" onReport={onReport}>
        <Editor label="Hour" />
        {show ? <Editor label="Gate" /> : null}
      </UnsavedSectionScope>
    </>
  );
}

describe('useUnsavedSections', () => {
  it('a section is unsaved while any of its editors is, and clears when they all are clean', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByTestId('unsaved')).toHaveTextContent('');
    await user.type(screen.getByLabelText('Hour'), '9');
    await user.type(screen.getByLabelText('Gate'), 'x');
    expect(screen.getByTestId('unsaved')).toHaveTextContent('notifications');
    await user.clear(screen.getByLabelText('Hour'));
    expect(screen.getByTestId('unsaved')).toHaveTextContent('notifications');
    await user.clear(screen.getByLabelText('Gate'));
    expect(screen.getByTestId('unsaved')).toHaveTextContent('');
  });

  it('an editor that goes away stops counting', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness />);
    await user.type(screen.getByLabelText('Gate'), 'x');
    expect(screen.getByTestId('unsaved')).toHaveTextContent('notifications');
    rerender(<Harness show={false} />);
    expect(screen.getByTestId('unsaved')).toHaveTextContent('');
  });

  it('names the sections in plain words', () => {
    expect(sectionList(['Booking rules'])).toBe('Booking rules');
    expect(sectionList(['Booking rules', 'Business profile'])).toBe('Booking rules and Business profile');
    expect(sectionList(['A', 'B', 'C'])).toBe('A, B and C');
  });
});

async function mountGuard(sections: string[]) {
  const root = createRootRoute();
  const settings = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <>
        <p>Settings screen</p>
        <UnsavedLeaveGuard sections={sections} />
      </>
    ),
  });
  const other = createRoute({ getParentRoute: () => root, path: '/activity', component: () => <p>Activity screen</p> });
  const router = createRouter({
    routeTree: root.addChildren([settings, other]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText('Settings screen');
  return router;
}

describe('UnsavedLeaveGuard', () => {
  it('asks before leaving with unsaved edits, and Stay keeps the screen and its edits', async () => {
    const router = await mountGuard(['Booking rules']);
    void router.navigate({ to: '/activity' });
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(dialog).toHaveTextContent('Booking rules has changes that are not saved. They are lost if you leave.');
    await userEvent.click(screen.getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Settings screen')).toBeInTheDocument();
    expect(screen.queryByText('Activity screen')).toBeNull();
  });

  it('Leave without saving goes on', async () => {
    const router = await mountGuard(['Booking rules', 'Business profile']);
    void router.navigate({ to: '/activity' });
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(dialog).toHaveTextContent('Booking rules and Business profile have changes');
    await userEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(screen.getByText('Activity screen')).toBeInTheDocument());
  });

  it('does not stand in the way when nothing is unsaved', async () => {
    const router = await mountGuard([]);
    await act(async () => {
      await router.navigate({ to: '/activity' });
    });
    expect(screen.getByText('Activity screen')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
