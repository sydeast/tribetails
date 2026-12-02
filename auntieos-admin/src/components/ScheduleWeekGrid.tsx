import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { ScheduleSessionEntry, BusySlotEntry } from '../api/schedule';
import {
  HOUR_HEIGHT_PX,
  MIN_BLOCK_MINUTES,
  busyPlacement,
  businessMinutesNow,
  businessMinutesOfDay,
  clampDropMinute,
  gridLanes,
  gridPlacement,
  gridWindowFor,
  hhmmFromMinutes,
  hourLabel,
  minuteFromOffsetPx,
  snapMinuteOfDay,
  visitBlockPlacement,
  type GridLane,
  type GridPlacement,
  type GridWindow,
} from '../lib/scheduleGrid';
import { visitDurationMinutes } from '../lib/bookingDetailFormat';
import { sessionHousehold } from '../lib/sessionFormat';
import { busySlotName, busyWindowLabel, weekdayAbbrev } from '../lib/scheduleFormat';
import { isOperatorBlock } from '../api/scheduleWrite';
import { str } from '../lib/coerce';
import { bookingServiceTone } from './DenScreenKit';
import type { BookingCatalog } from '../lib/bookingFormat';
import './ScheduleWeekGrid.css';

/**
 * How far the pointer has to travel before a press counts as a DRAG rather than
 * a click.
 *
 * Without it the grid would have no click at all: every press moves a pixel or
 * two, so opening a visit's detail sheet — which is also the keyboard path to
 * rescheduling it — would fire a reschedule instead. 5px is the usual touch
 * slop, and it is measured from the press point, not accumulated, so a slow
 * wobble in place never crosses it.
 */
const DRAG_THRESHOLD_PX = 5;

/**
 * How often the "now" line re-reads the clock.
 *
 * A minute, because the line is drawn to the minute: anything finer redraws for
 * nothing, and anything coarser leaves the line visibly behind the label beside
 * it. The interval is cleared on unmount, so a Schedule screen that has been
 * navigated away from is not still ticking.
 */
const NOW_TICK_MS = 60_000;

/** One in-flight drag. Null whenever the pointer is not down on a block. */
interface DragState {
  pointerId: number;
  sessionId: string;
  /** The day column the block started in, as an index into `days`. */
  fromDayIndex: number;
  /** Where the block's top edge sits when it is not being dragged. */
  originTopPx: number;
  startClientX: number;
  startClientY: number;
  /** False until the pointer has travelled past {@link DRAG_THRESHOLD_PX}: a press that never does is a click. */
  moved: boolean;
  /** Live preview, recomputed on every move. */
  dayIndex: number;
  minute: number;
  /**
   * Raw sideways travel, in px, purely for the preview.
   *
   * THE DRAGGED BLOCK NEVER LEAVES ITS ORIGINAL COLUMN IN THE DOM, and it must
   * not: re-parenting it into the target column unmounts the element the
   * gesture is bound to, and the drag dies halfway with the pointer still down
   * (pointer capture goes with the node). So a cross-day drag is previewed by
   * translating the block sideways out of its own column, and only the DROP
   * moves it, by writing a new day.
   */
  dxPx: number;
}

export interface ScheduleDrop {
  session: ScheduleSessionEntry;
  targetDayIso: string;
  /** Already clamped into the drawn window and snapped to the operator's granularity. */
  dropMinuteOfDay: number;
  /** #1606: the hours this week drew, so the write clamps to the same window the drop was made in. */
  window: GridWindow;
}

interface ScheduleWeekGridProps {
  /** The seven `YYYY-MM-DD` days on screen, Monday first, on the business's calendar. */
  days: string[];
  /**
   * `business_settings.timeZone` (#1158). Every block, the now line and the
   * drop are on this one clock, so a drop lands on the row it is drawn on.
   */
  businessZone: string;
  today: string;
  selected: string;
  byDay: Map<string, ScheduleSessionEntry[]>;
  busyByDate: Map<string, BusySlotEntry[]>;
  /**
   * The KinCare catalog a block's stored `serviceType` is named against
   * (#1592), so a block is tinted by the same name its legend swatch is.
   */
  catalog: BookingCatalog;
  /** 15 when the operator turned on "Snap drag-to-reschedule to 15 min", else 1. */
  snapMinutes: number;
  /** The session currently being written, so its block reads as in-flight and cannot be grabbed again. */
  pendingSessionId: string | null;
  /**
   * Bumped by the parent to ask the grid to scroll its first busy block into
   * view, e.g. after the operator clicks the "Busy blocks" stat card (#697).
   * A counter rather than a boolean so a second click on the same day (the
   * grid already scrolled there) still fires the effect.
   */
  scrollToBusyRequestId?: number;
  onSelectDay: (day: string) => void;
  onOpenSession: (sessionId: string) => void;
  onDrop: (drop: ScheduleDrop) => void;
  /**
   * False for an Auntie: moving a visit is the owner's (`rescheduleBooking`
   * refuses her), so a block does not lift under her pointer. A press still
   * opens the visit.
   */
  canMove?: boolean;
}

