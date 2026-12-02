// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { KinAdd } from './KinAdd';
import { warmSave } from '../lib/warmSave';
import { forgetOpenedKin, noteKinOpened } from '../lib/openedKin';

const mocks = vi.hoisted(() => ({
  addKin: vi.fn<(kin: unknown, kinfolkId?: string) => Promise<{ kinId: string; joined?: boolean }>>(),
  addKinOpened: vi.fn<(opened: string[] | undefined) => void>(),
  navigate: vi.fn(),
  uploadKinPhotoSigned: vi.fn<(kinId: string, file: File, kinfolkId?: string) => Promise<string>>(),
  getMyTribeProfile: vi.fn(),
  getVetClinics: vi.fn(),
}));

vi.mock('../api/portal', () => ({
  addKin: (kin: unknown, kinfolkId?: string, opened?: string[]) => {
    mocks.addKinOpened(opened);
    return mocks.addKin(kin, kinfolkId);
  },
}));
vi.mock('../api/kinPhotoApi', async (orig) => ({
  ...(await orig<typeof import('../api/kinPhotoApi')>()),
  uploadKinPhotoSigned: (kinId: string, file: File, kinfolkId?: string) =>
    mocks.uploadKinPhotoSigned(kinId, file, kinfolkId),
}));
vi.mock('../api/tribeApi', async (orig) => ({
  ...(await orig<typeof import('../api/tribeApi')>()),
  getMyTribeProfile: () => mocks.getMyTribeProfile(),
  getVetClinics: () => mocks.getVetClinics(),
}));
vi.mock('../lib/activeTribe', () => ({ getActiveKinfolkId: () => 'fam1' }));
vi.mock('../components/PortalNav', () => ({ PortalNav: () => null }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));

const HOME_VET = { id: 'home', name: 'Cedar Animal Care', phone: '', address: '1 Main St', isEmergency: false };
const CLINIC_OWN = { id: 'own', name: 'Riverside Vets', phone: '', address: '2 River Rd', isEmergency: false, website: '', googleMapsUrl: '' };
beforeEach(() => {
  mocks.getMyTribeProfile.mockReset();
  mocks.getMyTribeProfile.mockResolvedValue({ profile: { kinfolkId: 'fam1', displayName: 'X', customFields: [] }, vetClinic: HOME_VET, homeAccess: {} });
  mocks.getVetClinics.mockReset();
  mocks.getVetClinics.mockResolvedValue({ clinics: [CLINIC_OWN] });
});
function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <KinAdd />
    </QueryClientProvider>,
  );
}

const PHOTO = new File(['bytes'], 'rex.jpg', { type: 'image/jpeg' });

beforeEach(() => {
  mocks.uploadKinPhotoSigned.mockReset();
  mocks.uploadKinPhotoSigned.mockResolvedValue('https://res.cloudinary.com/demo/image/upload/v1/rex.jpg');
  // jsdom has no object URLs; the preview only needs a stable string.
  URL.createObjectURL = vi.fn(() => 'blob:preview-1');
  URL.revokeObjectURL = vi.fn();
  mocks.addKin.mockReset();
  mocks.addKinOpened.mockReset();
  mocks.navigate.mockReset();
  mocks.addKin.mockResolvedValue({ kinId: 'new-1' });
});

