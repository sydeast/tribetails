import { useMemo } from 'react';
import { DenPanel, EmptyHint } from '../components/DenScreenKit';
import { LoadingRow } from '../components/LoadingRow';
import { AsyncRegion } from '../components/AsyncRegion';
import { GENERATED_DRAFTS_MAX, type GeneratedDraftRow } from '../api/drafts';
import { useDraftsStream } from './widgets/homeData';
import {
  draftBody,
  draftCreatedAt,
  draftHousehold,
  draftRowStatus,
  draftStoredType,
  isHeldPushDraft,
  isUnansweredPushDraft,
  savedCommunicateDrafts,
} from '../lib/kinTaleList';
import { PERSONALIZE_MESSAGE_TYPES } from '../lib/personalizeCompose';
import { SENDING_STATUS } from '../lib/kinTaleFormat';
import { tsToDate } from '../lib/time';
import { cutWhole } from '../lib/cutText';

export interface CommunicateSavedDraftsProps {
  /** The draft open in Personalize, marked as the current row. */
  openDraftId?: string | undefined;
  /** Opens this `generated_drafts` id in Personalize. */
  onOpen: (draftId: string) => void;
}

/** The composer chip's own word for the type ("Email", "SMS", "Push", "Social"...). */
function typeWord(draft: GeneratedDraftRow): string {
  const key = draftStoredType(draft);
  return PERSONALIZE_MESSAGE_TYPES.find((t) => t.key === key)?.label ?? 'Draft';
}

/** Where the draft stands, in the words the composer uses when it opens it. */
function standingWord(draft: GeneratedDraftRow, nowMs: number): string {
  if (isHeldPushDraft(draft)) return 'Held';
  if (isUnansweredPushDraft(draft)) return 'No answer yet';
  return draftRowStatus(draft, nowMs) === SENDING_STATUS ? 'Sending' : 'Draft';
}

function dayOf(draft: GeneratedDraftRow): string {
  const d = tsToDate(draftCreatedAt(draft));
  return d === null ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * #1999 (ruling 2026-12-01, option a): the Email, Text, Push, Social, Blog and
 * General drafts saved from Personalize and not sent yet. They were listed
 * under KinTales > Drafts and counted in Home's "KinTales pending", and opened
 * here in Communicate from there. Now they are listed here, and each row opens
 * its draft in Personalize, the composer it was written in.
 *
 * Reads the same `generated_drafts` stream Home and KinTales read (one Watch
 * target, see `api/drafts.ts`), so the newest 50 drafts of every kind, and
 * says so when that cap is reached.
 */
export function CommunicateSavedDrafts({ openDraftId, onOpen }: CommunicateSavedDraftsProps) {
  const drafts = useDraftsStream();
  // Read when the stream answers: it only moves the Sending line, which the
  // next stream update redraws.
  const { rows, nowMs } = useMemo(() => {
    const at = Date.now();
    return { rows: drafts.status === 'ready' ? savedCommunicateDrafts(drafts.data, at) : [], nowMs: at };
  }, [drafts]);
  const capped = drafts.status === 'ready' && drafts.data.length >= GENERATED_DRAFTS_MAX;

  return (
    <DenPanel title="Saved drafts" className="communicate__saved">
      <AsyncRegion
        state={drafts}
        what="saved drafts"
        isEmpty={() => rows.length === 0}
        loading={<LoadingRow label="Loading saved drafts…" className="den-hint" />}
        empty={<EmptyHint>No saved drafts.</EmptyHint>}
      >
        {() => (
          <>
            <ul className="communicate__saved-list" data-testid="saved-drafts">
              {rows.map((d) => {
                const household = draftHousehold(d);
                const firstLine =
                  draftBody(d)
                    .split('\n')
                    .map((line) => line.trim())
                    .find((line) => line !== '') ?? '';
                const meta = [standingWord(d, nowMs), household, dayOf(d)].filter((p) => p !== '').join(' · ');
                return (
                  <li key={d._id}>
                    <button
                      type="button"
                      className="communicate__saved-row"
                      aria-current={d._id === openDraftId ? 'true' : undefined}
                      onClick={() => onOpen(d._id)}
                    >
                      <span className="communicate__saved-type">{typeWord(d)}</span>
                      <span className="communicate__saved-text">{firstLine === '' ? 'No copy yet' : cutWhole(firstLine, 90)}</span>
                      <span className="communicate__saved-meta">{meta}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {capped && (
              <p className="den-hint" data-testid="saved-drafts-capped">
                {`Read from the newest ${String(GENERATED_DRAFTS_MAX)} drafts; older ones are not listed.`}
              </p>
            )}
          </>
        )}
      </AsyncRegion>
    </DenPanel>
  );
}
