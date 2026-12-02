// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import type { KinfolkProfile } from '../api/kinfolkProfile';

const { getKinfolkProfile } = vi.hoisted(() => ({ getKinfolkProfile: vi.fn() }));
vi.mock('../api/kinfolkProfile', async (orig) => ({
  ...(await orig<typeof import('../api/kinfolkProfile')>()),
  getKinfolkProfile,
}));

const { updateKinfolkProfile, archiveKinfolk, unarchiveKinfolk } = vi.hoisted(() => ({
  updateKinfolkProfile: vi.fn(),
  archiveKinfolk: vi.fn(),
  unarchiveKinfolk: vi.fn(),
}));
vi.mock('../api/kinfolkProfileWrite', async (orig) => ({
  ...(await orig<typeof import('../api/kinfolkProfileWrite')>()),
  updateKinfolkProfile,
  archiveKinfolk,
  unarchiveKinfolk,
}));

// Service address is an AddressAutofillField now, which debounces a real
// `mapboxSearch` callable. Stubbed so this suite never reaches for Firebase.
const { mapboxSuggest, mapboxRetrieve } = vi.hoisted(() => ({
  mapboxSuggest: vi.fn(),
  mapboxRetrieve: vi.fn(),
}));
vi.mock('../api/mapbox', async (orig) => ({
  ...(await orig<typeof import('../api/mapbox')>()),
  mapboxSuggest,
  mapboxRetrieve,
}));

// The vet panel opens a live `vet_clinics` listener. Stubbed so this suite
// never touches Firestore, and so a test can hand the picker an exact catalog.
const { useCollection } = vi.hoisted(() => ({ useCollection: vi.fn() }));
vi.mock('../lib/firestore', () => ({ useCollection }));

// Tags editing lives here now (#681, moved off the read-only profile). The
// Tags panel (ProfileTagsSection) loads the vocab and persists tag edits
// through these three, the same mocks KinfolkProfile.test.tsx used to carry.
const getBusinessSettings = vi.fn();
vi.mock('../api/settings', () => ({ getBusinessSettings: () => getBusinessSettings() }));
const saveBusinessSettings = vi.fn();
vi.mock('../api/settingsWrite', () => ({ saveBusinessSettings: (patch: unknown) => saveBusinessSettings(patch) }));
const { updateKinfolkTags } = vi.hoisted(() => ({ updateKinfolkTags: vi.fn() }));
vi.mock('../api/directoryWrite', async (orig) => ({
  ...(await orig<typeof import('../api/directoryWrite')>()),
  updateKinfolkTags,
}));

const { saveEmergencyContacts } = vi.hoisted(() => ({ saveEmergencyContacts: vi.fn() }));
vi.mock('../api/emergencyContacts', async (orig) => ({
  ...(await orig<typeof import('../api/emergencyContacts')>()),
  saveEmergencyContacts,
}));

// #2161: Archive / Restore of a household is owner-only, like the server callable.
const access = vi.hoisted(() => ({ current: { status: 'admin' } as { status: string } | null }));
vi.mock('../lib/access', () => ({ useAdminAccess: () => access.current }));

import { KinfolkEdit } from './KinfolkEdit';
import type { VetClinic } from '../api/vetClinics';
import { mergeKinfolkProfile } from '../api/kinfolkProfile';
import { KINFOLK_EDIT_FIELDS } from '../api/kinfolkProfileWrite';
import { ToastProvider } from '../components/Toast';

function render(ui: ReactElement) {
  return rtlRender(<ToastProvider>{ui}</ToastProvider>);
}

function household(over: Record<string, unknown> = {}): KinfolkProfile {
  return mergeKinfolkProfile('kf1', {
    firstName: 'Jamie',
    lastName: 'Halbrook',
    phoneNumber: '(512) 555-0134',
    email: 'jamie@example.com',
    status: 'active',
    serviceAddress: '123 Bark Ave',
    gateCode: '4242',
    wifiPassword: 'sunflower-porch',
    emergencyContactName: 'Rae Halbrook',
    emergencyContactPhone: '512-555-0190',
    ...over,
  });
}

const CLINICS: VetClinic[] = [
  {
    _id: 'riverside',
    name: 'Riverside Animal Hospital',
    phone: '(512) 555-0100',
    address: '1 Mill St',
    isEmergency: false,
    verified: true,
  },
  {
    _id: 'er1',
    name: 'Austin Pet ER',
    phone: '(512) 555-0300',
    address: '4 Night Ln',
    isEmergency: true,
    verified: true,
  },
];
function mount(over: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
  getKinfolkProfile.mockResolvedValue(household(over));
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={onDone} onCancel={onCancel} {...props} />);
  return { onDone, onCancel };
}

/** The input under a given visible label. */
function fieldByLabel(label: string): HTMLInputElement | HTMLTextAreaElement {
  return screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement;
}

