import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatCalendarDay, formatStampDay } from './time';
import { humanizeDate, isUnreadableDueDate } from './invoiceFormat';
import { paymentDayLabel, sessionDayLabel } from './invoiceLedger';
import { adminDayLabel, minutesToClock, minutesToTime } from './coveragePackage';
import { formatInviteDate } from '../api/members';
import { pendingTaleRows, waitingTaleRows } from './dashboardInsights';
import type { GeneratedDraftRow } from '../api/drafts';
import type { WaitingKinTales } from './useWaitingKinTales';

/**
 * #2914: a day with no clock is a calendar day, and no time zone may move it.
 * Every case below runs under a zone west of Greenwich (where `new Date('2026-11-12')`,
 * UTC midnight, reads as Nov 11) and one east of it (where it reads Nov 12).
 */
const ZONES = ['America/Los_Angeles', 'Pacific/Auckland'] as const;

describe.each(ZONES)('admin day shape in %s', (zone) => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env['TZ'];
    process.env['TZ'] = zone;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env['TZ'];
    else process.env['TZ'] = saved;
  });

  it('the test zone is the one asked for', () => {
    // 2026-11-12T03:00Z is Nov 11 evening in Los Angeles and Nov 12 afternoon in Auckland.
    expect(new Date('2026-11-12T03:00:00Z').getDate()).toBe(zone === 'America/Los_Angeles' ? 11 : 12);
  });

  it('a calendar day keeps its own digits', () => {
    expect(formatCalendarDay('2026-11-12')).toBe('Nov 12, 2026');
    expect(formatStampDay('2026-11-12')).toBe('Nov 12, 2026');
    expect(humanizeDate('2026-11-12')).toBe('Nov 12, 2026');
    expect(humanizeDate('2026-01-01')).toBe('Jan 1, 2026');
    expect(humanizeDate('2026-12-31')).toBe('Dec 31, 2026');
  });

  it('an invoice day written in words reads the same day', () => {
    expect(humanizeDate('November 12, 2026')).toBe('Nov 12, 2026');
    expect(humanizeDate('Nov 12 2026')).toBe('Nov 12, 2026');
  });

  it('a payment or visit business day is not moved by the viewer zone', () => {
    // 01:30Z on Jul 21 is still Jul 20 in Chicago, wherever the admin sits.
    expect(paymentDayLabel('2026-07-21T01:30:00Z', 'America/Chicago')).toBe('Jul 20, 2026');
    expect(sessionDayLabel({ completedAt: null, startTime: '2026-07-10T14:00:00Z' }, 'America/Chicago')).toBe('Jul 10, 2026');
  });

  it('an invite date from a stored instant reads on the viewer calendar, not as ISO', () => {
    // 12:00Z is May 26 in Los Angeles and May 27 in Auckland: the viewer's calendar decides.
    expect(formatInviteDate('2026-05-26T12:00:00.000Z')).toBe(zone === 'America/Los_Angeles' ? 'May 26, 2026' : 'May 27, 2026');
    expect(formatInviteDate('2026-05-26T12:00:00.000Z')).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe('what stays as stored', () => {
  it('a day this app cannot read is shown as stored, and is still flagged unreadable', () => {
    for (const raw of ['Net 14', '07/14/2026', 'sometime in July']) {
      expect(humanizeDate(raw)).toBe(raw);
      expect(formatCalendarDay(raw)).toBeNull();
      expect(isUnreadableDueDate(raw)).toBe(true);
    }
  });
  it('a day that is not on the calendar is shown as stored, never as a made-up date', () => {
    for (const raw of ['2026-13-45', '2026-02-30']) {
      expect(humanizeDate(raw)).toBe(raw);
      expect(formatCalendarDay(raw)).toBeNull();
    }
  });
  it('a stamp that names no day is shown whole, not cut to its first ten characters', () => {
    expect(paymentDayLabel('July 20th, paid by check')).toBe('July 20th, paid by check');
    expect(paymentDayLabel(null)).toBe('no date recorded');
  });
  it('a blank value is nothing, not a date', () => {
    expect(formatCalendarDay('')).toBeNull();
    expect(formatCalendarDay(null)).toBeNull();
    expect(formatStampDay('')).toBeNull();
    expect(formatInviteDate('whenever')).toBeNull();
    expect(formatInviteDate(null)).toBeNull();
  });
  it('a zone name the browser cannot read falls back to the viewer day instead of throwing', () => {
    expect(formatStampDay('2026-05-26T12:00:00.000Z', 'Not/AZone')).toMatch(/^May 2[67], 2026$/);
  });
});

describe('formatStampDay reads an instant on the zone it is given', () => {
  it('Chicago, Berlin and the viewer can disagree about the day', () => {
    // 2026-07-21T01:30Z
    expect(formatStampDay('2026-07-21T01:30:00Z', 'America/Chicago')).toBe('Jul 20, 2026');
    expect(formatStampDay('2026-07-21T01:30:00Z', 'Europe/Berlin')).toBe('Jul 21, 2026');
  });
});

describe('Package Builder: the editor is 24-hour, the household quote is not', () => {
  it('minutesToClock is the admin clock', () => {
    expect(minutesToClock(450)).toBe('07:30');
    expect(minutesToClock(1320)).toBe('22:00');
    expect(minutesToClock(0)).toBe('00:00');
    expect(minutesToClock(1440 + 60)).toBe('01:00');
  });
  it('minutesToTime still words the quote a household reads', () => {
    expect(minutesToTime(450)).toBe('7:30 AM');
  });
  it('adminDayLabel counts on the calendar and names the year', () => {
    expect(adminDayLabel('2026-12-30', 0)).toBe('Dec 30, 2026');
    expect(adminDayLabel('2026-12-30', 3)).toBe('Jan 2, 2027');
    expect(adminDayLabel('2026-03-07', 1)).toBe('Mar 8, 2026');
    expect(adminDayLabel('', 0)).toBe('');
    expect(adminDayLabel('2026-02-30', 0)).toBe('');
  });
});

describe('Home: KinTales pending', () => {
  const draft = (over: Record<string, unknown>): GeneratedDraftRow =>
    ({
      _id: 'g1',
      kinfolkName: 'The Whitfields',
      communicationType: 'visit report',
      generatedCopy: 'Hello there',
      status: 'pending',
      createdOn: '2026-11-12T15:00:00.000Z',
      ...over,
    }) as unknown as GeneratedDraftRow;

  it('writes the day as "Nov 12, 2026", never the ISO text', () => {
    const rows = pendingTaleRows([draft({})]);
    expect(rows[0]?.meta).toBe('DRAFT · The Whitfields · Nov 12, 2026');
    expect(rows[0]?.meta).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
  it('a visit KinTale still in draft reads the same way', () => {
    const waiting: WaitingKinTales = {
      drafts: [],
      reports: [{ _id: 'r1', kinfolkName: 'The Whitfields', title: '', bodyCopy: 'Hi', createdAt: '2026-11-12T15:00:00.000Z' }],
    } as unknown as WaitingKinTales;
    const rows = waitingTaleRows(waiting);
    expect(rows[0]?.meta).toBe('DRAFT · The Whitfields · Nov 12, 2026');
  });
  it('a date that cannot be read leaves the day out instead of printing a fragment', () => {
    const rows = pendingTaleRows([draft({ createdOn: 'sometime' })]);
    expect(rows[0]?.meta).toBe('DRAFT · The Whitfields');
  });
});
