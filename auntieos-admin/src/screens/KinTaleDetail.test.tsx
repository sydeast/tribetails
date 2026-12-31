// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '../components/Toast';
import { type Async } from '../lib/async';
import { type KinTaleEntry } from '../api/kinTales';
import { type Kin } from '../api/directory';

const { useCollection, useDocById } = vi.hoisted(() => ({ useCollection: vi.fn(), useDocById: vi.fn() }));
vi.mock('../lib/firestore', () => ({ useCollection, useDocById }));
// The signed-in user, for who may change a sent tale. Signed out unless a test says otherwise.
const authMock = vi.hoisted(() => ({ state: { status: 'loading' } as { status: 'loading' } | { status: 'signedIn'; user: { uid: string } } }));
vi.mock('../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/auth')>()),
  useAuth: () => authMock.state,
}));
// #2538: no household card read leaves the machine; with no confirmed links no card id resolves.
// #1896: a test may hand the screen the links the household's cards confirm.
const NO_CARD_LINKS: ReadonlyMap<string, string> = new Map();
const cardLinks = vi.hoisted(() => ({ current: null as ReadonlyMap<string, string> | null }));
vi.mock('../api/kinCardLinks', () => ({
  useCardLinks: () => cardLinks.current ?? NO_CARD_LINKS,
  loadCardLinks: async () => new Map(),
}));

// #1631: the delete callable. The gate (`canDeleteKinTaleDraft`) stays real.
const { deleteKinTaleReportDraft } = vi.hoisted(() => ({ deleteKinTaleReportDraft: vi.fn() }));
vi.mock('../api/kinTaleReportDraftDelete', async (orig) => ({
  ...(await orig<typeof import('../api/kinTaleReportDraftDelete')>()),
  deleteKinTaleReportDraft,
}));

const {
  getKinTaleComments,
  addKinTaleComment,
  getKinTaleReaction,
  toggleKinTaleLove,
  getMyKinTaleMedia,
  createShareLink,
} = vi.hoisted(() => ({
  getKinTaleComments: vi.fn(),
  addKinTaleComment: vi.fn(),
  getKinTaleReaction: vi.fn(),
  toggleKinTaleLove: vi.fn(),
  getMyKinTaleMedia: vi.fn(),
  createShareLink: vi.fn(),
}));
vi.mock('../api/kinTaleDetail', () => ({
  getKinTaleComments,
  addKinTaleComment,
  getKinTaleReaction,
  toggleKinTaleLove,
  getMyKinTaleMedia,
  createShareLink,
}));

const { listFormSchemas } = vi.hoisted(() => ({ listFormSchemas: vi.fn() }));
vi.mock('../api/formSchemas', () => ({ listFormSchemas }));

// `getFormSchema` and `saveFormSchema` live in the same module; only the read
// half is used here, but the mock has to replace the module wholesale.
const { getFormSchema, saveFormSchema } = vi.hoisted(() => ({
  getFormSchema: vi.fn(),
  saveFormSchema: vi.fn(),
}));
vi.mock('../api/formSchemasWrite', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/formSchemasWrite')>()),
  getFormSchema,
  saveFormSchema,
}));

// #1592: services are named from the KinCare catalog. "Long walk" runs 60
// minutes, so a stored `visit_60` reads as "Long walk".
vi.mock('../lib/useBookingCatalog', () => ({
  useBookingCatalog: () => ({
    serviceRates: { 'Long walk': '45' },
    serviceDurations: { 'Long walk': '60' },
    timeBlocks: [],
  }),
}));

import { KinTaleDetail } from './KinTaleDetail';
import { T1, T1_NAMES, T1_RECORDS, T1_VISIT_KIN_IDS, t1CardLinks } from '../testing/householdAddedKin';
import { type FormSchemaDetail } from '../api/formSchemasWrite';

function report(over: Partial<KinTaleEntry> = {}): KinTaleEntry {
  return {
    _id: 'tale1',
    sessionId: 'sess1',
    kinfolkId: 'kf1',
    kinfolkName: 'The Whitfields',
    authorDisplayName: 'Auntie Jo',
    kinIds: ['pet1'],
    serviceType: 'Dog Walk',
    visitDate: '2026-07-16T14:00:00.000Z',
    arrivedAt: '2026-07-16T14:05:00.000Z',
    title: 'A great day at the park',
    bodyCopy: 'Biscuit had a wonderful time at the park today.',
    mediaFileIds: [],
    status: 'SENT',
    sentAt: '2026-07-16T16:00:00.000Z',
    sentVia: 'email',
    createdAt: '2026-07-16T13:00:00.000Z',
    ...over,
  };
}

function kinRow(over: Partial<Kin> = {}): Kin {
  return {
    _id: 'pet1',
    kinfolkId: 'kf1',
    name: 'Biscuit',
    species: 'Dog',
    breed: 'Beagle',
    age: '4',
    sex: 'M',
    status: 'active',
    profilePictureUrl: '',
    updatedAt: null,
    ...over,
  };
}

const user = userEvent.setup();

/** Installs a `navigator.clipboard.writeText` the copy affordance can call, and hands it back for assertions. */
function stubClipboard(writeText: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
}

/**
 * A raw `kintale_templates` doc, the shape `useCollection` hands back before
 * `decodeKinTaleTemplate` runs. Mood options mirror the built-in default's
 * first two, so a test can assert the real emoji+label join.
 */
function templateDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: 'tmpl1',
    name: 'Long walk',
    petMoodEnabled: true,
    moodOptions: [
      { key: 'happy', label: 'Happy', emoji: '😊', order: 0 },
      { key: 'sleepy', label: 'Sleepy', emoji: '😴', order: 7 },
    ],
    ...over,
  };
}

function mockStreams(opts: {
  reports?: Async<KinTaleEntry[]>;
  kin?: Async<Kin[]>;
  templates?: Async<Record<string, unknown>[]>;
}) {
  const reportsState: Async<KinTaleEntry[]> = opts.reports ?? { status: 'ready', data: [report()] };
  const kinState: Async<Kin[]> = opts.kin ?? { status: 'ready', data: [kinRow()] };
  const templateState: Async<Record<string, unknown>[]> = opts.templates ?? {
    status: 'ready',
    data: [templateDoc()],
  };
  useCollection.mockImplementation((spec: { path: string }) => {
    if (spec.path === 'kin_care_reports') return reportsState;
    if (spec.path === 'kintale_templates') return templateState;
    return kinState;
  });
}

