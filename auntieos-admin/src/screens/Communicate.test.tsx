// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type RecentSend } from '../api/communicate';

// TZ pinned to a west-of-UTC zone so the AO-18 day-grouping assertions below
// are meaningful on any CI runner (the identical rationale in
// lib/communicateFormat.test.ts / Inbox.test.tsx). Restored afterAll for any
// sibling test file sharing this worker.
let originalTz: string | undefined;
beforeAll(() => {
  originalTz = process.env.TZ;
  process.env.TZ = 'America/Chicago';
});
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const { listRecentSends } = vi.hoisted(() => ({ listRecentSends: vi.fn() }));
vi.mock('../api/communicate', async (orig) => ({
  ...(await orig<typeof import('../api/communicate')>()),
  listRecentSends,
}));

// The Send outside the tribe panel (#1518) is mounted for real, not stubbed:
// its internals have their own file (ExternalSendPanel.test.tsx), but the
// screen test has to prove a send typed INTO THE MOUNTED PANEL reaches the
// callable, which a stub cannot. Same mock shape as that file.
const { sendExternalMessage, suppressExternalRecipient } = vi.hoisted(() => ({
  sendExternalMessage: vi.fn(),
  suppressExternalRecipient: vi.fn(),
}));
vi.mock('../api/externalSend', () => ({
  sendExternalMessage,
  suppressExternalRecipient,
}));

// Stubbed rather than exercised for real: CommunicateCompose has its own full
// test file (CommunicateCompose.test.tsx). This file only proves the WIRING,
// that "New broadcast" mounts it and its onClose returns to Recent, not its
// internals.
vi.mock('./CommunicateCompose', () => ({
  CommunicateCompose: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="compose-stub">
      <button type="button" onClick={onClose}>
        stub-close
      </button>
    </div>
  ),
}));

// Same stubbing rationale as CommunicateCompose above: CommunicatePersonalize
// has its own full test file (CommunicatePersonalize.test.tsx). This file
// only proves that "Personalize a message" mounts it and its onClose returns
// to Recent.
vi.mock('./CommunicatePersonalize', () => ({
  CommunicatePersonalize: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="personalize-stub">
      <button type="button" onClick={onClose}>
        stub-close-personalize
      </button>
    </div>
  ),
}));

// #1999: Saved drafts has its own file (CommunicateSavedDrafts.test.tsx). This
// stub proves the wiring: it is drawn for the owner, its row opens the draft
// in Personalize, and an Auntie never sees it.
vi.mock('./CommunicateSavedDrafts', () => ({
  CommunicateSavedDrafts: ({ onOpen, openDraftId }: { onOpen: (id: string) => void; openDraftId?: string }) => (
    <div data-testid="saved-drafts-stub" data-open={openDraftId ?? ''}>
      <button type="button" onClick={() => onOpen('gd-email')}>
        stub-open-saved
      </button>
    </div>
  ),
}));
import { Communicate } from './Communicate';
import { announceRecentSend } from '../lib/recentSendsSignal';

function send(over: Partial<RecentSend>): RecentSend {
  return {
    id: 's1',
    channel: 'email',
    recipientRedacted: 'j***@example.com',
    subject: 'Your visit recap',
    sentAtMs: Date.parse('2026-07-16T20:00:00.000Z'),
    counts: { delivered: 1, opened: 0, clicked: 0, bounced: 0, failed: 0 },
    lastEvent: 'delivered',
    ...over,
  };
}

beforeEach(() => {
  listRecentSends.mockReset();
  sendExternalMessage.mockReset();
  suppressExternalRecipient.mockReset();
});

/**
 * Renders Communicate. Recent is the right-hand panel the mock draws
 * (`ui-ideas/auntieos-communicate-2026-05-27.html`), mounted on every visit
 * beside whichever compose surface is up, so the sent-history assertions below
 * need no tab switch to reach it. The name stays: every test reads "render,
 * then look at Recent".
 */
function renderRecent() {
  render(<Communicate />);
}
async function withFixedToday(fixedNow: Date, run: () => Promise<void>): Promise<void> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(fixedNow);
  try {
    await run();
  } finally {
    vi.useRealTimers();
  }
}

