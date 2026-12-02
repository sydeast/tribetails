// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { ToastProvider } from './Toast';

function render(ui: ReactElement) {
  return rtlRender(<ToastProvider>{ui}</ToastProvider>);
}

const { createKinfolk, mapboxSuggest, mapboxRetrieve, saveEmergencyContacts } = vi.hoisted(() => ({
  createKinfolk: vi.fn(),
  mapboxSuggest: vi.fn(),
  mapboxRetrieve: vi.fn(),
  saveEmergencyContacts: vi.fn(),
}));
vi.mock('../api/directoryWrite', async () => {
  const actual = await vi.importActual<typeof import('../api/directoryWrite')>('../api/directoryWrite');
  return { ...actual, createKinfolk };
});
// The Address field is now AddressAutofillField, which debounces a real
// `mapboxSearch` callable 250 ms after the last keystroke. Typing an address in
// a test here would otherwise reach for Firebase after the assertion ran.
vi.mock('../api/mapbox', async () => {
  const actual = await vi.importActual<typeof import('../api/mapbox')>('../api/mapbox');
  return { ...actual, mapboxSuggest, mapboxRetrieve };
});
vi.mock('../api/emergencyContacts', async () => {
  const actual = await vi.importActual<typeof import('../api/emergencyContacts')>('../api/emergencyContacts');
  return { ...actual, saveEmergencyContacts };
});

import { AddKinfolkDialog } from './AddKinfolkDialog';
import { EMERGENCY_CONTACT_REQUIRED } from '../api/emergencyContacts';
import {
  clearDiscardedAddKinfolk,
  clearDuplicateAddKinfolk,
  clearPendingAddKinfolk,
  readDiscardedAddKinfolk,
  readDuplicateAddKinfolk,
  readPendingAddKinfolk,
  savePendingAddKinfolk,
} from '../lib/pendingAddKinfolk';
import { OfflineCallError } from '../lib/offlineWrite';

async function fillHousehold() {
  await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
  await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
  await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' }), '(512) 555-0134');
}

async function fillContact(name = 'Rae Halbrook', phone = '5125550199') {
  await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), name);
  await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), phone);
}

beforeEach(() => {
  sessionStorage.clear();
  for (const uid of ['op-1', 'op-2']) {
    clearPendingAddKinfolk(uid);
    clearDiscardedAddKinfolk(uid);
    clearDuplicateAddKinfolk(uid);
  }
  createKinfolk.mockReset();
  mapboxSuggest.mockReset().mockResolvedValue([]);
  mapboxRetrieve.mockReset();
  saveEmergencyContacts.mockReset().mockResolvedValue([]);
});