beforeEach(() => {
  cardLinks.current = null;
  useCollection.mockReset();
  // The by-id fallback read. Default: no such document, which is what a
  // missing id resolves to.
  useDocById.mockReset().mockReturnValue({ status: 'ready', data: null });
  getKinTaleComments.mockReset().mockResolvedValue([]);
  addKinTaleComment.mockReset();
  getKinTaleReaction.mockReset().mockResolvedValue({ loved: false, loveCount: 0 });
  toggleKinTaleLove.mockReset();
  getMyKinTaleMedia.mockReset();
  createShareLink.mockReset();
  // jsdom ships no navigator.clipboard, and userEvent.setup() installs its own
  // getter-only stand-in, so this has to be defined, not assigned. Re-installed
  // per test so the "clipboard denied" case below can swap in a rejecting one.
  stubClipboard(vi.fn().mockResolvedValue(undefined));
  listFormSchemas.mockReset().mockResolvedValue([]);
  getFormSchema.mockReset();
  mockStreams({});
});

describe('KinTaleDetail: report resolution', () => {
  it('#1592: the heading pill and the Visit panel name the KinCare, never the stored key', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ serviceType: 'visit_60' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);

    expect(await screen.findAllByText('Long walk')).toHaveLength(2);
    expect(screen.queryByText('visit_60')).toBeNull();
  });

  it('shows an honest not-found message for an unknown kinTaleId, never a silent blank', async () => {
    mockStreams({ reports: { status: 'ready', data: [] } });
    render(<KinTaleDetail kinTaleId="ghost" onClose={vi.fn()} />);
    expect(await screen.findByText(/no kintale found/i)).toBeInTheDocument();
  });

  it('#1563: opens a report the 200-row stream does not hold, by reading it by id', async () => {
    mockStreams({ reports: { status: 'ready', data: [] } });
    useDocById.mockImplementation((path: string, id: string | null) =>
      path === 'kin_care_reports' && id === 'old-draft'
        ? { status: 'ready', data: report({ _id: 'old-draft', title: 'An old draft', status: 'DRAFT' }) }
        : { status: 'ready', data: null },
    );
    render(<KinTaleDetail kinTaleId="old-draft" onClose={vi.fn()} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'An old draft' })).toBeInTheDocument();
    expect(screen.queryByText(/no kintale found/i)).not.toBeInTheDocument();
  });
  it('#1563: does not read by id while the stream already holds the report', () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(useDocById).toHaveBeenCalledWith('kin_care_reports', null);
  });
  it('#1563: waits on the by-id read rather than claiming not-found early', () => {
    mockStreams({ reports: { status: 'ready', data: [] } });
    useDocById.mockReturnValue({ status: 'loading' });
    render(<KinTaleDetail kinTaleId="old-draft" onClose={vi.fn()} />);
    expect(screen.queryByText(/no kintale found/i)).not.toBeInTheDocument();
  });
  it('surfaces a report-stream error, never a false empty', async () => {
    mockStreams({ reports: { status: 'error', message: 'permission-denied' } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('permission-denied', { selector: '.async-error-detail' })).toBeInTheDocument();
  });

  it('renders the headline as the hero title, the body, and the status pill once the report resolves', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'A great day at the park' })).toHaveClass(
      'den-heading-title',
    );
    // Household name renders in BOTH the hero's "From" line and the rail's
    // "Goes to", so this asserts presence, not uniqueness.
    expect(screen.getAllByText('The Whitfields').length).toBeGreaterThan(0);
    expect(screen.getByText('Biscuit had a wonderful time at the park today.')).toBeInTheDocument();
    expect(screen.getByText('SENT')).toHaveClass('den-statuspill');
    expect(screen.getByText('SENT')).toHaveAttribute('data-tone', 'success');
    expect(screen.getByText(/sent via email/i)).toBeInTheDocument();
  });

  it('draws the mock cover in the kit band: author line, visit time, status and service pills', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    const hero = document.querySelector('.den-heading') as HTMLElement;
    expect(within(hero).getByText('From', { exact: false }).textContent).toBe('From Auntie Jo for The Whitfields');
    expect(hero.querySelector('.den-heading-detail')).toHaveTextContent('Jul 16, 2026');
    const badges = hero.querySelector('.den-heading-badges') as HTMLElement;
    expect(within(badges).getByText('SENT')).toHaveClass('den-statuspill');
    expect(within(badges).getByText('Dog Walk')).toHaveClass('den-pill');
    // The band has no kicker: a nested screen carries the trail instead.
    expect(hero.querySelector('.den-heading-kicker')).toBeNull();
  });

  it('says the recap has gone out, in the source screen\'s words, on a sent report only', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.getByText('This KinTale has been sent.')).toBeInTheDocument();
  });

  it('shows no sent banner and no Delivery panel on a draft', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ status: 'DRAFT', sentAt: '', sentVia: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByText('This KinTale has been sent.')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Delivery' })).toBeNull();
    expect(screen.getByText('DRAFT')).toHaveAttribute('data-tone', 'neutral');
  });
  it('offers no Reaction and no Replies on an unsent draft (#2060)', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ status: 'DRAFT', sentAt: '', sentVia: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByText('Reaction')).toBeNull();
    expect(screen.queryByText('Replies')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Love this' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Post comment' })).toBeNull();
    expect(screen.queryByPlaceholderText('Say something back…')).toBeNull();
  });

  it('lays the recap out in two columns with the mock rail: Goes to, Visit, Delivery', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    const rail = screen.getByRole('complementary', { name: 'Who and when' });
    const railTitles = Array.from(rail.querySelectorAll('.den-panel-title')).map((el) => el.textContent);
    expect(railTitles).toEqual(['Goes to', 'Visit', 'Delivery']);
    const left = document.querySelector('.kintale-detail__col:not(.kintale-detail__rail)') as HTMLElement;
    const leftTitles = Array.from(left.querySelectorAll(':scope > .den-panel > .den-panel-header .den-panel-title')).map(
      (el) => el.textContent,
    );
    expect(leftTitles).toEqual(['The tale', 'Share with Kinfolk', 'Reaction', 'Replies']);
    // The rail's facts, each off the report doc.
    expect(within(rail).getByText('Author').nextElementSibling).toHaveTextContent('Auntie Jo');
    expect(within(rail).getByText('Service').nextElementSibling).toHaveTextContent('Dog Walk');
    expect(within(rail).getByText('Sent via').nextElementSibling).toHaveTextContent('email');
  });

  it('#1817: a tale sent with the "pending" marker reads MyTribe in The tale and in Delivery', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ sentVia: 'pending' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    const rail = screen.getByRole('complementary', { name: 'Who and when' });
    expect(within(rail).getByText('Sent via').nextElementSibling).toHaveTextContent('MyTribe');
    expect(screen.getByText('Sent via MyTribe.')).toBeInTheDocument();
    expect(screen.queryByText(/pending/i)).toBeNull();
  });

  it('a stored value the screen cannot say in words reads Not recorded, never the raw value', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ sentVia: 'dispatch_v2' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    const rail = screen.getByRole('complementary', { name: 'Who and when' });
    expect(within(rail).getByText('Sent via').nextElementSibling).toHaveTextContent('Not recorded');
    expect(screen.queryByText(/dispatch_v2/)).toBeNull();
  });

  it('draws the photo count as the panel\'s mono note, the mock\'s "Photos · N attached"', async () => {
    getMyKinTaleMedia.mockResolvedValue([]);
    mockStreams({ reports: { status: 'ready', data: [report({ mediaFileIds: ['m1', 'm2', 'm3'] })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.getByText('3 attached')).toHaveClass('den-panel-meta');
  });

  it('shows an honest "(empty body)" placeholder for a blank recap, never a fabricated summary', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ bodyCopy: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('(empty body)')).toBeInTheDocument();
  });
});

