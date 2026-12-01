// @vitest-environment jsdom
import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BusinessSettings } from '../../api/settings';
import { KinCareRatesEditor } from './KinCareRatesEditor';

/**
 * `KinCareRatesEditor` only clears "dirty" (and shows "Saved") once its `data`
 * prop reflects the just-written patch -- exactly how `Settings.tsx`'s
 * `persist` feeds a save back to every section. A bare `render` with a static
 * `data` object can never demonstrate that, so this harness plays the
 * parent's role for the one test that needs to see "Saved" appear.
 */
function Harness({
  initial,
  onSave,
}: {
  initial: Record<string, string>;
  onSave: (patch: Partial<BusinessSettings>) => Promise<void>;
}) {
  const [serviceRates, setServiceRates] = useState(initial);
  async function persist(patch: Partial<BusinessSettings>) {
    await onSave(patch);
    if (patch.serviceRates) setServiceRates(patch.serviceRates);
  }
  return <KinCareRatesEditor data={{ serviceRates, serviceDurations: {} }} onSave={persist} />;
}

const SAVE = { name: /^save kincare types$/i };
const ADD = { name: /^add kincare type$/i };

/** The name inputs, top to bottom, in the order the table shows them. */
function nameInputs(): HTMLInputElement[] {
  return screen.getAllByLabelText('Name') as HTMLInputElement[];
}

