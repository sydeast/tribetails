// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog } from './Dialog';

describe('Dialog', () => {
  it('is a labelled modal with a title', () => {
    render(
      <Dialog title="Delete schema?" onClose={() => {}}>
        <p>body</p>
      </Dialog>,
    );
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(dlg).toHaveAccessibleName('Delete schema?');
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    render(
      <Dialog title="t" onClose={onClose}>
        <p>b</p>
      </Dialog>,
    );
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes on backdrop click but not on panel click', async () => {
    const onClose = vi.fn();
    const { container } = render(
      <Dialog title="t" onClose={onClose}>
        <button>inside</button>
      </Dialog>,
    );
    await userEvent.click(screen.getByText('inside'));
    expect(onClose).not.toHaveBeenCalled();
    const backdrop = container.querySelector('.dialog__backdrop')!;
    await userEvent.pointer({ target: backdrop, keys: '[MouseLeft]' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('has a close button', async () => {
    const onClose = vi.fn();
    render(
      <Dialog title="t" onClose={onClose}>
        <p>b</p>
      </Dialog>,
    );
    await userEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
/**
 * The `size` modifier. Nothing else pins it: the template editor modal is in no
 * visual golden, and an e2e would pass just as happily with the two columns
 * stacked, so without this the class could be dropped and every test stay green.
 */
describe('Dialog size', () => {
  it('is the standard 30rem column by default', () => {
    render(
      <Dialog title="Standard" onClose={vi.fn()}>
        body
      </Dialog>,
    );
    const panel = screen.getByRole('dialog');
    expect(panel).toHaveClass('dialog');
    expect(panel).not.toHaveClass('dialog--wide');
  });
  it('carries the wide modifier when asked, for a modal with a second column', () => {
    render(
      <Dialog title="Wide" onClose={vi.fn()} size="wide">
        body
      </Dialog>,
    );
    expect(screen.getByRole('dialog')).toHaveClass('dialog--wide');
  });
  it('leaves the sheet variant alone: it takes its width from the trailing edge', () => {
    render(
      <Dialog title="Sheet" onClose={vi.fn()} variant="sheet" size="wide">
        body
      </Dialog>,
    );
    const panel = screen.getByRole('dialog');
    expect(panel).toHaveClass('dialog--sheet');
    expect(panel).not.toHaveClass('dialog--wide');
  });
});
// #1938: the wheel over the Add kinfolk dialog scrolled the Directory behind it.
describe('Dialog holds the page still', () => {
  it('stops the page scrolling while open and gives it back on close', () => {
    document.body.style.overflow = '';
    const { unmount } = render(<Dialog title="Add kinfolk" onClose={vi.fn()}>body</Dialog>);
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
  });
  it('a dialog over a dialog keeps the page still until the last one closes', () => {
    document.body.style.overflow = '';
    const outer = render(<Dialog title="Edit" onClose={vi.fn()}>outer</Dialog>);
    const inner = render(<Dialog title="Discard changes?" onClose={vi.fn()}>inner</Dialog>);
    inner.unmount();
    expect(document.body.style.overflow).toBe('hidden');
    outer.unmount();
    expect(document.body.style.overflow).toBe('');
  });
  it('puts back whatever the page had before', () => {
    document.body.style.overflow = 'clip';
    const { unmount } = render(<Dialog title="Add kinfolk" onClose={vi.fn()}>body</Dialog>);
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('clip');
    document.body.style.overflow = '';
  });
});
describe('Dialog Enter submits (#1993)', () => {
  function form(onSubmit: () => void) {
    return render(
      <Dialog title="t" onClose={() => {}} onSubmit={onSubmit}>
        <label>
          Email
          <input type="email" />
        </label>
        <label>
          Note
          <textarea />
        </label>
        <label>
          Household
          <input type="text" role="combobox" aria-expanded="false" />
        </label>
        <button type="button">Other</button>
      </Dialog>,
    );
  }
  it('Enter in a single-line field submits', async () => {
    const onSubmit = vi.fn();
    form(onSubmit);
    await userEvent.click(screen.getByLabelText('Email'));
    await userEvent.keyboard('a@b.co{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
  });
  it('Enter in a textarea, a combobox or on a button does not', async () => {
    const onSubmit = vi.fn();
    form(onSubmit);
    await userEvent.click(screen.getByLabelText('Note'));
    await userEvent.keyboard('line{Enter}');
    await userEvent.click(screen.getByLabelText('Household'));
    await userEvent.keyboard('{Enter}');
    screen.getByText('Other').focus();
    await userEvent.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it('a field that used Enter itself keeps it', async () => {
    const onSubmit = vi.fn();
    render(
      <Dialog title="t" onClose={() => {}} onSubmit={onSubmit}>
        <input
          aria-label="Pick"
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
      </Dialog>,
    );
    await userEvent.click(screen.getByLabelText('Pick'));
    await userEvent.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it('without onSubmit, Enter does nothing', async () => {
    const onClose = vi.fn();
    render(
      <Dialog title="t" onClose={onClose}>
        <input aria-label="Name" />
      </Dialog>,
    );
    await userEvent.click(screen.getByLabelText('Name'));
    await userEvent.keyboard('{Enter}');
    expect(onClose).not.toHaveBeenCalled();
  });
});
describe('Dialog asks before dropping typed values (#1994)', () => {
  function dirty(onClose: () => void) {
    return render(
      <Dialog title="t" onClose={onClose} confirmDiscard footer={<button type="button">Save</button>}>
        <input aria-label="Name" />
      </Dialog>,
    );
  }
  it('Escape asks, and "Keep editing" goes back to the field with nothing closed', async () => {
    const onClose = vi.fn();
    dirty(onClose);
    await userEvent.click(screen.getByLabelText('Name'));
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Close and lose what you typed?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus();
    expect(screen.queryByText('Save')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText('Close and lose what you typed?')).toBeNull();
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(screen.getByText('Save')).toBeInTheDocument();
  });
  it('a second Escape keeps editing; "Close without saving" closes', async () => {
    const onClose = vi.fn();
    dirty(onClose);
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Close and lose what you typed?')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Close without saving' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('the backdrop and the close X ask too', async () => {
    const onClose = vi.fn();
    const { container } = dirty(onClose);
    await userEvent.pointer({ target: container.querySelector('.dialog__backdrop')!, keys: '[MouseLeft]' });
    expect(screen.getByText('Close and lose what you typed?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText('Close and lose what you typed?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('with nothing typed, Escape closes at once', async () => {
    const onClose = vi.fn();
    render(
      <Dialog title="t" onClose={onClose} confirmDiscard={false}>
        <input aria-label="Name" />
      </Dialog>,
    );
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
describe('Dialog keeps Tab inside while a save greys the form (#1996)', () => {
  it('focus on the page body comes back into the dialog, onto the panel when every control is disabled', async () => {
    render(
      <>
        <a href="/kintales">KinTales</a>
        <Dialog title="t" onClose={() => {}} footer={<button type="button" disabled>Creating invoice…</button>}>
          <fieldset disabled>
            <input aria-label="Discount" />
          </fieldset>
        </Dialog>
      </>,
    );
    // The focused button was disabled mid-save: the browser drops focus to the body.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    // The close X is the only live control, so Tab lands on it, never the sidebar link.
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(screen.getByText('KinTales')).not.toHaveFocus();
  });
  it('skips controls inside a disabled fieldset when wrapping', async () => {
    render(
      <Dialog title="t" onClose={() => {}} footer={<button type="button">Done</button>}>
        <fieldset disabled>
          <input aria-label="Locked" />
        </fieldset>
      </Dialog>,
    );
    screen.getByText('Done').focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByText('Done')).toHaveFocus();
  });
});
describe('Dialog over a dialog (#1996)', () => {
  it('only the top dialog keeps Tab; the one under it does not pull focus back', async () => {
    render(
      <>
        <Dialog title="Editor" onClose={() => {}}>
          <input aria-label="Under" />
        </Dialog>
        <Dialog title="Confirm" onClose={() => {}} footer={<button type="button">Yes</button>}>
          <p>Sure?</p>
        </Dialog>
      </>,
    );
    screen.getByText('Yes').focus();
    await userEvent.tab();
    // Wrapped inside the top dialog, to its close X, not into the editor below.
    const closes = screen.getAllByRole('button', { name: 'Close' });
    expect(closes[1]).toHaveFocus();
    expect(screen.getByLabelText('Under')).not.toHaveFocus();
  });
});
describe('Dialog Enter with a suggestion list open (#1993)', () => {
  it('leaves Enter to a field whose list is open', async () => {
    const onSubmit = vi.fn();
    render(
      <Dialog title="t" onClose={() => {}} onSubmit={onSubmit}>
        <input aria-label="Address" aria-expanded="true" />
      </Dialog>,
    );
    await userEvent.click(screen.getByLabelText('Address'));
    await userEvent.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
