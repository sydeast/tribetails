import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '../api/inbox';
import type { InboxEntry } from './inboxChannels';
import {
  channelEntryMatchesSearch,
  inboxNoMatchSentence,
  inboxSearchMatches,
  threadMatchesSearch,
} from './inboxSearch';

const thread = (over: Partial<ConversationSummary> = {}): ConversationSummary => ({
  kinfolkId: 'k1',
  kinfolkName: 'The Alvarez Household',
  lastMessagePreview: 'Thanks for the update!',
  lastMessageAtMs: 0,
  lastSenderRole: 'kinfolk',
  unreadForAdmin: false,
  messageCount: 1,
  ...over,
});

const entry = (over: Partial<InboxEntry> = {}): InboxEntry => ({
  id: 'e1',
  channel: 'sms',
  timestamp: '2026-07-20T10:00:00.000Z',
  kinfolkName: '',
  counterpart: '+15125550148',
  preview: 'Running ten minutes late',
  direction: 'inbound',
  statusHint: '',
  mediaCount: 0,
  replyPhone: '',
  replyEmail: '',
  kinfolkId: '',
  playbackUrl: '',
  voicemailId: '',
  ...over,
});

describe('inboxSearchMatches (#2008)', () => {
  it('lets everything through on a blank or spaces-only query', () => {
    expect(inboxSearchMatches('', ['x'])).toBe(true);
    expect(inboxSearchMatches('   ', ['x'])).toBe(true);
  });

  it('matches text without regard to case', () => {
    expect(inboxSearchMatches('ALVAREZ', ['The Alvarez Household'])).toBe(true);
  });

  it('rejects a query no field contains', () => {
    expect(inboxSearchMatches('zzzz', ['The Alvarez Household', 'hello'])).toBe(false);
  });

  it('matches a phone number typed the way the row prints it', () => {
    expect(inboxSearchMatches('(512) 555-0148', ['+15125550148'])).toBe(true);
    expect(inboxSearchMatches('555 0148', ['+15125550148'])).toBe(true);
  });

  it('does not match on digits when the query has letters in it', () => {
    expect(inboxSearchMatches('a5550148', ['+15125550148'])).toBe(false);
  });

  it('does not treat one or two digits as a phone number', () => {
    // Two digits would match almost every number on file.
    expect(inboxSearchMatches('4-8', ['+15125550148'])).toBe(false);
  });
});

describe('threadMatchesSearch', () => {
  it('finds a thread by household or by the last message', () => {
    expect(threadMatchesSearch(thread(), 'alvarez')).toBe(true);
    expect(threadMatchesSearch(thread(), 'update')).toBe(true);
    expect(threadMatchesSearch(thread(), 'okafor')).toBe(false);
  });
});

describe('channelEntryMatchesSearch', () => {
  it('finds a row by household, number, email or message', () => {
    expect(channelEntryMatchesSearch(entry({ kinfolkName: 'Bell Household' }), 'bell')).toBe(true);
    expect(channelEntryMatchesSearch(entry(), '512-555-0148')).toBe(true);
    expect(channelEntryMatchesSearch(entry({ counterpart: 'catch@hanasamku.com' }), 'CATCH@')).toBe(true);
    expect(channelEntryMatchesSearch(entry(), 'late')).toBe(true);
    expect(channelEntryMatchesSearch(entry(), 'early')).toBe(false);
  });
});

describe('inboxNoMatchSentence', () => {
  it("uses the Directory's form, trimmed", () => {
    expect(inboxNoMatchSentence('  zzzz ', null)).toBe('No matches for "zzzz".');
  });

  it('names the tab that narrowed the list too', () => {
    expect(inboxNoMatchSentence('zzzz', 'Voicemails')).toBe('No matches for "zzzz" in Voicemails.');
  });
});
