// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type Async } from '../lib/async';
import { type Kinfolk } from '../api/directory';
import { type GenerateDraftResult } from '../api/communicateGenerate';

const { useCollection, useDocById } = vi.hoisted(() => ({ useCollection: vi.fn(), useDocById: vi.fn() }));
vi.mock('../lib/firestore', () => ({ useCollection, useDocById }));
const { publishGeneratedDraft, deleteGeneratedDraft } = vi.hoisted(() => ({
  publishGeneratedDraft: vi.fn(),
  deleteGeneratedDraft: vi.fn(),
}));
vi.mock('../api/kinTaleDraftActions', () => ({ publishGeneratedDraft, deleteGeneratedDraft }));

const { generateDraft } = vi.hoisted(() => ({ generateDraft: vi.fn() }));
vi.mock('../api/communicateGenerate', async (orig) => ({
  ...(await orig<typeof import('../api/communicateGenerate')>()),
  generateDraft,
}));

const { approveGeneratedDraft } = vi.hoisted(() => ({ approveGeneratedDraft: vi.fn() }));
vi.mock('../api/communicateApprove', async (orig) => ({
  ...(await orig<typeof import('../api/communicateApprove')>()),
  approveGeneratedDraft,
}));

const { sendExternalMessage } = vi.hoisted(() => ({ sendExternalMessage: vi.fn() }));
vi.mock('../api/externalSend', () => ({ sendExternalMessage, suppressExternalRecipient: vi.fn() }));
// #2428: an Email or Text draft is approved and sent by one server call.
const { sendGeneratedDraft } = vi.hoisted(() => ({ sendGeneratedDraft: vi.fn() }));
vi.mock('../api/draftSend', () => ({ sendGeneratedDraft }));
// #2061: only the wire is stubbed; the sentences are the real ones.
const { sendHouseholdPush } = vi.hoisted(() => ({ sendHouseholdPush: vi.fn() }));
vi.mock('../api/householdPush', async (orig) => ({
  ...(await orig<typeof import('../api/householdPush')>()),
  sendHouseholdPush,
}));
// #2316: the Text confirm asks the server whether the household has a MyTribe
// account. Only the wire is stubbed; the hook and the words are the real ones.
const { previewVisitNotification } = vi.hoisted(() => ({ previewVisitNotification: vi.fn() }));
vi.mock('../api/visitNoticePreview', () => ({ previewVisitNotification }));

// Stubbed rather than exercised: RecipientContextPanel has its own full test
// file. This file proves only the WIRING, that the panel is mounted for the
// message types that address a household and carries the resolved id.
// #2440: the screen reads the business's zone for a sent draft's date; the hook reads settings over the network.
vi.mock('../lib/useBusinessZone', () => ({ useBusinessZone: () => 'America/Chicago' }));
vi.mock('../components/RecipientContextPanel', () => ({
  RecipientContextPanel: ({ kinfolkId }: { kinfolkId: string }) => (
    <div data-testid="context-stub" data-kinfolk-id={kinfolkId} />
  ),
}));
import { CommunicatePersonalize } from './CommunicatePersonalize';

// NOTE: mocks reset inside `setup()`, called at the top of EACH test body rather
// than from a shared `beforeEach`. Same deviation `api/invoicesWrite.test.ts`
// documents: resetting a hoisted mock of a `vi.mock`'d local module from a
// `beforeEach`, in a test that both configures a rejection and awaits it, makes
// Vitest misreport the caught rejection as an unhandled error.

function kinfolkRow(over: Partial<Kinfolk>): Kinfolk {
  return {
    _id: 'kf1',
    firstName: 'Dana',
    lastName: 'Halbrook',
    phoneNumber: '+15125551234',
    email: 'dana@example.com',
    profilePictureUrl: '',
    status: 'active',
    joinDate: '2026-01-01',
    ...over,
  };
}

function draftResult(over: Partial<GenerateDraftResult> = {}): GenerateDraftResult {
  return {
    generated_copy: 'Nova had the best day at the park today.',
    generated_title: 'Nova at the park',
    voice: 'auntie',
    communication_type: 'visit_report',
    kinfolk_name: 'Dana Halbrook',
    kinfolk_id: 'kf1',
    draft_id: 'd1',
    model: 'claude-sonnet-4-5',
    draftWriteFailed: false,
    warnings: [],
    ...over,
  };
}

const ROWS: Kinfolk[] = [
  kinfolkRow({}),
  kinfolkRow({ _id: 'kf2', firstName: 'Dana', lastName: 'Zamora', email: 'dz@example.com' }),
];

function setup(rows: Async<Kinfolk[]> = { status: 'ready', data: ROWS }) {
  useCollection.mockReset();
  generateDraft.mockReset();
  approveGeneratedDraft.mockReset();
  sendExternalMessage.mockReset();
  sendGeneratedDraft.mockReset().mockResolvedValue({ outcome: 'sent', auditWarning: null });
  publishGeneratedDraft.mockReset().mockResolvedValue({ ok: true, reportId: 'r1', alreadyPublished: false });
  deleteGeneratedDraft.mockReset().mockResolvedValue(undefined);
  useDocById.mockReset().mockReturnValue({ status: 'ready', data: null });
  previewVisitNotification.mockReset().mockResolvedValue({ willNotify: true, reason: null });
  useCollection.mockReturnValue(rows);
  approveGeneratedDraft.mockResolvedValue({ ok: true, auditWarning: null, providerId: null, delivered: false });
  return userEvent.setup();
}

/** Opens the typeahead, searches, and picks the named household. */
async function pickRecipient(user: ReturnType<typeof userEvent.setup>, query: string, name: string) {
  await user.click(screen.getByRole('button', { name: /choose|change/i }));
  await user.type(screen.getByLabelText(/search kinfolk/i), query);
  await user.click(screen.getByRole('button', { name: new RegExp(name) }));
}

async function generate(user: ReturnType<typeof userEvent.setup>, notes = 'Nova ate every bite.') {
  await user.type(screen.getByLabelText(/^notes$/i), notes);
  await user.click(screen.getByRole('button', { name: 'Generate draft' }));
}

