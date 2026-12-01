import { describe, beforeAll, afterAll, it, expect } from 'vitest';
import {
  blastBlocker,
  sendTimeError,
  cancelNotice,
  fieldLabel,
  fieldValuesToData,
  fireAtMsFrom,
  fireLabelInZone,
  sendTimeLine,
  zoneInWords,
  BLAST_CHECK_FIRST,
  mergeFieldsToData,
  parseUidList,
  pickableAccounts,
  scheduleNotice,
  sendingLabel,
} from './marketingBlastEdit';

describe('parseUidList', () => {
  it('splits on commas, spaces and newlines, because a pasted column has no commas', () => {
    expect(parseUidList('u1,u2\nu3 u4')).toEqual(['u1', 'u2', 'u3', 'u4']);
  });

  it('drops blanks and de-dupes, so one account is never scheduled the same blast twice', () => {
    expect(parseUidList(' u1 , ,u1,\n\nu2 ')).toEqual(['u1', 'u2']);
  });

  it('returns [] for a blank field', () => {
    expect(parseUidList('  \n ')).toEqual([]);
  });
});

describe('fireAtMsFrom', () => {
  // #1158: the device is America/Los_Angeles, the business America/Chicago.
  let originalTz: string | undefined;
  beforeAll(() => {
    originalTz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
  });
  afterAll(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it('reads the pair on the BUSINESS clock: a 9:00 send fires at 9:00 Chicago', () => {
    // 9:00 Chicago (CDT) is 14:00Z. Read on the LA device it would be 16:00Z,
    // and read as UTC it would be 09:00Z.
    expect(fireAtMsFrom('2026-06-03', '09:00', 'America/Chicago')).toBe(Date.UTC(2026, 5, 3, 14, 0));
  });

  it('labels a send instant on the business clock', () => {
    expect(fireLabelInZone(Date.UTC(2026, 5, 3, 14, 0), 'America/Chicago')).toBe('Jun 3, 2026 09:00');
    expect(fireLabelInZone(0, 'America/Chicago')).toBe('no send time');
  });
  it('#2064: the line under the send time reads the day and the zone in words, never the zone id', () => {
    const line = sendTimeLine(Date.UTC(2026, 11, 31, 15, 0), 'America/Chicago');
    expect(line).toBe('Sends Dec 31, 2026 09:00, Central Time.');
    expect(line).not.toContain('America/');
    expect(zoneInWords('Not/AZone', Date.UTC(2026, 0, 1))).toBe('AZone time');
  });

  it('is null when either half is missing, rather than defaulting to today', () => {
    expect(fireAtMsFrom('', '09:00', 'America/Chicago')).toBeNull();
    expect(fireAtMsFrom('2026-06-03', '', 'America/Chicago')).toBeNull();
  });

  it('is null for an unparseable pair', () => {
    expect(fireAtMsFrom('not-a-date', '09:00', 'America/Chicago')).toBeNull();
  });
});

describe('mergeFieldsToData', () => {
  it('builds the record from named rows', () => {
    expect(mergeFieldsToData([{ key: ' headline ', value: 'Hello' }])).toEqual({ headline: 'Hello' });
  });

  it('drops a row with no key, which could never match a template token', () => {
    expect(mergeFieldsToData([{ key: '', value: 'orphan' }])).toEqual({});
  });

  it('lets a later row win, so the last thing typed is what is sent', () => {
    expect(
      mergeFieldsToData([
        { key: 'cta', value: 'first' },
        { key: 'cta', value: 'second' },
      ]),
    ).toEqual({ cta: 'second' });
  });

  it('keeps a blank VALUE, which is a real choice, unlike a blank key', () => {
    expect(mergeFieldsToData([{ key: 'note', value: '' }])).toEqual({ note: '' });
  });
});

describe('blastBlocker', () => {
  const now = 1_800_000_000_000;
  const audience = { criteria: { kind: 'all' } } as const;

  it('blocks with no audience first, before complaining about the time', () => {
    expect(blastBlocker(null, null, now, undefined)).toBe('Choose an audience first.');
  });

  it('blocks on a missing send time', () => {
    expect(blastBlocker(audience, null, now, undefined)).toBe('Pick a date and a time to send.');
  });

  it('blocks a time the server would refuse as past', () => {
    expect(blastBlocker(audience, now - 120_000, now, undefined)).toBe('That send time has already passed.');
  });

  it('#1593: the send time\'s own refusal does not wait for an audience', () => {
    expect(sendTimeError(now - 120_000, now)).toBe('That send time has already passed.');
    expect(sendTimeError(Date.UTC(2020, 0, 1), now)).toBe('That send time has already passed.');
    expect(sendTimeError(now - 30_000, now)).toBeNull();
    expect(sendTimeError(now + 60_000, now)).toBeNull();
    expect(sendTimeError(null, now)).toBeNull();
  });
  it('allows a time inside the server\'s own 60 second grace window', () => {
    expect(blastBlocker(audience, now - 30_000, now, 3)).toBeNull();
  });

  it('blocks once a preview has proven the audience reaches nobody', () => {
    expect(blastBlocker(audience, now + 60_000, now, 0)).toBe(
      'This audience reaches nobody. Widen it, or check who has opted in.',
    );
  });

  it('#2065: an audience not checked yet waits for the check, so the button does not flip once the count lands', () => {
    expect(blastBlocker(audience, now + 60_000, now, undefined)).toBe(BLAST_CHECK_FIRST);
  });
  it('#2065: a check that failed does not hold the schedule; the server still refuses an empty audience', () => {
    expect(blastBlocker(audience, now + 60_000, now, undefined, [], true)).toBeNull();
  });

  it('allows a previewed audience that reaches someone', () => {
    expect(blastBlocker(audience, now + 60_000, now, 12)).toBeNull();
  });
});
describe('scheduleNotice (#814)', () => {
  const counts = { dispatched: 9, suppressed: 1, failed: 0, queued: 10, audienceSize: 10 };
  it('reports a fresh blast with its counts', () => {
    expect(scheduleNotice({ ...counts, deduped: false, pending: false }, 'Fri 9am')).toBe(
      'Scheduled for Fri 9am. 9 queued, 1 suppressed.',
    );
  });
  it('names the failures separately when there are some', () => {
    expect(scheduleNotice({ ...counts, failed: 2, deduped: false, pending: false }, 'Fri 9am')).toContain(
      '2 failed',
    );
  });
  it('says a deduped reply was the campaign that already existed, not a second one', () => {
    const text = scheduleNotice({ ...counts, deduped: true, pending: false }, 'Fri 9am');
    expect(text).toContain('You already scheduled this campaign');
    expect(text).toContain('Nothing went out twice');
    expect(text).toContain('9 queued');
    expect(text).not.toContain('Scheduled for Fri 9am.');
  });
  it('leaves the counts out entirely while the first attempt is still queueing', () => {
    // They are a snapshot of a fan-out in progress. Printing them as a total
    // would be the confident wrong number this codebase keeps refusing to draw.
    const text = scheduleNotice({ ...counts, deduped: true, pending: true }, 'Fri 9am');
    expect(text).toContain('still queueing');
    expect(text).not.toContain('9 queued');
  });
  /**
   * #823: the hand-off reply, which is now the ORDINARY one for any audience
   * past about sixty households. The old copy said "Scheduled for Fri 9am. 61
   * queued, 4 suppressed." for a send that was a tenth done, which is the exact
   * confident-wrong-number the deduped branch above already refuses.
   */
  it('says where a handed-off fan-out reached, out of how many, and that it continues', () => {
    const text = scheduleNotice(
      { ...counts, dispatched: 61, suppressed: 4, deduped: false, pending: true, queued: 65, audienceSize: 900 },
      'Fri 9am',
    );
    expect(text).toContain('Scheduled for Fri 9am');
    expect(text).toContain('65 of 900');
    expect(text).toContain('carries on in the background');
    // Never the per-channel totals, which describe one leg and not the send.
    expect(text).not.toContain('61 queued, 4 suppressed');
  });
});
describe('sendingLabel (#823)', () => {
  it('reads as the mock does: how many of how many', () => {
    expect(sendingLabel(256, 410, false)).toBe('256 of 410 queued');
  });
  it('names a stalled fan-out rather than calling it slow', () => {
    // "still sending" about a campaign that stopped moving twenty minutes ago is
    // a progress bar telling a lie.
    const text = sendingLabel(256, 410, true);
    expect(text).toContain('Stopped at 256 of 410');
    expect(text).toContain('picks up again');
  });
  it('does not invent a denominator for a campaign written before the roster existed', () => {
    expect(sendingLabel(12, 0, false)).toBe('12 queued');
  });
});
describe('cancelNotice (#823)', () => {
  it('says Cancelled only when the fan-out was already finished', () => {
    expect(cancelNotice({ cancelled: 3, stopped: true, neverQueued: 0 })).toBe(
      'Cancelled. 3 queued notifications removed.',
    );
  });
  it('refuses to claim a mid-fan-out cancel finished, because the server refused to', () => {
    // The callable stamps a request and the sweep confirms it. Saying
    // "Cancelled" here would restore exactly the dishonesty #823 removed from
    // the server: a row that reads cancelled while the loop keeps queueing.
    const text = cancelNotice({ cancelled: 120, stopped: false, neverQueued: 780 });
    expect(text).toContain('Stopping.');
    expect(text).toContain('120 queued notifications removed');
    expect(text).toContain('780 were never queued');
    expect(text).not.toContain('Cancelled.');
  });
  it('gets the singular right for one removed copy', () => {
    expect(cancelNotice({ cancelled: 1, stopped: true, neverQueued: 0 })).toContain('1 queued notification removed');
  });
});

describe('fieldLabel (#1587)', () => {
  it('turns a token spelling into a label an operator can read', () => {
    expect(fieldLabel('firstName')).toBe('First name');
    expect(fieldLabel('nextVisit.date')).toBe('Next visit date');
    expect(fieldLabel('promo_code')).toBe('Promo code');
    expect(fieldLabel('link')).toBe('Link');
  });

  it('never returns a blank label', () => {
    expect(fieldLabel('.')).toBe('.');
  });
});

describe('fieldValuesToData (#1587)', () => {
  it('sends only the fields the template names, trimmed', () => {
    expect(fieldValuesToData({ link: ' https://x.test ', promo: 'SPRING', stale: 'x' }, ['link', 'promo'])).toEqual({
      link: 'https://x.test',
      promo: 'SPRING',
    });
  });

  it('leaves a blank value out, so the field reads as missing rather than as an empty string', () => {
    expect(fieldValuesToData({ link: '   ', promo: '' }, ['link', 'promo'])).toEqual({});
  });
});

describe('blastBlocker with missing merge fields (#1587)', () => {
  const now = Date.UTC(2026, 5, 1);
  const audience = { criteria: { kind: 'all' as const } };

  it('names the fields to fill in, readably', () => {
    expect(blastBlocker(audience, now + 3_600_000, now, 4, ['eventDate', 'link'])).toBe(
      'Fill in Event date, Link before scheduling. The email would go out with a gap there.',
    );
  });

  it('reports the audience, time and reach problems before the missing fields', () => {
    expect(blastBlocker(null, null, now, undefined, ['link'])).toBe('Choose an audience first.');
    expect(blastBlocker(audience, now + 3_600_000, now, 0, ['link'])).toMatch(/reaches nobody/);
  });

  it('lets a blast with nothing missing through', () => {
    expect(blastBlocker(audience, now + 3_600_000, now, 4, [])).toBeNull();
  });
});

describe('pickableAccounts (#1587)', () => {
  const rows = [
    { firstName: 'Paula', lastName: 'Brandt', email: 'paula@hanasamku.com', uid: 'u-paula', status: 'active' },
    { firstName: 'dre', lastName: 'East', email: 'dre@hanasamku.com', uid: ' u-dre ', status: 'active' },
    { firstName: 'Sam', lastName: 'Okafor', email: '', uid: '', status: 'active' },
    { firstName: '', lastName: '', email: 'ghost@hanasamku.com', status: 'active' },
    { firstName: 'Old', lastName: 'Timer', uid: 'u-old', status: 'Archived' },
  ];

  it('offers households with a linked login by name, sorted, and trims the uid it will send', () => {
    const { accounts } = pickableAccounts(rows);
    expect(accounts.map((a) => [a.name, a.uid])).toEqual([
      ['dre East', 'u-dre'],
      ['Paula Brandt', 'u-paula'],
    ]);
  });

  it('lists households with no linked login separately, by name or email, instead of dropping them silently', () => {
    expect(pickableAccounts(rows).withoutAccount).toEqual(['ghost@hanasamku.com', 'Sam Okafor']);
  });

  it('leaves archived households out of both lists', () => {
    const { accounts, withoutAccount } = pickableAccounts(rows);
    expect(accounts.some((a) => a.uid === 'u-old')).toBe(false);
    expect(withoutAccount.some((n) => n.includes('Timer'))).toBe(false);
  });

  it('never prints a raw id as a name', () => {
    expect(pickableAccounts([{ uid: 'u1', status: 'active' }]).accounts[0]?.name).toBe('Unnamed household');
  });
});
