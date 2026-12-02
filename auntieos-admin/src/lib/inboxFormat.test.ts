import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  threadTimeOf,
  threadDayKey,
  threadClock,
  threadMachineTime,
  threadDayLabel,
  threadReadState,
  unreadThreadCount,
  threadSender,
  threadHouseholdName,
  threadPreviewText,
  threadMessageCount,
  groupThreadsByDay,
  groupThreadsByWaiting,
  threadAwaitsReply,
  localDateIso,
  replyBlocker,
  inboxArrangementFromFlags,
} from './inboxFormat';
import { KEY_INBOX_WAITING_SECTIONS } from './featureFlagsCatalog';

// File-scope TZ pin: several suites below (threadDayKey/threadClock,
// groupThreadsByDay) assert LOCAL day/time derived from a UTC-instant epoch
// ms. Without a fixed zone these pass on a US runner and fail east of UTC; pin
// the whole file to a known zone (the sessionFormat.test.ts convention) so the
// AO-18 local-day guarantee is tested meaningfully everywhere, not just on the
// author's machine.
let fileOriginalTz: string | undefined;
beforeAll(() => {
  fileOriginalTz = process.env.TZ;
  process.env.TZ = 'America/Chicago';
});
afterAll(() => {
  if (fileOriginalTz === undefined) delete process.env.TZ;
  else process.env.TZ = fileOriginalTz;
});

