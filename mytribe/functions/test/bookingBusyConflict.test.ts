import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ writeAuditEntryFn: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.writeAuditEntryFn }));

import {
  decodeGoogleBusySlot,
  findBookingBusyConflicts,
  formatBookingBusyConflictMessage,
  formatBusyWindow,
  utcDateRangeForVisits,
  loadGoogleBusySlots,
  guardBookingBusyConflict,
  isBusyConflictBlockingEnabled,
  BOOKING_BUSY_CONFLICT_CODE,
  type DecodedBusySlot,
} from '../src/lib/bookingBusyConflict';
import { busyIntervalToSlots } from '../src/lib/googleBusySlot';
import { windowClockFor } from '../src/lib/visitWindowLabel';

beforeEach(() => {
  mocks.writeAuditEntryFn.mockReset();
  mocks.writeAuditEntryFn.mockResolvedValue('audit-1');
});

function slot(over: Partial<DecodedBusySlot> & { docId: string; startMs: number; endMs: number }): DecodedBusySlot {
  return { ...over };
}

// ── decodeGoogleBusySlot (pure) ──────────────────────────────────────────────

describe('decodeGoogleBusySlot', () => {
  it('decodes a same-day slot to real UTC instants', () => {
    const d = decodeGoogleBusySlot('s1', { date: '2026-08-07', startTime: '14:00', endTime: '15:30', source: 'GOOGLE_BUSY_IMPORT' });
    expect(d).not.toBeNull();
    expect(d!.startMs).toBe(Date.parse('2026-08-07T14:00:00.000Z'));
    expect(d!.endMs).toBe(Date.parse('2026-08-07T15:30:00.000Z'));
  });

  it('rolls the end to the next UTC day when endTime <= startTime (spans midnight)', () => {
    const d = decodeGoogleBusySlot('s1', { date: '2026-08-07', startTime: '22:00', endTime: '02:00' });
    expect(d!.startMs).toBe(Date.parse('2026-08-07T22:00:00.000Z'));
    expect(d!.endMs).toBe(Date.parse('2026-08-08T02:00:00.000Z'));
  });

  it('treats an exactly-equal start/end as a 24h block rather than zero-length', () => {
    const d = decodeGoogleBusySlot('s1', { date: '2026-08-07', startTime: '09:00', endTime: '09:00' });
    expect(d!.endMs - d!.startMs).toBe(24 * 60 * 60 * 1000);
  });

  it('#1160: prefers startMs/endMs and never reads a business wall clock as UTC', () => {
    // 14:00 to 15:00 CDT, as the sync writes it since #1160.
    const d = decodeGoogleBusySlot('s1', {
      date: '2026-10-05',
      startTime: '14:00',
      endTime: '15:00',
      startMs: Date.parse('2026-10-05T19:00:00Z'),
      endMs: Date.parse('2026-10-05T20:00:00Z'),
      source: 'GOOGLE_BUSY_IMPORT',
    });
    expect(d!.startMs).toBe(Date.parse('2026-10-05T19:00:00Z'));
    expect(d!.endMs).toBe(Date.parse('2026-10-05T20:00:00Z'));
  });
  it('#1160: falls back to the legacy UTC strings when the instants are missing or unusable', () => {
    for (const bad of [{}, { startMs: 'x', endMs: 'y' }, { startMs: 200, endMs: 100 }]) {
      const d = decodeGoogleBusySlot('s1', { date: '2026-10-05', startTime: '19:00', endTime: '20:00', ...bad });
      expect(d!.startMs).toBe(Date.parse('2026-10-05T19:00:00Z'));
    }
  });
  it('returns null for a malformed date/time triple rather than throwing', () => {
    expect(decodeGoogleBusySlot('s1', { date: 'not-a-date', startTime: '09:00', endTime: '10:00' })).toBeNull();
    expect(decodeGoogleBusySlot('s1', { date: '2026-08-07', startTime: 'xx', endTime: '10:00' })).toBeNull();
    expect(decodeGoogleBusySlot('s1', {})).toBeNull();
    expect(decodeGoogleBusySlot('s1', { date: '2026-08-07', startTime: '09:00' })).toBeNull();
  });
});

