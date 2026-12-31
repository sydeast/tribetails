// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { KinEdit } from './KinEdit';
import type { DeleteKinResult, GetMyKinResult, KinDto, KinRemovalRequestDto, RequestKinRemovalResult } from '../api/types';
import { warmSave } from '../lib/warmSave';

const mocks = vi.hoisted(() => ({
  getMyKin: vi.fn<() => Promise<GetMyKinResult>>(),
  updateKin: vi.fn<(kinId: string, kin: unknown, kinfolkId?: string) => Promise<{ ok: true }>>(),
  archiveKin: vi.fn<(kinId: string, reason: string, kinfolkId?: string) => Promise<{ ok: true }>>(),
  // #1314: the eligibility read and the confirmed delete, same callable.
  canDeleteKin: vi.fn<(kinId: string, kinfolkId?: string) => Promise<DeleteKinResult>>(),
  deleteKin: vi.fn<(kinId: string, kinfolkId?: string) => Promise<DeleteKinResult>>(),
  // #1408: the household's request to remove a Kin with history.
  requestKinRemoval: vi.fn<(kinId: string, reason: string, kinfolkId?: string) => Promise<RequestKinRemovalResult>>(),
  navigate: vi.fn(),
  // The seeded breed bank behind the Breed dropdown, stubbed so no test in this
  // file reaches the `getBreeds` callable.
  getBreeds: vi.fn<() => Promise<{ dogBreeds: string[]; catBreeds: string[] }>>(),
  search: {} as { photo?: 'failed' },
  signKinPhotoUpload: vi.fn(),
  confirmKinPhotoUpload: vi.fn(),
  // #1908 kin-vet: the household vet and the area vet list.
  getMyTribeProfile: vi.fn(),
  getVetClinics: vi.fn(),
}));

vi.mock('../api/portal', () => ({
  getMyKin: () => mocks.getMyKin(),
  updateKin: (kinId: string, kin: unknown, kinfolkId?: string) => mocks.updateKin(kinId, kin, kinfolkId),
  archiveKin: (kinId: string, reason: string, kinfolkId?: string) => mocks.archiveKin(kinId, reason, kinfolkId),
  canDeleteKin: (kinId: string, kinfolkId?: string) => mocks.canDeleteKin(kinId, kinfolkId),
  deleteKin: (kinId: string, kinfolkId?: string) => mocks.deleteKin(kinId, kinfolkId),
  requestKinRemoval: (kinId: string, reason: string, kinfolkId?: string) => mocks.requestKinRemoval(kinId, reason, kinfolkId),
}));
vi.mock('../api/breeds', async (orig) => ({
  ...(await orig<typeof import('../api/breeds')>()),
  BREEDS_QUERY: { queryKey: ['breeds'], queryFn: () => mocks.getBreeds(), staleTime: Infinity },
}));
vi.mock('../api/kinPhotoApi', async (orig) => ({
  ...(await orig<typeof import('../api/kinPhotoApi')>()),
  signKinPhotoUpload: (kinId: string, kinfolkId?: string) => mocks.signKinPhotoUpload(kinId, kinfolkId),
  confirmKinPhotoUpload: (kinId: string, secureUrl: string, kinfolkId?: string) =>
    mocks.confirmKinPhotoUpload(kinId, secureUrl, kinfolkId),
}));
vi.mock('../api/tribeApi', async (orig) => ({
  ...(await orig<typeof import('../api/tribeApi')>()),
  getMyTribeProfile: () => mocks.getMyTribeProfile(),
  getVetClinics: () => mocks.getVetClinics(),
}));
vi.mock('../lib/activeTribe', () => ({ getActiveKinfolkId: () => 'fam1' }));
vi.mock('../lib/auth', () => ({ useSignOut: () => ({ signOut: vi.fn(), signingOut: false }) }));
vi.mock('../components/PortalNav', () => ({ PortalNav: () => null }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ kinId: 'k1' }),
  useSearch: () => mocks.search,
  useNavigate: () => mocks.navigate,
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));

function kin(overrides: Partial<KinDto> = {}): KinDto {
  return {
    id: 'k1',
    name: 'Buddy',
    species: 'Dog',
    breed: null,
    ageYears: 3,
    photoUrl: null,
    status: 'active',
    feedingInstructions: null,
    walkingInstructions: null,
    medications: null,
    allergies: null,
    emergencyNotes: null,
    sitterNotes: null,
    sex: null,
    weight: null,
    colorMarkings: null,
    spayedNeutered: false,
    vetInfo: null,
    staysAs: null,
    routine: null,
    trainingCommands: null,
    feedingBrand: null,
    vaccinations: null,
    ownVetClinicId: '',
    vet: null,
    ...overrides,
  };
}

