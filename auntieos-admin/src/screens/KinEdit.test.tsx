// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import type { KinDetail } from '../api/kinView';
import { ToastProvider } from '../components/Toast';

function render(ui: ReactElement) {
  return rtlRender(<ToastProvider>{ui}</ToastProvider>);
}

const { getKin } = vi.hoisted(() => ({ getKin: vi.fn() }));
vi.mock('../api/kinView', async (orig) => ({
  ...(await orig<typeof import('../api/kinView')>()),
  getKin,
}));
const { updateKin, setKinArchived } = vi.hoisted(() => ({ updateKin: vi.fn(), setKinArchived: vi.fn() }));
vi.mock('../api/directoryWrite', async (orig) => ({
  ...(await orig<typeof import('../api/directoryWrite')>()),
  updateKin,
  setKinArchived,
}));
// The seeded breed bank, stubbed at the hook so these tests never reach a
// callable. `breedBanks` is what the Breed dropdown will offer; `breedsFailed`
// drives the disclosed-degradation note.
const { breedBanks, breedsFailed } = vi.hoisted(() => ({
  breedBanks: { current: { dogBreeds: ['Border Collie', 'Boxer'], catBreeds: ['Bengal'] } },
  breedsFailed: { current: false },
}));
vi.mock('../api/breeds', async (orig) => ({
  ...(await orig<typeof import('../api/breeds')>()),
  useBreedBanks: () => ({ banks: breedBanks.current, loading: false, failed: breedsFailed.current }),
}));

// #1492: the Archive / Restore control is owner-only, like the server callable.
const access = vi.hoisted(() => ({ current: { status: 'admin' } as { status: string } | null }));
vi.mock('../lib/access', () => ({ useAdminAccess: () => access.current }));
// #1908 kin-vet: the household's vet (household_data) and the area vet list.
const { getHouseholdData, clinics } = vi.hoisted(() => ({
  getHouseholdData: vi.fn(),
  clinics: { current: [] as Array<Record<string, unknown>> },
}));
vi.mock('../api/householdData', async (orig) => ({
  ...(await orig<typeof import('../api/householdData')>()),
  getHouseholdData: (id: string) => getHouseholdData(id),
}));
vi.mock('../lib/firestore', async (orig) => ({
  ...(await orig<typeof import('../lib/firestore')>()),
  useCollection: () => ({ status: 'ready', data: clinics.current }),
}));
// #2016: the photo goes up through the Gallery pipeline, then the callable
// makes it the Kin's photo. Both stubbed, so no test reaches Cloudinary.
const { uploadMediaFile, setMediaProfilePhoto } = vi.hoisted(() => ({
  uploadMediaFile: vi.fn(),
  setMediaProfilePhoto: vi.fn(),
}));
vi.mock('../api/mediaUpload', async (orig) => ({
  ...(await orig<typeof import('../api/mediaUpload')>()),
  uploadMediaFile,
}));
vi.mock('../api/mediaWrite', async (orig) => ({
  ...(await orig<typeof import('../api/mediaWrite')>()),
  setMediaProfilePhoto,
}));
import { KinEdit } from './KinEdit';
import { mergeKinDetail } from '../api/kinView';

function kin(over: Partial<KinDetail> = {}): KinDetail {
  return mergeKinDetail('p1', { name: 'Willow', species: 'Dog', status: 'active', ...over });
}

beforeEach(() => {
  getKin.mockReset();
  updateKin.mockReset();
  setKinArchived.mockReset();
  access.current = { status: 'admin' };
  breedBanks.current = { dogBreeds: ['Border Collie', 'Boxer'], catBreeds: ['Bengal'] };
  breedsFailed.current = false;
  getHouseholdData.mockReset();
  getHouseholdData.mockResolvedValue(null);
  clinics.current = [];
});