describe('KinTaleDetail: who this covers (kin resolution)', () => {
  it('resolves a real kinId to its name + species off the already-streamed KIN_QUERY', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('Biscuit (Dog)')).toBeInTheDocument();
  });

  it('says no name is on file, never the kin id, when it does not resolve against the kin stream (#1797)', async () => {
    mockStreams({ kin: { status: 'ready', data: [] } });
    const { container } = render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('Kin with no name on file')).toBeInTheDocument();
    expect(container.textContent).not.toContain('pet1');
  });
  it('prints no session id anywhere on the detail page (#1797)', async () => {
    const { container } = render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByText('Biscuit (Dog)');
    expect(container.textContent).not.toContain('sess1');
    expect(container.textContent).not.toMatch(/vis_/);
    expect(screen.queryByText('Session')).toBeNull();
  });

  it('shows a proven-empty hint when the recap carries no kinIds at all', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ kinIds: [] })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText(/no kin recorded on this recap/i)).toBeInTheDocument();
  });
});

describe('KinTaleDetail: photos', () => {
  it('renders no Photos panel and calls no media callable when mediaFileIds is empty', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByText('Photos')).toBeNull();
    expect(getMyKinTaleMedia).not.toHaveBeenCalled();
  });

  it('resolves media with BOTH taleId and kinfolkId (required, see api/kinTaleDetail.ts) once mediaFileIds is non-empty', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ mediaFileIds: ['m1'] })] } });
    getMyKinTaleMedia.mockResolvedValue([{ id: 'm1', url: 'https://cdn/img.jpg', contentType: 'image/jpeg' }]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await waitFor(() => expect(getMyKinTaleMedia).toHaveBeenCalledWith('tale1', 'kf1'));
    expect(await screen.findByAltText('KinTale attachment')).toBeInTheDocument();
  });

  it('surfaces a media load failure, never a false empty', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ mediaFileIds: ['m1'] })] } });
    getMyKinTaleMedia.mockRejectedValue(new Error('failed-precondition'));
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText(/failed-precondition/i)).toBeInTheDocument();
  });
});

describe('KinTaleDetail: reaction (love/react)', () => {
  it('loads the reaction and shows the honest summary + label', async () => {
    getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 2 });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /^love this$/i })).toBeInTheDocument();
    expect(screen.getByText('2 people loved this.')).toBeInTheDocument();
  });

  it('toggling calls toggleKinTaleLove and replaces state with the authoritative response', async () => {
    getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 0 });
    toggleKinTaleLove.mockResolvedValue({ loved: true, loveCount: 1 });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^love this$/i }));
    expect(toggleKinTaleLove).toHaveBeenCalledWith('tale1');
    expect(await screen.findByRole('button', { name: /^loved$/i })).toBeInTheDocument();
    expect(screen.getByText('You loved this.')).toBeInTheDocument();
  });

  it('fails loud, naming the reason, when toggleKinTaleLove rejects, and never guesses the new state', async () => {
    getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 0 });
    toggleKinTaleLove.mockRejectedValue(new Error('unavailable'));
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^love this$/i }));
    expect(await screen.findByText(/couldn't update your reaction: unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^love this$/i })).toBeInTheDocument();
  });
});