// ── findBookingBusyConflicts (pure, timezone-agnostic ms math) ──────────────

describe('findBookingBusyConflicts', () => {
  const busy = slot({ docId: 'b1', startMs: 1_800_000_000_000, endMs: 1_800_003_600_000 }); // 1h window

  it('exact edges do not conflict (half-open interval)', () => {
    // visit ends exactly when the busy block starts
    expect(
      findBookingBusyConflicts([{ startTimeMs: busy.startMs - 3600_000, endTimeMs: busy.startMs }], [busy]),
    ).toHaveLength(0);
    // visit starts exactly when the busy block ends
    expect(
      findBookingBusyConflicts([{ startTimeMs: busy.endMs, endTimeMs: busy.endMs + 3600_000 }], [busy]),
    ).toHaveLength(0);
  });

  it('a visit starting exactly when the busy block starts DOES conflict', () => {
    expect(
      findBookingBusyConflicts([{ startTimeMs: busy.startMs, endTimeMs: busy.startMs + 60_000 }], [busy]),
    ).toHaveLength(1);
  });

  it('a visit entirely contained inside the busy block conflicts', () => {
    const r = findBookingBusyConflicts(
      [{ startTimeMs: busy.startMs + 600_000, endTimeMs: busy.startMs + 900_000 }],
      [busy],
    );
    expect(r).toHaveLength(1);
    expect(r[0].slot.docId).toBe('b1');
  });

  it('a visit that contains the whole busy block conflicts', () => {
    expect(
      findBookingBusyConflicts([{ startTimeMs: busy.startMs - 60_000, endTimeMs: busy.endMs + 60_000 }], [busy]),
    ).toHaveLength(1);
  });

  it('a visit spanning only the busy block\'s start edge conflicts', () => {
    expect(
      findBookingBusyConflicts([{ startTimeMs: busy.startMs - 60_000, endTimeMs: busy.startMs + 60_000 }], [busy]),
    ).toHaveLength(1);
  });

  it('a visit spanning only the busy block\'s end edge conflicts', () => {
    expect(
      findBookingBusyConflicts([{ startTimeMs: busy.endMs - 60_000, endTimeMs: busy.endMs + 60_000 }], [busy]),
    ).toHaveLength(1);
  });

  it('a disjoint visit does not conflict', () => {
    expect(
      findBookingBusyConflicts([{ startTimeMs: busy.startMs - 7_200_000, endTimeMs: busy.startMs - 3_600_000 }], [busy]),
    ).toHaveLength(0);
  });

  it('a point-in-time visit (no endTimeMs) landing inside a slot conflicts', () => {
    expect(findBookingBusyConflicts([{ startTimeMs: busy.startMs + 100 }], [busy])).toHaveLength(1);
  });

  it('a point-in-time visit landing outside a slot does not conflict', () => {
    expect(findBookingBusyConflicts([{ startTimeMs: busy.endMs + 100 }], [busy])).toHaveLength(0);
  });

  it('is pure epoch-ms math: works identically for values far apart in time / any offset', () => {
    // A slot and visit chosen with no relationship to any calendar/timezone
    // boundary at all, just raw integers, to prove nothing here reaches for
    // Date-local getters (getHours etc.) that would vary by TZ.
    const bigSlot = slot({ docId: 'far', startMs: 4_102_444_800_001, endMs: 4_102_448_400_001 });
    expect(
      findBookingBusyConflicts([{ startTimeMs: 4_102_446_000_000, endTimeMs: 4_102_447_000_000 }], [bigSlot]),
    ).toHaveLength(1);
  });

  it('checks every visit against every slot and reports each conflict with its own visitIndex', () => {
    const slotA = slot({ docId: 'a', startMs: 1000, endMs: 2000 });
    const slotB = slot({ docId: 'b', startMs: 5000, endMs: 6000 });
    const r = findBookingBusyConflicts(
      [
        { startTimeMs: 1500, endTimeMs: 1600 }, // conflicts with slotA
        { startTimeMs: 3000, endTimeMs: 3100 }, // conflicts with nothing
        { startTimeMs: 5500, endTimeMs: 5600 }, // conflicts with slotB
      ],
      [slotA, slotB],
    );
    expect(r).toHaveLength(2);
    expect(r[0].visitIndex).toBe(0);
    expect(r[0].slot.docId).toBe('a');
    expect(r[1].visitIndex).toBe(2);
    expect(r[1].slot.docId).toBe('b');
  });

  it('skips a visit whose startTimeMs is not a finite number, rather than throwing', () => {
    expect(() =>
      findBookingBusyConflicts([{ startTimeMs: Number.NaN, endTimeMs: 100 }], [busy]),
    ).not.toThrow();
    expect(findBookingBusyConflicts([{ startTimeMs: Number.NaN }], [busy])).toHaveLength(0);
  });

  it('no busy slots at all means no conflicts', () => {
    expect(findBookingBusyConflicts([{ startTimeMs: 1000, endTimeMs: 2000 }], [])).toHaveLength(0);
  });
});

