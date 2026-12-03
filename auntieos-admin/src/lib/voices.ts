/**
 * #2725 ruling, 2026-12-01: two writing voices, Auntie and LAINA (the owner's
 * professional pen name). The owner chooses, on each message she writes and
 * sends, which of them it teaches, and she can ask either one for a draft.
 *
 * The wire values are the server's (`mytribe/functions/src/lib/voiceTraining.ts`
 * and `auntieos-admin/web/functions/voices.js`). A household send starts on
 * Auntie, as every send did before.
 *
 * Ruling 2026-12-03: a send to someone outside the tribe (Send outside the
 * tribe) starts on None and teaches no voice unless she ticks one. None goes to
 * the server as an empty list, which the server keeps as "not learned from".
 */
export type WritingVoice = 'auntie' | 'laina';

/** What the owner picks on a send. `none` is offered only outside the tribe. */
export type TrainsChoice = 'none' | 'auntie' | 'laina' | 'both';

/** Where a household send starts. */
export const DEFAULT_TRAINS_CHOICE: TrainsChoice = 'auntie';

/** Where a send to someone outside the tribe starts. */
export const OUTSIDE_TRAINS_CHOICE: TrainsChoice = 'none';

/**
 * Where an Inbox text reply starts. Ruling 2026-12-03: a thread that names a
 * household starts on Auntie; one that names none is someone outside the tribe
 * and starts on None.
 */
export function replyTrainsChoice(kinfolkId: string | null | undefined): TrainsChoice {
  return (kinfolkId ?? '').trim() !== '' ? DEFAULT_TRAINS_CHOICE : OUTSIDE_TRAINS_CHOICE;
}

/** The choices on a household send. */
export const TRAINS_CHOICES: ReadonlyArray<{ key: TrainsChoice; label: string }> = [
  { key: 'auntie', label: 'Auntie' },
  { key: 'laina', label: 'LAINA' },
  { key: 'both', label: 'Both' },
];

/** The choices on a send outside the tribe: None first, then the household ones. */
export const OUTSIDE_TRAINS_CHOICES: ReadonlyArray<{ key: TrainsChoice; label: string }> = [
  { key: 'none', label: 'None' },
  ...TRAINS_CHOICES,
];

/** The `trainsVoices` a send carries for `choice`. None is an empty list, sent as is. */
export function trainsVoicesOf(choice: TrainsChoice): WritingVoice[] {
  if (choice === 'none') return [];
  if (choice === 'both') return ['auntie', 'laina'];
  return [choice];
}

/** The name a voice goes by on screen. */
export function voiceName(voice: WritingVoice): string {
  return voice === 'laina' ? 'LAINA' : 'Auntie';
}
