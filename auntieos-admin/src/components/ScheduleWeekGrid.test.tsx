// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { EMPTY_BOOKING_CATALOG } from '../lib/bookingFormat';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ScheduleWeekGrid } from './ScheduleWeekGrid';
import { HOUR_HEIGHT_PX, SNAP_MINUTES_ON, rescheduleTimesForDrop } from '../lib/scheduleGrid';
import type { ScheduleSessionEntry, BusySlotEntry } from '../api/schedule';
import { businessWallClockToMs } from '../lib/businessZoneTime';
import { groupBlockedSlotsByDate } from '../lib/scheduleFormat';

/**
 * The pointer half of #397 M13. The ARITHMETIC is pinned next door in
 * `lib/scheduleGrid.test.ts`; what this suite owns is the gesture: that a press
 * that never travels is a click, that one that does reports the day and minute
 * it landed on, and that a keyboard user is never stranded.
 *
 * jsdom has no `PointerEvent` constructor and no layout. Both are handled
 * rather than worked around: React binds `onPointerDown` to the native
 * `pointerdown` type, so a `MouseEvent` of that type reaches the handler with
 * real `clientX`/`clientY`, and the one measurement the component takes
 * (`getBoundingClientRect` on a day column, for its width) is stubbed
 * per-test so a cross-day drag is a real assertion rather than a coincidence.
 */

/**
 * #1158: the DEVICE is America/Los_Angeles and the BUSINESS is America/Chicago,
 * two hours apart. The grid is drawn on the business clock, so every time below
 * is a Chicago wall clock, and a block that leaked the device zone would sit two
 * rows higher than the one asserted.
 */
const BIZ = 'America/Chicago';
let originalTz: string | undefined;
beforeAll(() => {
  originalTz = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
});
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});
const pad = (n: number) => String(n).padStart(2, '0');
/** A Chicago wall clock on 2026-07-16 (or `day`), as the UTC instant a session stores. */
const bizIso = (hh: number, mm: number, day = '2026-07-16') =>
  new Date(businessWallClockToMs(day, `${pad(hh)}:${pad(mm)}`, BIZ)!).toISOString();

const DAYS = ['2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16', '2026-07-17', '2026-07-18', '2026-07-19'];
/** Width of one day column once jsdom is told what a column is (see stubColumnWidth). */
const COLUMN_WIDTH = 100;

function session(over: Partial<ScheduleSessionEntry> = {}): ScheduleSessionEntry {
  return {
    _id: 'sess-1',
    kinfolkId: 'kf1',
    kinfolkName: 'The Whitfields',
    kinIds: [],
    serviceType: 'Dog Walk',
    // 9:00 to 10:30 on the BUSINESS clock (14:00Z to 15:30Z).
    startTime: bizIso(9, 0),
    arrivedAt: '',
    endTime: bizIso(10, 30),
    status: 'SCHEDULED',
    completedAt: '',
    notes: '',
    ...over,
  } as ScheduleSessionEntry;
}

const onSelectDay = vi.fn();
const onOpenSession = vi.fn();
const onDrop = vi.fn();

beforeEach(() => {
  onSelectDay.mockReset();
  onOpenSession.mockReset();
  onDrop.mockReset();
});

function renderGrid(rows: ScheduleSessionEntry[], busy: BusySlotEntry[] = []) {
  const byDay = new Map<string, ScheduleSessionEntry[]>();
  byDay.set('2026-07-16', rows);
  const busyByDate = new Map<string, BusySlotEntry[]>();
  if (busy.length > 0) busyByDate.set('2026-07-16', busy);
  return render(
    <ScheduleWeekGrid
      days={DAYS}
      businessZone={BIZ}
      today="2026-07-16"
      selected="2026-07-16"
      byDay={byDay}
      busyByDate={busyByDate}
      catalog={EMPTY_BOOKING_CATALOG}
      snapMinutes={SNAP_MINUTES_ON}
      pendingSessionId={null}
      onSelectDay={onSelectDay}
      onOpenSession={onOpenSession}
      onDrop={onDrop}
    />,
  );
}