beforeEach(() => {
  access.current = { status: 'admin' };
  getKinfolkProfile.mockReset();
  updateKinfolkProfile.mockReset();
  archiveKinfolk.mockReset();
  unarchiveKinfolk.mockReset();
  mapboxSuggest.mockReset().mockResolvedValue([]);
  mapboxRetrieve.mockReset();
  useCollection.mockReset();
  useCollection.mockReturnValue({ status: 'ready', data: CLINICS });
  updateKinfolkProfile.mockResolvedValue(undefined);
  archiveKinfolk.mockResolvedValue(undefined);
  unarchiveKinfolk.mockResolvedValue(undefined);
  getBusinessSettings.mockReset();
  getBusinessSettings.mockResolvedValue({ householdTags: [], petTags: [] });
  saveBusinessSettings.mockReset();
  saveBusinessSettings.mockResolvedValue({ updatedAt: 'now', updatedBy: 'auntie' });
  updateKinfolkTags.mockReset();
  updateKinfolkTags.mockResolvedValue(undefined);
  saveEmergencyContacts.mockReset().mockResolvedValue([]);
});

describe('KinfolkEdit: rendering from data', () => {
  it('loads the household into the form', async () => {
    mount();
    expect(await screen.findByLabelText('First name')).toHaveValue('Jamie');
    expect(fieldByLabel('Last name')).toHaveValue('Halbrook');
    expect(fieldByLabel('Primary phone')).toHaveValue('(512) 555-0134');
    expect(fieldByLabel('Service address')).toHaveValue('123 Bark Ave');
    expect(await screen.findByLabelText('Name', { selector: '#kfedit-ec-0-name' })).toHaveValue('Rae Halbrook');
  });

  it('shows the loading skeleton, not an empty state, while the read is in flight', async () => {
    getKinfolkProfile.mockReturnValue(new Promise(() => undefined));
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText(/no details on file/i)).not.toBeInTheDocument();
  });

  it('marks the current status as the selected option', async () => {
    mount({ status: 'prospect' });
    await screen.findByLabelText('First name');
    expect(screen.getByRole('radio', { name: 'Prospect' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Active' })).toHaveAttribute('aria-checked', 'false');
  });

  /** #680: renamed from "Emergency" so it is not mistaken for the vet panels. */
  it('heads the emergency contact panel "Emergency Contacts"', async () => {
    mount();
    expect(await screen.findByRole('heading', { name: 'Emergency Contacts' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Emergency' })).toBeNull();
  });
});

/**
 * #681: household tags moved here from the read-only profile, which now shows
 * them as pills in the hero instead of a full editor panel.
 */
describe('KinfolkEdit: household tags', () => {
  it('shows and edits household tags, saving via updateKinfolkTags', async () => {
    mount({ tags: ['VIP'] });
    expect(await screen.findByText('VIP')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/add a household tag/i), 'Slow pay{Enter}');
    // #2669: with the household's name and the list before, for the Activity Log line.
    await waitFor(() =>
      expect(updateKinfolkTags).toHaveBeenCalledWith('kf1', ['VIP', 'Slow pay'], {
        householdName: expect.stringContaining('Jamie'),
        previous: ['VIP'],
      }),
    );
  });

  /**
   * #1271: a tag removal saves on its own. Cancel, Save and Archive used to stay
   * live while it was unacknowledged, so the screen could be left and the page
   * reloaded with the write in flight, and the tag came back.
   */
  it('holds Cancel, Save and Archive, with Save reading Saving…, until a tag removal is acknowledged', async () => {
    let ack: () => void = () => undefined;
    updateKinfolkTags.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          ack = resolve;
        }),
    );
    const { onCancel, onDone } = mount({ tags: ['VIP', 'Slow pay'] });
    await screen.findByText('Slow pay');
    await userEvent.click(screen.getByRole('button', { name: 'Remove Slow pay tag' }));
    expect(updateKinfolkTags).toHaveBeenCalledWith('kf1', ['VIP'], expect.objectContaining({ previous: ['VIP', 'Slow pay'] }));

    const saving = screen.getByRole('button', { name: 'Saving…' });
    expect(saving).toBeDisabled();
    expect(saving).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    const cancels = screen.getAllByRole('button', { name: 'Cancel' });
    expect(cancels).toHaveLength(2);
    for (const c of cancels) expect(c).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeDisabled();
    for (const c of cancels) await userEvent.click(c);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    ack();
    expect(await screen.findByRole('button', { name: 'Save changes' })).toBeEnabled();
    for (const c of screen.getAllByRole('button', { name: 'Cancel' })) expect(c).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeEnabled();
    const [headerCancel] = screen.getAllByRole('button', { name: 'Cancel' });
    if (!headerCancel) throw new Error('no Cancel');
    await userEvent.click(headerCancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('releases the leave controls after a refused tag save and keeps the error on screen', async () => {
    updateKinfolkTags.mockRejectedValue(new Error('permission-denied'));
    mount({ tags: ['VIP'] });
    await screen.findByText('VIP');
    await userEvent.click(screen.getByRole('button', { name: 'Remove VIP tag' }));
    expect(await screen.findByText(/Couldn't save tags: permission-denied/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    for (const c of screen.getAllByRole('button', { name: 'Cancel' })) expect(c).toBeEnabled();
  });
});

describe('KinfolkEdit: service address autofill (#12)', () => {
  it('does not spend a Mapbox lookup on the address the household loaded with', async () => {
    mount();
    await screen.findByLabelText('First name');
    expect(mapboxSuggest).not.toHaveBeenCalled();
  });
  it('suggests, resolves, and SAVES the picked address', async () => {
    mapboxSuggest.mockResolvedValue([
      { name: 'Bark House', fullAddress: '123 Bark Ave, Austin TX 78701', mapboxId: 'id-1', placeFormatted: 'Austin TX' },
    ]);
    mapboxRetrieve.mockResolvedValue('123 Bark Ave, Austin TX 78701');
    mount();
    await screen.findByLabelText('First name');
    await userEvent.type(fieldByLabel('Service address'), 'nue');
    await userEvent.click(await screen.findByRole('button', { name: /Bark House/ }));
    await waitFor(() => expect(fieldByLabel('Service address')).toHaveValue('123 Bark Ave, Austin TX 78701'));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() =>
      expect(updateKinfolkProfile).toHaveBeenCalledWith(
        'kf1',
        expect.objectContaining({ serviceAddress: '123 Bark Ave, Austin TX 78701' }),
        expect.any(String),
      ),
    );
  });
  it('saves a hand-typed address after a failed lookup (autofill never blocks the save)', async () => {
    mapboxSuggest.mockRejectedValue(new Error('mapbox_502'));
    mount();
    await screen.findByLabelText('First name');
    await userEvent.type(fieldByLabel('Service address'), 'nue, Austin TX');
    expect(await screen.findByText(/address lookup failed: mapbox_502/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() =>
      expect(updateKinfolkProfile).toHaveBeenCalledWith(
        'kf1',
        expect.objectContaining({ serviceAddress: '123 Bark Avenue, Austin TX' }),
        expect.any(String),
      ),
    );
  });
});
/**
 * THE VET PANEL IS GONE FROM THIS SCREEN, and its absence is the assertion.
 *
 * Operator ruling 2026-08-01: "vet info lives on household data, it can be seen
 * on the kin profile" (page-specs 04-kinfolk-profile.md item 3). This screen
 * used to write eight `vetClinic*` / `emergencyVetClinic*` keys onto the kinfolk
 * doc, which is what made that doc a second writable copy of a fact
 * `household_data` already owned, with nothing tying them together.
 *
 * The two describes replaced here ("vet clinic picker (#13)" and "LEGACY
 * string-only vet fields") tested that authoring. They are not weakened
 * coverage, they are coverage of a write path that must no longer exist, and
 * the tests below assert exactly that.
 */
describe('KinfolkEdit: the vet is not authored here any more', () => {
  it('offers no vet picker', async () => {
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByLabelText(/vet clinic/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/emergency vet/i)).not.toBeInTheDocument();
  });
  it('renders no vet panel', async () => {
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByText('Vet clinic')).not.toBeInTheDocument();
  });
  it('sends NO vet key in the save patch, so kinfolk cannot hold a second copy', async () => {
    mount();
    await screen.findByLabelText('First name');
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalled());
    const patch = updateKinfolkProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    for (const key of Object.keys(patch)) {
      expect(key.toLowerCase()).not.toContain('vetclinic');
    }
  });
  it('leaves a legacy household s stored vet strings untouched by a save', async () => {
    // `updateDoc` is a field-level merge, so a key the patch omits is left
    // alone rather than cleared. The A2 migration is what removes them.
    mount();
    await screen.findByLabelText('First name');
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalled());
    expect(updateKinfolkProfile.mock.calls[0]?.[1]).not.toHaveProperty('vetClinicName');
  });
});
describe('KinfolkEdit: join date', () => {
  it('is a date picker, not a free text box', async () => {
    mount({ joinDate: '2026-07-24' });
    const field = await screen.findByLabelText('Join date');
    expect(field).toHaveAttribute('type', 'date');
    expect(field).toHaveValue('2026-07-24');
  });

  it('opens a legacy UTC timestamp on the right day and says the time is dropped', async () => {
    mount({ joinDate: '2026-07-24T12:34:56.789Z' });
    expect(await screen.findByLabelText('Join date')).toHaveValue('2026-07-24');
    expect(screen.getByText(/2026-07-24T12:34:56\.789Z/)).toBeInTheDocument();
  });

  /**
   * The trap this guards against: a stricter schema plus a legacy value the
   * picker cannot render would leave the operator staring at an error on a field
   * they never touched, unable to save the phone number they came to fix.
   */
  it('lets an unreadable legacy value be fixed rather than blocking the save', async () => {
    mount({ joinDate: '07/24/2026' });
    const field = await screen.findByLabelText('Join date');
    expect(field).toHaveValue('');
    expect(screen.getByText(/07\/24\/2026/)).toBeInTheDocument();
    expect(screen.queryByText(/pick a join date/i)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledTimes(1));
    expect(updateKinfolkProfile.mock.calls[0]![1].joinDate).toBe('');
  });

  it('saves a picked day as a plain calendar date', async () => {
    mount({ joinDate: '' });
    const field = await screen.findByLabelText('Join date');
    await userEvent.type(field, '2026-07-24');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledTimes(1));
    expect(updateKinfolkProfile.mock.calls[0]![1].joinDate).toBe('2026-07-24');
  });
});

describe('KinfolkEdit: secrets', () => {
  it('does not put a gate code or Wi-Fi password in the DOM before reveal', async () => {
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByText('4242')).not.toBeInTheDocument();
    expect(screen.queryByText('sunflower-porch')).not.toBeInTheDocument();
    // The masked affordance is there, so the operator knows a code exists.
    expect(screen.getByRole('button', { name: /show gate code/i })).toBeInTheDocument();
  });

  it('reveals the gate code only when asked', async () => {
    mount();
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /show gate code/i }));
    expect(screen.getByText('4242')).toBeInTheDocument();
  });

  it('swaps in a typeable input once the operator chooses to change the secret', async () => {
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByLabelText('Gate code')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /change gate code/i }));
    expect(fieldByLabel('Gate code')).toHaveValue('4242');
  });
});

