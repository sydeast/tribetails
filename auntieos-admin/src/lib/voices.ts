/**
 * #2725 ruling, 2026-12-01: two writing voices, Auntie and LAINA (the owner's
 * professional pen name). The owner chooses, on each message she writes and
 * sends, which of them it teaches, and she can ask either one for a draft.
 *
 * The wire values are the server's (`mytribe/functions/src/lib/voiceTraining.ts`
 * and `auntieos-admin/web/functions/voices.js`). Auntie is the default: a send
 * that carries no choice teaches Auntie, as every send did before.
 */
export type WritingVoice = 'auntie' | 'laina';

/** What the owner picks on a send. */
export type TrainsChoice = 'auntie' | 'laina' | 'both';

export const DEFAULT_TRAINS_CHOICE: TrainsChoice = 'auntie';

export const TRAINS_CHOICES: ReadonlyArray<{ key: TrainsChoice; label: string }> = [
  { key: 'auntie', label: 'Auntie' },
  { key: 'laina', label: 'LAINA' },
  { key: 'both', label: 'Both' },
];

/** The `trainsVoices` a send carries for `choice`. */
export function trainsVoicesOf(choice: TrainsChoice): WritingVoice[] {
  if (choice === 'both') return ['auntie', 'laina'];
  return [choice];
}

/** The name a voice goes by on screen. */
export function voiceName(voice: WritingVoice): string {
  return voice === 'laina' ? 'LAINA' : 'Auntie';
}