describe('KinCareRatesEditor', () => {
  it('shows a hint and no rows when there are no configured rates', () => {
    render(<KinCareRatesEditor data={{ serviceRates: {}, serviceDurations: {} }} onSave={vi.fn()} />);
    expect(screen.getByText('No KinCare types yet. Add one below.')).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/./)).not.toBeInTheDocument();
  });

  it('renders one row per configured rate', () => {
    render(
      <KinCareRatesEditor data={{ serviceRates: { 'Drop-in visit': '25.00', Overnight: '' }, serviceDurations: {} }} onSave={vi.fn()} />,
    );
    expect(screen.getByDisplayValue('Drop-in visit')).toBeInTheDocument();
    expect(screen.getByDisplayValue('25.00')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Overnight')).toBeInTheDocument();
  });

  /**
   * ISSUE #755, the mock: "Add KinCare type" appends a blank row and puts the
   * cursor in its name. There is no separate add form and no Add button that
   * waits on a name: a row left blank simply never saves.
   */
  it('Add KinCare type appends a blank row with focus on its name', async () => {
    render(<KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', ADD));
    const names = nameInputs();
    expect(names).toHaveLength(2);
    expect(names[1]).toHaveValue('');
    expect(names[1]).toHaveFocus();
    // Nothing has changed that the document would notice.
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('adds a new type/rate row and Save writes the folded map', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<Harness initial={{}} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', ADD));
    await userEvent.type(screen.getByLabelText('Name'), 'Walk');
    await userEvent.type(screen.getByLabelText('Rate'), '15.00');

    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceRates: { Walk: '15.00' } });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('editing a row rate marks it dirty and saves the updated value', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={onSave} />);
    const rateInput = screen.getByDisplayValue('10.00');
    await userEvent.clear(rateInput);
    await userEvent.type(rateInput, '20.00');
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceRates: { Walk: '20.00' } });
  });

  it('removes a row from its trash button and Save drops it from the map', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <KinCareRatesEditor data={{ serviceRates: { Walk: '10.00', Overnight: '80.00' }, serviceDurations: {} }} onSave={onSave} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove Walk' }));
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceRates: { Overnight: '80.00' } });
  });

  // #1593: a cleared name used to drop the row on Save without a word. It is
  // refused beside the name now; the trash button is how a type goes.
  it('refuses a saved row whose name is cleared, beside the name, instead of dropping it', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={onSave} />);
    const typeInput = screen.getByDisplayValue('Walk');
    await userEvent.clear(typeInput);
    expect(typeInput).toHaveAttribute('aria-invalid', 'true');
    expect(typeInput).toHaveAccessibleErrorMessage('Every KinCare type needs a name.');
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Cancel reverts unsaved row edits', async () => {
    render(<KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={vi.fn()} />);
    const rateInput = screen.getByDisplayValue('10.00');
    await userEvent.clear(rateInput);
    await userEvent.type(rateInput, '99.00');
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(screen.getByDisplayValue('10.00')).toBeInTheDocument();
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
  });

  /**
   * ISSUE #755. The mock lays the editor out as two panels and a bar: the rows,
   * a preview of the booking chip these rows become, and the save bar under
   * both. These pin that structure.
   */
  describe('the mock layout', () => {
    it('is two panels in the mock order, with the save bar after both', () => {
      render(
        <KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={vi.fn()} />,
      );
      const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
      expect(headings).toEqual(['Your KinCare types', 'How it looks on the booking screen']);
      const saveBtn = screen.getByRole('button', SAVE);
      // The bar sits outside both panels, not inside the rows panel as before.
      expect(saveBtn.closest('.den-panel')).toBeNull();
    });

    it('states the type count on the rows panel header, not in its title', () => {
      render(
        <KinCareRatesEditor
          data={{ serviceRates: { Walk: '10.00', Overnight: '80.00' }, serviceDurations: {} }}
          onSave={vi.fn()}
        />,
      );
      expect(screen.getByRole('heading', { level: 2, name: 'Your KinCare types' })).toBeInTheDocument();
      expect(screen.getByText('2 types')).toHaveClass('den-panel-meta');
    });

    it('previews each row as the booking wizard chip, first one selected, in booking order', () => {
      render(
        <KinCareRatesEditor
          data={{ serviceRates: { Walk: '10.00', Overnight: '' }, serviceDurations: {} }}
          onSave={vi.fn()}
        />,
      );
      const preview = screen.getByRole('list', { name: 'KinCare type preview' });
      const chips = within(preview).getAllByRole('listitem');
      // Neither states a length, so the tie goes by name (#1980).
      expect(chips.map((c) => c.textContent)).toEqual(['OvernightNo price set', 'Walk$10.00']);
      expect(chips[0]).toHaveClass('nbw__service', 'nbw__service--on');
      expect(chips[1]).toHaveClass('nbw__service');
      expect(chips[1]).not.toHaveClass('nbw__service--on');
    });

    it('the preview follows what is typed, before anything is saved', async () => {
      render(
        <KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={vi.fn()} />,
      );
      const rateInput = screen.getByDisplayValue('10.00');
      await userEvent.clear(rateInput);
      await userEvent.type(rateInput, '12');
      const preview = screen.getByRole('list', { name: 'KinCare type preview' });
      expect(within(preview).getByText('$12')).toBeInTheDocument();
    });

    it('the preview has its own empty state when there is nothing to show', () => {
      render(<KinCareRatesEditor data={{ serviceRates: {}, serviceDurations: {} }} onSave={vi.fn()} />);
      expect(screen.getByText('No KinCare types yet. Add one above.')).toBeInTheDocument();
      expect(screen.queryByRole('list', { name: 'KinCare type preview' })).toBeNull();
    });

    it('keeps the explanations as tooltips, not copy under the titles', () => {
      render(
        <KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={vi.fn()} />,
      );
      // Two panel tips plus one per row for "You set the start time" (#1092, #1098).
      const tips = screen.getAllByRole('tooltip', { hidden: true });
      expect(tips).toHaveLength(3);
      expect(tips.every((t) => t.hidden)).toBe(true);
      expect(tips.some((t) => /first one shows selected/i.test(t.textContent ?? ''))).toBe(true);
    });
  });

  /**
   * MARK 15 OF THE 2026-08-17 WALK. The operator was offered "rename Type to
   * Service Duration" or "give kincare a third attribute: name/title,
   * duration, and price", and picked the third attribute with three columns.
   * These pin the parts of that which are easy to get subtly wrong.
   */
  describe('duration, the third column', () => {
    it('writes the typed duration to serviceDurations, keyed by the same name', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor data={{ serviceRates: { Walk: '15.00' }, serviceDurations: {} }} onSave={onSave} />,
      );
      await userEvent.type(screen.getByLabelText('Duration (min)'), '45');
      await userEvent.click(screen.getByRole('button', SAVE));
      // #1783: only the lengths changed, so only the lengths travel.
      expect(onSave).toHaveBeenCalledWith({ serviceDurations: { Walk: '45' } });
    });
    it('renders a stored duration in its own field, not folded into the name', () => {
      render(
        <KinCareRatesEditor
          data={{ serviceRates: { Walk: '15.00' }, serviceDurations: { Walk: '45' } }}
          onSave={vi.fn()}
        />,
      );
      expect(screen.getByDisplayValue('Walk')).toBeInTheDocument();
      expect(screen.getByDisplayValue('45')).toBeInTheDocument();
    });
    it('SHOWS what the name implies as a placeholder, and does not save it as a value', async () => {
      // The app has always read "30Minute" as 30 minutes. Showing that is
      // honest; writing it into the document uninvited would turn the parse
      // into a stored fact the operator never stated.
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor
          data={{ serviceRates: { '30Minute': '15.00', Consultation: '0' }, serviceDurations: {} }}
          onSave={onSave}
        />,
      );
      expect(screen.getByPlaceholderText('30 (from the name)')).toBeInTheDocument();
      await userEvent.type(screen.getByDisplayValue('0'), '5');
      await userEvent.click(screen.getByRole('button', SAVE));
      // The rate changed ('0' to '05' reads as an edit of the rate), the lengths did not.
      const [patch] = onSave.mock.calls[0] as [Partial<BusinessSettings>];
      expect(patch).not.toHaveProperty('serviceDurations');
    });
    it('keeps serviceDurations SPARSE: a cleared duration drops its key entirely', async () => {
      // An empty string here would read as "the operator stated a length" and
      // would stop the name-parse fallback from ever running for this type.
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor
          data={{ serviceRates: { Walk: '15.00' }, serviceDurations: { Walk: '45' } }}
          onSave={onSave}
        />,
      );
      await userEvent.clear(screen.getByDisplayValue('45'));
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(onSave).toHaveBeenCalledWith({ serviceDurations: {} });
    });
    it('a duration-only edit is dirty, so the Save button is reachable', async () => {
      render(
        <KinCareRatesEditor data={{ serviceRates: { Walk: '15.00' }, serviceDurations: {} }} onSave={vi.fn()} />,
      );
      expect(screen.getByRole('button', SAVE)).toBeDisabled();
      await userEvent.type(screen.getByLabelText('Duration (min)'), '45');
      expect(screen.getByRole('button', SAVE)).toBeEnabled();
    });
  });
  describe('the sorter', () => {
    const threeTypes = {
      serviceRates: { Overnight: '80.00', '30Minute': '15.00', Consultation: '' },
      serviceDurations: { Overnight: '720' },
    };
    /** Row order as the name inputs read it, top to bottom. */
    function nameOrder(): string[] {
      return nameInputs().map((el) => el.value);
    }
    it('offers no sorter until there is more than one row to sort', () => {
      render(<KinCareRatesEditor data={{ serviceRates: { Walk: '1' }, serviceDurations: {} }} onSave={vi.fn()} />);
      expect(screen.queryByRole('group', { name: /sort kincare types/i })).toBeNull();
    });
    it('sorts by name', async () => {
      render(<KinCareRatesEditor data={threeTypes} onSave={vi.fn()} />);
      await userEvent.click(screen.getByRole('button', { name: 'Name' }));
      expect(nameOrder()).toEqual(['30Minute', 'Consultation', 'Overnight']);
    });
    it('sorts by rate, with an unset price last rather than free', async () => {
      render(<KinCareRatesEditor data={threeTypes} onSave={vi.fn()} />);
      await userEvent.click(screen.getByRole('button', { name: 'Rate' }));
      expect(nameOrder()).toEqual(['30Minute', 'Overnight', 'Consultation']);
    });
    it('sorts by duration, preferring the stored minutes over the name', async () => {
      // Overnight states no length in its name and is 720 minutes in the map.
      // Consultation states none anywhere, so it sorts last.
      render(<KinCareRatesEditor data={threeTypes} onSave={vi.fn()} />);
      await userEvent.click(screen.getByRole('button', { name: 'Duration' }));
      expect(nameOrder()).toEqual(['30Minute', 'Overnight', 'Consultation']);
    });
    /** Preview chip names, left to right. */
    function previewOrder(): Array<string | null | undefined> {
      const preview = screen.getByRole('list', { name: 'KinCare type preview' });
      return within(preview)
        .getAllByRole('listitem')
        .map((c) => c.querySelector('.nbw__service-name')?.textContent);
    }
    it('#1980: rows load in booking order, Booking order is the default chip, and no "As saved" is offered', () => {
      render(<KinCareRatesEditor data={threeTypes} onSave={vi.fn()} />);
      expect(nameOrder()).toEqual(['30Minute', 'Overnight', 'Consultation']);
      expect(screen.getByRole('button', { name: 'Booking order' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByRole('button', { name: 'As saved' })).toBeNull();
    });
    it('#1980: the same types in two key orders load the same, ties by name', () => {
      const durations = { 'Walk A': '30', 'Walk B': '30' };
      const { unmount } = render(
        <KinCareRatesEditor
          data={{ serviceRates: { 'Walk B': '1', '2Hrs': '2', 'Walk A': '3', '30Minute': '4' }, serviceDurations: durations }}
          onSave={vi.fn()}
        />,
      );
      const first = nameOrder();
      unmount();
      render(
        <KinCareRatesEditor
          data={{ serviceRates: { '30Minute': '4', 'Walk A': '3', '2Hrs': '2', 'Walk B': '1' }, serviceDurations: durations }}
          onSave={vi.fn()}
        />,
      );
      expect(first).toEqual(['30Minute', 'Walk A', 'Walk B', '2Hrs']);
      expect(nameOrder()).toEqual(first);
    });
    it('#1983: the preview stays in booking order when the table is sorted, and its tip claims no exact portal match', async () => {
      render(<KinCareRatesEditor data={threeTypes} onSave={vi.fn()} />);
      expect(previewOrder()).toEqual(['30Minute', 'Overnight', 'Consultation']);
      await userEvent.click(screen.getByRole('button', { name: 'Name' }));
      expect(nameOrder()).toEqual(['30Minute', 'Consultation', 'Overnight']);
      expect(previewOrder()).toEqual(['30Minute', 'Overnight', 'Consultation']);
      expect(document.body.textContent ?? '').not.toMatch(/exact chip the kinfolk|order matches the rows above/);
    });
    it('is a VIEW: sorting reorders nothing that gets saved, and edits still hit the right row', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(<KinCareRatesEditor data={threeTypes} onSave={onSave} />);
      await userEvent.click(screen.getByRole('button', { name: 'Name' }));
      // Third row on screen under this sort is Overnight. Editing it must
      // change Overnight and not whatever is third in the stored map.
      const overnightRate = screen.getByDisplayValue('80.00');
      await userEvent.clear(overnightRate);
      await userEvent.type(overnightRate, '90.00');
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(onSave).toHaveBeenCalledWith({
        serviceRates: { Overnight: '90.00', '30Minute': '15.00', Consultation: '' },
      });
    });
  });
  /**
   * ISSUE #1092. An overnight is twelve hours that can start at any time of
   * day, which no time block can hold, so a KinCare type can be booked at a
   * start time instead. The flag lives in the row and folds to
   * `serviceStartTimeBooking`, keyed by the type name, `true` entries only.
   */
  describe('you set the start time', () => {
    const overnight = {
      serviceRates: { Overnight: '80.00', Walk: '15.00' },
      serviceDurations: { Overnight: '720' },
    };
    function savedPatch(onSave: ReturnType<typeof vi.fn>) {
      return onSave.mock.calls[0]![0] as Partial<BusinessSettings>;
    }
    it('switching it on saves the type in serviceStartTimeBooking, and nothing else', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(<KinCareRatesEditor data={overnight} onSave={onSave} />);
      const toggle = screen.getByRole('switch', { name: 'You set the start time for Overnight' });
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      await userEvent.click(toggle);
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(onSave).toHaveBeenCalledWith({ serviceStartTimeBooking: { Overnight: true } });
    });
    it('shows a stored flag as on, and clearing it saves the map without the key', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor data={{ ...overnight, serviceStartTimeBooking: { Overnight: true } }} onSave={onSave} />,
      );
      const toggle = screen.getByRole('switch', { name: 'You set the start time for Overnight' });
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('button', SAVE)).toBeDisabled();
      await userEvent.click(toggle);
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(savedPatch(onSave).serviceStartTimeBooking).toEqual({});
    });
    it('renaming a flagged type carries the flag to the new name and drops the old key', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor data={{ ...overnight, serviceStartTimeBooking: { Overnight: true } }} onSave={onSave} />,
      );
      const name = screen.getByDisplayValue('Overnight');
      await userEvent.clear(name);
      await userEvent.type(name, 'Overnight Stay');
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(savedPatch(onSave).serviceStartTimeBooking).toEqual({ 'Overnight Stay': true });
      expect(savedPatch(onSave).serviceDurations).toEqual({ 'Overnight Stay': '720' });
    });
    it('removing a flagged type drops its key', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor data={{ ...overnight, serviceStartTimeBooking: { Overnight: true } }} onSave={onSave} />,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Remove Overnight' }));
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(savedPatch(onSave).serviceStartTimeBooking).toEqual({});
    });
    // #1593: a duplicate used to fold silently, last row winning, which lost
    // the first row's rate and flag. Both rows are refused by name now.
    it('refuses a duplicate name on both rows instead of letting the last one win', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor data={{ ...overnight, serviceStartTimeBooking: { Overnight: true } }} onSave={onSave} />,
      );
      const walk = screen.getByDisplayValue('Walk');
      await userEvent.clear(walk);
      await userEvent.type(walk, 'overnight');
      const names = nameInputs();
      for (const name of names) {
        expect(name).toHaveAccessibleErrorMessage('Two KinCare types are both called "' + name.value + '".');
      }
      expect(screen.getByRole('button', SAVE)).toBeDisabled();
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(onSave).not.toHaveBeenCalled();
    });
    it('refuses to save a flagged type with no length, and names it', async () => {
      // "Overnight" states no length in its name; with nothing typed either,
      // the server would book the visit with no end.
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor data={{ serviceRates: { Overnight: '80.00' }, serviceDurations: {} }} onSave={onSave} />,
      );
      await userEvent.click(screen.getByRole('switch', { name: 'You set the start time for Overnight' }));
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.getByText('"Overnight" needs a length so its end time can be worked out.')).toBeInTheDocument();
      // Typing a length clears the way.
      await userEvent.type(screen.getByLabelText('Duration (min)'), '720');
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(savedPatch(onSave).serviceStartTimeBooking).toEqual({ Overnight: true });
      expect(screen.queryByText(/needs a length/)).not.toBeInTheDocument();
    });
    it('accepts a length stated in the name in place of a typed one', async () => {
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <KinCareRatesEditor data={{ serviceRates: { 'Overnight 12Hrs': '80.00' }, serviceDurations: {} }} onSave={onSave} />,
      );
      await userEvent.click(screen.getByRole('switch', { name: 'You set the start time for Overnight 12Hrs' }));
      await userEvent.click(screen.getByRole('button', SAVE));
      expect(savedPatch(onSave).serviceStartTimeBooking).toEqual({ 'Overnight 12Hrs': true });
    });
    it('explains itself in a tooltip on the row, not a line of copy', () => {
      render(<KinCareRatesEditor data={overnight} onSave={vi.fn()} />);
      // #1098: the operator sets the time, so the visible label says so.
      expect(screen.getAllByText('You set the start time').length).toBeGreaterThan(0);
      expect(screen.queryByText('Book at a start time')).not.toBeInTheDocument();
      const toggle = screen.getByRole('switch', { name: 'You set the start time for Overnight' });
      const row = toggle.closest('.kinCareRates__startTime') as HTMLElement;
      expect(within(row).getByRole('tooltip', { hidden: true })).toHaveTextContent(
        'Kinfolk ask for the night. You set the start time when you approve the request. Use it for overnights.',
      );
    });
  });
  it('shows a fail-loud error and keeps Save enabled when the write rejects', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('permission-denied'));
    render(<KinCareRatesEditor data={{ serviceRates: {}, serviceDurations: {} }} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', ADD));
    await userEvent.type(screen.getByLabelText('Name'), 'Walk');
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(await screen.findByText(/permission-denied/i)).toBeInTheDocument();
    expect(screen.getByRole('button', SAVE)).toBeEnabled();
  });
});