/**
 * #1602: saving with errors showed a banner at the top of the page, off
 * screen, and nothing near the button. The problem is now said under the Save
 * row and the first field that needs fixing takes focus.
 */
describe('KinfolkEdit: a refused save is said where the operator is looking (#1602)', () => {
  it('puts the message beside Save and focuses the first field to fix', async () => {
    mount();
    const first = await screen.findByLabelText('First name');
    await userEvent.clear(first);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const message = await screen.findByText(/Some details still need fixing/);
    const actions = document.querySelector('.kfedit__actions') as HTMLElement;
    // The message follows the Save row in the document, not the page heading.
    expect(actions.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(message.closest('.kfedit__save-error')).not.toBeNull();
    await waitFor(() => expect(first).toHaveFocus());
  });
});

describe('KinfolkEdit: blur validation', () => {
  it('reveals a required-field error on blur, before any save attempt', async () => {
    mount();
    const first = await screen.findByLabelText('First name');
    await userEvent.clear(first);
    expect(screen.queryByText(/first name can't be blank/i)).not.toBeInTheDocument();
    await userEvent.tab();
    expect(await screen.findByText(/first name can't be blank/i)).toBeInTheDocument();
  });

  it('does not leak one field’s blur into another field’s error', async () => {
    mount({ serviceAddress: '' });
    const first = await screen.findByLabelText('First name');
    await userEvent.click(first);
    await userEvent.tab();
    // Service address is genuinely blank, but untouched, so it stays quiet.
    expect(screen.queryByText(/a service address is required/i)).not.toBeInTheDocument();
  });

  it('flags a malformed phone on blur', async () => {
    mount();
    const phone = await screen.findByLabelText('Primary phone');
    await userEvent.clear(phone);
    await userEvent.type(phone, '123');
    await userEvent.tab();
    expect(await screen.findByText(/10 digit phone number/i)).toBeInTheDocument();
  });

  it('reveals every outstanding error at once when Save is pressed', async () => {
    mount({ serviceAddress: '', phoneNumber: '123' });
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/a service address is required/i)).toBeInTheDocument();
    expect(screen.getByText(/10 digit phone number/i)).toBeInTheDocument();
    expect(updateKinfolkProfile).not.toHaveBeenCalled();
  });
});

describe('KinfolkEdit: save', () => {
  it('sends the edited fields and signals done', async () => {
    const { onDone } = mount();
    const first = await screen.findByLabelText('First name');
    await userEvent.clear(first);
    await userEvent.type(first, 'Jaime');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledTimes(1));
    const [id, patch] = updateKinfolkProfile.mock.calls[0]!;
    expect(id).toBe('kf1');
    // #829 review item 5: only the field the operator changed.
    expect(patch).toEqual({ firstName: 'Jaime' });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  /**
   * The merge contract, asserted at the SCREEN boundary too: the api module
   * proves updateDoc cannot touch an unnamed field, and this proves the screen
   * never hands it one to begin with. Both halves have to hold.
   */
  it('sends only the managed fields, so an unmanaged field cannot be overwritten', async () => {
    mount({
      // Present on the loaded doc, never editable here.
      preferredContactMethod: 'Text',
      bestTimeToContact: 'Evenings',
      tags: ['VIP'],
      profilePictureUrl: 'https://example.test/photo.jpg',
    });
    await screen.findByLabelText('First name');
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledTimes(1));
    const patch = updateKinfolkProfile.mock.calls[0]![1] as Record<string, unknown>;
    for (const key of Object.keys(patch)) expect(KINFOLK_EDIT_FIELDS).toContain(key);
    expect(patch).not.toHaveProperty('preferredContactMethod');
    expect(patch).not.toHaveProperty('bestTimeToContact');
    expect(patch).not.toHaveProperty('tags');
    expect(patch).not.toHaveProperty('profilePictureUrl');
    expect(patch).not.toHaveProperty('_id');
  });

  it('changes the status through the picker', async () => {
    mount({ status: 'active' });
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('radio', { name: 'Inactive' }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledTimes(1));
    expect(updateKinfolkProfile.mock.calls[0]![1].status).toBe('inactive');
  });

  it('confirms with a toast on success', async () => {
    mount();
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/saved jamie halbrook/i)).toBeInTheDocument();
  });

  it('fails loud, names the write, and does not signal done', async () => {
    updateKinfolkProfile.mockRejectedValue(new Error('permission-denied'));
    const { onDone } = mount();
    await screen.findByLabelText('First name');
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(
      await screen.findByText(/Could not save:.*permission-denied/i),
    ).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('KinfolkEdit: archive', () => {
  it('names the Kinfolk in the confirm dialog', async () => {
    mount();
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Jamie Halbrook')).toBeInTheDocument();
  });

  it('archives with the typed reason, then signals done', async () => {
    const { onDone } = mount();
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.type(screen.getByLabelText(/reason/i), 'moved away');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^archive$/i }));

    await waitFor(() => expect(archiveKinfolk).toHaveBeenCalledWith('kf1', 'moved away'));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it('does not archive when the confirm is cancelled', async () => {
    mount();
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /cancel/i }));
    expect(archiveKinfolk).not.toHaveBeenCalled();
  });

  it('offers Restore and no status picker for an archived household', async () => {
    mount({ status: 'archived' });
    await screen.findByLabelText('First name');
    expect(screen.getByRole('button', { name: /restore/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^archive$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByText(/is archived/i)).toBeInTheDocument();
  });

  it('restores an archived household', async () => {
    const { onDone } = mount({ status: 'archived' });
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /restore/i }));
    await waitFor(() => expect(unarchiveKinfolk).toHaveBeenCalledWith('kf1'));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  // #1958: the walk restored a Prospect and was told it was active again.
  it('a restore that brings a Prospect back says so, not "active again"', async () => {
    unarchiveKinfolk.mockResolvedValue({ ok: true, archived: false, status: 'prospect', changed: true });
    mount({ status: 'archived' });
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /restore/i }));
    expect(await screen.findByText('Jamie Halbrook is restored as a Prospect.')).toBeInTheDocument();
    expect(screen.queryByText(/active again/)).not.toBeInTheDocument();
  });

  it('a restore that brings an Active household back reads "active again"', async () => {
    unarchiveKinfolk.mockResolvedValue({ ok: true, archived: false, status: 'active', changed: true });
    mount({ status: 'archived' });
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /restore/i }));
    expect(await screen.findByText('Jamie Halbrook is active again.')).toBeInTheDocument();
  });

  it('fails loud when an archive rejects', async () => {
    archiveKinfolk.mockRejectedValue(new Error('permission-denied'));
    const { onDone } = mount();
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^archive$/i }));
    expect(await screen.findByText(/Could not archive:.*permission-denied/i)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a refused restore shows the plain owner-only sentence', async () => {
    unarchiveKinfolk.mockRejectedValue(new Error('Only the owner can archive or restore a Kinfolk household.'));
    const { onDone } = mount({ status: 'archived' });
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getByRole('button', { name: /restore/i }));
    expect(
      await screen.findByText('Could not restore: Only the owner can archive or restore a Kinfolk household.'),
    ).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});

