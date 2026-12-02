import { useState } from 'react';
import { GhostButton } from './Buttons';
import {
  generateDraft,
  draftOpening,
  GENERATE_FAILED_COPY,
  type GenerateCareTask,
  type GenerateCommunicationType,
} from '../api/communicateGenerate';
import { voiceName, type WritingVoice } from '../lib/voices';
import './GenerateButton.css';

export interface GeneratedDraft {
  body: string;
  /** #2725: who wrote it. Left out, Auntie. */
  voice?: WritingVoice;
  /** Blank when no title was asked for, or when the title call failed. */
  title: string;
  draftWriteFailed: boolean;
}

interface Props {
  communicationType: GenerateCommunicationType;
  /** Free-text Kinfolk name. Blank is legal now: the backend treats it as "no household context". */
  recipient: string;
  /** The household's own id, when the caller holds it, so no name has to be matched. */
  kinfolkId?: string;
  /** #2079: the visit a KinTale recaps. The server writes from that visit's own Kin and times. */
  sessionId?: string;
  /** #2052: the care tasks ticked in the form. A task not listed is one the draft may not claim. */
  careTasks?: readonly GenerateCareTask[];
  /** The operator's own notes. Auntie needs something to work from. */
  rawNotes: string;
  /** Ask for a headline too. Only set it if there is somewhere to put one. */
  wantTitle?: boolean;
  /** #2067: false keeps this draft off the drafts list (`keep_in_drafts`). */
  keepInDrafts?: boolean;
  /** The draft Auntie last wrote, if any. Its opening is fed back so a regenerate varies. */
  currentBody?: string;
  onGenerated: (draft: GeneratedDraft) => void;
  /** Failures go to the caller's persistent surface, never to a toast. */
  onError: (message: string) => void;
  disabled?: boolean;
  /** #2725: who writes the draft, Auntie (the default) or LAINA, the owner's pen name. */
  voice?: WritingVoice;
  /**
   * #2725: told when this button starts and stops writing, so a caller with a
   * second Ask button beside it can hold that one off meanwhile.
   */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * "Ask Auntie" beside a compose box.
 *
 * The generator is a DRAFT tool. It never sends: `generateAuntieCopy` returns
 * copy and writes a `generated_drafts` row, and it has no Twilio or SendGrid
 * path at all (verified by grep, 2026-07-20). So this button is safe to sit next
 * to a send button without a confirmation step.
 *
 * It owns only its own in-flight state, and shows it: the label reads "Auntie
 * is writing…" and the button is off for as long as the call runs. The
 * generated text belongs to the form, so the caller decides what to do with it, which is what lets the same button
 * serve the KinTale composer, Communicate, and anything added later.
 */
export function GenerateButton({
  communicationType,
  recipient,
  kinfolkId = '',
  sessionId = '',
  careTasks,
  rawNotes,
  wantTitle = false,
  keepInDrafts,
  currentBody = '',
  onGenerated,
  onError,
  disabled = false,
  voice = 'auntie',
  onBusyChange,
}: Props) {
  const who = voiceName(voice);
  const [generating, setGenerating] = useState(false);

  // Regenerate rather than first draft: there is already a body to vary from.
  const isRegenerate = currentBody.trim() !== '';
  const notesReady = rawNotes.trim() !== '';

  async function handleClick() {
    if (!notesReady) {
      // Not an error state, a precondition. Say what to do, do not just disable
      // and leave the operator guessing which field is empty.
      onError(`Jot a few notes first so ${who} has something to work with.`);
      return;
    }

    setGenerating(true);
    onBusyChange?.(true);
    try {
      const result = await generateDraft({
        communication_type: communicationType,
        recipient,
        raw_notes: rawNotes.trim(),
        ...(kinfolkId.trim() !== '' ? { kinfolk_id: kinfolkId.trim() } : {}),
        ...(sessionId.trim() !== '' ? { session_id: sessionId.trim() } : {}),
        ...(careTasks !== undefined ? { care_tasks: [...careTasks] } : {}),
        ...(wantTitle ? { want_title: true } : {}),
        ...(keepInDrafts === false ? { keep_in_drafts: false } : {}),
        ...(isRegenerate ? { avoid_opening: draftOpening(currentBody) } : {}),
        ...(voice === 'laina' ? { voice } : {}),
      });
      onGenerated({
        body: result.generated_copy,
        title: result.generated_title,
        draftWriteFailed: result.draftWriteFailed,
        voice,
      });
    } catch (err) {
      onError(err instanceof Error && err.message.trim() !== '' ? err.message : GENERATE_FAILED_COPY);
    } finally {
      setGenerating(false);
      onBusyChange?.(false);
    }
  }

  return (
    <GhostButton
      label={generating ? `${who} is writing…` : isRegenerate ? `Ask ${who} again` : `Ask ${who}`}
      onClick={() => void handleClick()}
      disabled={disabled || generating}
      className="generate-button"
    />
  );
}