describe('the composer form', () => {
  it('opens on KinTale, the archive default, unchanged by the wider chip set', () => {
    setup();
    render(<CommunicatePersonalize />);
    expect(screen.getByRole('radio', { name: 'KinTale' })).toBeChecked();
  });

  it('offers all seven message types, in the operator’s order', () => {
    setup();
    render(<CommunicatePersonalize />);
    const chips = screen
      .getAllByRole('radio')
      .filter((r) => r.getAttribute('name') === 'personalizeMessageType');
    expect(chips.map((c) => c.closest('label')?.textContent?.trim())).toEqual([
      'Email',
      'SMS',
      'Push',
      'Social',
      'Blog',
      'General',
      'KinTale',
    ]);
  });

  it('sends the exact wire value for a type the composer could not previously reach', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'push' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'Push' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);

    await waitFor(() => expect(generateDraft).toHaveBeenCalled());
    expect(generateDraft.mock.calls[0]?.[0]?.communication_type).toBe('push');
    // A push has no title slot, so no second model call is bought for it.
    expect('want_title' in (generateDraft.mock.calls[0]?.[0] ?? {})).toBe(false);
  });

  it('asks for a title on a KinTale, which is what TITLE_INSTRUCTION was written for', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult());
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);

    await waitFor(() => expect(generateDraft).toHaveBeenCalled());
    expect(generateDraft.mock.calls[0]?.[0]?.want_title).toBe(true);
  });

  it('opens on Warm and Medium', () => {
    setup();
    render(<CommunicatePersonalize />);
    expect(screen.getByRole('radio', { name: 'Warm' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Medium' })).toBeChecked();
  });

  it('offers the archive tone and length sets', () => {
    setup();
    render(<CommunicatePersonalize />);
    for (const label of ['Warm', 'Cheerful', 'Professional', 'Playful', 'Short', 'Medium', 'Long']) {
      expect(screen.getByRole('radio', { name: label })).toBeInTheDocument();
    }
  });

  it('hides the recipient picker for a Blog post, which addresses nobody', async () => {
    const user = setup();
    render(<CommunicatePersonalize />);
    expect(screen.getByText('Recipient')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Blog' }));
    expect(screen.queryByText('Recipient')).not.toBeInTheDocument();
    // Social addresses nobody either.
    await user.click(screen.getByRole('radio', { name: 'Social' }));
    expect(screen.queryByText('Recipient')).not.toBeInTheDocument();
  });
});

describe('the recipient typeahead', () => {
  it('resolves a real kinfolk id, and sends it, so the server never fuzzy-matches a name', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult());
    render(<CommunicatePersonalize />);

    await pickRecipient(user, 'Zamora', 'Dana Zamora');
    await generate(user);

    await waitFor(() => expect(generateDraft).toHaveBeenCalled());
    expect(generateDraft.mock.calls[0]?.[0]?.kinfolk_id).toBe('kf2');
    expect(generateDraft.mock.calls[0]?.[0]?.recipient).toBe('Dana Zamora');
  });

  it('distinguishes two households that share a first name, which a name match could not', async () => {
    const user = setup();
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('button', { name: /choose/i }));
    await user.type(screen.getByLabelText(/search kinfolk/i), 'Dana');
    expect(screen.getByRole('button', { name: /Dana Halbrook/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dana Zamora/ })).toBeInTheDocument();
  });

  it('says so plainly when a search matches nobody, instead of falling back to everybody', async () => {
    const user = setup();
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('button', { name: /choose/i }));
    await user.type(screen.getByLabelText(/search kinfolk/i), 'Nobody');
    expect(screen.getByText(/no kinfolk match/i)).toBeInTheDocument();
  });

  it('offers no free-text entry, so an unresolved name can never be sent', () => {
    setup();
    render(<CommunicatePersonalize />);
    expect(screen.queryByLabelText(/recipient name/i)).not.toBeInTheDocument();
  });
});

describe('generate', () => {
  it('asks for notes before anything else, and makes no call', async () => {
    const user = setup();
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('button', { name: 'Generate draft' }));
    expect(await screen.findByText('Add a few notes first so Auntie has something to write about.')).toBeInTheDocument();
    expect(generateDraft).not.toHaveBeenCalled();
  });

  it('asks for a recipient once notes exist, and makes no call', async () => {
    const user = setup();
    render(<CommunicatePersonalize />);
    await generate(user);
    expect(await screen.findByText('Pick a recipient for this message type first.')).toBeInTheDocument();
    expect(generateDraft).not.toHaveBeenCalled();
  });

  it('#2062: brings the new draft into view and puts the cursor in it', async () => {
    const original = Element.prototype.scrollIntoView;
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      const user = setup();
      generateDraft.mockResolvedValue(draftResult());
      render(<CommunicatePersonalize />);
      await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
      expect(scrolled).toHaveLength(0);
      await generate(user);
      const editor = await screen.findByLabelText(/edit before approving/i);
      await waitFor(() => expect(scrolled.some((el) => el.querySelector('.personalize__draft') !== null)).toBe(true));
      expect(editor).toHaveFocus();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('carries the tone and length chips as tone_hint and max_length', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult());
    render(<CommunicatePersonalize />);

    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await user.click(screen.getByRole('radio', { name: 'Playful' }));
    await user.click(screen.getByRole('radio', { name: 'Short' }));
    await generate(user);

    await waitFor(() => expect(generateDraft).toHaveBeenCalled());
    expect(generateDraft.mock.calls[0]?.[0]?.tone_hint).toBe('playful');
    expect(generateDraft.mock.calls[0]?.[0]?.max_length).toBe('short');
  });

  it('puts the copy in an editable box, not a read-only preview', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult());
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);

    const box = await screen.findByLabelText(/edit before approving/i);
    expect(box).toBeInstanceOf(HTMLTextAreaElement);
    expect(box).not.toHaveAttribute('readonly');
  });

  it('says the draft was not saved when the server says so, rather than letting the operator lose it', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(
      draftResult({ draft_id: null, draftWriteFailed: true, warnings: ['Draft write failed: quota'] }),
    );
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);

    expect(await screen.findByText(/Draft write failed: quota/)).toBeInTheDocument();
  });

  it('surfaces a generate failure in the server’s own words', async () => {
    const user = setup();
    generateDraft.mockImplementation(() => Promise.reject(new Error('generate_rate_limit_exceeded')));
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    expect(await screen.findByText('generate_rate_limit_exceeded')).toBeInTheDocument();
  });
});