/**
 * #1593, from the 2026-11-05 QA walk: a price of "abc" saved, and the preview
 * drew "$abc". Every column is held to the server's rule now, beside the
 * field, and Save waits on all of them.
 */
describe('KinCareRatesEditor checks (#1593)', () => {
  function renderWalk(onSave = vi.fn().mockResolvedValue(undefined)) {
    render(<KinCareRatesEditor data={{ serviceRates: { Walk: '10.00' }, serviceDurations: {} }} onSave={onSave} />);
    return onSave;
  }

  it.each([
    ['abc', 'Enter the price for "Walk" in dollars, like 25 or 25.50.'],
    ['1.234', 'Enter the price for "Walk" in dollars, like 25 or 25.50.'],
    ['-5', 'The price for "Walk" cannot be negative.'],
  ])('refuses a price of %j beside the rate, and Save stays off', async (typed, sentence) => {
    const onSave = renderWalk();
    const rate = screen.getByLabelText('Rate');
    await userEvent.clear(rate);
    await userEvent.type(rate, typed);
    expect(rate).toHaveAttribute('aria-invalid', 'true');
    expect(rate).toHaveAccessibleErrorMessage(sentence);
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('never draws a refused price on the preview chip', async () => {
    renderWalk();
    const rate = screen.getByLabelText('Rate');
    await userEvent.clear(rate);
    await userEvent.type(rate, 'abc');
    const preview = screen.getByRole('list', { name: 'KinCare type preview' });
    expect(within(preview).getByRole('listitem')).toHaveTextContent('WalkNo price set');
    expect(within(preview).queryByText(/\$abc/)).toBeNull();
    await userEvent.clear(rate);
    await userEvent.type(rate, '-5');
    expect(within(preview).queryByText(/\$-5/)).toBeNull();
  });

  it('a blank price is still legal and reads "No price set"', async () => {
    const onSave = renderWalk();
    await userEvent.clear(screen.getByLabelText('Rate'));
    expect(screen.getByLabelText('Rate')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('list', { name: 'KinCare type preview' })).toHaveTextContent('WalkNo price set');
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceRates: { Walk: '' } });
  });

  it.each(['0', '1441', '30.5', 'half'])('refuses a length of %j beside the duration', async (typed) => {
    renderWalk();
    const duration = screen.getByLabelText('Duration (min)');
    await userEvent.type(duration, typed);
    expect(duration).toHaveAccessibleErrorMessage('Enter the length of "Walk" in whole minutes, from 1 to 1440.');
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
  });

  it('fixing the value clears the sentence and saves it', async () => {
    const onSave = renderWalk();
    const rate = screen.getByLabelText('Rate');
    await userEvent.clear(rate);
    await userEvent.type(rate, 'abc');
    await userEvent.clear(rate);
    await userEvent.type(rate, '25.50');
    expect(rate).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceRates: { Walk: '25.50' } });
  });

  it('an added row with a price but no name is refused by name', async () => {
    renderWalk();
    await userEvent.click(screen.getByRole('button', ADD));
    const rates = screen.getAllByLabelText('Rate');
    await userEvent.type(rates[1]!, '20');
    expect(nameInputs()[1]).toHaveAccessibleErrorMessage('Every KinCare type needs a name.');
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
  });

  it('an added row nobody typed into is left out, not refused', async () => {
    const onSave = renderWalk();
    await userEvent.click(screen.getByRole('button', ADD));
    expect(screen.queryByRole('alert')).toBeNull();
    const rate = screen.getAllByLabelText('Rate')[0]!;
    await userEvent.clear(rate);
    await userEvent.type(rate, '12');
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceRates: { Walk: '12' } });
  });

  it('shows the server refusal sentence when the save is refused', async () => {
    const sentence = 'Enter the price for "Walk" in dollars, like 25 or 25.50.';
    renderWalk(
      vi.fn().mockRejectedValue(
        Object.assign(new Error(sentence), {
          details: { code: 'settings_refused', field: 'serviceRates', refusals: [{ field: 'serviceRates', message: sentence }] },
        }),
      ),
    );
    const rate = screen.getByLabelText('Rate');
    await userEvent.clear(rate);
    await userEvent.type(rate, '12');
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });
});
describe('KinCareRatesEditor, a stored bad price (#1783)', () => {
  const PRICE = 'Enter the price for "Walk" in dollars, like 25 or 25.50.';
  const stored = { serviceRates: { Walk: 'abc', Overnight: '80.00' }, serviceDurations: {} };
  it('shows its sentence beside the price as the editor opens, with Save off', () => {
    render(<KinCareRatesEditor data={stored} onSave={vi.fn()} />);
    // Rows load in booking order: no lengths, so Overnight then Walk (#1980).
    expect(screen.getAllByLabelText('Rate')[1]).toHaveAccessibleErrorMessage(PRICE);
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
  });
  it('saves a length edit, sending only the lengths', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<KinCareRatesEditor data={stored} onSave={onSave} />);
    await userEvent.type(screen.getAllByLabelText('Duration (min)')[0]!, '720');
    expect(screen.getByRole('button', SAVE)).toBeEnabled();
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceDurations: { Overnight: '720' } });
  });
  it('refuses the price once it is edited to another bad value, and saves a good one', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<KinCareRatesEditor data={stored} onSave={onSave} />);
    const price = screen.getAllByLabelText('Rate')[1]!;
    await userEvent.type(price, 'd');
    expect(price).toHaveAccessibleErrorMessage(PRICE);
    expect(screen.getByRole('button', SAVE)).toBeDisabled();
    await userEvent.clear(price);
    await userEvent.type(price, '25');
    expect(screen.getByRole('button', SAVE)).toBeEnabled();
    await userEvent.click(screen.getByRole('button', SAVE));
    expect(onSave).toHaveBeenCalledWith({ serviceRates: { Walk: '25', Overnight: '80.00' } });
  });
});