/**
 * The week time grid, and the drag that moves a visit on it (#397 M13).
 *
 * WHAT THIS REPLACES: the Schedule screen's week strip was seven day BUTTONS
 * with a count badge. It could say a Tuesday had three visits; it could not show
 * when any of them were, which is what a calendar is for, and it gave a drag
 * nothing to be a drag ON. The strip's job — pick a day for the agenda below —
 * is kept: the column headers are still buttons and still drive `selected`.
 *
 * THE GEOMETRY IS PORTED, NOT INVENTED: 8a to 6p at 54px an hour, from the
 * operator's mock and from the desktop admin's shipped Compose grid, which the
 * mock's own comment claims parity with. All of it lives in `lib/scheduleGrid.ts`
 * with unit tests, because a pointer gesture is a terrible place to assert that
 * 9:07 snaps to 9:00.
 *
 * VISITS OUTSIDE THE DRAWN WINDOW ARE COUNTED AND NAMED, never silently
 * dropped: a 7am visit is still a visit, and the line under the grid says how
 * many the calendar could not draw and where to see them.
 *
 * THE "NOW" LINE (#696) is drawn across today's column when the clock is inside
 * the drawn window, and nowhere else. The mock has one and this grid did not;
 * the gap went unrecorded for a month because the walk that found it ran at
 * 1:44am, when the line would have been off the window anyway.
 *
 * BUSY BLOCKS ARE NOT DRAGGABLE, and that is not a styling choice.
 * `booking_time_slots` is denied every client write by `firestore.rules`; the
 * only way to move one is to delete and re-block it. A grabbable busy block
 * would be the dead control the Buttons.tsx convention exists to prevent, so it
 * renders as a static, `not-allowed` overlay — exactly what the mock draws.
 *
 * EVERY VISIT BLOCK IS A REAL `<button>`. That is the accessibility contract:
 * the drag is a pointer affordance and nothing else, so the grid must not be the
 * only way to move a visit. Tab reaches each block, Enter or Space opens the
 * detail sheet, and the sheet carries the Reschedule form that writes through
 * the same `rescheduleBooking` callable this drag does. Keyboard users take the
 * long way round; they never hit a wall.
 */