describe('KinTaleDetail: comment thread', () => {
  it('loads comments on mount and renders author label + local time + body', async () => {
    getKinTaleComments.mockResolvedValue([
      {
        id: 'c1',
        authorRole: 'kinfolk',
        authorUid: 'kf-uid',
        guestName: null,
        body: 'Thank you so much!',
        parentCommentId: null,
        createdAtMs: Date.parse('2026-07-16T19:32:00.000Z'),
      },
    ]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(getKinTaleComments).toHaveBeenCalledWith('tale1');
    expect(await screen.findByText('Thank you so much!')).toBeInTheDocument();
    expect(screen.getByText('Kinfolk')).toBeInTheDocument();
  });

  it('#1923 REGRESSION: a household reply reads by the name the server resolved, not "Kinfolk", and its text stays text', async () => {
    getKinTaleComments.mockResolvedValue([
      {
        id: 'c1',
        authorRole: 'kinfolk',
        authorUid: 'kf-uid',
        authorDisplayName: 'Casey',
        guestName: null,
        body: '<b>so</b> good, see you at the <side gate>',
        parentCommentId: null,
        createdAtMs: Date.parse('2026-07-16T19:32:00.000Z'),
      },
    ]);
    const { container } = render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('Casey')).toBeInTheDocument();
    expect(screen.queryByText('Kinfolk', { selector: '.kintale-detail__comment-author' })).toBeNull();
    const body = container.querySelector('.kintale-detail__comment-body');
    expect(body?.textContent).toBe('<b>so</b> good, see you at the <side gate>');
    expect(body?.querySelector('b')).toBeNull();
  });
  it("names a share-link guest's note by the name they typed, never \"Someone\" (#1333)", async () => {
    getKinTaleComments.mockResolvedValue([
      {
        id: 'g1',
        authorRole: 'guest',
        authorUid: null,
        guestName: 'Ann',
        body: 'What a good boy.',
        parentCommentId: null,
        createdAtMs: Date.parse('2026-11-01T15:00:00.000Z'),
      },
    ]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('What a good boy.')).toBeInTheDocument();
    expect(screen.getByText('Ann')).toBeInTheDocument();
    expect(screen.queryByText('Someone')).not.toBeInTheDocument();
  });
  it('shows a proven-empty hint when there are no comments yet', async () => {
    getKinTaleComments.mockResolvedValue([]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText(/no comments yet/i)).toBeInTheDocument();
  });

  it('surfaces a comment-load failure, never a false empty', async () => {
    getKinTaleComments.mockRejectedValue(new Error('permission-denied'));
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    // AsyncRegion's title uses a curly apostrophe (&rsquo;), matching the
    // Directory.test.tsx/Gallery.test.tsx `couldn.t load` convention.
    expect(await screen.findByText(/couldn.t load comments/i)).toBeInTheDocument();
  });

  it('disables Post comment until there is real (non-whitespace) content', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const postButton = await screen.findByRole('button', { name: /post comment/i });
    expect(postButton).toBeDisabled();
    const textarea = screen.getByLabelText(/add a comment/i);
    await user.type(textarea, '   ');
    expect(postButton).toBeDisabled();
    await user.type(textarea, 'Real content');
    expect(postButton).toBeEnabled();
  });

  it('posts via addKinTaleComment, then reloads the thread for the authoritative row', async () => {
    addKinTaleComment.mockResolvedValue('c2');
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await waitFor(() => expect(getKinTaleComments).toHaveBeenCalledTimes(1));
    const textarea = await screen.findByLabelText(/add a comment/i);
    await user.type(textarea, 'Glad to hear it!');
    await user.click(screen.getByRole('button', { name: /post comment/i }));

    await waitFor(() =>
      expect(addKinTaleComment).toHaveBeenCalledWith({ taleId: 'tale1', body: 'Glad to hear it!', trainsVoices: ['auntie'] }),
    );
    expect(await screen.findByText(/comment posted/i)).toBeInTheDocument();
    await waitFor(() => expect(getKinTaleComments).toHaveBeenCalledTimes(2));
    // The textarea clears once the post succeeds.
    expect((screen.getByLabelText(/add a comment/i) as HTMLTextAreaElement).value).toBe('');
  });

  it('#2932: posts with the voice the owner picks, then starts the next comment on Auntie', async () => {
    addKinTaleComment.mockResolvedValue('c2');
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.type(await screen.findByLabelText(/add a comment/i), 'Glad to hear it!');
    await user.click(screen.getByRole('radio', { name: 'Both' }));
    await user.click(screen.getByRole('button', { name: /post comment/i }));
    await waitFor(() =>
      expect(addKinTaleComment).toHaveBeenCalledWith({
        taleId: 'tale1',
        body: 'Glad to hear it!',
        trainsVoices: ['auntie', 'laina'],
      }),
    );
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Auntie' })).toBeChecked());
  });

  it('fails loud, naming the reason, when addKinTaleComment rejects, and does not clear the draft', async () => {
    addKinTaleComment.mockRejectedValue(new Error('body cannot be whitespace-only'));
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const textarea = await screen.findByLabelText(/add a comment/i);
    await user.type(textarea, 'Hello there');
    await user.click(screen.getByRole('button', { name: /post comment/i }));
    expect(await screen.findByText(/couldn't post comment: body cannot be whitespace-only/i)).toBeInTheDocument();
    expect((screen.getByLabelText(/add a comment/i) as HTMLTextAreaElement).value).toBe('Hello there');
  });
});

/**
 * Issue #397 S4. The share-link callable has been deployed the whole time
 * (`functions/src/index.ts` exports `createShareLink`); only this screen's
 * wiring to it was missing.
 */
describe('KinTaleDetail: share link', () => {
  it('mints a link for the open report and shows the url the server returned', async () => {
    createShareLink.mockResolvedValue({ shareId: 's1', shareUrl: 'https://share.example/s1' });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /share link/i }));
    expect(createShareLink).toHaveBeenCalledWith('tale1', 'kf1', true);
    expect(await screen.findByLabelText('Share link')).toHaveValue('https://share.example/s1');
  });

  it('copies the url and says so', async () => {
    createShareLink.mockResolvedValue({ shareId: 's1', shareUrl: 'https://share.example/s1' });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /share link/i }));
    await user.click(await screen.findByRole('button', { name: /^copy link$/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://share.example/s1');
    expect(await screen.findByRole('button', { name: /^copied$/i })).toBeInTheDocument();
  });

  it('keeps the url on screen when the clipboard is denied: the operator can still select it', async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    createShareLink.mockResolvedValue({ shareId: 's1', shareUrl: 'https://share.example/s1' });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /share link/i }));
    await user.click(await screen.findByRole('button', { name: /^copy link$/i }));
    expect(await screen.findByLabelText('Share link')).toHaveValue('https://share.example/s1');
    expect(screen.getByRole('button', { name: /^copy link$/i })).toBeInTheDocument();
  });

  it('offers no share or preview control at all on a draft, rather than a control that can only refuse', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ status: 'DRAFT', sentVia: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByText('Share with Kinfolk')).toBeNull();
    expect(screen.queryByRole('button', { name: /share link/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /view as kinfolk/i })).toBeNull();
    expect(createShareLink).not.toHaveBeenCalled();
  });

  it('refuses a report with no household to route the link to', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ kinfolkId: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /share link/i }));
    expect(createShareLink).not.toHaveBeenCalled();
    expect(await screen.findByText(/no kinfolk to route the link to/i)).toBeInTheDocument();
  });

  it('fails loud, naming the reason, when the callable rejects, and shows no url', async () => {
    createShareLink.mockRejectedValue(new Error('not-found'));
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /share link/i }));
    expect(await screen.findByText(/couldn't create a share link: not-found/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Share link')).toBeNull();
  });
});

/**
 * Issue #397 S5. STANDING RULING: dossiers and 411 notes are admin-only and a
 * kinfolk never sees either, so the preview renders the headline, the narrative
 * and the photos and nothing else, matching Android's `KinfolkPreview` and the
 * scrubbed payload `share/createShareLink.ts` writes.
 */
