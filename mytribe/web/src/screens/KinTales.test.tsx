// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { KinTales } from './KinTales';
import type { GetMyKinTalesResult, KinTaleDto, TaleThumbDto } from '../api/types';
import type { GetKinTaleCommentsResult, KinTaleReactionResult } from '../api/kinTalesApi';
import { isoTime } from '../lib/portalFormat';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mocks = vi.hoisted(() => ({
  getMyKinTales: vi.fn<() => Promise<GetMyKinTalesResult>>(),
  getKinTaleReaction: vi.fn<() => Promise<KinTaleReactionResult>>(),
  toggleKinTaleLove: vi.fn<() => Promise<KinTaleReactionResult>>(),
  getMyKinTaleComments: vi.fn<() => Promise<GetKinTaleCommentsResult>>(),
  createShareLink: vi.fn<(taleId: string, familyId: string, options?: unknown) => Promise<{ shareId: string; shareUrl: string }>>(),
  revokeShareLink: vi.fn<(shareId: string) => Promise<{ ok: true }>>(),
  getActiveKinfolkId: vi.fn<() => string | undefined>(),
}));

vi.mock('../api/portal', () => ({
  getMyKinTales: () => mocks.getMyKinTales(),
}));

vi.mock('../api/kinTalesApi', async () => {
  const actual = await vi.importActual<typeof import('../api/kinTalesApi')>('../api/kinTalesApi');
  return {
    ...actual,
    // Only the network-touching wrappers are replaced; every pure helper
    // (filterTales, threadComments, loveLine, …) stays real, same
    // convention as Messages.test.tsx's messagesApi mock.
    getKinTaleReaction: () => mocks.getKinTaleReaction(),
    toggleKinTaleLove: () => mocks.toggleKinTaleLove(),
    getMyKinTaleComments: () => mocks.getMyKinTaleComments(),
    createShareLink: (taleId: string, familyId: string, options?: unknown) => mocks.createShareLink(taleId, familyId, options),
    revokeShareLink: (shareId: string) => mocks.revokeShareLink(shareId),
  };
});

vi.mock('../lib/activeTribe', () => ({ getActiveKinfolkId: () => mocks.getActiveKinfolkId() }));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ status: 'signedIn', user: { uid: 'u1', email: 'k@example.com' } }),
  useSignOut: () => ({ signOut: vi.fn(), signingOut: false }),
}));
vi.mock('../components/PortalNav', () => ({ PortalNav: () => null }));
// The header's identity (the top-bar avatar letter), which the composer matches.
vi.mock('../lib/identity', () => ({ usePortalIdentity: () => ({ name: 'Kim', firstName: 'Kim', initial: 'K', settled: true }) }));

const SHARE_BUTTON = /Share/;

function tale(overrides: Partial<KinTaleDto> = {}): KinTaleDto {
  return {
    id: 't1',
    title: '',
    body: 'A fine walk in the park.',
    authorDisplayName: 'Maya',
    mediaIds: [],
    sentAtMs: 1_700_000_000_000,
    shared: false,
    arrivedAtIso: null,
    departedAtIso: null,
    ...overrides,
  };
}

function renderScreen(props: { focusTaleId?: string } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <KinTales {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.getMyKinTales.mockReset();
  mocks.getKinTaleReaction.mockReset();
  mocks.toggleKinTaleLove.mockReset();
  mocks.getMyKinTaleComments.mockReset();
  mocks.createShareLink.mockReset();
  mocks.revokeShareLink.mockReset();
  mocks.getActiveKinfolkId.mockReset();

  mocks.getMyKinTales.mockResolvedValue({ tales: [tale()], hasMore: false });
  mocks.getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 0 });
  mocks.getMyKinTaleComments.mockResolvedValue({ comments: [] });
  mocks.createShareLink.mockResolvedValue({ shareId: 'share-1', shareUrl: 'https://kinfolk.tribetails.com/share/share-1' });
  mocks.revokeShareLink.mockResolvedValue({ ok: true });
  mocks.getActiveKinfolkId.mockReturnValue('fam1');
});