describe('formatBusyWindow (#1164)', () => {
  // October: Chicago is CDT, UTC-5. 19:00Z is 2:00 PM on the schedule.
  const at = (iso: string) => Date.parse(iso);
  it('words a same-day, same-meridiem window in the business zone', () => {
    expect(formatBusyWindow(at('2026-10-05T19:00:00Z'), at('2026-10-05T20:00:00Z'), 'America/Chicago')).toBe('Oct 5, 2:00-3:00 PM');
  });
  it('keeps both meridiems when the window crosses noon', () => {
    expect(formatBusyWindow(at('2026-10-05T16:00:00Z'), at('2026-10-05T18:30:00Z'), 'America/Chicago')).toBe('Oct 5, 11:00 AM-1:30 PM');
  });
  it('names both days when the window crosses business midnight, and uses the business day not the UTC day', () => {
    // 03:00Z Oct 6 is 10:00 PM Oct 5 in Chicago; 07:00Z is 2:00 AM Oct 6.
    expect(formatBusyWindow(at('2026-10-06T03:00:00Z'), at('2026-10-06T07:00:00Z'), 'America/Chicago')).toBe('Oct 5, 10:00 PM to Oct 6, 2:00 AM');
  });
  it('gives just the start for a point-in-time visit', () => {
    expect(formatBusyWindow(at('2026-10-05T19:30:00Z'), null, 'America/Chicago')).toBe('Oct 5, 2:30 PM');
  });
  it('follows the stored zone, and falls back to the ruled America/Chicago when it is unusable', () => {
    expect(formatBusyWindow(at('2026-10-05T19:00:00Z'), at('2026-10-05T20:00:00Z'), 'America/New_York')).toBe('Oct 5, 3:00-4:00 PM');
    expect(formatBusyWindow(at('2026-10-05T19:00:00Z'), at('2026-10-05T20:00:00Z'), 'Not/AZone')).toBe('Oct 5, 2:00-3:00 PM');
    expect(formatBusyWindow(at('2026-10-05T19:00:00Z'), at('2026-10-05T20:00:00Z'), '')).toBe('Oct 5, 2:00-3:00 PM');
  });
  it('#1828: words the window on a 24-hour clock for the admin', () => {
    expect(formatBusyWindow(at('2026-10-05T19:00:00Z'), at('2026-10-05T20:00:00Z'), 'America/Chicago', '24h')).toBe('Oct 5, 14:00-15:00');
    expect(formatBusyWindow(at('2026-10-05T14:05:00Z'), at('2026-10-05T18:30:00Z'), 'America/Chicago', '24h')).toBe('Oct 5, 09:05-13:30');
    expect(formatBusyWindow(at('2026-10-06T03:00:00Z'), at('2026-10-06T07:00:00Z'), 'America/Chicago', '24h')).toBe('Oct 5, 22:00 to Oct 6, 02:00');
    expect(formatBusyWindow(at('2026-10-06T05:30:00Z'), null, 'America/Chicago', '24h')).toBe('Oct 6, 00:30');
  });
  it('#1828: a household reads 12-hour, staff and the system read 24-hour', () => {
    expect(windowClockFor('PRIMARY')).toBe('12h');
    expect(windowClockFor('SECONDARY')).toBe('12h');
    expect(windowClockFor('AUNTIE')).toBe('24h');
    expect(windowClockFor('SYSTEM')).toBe('24h');
  });
  it('never emits UTC wording, an em dash or an en dash', () => {
    const out = formatBusyWindow(at('2026-10-05T19:00:00Z'), at('2026-10-05T20:00:00Z'), 'America/Chicago');
    expect(out).not.toMatch(/UTC|\u2014|\u2013/);
  });
});
describe('formatBookingBusyConflictMessage', () => {
  it('names every conflicting visit and its window in the business zone, 1-indexed for the reader', () => {
    const msg = formatBookingBusyConflictMessage(
      [
        {
          visitIndex: 0,
          visitStartMs: Date.parse('2026-10-05T19:30:00Z'),
          visitEndMs: Date.parse('2026-10-05T20:30:00Z'),
          slot: slot({ docId: 's1', startMs: Date.parse('2026-10-05T19:00:00Z'), endMs: Date.parse('2026-10-05T20:00:00Z') }),
        },
        {
          visitIndex: 2,
          visitStartMs: Date.parse('2026-10-06T14:00:00Z'),
          visitEndMs: null,
          slot: slot({ docId: 's2', startMs: Date.parse('2026-10-06T14:00:00Z'), endMs: Date.parse('2026-10-06T15:00:00Z') }),
        },
      ],
      'America/Chicago',
    );
    expect(msg).toBe(
      'This time is not available: visit 1 (Oct 5, 2:30-3:30 PM) conflicts with a Google Calendar busy block (Oct 5, 2:00-3:00 PM); ' +
        'visit 3 (Oct 6, 9:00 AM) conflicts with a Google Calendar busy block (Oct 6, 9:00-10:00 AM).',
    );
    expect(msg).not.toContain('UTC');
  });
});
// ── utcDateRangeForVisits (pure) ─────────────────────────────────────────────

