// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { KinDetail } from '../api/kinView';
import type { Async } from '../lib/async';

// The household step is a real route link, and a real `Link` wants a
// RouterProvider no suite in this tree mounts (AppShell.test.tsx convention).
vi.mock('@tanstack/react-router', () => ({
  linkOptions: (o: unknown) => o,
  Link: ({
    to,
    params,
    search,
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    children: ReactNode;
  }) => (
    <a
      href={hrefOf(to, params, search)}
      {...rest}
    >
      {children}
    </a>
  ),
}));

function hrefOf(
  to: string,
  params?: Record<string, string>,
  search?: Record<string, string>,
): string {
  const path = Object.entries(params ?? {}).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to);
  const q = new URLSearchParams(search ?? {}).toString();
  return q === '' ? path : `${path}?${q}`;
}

const { getKin, getKinCardId } = vi.hoisted(() => ({ getKin: vi.fn(), getKinCardId: vi.fn((_id: string) => Promise.resolve('')) }));
vi.mock('../api/kinView', async (orig) => ({
  ...(await orig<typeof import('../api/kinView')>()),
  getKin,
  getKinCardId,
}));
// The 411 is its own point read (admin-only, `the_411/411_{kinId}`).
const { getKin411 } = vi.hoisted(() => ({ getKin411: vi.fn() }));
vi.mock('../api/recipientContext', async (orig) => ({
  ...(await orig<typeof import('../api/recipientContext')>()),
  getKin411,
}));
// The two feed panels stream the household's KinTales and sessions.
const useCollection = vi.fn();
vi.mock('../lib/firestore', async (orig) => ({
  ...(await orig<typeof import('../lib/firestore')>()),
  useCollection: (spec: unknown) => useCollection(spec) ?? { status: 'loading' },
}));
// The tag editor (ProfileTagsSection) loads the vocab + persists tag edits.
const getBusinessSettings = vi.fn();
vi.mock('../api/settings', () => ({ getBusinessSettings: () => getBusinessSettings() }));
const saveBusinessSettings = vi.fn();
vi.mock('../api/settingsWrite', () => ({ saveBusinessSettings: (patch: unknown) => saveBusinessSettings(patch) }));
const { updateKinTags } = vi.hoisted(() => ({ updateKinTags: vi.fn() }));
vi.mock('../api/directoryWrite', async (orig) => ({
  ...(await orig<typeof import('../api/directoryWrite')>()),
  updateKinTags,
}));

// #1408: the household's removal request, read by this Kin's flat id.
const { listKinRemovalRequests } = vi.hoisted(() => ({ listKinRemovalRequests: vi.fn() }));
vi.mock('../api/kinRemovalRequests', () => ({
  listKinRemovalRequests: (flatKinId?: string) => listKinRemovalRequests(flatKinId),
  resolveKinRemovalRequest: vi.fn(),
}));
vi.mock('../lib/access', () => ({ useAdminAccess: () => ({ status: 'admin' }) }));
// #1822: the owner's "Add <Kin> to the N upcoming visits".
const { addKinToUpcomingVisits } = vi.hoisted(() => ({ addKinToUpcomingVisits: vi.fn() }));
vi.mock('../api/addKinToUpcomingVisits', () => ({
  addKinToUpcomingVisits: (kinfolkId: string, kinId: string, apply: boolean) =>
    addKinToUpcomingVisits(kinfolkId, kinId, apply),
}));
// #1908 kin-vet: the household's vet, read once from household_data.
const { getHouseholdData } = vi.hoisted(() => ({ getHouseholdData: vi.fn() }));
vi.mock('../api/householdData', async (orig) => ({
  ...(await orig<typeof import('../api/householdData')>()),
  getHouseholdData: (id: string) => getHouseholdData(id),
}));

import { KinView, kinHeroLine } from './KinView';
import { mergeKinDetail } from '../api/kinView';
import { T1, T1_VISIT_KIN_IDS, t1CardLinks } from '../testing/householdAddedKin';

function kin(over: Partial<KinDetail> = {}): KinDetail {
  return mergeKinDetail('p1', {
    name: 'Willow',
    species: 'Dog',
    breed: 'Lab',
    age: '4',
    sex: 'F',
    kinfolkId: 'kf-1',
    ...over,
  });
}

function ready<T>(data: T[]): Async<T[]> {
  return { status: 'ready', data };
}

function mount(over: Partial<KinDetail> = {}) {
  getKin.mockResolvedValue(kin(over));
  return render(<KinView kinId="p1" kinName="Willow" openedFrom="directory" onBack={vi.fn()} />);
}

