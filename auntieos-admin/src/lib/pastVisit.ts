/**
 * #1574: whether a visit's window is ahead, over, or under way, judged on the
 * clock before anything is sent. The server's `mytribe/functions/src/lib/pastVisit.ts`
 * is the enforcement; this is the same split, so the form says which case it
 * is instead of the operator finding out from a refusal. `pastVisit.test.ts`
 * reads the server file to keep these sentences identical to the ones it sends.
 *
 * Operator ruling, 2026-11-05 docket: a visit created with a past date is
 * allowed only as already Completed, never Scheduled. Moving an existing visit
 * into the past stays blocked.
 */

export type VisitWindowTiming = 'ahead' | 'ended' | 'underway';

export const VISIT_UNDERWAY_MESSAGE =
  'That visit would already be under way. Pick a start still ahead to schedule it, or record it as completed once it has ended.';
export const RESCHEDULE_IN_PAST_MESSAGE =
  'That time has already passed. A visit can only be moved to a time still ahead.';

/** Shown on New visit when the window has ended: the visit is written as Completed. */
export const RECORD_COMPLETED_HINT =
  'This time has already passed, so the visit is recorded as completed. The household is not notified.';

/**
 * Which window `[startMs, endMs)` is at `nowMs`. A start exactly at now is
 * ahead, an end exactly at now has ended; an unreadable or backwards end reads
 * as the start, so a zero-length window is never under way. Same rule as the
 * server's `classifyVisitWindow`.
 */
export function classifyVisitWindow(startMs: number, endMs: number, nowMs: number): VisitWindowTiming {
  if (startMs >= nowMs) return 'ahead';
  const end = Number.isFinite(endMs) && endMs > startMs ? endMs : startMs;
  return end <= nowMs ? 'ended' : 'underway';
}

/** The `{startTime, endTime}` ISO pair a create or reschedule sends, classified. */
export function timingOf(times: { startTime: string; endTime: string }, nowMs: number): VisitWindowTiming {
  return classifyVisitWindow(Date.parse(times.startTime), Date.parse(times.endTime), nowMs);
}

/**
 * The reschedule pre-check: the server refuses a new start that has passed
 * (`reschedule_in_past`). Returns the sentence to show, or null when the move
 * may be sent. An unreadable start is left to the caller's own validation.
 */
export function rescheduleIntoPastRefusal(startIso: string, nowMs: number): string | null {
  const startMs = Date.parse(startIso);
  return Number.isFinite(startMs) && startMs < nowMs ? RESCHEDULE_IN_PAST_MESSAGE : null;
}

/** `details.code` of the server's refusal to book a request whose time has gone by (#1702). */
export const APPROVE_IN_PAST_CODE = 'approve_in_past';

/** `details.code` of its refusal to accept a new time that has gone by (#1574). */
export const RESCHEDULE_IN_PAST_CODE = 'reschedule_in_past';

/** One visit a request asks for: a start time, or a night still waiting for one. */
export interface RequestedVisitTime {
  startTimeMs: number | null;
  requestedDate?: string | null;
}

/**
 * #2907: whether a visit a household asked for can no longer go on the
 * calendar. Same edge as the server: a start exactly at now is still ahead. A
 * night waiting for its start time has no instant, so it has passed once its
 * date is before today on the business clock. A visit with neither is left to
 * the server.
 */
export function requestedVisitPassed(visit: RequestedVisitTime, nowMs: number, todayIso: string): boolean {
  if (visit.startTimeMs !== null) return visit.startTimeMs < nowMs;
  const night = (visit.requestedDate ?? '').trim();
  return night !== '' && night < todayIso;
}

/** How many of a request's visits have passed, out of how many it asks for. */
export interface PassedCount {
  passed: number;
  total: number;
}

export function countPassed(visits: readonly RequestedVisitTime[], nowMs: number, todayIso: string): PassedCount {
  return { passed: visits.filter((v) => requestedVisitPassed(v, nowMs, todayIso)).length, total: visits.length };
}

/** The mark on a request's row, or null when every visit is still ahead. */
export function passedRequestMark({ passed, total }: PassedCount): string | null {
  if (passed === 0) return null;
  return passed === total ? 'Time passed' : `${String(passed)} of ${String(total)} visits passed`;
}

/**
 * #2907: why this request cannot be booked and what to do instead, or null
 * when it can. The server books a request whole or not at all, so one passed
 * visit holds up the rest.
 */
export function passedRequestAdvice({ passed, total }: PassedCount): string | null {
  if (passed === 0) return null;
  if (total === 1) {
    return 'The time this request asked for has passed, so it cannot be booked. Decline it. If the visit happened, record it with New visit on Schedule.';
  }
  if (passed === total) {
    return 'Every visit in this request has passed, so it cannot be booked. Decline it. If any of them happened, record those with New visit on Schedule.';
  }
  return `${String(passed)} of the ${String(total)} visits in this request ${passed === 1 ? 'has' : 'have'} passed, so it cannot be booked. Decline it, then use New booking for the dates still ahead.`;
}

/** The same for a request to move a visit. `onSchedule`: the visit is booked, so it can be moved from its booking. */
export function passedMoveAdvice(onSchedule: boolean): string {
  const stays = 'The new time this household asked for has passed, so the visit cannot move to it. Decline it and the visit keeps its current time.';
  return onSchedule ? `${stays} You can move it to another time from the booking.` : stays;
}