describe('utcDateRangeForVisits', () => {
  it('pads a single visit\'s day by one on each side', () => {
    const r = utcDateRangeForVisits([
      { startTimeMs: Date.parse('2026-08-07T14:00:00.000Z'), endTimeMs: Date.parse('2026-08-07T15:00:00.000Z') },
    ]);
    expect(r).toEqual({ fromDate: '2026-08-06', toDate: '2026-08-08' });
  });

  it('spans the min start to the max end across multiple visits', () => {
    const r = utcDateRangeForVisits([
      { startTimeMs: Date.parse('2026-08-07T14:00:00.000Z') },
      { startTimeMs: Date.parse('2026-08-20T14:00:00.000Z') },
    ]);
    expect(r!.fromDate).toBe('2026-08-06');
    expect(r!.toDate).toBe('2026-08-21');
  });

  it('returns null when no visit has a resolvable window', () => {
    expect(utcDateRangeForVisits([{ startTimeMs: Number.NaN }])).toBeNull();
    expect(utcDateRangeForVisits([])).toBeNull();
  });
});

// ── loadGoogleBusySlots (Firestore query shape, against the query-enforcing mockDb) ──

describe('loadGoogleBusySlots', () => {
  it('queries booking_time_slots by a single date range (no composite filter) and decodes matches', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } },
          // Outside the padded range entirely.
          { id: 'gbi-2', data: { date: '2020-01-01', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    const result = await loadGoogleBusySlots(ctx.db as any, [
      { startTimeMs: Date.parse('2026-08-07T13:00:00.000Z'), endTimeMs: Date.parse('2026-08-07T16:00:00.000Z') },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].docId).toBe('gbi-1');
  });

  it('filters out non-GOOGLE_BUSY_IMPORT rows in the same date window (INTERNAL_MANUAL blocks are out of scope)', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'manual-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'INTERNAL_MANUAL' } },
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '16:00', endTime: '17:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    const result = await loadGoogleBusySlots(ctx.db as any, [
      { startTimeMs: Date.parse('2026-08-07T13:00:00.000Z'), endTimeMs: Date.parse('2026-08-07T18:00:00.000Z') },
    ]);
    expect(result.map((r) => r.docId)).toEqual(['gbi-1']);
  });

  it('skips a GOOGLE_BUSY_IMPORT row with malformed date/time fields rather than throwing', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'bad-1', data: { date: '2026-08-07', startTime: '', endTime: '', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    const result = await loadGoogleBusySlots(ctx.db as any, [
      { startTimeMs: Date.parse('2026-08-07T13:00:00.000Z') },
    ]);
    expect(result).toHaveLength(0);
  });

  it('returns empty with no Firestore read at all when every visit has an unresolvable window', async () => {
    const ctx = buildDbMock({
      queryDocs: { booking_time_slots: [{ id: 'gbi-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } }] },
    });
    const result = await loadGoogleBusySlots(ctx.db as any, [{ startTimeMs: Number.NaN }]);
    expect(result).toHaveLength(0);
  });
});

// ── guardBookingBusyConflict (the one call every write path makes) ──────────

describe('guardBookingBusyConflict', () => {
  it('resolves silently when the collection is empty', async () => {
    const ctx = buildDbMock({});
    await expect(
      guardBookingBusyConflict({
        firestore: ctx.db as any,
        visits: [{ startTimeMs: Date.parse('2026-08-07T14:00:00.000Z'), endTimeMs: Date.parse('2026-08-07T15:00:00.000Z') }],
        actorUid: 'u1',
        actorRole: 'PRIMARY',
      }),
    ).resolves.toBeUndefined();
    expect(mocks.writeAuditEntryFn).not.toHaveBeenCalled();
  });

  it('resolves silently when busy slots exist but none overlap the candidate visit', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '09:00', endTime: '10:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    await expect(
      guardBookingBusyConflict({
        firestore: ctx.db as any,
        visits: [{ startTimeMs: Date.parse('2026-08-07T14:00:00.000Z'), endTimeMs: Date.parse('2026-08-07T15:00:00.000Z') }],
        actorUid: 'u1',
        actorRole: 'PRIMARY',
      }),
    ).resolves.toBeUndefined();
  });

  it('throws failed-precondition naming the date/time window when a conflict is found and not overridden', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    let thrown: any;
    try {
      await guardBookingBusyConflict({
        firestore: ctx.db as any,
        visits: [{ startTimeMs: Date.parse('2026-08-07T14:15:00.000Z'), endTimeMs: Date.parse('2026-08-07T14:45:00.000Z') }],
        actorUid: 'u1',
        actorRole: 'PRIMARY',
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeTruthy();
    expect(thrown.code).toBe('failed-precondition');
    // #2213: a household reads its OWN visit's window, in the ruled America/Chicago
    // (no settings doc here), never the office's busy block, its calendar, or UTC.
    expect(thrown.message).toBe('We are not free then: Aug 7, 9:15-9:45 AM. Pick another time.');
    expect(thrown.message).not.toMatch(/Google|Calendar|busy|UTC/);
    expect(thrown.details).toEqual({ code: BOOKING_BUSY_CONFLICT_CODE, conflicts: [{ visitIndex: 0 }] });
    expect(mocks.writeAuditEntryFn).not.toHaveBeenCalled();
  });

  // #1160: the 14:30 visit is 19:30 UTC in October (CDT).
  const visit1430Chicago = {
    startTimeMs: Date.parse('2026-10-05T19:30:00Z'),
    endTimeMs: Date.parse('2026-10-05T20:30:00Z'),
  };
  it('#1164: words the refusal in the stored business zone: a block drawn at 2:00 PM reads 2:00 PM', async () => {
    const [row] = busyIntervalToSlots(
      { start: '2026-10-05T19:00:00Z', end: '2026-10-05T20:00:00Z' },
      'cal-x',
      'now',
      'America/Chicago',
    );
    const ctx = buildDbMock({
      docs: { 'business_settings/business_settings': { timeZone: 'America/Chicago' } },
      queryDocs: { booking_time_slots: [{ id: 'gbi-new', data: { ...row } }] },
    });
    const thrown: any = await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [visit1430Chicago],
      actorUid: 'u1',
      actorRole: 'PRIMARY',
    }).catch((e) => e);
    expect(thrown.message).toBe('We are not free then: Oct 5, 2:30-3:30 PM. Pick another time.');
  });
  it('#2213: in Time Blocks mode a household is told the block it asked for, never a clock window', async () => {
    const [row] = busyIntervalToSlots(
      { start: '2026-10-05T19:00:00Z', end: '2026-10-05T20:00:00Z' },
      'cal-x',
      'now',
      'America/Chicago',
    );
    const ctx = buildDbMock({
      docs: {
        'business_settings/business_settings': {
          timeZone: 'America/Chicago',
          allowTimeBlockBooking: true,
          allowSpecificTimeBooking: false,
          defaultBookingMode: 'TIME_BLOCK',
          timeBlocks: [{ id: 'midday', label: 'Midday', startTime: '11:00', endTime: '15:00', active: true }],
        },
      },
      queryDocs: { booking_time_slots: [{ id: 'gbi-new', data: { ...row } }] },
    });
    const thrown: any = await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [{ ...visit1430Chicago, timeBlockId: 'midday' }],
      actorUid: 'u1',
      actorRole: 'SECONDARY',
    }).catch((e) => e);
    expect(thrown.message).toBe('We are not free then: Midday (11 AM to 3 PM) on Oct 5. Pick another block or day.');
    expect(thrown.message).not.toMatch(/2:30|3:30|Google/);
  });
  it('#2213: the office keeps its own sentence, naming the busy block', async () => {
    const [row] = busyIntervalToSlots(
      { start: '2026-10-05T19:00:00Z', end: '2026-10-05T20:00:00Z' },
      'cal-x',
      'now',
      'America/Chicago',
    );
    const ctx = buildDbMock({
      docs: { 'business_settings/business_settings': { timeZone: 'America/Chicago' } },
      queryDocs: { booking_time_slots: [{ id: 'gbi-new', data: { ...row } }] },
    });
    const thrown: any = await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [visit1430Chicago],
      actorUid: 'u1',
      actorRole: 'AUNTIE',
    }).catch((e) => e);
    expect(thrown.message).toMatch(/^This time is not available: visit 1 \(.*\) conflicts with a Google Calendar busy block/);
    expect(thrown.details.conflicts[0]).toMatchObject({ visitIndex: 0, slotDocId: 'gbi-new' });
  });
  it('#1164: the override audit description uses the same business-zone wording', async () => {
    const [row] = busyIntervalToSlots(
      { start: '2026-10-05T19:00:00Z', end: '2026-10-05T20:00:00Z' },
      'cal-x',
      'now',
      'America/Chicago',
    );
    const ctx = buildDbMock({
      docs: { 'business_settings/business_settings': { timeZone: 'America/Chicago' } },
      queryDocs: { booking_time_slots: [{ id: 'gbi-new', data: { ...row } }] },
    });
    await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [visit1430Chicago],
      actorUid: 'u1',
      actorRole: 'AUNTIE',
      override: true,
    });
    const description = mocks.writeAuditEntryFn.mock.calls[0][0].description as string;
    // #1828: an admin override is worded on the admin's 24-hour clock.
    expect(description).toContain('Oct 5, 14:00-15:00');
    expect(description).not.toContain('UTC');
  });
  it('#1160: refuses a 14:30 Chicago visit over a 14:00 to 15:00 Chicago busy row written by the sync', async () => {
    const [row] = busyIntervalToSlots(
      { start: '2026-10-05T19:00:00Z', end: '2026-10-05T20:00:00Z' },
      'cal-x',
      'now',
      'America/Chicago',
    );
    expect(row).toMatchObject({ date: '2026-10-05', startTime: '14:00', endTime: '15:00' });
    const ctx = buildDbMock({ queryDocs: { booking_time_slots: [{ id: 'gbi-new', data: { ...row } }] } });
    await expect(
      guardBookingBusyConflict({ firestore: ctx.db as any, visits: [visit1430Chicago], actorUid: 'u1', actorRole: 'PRIMARY' }),
    ).rejects.toMatchObject({ code: 'failed-precondition', details: { code: BOOKING_BUSY_CONFLICT_CODE } });
  });
  it('#1160: does not refuse a 09:30 Chicago visit over that same row (its wall clock is not UTC)', async () => {
    const [row] = busyIntervalToSlots(
      { start: '2026-10-05T19:00:00Z', end: '2026-10-05T20:00:00Z' },
      'cal-x',
      'now',
      'America/Chicago',
    );
    const ctx = buildDbMock({ queryDocs: { booking_time_slots: [{ id: 'gbi-new', data: { ...row } }] } });
    await expect(
      guardBookingBusyConflict({
        firestore: ctx.db as any,
        // 14:30 UTC, which is where the row would sit if its 14:00 were read as UTC.
        visits: [{ startTimeMs: Date.parse('2026-10-05T14:30:00Z'), endTimeMs: Date.parse('2026-10-05T15:00:00Z') }],
        actorUid: 'u1',
        actorRole: 'PRIMARY',
      }),
    ).resolves.toBeUndefined();
  });
  it('#1160: a legacy UTC row (no startMs) still refuses the 14:30 Chicago visit', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-legacy', data: { date: '2026-10-05', startTime: '19:00', endTime: '20:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    await expect(
      guardBookingBusyConflict({ firestore: ctx.db as any, visits: [visit1430Chicago], actorUid: 'u1', actorRole: 'PRIMARY' }),
    ).rejects.toMatchObject({ code: 'failed-precondition' });
  });
  it('names EVERY conflicting visit, not just the first', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } },
          { id: 'gbi-2', data: { date: '2026-08-08', startTime: '09:00', endTime: '10:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    await expect(
      guardBookingBusyConflict({
        firestore: ctx.db as any,
        visits: [
          { startTimeMs: Date.parse('2026-08-07T14:15:00.000Z'), endTimeMs: Date.parse('2026-08-07T14:45:00.000Z') },
          { startTimeMs: Date.parse('2026-08-08T09:15:00.000Z'), endTimeMs: Date.parse('2026-08-08T09:45:00.000Z') },
        ],
        actorUid: 'u1',
        actorRole: 'PRIMARY',
      }),
    ).rejects.toMatchObject({
      message: 'We are not free then: Aug 7, 9:15-9:45 AM; Aug 8, 4:15-4:45 AM. Pick another time.',
    });
  });

  it('when overridden, does not throw, writes the visit through, and audits exactly what was overridden', async () => {
    const ctx = buildDbMock({
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [{ startTimeMs: Date.parse('2026-08-07T14:15:00.000Z'), endTimeMs: Date.parse('2026-08-07T14:45:00.000Z') }],
      actorUid: 'admin1',
      actorRole: 'AUNTIE',
      override: true,
      auditContext: { kinfolkId: 'kf1' },
    });
    expect(mocks.writeAuditEntryFn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'BOOKING_BUSY_CONFLICT_OVERRIDDEN',
        actorRole: 'AUNTIE',
        actorUid: 'admin1',
        payload: expect.objectContaining({ kinfolkId: 'kf1' }),
      }),
    );
    const call = mocks.writeAuditEntryFn.mock.calls[0][0];
    expect(call.payload.conflicts).toHaveLength(1);
    expect(call.payload.conflicts[0].slotDocId).toBe('gbi-1');
  });

  it('override with no actual conflict never audits (nothing was overridden)', async () => {
    const ctx = buildDbMock({});
    await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [{ startTimeMs: Date.parse('2026-08-07T14:15:00.000Z') }],
      actorUid: 'admin1',
      actorRole: 'AUNTIE',
      override: true,
    });
    expect(mocks.writeAuditEntryFn).not.toHaveBeenCalled();
  });
});