/** jsdom lays nothing out, so the one width the component measures is stated here. */
function stubColumnWidth(width = COLUMN_WIDTH) {
  for (const column of document.querySelectorAll('.schedule-grid__day')) {
    (column as HTMLElement).getBoundingClientRect = () =>
      ({ width, height: 540, top: 0, left: 0, right: width, bottom: 540, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  }
}

function block(): HTMLElement {
  return screen.getByRole('button', { name: /The Whitfields/i });
}

/** One press-move-release, in client coordinates. */
function drag(el: HTMLElement, dx: number, dy: number) {
  fireEvent(el, new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 100 }));
  fireEvent(el, new MouseEvent('pointermove', { bubbles: true, clientX: 100 + dx, clientY: 100 + dy }));
  fireEvent(el, new MouseEvent('pointerup', { bubbles: true, clientX: 100 + dx, clientY: 100 + dy }));
}

describe('ScheduleWeekGrid', () => {
  it('draws a visit at its business start, with the height its duration earns', () => {
    renderGrid([session()]);
    const el = block();
    // 9:00 is one hour into an 8a grid; 90 minutes is one and a half rows.
    expect(el.style.top).toBe(`${HOUR_HEIGHT_PX}px`);
    expect(el.style.height).toBe(`${HOUR_HEIGHT_PX * 1.5}px`);
    expect(el).toHaveTextContent('09:00');
  });

  it('a press that never travels is a click: it opens the sheet and writes nothing', () => {
    renderGrid([session()]);
    stubColumnWidth();
    drag(block(), 2, 3); // inside the 5px threshold
    expect(onOpenSession).toHaveBeenCalledWith('sess-1');
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('a real vertical drag reports the snapped minute it landed on, same day', () => {
    renderGrid([session()]);
    stubColumnWidth();
    // 54px is one hour down from 9:00; 7px more is 7.8 minutes, which floors to
    // the 10:00 quarter-hour rather than nudging the visit to 10:07.
    drag(block(), 0, HOUR_HEIGHT_PX + 7);
    expect(onDrop).toHaveBeenCalledTimes(1);
    const drop = onDrop.mock.calls[0]![0];
    expect(drop.targetDayIso).toBe('2026-07-16');
    expect(drop.dropMinuteOfDay).toBe(10 * 60);
  });

  /**
   * THE ASSERTION THAT MATTERS: the end is the visit's own 90-minute span moved
   * whole, never a length read off where the pointer stopped.
   */
  it('the times a drop maps to keep the visit exactly as long', () => {
    renderGrid([session()]);
    stubColumnWidth();
    drag(block(), 0, HOUR_HEIGHT_PX);
    const drop = onDrop.mock.calls[0]![0];
    const times = rescheduleTimesForDrop(drop.session, drop.targetDayIso, drop.dropMinuteOfDay, SNAP_MINUTES_ON, BIZ);
    expect(times).toEqual({
      startTime: bizIso(10, 0),
      endTime: bizIso(11, 30),
    });
  });

  it('a visit at 14:00 Chicago draws on the 14:00 row, and a drop on the 15:00 row sends 15:00 Chicago (#1158)', () => {
    // 19:00Z is 14:00 in Chicago and 12:00 on the LA device.
    renderGrid([session({ startTime: '2026-07-16T19:00:00.000Z', endTime: '2026-07-16T20:00:00.000Z' })]);
    stubColumnWidth();
    const el = block();
    expect(el.dataset['startMinute']).toBe(String(14 * 60));
    expect(el.style.top).toBe(`${HOUR_HEIGHT_PX * 6}px`);
    expect(el).toHaveTextContent('14:00');
    drag(el, 0, HOUR_HEIGHT_PX);
    const drop = onDrop.mock.calls[0]![0];
    expect(drop.dropMinuteOfDay).toBe(15 * 60);
    const times = rescheduleTimesForDrop(drop.session, drop.targetDayIso, drop.dropMinuteOfDay, SNAP_MINUTES_ON, BIZ);
    // 15:00 Chicago (CDT) is 20:00Z. Built on the LA device it would be 22:00Z.
    expect(times).toEqual({ startTime: '2026-07-16T20:00:00.000Z', endTime: '2026-07-16T21:00:00.000Z' });
  });

  it('a busy block and a visit at the same business hour sit on the same row (#1158)', () => {
    // The operator blocked 14:00 to 15:00 on the business clock (#1155), and a
    // visit starts at 14:00 Chicago. On the LA device the visit used to draw at 12:00.
    renderGrid(
      [session({ startTime: '2026-07-16T19:00:00.000Z', endTime: '2026-07-16T20:00:00.000Z' })],
      [{ _id: 'slot-1', date: '2026-07-16', startTime: '14:00', endTime: '15:00', slotType: 'BLOCKED', source: 'INTERNAL_MANUAL' }],
    );
    const busy = document.querySelector('.schedule-grid__busy') as HTMLElement;
    expect(busy.style.top).toBe(block().style.top);
  });

  it('a Google busy import of 14:00 to 15:00 Chicago draws on the 14:00 row beside a 14:00 visit (#1160)', () => {
    // The row exactly as busyIntervalToSlots writes it for 19:00Z to 20:00Z
    // (mytribe/functions/test/googleBusySlot.test.ts). Before #1160 it stored
    // 19:00 to 20:00 and drew five hours late.
    const google: BusySlotEntry = {
      _id: 'gbi-1',
      date: '2026-07-16',
      startTime: '14:00',
      endTime: '15:00',
      startMs: Date.parse('2026-07-16T19:00:00Z'),
      endMs: Date.parse('2026-07-16T20:00:00Z'),
      slotType: 'BLOCKED',
      source: 'GOOGLE_BUSY_IMPORT',
    };
    const grouped = groupBlockedSlotsByDate([google]);
    renderGrid(
      [session({ startTime: '2026-07-16T19:00:00.000Z', endTime: '2026-07-16T20:00:00.000Z' })],
      grouped.get('2026-07-16') ?? [],
    );
    const busy = document.querySelector('.schedule-grid__busy') as HTMLElement;
    expect(busy).not.toBeNull();
    expect(busy.style.top).toBe(block().style.top);
    expect(busy.style.top).toBe(`${6 * HOUR_HEIGHT_PX}px`);
  });
  it('a sideways drag moves the visit to another day at the same hour', () => {
    renderGrid([session()]);
    stubColumnWidth();
    drag(block(), COLUMN_WIDTH * 2, 0); // two columns to the right of Thursday
    const drop = onDrop.mock.calls[0]![0];
    expect(drop.targetDayIso).toBe('2026-07-18');
    expect(drop.dropMinuteOfDay).toBe(9 * 60);
  });

  it('a drag past the end of the week stops at the last column, never off the grid', () => {
    renderGrid([session()]);
    stubColumnWidth();
    drag(block(), 2000, 0);
    expect(onDrop.mock.calls[0]![0].targetDayIso).toBe('2026-07-19');
  });

  it('a drag below the grid lands on the last snappable minute inside it', () => {
    renderGrid([session()]);
    stubColumnWidth();
    drag(block(), 0, 5000);
    expect(onDrop.mock.calls[0]![0].dropMinuteOfDay).toBe(17 * 60 + 45);
  });

  /**
   * The keyboard path (#397 M13's accessibility half): a block is a real
   * button, Enter opens the detail sheet, and the sheet's Reschedule form
   * writes through the same callable the drag does. A keyboard user is never
   * asked to perform a gesture.
   */
  it('Enter and Space open the detail sheet rather than moving anything', () => {
    renderGrid([session()]);
    const el = block();
    expect(el.tagName).toBe('BUTTON');
    fireEvent.keyDown(el, { key: 'Enter' });
    fireEvent.keyDown(el, { key: ' ' });
    expect(onOpenSession).toHaveBeenCalledTimes(2);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('a busy block is a static overlay, never a control', () => {
    renderGrid([], [{ _id: 'slot-1', date: '2026-07-16', startTime: '09:00', endTime: '10:00', slotType: 'BLOCKED' }]);
    const busy = screen.getByText('Busy');
    expect(busy.closest('button')).toBeNull();
  });

  /**
   * #755: the mock tints every block by its service type and says where a
   * busy block came from. The tone rides `data-tone`, the attribute the kit
   * resolves to `--den-tone`, so the block, the month cell and the legend
   * swatch all read one mapping.
   */
  it('a visit block carries its service tone, and a busy block its start and source', () => {
    renderGrid(
      [session({ serviceType: 'House Sit' })],
      [
        { _id: 'g', date: '2026-07-16', startTime: '11:00', endTime: '12:00', slotType: 'BLOCKED', source: 'GOOGLE_BUSY_IMPORT' },
        { _id: 'm', date: '2026-07-16', startTime: '13:00', endTime: '14:00', slotType: 'BLOCKED', source: 'INTERNAL_MANUAL' },
      ],
    );
    // #2026: the mock's house-sit pink.
    expect(block()).toHaveAttribute('data-tone', 'pink');
    const [mirror, manual] = Array.from(document.querySelectorAll('.schedule-grid__busy')) as [HTMLElement, HTMLElement];
    expect(mirror).toHaveTextContent('11:00');
    expect(mirror).toHaveTextContent('From Google Calendar');
    expect(manual).toHaveTextContent('13:00');
    expect(manual).not.toHaveTextContent('From Google Calendar');
  });

  it('a visit already being written cannot be grabbed again', () => {
    const byDay = new Map([['2026-07-16', [session()]]]);
    render(
      <ScheduleWeekGrid
        days={DAYS}
        businessZone={BIZ}
        today="2026-07-16"
        selected="2026-07-16"
        byDay={byDay}
        busyByDate={new Map()}
        catalog={EMPTY_BOOKING_CATALOG}
        snapMinutes={SNAP_MINUTES_ON}
        pendingSessionId="sess-1"
        onSelectDay={onSelectDay}
        onOpenSession={onOpenSession}
        onDrop={onDrop}
      />,
    );
    expect(block()).toBeDisabled();
  });

  /**
   * #1606: the week reaches every visit. It used to stop at 8a to 6p and hide a
   * 6:30 visit behind a footer that did not name the day; the grid now grows
   * in whole hours to include it.
   */
  it('a visit before 8a or after 6p gets its own rows instead of a footer line', () => {
    renderGrid([
      session({ _id: 'early', startTime: bizIso(6, 0), endTime: bizIso(7, 0) }),
      session({ _id: 'late', startTime: bizIso(18, 30), endTime: bizIso(19, 0) }),
    ]);
    const labels = Array.from(document.querySelectorAll('.schedule-grid__time')).map((el) => el.textContent);
    expect(labels[0]).toBe('06:00');
    expect(labels[labels.length - 1]).toBe('18:00');
    expect(document.querySelector('[data-session-id="early"]')).not.toBeNull();
    const late = document.querySelector('[data-session-id="late"]') as HTMLElement;
    expect(late).not.toBeNull();
    // 18:30 is 750 minutes below a 6a top edge, at 0.9px a minute.
    expect(late.style.top).toBe(`${(HOUR_HEIGHT_PX * 750) / 60}px`);
    expect(screen.queryByText(/outside the/)).toBeNull();
  });

  it('a week with nothing outside 8a to 6p keeps the 8a to 6p grid', () => {
    renderGrid([session()]);
    const labels = Array.from(document.querySelectorAll('.schedule-grid__time')).map((el) => el.textContent);
    expect(labels).toHaveLength(10);
    expect(labels[0]).toBe('08:00');
  });

  /** #1606: a half-hour block names its household beside the time, not below it where it was cut off. */
  it('a short block carries the household on the time line', () => {
    renderGrid([session({ _id: 'short', startTime: bizIso(9, 0), endTime: bizIso(9, 30) })]);
    const short = document.querySelector('[data-session-id="short"]') as HTMLElement;
    expect(short.className).toContain('schedule-grid__block--compact');
    expect(short).toHaveTextContent('09:00');
    expect(short.querySelector('.schedule-grid__block-name')?.textContent).not.toBe('');
  });

  it('the day headers still pick the agenda day', () => {
    renderGrid([session()]);
    fireEvent.click(screen.getByRole('button', { name: '2026-07-18' }));
    expect(onSelectDay).toHaveBeenCalledWith('2026-07-18');
  });
});

/**
 * The "now" line (#696).
 *
 * The mock draws a coral rule with the clock beside it across today's column;
 * this grid had none. The gap sat unrecorded because the walk that found the
 * month view ran at 1:44am, hours outside the drawn 8a-6p window, so the line
 * would have been absent there either way and the mark could only say
 * "unverified".
 *
 * Clock-pinned, because "is the line at 11:18" is not a question a test can ask
 * of the real time of day. `renderGrid` fixes today at 2026-07-16, so the date
 * set here has to match it for the line to have a column to sit in.
 */
describe('ScheduleWeekGrid now line', () => {
  function nowLine(): HTMLElement | null {
    return document.querySelector('.schedule-grid__day--today .schedule-grid__now');
  }

  /** Pins the clock to a BUSINESS wall clock on 2026-07-16, the grid's today. */
  function atBusinessTime(hour: number, minute: number, run: () => void): void {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(Date.parse(bizIso(hour, minute))));
      run();
    } finally {
      vi.useRealTimers();
    }
  }

  it('draws the line at the current minute, in today’s column, with the clock beside it', () => {
    atBusinessTime(11, 18, () => {
      renderGrid([session()]);
      const line = nowLine();
      expect(line).not.toBeNull();
      // 11:18 is 198 minutes into an 8a grid, at 0.9px a minute.
      expect(line?.style.top).toBe(`${(HOUR_HEIGHT_PX * 198) / 60}px`);
      expect(line).toHaveTextContent('11:18');
    });
  });

  it('draws no line at all when the clock is outside the drawn hours', () => {
    // 7pm, an hour past the bottom edge. Pinning the line to that edge would
    // claim 6pm is now, which is the silent-lie shape this codebase forbids.
    atBusinessTime(19, 0, () => {
      renderGrid([session()]);
      expect(nowLine()).toBeNull();
      expect(document.querySelector('.schedule-grid__now')).toBeNull();
    });
  });

  it('never marks a day that is not today', () => {
    atBusinessTime(11, 18, () => {
      renderGrid([session()]);
      // One line on the whole grid, and it is inside the today column.
      expect(document.querySelectorAll('.schedule-grid__now')).toHaveLength(1);
      const column = document.querySelector('.schedule-grid__day--today') as HTMLElement;
      expect(column.dataset['day']).toBe('2026-07-16');
    });
  });

  it('keeps ticking: an hour of wall clock moves the line down an hour', () => {
    atBusinessTime(11, 18, () => {
      renderGrid([session()]);
      const before = nowLine()?.style.top;
      act(() => {
        vi.advanceTimersByTime(60 * 60 * 1000);
      });
      expect(nowLine()?.style.top).toBe(`${Number(before?.replace('px', '')) + HOUR_HEIGHT_PX}px`);
      expect(nowLine()).toHaveTextContent('12:18');
    });
  });
});

/**
 * #2313: moving a visit is the owner's (`rescheduleBooking` refuses an
 * Auntie), so with `canMove` off a block does not lift: any press, however far
 * it travels, opens the visit and reports no drop.
 */
describe('ScheduleWeekGrid with moving switched off (an Auntie)', () => {
  function renderFixed(rows: ScheduleSessionEntry[]) {
    const byDay = new Map<string, ScheduleSessionEntry[]>();
    byDay.set('2026-07-16', rows);
    return render(
      <ScheduleWeekGrid
        days={DAYS}
        businessZone={BIZ}
        today="2026-07-16"
        selected="2026-07-16"
        byDay={byDay}
        busyByDate={new Map()}
        catalog={EMPTY_BOOKING_CATALOG}
        snapMinutes={SNAP_MINUTES_ON}
        pendingSessionId={null}
        onSelectDay={onSelectDay}
        onOpenSession={onOpenSession}
        onDrop={onDrop}
        canMove={false}
      />,
    );
  }

  it('a long drag reports no drop and opens the visit instead', () => {
    renderFixed([session()]);
    stubColumnWidth();
    drag(block(), COLUMN_WIDTH, HOUR_HEIGHT_PX * 2);
    expect(onDrop).not.toHaveBeenCalled();
    expect(onOpenSession).toHaveBeenCalledWith('sess-1');
  });

  it('the same drag moves the visit when moving is on', () => {
    renderGrid([session()]);
    stubColumnWidth();
    drag(block(), 0, HOUR_HEIGHT_PX * 2);
    expect(onDrop).toHaveBeenCalledTimes(1);
  });
});

/**
 * The pixels a `calc()` of `%` and `px` terms comes to in a column `columnPx`
 * wide. jsdom keeps calc() as text, and how it writes one out changes between
 * versions (31 folds `5px + (100% - 10px) * 1 / 2` into `calc(50% + 0px)`), so
 * the lane tests do the arithmetic themselves instead of reading the string.
 */
function calcPx(value: string, columnPx: number): number {
  const tokens = value.replace(/^calc/, '').match(/\d*\.?\d+(?:%|px)?|[-+*/()]/g) ?? [];
  let at = 0;
  function atom(): number {
    const t = tokens[at++] ?? '';
    if (t === '(') {
      const v = sum();
      at++; // the closing ')'
      return v;
    }
    if (t === '-') return -atom();
    if (t.endsWith('%')) return (parseFloat(t) * columnPx) / 100;
    return parseFloat(t);
  }
  function product(): number {
    let v = atom();
    while (tokens[at] === '*' || tokens[at] === '/') v = tokens[at++] === '*' ? v * atom() : v / atom();
    return v;
  }
  function sum(): number {
    let v = product();
    while (tokens[at] === '+' || tokens[at] === '-') v = tokens[at++] === '+' ? v + product() : v - product();
    return v;
  }
  return sum();
}

// #1861: the walk's TUE 10 column, four visits from 23:05 to 23:46 drawn on top
// of one another, the last cut off at the bottom edge.
describe('ScheduleWeekGrid: visits that start minutes apart (#1861)', () => {
  const late = [
    session({ _id: 's1', kinfolkName: 'Household One', startTime: bizIso(23, 5), endTime: bizIso(23, 20) }),
    session({ _id: 's2', kinfolkName: 'Household Two', startTime: bizIso(23, 15), endTime: bizIso(23, 30) }),
    session({ _id: 's3', kinfolkName: 'Household Three', startTime: bizIso(23, 30), endTime: bizIso(23, 45) }),
    session({ _id: 's4', kinfolkName: 'Household Four', startTime: bizIso(23, 46), endTime: '' }),
    session({ _id: 's0', kinfolkName: 'Household Early', startTime: bizIso(22, 32), endTime: bizIso(22, 50) }),
  ];
  const blockOf = (name: string) => screen.getByRole('button', { name: new RegExp(name) });
  it('draws overlapping blocks side by side and leaves a lone block the full width', () => {
    renderGrid(late);
    expect(blockOf('Household Early').dataset.lane).toBeUndefined();
    expect(blockOf('Household Early').style.width).toBe('');
    const lanes = ['One', 'Two', 'Three', 'Four'].map((n) => blockOf(`Household ${n}`).dataset.lane);
    expect(lanes).toEqual(['1/2', '2/2', '1/2', '2/2']);
    // In a 200px column: 5px inset each side leaves 190px, two lanes of 95px
    // with a 3px gap. The second lane starts half way across the column.
    const one = blockOf('Household One').style;
    const two = blockOf('Household Two').style;
    expect(calcPx(one.left, 200)).toBeCloseTo(5);
    expect(calcPx(one.width, 200)).toBeCloseTo(92);
    expect(calcPx(two.left, 200)).toBeCloseTo(100);
    expect(calcPx(two.width, 200)).toBeCloseTo(92);
    // A narrow lane cuts the name, so hovering reads all of it. A full-width block needs no tip.
    expect(blockOf('Household Three').title).toBe('23:30 Household Three');
    expect(blockOf('Household Early').title).toBe('');
  });

  it('draws the last block of the day tall enough to read, ending on the bottom edge', () => {
    const { container } = renderGrid(late);
    const column = container.querySelector('.schedule-grid__day[data-day="2026-07-16"]') as HTMLElement;
    const four = blockOf('Household Four');
    const top = parseFloat(four.style.top);
    const height = parseFloat(four.style.height);
    expect(height).toBeCloseTo((HOUR_HEIGHT_PX * 20) / 60);
    expect(top + height).toBeCloseTo(parseFloat(column.style.height));
    // The label still says when the visit starts.
    expect(four).toHaveTextContent('23:46');
  });
});