describe('KinTaleDetail: view as Kinfolk', () => {
  it('renders no preview until the operator asks for one', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('region', { name: 'Kinfolk view' })).toBeNull();
  });

  it('shows the headline and narrative a Kinfolk would read, and toggles back off', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /view as kinfolk/i }));
    const preview = screen.getByRole('region', { name: 'Kinfolk view' });
    expect(within(preview).getByText('A great day at the park')).toBeInTheDocument();
    expect(within(preview).getByText('Biscuit had a wonderful time at the park today.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /hide kinfolk view/i }));
    expect(screen.queryByRole('region', { name: 'Kinfolk view' })).toBeNull();
  });

  it('falls back to the cover line for an untitled report rather than an empty heading', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ title: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /view as kinfolk/i }));
    const preview = screen.getByRole('region', { name: 'Kinfolk view' });
    expect(within(preview).getByText('From Auntie Jo for The Whitfields')).toBeInTheDocument();
  });

  it('says plainly that nothing was written rather than inventing a narrative', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ bodyCopy: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /view as kinfolk/i }));
    const preview = screen.getByRole('region', { name: 'Kinfolk view' });
    expect(within(preview).getByText('No narrative was written for this visit.')).toBeInTheDocument();
  });

  // #2057: the household's feed shows the visit line and the care task chips;
  // the kinfolk view showed the title and text only.
  it('shows the visit line from the visit and the care tasks the tale stamped (#2057)', async () => {
    mockStreams({
      reports: {
        status: 'ready',
        data: [
          report({
            visitDate: '2026-07-16',
            careTasks: {
              v: 1,
              items: [
                { key: 'fed', text: 'Fed', scope: 'PER_PET', order: 0 },
                { key: 'lights_off', text: 'Lights turned off', scope: 'PER_VISIT', order: 1 },
              ],
              done: [
                { key: 'fed', kinId: 'pet1', text: 'Fed', note: '' },
                { key: 'lights_off', kinId: '', text: 'Lights turned off', note: '' },
              ],
            },
          }),
        ],
      },
    });
    useDocById.mockImplementation((path: string) =>
      path === 'kin_care_sessions'
        ? {
            status: 'ready',
            data: { _id: 'sess1', arrivedAt: '2026-07-16T09:02:00', departedAt: '2026-07-16T09:45:00' },
          }
        : { status: 'ready', data: null },
    );
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const moments = await screen.findByRole('list', { name: 'Moments ticked' });
    expect(within(moments).getByText('Fed for Biscuit')).toBeInTheDocument();
    expect(within(moments).getByText('Lights turned off')).toBeInTheDocument();
    expect(useDocById).toHaveBeenCalledWith('kin_care_sessions', 'sess1');
    await user.click(screen.getByRole('button', { name: /view as kinfolk/i }));
    const preview = screen.getByRole('region', { name: 'Kinfolk view' });
    expect(within(preview).getByText(/Arrived 9:02 AM · Departed 9:45 AM$/)).toBeInTheDocument();
    expect(within(preview).getByText('Care tasks done this visit')).toBeInTheDocument();
    expect(within(preview).getByText('Fed for Biscuit')).toBeInTheDocument();
    expect(within(preview).getByText('Lights turned off')).toBeInTheDocument();
  });
  it('draws no visit line and no Moments when the visit cannot be read and nothing was ticked (#2057)', async () => {
    useDocById.mockReturnValue({ status: 'error', message: 'denied' });
    mockStreams({ reports: { status: 'ready', data: [report({ visitDate: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /view as kinfolk/i }));
    const preview = screen.getByRole('region', { name: 'Kinfolk view' });
    expect(within(preview).queryByText(/Arrived/)).toBeNull();
    expect(within(preview).queryByText('Care tasks done this visit')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Moments ticked' })).toBeNull();
  });
  it('carries the photos through', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ mediaFileIds: ['m1'] })] } });
    getMyKinTaleMedia.mockResolvedValue([{ id: 'm1', url: 'https://cdn/img.jpg', contentType: 'image/jpeg' }]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /view as kinfolk/i }));
    const preview = screen.getByRole('region', { name: 'Kinfolk view' });
    await waitFor(() => expect(within(preview).getByAltText('KinTale attachment')).toBeInTheDocument());
  });

  it('leaks no admin-only material: no session id, no delivery channel, no admin control inside the preview', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onEdit={vi.fn()} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /view as kinfolk/i }));
    const preview = screen.getByRole('region', { name: 'Kinfolk view' });
    expect(within(preview).queryByText('sess1')).toBeNull();
    expect(within(preview).queryByText(/sent via/i)).toBeNull();
    expect(within(preview).queryByRole('button')).toBeNull();
    // The screen reads a report, its comments, its reaction and its photos.
    // There is no dossier or 411 read anywhere on it to leak.
    expect(within(preview).queryByText(/dossier/i)).toBeNull();
    expect(within(preview).queryByText(/411/)).toBeNull();
  });
});

/**
 * Issue #397 S6. `addKinTaleComment` has always accepted `parentCommentId`;
 * this screen finally sends one.
 */
describe('KinTaleDetail: replying to one comment', () => {
  const thread = [
    {
      id: 'c1',
      authorRole: 'kinfolk',
      authorUid: 'kf-uid',
      guestName: null,
      body: 'Thank you so much!',
      parentCommentId: null,
      createdAtMs: Date.parse('2026-07-16T19:32:00.000Z'),
    },
    {
      id: 'c2',
      authorRole: 'admin',
      authorUid: 'admin-uid',
      guestName: null,
      body: 'Our pleasure.',
      parentCommentId: 'c1',
      createdAtMs: Date.parse('2026-07-16T19:40:00.000Z'),
    },
  ];

  it('renders a reply under its parent, marked as a reply', async () => {
    getKinTaleComments.mockResolvedValue(thread);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByText('Thank you so much!');
    // The nesting is carried by the row's own state attribute, not by a CSS
    // indent jsdom cannot see.
    const rows = document.querySelectorAll('.kintale-detail__comment-row');
    expect([...rows].map((r) => r.getAttribute('data-reply'))).toEqual(['false', 'true']);
    expect(rows[1]?.textContent).toContain('Our pleasure.');
  });

  it('still renders a reply whose parent is gone, rather than dropping the comment', async () => {
    getKinTaleComments.mockResolvedValue([{ ...thread[1], parentCommentId: 'deleted' }]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('Our pleasure.')).toBeInTheDocument();
    expect(document.querySelector('.kintale-detail__comment-row')?.getAttribute('data-reply')).toBe('false');
  });

  it('naming a reply target renames the compose box and the post action, and says who is being answered', async () => {
    getKinTaleComments.mockResolvedValue([thread[0]]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^reply$/i }));
    expect(await screen.findByText('Replying to Kinfolk.')).toBeInTheDocument();
    expect(screen.getByLabelText(/your reply/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /post reply/i })).toBeInTheDocument();
    // The targeted row and the compose box both carry the target as state, so
    // which comment is being answered survives a re-render.
    expect(document.querySelector('.kintale-detail__comment-row')).toHaveAttribute('data-reply-target', 'true');
    expect(document.querySelector('.kintale-detail__add-comment')).toHaveAttribute('data-replying-to', 'c1');
  });

  it('sends parentCommentId, then returns the box to top-level composing', async () => {
    getKinTaleComments.mockResolvedValue([thread[0]]);
    addKinTaleComment.mockResolvedValue('c9');
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^reply$/i }));
    await user.type(screen.getByLabelText(/your reply/i), 'Any time.');
    await user.click(screen.getByRole('button', { name: /post reply/i }));

    await waitFor(() =>
      expect(addKinTaleComment).toHaveBeenCalledWith({
        taleId: 'tale1',
        body: 'Any time.',
        parentCommentId: 'c1',
        trainsVoices: ['auntie'],
      }),
    );
    expect(await screen.findByText(/reply posted/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/add a comment/i)).toBeInTheDocument();
    expect(screen.queryByText('Replying to Kinfolk.')).toBeNull();
  });

  it('cancelling a reply returns to a top-level comment without posting anything', async () => {
    getKinTaleComments.mockResolvedValue([thread[0]]);
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^reply$/i }));
    await user.click(screen.getByRole('button', { name: /cancel reply/i }));
    expect(screen.getByLabelText(/add a comment/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /post comment/i })).toBeInTheDocument();
    expect(addKinTaleComment).not.toHaveBeenCalled();
  });

  it('posts at the root when no reply target is named', async () => {
    getKinTaleComments.mockResolvedValue([thread[0]]);
    addKinTaleComment.mockResolvedValue('c9');
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await user.type(await screen.findByLabelText(/add a comment/i), 'Glad to hear it!');
    await user.click(screen.getByRole('button', { name: /post comment/i }));
    await waitFor(() =>
      expect(addKinTaleComment).toHaveBeenCalledWith({ taleId: 'tale1', body: 'Glad to hear it!', trainsVoices: ['auntie'] }),
    );
  });
});