// Full create/passcode/expiry/revoke behavior is covered by
// ShareKinTaleDialog.test.tsx against the dialog directly (its own mocked
// api/kinTalesApi module). These tests only cover the integration seam:
// TaleShare opens ShareKinTaleDialog wired to the right tale + tribe, and
// the fail-loud path when kinfolkId can't be resolved at all — the one
// error case the dialog itself can never reach, since it requires a
// non-null familyId prop.
describe('KinTales: Share', () => {
  it('opens the share dialog wired to the right tale + tribe, and a successful create shows the URL', async () => {
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: SHARE_BUTTON }));

    expect(await screen.findByRole('dialog', { name: /Share this KinTale/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Generate Link/i }));

    await waitFor(() =>
      expect(mocks.createShareLink).toHaveBeenCalledWith(
        't1',
        'fam1',
        expect.objectContaining({ includePhotos: true, expiresInDays: 7 }),
      ),
    );
    expect(await screen.findByDisplayValue('https://kinfolk.tribetails.com/share/share-1')).toBeInTheDocument();
  });

  it('error path: surfaces a rejection instead of swallowing it (fail loud), and does not reveal a link', async () => {
    mocks.createShareLink.mockRejectedValue(new Error('kinTale not found'));
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: SHARE_BUTTON }));
    await user.click(screen.getByRole('button', { name: /Generate Link/i }));

    expect(await screen.findByText('kinTale not found')).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/https:\/\//)).not.toBeInTheDocument();
  });

  it('unauthorized path: surfaces the requirePrimary denial verbatim (a SECONDARY member is denied server-side)', async () => {
    mocks.createShareLink.mockRejectedValue(new Error('permission-denied'));
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: SHARE_BUTTON }));
    await user.click(screen.getByRole('button', { name: /Generate Link/i }));

    expect(await screen.findByText('permission-denied')).toBeInTheDocument();
  });

  it('fails loud instead of opening the dialog when the tribe id cannot be resolved yet', async () => {
    mocks.getActiveKinfolkId.mockReturnValue(undefined);
    const user = userEvent.setup();
    renderScreen();

    await user.click(await screen.findByRole('button', { name: SHARE_BUTTON }));

    expect(await screen.findByText('Could not tell which tribe this is. Reload the page and try again.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.createShareLink).not.toHaveBeenCalled();
  });
});

// task-24 (P3): the feed card shows its media up front instead of hiding it
// one click deep. The first tale in a list always renders as the `.feature`
// banner card; a second tale renders as a non-featured `.talecard` — tests
// that need `.tcstrip` (non-featured only, per scope) put their fixture
// second and give the featured slot a plain, medialess tale.
function thumb(overrides: Partial<TaleThumbDto> = {}): TaleThumbDto {
  return { id: 'm1', url: 'https://cdn.example/m1.jpg', contentType: 'image/jpeg', ...overrides };
}