beforeEach(() => {
  getKin.mockReset();
  getKinCardId.mockReset().mockResolvedValue('');
  getKin411.mockReset();
  getKin411.mockResolvedValue(null);
  useCollection.mockReset();
  useCollection.mockReturnValue(ready([]));
  getBusinessSettings.mockReset();
  getBusinessSettings.mockResolvedValue({ householdTags: [], petTags: [] });
  saveBusinessSettings.mockReset();
  saveBusinessSettings.mockResolvedValue({ updatedAt: 'now', updatedBy: 'auntie' });
  updateKinTags.mockReset();
  updateKinTags.mockResolvedValue(undefined);
  listKinRemovalRequests.mockReset();
  listKinRemovalRequests.mockResolvedValue({ requests: [] });
  getHouseholdData.mockReset();
  getHouseholdData.mockResolvedValue(null);
  addKinToUpcomingVisits.mockReset();
  addKinToUpcomingVisits.mockResolvedValue({ kinId: 'p1', kinName: 'Willow', upcoming: 0, added: 0 });
});
/** A tag under the name: a resolved chip (#2015), or the plain pill while the tag list loads. */
function isTagPill(el: HTMLElement): boolean {
  return el.closest('.tag-chip') !== null || el.classList.contains('den-statuspill');
}
/** The vet clinic bank `useVetClinics` streams, everything else empty. */
function withClinics(clinics: Array<Record<string, unknown>>) {
  useCollection.mockImplementation((spec: { path?: string }) => (spec?.path === 'vet_clinics' ? ready(clinics) : ready([])));
}

describe('KinView: adding a new Kin to visits already booked (#1822)', () => {
  it('asks for this Kin of this household, and offers the step when upcoming visits lack the Kin', async () => {
    addKinToUpcomingVisits.mockResolvedValue({ kinId: 'p1', kinName: 'Willow', upcoming: 3, added: 0 });
    mount();
    expect(await screen.findByRole('button', { name: 'Add Willow to the 3 upcoming visits' })).toBeTruthy();
    expect(addKinToUpcomingVisits).toHaveBeenCalledWith('kf-1', 'p1', false);
  });
  it('draws nothing when every upcoming visit already has the Kin', async () => {
    mount();
    await screen.findByText('Care checklist');
    await waitFor(() => expect(addKinToUpcomingVisits).toHaveBeenCalled());
    expect(screen.queryByTestId('add-kin-to-visits')).toBeNull();
  });
});
describe('KinView: the household removal request band (#1408)', () => {
  it('shows a pending request near the top, with Archive and Decline', async () => {
    listKinRemovalRequests.mockResolvedValue({
      requests: [
        {
          id: 'kf-1_k1',
          kinfolkId: 'kf-1',
          kinId: 'k1',
          flatKinId: 'p1',
          kinName: 'Willow',
          reason: 'Moved away',
          status: 'pending',
          requestedAtMs: Date.UTC(2026, 10, 2, 12),
          resolvedAtMs: null,
          resolutionNote: null,
        },
      ],
    });
    mount();
    const band = await screen.findByTestId('kin-removal-band');
    expect(listKinRemovalRequests).toHaveBeenCalledWith('p1');
    expect(band).toHaveTextContent('Removal requested');
    expect(band).toHaveTextContent('Reason: Moved away');
    expect(within(band).getByRole('button', { name: 'Archive' })).toBeInTheDocument();
    expect(within(band).getByRole('button', { name: 'Decline' })).toBeInTheDocument();
  });

  it('shows nothing when no request is waiting', async () => {
    mount();
    await waitFor(() => expect(listKinRemovalRequests).toHaveBeenCalledWith('p1'));
    await waitFor(() => expect(screen.queryByText('Checking for a removal request…')).toBeNull());
    expect(screen.queryByTestId('kin-removal-band')).toBeNull();
  });
});

describe('mergeKinDetail (pure)', () => {
  it('defaults strings + coerces booleans, never undefined', () => {
    const k = mergeKinDetail('p9', { name: 'Rex', reactive: true, spayedNeutered: 'yes' as unknown as boolean });
    expect(k._id).toBe('p9');
    expect(k.name).toBe('Rex');
    expect(k.reactive).toBe(true);
    expect(k.spayedNeutered).toBe(false); // non-true value -> false, not "yes"
    expect(k.vetInfo).toBe('');
  });

  it('reads tags string-only, defaulting a missing/legacy field to []', () => {
    expect(mergeKinDetail('p1', {}).tags).toEqual([]); // legacy doc, no tags field
    expect(mergeKinDetail('p1', { tags: ['Reactive', 42, 'Meds'] }).tags).toEqual(['Reactive', 'Meds']);
    expect(mergeKinDetail('p1', { tags: 'nope' }).tags).toEqual([]); // not an array
  });
});

/**
 * The mock's line under the name: "Labrador Retriever · 5 yrs · neutered male
 * · 68 lbs".
 */