describe('KinTaleDetail: Edit / Close wiring', () => {
  it('renders no Edit control when onEdit is omitted (no live no-op, Buttons.tsx ControlShell convention)', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
  });

  it('calls onEdit with the report id when Edit is wired and clicked', async () => {
    const onEdit = vi.fn();
    render(<KinTaleDetail kinTaleId="tale1" onEdit={onEdit} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /^edit$/i }));
    expect(onEdit).toHaveBeenCalledWith('tale1');
  });

  it('calls onClose when Close is clicked', async () => {
    const onClose = vi.fn();
    render(<KinTaleDetail kinTaleId="tale1" onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: /^close$/i }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

/**
 * Item 7b. The kicker here read "THE DEN · KINTALES" and so did the list's, so
 * it could not tell an operator which of the two they had open.
 */
describe('KinTaleDetail: breadcrumbs', () => {
  it('names this report as the current page under a KinTales step', async () => {
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    // The last step is the headline, so the trail names the page.
    expect(within(nav).getByText('A great day at the park')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByText(/The Den/i)).not.toBeInTheDocument();
  });
  /**
   * `onClose`, not a link to /kintales: closing also drops `?kinTaleId=` from
   * the URL, and a plain route link would leave it naming a report the operator
   * has just walked away from, so a reload would reopen it.
   */
  it('walks back to the feed the same way Close does', async () => {
    const onClose = vi.fn();
    render(<KinTaleDetail kinTaleId="tale1" onClose={onClose} />);
    const nav = await screen.findByRole('navigation', { name: 'Breadcrumb' });
    await user.click(within(nav).getByRole('button', { name: 'KinTales' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('KinTaleDetail: per-pet mood', () => {
  it('draws one pill per kin, emoji + label from the template, kin name trailing', async () => {
    mockStreams({
      reports: {
        status: 'ready',
        data: [report({ templateId: 'tmpl1', petMoodSelections: { pet1: 'happy' } })],
      },
    });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const panel = (await screen.findByRole('heading', { name: 'Kin mood' })).closest('.den-panel');
    expect(panel).not.toBeNull();
    expect(within(panel as HTMLElement).getByText('😊 Happy')).toBeInTheDocument();
    expect(within(panel as HTMLElement).getByText('Biscuit')).toBeInTheDocument();
  });

  it('shows the raw mood key when no template option matches, never dropping the pet', async () => {
    // The live prod case: `test-kinfolk-001-report-1` stores `relaxed`, which
    // is not one of the options any shipped template carries.
    mockStreams({
      reports: {
        status: 'ready',
        data: [report({ templateId: 'tmpl1', petMoodSelections: { pet1: 'relaxed' } })],
      },
    });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const panel = (await screen.findByRole('heading', { name: 'Kin mood' })).closest('.den-panel');
    expect(within(panel as HTMLElement).getByText('relaxed')).toBeInTheDocument();
    expect(within(panel as HTMLElement).getByRole('listitem')).toHaveAttribute('data-resolved', 'false');
  });

  it('says no name is on file, never the kin id, when the kin does not resolve', async () => {
    mockStreams({
      reports: {
        status: 'ready',
        data: [report({ templateId: 'tmpl1', petMoodSelections: { ghostPet: 'happy' } })],
      },
    });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const panel = (await screen.findByRole('heading', { name: 'Kin mood' })).closest('.den-panel');
    expect(within(panel as HTMLElement).getByText('Kin with no name on file')).toBeInTheDocument();
    expect((panel as HTMLElement).textContent).not.toContain('ghostPet');
  });

  it('renders NO mood section when the template has petMoodEnabled off', async () => {
    mockStreams({
      reports: {
        status: 'ready',
        data: [report({ templateId: 'tmpl1', petMoodSelections: { pet1: 'happy' } })],
      },
      templates: { status: 'ready', data: [templateDoc({ petMoodEnabled: false })] },
    });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('heading', { name: 'Kin mood' })).not.toBeInTheDocument();
    expect(screen.queryByText('😊 Happy')).not.toBeInTheDocument();
  });

  it('renders NO mood section when nothing was recorded, rather than an empty panel', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ templateId: 'tmpl1' })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('heading', { name: 'Kin mood' })).not.toBeInTheDocument();
  });

  it('renders NO mood section when every recorded entry was malformed', async () => {
    mockStreams({
      reports: {
        status: 'ready',
        data: [report({ templateId: 'tmpl1', petMoodSelections: { pet1: 4, pet2: '' } })],
      },
    });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('heading', { name: 'Kin mood' })).not.toBeInTheDocument();
  });
});

describe('KinTaleDetail: custom form_schemas answers', () => {
  function schemaDetail(over: Partial<FormSchemaDetail> = {}): FormSchemaDetail {
    return {
      id: 's1',
      name: 'KinTale extras',
      description: null,
      appliesTo: 'KINTALE',
      version: 1,
      sections: [
        {
          title: 'Departure',
          description: null,
          fields: [
            {
              key: 'gate',
              label: 'Gate left latched?',
              type: 'text',
              required: false,
              helperText: null,
              placeholder: null,
              options: null,
              defaultValue: null,
              group: null,
            },
          ],
        },
      ],
      ...over,
    };
  }

  it('renders a stored answer under its authored label', async () => {
    listFormSchemas.mockResolvedValue([{ id: 's1', name: 'KinTale extras', appliesTo: 'KINTALE', version: 1, updatedAt: null, updatedBy: null }]);
    getFormSchema.mockResolvedValue(schemaDetail());
    mockStreams({
      reports: { status: 'ready', data: [report({ formValues: { gate: 'Yes, double-checked' } })] },
    });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('Gate left latched?')).toBeInTheDocument();
    expect(screen.getByText('Yes, double-checked')).toBeInTheDocument();
  });

  it('drops an answer whose field no longer exists rather than printing the raw key', async () => {
    listFormSchemas.mockResolvedValue([{ id: 's1', name: 'KinTale extras', appliesTo: 'KINTALE', version: 1, updatedAt: null, updatedBy: null }]);
    getFormSchema.mockResolvedValue(schemaDetail());
    mockStreams({
      reports: {
        status: 'ready',
        data: [report({ formValues: { gate: 'Yes', retiredField: 'Orphaned answer' } })],
      },
    });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText('Gate left latched?')).toBeInTheDocument();
    expect(screen.queryByText('retiredField')).not.toBeInTheDocument();
    expect(screen.queryByText('Orphaned answer')).not.toBeInTheDocument();
  });

  it('says so plainly when no stored answer resolves, instead of showing raw keys', async () => {
    listFormSchemas.mockResolvedValue([]);
    mockStreams({ reports: { status: 'ready', data: [report({ formValues: { gate: 'Yes' } })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText(/no custom field on this den/i)).toBeInTheDocument();
    expect(screen.queryByText('gate')).not.toBeInTheDocument();
  });

  it('renders NO custom fields panel, and calls no schema API, when the report stored none', async () => {
    mockStreams({ reports: { status: 'ready', data: [report()] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('heading', { name: 'Custom fields' })).not.toBeInTheDocument();
    expect(listFormSchemas).not.toHaveBeenCalled();
  });

  it('ignores schemas placed on anything other than a KinTale', async () => {
    listFormSchemas.mockResolvedValue([
      { id: 'kf1', name: 'Household intake', appliesTo: 'KINFOLK', version: 1, updatedAt: null, updatedBy: null },
    ]);
    mockStreams({ reports: { status: 'ready', data: [report({ formValues: { gate: 'Yes' } })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByText(/no custom field on this den/i);
    expect(getFormSchema).not.toHaveBeenCalled();
  });

  it('surfaces a schema load failure fail-loud, never a silent empty panel', async () => {
    listFormSchemas.mockRejectedValue(new Error('permission-denied'));
    mockStreams({ reports: { status: 'ready', data: [report({ formValues: { gate: 'Yes' } })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByText(/custom fields failed to load: permission-denied/i)).toBeInTheDocument();
  });
});

/**
 * #1631: an unsent KinTale report draft had no Delete on any client. The
 * detail offers one on a deletable draft when the route wires `onDeleted`, asks
 * first, calls the server, and leaves.
 */
describe('KinTaleDetail: Delete draft (#1631)', () => {
  const draftRow = () => report({ status: 'DRAFT', sentAt: '', sentVia: '' });

  beforeEach(() => {
    deleteKinTaleReportDraft.mockReset().mockResolvedValue(undefined);
  });

  it('deletes an unsent draft after the confirm, then calls onDeleted', async () => {
    mockStreams({ reports: { status: 'ready', data: [draftRow()] } });
    const onDeleted = vi.fn();
    render(
      <ToastProvider>
        <KinTaleDetail kinTaleId="tale1" onDeleted={onDeleted} onClose={vi.fn()} />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Delete draft' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this draft?' });
    expect(within(dialog).getByText(/The Whitfields has not been sent/)).toBeInTheDocument();
    expect(deleteKinTaleReportDraft).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
    expect(deleteKinTaleReportDraft).toHaveBeenCalledWith('tale1');
    expect(await screen.findByText('Draft deleted.')).toBeInTheDocument();
  });

  it('keeps the dialog open and names the reason when the server refuses', async () => {
    deleteKinTaleReportDraft.mockRejectedValue(new Error('This KinTale has a send time, so the household may have it.'));
    mockStreams({ reports: { status: 'ready', data: [draftRow()] } });
    const onDeleted = vi.fn();
    render(
      <ToastProvider>
        <KinTaleDetail kinTaleId="tale1" onDeleted={onDeleted} onClose={vi.fn()} />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Delete draft' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/has a send time/)).toBeInTheDocument();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('offers no Delete on a sent KinTale', async () => {
    render(
      <ToastProvider>
        <KinTaleDetail kinTaleId="tale1" onDeleted={vi.fn()} onClose={vi.fn()} />
      </ToastProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });

  it('offers no Delete on an untriaged migration orphan', async () => {
    mockStreams({
      reports: { status: 'ready', data: [report({ status: 'DRAFT', sentAt: '', kinfolkId: '', sentVia: 'legacy_orphan' })] },
    });
    render(
      <ToastProvider>
        <KinTaleDetail kinTaleId="tale1" onDeleted={vi.fn()} onClose={vi.fn()} />
      </ToastProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });

  it('offers no Delete when onDeleted is not wired (no live no-op)', async () => {
    mockStreams({ reports: { status: 'ready', data: [draftRow()] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await screen.findByRole('heading', { level: 1, name: 'A great day at the park' });
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });
});

/**
 * #2461 ruling, 2026-11-20: an Auntie sees the full KinTale. The Reaction panel
 * shows her the loves (`getKinTaleReaction` is on her list) with no Love button
 * (`toggleKinTaleLove` is not). Delete on an unsent draft calls
 * `deleteKinTaleReportDraft`, the owner's, so it is not drawn for her. The
 * recap and Replies stay hers.
 */
describe('KinTaleDetail: an Auntie reads the loves, and gets no Love button and no Delete draft', () => {
  const draftRow = () => report({ status: 'DRAFT', sentAt: '', sentVia: '' });

  it('HAPPY: shows her how many people loved the KinTale', async () => {
    getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 3 });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onClose={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Reaction' })).toBeInTheDocument();
    expect(await screen.findByText('3 people loved this.')).toBeInTheDocument();
    expect(getKinTaleReaction).toHaveBeenCalledWith('tale1');
  });

  it('SAD: a KinTale nobody has loved says so for her', async () => {
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onClose={vi.fn()} />);
    expect(await screen.findByText('No reactions yet.')).toBeInTheDocument();
  });

  it('NEGATIVE: draws her no Love button, and never presses Love for her', async () => {
    getKinTaleReaction.mockResolvedValue({ loved: false, loveCount: 1 });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onClose={vi.fn()} />);
    expect(await screen.findByText('1 person loved this.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Love this|Loved/ })).toBeNull();
    expect(toggleKinTaleLove).not.toHaveBeenCalled();
  });

  it('ERROR: a failed read shows the failure with a Try again that reads again', async () => {
    getKinTaleReaction.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ loved: false, loveCount: 2 });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onClose={vi.fn()} />);
    expect(await screen.findByText(/Could not load: unavailable/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('2 people loved this.')).toBeInTheDocument();
    expect(getKinTaleReaction).toHaveBeenCalledTimes(2);
  });

  it('draws her no Delete draft on an unsent draft, and keeps Edit', async () => {
    mockStreams({ reports: { status: 'ready', data: [draftRow()] } });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onEdit={vi.fn()} onDeleted={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
    expect(deleteKinTaleReportDraft).not.toHaveBeenCalled();
  });

  it('keeps the Love button and Delete draft for the owner', async () => {
    mockStreams({ reports: { status: 'ready', data: [draftRow()] } });
    render(
      <ToastProvider>
        <KinTaleDetail kinTaleId="tale1" onEdit={vi.fn()} onDeleted={vi.fn()} onClose={vi.fn()} />
      </ToastProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Delete draft' })).toBeInTheDocument();
    // #2060: an unsent draft has no Reaction panel for anyone.
    expect(screen.queryByRole('heading', { name: 'Reaction' })).toBeNull();
  });

  it('keeps the Love button for the owner on a sent KinTale', async () => {
    render(
      <ToastProvider>
        <KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />
      </ToastProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Reaction' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Love this' })).toBeInTheDocument();
    await waitFor(() => expect(getKinTaleReaction).toHaveBeenCalledWith('tale1'));
  });
});

/**
 * #2461 ruling: an Auntie sees a KinTale's custom field answers. The labels come
 * from the KinTale form, which `listFormSchemas` gives her (and nothing else).
 */
describe('KinTaleDetail: an Auntie reads the custom field answers', () => {
  const KINTALE_FORM = { id: 's1', name: 'KinTale extras', appliesTo: 'KINTALE', version: 1, updatedAt: null, updatedBy: null };
  const schema = (): FormSchemaDetail => ({
    id: 's1',
    name: 'KinTale extras',
    description: null,
    appliesTo: 'KINTALE',
    version: 1,
    sections: [
      {
        title: 'Departure',
        description: null,
        fields: [
          {
            key: 'gate',
            label: 'Gate left latched?',
            type: 'text',
            required: false,
            helperText: null,
            placeholder: null,
            options: null,
            defaultValue: null,
            group: null,
          },
        ],
      },
    ],
  });

  it('HAPPY: shows her each stored answer under its label', async () => {
    listFormSchemas.mockResolvedValue([KINTALE_FORM]);
    getFormSchema.mockResolvedValue(schema());
    mockStreams({ reports: { status: 'ready', data: [report({ formValues: { gate: 'Yes' } })] } });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onClose={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Custom fields' })).toBeInTheDocument();
    expect(await screen.findByText('Gate left latched?')).toBeInTheDocument();
    expect(screen.getByText('Yes')).toBeInTheDocument();
    expect(getFormSchema).toHaveBeenCalledWith('s1');
  });

  it('SAD: a recap with no answers draws no panel and reads no form', async () => {
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onClose={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Replies' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Custom fields' })).toBeNull();
    expect(listFormSchemas).not.toHaveBeenCalled();
  });

  it('ERROR: a form that fails to load says so for her, with a Try again', async () => {
    listFormSchemas.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue([KINTALE_FORM]);
    getFormSchema.mockResolvedValue(schema());
    mockStreams({ reports: { status: 'ready', data: [report({ formValues: { gate: 'Yes' } })] } });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onClose={vi.fn()} />);
    expect(await screen.findByText(/Custom fields failed to load: unavailable/)).toBeInTheDocument();
    const panel = screen.getByRole('heading', { name: 'Custom fields' }).closest('section') ?? document.body;
    await userEvent.click(within(panel as HTMLElement).getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('Gate left latched?')).toBeInTheDocument();
  });

  it('keeps the panel for the owner', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ formValues: { gate: 'Yes' } })] } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Custom fields' })).toBeInTheDocument();
    await waitFor(() => expect(listFormSchemas).toHaveBeenCalled());
  });
});

/**
 * #1896 (walk 2026-11-10, test household T1): an unsent KinTale draft for a
 * visit with four Kin showed two chips as "Kin with no name on file" under
 * "Goes to". Kin 1 and Kin 2 were added by the household, so the draft stores
 * their card ids (#2350). Since #2839 the screen finds them by card id when
 * the household's cards confirm the link (the real check over T1's cards).
 */
describe('#1896 · a T1 draft names all four Kin under "Goes to"', () => {
  const t1Kin = (): Kin[] =>
    T1_RECORDS.map((r) => kinRow({ _id: r.id, kinfolkId: T1, name: T1_NAMES[r.id], species: String(r['species']) }));
  const t1Draft = (over: Partial<KinTaleEntry> = {}) =>
    report({
      kinfolkId: T1,
      kinIds: T1_VISIT_KIN_IDS,
      status: 'DRAFT',
      sentAt: '',
      sentVia: '',
      ...over,
    });
  const chips = () =>
    Array.from(document.querySelectorAll('.kintale-detail__kin-chip')).map((el) => el.textContent);
  it('names each Kin, two of them stored under card ids', async () => {
    cardLinks.current = t1CardLinks();
    mockStreams({ reports: { status: 'ready', data: [t1Draft()] }, kin: { status: 'ready', data: t1Kin() } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await waitFor(() => expect(chips()).toEqual(['Juniper (Dog)', 'Biscuit (Cat)', 'Pepper (Dog)', 'Mochi (Cat)']));
    expect(screen.queryByText('Kin with no name on file')).toBeNull();
  });
  it('names a card-id Kin on its ticked Moments too', async () => {
    cardLinks.current = t1CardLinks();
    const ticked = t1Draft({
      careTasks: {
        v: 1,
        stampedAt: '2026-07-16T16:00:00.000Z',
        stampedBy: 'save',
        templateId: 'tpl_walk',
        templateName: 'Dog Walk recap',
        source: 'template',
        checklistEnabled: true,
        items: [{ key: 'fed', text: 'Fed', scope: 'PER_PET', order: 0, conditions: [] }],
        done: [{ key: 'fed', kinId: 'card-k2', text: 'Fed', note: '' }],
      },
    } as Partial<KinTaleEntry>);
    mockStreams({ reports: { status: 'ready', data: [ticked] }, kin: { status: 'ready', data: t1Kin() } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    const moments = await screen.findByRole('list', { name: 'Moments ticked' });
    expect(moments).toHaveTextContent('Fed for Biscuit');
  });
  it("without a confirmed card link, shows the walk's symptom: two chips with no name", async () => {
    mockStreams({ reports: { status: 'ready', data: [t1Draft()] }, kin: { status: 'ready', data: t1Kin() } });
    render(<KinTaleDetail kinTaleId="tale1" onClose={vi.fn()} />);
    await waitFor(() =>
      expect(chips()).toEqual(['Kin with no name on file', 'Kin with no name on file', 'Pepper (Dog)', 'Mochi (Cat)']),
    );
  });
});
/**
 * A sent tale's text is changed by the owner or by whoever made it, as the
 * rules hold it. Edit is not drawn for an Auntie on a sent tale someone else
 * made; a draft keeps it for everyone (#2040, the visit's one draft).
 */
describe('KinTaleDetail: Edit on a sent tale follows who made it', () => {
  beforeEach(() => {
    authMock.state = { status: 'signedIn', user: { uid: 'auntie-1' } };
  });
  afterEach(() => {
    authMock.state = { status: 'loading' };
  });
  it('draws an Auntie no Edit on a sent tale the owner made', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ authorId: 'owner-1' })] } });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onEdit={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
  it('draws an Auntie no Edit on a sent tale with no author on record', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ authorId: '' })] } });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onEdit={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
  it('keeps Edit for an Auntie on a sent tale she made', async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ authorId: 'auntie-1' })] } });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onEdit={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
  it("keeps Edit for an Auntie on a draft someone else started", async () => {
    mockStreams({ reports: { status: 'ready', data: [report({ status: 'DRAFT', sentAt: '', sentVia: '', authorId: 'owner-1' })] } });
    render(<KinTaleDetail kinTaleId="tale1" isAuntie onEdit={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
  it("keeps Edit for the owner on an Auntie's sent tale", async () => {
    authMock.state = { status: 'signedIn', user: { uid: 'owner-1' } };
    mockStreams({ reports: { status: 'ready', data: [report({ authorId: 'auntie-1' })] } });
    render(
      <ToastProvider>
        <KinTaleDetail kinTaleId="tale1" onEdit={vi.fn()} onClose={vi.fn()} />
      </ToastProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
});