describe('KinTales: photo-first cards', () => {
  it('a non-featured tale with 12 media renders 8 tiles in .tcstrip, each an img with the returned URL', async () => {
    const thumbs = Array.from({ length: 12 }, (_, i) => thumb({ id: `m${i + 1}`, url: `https://cdn.example/m${i + 1}.jpg` }));
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured Card', body: 'Featured, no photos.' }),
        tale({ id: 't2', title: 'Twelve Card', body: 'Twelve photos today.', mediaIds: thumbs.map((t) => t.id), thumbs }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('Twelve photos today.');
    const strips = container.querySelectorAll('.tcstrip');
    expect(strips).toHaveLength(1);
    const imgs = strips[0]!.querySelectorAll('img');
    expect(imgs).toHaveLength(8);
    expect(Array.from(imgs).map((img) => img.getAttribute('src'))).toEqual(
      thumbs.slice(0, 8).map((t) => t.url),
    );
  });

  it('a tale with one photo renders one tile, not eight', async () => {
    const thumbs = [thumb({ id: 'only', url: 'https://cdn.example/only.jpg' })];
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured Card', body: 'Featured, no photos.' }),
        tale({ id: 't2', title: 'One Card', body: 'One photo today.', mediaIds: ['only'], thumbs }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('One photo today.');
    const strip = container.querySelector('.tcstrip');
    expect(strip).not.toBeNull();
    expect(strip!.querySelectorAll('.sm')).toHaveLength(1);
    expect(strip!.querySelectorAll('img')).toHaveLength(1);
  });

  it('a video thumb renders with the play affordance and NOT as an img pointing at a video file', async () => {
    const thumbs = [thumb({ id: 'clip', url: 'https://cdn.example/clip.mp4', contentType: 'video/mp4' })];
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured Card', body: 'Featured, no photos.' }),
        tale({ id: 't2', title: 'Video Card', body: 'A video today.', mediaIds: ['clip'], thumbs }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A video today.');
    const strip = container.querySelector('.tcstrip')!;
    expect(strip.querySelectorAll('img')).toHaveLength(0);
    expect(within(strip as HTMLElement).getByText('\u{25B6}\u{FE0F}')).toBeInTheDocument();
  });

  it('replaces a strip thumb with the photo-unavailable glyph when it fails to load (S9), distinct from the video glyph', async () => {
    const thumbs = [thumb({ id: 'broken', url: 'https://cdn.example/broken.jpg' })];
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured Card', body: 'Featured, no photos.' }),
        tale({ id: 't2', title: 'Broken Card', body: 'A photo that fails to load.', mediaIds: ['broken'], thumbs }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A photo that fails to load.');
    const strip = container.querySelector('.tcstrip')!;
    const img = strip.querySelector('img');
    expect(img).not.toBeNull();

    // See FallbackImage.test.tsx for why fireEvent.error genuinely exercises
    // the onError handler rather than passing vacuously in jsdom.
    fireEvent.error(img!);

    expect(strip.querySelectorAll('img')).toHaveLength(0);
    // Never the play glyph: a load failure is not a video, and the comment on
    // PLAY_GLYPH above is explicit that the two must not be conflated.
    expect(within(strip as HTMLElement).queryByText('\u{25B6}\u{FE0F}')).toBeNull();
    expect(within(strip as HTMLElement).getByText('\u{1F5BC}\u{FE0F}')).toBeInTheDocument();
  });

  it('a tale with no media renders no .tcstrip element at all, and still renders its title, body and footer', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured Card', body: 'Featured, no photos.' }),
        tale({ id: 't2', title: 'Lore Only', body: 'Just a story, no photos.', mediaIds: [] }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('Just a story, no photos.');
    expect(container.querySelectorAll('.tcstrip')).toHaveLength(0);
    expect(screen.getByText('Lore Only')).toBeInTheDocument();
    expect(screen.getByText('No photos this KinCare session')).toBeInTheDocument();
  });

  it('the full-gallery button is present on a tale whose media all fit in the strip, and absent on a tale with none', async () => {
    const thumbs = [thumb({ id: 'a' }), thumb({ id: 'b', url: 'https://cdn.example/b.jpg' })];
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured Card', body: 'Featured, no photos.' }),
        tale({ id: 't2', title: 'Both Fit Card', body: 'Two photos, both fit.', mediaIds: ['a', 'b'], thumbs }),
        tale({ id: 't3', title: 'No Media Card', body: 'No photos at all.', mediaIds: [] }),
      ],
      hasMore: false,
    });
    renderScreen();

    await screen.findByText('Two photos, both fit.');
    const withMedia = screen.getByText('Two photos, both fit.').closest('section')!;
    expect(within(withMedia as HTMLElement).getByRole('button', { name: 'View Gallery' })).toBeInTheDocument();

    const withoutMedia = screen.getByText('No photos at all.').closest('section')!;
    expect(within(withoutMedia as HTMLElement).queryByRole('button', { name: 'View Gallery' })).not.toBeInTheDocument();
  });

  it('the featured tale with a photo shows it in the banner', async () => {
    const thumbs = [thumb({ id: 'hero', url: 'https://cdn.example/hero.jpg' })];
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ id: 'featured', title: 'Hero Card', body: 'Featured with a photo.', mediaIds: ['hero'], thumbs })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('Featured with a photo.');
    const bav = container.querySelector('.bav')!;
    // alt="" (decorative, per scope) makes this a presentation-role image,
    // not an accessible "img" — queried directly rather than via getByRole.
    const img = bav.querySelector('img');
    expect(img).toHaveAttribute('src', 'https://cdn.example/hero.jpg');
  });

  it('the featured tale without a photo is unchanged', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ id: 'featured', title: 'No Hero Card', body: 'Featured, no photos.', mediaIds: [] })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('Featured, no photos.');
    const bav = container.querySelector('.bav')!;
    expect(within(bav as HTMLElement).queryByRole('img')).not.toBeInTheDocument();
    expect(bav.textContent).toBe('\u{1F43E}');
  });

  it('a response with thumbs absent entirely (old deployed function) renders as no thumbnails and does not throw', async () => {
    const { thumbs: _drop, ...taleWithoutThumbsField } = tale({
      id: 't2',
      title: 'Legacy Card',
      body: 'Old function, no thumbs field.',
      mediaIds: ['legacy-1'],
    }) as KinTaleDto & { thumbs?: TaleThumbDto[] };
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured Card', body: 'Featured, no photos.' }),
        taleWithoutThumbsField as KinTaleDto,
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('Old function, no thumbs field.');
    expect(container.querySelectorAll('.tcstrip')).toHaveLength(0);
  });
});