const HOME_VET = { id: 'home', name: 'Cedar Animal Care', phone: '', address: '1 Main St', isEmergency: false };
const CLINIC_HOME = { ...HOME_VET, website: '', googleMapsUrl: '' };
const CLINIC_OWN = { id: 'own', name: 'Riverside Vets', phone: '', address: '2 River Rd', isEmergency: false, website: '', googleMapsUrl: '' };
function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <KinEdit />
    </QueryClientProvider>,
  );
}

const NEW_URL = 'https://res.cloudinary.com/demo/image/upload/v2/tribetails/kinfolks/fam1/kin/k1/new.jpg';
const PHOTO = new File(['bytes'], 'buddy.jpg', { type: 'image/jpeg' });
// Shape-only test values: no real Cloudinary key or signature.
const SIGNED = {
  cloudName: 'demo',
  apiKey: 'test-key',
  timestamp: 1700000000,
  signature: 'test-signature',
  folder: 'tribetails/kinfolks/fam1/kin/k1',
  allowedFormats: 'jpg,png,webp,gif',
  transformation: 'fl_force_strip',
};

/** XHR stand-in: SignedImageUpload posts with XHR so it can report progress. */
function installFakeXhr() {
  const original = globalThis.XMLHttpRequest;
  const state = {
    instances: [] as Fake[],
    restore: () => {
      globalThis.XMLHttpRequest = original;
    },
  };
  class Fake {
    url = '';
    status = 200;
    responseText = '';
    body: FormData | null = null;
    upload = {
      onprogress: null as ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null,
    };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    open(_method: string, url: string) {
      this.url = url;
    }
    send(body: FormData) {
      this.body = body;
      state.instances.push(this);
    }
    progress(loaded: number, total: number) {
      act(() => this.upload.onprogress?.({ lengthComputable: true, loaded, total }));
    }
    succeed(secureUrl: string) {
      this.responseText = JSON.stringify({ secure_url: secureUrl });
      this.onload?.();
    }
  }
  globalThis.XMLHttpRequest = Fake as unknown as typeof XMLHttpRequest;
  return state;
}

beforeEach(() => {
  mocks.search = {};
  mocks.signKinPhotoUpload.mockReset();
  mocks.confirmKinPhotoUpload.mockReset();
  mocks.getMyKin.mockReset();
  mocks.updateKin.mockReset();
  mocks.archiveKin.mockReset();
  mocks.navigate.mockReset();
  mocks.getMyKin.mockResolvedValue({ kin: [kin()] });
  mocks.updateKin.mockResolvedValue({ ok: true });
  mocks.getMyTribeProfile.mockReset();
  mocks.getMyTribeProfile.mockResolvedValue({ profile: { kinfolkId: 'fam1', displayName: 'X', customFields: [] }, vetClinic: HOME_VET, homeAccess: {} });
  mocks.getVetClinics.mockReset();
  mocks.getVetClinics.mockResolvedValue({ clinics: [CLINIC_HOME, CLINIC_OWN] });
  mocks.archiveKin.mockResolvedValue({ ok: true });
  // Default: history on file, so the delete row is absent and the #1311 tests
  // see the memorial row alone.
  mocks.canDeleteKin.mockReset();
  mocks.canDeleteKin.mockResolvedValue({ ok: true, deleted: false, canDelete: false, blockedBy: ['visits'], removalRequest: null });
  mocks.deleteKin.mockReset();
  mocks.deleteKin.mockResolvedValue({ ok: true, deleted: true, canDelete: true, blockedBy: [], removalRequest: null });
  mocks.requestKinRemoval.mockReset();
  mocks.getBreeds.mockReset();
  mocks.getBreeds.mockResolvedValue({
    dogBreeds: ['Border Collie', 'Boxer'],
    catBreeds: ['Bengal'],
  });
});