// #2161, operator ruling 2026-11-13: an Auntie never archives or restores a
// Kinfolk household, so her sign-in is not offered either control.
describe('KinfolkEdit: archive is owner-only (#2161)', () => {
  it('an Auntie sees no Archive on an active household', async () => {
    access.current = { status: 'caretaker' };
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByRole('button', { name: /^archive$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /restore/i })).not.toBeInTheDocument();
    // The rest of the form is still hers: Save is there and the status picker too.
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
    expect(screen.getAllByRole('radio').length).toBeGreaterThan(0);
    expect(archiveKinfolk).not.toHaveBeenCalled();
  });

  it('an Auntie sees no Restore on an archived household, and is told who can', async () => {
    access.current = { status: 'caretaker' };
    mount({ status: 'archived' });
    await screen.findByLabelText('First name');
    expect(screen.queryByRole('button', { name: /restore/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^archive$/i })).not.toBeInTheDocument();
    expect(screen.getByText('Jamie Halbrook is hidden from active lists. Only the owner can restore the household.')).toBeInTheDocument();
    expect(screen.getByText('Status is held at archived. Only the owner can restore the household.')).toBeInTheDocument();
    expect(screen.queryByText(/Restore them to bring the household back/)).not.toBeInTheDocument();
    expect(unarchiveKinfolk).not.toHaveBeenCalled();
  });

  it('a sandbox test admin is not offered Archive either', async () => {
    access.current = { status: 'testAdmin' };
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByRole('button', { name: /^archive$/i })).not.toBeInTheDocument();
  });

  it('nothing is offered while access is still resolving', async () => {
    access.current = null;
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByRole('button', { name: /^archive$/i })).not.toBeInTheDocument();
  });

  it('the owner is offered Archive on an active household', async () => {
    mount();
    await screen.findByLabelText('First name');
    expect(screen.getByRole('button', { name: /^archive$/i })).toBeInTheDocument();
  });
});