describe('AddKinfolkDialog', () => {
  it('opens blank, status defaulted to active', () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    expect(screen.getByLabelText('First name')).toHaveValue('');
    expect(screen.getByLabelText('Last name')).toHaveValue('');
    expect(screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' })).toHaveValue('');
    expect(screen.getByLabelText('Email')).toHaveValue('');
    expect(screen.getByLabelText('Address')).toHaveValue('');
    expect(screen.getByLabelText('Status')).toHaveValue('active');
  });

  it('offers exactly the create-only prospect/active status choice', () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Prospect', 'Active']);
  });

  it('creates the household with the trimmed fields and reports success via onCreated', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-1', duplicateOf: null });
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} />);

    await userEvent.type(screen.getByLabelText('First name'), '  Jamie  ');
    await userEvent.type(screen.getByLabelText('Last name'), '  Halbrook  ');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' }), '(512) 555-0134');
    await userEvent.type(screen.getByLabelText('Email'), 'jamie@example.com');
    await userEvent.type(screen.getByLabelText('Address'), '123 Bark Ave');
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');

    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    await waitFor(() =>
      expect(createKinfolk).toHaveBeenCalledWith({
        firstName: '  Jamie  ',
        lastName: '  Halbrook  ',
        phoneNumber: '(512) 555-0134',
        email: 'jamie@example.com',
        status: 'active',
        serviceAddress: '123 Bark Ave',
      }, null, ['5125550190']),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('new-kf-1'));
  });

  // #1013 sweep: Add kinfolk had no confirmation at all on the clean success
  // path (household + contact both saved).
  it('#1013: confirms a create with a toast naming the household', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-1', duplicateOf: null });
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' }), '(512) 555-0134');
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    expect(await screen.findByText('Added Jamie Halbrook.')).toBeInTheDocument();
  });

  it('offers Mapbox suggestions on the address, and saves the RESOLVED address (#12)', async () => {
    mapboxSuggest.mockResolvedValue([
      { name: 'Bark House', fullAddress: '123 Bark Ave, Austin TX 78701', mapboxId: 'id-1', placeFormatted: 'Austin TX' },
    ]);
    mapboxRetrieve.mockResolvedValue('123 Bark Ave, Austin TX 78701');
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-2', duplicateOf: null });
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);

    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
    await userEvent.type(screen.getByLabelText('Email'), 'jamie@example.com');
    await userEvent.type(screen.getByLabelText('Address'), '123 Bark');
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');

    await userEvent.click(await screen.findByRole('button', { name: /Bark House/ }));
    await waitFor(() => expect(screen.getByLabelText('Address')).toHaveValue('123 Bark Ave, Austin TX 78701'));

    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await waitFor(() =>
      expect(createKinfolk).toHaveBeenCalledWith(
        expect.objectContaining({ serviceAddress: '123 Bark Ave, Austin TX 78701' }),
        null,
        expect.any(Array),
      ),
    );
  });

  it('still creates the household when the address lookup fails (autofill is additive)', async () => {
    mapboxSuggest.mockRejectedValue(new Error('mapbox_502'));
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-3', duplicateOf: null });
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);

    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
    await userEvent.type(screen.getByLabelText('Email'), 'jamie@example.com');
    await userEvent.type(screen.getByLabelText('Address'), '9 Unmapped Rd');
    expect(await screen.findByText(/address lookup failed: mapbox_502/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');

    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await waitFor(() =>
      expect(createKinfolk).toHaveBeenCalledWith(expect.objectContaining({ serviceAddress: '9 Unmapped Rd' }), null, expect.any(Array)),
    );
  });

  it('rejects a blank first/last name without calling createKinfolk', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    // #1951: both names, and the missing contact, on the same press.
    expect(await screen.findByText("First name can't be blank.")).toBeInTheDocument();
    expect(screen.getByText("Last name can't be blank.")).toBeInTheDocument();
    expect(screen.getByText('The primary kinfolk needs a phone number or an email.')).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(3);
    expect(createKinfolk).not.toHaveBeenCalled();
  });

  // #1951: the walk saved "abc" as a phone and a word with no @ sign as an email,
  // and only then heard about the Emergency Contact's "xyz".
  it('#1951: letters for a phone and an email with no @ are refused beside their fields, and nothing is created', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' }), 'abc');
    await userEvent.type(screen.getByLabelText('Email'), 'catch');
    await fillContact('Rae Halbrook', 'xyz');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    expect(await screen.findByText('Enter a 10 digit phone number, or 11 starting with 1.')).toBeInTheDocument();
    expect(screen.getByText("That email address doesn't look right.")).toBeInTheDocument();
    expect(screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-describedby', 'add-kinfolk-email-error');
    // The Emergency Contact's phone is named on the same press, not after a create.
    expect(screen.getByText("An Emergency Contact's phone needs 10 digits, or 11 starting with 1.")).toBeInTheDocument();
    expect(createKinfolk).not.toHaveBeenCalled();
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^add kinfolk$/i })).toBeEnabled();
  });

  it('#1951: an Emergency Contact phone of letters alone is refused before the household is created', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await fillHousehold();
    await fillContact('Rae Halbrook', 'xyz');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    expect(await screen.findByText("An Emergency Contact's phone needs 10 digits, or 11 starting with 1.")).toBeInTheDocument();
    expect(createKinfolk).not.toHaveBeenCalled();
  });

  it('#1951: a bad phone says so as soon as the field is left, and clears once it is fixed', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    const phone = screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' });
    await userEvent.type(phone, '555-01');
    await userEvent.tab();
    expect(await screen.findByText('Enter a 10 digit phone number, or 11 starting with 1.')).toBeInTheDocument();
    await userEvent.clear(phone);
    await userEvent.type(phone, '(805) 555-0134');
    expect(screen.queryByText('Enter a 10 digit phone number, or 11 starting with 1.')).toBeNull();
  });

  it('#1951: a blank email is fine when a phone is given, and a fixed form creates', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-9', duplicateOf: null });
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await waitFor(() => expect(createKinfolk).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("That email address doesn't look right.")).toBeNull();
  });

  it('surfaces a required-field error on blur alone, before any save attempt (AO-44)', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    // Focus first name, then leave it blank. The error appears without a save click,
    // and the still-untouched last-name field stays silent.
    await userEvent.click(screen.getByLabelText('First name'));
    await userEvent.tab();
    expect(await screen.findByText(/first name can't be blank/i)).toBeInTheDocument();
    expect(screen.queryByText(/last name can't be blank/i)).toBeNull();
    expect(createKinfolk).not.toHaveBeenCalled();
  });

  it('disables Cancel and Add while a create is in flight', async () => {
    let resolveCreate!: (res: { kinfolkId: string; duplicateOf: string | null }) => void;
    createKinfolk.mockReturnValue(new Promise((resolve) => (resolveCreate = resolve)));
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);

    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
    await userEvent.type(screen.getByLabelText('Email'), 'jamie@example.com');
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    expect(screen.getByRole('button', { name: /adding/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^cancel$/i })).toBeDisabled();
    expect(screen.getByLabelText('First name')).toBeDisabled();

    resolveCreate({ kinfolkId: 'new-kf-2', duplicateOf: null });
    await waitFor(() => expect(screen.queryByRole('button', { name: /adding/i })).toBeNull());
  });

  it('fails loud on a rejected create: names the call, keeps the dialog open, never calls onCreated', async () => {
    createKinfolk.mockRejectedValue(new Error('permission-denied'));
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} />);

    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
    await userEvent.type(screen.getByLabelText('Email'), 'jamie@example.com');
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    expect(await screen.findByText(/Could not create:.*permission-denied/i)).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^add kinfolk$/i })).toBeEnabled();
  });

  it('calls onClose (discarding the draft) when Cancel is clicked', async () => {
    const onClose = vi.fn();
    render(<AddKinfolkDialog onClose={onClose} onCreated={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(createKinfolk).not.toHaveBeenCalled();
  });

  // #829, ruling 2026-09-27: "PK: contact info required".
  it('requires a phone or an email for the primary before anything is created', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.type(screen.getByLabelText('Last name'), 'Halbrook');
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    expect(await screen.findByText('The primary kinfolk needs a phone number or an email.')).toBeInTheDocument();
    expect(createKinfolk).not.toHaveBeenCalled();
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
  });

  it('requires an Emergency Contact before anything is created', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await fillHousehold();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    expect(await screen.findByText('A household needs at least one Emergency Contact.')).toBeInTheDocument();
    expect(createKinfolk).not.toHaveBeenCalled();
  });

  it('titles the section "Emergency Contacts", with its sentence behind an info button beside the title', async () => {
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    // #1758: the heading is named by its title alone; the tip is its sibling
    // and its description, so the sentence still reaches a screen reader.
    const heading = screen.getByRole('heading', { name: 'Emergency Contacts' });
    expect(heading.textContent).toBe('Emergency Contacts');
    expect(heading).toHaveAccessibleDescription('Called only when no kinfolk can be reached.');
    const row = heading.parentElement as HTMLElement;
    const tip = within(row).getByRole('tooltip', { hidden: true });
    expect(tip).toHaveTextContent('Called only when no kinfolk can be reached.');
    await userEvent.click(within(row).getByRole('button', { name: 'About this section' }));
    expect(tip).toBeVisible();
  });

  // #829 review item 6.
  it('closing with the household created but its contact unsaved names that household to the caller', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-9', duplicateOf: null });
    saveEmergencyContacts.mockRejectedValue(new Error('deadline-exceeded'));
    const onLeftWithoutContact = vi.fn();
    const onClose = vi.fn();
    render(<AddKinfolkDialog onClose={onClose} onCreated={vi.fn()} onLeftWithoutContact={onLeftWithoutContact} />);
    await fillHousehold();
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550199');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await screen.findByText(/deadline-exceeded/);
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onLeftWithoutContact).toHaveBeenCalledWith('new-kf-9');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closing before anything was created reports no household', async () => {
    const onLeftWithoutContact = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} onLeftWithoutContact={onLeftWithoutContact} />);
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onLeftWithoutContact).not.toHaveBeenCalled();
  });

  it('creates the household, then saves its contact', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-1', duplicateOf: null });
    saveEmergencyContacts.mockResolvedValue([]);
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} />);
    await fillHousehold();
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('new-kf-1'));
    expect(saveEmergencyContacts).toHaveBeenCalledWith('new-kf-1', [{ name: 'Rae Halbrook', phone: '5125550190', relationship: '' }]);
  });

  it('when the contact save fails, says so and retries only the contact, never a second household', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-1', duplicateOf: null });
    saveEmergencyContacts.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce([]);
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} />);
    await fillHousehold();
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    expect(await screen.findByText(/^network The household was created/)).toBeInTheDocument();
    expect(screen.queryByText(/Could not save/)).toBeNull();
    expect(onCreated).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Save Emergency Contact' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('new-kf-1'));
    expect(createKinfolk).toHaveBeenCalledTimes(1);
  });

  it('re-validates the contact on retry: clearing it after a failed save refuses locally, never a second callable call', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-1', duplicateOf: null });
    saveEmergencyContacts.mockRejectedValueOnce(new Error('network'));
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} />);
    await fillHousehold();
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Halbrook');
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }), '5125550190');
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    expect(await screen.findByText(/^network The household was created/)).toBeInTheDocument();
    expect(screen.queryByText(/Could not save/)).toBeNull();
    expect(saveEmergencyContacts).toHaveBeenCalledTimes(1);

    // The editor is still live during the retry (#829): clear it, then retry.
    await userEvent.clear(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }));
    await userEvent.clear(screen.getByLabelText('Phone', { selector: '#add-kinfolk-ec-0-phone' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Emergency Contact' }));

    expect(await screen.findByText(EMERGENCY_CONTACT_REQUIRED)).toBeInTheDocument();
    // Refused locally: no second round trip, and never a second household.
    expect(saveEmergencyContacts).toHaveBeenCalledTimes(1);
    expect(createKinfolk).toHaveBeenCalledTimes(1);
    expect(onCreated).not.toHaveBeenCalled();
  });

  // #890: the created household outlives the dialog.
  it('after a failed contact save and a close, reopening Add continues that household instead of creating another', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'kf-890', duplicateOf: null });
    saveEmergencyContacts.mockRejectedValueOnce(new Error('deadline-exceeded'));
    const first = render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} operatorUid="op-1" />);
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await screen.findByText(/deadline-exceeded/);
    // The contact is corrected during the retry, then the operator walks away.
    await userEvent.clear(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }));
    await userEvent.type(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' }), 'Rae Park');
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    first.unmount();

    saveEmergencyContacts.mockResolvedValueOnce([]);
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} operatorUid="op-1" />);
    expect(screen.queryByLabelText('First name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue adding the Emergency Contact for Jamie Halbrook' }));

    expect(screen.getByLabelText('First name')).toHaveValue('Jamie');
    expect(screen.getByLabelText('First name')).toBeDisabled();
    expect(screen.getByLabelText('Name', { selector: '#add-kinfolk-ec-0-name' })).toHaveValue('Rae Park');
    await userEvent.click(screen.getByRole('button', { name: 'Save Emergency Contact' }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('kf-890'));
    expect(saveEmergencyContacts).toHaveBeenLastCalledWith('kf-890', [{ name: 'Rae Park', phone: '5125550199', relationship: '' }]);
    expect(createKinfolk).toHaveBeenCalledTimes(1);
    expect(readPendingAddKinfolk('op-1')).toBeNull();
  });

  it('Discard starts a blank Add, writes nothing, and does not offer the household again', async () => {
    savePendingAddKinfolk('op-1', {
      kinfolkId: 'kf-left',
      household: { firstName: 'Jamie', lastName: 'Halbrook', phoneNumber: '', email: '', status: 'active', serviceAddress: '' },
      contacts: [{ name: 'Rae Park', phone: '5125550199', relationship: '' }],
    });
    const first = render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} operatorUid="op-1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));

    expect(screen.getByLabelText('First name')).toHaveValue('');
    expect(screen.getByLabelText('First name')).toBeEnabled();
    expect(screen.getByRole('button', { name: /^add kinfolk$/i })).toBeInTheDocument();
    expect(readPendingAddKinfolk('op-1')).toBeNull();
    expect(createKinfolk).not.toHaveBeenCalled();
    expect(saveEmergencyContacts).not.toHaveBeenCalled();

    first.unmount();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} operatorUid="op-1" />);
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  it('another operator is not offered someone else\'s pending household', () => {
    savePendingAddKinfolk('op-1', {
      kinfolkId: 'kf-left',
      household: { firstName: 'Jamie', lastName: 'Halbrook', phoneNumber: '', email: '', status: 'active', serviceAddress: '' },
      contacts: [],
    });
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} operatorUid="op-2" />);
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    expect(screen.getByLabelText('First name')).toHaveValue('');
  });

  // #907 review item 1(b): a duplicate is never reported as a success, and what was
  // typed is kept for that household's edit screen rather than dropped.
  it('a duplicateOf answer reports no success, saves nothing, and hands the typing to that household', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'kf-existing', duplicateOf: 'kf-existing' });
    const onCreated = vi.fn();
    const onDuplicate = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} onDuplicate={onDuplicate} operatorUid="op-1" />);
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    await waitFor(() => expect(onDuplicate).toHaveBeenCalledWith('kf-existing'));
    expect(onCreated).not.toHaveBeenCalled();
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
    expect(readPendingAddKinfolk('op-1')).toBeNull();
    expect(readDuplicateAddKinfolk('op-1', 'kf-existing')).toEqual({
      kinfolkId: 'kf-existing',
      household: { firstName: 'Jamie', lastName: 'Halbrook', phoneNumber: '(512) 555-0134', email: '', status: 'active', serviceAddress: '' },
      contacts: [{ name: 'Rae Halbrook', phone: '5125550199', relationship: '' }],
    });
  });

  it('with nowhere to hand the typing, a duplicateOf answer says so and keeps the form as typed', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'kf-existing', duplicateOf: 'kf-existing' });
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} />);
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    expect(await screen.findByText(/^Jamie Halbrook was already added a few minutes ago\./)).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Last name')).toHaveValue('Halbrook');
    expect(screen.getByLabelText('Last name')).toBeEnabled();
  });

  // #907 review item 1(a): Discard says the next Add is a new household.
  it('after Discard, the next create names the discarded household as ignoreDuplicateOf, once', async () => {
    savePendingAddKinfolk('op-1', {
      kinfolkId: 'kf-left',
      household: { firstName: 'Jamie', lastName: 'Halbrook', phoneNumber: '', email: '', status: 'active', serviceAddress: '' },
      contacts: [],
    });
    createKinfolk.mockResolvedValue({ kinfolkId: 'kf-new', duplicateOf: null });
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} operatorUid="op-1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(readDiscardedAddKinfolk('op-1')).toBe('kf-left');

    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('kf-new'));
    expect(createKinfolk).toHaveBeenCalledWith(expect.objectContaining({ firstName: 'Jamie' }), 'kf-left', expect.any(Array));
    expect(readDiscardedAddKinfolk('op-1')).toBeNull();
  });

  it('a create that fails keeps the discarded household for the retry', async () => {
    savePendingAddKinfolk('op-1', {
      kinfolkId: 'kf-left',
      household: { firstName: 'Jamie', lastName: 'Halbrook', phoneNumber: '', email: '', status: 'active', serviceAddress: '' },
      contacts: [],
    });
    createKinfolk.mockRejectedValueOnce(new Error('deadline-exceeded'));
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} operatorUid="op-1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));
    await screen.findByText(/deadline-exceeded/);
    expect(readDiscardedAddKinfolk('op-1')).toBe('kf-left');
  });

  // #907 review item 2.
  it('a household deleted while its contact was pending is dropped with "That household no longer exists."', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'kf-gone', duplicateOf: null });
    saveEmergencyContacts.mockRejectedValue(
      Object.assign(new Error('That household no longer exists.'), { code: 'functions/not-found' }),
    );
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} operatorUid="op-1" />);
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    expect(await screen.findByText('That household no longer exists.')).toBeInTheDocument();
    expect(readPendingAddKinfolk('op-1')).toBeNull();
    // The form opens for a fresh Add instead of retrying a household that is gone.
    expect(screen.getByLabelText('First name')).toBeEnabled();
    expect(screen.getByRole('button', { name: /^add kinfolk$/i })).toBeInTheDocument();
  });

  // #907 review item 8: Add goes through a callable now, so offline it is refused, not queued.
  it('offline, says plainly that nothing was sent', async () => {
    const offline = new OfflineCallError('createKinfolk');
    createKinfolk.mockRejectedValue(offline);
    const onCreated = vi.fn();
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={onCreated} operatorUid="op-1" />);
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByRole('button', { name: /^add kinfolk$/i }));

    expect(await screen.findByText(offline.message)).toBeInTheDocument();
    expect(screen.queryByText(/Could not create/)).toBeNull();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^add kinfolk$/i })).toBeEnabled();
  });
});
describe('AddKinfolkDialog keyboard (#1993, #1994)', () => {
  it('Enter in Phone adds the household, the same as the Add button', async () => {
    createKinfolk.mockResolvedValue({ kinfolkId: 'new-kf-1', duplicateOf: null });
    render(<AddKinfolkDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await fillHousehold();
    await fillContact();
    await userEvent.click(screen.getByLabelText('Phone', { selector: '#add-kinfolk-phone' }));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(createKinfolk).toHaveBeenCalledOnce());
  });
  it('Escape on a filled form asks before dropping it, and keeps it on "Keep editing"', async () => {
    const onClose = vi.fn();
    render(<AddKinfolkDialog onClose={onClose} onCreated={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('First name'), 'Jamie');
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('First name')).toHaveValue('Jamie');
  });
  it('Escape on a blank form closes at once', async () => {
    const onClose = vi.fn();
    render(<AddKinfolkDialog onClose={onClose} onCreated={vi.fn()} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