describe('KinEdit', () => {
  it('opens a stored species the picker does not list on Other with its text intact (#1313)', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ species: 'Ferret' })] });
    renderScreen();
    const picker = (await screen.findByLabelText(/^Species/i)) as HTMLSelectElement;
    expect(picker.value).toBe('Other');
    expect((screen.getByLabelText('Other species') as HTMLInputElement).value).toBe('Ferret');
  });
  it('matches a stored species case-insensitively without rewriting it (#1313)', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ species: 'cat' })] });
    renderScreen();
    const picker = (await screen.findByLabelText(/^Species/i)) as HTMLSelectElement;
    expect(picker.value).toBe('Cat');
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });
  it('changing species through the picker sends only species', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.selectOptions(await screen.findByLabelText(/^Species/i), 'Cat');
    await user.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
    expect(mocks.updateKin).toHaveBeenCalledWith('k1', { species: 'Cat' }, 'fam1');
  });
  it('shows the shared facts from the kin and saves only the one that changed (#1310)', async () => {
    mocks.getMyKin.mockResolvedValue({
      kin: [kin({ sex: 'Female', weight: '52 lbs', colorMarkings: 'Black', spayedNeutered: true })],
    });
    const user = userEvent.setup();
    renderScreen();
    expect(((await screen.findByLabelText('Gender')) as HTMLSelectElement).value).toBe('Female');
    expect((screen.getByLabelText('Weight') as HTMLInputElement).value).toBe('52 lbs');
    expect((screen.getByLabelText('Color / markings') as HTMLInputElement).value).toBe('Black');
    expect((screen.getByLabelText(/Spayed \/ neutered/) as HTMLInputElement).checked).toBe(true);

    const weight = screen.getByLabelText('Weight');
    await user.clear(weight);
    await user.type(weight, '55 lbs');
    await user.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
    expect(mocks.updateKin).toHaveBeenCalledWith('k1', { weight: '55 lbs' }, 'fam1');
  });

  it('edits sex and the fixed flag, and clears a field with an empty string (#1310)', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ weight: '52 lbs' })] });
    const user = userEvent.setup();
    renderScreen();
    await user.selectOptions(await screen.findByLabelText('Gender'), 'Male');
    await user.click(screen.getByLabelText(/Spayed \/ neutered/));
    await user.clear(screen.getByLabelText('Weight'));
    await user.click(screen.getByRole('button', { name: /Save/i }));
    await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
    expect(mocks.updateKin).toHaveBeenCalledWith('k1', { sex: 'Male', weight: '', spayedNeutered: true }, 'fam1');
  });
  describe('#1908: the care facts the household now fills', () => {
    const FIELDS = [
      ['staysAs', 'Stays as'],
      ['routine', 'Routine'],
      ['trainingCommands', 'Training / commands'],
      ['feedingBrand', 'Food / brand'],
      ['vaccinations', 'Vaccinations'],
    ] as const;
    for (const [key, label] of FIELDS) {
      it(`${label}: shows the office's value and saves only that field when it changes`, async () => {
        mocks.getMyKin.mockResolvedValue({ kin: [kin({ [key]: 'From the office' })] });
        const user = userEvent.setup();
        renderScreen();
        const box = (await screen.findByLabelText(label)) as HTMLTextAreaElement;
        expect(box.value).toBe('From the office');
        await user.clear(box);
        await user.type(box, 'From home');
        await user.click(screen.getByRole('button', { name: /Save/i }));
        await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
        expect(mocks.updateKin).toHaveBeenCalledWith('k1', { [key]: 'From home' }, 'fam1');
      });
    }
    it('labels the one shared medications field and the notes for the Auntie in brand words', async () => {
      renderScreen();
      expect(await screen.findByLabelText('Medications / health notes')).toBeInTheDocument();
      expect(screen.getByLabelText('Notes for your Auntie')).toBeInTheDocument();
      expect(screen.queryByText(/sitter/i)).toBeNull();
    });
  });
  describe('#1908 kin-vet: the Kin vet', () => {
    it('no free-text Vet box; the household vet shows read only, the box unticked', async () => {
      renderScreen();
      expect(await screen.findByText('From your Tribe Profile: Cedar Animal Care · 1 Main St')).toBeInTheDocument();
      expect((screen.getByLabelText('Different vet for this Kin') as HTMLInputElement).checked).toBe(false);
      expect(screen.queryByRole('textbox', { name: 'Vet' })).toBeNull();
      expect(screen.queryByLabelText(/this Kin.s vet/)).toBeNull();
    });
    it('says when the Tribe Profile has no vet yet', async () => {
      mocks.getMyTribeProfile.mockResolvedValue({ profile: { kinfolkId: 'fam1', displayName: 'X', customFields: [] }, vetClinic: null, homeAccess: {} });
      renderScreen();
      expect(await screen.findByText('No vet on your Tribe Profile yet.')).toBeInTheDocument();
    });
    it('ticking opens the whole area list on focus, and a pick saves as the Kin vet', async () => {
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByLabelText('Different vet for this Kin'));
      // Ticked with nothing chosen cannot be saved.
      expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
      await user.click(screen.getByLabelText(/this Kin.s vet/));
      const list = screen.getByRole('listbox');
      expect(within(list).getByText('Cedar Animal Care')).toBeInTheDocument();
      await user.click(within(list).getByText('Riverside Vets'));
      await user.click(screen.getByRole('button', { name: /Save/i }));
      await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
      expect(mocks.updateKin).toHaveBeenCalledWith('k1', { ownVetClinicId: 'own' }, 'fam1');
    });
    it('a Kin with its own vet starts ticked; unticking saves "" (back to the household vet)', async () => {
      mocks.getMyKin.mockResolvedValue({ kin: [kin({ ownVetClinicId: 'own' })] });
      const user = userEvent.setup();
      renderScreen();
      const box = (await screen.findByLabelText('Different vet for this Kin')) as HTMLInputElement;
      expect(box.checked).toBe(true);
      expect(await screen.findByText('Riverside Vets · 2 River Rd')).toBeInTheDocument();
      await user.click(box);
      await user.click(screen.getByRole('button', { name: /Save/i }));
      await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
      expect(mocks.updateKin).toHaveBeenCalledWith('k1', { ownVetClinicId: '' }, 'fam1');
    });
    it('a clinic the server refuses shows its words and stays on the form', async () => {
      mocks.updateKin.mockRejectedValue(new Error('That vet is not on the list.'));
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByLabelText('Different vet for this Kin'));
      await user.click(screen.getByLabelText(/this Kin.s vet/));
      await user.click(within(screen.getByRole('listbox')).getByText('Riverside Vets'));
      await user.click(screen.getByRole('button', { name: /Save/i }));
      expect(await screen.findByText(/That vet is not on the list\./)).toBeInTheDocument();
      expect(mocks.navigate).not.toHaveBeenCalled();
    });
  });

  it('keeps a legacy sex value the admin wrote (F) selectable instead of rewriting it (#1310)', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ sex: 'F' })] });
    renderScreen();
    expect(((await screen.findByLabelText('Gender')) as HTMLSelectElement).value).toBe('F');
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });

  it('prefills the form from the existing kin', async () => {
    renderScreen();
    const nameInput = (await screen.findByLabelText(/Name/i)) as HTMLInputElement;
    expect(nameInput.value).toBe('Buddy');
    expect((screen.getByLabelText(/Species/i) as HTMLSelectElement).value).toBe('Dog');
    expect((screen.getByLabelText(/Age/i) as HTMLInputElement).value).toBe('3');
  });

  it('sends only the changed field and navigates back to the kin detail on success', async () => {
    const user = userEvent.setup();
    renderScreen();
    const nameInput = await screen.findByLabelText(/Name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Rex');

    await user.click(screen.getByRole('button', { name: /Save/i }));

    await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
    expect(mocks.updateKin).toHaveBeenCalledWith('k1', { name: 'Rex' }, 'fam1');
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/kin/$kinId', params: { kinId: 'k1' } }));
  });

  it('blocks submit and shows an inline error when the name is cleared', async () => {
    const user = userEvent.setup();
    renderScreen();
    const nameInput = await screen.findByLabelText(/Name/i);
    await user.clear(nameInput);

    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
    expect(mocks.updateKin).not.toHaveBeenCalled();
  });

  it('#1291: has no Photo URL text box; the photo is a file picker', async () => {
    const { container } = renderScreen();
    await screen.findByLabelText(/Name/i);
    expect(screen.queryByLabelText(/Photo URL/i)).toBeNull();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.accept).toContain('image/jpeg');
  });

  it('#1291: an existing photoUrl (any http URL, not only Cloudinary) still renders as the preview', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ photoUrl: 'https://example.com/legacy/buddy.png' })] });
    const { container } = renderScreen();
    await screen.findByLabelText(/Name/i);
    await waitFor(() =>
      expect(container.querySelector('img.siu-img')?.getAttribute('src')).toBe('https://example.com/legacy/buddy.png'),
    );
    expect(screen.getByRole('button', { name: 'Remove Photo' })).toBeInTheDocument();
  });

  it('#1291: picking a photo signs for THIS kin, uploads with a progress cue, confirms, and shows the new photo', async () => {
    const xhr = installFakeXhr();
    try {
      mocks.signKinPhotoUpload.mockResolvedValue(SIGNED);
      mocks.confirmKinPhotoUpload.mockResolvedValue({ photoUrl: NEW_URL });
      const user = userEvent.setup();
      const { container } = renderScreen();
      await screen.findByLabelText(/Name/i);

      await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, PHOTO);
      await waitFor(() => expect(mocks.signKinPhotoUpload).toHaveBeenCalledWith('k1', 'fam1'));
      await waitFor(() => expect(xhr.instances).toHaveLength(1));
      const req = xhr.instances[0]!;
      expect(req.url).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
      // The signed metadata strip rides along on the POST.
      expect(req.body!.get('transformation')).toBe('fl_force_strip');
      expect(req.body!.get('folder')).toBe('tribetails/kinfolks/fam1/kin/k1');
      req.progress(40, 100);
      expect(await screen.findByText(/Uploading… 40%/)).toBeInTheDocument();
      act(() => req.succeed(NEW_URL));

      await waitFor(() => expect(mocks.confirmKinPhotoUpload).toHaveBeenCalledWith('k1', NEW_URL, 'fam1'));
      await waitFor(() => expect(container.querySelector('img.siu-img')?.getAttribute('src')).toBe(NEW_URL));
      // Already saved by confirm: the text form has nothing to send.
      expect(screen.getByText('No changes yet.')).toBeInTheDocument();
      expect(mocks.updateKin).not.toHaveBeenCalled();
    } finally {
      xhr.restore();
    }
  });

  it('#1291: rejects a non-image file before signing anything', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { container } = renderScreen();
    await screen.findByLabelText(/Name/i);
    await user.upload(
      container.querySelector('input[type="file"]') as HTMLInputElement,
      new File(['%PDF'], 'vet.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('Use a JPG, PNG, WebP, or GIF image.')).toBeInTheDocument();
    expect(mocks.signKinPhotoUpload).not.toHaveBeenCalled();
  });

  it('#1291: a refused signature (not this household, no kin_edit) surfaces as an error and changes nothing', async () => {
    mocks.signKinPhotoUpload.mockRejectedValue(new Error('Missing or insufficient permissions.'));
    const user = userEvent.setup();
    const { container } = renderScreen();
    await screen.findByLabelText(/Name/i);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, PHOTO);
    expect(await screen.findByText('Missing or insufficient permissions.')).toBeInTheDocument();
    expect(mocks.confirmKinPhotoUpload).not.toHaveBeenCalled();
    expect(mocks.updateKin).not.toHaveBeenCalled();
  });

  it('#1291: Remove Photo clears photoUrl through updateKin and drops the preview', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ photoUrl: 'https://res.cloudinary.com/demo/image/upload/v1/old.jpg' })] });
    const user = userEvent.setup();
    const { container } = renderScreen();
    await user.click(await screen.findByRole('button', { name: 'Remove Photo' }));
    await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledWith('k1', { photoUrl: null }, 'fam1'));
    await waitFor(() => expect(container.querySelector('img.siu-img')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Remove Photo' })).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('#1291: a failed removal says so and keeps the photo', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ photoUrl: 'https://res.cloudinary.com/demo/image/upload/v1/old.jpg' })] });
    mocks.updateKin.mockRejectedValue(new Error('Missing or insufficient permissions.'));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: 'Remove Photo' }));
    expect(await screen.findByText('Missing or insufficient permissions.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Photo' })).toBeInTheDocument();
  });

  it('#1291: ?photo=failed from Add New Kin says the photo did not upload', async () => {
    mocks.search = { photo: 'failed' };
    renderScreen();
    expect(
      await screen.findByText('Buddy was added, but the photo did not upload. Pick it again here.'),
    ).toBeInTheDocument();
  });

  it('surfaces a failed save instead of swallowing it (fail loud)', async () => {
    mocks.updateKin.mockRejectedValue(new Error('Missing or insufficient permissions.'));
    const user = userEvent.setup();
    renderScreen();
    const nameInput = await screen.findByLabelText(/Name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Rex');

    await user.click(screen.getByRole('button', { name: /Save/i }));

    expect(await screen.findByText('Missing or insufficient permissions.')).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  describe('memorial action (#1311)', () => {
    /** True when `node` comes after `anchor` in document order. */
    const follows = (anchor: Element, node: Element) => Boolean(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);

    it('sits below Save and Cancel in its own row, and leaves the save bar alone', async () => {
      renderScreen();
      const mark = await screen.findByRole('button', { name: 'Mark No Longer With Us' });
      const save = screen.getByRole('button', { name: /Save/i });
      expect(follows(save, mark)).toBe(true);
      // Every save-bar control precedes it, so a later row (#1314, #1408)
      // can land under it without this test pinning "last of all buttons".
      expect(follows(screen.getByText('No changes yet.'), mark)).toBe(true);
      expect(screen.getByTestId('kinaction-memorial')).toContainElement(mark);
      expect(screen.getByText('No changes yet.')).toBeInTheDocument();
      expect(screen.queryByText('Memorial')).toBeNull();
      expect(screen.queryByText('Suggestion')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Restore as Active' })).toBeNull();
    });

    it('asks first, and Cancel steps back without calling archiveKin', async () => {
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Mark No Longer With Us' }));
      expect(screen.getByText(/Mark Buddy as no longer with us\?/)).toBeInTheDocument();
      const yes = screen.getByRole('button', { name: 'Yes, mark No Longer With Us' });
      // The confirm pair stays in the same row below Save.
      expect(follows(screen.getByRole('button', { name: /Save/i }), yes)).toBe(true);
      expect(screen.getByTestId('kinaction-memorial')).toContainElement(yes);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('button', { name: 'Yes, mark No Longer With Us' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Mark No Longer With Us' })).toBeInTheDocument();
      expect(mocks.archiveKin).not.toHaveBeenCalled();
    });

    it('confirming marks the kin no longer with us and returns to the profile', async () => {
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Mark No Longer With Us' }));
      await user.click(screen.getByRole('button', { name: 'Yes, mark No Longer With Us' }));
      await waitFor(() => expect(mocks.archiveKin).toHaveBeenCalledWith('k1', 'noLongerWithUs', 'fam1'));
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/kin/$kinId', params: { kinId: 'k1' } }));
      expect(mocks.updateKin).not.toHaveBeenCalled();
    });

    it('a memorial kin gets Restore as Active in the same slot, one tap', async () => {
      mocks.getMyKin.mockResolvedValue({ kin: [kin({ status: 'noLongerWithUs' })] });
      const user = userEvent.setup();
      renderScreen();
      const restore = await screen.findByRole('button', { name: 'Restore as Active' });
      expect(follows(screen.getByRole('button', { name: /Save/i }), restore)).toBe(true);
      expect(screen.getByTestId('kinaction-memorial')).toContainElement(restore);
      expect(screen.queryByRole('button', { name: 'Mark No Longer With Us' })).toBeNull();
      await user.click(restore);
      await waitFor(() => expect(mocks.archiveKin).toHaveBeenCalledWith('k1', 'restore', 'fam1'));
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/kin/$kinId', params: { kinId: 'k1' } }));
    });

    it('a refused archive says so and stays on the page', async () => {
      mocks.archiveKin.mockRejectedValue(new Error('Missing or insufficient permissions.'));
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Mark No Longer With Us' }));
      await user.click(screen.getByRole('button', { name: 'Yes, mark No Longer With Us' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Missing or insufficient permissions.');
      expect(mocks.navigate).not.toHaveBeenCalled();
    });
  });

  describe('delete row (#1314)', () => {
    const follows = (anchor: Element, node: Element) => Boolean(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
    const noHistory: DeleteKinResult = { ok: true, deleted: false, canDelete: true, blockedBy: [], removalRequest: null };

    it('asks the server once for THIS kin and stays hidden when it reports history', async () => {
      renderScreen();
      await screen.findByRole('button', { name: 'Mark No Longer With Us' });
      await waitFor(() => expect(mocks.canDeleteKin).toHaveBeenCalledWith('k1', 'fam1'));
      expect(screen.queryByTestId('kinaction-delete')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Delete this Kin' })).toBeNull();
    });

    it('stays hidden when the check itself fails', async () => {
      mocks.canDeleteKin.mockRejectedValue(new Error('network'));
      renderScreen();
      await screen.findByRole('button', { name: 'Mark No Longer With Us' });
      await waitFor(() => expect(mocks.canDeleteKin).toHaveBeenCalled());
      expect(screen.queryByRole('button', { name: 'Delete this Kin' })).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('shows below the memorial row when there is no history, asks first, and Cancel steps back', async () => {
      mocks.canDeleteKin.mockResolvedValue(noHistory);
      const user = userEvent.setup();
      renderScreen();
      const del = await screen.findByRole('button', { name: 'Delete this Kin' });
      expect(follows(screen.getByRole('button', { name: 'Mark No Longer With Us' }), del)).toBe(true);
      expect(screen.getByTestId('kinaction-delete')).toContainElement(del);
      await user.click(del);
      expect(screen.getByText(/Delete Buddy\?/)).toBeInTheDocument();
      const row = within(screen.getByTestId('kinaction-delete'));
      expect(row.getByRole('button', { name: 'Yes, delete this Kin' })).toBeInTheDocument();
      await user.click(row.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('button', { name: 'Yes, delete this Kin' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Delete this Kin' })).toBeInTheDocument();
      expect(mocks.deleteKin).not.toHaveBeenCalled();
    });

    it('confirming deletes, refreshes the roster and goes to the Kin list', async () => {
      mocks.canDeleteKin.mockResolvedValue(noHistory);
      // The first read has Buddy; the refetch after the delete does not, which
      // is the moment this screen would otherwise show "couldn't find".
      mocks.getMyKin.mockReset();
      mocks.getMyKin.mockResolvedValueOnce({ kin: [kin()] });
      mocks.getMyKin.mockResolvedValue({ kin: [] });
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Delete this Kin' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete this Kin' }));
      await waitFor(() => expect(mocks.deleteKin).toHaveBeenCalledWith('k1', 'fam1'));
      // A busy cue, never the not-found card, between the delete and the list.
      expect(await screen.findByRole('status')).toHaveTextContent('Deleting…');
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/kin' }));
      // The roster was re-read before leaving, and nothing else was written.
      expect(mocks.getMyKin.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(mocks.archiveKin).not.toHaveBeenCalled();
      expect(mocks.updateKin).not.toHaveBeenCalled();
      expect(screen.queryByText(/couldn.t find that profile/i)).toBeNull();
    });

    it('a refused delete shows the server sentence and stays on the page', async () => {
      mocks.canDeleteKin.mockResolvedValue(noHistory);
      mocks.deleteKin.mockRejectedValue(new Error('Buddy has KinCare sessions on file, so this profile cannot be deleted from here.'));
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Delete this Kin' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete this Kin' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Buddy has KinCare sessions on file, so this profile cannot be deleted from here.');
      expect(mocks.navigate).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Mark No Longer With Us' })).toBeInTheDocument();
    });
  });

  describe('request removal row (#1408)', () => {
    const follows = (anchor: Element, node: Element) => Boolean(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
    // Noon UTC, so the rendered date is the same day in every test timezone.
    const NOV_2 = Date.UTC(2026, 10, 2, 12);
    const NOV_3 = Date.UTC(2026, 10, 3, 12);
    function removalRequest(overrides: Partial<KinRemovalRequestDto> = {}): KinRemovalRequestDto {
      return {
        id: 'fam1_k1',
        kinfolkId: 'fam1',
        kinId: 'k1',
        flatKinId: 'flat1',
        kinName: 'Buddy',
        reason: null,
        status: 'pending',
        requestedAtMs: NOV_2,
        resolvedAtMs: null,
        resolutionNote: null,
        ...overrides,
      };
    }
    function withHistory(request: KinRemovalRequestDto | null): DeleteKinResult {
      return { ok: true, deleted: false, canDelete: false, blockedBy: ['visits'], removalRequest: request };
    }

    it('a Kin with history shows Request removal below the memorial row, and no delete row', async () => {
      renderScreen();
      const ask = await screen.findByRole('button', { name: 'Request removal' });
      expect(follows(screen.getByRole('button', { name: 'Mark No Longer With Us' }), ask)).toBe(true);
      expect(screen.getByTestId('kinaction-removal')).toContainElement(ask);
      expect(screen.queryByRole('button', { name: 'Delete this Kin' })).toBeNull();
    });

    it('a Kin with nothing on file gets the delete row instead, never Request removal', async () => {
      mocks.canDeleteKin.mockResolvedValue({ ok: true, deleted: false, canDelete: true, blockedBy: [], removalRequest: null });
      renderScreen();
      await screen.findByRole('button', { name: 'Delete this Kin' });
      expect(screen.queryByRole('button', { name: 'Request removal' })).toBeNull();
    });

    it('shows a loading cue while the server check runs', async () => {
      let release: (v: DeleteKinResult) => void = () => {};
      mocks.canDeleteKin.mockReturnValue(new Promise<DeleteKinResult>((r) => { release = r; }));
      renderScreen();
      expect(await screen.findByTestId('kinaction-removal-loading')).toHaveTextContent('Checking removal options…');
      await act(async () => release(withHistory(null)));
      expect(await screen.findByRole('button', { name: 'Request removal' })).toBeInTheDocument();
      expect(screen.queryByTestId('kinaction-removal-loading')).toBeNull();
    });

    it('a failed check says so and can be retried', async () => {
      mocks.canDeleteKin.mockRejectedValueOnce(new Error('network'));
      mocks.canDeleteKin.mockResolvedValue(withHistory(null));
      const user = userEvent.setup();
      renderScreen();
      const row = await screen.findByTestId('kinaction-removal-error');
      expect(row).toHaveTextContent('Couldn’t check how this Kin can be removed.');
      await user.click(within(row).getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('button', { name: 'Request removal' })).toBeInTheDocument();
    });

    it('asks first with an optional reason, and Cancel steps back without sending', async () => {
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Request removal' }));
      const row = within(screen.getByTestId('kinaction-removal'));
      expect(row.getByText(/Ask to have Buddy removed\? KinCare, invoices and KinTales on file are kept\./)).toBeInTheDocument();
      expect(row.getByLabelText('Reason (optional)')).toBeInTheDocument();
      await user.click(row.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Request removal' })).toBeInTheDocument();
      expect(mocks.requestKinRemoval).not.toHaveBeenCalled();
    });

    it('sending waits on the server, then shows Removal requested with the date and no button', async () => {
      let release: (v: RequestKinRemovalResult) => void = () => {};
      mocks.requestKinRemoval.mockReturnValue(new Promise<RequestKinRemovalResult>((r) => { release = r; }));
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Request removal' }));
      await user.type(screen.getByLabelText('Reason (optional)'), 'Rehomed with my sister');
      await user.click(screen.getByRole('button', { name: 'Send request' }));
      expect(mocks.requestKinRemoval).toHaveBeenCalledWith('k1', 'Rehomed with my sister', 'fam1');
      // Pessimistic: a busy label, the controls locked, no pending state yet.
      const sending = screen.getByRole('button', { name: /Sending/ });
      expect(sending).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Mark No Longer With Us' })).toBeDisabled();
      expect(screen.queryByText(/Removal requested/)).toBeNull();
      await act(async () => release({ ok: true, removalRequest: removalRequest({ reason: 'Rehomed with my sister' }) }));
      const row = await screen.findByTestId('kinaction-removal');
      await waitFor(() => expect(row).toHaveTextContent('Removal requested on Nov 2, 2026.'));
      expect(row).toHaveTextContent('Your reason: Rehomed with my sister');
      expect(screen.queryByRole('button', { name: 'Request removal' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
    });

    it('a pending request from an earlier visit shows its date, and nothing to tap', async () => {
      mocks.canDeleteKin.mockResolvedValue(withHistory(removalRequest()));
      renderScreen();
      const row = await screen.findByTestId('kinaction-removal');
      expect(row).toHaveTextContent('Removal requested on Nov 2, 2026.');
      expect(within(row).queryByRole('button')).toBeNull();
    });

    it('a declined request shows the office note and lets the household ask again', async () => {
      mocks.canDeleteKin.mockResolvedValue(
        withHistory(removalRequest({ status: 'declined', resolvedAtMs: NOV_3, resolutionNote: 'Buddy has a KinCare session booked next week.' })),
      );
      renderScreen();
      expect(await screen.findByTestId('kinaction-removal-declined')).toHaveTextContent(
        'Removal declined on Nov 3, 2026. Buddy has a KinCare session booked next week.',
      );
      expect(screen.getByRole('button', { name: 'Request removal' })).toBeInTheDocument();
    });

    it('a refused request shows the server sentence and keeps the form', async () => {
      mocks.requestKinRemoval.mockRejectedValue(new Error('Removal of Buddy has already been requested.'));
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByRole('button', { name: 'Request removal' }));
      await user.click(screen.getByRole('button', { name: 'Send request' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Removal of Buddy has already been requested.');
      expect(screen.getByRole('button', { name: 'Send request' })).toBeInTheDocument();
      expect(screen.queryByText(/Removal requested on/)).toBeNull();
    });
  });

  describe('breed dropdown', () => {
    it('offers the seeded dog bank and sends the picked breed', async () => {
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByLabelText('Breed'));
      await user.click(await screen.findByRole('option', { name: 'Boxer' }));
      await user.click(screen.getByRole('button', { name: /Save/i }));

      await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
      expect(mocks.updateKin).toHaveBeenCalledWith('k1', { breed: 'Boxer' }, 'fam1');
    });

    it('follows Species to the cat bank', async () => {
      mocks.getMyKin.mockResolvedValue({ kin: [kin({ species: 'Cat' })] });
      const user = userEvent.setup();
      renderScreen();
      await user.click(await screen.findByLabelText('Breed'));
      const options = await screen.findAllByTestId('breedfield-option');
      expect(options.map((o) => o.textContent)).toEqual(['Bengal']);
    });

    it('still sends a breed the bank has never heard of', async () => {
      const user = userEvent.setup();
      renderScreen();
      await user.type(await screen.findByLabelText('Breed'), 'Lab / pit mix');
      await user.click(screen.getByRole('button', { name: /Save/i }));
      await waitFor(() => expect(mocks.updateKin).toHaveBeenCalledTimes(1));
      expect(mocks.updateKin).toHaveBeenCalledWith('k1', { breed: 'Lab / pit mix' }, 'fam1');
    });

    it('discloses a failed bank load instead of showing an empty dropdown', async () => {
      mocks.getBreeds.mockRejectedValue(new Error('deadline-exceeded'));
      renderScreen();
      expect(await screen.findByTestId('breedfield-note')).toHaveTextContent(
        'Breed list unavailable right now, type it in.',
      );
      // The field still works: breed is free text either way.
      expect(await screen.findByLabelText('Breed')).toBeEnabled();
    });
  });
});

describe('KinEdit: warm on open (#1504)', () => {
  it('wakes updateKin once the editor is seeded from the Kin', async () => {
    mocks.getMyKin.mockResolvedValue({ kin: [kin({ species: 'cat' })] });
    renderScreen();
    await screen.findByLabelText(/^Species/i);
    await waitFor(() => expect(vi.mocked(warmSave).mock.calls).toEqual([['updateKin']]));
  });
  it('wakes nothing before the Kin has loaded', () => {
    mocks.getMyKin.mockReturnValue(new Promise(() => {}));
    renderScreen();
    expect(warmSave).not.toHaveBeenCalled();
  });
});