describe('KinfolkEdit: load failure', () => {
  it('shows the failure and never a false empty', async () => {
    getKinfolkProfile.mockRejectedValue(new Error('permission-denied'));
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={vi.fn()} onCancel={vi.fn()} />);

    expect(await screen.findByText(/couldn.t load household/i)).toBeInTheDocument();
    expect(screen.getByText(/Could not load:.*permission-denied/i)).toBeInTheDocument();
    // The forms must not render as a set of blank inputs that look saveable.
    expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
    expect(screen.queryByText(/no details on file/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('retries the read', async () => {
    getKinfolkProfile.mockRejectedValueOnce(new Error('offline'));
    getKinfolkProfile.mockResolvedValueOnce(household());
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText(/couldn.t load household/i);
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByLabelText('First name')).toHaveValue('Jamie');
  });
});

describe('KinfolkEdit: cancel', () => {
  it('calls onCancel from the header', async () => {
    const { onCancel } = mount();
    await screen.findByLabelText('First name');
    await userEvent.click(screen.getAllByRole('button', { name: /^cancel$/i })[0]!);
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('Emergency Contacts on the edit form (#829)', () => {
  it('the profile write no longer carries any flat emergencyContact key', () => {
    expect(KINFOLK_EDIT_FIELDS).not.toContain('emergencyContactName');
    expect(KINFOLK_EDIT_FIELDS).not.toContain('emergencyContactPhone');
    expect(KINFOLK_EDIT_FIELDS).not.toContain('emergencyContactRelation');
  });

  // Operator ruling 2026-09-27 (Q2): one Emergency Contact per household.
  it('offers no way to add a second contact', async () => {
    getKinfolkProfile.mockResolvedValue(household());
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByDisplayValue('Rae Halbrook');
    expect(screen.queryByRole('button', { name: /add .*emergency contact/i })).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });
  it('two on file: both show under the notice, saving both is refused, and removing one saves the other', async () => {
    const two = [
      { name: 'Rae Halbrook', phone: '+15125550190', relationship: null },
      { name: 'Lee Park', phone: '+15125550177', relationship: 'Friend' },
    ];
    getKinfolkProfile.mockResolvedValue(household({ emergencyContacts: two }));
    updateKinfolkProfile.mockResolvedValue(undefined);
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByDisplayValue('Lee Park')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Rae Halbrook')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(
      'This household has two Emergency Contacts on file. A household has only one now, so remove one of them.',
    );
    // Editing one of the two is refused locally: the pair cannot be saved back.
    await userEvent.type(screen.getByLabelText('Relationship (optional)', { selector: '#kfedit-ec-0-relationship' }), 'Sister');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByTestId('kfedit-ec-error')).toHaveTextContent('A household can have only one Emergency Contact.');
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
    // Remove the first; the notice goes and the other one saves on its own.
    await userEvent.click(within(screen.getByRole('group', { name: 'Emergency Contact 1' })).getByRole('button', { name: 'Remove' }));
    expect(screen.queryByRole('note')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saveEmergencyContacts).toHaveBeenCalledTimes(1));
    expect(saveEmergencyContacts).toHaveBeenCalledWith('kf1', [{ name: 'Lee Park', phone: '+15125550177', relationship: 'Friend' }]);
  });
  it('two on file never block an unrelated household edit', async () => {
    getKinfolkProfile.mockResolvedValue(
      household({
        emergencyContacts: [
          { name: 'Rae Halbrook', phone: '+15125550190' },
          { name: 'Lee Park', phone: '+15125550177' },
        ],
      }),
    );
    updateKinfolkProfile.mockResolvedValue(undefined);
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByDisplayValue('Lee Park');
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledTimes(1));
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
  });
  it("refuses the household's own phone on the contact editor, with the spec message, and never calls the callable", async () => {
    const onDone = vi.fn();
    getKinfolkProfile.mockResolvedValue(household());
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={onDone} onCancel={vi.fn()} />);
    const phone = await screen.findByLabelText('Phone', { selector: '#kfedit-ec-0-phone' });
    await userEvent.clear(phone);
    await userEvent.type(phone, '(512) 555-0134');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByTestId('kfedit-ec-error')).toHaveTextContent('An Emergency Contact has to be someone outside the household.');
    // Nothing else changed, so there is no household write either.
    expect(updateKinfolkProfile).not.toHaveBeenCalled();
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a household with none can still save unrelated edits, and shows the flag', async () => {
    getKinfolkProfile.mockResolvedValue(household({ emergencyContactName: '', emergencyContactPhone: '' }));
    updateKinfolkProfile.mockResolvedValue(undefined);
    const onDone = vi.fn();
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={onDone} onCancel={vi.fn()} />);
    expect(await screen.findByText('No Emergency Contact')).toBeInTheDocument();
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledTimes(1));
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
  });

  // #829 review item 5: a contacts-only save must not touch the kinfolk document.
  it('a contacts-only save writes no household field at all', async () => {
    const onDone = vi.fn();
    getKinfolkProfile.mockResolvedValue(household());
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={onDone} onCancel={vi.fn()} />);
    await userEvent.type(await screen.findByLabelText('Relationship (optional)', { selector: '#kfedit-ec-0-relationship' }), 'Sister');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saveEmergencyContacts).toHaveBeenCalledTimes(1));
    expect(updateKinfolkProfile).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  // #829 review item 14 (the flag never blocks other edits): a half-filled
  // contact saves the household anyway, then says what the contact still needs.
  it('a half-filled contact does not block the household save: the household saves, the contact problem shows on the editor', async () => {
    const onDone = vi.fn();
    getKinfolkProfile.mockResolvedValue(household());
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={onDone} onCancel={vi.fn()} />);
    await userEvent.clear(await screen.findByLabelText('Phone', { selector: '#kfedit-ec-0-phone' }));
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledWith('kf1', { lastName: 'Halbrooks' }, expect.any(String)));
    expect(await screen.findByTestId('kfedit-ec-error')).toHaveTextContent('An Emergency Contact needs a phone number.');
    expect(saveEmergencyContacts).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    // Fixing the contact and saving again sends the contact alone: the household
    // field already landed and is not re-sent.
    await userEvent.type(screen.getByLabelText('Phone', { selector: '#kfedit-ec-0-phone' }), '8055550199');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saveEmergencyContacts).toHaveBeenCalledTimes(1));
    expect(updateKinfolkProfile).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("a refused contact save shows the server's own message on the editor, with no call-name prefix", async () => {
    saveEmergencyContacts.mockRejectedValue(new Error('An Emergency Contact has to be someone outside the household.'));
    getKinfolkProfile.mockResolvedValue(household());
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={vi.fn()} onCancel={vi.fn()} />);
    await userEvent.type(await screen.findByLabelText('Relationship (optional)', { selector: '#kfedit-ec-0-relationship' }), 'Sister');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const err = await screen.findByTestId('kfedit-ec-error');
    expect(err).toHaveTextContent('An Emergency Contact has to be someone outside the household.');
    expect(screen.queryByText(/Could not save/)).toBeNull();
  });

  // #858: the defect this reproduces is a SERVER rejection of the contact call
  // (not the client pre-check above), arriving right after a household field
  // genuinely wrote. A retry from there must not re-run that household write -
  // it would be a second write of the same values, invisible in the data but a
  // second "updated" entry in the audit log - and until it lands, the household
  // fields stay locked so the operator cannot bank a further edit behind it.
  it('a contact save the server rejects locks the household fields; a retry sends the household exactly once', async () => {
    const onDone = vi.fn();
    getKinfolkProfile.mockResolvedValue(household());
    saveEmergencyContacts.mockRejectedValueOnce(new Error('offline'));
    render(<KinfolkEdit kinfolkId="kf1" kinfolkName="Jamie Halbrook" onDone={onDone} onCancel={vi.fn()} />);

    await userEvent.type(await screen.findByLabelText('Relationship (optional)', { selector: '#kfedit-ec-0-relationship' }), 'Sister');
    await userEvent.type(fieldByLabel('Last name'), 's');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledWith('kf1', { lastName: 'Halbrooks' }, expect.any(String)));
    expect(await screen.findByTestId('kfedit-ec-error')).toHaveTextContent('offline');
    expect(saveEmergencyContacts).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();

    // The household is saved and locked: further household edits are refused
    // by the browser, and the Emergency Contact editor stays live to fix.
    expect(fieldByLabel('Last name')).toBeDisabled();
    expect(fieldByLabel('Service address')).toBeDisabled();
    expect(screen.getByLabelText('Relationship (optional)', { selector: '#kfedit-ec-0-relationship' })).toBeEnabled();
    expect(screen.getByText(/household is saved/i)).toBeInTheDocument();

    // Retry: only the contact goes out. The household call count never moves.
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saveEmergencyContacts).toHaveBeenCalledTimes(2));
    expect(updateKinfolkProfile).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(fieldByLabel('Last name')).toBeEnabled();
  });

  // #907 review item 1(b).
  it('fills in what a duplicate Add typed that differs, as unsaved changes, and saves it through the normal update', async () => {
    const onDuplicateAddApplied = vi.fn();
    mount(
      {},
      {
        duplicateAdd: {
          kinfolkId: 'kf1',
          household: {
            firstName: 'Jamie',
            lastName: 'Halbrook-Park',
            phoneNumber: '',
            email: 'jamie@example.com',
            status: 'active',
            serviceAddress: '9 New Rd',
          },
          contacts: [{ name: 'Rae Park', phone: '5125550199', relationship: '' }],
        },
        onDuplicateAddApplied,
      },
    );

    expect(await screen.findByText('Jamie Halbrook was already added a few minutes ago.')).toBeInTheDocument();
    expect(fieldByLabel('Last name')).toHaveValue('Halbrook-Park');
    // A blank typed phone is "not typed", never "clear it".
    expect(fieldByLabel('Primary phone')).toHaveValue('(512) 555-0134');
    expect(fieldByLabel('Service address')).toHaveValue('9 New Rd');
    expect(screen.getByTestId('kfedit-unsaved')).toHaveTextContent('Unsaved changes');
    expect(onDuplicateAddApplied).toHaveBeenCalledOnce();
    expect(updateKinfolkProfile).not.toHaveBeenCalled();
    expect(saveEmergencyContacts).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateKinfolkProfile).toHaveBeenCalledOnce());
    expect(updateKinfolkProfile.mock.calls[0]?.[0]).toBe('kf1');
    expect(Object.keys((updateKinfolkProfile.mock.calls[0]?.[1] ?? {}) as object).sort()).toEqual(['lastName', 'serviceAddress']);
    await waitFor(() =>
      expect(saveEmergencyContacts).toHaveBeenCalledWith('kf1', [{ name: 'Rae Park', phone: '5125550199', relationship: '' }]),
    );
  });

  it("never lays a duplicate Add's typing over a different household", async () => {
    const onDuplicateAddApplied = vi.fn();
    mount(
      {},
      {
        duplicateAdd: {
          kinfolkId: 'kf-other',
          household: { firstName: 'Jamie', lastName: 'Park', phoneNumber: '', email: '', status: 'active', serviceAddress: '' },
          contacts: [],
        },
        onDuplicateAddApplied,
      },
    );
    await waitFor(() => expect(fieldByLabel('Last name')).toHaveValue('Halbrook'));
    expect(screen.queryByText(/was already added a few minutes ago/)).toBeNull();
    expect(screen.queryByTestId('kfedit-unsaved')).toBeNull();
    expect(onDuplicateAddApplied).not.toHaveBeenCalled();
  });

  it('says Unsaved changes after an edit, and not for whitespace alone', async () => {
    mount();
    await screen.findByLabelText('First name');
    expect(screen.queryByTestId('kfedit-unsaved')).toBeNull();
    await userEvent.type(fieldByLabel('First name'), ' ');
    await userEvent.type(screen.getByLabelText('Name', { selector: '#kfedit-ec-0-name' }), ' ');
    expect(screen.queryByTestId('kfedit-unsaved')).toBeNull();
    await userEvent.type(screen.getByLabelText('Relationship (optional)', { selector: '#kfedit-ec-0-relationship' }), 'S');
    expect(screen.getByTestId('kfedit-unsaved')).toHaveTextContent('Unsaved changes');
  });

  it('the who-gets-called sentence sits behind the info button beside the title, not as copy under it', async () => {
    mount();
    const heading = await screen.findByRole('heading', { name: 'Emergency Contacts' });
    const panel = heading.closest('section')!;
    const tip = within(panel).getByRole('tooltip', { hidden: true });
    expect(tip).toHaveTextContent('Called only when no kinfolk can be reached.');
    expect(tip).not.toBeVisible();
    await userEvent.click(within(panel).getByRole('button', { name: 'About this section' }));
    expect(tip).toBeVisible();
    expect(screen.queryByText('Who Auntie calls if something goes wrong.')).toBeNull();
  });
});
/**
 * #1851: on the walk the first press of Save did nothing. Pressing it blurred
 * the Join date being typed in, the blur showed that field's message above the
 * button, the button moved down before the mouse came up, and no click landed.
 * Save now keeps focus where it is on press, so the click always arrives.
 */