describe('KinAdd', () => {
  it('starts with every field blank and no error showing before the user has typed anything (#1312)', () => {
    renderScreen();
    expect((screen.getByLabelText(/^Name/i) as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('Name is required.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Fix the highlighted fields/i)).not.toBeInTheDocument();
  });
  it('shows the name error after the field is left empty, and on an Add tap, without calling addKin (#1312)', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(screen.getByLabelText(/^Name/i));
    await user.tab();
    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(mocks.addKin).not.toHaveBeenCalled();
  });
  it('an Add tap on the untouched form reveals the error instead of doing nothing (#1312)', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(mocks.addKin).not.toHaveBeenCalled();
  });
  it('species is a picker, and Other opens a free-text box whose text is what is saved (#1313)', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Moss');
    const picker = screen.getByLabelText(/^Species/i) as HTMLSelectElement;
    expect(picker.tagName).toBe('SELECT');
    expect(Array.from(picker.options).map((o) => o.text)).toEqual([
      'Choose a species', 'Dog', 'Cat', 'Bird', 'Rabbit', 'Reptile', 'Small mammal', 'Other',
    ]);
    expect(screen.queryByLabelText('Other species')).not.toBeInTheDocument();
    await user.selectOptions(picker, 'Other');
    await user.type(screen.getByLabelText('Other species'), 'Ferret');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.addKin).toHaveBeenCalledTimes(1));
    expect(mocks.addKin).toHaveBeenCalledWith(expect.objectContaining({ name: 'Moss', species: 'Ferret' }), 'fam1');
  });
  it('does not render the card-head explanatory copy', () => {
    renderScreen();
    expect(screen.queryByText(/The basics your Aunties see first/i)).not.toBeInTheDocument();
  });

  it('happy path: submits the full payload and navigates to the new profile', async () => {
    const user = userEvent.setup();
    renderScreen();

    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.selectOptions(screen.getByLabelText(/^Species/i), 'Dog');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));

    await waitFor(() => expect(mocks.addKin).toHaveBeenCalledTimes(1));
    expect(mocks.addKin).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Rex', species: 'Dog', breed: null, ageYears: null }),
      'fam1',
    );
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/kin/$kinId', params: { kinId: 'new-1' } }));
  });

  it('#2446: sends the Kin pages opened here, and none when there are none', async () => {
    const user = userEvent.setup();
    forgetOpenedKin();
    const first = renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.addKinOpened).toHaveBeenCalledTimes(1));
    expect(mocks.addKinOpened).toHaveBeenLastCalledWith([]);
    first.unmount();

    noteKinOpened('k-office');
    renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Biscuit');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.addKinOpened).toHaveBeenCalledTimes(2));
    expect(mocks.addKinOpened).toHaveBeenLastCalledWith(['k-office']);
    forgetOpenedKin();
  });

  it('#2446: an add that became the office\'s Kin lands on that Kin, with no second one made', async () => {
    mocks.addKin.mockResolvedValue({ kinId: 'office-1', joined: true });
    const user = userEvent.setup();
    renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Biscuit');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/kin/$kinId', params: { kinId: 'office-1' } }));
    expect(mocks.addKin).toHaveBeenCalledTimes(1);
  });

  it('sends the shared facts when filled in (#1310)', async () => {
    const user = userEvent.setup();
    renderScreen();

    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.selectOptions(screen.getByLabelText('Gender'), 'Female');
    await user.type(screen.getByLabelText('Weight'), '40 lbs');
    await user.type(screen.getByLabelText('Color / markings'), 'Brindle');
    await user.click(screen.getByLabelText(/Spayed \/ neutered/));
    await user.type(screen.getByLabelText('Routine'), 'Walk at 7');
    await user.type(screen.getByLabelText('Stays as'), 'Crate');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));

    await waitFor(() => expect(mocks.addKin).toHaveBeenCalledTimes(1));
    expect(mocks.addKin).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Rex',
        sex: 'Female',
        weight: '40 lbs',
        colorMarkings: 'Brindle',
        spayedNeutered: true,
        routine: 'Walk at 7',
        staysAs: 'Crate',
      }),
      'fam1',
    );
  });
  it('#1908 kin-vet: a new Kin goes to the household vet unless a different vet is chosen', async () => {
    const user = userEvent.setup();
    renderScreen();
    expect(await screen.findByText('From your Tribe Profile: Cedar Animal Care · 1 Main St')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.click(screen.getByLabelText('Different vet for this Kin'));
    await user.click(screen.getByLabelText(/this Kin.s vet/));
    await user.click(within(screen.getByRole('listbox')).getByText('Riverside Vets'));
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.addKin).toHaveBeenCalledTimes(1));
    expect(mocks.addKin).toHaveBeenCalledWith(expect.objectContaining({ name: 'Rex', ownVetClinicId: 'own' }), 'fam1');
  });
  it('#1908 kin-vet: ticked with no vet chosen blocks the add and says why', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.type(await screen.findByLabelText(/^Name/i), 'Rex');
    await user.click(screen.getByLabelText('Different vet for this Kin'));
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    expect(await screen.findByText(/Choose a vet for this Kin/)).toBeInTheDocument();
    expect(mocks.addKin).not.toHaveBeenCalled();
  });
  it('an untouched Kin vet sends no ownVetClinicId and no free-text vet', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.type(await screen.findByLabelText(/^Name/i), 'Rex');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.addKin).toHaveBeenCalledTimes(1));
    const sent = mocks.addKin.mock.calls[0]![0] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('ownVetClinicId');
    expect(sent).not.toHaveProperty('vetInfo');
  });

  it('sad / negative path: blocks submit and shows an inline error for a whitespace-only name', async () => {
    const user = userEvent.setup();
    renderScreen();

    await user.type(screen.getByLabelText(/^Name/i), '   ');
    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    expect(mocks.addKin).not.toHaveBeenCalled();
  });

  it('#1291: has no Photo URL text box, and sends no photoUrl when no photo was picked', async () => {
    const user = userEvent.setup();
    renderScreen();
    expect(screen.queryByLabelText(/Photo URL/i)).toBeNull();

    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.addKin).toHaveBeenCalledTimes(1));
    expect(mocks.addKin.mock.calls[0]![0]).not.toHaveProperty('photoUrl');
    expect(mocks.uploadKinPhotoSigned).not.toHaveBeenCalled();
  });

  it('#1291: a picked photo previews before saving, then uploads for the NEW kinId after addKin', async () => {
    const user = userEvent.setup();
    const { container } = renderScreen();

    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, PHOTO);
    await waitFor(() => expect(container.querySelector('img.siu-img')?.getAttribute('src')).toBe('blob:preview-1'));
    // Nothing leaves the device until the household taps Add Kin.
    expect(mocks.uploadKinPhotoSigned).not.toHaveBeenCalled();
    expect(mocks.addKin).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.uploadKinPhotoSigned).toHaveBeenCalledWith('new-1', PHOTO, 'fam1'));
    expect(mocks.addKin.mock.invocationCallOrder[0]!).toBeLessThan(mocks.uploadKinPhotoSigned.mock.invocationCallOrder[0]!);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/kin/$kinId', params: { kinId: 'new-1' } }));
  });

  it('#1291: shows an upload cue on the button while the photo is going up', async () => {
    let finish: (url: string) => void = () => {};
    mocks.uploadKinPhotoSigned.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    const { container } = renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, PHOTO);
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    expect(await screen.findByRole('button', { name: /Uploading photo…/ })).toBeDisabled();
    finish('https://res.cloudinary.com/demo/image/upload/v1/rex.jpg');
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
  });

  it('#1291: Remove Photo before saving drops the picked file', async () => {
    const user = userEvent.setup();
    const { container } = renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, PHOTO);
    await user.click(await screen.findByRole('button', { name: 'Remove Photo' }));
    await waitFor(() => expect(container.querySelector('img.siu-img')).toBeNull());
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
    expect(mocks.uploadKinPhotoSigned).not.toHaveBeenCalled();
  });

  it('#1291: rejects a non-image file at pick time and keeps Add Kin usable', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { container } = renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.upload(
      container.querySelector('input[type="file"]') as HTMLInputElement,
      new File(['%PDF'], 'vet.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('Use a JPG, PNG, WebP, or GIF image.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Kin/i })).toBeEnabled();
  });

  it('#1291: a failed photo upload never fails the add; it lands on the edit screen flagged photo=failed', async () => {
    mocks.uploadKinPhotoSigned.mockRejectedValue(new Error('Upload failed, try again.'));
    const user = userEvent.setup();
    const { container } = renderScreen();
    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, PHOTO);
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/kin/$kinId/edit',
        params: { kinId: 'new-1' },
        search: { photo: 'failed' },
      }),
    );
    // Exactly one Kin: the add is not retried.
    expect(mocks.addKin).toHaveBeenCalledTimes(1);
  });

  it('error path: surfaces a failed save instead of swallowing it (fail loud)', async () => {
    mocks.addKin.mockRejectedValue(new Error('Could not reach the server. Try again.'));
    const user = userEvent.setup();
    renderScreen();

    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));

    expect(await screen.findByText('Could not reach the server. Try again.')).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('unauthorized path: surfaces a permission-denied rejection verbatim', async () => {
    mocks.addKin.mockRejectedValue(new Error('Missing or insufficient permissions.'));
    const user = userEvent.setup();
    renderScreen();

    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    await user.click(screen.getByRole('button', { name: /Add Kin/i }));

    expect(await screen.findByText('Missing or insufficient permissions.')).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe('KinAdd: warm on open (#1504)', () => {
  it('wakes addKin once when the form opens, and typing never fires it again', async () => {
    const user = userEvent.setup();
    renderScreen();
    expect(vi.mocked(warmSave).mock.calls).toEqual([['addKin']]);
    await user.type(screen.getByLabelText(/^Name/i), 'Rex');
    expect(vi.mocked(warmSave).mock.calls).toEqual([['addKin']]);
    expect(mocks.addKin).not.toHaveBeenCalled();
  });
});