describe('approve', () => {
  // A General note: a type that approves without sending, so these cases test
  // the approve path itself. A KinTale sends (#1563) and has its own cases.
  async function draftReady(user: ReturnType<typeof userEvent.setup>, over: Partial<GenerateDraftResult> = {}) {
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'general', ...over }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'General' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
  }

  it('promotes the draft through the ordered approve, passing the edited copy', async () => {
    const user = setup();
    await draftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve draft' }));

    await waitFor(() => expect(approveGeneratedDraft).toHaveBeenCalled());
    const args = approveGeneratedDraft.mock.calls[0]?.[0];
    expect(args?.draftId).toBe('d1');
    expect(args?.kinfolkId).toBe('kf1');
    expect(args?.editedCopy).toBe('Nova had the best day at the park today.');
  });

  it('sends nothing for a General note, which has no single destination', async () => {
    const user = setup();
    await draftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve draft' }));
    await waitFor(() => expect(approveGeneratedDraft).toHaveBeenCalled());
    expect(approveGeneratedDraft.mock.calls[0]?.[0]?.deliver).toBeUndefined();
    expect(publishGeneratedDraft).not.toHaveBeenCalled();
  });
  it('#1563: sends a KinTale to the household through publishGeneratedDraft, after a confirm', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult());
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    const box = await screen.findByLabelText(/edit before approving/i);
    await user.type(box, ' Edited.');
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText(/cannot be called back/i)).toBeInTheDocument();
    expect(publishGeneratedDraft).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(publishGeneratedDraft).toHaveBeenCalledTimes(1));
    expect(publishGeneratedDraft).toHaveBeenCalledWith({
      draftId: 'd1',
      bodyCopy: 'Nova had the best day at the park today. Edited.',
      title: 'Nova at the park',
      trainsVoices: ['auntie'],
    });
    // The server writes the approve; no client-side approve write runs first.
    expect(approveGeneratedDraft).not.toHaveBeenCalled();
    expect(await screen.findByText(/Sent to Dana Halbrook/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
  });
  it('#1563: reports a failed KinTale send and leaves the send button live', async () => {
    const user = setup();
    publishGeneratedDraft.mockImplementation(() =>
      Promise.reject(new Error('The household this draft is addressed to no longer exists.')),
    );
    generateDraft.mockResolvedValue(draftResult());
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText(/no longer exists/)).toBeInTheDocument();
    expect(screen.queryByText(/Sent to/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve and send' })).toBeEnabled();
  });

  it('confirms before a deliverable send, because it reaches a real household and is not undoable', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'email' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'Email' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await user.type(screen.getByLabelText(/^subject$/i), 'Nova at the park');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);

    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText(/cannot be called back/i)).toBeInTheDocument();
    expect(sendGeneratedDraft).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(sendGeneratedDraft).toHaveBeenCalledTimes(1));
    // #2428: the server approves and sends. The screen names the draft and the
    // household and hands over no address; it makes no approve write of its own
    // and never calls the external send, which knows nothing of the draft.
    expect(sendGeneratedDraft).toHaveBeenCalledWith({
      draftId: 'd1',
      kinfolkId: 'kf1',
      body: 'Nova had the best day at the park today.',
      subject: 'Nova at the park',
      trainsVoices: ['auntie'],
    });
    expect(approveGeneratedDraft).not.toHaveBeenCalled();
    expect(sendExternalMessage).not.toHaveBeenCalled();
  });

  it('#2408: the confirm for a Text shows the short text the household gets, and the whole draft is still what is sent on', async () => {
    const user = setup();
    const long =
      'Nova had the best day at the park today. She met two new friends by the pond, shared her ball without a fuss, ' +
      'and slept the whole way home. Her water bowl is topped up and the back gate is latched. See you on Friday morning.';
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'sms', generated_copy: long }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'SMS' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    const shown = await screen.findByTestId('confirm-text-as-sent');
    expect(shown.textContent).toMatch(/^Text: Nova had the best day at the park today\./);
    expect(shown.textContent).toMatch(/\.\.\. More in MyTribe: \(link\)$/);
    expect(shown.textContent).not.toContain('See you on Friday morning');
    expect(shown.textContent!.length).toBeLessThanOrEqual('Text: '.length + 200 + ' More in MyTribe: (link)'.length);
    expect(screen.getByText(/Text, kept short, with a link to MyTribe/)).toBeInTheDocument();
    expect(screen.queryByText('Message:')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(sendGeneratedDraft).toHaveBeenCalledTimes(1));
    // The server gets the whole message: it writes it to the notifications list and cuts the text itself.
    expect(sendGeneratedDraft.mock.calls[0]![0]).toMatchObject({ draftId: 'd1', kinfolkId: 'kf1', body: long });
    // It asked about the household the send names.
    expect(previewVisitNotification).toHaveBeenCalledWith('kf1');
  });
  it('#2316: a household with no MyTribe account is shown the whole message, with no cut and no link', async () => {
    const user = setup();
    previewVisitNotification.mockResolvedValue({ willNotify: false, reason: 'household_has_no_portal_account' });
    const long =
      'Nova had the best day at the park today.\nShe met two new friends by the pond, shared her ball without a fuss, ' +
      'and slept the whole way home. Her water bowl is topped up and the back gate is latched. See you on Friday morning.';
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'sms', generated_copy: long }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'SMS' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText(/the whole message, because they have no MyTribe account/)).toBeInTheDocument();
    const shown = screen.getByTestId('confirm-text-as-sent');
    expect(shown.textContent).toBe(`Text: ${long}`);
    expect(screen.queryByText(/More in MyTribe/)).toBeNull();
    expect(screen.queryByText(/kept short/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(sendGeneratedDraft).toHaveBeenCalledTimes(1));
    expect(sendGeneratedDraft.mock.calls[0]![0]).toMatchObject({ kinfolkId: 'kf1', body: long });
  });
  it('#2316: a whole message too long for one text is shown as the texts it goes as', async () => {
    const user = setup();
    previewVisitNotification.mockResolvedValue({ willNotify: false, reason: 'household_has_no_portal_account' });
    const long = `${'Nova ran and ran. '.repeat(120)}The end.`;
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'sms', generated_copy: long }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'SMS' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText(/Text, sent as 2 texts:/)).toBeInTheDocument();
    const parts = screen.getAllByTestId('confirm-text-part');
    expect(parts).toHaveLength(2);
    expect(parts[0]!.textContent).toMatch(/^1 of 2: Nova ran and ran\./);
    expect(parts[1]!.textContent).toMatch(/^2 of 2: .*The end\.$/);
  });
  it('#2316: a household whose account is switched off from notices still has one, so its text stays short', async () => {
    const user = setup();
    previewVisitNotification.mockResolvedValue({ willNotify: false, reason: 'household_notices_off' });
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'sms' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'SMS' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText(/Text, kept short, with a link to MyTribe/)).toBeInTheDocument();
    expect(screen.getByTestId('confirm-text-as-sent').textContent).toMatch(/More in MyTribe: \(link\)$/);
  });
  it('#2316: while the account is being checked, and when it cannot be, the confirm claims neither text', async () => {
    const user = setup();
    let fail: (e: Error) => void = () => {};
    previewVisitNotification.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'sms' }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'SMS' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText(/Checking whether they have a MyTribe account/)).toBeInTheDocument();
    expect(screen.queryByText(/More in MyTribe/)).toBeNull();
    expect(screen.queryByText(/kept short/)).toBeNull();
    await act(async () => fail(new Error('unavailable')));
    expect(await screen.findByText(/Their MyTribe account could not be checked/)).toBeInTheDocument();
    expect(screen.queryByText(/More in MyTribe/)).toBeNull();
    expect(screen.getByText('Message:')).toBeInTheDocument();
    // The send is not held back by the check.
    expect(screen.getByRole('button', { name: 'Send now' })).toBeEnabled();
    warn.mockRestore();
  });
  it('#2408: the confirm for an Email still shows the whole message', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'email' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'Email' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await user.type(screen.getByLabelText(/^subject$/i), 'Nova at the park');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText('Message:')).toBeInTheDocument();
    expect(screen.queryByTestId('confirm-text-as-sent')).toBeNull();
    expect(screen.queryByText(/More in MyTribe/)).toBeNull();
  });
  it('#1592: a delivered approve says it was sent, never the provider message id', async () => {
    const user = setup();
    sendGeneratedDraft.mockResolvedValue({ outcome: 'sent', auditWarning: null, providerMessageId: 'SG.msg-123' });
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'email' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'Email' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await user.type(screen.getByLabelText(/^subject$/i), 'Nova at the park');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText(/^Sent by (email|text)\./)).toBeInTheDocument();
    expect(screen.queryByText(/SG\.msg-123/)).toBeNull();
    expect(screen.queryByText(/Provider id/)).toBeNull();
  });

  it('refuses to approve a draft the server never saved', async () => {
    const user = setup();
    await draftReady(user, { draft_id: null, draftWriteFailed: true, warnings: [] });
    await user.click(screen.getByRole('button', { name: 'Approve draft' }));
    expect(
      await screen.findByText('This draft was not saved, so there is nothing to approve. Regenerate and try again.'),
    ).toBeInTheDocument();
    expect(approveGeneratedDraft).not.toHaveBeenCalled();
  });

  it('refuses an email with no subject, before the send would', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'email', generated_title: '' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'Email' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);

    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText('Email needs a subject.')).toBeInTheDocument();
    expect(approveGeneratedDraft).not.toHaveBeenCalled();
  });

  it('reports an approve failure and never claims the draft was promoted', async () => {
    const user = setup();
    approveGeneratedDraft.mockImplementation(() =>
      Promise.reject(new Error('Approve failed, the draft was not promoted: PERMISSION_DENIED')),
    );
    await draftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve draft' }));

    expect(await screen.findByText(/the draft was not promoted/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Draft approved$/i)).not.toBeInTheDocument();
  });

  it('says the draft is approved but the audit entry is missing, rather than hiding one or the other', async () => {
    const user = setup();
    approveGeneratedDraft.mockResolvedValue({
      ok: true,
      auditWarning: 'audit chain busy',
      providerId: null,
      delivered: false,
    });
    await draftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve draft' }));

    expect(await screen.findByText(/audit chain busy/)).toBeInTheDocument();
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  /**
   * The #755 sweep, against `ui-ideas/auntieos-communicate-2026-05-27.html`:
   * the generator wears the purple-to-pink `.gen` wash, and the draft sits in
   * the purple `.draft` card with a "needs approval" capsule that leaves once
   * the draft is approved.
   */
  it('paints the generator as Auntie AI and the draft as a purple card that needs approval', async () => {
    const user = setup();
    await draftReady(user);
    expect(screen.getByRole('button', { name: 'Regenerate' })).toHaveClass('personalize__generate');
    const draft = screen.getByRole('heading', { name: 'Auntie AI draft' }).closest('section');
    expect(draft).toHaveClass('den-panel', 'personalize__draft');
    const pill = within(draft as HTMLElement).getByText('needs approval');
    expect(pill).toHaveClass('den-statuspill');
    expect(pill).toHaveAttribute('data-tone', 'purple');

    await user.click(screen.getByRole('button', { name: 'Approve draft' }));
    await screen.findByText('Saved');
    expect(within(draft as HTMLElement).queryByText('needs approval')).toBeNull();
  });

  it('keeps the whole surface in the left column of the Communicate grid', async () => {
    const user = setup();
    await draftReady(user);
    const main = screen.getByRole('heading', { name: 'Personalize' }).closest('.communicate__main');
    expect(main).not.toBeNull();
    expect(main?.contains(screen.getByRole('heading', { name: 'Auntie AI draft' }))).toBe(true);
  });
});
describe('the recipient context panel', () => {
  it('is mounted for a message type that addresses a household', () => {
    setup();
    render(<CommunicatePersonalize />);
    expect(screen.getByTestId('context-stub')).toBeInTheDocument();
  });
  it('hands it the resolved kinfolk id once one is picked', async () => {
    const user = setup();
    render(<CommunicatePersonalize />);
    expect(screen.getByTestId('context-stub')).toHaveAttribute('data-kinfolk-id', '');
    await pickRecipient(user, 'Zamora', 'Dana Zamora');
    expect(screen.getByTestId('context-stub')).toHaveAttribute('data-kinfolk-id', 'kf2');
  });
  it('is not mounted for a Blog post, which addresses nobody and has no dossier to read', async () => {
    const user = setup();
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'Blog' }));
    expect(screen.queryByTestId('context-stub')).toBeNull();
  });
});

