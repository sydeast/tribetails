// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { SupplyList } from '../../api/supplies';

const { listSupplies, adjustSupply, upsertSupply } = vi.hoisted(() => ({
  listSupplies: vi.fn(),
  adjustSupply: vi.fn(),
  upsertSupply: vi.fn(),
}));
vi.mock('../../api/supplies', async (orig) => ({
  ...(await orig<typeof import('../../api/supplies')>()),
  listSupplies,
  adjustSupply,
  upsertSupply,
}));

import { SuppliesTrackerWidget } from './SuppliesTrackerWidget';

function list(over: Partial<SupplyList> = {}): SupplyList {
  return {
    lowCount: 1,
    supplies: [
      { _id: 's1', name: 'Poop bags', onHand: 2, par: 10, unit: 'rolls' },
      { _id: 's2', name: 'Treats', onHand: 40, par: 10, unit: 'bags' },
    ],
    ...over,
  };
}

beforeEach(() => {
  listSupplies.mockReset();
  adjustSupply.mockReset();
  upsertSupply.mockReset();
});

describe('SuppliesTrackerWidget', () => {
  it('headlines the low count and lists only the low supplies', async () => {
    listSupplies.mockResolvedValue(list());
    render(<SuppliesTrackerWidget />);

    expect(await screen.findByText('Poop bags')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument(); // lowCount headline
    expect(screen.getByText('2 / 10 rolls')).toBeInTheDocument();
    expect(screen.queryByText('Treats')).not.toBeInTheDocument(); // above par
  });

  it('restocks (+1) then reloads', async () => {
    listSupplies.mockResolvedValue(list());
    adjustSupply.mockResolvedValue({ onHand: 3 });
    render(<SuppliesTrackerWidget />);
    await screen.findByText('Poop bags');

    fireEvent.click(screen.getByRole('button', { name: '+1' }));

    await waitFor(() => expect(adjustSupply).toHaveBeenCalledWith('s1', 1));
    await waitFor(() => expect(listSupplies).toHaveBeenCalledTimes(2));
  });

  it('fails loud when the adjust rejects', async () => {
    listSupplies.mockResolvedValue(list());
    adjustSupply.mockRejectedValue(new Error('missing-supply'));
    render(<SuppliesTrackerWidget />);
    await screen.findByText('Poop bags');

    fireEvent.click(screen.getByRole('button', { name: '+1' }));
    expect(await screen.findByText(/Could not save:.*missing-supply/i)).toBeInTheDocument();
  });

  it('shows the stocked empty state when nothing is low', async () => {
    listSupplies.mockResolvedValue(
      list({ lowCount: 0, supplies: [{ _id: 's2', name: 'Treats', onHand: 40, par: 10, unit: 'bags' }] }),
    );
    render(<SuppliesTrackerWidget />);
    expect(await screen.findByText(/stocked above par/i)).toBeInTheDocument();
  });

  // #2285: no screen added or edited a supply, so the card stayed empty for good.
  describe('#2285 add and edit', () => {
    it('offers Add on an empty list and saves a new supply, then reloads', async () => {
      listSupplies.mockResolvedValue({ lowCount: 0, supplies: [] });
      upsertSupply.mockResolvedValue({ id: 'new-1' });
      render(<SuppliesTrackerWidget />);
      expect(await screen.findByText(/No supplies on the list yet/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Add supply' }));
      const dialog = await screen.findByRole('dialog', { name: 'Add supply' });
      const save = within(dialog).getByRole('button', { name: 'Add supply' });
      expect(save).toBeDisabled();
      fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: ' Poop bags ' } });
      fireEvent.change(within(dialog).getByLabelText('Unit'), { target: { value: 'rolls' } });
      fireEvent.change(within(dialog).getByLabelText('On hand'), { target: { value: '4' } });
      fireEvent.change(within(dialog).getByLabelText('Reorder level'), { target: { value: '10' } });
      fireEvent.click(save);

      await waitFor(() =>
        expect(upsertSupply).toHaveBeenCalledWith({ name: 'Poop bags', unit: 'rolls', onHand: 4, par: 10 }),
      );
      await waitFor(() => expect(listSupplies).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('opens a row with every stored field filled and saves it in place', async () => {
      listSupplies.mockResolvedValue(list());
      upsertSupply.mockResolvedValue({ id: 's1' });
      render(<SuppliesTrackerWidget />);
      await screen.findByText('Poop bags');

      fireEvent.click(screen.getByRole('button', { name: 'Edit Poop bags' }));
      const dialog = await screen.findByRole('dialog', { name: 'Edit supply' });
      expect(within(dialog).getByLabelText('Name')).toHaveValue('Poop bags');
      expect(within(dialog).getByLabelText('Unit')).toHaveValue('rolls');
      expect(within(dialog).getByLabelText('On hand')).toHaveValue(2);
      expect(within(dialog).getByLabelText('Reorder level')).toHaveValue(10);
      fireEvent.change(within(dialog).getByLabelText('Reorder level'), { target: { value: '6' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(upsertSupply).toHaveBeenCalledWith({ supplyId: 's1', name: 'Poop bags', unit: 'rolls', onHand: 2, par: 6 }),
      );
    });

    it('refuses a count that is not a whole number and does not save', async () => {
      listSupplies.mockResolvedValue(list());
      render(<SuppliesTrackerWidget />);
      await screen.findByText('Poop bags');
      fireEvent.click(screen.getByRole('button', { name: 'Edit Poop bags' }));
      const dialog = await screen.findByRole('dialog', { name: 'Edit supply' });
      fireEvent.change(within(dialog).getByLabelText('On hand'), { target: { value: '2.5' } });
      expect(within(dialog).getByRole('alert')).toHaveTextContent('Counts are whole numbers from 0 up.');
      expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled();
      expect(upsertSupply).not.toHaveBeenCalled();
    });

    it('keeps the form open with the error when the save fails', async () => {
      listSupplies.mockResolvedValue(list());
      upsertSupply.mockRejectedValue(new Error('Sign-in required.'));
      render(<SuppliesTrackerWidget />);
      await screen.findByText('Poop bags');
      fireEvent.click(screen.getByRole('button', { name: 'Edit Poop bags' }));
      const dialog = await screen.findByRole('dialog', { name: 'Edit supply' });
      fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Bags' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

      expect(await within(dialog).findByText('Sign-in required.')).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Edit supply' })).toBeInTheDocument();
      expect(listSupplies).toHaveBeenCalledTimes(1);
    });

    it('shows every supply on "Show all", so one above par can be edited too', async () => {
      listSupplies.mockResolvedValue(list());
      render(<SuppliesTrackerWidget />);
      await screen.findByText('Poop bags');
      expect(screen.queryByText('Treats')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Show all 2' }));
      expect(screen.getByText('Treats')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Treats' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Show low only' }));
      expect(screen.queryByText('Treats')).not.toBeInTheDocument();
    });
  });

  // 17.3 Home board alignment. A supply name is the one elastic thing in the
  // row, so it is the one thing that may be cut, and a cut name has to stay
  // readable some other way. Before this the name and the count shared a
  // stacked cell and neither truncated, so a long name widened the row, the
  // card, and the whole Home grid column it sat in.
  it('truncates a long supply name in its own cell and keeps it reachable', async () => {
    const longName = 'Extra absorbent lavender scented compostable waste bags, jumbo case';
    listSupplies.mockResolvedValue(
      list({ supplies: [{ _id: 's1', name: longName, onHand: 2, par: 10, unit: 'rolls' }] }),
    );
    render(<SuppliesTrackerWidget />);

    const name = await screen.findByTitle(longName);
    expect(name).toHaveClass('supply-row__name');
    expect(name.textContent).toBe(longName);
    // The count is a sibling cell, not nested inside the name, so the grid can
    // align it independently of however long the name is.
    expect(name.querySelector('.supply-row__count')).toBeNull();
    const row = name.closest('li');
    expect(row?.querySelector('.supply-row__count')?.textContent).toBe('2 / 10 rolls');
  });

  it('gives the failed-restock message the whole row rather than a grid cell', async () => {
    listSupplies.mockResolvedValue(list());
    adjustSupply.mockRejectedValue(new Error('missing-supply'));
    render(<SuppliesTrackerWidget />);
    await screen.findByText('Poop bags');

    fireEvent.click(screen.getByRole('button', { name: '+1' }));
    const message = await screen.findByRole('alert');
    expect(message.parentElement).toHaveClass('supply-row__error');
  });
});
