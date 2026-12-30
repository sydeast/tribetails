// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ThreadMessage } from '../api/inboxThread';

let originalTz: string | undefined;
beforeAll(() => {
  originalTz = process.env.TZ;
  process.env.TZ = 'America/Chicago';
});
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const { getConversationThread, replyToConversation, markConversationUnread } = vi.hoisted(() => ({
  getConversationThread: vi.fn(),
  replyToConversation: vi.fn(),
  markConversationUnread: vi.fn(),
}));
vi.mock('../api/inboxThread', async (orig) => ({
  ...(await orig<typeof import('../api/inboxThread')>()),
  getConversationThread,
  replyToConversation,
  markConversationUnread,
}));

import { ConversationThread } from './ConversationThread';

function msg(over: Partial<ThreadMessage> = {}): ThreadMessage {
  return { id: 'm1', senderRole: 'kinfolk', senderUid: 'k1', body: 'hello', createdAtMs: 1_760_000_000_000, readAt: null, ...over };
}

beforeEach(() => {
  getConversationThread.mockReset();
  replyToConversation.mockReset();
  markConversationUnread.mockReset();
});

describe('ConversationThread', () => {
  it('loads and renders the thread, kinfolk + auntie messages', async () => {
    getConversationThread.mockResolvedValue([
      msg({ id: 'm1', senderRole: 'kinfolk', body: 'Is Tuesday ok?' }),
      msg({ id: 'm2', senderRole: 'auntie', body: 'Yes, see you then' }),
    ]);
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={vi.fn()} />);
    expect(await screen.findByText('Is Tuesday ok?')).toBeInTheDocument();
    expect(screen.getByText('Yes, see you then')).toBeInTheDocument();
    expect(getConversationThread).toHaveBeenCalledWith('k1');
  });

  it('titles a household with no name "Unnamed Kinfolk", never its record id (#2626)', async () => {
    getConversationThread.mockResolvedValue([msg({ id: 'm1', senderRole: 'kinfolk', body: 'Hello' })]);
    render(<ConversationThread kinfolkId="kfRawId123" kinfolkName="  " onBack={vi.fn()} />);
    expect(await screen.findByText('Hello')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Unnamed Kinfolk' })).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('kfRawId123');
  });

  it('renders a kinfolk rich-text message as formatting, not raw tags (#1571)', async () => {
    getConversationThread.mockResolvedValue([
      msg({ body: '<p>Hi Auntie, <strong>please give Sandbox Dog</strong> an extra treat!</p>' }),
    ]);
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={vi.fn()} />);
    const strong = await screen.findByText('please give Sandbox Dog');
    expect(strong.tagName).toBe('STRONG');
    expect(screen.queryByText(/<p>/)).toBeNull();
  });
  it('shows the whole message when a less-than sign sits beside real tags (#1873)', async () => {
    getConversationThread.mockResolvedValue([
      msg({ id: 'm1', body: '<p>I think 5 < 6 and 7 > 3 and <b>bold</b> four more words</p>' }),
      msg({ id: 'm2', senderRole: 'auntie', body: 'plain reply 2 < 3 and then more' }),
    ]);
    const { container } = render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    await screen.findByText('bold');
    expect(container.textContent).toContain('I think 5 < 6 and 7 > 3 and bold four more words');
    expect(container.textContent).toContain('plain reply 2 < 3 and then more');
  });
  it('draws a script-like message as text and runs nothing (#1873)', async () => {
    getConversationThread.mockResolvedValue([
      msg({ body: '<p><img src=x onerror="window.__pwn=3"><script>window.__pwn=3</script></p>' }),
    ]);
    const { container } = render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    await screen.findByText('window.__pwn=3', { exact: false });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>window.__pwn=3</script>');
    expect((window as unknown as { __pwn?: number }).__pwn).toBeUndefined();
  });
  it('sends a reply, then reloads the thread', async () => {
    getConversationThread.mockResolvedValue([msg({ body: 'hi' })]);
    replyToConversation.mockResolvedValue('m_new');
    render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    await screen.findByText('hi');

    await userEvent.type(screen.getByLabelText(/reply to this household/i), 'On my way');
    await userEvent.click(screen.getByRole('button', { name: /send reply/i }));

    await waitFor(() => expect(replyToConversation).toHaveBeenCalledWith('k1', 'On my way', ['auntie']));
    // initial load + reload after send
    await waitFor(() => expect(getConversationThread).toHaveBeenCalledTimes(2));
  });

  it('#2932: sends with the voice the owner picks, then starts the next reply on Auntie', async () => {
    getConversationThread.mockResolvedValue([msg({ body: 'hi' })]);
    replyToConversation.mockResolvedValue('m_new');
    render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    await screen.findByText('hi');
    expect(screen.getByRole('radio', { name: 'Auntie' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: 'None' })).toBeNull();

    await userEvent.click(screen.getByRole('radio', { name: 'LAINA' }));
    await userEvent.type(screen.getByLabelText(/reply to this household/i), 'On my way');
    await userEvent.click(screen.getByRole('button', { name: /send reply/i }));

    await waitFor(() => expect(replyToConversation).toHaveBeenCalledWith('k1', 'On my way', ['laina']));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Auntie' })).toBeChecked());
  });

  it('#2932: a failed reply keeps the voice that was picked', async () => {
    getConversationThread.mockResolvedValue([msg({ body: 'hi' })]);
    replyToConversation.mockRejectedValue(new Error('unavailable'));
    render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    await screen.findByText('hi');
    await userEvent.click(screen.getByRole('radio', { name: 'Both' }));
    await userEvent.type(screen.getByLabelText(/reply to this household/i), 'On my way');
    await userEvent.click(screen.getByRole('button', { name: /send reply/i }));
    expect(await screen.findByText(/could not send/i)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Both' })).toBeChecked();
  });

  it('disables Send for an empty draft', async () => {
    getConversationThread.mockResolvedValue([]);
    render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    await screen.findByRole('button', { name: /send reply/i });
    expect(screen.getByRole('button', { name: /send reply/i })).toBeDisabled();
  });

  it('fails loud (names the callable) when a reply rejects, and does not clear the draft', async () => {
    getConversationThread.mockResolvedValue([]);
    replyToConversation.mockRejectedValue(new Error('permission-denied'));
    render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    await screen.findByRole('button', { name: /send reply/i });

    await userEvent.type(screen.getByLabelText(/reply to this household/i), 'test');
    await userEvent.click(screen.getByRole('button', { name: /send reply/i }));

    expect(await screen.findByText(/Could not send:.*permission-denied/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/reply to this household/i)).toHaveValue('test');
  });

  it('surfaces a load failure fail-loud, not an empty state', async () => {
    getConversationThread.mockRejectedValue(new Error('deadline-exceeded'));
    render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={vi.fn()} />);
    expect(await screen.findByText(/Could not load:.*deadline-exceeded/i)).toBeInTheDocument();
  });

  it('calls onBack from the Back control', async () => {
    getConversationThread.mockResolvedValue([]);
    const onBack = vi.fn();
    render(<ConversationThread kinfolkId="k1" kinfolkName="Alvarez" onBack={onBack} />);
    await userEvent.click(await screen.findByRole('button', { name: /back to inbox/i }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});
/**
 * Archive parity (Conversations.kt#replyBlocker): the over-long reply is caught
 * client-side with a real sentence, so the operator never sees the callable's
 * raw "replyToConversation validation failed" for a case the UI could have
 * named itself.
 */
describe('ConversationThread reply guards', () => {
  it('blocks an over-long reply before it reaches replyToConversation', async () => {
    getConversationThread.mockResolvedValue([msg()]);
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={vi.fn()} />);
    await screen.findByText('hello');
    // fireEvent.change, not userEvent.type: typing 5001 characters keystroke
    // by keystroke is needlessly slow, and the guard reads the VALUE anyway.
    fireEvent.change(screen.getByLabelText(/reply to this household/i), {
      target: { value: 'x'.repeat(5001) },
    });
    expect(await screen.findByText(/Message is too long \(5000 character max\)\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send reply/i })).toBeDisabled();
    expect(replyToConversation).not.toHaveBeenCalled();
  });
  it('keeps the Send control disabled for a whitespace-only draft', async () => {
    getConversationThread.mockResolvedValue([msg()]);
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={vi.fn()} />);
    await screen.findByText('hello');
    await userEvent.type(screen.getByLabelText(/reply to this household/i), '   ');
    expect(screen.getByRole('button', { name: /send reply/i })).toBeDisabled();
    expect(replyToConversation).not.toHaveBeenCalled();
  });
  it('sends a reply with its typed signs escaped, so they are kept as typed (#1873)', async () => {
    getConversationThread.mockResolvedValue([msg()]);
    replyToConversation.mockResolvedValue('m-new');
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={vi.fn()} />);
    await screen.findByText('hello');
    fireEvent.change(screen.getByLabelText(/reply to this household/i), { target: { value: 'a < b, the <side gate> & &lt;' } });
    await userEvent.click(screen.getByRole('button', { name: /send reply/i }));
    await waitFor(() =>
      expect(replyToConversation).toHaveBeenCalledWith('k1', 'a &lt; b, the &lt;side gate&gt; &amp; &amp;lt;', ['auntie']),
    );
  });
  it('sends a reply that sits exactly on the server maximum', async () => {
    getConversationThread.mockResolvedValue([msg()]);
    replyToConversation.mockResolvedValue('m-new');
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={vi.fn()} />);
    await screen.findByText('hello');
    const body = 'x'.repeat(5000);
    fireEvent.change(screen.getByLabelText(/reply to this household/i), { target: { value: body } });
    await userEvent.click(screen.getByRole('button', { name: /send reply/i }));
    await waitFor(() => expect(replyToConversation).toHaveBeenCalledWith('k1', body, ['auntie']));
  });

  it('Mark unread puts the thread back in the unread pile, then leaves it (#1611)', async () => {
    getConversationThread.mockResolvedValue([msg()]);
    markConversationUnread.mockResolvedValue(undefined);
    const onBack = vi.fn();
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={onBack} />);
    await screen.findByText('hello');
    await userEvent.click(screen.getByRole('button', { name: 'Mark unread' }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(markConversationUnread).toHaveBeenCalledWith('k1');
  });
  it('a failed Mark unread says why and stays on the thread', async () => {
    getConversationThread.mockResolvedValue([msg()]);
    markConversationUnread.mockRejectedValue(new Error('permission-denied'));
    const onBack = vi.fn();
    render(<ConversationThread kinfolkId="k1" kinfolkName="The Alvarez Household" onBack={onBack} />);
    await screen.findByText('hello');
    await userEvent.click(screen.getByRole('button', { name: 'Mark unread' }));
    expect(await screen.findByText(/Could not save: permission-denied/)).toBeInTheDocument();
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Mark unread' })).toBeEnabled();
  });
});