describe('kinHeroLine (pure)', () => {
  it('reads breed, age, fixed sex, weight and markings in the mock order', () => {
    expect(
      kinHeroLine(
        kin({ breed: 'Labrador Retriever', age: '5', sex: 'Male', spayedNeutered: true, weight: '68 lbs', colorMarkings: 'Yellow' }),
      ),
    ).toBe('Labrador Retriever · 5 yrs · neutered male · 68 lbs · Yellow');
    expect(kinHeroLine(kin({ sex: 'F', spayedNeutered: true }))).toBe('Lab · 4 yrs · spayed female');
  });


  it('#2014: a plain sex reads in the same case as the spayed / neutered words', () => {
    expect(kinHeroLine(kin({ sex: 'Female', spayedNeutered: false }))).toBe('Lab · 4 yrs · female');
    expect(kinHeroLine(kin({ sex: 'Female', spayedNeutered: true }))).toBe('Lab · 4 yrs · spayed female');
    expect(kinHeroLine(kin({ sex: 'M', spayedNeutered: false }))).toBe('Lab · 4 yrs · male');
  });

  it('falls back to the species when no breed is on file, and drops blanks', () => {
    expect(kinHeroLine(kin({ breed: '', age: '', sex: '' }))).toBe('Dog');
  });

  it('keeps a sex the two words do not fit, and takes the flag after it', () => {
    expect(kinHeroLine(kin({ sex: 'Unknown', spayedNeutered: true }))).toBe('Lab · 4 yrs · Unknown · spayed / neutered');
    expect(kinHeroLine(kin({ sex: 'Unknown', spayedNeutered: false }))).toBe('Lab · 4 yrs · Unknown');
    expect(kinHeroLine(kin({ sex: '', spayedNeutered: true }))).toBe('Lab · 4 yrs · spayed / neutered');
  });
});

