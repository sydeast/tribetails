import { useCallback, useEffect, useState } from 'react';
import { call } from '../lib/fns';
import type {
  ListDeclinedBookingRequestsArgs,
  ListDeclinedBookingRequestsResult,
  ListDeclinedBookingRequestsResultVisit,
} from '../contracts/bookingContracts.generated';
import { dayKeyLabel, formatWhenInZone } from '../lib/time';
import { businessDateInput } from '../lib/bookingDetailFormat';
import { Banner } from './Banner';
import { GhostButton } from './Buttons';
import { DenPanel, EmptyHint, StatusPill } from './DenScreenKit';

/**
 * #2031: the requests the office declined, under History on Bookings.
 *
 * A request that was never approved has no visit record, so the History rows
 * (read from `kin_care_sessions`) cannot hold it. The household's own copy of
 * each visit keeps the decline, and `listDeclinedBookingRequests` reads it:
 * the household, the KinCare, the time asked for, when it was declined and
 * the note that was sent. Rows do not open a sheet: there is no visit to open.
 */

export type DeclinedVisit = ListDeclinedBookingRequestsResultVisit;

export function listDeclinedBookingRequests(limit?: number): Promise<ListDeclinedBookingRequestsResult> {
  const payload: ListDeclinedBookingRequestsArgs = limit !== undefined ? { limit } : {};
  return call<ListDeclinedBookingRequestsArgs, ListDeclinedBookingRequestsResult>('listDeclinedBookingRequests', payload);
}

/** "Nov 19, 2026 15:00", "Nov 26, 2026, Midday (11 AM to 3 PM)", or "Nov 26, 2026". */
export function declinedAskedLabel(v: DeclinedVisit, businessZone: string): string {
  if (v.timeBlockLabel !== null) {
    const key =
      v.requestedDate ?? (v.startTimeMs !== null ? businessDateInput(new Date(v.startTimeMs).toISOString(), businessZone) : '');
    const day = key !== '' ? dayKeyLabel(key) : '';
    return day !== '' ? `${day}, ${v.timeBlockLabel}` : v.timeBlockLabel;
  }
  if (v.startTimeMs !== null) return formatWhenInZone(v.startTimeMs, businessZone);
  if (v.requestedDate !== null) return dayKeyLabel(v.requestedDate);
  return 'No date on the request';
}

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; visits: DeclinedVisit[] };

export function DeclinedRequests({ businessZone, refreshKey = 0 }: { businessZone: string; refreshKey?: number }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const res = await listDeclinedBookingRequests();
      setState({ status: 'ready', visits: res.visits });
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : 'Something went wrong.' });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  return (
    <DenPanel
      title="Declined requests"
      {...(state.status === 'ready' ? { meta: String(state.visits.length) } : {})}
      headingLevel={2}
    >
      {state.status === 'loading' && <EmptyHint>Loading the declined requests…</EmptyHint>}
      {state.status === 'error' && (
        <Banner tone="error" title="Could not load the declined requests">
          {state.message} <GhostButton label="Try again" onClick={() => void load()} />
        </Banner>
      )}
      {state.status === 'ready' &&
        (state.visits.length === 0 ? (
          <EmptyHint>No declined requests.</EmptyHint>
        ) : (
          <ul className="bookings__declined" aria-label="Declined requests">
            {state.visits.map((v) => (
              <li key={`${v.kinfolkId}/${v.batchId}/${v.visitId}`} className="bookings__declined-row">
                <span className="bookings__declined-who">
                  <strong>{v.kinfolkName ?? 'Unnamed Kinfolk'}</strong>
                  {v.serviceType !== null && <span> · {v.serviceType}</span>}
                </span>
                <span className="bookings__declined-when">{declinedAskedLabel(v, businessZone)}</span>
                <StatusPill label="DECLINED" tone="muted" />
                {v.declinedAtMs !== null && (
                  <span className="bookings__declined-at">Declined {formatWhenInZone(v.declinedAtMs, businessZone)}</span>
                )}
                <span className="bookings__declined-note">
                  {v.declineNote !== null ? `Note sent: ${v.declineNote}` : 'No note was sent.'}
                </span>
              </li>
            ))}
          </ul>
        ))}
    </DenPanel>
  );
}