describe('Communicate screen', () => {
  it('loads and renders a send row with channel, recipient, subject, and engagement summary', async () => {
    listRecentSends.mockResolvedValue([send({})]);
    renderRecent();
    expect(await screen.findByText('Email · j***@example.com')).toBeInTheDocument();
    expect(screen.getByText('Your visit recap')).toBeInTheDocument();
    expect(screen.getByText('1 delivered')).toBeInTheDocument();
  });

  it('lists broadcasts and Inbox replies, not only 1:1 sends (#1610)', async () => {
    listRecentSends.mockResolvedValue([
      send({
        id: 'broadcast_b1',
        kind: 'broadcast',
        channel: 'broadcast',
        recipientRedacted: 'All active kinfolk',
        subject: 'Holiday hours',
        recipientCount: 12,
        channels: ['email', 'sms'],
        counts: { delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 0 },
      }),
      send({
        id: 'reply_kf1',
        kind: 'reply',
        channel: 'message',
        recipientRedacted: 'Dre East',
        subject: null,
        preview: 'See you Tuesday',
        counts: { delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 0 },
      }),
    ]);
    renderRecent();
    expect(await screen.findByText('Broadcast · All active kinfolk')).toBeInTheDocument();
    expect(screen.getByText('12 kinfolk · Email, Text')).toBeInTheDocument();
    expect(screen.getByText('Inbox reply · Dre East')).toBeInTheDocument();
    expect(screen.getByText('See you Tuesday')).toBeInTheDocument();
    expect(screen.queryByText(/nothing sent yet/i)).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Inbox replies' }));
    expect(screen.getByText('Inbox reply · Dre East')).toBeInTheDocument();
    expect(screen.queryByText('Broadcast · All active kinfolk')).toBeNull();
  });
  it('shows an honest "no delivery report yet" summary when nothing has landed yet', async () => {
    listRecentSends.mockResolvedValue([
      send({ counts: { delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 0 } }),
    ]);
    renderRecent();
    expect(await screen.findByText('Sent · no delivery report yet')).toBeInTheDocument();
  });

  it('#2066: a send from this screen reloads Recent, so the new row shows without Reload', async () => {
    listRecentSends.mockResolvedValueOnce([]).mockResolvedValueOnce([send({ recipientRedacted: 'Dre East' })]);
    renderRecent();
    await waitFor(() => expect(listRecentSends).toHaveBeenCalledTimes(1));
    announceRecentSend();
    await waitFor(() => expect(listRecentSends).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Dre East/)).toBeInTheDocument();
  });

  it('omits the subject line entirely when the row has none (defensive read, no blank line)', async () => {
    listRecentSends.mockResolvedValue([send({ subject: null })]);
    renderRecent();
    await screen.findByText('Email · j***@example.com');
    expect(screen.queryByText('Your visit recap')).toBeNull();
  });

  it('falls back to an honest placeholder when recipientRedacted is blank (defensive read)', async () => {
    listRecentSends.mockResolvedValue([send({ recipientRedacted: '' })]);
    renderRecent();
    expect(await screen.findByText('Email · (recipient not on file)')).toBeInTheDocument();
  });

  it('surfaces a load failure naming the callable, never a false empty list', async () => {
    listRecentSends.mockRejectedValueOnce(new Error('permission-denied'));
    renderRecent();
    expect(await screen.findByText(/Could not load: permission-denied/)).toBeInTheDocument();
    expect(screen.queryByText(/nothing sent yet/i)).toBeNull();
  });

  it('retries the load on demand via AsyncRegion', async () => {
    listRecentSends.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([send({})]);
    renderRecent();
    await screen.findByText(/Could not load/i);
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('Email · j***@example.com')).toBeInTheDocument();
    expect(listRecentSends).toHaveBeenCalledTimes(2);
  });

  it('renders the proven-empty state only when the load is ready and genuinely empty', async () => {
    listRecentSends.mockResolvedValue([]);
    renderRecent();
    expect(await screen.findByText(/nothing sent yet/i)).toBeInTheDocument();
  });

  it('reloads the list via the Reload button', async () => {
    listRecentSends.mockResolvedValue([send({})]);
    renderRecent();
    await screen.findByText('Email · j***@example.com');
    await userEvent.click(screen.getByRole('button', { name: /^reload$/i }));
    expect(listRecentSends).toHaveBeenCalledTimes(2);
  });

  it('shows an "N failed" badge counting only failed sends, never during loading', async () => {
    listRecentSends.mockResolvedValue([
      send({ id: 's-failed', counts: { delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 1 } }),
      send({ id: 's-ok' }),
    ]);
    renderRecent();
    // Not present while loading (asyncScalar-style: a claim only once ready).
    expect(screen.queryByText('1 failed', { selector: '.communicate__badge' })).toBeNull();
    // Scoped to the badge selector: a per-row engagement summary can say
    // "1 failed" too (a different claim, about a different send), so this
    // must not match that text ambiguously.
    expect(await screen.findByText('1 failed', { selector: '.communicate__badge' })).toBeInTheDocument();
  });

  it('the Email filter tab shows only email sends, scoped by row container', async () => {
    listRecentSends.mockResolvedValue([
      send({ id: 's-email', channel: 'email', recipientRedacted: 'email-recipient@example.com' }),
      send({ id: 's-sms', channel: 'sms', recipientRedacted: '+1***5551212' }),
    ]);
    renderRecent();
    await screen.findByText('Email · email-recipient@example.com');
    expect(screen.getByText('Text · +1***5551212')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Email' }));
    expect(screen.getByText('Email · email-recipient@example.com')).toBeInTheDocument();
    expect(screen.queryByText('Text · +1***5551212')).toBeNull();
  });

  it('the All tab is selected by default and Email becomes selected on click', async () => {
    listRecentSends.mockResolvedValue([send({})]);
    renderRecent();
    await screen.findByText('Email · j***@example.com');
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Email' })).toHaveAttribute('aria-selected', 'false');

    await userEvent.click(screen.getByRole('tab', { name: 'Email' }));
    expect(screen.getByRole('tab', { name: 'Email' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows "Nothing matches this filter" rather than the top-level empty state when a filter empties the list', async () => {
    listRecentSends.mockResolvedValue([send({ channel: 'sms', recipientRedacted: '+1***5551212' })]);
    renderRecent();
    await screen.findByText('Text · +1***5551212');
    await userEvent.click(screen.getByRole('tab', { name: 'Email' }));
    expect(screen.getByText('Nothing matches this filter.')).toBeInTheDocument();
    expect(screen.queryByText(/nothing sent yet/i)).toBeNull();
  });

  it('groups a late-evening local send under its LOCAL day, not the UTC-next day a raw slice would give (AO-18)', async () => {
    await withFixedToday(new Date(2026, 6, 16, 12, 0, 0), async () => {
      // 2026-07-16 20:00 America/Chicago (CDT, UTC-5) round-trips to this UTC
      // instant, the same shape the send-path's timestamp would produce for
      // an 8pm-local send. A raw `new Date(ms).toISOString().slice(0, 10)`
      // would wrongly group it under 2026-07-17.
      listRecentSends.mockResolvedValue([send({ sentAtMs: Date.parse('2026-07-17T01:00:00.000Z') })]);
      renderRecent();
      expect(await screen.findByText('Today', { selector: '.communicate__day-header' })).toBeInTheDocument();
      expect(screen.queryByText('Tomorrow', { selector: '.communicate__day-header' })).toBeNull();
    });
  });

  it('shows the LOCAL clock time in the row, not the UTC hour', async () => {
    listRecentSends.mockResolvedValue([send({ sentAtMs: Date.parse('2026-07-17T01:00:00.000Z') })]);
    renderRecent();
    expect(await screen.findByText('20:00')).toBeInTheDocument();
  });

  it('groups two sends on different LOCAL days under separate headers, newest day first', async () => {
    await withFixedToday(new Date(2026, 6, 20, 12, 0, 0), async () => {
      listRecentSends.mockResolvedValue([
        send({
          id: 's-earlier',
          recipientRedacted: 'earlier@example.com',
          sentAtMs: Date.parse('2026-07-16T20:00:00.000Z'),
        }),
        send({
          id: 's-later',
          recipientRedacted: 'later@example.com',
          sentAtMs: Date.parse('2026-07-18T20:00:00.000Z'),
        }),
      ]);
      renderRecent();
      await screen.findByText('Email · later@example.com');
      // Both dates are >1 day from the fixed "today" (2026-07-20), so both
      // render as "Weekday, Mon DD" labels, never Today/Tomorrow/Yesterday,
      // newest first per groupSendsByDay.
      const headers = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
      expect(headers).toEqual(['Sat, Jul 18', 'Thu, Jul 16']);
    });
  });

  it('scopes the engagement-state pill to its own row (multiple rows, no cross-row leakage)', async () => {
    listRecentSends.mockResolvedValue([
      send({ id: 's-failed', recipientRedacted: 'a@example.com', counts: { delivered: 0, opened: 0, clicked: 0, bounced: 0, failed: 1 } }),
      send({ id: 's-delivered', recipientRedacted: 'b@example.com', counts: { delivered: 1, opened: 0, clicked: 0, bounced: 0, failed: 0 } }),
    ]);
    renderRecent();
    const failedRow = (await screen.findByText('Email · a@example.com')).closest('.communicate__row');
    const deliveredRow = screen.getByText('Email · b@example.com').closest('.communicate__row');
    expect(failedRow).not.toBeNull();
    expect(deliveredRow).not.toBeNull();
    expect(within(failedRow as HTMLElement).getByText('Failed')).toBeInTheDocument();
    expect(within(deliveredRow as HTMLElement).getByText('Delivered')).toBeInTheDocument();
  });

  /**
   * The #755 sweep: the screen is the mock's shape. One heading, a two-segment
   * switch, the compose surface in the left column, Recent in the right, on
   * every visit. Recent was a third tab before this; these pin that it is not.
   */
  describe('mode switching', () => {
    it('opens on Personalize, the Auntie voice generator, not on the sent-history list', () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      expect(screen.getByTestId('personalize-stub')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Personalize' })).toHaveAttribute('aria-selected', 'true');
    });
    it('offers exactly Personalize and Broadcast on the switch, in that order, and no Recent tab', () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      const modeSwitch = screen.getByRole('tablist', { name: 'Communicate mode' });
      expect(within(modeSwitch).getAllByRole('tab').map((t) => t.textContent)).toEqual([
        'Personalize',
        'Broadcast',
      ]);
      expect(screen.queryByRole('tab', { name: 'Recent' })).toBeNull();
    });
    it('draws the mock switch: a track, and the selected segment marked by aria-selected', () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      const modeSwitch = screen.getByRole('tablist', { name: 'Communicate mode' });
      expect(modeSwitch).toHaveClass('communicate__modes');
      expect(within(modeSwitch).getByRole('tab', { name: 'Personalize' })).toHaveClass('communicate__mode--active');
      expect(within(modeSwitch).getByRole('tab', { name: 'Broadcast' })).not.toHaveClass('communicate__mode--active');
    });
    it('mounts Recent beside the compose surface on the first render, in the right column', async () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      const recent = (await screen.findByRole('heading', { name: 'Recent' })).closest('section');
      expect(recent).toHaveClass('communicate__recent');
      expect(recent?.parentElement).toHaveClass('communicate__cols');
      expect(screen.getByTestId('personalize-stub').parentElement).toHaveClass('communicate__cols');
      expect(listRecentSends).toHaveBeenCalledTimes(1);
    });
    it('mounts Broadcast on its tab, unmounts Personalize, and keeps Recent up', async () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      await userEvent.click(screen.getByRole('tab', { name: 'Broadcast' }));
      expect(screen.getByTestId('compose-stub')).toBeInTheDocument();
      expect(screen.queryByTestId('personalize-stub')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Recent' })).toBeInTheDocument();
      // Switching a compose mode does not re-read the history; the panel
      // never left.
      expect(listRecentSends).toHaveBeenCalledTimes(1);
    });
    it('keeps the one heading, "Talk to your kinfolk", across both modes', async () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      expect(screen.getByText('Care Ops · Communicate')).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Talk to your kinfolk');
      await userEvent.click(screen.getByRole('tab', { name: 'Broadcast' }));
      expect(screen.getByText('Care Ops · Communicate')).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Talk to your kinfolk');
      expect(screen.queryByText(/many homes/)).toBeNull();
    });
    it('leads every Recent row with the channel dot the mock draws', async () => {
      listRecentSends.mockResolvedValue([send({ channel: 'email' }), send({ id: 's2', channel: 'sms' })]);
      render(<Communicate />);
      await screen.findByText('Email · j***@example.com');
      const dots = [...document.querySelectorAll('.communicate__row')].map((row) =>
        row.querySelector('.communicate__row-dot')?.getAttribute('data-channel'),
      );
      expect(dots).toEqual(['email', 'sms']);
    });
  });

  /**
   * #1518. The Kotlin web and the Android admin both carry the one-off send to
   * a non-kinfolk on this screen; the React port had the component and mounted
   * it nowhere. These prove the mount, not the panel: present on every visit,
   * collapsed until opened, placed between the compose surface and Recent, and
   * wired so that what is typed into it is what the callable receives.
   */
  describe('Send outside the tribe (#1518)', () => {
    /** The disclosure button DenPanel renders for a collapsible panel. */
    function toggle() {
      return screen.getByRole('button', { name: /send outside the tribe/i });
    }

    it('is mounted collapsed, with the heading the other two clients use', async () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      await screen.findByText(/nothing sent yet/i);
      // The state carrier, not visibility: DenPanel unmounts the content while
      // collapsed, and the aria-expanded attribute is what a reader announces.
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('heading', { name: 'Send outside the tribe' })).toBeInTheDocument();
      expect(screen.queryByRole('radiogroup', { name: 'Channel' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    });

    it('sits in the right column between the compose surface and Recent, in both modes', async () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      await screen.findByText(/nothing sent yet/i);
      const panel = document.querySelector('section.communicate__external');
      expect(panel).not.toBeNull();
      const recent = document.querySelector('section.communicate__recent');
      expect(recent).not.toBeNull();
      // DOM order is what grid auto-placement in column 2 follows, so the
      // order here IS the order on screen: surface, then the panel, then Recent.
      const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      expect(before(screen.getByTestId('personalize-stub'), panel!)).toBe(true);
      expect(before(panel!, recent!)).toBe(true);

      await userEvent.click(screen.getByRole('tab', { name: 'Broadcast' }));
      const panelAfter = document.querySelector('section.communicate__external');
      expect(panelAfter).not.toBeNull();
      expect(before(screen.getByTestId('compose-stub'), panelAfter!)).toBe(true);
      expect(before(panelAfter!, document.querySelector('section.communicate__recent')!)).toBe(true);
    });

    it('expands on its heading and shows the form', async () => {
      listRecentSends.mockResolvedValue([]);
      render(<Communicate />);
      await screen.findByText(/nothing sent yet/i);
      await userEvent.click(toggle());
      expect(toggle()).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('radiogroup', { name: 'Channel' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Email' })).toBeChecked();
      expect(screen.getByLabelText(/^email address$/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    });

    it('sends an email typed into the mounted panel through sendExternalMessage', async () => {
      listRecentSends.mockResolvedValue([]);
      sendExternalMessage.mockResolvedValue({
        ok: true,
        channel: 'email',
        providerMessageId: 'p1',
        recipientRedacted: 'p***@hanasamku.com',
      });
      render(<Communicate />);
      await screen.findByText(/nothing sent yet/i);
      await userEvent.click(toggle());
      await userEvent.type(screen.getByLabelText(/^email address$/i), 'pawsome@hanasamku.com');
      await userEvent.type(screen.getByLabelText(/^subject$/i), 'Your towel');
      await userEvent.type(screen.getByLabelText(/^message$/i), 'You left a towel at the den.');
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(sendExternalMessage).toHaveBeenCalledTimes(1));
      expect(sendExternalMessage).toHaveBeenCalledWith({
        channel: 'email',
        to: 'pawsome@hanasamku.com',
        subject: 'Your towel',
        body: 'You left a towel at the den.',
        transactional: true,
        // Ruling 2026-12-03: a send outside the tribe teaches no voice until
        // the owner ticks one.
        trainsVoices: [],
      });
      expect(await screen.findByText(/Sent to p\*\*\*@hanasamku\.com\./)).toBeInTheDocument();
    });

    it('sends a text with the channel the operator picked, not the default', async () => {
      listRecentSends.mockResolvedValue([]);
      sendExternalMessage.mockResolvedValue({
        ok: true,
        channel: 'sms',
        providerMessageId: null,
        recipientRedacted: '+1******4567',
      });
      render(<Communicate />);
      await screen.findByText(/nothing sent yet/i);
      await userEvent.click(toggle());
      await userEvent.click(screen.getByRole('radio', { name: 'Text' }));
      await userEvent.type(screen.getByLabelText(/^phone number$/i), '+15551234567');
      await userEvent.type(screen.getByLabelText(/^message$/i), 'Running ten minutes late.');
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(sendExternalMessage).toHaveBeenCalledTimes(1));
      expect(sendExternalMessage).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 'sms', to: '+15551234567', body: 'Running ten minutes late.' }),
      );
      expect(suppressExternalRecipient).not.toHaveBeenCalled();
    });
  });
});

