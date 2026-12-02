// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ExpirationRow } from '../../api/expirations';
import { localDateIso } from '../../lib/invoiceFormat';

const { listExpirations, upsertExpiration, useCollection } = vi.hoisted(() => ({
  listExpirations: vi.fn(),
  upsertExpiration: vi.fn(),
  useCollection: vi.fn(),
}));
vi.mock('../../api/expirations', async (orig) => ({
  ...(await orig<typeof import('../../api/expirations')>()),
  listExpirations,
  upsertExpiration,
}));
// The household picker reads the roster only while the form is open.
vi.mock('../../lib/firestore', () => ({ useCollection }));

import { ExpirationCountdownWidget } from './ExpirationCountdownWidget';

function exp(over: Partial<ExpirationRow> = {}): ExpirationRow {
  return { _id: 'e1', label: 'Gate code', dateIso: localDateIso(new Date()), kind: 'gateCode', ...over };
}

beforeEach(() => {
  listExpirations.mockReset();
  upsertExpiration.mockReset();
  useCollection.mockReset();
  useCollection.mockReturnValue({
    status: 'ready',
    data: [
      { _id: 'kf1', firstName: 'Ada', lastName: 'Brooks' },
      { _id: 'kf2', firstName: 'Cy', lastName: 'Adams' },
      { _id: 'kf3', firstName: 'Old', lastName: 'Gone', status: 'archived' },
    ],
  });
});

// #2285: no screen added or edited an expiration, so the card stayed empty for good.
describe('ExpirationCountdownWidget #2285 add and edit', () => {
  it('offers Add on an empty list, saves a new row with its household, then reloads', async () => {
    listExpirations.mockResolvedValue([]);
    upsertExpiration.mockResolvedValue({ id: 'e9' });
    render(<ExpirationCountdownWidget />);
    expect(await screen.findByText(/nothing lapses/i)).toBeInTheDocument();
    expect(useCollection).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Add expiration' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add expiration' });
    const household = within(dialog).getByLabelText('Household');
    expect(within(household).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'No household',
      'Cy Adams',
      'Ada Brooks',
    ]);
    fireEvent.change(within(dialog).getByLabelText('What expires'), { target: { value: 'Side gate code' } });
    fireEvent.change(within(dialog).getByLabelText('Kind'), { target: { value: 'gateCode' } });
    fireEvent.change(within(dialog).getByLabelText('Expires on'), { target: { value: '2027-03-01' } });
    fireEvent.change(household, { target: { value: 'kf1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add expiration' }));

    await waitFor(() =>
      expect(upsertExpiration).toHaveBeenCalledWith({
        label: 'Side gate code',
        dateIso: '2027-03-01',
        kind: 'gateCode',
        kinfolkId: 'kf1',
      }),
    );
    await waitFor(() => expect(listExpirations).toHaveBeenCalledTimes(2));
  });

  it('opens a row with its household chosen, and takes the household off when set to none', async () => {
    listExpirations.mockResolvedValue([exp({ _id: 'e4', label: 'Rabies cert', kind: 'vetRecord', kinfolkId: 'kf1' })]);
    upsertExpiration.mockResolvedValue({ id: 'e4' });
    render(<ExpirationCountdownWidget />);
    await screen.findByText('Rabies cert');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Rabies cert' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit expiration' });
    expect(within(dialog).getByLabelText('What expires')).toHaveValue('Rabies cert');
    expect(within(dialog).getByLabelText('Kind')).toHaveValue('vetRecord');
    expect(within(dialog).getByLabelText('Household')).toHaveValue('kf1');
    fireEvent.change(within(dialog).getByLabelText('Household'), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(upsertExpiration).toHaveBeenCalledWith(
        expect.objectContaining({ expirationId: 'e4', label: 'Rabies cert', kind: 'vetRecord', kinfolkId: '' }),
      ),
    );
  });

  it('keeps an archived household on a row that already has it', async () => {
    listExpirations.mockResolvedValue([exp({ _id: 'e5', label: 'Old card', kinfolkId: 'kf3' })]);
    upsertExpiration.mockResolvedValue({ id: 'e5' });
    render(<ExpirationCountdownWidget />);
    await screen.findByText('Old card');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Old card' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit expiration' });
    expect(within(dialog).getByLabelText('Household')).toHaveValue('kf3');
    fireEvent.change(within(dialog).getByLabelText('What expires'), { target: { value: 'Old card 2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(upsertExpiration).toHaveBeenCalledWith(expect.objectContaining({ kinfolkId: 'kf3' })));
  });

  it('keeps the form open with the error when the save fails', async () => {
    listExpirations.mockResolvedValue([exp({ _id: 'e4', label: 'Rabies cert' })]);
    upsertExpiration.mockRejectedValue(new Error('Sign-in required.'));
    render(<ExpirationCountdownWidget />);
    await screen.findByText('Rabies cert');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Rabies cert' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit expiration' });
    fireEvent.change(within(dialog).getByLabelText('What expires'), { target: { value: 'Rabies' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByText('Sign-in required.')).toBeInTheDocument();
    expect(listExpirations).toHaveBeenCalledTimes(1);
  });

  it('lists lapsed rows on "Show all", so they can be edited too', async () => {
    listExpirations.mockResolvedValue([exp({ _id: 'old', label: 'Old license', dateIso: '2020-01-01' })]);
    render(<ExpirationCountdownWidget />);
    expect(await screen.findByText(/nothing lapses/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 1' }));
    expect(screen.getByText('Old license')).toBeInTheDocument();
    expect(screen.getByText('Lapsed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Old license' })).toBeInTheDocument();
  });
});

describe('ExpirationCountdownWidget', () => {
  it('lists the upcoming expiries with a countdown', async () => {
    listExpirations.mockResolvedValue([exp({ label: 'Front gate code', dateIso: localDateIso(new Date()) })]);
    render(<ExpirationCountdownWidget />);

    expect(await screen.findByText('Front gate code')).toBeInTheDocument();
    expect(screen.getByText('Today')).toBeInTheDocument();
  });
  // #2288: the stored kind reads as plain words, never the key.
  it.each([
    ['gateCode', 'Gate code'],
    ['vetRecord', 'Vet record'],
    ['card', 'Card'],
    ['license', 'License'],
    ['other', 'Other'],
    ['somethingElse', 'Other'],
  ])('kind %s reads "%s"', async (kind, words) => {
    listExpirations.mockResolvedValue([exp({ label: 'Front gate', kind })]);
    render(<ExpirationCountdownWidget />);
    expect(await screen.findByText('Front gate')).toBeInTheDocument();
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText(kind)).not.toBeInTheDocument();
  });

  it('shows the empty state (not an error) when nothing lapses soon', async () => {
    listExpirations.mockResolvedValue([exp({ label: 'Old license', dateIso: '2020-01-01' })]);
    render(<ExpirationCountdownWidget />);
    expect(await screen.findByText(/nothing lapses/i)).toBeInTheDocument();
  });

  it('fails loud (names the callable) when the load rejects', async () => {
    listExpirations.mockRejectedValue(new Error('permission-denied'));
    render(<ExpirationCountdownWidget />);
    expect(await screen.findByText(/Could not load:.*permission-denied/i)).toBeInTheDocument();
  });
});