/**
 * #1563: every stored draft was stranded. KinTales > Drafts opened them in a
 * report screen that could not find them, and Home's "Review and send tales"
 * opened this form blank. `draftId` is the way in: it loads one
 * `generated_drafts` doc, whichever writer's spelling it carries.
 */
describe('#1563 opening a stored draft', () => {
  /** A May-era n8n draft, camelCase and `pending`, like the walk's five. */
  const MIGRATED = {
    _id: 'gd1',
    status: 'pending',
    communicationType: 'visit_report',
    kinfolkId: 'kf1',
    kinfolkName: 'Dana Halbrook',
    generatedCopy: 'Biscuit chased every leaf in the yard.',
    createdOn: '2026-05-23T22:23:00.000Z',
  };

  function stored(row: Record<string, unknown> | null) {
    useDocById.mockImplementation((path: string, id: string | null) =>
      path === 'generated_drafts' && id === 'gd1' ? { status: 'ready', data: row } : { status: 'ready', data: null },
    );
  }

  it('reads the draft by its id, not out of Home’s capped stream', () => {
    setup();
    stored(MIGRATED);
    render(<CommunicatePersonalize draftId="gd1" />);
    expect(useDocById).toHaveBeenCalledWith('generated_drafts', 'gd1');
  });

  it('loads the household, the type and the copy, ready to edit and send', async () => {
    const user = setup();
    stored(MIGRATED);
    render(<CommunicatePersonalize draftId="gd1" />);
    const box = await screen.findByLabelText(/edit before approving/i);
    expect(box).toHaveValue('Biscuit chased every leaf in the yard.');
    expect(screen.getByRole('radio', { name: 'KinTale' })).toBeChecked();
    expect(screen.getByText('Dana Halbrook', { selector: '.personalize__recipient-name' })).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'Biscuit chased every leaf.');
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(publishGeneratedDraft).toHaveBeenCalledTimes(1));
    expect(publishGeneratedDraft.mock.calls[0]?.[0]).toMatchObject({ draftId: 'gd1', bodyCopy: 'Biscuit chased every leaf.' });
    expect(await screen.findByText(/Sent to Dana Halbrook/)).toBeInTheDocument();
  });

  it('reads the snake_case draft generate.js writes, title included', async () => {
    setup();
    stored({
      _id: 'gd1',
      status: 'generated',
      communication_type: 'visit_report',
      kinfolk_id: 'kf2',
      kinfolk_name: 'Dana Zamora',
      generated_copy: 'Mochi napped in the sun.',
      generated_title: 'A sunny nap',
    });
    render(<CommunicatePersonalize draftId="gd1" />);
    expect(await screen.findByLabelText(/edit before approving/i)).toHaveValue('Mochi napped in the sun.');
    expect(screen.getByLabelText(/^subject$/i)).toHaveValue('A sunny nap');
    expect(screen.getByText('Dana Zamora', { selector: '.personalize__recipient-name' })).toBeInTheDocument();
  });

  it('opens a stored text draft on the SMS chip, so it sends as a text', async () => {
    setup();
    stored({ ...MIGRATED, communicationType: 'sms' });
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByLabelText(/edit before approving/i);
    expect(screen.getByRole('radio', { name: 'SMS' })).toBeChecked();
  });

  it('says a draft already sent as a KinTale was sent, and offers no second send', async () => {
    const onOpenKinTale = vi.fn();
    const user = setup();
    stored({ ...MIGRATED, status: 'published', publishedReportId: 'r7' });
    render(<CommunicatePersonalize draftId="gd1" onOpenKinTale={onOpenKinTale} />);
    expect(await screen.findByText(/already sent to Dana Halbrook/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open the KinTale' }));
    expect(onOpenKinTale).toHaveBeenCalledWith('r7');
  });

  it('says so when the draft is gone, instead of a blank form that looks like a fresh start', async () => {
    setup();
    stored(null);
    render(<CommunicatePersonalize draftId="gd1" />);
    expect(await screen.findByText(/no longer here/i)).toBeInTheDocument();
  });

  it('shows a loading cue while the draft is on its way', () => {
    setup();
    useDocById.mockReturnValue({ status: 'loading' });
    render(<CommunicatePersonalize draftId="gd1" />);
    expect(screen.getByText('Opening the draft…')).toBeInTheDocument();
  });

  it('deletes an unsent draft after a confirm', async () => {
    const user = setup();
    stored(MIGRATED);
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect(await screen.findByText(/cannot be undone/i)).toBeInTheDocument();
    expect(deleteGeneratedDraft).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteGeneratedDraft).toHaveBeenCalledWith('gd1'));
    expect(await screen.findByText('Draft deleted.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/edit before approving/i)).toBeNull();
  });

  it('keeps the draft and says why when the delete is refused', async () => {
    const user = setup();
    deleteGeneratedDraft.mockImplementation(() => Promise.reject(new Error('Admin claim required.')));
    stored(MIGRATED);
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Admin claim required.')).toBeInTheDocument();
    expect(screen.queryByText('Draft deleted.')).toBeNull();
  });
});
/**
 * #2061: an approved Push draft for one household is sent through
 * sendHouseholdPush, and the result says what reached the household. Before
 * this the screen said "Nothing was sent, this message type delivers
 * elsewhere" and offered nothing to send it with.
 */