// ── "Block bookings during busy events" (issue #517) ────────────────────────

/**
 * The differential pair the issue's acceptance asks for: ONE conflict fixture,
 * checked with the operator's switch on and again with it off. The first case
 * is what the switch buys; the second is the proof it is a real switch and not
 * a stored boolean nothing reads. Flip `enableConflictDetection` and the first
 * test fails, which is the point of writing them as a pair.
 */
describe('guardBookingBusyConflict — enableConflictDetection gates the refusal', () => {
  /** One visit landing squarely inside one imported Google busy block. */
  function conflictingCall(settings: Record<string, unknown> | null) {
    const ctx = buildDbMock({
      docs: { 'business_settings/business_settings': settings },
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    return guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [{ startTimeMs: Date.parse('2026-08-07T14:15:00.000Z'), endTimeMs: Date.parse('2026-08-07T14:45:00.000Z') }],
      actorUid: 'u1',
      actorRole: 'PRIMARY',
    });
  }

  it('ON: refuses the booking that lands on the imported busy block', async () => {
    await expect(conflictingCall({ enableConflictDetection: true })).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { code: BOOKING_BUSY_CONFLICT_CODE },
    });
  });

  it('OFF: admits the SAME booking on the SAME busy block', async () => {
    await expect(conflictingCall({ enableConflictDetection: false })).resolves.toBeUndefined();
  });

  it('OFF does not audit: nothing was overridden by a person, the gate is just not armed', async () => {
    await conflictingCall({ enableConflictDetection: false });
    expect(mocks.writeAuditEntryFn).not.toHaveBeenCalled();
  });

  it('absent field means ON, so a settings doc written before the field still refuses', async () => {
    await expect(conflictingCall({ businessName: 'TribeTails' })).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it('a missing settings doc means ON, never a silently open gate', async () => {
    await expect(conflictingCall(null)).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('reads settings only when a conflict was actually found', async () => {
    const ctx = buildDbMock({
      docs: { 'business_settings/business_settings': { enableConflictDetection: false } },
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '09:00', endTime: '10:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [{ startTimeMs: Date.parse('2026-08-07T14:00:00.000Z'), endTimeMs: Date.parse('2026-08-07T15:00:00.000Z') }],
      actorUid: 'u1',
      actorRole: 'PRIMARY',
    });
    expect(ctx.db.doc('business_settings/business_settings').get).not.toHaveBeenCalled();
  });

  it('OFF still admits when the caller also passed override (no double refusal path)', async () => {
    const ctx = buildDbMock({
      docs: { 'business_settings/business_settings': { enableConflictDetection: false } },
      queryDocs: {
        booking_time_slots: [
          { id: 'gbi-1', data: { date: '2026-08-07', startTime: '14:00', endTime: '15:00', source: 'GOOGLE_BUSY_IMPORT' } },
        ],
      },
    });
    await guardBookingBusyConflict({
      firestore: ctx.db as any,
      visits: [{ startTimeMs: Date.parse('2026-08-07T14:15:00.000Z'), endTimeMs: Date.parse('2026-08-07T14:45:00.000Z') }],
      actorUid: 'admin1',
      actorRole: 'AUNTIE',
      override: true,
    });
    expect(mocks.writeAuditEntryFn).not.toHaveBeenCalled();
  });
});

describe('isBusyConflictBlockingEnabled', () => {
  it('decodes only an explicit false as off', async () => {
    const on = buildDbMock({ docs: { 'business_settings/business_settings': { enableConflictDetection: true } } });
    const off = buildDbMock({ docs: { 'business_settings/business_settings': { enableConflictDetection: false } } });
    const absent = buildDbMock({ docs: { 'business_settings/business_settings': {} } });
    const missing = buildDbMock({});
    expect(await isBusyConflictBlockingEnabled(on.db as any)).toBe(true);
    expect(await isBusyConflictBlockingEnabled(off.db as any)).toBe(false);
    expect(await isBusyConflictBlockingEnabled(absent.db as any)).toBe(true);
    expect(await isBusyConflictBlockingEnabled(missing.db as any)).toBe(true);
  });
});