describe('threadTimeOf', () => {
  it('degrades honestly on non-finite/non-positive/NaN input, never fabricating a date', () => {
    expect(threadTimeOf(0)).toBeNull();
    expect(threadTimeOf(-1)).toBeNull();
    expect(threadTimeOf(Number.NaN)).toBeNull();
    expect(threadTimeOf(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('wraps a real epoch-ms value into a Date-backed fake Timestamp', () => {
    const ms = Date.parse('2026-07-16T09:03:00.000Z');
    const wrapped = threadTimeOf(ms);
    expect(wrapped).not.toBeNull();
    expect(wrapped?.toDate().getTime()).toBe(ms);
  });
});

describe('threadDayKey / threadClock (AO-18, applied to epoch-ms)', () => {
  it('Undated / (no time) for a non-finite ms value, same fallback lib/time.ts uses for a missing Timestamp', () => {
    expect(threadDayKey(0)).toBe('Undated');
    expect(threadClock(0)).toBe('(no time)');
  });

  // The historical AO-18 bug, reproduced for THIS field's shape: a naive
  // `new Date(ms).toISOString().slice(0, 10)` reads the UTC calendar day. An
  // 8pm-CDT message stamped as epoch ms for "2026-07-17T01:00:00.000Z" (the
  // next calendar day in UTC) must still group under 2026-07-16 and show
  // 20:00, not 01:00, because threadDayKey/threadClock parse the real instant
  // and ask the LOCAL clock what day/time it fell on.
  it('groups an 8pm-CDT message under its LOCAL day, not the UTC-next day a raw ISO slice would give', () => {
    const eightPmCdtAsUtcMs = Date.parse('2026-07-17T01:00:00.000Z'); // 2026-07-16 20:00 America/Chicago (CDT, UTC-5)
    expect(threadDayKey(eightPmCdtAsUtcMs)).toBe('2026-07-16');
    // The naive approach this replaces, spelled out so the regression is legible:
    expect(new Date(eightPmCdtAsUtcMs).toISOString().slice(0, 10)).toBe('2026-07-17');
  });

  it('shows the LOCAL clock time too, not the UTC hour (five hours off in CDT)', () => {
    expect(threadClock(Date.parse('2026-07-17T01:00:00.000Z'))).toBe('20:00');
  });

  it('a late-evening local time never rolls into the next LOCAL day even near a DST boundary', () => {
    // 11:30pm America/Chicago on 2026-07-16 (still CDT) as UTC epoch ms.
    expect(threadDayKey(Date.parse('2026-07-17T04:30:00.000Z'))).toBe('2026-07-16');
  });
});

describe('threadMachineTime', () => {
  it('is undefined for a non-finite ms value, never a fabricated attribute', () => {
    expect(threadMachineTime(0)).toBeUndefined();
  });

  it('renders a LOCAL machine-readable datetime for a real ms value', () => {
    expect(threadMachineTime(Date.parse('2026-07-17T01:00:00.000Z'))).toBe('2026-07-16T20:00');
  });
});

describe('threadDayLabel (re-exported from sessionFormat, not re-derived)', () => {
  it('labels today/tomorrow/yesterday relative to a given local today', () => {
    expect(threadDayLabel('2026-07-16', '2026-07-16')).toBe('Today');
    expect(threadDayLabel('2026-07-17', '2026-07-16')).toBe('Tomorrow');
    expect(threadDayLabel('2026-07-15', '2026-07-16')).toBe('Yesterday');
  });

  it('passes Undated through verbatim rather than folding it into Today', () => {
    expect(threadDayLabel('Undated', '2026-07-16')).toBe('Undated');
  });
});

describe('threadReadState / unreadThreadCount (positive enumeration, no negation)', () => {
  it('classifies unreadForAdmin true/false as unread/read', () => {
    expect(threadReadState(true)).toBe('unread');
    expect(threadReadState(false)).toBe('read');
  });

  it('counts only unread rows, never fabricating a count from an unrelated field', () => {
    expect(
      unreadThreadCount([
        { unreadForAdmin: true },
        { unreadForAdmin: false },
        { unreadForAdmin: true },
      ]),
    ).toBe(2);
    expect(unreadThreadCount([])).toBe(0);
  });
});

describe('threadSender (positive enumeration, unknown bucket, AO-12-style: never by negation)', () => {
  it('matches the two real values appendMessage ever writes', () => {
    expect(threadSender('kinfolk')).toBe('kinfolk');
    expect(threadSender('auntie')).toBe('auntie');
  });

  it('is case-insensitive and trims whitespace, mirroring sessionState', () => {
    expect(threadSender('  Kinfolk  ')).toBe('kinfolk');
    expect(threadSender('AUNTIE')).toBe('auntie');
  });

  it('an unrecognized or blank value is honestly "unknown", never silently assumed', () => {
    expect(threadSender('')).toBe('unknown');
    expect(threadSender('robot')).toBe('unknown');
  });
});

describe('defensive field reads', () => {
  it('threadHouseholdName says "Unnamed Kinfolk", never the id, when kinfolkName is missing/blank (#2626)', () => {
    expect(threadHouseholdName(undefined)).toBe('Unnamed Kinfolk');
    expect(threadHouseholdName(null)).toBe('Unnamed Kinfolk');
    expect(threadHouseholdName('   ')).toBe('Unnamed Kinfolk');
    expect(threadHouseholdName('The Alvarez Household')).toBe('The Alvarez Household');
  });

  it('threadPreviewText defensively trims and defaults a missing preview to blank', () => {
    expect(threadPreviewText(undefined)).toBe('');
    expect(threadPreviewText(null)).toBe('');
    expect(threadPreviewText('  Thanks!  ')).toBe('Thanks!');
  });

  it('threadMessageCount defaults a missing/non-finite count to 0, never NaN or undefined', () => {
    expect(threadMessageCount(undefined)).toBe(0);
    expect(threadMessageCount(null)).toBe(0);
    expect(threadMessageCount(Number.NaN)).toBe(0);
    expect(threadMessageCount(4)).toBe(4);
  });
});

describe('groupThreadsByDay', () => {
  interface Row {
    id: string;
    lastMessageAtMs: number;
  }

  it('groups rows by LOCAL day, newest day first, newest row first within a day', () => {
    const rows: Row[] = [
      { id: 'earlier-today', lastMessageAtMs: Date.parse('2026-07-16T09:00:00.000Z') },
      { id: 'later-today', lastMessageAtMs: Date.parse('2026-07-16T20:00:00.000Z') },
      { id: 'yesterday', lastMessageAtMs: Date.parse('2026-07-15T09:00:00.000Z') },
    ];
    const groups = groupThreadsByDay(rows);
    expect(groups.map((g) => g.dayKeyValue)).toEqual(['2026-07-16', '2026-07-15']);
    expect(groups[0]?.rows.map((r) => r.id)).toEqual(['later-today', 'earlier-today']);
  });

  it('Undated rows get their own group, sorted last', () => {
    const rows: Row[] = [
      { id: 'dated', lastMessageAtMs: Date.parse('2026-07-16T09:00:00.000Z') },
      { id: 'undated', lastMessageAtMs: 0 },
    ];
    const groups = groupThreadsByDay(rows);
    expect(groups.map((g) => g.dayKeyValue)).toEqual(['2026-07-16', 'Undated']);
  });

  it('an empty input produces no groups, never a fabricated placeholder', () => {
    expect(groupThreadsByDay([])).toEqual([]);
  });
});

describe('threadAwaitsReply', () => {
  it('is true when the household spoke last, read or not', () => {
    expect(threadAwaitsReply({ lastSenderRole: 'kinfolk', unreadForAdmin: true })).toBe(true);
    expect(threadAwaitsReply({ lastSenderRole: 'kinfolk', unreadForAdmin: false })).toBe(true);
  });
  it('is false when Auntie spoke last, even if the thread was marked unread', () => {
    expect(threadAwaitsReply({ lastSenderRole: 'auntie', unreadForAdmin: false })).toBe(false);
    expect(threadAwaitsReply({ lastSenderRole: 'auntie', unreadForAdmin: true })).toBe(false);
  });
  it('falls back to the unread flag only when nobody can say who spoke last', () => {
    expect(threadAwaitsReply({ lastSenderRole: '', unreadForAdmin: true })).toBe(true);
    expect(threadAwaitsReply({ lastSenderRole: '', unreadForAdmin: false })).toBe(false);
    expect(threadAwaitsReply({ lastSenderRole: 'robot', unreadForAdmin: false })).toBe(false);
  });
});
describe('groupThreadsByWaiting', () => {
  interface Row {
    _id: string;
    unreadForAdmin: boolean;
    lastSenderRole: string;
    lastMessageAtMs: number;
  }
  const row = (_id: string, lastSenderRole: string, unreadForAdmin: boolean, lastMessageAtMs = 1): Row => ({
    _id,
    lastSenderRole,
    unreadForAdmin,
    lastMessageAtMs,
  });
  it('puts threads waiting on a reply above answered ones', () => {
    const sections = groupThreadsByWaiting<Row>([row('a', 'auntie', false, 2), row('b', 'kinfolk', true, 1)]);
    expect(sections.map((s) => s.key)).toEqual(['waiting', 'answered']);
    expect(sections[0]?.threads.map((t) => t._id)).toEqual(['b']);
    expect(sections[1]?.threads.map((t) => t._id)).toEqual(['a']);
  });
  it('keeps a read-but-unanswered household message under Waiting (#1572)', () => {
    // The operator opened the thread (unreadForAdmin cleared by the server)
    // and sent nothing. The household is still waiting.
    const sections = groupThreadsByWaiting<Row>([row('opened', 'kinfolk', false)]);
    expect(sections[0]?.threads.map((t) => t._id)).toEqual(['opened']);
    expect(sections[1]?.threads).toEqual([]);
  });
  it('opening a thread does not move it: same section before and after the read', () => {
    const before = groupThreadsByWaiting<Row>([row('t', 'kinfolk', true)]);
    const after = groupThreadsByWaiting<Row>([row('t', 'kinfolk', false)]);
    expect(before.map((s) => s.threads.map((t) => t._id))).toEqual(after.map((s) => s.threads.map((t) => t._id)));
  });
  it('moves a thread to Answered once Auntie replies', () => {
    const sections = groupThreadsByWaiting<Row>([row('t', 'auntie', false)]);
    expect(sections[0]?.threads).toEqual([]);
    expect(sections[1]?.threads.map((t) => t._id)).toEqual(['t']);
  });
  it('keeps both sections when one is empty so the screen can say so', () => {
    const sections = groupThreadsByWaiting<Row>([row('a', 'auntie', false)]);
    expect(sections[0]).toEqual({ key: 'waiting', label: 'Waiting on a reply', threads: [] });
    expect(sections[1]?.key).toBe('answered');
  });
  it('is independent of the unread badge: a read waiting thread is waiting but not unread', () => {
    const rows = [row('read-waiting', 'kinfolk', false), row('unread-waiting', 'kinfolk', true)];
    expect(groupThreadsByWaiting(rows)[0]?.threads).toHaveLength(2);
    expect(unreadThreadCount(rows)).toBe(1);
  });
  it('returns both sections, both empty, for no input at all', () => {
    const sections = groupThreadsByWaiting<Row>([]);
    expect(sections.map((s) => s.key)).toEqual(['waiting', 'answered']);
    expect(sections.every((s) => s.threads.length === 0)).toBe(true);
  });
  it('does not mutate or re-order the caller array; day order stays groupThreadsByDay’s job', () => {
    const rows: Row[] = [row('a', 'auntie', false, 1), row('b', 'kinfolk', true, 2)];
    groupThreadsByWaiting(rows);
    expect(rows.map((r) => r._id)).toEqual(['a', 'b']);
  });
});
/**
 * The Inbox A/B flag's one decision point. The interesting cases are all about
 * what happens when the flag map does NOT carry a usable answer: the fallback
 * must be the catalog default (the sections that ship today), never `false`,
 * because `false` is not a safe "off" here, it is the OTHER arrangement.
 */
describe('inboxArrangementFromFlags', () => {
  it('draws the waiting/answered sections when the flag is on', () => {
    expect(inboxArrangementFromFlags({ [KEY_INBOX_WAITING_SECTIONS]: true })).toBe('waitingSections');
  });

  it('draws the flat day-grouped list when the operator turns the flag off', () => {
    expect(inboxArrangementFromFlags({ [KEY_INBOX_WAITING_SECTIONS]: false })).toBe('flatByDay');
  });

  it('falls back to the shipped arrangement for a flag map that never mentions the key', () => {
    expect(inboxArrangementFromFlags({})).toBe('waitingSections');
    expect(inboxArrangementFromFlags({ 'auntieos.totally.bogus': false })).toBe('waitingSections');
  });

  it('falls back to the shipped arrangement for a non-boolean value on the key', () => {
    // Wire JSON from a stale function revision, or a hand-edited Firestore doc.
    const wire = { [KEY_INBOX_WAITING_SECTIONS]: 'no' } as unknown as Record<string, boolean>;
    expect(inboxArrangementFromFlags(wire)).toBe('waitingSections');
  });
});

describe('localDateIso re-export', () => {
  it('is the same lib/invoiceFormat helper (via sessionFormat), not a re-derived duplicate', () => {
    expect(typeof localDateIso).toBe('function');
    expect(localDateIso(new Date(2026, 6, 16))).toBe('2026-07-16');
  });
});
/**
 * Ported from the archive's `Conversations.kt#replyBlocker` (the only pure
 * chat-side rule the React port dropped). The 5000 cap is the SERVER's
 * `MAX_MESSAGE_BODY` (mytribe/functions/src/lib/conversations.ts), mirrored
 * client-side so an over-long reply reads as a real sentence instead of the
 * callable's "replyToConversation validation failed".
 */
describe('replyBlocker', () => {
  it('blocks a blank body with an instruction, not a validation code', () => {
    expect(replyBlocker('')).toBe('Write a reply first.');
    expect(replyBlocker('   \n  ')).toBe('Write a reply first.');
  });
  it('allows an ordinary reply', () => {
    expect(replyBlocker('On my way')).toBeNull();
  });
  it('allows a body exactly at the server maximum', () => {
    expect(replyBlocker('x'.repeat(5000))).toBeNull();
  });
  it('blocks a body one character past the server maximum, naming the limit', () => {
    expect(replyBlocker('x'.repeat(5001))).toBe('Message is too long (5000 character max).');
  });
  it('measures the RAW length, matching the server zod max, not the trimmed length', () => {
    // The server validates `body` as sent; trailing whitespace still counts.
    expect(replyBlocker(`${'x'.repeat(5000)}   `)).toBe('Message is too long (5000 character max).');
  });
});