describe('a Push draft (#2061)', () => {
  function pushSetup() {
    const user = setup();
    sendHouseholdPush.mockReset();
    // The real approve runs the deliver step after its write; the stub does the same.
    approveGeneratedDraft.mockImplementation(async (a: { deliver?: () => Promise<string | null> }) => {
      const providerId = a.deliver ? await a.deliver() : null;
      return { ok: true, auditWarning: null, providerId, delivered: a.deliver !== undefined };
    });
    return user;
  }
  async function pushDraftReady(user: ReturnType<typeof userEvent.setup>) {
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'push', generated_copy: 'Nova says hi from the park.' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'Push' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
  }
  it('offers Approve and send, confirms, and pushes the edited line to the household', async () => {
    const user = pushSetup();
    sendHouseholdPush.mockResolvedValue({ outcome: 'sent', reason: null });
    await pushDraftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText(/Push, to their phone and their notifications list/)).toBeInTheDocument();
    expect(sendHouseholdPush).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(sendHouseholdPush).toHaveBeenCalledTimes(1));
    expect(sendHouseholdPush).toHaveBeenCalledWith({
      kinfolkId: 'kf1', draftId: 'd1', body: 'Nova says hi from the park.', trainsVoices: ['auntie'],
    });
    expect(await screen.findByText("Sent to Dana Halbrook's phone. It is on their notifications list too.")).toBeInTheDocument();
    expect(screen.queryByText(/delivers elsewhere/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
  });
  it('says plainly when the send gate held it, and sends it once household notices are on', async () => {
    const user = pushSetup();
    sendHouseholdPush
      .mockResolvedValueOnce({ outcome: 'held', reason: 'household_notices_off' })
      .mockResolvedValueOnce({ outcome: 'sent', reason: null });
    await pushDraftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText('Not sent')).toBeInTheDocument();
    expect(screen.getByText(/Notices to households are switched off\. Switch on "Send notices to households" in Settings/)).toBeInTheDocument();
    expect(screen.queryByText(/Sent to Dana Halbrook's phone/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sendHouseholdPush).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Sent to Dana Halbrook's phone. It is on their notifications list too.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
  it('says it is on their list and no push went out when their settings keep push off', async () => {
    const user = pushSetup();
    sendHouseholdPush.mockResolvedValue({ outcome: 'listed', reason: 'household_push_off' });
    await pushDraftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText(/No push went to their phone, because their settings keep pushes for your messages off\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
  it('names a household nobody has signed in to, and never claims a send', async () => {
    const user = pushSetup();
    sendHouseholdPush.mockResolvedValue({ outcome: 'held', reason: 'household_has_no_portal_account' });
    await pushDraftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText(/Nobody in the household has signed in to the portal yet/)).toBeInTheDocument();
    expect(screen.queryByText(/^Sent by (email|text)/)).toBeNull();
  });
  it('reports a failed send call and leaves the send button live', async () => {
    const user = setup();
    sendHouseholdPush.mockReset();
    approveGeneratedDraft.mockRejectedValue(new Error('The draft is approved, but the send failed: unavailable'));
    await pushDraftReady(user);
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText(/the send failed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve and send' })).toBeEnabled();
  });
  it('a General note still sends nothing, and says so without "delivers elsewhere"', async () => {
    const user = setup();
    generateDraft.mockResolvedValue(draftResult({ communication_type: 'general' }));
    render(<CommunicatePersonalize />);
    await user.click(screen.getByRole('radio', { name: 'General' }));
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    await screen.findByLabelText(/edit before approving/i);
    await user.click(screen.getByRole('button', { name: 'Approve draft' }));
    expect(await screen.findByText(/Nothing was sent: Social, Blog and General drafts are not sent from here/)).toBeInTheDocument();
    expect(sendHouseholdPush).not.toHaveBeenCalled();
  });
});
/**
 * #2293: a held Push draft could be tried again only while the screen stayed
 * open. The server now stamps the answer on the draft, so opening it again
 * from KinTales > Drafts lands on the same "Not sent" with its Try again.
 */
describe('reopening a held Push draft (#2293)', () => {
  const HELD = {
    _id: 'gd1',
    status: 'approved',
    communication_type: 'push',
    kinfolk_id: 'kf1',
    kinfolk_name: 'Dana Halbrook',
    generated_copy: 'Nova says hi.',
    // The approve write keeps the edited copy in the camelCase field.
    generatedCopy: 'Nova says hi from the park.',
    pushOutcome: 'held',
    pushReason: 'household_notices_off',
  };
  function stored(row: Record<string, unknown>) {
    useDocById.mockImplementation((path: string, id: string | null) =>
      path === 'generated_drafts' && id === 'gd1' ? { status: 'ready', data: row } : { status: 'ready', data: null },
    );
  }
  it('opens as not sent, with Try again sending the approved words, and no second approve', async () => {
    const user = setup();
    sendHouseholdPush.mockReset().mockResolvedValue({ outcome: 'sent', reason: null });
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    expect(await screen.findByText('Not sent')).toBeInTheDocument();
    expect(screen.getByText(/Notices to households are switched off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sendHouseholdPush).toHaveBeenCalledTimes(1));
    expect(sendHouseholdPush).toHaveBeenCalledWith({
      kinfolkId: 'kf1', draftId: 'gd1', body: 'Nova says hi from the park.', trainsVoices: ['auntie'],
    });
    expect(approveGeneratedDraft).not.toHaveBeenCalled();
    expect(await screen.findByText("Sent to Dana Halbrook's phone. It is on their notifications list too.")).toBeInTheDocument();
  });
  it('a held push that is still held says so again and keeps Try again', async () => {
    const user = setup();
    sendHouseholdPush.mockReset().mockResolvedValue({ outcome: 'held', reason: 'notice_turned_off' });
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Message notices to households are turned off/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
  it('reports a failed retry call and never claims a send', async () => {
    const user = setup();
    sendHouseholdPush.mockReset().mockRejectedValue(new Error('This draft was written for a different household.'));
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('This draft was written for a different household.')).toBeInTheDocument();
    expect(screen.queryByText(/Sent to Dana Halbrook's phone/)).toBeNull();
  });
  it('#2428: a Push draft that went out opens as sent, with no Try again, no Approve and no Delete', async () => {
    setup();
    stored({ ...HELD, pushOutcome: 'sent', pushReason: '' });
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByLabelText(/edit before approving/i);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('Not sent')).toBeNull();
    // Until #2428 this opened as "needs approval" with both buttons.
    expect(screen.getByText('Push sent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });

  // ── #2381 ────────────────────────────────────────────────────────────────
  it('HAPPY: a held Push draft can be deleted, through the server', async () => {
    const user = setup();
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByText('Not sent');
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect(await screen.findByText(/cannot be undone/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteGeneratedDraft).toHaveBeenCalledWith('gd1'));
    expect(await screen.findByText('Draft deleted.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(sendHouseholdPush).not.toHaveBeenCalled();
  });
  it('ERROR: a refused delete keeps the held draft, its Try again and its Delete', async () => {
    const user = setup();
    deleteGeneratedDraft.mockImplementation(() => Promise.reject(new Error('The draft could not be deleted.')));
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByText('Not sent');
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('The draft could not be deleted.')).toBeInTheDocument();
    expect(screen.queryByText('Draft deleted.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
  it('HAPPY: an approved Push whose send never answered opens as not confirmed, with Try again and Delete', async () => {
    const user = setup();
    sendHouseholdPush.mockReset().mockResolvedValue({ outcome: 'already_sent', reason: null });
    const { pushOutcome: _o, pushReason: _r, ...UNANSWERED } = HELD;
    stored(UNANSWERED);
    render(<CommunicatePersonalize draftId="gd1" />);
    expect(await screen.findByText('Not confirmed')).toBeInTheDocument();
    expect(screen.getByText(/it is not known whether this push reached Dana Halbrook/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing reached/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete draft' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sendHouseholdPush).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('This push already went to Dana Halbrook. Nothing new was sent.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });
  // ── #2389 ────────────────────────────────────────────────────────────────
  it('HAPPY: editing a held Push returns it to unapproved, and Approve and send stores the new words before sending them', async () => {
    const user = setup();
    sendHouseholdPush.mockReset().mockResolvedValue({ outcome: 'sent', reason: null });
    approveGeneratedDraft.mockImplementation(async (a: { deliver?: () => Promise<string | null> }) => {
      const providerId = a.deliver ? await a.deliver() : null;
      return { ok: true, auditWarning: null, providerId, delivered: a.deliver !== undefined };
    });
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByText('Not sent');
    await user.type(screen.getByLabelText(/edit before approving/i), ' See you soon.');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('Not sent')).toBeNull();
    expect(screen.getByText('needs approval')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(sendHouseholdPush).toHaveBeenCalledTimes(1));
    const words = 'Nova says hi from the park. See you soon.';
    expect(approveGeneratedDraft).toHaveBeenCalledWith(expect.objectContaining({ draftId: 'gd1', editedCopy: words }));
    expect(sendHouseholdPush).toHaveBeenCalledWith({ kinfolkId: 'kf1', draftId: 'gd1', body: words, trainsVoices: ['auntie'] });
    expect(await screen.findByText("Sent to Dana Halbrook's phone. It is on their notifications list too.")).toBeInTheDocument();
  });
  it('NEGATIVE: when the server refuses the words, the draft goes back to unapproved and says why', async () => {
    const user = setup();
    const refusal = Object.assign(new Error('The words changed after this draft was approved. Approve it again to send them.'), {
      code: 'functions/failed-precondition',
      details: { code: 'push_words_changed' },
    });
    sendHouseholdPush.mockReset().mockRejectedValue(refusal);
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(refusal.message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve and send' })).toBeEnabled();
  });
  it('NEGATIVE: a push another screen is sending keeps Try again and says to wait', async () => {
    const user = setup();
    const refusal = Object.assign(new Error('This push is being sent right now. Wait a moment, then try again.'), {
      code: 'functions/failed-precondition',
      details: { code: 'push_in_flight' },
    });
    sendHouseholdPush.mockReset().mockRejectedValue(refusal);
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(refusal.message)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
  });
  it('NEGATIVE: two taps on Try again in the same moment send once', async () => {
    setup();
    let answer: (r: { outcome: string; reason: null }) => void = () => undefined;
    sendHouseholdPush.mockReset().mockReturnValue(new Promise((resolve) => (answer = resolve)));
    stored(HELD);
    render(<CommunicatePersonalize draftId="gd1" />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    // Two clicks before React draws the disabled button.
    act(() => {
      retry.click();
      retry.click();
    });
    expect(sendHouseholdPush).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Trying again…' })).toBeDisabled();
    await act(async () => answer({ outcome: 'sent', reason: null }));
    expect(await screen.findByText("Sent to Dana Halbrook's phone. It is on their notifications list too.")).toBeInTheDocument();
    expect(sendHouseholdPush).toHaveBeenCalledTimes(1);
  });
  it('NEGATIVE: two taps on Send now in the same moment approve and send once', async () => {
    const user = setup();
    sendHouseholdPush.mockReset().mockResolvedValue({ outcome: 'sent', reason: null });
    approveGeneratedDraft.mockImplementation(async (a: { deliver?: () => Promise<string | null> }) => {
      const providerId = a.deliver ? await a.deliver() : null;
      return { ok: true, auditWarning: null, providerId, delivered: a.deliver !== undefined };
    });
    stored({ ...HELD, status: 'generated', pushOutcome: '', pushReason: '' });
    render(<CommunicatePersonalize draftId="gd1" />);
    await user.click(await screen.findByRole('button', { name: 'Approve and send' }));
    const sendNow = await screen.findByRole('button', { name: 'Send now' });
    await act(async () => {
      sendNow.click();
      sendNow.click();
    });
    await waitFor(() => expect(sendHouseholdPush).toHaveBeenCalledTimes(1));
    expect(approveGeneratedDraft).toHaveBeenCalledTimes(1);
  });
});


/**
 * #2444: an Auntie could start an email, text or push draft here and never
 * finish one. Generate is refused (`/api/generate` reads the dossier), Approve
 * is a `generated_drafts` write the rules give the owner alone, and the sends
 * behind it are the owner's too. What she can finish is a stored KinTale
 * draft, sent through `publishGeneratedDraft`. So she is drawn that and
 * nothing else; the owner's screen is unchanged.
 */
describe('#2444 an Auntie sends a stored KinTale draft and nothing else', () => {
  const KINTALE = {
    _id: 'gd1',
    status: 'generated',
    communication_type: 'visit_report',
    kinfolk_id: 'kf1',
    kinfolk_name: 'Dana Halbrook',
    generated_copy: 'Biscuit chased every leaf in the yard.',
    generated_title: 'Leaf patrol',
  };

  function stored(row: Record<string, unknown> | null) {
    useDocById.mockImplementation((path: string, id: string | null) =>
      path === 'generated_drafts' && id === 'gd1' ? { status: 'ready', data: row } : { status: 'ready', data: null },
    );
  }

  it('draws her no generator form: no message types, no Generate, no household context', () => {
    setup();
    render(<CommunicatePersonalize isAuntie />);
    expect(screen.queryByRole('radio')).toBeNull();
    for (const type of ['Email', 'SMS', 'Push', 'KinTale']) {
      expect(screen.queryByRole('radio', { name: type })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: 'Generate draft' })).toBeNull();
    expect(screen.queryByLabelText(/^notes$/i)).toBeNull();
    expect(screen.queryByTestId('context-stub')).toBeNull();
  });

  it('with no draft open, points her at KinTales and opens it', async () => {
    const user = setup();
    const onOpenKinTales = vi.fn();
    render(<CommunicatePersonalize isAuntie onOpenKinTales={onOpenKinTales} />);
    expect(screen.getByText('No draft is open.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open KinTales' }));
    expect(onOpenKinTales).toHaveBeenCalledTimes(1);
  });

  it('opens a stored KinTale draft, lets her edit the title and the words, and sends it', async () => {
    const user = setup();
    stored(KINTALE);
    render(<CommunicatePersonalize draftId="gd1" isAuntie />);
    const box = await screen.findByLabelText(/edit before approving/i);
    expect(box).toHaveValue('Biscuit chased every leaf in the yard.');
    const title = screen.getByLabelText('Title');
    expect(title).toHaveValue('Leaf patrol');
    await user.clear(title);
    await user.type(title, 'Leaf duty');
    await user.clear(box);
    await user.type(box, 'Biscuit chased every leaf.');
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(publishGeneratedDraft).toHaveBeenCalledTimes(1));
    expect(publishGeneratedDraft.mock.calls[0]?.[0]).toEqual({
      draftId: 'gd1',
      bodyCopy: 'Biscuit chased every leaf.',
      title: 'Leaf duty',
      // The screen sends the default. The server drops it: an Auntie's writing teaches no voice.
      trainsVoices: ['auntie'],
    });
    expect(await screen.findByText(/Sent to Dana Halbrook/)).toBeInTheDocument();
    // The owner's paths were never touched.
    expect(approveGeneratedDraft).not.toHaveBeenCalled();
    expect(sendExternalMessage).not.toHaveBeenCalled();
    expect(sendHouseholdPush).not.toHaveBeenCalled();
    expect(generateDraft).not.toHaveBeenCalled();
  });

  it('gives her no Delete draft and no Regenerate on the open draft', async () => {
    setup();
    stored(KINTALE);
    render(<CommunicatePersonalize draftId="gd1" isAuntie />);
    await screen.findByLabelText(/edit before approving/i);
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();
    expect(screen.queryByText('No draft is open.')).toBeNull();
    expect(deleteGeneratedDraft).not.toHaveBeenCalled();
  });

  for (const type of ['email', 'sms', 'push', 'general']) {
    it(`gives her no Approve on a stored ${type} draft`, async () => {
      setup();
      stored({ ...KINTALE, communication_type: type });
      render(<CommunicatePersonalize draftId="gd1" isAuntie />);
      await screen.findByLabelText(/edit before approving/i);
      expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
      expect(screen.queryByLabelText('Title')).toBeNull();
    });
  }

  it('shows a refused send to her, and leaves the draft on screen', async () => {
    const user = setup();
    publishGeneratedDraft.mockRejectedValue(new Error('This draft could not be sent.'));
    stored(KINTALE);
    render(<CommunicatePersonalize draftId="gd1" isAuntie />);
    await user.click(await screen.findByRole('button', { name: 'Approve and send' }));
    await user.click(screen.getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText('This draft could not be sent.')).toBeInTheDocument();
    expect(screen.getByLabelText(/edit before approving/i)).toHaveValue('Biscuit chased every leaf in the yard.');
  });

  it('leaves the owner the whole form, Delete included', async () => {
    setup();
    stored(KINTALE);
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByLabelText(/edit before approving/i);
    for (const type of ['Email', 'SMS', 'Push', 'KinTale']) {
      expect(screen.getByRole('radio', { name: type })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete draft' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve and send' })).toBeInTheDocument();
    expect(screen.getByTestId('context-stub')).toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).toBeNull();
  });
});

/**
 * #2444: the Auntie's screen has no recipient picker, so the owner's "Choose
 * one before sending" must never be what stops her. The server sends a KinTale
 * to the household the draft names, so that is what her send is checked
 * against.
 */
describe('#2444 an Auntie is never told to choose a household she cannot choose', () => {
  const DRAFT = {
    _id: 'gd1',
    status: 'generated',
    communication_type: 'visit_report',
    kinfolk_id: 'kf-not-on-her-roster',
    kinfolk_name: 'The Okafors',
    generated_copy: 'Biscuit chased every leaf in the yard.',
    generated_title: 'Leaf patrol',
  };

  function stored(row: Record<string, unknown>) {
    useDocById.mockImplementation((path: string, id: string | null) =>
      path === 'generated_drafts' && id === 'gd1' ? { status: 'ready', data: row } : { status: 'ready', data: null },
    );
  }

  it('sends a draft whose household is missing from her roster, and names that household in the confirm', async () => {
    const user = setup();
    stored(DRAFT);
    render(<CommunicatePersonalize draftId="gd1" isAuntie />);
    await user.click(await screen.findByRole('button', { name: 'Approve and send' }));
    const dialog = screen.getByRole('dialog', { name: 'Send this message?' });
    expect(within(dialog).getByText('The Okafors')).toBeInTheDocument();
    expect(within(dialog).queryByText('nobody')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(publishGeneratedDraft).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Choose one before sending/)).toBeNull();
  });

  it('says a draft that names no household cannot be sent, and sends nothing', async () => {
    const user = setup();
    stored({ ...DRAFT, kinfolk_id: '', kinfolk_name: '' });
    render(<CommunicatePersonalize draftId="gd1" isAuntie />);
    await user.click(await screen.findByRole('button', { name: 'Approve and send' }));
    expect(
      await screen.findByText('This draft names no household, so it cannot be sent. The owner can address it.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/Choose one before sending/)).toBeNull();
    expect(publishGeneratedDraft).not.toHaveBeenCalled();
  });

  it('refuses an emptied draft before the confirm', async () => {
    const user = setup();
    stored(DRAFT);
    render(<CommunicatePersonalize draftId="gd1" isAuntie />);
    await user.clear(await screen.findByLabelText(/edit before approving/i));
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    expect(await screen.findByText('The KinTale is empty. Write something before sending it.')).toBeInTheDocument();
    expect(publishGeneratedDraft).not.toHaveBeenCalled();
  });

  it('still tells the owner to choose a household, since the owner has the picker', async () => {
    const user = setup();
    stored(DRAFT);
    render(<CommunicatePersonalize draftId="gd1" />);
    await user.click(await screen.findByRole('button', { name: 'Approve and send' }));
    expect(
      await screen.findByText('This KinTale is not addressed to a household. Choose one before sending.'),
    ).toBeInTheDocument();
    expect(publishGeneratedDraft).not.toHaveBeenCalled();
  });
});

// #2725 ruling 2026-12-01: the owner can ask LAINA instead of Auntie. One
// generate runs at a time, so each button waits while the other is writing.
describe('#2725 Ask LAINA beside Generate draft', () => {
  it('holds Generate draft off while LAINA writes, and sends her name', async () => {
    const user = setup();
    let finish: (v: GenerateDraftResult) => void = () => undefined;
    generateDraft.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await user.type(screen.getByLabelText(/^notes$/i), 'Nova ate every bite.');
    await user.click(screen.getByRole('button', { name: 'Ask LAINA' }));
    expect(await screen.findByRole('button', { name: 'LAINA is writing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Generate draft' })).toBeDisabled();
    expect(generateDraft.mock.calls[0]?.[0]?.voice).toBe('laina');
    finish(draftResult({ voice: 'laina' }));
    expect(await screen.findByRole('button', { name: 'Ask LAINA again' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled();
    expect(generateDraft).toHaveBeenCalledTimes(1);
  });

  it('holds Ask LAINA off while Auntie writes, and Auntie sends no voice', async () => {
    const user = setup();
    let finish: (v: GenerateDraftResult) => void = () => undefined;
    generateDraft.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<CommunicatePersonalize />);
    await pickRecipient(user, 'Halbrook', 'Dana Halbrook');
    await generate(user);
    expect(screen.getByRole('button', { name: 'Ask LAINA' })).toBeDisabled();
    expect('voice' in (generateDraft.mock.calls[0]?.[0] ?? {})).toBe(false);
    finish(draftResult());
    expect(await screen.findByRole('button', { name: 'Ask LAINA again' })).toBeEnabled();
  });
});

/**
 * #2912: opening a saved draft never scrolled to it, and emptied the notes it
 * was written from. #2913: no Personalize send said which voice it teaches.
 */
describe('#2912 a stored draft is shown, with its notes', () => {
  const EMAIL = {
    _id: 'gd1',
    status: 'generated',
    communication_type: 'email',
    kinfolk_id: 'kf1',
    kinfolk_name: 'Dana Halbrook',
    generated_copy: 'Biscuit chased every leaf in the yard.',
    generated_title: 'Leaf patrol',
    raw_notes: 'chased leaves, ate dinner',
  };
  function stored(row: Record<string, unknown>) {
    useDocById.mockImplementation((path: string, id: string | null) =>
      path === 'generated_drafts' && id === 'gd1' ? { status: 'ready', data: row } : { status: 'ready', data: null },
    );
  }
  it('brings an opened draft into view, says where it is, and shows it again on request', async () => {
    const original = Element.prototype.scrollIntoView;
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    const shown = () => scrolled.filter((el) => el.querySelector('.personalize__draft') !== null).length;
    try {
      const user = setup();
      stored(EMAIL);
      render(<CommunicatePersonalize draftId="gd1" />);
      expect(await screen.findByLabelText(/edit before approving/i)).toHaveFocus();
      expect(shown()).toBe(1);
      expect(screen.getByText('Your draft is below.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show draft' }));
      expect(shown()).toBe(2);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
  it('puts the notes back, in either writer’s spelling', async () => {
    setup();
    stored(EMAIL);
    const first = render(<CommunicatePersonalize draftId="gd1" />);
    expect(await screen.findByLabelText(/^notes$/i)).toHaveValue('chased leaves, ate dinner');
    first.unmount();
    stored({ ...EMAIL, raw_notes: undefined, rawNotes: 'older notes' });
    render(<CommunicatePersonalize draftId="gd1" />);
    expect(await screen.findByLabelText(/^notes$/i)).toHaveValue('older notes');
  });
  it('#2913: the owner picks which voice learns from her edits, and the send carries it', async () => {
    const user = setup();
    stored(EMAIL);
    render(<CommunicatePersonalize draftId="gd1" />);
    const choice = await screen.findByRole('radiogroup', { name: 'Which voice learns from your edits' });
    expect(within(choice).getByRole('radio', { name: 'Auntie' })).toBeChecked();
    // A household send always teaches a voice.
    expect(within(choice).queryByRole('radio', { name: 'None' })).toBeNull();
    await user.click(within(choice).getByRole('radio', { name: 'Both' }));
    await user.click(screen.getByRole('button', { name: 'Approve and send' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /send/i }));
    await waitFor(() => expect(sendGeneratedDraft).toHaveBeenCalledTimes(1));
    expect(sendGeneratedDraft.mock.calls[0]![0]).toMatchObject({ trainsVoices: ['auntie', 'laina'] });
    // Sent: nothing is left to choose.
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: 'Which voice learns from your edits' })).toBeNull());
  });
  it('#2913 NEGATIVE: no choice on a type that is sent to nobody', async () => {
    setup();
    stored({ ...EMAIL, communication_type: 'blog_post' });
    render(<CommunicatePersonalize draftId="gd1" />);
    await screen.findByLabelText(/edit before approving/i);
    expect(screen.queryByRole('radiogroup', { name: 'Which voice learns from your edits' })).toBeNull();
  });
  it('#2913 NEGATIVE: an Auntie sending her KinTale is offered no voice', async () => {
    setup();
    stored({ ...EMAIL, communication_type: 'visit_report' });
    render(<CommunicatePersonalize draftId="gd1" isAuntie />);
    await screen.findByLabelText(/edit before approving/i);
    expect(screen.queryByRole('radiogroup', { name: 'Which voice learns from your edits' })).toBeNull();
  });
});