/**
 * #2444: the owner's sends are not drawn for an Auntie. Broadcast, Send
 * outside the tribe and Recent each call something the server refuses her
 * (`broadcastMessage`, `sendExternalMessage`, `listRecentSends`), so she gets
 * the one surface she can finish a send on, told who she is.
 */
describe('#2444 Communicate for an Auntie', () => {
  it('draws no mode switch, no Send outside the tribe and no Recent, and reads nothing she is refused', () => {
    listRecentSends.mockResolvedValue([]);
    render(<Communicate isAuntie />);
    expect(screen.queryByRole('tablist', { name: 'Communicate mode' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Broadcast' })).toBeNull();
    expect(screen.queryByTestId('compose-stub')).toBeNull();
    expect(screen.queryByText('Send outside the tribe')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Recent' })).toBeNull();
    expect(listRecentSends).not.toHaveBeenCalled();
    // #1999: Saved drafts are the owner's Email, Text and Push drafts.
    expect(screen.queryByTestId('saved-drafts-stub')).toBeNull();
    expect(screen.getByTestId('personalize-stub')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Talk to your kinfolk');
  });

  it('keeps all of it for the owner', async () => {
    listRecentSends.mockResolvedValue([]);
    render(<Communicate />);
    expect(screen.getByRole('tablist', { name: 'Communicate mode' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Broadcast' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recent' })).toBeInTheDocument();
    await waitFor(() => expect(listRecentSends).toHaveBeenCalledTimes(1));
  });
});
/** #1999 (ruling 2026-12-01): Email, Text and Push drafts are listed in Communicate. */
describe('#1999 Saved drafts in Communicate', () => {
  it('is drawn for the owner and marks the open draft', () => {
    listRecentSends.mockResolvedValue([]);
    render(<Communicate draftId="gd-email" />);
    expect(screen.getByTestId('saved-drafts-stub')).toHaveAttribute('data-open', 'gd-email');
  });
  it('opens a saved draft in Personalize, from the Broadcast tab too', async () => {
    const user = userEvent.setup();
    listRecentSends.mockResolvedValue([]);
    const onOpenDraft = vi.fn();
    render(<Communicate onOpenDraft={onOpenDraft} />);
    await user.click(screen.getByRole('tab', { name: 'Broadcast' }));
    expect(screen.getByTestId('compose-stub')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'stub-open-saved' }));
    expect(onOpenDraft).toHaveBeenCalledWith('gd-email');
    expect(screen.getByTestId('personalize-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('compose-stub')).toBeNull();
  });
});
