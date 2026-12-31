import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  APPROVE_IN_PAST_CODE,
  RESCHEDULE_IN_PAST_CODE,
  classifyVisitWindow,
  countPassed,
  passedMoveAdvice,
  passedRequestAdvice,
  passedRequestMark,
  requestedVisitPassed,
  rescheduleIntoPastRefusal,
  timingOf,
  RESCHEDULE_IN_PAST_MESSAGE,
  VISIT_UNDERWAY_MESSAGE,
} from './pastVisit';

const NOW = Date.parse('2026-11-06T18:00:00.000Z');
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('classifyVisitWindow (#1574)', () => {
  it('names the three windows the server names', () => {
    expect(classifyVisitWindow(NOW + HOUR, NOW + 2 * HOUR, NOW)).toBe('ahead');
    expect(classifyVisitWindow(NOW - 2 * HOUR, NOW - HOUR, NOW)).toBe('ended');
    expect(classifyVisitWindow(NOW - HOUR, NOW + HOUR, NOW)).toBe('underway');
  });

  it('a start exactly at now is ahead, an end exactly at now has ended', () => {
    expect(classifyVisitWindow(NOW, NOW + HOUR, NOW)).toBe('ahead');
    expect(classifyVisitWindow(NOW - HOUR, NOW, NOW)).toBe('ended');
  });

  it('reads the ISO pair a create sends', () => {
    expect(timingOf({ startTime: iso(NOW - 2 * HOUR), endTime: iso(NOW - HOUR) }, NOW)).toBe('ended');
  });
});

describe('rescheduleIntoPastRefusal (#1574)', () => {
  it('refuses a start that has passed, with the server sentence', () => {
    expect(rescheduleIntoPastRefusal(iso(NOW - 1), NOW)).toBe(RESCHEDULE_IN_PAST_MESSAGE);
  });

  it('lets a start still ahead through, and leaves an unreadable one to the caller', () => {
    expect(rescheduleIntoPastRefusal(iso(NOW), NOW)).toBeNull();
    expect(rescheduleIntoPastRefusal('not a time', NOW)).toBeNull();
  });
});

describe('a requested visit whose time has passed (#2907)', () => {
  const TODAY = '2026-11-06';

  it('counts a start exactly at now as ahead, as the server does', () => {
    expect(requestedVisitPassed({ startTimeMs: NOW }, NOW, TODAY)).toBe(false);
    expect(requestedVisitPassed({ startTimeMs: NOW - 1 }, NOW, TODAY)).toBe(true);
  });

  it('reads a night with no start time by its date, and tonight is still ahead', () => {
    expect(requestedVisitPassed({ startTimeMs: null, requestedDate: '2026-11-05' }, NOW, TODAY)).toBe(true);
    expect(requestedVisitPassed({ startTimeMs: null, requestedDate: TODAY }, NOW, TODAY)).toBe(false);
  });

  it('leaves a visit with no time and no date to the server', () => {
    expect(requestedVisitPassed({ startTimeMs: null, requestedDate: null }, NOW, TODAY)).toBe(false);
    expect(countPassed([], NOW, TODAY)).toEqual({ passed: 0, total: 0 });
  });

  it('says nothing while every visit is ahead', () => {
    expect(passedRequestMark({ passed: 0, total: 3 })).toBeNull();
    expect(passedRequestAdvice({ passed: 0, total: 3 })).toBeNull();
  });
  it.each([
    [1, 1, 'Time passed', /^The time this request asked for has passed.*New visit/],
    [3, 3, 'Time passed', /^Every visit in this request has passed.*New visit/],
    [1, 3, '1 of 3 visits passed', /^1 of the 3 visits in this request has passed.*New booking/],
    [2, 3, '2 of 3 visits passed', /^2 of the 3 visits in this request have passed.*New booking/],
  ])('%i of %i passed', (passed, total, mark, advice) => {
    expect(passedRequestMark({ passed, total })).toBe(mark);
    expect(passedRequestAdvice({ passed, total })).toMatch(advice);
  });

  it('offers a move from the booking only for a visit that is booked', () => {
    expect(passedMoveAdvice(true)).toMatch(/move it to another time from the booking/);
    expect(passedMoveAdvice(false)).not.toMatch(/move it to another time/);
  });
});
/**
 * The client shows these sentences before sending; the server sends them when
 * it refuses. They must be the same words, so this reads the server's file.
 */
describe('the sentences match the server (#1574)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const server = readFileSync(resolve(here, '../../../mytribe/functions/src/lib/pastVisit.ts'), 'utf8');
  const flat = server.replace(/\s*\n\s*/g, ' ');

  it.each([
    ['RESCHEDULE_IN_PAST_MESSAGE', RESCHEDULE_IN_PAST_MESSAGE],
    ['VISIT_UNDERWAY_MESSAGE', VISIT_UNDERWAY_MESSAGE],
  ])('%s', (_name, sentence) => {
    expect(flat).toContain(`'${sentence}'`);
  });
  it.each([
    ['APPROVE_IN_PAST_CODE', APPROVE_IN_PAST_CODE],
    ['RESCHEDULE_IN_PAST_CODE', RESCHEDULE_IN_PAST_CODE],
  ])('%s (#2907)', (name, code) => {
    expect(flat).toContain(`export const ${name} = '${code}'`);
  });
});