describe('KinfolkEdit: the first press of Save always lands (#1851)', () => {
  it('pressing Save does not move focus off the field being typed in', async () => {
    mount();
    await screen.findByLabelText('First name');
    const save = screen.getByRole('button', { name: 'Save changes' });
    // fireEvent returns false when a handler called preventDefault.
    expect(fireEvent.mouseDown(save)).toBe(false);
    expect(save.closest('[data-testid="kfedit-save-hold"]')).not.toBeNull();
  });
  it.each([['Enter', '{Enter}'], ['Space', ' ']])('Tab reaches Save and %s presses it', async (_name, key) => {
    mount();
    const first = await screen.findByLabelText('First name');
    await userEvent.clear(first);
    const save = screen.getByRole('button', { name: 'Save changes' });
    save.focus();
    expect(save).toHaveFocus();
    await userEvent.keyboard(key);
    // The keyboard press ran the save: the empty name is refused and focused.
    await waitFor(() => expect(first).toHaveFocus());
    expect(first).toHaveAttribute('aria-invalid', 'true');
  });
  it('Tab moves from the last control to Save with the guard in place', async () => {
    mount();
    await screen.findByLabelText('First name');
    const save = screen.getByRole('button', { name: 'Save changes' });
    const row = save.closest('.kfedit__actions-right') as HTMLElement;
    within(row).getByRole('button', { name: 'Cancel' }).focus();
    await userEvent.tab();
    expect(save).toHaveFocus();
  });
});