export function ScheduleWeekGrid({
  days,
  businessZone,
  today,
  selected,
  byDay,
  busyByDate,
  catalog,
  snapMinutes,
  pendingSessionId,
  scrollToBusyRequestId,
  onSelectDay,
  onOpenSession,
  onDrop,
  canMove = true,
}: ScheduleWeekGridProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  /**
   * The "now" line's minute (#696). The mock draws a coral rule with a "now
   * 11:18" label across today's column and the grid had none, which is exactly
   * the kind of thing that is invisible in a screenshot taken after hours: the
   * operator's mark was at 1:44am, outside the drawn 8a-6p window, so nothing
   * would have shown there even if the line had existed.
   *
   * Held in state and ticked rather than read at render time, because a
   * component that only re-renders on data would draw the line where it was
   * when the screen opened and leave it there all afternoon.
   */
  const [nowMinute, setNowMinute] = useState<number>(() => businessMinutesNow(businessZone));
  useEffect(() => {
    setNowMinute(businessMinutesNow(businessZone));
    const id = setInterval(() => setNowMinute(businessMinutesNow(businessZone)), NOW_TICK_MS);
    return () => clearInterval(id);
  }, [businessZone]);
  // Only when today is one of the seven columns AND the clock is inside the
  // drawn window. Outside it there is no honest place to put the line, and
  // pinning it to the top or bottom edge would claim a time that is not now.
  // #1606: the week's own hours, 8a to 6p widened to reach every visit in it,
  // so nothing hides behind a footer line.
  const gridWindow = useMemo(
    () =>
      gridWindowFor(
        days.flatMap((day) =>
          (byDay.get(day) ?? []).flatMap((r) => {
            const startMinute = businessMinutesOfDay(r.startTime, businessZone);
            if (startMinute === null) return [];
            return [{ startMinute, endMinute: startMinute + visitDurationMinutes(r) }];
          }),
        ),
      ),
    [days, byDay, businessZone],
  );
  const gridHours = gridWindow.endHour - gridWindow.startHour;
  const drawNowLine = nowMinute >= gridWindow.startHour * 60 && nowMinute < gridWindow.endHour * 60;

  // #697: the click that asked for this lands on the day (`onSelectDay`
  // upstream), the scroll here just brings that day's first busy block into
  // the visible area, since the week grid scrolls sideways below 900px
  // (`ScheduleWeekGrid.css`) and a block a few columns over is otherwise off
  // screen. Skipped on request id 0 (the initial render, nothing asked for).
  useEffect(() => {
    if (!scrollToBusyRequestId) return;
    const firstBusyBlock = bodyRef.current?.querySelector('.schedule-grid__busy');
    firstBusyBlock?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [scrollToBusyRequestId]);

  /**
   * Width of one day column, for turning sideways travel into a day shift.
   *
   * MEASURED OFF A COLUMN, not divided out of the body: the body's grid carries
   * a fixed time gutter as its first track, so `width / 7` would be wide by a
   * seventh of the gutter and a two-column drag would land one column short.
   *
   * Zero in any environment that does not lay out (jsdom, a hidden tab), and
   * that is handled rather than divided by: a drag then moves the visit within
   * its own day, which is the desktop admin's only behaviour anyway. A cross-day
   * drag is what the mock adds, never the only way to reach another day — the
   * detail sheet's Reschedule takes a date.
   */
  function columnWidthPx(): number {
    const column = bodyRef.current?.querySelector('.schedule-grid__day');
    return column?.getBoundingClientRect().width ?? 0;
  }

  function onBlockPointerDown(
    e: ReactPointerEvent<HTMLButtonElement>,
    session: ScheduleSessionEntry,
    dayIndex: number,
    topPx: number,
    startMinute: number,
  ) {
    if (pendingSessionId !== null) return;
    // jsdom has no pointer capture; the optional call keeps the gesture working
    // in a real browser without making the component untestable.
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({
      pointerId: e.pointerId,
      sessionId: session._id,
      fromDayIndex: dayIndex,
      originTopPx: topPx,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      dayIndex,
      minute: startMinute,
      dxPx: 0,
    });
  }

  function onBlockPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    // Never `moved`, so the release is a click and opens the visit.
    if (!canMove) return;
    setDrag((prev) => {
      if (prev === null || prev.pointerId !== e.pointerId) return prev;
      const dx = e.clientX - prev.startClientX;
      const dy = e.clientY - prev.startClientY;
      const moved = prev.moved || Math.abs(dx) > DRAG_THRESHOLD_PX || Math.abs(dy) > DRAG_THRESHOLD_PX;
      if (!moved) return prev;
      const colWidth = columnWidthPx();
      const shift = colWidth > 0 ? Math.round(dx / colWidth) : 0;
      const dayIndex = Math.min(Math.max(prev.fromDayIndex + shift, 0), days.length - 1);
      const minute = snapMinuteOfDay(
        clampDropMinute(minuteFromOffsetPx(prev.originTopPx + dy, gridWindow), gridWindow),
        snapMinutes,
      );
      return { ...prev, moved, dayIndex, minute, dxPx: dx };
    });
  }

  function onBlockPointerUp(e: ReactPointerEvent<HTMLButtonElement>, session: ScheduleSessionEntry) {
    const current = drag;
    setDrag(null);
    if (current === null || current.pointerId !== e.pointerId) return;
    if (!current.moved) {
      // A press that never travelled is a click: open the sheet, write nothing.
      onOpenSession(session._id);
      return;
    }
    const targetDayIso = days[current.dayIndex];
    if (targetDayIso === undefined) return;
    onDrop({ session, targetDayIso, dropMinuteOfDay: current.minute, window: gridWindow });
  }

  // Only rows whose start is READABLE but falls outside the drawn hours. A row
  // whose `startTime` does not parse at all is a different problem and would be
  // a lie to report as "outside the window".
  const offWindow = days.reduce((sum, day) => {
    const rows = byDay.get(day) ?? [];
    return (
      sum +
      rows.filter((r) => {
        const minute = businessMinutesOfDay(r.startTime, businessZone);
        return minute !== null && gridPlacement(minute, MIN_BLOCK_MINUTES, gridWindow) === null;
      }).length
    );
  }, 0);

  return (
    <div className="schedule-grid" role="group" aria-label="Week">
      <div className="schedule-grid__head">
        <div className="schedule-grid__gutter-head" aria-hidden="true" />
        {days.map((day) => (
          <button
            key={day}
            type="button"
            className={dayHeadClass(day, today, selected)}
            onClick={() => onSelectDay(day)}
            aria-current={day === today ? 'date' : undefined}
            aria-pressed={day === selected}
            aria-label={day}
          >
            <span className="schedule-grid__dow">{weekdayAbbrev(day)}</span>
            <span className="schedule-grid__dnum">{Number(day.slice(8, 10))}</span>
          </button>
        ))}
      </div>

      <div className="schedule-grid__body" ref={bodyRef}>
        <div className="schedule-grid__times" aria-hidden="true">
          {Array.from({ length: gridHours }, (_, i) => (
            <span key={i} className="schedule-grid__time" style={{ height: `${HOUR_HEIGHT_PX}px` }}>
              {hourLabel(gridWindow.startHour + i)}
            </span>
          ))}
        </div>

        {days.map((day, dayIndex) => (
          <div
            key={day}
            className={day === today ? 'schedule-grid__day schedule-grid__day--today' : 'schedule-grid__day'}
            style={{ height: `${HOUR_HEIGHT_PX * gridHours}px` }}
            data-day={day}
          >
            {day === today && drawNowLine && (
              <div
                className="schedule-grid__now"
                style={{ top: `${previewTopPx(nowMinute, gridWindow)}px` }}
                aria-hidden="true"
              >
                <span className="schedule-grid__now-label">now {hhmmFromMinutes(nowMinute)}</span>
              </div>
            )}

            {(busyByDate.get(day) ?? []).map((slot) => {
              const place = busyPlacement(slot.startTime, slot.endTime, gridWindow);
              if (place === null) return null;
              return (
                <div
                  key={slot._id}
                  // #2025: a short block puts its time and name on one line, as a
                  // short visit does; stacked, the second line was clipped.
                  className={
                    place.heightPx < COMPACT_BLOCK_PX ? 'schedule-grid__busy schedule-grid__busy--compact' : 'schedule-grid__busy'
                  }
                  style={{ top: `${place.topPx}px`, height: `${place.heightPx}px` }}
                  title={`${busySlotName(slot)}, ${busyWindowLabel(slot.startTime, slot.endTime)}`}
                >
                  {/* The mock's lock: the one glyph that says "not yours to drag"
                      before the cursor gets there. Decorative; the title above
                      and the agenda row carry the words. */}
                  <span className="schedule-grid__busy-lock" aria-hidden="true">
                    🔒
                  </span>
                  <span className="schedule-grid__block-time">{str(slot.startTime)}</span>
                  <span className="schedule-grid__busy-label">{busySlotName(slot)}</span>
                  {/* Where the block came from, in the agenda row's own words
                      (#574): a mirror says so because the remedy is in Google
                      Calendar, and an operator's own block says nothing more. */}
                  {!isOperatorBlock(slot.source) && (
                    <span className="schedule-grid__busy-source">From Google Calendar</span>
                  )}
                </div>
              );
            })}

            {placedVisits(byDay.get(day) ?? [], businessZone, gridWindow).map(({ entry, startMinute, place, lane }) => {
              const dragging = drag?.sessionId === entry._id && drag.moved;
              const previewTop = dragging ? previewTopPx(drag.minute, gridWindow) : place.topPx;
              const pending = pendingSessionId === entry._id;
              return (
                <button
                  key={entry._id}
                  type="button"
                  className={blockClass(dragging, pending, place.heightPx < COMPACT_BLOCK_PX)}
                  style={{
                    top: `${previewTop}px`,
                    height: `${place.heightPx}px`,
                    // #1861: visits whose blocks overlap share the column side by side.
                    ...laneStyle(lane),
                    ...(dragging && drag.dxPx !== 0 && { transform: `translateX(${drag.dxPx}px)` }),
                  }}
                  data-lane={lane.lanes > 1 ? `${String(lane.lane + 1)}/${String(lane.lanes)}` : undefined}
                  // A narrow lane cuts the household's name; the pointer still reads all of it.
                  title={lane.lanes > 1 ? `${hhmmFromMinutes(startMinute)} ${sessionHousehold(str(entry.kinfolkName))}` : undefined}
                  data-session-id={entry._id}
                  data-start-minute={startMinute}
                  // The mock tints every block by its service type. It is the
                  // tone of the NAME the legend shows (`bookingServiceTone`,
                  // #1592), so the swatch describes the block even when the
                  // stored type is a key like `visit_60`.
                  data-tone={bookingServiceTone(str(entry.serviceType), catalog)}
                  aria-label={`${sessionHousehold(str(entry.kinfolkName))} at ${hhmmFromMinutes(startMinute)}. Open to reschedule.`}
                  disabled={pending}
                  // The visit's own start, not a block lifted off the bottom edge (#1861).
                  onPointerDown={(e) => onBlockPointerDown(e, entry, dayIndex, previewTopPx(startMinute, gridWindow), startMinute)}
                  onPointerMove={onBlockPointerMove}
                  onPointerUp={(e) => onBlockPointerUp(e, entry)}
                  onPointerCancel={() => setDrag(null)}
                  // Keyboard activation never drags: Enter and Space open the
                  // sheet, whose Reschedule form is the non-pointer path to the
                  // same write.
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenSession(entry._id);
                    }
                  }}
                >
                  <span className="schedule-grid__block-time">
                    {hhmmFromMinutes(dragging ? drag.minute : startMinute)}
                  </span>
                  <span className="schedule-grid__block-name">
                    {sessionHousehold(str(entry.kinfolkName))}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/* The drag hint moved up beside the legend, where the mock writes it.
          What is left here is the one line the mock has no equivalent for: a
          visit the drawn window cannot show is still counted and named. */}
      {offWindow > 0 && (
        <p className="schedule-grid__note">
          {`${offWindow} visit${offWindow === 1 ? '' : 's'} outside the ${hourLabel(gridWindow.startHour)} to ${hourLabel(gridWindow.endHour)} window. Open that day below to see all of its visits.`}
        </p>
      )}
    </div>
  );
}

/**
 * #1861: one day's visits as the column draws them: each one placed, and given
 * its lane among the blocks it overlaps. A visit with no readable start, or one
 * outside the drawn hours, is left out here and counted under the grid.
 */
function placedVisits(rows: readonly ScheduleSessionEntry[], businessZone: string, window: GridWindow) {
  const placed: { entry: ScheduleSessionEntry; startMinute: number; place: GridPlacement }[] = [];
  for (const entry of rows) {
    const startMinute = businessMinutesOfDay(entry.startTime, businessZone);
    if (startMinute === null) continue;
    const place = visitBlockPlacement(startMinute, visitDurationMinutes(entry), window);
    if (place !== null) placed.push({ entry, startMinute, place });
  }

  const lanes = gridLanes(placed.map((p) => ({ id: p.entry._id, ...p.place })));
  return placed.map((p) => ({ ...p, lane: lanes.get(p.entry._id) ?? { lane: 0, lanes: 1 } }));
}

/** Inset of a block from its column's edges, as `.schedule-grid__block` sets it. */
const BLOCK_INSET_PX = 5;
/** Gap between two blocks drawn side by side. */
const LANE_GAP_PX = 3;
/** #1861: the left edge and width of a block in its lane; nothing for a lone block. */
function laneStyle({ lane, lanes }: GridLane): CSSProperties {
  if (lanes <= 1) return {};
  const usable = `(100% - ${String(2 * BLOCK_INSET_PX)}px)`;
  return {
    left: `calc(${String(BLOCK_INSET_PX)}px + ${usable} * ${String(lane)} / ${String(lanes)})`,
    width: `calc(${usable} / ${String(lanes)} - ${String(LANE_GAP_PX)}px)`,
    right: 'auto',
  };
}
/** Top offset for a previewed minute, the inverse of `minuteFromOffsetPx`. */
function previewTopPx(minuteOfDay: number, window: GridWindow): number {
  return (HOUR_HEIGHT_PX * (minuteOfDay - window.startHour * 60)) / 60;
}

/**
 * #1606: below this height the block's time and household go on ONE line. At
 * 30 minutes (27px) the stacked time used to push the household's name out of
 * the block entirely, so a half-hour visit read as a bare time.
 */
const COMPACT_BLOCK_PX = 44;

function blockClass(dragging: boolean, pending: boolean, compact: boolean): string {
  const classes = ['schedule-grid__block'];
  if (compact) classes.push('schedule-grid__block--compact');
  if (dragging) classes.push('schedule-grid__block--dragging');
  if (pending) classes.push('schedule-grid__block--pending');
  return classes.join(' ');
}

function dayHeadClass(day: string, today: string, selected: string): string {
  const classes = ['schedule-grid__day-head'];
  if (day === today) classes.push('schedule-grid__day-head--today');
  if (day === selected) classes.push('schedule-grid__day-head--selected');
  return classes.join(' ');
}