describe('KinView: hero', () => {
  it('names the pet in the heading and reads its line under it', async () => {
    mount({ weight: '52 lbs', colorMarkings: 'Black' });
    expect(await screen.findByText('Lab · 4 yrs · female · 52 lbs · Black')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Willow');
    expect(getKin).toHaveBeenCalledWith('p1');
  });

  it('#2012: opens at the top, and comes back to the top from Edit kin', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    try {
      // The read stays in flight and the name is not known yet, so the edit
      // state shows its loading row rather than the whole edit form.
      getKin.mockReturnValue(new Promise(() => {}));
      const props = { kinName: '', openedFrom: 'directory' as const, onBack: vi.fn(), onEditingChange: vi.fn() };
      const { rerender } = render(<KinView {...props} kinId="p1" editing={false} />);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0 });

      // Edit kin opens, then Save changes / Archive / Restore at its foot returns here.
      rerender(<KinView {...props} kinId="p1" editing />);
      expect(scrollTo).toHaveBeenCalledTimes(2);
      rerender(<KinView {...props} kinId="p1" editing={false} />);
      expect(scrollTo).toHaveBeenCalledTimes(3);

      // Another Kin opened from the list starts at the top too.
      rerender(<KinView {...props} kinId="p2" editing={false} />);
      expect(scrollTo).toHaveBeenCalledTimes(4);
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0 });
    } finally {
      scrollTo.mockRestore();
    }
  });

  it('has no "Kin profile." subtitle and no Basics panel: the line under the name carries those', async () => {
    mount();
    await screen.findByText('Care checklist');
    expect(screen.queryByText('Kin profile.')).toBeNull();
    expect(screen.queryByText('Basics')).toBeNull();
    expect(screen.queryByText('Species')).toBeNull();
  });

  it('links the pet to its household, the way the mock says "belongs to the Wrens"', async () => {
    getKin.mockResolvedValue(kin());
    render(
      <KinView
        kinId="p1"
        kinName="Willow"
        household={{ id: 'kf-1', name: 'the Wrens' }}
        openedFrom="directory"
        onBack={vi.fn()}
      />,
    );
    const owner = await screen.findByText(/belongs to/);
    expect(within(owner).getByRole('link', { name: 'the Wrens' })).toHaveAttribute('href', '/directory/kf-1');
  });

  it('closes back down to the household when a profile opened it, rather than linking to the page underneath', async () => {
    getKin.mockResolvedValue(kin());
    const onBack = vi.fn();
    render(
      <KinView
        kinId="p1"
        kinName="Willow"
        household={{ id: 'kf-1', name: 'Sandy Demo' }}
        openedFrom="profile"
        onBack={onBack}
      />,
    );
    const owner = await screen.findByText(/belongs to/);
    await userEvent.click(within(owner).getByRole('button', { name: 'Sandy Demo' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('shows pet tags as chips next to the name, not a separate Tags panel', async () => {
    mount({ tags: ['Yellow lab', 'Microchipped'] });
    await waitFor(() => expect(screen.getByText('Yellow lab').closest('.tag-chip')).not.toBeNull());
    expect(screen.getByText('Microchipped').closest('.tag-chip')).not.toBeNull();
    expect(screen.queryByText('Tags')).toBeNull();
    expect(screen.queryByLabelText(/add a kin tag/i)).toBeNull();
  });
  it('#2015: a tag pill under the name carries the tag icon and colour, so an allergy reads as one', async () => {
    getBusinessSettings.mockResolvedValue({
      householdTags: [],
      petTags: [{ name: 'Chicken/Poultry', color: { token: 'coral', css: 'var(--color-coral)' }, icon: 'ALLERGY' }],
    });
    mount({ tags: ['Chicken/Poultry'] });
    const name = await screen.findByText('Chicken/Poultry');
    await waitFor(() => expect(name.closest('.tag-chip')).not.toBeNull());
    const chip = name.closest('.tag-chip')!;
    expect(chip).toHaveAttribute('data-token', 'coral');
    expect(within(chip as HTMLElement).getByText('ALLERGY')).toBeInTheDocument();
  });
  it('#2015: keeps the plain pills when the tag list will not load, never no pills', async () => {
    getBusinessSettings.mockRejectedValue(new Error('offline'));
    mount({ tags: ['Chicken/Poultry'] });
    expect(await screen.findByText('Chicken/Poultry')).toHaveClass('den-statuspill');
  });

  /**
   * #2302: which element draws a heading tag depends on the pet tag list read.
   * Both Cypress kin-view specs matched `.den-heading-badges .den-statuspill`,
   * the class the tag has only before that read answers. These three pin the
   * states the specs met, by the selector they used.
   */
  const OLD_SPEC_SELECTOR = '.den-heading-badges .den-statuspill';
  const pillsNamed = (name: string) =>
    Array.from(document.querySelectorAll(OLD_SPEC_SELECTOR)).filter((el) => el.textContent?.includes(name));
  const chipsNamed = (name: string) =>
    Array.from(document.querySelectorAll('.den-heading-badges .tag-chip__name')).filter((el) => el.textContent === name);

  it('#2302: draws a heading tag as the plain pill only while the tag list is in flight, then as a chip', async () => {
    let answer: (settings: { householdTags: never[]; petTags: never[] }) => void = () => undefined;
    getBusinessSettings.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    mount({ tags: ['Cuddly'] });
    // The Kin read has answered and the tag list has not: the window the PR-time spec had to land in.
    await waitFor(() => expect(pillsNamed('Cuddly')).toHaveLength(1));
    expect(chipsNamed('Cuddly')).toHaveLength(0);

    answer({ householdTags: [], petTags: [] });
    await waitFor(() => expect(chipsNamed('Cuddly')).toHaveLength(1));
    expect(pillsNamed('Cuddly')).toHaveLength(0);
    // Either way the tag is in the badge row by name, which is what the specs read now.
    expect(document.querySelector('.den-heading-badges')).toHaveTextContent('Cuddly');
  });

  it('#2302: a tag added through Edit tags lands in the heading as a chip, never the plain pill', async () => {
    mount({ tags: [] });
    await userEvent.click(await screen.findByRole('button', { name: /edit tags/i }));
    await userEvent.type(await screen.findByLabelText(/add a kin tag/i), 'Cuddly{Enter}');
    await waitFor(() => expect(updateKinTags).toHaveBeenCalledWith('p1', ['Cuddly'], expect.objectContaining({ kinName: 'Willow' })));
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }));
    expect(screen.queryByLabelText(/add a kin tag/i)).toBeNull();

    // The real-services spec's failing line: the tag list loaded before Done, so
    // the saved tag is a chip from the first paint and no plain pill ever carries it.
    await waitFor(() => expect(chipsNamed('Cuddly')).toHaveLength(1));
    expect(pillsNamed('Cuddly')).toHaveLength(0);
    expect(document.querySelector('.den-heading-badges')).toHaveTextContent('Cuddly');
  });

  it('#2302: a removed tag is off the badge row by name, whichever way it was drawn', async () => {
    mount({ tags: ['Cuddly'] });
    await waitFor(() => expect(chipsNamed('Cuddly')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: /edit tags/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Cuddly tag' }));
    await waitFor(() => expect(updateKinTags).toHaveBeenCalledWith('p1', [], expect.objectContaining({ kinName: 'Willow' })));
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.querySelector('.den-heading-badges')).not.toHaveTextContent('Cuddly'));
  });

  it('says nothing about status for an active pet, and pills any other status', async () => {
    const { unmount } = mount();
    await screen.findByText('Care checklist');
    expect(screen.queryByText('active')).toBeNull();
    unmount();

    mount({ status: 'archived' });
    expect(await screen.findByText('archived')).toHaveClass('den-statuspill');
  });

  it('puts the photo, the owner line and the tag row INSIDE the kit hero band (#780)', async () => {
    getKin.mockResolvedValue(kin({ tags: ['Yellow lab'], profilePictureUrl: 'https://x/willow.jpg' }));
    const { container } = render(
      <KinView
        kinId="p1"
        kinName="Willow"
        household={{ id: 'kf-1', name: 'the Wrens' }}
        openedFrom="directory"
        onBack={vi.fn()}
      />,
    );
    await screen.findByText('Yellow lab');
    const band = container.querySelector('header.den-heading') as HTMLElement;
    expect(band).not.toBeNull();
    // The mock's `.hero .photo`, before the text, at the mock's 120px.
    const leading = band.querySelector('.den-heading-leading .avatar') as HTMLElement;
    expect(leading).not.toBeNull();
    expect(leading.style.getPropertyValue('--avatar-size')).toBe('120px');
    // `.owner` under the breed line, `.tags` last, both in the band's own slots.
    expect(band.querySelector('.den-heading-extra')).toHaveTextContent(/belongs to the Wrens/);
    expect(isTagPill(within(band.querySelector('.den-heading-badges') as HTMLElement).getByText('Yellow lab'))).toBe(true);
    expect(within(band).getByRole('button', { name: 'Edit tags' })).toBeInTheDocument();
    // Nothing of the identity is laid out on the page under the band any more.
    expect(container.querySelector('.kview__identity')).toBeNull();
  });

  it('draws the band with the name and the actions alone while the read is in flight', () => {
    getKin.mockReturnValue(new Promise(() => {}));
    const { container } = render(
      <KinView kinId="p1" kinName="Willow" openedFrom="directory" onBack={vi.fn()} />,
    );
    const band = container.querySelector('header.den-heading') as HTMLElement;
    expect(within(band).getByRole('heading', { level: 1 })).toHaveTextContent('Willow');
    expect(within(band).getByRole('button', { name: 'Edit Kin' })).toBeInTheDocument();
    // No empty slot wrapper, so the band draws no gap for a photo it has not got.
    expect(band.querySelector('.den-heading-leading')).toBeNull();
    expect(band.querySelector('.den-heading-badges')).toBeNull();
    expect(band.querySelector('.den-heading-extra')).toBeNull();
  });

  it('marks a reactive pet with a warning pill under the hero band, not in its tag row and not a page banner', async () => {
    const { container } = mount({ reactive: true, routine: 'Slow approach' });
    const marker = await screen.findByText(/handle with care/i);
    expect(marker).toHaveClass('den-statuspill');
    expect(marker).toHaveAttribute('data-tone', 'warning');
    // #690: under the box, not among the tags. The band's tag row must not
    // hold it, whatever the mock's `.tag.alert` draws.
    expect(marker.closest('.den-heading')).toBeNull();
    expect(container.querySelector('.kview__flags')).toContainElement(marker);
    // No page-level banner: a banner carries role="alert" (Banner.tsx), the
    // marker does not. The kit's error hint carries it too, so none may show.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Slow approach')).toBeInTheDocument();
  });

  it('offers no New KinTale action: a KinTale is only ever started from a KinCare (#676)', async () => {
    mount();
    await screen.findByText('Care checklist');
    expect(screen.queryByRole('button', { name: /new kintale/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit Kin' })).toBeInTheDocument();
  });

  it('calls onBack from the Back control', async () => {
    getKin.mockResolvedValue(kin());
    const onBack = vi.fn();
    render(<KinView kinId="p1" kinName="Willow" openedFrom="directory" onBack={onBack} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Back to Directory' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  /**
   * #689, the screen the operator marked. Closing lands on whichever screen
   * opened this one, so from a household profile "Back to Directory" named a
   * screen the click does not reach. The button now names the household.
   */
  it('names the household, not the Directory, when a profile opened it', async () => {
    getKin.mockResolvedValue(kin());
    const onBack = vi.fn();
    render(
      <KinView
        kinId="p1"
        kinName="Willow"
        household={{ id: 'kf-1', name: 'Sandy Demo' }}
        openedFrom="profile"
        onBack={onBack}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Back to Directory' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Back to Sandy Demo' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('says "the household" when the profile that opened it could not be named', async () => {
    getKin.mockResolvedValue(kin());
    render(<KinView kinId="p1" kinName="Willow" openedFrom="profile" onBack={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Back to the household' })).toBeInTheDocument();
  });

  it('opens the tag editor from the Edit tags affordance and saves via updateKinTags', async () => {
    mount({ tags: ['Reactive'] });
    await screen.findByText('Reactive');
    expect(screen.queryByLabelText(/add a kin tag/i)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /edit tags/i }));
    await userEvent.type(await screen.findByLabelText(/add a kin tag/i), 'On meds{Enter}');
    await waitFor(() =>
      expect(updateKinTags).toHaveBeenCalledWith('p1', ['Reactive', 'On meds'], {
        kinName: 'Willow',
        kinfolkId: 'kf-1',
        previous: ['Reactive'],
      }),
    );
  });

  /**
   * #1271: Done closed the panel while the removal was still unacknowledged, so
   * the operator could leave and reload with the write in flight, and the tag
   * came back. Done is held as "Saving…" until the server answers.
   */
  it('holds Done as Saving… while a tag removal is unacknowledged, then repaints the pills from the saved list', async () => {
    let ack: () => void = () => undefined;
    updateKinTags.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          ack = resolve;
        }),
    );
    mount({ tags: ['Reactive', 'On meds'] });
    await screen.findByText('On meds');
    await userEvent.click(screen.getByRole('button', { name: /edit tags/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove On meds tag' }));
    expect(updateKinTags).toHaveBeenCalledWith('p1', ['Reactive'], expect.objectContaining({ kinName: 'Willow' }));

    const held = screen.getByRole('button', { name: 'Saving…' });
    expect(held).toBeDisabled();
    expect(held).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    await userEvent.click(held);
    expect(screen.getByLabelText(/add a kin tag/i)).toBeInTheDocument(); // the panel did not close

    ack();
    const done = await screen.findByRole('button', { name: 'Done' });
    expect(done).toBeEnabled();
    await userEvent.click(done);
    expect(screen.queryByLabelText(/add a kin tag/i)).toBeNull();
    // The band's pills are the saved list, not the one first read.
    const band = document.querySelector('.den-heading-badges') as HTMLElement;
    expect(within(band).queryByText('On meds')).toBeNull();
    expect(isTagPill(within(band).getByText('Reactive'))).toBe(true);
    expect(getKin).toHaveBeenCalledTimes(1); // repainted from the save, not a re-read
  });

  it('releases Done after a refused save, keeps the pills as read, and leaves the error in the open panel', async () => {
    updateKinTags.mockRejectedValue(new Error('permission-denied'));
    mount({ tags: ['Reactive'] });
    await screen.findByText('Reactive');
    await userEvent.click(screen.getByRole('button', { name: /edit tags/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Reactive tag' }));

    expect(await screen.findByText(/Couldn't save tags: permission-denied/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
    const band = document.querySelector('.den-heading-badges') as HTMLElement;
    expect(isTagPill(within(band).getByText('Reactive'))).toBe(true);
  });
});

/**
 * The mock's six panels, in its order: Care checklist, Medical, Auntie's notes
 * down the left, then The 411, the pet's KinTales and Upcoming KinCare down the
 * right. Every one renders whatever is on file, so the page keeps one shape.
 */
describe('KinView: panels', () => {
  it('renders the six panels in the mock order, each with its mock note', async () => {
    mount();
    await screen.findByText('Care checklist');
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual([
      'Care checklist',
      'Medical',
      "Auntie's notes",
      'The 411',
      "Willow's KinTales",
      'Upcoming KinCare',
    ]);
    expect(screen.getByText('per visit')).toBeInTheDocument();
    expect(screen.getByText('Willow only')).toBeInTheDocument();
    // #1598 (operator ruling, 2026-11-05 docket): every staff role reads the
    // pet's notes, so the false "admin only" badge is gone.
    expect(screen.queryByText('admin only')).toBeNull();
    expect(screen.getByText('auto-generated')).toBeInTheDocument();
    expect(screen.getByText('next 7 days')).toBeInTheDocument();
  });

  it('says what is missing rather than dropping a blank panel', async () => {
    mount();
    expect(await screen.findByText('No care notes for Willow yet.')).toBeInTheDocument();
    // The Medical panel reads the household's vet first (#1908), so its empty
    // line lands a tick after the Kin does.
    expect(await screen.findByText('No medical notes for Willow yet.')).toBeInTheDocument();
    expect(screen.queryByText('Loading the vet…')).toBeNull();
    expect(screen.getByText('No notes yet.')).toBeInTheDocument();
    expect(screen.getByText('No 411 for Willow yet.')).toBeInTheDocument();
    expect(screen.getByText('No KinTales about Willow yet.')).toBeInTheDocument();
    expect(screen.getByText('No visits booked for Willow in the next 7 days.')).toBeInTheDocument();
  });

  it('puts the care instructions and the legacy checklist lines in Care checklist', async () => {
    mount({ staysAs: 'Indoor', routine: 'Walk at 7', feedingBrand: 'Orijen', checklist: 'Fresh water\n\nLock the side gate' });
    expect(await screen.findByText('Indoor')).toBeInTheDocument();
    expect(screen.getByText('Stays as')).toBeInTheDocument();
    expect(screen.getByText('Food / brand')).toBeInTheDocument();
    const rows = screen.getAllByRole('listitem').filter((li) => li.classList.contains('kview__ck'));
    expect(rows.map((r) => r.textContent)).toEqual(['Fresh water', 'Lock the side gate']);
    expect(screen.queryByText('Behavior & care')).toBeNull();
    expect(screen.queryByText('Feeding')).toBeNull();
  });

  it('puts vaccinations, medications, allergies and emergency notes in Medical (#1908)', async () => {
    mount({ vaccinations: 'Rabies 2027', medicationHealthNotes: 'Thyroid tablet', allergies: 'Chicken', emergencyNotes: 'Call the vet first' });
    expect(await screen.findByText('Rabies 2027')).toBeInTheDocument();
    expect(screen.getByText('Medications / health notes')).toBeInTheDocument();
    expect(screen.getByText('Chicken')).toBeInTheDocument();
    expect(screen.getByText('Call the vet first')).toBeInTheDocument();
    expect(screen.queryByText('Health')).toBeNull();
  });
  it('#1908: shows the household care block in Care checklist', async () => {
    mount({ feedingInstructions: '1 cup AM', walkingInstructions: 'Short loop', sitterNotes: 'Leash by the door' });
    expect(await screen.findByText('1 cup AM')).toBeInTheDocument();
    expect(screen.getByText('Walking instructions')).toBeInTheDocument();
    expect(screen.getByText('Notes for the Auntie')).toBeInTheDocument();
    expect(screen.getByText('Leash by the door')).toBeInTheDocument();
  });
  describe('#1908 kin-vet: the vet the Kin goes to', () => {
    const CLINICS = [
      { _id: 'home', name: 'Cedar Animal Care', phone: '555 0142' },
      { _id: 'own', name: 'Riverside Vets', phone: '555 0199' },
    ];
    it("no vet of its own: the household's vet, marked as the household's", async () => {
      withClinics(CLINICS);
      getHouseholdData.mockResolvedValue({ _id: 'hd', kinfolkId: 'kf-1', primaryVetClinicId: 'home' });
      mount();
      expect(await screen.findByText("Cedar Animal Care · 555 0142 (the household's vet)")).toBeInTheDocument();
    });
    it('a vet of its own: that one, not the household one', async () => {
      withClinics(CLINICS);
      getHouseholdData.mockResolvedValue({ _id: 'hd', kinfolkId: 'kf-1', primaryVetClinicId: 'home' });
      mount({ ownVetClinicId: 'own' });
      expect(await screen.findByText('Riverside Vets · 555 0199')).toBeInTheDocument();
      expect(screen.queryByText(/Cedar Animal Care/)).toBeNull();
    });
    it('the old free-text vet note shows, labelled, only when no clinic resolves', async () => {
      withClinics(CLINICS);
      mount({ vetInfo: 'Riverside Animal Hospital' });
      expect(await screen.findByText('Riverside Animal Hospital')).toBeInTheDocument();
      expect(screen.getByText('Vet notes on file')).toBeInTheDocument();
    });
    it('a household vet that will not load says so', async () => {
      withClinics(CLINICS);
      getHouseholdData.mockRejectedValue(new Error('denied'));
      mount();
      expect(await screen.findByText('Could not load the vet. Reload to try again.')).toBeInTheDocument();
    });
  });
  it("renders office notes as Auntie's notes, with the staff-only note as the meta and not a subtitle", async () => {
    mount({ officeNotes: 'Treats in the blue tin.' });
    expect(await screen.findByText('Treats in the blue tin.')).toHaveClass('kview__notebox');
    expect(screen.queryByText('Office notes')).toBeNull();
    expect(screen.queryByText('Staff-only.')).toBeNull();
  });

  it('renders the 411 as question and answer rows', async () => {
    getKin411.mockResolvedValue({
      tldr: 'Easygoing and eager.',
      rawSummary: '',
      breed: '',
      personality: 'Lights up for walks.',
      quirksAndPreferences: 'Sticks, the creek loop.',
      medicalNotes: '',
      dietaryDetails: '',
    });
    mount();
    expect(await screen.findByText('Easygoing and eager.')).toBeInTheDocument();
    expect(screen.getByText('Personality')).toBeInTheDocument();
    expect(screen.getByText('Lights up for walks.')).toBeInTheDocument();
    expect(screen.getByText('Quirks and preferences')).toBeInTheDocument();
    expect(screen.queryByText('Medical notes')).toBeNull();
    expect(getKin411).toHaveBeenCalledWith('p1');
  });

  it('says a failed 411 read failed, on its own panel, while the rest of the page stands', async () => {
    getKin411.mockRejectedValue(new Error('permission-denied'));
    mount({ routine: 'Walk at 7' });
    expect(await screen.findByRole('alert')).toHaveTextContent('permission-denied');
    expect(screen.getByText('Walk at 7')).toBeInTheDocument();
    expect(screen.queryByText('No 411 for Willow yet.')).toBeNull();
  });

  it('narrows the household feeds to this pet', async () => {
    useCollection.mockImplementation((spec: { path: string }) =>
      spec.path === 'kin_care_reports'
        ? ready([
            { _id: 'r1', kinfolkId: 'kf-1', status: 'SENT', title: 'Hit the trail', kinIds: ['p1'], sentAt: '2026-08-10T09:42:00Z' },
            { _id: 'r2', kinfolkId: 'kf-1', status: 'SENT', title: 'Only Gravy', kinIds: ['p2'], sentAt: '2026-08-09T09:00:00Z' },
          ])
        : ready([]),
    );
    mount();
    expect(await screen.findByText('Hit the trail')).toBeInTheDocument();
    expect(screen.queryByText('Only Gravy')).toBeNull();
    expect(useCollection).toHaveBeenCalledWith(expect.objectContaining({ filters: [['kinfolkId', '==', 'kf-1']] }));
  });

  it('says so when the pet has no household to match feeds against', async () => {
    mount({ kinfolkId: '' });
    expect(await screen.findByText(/No household on file for Willow/)).toBeInTheDocument();
    // No feed is streamed. The vet clinic list is the one read still made: it
    // resolves a vet picked for this Kin alone (#1908 kin-vet).
    expect(useCollection.mock.calls.filter(([spec]) => (spec as { path?: string })?.path !== 'vet_clinics')).toEqual([]);
    expect(screen.queryByText(/belongs to/)).toBeNull();
  });

  it('renders no Owner contact panel, even when the stored doc still carries the fields', async () => {
    // mergeKinDetail no longer reads ownerEmail/ownerPhone at all; a raw doc
    // that still has them (an untouched legacy value) must not surface either.
    getKin.mockResolvedValue(
      mergeKinDetail('p1', { name: 'Willow', ownerEmail: 'a@b.com', ownerPhone: '5551234567' }),
    );
    render(<KinView kinId="p1" kinName="Willow" openedFrom="directory" onBack={vi.fn()} />);
    await screen.findByText('Care checklist');
    expect(screen.queryByText('Owner contact')).toBeNull();
    expect(screen.queryByText('a@b.com')).toBeNull();
    expect(screen.queryByText('5551234567')).toBeNull();
  });
});

/**
 * Item 7b, against `auntieos-kin-detail-2026-05-27.html`, whose trail reads
 * `Directory / Lorna Wren / Biscuit`.
 */
describe('KinView: breadcrumbs', () => {
  it('puts the household between the Directory and the pet', async () => {
    getKin.mockResolvedValue(kin());
    render(
      <KinView
        kinId="p1"
        kinName="Willow"
        household={{ id: 'kf-1', name: 'the Wrens' }}
        openedFrom="directory"
        onBack={vi.fn()}
      />,
    );
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    // A real route link, because this view sits on /directory and the household
    // profile is somewhere else.
    expect(within(nav).getByRole('link', { name: 'the Wrens' })).toHaveAttribute(
      'href',
      '/directory/kf-1',
    );
    expect(within(nav).getByText('Willow')).toHaveAttribute('aria-current', 'page');
  });

  /**
   * The household step is DROPPED, not filled in, when the Directory could not
   * resolve which home the pet lives in. A trail step is a claim about where
   * you are, and a guessed one points at a household the pet does not live in,
   * which is worse than a shorter trail.
   */
  it('omits the household step rather than guessing at one', async () => {
    getKin.mockResolvedValue(kin());
    render(<KinView kinId="p1" kinName="Willow" openedFrom="directory" onBack={vi.fn()} />);
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).queryAllByRole('link')).toHaveLength(0);
    expect(within(nav).getAllByRole('listitem')).toHaveLength(2);
  });

  it('walks back to the list from the trail', async () => {
    getKin.mockResolvedValue(kin());
    const onBack = vi.fn();
    render(<KinView kinId="p1" kinName="Willow" openedFrom="directory" onBack={onBack} />);
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    await userEvent.click(within(nav).getByRole('button', { name: 'Directory' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  /**
   * #689. Which step is an anchor follows the address this view opened on: a
   * `<Link>` to the page you are already standing on is a step that does
   * nothing when clicked. Opened from a household profile the URL is already
   * `/directory/{id}`, so the roles swap over.
   */
  it('anchors the Directory and closes down to the household, when a profile opened it', async () => {
    getKin.mockResolvedValue(kin());
    const onBack = vi.fn();
    render(
      <KinView
        kinId="p1"
        kinName="Willow"
        household={{ id: 'kf-1', name: 'Sandy Demo' }}
        openedFrom="profile"
        onBack={onBack}
      />,
    );
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getByRole('link', { name: 'Directory' })).toHaveAttribute(
      'href',
      '/directory',
    );
    // Not an anchor: the profile is the page underneath this view, and its URL
    // is the one already in the address bar.
    await userEvent.click(within(nav).getByRole('button', { name: 'Sandy Demo' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

/**
 * #1914 (walk 2026-11-10, test household T1): Kin 2's page said "No visits
 * booked" and "0 total" KinTales while the household profile listed Kin 2 on
 * two visits. Kin 2 was added by the household, so those visits store its card
 * id (#2350). Since #2839 the page also lists rows stored under the card the
 * household's cards confirm as this Kin's (the real check over T1's cards).
 */
describe("#1914 · a household-added Kin's page lists visits stored under its card id", () => {
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const visits = () => [
    { _id: 's13', kinfolkId: T1, status: 'scheduled', serviceType: 'Dog Walk', startTime: inDays(1), kinIds: T1_VISIT_KIN_IDS },
    { _id: 's14', kinfolkId: T1, status: 'scheduled', serviceType: 'Dog Walk', startTime: inDays(2), kinIds: T1_VISIT_KIN_IDS },
  ];
  const tales = () => [
    { _id: 't1', kinfolkId: T1, status: 'SENT', title: 'Four on the porch', kinIds: T1_VISIT_KIN_IDS, sentAt: inDays(-1) },
  ];
  function mountKin2() {
    useCollection.mockImplementation((spec: { path?: string }) =>
      spec?.path === 'kin_care_sessions' ? ready(visits()) : spec?.path === 'kin_care_reports' ? ready(tales()) : ready([]),
    );
    getKin.mockResolvedValue(mergeKinDetail('rec-k2', { name: 'Biscuit', species: 'Cat', kinfolkId: T1 }));
    return render(<KinView kinId="rec-k2" kinName="Biscuit" openedFrom="directory" onBack={vi.fn()} />);
  }
  it('lists both upcoming visits and the KinTale', async () => {
    const links = t1CardLinks();
    getKinCardId.mockImplementation((id: string) =>
      Promise.resolve([...links.entries()].find(([, rec]) => rec === id)?.[0] ?? ''),
    );
    const { container } = mountKin2();
    expect(await screen.findByText('Four on the porch')).toBeInTheDocument();
    await waitFor(() => expect(container.querySelectorAll('.kfeed__row--visit')).toHaveLength(2));
    expect(screen.queryByText('No visits booked for Biscuit in the next 7 days.')).toBeNull();
    expect(getKinCardId).toHaveBeenCalledWith('rec-k2');
  });
  it("without a confirmed card link, shows the walk's symptom: no visits, no KinTales", async () => {
    mountKin2();
    expect(await screen.findByText('No visits booked for Biscuit in the next 7 days.')).toBeInTheDocument();
    expect(screen.getByText('No KinTales about Biscuit yet.')).toBeInTheDocument();
  });
});
