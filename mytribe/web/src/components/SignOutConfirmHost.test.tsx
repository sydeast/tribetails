// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const access: { value: { isOperator: boolean } | null } = { value: null };
vi.mock('../lib/activeTribe', () => ({ useAccessState: () => access.value }));

import { confirmSignOut } from '../lib/signOutConfirm';
import { SignOutConfirmHost } from './SignOutConfirmHost';

/** #2909: Sign out ends every session on the account, so it says so and waits for a yes. */
describe('SignOutConfirmHost', () => {
  beforeEach(() => {
    access.value = { isOperator: false };
  });

  it('draws nothing until somebody asks to sign out', () => {
    render(<SignOutConfirmHost />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says this device and every other one is signed out, and does nothing yet', () => {
    const go = vi.fn();
    render(<SignOutConfirmHost />);
    act(() => confirmSignOut(go));
    const dialog = screen.getByRole('dialog', { name: 'Sign out everywhere?' });
    expect(dialog.textContent).toContain('on this device and on every other phone, tablet and computer');
    expect(dialog.textContent).not.toContain('AuntieOS');
    expect(go).not.toHaveBeenCalled();
  });

  it('names AuntieOS for an operator', () => {
    access.value = { isOperator: true };
    render(<SignOutConfirmHost />);
    act(() => confirmSignOut(vi.fn()));
    expect(screen.getByRole('dialog').textContent).toContain('That includes AuntieOS. Save anything you have open there first.');
  });

  it('signs out once on yes, and closes', async () => {
    const go = vi.fn();
    render(<SignOutConfirmHost />);
    act(() => confirmSignOut(go));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, sign out' }));
    expect(go).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['Cancel', () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ])('stays signed in on %s', async (_name, back) => {
    const go = vi.fn();
    render(<SignOutConfirmHost />);
    act(() => confirmSignOut(go));
    await back();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  it('starts on Cancel, so Enter alone never signs anyone out', () => {
    render(<SignOutConfirmHost />);
    act(() => confirmSignOut(vi.fn()));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('never strands anyone: with no dialog mounted the sign-out runs', () => {
    const go = vi.fn();
    const { unmount } = render(<SignOutConfirmHost />);
    unmount();
    confirmSignOut(go);
    expect(go).toHaveBeenCalledTimes(1);
  });
});