describe('KinEdit', () => {
  it('loads the kin into the form, saves the edited fields, then signals done', async () => {
    getKin.mockResolvedValue(kin({ breed: 'Lab', kinfolkId: 'kf1' }));
    updateKin.mockResolvedValue(undefined);
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);

    const nameInput = (await screen.findByText('Name')).parentElement!.querySelector('input')!;
    expect(nameInput).toHaveValue('Willow');
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Willow B');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    const [id, patch, context] = updateKin.mock.calls[0]!;
    expect(id).toBe('p1');
    // #2018: the Activity Log line names the Kin as loaded and its household.
    expect(context).toEqual({ kinName: 'Willow', kinfolkId: 'kf1' });
    // #895: only the edited field. The untouched breed is not sent, so a change
    // another client made to it since the load is not undone.
    expect(patch).toEqual({ name: 'Willow B' });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  // #1013: admin web showed no confirmation after a kin save or archive.
  // ToastProvider is mounted once above the router (main.tsx), so this
  // survives navigation everywhere it's called, same as KinfolkEdit.
  it('#1013: confirms a save with a toast, naming the (possibly renamed) kin', async () => {
    getKin.mockResolvedValue(kin());
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const nameInput = (await screen.findByText('Name')).parentElement!.querySelector('input')!;
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Willow B');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Saved Willow B.')).toBeInTheDocument();
  });

  it('#1013: a save with nothing changed still confirms', async () => {
    getKin.mockResolvedValue(kin());
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Saved Willow.')).toBeInTheDocument();
  });

  it('#895: an untouched field is never written back, so a concurrent portal edit to it survives', async () => {
    getKin.mockResolvedValue(kin({ vaccinations: 'Rabies 2025', medicationHealthNotes: 'none' }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const weightInput = (await screen.findByText('Weight')).parentElement!.querySelector('input')!;
    await userEvent.type(weightInput, '40');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    const [, patch] = updateKin.mock.calls[0]!;
    expect(Object.keys(patch)).toEqual(['weight']);
    expect('vaccinations' in patch).toBe(false);
    expect('medicationHealthNotes' in patch).toBe(false);
  });

  it('#895: a save with nothing changed writes nothing and still signals done', async () => {
    getKin.mockResolvedValue(kin());
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(updateKin).not.toHaveBeenCalled();
  });

  it('#1583: refuses a non-numeric age or weight, beside the field, and writes nothing', async () => {
    getKin.mockResolvedValue(kin());
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);
    const age = (await screen.findByText('Age')).parentElement!.querySelector('input')!;
    await userEvent.type(age, 'abc-5');
    expect(await screen.findByText(/Age is a number of years/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(updateKin).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.clear(age);
    const weight = screen.getByText('Weight').parentElement!.querySelector('input')!;
    await userEvent.type(weight, 'heavy-ish');
    expect(await screen.findByText(/Weight is a number/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(updateKin).not.toHaveBeenCalled();
  });

  it('#1583: a legacy bad value loads, shows no error, and the record can still be saved and corrected', async () => {
    getKin.mockResolvedValue(kin({ age: 'abc-5', weight: 'heavy-ish' }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const age = (await screen.findByText('Age')).parentElement!.querySelector('input')!;
    expect(age).toHaveValue('abc-5');
    expect(screen.queryByText(/Age is a number of years/)).toBeNull();
    // Edit another field: the legacy values are not in the patch.
    const color = screen.getByText('Color / markings').parentElement!.querySelector('input')!;
    await userEvent.type(color, 'Brindle');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    expect(Object.keys(updateKin.mock.calls[0]![1])).toEqual(['colorMarkings']);
    // Correcting the age to a number is accepted.
    updateKin.mockClear();
    await userEvent.clear(age);
    await userEvent.type(age, '5');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    expect(updateKin.mock.calls[0]![1].age).toBe('5');
  });

  /**
   * #1598 (operator ruling, 2026-11-05 docket): the pet's officeNotes box is
   * "Auntie's notes", the same name the pet page uses. "Office notes" reads as
   * admin-only, and every staff role reads this field.
   */
  it("#1598: the pet notes box is Auntie's notes, never Office notes", async () => {
    getKin.mockResolvedValue(kin({ officeNotes: 'Treats in the blue tin.' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByLabelText("Auntie's notes")).toHaveValue('Treats in the blue tin.');
    expect(screen.queryByText('Office notes')).toBeNull();
  });
  it('blocks save on a blank name', async () => {
    getKin.mockResolvedValue(kin());
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const nameInput = (await screen.findByText('Name')).parentElement!.querySelector('input')!;
    await userEvent.clear(nameInput);
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
    expect(updateKin).not.toHaveBeenCalled();
  });

  /** #2017: Archive opens a confirm; its own Archive button is the one that acts. */
  async function confirmArchive() {
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /^archive$/i }));
  }

  it('archives the pet via setKinArchived after the confirm, then signals done', async () => {
    getKin.mockResolvedValue(kin({ status: 'active' }));
    setKinArchived.mockResolvedValue(undefined);
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await confirmArchive();
    await waitFor(() => expect(setKinArchived).toHaveBeenCalledWith('p1', true));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  // #2017: the walk pressed Archive and the Kin was archived at once.
  it('#2017: Archive asks first, naming the Kin and saying how to bring it back, and writes nothing yet', async () => {
    getKin.mockResolvedValue(kin({ status: 'active' }));
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Archive this Kin')).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/Archive Willow\?/);
    expect(dialog).toHaveTextContent(/choose Archived under Show/);
    expect(dialog).toHaveTextContent(/press Restore/);
    expect(dialog.textContent).not.toMatch(/—/);
    expect(setKinArchived).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('#2017: Cancel on the confirm archives nothing and closes it', async () => {
    getKin.mockResolvedValue(kin({ status: 'active' }));
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(setKinArchived).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('#2017: a refused archive closes the confirm and shows why, and does not signal done', async () => {
    getKin.mockResolvedValue(kin({ status: 'active' }));
    setKinArchived.mockRejectedValue(new Error('Only the owner can archive a Kin.'));
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await confirmArchive();
    expect(await screen.findByText('Could not save: Only the owner can archive a Kin.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  // #1013: archive/restore showed no confirmation either. Wording matches
  // KinfolkEdit's own archive/restore toasts word for word.
  it('#1013: confirms an archive with a toast', async () => {
    getKin.mockResolvedValue(kin({ status: 'active' }));
    setKinArchived.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await confirmArchive();
    expect(await screen.findByText('Willow is archived.')).toBeInTheDocument();
  });

  it('#1013: confirms a restore with a toast', async () => {
    getKin.mockResolvedValue(kin({ status: 'archived' }));
    setKinArchived.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByRole('button', { name: /restore/i });
    await userEvent.click(screen.getByRole('button', { name: /restore/i }));
    expect(await screen.findByText('Willow is active again.')).toBeInTheDocument();
  });

  it('#1492: an Auntie is not offered Archive or Restore (owner-only on the server)', async () => {
    access.current = { status: 'caretaker' };
    getKin.mockResolvedValue(kin({ status: 'active' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    expect(screen.queryByRole('button', { name: /^archive$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /restore/i })).toBeNull();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });
  it('shows Restore (not Archive) for an already-archived pet', async () => {
    getKin.mockResolvedValue(kin({ status: 'archived' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /restore/i })).toBeInTheDocument();
  });

  it('fails loud (names the callable) when a save rejects, and does not signal done', async () => {
    getKin.mockResolvedValue(kin());
    updateKin.mockRejectedValue(new Error('permission-denied'));
    const onDone = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={onDone} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    await userEvent.type(screen.getByText('Name').parentElement!.querySelector('input')!, ' B');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText(/Could not save:.*permission-denied/i)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('calls onCancel from the header Cancel', async () => {
    getKin.mockResolvedValue(kin());
    const onCancel = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={onCancel} />);
    await screen.findByText('Name');
    await userEvent.click(screen.getAllByRole('button', { name: /^cancel$/i })[0]!);
    expect(onCancel).toHaveBeenCalled();
  });

  /**
   * #687: the kinfolk IS the owner, so a second contact record on the kin doc
   * is redundant and can drift. Dropped from the editor; the stored
   * ownerEmail/ownerPhone values are left untouched and unread on both
   * platforms (see api/kinView.ts and the Android Kin model).
   */
  it('has no Owner contact section and never sends ownerEmail/ownerPhone in the save patch', async () => {
    getKin.mockResolvedValue(kin());
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    expect(screen.queryByText('Owner contact')).not.toBeInTheDocument();
    expect(screen.queryByText('Owner email')).not.toBeInTheDocument();
    expect(screen.queryByText('Owner phone')).not.toBeInTheDocument();
    // #895: saves send only changed fields, so change one to get a write at all.
    await userEvent.type(screen.getByText('Name').parentElement!.querySelector('input')!, ' B');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    const [, patch] = updateKin.mock.calls[0]!;
    expect('ownerEmail' in patch).toBe(false);
    expect('ownerPhone' in patch).toBe(false);
  });
});
/**
 * Fix-backlog 5.4 (AuntieOS_Fix_Backlog_2026-06-02.md:90): "Remove vet info box
 * from the pet (Kin). Vets attach to the Kinfolk (owner), not the Kin. Stop
 * adding an add/edit vet info box to the pet profile. It may be shown READ-ONLY
 * on the Kin, but never as an entry box there." Android has complied since
 * DirectoryViewModel.kt:1067; React's editor had not.
 */
describe('KinEdit vet rule (fix-backlog 5.4: vets attach to the Kinfolk)', () => {
  it('offers no vet entry box on the pet, while still rendering the other Health fields', async () => {
    getKin.mockResolvedValue(kin({ vetInfo: 'Oak Hill Animal Clinic, (512) 555-0100' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    // The Health panel is still here, so this asserts a removed FIELD, not a
    // removed panel (which would pass for the wrong reason).
    expect(screen.getByText('Health')).toBeInTheDocument();
    expect(screen.getByText('Vaccinations')).toBeInTheDocument();
    expect(screen.getByText('Medications / health notes')).toBeInTheDocument();
    expect(screen.queryByText('Vet info')).not.toBeInTheDocument();
    // Nothing anywhere on the editor is seeded with the stored vet value, so it
    // cannot be typed into some other input either.
    const inputs = [
      ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
    ];
    expect(inputs.some((el) => el.value.includes('Oak Hill Animal Clinic'))).toBe(false);
  });
  it('never sends vetInfo in the save patch, so the stored household vet is left alone', async () => {
    getKin.mockResolvedValue(kin({ vetInfo: 'Oak Hill Animal Clinic, (512) 555-0100' }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText('Name');
    // #895: saves send only changed fields, so edit the two Health fields.
    for (const label of ['Vaccinations', 'Medications / health notes']) {
      await userEvent.type(screen.getByText(label).parentElement!.querySelector('textarea, input')!, 'x');
    }
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    const [, patch] = updateKin.mock.calls[0]!;
    // `updateKin` patches through `updateDoc`, a field-level MERGE, so an absent
    // key preserves the stored value. Present-but-blank would ERASE it, which is
    // why this asserts the key is missing rather than merely falsy.
    expect('vetInfo' in patch).toBe(false);
    // The rest of the Health panel still saves normally.
    expect('vaccinations' in patch).toBe(true);
    expect('medicationHealthNotes' in patch).toBe(true);
  });

  describe('breed dropdown', () => {
    it('offers the dog bank for a Dog and saves the picked breed', async () => {
      getKin.mockResolvedValue(kin({ species: 'Dog', breed: '' }));
      updateKin.mockResolvedValue(undefined);
      render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);

      await userEvent.click(await screen.findByLabelText('Breed'));
      await userEvent.click(await screen.findByRole('option', { name: 'Boxer' }));
      await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

      await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
      expect(updateKin.mock.calls[0]![1].breed).toBe('Boxer');
    });

    it('follows Species to the cat bank', async () => {
      getKin.mockResolvedValue(kin({ species: 'Cat', breed: '' }));
      render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
      await userEvent.click(await screen.findByLabelText('Breed'));
      const options = await screen.findAllByTestId('breedfield-option');
      expect(options.map((o) => o.textContent)).toEqual(['Bengal']);
    });

    it('offers no bank for a species that has none, and stays a plain free-text field', async () => {
      getKin.mockResolvedValue(kin({ species: 'Reptile', breed: '' }));
      render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
      const input = await screen.findByLabelText('Breed');
      await userEvent.click(input);
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      // No note either: an unseeded species is expected, not a fault.
      expect(screen.queryByTestId('breedfield-note')).not.toBeInTheDocument();
      await userEvent.type(input, 'Ball python');
      expect(input).toHaveValue('Ball python');
    });

    it('discloses a failed bank load for a species that should have one', async () => {
      breedBanks.current = { dogBreeds: [], catBreeds: [] };
      breedsFailed.current = true;
      getKin.mockResolvedValue(kin({ species: 'Dog', breed: '' }));
      render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
      expect(await screen.findByTestId('breedfield-note')).toHaveTextContent(
        'Breed list failed to load (getBreeds), type it in.',
      );
    });

    // The regression this pins: useBreedBanks's `failed` is only true when the
    // getBreeds call itself throws. When it resolves normally but the bank is
    // genuinely empty (dog_breeds / cat_breeds not seeded in this environment),
    // `failed` stays false, and a note gated on that flag alone renders NOTHING,
    // an operator-facing silent-empty field indistinguishable from "nothing to
    // see here". This must disclose too, and name the collections since it is a
    // seeding gap, not a fault a retry would fix.
    it('discloses an EMPTY bank load, not just a failed one, for a species that should have one', async () => {
      breedBanks.current = { dogBreeds: [], catBreeds: [] };
      breedsFailed.current = false;
      getKin.mockResolvedValue(kin({ species: 'Dog', breed: '' }));
      render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
      expect(await screen.findByTestId('breedfield-note')).toHaveTextContent(
        'Breed bank is empty (dog_breeds / cat_breeds not seeded), type it in.',
      );
    });

    it('still saves a breed the bank has never heard of', async () => {
      getKin.mockResolvedValue(kin({ species: 'Dog', breed: '' }));
      updateKin.mockResolvedValue(undefined);
      render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
      await userEvent.type(await screen.findByLabelText('Breed'), 'Lab / pit mix');
      await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
      await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
      expect(updateKin.mock.calls[0]![1].breed).toBe('Lab / pit mix');
    });
  });
});
/** #1908 (owner ruling 2026-11-11): the household's care block gets a box here. */
describe('KinEdit: the fields the household fills too (#1908)', () => {
  for (const [key, label] of [
    ['feedingInstructions', 'Feeding instructions'],
    ['walkingInstructions', 'Walking instructions'],
    ['sitterNotes', 'Notes for the Auntie'],
    ['allergies', 'Allergies'],
    ['emergencyNotes', 'Emergency notes'],
  ] as const) {
    it(`loads, edits and saves ${label} alone`, async () => {
      getKin.mockResolvedValue(kin({ [key]: 'before' }));
      updateKin.mockResolvedValue(undefined);
      render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
      const box = (await screen.findByText(label)).parentElement!.querySelector('textarea')!;
      expect(box).toHaveValue('before');
      await userEvent.clear(box);
      await userEvent.type(box, 'after');
      await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
      await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
      expect(updateKin.mock.calls[0]![1]).toEqual({ [key]: 'after' });
    });
  }
  it('a null the portal wrote reads as an empty box, and is not sent unless edited', async () => {
    getKin.mockResolvedValue(mergeKinDetail('p1', { name: 'Willow', species: 'Dog', allergies: null }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect((await screen.findByText('Allergies')).parentElement!.querySelector('textarea')).toHaveValue('');
    await userEvent.type(screen.getByText('Vaccinations').parentElement!.querySelector('textarea')!, 'x');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    expect(updateKin.mock.calls[0]![1]).toEqual({ vaccinations: 'x' });
  });
});
/**
 * #1908 kin-vet (owner ruling 2026-11-12): the Kin's vet is the household's,
 * read only, unless "Different vet for this Kin" is ticked.
 */
describe('KinEdit: the vet (#1908 kin-vet)', () => {
  const CLINICS = [
    { _id: 'home', name: 'Cedar Animal Care', phone: '555 0142' },
    { _id: 'own', name: 'Riverside Vets' },
    { _id: 'gone', name: 'Old Clinic', archived: true },
  ];
  it("shows the household's vet read only, with the box unticked", async () => {
    clinics.current = CLINICS;
    getHouseholdData.mockResolvedValue({ _id: 'hd', kinfolkId: 'kf1', primaryVetClinicId: 'home' });
    getKin.mockResolvedValue(kin({ kinfolkId: 'kf1' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByTestId('kin-vet-household')).toHaveTextContent("Cedar Animal Care · 555 0142 (the household's vet)");
    expect(screen.getByLabelText('Different vet for this Kin')).not.toBeChecked();
    expect(screen.queryByLabelText('Vet for this Kin')).toBeNull();
  });
  it('ticking opens the area vet list, and the pick is saved as the Kin vet', async () => {
    clinics.current = CLINICS;
    getKin.mockResolvedValue(kin({ kinfolkId: 'kf1' }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await userEvent.click(await screen.findByLabelText('Different vet for this Kin'));
    const list = screen.getByLabelText('Vet for this Kin');
    // Listed on open, the whole list but a retired clinic.
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Choose a vet',
      'Cedar Animal Care · 555 0142',
      'Riverside Vets',
    ]);
    await userEvent.selectOptions(list, 'own');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    expect(updateKin.mock.calls[0]![1]).toEqual({ ownVetClinicId: 'own' });
  });
  it('a Kin with its own vet opens ticked; unticking sends it back to the household vet', async () => {
    clinics.current = CLINICS;
    getKin.mockResolvedValue(kin({ kinfolkId: 'kf1', ownVetClinicId: 'own' }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const box = await screen.findByLabelText('Different vet for this Kin');
    expect(box).toBeChecked();
    expect(screen.getByLabelText('Vet for this Kin')).toHaveValue('own');
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    expect(updateKin.mock.calls[0]![1]).toEqual({ ownVetClinicId: '' });
  });
  it('no household vet says so, rather than a blank line', async () => {
    getKin.mockResolvedValue(kin({ kinfolkId: 'kf1' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByTestId('kin-vet-household')).toHaveTextContent('No vet on the household yet.');
  });
  it('a household vet that will not load says so', async () => {
    getHouseholdData.mockRejectedValue(new Error('denied'));
    getKin.mockResolvedValue(kin({ kinfolkId: 'kf1' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText('The vet list did not load')).toBeInTheDocument();
  });
});
/**
 * #1851: a refused save put its banner at the top of the form, off screen, and
 * its arrival pushed the Save button out of view. It named Age only when Weight
 * was refused too.
 */
describe('KinEdit: a refused save is said beside Save (#1851)', () => {
  it('names every refused value under the Save row and focuses the first field to fix', async () => {
    getKin.mockResolvedValue(kin());
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const age = (await screen.findByText('Age')).parentElement!.querySelector('input')!;
    const weight = screen.getByText('Weight').parentElement!.querySelector('input')!;
    await userEvent.type(age, 'abc-5');
    await userEvent.type(weight, 'heavy-ish');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const banner = (await screen.findByText("That didn't save")).closest('.kedit__save-error') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner).toHaveTextContent(/Age is a number of years/);
    expect(banner).toHaveTextContent(/Weight is a number/);
    const actions = document.querySelector('.kedit__actions') as HTMLElement;
    // After the Save row in the document, not under the page heading.
    expect(actions.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(age).toHaveFocus());
    expect(updateKin).not.toHaveBeenCalled();
  });
  it('a refused write is said beside Save too', async () => {
    getKin.mockResolvedValue(kin());
    updateKin.mockRejectedValue(new Error('The network is down.'));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const nameInput = (await screen.findByText('Name')).parentElement!.querySelector('input')!;
    await userEvent.type(nameInput, ' B');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    const message = await screen.findByText(/Could not save: The network is down\./);
    expect(message.closest('.kedit__save-error')).not.toBeNull();
  });
});

describe('KinEdit: Gender (#1852)', () => {
  it('is a "Gender" list holding the stored value, the same three Add kin offers', async () => {
    getKin.mockResolvedValue(kin({ sex: 'Male' }));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const select = (await screen.findByText('Gender')).parentElement!.querySelector('select')!;
    expect(select).toHaveValue('Male');
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Not set', 'Male', 'Female', 'Unknown']);
    expect(screen.queryByText('Sex')).toBeNull();
  });
  it('saves a new choice as the `sex` field', async () => {
    getKin.mockResolvedValue(kin({ sex: 'Male' }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const select = (await screen.findByText('Gender')).parentElement!.querySelector('select')!;
    await userEvent.selectOptions(select, 'Female');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    expect(updateKin.mock.calls[0]![1]).toEqual({ sex: 'Female' });
  });
  it('keeps a stored value outside the list as its own choice, and a save leaves it alone', async () => {
    getKin.mockResolvedValue(kin({ sex: 'M' }));
    updateKin.mockResolvedValue(undefined);
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    const select = (await screen.findByText('Gender')).parentElement!.querySelector('select')!;
    expect(select).toHaveValue('M');
    const nameInput = screen.getByText('Name').parentElement!.querySelector('input')!;
    await userEvent.type(nameInput, ' B');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(updateKin).toHaveBeenCalledTimes(1));
    expect(updateKin.mock.calls[0]![1]).toEqual({ name: 'Willow B' });
  });
});

/**
 * #2016: the Kin page and Edit kin had no way to add or see a photo of the Kin.
 * Android and the console change it from Edit kin; admin web now does too.
 */
describe('KinEdit photo (#2016)', () => {
  beforeEach(() => {
    uploadMediaFile.mockReset();
    setMediaProfilePhoto.mockReset();
    getHouseholdData.mockResolvedValue(null);
  });

  const image = () => new File(['x'], 'biscuit.png', { type: 'image/png' });

  it('uploads the picked image as a KIN file and makes it the Kin photo', async () => {
    getKin.mockResolvedValue(kin({ kinfolkId: 'kf1' }));
    uploadMediaFile.mockResolvedValue('m9');
    setMediaProfilePhoto.mockResolvedValue({ ok: true, mediaFileId: 'm9', entityId: 'p1', photoUrl: 'https://img/biscuit.png' });
    const onPhotoChanged = vi.fn();
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} onPhotoChanged={onPhotoChanged} />);
    await userEvent.upload(await screen.findByLabelText('Change photo'), image());
    await waitFor(() => expect(setMediaProfilePhoto).toHaveBeenCalledWith('m9', 'KIN', 'p1'));
    expect(uploadMediaFile).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'KIN', entityId: 'p1', kinfolkId: 'kf1' }),
    );
    expect(await screen.findByText('Photo saved for Willow.')).toBeInTheDocument();
    expect(document.querySelector('img[src="https://img/biscuit.png"]')).not.toBeNull();
    // The photo is its own write, never part of Save changes.
    expect(updateKin).not.toHaveBeenCalled();
    // The Kin page is told, so it shows the photo even if the form is left with Cancel.
    expect(onPhotoChanged).toHaveBeenCalledWith('https://img/biscuit.png');
  });

  it('shows the stage while the upload runs', async () => {
    getKin.mockResolvedValue(kin());
    uploadMediaFile.mockReturnValue(new Promise(() => {}));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await userEvent.upload(await screen.findByLabelText('Change photo'), image());
    expect(await screen.findByRole('status')).toHaveTextContent('Preparing photo…');
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeDisabled();
  });

  it('a failed upload says so and leaves the photo as it was', async () => {
    getKin.mockResolvedValue(kin({ profilePictureUrl: 'https://img/old.png' }));
    uploadMediaFile.mockRejectedValue(new Error('Upload failed at Cloudinary.'));
    render(<KinEdit kinId="p1" kinName="Willow" onDone={vi.fn()} onCancel={vi.fn()} />);
    await userEvent.upload(await screen.findByLabelText('Change photo'), image());
    expect(await screen.findByText("Couldn't change the photo")).toBeInTheDocument();
    expect(setMediaProfilePhoto).not.toHaveBeenCalled();
    expect(document.querySelector('img[src="https://img/old.png"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeEnabled();
  });
});