/**
 * task-25 (P4): visit facts — arrival/departure times and the task checklist.
 * Times are formatted with `isoTime`, the same helper Schedule.tsx already
 * uses for a visit's arrival time, not a second one. A missing time renders
 * nothing for that half (fail-loud rule: never a fabricated "12:00 AM" or the
 * current clock). The checklist renders checked items only; the component
 * does not decide what "not done" means, since the DTO never says.
 */
describe('KinTales: visit facts', () => {
  const ARRIVED_ISO = new Date(2026, 7, 6, 14, 2).toISOString();
  const DEPARTED_ISO = new Date(2026, 7, 6, 14, 41).toISOString();

  it('shows both arrival and departure, formatted with the existing isoTime helper', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'Both times', arrivedAtIso: ARRIVED_ISO, departedAtIso: DEPARTED_ISO })],
      hasMore: false,
    });
    renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(screen.getByText(new RegExp(`Arrived ${isoTime(ARRIVED_ISO)}`))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Departed ${isoTime(DEPARTED_ISO)}`))).toBeInTheDocument();
  });

  it('a KinCare session with an arrival but no recorded departure shows only the arrival, not a fabricated departure', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'Arrival only', arrivedAtIso: ARRIVED_ISO, departedAtIso: null })],
      hasMore: false,
    });
    renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(screen.getByText(new RegExp(`Arrived ${isoTime(ARRIVED_ISO)}`))).toBeInTheDocument();
    expect(screen.queryByText(/Departed/)).not.toBeInTheDocument();
  });

  it('a KinCare session with neither time recorded renders no visit-facts line at all', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'No times', arrivedAtIso: null, departedAtIso: null })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(container.querySelectorAll('.visitfacts')).toHaveLength(0);
    expect(screen.queryByText(/Arrived/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Departed/)).not.toBeInTheDocument();
  });

  it('shows the checklist as done tasks, in the order the server returned', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({
          title: 'Checklist shown',
          checklist: [
            { key: 'peed', text: 'Peed' },
            { key: 'fed', text: 'Fed' },
          ],
        }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A fine walk in the park.');
    const chips = container.querySelectorAll('.taskschips .badge');
    expect(Array.from(chips).map((c) => c.textContent)).toEqual(['Peed', 'Fed']);
  });

  // #2051 ruling 2026-12-01: a mood chip per Kin under the sent tale.
  it('shows a mood chip per Kin, the Kin by name and the mood in the words the server sent', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({
          title: 'Moods shown',
          kinMoods: [
            { kinName: 'Biscuit', mood: '😊 Happy' },
            { kinName: 'Mochi', mood: 'Very happy' },
          ],
        }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();
    await screen.findByText('A fine walk in the park.');
    expect(screen.getByText('Kin mood')).toBeInTheDocument();
    const chips = container.querySelectorAll('.moodchips .badge');
    expect(Array.from(chips).map((c) => c.textContent)).toEqual(['Biscuit: 😊 Happy', 'Mochi: Very happy']);
  });

  it('shows no mood section for a tale with none, or with only blank entries', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'No mood' }), tale({ id: 't2', title: 'Blank mood', kinMoods: [{ kinName: ' ', mood: '😊 Happy' }] })],
      hasMore: false,
    });
    const { container } = renderScreen();
    await screen.findAllByText('A fine walk in the park.');
    expect(container.querySelectorAll('.moodchips')).toHaveLength(0);
    expect(screen.queryByText('Kin mood')).not.toBeInTheDocument();
  });

  it('renders no checklist section when the tale carries none', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'No checklist' })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(container.querySelectorAll('.taskschips')).toHaveLength(0);
  });

  // The tests above all exercise a single tale, which always renders as the
  // `.feature` banner card. A real feed is mostly non-featured `.talecard`s
  // (see the "photo-first cards" describe block above for that same
  // two-tale convention) — these confirm the same blocks render there too.
  it('on a non-featured talecard, both blocks render inside .talecard, inset with the card padding', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured, no facts' }),
        tale({
          id: 't2',
          title: 'Second card with facts',
          arrivedAtIso: ARRIVED_ISO,
          departedAtIso: DEPARTED_ISO,
          checklist: [{ key: 'fed', text: 'Fed' }],
        }),
      ],
      hasMore: false,
    });
    renderScreen();

    await screen.findByText('Second card with facts');
    const talecard = screen.getByText('Second card with facts').closest('.talecard')!;
    expect(within(talecard as HTMLElement).getByText(new RegExp(`Arrived ${isoTime(ARRIVED_ISO)}`))).toBeInTheDocument();
    expect(within(talecard as HTMLElement).getByText('Fed')).toBeInTheDocument();
    // Featured card must stay unaffected (no facts were given to it).
    const featured = screen.getByText('Featured, no facts').closest('.feature')!;
    expect(within(featured as HTMLElement).queryByText(/Arrived/)).not.toBeInTheDocument();
  });
});
/**
 * #2056: the tale says which KinCare, which day and which Kin it is about, and
 * a care task ticked for one Kin names that Kin. #2050: the template's default
 * message arrives as the tale body and is printed as text.
 */
describe('what a tale is about', () => {
  const FOUR_KIN = ['Biscuit', 'Mochi', 'Pip', 'Tux'];
  const ARRIVED_ISO = new Date(2026, 10, 10, 9, 2).toISOString();
  const DEPARTED_ISO = new Date(2026, 10, 10, 9, 35).toISOString();

  it('the featured tale names its KinCare, its Kin and its visit day, and "Fed" names its one Kin', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({
          title: 'Four at the door',
          serviceLabel: '30 Minute Quick Check',
          visitDate: '2026-11-10',
          kinNames: FOUR_KIN,
          arrivedAtIso: ARRIVED_ISO,
          departedAtIso: DEPARTED_ISO,
          checklist: [
            { key: 'fed', text: 'Fed', kinNames: ['Biscuit'] },
            { key: 'lights_off', text: 'Lights turned off' },
          ],
        }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(container.querySelector('.feature .visitabout')?.textContent).toBe(
      '30 Minute Quick Check · Biscuit, Mochi, Pip and Tux',
    );
    const facts = container.querySelector('.feature .visitfacts')?.textContent ?? '';
    expect(facts).toMatch(/^Tue, Nov 10(, 2026)? · Arrived /);
    expect(facts).toContain(`Departed ${isoTime(DEPARTED_ISO)}`);
    const chips = container.querySelectorAll('.taskschips .badge');
    expect(Array.from(chips).map((c) => c.textContent)).toEqual(['Fed for Biscuit', 'Lights turned off']);
  });

  it('a card under the featured one says the same', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'featured', title: 'Featured' }),
        tale({
          id: 't2',
          title: 'Second card',
          serviceLabel: 'Dog Walk',
          visitDate: '2026-11-09',
          kinNames: ['Biscuit', 'Mochi'],
          checklist: [{ key: 'fed', text: 'Fed', kinNames: ['Mochi'] }],
        }),
      ],
      hasMore: false,
    });
    renderScreen();

    await screen.findByText('Second card');
    const card = screen.getByText('Second card').closest('.talecard') as HTMLElement;
    expect(card.querySelector('.visitabout')?.textContent).toBe('Dog Walk · Biscuit and Mochi');
    expect(card.querySelector('.visitfacts')?.textContent).toMatch(/^Mon, Nov 9(, 2026)?$/);
    expect(within(card).getByText('Fed for Mochi')).toBeInTheDocument();
  });

  it('an older tale with none of it draws as before: no lines, and no "undefined" anywhere', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'Older tale', checklist: [{ key: 'fed', text: 'Fed' }] })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(container.querySelector('.visitabout')).toBeNull();
    expect(container.querySelector('.visitfacts')).toBeNull();
    expect(Array.from(container.querySelectorAll('.taskschips .badge')).map((c) => c.textContent)).toEqual(['Fed']);
    expect(container.textContent).not.toMatch(/undefined|null|NaN/);
  });

  it('a tale with only a KinCare session day shows the day and no empty first line', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'Day only', visitDate: '2026-11-10' })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(container.querySelector('.visitabout')).toBeNull();
    expect(container.querySelector('.visitfacts')?.textContent).toMatch(/^Tue, Nov 10(, 2026)?$/);
  });

  it('an unreadable day and blank names are left out, not printed', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ title: 'Odd fields', visitDate: 'March 3', kinNames: ['', ' '], serviceLabel: ' ' })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('A fine walk in the park.');
    expect(container.querySelector('.visitabout')).toBeNull();
    expect(container.querySelector('.visitfacts')).toBeNull();
  });

  it('a default message with markup in it is printed as text, on the featured tale and on a card', async () => {
    const body = 'Thanks for having us! <img src=x onerror="window.__pwned = true"> <b>bold</b>';
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ id: 'a', title: 'First', body }), tale({ id: 'b', title: 'Second', body })],
      hasMore: false,
    });
    const { container } = renderScreen();

    await screen.findByText('Second');
    expect(container.querySelector('.narrative')?.textContent).toBe(body);
    expect(container.querySelector('.tcbody')?.textContent).toBe(body);
    expect(container.querySelector('.narrative img, .tcbody img, .narrative b, .tcbody b')).toBeNull();
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });
});
// #1322: an Auntie whose display name already carries the role word used to
// read "From Auntie TEST SANDBOX Auntie" on every byline.
describe('KinTales: Auntie bylines say the role word once', () => {
  it('leaves a name that already says Auntie alone, and prefixes a plain one', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 't1', authorDisplayName: 'TEST SANDBOX Auntie' }),
        tale({ id: 't2', authorDisplayName: 'TEST SANDBOX Auntie', title: 'Park day' }),
        tale({ id: 't3', authorDisplayName: 'Maya', title: 'Beach day' }),
      ],
      hasMore: false,
    });
    renderScreen();
    expect(await screen.findByText('From TEST SANDBOX Auntie')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reply to TEST SANDBOX Auntie/ })).toBeInTheDocument();
    expect(screen.getByText(/^FROM TEST SANDBOX AUNTIE/)).toBeInTheDocument();
    expect(screen.getByText(/^FROM AUNTIE MAYA/)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/auntie test sandbox auntie/i);
  });
});

describe('KinTales: the love control is a real toggle (#1328)', () => {
  it('is a button with a pressed state and a count, not grey text', async () => {
    mocks.getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 3 });
    renderScreen();
    const btn = await screen.findByRole('button', { name: /3 people loved this/i });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(btn).not.toHaveClass('is-on');
    expect(within(btn).getByText('3')).toBeInTheDocument();
  });
  it('is pessimistic: the heart does not flip until the server answers, and a loading cue shows meanwhile', async () => {
    mocks.getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 1 });
    let resolveToggle: (r: KinTaleReactionResult) => void = () => {};
    mocks.toggleKinTaleLove.mockReturnValue(new Promise((res) => { resolveToggle = res; }));
    const user = userEvent.setup();
    renderScreen();
    const btn = await screen.findByRole('button', { name: /1 person loved this/i });
    await user.click(btn);
    // In flight: still unpressed, disabled, saying it is saving.
    const busy = await screen.findByRole('button', { name: /Saving/i });
    expect(busy).toHaveAttribute('aria-pressed', 'false');
    expect(busy).toBeDisabled();
    mocks.getKinTaleReaction.mockResolvedValue({ loved: true, loveCount: 2 });
    resolveToggle({ loved: true, loveCount: 2 });
    const done = await screen.findByRole('button', { name: /You and 1 other loved this/i });
    expect(done).toHaveAttribute('aria-pressed', 'true');
    expect(done).toHaveClass('is-on');
    expect(done).toBeEnabled();
  });
  it('a failed toggle leaves the heart where it was and says so', async () => {
    mocks.getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 1 });
    mocks.toggleKinTaleLove.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /1 person loved this/i }));
    expect(await screen.findByText(/Couldn.t save your love/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1 person loved this/i })).toHaveAttribute('aria-pressed', 'false');
  });
});
describe('KinTales: who wrote each comment (#1328)', () => {
  it('names an Auntie, a household member, a guest, and the signed-in user, with matching avatar letters', async () => {
    mocks.getMyKinTaleComments.mockResolvedValue({
      comments: [
        { id: 'c1', authorRole: 'admin', authorUid: 'a1', guestName: null, authorDisplayName: 'Maya', body: 'hello', parentCommentId: null, createdAtMs: 1 },
        { id: 'c2', authorRole: 'kinfolk', authorUid: 'k9', guestName: null, authorDisplayName: 'Sam', body: 'thanks', parentCommentId: null, createdAtMs: 2 },
        { id: 'c3', authorRole: 'guest', authorUid: null, guestName: 'Pat', authorDisplayName: 'Pat', body: 'hi', parentCommentId: null, createdAtMs: 3 },
        { id: 'c4', authorRole: 'kinfolk', authorUid: 'u1', guestName: null, authorDisplayName: 'Casey', body: 'mine', parentCommentId: null, createdAtMs: 4 },
      ],
    });
    const { container } = renderScreen();
    expect(await screen.findByText('Auntie Maya')).toBeInTheDocument();
    expect(screen.getByText('Sam')).toBeInTheDocument();
    expect(screen.getByText('Pat', { selector: 'b' })).toBeInTheDocument();
    expect(screen.queryByText(/\(Guest\)/)).not.toBeInTheDocument();
    expect(screen.getByText('Casey (you)')).toBeInTheDocument();
    expect(screen.queryByText('Kinfolk', { selector: 'b' })).not.toBeInTheDocument();
    // Her own comment and her composer show the same letter.
    const avatars = Array.from(container.querySelectorAll('.cmt .cav')).map((n) => n.textContent);
    expect(avatars).toEqual(['M', 'S', 'P', 'C']);
    expect(container.querySelector('.postbox .cav')?.textContent).toBe('C');
    // #1923: and the same colour. Only her own row carries the composer's.
    const classes = Array.from(container.querySelectorAll('.cmt .cav')).map((n) => n.className);
    expect(classes).toEqual(['cav c1', 'cav c2', 'cav c3', 'cav me']);
  });
  it('#1923 REGRESSION: her own comment never shows an email; with no name on file it reads "You"', async () => {
    mocks.getMyKinTaleComments.mockResolvedValue({
      comments: [
        {
          id: 'c1', authorRole: 'kinfolk', authorUid: 'u1', guestName: null,
          authorDisplayName: 'A member of the household', authorNameIsPerson: false,
          body: 'mine', parentCommentId: null, createdAtMs: 1,
        },
      ],
    });
    const { container } = renderScreen();
    expect(await screen.findByText('You', { selector: 'b' })).toBeInTheDocument();
    expect(container.textContent).not.toContain('@');
    // The composer and her comment both show the header's letter and colour.
    expect(container.querySelector('.cmt .cav')?.textContent).toBe('K');
    expect(container.querySelector('.cmt .cav')?.className).toBe('cav me');
    expect(container.querySelector('.postbox .cav')?.textContent).toBe('K');
  });
  it('#1922: a guest note carries one GUEST marker, and its text renders as text', async () => {
    mocks.getMyKinTaleComments.mockResolvedValue({
      comments: [
        {
          id: 'g1', authorRole: 'guest', authorUid: null, guestName: 'Grandma Rose', authorDisplayName: 'Grandma Rose',
          body: '<img src=x onerror=alert(1)> see you at the <side gate>', parentCommentId: null, createdAtMs: 1,
        },
      ],
    });
    const { container } = renderScreen();
    expect(await screen.findByText('Grandma Rose', { selector: 'b' })).toBeInTheDocument();
    const head = container.querySelector('.cmt .chead');
    expect(head?.querySelectorAll('.badge.guest')).toHaveLength(1);
    expect(head?.textContent?.match(/guest/gi)).toHaveLength(1);
    const text = container.querySelector('.cmt .ctext');
    expect(text?.textContent).toBe('<img src=x onerror=alert(1)> see you at the <side gate>');
    expect(text?.querySelector('img')).toBeNull();
  });
});
describe('KinTales: opening a tale from Home (#1329)', () => {
  it('features the tale named by focusTaleId instead of the newest', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ id: 'new', title: 'Newest walk' }), tale({ id: 'old', title: 'Older nap' })],
      hasMore: false,
    });
    const { container } = renderScreen({ focusTaleId: 'old' });
    await screen.findByText('Older nap');
    expect(container.querySelector('.feature h2')?.textContent).toBe('Older nap');
    expect(container.querySelector('.talecard h3')?.textContent).toBe('Newest walk');
  });
  it('an id that is not in the feed leaves the feed in its own order', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ id: 'new', title: 'Newest walk' }), tale({ id: 'old', title: 'Older nap' })],
      hasMore: false,
    });
    const { container } = renderScreen({ focusTaleId: 'gone' });
    await screen.findByText('Older nap');
    expect(container.querySelector('.feature h2')?.textContent).toBe('Newest walk');
  });
});

describe('KinTales: a focused tale past the first page (#1363)', () => {
  it('keeps paging until the tale turns up, then features it', async () => {
    mocks.getMyKinTales
      .mockResolvedValueOnce({ tales: [tale({ id: 'a', title: 'First page tale', sentAtMs: 300 })], hasMore: true })
      .mockResolvedValueOnce({ tales: [tale({ id: 'deep', title: 'Deep tale', sentAtMs: 100 })], hasMore: false });
    const { container } = renderScreen({ focusTaleId: 'deep' });
    await waitFor(() => expect(container.querySelector('.feature h2')?.textContent).toBe('Deep tale'));
    expect(mocks.getMyKinTales).toHaveBeenCalledTimes(2);
  });
});
describe('KinTales: a tale opened by its address is scrolled to (#1843, #1911)', () => {
  it('scrolls to a tale that only turns up on a later page', async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    window.history.replaceState(null, '', '/kintales?tale=deep');
    try {
      mocks.getMyKinTales
        .mockResolvedValueOnce({ tales: [tale({ id: 'a', title: 'First page tale', sentAtMs: 300 })], hasMore: true })
        .mockResolvedValueOnce({ tales: [tale({ id: 'deep', title: 'Deep tale', sentAtMs: 100 })], hasMore: false });
      renderScreen({ focusTaleId: 'deep' });
      await waitFor(() => expect(scrolled).toContain('tale-deep'));
    } finally {
      Element.prototype.scrollIntoView = original;
      window.history.replaceState(null, '', '/');
    }
  });
  // jsdom draws no layout, so the offset itself is read off the stylesheet: the
  // card a scroll lands on stops below the see-through sticky nav, not under it.
  it('keeps both tale cards clear of the sticky nav when scrolled to', () => {
    const css = readFileSync(resolve(__dirname, '../styles/kintales.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /\.feature,\s*\.talecard\s*\{([^}]*)\}/.exec(css);
    expect(rule?.[1]).toMatch(/scroll-margin-top:\s*calc\(var\(--nav-h\)\s*\+\s*\d+px\)/);
  });
});
describe('KinTales: migrated tales order and date (#1775)', () => {
  it('shows the server order as given, a migrated row where the server placed it', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [
        tale({ id: 'new', title: 'Newest walk', sentAtMs: Date.UTC(2026, 9, 1, 15) }),
        tale({ id: 'legacy', title: 'Migrated nap', sentAtMs: Date.UTC(2025, 8, 3, 19, 2) }),
        tale({ id: 'oldest', title: 'Oldest tale', sentAtMs: Date.UTC(2024, 0, 1) }),
      ],
      hasMore: false,
    });
    const { container } = renderScreen();
    await screen.findByText('Migrated nap');
    const titles = Array.from(container.querySelectorAll('h2, h3, b'))
      .map((el) => el.textContent ?? '')
      .filter((t) => ['Newest walk', 'Migrated nap', 'Oldest tale'].includes(t));
    expect(titles.indexOf('Newest walk')).toBeLessThan(titles.indexOf('Migrated nap'));
    expect(titles.indexOf('Migrated nap')).toBeLessThan(titles.indexOf('Oldest tale'));
  });
  it('shows the stored text for a row with no readable date', async () => {
    mocks.getMyKinTales.mockResolvedValue({
      tales: [tale({ id: 'junk', title: 'Spring visit', sentAtMs: null, sentAtText: 'sometime in the spring' })],
      hasMore: false,
    });
    renderScreen();
    await screen.findByText('Spring visit');
    expect(screen.getAllByText(/sometime in the spring/).length).toBeGreaterThan(0);
  });
});
