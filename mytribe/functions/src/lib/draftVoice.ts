import { DEFAULT_TRAINS_VOICES, trainsVoicesFor, type WritingVoice } from './voiceTraining';
import type { VoiceChoice } from './voiceChoices';

/**
 * #2913: what a Communicate > Personalize send teaches.
 *
 * ── THE RULINGS ──────────────────────────────────────────────────────────────
 * Every send lets the owner choose which writing voice it teaches (Auntie,
 * LAINA or both), a household send starts on Auntie, and only the owner's own
 * writing ever teaches a voice.
 *
 * Until this, a Personalize send taught nothing and offered no choice. That was
 * on purpose (#2489, #2860): the words came from the generator, and a voice that
 * learns from its own output drifts. The drafts are edited before they go out,
 * though, and those edits are the owner's own writing.
 *
 * So the words are split. What the owner wrote into the draft is kept as
 * `ownWords` with the voices she chose; what the generator wrote is not, and
 * teaches nothing. A draft sent as it was generated keeps no record at all.
 *
 * ── WHERE IT LIVES ───────────────────────────────────────────────────────────
 * Not on the draft (#2950). An Auntie may read a KinTale draft she made, so the
 * owner's sentences and her voice choice are kept apart, in
 * `voice_choices/generated_draft__{draftId}` (`lib/voiceChoices.ts`), which
 * `firestore.rules` does not name and so refuses to every client. The record
 * is written in the same write as the send. `auntieos-admin/web/functions/
 * ownWriting.js` reads it by that id. The two codebases deploy separately, so
 * the names are pinned by a test at each end.
 */
export const DRAFT_VOICE_KIND = 'generated_draft';
/** Words in a row compared between a sentence and the generated copy. */
const RUN = 3;

/** A sentence is the owner's when no more than this share of its runs were generated. */
const MAX_GENERATED_SHARE = 1 / 3;

function wordsOf(text: string): string[] {
  return (
    text
      .normalize('NFC')
      .toLowerCase()
      .replace(/[’‘ʼ]/gu, "'")
      .match(/[\p{L}\p{N}']+/gu) ?? []
  );
}

function runsOf(words: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i + RUN <= words.length; i += 1) out.push(words.slice(i, i + RUN).join(' '));
  return out;
}

/** The sentences of `text`, line by line, so a greeting or a sign-off stands alone. */
function sentencesOf(text: string): string[] {
  return text
    .split(/\n+/u)
    .flatMap((line) => line.split(/(?<=[.!?…]["'”’)]*)\s+/u))
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/**
 * The sentences of `sent` the generator did not write. A generated sentence
 * with a word or two changed is still the generator's. One shorter than three
 * words says nothing about how anybody writes, so it is left out.
 */
export function ownWordsIn(generated: string, sent: string): string {
  const known = new Set(runsOf(wordsOf(generated)));
  return sentencesOf(sent)
    .filter((sentence) => {
      const runs = runsOf(wordsOf(sentence));
      if (runs.length === 0) return false;
      return runs.filter((r) => known.has(r)).length / runs.length <= MAX_GENERATED_SHARE;
    })
    .join('\n');
}

/**
 * What the generator wrote for this draft. `generated_copy` is never written
 * over; `generatedCopy` is, by an approve, so it counts only on an older draft
 * that has nothing else.
 */
export function generatedCopyOf(draft: Record<string, unknown>): string {
  for (const field of ['generated_copy', 'generatedCopy']) {
    const v = draft[field];
    if (typeof v === 'string' && v.trim() !== '') return v;
  }
  return '';
}

/**
 * The record a send keeps, or null when there is nothing to keep: the sender is
 * not the owner (an Auntie's writing teaches no voice, whatever the call asked
 * for), or none of the sent words are the owner's own (a draft sent as it was
 * generated, or one with no generated copy to compare against, so nothing can
 * be shown to be hers). `draft` is the draft as it stood before this send
 * wrote its own copy to it.
 */
export function draftVoiceChoice(input: {
  draft: Record<string, unknown>;
  sent: string;
  requested: readonly WritingVoice[] | undefined;
  callerIsOwner: boolean;
  uid: string;
  atMs: number;
}): VoiceChoice | null {
  if (!input.callerIsOwner) return null;
  const generated = generatedCopyOf(input.draft);
  const ownWords = generated === '' ? '' : ownWordsIn(generated, input.sent);
  if (ownWords === '') return null;
  return {
    kind: DRAFT_VOICE_KIND,
    trainsVoices: trainsVoicesFor(input.requested ?? DEFAULT_TRAINS_VOICES, true),
    ownWords,
    actorUid: input.uid,
    atMs: input.atMs,
  };
}
