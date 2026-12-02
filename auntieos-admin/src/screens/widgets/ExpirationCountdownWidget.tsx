import { useMemo, useState } from 'react';
import { useOneShot } from '../../lib/useOneShot';
import { expirationKindLabel, listExpirations, type ExpirationRow } from '../../api/expirations';
import { localDateIso, humanizeDate } from '../../lib/invoiceFormat';
import { allExpirations, upcomingExpirations } from '../../lib/dashboardInsights';
import { DenPanel, EmptyHint } from '../../components/DenScreenKit';
import { LoadingRow } from '../../components/LoadingRow';
import { AsyncRegion } from '../../components/AsyncRegion';
import { GhostButton } from '../../components/Buttons';
import { ExpirationDialog } from './ExpirationDialog';
import './widgets.css';

/** Friendly countdown copy: "Lapsed" / "Today" / "Tomorrow" / "in N days". */
function countdownLabel(daysUntil: number): string {
  if (daysUntil < 0) return 'Lapsed';
  if (daysUntil === 0) return 'Today';
  if (daysUntil === 1) return 'Tomorrow';
  return `in ${daysUntil} days`;
}

interface ExpirationCountdownWidgetProps {
  /** How far ahead to look. Defaults to the 60-day horizon in the spec. */
  withinDays?: number;
}

/**
 * AO-39 Expiration Countdown. Loads the `listExpirations` one-shot and surfaces
 * the items lapsing within the horizon, soonest first, so gate codes, vet
 * records, cards and licenses get renewed before they bite. All logic is in
 * `lib/dashboardInsights.ts#upcomingExpirations`; this only renders. Empty is a
 * real "nothing due" state, distinct from a failed load (AsyncRegion never shows
 * the empty copy during an error).
 *
 * #2285: "Add expiration" sits in the panel heading, outside the empty state,
 * and every row has Edit. "Show all" lists lapsed and far-off rows too, which
 * the countdown hides, so every stored row can be opened.
 */
export function ExpirationCountdownWidget({ withinDays = 60 }: ExpirationCountdownWidgetProps) {
  const [nonce, setNonce] = useState(0);
  const rows = useOneShot(listExpirations, `listExpirations#${nonce}`);
  const todayIso = useMemo(() => localDateIso(new Date()), []);
  const [showAll, setShowAll] = useState(false);
  /** The row open in the form: a stored row, 'new' for Add, null when closed. */
  const [editing, setEditing] = useState<ExpirationRow | 'new' | null>(null);

  return (
    <DenPanel
      title="Expiration countdown"
      subtitle="What lapses soon: gate codes, vet records, cards."
      hoverLift
      trailing={<GhostButton label="Add expiration" onClick={() => setEditing('new')} />}
    >
      <AsyncRegion
        state={rows}
        what="expirations"
        isEmpty={(data) => data.length === 0}
        loading={<LoadingRow label="Loading expirations…" className="den-hint" />}
        empty={<EmptyHint>Nothing lapses in the next {withinDays} days.</EmptyHint>}
      >
        {(data) => {
          const upcoming = upcomingExpirations(data, todayIso, withinDays);
          const shown = showAll ? allExpirations(data, todayIso) : upcoming;
          const canToggle = showAll || data.length > upcoming.length;
          const open = (id: string): void => {
            const row = data.find((r) => r._id === id);
            if (row) setEditing(row);
          };
          return (
            <div className="dash-widget">
              <p className="dash-widget__count">
                {upcoming.length} <span className="dash-widget__count-unit">coming up</span>
              </p>
              {shown.length === 0 ? (
                <EmptyHint>Nothing lapses in the next {withinDays} days.</EmptyHint>
              ) : (
                <ul className="dash-widget__list">
                  {shown.map((e) => (
                    <li
                      key={e._id}
                      className="exp-row"
                      data-soon={e.daysUntil !== null && e.daysUntil <= 7 ? 'true' : undefined}
                    >
                      <span className="exp-row__main">
                        <span className="exp-row__label">{e.label}</span>
                        <span className="exp-row__kind">{expirationKindLabel(e.kind)}</span>
                      </span>
                      <span className="exp-row__when">
                        {e.daysUntil !== null && (
                          <span className="exp-row__countdown">{countdownLabel(e.daysUntil)}</span>
                        )}
                        <time className="exp-row__date" dateTime={e.dateIso}>
                          {humanizeDate(e.dateIso, todayIso)}
                        </time>
                      </span>
                      <GhostButton
                        label="Edit"
                        ariaLabel={`Edit ${e.label || 'expiration'}`}
                        onClick={() => open(e._id)}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {canToggle && (
                <GhostButton
                  label={showAll ? 'Show coming up only' : `Show all ${data.length}`}
                  onClick={() => setShowAll((v) => !v)}
                />
              )}
            </div>
          );
        }}
      </AsyncRegion>
      {editing !== null && (
        <ExpirationDialog
          {...(editing === 'new' ? {} : { editing })}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNonce((n) => n + 1);
          }}
        />
      )}
    </DenPanel>
  );
}
