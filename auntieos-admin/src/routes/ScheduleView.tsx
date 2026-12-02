import { useNavigate, useRouteContext, useSearch } from '@tanstack/react-router';
import { Schedule } from '../screens/Schedule';
import type { ScheduleViewMode } from '../lib/scheduleFormat';
import { isAuntieAccess } from '../lib/access';

/**
 * The Schedule at `/schedule`.
 *
 * #2199, operator ruling 2026-11-14 ("the button is disabled but visible"): it
 * tells the screen whether an Auntie is signed in, from the access the admin
 * layout already resolved, so Mark Completed in a visit's sheet is held from
 * the first paint. `BookingsView` and `SessionsView` do the same.
 */
export function ScheduleView() {
  const { access } = useRouteContext({ from: '/admin' });
  // #2005: Day, Week or Month rides in `?view=`, replaced as the Admin picks
  // one, so a reload and a pasted link open on the same view.
  const { view } = useSearch({ from: '/admin/schedule' });
  const navigate = useNavigate();
  const initialView = isScheduleView(view) ? view : undefined;
  return (
    <Schedule
      isAuntie={isAuntieAccess(access)}
      {...(initialView !== undefined ? { initialView } : {})}
      onViewChange={(next) => void navigate({ to: '/schedule', search: { view: next }, replace: true })}
    />
  );
}

function isScheduleView(value: unknown): value is ScheduleViewMode {
  return value === 'day' || value === 'week' || value === 'month';
}
